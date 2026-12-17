/**
 * 单块实时预览 HTML 与内容寻址子资源只读通道（ADR-0099 / D-300）：
 * - `GET /api/blocks/preview/:familyId/:blockId/:version`
 * - `GET /api/blocks/preview-asset/:hash`
 *
 * 全程纯内存、零写盘、不取项目 `.lock`、零外网请求；`origin=official` 时无需打开用户项目即可服务。
 * 渲染复用 `packages/site-runtime` 的 `renderBlockPage({ purpose: 'review', runtimeVendors })`，
 * 保持严格 `script-src 'self'` 与零 `'unsafe-inline'` CSP。
 */
import { extname } from 'node:path';

import {
  BlockSlugSchema,
  ExactVersionSchema,
  PageCompositionSchema,
  SiteButtonKitIdSchema,
  type Binding,
  type BlockResourceView,
  type DesignBlockInstance,
  type PageComposition,
  type PageV2,
  type ProjectV2,
  type SiteButtonKitId,
  type StyleFamilyReference,
} from '@psb/core-schema';
import { sha256Hex } from '@psb/media';
import { ID_PATTERN, createProjectBlocksReader, readComposition } from '@psb/project-io';
import {
  SITE_TEMPLATE_RECIPES,
  assembleSiteTemplate,
  blockResourceView,
  collectOfficialBlockIds,
  createBlockPageView,
  createBlockSourceSnapshot,
  createNodeResourceSource,
  loadBlock,
  loadProjectBlock,
  loadRuntimeVendors,
  loadStyleFamily,
  projectBlockResourceView,
  renderBlockPage,
  resolvePageBlocks,
  type BlockBundle,
  type BlockOutputFile,
  type BlockRenderBundle,
  type RuntimeVendorId,
} from '@psb/skill-cli';

import { resolveManifestVariantId } from './block-thumb.js';
import type { BinaryResponse } from './http.js';
import {
  PREVIEW_LOCALES,
  PREVIEW_PAGE_IDS,
  assembleBlockPreviewSample,
  buildPreviewAuxiliaryContext,
  buildPreviewBindingsForTarget,
  findPreviewMediaByPath,
  loadPreviewSamplePack,
  loadSitePreviewOverlay,
  localizedSiteCopy,
  type PreviewLocale,
  type PreviewOverlayMediaFile,
  type PreviewTone,
} from './preview-samples/index.js';
import type { StudioFailure } from './types.js';

export const PREVIEW_ASSET_BASE_PATH = '/api/blocks/preview-asset';
export const PREVIEW_ASSET_HASH_PATTERN =
  /^[a-f0-9][a-f0-9_-]*\.(?:css|mjs|js|webp|woff2|jpeg|jpg|avif)$/u;

const ASSET_CACHE_CONTROL = 'private, max-age=3600, immutable';
const DEFAULT_MAX_LRU_ENTRIES = 512;
const DEFAULT_MAX_LRU_BYTES = 32 * 1024 * 1024;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
};

export interface StoredPreviewAsset {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly etag: string;
}

/**
 * 有界内存 LRU：按内容哈希存放单块实时预览生成的静态子资源（CSS / MJS / WebP / WOFF2 / three.js）。
 */
export class BlockPreviewAssetStore {
  private readonly entries = new Map<string, StoredPreviewAsset>();
  private totalBytes = 0;

  constructor(
    private readonly maxEntries = DEFAULT_MAX_LRU_ENTRIES,
    private readonly maxTotalBytes = DEFAULT_MAX_LRU_BYTES,
  ) {}

  set(key: string, value: StoredPreviewAsset): void {
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      this.totalBytes -= existing.bytes.byteLength;
      this.entries.delete(key);
    }
    this.entries.set(key, value);
    this.totalBytes += value.bytes.byteLength;
    this.evictIfNeeded();
  }

  get(key: string): StoredPreviewAsset | undefined {
    const existing = this.entries.get(key);
    if (existing === undefined) {
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

  get size(): number {
    return this.entries.size;
  }

  private evictIfNeeded(): void {
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxTotalBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      const oldest = this.entries.get(oldestKey);
      if (oldest !== undefined) {
        this.totalBytes -= oldest.bytes.byteLength;
      }
      this.entries.delete(oldestKey);
    }
  }
}

export type PreviewSourceKind = 'sample' | 'site';

