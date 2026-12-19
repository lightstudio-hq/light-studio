/**
 * `composeSite`：把一个语言的页面、作品与素材编排成 `ComposedSite`（L6，ADR-0016 / D-073）。
 *
 * 两阶段构建的前半段：只产出**骨架 manifest**——`pages[]` 还没有 `bytes` / `sha256`，
 * 也没有 `builtAt` / `warnings`；页面字节要等 `site-runtime` 渲染完再由
 * `finalizeManifest` 回填（D-073）。
 *
 * 纯函数：不读盘、不写盘、不看时钟；`sha256Hex` 由调用方注入（ADR-0008 / D-051）。
 */
import type {
  Asset,
  AssetArtifact,
  AssetArtifactFile,
  CatalogEntry,
  ComposedCatalogEntry,
  ComposedImage,
  ComposedModuleData,
  ComposedNavEntry,
  ComposedPage,
  ComposedSite,
  ComposedWork,
  ComposeInput,
  DeletedWorkLanding,
  Diagnostic,
  HreflangEntry,
  Module,
  Page,
  PageArtifact,
  PageArtifactKind,
  PageArtifactSkeleton,
  PageKind,
  Project,
  ScopedSourceFile,
  SiteManifestSkeleton,
  SourceFileDigest,
  Work,
  BlockSourceSnapshot,
  ResolveBlockOptions,
  ResolvedPageBlocks,
  PageV2,
} from '@psb/core-schema';
import { effectiveAssetDimensions, normalizeFocalPoint, pageArtifactPath } from '@psb/core-schema';
import { pageDigest, scopeDigest } from '@psb/project-io';

import { resolveEntityTitle } from './block-inputs.js';
import {
  expandModule,
  expandWork,
  indexEntities,
  workAssetReferences,
  type EntityIndex,
} from './closure.js';
import { diagnostic, moduleTarget } from './diagnostics.js';
import { computeSourceFingerprints } from './fingerprints.js';
import { pageSkeleton } from './page-artifact.js';
import { err, ok, type Result } from './result.js';
import { resolvePageBlocks } from './resolve-blocks.js';

export function composeBlockPages(
  snapshot: BlockSourceSnapshot,
  options: ResolveBlockOptions,
): ResolvedPageBlocks[] {
  const pages = snapshot.pages
    .filter(
      (page) =>
        page.kind !== 'detail-preset' && !(snapshot.exclude?.pageIds.includes(page.id) ?? false),
    )
    .map((page) => resolvePageBlocks(page, snapshot, options));
  const preset = snapshot.pages.find((page) => page.kind === 'detail-preset');
  for (const work of snapshot.works) {
    if (
      snapshot.exclude?.workIds.includes(work.id) ||
      !snapshot.project.addresses[options.locale]?.[work.id]
    )
      continue;
    const detailTitle = resolveEntityTitle(
      work.title,
      work.titleLocalized,
      options.locale,
      snapshot.project.site.sourceLocale,
    );
    const detail: PageV2 = {
      id: work.id,
      kind: 'detail-preset',
      parentId: null,
      title: work.title,
      ...(work.titleLocalized === undefined ? {} : { titleLocalized: work.titleLocalized }),
      intro: {},
      inNavigation: false,
      order: 0,
      withdrawn: work.withdrawn,
      layout: preset?.layout ?? {
        mode: 'blocks',
        chrome: { navigation: 'neutral', footer: 'neutral' },
        blocks: [
          {
            source: 'system',
            instanceId: work.id,
            blockId: 'system.legacy-module',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: {},
            legacyPayload: {
              type: 'gallery',
              title: detailTitle,
              source: { mode: 'fixed', workIds: [work.id] },
            },
          },
        ],
      },
    };
    pages.push(resolvePageBlocks(detail, snapshot, { ...options, currentWorkId: work.id }));
  }
  return pages;
}

function comparePaths(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(comparePaths);
}

/** 产物根下的页面路径：首页 `index.html`，其余（含旧地址页/撤下页）`<slug>/index.html`。 */
interface ComposeContext {
  readonly project: Project;
  readonly locale: string;
  readonly addresses: Readonly<Record<string, string>>;
  readonly index: EntityIndex;
  readonly assetFiles: Readonly<Record<string, AssetArtifactFile[]>> | undefined;
}

/** 所有语言里同 id 且已发布地址的条目，按 locale 升序；含自身（D-018 / D-021）。 */
function hreflangEntries(project: Project, entityId: string): HreflangEntry[] {
  const entries: HreflangEntry[] = [];
  for (const locale of [...project.site.locales].sort(comparePaths)) {
    const address = project.addresses[locale]?.[entityId];
    if (address !== undefined && address !== '') {
      entries.push({ locale, address });
    }
  }
  return entries;
}

/**
 * 产物里一张派生图的路径（`build-output.md` §3.2：`assets/<sha12>-<w>.<ext>`，内容寻址）。
 *
 * 项目里的派生图在 `assets/public/<sha>/<w>.webp`（`project-layout.md` §5），产物里换成
 * 短名同内容寻址——图一变哈希就变、文件名跟着变，缓存自然失效；两个目录的映射只在这里
 * 发生一次，`build` 搬文件时按同一口径落盘（D-099）。
 */
