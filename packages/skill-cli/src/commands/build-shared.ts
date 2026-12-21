/**
 * `build` 与 `publish` 共用的构建机制（build-output.md §6 / §10）。
 *
 * 本文件**不实现任何命令**：它只放「compose → render → 落盘 → git 提交」这条流水线的
 * 共享部分。分出去的理由是 Wave 5 的 `publish`：它按契约也要跑一次完整构建（§5.4
 * 「强制重建」），但要在写正式目录前多两道闸（清单指纹核对、发布级检查）——如果这些
 * 函数还留在 `build.ts` 里，publish 就得从命令 import 命令，或者把流水线抄一遍。
 *
 * 与 `build.ts` 的分工：
 * - 命令编排（顺序、退出码、锁的边界）留在各自的命令文件；
 * - 「怎么渲染一个语言」「怎么把 staging 换成正式目录」「怎么提交输入侧」在这里。
 */

import { existsSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

import { composeSite, finalizeManifest, serializeManifest } from '@psb/compose';
import type {
  AssetArtifact,
  ComposedPage,
  ComposedSite,
  DeletedWorkLanding,
  Diagnostic,
  ScopedSourceFile,
  SiteManifest,
  SiteManifestV2,
} from '@psb/core-schema';
import { GitServiceError, createGitService, formatCommitMessage } from '@psb/git-service';
import { sha256Hex } from '@psb/media';
import {
  CONTENT_DIR_NAME,
  PROJECT_FILE_NAME,
  canonicalJson,
  isActiveTrashEntry,
  readFrontMatter,
  readTrashManifest,
  trashContentEntityPath,
  writeTextAtomic,
} from '@psb/project-io';
import {
  RENDER_CONTRACT_VERSION,
  renderMovedAlias,
  renderPage,
  renderWithdrawn,
  type RenderContext,
  type RenderedPage,
  type Result,
  type BlockOutputFile,
} from '@psb/site-runtime';
import { collectPresetFiles, loadTemplate, type TemplateBundle } from '@psb/templates';
import { TOKEN_NAMES } from '@psb/ui-tokens';
import { assembleReport, createDiagnostic } from '@psb/validation';

import { buildCheckInput, readPrevPublishedWorkIds } from '../check-input.js';
import {
  blockingDiagnostics,
  hasRuleCrashed,
  runChecks,
  type CheckLevel,
  type CheckRun,
} from '../check-run.js';
import type { CliFailure } from '../errors.js';
import { diagnosticsError, envError, internalError } from '../errors.js';
import { loadLayers, type ProjectLayers } from '../project.js';
import { loadPreset } from '../templates.js';
import type { CommandContext } from '../types.js';

export const DIST_DIR = 'dist';
export const STAGING_DIR = '.staging';
export const PREVIEW_DIR = '.preview';
export const TRASH_DIR = '.trash';
export const INDEX_FILE = 'build-index.json';
export const MANIFEST_FILE = 'site-manifest.json';
export const PUBLISH_RECORD_FILE = 'publish-record.json';
export const TEMPLATES_DIR = 'templates';
export const ENCODER = new TextEncoder();

/** 构建前的输入侧检查等级：不含 publish（CHK-12 要读产物，属于发布前那一轮）。 */
export const INPUT_LEVELS: readonly CheckLevel[] = ['save', 'relation', 'source'];

/** 成功值里的单语言摘要（skill-commands.md §5.3）。 */
export interface ArtifactSummary {
  readonly locale: string;
  readonly dir: string;
  readonly pages: number;
  readonly warnings: number;
}

/** 内部多带两个字段：`build-index.json` 要记 buildId 与清单摘要。 */
export interface ArtifactRecord extends ArtifactSummary {
  readonly buildId: string;
  readonly manifestDigest: string;
}

export interface BuildReport {
  readonly buildId: string;
  readonly artifacts: readonly ArtifactRecord[];
}

export type Attempt<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: CliFailure };

export interface LocalePlan {
  readonly locale: string;
  readonly site: ComposedSite;
  readonly rendered: readonly RenderedPage[];
  readonly manifest: SiteManifest;
  readonly verifySourceSnapshot?: () => Promise<boolean>;
}

export interface WritableLocalePlan {
  readonly locale: string;
  readonly rendered: readonly RenderedPage[];
  readonly manifest: SiteManifest | SiteManifestV2;
  readonly verifySourceSnapshot?: () => Promise<boolean>;
  readonly outputFiles?: readonly BlockOutputFile[];
  readonly additionalFiles?: readonly { readonly path: string; readonly content: string }[];
}

function layerSnapshotDigest(layers: ProjectLayers): string {
  return sha256Hex(
    ENCODER.encode(
      canonicalJson({
        project: layers.project,
        works: layers.works,
        pages: layers.pages,
        assets: layers.assets,
        collections: layers.collections,
        sourceFiles: layers.sourceFiles,
        assetFiles: layers.assetFiles,
      }),
    ),
  );
}