export interface RenderSingleBlockPreviewOptions {
  readonly familyId: string;
  readonly blockId: string;
  readonly version: string;
  readonly variant?: string | null | undefined;
  readonly tone?: string | null | undefined;
  readonly locale?: string | null | undefined;
  readonly buttonKit?: string | null | undefined;
  readonly origin?: string | null | undefined;
  readonly source?: string | null | undefined;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly runtimeVendorRoots: readonly string[];
  readonly projectRoot: string | null;
  readonly assetStore: BlockPreviewAssetStore;
  readonly appVersion: string;
}

export interface RenderCompositionPreviewOptions {
  readonly familyId: string;
  readonly compositionId: string;
  readonly tone?: string | null | undefined;
  readonly locale?: string | null | undefined;
  readonly buttonKit?: string | null | undefined;
  readonly source?: string | null | undefined;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly runtimeVendorRoots: readonly string[];
  readonly projectRoot: string | null;
  readonly assetStore: BlockPreviewAssetStore;
  readonly appVersion: string;
}

export interface RenderStarterPreviewOptions {
  readonly templateId: string;
  readonly tone?: string | null | undefined;
  readonly locale?: string | null | undefined;
  readonly source?: string | null | undefined;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly runtimeVendorRoots: readonly string[];
  readonly projectRoot: string | null;
  readonly assetStore: BlockPreviewAssetStore;
  readonly appVersion: string;
}

export type BlockPreviewHtmlResult =
  | { readonly ok: true; readonly html: string; readonly contentType: 'text/html; charset=utf-8' }
  | { readonly ok: false; readonly status: 400 | 404; readonly failure: StudioFailure };

export type BlockPreviewAssetResult =
  | { readonly ok: true; readonly value: BinaryResponse }
  | { readonly ok: false; readonly status: 404; readonly failure: StudioFailure };

function notFoundPreview(path: string): BlockPreviewHtmlResult {
  return {
    ok: false,
    status: 404,
    failure: {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'not-found', path },
    },
  };
}

function badPreviewQuery(arg: string, expected: string, received: string): BlockPreviewHtmlResult {
  return {
    ok: false,
    status: 400,
    failure: {
      ok: false,
      errorKind: 'usage',
      usage: { arg, expected, received },
    },
  };
}

function parseTone(raw: string | null | undefined): PreviewTone | null {
  if (raw === undefined || raw === null || raw === '') return 'dark';
  if (raw === 'dark' || raw === 'light') return raw;
  return null;
}

function parseOrigin(raw: string | null | undefined): 'official' | 'project' | null {
  if (raw === undefined || raw === null || raw === '') return 'official';
  if (raw === 'official' || raw === 'project') return raw;
  return null;
}

function parseLocale(raw: string | null | undefined): PreviewLocale | null {
  if (raw === undefined || raw === null || raw === '') return 'zh-CN';
  if ((PREVIEW_LOCALES as readonly string[]).includes(raw)) {
    return raw as PreviewLocale;
  }
  return null;
}

function parseButtonKit(raw: string | null | undefined): SiteButtonKitId | null {
  if (raw === undefined || raw === null || raw === '') return 'minimal-rail';
  const parsed = SiteButtonKitIdSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function parseSource(raw: string | null | undefined): PreviewSourceKind | null {
  if (raw === undefined || raw === null || raw === '') return 'sample';
  if (raw === 'sample' || raw === 'site') return raw;
  return null;
}

function parseOptionalTone(raw: string | null | undefined): PreviewTone | undefined | null {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (raw === 'dark' || raw === 'light') return raw;
  return null;
}

const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function previewUlid(prefix: string, index: number): string {
  let n = index;
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix = ULID_ALPHABET[n % 32]! + suffix;
    n = Math.floor(n / 32);
  }
  return `${prefix.slice(0, 22)}${suffix}`;
}

function registerRenderedPreviewAssets(
  assetStore: BlockPreviewAssetStore,
  resources: readonly {
    readonly path: string;
    readonly kind: string;
    readonly bytes: Uint8Array;
    readonly sha256: string;
  }[],
  imagePaths: readonly string[],
  mediaFiles: ReadonlyMap<string, PreviewOverlayMediaFile>,
): void {
  for (const resourceFile of resources) {
    const key = assetKeyFromRelativePath(resourceFile.path);
    if (!PREVIEW_ASSET_HASH_PATTERN.test(key)) {
      continue;
    }
    let bytes = resourceFile.bytes;
    if (resourceFile.kind === 'style') {
      const cssText = new TextDecoder().decode(bytes);
      if (cssText.includes(`${PREVIEW_ASSET_BASE_PATH}/assets/`)) {
        bytes = new TextEncoder().encode(rewritePreviewAssetUrls(cssText));
      }
    }
    assetStore.set(key, {
      bytes: Buffer.from(bytes),
      contentType: contentTypeForAssetKey(key),
      etag: `"${resourceFile.sha256}"`,
    });
  }

  for (const imagePath of imagePaths) {
    const sample = mediaFiles.get(imagePath);
    if (sample === undefined) continue;
    const key = assetKeyFromRelativePath(imagePath);
    if (!PREVIEW_ASSET_HASH_PATTERN.test(key)) continue;
    assetStore.set(key, {
      bytes: Buffer.from(sample.bytes),
      contentType: sample.mime,
      etag: `"${sample.sha256}"`,
    });
  }
}