function artifactPathOf(asset: Asset, file: AssetArtifactFile): string {
  return `assets/${asset.sha256.slice(0, 12)}-${String(file.w)}.${file.format}`;
}

function projectLocalizedWork(work: Work, locale: string, sourceLocale: string): Work {
  const title = resolveEntityTitle(work.title, work.titleLocalized, locale, sourceLocale);
  if (work.kind === 'single') {
    return title === work.title ? work : { ...work, title };
  }
  if (work.sceneNotesLocalized === undefined) {
    return title === work.title ? work : { ...work, title };
  }
  const nextNotes: Record<string, string> = { ...work.sceneNotes };
  let notesChanged = false;
  for (const [assetId, localizedMap] of Object.entries(work.sceneNotesLocalized)) {
    const primaryNote = work.sceneNotes[assetId];
    const resolvedNote = resolveEntityTitle(primaryNote ?? '', localizedMap, locale, sourceLocale);
    if (primaryNote === undefined && resolvedNote === '') {
      continue;
    }
    if (nextNotes[assetId] !== resolvedNote) {
      nextNotes[assetId] = resolvedNote;
      notesChanged = true;
    }
  }
  if (title === work.title && !notesChanged) {
    return work;
  }
  return {
    ...work,
    title,
    ...(notesChanged ? { sceneNotes: nextNotes } : {}),
  };
}

function toComposedImage(asset: Asset, ctx: ComposeContext): ComposedImage {
  const dims = effectiveAssetDimensions(asset);
  const files = [...(ctx.assetFiles?.[asset.id] ?? [])]
    .sort((left, right) => left.w - right.w || left.format.localeCompare(right.format))
    .map((file) => ({
      ...file,
      path: artifactPathOf(asset, file),
    }));
  const fullCandidate = [...files]
    .sort((left, right) => {
      if (right.w !== left.w) return right.w - left.w;
      const rank = (fmt: 'avif' | 'webp' | 'jpeg'): number =>
        fmt === 'webp' ? 0 : fmt === 'jpeg' ? 1 : 2;
      return rank(left.format) - rank(right.format);
    })
    .at(0);
  return {
    assetId: asset.id,
    sha256: asset.sha256,
    width: dims.width,
    height: dims.height,
    alt: resolveEntityTitle(
      asset.title,
      asset.titleLocalized,
      ctx.locale,
      ctx.project.site.sourceLocale,
    ),
    files,
    ...(asset.rotation === undefined ? {} : { rotation: asset.rotation }),
    ...(asset.focalPoint === undefined
      ? {}
      : { focalPoint: normalizeFocalPoint(asset.focalPoint) }),
    ...(asset.ambientColors === undefined
      ? {}
      : { ambientColors: { top: asset.ambientColors.top, bottom: asset.ambientColors.bottom } }),
    ...(fullCandidate === undefined ? {} : { fullImage: fullCandidate.path }),
  };
}

function imageOf(assetId: string, ctx: ComposeContext): ComposedImage | null {
  const asset = ctx.index.assets.get(assetId);
  return asset === undefined ? null : toComposedImage(asset, ctx);
}

/** 一件作品在渲染期的视图；`assetIds` 是它在本次构建里实际用到的图（已去重升序）。 */
interface ComposedWorkView {
  readonly composed: ComposedWork;
  readonly assetIds: string[];
}

function composeWork(work: Work, ctx: ComposeContext): ComposedWorkView {
  const detailAddress = ctx.addresses[work.id];
  const publishedAddress =
    detailAddress === undefined || detailAddress === '' ? null : detailAddress;
  const images: ComposedImage[] = [];
  if (work.kind === 'single') {
    const image = imageOf(work.assetId, ctx);
    if (image !== null) {
      images.push(image);
    }
  } else {
    for (const memberId of work.members) {
      const image = imageOf(memberId, ctx);
      if (image !== null) {
        images.push(image);
      }
    }
  }
  const firstImage = images[0] ?? null;
  const cover: ComposedImage | null =
    work.kind === 'series' && work.coverAssetId !== null
      ? (imageOf(work.coverAssetId, ctx) ?? firstImage)
      : firstImage;
  const assetIds = uniqueSorted(
    workAssetReferences(work)
      .map((reference) => reference.assetId)
      .filter((assetId) => ctx.index.assets.has(assetId)),
  );
  return {
    composed: {
      work: projectLocalizedWork(work, ctx.locale, ctx.project.site.sourceLocale),
      cover,
      images,
      detailAddress: publishedAddress,
      detailPath: publishedAddress === null ? null : pageArtifactPath(publishedAddress),
    },
    assetIds,
  };
}

interface ResolvedTarget {
  readonly address: string | null;
  readonly path: string | null;
}

