/**
 * `psb check` —— 只读检查（`docs/specs/skill-commands.md` §5.2）。
 *
 * 三条硬性质写死在代码里：
 * 1. **不写盘、不提交、不取锁**（§5.2「写：一个字节都不写」、§4.2）：写权限只作为值呈现，
 *    所以这里调 `resolveWritePermission`（只判定）而不是 `withWriteLock`（它会写 `.lock`）；
 * 2. 退出码只看结论（§3.3）：`runChecks` 已经算好 `exitCode`，本文件不重新判「有没有 fail」；
 * 3. `psb verify` 不是另一条命令，只是 `options.asVerify` 让 stdout 里的 `command` 变一下
 *    （§2.1 别名条款）——规则、值形状、退出码走同一条代码路径，绝不 fork 实现。
 *
 * `--level publish` 且 `dist/` 不存在不是错误（§5.2 末条）：CHK-12 自己给出 `verdict: 'stale'`
 * 与 `build.stale`，本文件只把 `artifactPresent: false` 一并写进值里，让调用方能解释
 * 「为什么 stale」而不必去猜目录状态。
 */

import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

import type {
  ArtifactAssetSnapshot,
  ArtifactFileFacts,
  ArtifactPageSnapshot,
  ArtifactSnapshot,
  ScopeHashes,
} from '@psb/checks';
import { SiteManifestV2Schema, type Diagnostic } from '@psb/core-schema';
import { sha256File, sha256Hex } from '@psb/media';
import { resolveWritePermission } from '@psb/project-io';
import { RENDER_CONTRACT_VERSION } from '@psb/site-runtime';
import { assembleReport } from '@psb/validation';

import type { CheckArgs, GlobalArgs } from '../args.js';
import { buildBlockCheckInput, buildCheckInput, readPrevPublishedWorkIds } from '../check-input.js';
import { isBlockProject, loadBlockSource } from '../block-source.js';
import {
  blockingDiagnostics,
  hasRuleCrashed,
  runChecks,
  summarize,
  type CheckLevel,
  type CheckRun,
} from '../check-run.js';
import type { EnvelopeConclusionSummary } from '../envelope.js';
import { envError, internalError, readonlyError, type CliFailure } from '../errors.js';
import { loadLayers, type ProjectLayers } from '../project.js';
import { loadPreset, type PresetLoad } from '../templates.js';

type LoadedBlockSource = Extract<Awaited<ReturnType<typeof loadBlockSource>>, { ok: true }>;
import { planLocale } from './build-shared.js';
import { loadBlockHistory, planBlockLocale } from './block-build.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

/** 用户模板目录名（`project-layout.md` §2：项目根的 `templates/` 覆盖内置模板）。 */
const TEMPLATES_DIR_NAME = 'templates';

/** 产物目录与站点清单文件名（`build-output.md` §2；这里只判存在性，不解析内容）。 */
const DIST_DIR_NAME = 'dist';
const SITE_MANIFEST_FILE_NAME = 'site-manifest.json';
const CHECK_READONLY_BUILD_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

/**
 * §5.2 的 `--level` 缺省值：`save,relation,source`（不含 `publish`）。
 *
 * 为什么要在这里兜一层：`selectRules` 把空数组读成「一条规则都不跑」，而契约把
 * 「没给 `--level`」读成默认三级。只读命令不该因为调用方少填一个字段就静默跑出
 * 零条结论——那会把「没检查」伪装成绿灯（§3.3 的退出码全靠结论说话）。
 */
const DEFAULT_LEVELS: readonly CheckLevel[] = ['save', 'relation', 'source'];

/**
 * stdout 的值形状（§5.2 成功返回）。
 *
 * 键名是契约的一部分，`apps/*` 与外部智能体直接读，不能顺手改名或增删。
 * `readOnly` 与 `readonly` 同时存在是契约原样：前者陈述「本命令永不写盘」这一事实
 * （恒为 `true`），后者是 `--assert-writable` 口里的可写性布尔（`!writable`）。
 */