function assetKeyFromRelativePath(relPath: string): string {
  return relPath.startsWith('assets/') ? relPath.slice('assets/'.length) : relPath;
}

function contentTypeForAssetKey(key: string): string {
  return CONTENT_TYPES[extname(key).toLowerCase()] ?? 'application/octet-stream';
}

function rewritePreviewAssetUrls(text: string): string {
  return text.replaceAll(`${PREVIEW_ASSET_BASE_PATH}/assets/`, `${PREVIEW_ASSET_BASE_PATH}/`);
}

interface LoadedPreviewBlock {
  readonly bundle: BlockBundle;
  readonly resource: BlockResourceView;
  readonly runtimeFiles: Readonly<Record<string, BlockOutputFile>>;
  readonly enhancement?: BlockRenderBundle['enhancement'];
}

async function loadTargetBlock(options: {
  readonly origin: 'official' | 'project';
  readonly familyId: string;
  readonly blockId: string;
  readonly version: string;
  readonly variantId?: string;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly projectRoot: string | null;
}): Promise<LoadedPreviewBlock | null> {
  if (options.origin === 'project') {
    if (options.projectRoot === null) {
      return null;
    }
    const officialBlockIds = await collectOfficialBlockIds(options.productionStyleFamilyRoots);
    const reader = createProjectBlocksReader(options.projectRoot);
    const resolvedVariant = await resolveManifestVariantId(
      () => reader.readFile(`${options.blockId}/${options.version}/block.json`),
      options.variantId,
    );
    if (!resolvedVariant.ok) {
      return null;
    }
    const loaded = await loadProjectBlock(
      reader,
      {
        blockId: options.blockId,
        version: options.version,
        ...(resolvedVariant.variantId === undefined
          ? {}
          : { variantId: resolvedVariant.variantId }),
      },
      { officialBlockIds },
    );
    if (!loaded.ok) {
      return null;
    }
    const resource = projectBlockResourceView(loaded.value);
    const script = loaded.value.bundle.script;
    const scriptSha256 = loaded.value.scriptSha256;
    return {
      bundle: loaded.value.bundle,
      resource,
      runtimeFiles: {},
      ...(script !== undefined && scriptSha256 !== undefined
        ? {
            enhancement: {
              source: script,
              sha256: scriptSha256,
              admission: 'project-guarded' as const,
              motion: Boolean(loaded.value.bundle.variant.layoutBehavior?.viewportEffects),
            },
          }
        : {}),
    };
  }

  for (const familyRoot of options.productionStyleFamilyRoots) {
    const source = createNodeResourceSource(familyRoot);
    const family = await loadStyleFamily(source);
    if (!family.ok || family.value.provenance.status !== 'approved') {
      continue;
    }
    if (family.value.id !== options.familyId) {
      continue;
    }
    const entry = family.value.blocks.find(
      (candidate) => candidate.id === options.blockId && candidate.version === options.version,
    );
    if (entry === undefined) {
      return null;
    }

    const resolvedVariant = await resolveManifestVariantId(
      () => source.readFile(`blocks/${options.blockId}/${options.version}/block.json`),
      options.variantId,
    );
    if (!resolvedVariant.ok) {
      return null;
    }

    const loaded = await loadBlock(source, {
      blockId: options.blockId,
      version: options.version,
      ...(resolvedVariant.variantId === undefined ? {} : { variantId: resolvedVariant.variantId }),
    });
    if (!loaded.ok) {
      return null;
    }

    const bundle = loaded.value;
    const runtimeFiles: Record<string, BlockOutputFile> = {};
    for (const usedFont of bundle.manifest.fonts) {
      const font = family.value.fonts.find((candidate) => candidate.id === usedFont.id);
      if (font === undefined) continue;
      const bytes = await source.readFile(font.path);
      if (bytes !== null) {
        runtimeFiles[font.path] = {
          kind: 'font',
          bytes,
          sha256: font.sha256,
          path: `assets/${font.sha256}.${font.path.split('.').at(-1) ?? 'woff2'}`,
        };
      }
    }

    const resource = blockResourceView(bundle, {
      admission: 'production-approved',
      familyDigest: family.value.digest,
      adapterVersion: bundle.manifest.provenance.adapted?.adapterVersion ?? 'native',
    });

    const scriptFile = bundle.variant.files.script;
    const enhancement =
      bundle.script !== undefined && scriptFile !== undefined
        ? {
            source: bundle.script,
            sha256: scriptFile.sha256,
            admission: 'host-reviewed' as const,
            motion: Boolean(bundle.variant.layoutBehavior?.viewportEffects),
          }
        : undefined;

    return {
      bundle,
      resource,
      runtimeFiles,
      ...(enhancement === undefined ? {} : { enhancement }),
    };
  }

  return null;
}