function resolveCatalogTarget(
  entry: CatalogEntry,
  page: Page,
  moduleIndex: number,
  entryIndex: number,
  ctx: ComposeContext,
  warnings: Diagnostic[],
): ResolvedTarget {
  const warn = (): void => {
    warnings.push(
      diagnostic('page.catalog_target_missing', moduleTarget(page.id, moduleIndex), {
        pageId: page.id,
        moduleIndex,
        entryIndex,
        entryTitle: entry.title,
      }),
    );
  };

  if (entry.target.kind === 'missing') {
    warn();
    return { address: null, path: null };
  }
  if (entry.target.kind === 'section') {
    const address = ctx.addresses[page.id];
    if (address === undefined || address === '') {
      return { address: null, path: null };
    }
    return { address, path: pageArtifactPath(address) };
  }

  const targetPage = ctx.index.pages.get(entry.target.pageId);
  if (targetPage === undefined || ctx.index.excludedPages.has(entry.target.pageId)) {
    warn();
    return { address: null, path: null };
  }
  if (targetPage.withdrawn) {
    // 撤下页的地址还在，但内容已经不可见；目录项指过去只会看到撤下说明，按缺目标处理。
    warn();
    return { address: null, path: null };
  }
  const address = ctx.addresses[entry.target.pageId];
  if (address === undefined || address === '') {
    // 目标页在本语言未发布是正常翻译缺口（D-021），不猜地址也不告警。
    return { address: null, path: null };
  }
  return { address, path: pageArtifactPath(address) };
}

interface ModuleDataResult {
  readonly data: ComposedModuleData;
  readonly warnings: Diagnostic[];
}

/**
 * 目录项的 `count`：目标页跟合集时给该合集的作品数，其余一律 `null`（ADR-0017 / D-078）。
 *
 * 只在 `showCount` 为 true 时会被渲染层使用；这里不做「是否显示」的判断，避免两处各判一次。
 */
function resolveCatalogCount(target: CatalogEntry['target'], ctx: ComposeContext): number | null {
  if (target.kind !== 'page') {
    return null;
  }
  const page = ctx.index.pages.get(target.pageId);
  if (page === undefined || ctx.index.excludedPages.has(target.pageId)) {
    return null;
  }
  const module = page.modules.find((candidate) => candidate.type !== 'catalog');
  if (module === undefined || module.source.mode !== 'follow') {
    return null;
  }
  const collection = ctx.index.collections.get(module.source.collectionId);
  if (
    collection === undefined ||
    // 撤下的合集不可数（站点不出现，ADR-0041 / D-179），按「算不出」处理。
    ctx.index.withdrawnCollections.has(collection.id)
  ) {
    return null;
  }
  // 计数也按排除与撤下后的集合算（ADR-0031 / D-162、ADR-0041 / D-179）：
  // 目录上的数字不能把被排除或撤下的作品算进去。
  return collection.workIds.filter(
    (workId) => !ctx.index.excludedWorks.has(workId) && !ctx.index.withdrawnWorks.has(workId),
  ).length;
}

function composeModuleData(
  module: Module,
  expansionWorkIds: readonly string[],
  page: Page,
  moduleIndex: number,
  ctx: ComposeContext,
): ModuleDataResult {
  if (module.type === 'catalog') {
    const warnings: Diagnostic[] = [];
    const entries: ComposedCatalogEntry[] = module.entries.map((entry, entryIndex) => {
      const target = resolveCatalogTarget(entry, page, moduleIndex, entryIndex, ctx, warnings);
      return {
        title: entry.title,
        intro: entry.intro,
        showCount: entry.showCount,
        targetAddress: target.address,
        targetPath: target.path,
        count: resolveCatalogCount(entry.target, ctx),
        image:
          entry.imageAssetId === null || !ctx.index.assets.has(entry.imageAssetId)
            ? null
            : imageOf(entry.imageAssetId, ctx),
      };
    });
    return { data: { type: 'catalog', entries, works: [] }, warnings };
  }

  const works: ComposedWork[] = [];
  for (const workId of expansionWorkIds) {
    const work = ctx.index.works.get(workId);
    if (work !== undefined) {
      works.push(composeWork(work, ctx).composed);
    }
  }
  return { data: { type: module.type, entries: [], works }, warnings: [] };
}

interface PageInputRefs {
  readonly page: Page | null;
  readonly workIds: readonly string[];
  readonly assetIds: readonly string[];
  readonly includeAssetsJson: boolean;
  readonly includeCollectionsJson: boolean;
}

/**
 * 一页的输入集合（build-output.md §4.4）：模板 + `project.json` + 本页内容链
 * （页面 → 合集 → 作品 → 素材）。只取 `sourceFiles` 里真实存在的条目，按 path 升序。
 */