function templateSnapshotDigest(bundle: TemplateBundle): string {
  return sha256Hex(
    ENCODER.encode(
      canonicalJson(
        collectPresetFiles(bundle).map((file) => ({
          path: file.path,
          sha256: sha256Hex(file.bytes),
        })),
      ),
    ),
  );
}

/** 单语言：compose → 阻塞判定 → render → finalizeManifest。全程不写盘。 */
export async function planLocale(
  ctx: CommandContext,
  options: {
    readonly layers: ProjectLayers;
    readonly bundle: TemplateBundle;
    readonly buildId: string;
    readonly locale: string;
    readonly sourceFiles: readonly ScopedSourceFile[];
    readonly allowPartial: boolean;
    /**
     * 上一版该语言产物的目录（如 `dist/zh-CN`；preview 构建传 `dist/.preview/zh-CN`）。
     * 旧地址页的旧 slug 从这里的 `site-manifest.json` 来（build-output.md §9、ADR-0016
     * D-069、ADR-0048）；缺省或清单读不出按 §9 退化——不生成旧地址页、不报错。
     */
    readonly prevLocaleDir?: string;
    readonly exclude?: {
      readonly pageIds: readonly string[];
      readonly workIds: readonly string[];
    };
  },
): Promise<Attempt<LocalePlan>> {
  const { layers, bundle, buildId, locale, sourceFiles } = options;
  const expectedContent = layerSnapshotDigest(layers);
  const expectedTemplate = templateSnapshotDigest(bundle);

  // 删除页面的旧地址落点输入（build-output.md §9、ADR-0038 §2.4、ADR-0041 §2.1）：
  // 读 `.trash/manifest.json` 的 page 条目传给 compose（compose 保持纯函数不读盘）。
  // 清单缺失或损坏（null）按退化口径传空——不生成落点页、不报错。
  const trashManifest = await readTrashManifest(layers.root);
  const activeTrash = (trashManifest ?? []).filter(isActiveTrashEntry);
  const deletedPages = activeTrash
    .filter((entry) => entry.kind === 'page')
    .map((entry) => ({ id: entry.id, title: entry.title }));

  // 删除作品的落点输入（ADR-0038 §2.4「回原归属」、ROADMAP §4 执行条目 2、ADR-0121 过滤已恢复条目）：
  // manifest 的活动 work 条目 + 回收区作品文件的 frontmatter（kind/assetId 供组照归属
  // 解析）。frontmatter 读不出（文件被人工动过 / 损坏）一律 null，组照分支自然跳过，
  // 解析在 compose 内退化——不因回收区文件状态让构建失败。
  const deletedWorks: DeletedWorkLanding[] = [];
  for (const entry of activeTrash) {
    if (entry.kind !== 'work') {
      continue;
    }
    deletedWorks.push({
      id: entry.id,
      title: entry.title,
      assetId: await trashWorkAssetId(layers.root, entry.id),
      collectionIds: entry.references.collectionIds,
    });
  }

  // 旧地址页输入（build-output.md §9「旧 slug 从哪来」、ADR-0016 D-069、ADR-0048 接线）：
  // 读上一版产物 `dist/<locale>/site-manifest.json` 传给 compose。清单是缓存不是真相
  // （§2）：文件缺失（首次构建、dist 被删）或损坏时按 §9 的退化口径不传——
  // 不生成旧地址页，也不报错。
  const prevManifest =
    options.prevLocaleDir === undefined
      ? undefined
      : await readPrevManifest(join(options.prevLocaleDir, MANIFEST_FILE));
  const expectedAuxiliary = canonicalJson({
    trashManifest,
    deletedWorks,
    prevManifest: prevManifest ?? null,
  });

  const composed = await composeSite({
    project: layers.project,
    pages: [...layers.pages],
    works: [...layers.works],
    collections: [...layers.collections],
    assets: [...layers.assets],
    locale,
    buildId,
    toolVersion: ctx.deps.version,
    renderContractVersion: RENDER_CONTRACT_VERSION,
    sourceFiles: [...sourceFiles],
    assetFiles: layers.assetFiles,
    ...(options.exclude === undefined ? {} : { exclude: options.exclude }),
    ...(prevManifest === undefined ? {} : { prevManifest }),
    deletedPages,
    deletedWorks,
    sha256Hex,
  });
  if (!composed.ok) {
    return { ok: false, failure: diagnosticsError(composed.diagnostics) };
  }
  const site = composed.value;

  // 内容侧阻塞（引用缺失等）：没 `--allow-partial` 就一个字节都不写（§5.3）。
  if (site.blocking.length > 0 && !options.allowPartial) {
    return { ok: false, failure: diagnosticsError(site.blocking) };
  }

  // manifestDigest 让渲染出的页面能自证「我出自哪份清单」，只进渲染数据不进正文（§4.3）。
  const manifestDigest = sha256Hex(ENCODER.encode(canonicalJson(site.manifest)));
  const renderCtx: RenderContext = {
    locale: site.locale,
    sourceLocale: site.sourceLocale,
    basePath: site.basePath,
    manifestDigest,
    tokenNames: TOKEN_NAMES,
  };

  const rendered: RenderedPage[] = [];
  for (const page of site.pages) {
    const attempt = await renderOne(bundle, site, page, renderCtx);
    if (!attempt.ok) {
      // 渲染失败是渲染器的判定（i18n 缺键、插槽对不上等），带诊断回去，不是 internal。
      return { ok: false, failure: diagnosticsError(attempt.diagnostics) };
    }
    rendered.push(attempt.value);
  }

  // builtAt 只做展示、禁止进指纹（build-output.md §3），所以这里用依赖注入的时钟。
  const manifest = finalizeManifestOf(site, rendered, ctx);
  return {
    ok: true,
    value: {
      locale,
      site,
      rendered,
      manifest,
      verifySourceSnapshot: async () => {
        const current = await loadLayers(layers.root);
        if (!current.ok || layerSnapshotDigest(current.value) !== expectedContent) return false;
        const currentTrash = await readTrashManifest(layers.root);
        const currentDeleted = await Promise.all(
          (currentTrash ?? [])
            .filter((entry) => isActiveTrashEntry(entry) && entry.kind === 'work')
            .map(async (entry) => ({
              id: entry.id,
              title: entry.title,
              assetId: await trashWorkAssetId(layers.root, entry.id),
              collectionIds: entry.references.collectionIds,
            })),
        );
        const currentPrevious =
          options.prevLocaleDir === undefined
            ? null
            : await readPrevManifest(join(options.prevLocaleDir, MANIFEST_FILE));
        if (
          canonicalJson({
            trashManifest: currentTrash,
            deletedWorks: currentDeleted,
            prevManifest: currentPrevious ?? null,
          }) !== expectedAuxiliary
        )
          return false;
        const template = await loadTemplate(bundle.dir, {
          renderContractVersion: RENDER_CONTRACT_VERSION,
        });
        return template.ok && templateSnapshotDigest(template.value) === expectedTemplate;
      },
    },
  };
}