export interface CheckCommandValue {
  readonly level: readonly string[];
  readonly only: readonly string[];
  readonly conclusions: readonly EnvelopeConclusionSummary[];
  readonly diagnostics: readonly Diagnostic[];
  readonly counts: Readonly<Record<'error' | 'warning' | 'info', number>>;
  readonly readOnly: boolean;
  readonly readonly: boolean;
  readonly writable: boolean;
  readonly artifactPresent: boolean;
  readonly session?: string;
  /**
   * 发布级升级判定（ADR-0053 §2.2-2 / D-192）：`--level publish` 且命中「曾公开一图
   * 组照」时出现且非空，其余情况整键省略（不是空数组）。只承载判定、不承载诊断——
   * 每一项的 `(code, target)` 必同时出现在 `conclusions[].diagnostics` 里（契约测试
   * 钉住，skill-commands.md §3.2 第 5 条：同一事实两处存放必分叉）；非空也不改退出码
   * （warning 永不改码，§3.3）——只读命令陈述的是「若现在发布这些件会被逐件挡下」。
   */
  readonly wouldBlock?: readonly {
    readonly code: string;
    readonly target: Diagnostic['target'];
    readonly reason: 'previously-published';
  }[];
}

/**
 * 跑检查（`check` 与 `verify` 共用）。
 *
 * `options.asVerify` 只影响人读进度前缀与 `main` 填进信封的 `command`，
 * 其余（规则集合、值形状、退出码）一字不差（§2.1）。
 */