function pickPageInputs(
  sourceFiles: readonly ScopedSourceFile[],
  refs: PageInputRefs,
  ctx: ComposeContext,
): SourceFileDigest[] {
  const wanted = new Set<string>();
  for (const file of sourceFiles) {
    if (file.scope === 'templates' || file.scope === 'project') {
      wanted.add(file.path);
    }
  }
  if (refs.page !== null) {
    wanted.add(`content/pages/${refs.page.id}.md`);
  }
  for (const workId of refs.workIds) {
    wanted.add(`content/works/${workId}.md`);
  }
  for (const assetId of refs.assetIds) {
    const asset = ctx.index.assets.get(assetId);
    if (asset !== undefined) {
      wanted.add(asset.originalPath);
    }
  }
  if (refs.includeAssetsJson) {
    wanted.add('content/assets.json');
  }
  if (refs.includeCollectionsJson) {
    wanted.add('content/collections.json');
  }

  const byPath = new Map<string, SourceFileDigest>();
  for (const file of sourceFiles) {
    if (wanted.has(file.path) && !byPath.has(file.path)) {
      byPath.set(file.path, { path: file.path, sha256: file.sha256 });
    }
  }
  return [...byPath.values()].sort((left, right) => comparePaths(left.path, right.path));
}

function buildAssetArtifacts(
  assetIds: readonly string[],
  usedBy: ReadonlyMap<string, readonly string[]>,
  ctx: ComposeContext,
): AssetArtifact[] {
  const artifacts: AssetArtifact[] = [];
  for (const assetId of uniqueSorted(assetIds)) {
    const asset = ctx.index.assets.get(assetId);
    if (asset === undefined) {
      continue;
    }
    const dims = effectiveAssetDimensions(asset);
    artifacts.push({
      assetId: asset.id,
      sha256: asset.sha256,
      width: dims.width,
      height: dims.height,
      // 与页面里引用的路径同一口径（`artifactPathOf`），否则清单与 HTML 各说各话（D-099）。
      files: [...(ctx.assetFiles?.[asset.id] ?? [])]
        .sort((left, right) => left.w - right.w || left.format.localeCompare(right.format))
        .map((file) => ({ ...file, path: artifactPathOf(asset, file) })),
      usedBy: [...(usedBy.get(asset.id) ?? [])],
    });
  }
  return artifacts;
}

interface MovedAliasSpec {
  readonly id: string;
  readonly address: string;
  readonly path: string;
  readonly title: string;
  readonly layout: PageKind;
  readonly target: { address: string; path: string; title: string };
}

function movedAliasPage(
  spec: MovedAliasSpec,
  ctx: ComposeContext,
  inputs: SourceFileDigest[],
  sha256Hex: (bytes: Uint8Array) => string,
): ComposedPage {
  return {
    id: spec.id,
    kind: 'moved-alias',
    address: spec.address,
    path: spec.path,
    title: spec.title,
    locale: ctx.locale,
    sourceLocale: ctx.project.site.sourceLocale,
    indexable: false,
    layout: spec.layout,
    page: null,
    work: null,
    modules: [],
    moduleData: [],
    hreflang: [],
    movedFrom: spec.address,
    movedTo: spec.target,
    inputs,
    inputDigest: pageDigest(inputs, sha256Hex),
    blocking: [],
  };
}

interface WithdrawnLandingSpec {
  readonly id: string;
  readonly address: string;
  readonly title: string;
  readonly layout: PageKind;
  readonly hreflang: HreflangEntry[];
}

/**
 * 「此页已撤下」落点页（build-output.md §9、ADR-0041 §2.1）：删除页面的旧地址与
 * 撤下作品的详情地址共用的产物形态——无去向按钮、`indexable: false`、不进导航。
 * `work` 只在撤下作品时携带（实体仍在），删除页面实体已进回收区、恒为 `null`。
 */
function withdrawnLandingPage(
  spec: WithdrawnLandingSpec,
  ctx: ComposeContext,
  inputs: SourceFileDigest[],
  sha256Hex: (bytes: Uint8Array) => string,
  work: Work | null,
): ComposedPage {
  return {
    id: spec.id,
    kind: 'withdrawn',
    address: spec.address,
    path: pageArtifactPath(spec.address),
    title: spec.title,
    locale: ctx.locale,
    sourceLocale: ctx.project.site.sourceLocale,
    indexable: false,
    layout: spec.layout,
    page: null,
    work,
    modules: [],
    moduleData: [],
    hreflang: spec.hreflang,
    movedFrom: null,
    movedTo: null,
    inputs,
    inputDigest: pageDigest(inputs, sha256Hex),
    blocking: [],
  };
}

interface PageDraft {
  readonly composed: ComposedPage;
  readonly workIds: string[];
  readonly assetIds: string[];
  readonly hasFollow: boolean;
}

/**
 * 删除作品落点的去向解析（ADR-0038 §2.4「回原归属」；映射以 `data-model.md` §5/§6.1
 * 为准，站长 2026-10-21 拍板写死）：
 *
 * ① 单图作品的照片是某组照成员 → 该组照详情（works 顺序第一个；组照撤下/排除时
 *    跳过——撤下详情只剩说明页，排除作品在产物里没有地址）；
 * ② 否则按删除时点快照的所属合集顺序，取第一个「仍有页面 follow 它」的合集，呈现页
 *    取 pages 顺序第一个——多页引用同一合集的最小取值，ROADMAP §4 执行条目 2 已定
 *    不回炉拍板（页面同样跳过撤下/排除）；
 * ③ 都解析不出 → `null`，落点退化为无去向说明页。
 *
 * 候选在本语言没有地址（D-021 未发布）等同不可用，继续试下一候选；解析基于**当前**
 * 内容而非删除时点快照（快照只用于合集顺序），代码注释登记，待契约实现轮并入 §5 复核。
 */
