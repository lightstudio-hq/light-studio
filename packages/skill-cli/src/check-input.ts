/**
 * `CheckInput` 的装配（`packages.md` §5.6 里 `checks` 要的只读事实）。
 *
 * 仓库里此前**没有**这层：`checks` 只吃内存快照，`validation` 只有 `assembleReport`，
 * 谁把 `ProjectLayers` 变成 `CheckInput` 没有归属（P3 手记里记为待补）。P4 的归属就是
 * 本文件——`skill-cli` 是唯一能读盘的地方，所以它也是唯一能造快照的地方。
 *
 * 三条纪律：
 * 1. 只搬事实，不做判决（判决全在 `checks` 的 12 个规则函数里）；
 * 2. 字段名一律照 `checks` 的 `*Snapshot`，不另起名字（否则等于第二份定义）；
 * 3. 快照里不带任何「人类文本」——诊断文案由 `i18n` 按 code 查表。
 */

import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import type { CheckInput, TemplateSnapshot } from '@psb/checks';
import type { Asset, Collection, Diagnostic, Module, Page, Work } from '@psb/core-schema';
import { MEDIA_ERROR_CODES, MediaError, sha256File } from '@psb/media';
import type { Project } from '@psb/project-io';
import type { StyleFindings } from '@psb/templates';
import { TOKEN_NAMES } from '@psb/ui-tokens';

import type { ProjectLayers } from './project.js';
import { composeBlockPages } from '@psb/compose';
import type {
  BlockSourceSnapshot,
  ResolveBlockOptions,
  ResolvedPageBlocks,
} from '@psb/core-schema';

const ASSET_CHECK_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) {
          return;
        }
        results[index] = await fn(items[index]!);
      }
    }),
  );
  return results;
}

export async function buildBlockCheckInput(
  snapshot: BlockSourceSnapshot,
  options: ResolveBlockOptions & { readonly locales?: readonly string[] },
  facts: {
    readonly root?: string;
    readonly diagnostics?: readonly Diagnostic[];
    readonly fullHash?: boolean;
  } = {},
): Promise<CheckInput> {
  const blockPages: readonly ResolvedPageBlocks[] = (options.locales ?? [options.locale]).flatMap(
    (locale) => composeBlockPages(snapshot, { ...options, locale }),
  );
  return {
    blockPages,
    ...(facts.diagnostics === undefined ? {} : { blockDiagnostics: facts.diagnostics }),
    project: {
      schemaVersion: 2,
      supportedSchemaVersion: 2,
      site: { ...snapshot.project.site, preset: '' },
      addresses: snapshot.project.addresses,
      navigation: snapshot.project.navigation.map((item) => ({
        pageId: item.pageId,
        order: item.order,
        label: toLocalizedText(item.label) ?? {},
      })),
    },
    pages: snapshot.pages.map((page) => {
      const titleLocalized = toLocalizedText(page.titleLocalized);
      return {
        id: page.id,
        kind: page.kind,
        parentId: page.parentId,
        title: page.title,
        ...(titleLocalized === undefined ? {} : { titleLocalized }),
        modules: [],
        inNavigation: page.inNavigation,
        order: page.order,
      };
    }),
    works: snapshot.works.map(toWorkSnapshot),
    assets: await mapWithConcurrency(snapshot.assets, ASSET_CHECK_CONCURRENCY, async (asset) => {
      const titleLocalized = toLocalizedText(asset.titleLocalized);
      return {
        id: asset.id,
        sha256: asset.sha256,
        width: asset.width,
        height: asset.height,
        title: asset.title,
        ...(titleLocalized === undefined ? {} : { titleLocalized }),
        originalPath: asset.originalPath,
        ...(asset.exif == null
          ? {}
          : {
              exif: {
                capturedAt: asset.exif.capturedAt,
                camera: asset.exif.camera,
              },
            }),
        ...(facts.root !== undefined
          ? { file: await assetFileFacts(facts.root, asset, facts.fullHash ?? false) }
          : {}),
      };
    }),
    collections: snapshot.collections.map(toCollectionSnapshot),
    templates: { missing: [] },
    tokenNames: TOKEN_NAMES,
    external: {},
    renderContractVersion: snapshot.renderContractVersion,
  };
}