export async function renderSingleBlockPreview(
  options: RenderSingleBlockPreviewOptions,
): Promise<BlockPreviewHtmlResult> {
  const tone = parseTone(options.tone);
  if (tone === null) {
    return badPreviewQuery('tone', 'dark | light', String(options.tone));
  }
  const origin = parseOrigin(options.origin);
  if (origin === null) {
    return badPreviewQuery('origin', 'official | project', String(options.origin));
  }
  const locale = parseLocale(options.locale);
  if (locale === null) {
    return badPreviewQuery('locale', PREVIEW_LOCALES.join(' | '), String(options.locale));
  }
  const buttonKit = parseButtonKit(options.buttonKit);
  if (buttonKit === null) {
    return badPreviewQuery('buttonKit', 'SiteButtonKitId', String(options.buttonKit));
  }
  const sourceKind = parseSource(options.source);
  if (sourceKind === null) {
    return badPreviewQuery('source', 'sample | site', String(options.source));
  }

  if (
    !BlockSlugSchema.safeParse(options.familyId).success ||
    !BlockSlugSchema.safeParse(options.blockId).success ||
    !ExactVersionSchema.safeParse(options.version).success
  ) {
    return notFoundPreview(`${options.familyId}/${options.blockId}/${options.version}`);
  }

  let variantId: string | undefined;
  if (options.variant !== undefined && options.variant !== null && options.variant !== '') {
    if (!BlockSlugSchema.safeParse(options.variant).success) {
      return badPreviewQuery('variant', 'BlockSlug', options.variant);
    }
    variantId = options.variant;
  }

  const loaded = await loadTargetBlock({
    origin,
    familyId: options.familyId,
    blockId: options.blockId,
    version: options.version,
    ...(variantId === undefined ? {} : { variantId }),
    productionStyleFamilyRoots: options.productionStyleFamilyRoots,
    projectRoot: options.projectRoot,
  });
  if (loaded === null) {
    return notFoundPreview(`${options.familyId}/${options.blockId}/${options.version}`);
  }

  const requestedVendors = loaded.resource.runtimeAssets;
  const runtimeVendors =
    requestedVendors !== undefined && requestedVendors.length > 0
      ? await loadRuntimeVendors(options.runtimeVendorRoots, requestedVendors)
      : undefined;

  const basePack = loadPreviewSamplePack();
  const overlay =
    sourceKind === 'site' ? await loadSitePreviewOverlay(options.projectRoot, basePack) : null;

  const assembled = assembleBlockPreviewSample(loaded.resource, {
    locale,
    tone,
    buttonKit,
    basePath: PREVIEW_ASSET_BASE_PATH,
    toolVersion: options.appVersion,
    ...(overlay === null ? {} : { overlay }),
  });
  const snapshot = createBlockSourceSnapshot(assembled.snapshot);
  const resolved = resolvePageBlocks(assembled.page, snapshot, {
    locale: assembled.locale,
    ...(assembled.currentWorkId === undefined ? {} : { currentWorkId: assembled.currentWorkId }),
    purpose: 'review',
    sha256Hex,
  });
  const pageView = createBlockPageView(snapshot, resolved);

  const renderBundle: BlockRenderBundle = {
    bundle: loaded.bundle,
    resource: loaded.resource,
    files: loaded.runtimeFiles,
    ...(loaded.enhancement === undefined ? {} : { enhancement: loaded.enhancement }),
  };

  const rendered = renderBlockPage({
    page: pageView,
    bundles: [renderBundle],
    purpose: 'review',
    sha256Hex,
    ...(runtimeVendors === undefined ? {} : { runtimeVendors }),
  });

  if (!rendered.ok) {
    return notFoundPreview(`${options.familyId}/${options.blockId}/${options.version}`);
  }

  registerRenderedPreviewAssets(
    options.assetStore,
    rendered.value.resources,
    rendered.value.imagePaths,
    assembled.mediaFiles,
  );

  const html = rewritePreviewAssetUrls(rendered.value.rendered.html);
  return {
    ok: true,
    html,
    contentType: 'text/html; charset=utf-8',
  };
}