function resolveDeletedWorkTarget(
  deleted: DeletedWorkLanding,
  ctx: ComposeContext,
): { readonly address: string; readonly path: string; readonly title: string } | null {
  const addressOf = (entityId: string): string | null => {
    const address = ctx.addresses[entityId];
    return address === undefined || address === '' ? null : address;
  };
  if (deleted.assetId !== null) {
    for (const work of ctx.index.works.values()) {
      if (work.kind !== 'series' || !work.members.includes(deleted.assetId)) {
        continue;
      }
      if (ctx.index.withdrawnWorks.has(work.id) || ctx.index.excludedWorks.has(work.id)) {
        continue;
      }
      const address = addressOf(work.id);
      if (address !== null) {
        return {
          address,
          path: pageArtifactPath(address),
          title: resolveEntityTitle(
            work.title,
            work.titleLocalized,
            ctx.locale,
            ctx.project.site.sourceLocale,
          ),
        };
      }
    }
  }
  for (const collectionId of deleted.collectionIds) {
    if (!ctx.index.collections.has(collectionId)) {
      // 合集自身也已删除或不存在：呈现页无从谈起，试下一候选。
      continue;
    }
    for (const page of ctx.index.pages.values()) {
      if (page.withdrawn || ctx.index.excludedPages.has(page.id)) {
        continue;
      }
      const follows = page.modules.some(
        (module) =>
          module.type !== 'catalog' &&
          module.source.mode === 'follow' &&
          module.source.collectionId === collectionId,
      );
      if (!follows) {
        continue;
      }
      const address = addressOf(page.id);
      if (address !== null) {
        return {
          address,
          path: pageArtifactPath(address),
          title: resolveEntityTitle(
            page.title,
            page.titleLocalized,
            ctx.locale,
            ctx.project.site.sourceLocale,
          ),
        };
      }
    }
  }
  return null;
}

/**
 * 编排一个语言的全部页面、详情页、旧地址页与素材产物（D-070 / D-073）。
 *
 * 只有「语言未声明」是整体失败；内容侧引用缺失记在页面的 `blocking` 上，
 * 页面照常产出（D-067）。
 */
export function composeSite(input: ComposeInput): Promise<Result<ComposedSite>> {
  return Promise.resolve(buildComposedSite(input));
}