/** 模块 → 快照。`intro` 不进快照：`checks` 不判它，规则也不该读无用字段。 */
function toModuleSnapshot(module: Module) {
  switch (module.type) {
    case 'catalog':
      return {
        type: 'catalog' as const,
        entries: module.entries.map((entry) => ({
          title: entry.title,
          target:
            entry.target.kind === 'page'
              ? { kind: 'page' as const, pageId: entry.target.pageId }
              : entry.target.kind === 'section'
                ? { kind: 'section' as const, index: entry.target.index }
                : { kind: 'missing' as const },
        })),
      };
    case 'section':
      return {
        type: 'section' as const,
        title: module.title,
        source:
          module.source.mode === 'follow'
            ? {
                mode: 'follow' as const,
                collectionId: module.source.collectionId,
                includeDescendants: module.source.includeDescendants,
              }
            : { mode: 'fixed' as const, workIds: module.source.workIds },
      };
    case 'gallery':
      return {
        type: 'gallery' as const,
        title: module.title,
        source:
          module.source.mode === 'follow'
            ? {
                mode: 'follow' as const,
                collectionId: module.source.collectionId,
                includeDescendants: module.source.includeDescendants,
              }
            : { mode: 'fixed' as const, workIds: module.source.workIds },
      };
  }
}

function toPageSnapshot(page: Page, project: Project) {
  const navEntry = project.navigation.find((item) => item.pageId === page.id);
  const titleLocalized = toLocalizedText(page.titleLocalized);
  return {
    id: page.id,
    kind: page.kind,
    parentId: page.parentId,
    title: page.title,
    ...(titleLocalized === undefined ? {} : { titleLocalized }),
    modules: page.modules.map(toModuleSnapshot),
    inNavigation: navEntry !== undefined,
    ...(navEntry === undefined ? {} : { order: navEntry.order }),
  };
}