/**
 * 组合配方多板块实时预览 HTML（`GET /api/blocks/preview-composition/:familyId/:compositionId`）。
 */
export async function renderCompositionPreview(
  options: RenderCompositionPreviewOptions,
): Promise<BlockPreviewHtmlResult> {
  const tone = parseTone(options.tone);
  if (tone === null) {
    return badPreviewQuery('tone', 'dark | light', String(options.tone));
  }
  const locale = parseLocale(options.locale);
  if (locale === null) {
    return badPreviewQuery('locale', PREVIEW_LOCALES.join(' | '), String(options.locale));
  }
  const buttonKit = parseButtonKit(options.buttonKit);
  if (buttonKit === null) {
    return badPreviewQuery('buttonKit', 'SiteButtonKitId', String(options.buttonKit));
  }
  const sourceKind = parseSource(options.source);
  if (sourceKind === null) {
    return badPreviewQuery('source', 'sample | site', String(options.source));
  }

  if (
    !BlockSlugSchema.safeParse(options.familyId).success ||
    !ID_PATTERN.test(options.compositionId)
  ) {
    return notFoundPreview(`${options.familyId}/${options.compositionId}`);
  }

  let matchedFamily:
    | {
        readonly source: ReturnType<typeof createNodeResourceSource>;
        readonly value: Extract<
          Awaited<ReturnType<typeof loadStyleFamily>>,
          { readonly ok: true }
        >['value'];
      }
    | undefined;
  let recipe: PageComposition | null = null;

  for (const familyRoot of options.productionStyleFamilyRoots) {
    const source = createNodeResourceSource(familyRoot);
    const family = await loadStyleFamily(source);
    if (!family.ok || family.value.provenance.status !== 'approved') {
      continue;
    }
    if (family.value.id !== options.familyId) {
      continue;
    }
    matchedFamily = { source, value: family.value };
    if (family.value.compositions.some((entry) => entry.id === options.compositionId)) {
      const raw = await source.readFile(`compositions/${options.compositionId}.json`);
      if (raw !== null) {
        try {
          const parsed = PageCompositionSchema.safeParse(
            JSON.parse(new TextDecoder().decode(raw).replace(/^\uFEFF/u, '')),
          );
          if (parsed.success && parsed.data.styleFamilyId === options.familyId) {
            recipe = parsed.data;
          }
        } catch {
          // 忽略坏文件，交给未找到分支
        }
      }
    }
    break;
  }

  if (matchedFamily === undefined) {
    return notFoundPreview(`${options.familyId}/${options.compositionId}`);
  }

  if (recipe === null && options.projectRoot !== null) {
    try {
      const userRecipe = await readComposition(options.projectRoot, options.compositionId);
      if (userRecipe.styleFamilyId === options.familyId) {
        recipe = userRecipe;
      }
    } catch {
      // 用户组合不存在或不可读
    }
  }

  if (recipe === null) {
    return notFoundPreview(`${options.familyId}/${options.compositionId}`);
  }

  const familyRef: StyleFamilyReference = {
    id: matchedFamily.value.id,
    version: matchedFamily.value.version,
    digest: matchedFamily.value.digest,
  };
  const renderBundles: BlockRenderBundle[] = [];
  const resources: BlockResourceView[] = [];
  const vendorSet = new Set<RuntimeVendorId>();
  const basePack = loadPreviewSamplePack();
  const overlay =
    sourceKind === 'site' ? await loadSitePreviewOverlay(options.projectRoot, basePack) : null;
  const instances: DesignBlockInstance[] = [];
  const extraWorks = [];

  for (let index = 0; index < recipe.entries.length; index += 1) {
    const entry = recipe.entries[index]!;
    const loadedBlock = await loadTargetBlock({
      origin: 'official',
      familyId: options.familyId,
      blockId: entry.blockId,
      version: entry.blockVersion,
      variantId: entry.variantId,
      productionStyleFamilyRoots: options.productionStyleFamilyRoots,
      projectRoot: null,
    });
    if (loadedBlock === null) {
      return notFoundPreview(`${options.familyId}/${options.compositionId}`);
    }
    for (const vendorId of loadedBlock.resource.runtimeAssets ?? []) {
      vendorSet.add(vendorId);
    }
    resources.push(loadedBlock.resource);
    renderBundles.push({
      bundle: loadedBlock.bundle,
      resource: loadedBlock.resource,
      files: loadedBlock.runtimeFiles,
      ...(loadedBlock.enhancement === undefined ? {} : { enhancement: loadedBlock.enhancement }),
    });

    const { bindings, detailWork } = buildPreviewBindingsForTarget(
      loadedBlock.resource,
      basePack,
      overlay ?? undefined,
    );
    extraWorks.push(detailWork);
    instances.push({
      source: 'design',
      instanceId: previewUlid('01JPRVCMP00000000000BK', index + 1),
      family: familyRef,
      blockId: entry.blockId,
      blockVersion: entry.blockVersion,
      variantId: entry.variantId,
      params: entry.params,
      bindings,
    });
  }

  const runtimeVendors =
    vendorSet.size > 0
      ? await loadRuntimeVendors(options.runtimeVendorRoots, [...vendorSet])
      : undefined;

  const siteCopy = localizedSiteCopy(locale);
  const pageKind = recipe.pageKinds[0] ?? 'home';
  const targetPage: PageV2 = {
    id: PREVIEW_PAGE_IDS.target,
    kind: pageKind,
    parentId: null,
    title: recipe.name[locale] ?? recipe.name['zh-CN'] ?? siteCopy.pageTitles.home,
    intro: { [locale]: '' },
    inNavigation: pageKind !== 'detail-preset',
    order: 0,
    withdrawn: false,
    layout: {
      mode: 'blocks',
      blocks: instances,
      chrome: recipe.chrome,
      pageHeading: 'hide',
    },
  };

  const aux = buildPreviewAuxiliaryContext(locale, options.familyId, tone, {
    basePath: PREVIEW_ASSET_BASE_PATH,
    buttonKit,
    styleFamily: familyRef,
    targetPageId: PREVIEW_PAGE_IDS.target,
    ...(overlay === null ? {} : { overlay }),
    extraWorks,
  });

  const snapshot = createBlockSourceSnapshot({
    project: aux.project,
    pages: [targetPage, ...aux.auxiliaryPages],
    works: aux.works,
    collections: aux.collections,
    assets: aux.assets,
    resources,
    assetFiles: aux.assetFiles,
    toolVersion: options.appVersion,
    renderContractVersion: 4,
  });

  const hasContext = instances.some((inst) =>
    Object.values(inst.bindings).some((binding) => binding.type === 'current-work'),
  );
  const currentWorkId =
    hasContext || pageKind === 'detail-preset'
      ? (overlay?.detailWork.id ?? basePack.detailSeriesWork.id)
      : undefined;

  const resolved = resolvePageBlocks(targetPage, snapshot, {
    locale,
    ...(currentWorkId === undefined ? {} : { currentWorkId }),
    purpose: 'review',
    sha256Hex,
  });
  const pageView = createBlockPageView(snapshot, resolved);
  const rendered = renderBlockPage({
    page: pageView,
    bundles: renderBundles,
    purpose: 'review',
    sha256Hex,
    ...(runtimeVendors === undefined ? {} : { runtimeVendors }),
  });

  if (!rendered.ok) {
    return notFoundPreview(`${options.familyId}/${options.compositionId}`);
  }

  registerRenderedPreviewAssets(
    options.assetStore,
    rendered.value.resources,
    rendered.value.imagePaths,
    aux.mediaFiles,
  );

  return {
    ok: true,
    html: rewritePreviewAssetUrls(rendered.value.rendered.html),
    contentType: 'text/html; charset=utf-8',
  };
}

