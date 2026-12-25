/**
 * 单块实时预览 HTML 与内容寻址子资源只读通道（ADR-0099 / D-300）：
 * - `GET /api/blocks/preview/:familyId/:blockId/:version`
 * - `GET /api/blocks/preview-asset/:hash`
 *
 * 全程纯内存、零写盘、不取项目 `.lock`、零外网请求；`origin=official` 时无需打开用户项目即可服务。
 * 渲染复用 `packages/site-runtime` 的 `renderBlockPage({ purpose: 'review', runtimeVendors })`，
 * 保持严格 `script-src 'self'` 与零 `'unsafe-inline'` CSP。
 */
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

import {
  BlockSlugSchema,
  ExactVersionSchema,
  PageCompositionSchema,
  SiteButtonKitIdSchema,
  SiteFooterLinksSchema,
  type Asset,
  type AssetArtifactFile,
  type Binding,
  type BlockInstance,
  type BlockResourceView,
  type Collection,
  type DesignBlockInstance,
  type PageComposition,
  type PageV2,
  type ProjectV2,
  type SiteButtonKitId,
  type StyleFamilyReference,
  type Work,
} from '@psb/core-schema';
import { sha256Hex } from '@psb/media';
import {
  ID_PATTERN,
  createProjectBlocksReader,
  readComposition,
  readPageDocuments,
  readProjectDocument,
  type ProposalItem,
  type ProposalRecord,
} from '@psb/project-io';
import {
  SITE_TEMPLATE_RECIPES,
  assembleSiteTemplate,
  blockResourceView,
  collectOfficialBlockIds,
  createBlockPageView,
  createBlockSourceSnapshot,
  createNodeResourceSource,
  loadAssetFiles,
  loadBlock,
  loadContentTolerant,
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

interface StagedPreviewBlockFiles {
  readonly blockId: string;
  readonly version: string;
  readonly blockJson: string;
  readonly indexHtml: string;
  readonly styleCss: string;
  readonly scriptMjs?: string;
}

function createMemoryProjectBlockReader(staged: StagedPreviewBlockFiles) {
  const encoder = new TextEncoder();
  const prefix = `${staged.blockId}/${staged.version}`;
  const files = new Map<string, Uint8Array>([
    [`${prefix}/block.json`, encoder.encode(staged.blockJson)],
    [`${prefix}/index.html`, encoder.encode(staged.indexHtml)],
    [`${prefix}/style.css`, encoder.encode(staged.styleCss)],
  ]);
  const entries = ['block.json', 'index.html', 'style.css'];
  if (staged.scriptMjs !== undefined) {
    files.set(`${prefix}/script.mjs`, encoder.encode(staged.scriptMjs));
    entries.push('script.mjs');
  }
  return {
    rootPath(): Promise<string> {
      return Promise.resolve('/__mem_block__');
    },
    readFile(relPath: string): Promise<Uint8Array | null> {
      return Promise.resolve(files.get(relPath) ?? null);
    },
    statFile(relPath: string): Promise<'file' | 'directory' | 'other' | null> {
      if (files.has(relPath)) return Promise.resolve('file');
      const normalized = relPath.replace(/^\/+|\/+$/gu, '');
      if (normalized === '' || normalized === staged.blockId || normalized === prefix) {
        return Promise.resolve('directory');
      }
      return Promise.resolve(null);
    },
    listDir(relPath: string): Promise<string[] | null> {
      const normalized = relPath.replace(/^\/+|\/+$/gu, '');
      if (normalized === '') return Promise.resolve([staged.blockId]);
      if (normalized === staged.blockId) return Promise.resolve([staged.version]);
      if (normalized === prefix) return Promise.resolve([...entries].sort());
      return Promise.resolve(null);
    },
    realpath(relPath: string): Promise<string | null> {
      const normalized = relPath.replace(/^\/+|\/+$/gu, '');
      if (
        files.has(normalized) ||
        normalized === '' ||
        normalized === staged.blockId ||
        normalized === prefix
      ) {
        return Promise.resolve(`/__mem_block__/${normalized}`);
      }
      return Promise.resolve(null);
    },
  };
}

async function loadTargetBlock(options: {
  readonly origin: 'official' | 'project';
  readonly familyId: string;
  readonly blockId: string;
  readonly version: string;
  readonly variantId?: string;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly projectRoot: string | null;
  readonly stagedBlocks?: ReadonlyMap<string, StagedPreviewBlockFiles>;
}): Promise<LoadedPreviewBlock | null> {
  if (options.origin === 'project') {
    const staged = options.stagedBlocks?.get(`${options.blockId}@${options.version}`);
    if (options.projectRoot === null && staged === undefined) {
      return null;
    }
    const officialBlockIds = await collectOfficialBlockIds(options.productionStyleFamilyRoots);
    const reader =
      staged !== undefined
        ? createMemoryProjectBlockReader(staged)
        : createProjectBlocksReader(options.projectRoot!);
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
      ...(overlay?.siteInfo.footerLinks === undefined || overlay.siteInfo.footerLinks.length === 0
        ? {}
        : { footerLinks: [...overlay.siteInfo.footerLinks] }),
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

export interface RenderProposalPreviewOptions {
  readonly proposal: ProposalRecord;
  readonly selectedItemIds?: readonly string[] | undefined;
  readonly locale?: string | null | undefined;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly runtimeVendorRoots: readonly string[];
  readonly projectRoot: string | null;
  readonly assetStore: BlockPreviewAssetStore;
  readonly appVersion: string;
}

export type ProposalPreviewResult =
  | {
      readonly ok: true;
      readonly proposalId: string;
      readonly pageId: string;
      readonly pageTitle: string;
      readonly beforeHtml: string;
      readonly afterHtml: string;
    }
  | { readonly ok: false; readonly status: 400 | 404; readonly failure: StudioFailure };

interface PreviewSiteState {
  project: ProjectV2;
  readonly pages: Map<string, PageV2>;
  readonly works: Map<string, Work>;
  collections: Collection[];
  readonly assets: Map<string, Asset>;
}

function isPreviewRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function mimeForPreviewFormat(format: AssetArtifactFile['format']): string {
  switch (format) {
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'jpeg':
      return 'image/jpeg';
  }
}

function applyPreviewLocalizedPatch(
  existing: Readonly<Record<string, string | undefined>> | undefined,
  incoming: unknown,
): Record<string, string> {
  const base: Record<string, string> = {};
  if (existing !== undefined) {
    for (const [k, v] of Object.entries(existing)) {
      if (typeof v === 'string') {
        base[k] = v;
      }
    }
  }
  if (isPreviewRecord(incoming)) {
    for (const [k, v] of Object.entries(incoming)) {
      if (typeof v === 'string') {
        base[k] = v;
      }
    }
  }
  return base;
}

function applyProposalItemToPreviewState(state: PreviewSiteState, item: ProposalItem): void {
  const patch = item.patch;
  switch (item.operation) {
    case 'update-page-blocks': {
      const existing = state.pages.get(item.targetId);
      if (existing === undefined) {
        if (isPreviewRecord(item.after) && 'layout' in item.after && 'kind' in item.after) {
          state.pages.set(item.targetId, structuredClone(item.after) as unknown as PageV2);
        }
        return;
      }
      if (isPreviewRecord(item.after) && 'layout' in item.after && 'kind' in item.after) {
        state.pages.set(item.targetId, structuredClone(item.after) as unknown as PageV2);
      } else if (isPreviewRecord(item.after) && Array.isArray(item.after['blocks'])) {
        state.pages.set(item.targetId, {
          ...existing,
          layout: {
            ...existing.layout,
            blocks: structuredClone(item.after['blocks']) as BlockInstance[],
          },
        });
      } else if (patch !== undefined) {
        if (isPreviewRecord(patch['layout'])) {
          state.pages.set(item.targetId, {
            ...existing,
            layout: structuredClone(patch['layout']) as unknown as PageV2['layout'],
          });
        } else if (Array.isArray(patch['blocks'])) {
          state.pages.set(item.targetId, {
            ...existing,
            layout: {
              ...existing.layout,
              blocks: structuredClone(patch['blocks']) as BlockInstance[],
            },
          });
        } else if (typeof patch['blockInstanceId'] === 'string') {
          const instanceId = patch['blockInstanceId'];
          state.pages.set(item.targetId, {
            ...existing,
            layout: {
              ...existing.layout,
              blocks: existing.layout.blocks.map((block) => {
                if (block.instanceId !== instanceId) return block;
                return {
                  ...block,
                  params: isPreviewRecord(patch['params'])
                    ? { ...block.params, ...patch['params'] }
                    : block.params,
                  bindings: isPreviewRecord(patch['bindings'])
                    ? ({ ...block.bindings, ...patch['bindings'] } as BlockInstance['bindings'])
                    : block.bindings,
                } as BlockInstance;
              }),
            },
          });
        }
      }
      return;
    }

    case 'upsert-page': {
      const candidate = isPreviewRecord(item.after)
        ? (item.after as unknown as PageV2)
        : isPreviewRecord(patch?.['page'])
          ? (patch['page'] as unknown as PageV2)
          : undefined;
      if (candidate !== undefined) {
        state.pages.set(item.targetId, structuredClone(candidate));
      }
      if (Array.isArray(patch?.['navigation'])) {
        state.project = {
          ...state.project,
          navigation: structuredClone(patch['navigation']) as ProjectV2['navigation'],
        };
      }
      return;
    }

    case 'delete-page': {
      state.pages.delete(item.targetId);
      state.project = {
        ...state.project,
        navigation: state.project.navigation.filter((n) => n.pageId !== item.targetId),
      };
      return;
    }

    case 'upsert-work': {
      const work = isPreviewRecord(item.after)
        ? (item.after as unknown as Work)
        : isPreviewRecord(patch?.['work'])
          ? (patch['work'] as unknown as Work)
          : undefined;
      if (work !== undefined) {
        state.works.set(item.targetId, structuredClone(work));
      }
      if (typeof patch?.['collectionId'] === 'string') {
        const colId = patch['collectionId'];
        state.collections = state.collections.map((c) =>
          c.id === colId && !c.workIds.includes(item.targetId)
            ? { ...c, workIds: [...c.workIds, item.targetId] }
            : c,
        );
      }
      return;
    }

    case 'delete-work': {
      state.works.delete(item.targetId);
      state.collections = state.collections.map((c) => ({
        ...c,
        workIds: c.workIds.filter((id) => id !== item.targetId),
      }));
      return;
    }

    case 'upsert-collection': {
      const col = isPreviewRecord(item.after)
        ? (item.after as unknown as Collection)
        : isPreviewRecord(patch?.['collection'])
          ? (patch['collection'] as unknown as Collection)
          : undefined;
      if (col !== undefined) {
        const idx = state.collections.findIndex((c) => c.id === col.id);
        if (idx >= 0) {
          state.collections = state.collections.map((c, i) => (i === idx ? col : c));
        } else {
          state.collections = [...state.collections, col];
        }
      }
      return;
    }

    case 'delete-collection': {
      state.collections = state.collections.filter((c) => c.id !== item.targetId);
      return;
    }

    case 'update-site-theme': {
      const rawTheme = isPreviewRecord(item.after)
        ? 'site' in item.after && isPreviewRecord(item.after['site'])
          ? (item.after['site']['theme'] as Record<string, unknown> | undefined)
          : item.after
        : isPreviewRecord(patch?.['theme'])
          ? patch['theme']
          : patch;
      if (isPreviewRecord(rawTheme)) {
        state.project = {
          ...state.project,
          site: {
            ...state.project.site,
            theme: {
              ...(state.project.site.theme ?? {}),
              ...(rawTheme as NonNullable<ProjectV2['site']['theme']>),
            },
          },
        };
      }
      return;
    }

    case 'style-swap': {
      if (isPreviewRecord(item.after) && 'schemaVersion' in item.after && 'site' in item.after) {
        state.project = structuredClone(item.after) as unknown as ProjectV2;
      }
      if (isPreviewRecord(patch?.['project'])) {
        state.project = structuredClone(patch['project']) as unknown as ProjectV2;
      }
      if (isPreviewRecord(patch?.['theme'])) {
        state.project = {
          ...state.project,
          site: {
            ...state.project.site,
            theme: {
              ...(state.project.site.theme ?? {}),
              ...(patch['theme'] as NonNullable<ProjectV2['site']['theme']>),
            },
          },
        };
      }
      if (Array.isArray(patch?.['pages'])) {
        for (const rawPage of patch['pages']) {
          if (isPreviewRecord(rawPage) && typeof rawPage['id'] === 'string') {
            state.pages.set(rawPage['id'], structuredClone(rawPage) as unknown as PageV2);
          }
        }
      }
      return;
    }

    case 'update-copy-i18n': {
      if (item.targetKind === 'project') {
        const nextSite = { ...state.project.site };
        if (typeof patch?.['name'] === 'string') nextSite.name = patch['name'];
        if (typeof patch?.['author'] === 'string') nextSite.author = patch['author'];
        if (isPreviewRecord(patch?.['footer'])) {
          nextSite.footer = applyPreviewLocalizedPatch(nextSite.footer, patch['footer']);
        }
        if (Array.isArray(patch?.['footerLinks'])) {
          if (patch['footerLinks'].length === 0) {
            delete nextSite.footerLinks;
          } else {
            const parsedLinks = SiteFooterLinksSchema.safeParse(patch['footerLinks']);
            if (parsedLinks.success) {
              nextSite.footerLinks = structuredClone(parsedLinks.data);
            }
          }
        }
        state.project = {
          ...state.project,
          site: nextSite,
          ...(Array.isArray(patch?.['navigation'])
            ? { navigation: structuredClone(patch['navigation']) as ProjectV2['navigation'] }
            : {}),
        };
      } else if (item.targetKind === 'page') {
        const page = state.pages.get(item.targetId);
        if (page !== undefined) {
          state.pages.set(item.targetId, {
            ...page,
            ...(typeof patch?.['title'] === 'string' ? { title: patch['title'] } : {}),
            ...(isPreviewRecord(patch?.['intro'])
              ? { intro: applyPreviewLocalizedPatch(page.intro, patch['intro']) }
              : {}),
          });
        }
      } else if (item.targetKind === 'work') {
        const work = state.works.get(item.targetId);
        if (work !== undefined) {
          state.works.set(item.targetId, {
            ...work,
            ...(typeof patch?.['title'] === 'string' ? { title: patch['title'] } : {}),
            ...(isPreviewRecord(patch?.['text'])
              ? { text: applyPreviewLocalizedPatch(work.text, patch['text']) }
              : {}),
          });
        }
      } else if (item.targetKind === 'collection' && typeof patch?.['name'] === 'string') {
        state.collections = state.collections.map((c) =>
          c.id === item.targetId ? { ...c, name: patch['name'] as string } : c,
        );
      }
      return;
    }

    case 'update-media-protection': {
      const nextSettings = { ...state.project.settings };
      if (isPreviewRecord(patch?.['mediaProtection'])) {
        nextSettings.mediaProtection = {
          ...(nextSettings.mediaProtection ?? {}),
          ...(patch['mediaProtection'] as NonNullable<ProjectV2['settings']['mediaProtection']>),
        };
      }
      if (typeof patch?.['defaultLightbox'] === 'boolean') {
        nextSettings.defaultLightbox = patch['defaultLightbox'];
      }
      if (typeof patch?.['localeSwitcher'] === 'string') {
        nextSettings.localeSwitcher = patch['localeSwitcher'] as NonNullable<
          ProjectV2['settings']['localeSwitcher']
        >;
      }
      state.project = { ...state.project, settings: nextSettings };
      return;
    }

    case 'curate-media': {
      const updates = Array.isArray(patch?.['updates'])
        ? patch['updates'].filter(isPreviewRecord)
        : patch !== undefined && typeof patch['assetId'] === 'string'
          ? [patch]
          : [];
      for (const update of updates) {
        const assetId = typeof update['assetId'] === 'string' ? update['assetId'] : undefined;
        if (assetId === undefined) continue;
        const current = state.assets.get(assetId);
        if (current === undefined) continue;
        state.assets.set(assetId, {
          ...current,
          ...(typeof update['title'] === 'string' ? { title: update['title'] } : {}),
          ...(update['rotation'] === 0 ||
          update['rotation'] === 90 ||
          update['rotation'] === 180 ||
          update['rotation'] === 270
            ? { rotation: update['rotation'] }
            : {}),
          ...(isPreviewRecord(update['focalPoint']) &&
          typeof update['focalPoint']['x'] === 'number' &&
          typeof update['focalPoint']['y'] === 'number'
            ? { focalPoint: { x: update['focalPoint']['x'], y: update['focalPoint']['y'] } }
            : {}),
        });
      }
      return;
    }

    case 'publish-site':
    case 'record-deployment':
      return;

    case 'promote-block':
    case 'custom': {
      if (isPreviewRecord(patch?.['page']) && typeof patch['page']['id'] === 'string') {
        state.pages.set(patch['page']['id'], structuredClone(patch['page']) as unknown as PageV2);
      }
      return;
    }
  }
}

function renderFallbackStateHtml(
  project: ProjectV2,
  page: PageV2 | undefined,
  works: readonly Work[],
  collections: readonly Collection[],
  locale: string,
  emptyNotice: string,
): string {
  const palette = project.site.theme?.palette ?? 'darkroom';
  const isLight = palette === 'paper' || palette === 'pure';
  const bg = isLight ? '#faf8f4' : '#0f1218';
  const card = isLight ? '#ffffff' : '#181c24';
  const fg = isLight ? '#18181b' : '#f3f5f8';
  const muted = isLight ? '#52525b' : '#98a2b3';
  const border = isLight ? 'rgba(24,24,27,0.12)' : 'rgba(255,255,255,0.12)';
  const pageTitle = page?.title ?? project.site.name;
  const pageIntro = page?.intro[locale] ?? page?.intro[project.site.sourceLocale] ?? '';

  const blockCards =
    page === undefined
      ? `<div class="card"><p>${escapeHtmlText(emptyNotice)}</p></div>`
      : page.layout.blocks.length === 0
        ? `<div class="card"><p>${escapeHtmlText(emptyNotice)}</p></div>`
        : page.layout.blocks
            .map(
              (block, index) =>
                `<div class="card"><div class="meta">#${String(index + 1)} · ${escapeHtmlText(block.blockId)} · ${escapeHtmlText(block.variantId)}</div><pre>${escapeHtmlText(JSON.stringify(block.params))}</pre></div>`,
            )
            .join('');

  return `<!DOCTYPE html>
<html lang="${escapeHtmlText(locale)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtmlText(pageTitle)}</title>
<style>
  body { margin: 0; padding: 24px; background: ${bg}; color: ${fg}; font-family: system-ui, -apple-system, sans-serif; }
  header { padding-bottom: 16px; margin-bottom: 16px; border-bottom: 1px solid ${border}; }
  h1 { margin: 0 0 6px; font-size: 20px; }
  .sub { margin: 0; font-size: 13px; color: ${muted}; }
  .meta-bar { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 10px; font-size: 12px; color: ${muted}; }
  .card { padding: 14px; margin-bottom: 12px; border: 1px solid ${border}; border-radius: 8px; background: ${card}; }
  .meta { font-size: 12px; font-weight: 600; margin-bottom: 6px; }
  pre { margin: 0; font-size: 11px; color: ${muted}; white-space: pre-wrap; word-break: break-word; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtmlText(pageTitle)}</h1>
    ${pageIntro !== '' ? `<p class="sub">${escapeHtmlText(pageIntro)}</p>` : ''}
    <div class="meta-bar">
      <span>${escapeHtmlText(project.site.name)}</span>
      <span>色盘: ${escapeHtmlText(palette)}</span>
      <span>作品: ${String(works.length)}</span>
      <span>合集: ${String(collections.length)}</span>
    </div>
  </header>
  ${blockCards}
</body>
</html>`;
}

async function renderSingleProposalStateHtml(options: {
  readonly state: PreviewSiteState;
  readonly targetPageId: string;
  readonly locale: string;
  readonly assets: readonly Asset[];
  readonly previewAssetFiles: Readonly<Record<string, readonly AssetArtifactFile[]>>;
  readonly mediaFiles: ReadonlyMap<string, PreviewOverlayMediaFile>;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly runtimeVendorRoots: readonly string[];
  readonly projectRoot: string;
  readonly assetStore: BlockPreviewAssetStore;
  readonly appVersion: string;
  readonly missingNotice: string;
  readonly stagedBlocks?: ReadonlyMap<string, StagedPreviewBlockFiles>;
}): Promise<string> {
  const page = options.state.pages.get(options.targetPageId);
  const works = [...options.state.works.values()];
  if (page === undefined || page.layout.blocks.length === 0) {
    return renderFallbackStateHtml(
      options.state.project,
      page,
      works,
      options.state.collections,
      options.locale,
      options.missingNotice,
    );
  }

  const renderBundles: BlockRenderBundle[] = [];
  const resources: BlockResourceView[] = [];
  const vendorSet = new Set<RuntimeVendorId>();
  const loadedKeys = new Set<string>();

  for (const block of page.layout.blocks) {
    if (block.source === 'system') {
      continue;
    }
    const familyId =
      block.source === 'design'
        ? (block.family?.id ?? options.state.project.site.styleFamily?.id ?? '')
        : '';
    const key = `${block.source}:${familyId}:${block.blockId}:${block.blockVersion}:${block.variantId}`;
    if (loadedKeys.has(key)) {
      continue;
    }
    loadedKeys.add(key);

    if (block.source === 'design' && familyId === '') {
      continue;
    }

    const loaded = await loadTargetBlock({
      origin: block.source === 'project' ? 'project' : 'official',
      familyId,
      blockId: block.blockId,
      version: block.blockVersion,
      variantId: block.variantId,
      productionStyleFamilyRoots: options.productionStyleFamilyRoots,
      projectRoot: options.projectRoot,
      ...(options.stagedBlocks === undefined ? {} : { stagedBlocks: options.stagedBlocks }),
    });
    if (loaded === null) {
      continue;
    }
    for (const vendorId of loaded.resource.runtimeAssets ?? []) {
      vendorSet.add(vendorId);
    }
    resources.push(loaded.resource);
    renderBundles.push({
      bundle: loaded.bundle,
      resource: loaded.resource,
      files: loaded.runtimeFiles,
      ...(loaded.enhancement === undefined ? {} : { enhancement: loaded.enhancement }),
    });
  }

  if (renderBundles.length === 0) {
    return renderFallbackStateHtml(
      options.state.project,
      page,
      works,
      options.state.collections,
      options.locale,
      options.missingNotice,
    );
  }

  const runtimeVendors =
    vendorSet.size > 0
      ? await loadRuntimeVendors(options.runtimeVendorRoots, [...vendorSet])
      : undefined;

  const previewProject: ProjectV2 = {
    ...options.state.project,
    site: {
      ...options.state.project.site,
      basePath: PREVIEW_ASSET_BASE_PATH,
    },
  };

  const snapshot = createBlockSourceSnapshot({
    project: previewProject,
    pages: [...options.state.pages.values()],
    works,
    collections: options.state.collections,
    assets: options.assets,
    resources,
    assetFiles: options.previewAssetFiles,
    toolVersion: options.appVersion,
    renderContractVersion: 4,
  });

  const resolved = resolvePageBlocks(page, snapshot, {
    locale: options.locale,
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
    return renderFallbackStateHtml(
      options.state.project,
      page,
      works,
      options.state.collections,
      options.locale,
      options.missingNotice,
    );
  }

  registerRenderedPreviewAssets(
    options.assetStore,
    rendered.value.resources,
    rendered.value.imagePaths,
    options.mediaFiles,
  );

  return rewritePreviewAssetUrls(rendered.value.rendered.html);
}

function notFoundProposalPreview(path: string): ProposalPreviewResult {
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

/**
 * 在内存中渲染提案改前（before）与改后（after）完整预览 HTML（Track 1D / ADR-0111）。
 */
export async function renderProposalPreview(
  options: RenderProposalPreviewOptions,
): Promise<ProposalPreviewResult> {
  if (options.projectRoot === null) {
    return notFoundProposalPreview(options.proposal.id);
  }
  const projectDoc = await readProjectDocument(options.projectRoot);
  if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
    return notFoundProposalPreview(options.proposal.id);
  }

  const content = await loadContentTolerant(options.projectRoot, { skipPages: true }).catch(
    () => null,
  );
  if (content === null) {
    return notFoundProposalPreview(options.proposal.id);
  }
  const pageDocs = await readPageDocuments(options.projectRoot).catch(() => []);
  const diskAssetFiles = await loadAssetFiles(options.projectRoot, content.value.assets).catch(
    (): Readonly<Record<string, readonly AssetArtifactFile[]>> => ({}),
  );

  const previewAssetFiles: Record<string, AssetArtifactFile[]> = {};
  const mediaFiles = new Map<string, PreviewOverlayMediaFile>();
  for (const asset of content.value.assets) {
    const files = diskAssetFiles[asset.id] ?? [];
    const mapped: AssetArtifactFile[] = [];
    for (const f of files) {
      try {
        const bytes = new Uint8Array(await readFile(join(options.projectRoot, f.path)));
        const flatPath = `assets/${asset.sha256.slice(0, 12)}-${String(f.w)}.${f.format}`;
        mediaFiles.set(flatPath, {
          bytes,
          mime: mimeForPreviewFormat(f.format),
          sha256: f.sha256,
        });
        mapped.push({
          ...f,
          path: flatPath,
        });
      } catch {
        // 忽略单个缺档文件
      }
    }
    if (mapped.length > 0) {
      previewAssetFiles[asset.id] = mapped;
    }
  }

  const beforePages = new Map<string, PageV2>();
  for (const doc of pageDocs) {
    if (doc.kind === 'v2') {
      beforePages.set(doc.value.id, structuredClone(doc.value));
    }
  }
  const beforeWorks = new Map<string, Work>();
  for (const work of content.value.works) {
    beforeWorks.set(work.id, structuredClone(work));
  }

  const beforeAssets = new Map<string, Asset>();
  for (const asset of content.value.assets) {
    beforeAssets.set(asset.id, structuredClone(asset));
  }

  const beforeState: PreviewSiteState = {
    project: structuredClone(projectDoc.value.value),
    pages: beforePages,
    works: beforeWorks,
    collections: structuredClone([...content.value.collections]),
    assets: beforeAssets,
  };

  const afterState: PreviewSiteState = {
    project: structuredClone(beforeState.project),
    pages: new Map(
      [...beforeState.pages.entries()].map(([id, page]) => [id, structuredClone(page)]),
    ),
    works: new Map(
      [...beforeState.works.entries()].map(([id, work]) => [id, structuredClone(work)]),
    ),
    collections: structuredClone(beforeState.collections),
    assets: new Map(
      [...beforeState.assets.entries()].map(([id, asset]) => [id, structuredClone(asset)]),
    ),
  };

  const selectedSet =
    options.selectedItemIds !== undefined
      ? new Set(options.selectedItemIds)
      : new Set(
          options.proposal.items
            .filter((item) => item.selectedByDefault !== false && item.status !== 'discarded')
            .map((item) => item.id),
        );

  const selectedItems = options.proposal.items.filter((item) => selectedSet.has(item.id));
  const stagedBlocks = new Map<string, StagedPreviewBlockFiles>();
  let promotedPageId: string | undefined;
  for (const item of selectedItems) {
    applyProposalItemToPreviewState(afterState, item);
    if (item.operation === 'promote-block' && isPreviewRecord(item.patch)) {
      const bId = typeof item.patch['blockId'] === 'string' ? item.patch['blockId'] : undefined;
      const ver = typeof item.patch['version'] === 'string' ? item.patch['version'] : undefined;
      const rawFiles = isPreviewRecord(item.patch['blockFiles'])
        ? item.patch['blockFiles']
        : undefined;
      if (
        bId !== undefined &&
        ver !== undefined &&
        rawFiles !== undefined &&
        typeof rawFiles['block.json'] === 'string' &&
        typeof rawFiles['index.html'] === 'string' &&
        typeof rawFiles['style.css'] === 'string'
      ) {
        stagedBlocks.set(`${bId}@${ver}`, {
          blockId: bId,
          version: ver,
          blockJson: rawFiles['block.json'],
          indexHtml: rawFiles['index.html'],
          styleCss: rawFiles['style.css'],
          ...(typeof rawFiles['script.mjs'] === 'string'
            ? { scriptMjs: rawFiles['script.mjs'] }
            : {}),
        });
      }
      if (
        promotedPageId === undefined &&
        isPreviewRecord(item.patch['page']) &&
        typeof item.patch['page']['id'] === 'string'
      ) {
        promotedPageId = item.patch['page']['id'];
      }
    }
  }

  const candidatePageId =
    options.proposal.overlay?.previewPageIds?.find(
      (id) => beforeState.pages.has(id) || afterState.pages.has(id),
    ) ??
    promotedPageId ??
    selectedItems.find((item) => item.targetKind === 'page')?.targetId ??
    options.proposal.items.find((item) => item.targetKind === 'page')?.targetId ??
    [...beforeState.pages.values()].find((p) => p.kind === 'home')?.id ??
    beforeState.pages.keys().next().value ??
    afterState.pages.keys().next().value ??
    '';

  const locale =
    options.locale !== undefined &&
    options.locale !== null &&
    options.locale !== '' &&
    beforeState.project.site.locales.includes(options.locale)
      ? options.locale
      : beforeState.project.site.sourceLocale;

  const targetPageTitle =
    afterState.pages.get(candidatePageId)?.title ??
    beforeState.pages.get(candidatePageId)?.title ??
    options.proposal.title;

  const [beforeHtml, afterHtml] = await Promise.all([
    renderSingleProposalStateHtml({
      state: beforeState,
      targetPageId: candidatePageId,
      locale,
      assets: content.value.assets,
      previewAssetFiles,
      mediaFiles,
      productionStyleFamilyRoots: options.productionStyleFamilyRoots,
      runtimeVendorRoots: options.runtimeVendorRoots,
      projectRoot: options.projectRoot,
      assetStore: options.assetStore,
      appVersion: options.appVersion,
      missingNotice: '当前线上暂无该页面或未放置板块',
    }),
    renderSingleProposalStateHtml({
      state: afterState,
      targetPageId: candidatePageId,
      locale,
      assets: [...afterState.assets.values()],
      previewAssetFiles,
      mediaFiles,
      productionStyleFamilyRoots: options.productionStyleFamilyRoots,
      runtimeVendorRoots: options.runtimeVendorRoots,
      projectRoot: options.projectRoot,
      assetStore: options.assetStore,
      appVersion: options.appVersion,
      missingNotice: '改后页面暂无板块或已被移入回收区',
      ...(stagedBlocks.size > 0 ? { stagedBlocks } : {}),
    }),
  ]);

  return {
    ok: true,
    proposalId: options.proposal.id,
    pageId: candidatePageId,
    pageTitle: targetPageTitle,
    beforeHtml,
    afterHtml,
  };
}