function toSceneNotesLocalized(
  raw: Record<string, Partial<Record<string, string>>> | undefined,
): Readonly<Record<string, Readonly<Record<string, string>>>> | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const out: Record<string, Readonly<Record<string, string>>> = {};
  for (const [assetId, localized] of Object.entries(raw)) {
    const cleaned = toLocalizedText(localized);
    if (cleaned !== undefined) {
      out[assetId] = cleaned;
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

function toWorkSnapshot(work: Work) {
  const titleLocalized = toLocalizedText(work.titleLocalized);
  if (work.kind === 'single') {
    return {
      kind: 'single' as const,
      id: work.id,
      title: work.title,
      ...(titleLocalized === undefined ? {} : { titleLocalized }),
      createdAt: work.createdAt,
      assetId: work.assetId,
    };
  }
  const sceneNotesLocalized = toSceneNotesLocalized(work.sceneNotesLocalized);
  return {
    kind: 'series' as const,
    id: work.id,
    title: work.title,
    ...(titleLocalized === undefined ? {} : { titleLocalized }),
    createdAt: work.createdAt,
    members: work.members,
    coverAssetId: work.coverAssetId,
    ...(work.sceneNotes === undefined ? {} : { sceneNotes: work.sceneNotes }),
    ...(sceneNotesLocalized === undefined ? {} : { sceneNotesLocalized }),
  };
}

function toCollectionSnapshot(collection: Collection) {
  const nameLocalized = toLocalizedText(collection.nameLocalized);
  return {
    id: collection.id,
    parentId: collection.parentId,
    name: collection.name,
    ...(nameLocalized === undefined ? {} : { nameLocalized }),
    order: collection.order,
    workIds: collection.workIds,
  };
}

/**
 * 原件是否存在/可读（CHK-06 的 `file` 事实）；缺失不等于用户删除（checks.md §8 第 7 条）。
 *
 * `fullHash` 是发布级口径（checks.md §3：发布前对原图强制全量哈希一次）：读出字节算
 * sha256 放进 `file.sha256`，规则才比得出来。日常保存不传它——「size+mtime 一致就当没变」
 * 的快路径是日常保存不被 300 张图拖慢的前提，只有 publish 这一次性的动作付得起全量哈希。
 */
async function assetFileFacts(root: string, asset: Asset, fullHash: boolean) {
  // `originalPath` 已经是**相对项目根**的 `assets/originals/<sha>.<ext>`（`data-model.md` §4
  // 与夹具实测），不是相对 `assets/originals/`；再拼一次目录名会让 CHK-06 对任何项目都误报
  // `media.missing_original`。
  const absolute = join(root, asset.originalPath);
  try {
    const info = await stat(absolute);
    if (!info.isFile()) {
      return { exists: false };
    }
    if (!fullHash) {
      return { exists: true, readable: true, bytes: info.size };
    }
    const sha256 = await sha256File(absolute);
    return {
      exists: true,
      readable: true,
      bytes: info.size,
      sha256,
    };
  } catch (error) {
    // stat 失败按「不存在」；读得出来 stat、读不出字节才是「不可读」（发布级才走这条）。
    if (!fullHash) {
      return { exists: false };
    }
    const missing =
      (error instanceof MediaError && error.code === MEDIA_ERROR_CODES.missingFile) ||
      (error as NodeJS.ErrnoException).code === 'ENOENT';
    return missing ? { exists: false } : { exists: true, readable: false };
  }
}

/**
 * `core-schema` 的 `Localized<T>` 是 `Partial<Record<string, T>>`，而 `checks` 的
 * `LocalizedText` 是 `Readonly<Record<string, string>>`——两者在「缺键」的语义上不同。
 * 这里显式丢掉 `undefined` 值，不靠断言把两种形状混过去。
 */
function toLocalizedText(
  label: Readonly<Record<string, string | undefined>> | undefined,
): Readonly<Record<string, string>> | undefined {
  if (label === undefined) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [locale, text] of Object.entries(label)) {
    if (text !== undefined) {
      out[locale] = text;
    }
  }
  return out;
}

/**
 * 上一版发布记录里可供投影的字段（build-output.md §10 的 `blocking[]` / `excluded[]`）。
 * 记录不是真相源（§2）：这里只取「谁没进上一版产物」的两个列表，条目形状不对的
 * 逐条跳过；两个列表本身不是数组则整条记录按「没有」处理。
 */
interface PrevRecordFacts {
  readonly locale: string;
  readonly excluded: readonly unknown[];
  readonly blocking: readonly unknown[];
}

/**
 * 读上一版发布记录（ADR-0052 §2.2-1 的「上一版进了产物的作品 id」事实源）。
 *
 * 取哪份与 `/api/publish-record` 同口径（apps/studio/src/server/publish.ts:61-72）：
 * 按 `project.site.locales` 顺序取**第一份存在的** `dist/<locale>/publish-record.json`，
 * 只信 `publishId` 锚点；这份缺失 / JSON 损坏 / 形状不对一律按「没有发布过」收场——
 * 不再看后续语言、不报错（「缓存不是真相」口径，与 ADR-0048 `readPrevManifest` 同构）。
 *
 * 目录与文件名在本文件内字面拼装（`'dist'` / `'publish-record.json'`）：它们的权威
 * 常量在 `commands/build-shared.ts`（`DIST_DIR` / `PUBLISH_RECORD_FILE`），但本模块被它
 * 反向 import（`buildCheckInput`），引回来会成环；写错时发布升级流测试会当场失配。
 */
async function readFirstPrevRecord(
  root: string,
  locales: readonly string[],
): Promise<PrevRecordFacts | null> {
  for (const locale of locales) {
    const file = join(root, 'dist', locale, 'publish-record.json');
    if (!existsSync(file)) {
      continue;
    }
    try {
      const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return null;
      }
      const record = raw as Record<string, unknown>;
      const publishId = record['publishId'];
      if (typeof publishId !== 'string' || publishId === '') {
        return null;
      }
      const excluded = record['excluded'];
      const blocking = record['blocking'];
      if (!Array.isArray(excluded) || !Array.isArray(blocking)) {
        return null;
      }
      return { locale, excluded, blocking };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 「曾公开作品 id 集」投影（ADR-0052 §2.2-1；进没进产物以 build-output.md §10 为准）。
 *
 * 发布记录没有正向的「已发布清单」，只有没进产物的两个列表，所以用补集：**当前项目里
 * 的作品 − 上一版 `excluded[]` / `blocking[]` 的 work 目标 = 上一版进了产物的作品**。
 * 没有可用记录（首次发布、缺失、损坏、形状不对）⇒ 空集 ⇒ 发布级不升级任何结论。
 */
async function readManifestWorkIds(
  root: string,
  locale: string,
): Promise<ReadonlySet<string> | null> {
  const manifestPath = join(root, 'dist', locale, 'site-manifest.json');
  try {
    const raw: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return null;
    }
    const pages = (raw as Record<string, unknown>)['pages'];
    if (!Array.isArray(pages)) {
      return null;
    }
    const workIds = new Set<string>();
    for (const entry of pages) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const page = entry as Record<string, unknown>;
      if (page['kind'] === 'work' && typeof page['id'] === 'string') {
        workIds.add(page['id']);
      }
      const inputs = page['inputs'];
      if (Array.isArray(inputs)) {
        for (const item of inputs) {
          if (typeof item !== 'object' || item === null) {
            continue;
          }
          const path = (item as Record<string, unknown>)['path'];
          if (typeof path !== 'string') {
            continue;
          }
          const match = /^content\/works\/([^/]+)\.md$/u.exec(path);
          if (match?.[1] !== undefined) {
            workIds.add(match[1]);
          }
        }
      }
    }
    return workIds;
  } catch {
    return null;
  }
}

export async function readPrevPublishedWorkIds(
  root: string,
  locales: readonly string[],
  works: readonly { readonly id: string }[],
): Promise<ReadonlySet<string>> {
  const facts = await readFirstPrevRecord(root, locales);
  if (facts === null) {
    return new Set<string>();
  }
  const notPublished = new Set<string>();
  for (const entry of facts.excluded) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const item = entry as Record<string, unknown>;
    if (item['kind'] === 'work' && typeof item['id'] === 'string') {
      notPublished.add(item['id']);
    }
  }
  for (const entry of facts.blocking) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const item = entry as Record<string, unknown>;
    if (item['target'] === 'work' && typeof item['pageId'] === 'string') {
      notPublished.add(item['pageId']);
    }
  }
  const manifestWorkIds = await readManifestWorkIds(root, facts.locale);
  const published = new Set<string>();
  for (const work of works) {
    if (manifestWorkIds !== null) {
      if (manifestWorkIds.has(work.id) && !notPublished.has(work.id)) {
        published.add(work.id);
      }
    } else if (!notPublished.has(work.id)) {
      published.add(work.id);
    }
  }
  return published;
}