export async function runCheck(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs; readonly check: CheckArgs },
  options: { readonly asVerify?: boolean } = {},
): Promise<CommandOutcome> {
  const { global, check } = input;
  const root = global.root;
  const label = options.asVerify === true ? 'verify' : 'check';

  /** 人读进度只走 stderr，且 `--quiet` 关闭（§3.2：stdout 只有一个 JSON）。 */
  const progress = (text: string): void => {
    if (!global.quiet) {
      ctx.deps.stderr(`psb: ${label} ${text}\n`);
    }
  };

  try {
    if (await isBlockProject(root)) return await runBlockProjectCheck(ctx, input);
    // 读入失败逐字带回（§5.2）：非项目 / zod 形状 ⇒ 2，`schemaVersion` 过高 ⇒ 6。
    // `loadLayers` 内部先跑 `versionGate`，所以这里不再单独判版本。
    const layers = await loadLayers(root);
    if (!layers.ok) {
      return failed(layers.failure);
    }

    const project = layers.value.project;
    const preset = await loadPreset({
      root,
      userTemplatesDir: join(root, TEMPLATES_DIR_NAME),
      preset: project.site.preset,
      renderContractVersion: RENDER_CONTRACT_VERSION,
      ...(ctx.deps.builtinTemplatesDir === undefined
        ? {}
        : { builtinTemplatesDir: ctx.deps.builtinTemplatesDir }),
    });

    const levels = resolveLevels(check);
    const checkInput = await buildCheckInput(layers.value, {
      root,
      templates: preset.snapshot,
      assetFullHash: levels.includes('publish'),
    });

    // §5.2 末条：`--level publish` 或 `--only CHK-12` 时 dist 不存在不是错误，是「过期」。
    // 产物存在时装配真实 ArtifactSnapshot（含流式哈希、路径越界防线、sitemap 与五 scope 指纹）。
    const artifactPresent = await hasArtifact(root, project.site.locales);
    const wantsArtifactCheck = levels.includes('publish') || check.only.includes('CHK-12');
    const artifact =
      wantsArtifactCheck && artifactPresent
        ? await loadArtifactSnapshotForCheck({
            ctx,
            root,
            locales: project.site.locales,
            sourceLocale: project.site.sourceLocale,
            v1: { layers: layers.value, preset },
          })
        : undefined;
    const effectiveCheckInput = artifact === undefined ? checkInput : { ...checkInput, artifact };

    // `inputs` 用 `loadLayers` 已算好的源文件摘要（`build-output.md` §4.3 的口径）；
    // `externalInputs` 留空：本命令没读 git 状态，不猜（`check-input.ts` 的 `gitClean` 同理）。
    const run: CheckRun = runChecks(effectiveCheckInput, {
      levels,
      only: check.only,
      inputs: layers.value.sourceFiles.map(({ path, sha256 }) => ({ path, sha256 })),
      externalInputs: [],
      checkedAt: ctx.deps.now().toISOString(),
      sha256Hex,
      ...(wantsArtifactCheck && !artifactPresent ? { artifactMissing: true } : {}),
    });

    // §3.4：规则自己抛异常是程序 bug（`check.rule_crashed`），不能混进「业务失败」的 exit 1。
    if (hasRuleCrashed(run)) {
      return failed(internalError('check'));
    }

    // §4.2 只做判定，不取锁、不等待：只读命令不该因为别人在写就失败。
    const permission = await resolveWritePermission(root, global.session);
    const writable = permission.ok && permission.value.writable;

    // ADR-0053 §2.2：发布级只读链把升级判定带进值里。判定复用 validation 的
    // assembleReport（D-038 的唯一 owner，与发布链同一份升级逻辑），事实复用发布链的
    // 同一投影 readPrevPublishedWorkIds——不写第二套读盘（§2.2-1）。缺省三级不进此分支：
    // 不注入、不读发布记录（§3-4）；记录缺失 / 损坏 / 形状不对 ⇒ 空集 ⇒ 整键省略。
    let wouldBlock: CheckCommandValue['wouldBlock'];
    if (levels.includes('publish')) {
      const publishedWorkIds = await readPrevPublishedWorkIds(
        root,
        project.site.locales,
        layers.value.works,
      );
      const upgrade = assembleReport({
        level: 'publish',
        diagnostics: run.diagnostics,
        previouslyPublishedWorkIds: [...publishedWorkIds],
      });
      const items = upgrade.blocking.flatMap((item) =>
        item.reason === 'previously-published'
          ? [{ code: item.code, target: item.target, reason: item.reason }]
          : [],
      );
      if (items.length > 0) {
        wouldBlock = items;
      }
    }

    const value: CheckCommandValue = {
      level: [...levels],
      only: [...check.only],
      conclusions: summarize(run.conclusions),
      diagnostics: run.diagnostics,
      counts: countSeverities(run.diagnostics),
      // §5.2「写：一个字节都不写」——这条恒真，不是从权限推出来的。
      readOnly: true,
      readonly: !writable,
      writable,
      artifactPresent,
      ...(wouldBlock === undefined ? {} : { wouldBlock }),
      ...(global.session === undefined ? {} : { session: global.session }),
    };

    progress(
      `完成：${value.counts.error} 错 / ${value.counts.warning} 警 / ${value.counts.info} 信息`,
    );

    // §5.2 参数表：`--assert-writable` 且不可写 ⇒ 3。它只改退出码与 `value.readonly`，
    // 不改诊断（检查已经全部跑完）；放在结论判定之前，因为这是调用方明确要求的断言。
    if (check.assertWritable && !writable) {
      return failed(readonlyError());
    }

    if (run.exitCode === 1) {
      // §5.2 点明了发布级「缺产物」时 `value.artifactPresent: false` —— 这条事实只在
      // 结论算完之后才存在，所以业务失败也把 `value` 带上（`diagnostics` 分支专有）。
      return failed({
        errorKind: 'diagnostics',
        diagnostics: blockingDiagnostics(run),
        value,
      });
    }

    // 成功时绝不自己打印 JSON：信封由 `main` 统一序列化（§3.2）。
    return succeeded(value);
  } catch (error) {
    if (!global.quiet) {
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      ctx.deps.stderr(`psb: ${label} 未完成：${detail}\n`);
    }
    return failed(failureForThrownError(error));
  }
}