function finalizeManifestOf(
  site: ComposedSite,
  rendered: readonly RenderedPage[],
  ctx: CommandContext,
): SiteManifest {
  // 延迟 import 会造成循环；`finalizeManifest` 从 `@psb/compose` 顶部导入。
  return finalizeManifest({
    composed: site,
    rendered,
    sha256Hex,
    builtAt: ctx.deps.now().toISOString(),
  });
}

/**
 * 读上一版产物清单（build-output.md §9、ADR-0016 D-069）：旧地址页的旧 slug 从这里来。
 *
 * 与 `readIndex` 同一口径——清单是缓存不是真相：文件缺失（首次构建、`dist` 被删）、
 * JSON 损坏、形状不对（不是对象 / 没有 `pages` 数组）都返回 undefined，按 §9 的退化
 * 口径不生成旧地址页、不报错。解析不整表过 zod：compose 只消费 `pages`，坏清单
 * 不值得让整个构建失败；清单本身是本工具 `serializeManifest` 写出的。
 */
async function readPrevManifest(file: string): Promise<SiteManifest | undefined> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/u, ''));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return undefined;
    }
    if (!Array.isArray((parsed as { pages?: unknown }).pages)) {
      return undefined;
    }
    return parsed as SiteManifest;
  } catch {
    return undefined;
  }
}

/**
 * 读回收区作品 frontmatter 里的照片 id（`kind:'single'` 才有，`DeletedWorkLanding.assetId`）。
 * 任何读不出（缺文件 / 坏 frontmatter / 组照）都回 null——落点解析在 compose 内退化，
 * 这里不做第二套解析纪律。
 */
export async function trashWorkAssetId(root: string, id: string): Promise<string | null> {
  try {
    const text = await readFile(join(trashContentEntityPath(root, 'works'), `${id}.md`), 'utf8');
    const front = readFrontMatter(text);
    if (typeof front !== 'object' || front === null || Array.isArray(front)) {
      return null;
    }
    const map = front as Record<string, unknown>;
    return map['kind'] === 'single' && typeof map['assetId'] === 'string' ? map['assetId'] : null;
  } catch {
    return null;
  }
}