export interface CheckInputOptions {
  /** 项目根。 */
  readonly root: string;
  /** 模板快照（`templates.ts` 造的，成功或 `{missing}`）。 */
  readonly templates: TemplateSnapshot;
  /** 模板样式扫描结果；没有就省掉 `styleFindings` 字段（`checks` 里是可选的）。 */
  readonly styleFindings?: StyleFindings;
  /** `git status` 是否干净；不知道就不填（不猜）。 */
  readonly gitClean?: boolean;
  /** 发布级口径：CHK-06 的素材事实带全量 sha256（仅 publish 传；日常保存保持快路径）。 */
  readonly assetFullHash?: boolean;
}

/**
 * 造 `CheckInput`。
 *
 * `renderContractVersion` 由调用方从 `site-runtime` 传入（ADR-0016/D-072）：它决定
 * `templates` 快照是否与渲染器同版本，不能在这里硬编码。
 */
export async function buildCheckInput(
  layers: ProjectLayers,
  options: CheckInputOptions,
): Promise<CheckInput> {
  const { root, project } = { root: options.root, project: layers.project };

  const fullHash = options.assetFullHash === true;
  const assets = await mapWithConcurrency(layers.assets, ASSET_CHECK_CONCURRENCY, async (asset) => {
    const titleLocalized = toLocalizedText(asset.titleLocalized);
    return {
      id: asset.id,
      sha256: asset.sha256,
      width: asset.width,
      height: asset.height,
      title: asset.title,
      ...(titleLocalized === undefined ? {} : { titleLocalized }),
      originalPath: asset.originalPath,
      ...(asset.exif == null
        ? {}
        : {
            exif: {
              capturedAt: asset.exif.capturedAt,
              camera: asset.exif.camera,
            },
          }),
      file: await assetFileFacts(root, asset, fullHash),
    };
  });

  return {
    project: {
      schemaVersion: project.schemaVersion,
      site: {
        name: project.site.name,
        author: project.site.author,
        sourceLocale: project.site.sourceLocale,
        locales: project.site.locales,
        preset: project.site.preset,
      },
      addresses: project.addresses,
      navigation: project.navigation.map((item) => {
        const label = toLocalizedText(item.label);
        return {
          pageId: item.pageId,
          ...(label === undefined ? {} : { label }),
          order: item.order,
        };
      }),
    },
    works: layers.works.map(toWorkSnapshot),
    pages: layers.pages.map((page) => toPageSnapshot(page, project)),
    assets,
    collections: layers.collections.map(toCollectionSnapshot),
    templates: options.templates,
    tokenNames: TOKEN_NAMES,
    external: options.gitClean === undefined ? {} : { gitClean: options.gitClean },
  };
}