async function runBlockProjectCheck(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs; readonly check: CheckArgs },
): Promise<CommandOutcome> {
  const { global, check } = input;
  const loaded = await loadBlockSource(global.root, {
    toolVersion: ctx.deps.appVersion,
    scanAllProjectBlocks: true,
    ...(ctx.deps.productionStyleFamilyRoots === undefined
      ? {}
      : { productionStyleFamilyRoots: ctx.deps.productionStyleFamilyRoots }),
    ...(ctx.deps.runtimeVendorRoots === undefined
      ? {}
      : { runtimeVendorRoots: ctx.deps.runtimeVendorRoots }),
  });
  if (!loaded.ok) return failed(loaded.failure);
  const levels = resolveLevels(check);
  const checkInput = await buildBlockCheckInput(
    loaded.snapshot,
    {
      locale: loaded.snapshot.project.site.sourceLocale,
      locales: loaded.snapshot.project.site.locales,
      purpose: 'production',
      sha256Hex,
    },
    { root: global.root, diagnostics: loaded.diagnostics, fullHash: levels.includes('publish') },
  );
  const artifactPresent = await hasArtifact(global.root, loaded.snapshot.project.site.locales);
  const wantsArtifactCheck = levels.includes('publish') || check.only.includes('CHK-12');
  const artifact =
    wantsArtifactCheck && artifactPresent
      ? await loadArtifactSnapshotForCheck({
          ctx,
          root: global.root,
          locales: loaded.snapshot.project.site.locales,
          sourceLocale: loaded.snapshot.project.site.sourceLocale,
          v2: loaded,
        })
      : undefined;
  const effectiveCheckInput = artifact === undefined ? checkInput : { ...checkInput, artifact };
  const run = runChecks(effectiveCheckInput, {
    levels,
    only: check.only,
    inputs: loaded.sourceFiles,
    checkedAt: ctx.deps.now().toISOString(),
    sha256Hex,
    artifactMissing: !artifactPresent,
  });
  const permission = await resolveWritePermission(global.root, global.session, 'block-project');
  const writable = permission.ok && permission.value.writable;
  const value: CheckCommandValue = {
    level: [...levels],
    only: [...check.only],
    conclusions: summarize(run.conclusions),
    diagnostics: run.diagnostics,
    counts: countSeverities(run.diagnostics),
    readOnly: true,
    readonly: !writable,
    writable,
    artifactPresent,
    ...(global.session === undefined ? {} : { session: global.session }),
  };
  if (hasRuleCrashed(run)) {
    return failed(internalError('check'));
  }
  if (check.assertWritable && !writable) return failed(readonlyError());
  return run.exitCode === 1
    ? failed({ errorKind: 'diagnostics', diagnostics: blockingDiagnostics(run), value })
    : succeeded(value);
}

/**
 * `--level` 的取值（§5.2）。缺省三级；显式含 `publish` 时跑**全四级**——checks.md §2
 * 「发布是独立的一轮完整检查，不继承预览结论」：发布级的升级判定（ADR-0053 §2.2-3）
 * 要求其依据的诊断（如 CHK-08 的 `work.series_single_member`）出现在本次
 * `conclusions[].diagnostics` 里，只跑 CHK-12 一条时 wouldBlock 永远无从命中。
 * 这与 Studio 发布面板同链的既有口径一致（state.ts 的 level='publish' 同样传全四级）。
 *
 * `--only` 赢过 `--level`（§5.2）由 `runChecks` 内部实现；这里只钉默认与发布级的展开。
 * `DiagnosticCategory` 与 `CheckLevel` 是同一组字面量（`core-schema/diagnostics.ts:17`），
 * 所以 `check.levels` 可以直接当 `readonly CheckLevel[]` 用，不需要断言。
 */
function resolveLevels(check: CheckArgs): readonly CheckLevel[] {
  if (check.levels.includes('publish')) {
    return ['save', 'relation', 'source', 'publish'];
  }
  return check.levels.length === 0 ? DEFAULT_LEVELS : check.levels;
}

/** 按 severity 计数（§5.2 值里的 `counts`）；warning / info 永不影响退出码（§3.3）。 */
function countSeverities(
  diagnostics: readonly Diagnostic[],
): Readonly<Record<'error' | 'warning' | 'info', number>> {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === 'error') {
      counts.error += 1;
    } else if (diagnostic.severity === 'warning') {
      counts.warning += 1;
    } else {
      counts.info += 1;
    }
  }
  return counts;
}

/**
 * `dist/<locale>/site-manifest.json` 是否至少存在一份（§5.2：`value.artifactPresent`）。
 *
 * 只 `stat` 不读内容：内容归 CHK-12，本文件只回答「有没有产物」。不存在不是错误
 * （§5.2 末条）；读盘故障同样按「没有」处理——把只读检查变成 env 失败会掩盖
 * 已经算好的结论，而退出码必须由结论决定（§3.3）。
 */