/** 按页面种类选渲染入口：旧地址页与撤下页不走模板（ADR-0017 / build-output.md §9）。 */
async function renderOne(
  bundle: TemplateBundle,
  site: LocalePlan['site'],
  page: ComposedPage,
  ctx: RenderContext,
): Promise<Result<RenderedPage>> {
  if (page.kind === 'moved-alias') {
    return renderMovedAlias({ page, ctx });
  }
  if (page.kind === 'withdrawn') {
    return renderWithdrawn({ page, ctx });
  }
  return renderPage({ site, bundle, page, ctx });
}

/**
 * 单语言落盘：staging 里建完整目录树 → 两次 rename 到最终位置（build-output.md §6）。
 *
 * 任何异常都必须先删 staging 再抛（§5.3「staging 必须清理」），否则下次构建会在
 * `.staging/` 里攒下半成品，而它看起来像「正在构建」。
 *
 * `extraFiles` 供 publish 把 `publish-record.json` 放进 **staging**：这样记录与产物
 * 同一次 rename 落地，不会出现「产物已换、记录还是旧版」的中间态。
 */
export async function writeLocale(
  ctx: CommandContext,
  options: {
    readonly root: string;
    readonly distRoot: string;
    readonly stamp: string;
    readonly plan: WritableLocalePlan;
    /** 项目里派生图的实际位置（`assets/public/<sha>/<w>.webp`），按 `assetId + w` 回查。 */
    readonly assetFiles: Readonly<
      Record<string, readonly ProjectLayers['assetFiles'][string][number][]>
    >;
    readonly preview: boolean;
    readonly quiet: boolean;
    readonly extraFiles?: readonly { readonly path: string; readonly content: string }[];
  },
): Promise<Attempt<ArtifactRecord>> {
  const { root, distRoot, stamp, plan, preview, assetFiles, extraFiles } = options;
  const staging = join(distRoot, STAGING_DIR, `${plan.locale}-${plan.manifest.buildId}`);
  try {
    if (plan.manifest.schemaVersion === 2 && plan.manifest.purpose === 'review' && !preview)
      throw new Error('Review output requires isolated preview');
    await mkdir(staging, { recursive: true });
    for (const page of plan.rendered) {
      await writeTextAtomic(join(staging, safeRelative(page.path)), page.html);
    }
    // 清单写 staging 根，和 build-output.md §2 的产物树一致；不做 sitemap（阶段 1 未冻结那部分）。
    const serialized = serializeManifest(plan.manifest);
    await writeTextAtomic(join(staging, MANIFEST_FILE), serialized);
    for (const extra of [...(plan.additionalFiles ?? []), ...(extraFiles ?? [])]) {
      await writeTextAtomic(join(staging, safeRelative(extra.path)), extra.content);
    }
    for (const file of plan.outputFiles ?? []) {
      if (sha256Hex(file.bytes) !== file.sha256) throw new Error('Output resource digest mismatch');
      const declared =
        plan.manifest.schemaVersion === 2
          ? plan.manifest.resources.find((resource) => resource.path === file.path)
          : undefined;
      if (
        declared === undefined ||
        declared.sha256 !== file.sha256 ||
        declared.bytes !== file.bytes.byteLength
      )
        throw new Error('Undeclared output resource');
      const output = join(staging, safeRelative(file.path));
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, file.bytes);
    }
    await copyAssets(
      root,
      staging,
      plan.manifest.assets,
      assetFiles,
      plan.manifest.schemaVersion === 2,
    );

    if (plan.manifest.schemaVersion === 2) {
      const manifest = plan.manifest;
      for (const resource of [...manifest.resources, ...manifest.pages]) {
        const bytes = await readFile(join(staging, safeRelative(resource.path)));
        if (bytes.byteLength !== resource.bytes || sha256Hex(bytes) !== resource.sha256)
          throw new Error('Staged artifact digest mismatch');
      }
      for (const page of manifest.pages)
        if (
          page.resources.some(
            (path) => !manifest.resources.some((resource) => resource.path === path),
          )
        )
          throw new Error('Page references undeclared resource');
    }

    if (plan.verifySourceSnapshot !== undefined && !(await plan.verifySourceSnapshot())) {
      await rm(staging, { recursive: true, force: true });
      return {
        ok: false,
        failure: diagnosticsError([
          createDiagnostic({
            code: 'build.stale',
            params: {
              scopes: 'content,project,templates,assets',
              manifestPath: `${DIST_DIR}/${plan.locale}/${MANIFEST_FILE}`,
            },
            target: { kind: 'artifact', id: `${DIST_DIR}/${plan.locale}` },
          }),
        ]),
      };
    }

    const target = preview ? join(distRoot, PREVIEW_DIR, plan.locale) : join(distRoot, plan.locale);
    await promote(distRoot, staging, target, plan.locale, stamp);

    return {
      ok: true,
      value: {
        locale: plan.locale,
        dir: toPosix(relative(root, target)),
        pages: plan.manifest.pages.length,
        warnings: totalWarnings(plan.manifest),
        buildId: plan.manifest.buildId,
        manifestDigest: sha256Hex(ENCODER.encode(serialized)),
      },
    };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    note(ctx, false, `psb: 写 ${plan.locale} 的产物失败：${describe(error)}\n`);
    return { ok: false, failure: envFailure(error) };
  }
}