/**
 * 整站起手模板首页实时预览 HTML（`GET /api/blocks/preview-starter/:templateId`）。
 */
export async function renderStarterPreview(
  options: RenderStarterPreviewOptions,
): Promise<BlockPreviewHtmlResult> {
  const toneOverride = parseOptionalTone(options.tone);
  if (toneOverride === null) {
    return badPreviewQuery('tone', 'dark | light | （省略）', String(options.tone));
  }
  const locale = parseLocale(options.locale);
  if (locale === null) {
    return badPreviewQuery('locale', PREVIEW_LOCALES.join(' | '), String(options.locale));
  }
  const sourceKind = parseSource(options.source);
  if (sourceKind === null) {
    return badPreviewQuery('source', 'sample | site', String(options.source));
  }

  if (
    !BlockSlugSchema.safeParse(options.templateId).success ||
    !SITE_TEMPLATE_RECIPES.some((recipe) => recipe.id === options.templateId)
  ) {
    return notFoundPreview(options.templateId);
  }

  const basePack = loadPreviewSamplePack();
  const overlay =
    sourceKind === 'site' ? await loadSitePreviewOverlay(options.projectRoot, basePack) : null;
  const siteCopy = localizedSiteCopy(locale);

  let idSeq = 1;
  const nextId = (): string => previewUlid('01JPRVSTR00000000000ST', idSeq++);
  const homeId = nextId();

  const initialAddresses: Record<string, Record<string, string>> = {};
  for (const loc of PREVIEW_LOCALES) {
    initialAddresses[loc] = { [homeId]: 'index' };
  }

  const baseProject: ProjectV2 = {
    schemaVersion: 2,
    site: {
      name: overlay?.siteInfo.name ?? siteCopy.siteName,
      author: overlay?.siteInfo.author ?? siteCopy.author,
      sourceLocale: locale,
      locales: [...PREVIEW_LOCALES],
      styleFamily: null,
      favicon: null,
      footer: overlay?.siteInfo.footer ?? {
        'zh-CN': localizedSiteCopy('zh-CN').footer,
        'zh-TW': localizedSiteCopy('zh-TW').footer,
        en: localizedSiteCopy('en').footer,
        ja: localizedSiteCopy('ja').footer,
      },
      basePath: PREVIEW_ASSET_BASE_PATH,
    },
    settings: { params: { enabled: true } },
    navigation: [],
    addresses: initialAddresses,
  };

  const baseHome: PageV2 = {
    id: homeId,
    kind: 'home',
    parentId: null,
    title: siteCopy.pageTitles.home,
    intro: {
      'zh-CN': '',
      'zh-TW': '',
      en: '',
      ja: '',
    },
    inNavigation: false,
    order: 0,
    withdrawn: false,
    layout: {
      mode: 'blocks',
      blocks: [],
      chrome: { navigation: 'neutral', footer: 'neutral' },
      pageHeading: 'hide',
    },
  };

  const skeleton = await assembleSiteTemplate(
    options.templateId,
    baseProject,
    baseHome,
    options.productionStyleFamilyRoots,
    nextId,
  );
  if (skeleton === null) {
    return notFoundPreview(options.templateId);
  }

  const starterHome = skeleton.pages.find((page) => page.kind === 'home');
  const starterFamily = skeleton.project.site.styleFamily;
  if (starterHome === undefined || starterFamily === null) {
    return notFoundPreview(options.templateId);
  }

  const currentTheme = skeleton.project.site.theme ?? {};
  const adjustedTheme =
    toneOverride === undefined
      ? currentTheme
      : toneOverride === 'dark'
        ? {
            ...currentTheme,
            palette:
              currentTheme.palette === 'cinema' ? ('cinema' as const) : ('darkroom' as const),
          }
        : {
            ...currentTheme,
            palette: currentTheme.palette === 'pure' ? ('pure' as const) : ('paper' as const),
          };

  const renderBundles: BlockRenderBundle[] = [];
  const resources: BlockResourceView[] = [];
  const vendorSet = new Set<RuntimeVendorId>();
  const populatedBlocks: DesignBlockInstance[] = [];

  for (const block of starterHome.layout.blocks) {
    if (block.source !== 'design') continue;
    const loadedBlock = await loadTargetBlock({
      origin: 'official',
      familyId: starterFamily.id,
      blockId: block.blockId,
      version: block.blockVersion,
      variantId: block.variantId,
      productionStyleFamilyRoots: options.productionStyleFamilyRoots,
      projectRoot: null,
    });
    if (loadedBlock === null) {
      return notFoundPreview(options.templateId);
    }
    for (const vendorId of loadedBlock.resource.runtimeAssets ?? []) {
      vendorSet.add(vendorId);
    }
    resources.push(loadedBlock.resource);
    renderBundles.push({
      bundle: loadedBlock.bundle,
      resource: loadedBlock.resource,
      files: loadedBlock.runtimeFiles,
      ...(loadedBlock.enhancement === undefined ? {} : { enhancement: loadedBlock.enhancement }),
    });

    const sampleBindings = buildPreviewBindingsForTarget(
      loadedBlock.resource,
      basePack,
      overlay ?? undefined,
    ).bindings;

    const nextBindings: Record<string, Binding> = {};
    for (const [inputName, binding] of Object.entries(block.bindings)) {
      if (binding.type === 'works' && binding.workIds.length === 0) {
        nextBindings[inputName] = sampleBindings[inputName] ?? binding;
      } else if (binding.type === 'assets' && binding.assetIds.length === 0) {
        nextBindings[inputName] = sampleBindings[inputName] ?? binding;
      } else if (binding.type === 'collection') {
        const matchedCollection = skeleton.collections.find((c) => c.id === binding.collectionId);
        if (matchedCollection === undefined || matchedCollection.workIds.length === 0) {
          nextBindings[inputName] = {
            ...binding,
            collectionId: overlay?.preferredCollectionId ?? basePack.collectionIds.all,
          };
        } else {
          nextBindings[inputName] = binding;
        }
      } else {
        nextBindings[inputName] = binding;
      }
    }
    populatedBlocks.push({
      ...block,
      bindings: nextBindings,
    });
  }

  const runtimeVendors =
    vendorSet.size > 0
      ? await loadRuntimeVendors(options.runtimeVendorRoots, [...vendorSet])
      : undefined;

  const targetHomePage: PageV2 = {
    ...starterHome,
    layout: {
      ...starterHome.layout,
      blocks: populatedBlocks,
      pageHeading: 'hide',
    },
  };

  const works = overlay?.works ?? basePack.works;
  const addresses: Record<string, Record<string, string>> = {};
  for (const loc of PREVIEW_LOCALES) {
    const localeAddresses: Record<string, string> = {
      ...(skeleton.project.addresses[loc] ?? {}),
    };
    for (let i = 0; i < works.length; i += 1) {
      const work = works[i]!;
      if (localeAddresses[work.id] === undefined) {
        localeAddresses[work.id] = `works/sample-${String(i + 1).padStart(2, '0')}`;
      }
    }
    addresses[loc] = localeAddresses;
  }

  const starterProject: ProjectV2 = {
    ...skeleton.project,
    site: {
      ...skeleton.project.site,
      theme: adjustedTheme,
    },
    addresses,
  };

  const snapshot = createBlockSourceSnapshot({
    project: starterProject,
    pages: [targetHomePage, ...skeleton.pages.filter((p) => p.id !== targetHomePage.id)],
    works,
    collections: [...(overlay?.collections ?? basePack.collections), ...skeleton.collections],
    assets: overlay?.assets ?? basePack.assets,
    resources,
    assetFiles: overlay?.assetFiles ?? basePack.assetFiles,
    toolVersion: options.appVersion,
    renderContractVersion: 4,
  });

  const resolved = resolvePageBlocks(targetHomePage, snapshot, {
    locale,
    purpose: 'review',
    sha256Hex,
  });
  const pageView = createBlockPageView(snapshot, resolved);
  const rendered = renderBlockPage({
    page: pageView,
    bundles: renderBundles,
    purpose: 'review',
    sha256Hex,
    ...(runtimeVendors === undefined ? {} : { runtimeVendors }),
  });

  if (!rendered.ok) {
    return notFoundPreview(options.templateId);
  }

  registerRenderedPreviewAssets(
    options.assetStore,
    rendered.value.resources,
    rendered.value.imagePaths,
    overlay?.mediaByPath ?? basePack.mediaByPath,
  );

  return {
    ok: true,
    html: rewritePreviewAssetUrls(rendered.value.rendered.html),
    contentType: 'text/html; charset=utf-8',
  };
}

export function readBlockPreviewAsset(
  assetStore: BlockPreviewAssetStore,
  hash: string,
): BlockPreviewAssetResult {
  if (!PREVIEW_ASSET_HASH_PATTERN.test(hash)) {
    return {
      ok: false,
      status: 404,
      failure: {
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'not-found', path: hash },
      },
    };
  }

  const cached = assetStore.get(hash);
  if (cached !== undefined) {
    return {
      ok: true,
      value: {
        bytes: cached.bytes,
        contentType: cached.contentType,
        cacheControl: ASSET_CACHE_CONTROL,
        etag: cached.etag,
      },
    };
  }

  // 只读回落：内置本地样片 WebP 即使在 LRU 驱逐后仍可直接命中
  const sample = findPreviewMediaByPath(`assets/${hash}`);
  if (sample !== undefined) {
    return {
      ok: true,
      value: {
        bytes: Buffer.from(sample.bytes),
        contentType: sample.mime,
        cacheControl: ASSET_CACHE_CONTROL,
        etag: `"${sample.sha256}"`,
      },
    };
  }

  return {
    ok: false,
    status: 404,
    failure: {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'not-found', path: hash },
    },
  };
}