async function hasArtifact(root: string, locales: readonly string[]): Promise<boolean> {
  for (const locale of locales) {
    const manifestPath = join(root, DIST_DIR_NAME, locale, SITE_MANIFEST_FILE_NAME);
    try {
      if ((await stat(manifestPath)).isFile()) {
        return true;
      }
    } catch {
      // 不存在（ENOENT）就是「这个 locale 还没有产物」，继续看下一个。
    }
  }
  return false;
}

const ARTIFACT_HASH_CONCURRENCY = 8;

export function isSafeRelativeDistPath(raw: string): boolean {
  if (
    raw.length === 0 ||
    raw.includes('\0') ||
    raw.includes('\\') ||
    raw.startsWith('/') ||
    isAbsolute(raw)
  ) {
    return false;
  }
  return raw.split('/').every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

export async function resolveSafeDistFile(
  localeReal: string,
  relPath: string,
): Promise<string | null> {
  if (!isSafeRelativeDistPath(relPath)) {
    return null;
  }
  const abs = resolve(localeReal, ...relPath.split('/'));
  const rel = relative(localeReal, abs);
  if (rel.length === 0 || rel.startsWith('..') || isAbsolute(rel)) {
    return null;
  }
  const real = await realpath(abs).catch(() => null);
  if (real === null) {
    return null;
  }
  const realRel = relative(localeReal, real);
  if (realRel.length === 0 || realRel.startsWith('..') || isAbsolute(realRel)) {
    return null;
  }
  const info = await stat(real).catch(() => null);
  return info !== null && info.isFile() ? real : null;
}

async function hashFilesWithLimit(
  localeDirName: string,
  localeReal: string,
  relPaths: readonly string[],
): Promise<ArtifactFileFacts[]> {
  const unique = [...new Set(relPaths)];
  const results = new Array<ArtifactFileFacts>(unique.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const idx = cursor;
      cursor += 1;
      if (idx >= unique.length) {
        return;
      }
      const relPath = unique[idx]!;
      const artifactKey = `${localeDirName}/${relPath}`;
      const resolved = await resolveSafeDistFile(localeReal, relPath);
      if (resolved === null) {
        results[idx] = { path: artifactKey, exists: false };
        continue;
      }
      try {
        const [sha256, info] = await Promise.all([sha256File(resolved), stat(resolved)]);
        results[idx] = { path: artifactKey, exists: true, sha256, bytes: info.size };
      } catch {
        results[idx] = { path: artifactKey, exists: false };
      }
    }
  };

  const count = Math.min(ARTIFACT_HASH_CONCURRENCY, unique.length);
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

function readScopeHashes(raw: unknown): ScopeHashes | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const rec = raw as Record<string, unknown>;
  const scopes: {
    content?: string;
    assets?: string;
    project?: string;
    templates?: string;
    renderer?: string;
  } = {};
  for (const key of ['content', 'assets', 'project', 'templates', 'renderer'] as const) {
    if (typeof rec[key] === 'string') {
      scopes[key] = rec[key];
    }
  }
  return Object.keys(scopes).length > 0 ? scopes : undefined;
}

function extractSitemapLocs(xml: string): string[] {
  const locs: string[] = [];
  for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/giu)) {
    const raw = match[1]?.trim();
    if (raw === undefined || raw.length === 0) continue;
    let normalized = raw;
    try {
      const parsed = new URL(raw);
      normalized = parsed.pathname;
    } catch {
      // 相对地址保持原样
    }
    normalized = normalized
      .replace(/^\/+/u, '')
      .replace(/(?:^|\/)index\.html$/u, '')
      .replace(/\/+$/u, '');
    if (normalized.length > 0) {
      locs.push(normalized);
    }
  }
  return locs;
}

function corruptManifestSnapshot(locale: string): ArtifactSnapshot {
  const manifestRel = `${DIST_DIR_NAME}/${locale}/${SITE_MANIFEST_FILE_NAME}`;
  return {
    distDir: DIST_DIR_NAME,
    locale,
    manifestPath: manifestRel,
    files: [{ path: manifestRel, exists: true, sha256: 'corrupt-manifest' }],
    pages: [],
    assets: [{ assetId: 'manifest', path: manifestRel, sha256: 'valid-manifest' }],
    sitemapLocs: [],
  };
}