/**
 * 把渲染期需要的派生图从项目里搬进 staging。
 *
 * 图不在盘上就跳过：`assets/public/` 是可重建的派生目录（project-layout.md §5），
 * 这里不编造字节；缺图会在读产物的检查（CHK-12）里暴露。
 */
async function copyAssets(
  root: string,
  staging: string,
  assets: readonly AssetArtifact[],
  projectFiles: Readonly<Record<string, readonly ProjectLayers['assetFiles'][string][number][]>>,
  strict = false,
): Promise<void> {
  for (const asset of assets) {
    // 清单里是产物路径，源文件在项目里另一个目录；按「宽度+格式」回查，不拿清单路径当源
    // （D-099）。同宽固定有 webp/avif 两档，只按宽度做键会互相覆盖（后写赢），把一种
    // 格式的字节拷进另一种格式的产物名。
    const sources = new Map(
      (projectFiles[asset.assetId] ?? []).map((file) => [
        `${String(file.w)}/${file.format}`,
        file.path,
      ]),
    );
    for (const file of asset.files) {
      const sourcePath = sources.get(`${String(file.w)}/${file.format}`);
      if (sourcePath === undefined) {
        if (strict) throw new Error('Missing asset source');
        continue;
      }
      const source = join(root, safeRelative(sourcePath));
      if (!existsSync(source)) {
        if (strict) throw new Error('Missing asset file');
        continue;
      }
      const target = join(staging, safeRelative(file.path));
      await mkdir(dirname(target), { recursive: true });
      if (strict) {
        const actual = await realpath(source);
        const contained = relative(await realpath(root), actual);
        if (contained.startsWith('..') || contained.includes(':'))
          throw new Error('Asset source escaped project');
        const bytes = await readFile(actual);
        if (bytes.byteLength !== file.bytes || sha256Hex(bytes) !== file.sha256)
          throw new Error('Asset digest mismatch');
        await writeFile(target, bytes);
      } else await copyFile(source, target);
    }
  }
}

/**
 * 两次 rename（build-output.md §6）：Windows 不能 rename 到非空目录，
 * 所以必须先把旧的挪进 `.trash/`，再把 staging 挪到正式位置。
 *
 * 两步 rename 都带**有界重试**：Windows 上「刚挪走 A、立刻把 B 挪到 A 的位置」会被
 * 杀毒软件 / 索引服务的瞬时句柄挡成 EPERM/EBUSY。这不是竞态条件可容忍的偶发——
 * 发布是最不该抖的操作，所以重试（50ms × 5），而不是把抖动暴露给用户。
 */
async function promote(
  distRoot: string,
  staging: string,
  target: string,
  locale: string,
  stamp: string,
): Promise<void> {
  let previous: string | null = null;
  if (existsSync(target)) {
    const trash = join(distRoot, TRASH_DIR, `${locale}-${stamp}`);
    await mkdir(join(distRoot, TRASH_DIR), { recursive: true });
    // 同名 trash 先让路：保留策略本来就只留最近 1 份，留着的必然是上一轮换下来的
    // 旧产物，本轮的新 trash 一到它就该走。Windows 不允许 rename 到已存在的目录，
    // 时间戳同毫秒（或测试的固定时钟）会让同名撞车变成确定性 EPERM。
    if (existsSync(trash)) {
      await rm(trash, { recursive: true, force: true });
    }
    await renameWithRetry(target, trash);
    previous = trash;
  }
  try {
    await mkdir(dirname(target), { recursive: true });
    await renameWithRetry(staging, target);
  } catch (error) {
    if (previous !== null && !existsSync(target)) await renameWithRetry(previous, target);
    throw error;
  }
  await pruneTrash(distRoot, locale).catch(() => undefined);
}

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_RETRY_MS = 50;
const RENAME_RETRY_LIMIT = 5;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = errorCode(error);
      if (code === null || !RETRYABLE_RENAME_CODES.has(code) || attempt >= RENAME_RETRY_LIMIT) {
        throw error;
      }
      await sleep(RENAME_RETRY_MS);
    }
  }
}

/** `.trash/` 只留最近 1 份（build-output.md §2）：够回滚一次，又不至于越攒越大。 */
async function pruneTrash(distRoot: string, locale: string): Promise<void> {
  const trashDir = join(distRoot, TRASH_DIR);
  const entries = await readdir(trashDir, { withFileTypes: true });
  const mine = entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(`${locale}-`))
    .map((entry) => entry.name)
    .sort();
  for (const name of mine.slice(0, Math.max(0, mine.length - 1))) {
    await rm(join(trashDir, name), { recursive: true, force: true });
  }
}