function buildComposedSite(input: ComposeInput): Result<ComposedSite> {
  const { project, locale } = input;
  if (!project.site.locales.includes(locale)) {
    return err([
      diagnostic(
        'project.locale_not_declared',
        { kind: 'project', id: 'project' },
        {
          locale,
          declared: [...project.site.locales],
          path: 'project.json',
        },
      ),
    ]);
  }

  const index = indexEntities(input);
  const addresses = project.addresses[locale] ?? {};
  const ctx: ComposeContext = {
    project,
    locale,
    addresses,
    index,
    assetFiles: input.assetFiles,
  };
  const sourceLocale = project.site.sourceLocale;

  const warnings: Diagnostic[] = [];
  const blocking: Diagnostic[] = [];
  const pageDrafts: PageDraft[] = [];
  const usedBy = new Map<string, Set<string>>();
  const siteWorkIds = new Set<string>();
  const siteAssetIds = new Set<string>();
  const siteCollectionIds = new Set<string>();
  let selectedPageCount = 0;

  const markUsed = (pageId: string, assetIds: readonly string[]): void => {
    for (const assetId of assetIds) {
      siteAssetIds.add(assetId);
      const owners = usedBy.get(assetId) ?? new Set<string>();
      owners.add(pageId);
      usedBy.set(assetId, owners);
    }
  };

  const aliasInputs = pickPageInputs(
    input.sourceFiles,
    {
      page: null,
      workIds: [],
      assetIds: [],
      includeAssetsJson: false,
      includeCollectionsJson: false,
    },
    ctx,
  );

  for (const page of input.pages) {
    if (index.excludedPages.has(page.id)) {
      // 发布级排除：不进 HTML / manifest / 导航，地址不输出（ADR-0031 / D-162）。
      continue;
    }
    const address = addresses[page.id];
    if (address === undefined || address === '') {
      // 没有本语言地址 = 这个语言没有发布此页（D-021），不生成产物也不报错。
      continue;
    }
    selectedPageCount += 1;
    const hreflang = hreflangEntries(project, page.id);
    const pageBlocking: Diagnostic[] = [];
    const pageWarnings: Diagnostic[] = [];
    const moduleData: ComposedModuleData[] = [];
    const workIds: string[] = [];
    const assetIds: string[] = [];
    let hasFollow = false;

    if (!page.withdrawn) {
      page.modules.forEach((module, moduleIndex) => {
        const expansion = expandModule(module, page.id, moduleIndex, index);
        pageBlocking.push(...expansion.diagnostics);
        for (const workId of expansion.workIds) {
          if (!workIds.includes(workId)) {
            workIds.push(workId);
          }
          siteWorkIds.add(workId);
        }
        for (const assetId of expansion.assetIds) {
          if (!assetIds.includes(assetId)) {
            assetIds.push(assetId);
          }
        }
        for (const collectionId of expansion.collectionIds) {
          siteCollectionIds.add(collectionId);
        }
        if (module.type !== 'catalog' && module.source.mode === 'follow') {
          hasFollow = true;
        }
        const result = composeModuleData(module, expansion.workIds, page, moduleIndex, ctx);
        moduleData.push(result.data);
        pageWarnings.push(...result.warnings);
      });
    }

    const kind: PageArtifactKind = page.withdrawn ? 'withdrawn' : 'page';
    const path = pageArtifactPath(address);
    const inputs = pickPageInputs(
      input.sourceFiles,
      {
        page,
        workIds,
        assetIds,
        includeAssetsJson: assetIds.length > 0,
        includeCollectionsJson: hasFollow,
      },
      ctx,
    );
    const inputDigest = pageDigest(inputs, input.sha256Hex);
    markUsed(page.id, assetIds);
    blocking.push(...pageBlocking);
    warnings.push(...pageWarnings);

    pageDrafts.push({
      composed: {
        id: page.id,
        kind,
        address,
        path,
        title: resolveEntityTitle(page.title, page.titleLocalized, locale, sourceLocale),
        locale,
        sourceLocale,
        indexable: kind === 'page',
        layout: page.kind,
        page,
        work: null,
        modules: page.withdrawn ? [] : page.modules,
        moduleData,
        hreflang,
        movedFrom: null,
        movedTo: null,
        inputs,
        inputDigest,
        blocking: [...pageBlocking],
      },
      workIds,
      assetIds,
      hasFollow,
    });
  }

  // 作品详情页：每件在本语言有地址的作品都产出一页（地址即发布状态，D-021 / D-067-3）。
  // 撤下作品（ADR-0041 / D-179）的地址保留，产物落「此页已撤下」说明页；内容与
  // 素材不进产物（站点不出现，ADR-0038 §2.6 hide 口径）。
  for (const work of input.works) {
    if (index.excludedWorks.has(work.id)) {
      continue;
    }
    const address = addresses[work.id];
    if (address === undefined || address === '') {
      continue;
    }
    if (work.withdrawn) {
      const inputs = pickPageInputs(
        input.sourceFiles,
        {
          page: null,
          workIds: [work.id],
          assetIds: [],
          includeAssetsJson: false,
          includeCollectionsJson: false,
        },
        ctx,
      );
      const projectedWork = projectLocalizedWork(work, locale, sourceLocale);
      const landing = withdrawnLandingPage(
        {
          id: work.id,
          address,
          title: projectedWork.title,
          layout: 'detail-preset',
          hreflang: hreflangEntries(project, work.id),
        },
        ctx,
        inputs,
        input.sha256Hex,
        projectedWork,
      );
      siteWorkIds.add(work.id);
      pageDrafts.push({ composed: landing, workIds: [], assetIds: [], hasFollow: false });
      continue;
    }
    const expansion = expandWork(work.id, index, 'detail');
    const view = composeWork(work, ctx);
    // 参数开关（I-12 / M08-R05）：`settings.params.enabled === false` 时参数不进
    // 详情页数据面（渲染层既有的「空 fields 不输出容器」分支即生效），作品其余
    // 字段原样——开关此前没有任何运行时消费者（G-4）。
    const projectedWork = projectLocalizedWork(work, locale, sourceLocale);
    const workProjection = ctx.project.settings.params.enabled
      ? projectedWork
      : { ...projectedWork, customFields: [] };
    const inputs = pickPageInputs(
      input.sourceFiles,
      {
        page: null,
        workIds: [work.id],
        assetIds: view.assetIds,
        includeAssetsJson: view.assetIds.length > 0,
        includeCollectionsJson: false,
      },
      ctx,
    );
    const inputDigest = pageDigest(inputs, input.sha256Hex);
    siteWorkIds.add(work.id);
    markUsed(work.id, view.assetIds);
    blocking.push(...expansion.diagnostics);

    pageDrafts.push({
      composed: {
        id: work.id,
        kind: 'detail',
        address,
        path: pageArtifactPath(address),
        title: projectedWork.title,
        locale,
        sourceLocale,
        indexable: true,
        layout: 'detail-preset',
        page: null,
        work: workProjection,
        modules: [],
        // 详情页自带作品投影（单元素 gallery，G-1）：detailGallerySlot 由此取
        // 全组图（单图一张、组照成员按序）渲染详情相册——此前恒空，详情页只有
        // 刊头 + 参数带 + 页脚。
        moduleData: [{ type: 'gallery', entries: [], works: [view.composed] }],
        hreflang: hreflangEntries(project, work.id),
        movedFrom: null,
        movedTo: null,
        inputs,
        inputDigest,
        blocking: [...expansion.diagnostics],
      },
      workIds: [work.id],
      assetIds: view.assetIds,
      hasFollow: false,
    });
  }

  // 旧地址页（D-069）：旧 slug 来自上一次发布的 manifest；首次构建没有上一版就不生成。
  const previousPages = input.prevManifest?.pages;
  if (previousPages !== undefined) {
    const occupied = new Set(pageDrafts.map((draft) => draft.composed.address));
    const publishedById = new Map<string, PageArtifact>();
    for (const artifact of previousPages) {
      if (artifact.kind !== 'moved-alias') {
        publishedById.set(artifact.id, artifact);
      }
    }

    // 本次新移走的地址：同 id、address 变了，且旧地址没被当前产物占用。
    for (const draft of [...pageDrafts]) {
      const previous = publishedById.get(draft.composed.id);
      if (previous === undefined || previous.address === draft.composed.address) {
        continue;
      }
      if (occupied.has(previous.address)) {
        continue;
      }
      const alias = movedAliasPage(
        {
          id: draft.composed.id,
          address: previous.address,
          // §9：旧地址页落在旧 slug 的 `<old-slug>/index.html`，不套首页的根 index.html 特例。
          path: `${previous.address}/index.html`,
          title: draft.composed.title,
          layout: draft.composed.layout,
          target: {
            address: draft.composed.address,
            path: draft.composed.path,
            title: draft.composed.title,
          },
        },
        ctx,
        aliasInputs,
        input.sha256Hex,
      );
      pageDrafts.push({ composed: alias, workIds: [], assetIds: [], hasFollow: false });
      occupied.add(previous.address);
    }

    // D-034「保留最近 2 次发布」：结转上一版 manifest 里的 moved-alias，地址未被占用就原样带进。
    // 被排除实体不结转：目标页/作品本轮不存在，别名只会指向空地址（D-162）。
    const excludedIds = new Set([...index.excludedPages, ...index.excludedWorks]);
    for (const artifact of previousPages) {
      if (
        artifact.kind !== 'moved-alias' ||
        occupied.has(artifact.address) ||
        excludedIds.has(artifact.id)
      ) {
        continue;
      }
      const target = publishedById.get(artifact.id);
      if (target === undefined) {
        continue;
      }
      const current = pageDrafts.find((draft) => draft.composed.id === artifact.id);
      const alias = movedAliasPage(
        {
          id: artifact.id,
          address: artifact.address,
          path: artifact.path,
          title: artifact.title,
          layout: current?.composed.layout ?? 'custom',
          target: { address: target.address, path: target.path, title: target.title },
        },
        ctx,
        aliasInputs,
        input.sha256Hex,
      );
      pageDrafts.push({ composed: alias, workIds: [], assetIds: [], hasFollow: false });
      occupied.add(artifact.address);
    }
  }

  // 删除页面的旧地址落点（build-output.md §9、ADR-0038 §2.4、ADR-0041 §2.1）：
  // 实体已进回收区、地址保留，产物在其地址上落「此页已撤下」说明页。
  // `deletedPages` 由编排层读 `.trash/manifest.json` 传入；回收区缺失/损坏时为空，
  // 按退化口径不生成、不报错。地址被现有产物占用（如 moved-alias 先落）时让位。
  const occupiedAddresses = new Set(pageDrafts.map((draft) => draft.composed.address));
  for (const deleted of input.deletedPages ?? []) {
    if (index.excludedPages.has(deleted.id)) {
      // 被排除实体不输出地址（D-162）。
      continue;
    }
    const address = addresses[deleted.id];
    if (address === undefined || address === '') {
      // 本语言未发布过该页 → 无地址可落（D-021），不猜地址。
      continue;
    }
    if (occupiedAddresses.has(address)) {
      continue;
    }
    const landing = withdrawnLandingPage(
      {
        id: deleted.id,
        address,
        title: deleted.title === '' ? deleted.id : deleted.title,
        layout: 'custom',
        hreflang: [],
      },
      ctx,
      aliasInputs,
      input.sha256Hex,
      null,
    );
    pageDrafts.push({ composed: landing, workIds: [], assetIds: [], hasFollow: false });
    occupiedAddresses.add(address);
  }

  // 删除作品的旧地址落点（ADR-0038 §2.4「回原归属」、ROADMAP §4 执行条目 2）：
  // 详情地址保留（地址条目不因删除移除），产物在其地址上落点。去向按原归属解析
  // （见 `resolveDeletedWorkTarget`）：解析得出 → `moved-alias` 形态（带去向链接、
  // 禁自动跳转，§9 既有唯一带去向形态）；解析不出 → 退化为无去向的 `withdrawn`
  // 说明页（同删除页面口径，回收区缺失/清单损坏时整个输入为空，同样不报错）。
  // 地址被现有产物占用（如同址的 moved-alias 先落，ADR-0041 §2.1 口径）时让位。
  // 合集没有地址（data-model.md §6.1），删除合集不产生落点产物——「回父合集/最外层」
  // 只记在删除时点的 `.trash/` 落点判定（`project-io` 的 `TrashLanding`）里。
  for (const deleted of input.deletedWorks ?? []) {
    if (index.excludedWorks.has(deleted.id)) {
      // 被排除实体不输出地址（D-162）。
      continue;
    }
    const address = addresses[deleted.id];
    if (address === undefined || address === '' || occupiedAddresses.has(address)) {
      // 本语言未发布过该作品 → 无地址可落（D-021）；地址被占用 → 让位。
      continue;
    }
    const title = deleted.title === '' ? deleted.id : deleted.title;
    const target = resolveDeletedWorkTarget(deleted, ctx);
    const composed =
      target === null
        ? withdrawnLandingPage(
            { id: deleted.id, address, title, layout: 'detail-preset', hreflang: [] },
            ctx,
            aliasInputs,
            input.sha256Hex,
            null,
          )
        : movedAliasPage(
            {
              id: deleted.id,
              address,
              // §9：旧地址页落在旧 slug 的 `<old-slug>/index.html`，不套首页的根 index.html 特例。
              path: `${address}/index.html`,
              title,
              layout: 'detail-preset',
              target,
            },
            ctx,
            aliasInputs,
            input.sha256Hex,
          );
    pageDrafts.push({ composed, workIds: [], assetIds: [], hasFollow: false });
    occupiedAddresses.add(address);
  }

  // 数组顺序固定按 path 升序，避免输入顺序影响产物清单（§4「数组顺序有语义」）。
  const pages = pageDrafts
    .map((draft) => draft.composed)
    .sort((left, right) => comparePaths(left.path, right.path));

  const usedByIds = new Map<string, string[]>();
  for (const [assetId, owners] of usedBy) {
    usedByIds.set(assetId, uniqueSorted(owners));
  }
  const assets = buildAssetArtifacts([...siteAssetIds], usedByIds, ctx);

  const sourceFingerprints = computeSourceFingerprints({
    sourceFiles: input.sourceFiles,
    renderContractVersion: input.renderContractVersion,
    toolVersion: input.toolVersion,
    sha256Hex: input.sha256Hex,
  });
  const templateEntries: SourceFileDigest[] = input.sourceFiles
    .filter((file) => file.scope === 'templates')
    .map((file) => ({ path: file.path, sha256: file.sha256 }));

  const manifestPages: PageArtifactSkeleton[] = pages.map(pageSkeleton);
  const manifest: SiteManifestSkeleton = {
    schemaVersion: 1,
    toolVersion: input.toolVersion,
    renderContractVersion: input.renderContractVersion,
    buildId: input.buildId,
    locale,
    sourceLocale,
    preset: project.site.preset,
    presetDigest: scopeDigest(templateEntries, input.sha256Hex),
    site: {
      name: project.site.name,
      author: project.site.author,
      basePath: project.site.basePath,
    },
    pages: manifestPages,
    assets,
    sourceFingerprints,
    inputCounts: {
      works: siteWorkIds.size,
      assets: assets.length,
      pages: selectedPageCount,
      collections: siteCollectionIds.size,
    },
  };

  // 导航只取 `Project.navigation` 里有地址、且本轮产物存在的正式页（M08、I-10）：
  // 顺序与文案都来自项目数据，版式不参与；撤下页、详情页、旧地址页一律不进。
  const pageById = new Map(
    pages.filter((page) => page.kind === 'page').map((page) => [page.id, page]),
  );
  const navigation: ComposedNavEntry[] = project.navigation
    .flatMap((entry) => {
      const page = pageById.get(entry.pageId);
      if (page === undefined) {
        return [];
      }
      const sourcePage = input.pages.find((item) => item.id === entry.pageId);
      const mergedLabel: Record<string, string> = {};
      if (sourcePage?.titleLocalized !== undefined) {
        for (const [loc, val] of Object.entries(sourcePage.titleLocalized)) {
          if (typeof val === 'string' && val.trim().length > 0) {
            mergedLabel[loc] = val;
          }
        }
      }
      for (const [loc, val] of Object.entries(entry.label)) {
        if (typeof val === 'string' && val.trim().length > 0) {
          if (loc !== sourceLocale || mergedLabel[loc] === undefined) {
            mergedLabel[loc] = val;
          }
        }
      }
      // Keep explicit source-locale nav label authoritative for sourceLocale.
      const sourceEntry = entry.label[sourceLocale];
      if (typeof sourceEntry === 'string' && sourceEntry.trim().length > 0) {
        mergedLabel[sourceLocale] = sourceEntry;
      }
      return [{ pageId: entry.pageId, label: mergedLabel, order: entry.order, path: page.path }];
    })
    .sort((left, right) => left.order - right.order);

  return ok({
    locale,
    sourceLocale,
    preset: project.site.preset,
    basePath: project.site.basePath,
    pages,
    navigation,
    assets,
    manifest,
    blocking,
    warnings,
  });
}