async function loadArtifactSnapshotForCheck(options: {
  readonly ctx: CommandContext;
  readonly root: string;
  readonly locales: readonly string[];
  readonly sourceLocale: string;
  readonly v1?: { readonly layers: ProjectLayers; readonly preset: PresetLoad };
  readonly v2?: LoadedBlockSource;
}): Promise<ArtifactSnapshot | undefined> {
  const orderedLocales = [
    options.sourceLocale,
    ...options.locales.filter((loc) => loc !== options.sourceLocale),
  ];
  let chosenLocale: string | undefined;
  let manifestText: string | undefined;
  for (const locale of orderedLocales) {
    const manifestPath = join(options.root, DIST_DIR_NAME, locale, SITE_MANIFEST_FILE_NAME);
    const info = await stat(manifestPath).catch(() => null);
    if (info !== null && info.isFile()) {
      chosenLocale = locale;
      manifestText = await readFile(manifestPath, 'utf8').catch(() => undefined);
      break;
    }
  }
  if (chosenLocale === undefined) {
    return undefined;
  }
  if (manifestText === undefined || manifestText.trim().length === 0) {
    return corruptManifestSnapshot(chosenLocale);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestText.replace(/^\uFEFF/u, ''));
  } catch {
    return corruptManifestSnapshot(chosenLocale);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return corruptManifestSnapshot(chosenLocale);
  }
  const rec = parsed as Record<string, unknown>;
  if (!Array.isArray(rec['pages']) || !Array.isArray(rec['assets'])) {
    return corruptManifestSnapshot(chosenLocale);
  }

  const localeDir = join(options.root, DIST_DIR_NAME, chosenLocale);
  const localeReal = await realpath(localeDir).catch(() => null);
  if (localeReal === null) {
    return corruptManifestSnapshot(chosenLocale);
  }
  const localeDirName = `${DIST_DIR_NAME}/${chosenLocale}`;
  const manifestRel = `${localeDirName}/${SITE_MANIFEST_FILE_NAME}`;

  const declaredPaths: string[] = [];
  const pages: ArtifactPageSnapshot[] = [];
  for (const entry of rec['pages']) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return corruptManifestSnapshot(chosenLocale);
    }
    const p = entry as Record<string, unknown>;
    const path = typeof p['path'] === 'string' ? p['path'] : '';
    if (path === '') {
      return corruptManifestSnapshot(chosenLocale);
    }
    declaredPaths.push(path);
    const address = typeof p['address'] === 'string' ? p['address'] : null;
    pages.push({
      path: `${localeDirName}/${path}`,
      pageId: typeof p['id'] === 'string' ? p['id'] : path,
      slug: address ?? path,
      address,
      indexable: p['indexable'] === true,
      ...(typeof p['sha256'] === 'string' ? { sha256: p['sha256'] } : {}),
      links: [],
    });
  }

  const assets: ArtifactAssetSnapshot[] = [];
  for (const entry of rec['assets']) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return corruptManifestSnapshot(chosenLocale);
    }
    const a = entry as Record<string, unknown>;
    const assetId = typeof a['assetId'] === 'string' ? a['assetId'] : '';
    const filesArr = Array.isArray(a['files']) ? a['files'] : [];
    for (const fileEntry of filesArr) {
      if (typeof fileEntry !== 'object' || fileEntry === null || Array.isArray(fileEntry)) {
        return corruptManifestSnapshot(chosenLocale);
      }
      const f = fileEntry as Record<string, unknown>;
      const path = typeof f['path'] === 'string' ? f['path'] : '';
      const sha256 = typeof f['sha256'] === 'string' ? f['sha256'] : '';
      if (path === '' || sha256 === '') {
        return corruptManifestSnapshot(chosenLocale);
      }
      declaredPaths.push(path);
      assets.push({ assetId, path: `${localeDirName}/${path}`, sha256 });
    }
  }

  if (Array.isArray(rec['resources'])) {
    for (const resEntry of rec['resources']) {
      if (typeof resEntry !== 'object' || resEntry === null || Array.isArray(resEntry)) {
        return corruptManifestSnapshot(chosenLocale);
      }
      const r = resEntry as Record<string, unknown>;
      const path = typeof r['path'] === 'string' ? r['path'] : '';
      const sha256 = typeof r['sha256'] === 'string' ? r['sha256'] : '';
      if (path === '' || sha256 === '') {
        return corruptManifestSnapshot(chosenLocale);
      }
      declaredPaths.push(path);
      assets.push({ assetId: `resource:${path}`, path: `${localeDirName}/${path}`, sha256 });
    }
  }

  const files = await hashFilesWithLimit(localeDirName, localeReal, declaredPaths);
  const sitemapXml = await readFile(join(localeDir, 'sitemap.xml'), 'utf8').catch(() => '');
  const sitemapLocs = sitemapXml.length > 0 ? extractSitemapLocs(sitemapXml) : [];
  const manifestScopes = readScopeHashes(rec['sourceFingerprints']);

  let currentScopes: ScopeHashes | undefined;
  if (manifestScopes !== undefined) {
    if (options.v1 !== undefined && options.v1.preset.bundle !== null) {
      const planned = await planLocale(options.ctx, {
        layers: options.v1.layers,
        bundle: options.v1.preset.bundle,
        buildId: CHECK_READONLY_BUILD_ID,
        locale: chosenLocale,
        sourceFiles: [...options.v1.layers.sourceFiles, ...options.v1.preset.sourceFiles],
        allowPartial: true,
        prevLocaleDir: localeDir,
      }).catch(() => null);
      if (planned !== null && planned.ok) {
        currentScopes = readScopeHashes(planned.value.manifest.sourceFingerprints);
      }
    } else if (options.v2 !== undefined) {
      try {
        const prevParsed = SiteManifestV2Schema.safeParse(parsed);
        const history = await loadBlockHistory(options.root);
        const planned = planBlockLocale(options.ctx, {
          snapshot: options.v2.snapshot,
          bundles: options.v2.bundles,
          ...(options.v2.runtimeVendors === undefined
            ? {}
            : { runtimeVendors: options.v2.runtimeVendors }),
          locale: chosenLocale,
          buildId: CHECK_READONLY_BUILD_ID,
          purpose: 'production',
          history,
          ...(prevParsed.success ? { previousManifest: prevParsed.data } : {}),
          verifySourceSnapshot: () => Promise.resolve(true),
        });
        if (planned.ok) {
          currentScopes = readScopeHashes(planned.value.manifest.sourceFingerprints);
        }
      } catch {
        currentScopes = undefined;
      }
    }
  }

  const basePath =
    typeof rec['site'] === 'object' &&
    rec['site'] !== null &&
    typeof (rec['site'] as Record<string, unknown>)['basePath'] === 'string'
      ? ((rec['site'] as Record<string, unknown>)['basePath'] as string)
      : '';

  return {
    distDir: DIST_DIR_NAME,
    basePath,
    locale: chosenLocale,
    manifestPath: manifestRel,
    files,
    pages,
    assets,
    sitemapLocs,
    ...(manifestScopes === undefined ? {} : { manifestScopes }),
    ...(currentScopes === undefined ? {} : { currentScopes }),
  };
}

/**
 * 把意外抛出的错误映射到 §3.4 的 `errorKind`。
 *
 * 读盘失败有明确原因（磁盘满、权限），能落到 `env` 的封闭 `reason` 上；
 * 其余一律当程序 bug（`internal`，退出码 5），不假装成业务失败。
 */
function failureForThrownError(error: unknown): CliFailure {
  const code = fsErrorCode(error);
  if (code === 'ENOSPC') {
    return envError({ reason: 'disk-full' });
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return envError({ reason: 'permission-denied' });
  }
  if (code !== null) {
    return envError({ reason: 'io-error' });
  }
  return internalError('check');
}

/** 取出 Node IO 错误的 `code`（不用 `as`：类型收窄由编译器证明）。 */
function fsErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return null;
  }
  return typeof error.code === 'string' ? error.code : null;
}