/**
 * 本机索引 `dist/build-index.json`（build-output.md §2）。
 *
 * 契约只钉了用途（「本机现存哪些语言的产物 + 各自清单摘要」），没钉字段；
 * 这里取最小集合，且**不写进任何 locale 目录、不参与部署**（点号前缀同理）。
 * 是缓存不是真相：坏了就当没有，真相永远是各语言目录里的 `site-manifest.json`。
 */
export async function writeIndex(
  ctx: CommandContext,
  distRoot: string,
  buildId: string,
  artifacts: readonly ArtifactRecord[],
): Promise<Attempt<null>> {
  try {
    const indexPath = join(distRoot, INDEX_FILE);
    const previous = await readIndex(indexPath);
    const builtAt = ctx.deps.now().toISOString();
    const formal: Record<string, unknown> = { ...previous.formal };
    const preview: Record<string, unknown> = { ...previous.preview };
    for (const artifact of artifacts) {
      const bucket = artifact.dir.includes(`/${PREVIEW_DIR}/`) ? preview : formal;
      bucket[artifact.locale] = {
        buildId: artifact.buildId,
        dir: artifact.dir,
        pages: artifact.pages,
        warnings: artifact.warnings,
        manifestDigest: artifact.manifestDigest,
        builtAt,
      };
    }
    const body = { schemaVersion: 1, buildId, builtAt, formal, preview };
    await writeTextAtomic(indexPath, canonicalJson(body));
    return { ok: true, value: null };
  } catch (error) {
    note(ctx, false, `psb: 更新 build-index.json 失败：${describe(error)}\n`);
    return { ok: false, failure: envFailure(error) };
  }
}

async function readIndex(
  indexPath: string,
): Promise<{ formal: Record<string, unknown>; preview: Record<string, unknown> }> {
  if (!existsSync(indexPath)) {
    return { formal: {}, preview: {} };
  }
  try {
    const parsed = asRecord(JSON.parse(await readFile(indexPath, 'utf8')));
    return {
      formal: asRecord(parsed?.['formal']) ?? {},
      preview: asRecord(parsed?.['preview']) ?? {},
    };
  } catch {
    // 索引是本地缓存，坏了不该让构建失败——重建一次比报错有用。
    return { formal: {}, preview: {} };
  }
}

/**
 * 提交输入侧（skill-commands.md §7）。
 *
 * 只 stage `project.json` / `content/` / `templates/`：`dist/` 不入库，
 * 所以「输入没变」时重复构建**不产生新提交**（§6 的幂等要求就在这一句）。
 * 提交失败不回滚产物——产物已经正确落盘，git 只是记录失败（env / 4）。
 *
 * `command` 区分 build / publish：提交摘要的第一行按命令区分（§9 断言 6 逐字比对）。
 */
export async function recordInputs(
  ctx: CommandContext,
  options: {
    readonly command: 'build' | 'publish';
    readonly global: { readonly root: string; readonly noCommit: boolean; readonly quiet: boolean };
    readonly summary: string;
    readonly details: Readonly<Record<string, string | number>>;
  },
): Promise<Attempt<string | null>> {
  const { command, global, summary, details } = options;
  if (global.noCommit) {
    return { ok: true, value: null };
  }
  const root = global.root;
  try {
    const service = createGitService(root);
    const status = await service.status();
    if (!status.ok) {
      return { ok: false, failure: envError({ reason: 'git-nonzero' }) };
    }
    const dirty = [
      ...status.value.staged,
      ...status.value.unstaged,
      ...status.value.untracked,
    ].filter(isInputPath);
    if (dirty.length === 0) {
      return { ok: true, value: null };
    }

    const message = formatCommitMessage({
      command,
      // 摘要与 details 里不放时间戳/随机串：§9 断言 6 会逐字比对提交信息（§7）。
      summary,
      details,
    });

    // `paths` 让 git 只 stage 输入侧，等价于 §7 的「git add project.json/content/templates」。
    const committed = await service.commit({ message, paths: inputPaths(root) });
    if (!committed.ok) {
      // 只有 `.git/index.lock` 会走 Result：§7 明确不重试，直接报 env/git-index-locked。
      return { ok: false, failure: envError({ reason: 'git-index-locked' }) };
    }
    note(ctx, global.quiet, `psb: 已提交输入侧 ${committed.value.id}\n`);
    return { ok: true, value: committed.value.id };
  } catch (error) {
    return { ok: false, failure: gitFailure(error) };
  }
}

/** 输入侧路径；只挑真实存在的，避免 `git add` 对不存在的路径报错。 */
function inputPaths(root: string): readonly string[] {
  return [PROJECT_FILE_NAME, CONTENT_DIR_NAME, TEMPLATES_DIR].filter((path) =>
    existsSync(join(root, path)),
  );
}

function isInputPath(path: string): boolean {
  const normalized = path.replace(/\\/gu, '/');
  return (
    normalized === PROJECT_FILE_NAME ||
    normalized.startsWith(`${CONTENT_DIR_NAME}/`) ||
    normalized.startsWith(`${TEMPLATES_DIR}/`)
  );
}

/** git 异常 → env（§3.4 的 reasons 是闭集合，只认这四个与 git 相关的）。 */
function gitFailure(error: unknown): CliFailure {
  if (error instanceof GitServiceError) {
    const tail = tailOf(error.stderr);
    return envError({
      reason: 'git-nonzero',
      ...(error.exitCode === null ? {} : { exitCode: error.exitCode }),
      ...(tail === '' ? {} : { stderrTail: tail }),
    });
  }
  return internalError('build.git');
}

/** 文件系统异常 → env（4）。磁盘满单独给 reason，其余一律 io-error（§3.4）。 */
export function envFailure(error: unknown): CliFailure {
  return envError({ reason: errorCode(error) === 'ENOSPC' ? 'disk-full' : 'io-error' });
}

function errorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
  }
  return null;
}

/** `project.locale_not_declared` 必须是诊断，不是用法错误（§5.3 与 validation 的码表）。 */
export function undeclaredLocale(locale: string, declared: readonly string[]): Diagnostic {
  return createDiagnostic({
    code: 'project.locale_not_declared',
    params: { locale, declared: [...declared], path: PROJECT_FILE_NAME },
    target: { kind: 'project', id: 'project' },
  });
}

export function presetInput(
  ctx: CommandContext,
  root: string,
  preset: string,
): Parameters<typeof loadPreset>[0] {
  return {
    root,
    userTemplatesDir: join(root, TEMPLATES_DIR),
    preset,
    renderContractVersion: RENDER_CONTRACT_VERSION,
    ...(ctx.deps.builtinTemplatesDir === undefined
      ? {}
      : { builtinTemplatesDir: ctx.deps.builtinTemplatesDir }),
  };
}

/**
 * 加载预设并统一失败形状：bundle 缺失（模板目录缺/坏）→ `project.preset_*` 诊断（§5.3），
 * 不是内部错误。成功时把 bundle 与 templates scope 的源文件摘要一起带回。
 */
export async function loadPresetOf(
  ctx: CommandContext,
  root: string,
  preset: string,
): Promise<
  | {
      readonly ok: true;
      readonly bundle: TemplateBundle;
      readonly sourceFiles: readonly ScopedSourceFile[];
    }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  const loaded = await loadPreset(presetInput(ctx, root, preset));
  if (loaded.bundle === null) {
    return { ok: false, failure: diagnosticsError(loaded.diagnostics) };
  }
  return { ok: true, bundle: loaded.bundle, sourceFiles: loaded.sourceFiles };
}

/**
 * 输入侧检查的公共核心（save/relation/source 三级一次跑完）。
 *
 * `build` 与 `publish` 共用同一条规则链；差异只在消费侧——build 只要 error 级闸
 * （`inputDiagnostics`），publish 还要把完整诊断（含 warning）交给 validation 装配
 * 升级（`publishInputCheck`，ADR-0052 §2.2-2）。
 */
async function runInputChecks(
  ctx: CommandContext,
  layers: ProjectLayers,
  fullHash: boolean,
): Promise<Attempt<CheckRun>> {
  try {
    const preset = await loadPreset(presetInput(ctx, layers.root, layers.project.site.preset));
    const checkInput = await buildCheckInput(layers, {
      root: layers.root,
      templates: preset.snapshot,
      ...(fullHash ? { assetFullHash: true } : {}),
    });
    const run = runChecks(checkInput, {
      levels: INPUT_LEVELS,
      inputs: layers.sourceFiles.map((file) => ({ path: file.path, sha256: file.sha256 })),
      checkedAt: ctx.deps.now().toISOString(),
      sha256Hex,
    });
    if (hasRuleCrashed(run)) {
      return { ok: false, failure: internalError('build.check') };
    }
    return { ok: true, value: run };
  } catch (error) {
    note(ctx, false, `psb: 构建前检查未完成：${describe(error)}\n`);
    return { ok: false, failure: internalError('build.precheck') };
  }
}

/**
 * 输入侧检查（save/relation/source）。
 *
 * 与 `psb check` 共用同一套规则与装配。`fullHash` 打开时 CHK-06 的素材事实带全量
 * sha256（发布级口径，checks.md §3「发布级对实际进产物的原图强制全量哈希一次」）。
 */
export async function inputDiagnostics(
  ctx: CommandContext,
  layers: ProjectLayers,
  options: { readonly fullHash?: boolean } = {},
): Promise<Attempt<readonly Diagnostic[]>> {
  const run = await runInputChecks(ctx, layers, options.fullHash === true);
  if (!run.ok) {
    return run;
  }
  // 结论决定退出码（§3.3）：只有 exitCode===1 才存在 fail 结论，warning/info 不改码。
  return { ok: true, value: run.value.exitCode === 1 ? blockingDiagnostics(run.value) : [] };
}

/** 发布级输入侧检查的完整结论（ADR-0052 §2.2）。 */
export interface PublishInputCheck {
  /**
   * error 级诊断：整批闸，命中即退出 1、不写正式产物（§5.4，语义与 `inputDiagnostics`
   * 相同）。升级条目是 warning 级，**不会**出现在这里——逐件阻塞、其余照常（§2.2-3）。
   */
  readonly blocking: readonly Diagnostic[];
  /**
   * 被升级成逐件阻塞的「曾公开一图组照」作品 id：发布时逐件排除出产物，
   * 并以真 code 留档进 `publish-record.json` 的 `blocking[]` / `excluded[]`。
   */
  readonly upgradedWorkIds: readonly string[];
}

/**
 * 发布级输入侧检查（`runPublish` 的前置校验，ADR-0052 §2.2-1/2）。
 *
 * 与 `inputDiagnostics` 的两点差别：
 * 1. **事实注入**：读上一版 `dist/<locale>/publish-record.json`（按声明语言第一份存在的，
 *    与 `/api/publish-record` 同口径）投影成「曾公开作品 id 集」；记录缺失 / 损坏 /
 *    形状不对退化成空集，不注入、不报错（投影见 `check-input.ts`）。
 * 2. **完整诊断进装配**：warning 不再在 blockingDiagnostics 半路丢弃，`assembleReport`
 *    据此把命中曾公开集的 `work.series_single_member` 改记 `blocking[]`——这是升级分支
 *    目前的唯一生产消费方。报告在这里只取升级条目；整批闸与「该件不进产物」的语义
 *    仍由既有链路承担（§5.4 任何 error 都整批退出，不走 assembleReport 的排除分支）。
 *
 * `options.prevPublishedWorkIds` 供测试注入投影（跳过读盘）；缺省走真实读盘。
 */
export async function publishInputCheck(
  ctx: CommandContext,
  layers: ProjectLayers,
  options: { readonly prevPublishedWorkIds?: readonly string[] } = {},
): Promise<Attempt<PublishInputCheck>> {
  const prevPublishedWorkIds =
    options.prevPublishedWorkIds ??
    (await readPrevPublishedWorkIds(layers.root, layers.project.site.locales, layers.works));
  const run = await runInputChecks(ctx, layers, true);
  if (!run.ok) {
    return run;
  }
  const report = assembleReport({
    level: 'publish',
    diagnostics: run.value.diagnostics,
    previouslyPublishedWorkIds: [...prevPublishedWorkIds],
  });
  return {
    ok: true,
    value: {
      blocking: run.value.exitCode === 1 ? blockingDiagnostics(run.value) : [],
      upgradedWorkIds: report.blocking.flatMap((item) =>
        item.reason === 'previously-published' ? [item.target.id] : [],
      ),
    },
  };
}

/** 产物相对路径必须落在 dist 内；compose 已由 schema 保证，这里是最后一道闸。 */
export function safeRelative(path: string): string {
  const normalized = path.replace(/\\/gu, '/');
  if (normalized.startsWith('/') || normalized.split('/').includes('..')) {
    throw new Error(`产物路径越界：${path}`);
  }
  return normalized;
}

export function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}

export function stampOf(date: Date): string {
  // 只留数字：既满足 `<locale>-<timestamp>` 的命名，又不带 Windows 路径禁用字符（§2）。
  return date.toISOString().replace(/[^0-9]/gu, '');
}

function totalWarnings(manifest: Pick<SiteManifest, 'warnings'>): number {
  return Object.values(manifest.warnings).reduce((sum, count) => sum + count, 0);
}

export function distinctLocales(artifacts: readonly ArtifactRecord[]): string {
  return dedupe(artifacts.map((artifact) => artifact.locale)).join(', ');
}

export function dedupe(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function tailOf(text: string): string {
  return text.trim().split('\n').slice(-3).join('\n');
}

export function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** 人看的进度只走 stderr（§3.2）；`--quiet` 时静默，stdout 只留一个 JSON。 */
export function note(ctx: CommandContext, quiet: boolean, text: string): void {
  if (!quiet) {
    ctx.deps.stderr(text);
  }
}
