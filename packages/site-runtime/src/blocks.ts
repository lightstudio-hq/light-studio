import { createHash } from 'node:crypto';
import type { BlockPageView } from '@psb/compose';
import type {
  AssetArtifactFile,
  BlockClickAction,
  BlockResourceView,
  ComposedImage,
  Diagnostic,
  LinkRole,
  PageHeadingMode,
  RenderedPage,
  ResolvedBlock,
  Sha256Hex,
  SiteManifestV2,
} from '@psb/core-schema';
import { isDefaultFocalPoint, isSafeExternalUrl, normalizeFocalPoint } from '@psb/core-schema';
import type { BlockBundle } from '@psb/templates';
import {
  assembleItemCaption,
  assembleItemExifLine,
  escapeBlockText,
  hasInteractiveElement,
  prepareBlockMarkup,
  type BlockImagePreloadCandidate,
  type BlockRenderImageVariant,
  type BlockRenderItem,
  type BlockRenderLink,
} from '@psb/templates/block-render';
import { resolveHref } from './href.js';
import { BLOCK_ENHANCEMENT_SOURCE } from './block-enhancement.js';
import { ANTI_THEFT_CSS, buildAntiTheftScriptSource } from './anti-theft.js';
import { LIGHTBOX_CSS, LIGHTBOX_SCRIPT_SOURCE } from './lightbox.js';
import {
  blockHref,
  LOCALE_SWITCHER_SCRIPT_SOURCE,
  NEUTRAL_CHROME_CSS,
  renderNeutralChrome,
} from './neutral-chrome.js';
import { neutralMessage, renderNeutralState } from './neutral-state.js';
import type { Result } from './result.js';
import {
  BLOCK_SCROLL_TRANSITION_SOURCE,
  hasActiveScrollTransitions,
} from './scroll-transitions.js';
import { buildSiteThemeStylesheet } from './theme-css.js';

export type RuntimeVendorId = 'three';
export interface RuntimeVendorAsset {
  readonly bytes: Uint8Array;
  readonly sha256: string;
}
export type RuntimeVendorMap = Readonly<Partial<Record<RuntimeVendorId, RuntimeVendorAsset>>>;

export interface BlockOutputFile {
  readonly path: string;
  readonly kind: 'style' | 'script' | 'font' | 'image';
  readonly bytes: Uint8Array;
  readonly sha256: string;
}
export interface BlockRenderBundle {
  readonly bundle: BlockBundle;
  readonly resource: BlockResourceView;
  readonly files?: Readonly<Record<string, BlockOutputFile>>;
  readonly enhancement?: {
    readonly source: string;
    readonly sha256: string;
    readonly admission: 'host-reviewed' | 'project-guarded' | 'test-only';
    readonly motion: boolean;
  };
}
export interface RenderedBlockPage {
  readonly rendered: RenderedPage;
  readonly resources: readonly BlockOutputFile[];
  readonly blocks: SiteManifestV2['pages'][number]['blocks'];
  readonly imagePaths: readonly string[];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function imageView(value: unknown): ComposedImage | undefined {
  const candidate = record(value);
  return candidate !== undefined &&
    typeof candidate['assetId'] === 'string' &&
    Array.isArray(candidate['files'])
    ? (value as ComposedImage)
    : undefined;
}

const BLOCK_IMAGE_SIZES = '(min-width: 767px) 50vw, 100vw';
const FALLBACK_FORMAT_PRIORITY: Record<'webp' | 'jpeg', number> = {
  webp: 0,
  jpeg: 1,
};
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/u;

export interface DualFormatResponsiveFiles {
  readonly fallbackFiles: readonly AssetArtifactFile[];
  readonly avifFiles: readonly AssetArtifactFile[];
}

export function selectDualFormatResponsiveFiles(
  files: readonly AssetArtifactFile[],
): DualFormatResponsiveFiles {
  const avifByWidth = new Map<number, AssetArtifactFile>();
  const nonAvifByWidth = new Map<number, AssetArtifactFile>();
  for (const file of files) {
    if (file.format === 'avif') {
      if (!avifByWidth.has(file.w)) {
        avifByWidth.set(file.w, file);
      }
      continue;
    }
    const current = nonAvifByWidth.get(file.w);
    if (
      current === undefined ||
      (current.format !== 'avif' &&
        FALLBACK_FORMAT_PRIORITY[file.format] < FALLBACK_FORMAT_PRIORITY[current.format])
    ) {
      nonAvifByWidth.set(file.w, file);
    }
  }
  const sortedAvif = [...avifByWidth.values()].sort((left, right) => left.w - right.w);
  const sortedNonAvif = [...nonAvifByWidth.values()].sort((left, right) => left.w - right.w);
  if (sortedNonAvif.length === 0) {
    return {
      fallbackFiles: sortedAvif,
      avifFiles: [],
    };
  }
  return {
    fallbackFiles: sortedNonAvif,
    avifFiles: sortedAvif,
  };
}

function publicExif(exif: ComposedImage['exif']): ComposedImage['exif'] {
  if (exif === undefined || exif === null) {
    return exif;
  }
  return {
    capturedAt: exif.capturedAt,
    camera: exif.camera,
    lens: exif.lens,
    focalLength: exif.focalLength,
    aperture: exif.aperture,
    shutter: exif.shutter,
    iso: exif.iso,
    location: null,
    readOk: exif.readOk,
  };
}

function contentItems(value: unknown): Array<{
  image: ComposedImage;
  title: string;
  workText?: string;
  href?: string;
  sceneNote?: string;
  seriesFrameCount?: number;
}> {
  const image = imageView(value);
  if (image !== undefined) return [{ image, title: image.alt }];
  if (Array.isArray(value)) return value.flatMap(contentItems);
  const entry = record(value);
  if (entry === undefined) return [];
  if (Array.isArray(entry['images'])) {
    const sceneNotes = record(entry['sceneNotes']);
    const workText = typeof entry['text'] === 'string' ? entry['text'] : undefined;
    const isSeriesCoverCard =
      entry['kind'] === 'series' &&
      typeof entry['memberCount'] === 'number' &&
      entry['memberCount'] > 1 &&
      entry['images'].length === 1;
    const seriesFrameCount = isSeriesCoverCard ? (entry['memberCount'] as number) : undefined;
    return entry['images'].flatMap(contentItems).map((item) => {
      const rawNote = sceneNotes?.[item.image.assetId];
      const sceneNote = typeof rawNote === 'string' ? rawNote : item.sceneNote;
      const nextWorkText = workText ?? item.workText;
      return {
        ...item,
        title: typeof entry['title'] === 'string' ? entry['title'] : item.title,
        ...(nextWorkText === undefined ? {} : { workText: nextWorkText }),
        ...(typeof entry['href'] === 'string' ? { href: entry['href'] } : {}),
        ...(sceneNote === undefined ? {} : { sceneNote }),
        ...(seriesFrameCount === undefined ? {} : { seriesFrameCount }),
      };
    });
  }
  return ['members', 'cover'].flatMap((key) => contentItems(entry[key]));
}

function localBlockHref(page: BlockPageView, href: string): string {
  const root = page.basePath + '/';
  const hash = href.indexOf('#');
  const path = hash === -1 ? href : href.slice(0, hash);
  if (!path.startsWith(root) || !path.endsWith('/')) throw new Error('Invalid block link');
  const address = path.slice(root.length).replace(/\/$/u, '');
  return (
    blockHref(page, (address === '' ? '' : address + '/') + 'index.html') +
    (hash === -1 ? '' : href.slice(hash))
  );
}

function resolvedBlockHref(page: BlockPageView, href: string): string {
  if (isSafeExternalUrl(href))
    return resolveHref({ from: page.path, to: href, basePath: page.basePath });
  return localBlockHref(page, href);
}

function diagnostic(page: BlockPageView, block: ResolvedBlock, reason: string): Diagnostic {
  return {
    code: 'block.incompatible',
    severity: 'error',
    params: { blockId: block.blockId, reason },
    target: { kind: 'page', id: page.id },
  };
}

function outputFile(
  kind: BlockOutputFile['kind'],
  source: string | Uint8Array,
  extension: string,
  hash: Sha256Hex,
): BlockOutputFile {
  const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source;
  const sha256 = hash(bytes);
  return { kind, bytes, sha256, path: 'assets/' + sha256 + '.' + extension };
}

function neutralBlock(
  block: ResolvedBlock,
  page: BlockPageView,
): {
  readonly html: string;
  readonly styleHashes: readonly string[];
  readonly preloadCandidates: readonly BlockImagePreloadCandidate[];
} {
  const styleHashes = new Set<string>();
  const preloadCandidates: BlockImagePreloadCandidate[] = [];
  const text = Object.entries(block.inputs)
    .flatMap(([name, input]) =>
      typeof input.value === 'string' && input.value !== ''
        ? [
            name === 'body'
              ? '<pre>' + escapeBlockText(input.value) + '</pre>'
              : '<p>' + escapeBlockText(input.value) + '</p>',
          ]
        : [],
    )
    .join('');
  const items = Object.values(block.inputs).flatMap((input) => contentItems(input.value));
  const images = items
    .map((item) => {
      const { fallbackFiles, avifFiles } = selectDualFormatResponsiveFiles(item.image.files);
      const file = fallbackFiles[0];
      if (file === undefined) throw new Error('Missing resolved image');
      const fallbackSrcset = fallbackFiles
        .map((candidate) => `${blockHref(page, candidate.path)} ${candidate.w}w`)
        .join(', ');
      const srcsetAttr =
        fallbackFiles.length > 1
          ? ' srcset="' +
            escapeBlockText(fallbackSrcset) +
            '" sizes="' +
            escapeBlockText(BLOCK_IMAGE_SIZES) +
            '"'
          : '';
      const styleDecls: string[] = [];
      if (item.image.focalPoint !== undefined && !isDefaultFocalPoint(item.image.focalPoint)) {
        const fp = normalizeFocalPoint(item.image.focalPoint);
        const pct = (axis: number): string => `${String(Number((axis * 100).toFixed(2)))}%`;
        styleDecls.push(`object-position:${pct(fp.x)} ${pct(fp.y)}`);
      }
      let ambientAttr = '';
      if (
        item.image.ambientColors !== undefined &&
        HEX_COLOR_RE.test(item.image.ambientColors.top) &&
        HEX_COLOR_RE.test(item.image.ambientColors.bottom)
      ) {
        const top = item.image.ambientColors.top.toLowerCase();
        const bottom = item.image.ambientColors.bottom.toLowerCase();
        styleDecls.push(
          `background-image:linear-gradient(180deg,${top} 0%,${bottom} 100%)`,
          `background-color:${top}`,
        );
        ambientAttr = ' data-psb-ambient="1"';
      }
      let styleAttr = '';
      if (styleDecls.length > 0) {
        const rawStyle = styleDecls.join(';');
        styleHashes.add("'sha256-" + createHash('sha256').update(rawStyle).digest('base64') + "'");
        styleAttr = ' style="' + escapeBlockText(rawStyle) + '"';
      }
      const imgHtml =
        '<img src="' +
        escapeBlockText(blockHref(page, file.path)) +
        '" width="' +
        item.image.width +
        '" height="' +
        item.image.height +
        '"' +
        srcsetAttr +
        ambientAttr +
        styleAttr +
        ' alt="' +
        escapeBlockText(item.image.alt) +
        '">';
      if (avifFiles.length > 0) {
        const avifSrcset = avifFiles
          .map((candidate) => `${blockHref(page, candidate.path)} ${candidate.w}w`)
          .join(', ');
        preloadCandidates.push({
          type: 'image/avif',
          imagesrcset: avifSrcset,
          imagesizes: BLOCK_IMAGE_SIZES,
          loading: 'auto',
        });
        return (
          '<figure><picture data-psb-picture="1"><source type="image/avif" srcset="' +
          escapeBlockText(avifSrcset) +
          '" sizes="' +
          escapeBlockText(BLOCK_IMAGE_SIZES) +
          '">' +
          imgHtml +
          '</picture></figure>'
        );
      }
      preloadCandidates.push({
        type: file.format === 'jpeg' ? 'image/jpeg' : 'image/webp',
        imagesrcset: fallbackSrcset,
        imagesizes: BLOCK_IMAGE_SIZES,
        loading: 'auto',
      });
      return '<figure>' + imgHtml + '</figure>';
    })
    .join('');
  const links = Object.entries(block.inputs)
    .flatMap(([name, input]) => {
      if (name.startsWith('entry-') && record(input.value) !== undefined) {
        const entry = input.value as {
          title?: string;
          href?: string | null;
          count?: number;
          intro?: string;
        };
        const title = entry.title ?? '';
        const intro = entry.intro ?? '';
        const hasCount = typeof entry.count === 'number';
        const hasHref = typeof entry.href === 'string' && entry.href !== '';
        if (!hasHref && title === '' && intro === '' && !hasCount) return [];
        const href = hasHref ? resolvedBlockHref(page, entry.href!) : undefined;
        const extra =
          href !== undefined && isSafeExternalUrl(href)
            ? ' target="_blank" rel="noopener noreferrer"'
            : '';
        return [
          '<article><p>' +
            (href !== undefined
              ? '<a href="' +
                escapeBlockText(href) +
                '"' +
                extra +
                '>' +
                escapeBlockText(title) +
                '</a>'
              : escapeBlockText(title)) +
            '</p>' +
            (intro !== '' ? '<p>' + escapeBlockText(intro) + '</p>' : '') +
            (hasCount ? '<p>' + String(entry.count) + '</p>' : '') +
            '</article>',
        ];
      }
      if (!Array.isArray(input.value)) return [];
      return input.value.flatMap((value) => {
        const link = record(value);
        if (
          link === undefined ||
          typeof link['label'] !== 'string' ||
          typeof link['href'] !== 'string'
        )
          return [];
        const targetHref = resolvedBlockHref(page, link['href']);
        const extra = isSafeExternalUrl(targetHref)
          ? ' target="_blank" rel="noopener noreferrer"'
          : '';
        return [
          '<p><a href="' +
            escapeBlockText(targetHref) +
            '"' +
            extra +
            '>' +
            escapeBlockText(link['label']) +
            '</a></p>',
        ];
      });
    })
    .join('');
  return {
    html: '<div class="psb-neutral-content">' + text + images + links + '</div>',
    styleHashes: [...styleHashes],
    preloadCandidates,
  };
}

const IMAGE_INPUT_TYPES = new Set(['works', 'collection', 'assets', 'context']);

export function projectBlockRenderItems(
  block: ResolvedBlock,
  page: BlockPageView,
  resource: BlockResourceView,
): readonly BlockRenderItem[] {
  const selected = resource.inputs.filter(
    (contract) =>
      (contract.role === 'content' || contract.role === 'decoration') &&
      IMAGE_INPUT_TYPES.has(contract.type),
  );
  return selected
    .flatMap((contract) => contentItems(block.inputs[contract.name]?.value))
    .map((item) => {
      const { fallbackFiles, avifFiles } = selectDualFormatResponsiveFiles(item.image.files);
      const primary = fallbackFiles[0];
      if (primary === undefined) throw new Error('Missing resolved image');
      const fallbackVariants: BlockRenderImageVariant[] = fallbackFiles.map((file) => ({
        url: blockHref(page, file.path),
        w: file.w,
        format: file.format,
      }));
      const avifVariants: BlockRenderImageVariant[] = avifFiles.map((file) => ({
        url: blockHref(page, file.path),
        w: file.w,
        format: file.format,
      }));
      const variants: BlockRenderImageVariant[] = [...avifVariants, ...fallbackVariants];
      const srcset =
        fallbackVariants.length > 1
          ? fallbackVariants.map((variant) => `${variant.url} ${variant.w}w`).join(', ')
          : undefined;
      const hasSizes = srcset !== undefined || avifVariants.length > 0;
      const fullImage = blockHref(
        page,
        item.image.fullImage ?? fallbackFiles.at(-1)?.path ?? primary.path,
      );
      const fullAvifFile = avifFiles.at(-1);
      const fullAvifImage =
        fullAvifFile === undefined ? undefined : blockHref(page, fullAvifFile.path);
      const sanitizedExif = publicExif(item.image.exif);
      const effectiveTitle = item.image.titleOverride?.trim() || item.title;
      const effectiveLocation =
        item.image.locationNameOverride?.trim() || item.image.locationName?.trim() || undefined;
      const caption = assembleItemCaption({
        title: effectiveTitle,
        ...(item.workText === undefined ? {} : { workText: item.workText }),
        ...(item.image.text === undefined ? {} : { text: item.image.text }),
        ...(item.sceneNote === undefined ? {} : { sceneNote: item.sceneNote }),
        ...(item.image.titleOverride === undefined
          ? {}
          : { titleOverride: item.image.titleOverride }),
        ...(item.image.textOverride === undefined ? {} : { textOverride: item.image.textOverride }),
        ...(item.image.locationName === undefined ? {} : { locationName: item.image.locationName }),
        ...(item.image.locationNameOverride === undefined
          ? {}
          : { locationNameOverride: item.image.locationNameOverride }),
      });
      const exifLine = assembleItemExifLine(sanitizedExif, effectiveLocation);
      return {
        image: blockHref(page, primary.path),
        alt: item.image.alt,
        title: effectiveTitle,
        width: item.image.width,
        height: item.image.height,
        variants,
        ...(srcset === undefined ? {} : { srcset }),
        ...(hasSizes ? { sizes: BLOCK_IMAGE_SIZES } : {}),
        ...(item.href === undefined ? {} : { href: localBlockHref(page, item.href) }),
        ...(item.image.text === undefined ? {} : { text: item.image.text }),
        ...(item.workText === undefined ? {} : { workText: item.workText }),
        ...(item.sceneNote === undefined ? {} : { sceneNote: item.sceneNote }),
        ...(effectiveLocation === undefined ? {} : { locationName: effectiveLocation }),
        ...(item.image.titleOverride === undefined
          ? {}
          : { titleOverride: item.image.titleOverride }),
        ...(item.image.textOverride === undefined ? {} : { textOverride: item.image.textOverride }),
        ...(item.image.locationNameOverride === undefined
          ? {}
          : { locationNameOverride: item.image.locationNameOverride }),
        caption,
        exifLine,
        ...(sanitizedExif === undefined ? {} : { exif: sanitizedExif }),
        ...(item.image.params === undefined
          ? {}
          : { params: item.image.params.map((entry) => ({ ...entry })) }),
        ...(item.image.rotation === undefined ? {} : { rotation: item.image.rotation }),
        ...(item.image.focalPoint === undefined ? {} : { focalPoint: item.image.focalPoint }),
        ...(item.image.ambientColors === undefined
          ? {}
          : { ambientColors: item.image.ambientColors }),
        fullImage,
        ...(fullAvifImage === undefined ? {} : { fullAvifImage }),
        ...(item.seriesFrameCount === undefined ? {} : { seriesFrameCount: item.seriesFrameCount }),
      };
    });
}

export function resolveEffectiveBlockClick(
  block: ResolvedBlock,
  page: BlockPageView,
  bundle: BlockRenderBundle | undefined,
  hasRenderedImages: boolean,
): {
  readonly clickAction: BlockClickAction | undefined;
  readonly enableLightboxRuntime: boolean;
} {
  if (block.source === 'system') {
    return { clickAction: undefined, enableLightboxRuntime: false };
  }
  const hasExplicitMap = page.explicitClickActions !== undefined;
  const instanceExplicit = hasExplicitMap
    ? page.explicitClickActions[block.instanceId]
    : block.clickAction !== bundle?.resource.defaultClickAction
      ? block.clickAction
      : undefined;

  if (instanceExplicit !== undefined) {
    return {
      clickAction: instanceExplicit,
      enableLightboxRuntime: instanceExplicit === 'lightbox' && hasRenderedImages,
    };
  }

  const manifestDefault = bundle?.resource.defaultClickAction ?? block.clickAction;
  if (manifestDefault === 'link' || manifestDefault === 'work-detail') {
    return { clickAction: manifestDefault, enableLightboxRuntime: false };
  }
  if (manifestDefault === 'lightbox') {
    const canOwnLightbox = bundle?.enhancement === undefined && hasRenderedImages;
    return {
      clickAction: 'lightbox',
      enableLightboxRuntime: canOwnLightbox,
    };
  }

  if (
    page.defaultLightbox === true &&
    page.kind !== 'detail' &&
    block.blockLink === undefined &&
    bundle?.enhancement === undefined &&
    hasRenderedImages
  ) {
    return {
      clickAction: 'lightbox',
      enableLightboxRuntime: true,
    };
  }

  return { clickAction: manifestDefault, enableLightboxRuntime: false };
}

export function renderBlock(input: {
  readonly block: ResolvedBlock;
  readonly page: BlockPageView;
  readonly bundle: BlockRenderBundle;
  readonly sha256Hex: Sha256Hex;
}): Result<{
  html: string;
  resources: BlockOutputFile[];
  styleHashes: string[];
  imagePaths: string[];
  preloadCandidates: BlockImagePreloadCandidate[];
  lightboxActive: boolean;
}> {
  const { block, page, bundle, sha256Hex } = input;
  const selected = bundle.resource.inputs.filter(
    (contract) =>
      (contract.role === 'content' || contract.role === 'decoration') &&
      IMAGE_INPUT_TYPES.has(contract.type),
  );
  const items = [...projectBlockRenderItems(block, page, bundle.resource)];
  const text: Record<string, string> = Object.create(null) as Record<string, string>;
  const links: Record<string, string> = Object.create(null) as Record<string, string>;
  const linkLists: Record<string, BlockRenderLink[]> = Object.create(null) as Record<
    string,
    BlockRenderLink[]
  >;
  const richTextKeys = new Set<string>();
  for (const contract of bundle.resource.inputs) {
    const inputRecord = block.inputs[contract.name];
    const value = inputRecord?.value;
    if (contract.richText === true || inputRecord?.format === 'rich') {
      richTextKeys.add(contract.name);
    }
    if (contract.type === 'text' && typeof value === 'string') text[contract.name] = value;
    if (contract.type === 'context')
      for (const [field, fieldValue] of Object.entries(record(value) ?? {}))
        if (typeof fieldValue === 'string') text[`${contract.name}.${field}`] = fieldValue;
    if (contract.type === 'links' && Array.isArray(value)) {
      const entries: BlockRenderLink[] = [];
      for (const item of value) {
        const entry = record(item);
        const rawHref = entry?.['href'];
        if (typeof rawHref !== 'string' || rawHref === '') continue;
        const resolved = resolvedBlockHref(page, rawHref);
        const rawLabel = typeof entry?.['label'] === 'string' ? entry['label'].trim() : '';
        const fallbackLabel = rawHref.replace(/^(?:mailto:|tel:)/i, '');
        const rawRole = entry?.['role'];
        const role: LinkRole | undefined =
          rawRole === 'primary' || rawRole === 'secondary' || rawRole === 'link'
            ? rawRole
            : undefined;
        entries.push({
          label: rawLabel !== '' ? rawLabel : fallbackLabel,
          href: resolved,
          ...(isSafeExternalUrl(rawHref) ? { external: true } : {}),
          ...(role === undefined ? {} : { role }),
        });
      }
      linkLists[contract.name] = entries;
      if (entries[0] !== undefined) links[contract.name] = entries[0].href;
    }
  }
  const urls = Object.fromEntries(
    Object.entries(bundle.files ?? {}).map(([source, file]) => [
      source,
      blockHref(page, file.path),
    ]),
  );
  const tentativeClick = resolveEffectiveBlockClick(
    block,
    page,
    bundle,
    items.length > 0 && /<img\b/iu.test(bundle.bundle.html),
  );
  const prepared = prepareBlockMarkup(bundle.bundle, {
    instanceId: 'i-' + block.instanceId,
    items,
    params: block.params,
    text,
    richTextKeys,
    links,
    linkLists,
    adapted: bundle.resource.adapterVersion === 'w16-s3-content-v1',
    assetUrls: urls,
    lightbox: tentativeClick.enableLightboxRuntime,
    ...(typeof block.params['headerPreset'] === 'string'
      ? { headerPreset: block.params['headerPreset'] }
      : {}),
  });
  if (!prepared.ok) return prepared;

  let blockHtml = prepared.value.html;
  const effectiveClickAction =
    tentativeClick.clickAction ?? block.clickAction ?? bundle.resource.defaultClickAction ?? 'none';
  if (effectiveClickAction === 'link' && block.blockLink?.href) {
    if (hasInteractiveElement(blockHtml)) {
      return { ok: false, diagnostics: [diagnostic(page, block, 'nested-interactive')] };
    }
    const rawHref = block.blockLink.href;
    const hitHref = resolvedBlockHref(page, rawHref);
    const isExternalHttp = isSafeExternalUrl(rawHref) && /^https?:\/\//i.test(rawHref);
    const rawLabel =
      (typeof block.params['headerTitle'] === 'string' && block.params['headerTitle'].trim()) ||
      (typeof block.params['title'] === 'string' && block.params['title'].trim()) ||
      page.title ||
      block.blockId;
    blockHtml +=
      '<a class="psb-block-hitarea" href="' +
      escapeBlockText(hitHref) +
      '"' +
      (isExternalHttp ? ' target="_blank" rel="noopener noreferrer"' : '') +
      ' aria-label="' +
      escapeBlockText(rawLabel) +
      '"></a>';
  }

  const css = outputFile('style', prepared.value.css, 'css', sha256Hex);
  const used = Object.values(bundle.files ?? {}).filter((file) =>
    prepared.value.usedUrls.includes(blockHref(page, file.path)),
  );
  const usedUrlSet = new Set(prepared.value.usedUrls);
  const seenImagePaths = new Set<string>();
  const imagePaths: string[] = [];
  for (const contract of selected) {
    for (const entry of contentItems(block.inputs[contract.name]?.value)) {
      const { fallbackFiles, avifFiles } = selectDualFormatResponsiveFiles(entry.image.files);
      for (const file of [...avifFiles, ...fallbackFiles]) {
        if (usedUrlSet.has(blockHref(page, file.path)) && !seenImagePaths.has(file.path)) {
          seenImagePaths.add(file.path);
          imagePaths.push(file.path);
        }
      }
    }
  }
  const actualHasImages = imagePaths.length > 0 && /<img\b/iu.test(blockHtml);
  const finalClick = resolveEffectiveBlockClick(block, page, bundle, actualHasImages);
  return {
    ok: true,
    value: {
      html: blockHtml,
      resources: [css, ...used],
      styleHashes: [...prepared.value.styleHashes],
      imagePaths,
      preloadCandidates: [...prepared.value.preloadCandidates],
      lightboxActive: finalClick.enableLightboxRuntime,
    },
  };
}

function findMatchingBundle(
  block: ResolvedBlock,
  bundles: readonly BlockRenderBundle[],
): BlockRenderBundle | undefined {
  return bundles.find(
    (candidate) =>
      (block.source === 'project'
        ? candidate.resource.origin === 'project'
        : candidate.resource.origin !== 'project') &&
      candidate.resource.blockId === block.blockId &&
      candidate.resource.blockVersion === block.blockVersion &&
      candidate.resource.variantId === block.variantId &&
      (block.resourceDigest === undefined || candidate.resource.digest === block.resourceDigest) &&
      (block.familyDigest === undefined || candidate.resource.familyDigest === block.familyDigest),
  );
}

function shouldRenderPageHeading(
  page: BlockPageView,
  bundles: readonly BlockRenderBundle[],
): boolean {
  if (page.kind !== 'page' && page.kind !== 'detail') return false;
  const mode: PageHeadingMode = page.pageHeading ?? 'auto';
  if (mode === 'show') return true;
  if (mode === 'hide') return false;
  const first = page.resolved.blocks[0];
  if (first === undefined || first.state !== 'ready') return true;
  const firstBundle = first.source === 'system' ? undefined : findMatchingBundle(first, bundles);
  if (firstBundle?.resource.header?.suppressesPageHeading === true) return false;
  const hasBlockHeader =
    typeof first.params['headerPreset'] === 'string' &&
    first.params['headerPreset'] !== '' &&
    typeof first.params['headerTitle'] === 'string' &&
    first.params['headerTitle'].trim() !== '';
  return !hasBlockHeader;
}

function buildSectionOpenTag(
  block: ResolvedBlock,
  page: BlockPageView,
  bundle?: BlockRenderBundle,
  hasRenderedImages = false,
): string {
  const attrs: string[] = [
    `id="block-${escapeBlockText(block.instanceId)}"`,
    `data-block-instance="${escapeBlockText(block.instanceId)}"`,
  ];
  const surface = block.surface;
  if (surface?.tone !== undefined) attrs.push(`data-tone="${escapeBlockText(surface.tone)}"`);
  if (surface?.spacing !== undefined)
    attrs.push(`data-spacing="${escapeBlockText(surface.spacing)}"`);
  if (surface?.width !== undefined) attrs.push(`data-width="${escapeBlockText(surface.width)}"`);
  if (surface?.seam !== undefined) attrs.push(`data-seam="${escapeBlockText(surface.seam)}"`);
  if (surface?.scrollTransition !== undefined) {
    attrs.push(`data-scroll-transition="${escapeBlockText(surface.scrollTransition)}"`);
  }
  const decision = resolveEffectiveBlockClick(block, page, bundle, hasRenderedImages);
  if (decision.clickAction !== undefined) {
    attrs.push(`data-click-action="${escapeBlockText(decision.clickAction)}"`);
  }
  if (decision.enableLightboxRuntime) {
    attrs.push('data-psb-lightbox="1"');
  }
  if (decision.clickAction === 'work-detail' && block.blockLink?.href) {
    attrs.push(
      `data-work-href="${escapeBlockText(resolvedBlockHref(page, block.blockLink.href))}"`,
    );
  }
  return `<section ${attrs.join(' ')}>`;
}

function selectHeroPreloadLinks(
  blockCandidates: readonly (readonly BlockImagePreloadCandidate[])[],
): string {
  const seen = new Set<string>();
  const picked: BlockImagePreloadCandidate[] = [];
  for (const list of blockCandidates) {
    for (const candidate of list) {
      if (candidate.loading !== 'eager') continue;
      if (seen.has(candidate.imagesrcset)) continue;
      seen.add(candidate.imagesrcset);
      picked.push(candidate);
      if (picked.length >= 2) break;
    }
    if (picked.length >= 2) break;
  }
  return picked
    .map(
      (candidate) =>
        '<link rel="preload" as="image" type="' +
        escapeBlockText(candidate.type) +
        '" imagesrcset="' +
        escapeBlockText(candidate.imagesrcset) +
        '" imagesizes="' +
        escapeBlockText(candidate.imagesizes) +
        '" fetchpriority="high">',
    )
    .join('');
}

export function renderBlockPage(input: {
  readonly page: BlockPageView;
  readonly bundles: readonly BlockRenderBundle[];
  readonly purpose: 'production' | 'review';
  readonly sha256Hex: Sha256Hex;
  readonly runtimeVendors?: RuntimeVendorMap;
}): Result<RenderedBlockPage> {
  const { page, bundles, purpose, sha256Hex, runtimeVendors } = input;
  const resources = new Map<string, BlockOutputFile>();
  const use = (file: BlockOutputFile): void => {
    resources.set(file.path, file);
  };
  use(outputFile('style', NEUTRAL_CHROME_CSS, 'css', sha256Hex));
  const primaryFamilyTokens = bundles.find(
    (candidate) => candidate.bundle.familyTokens !== undefined,
  )?.bundle.familyTokens;
  use(
    outputFile(
      'style',
      buildSiteThemeStylesheet(page.theme, primaryFamilyTokens),
      'css',
      sha256Hex,
    ),
  );

  const body: string[] = [];
  const hashes = new Set<string>();
  const capabilities: string[] = [];
  const blocks: RenderedBlockPage['blocks'] = [];
  const imagePaths = new Set<string>();
  const neededVendors = new Set<RuntimeVendorId>();
  const pagePreloadCandidates: Array<readonly BlockImagePreloadCandidate[]> = [];
  let pageHasLightbox = false;
  const scripts: Array<{
    instanceId: string;
    module: string;
    inputs: Record<string, unknown>;
    params: ResolvedBlock['params'];
    motion: boolean;
  }> = [];
  const invalidState = (title: string): string =>
    renderNeutralState('invalid', {
      title,
      locale: page.locale,
      href: blockHref(page, 'index.html'),
      heading: false,
    });
  if (purpose === 'production' && !page.resolved.contentReady)
    return { ok: false, diagnostics: [...page.resolved.diagnostics] };
  if (page.kind === 'withdrawn' || page.kind === 'moved-alias')
    body.push(
      renderNeutralState(page.kind === 'withdrawn' ? 'withdrawn' : 'moved', {
        locale: page.locale,
        title: page.title,
        href:
          page.movedTo === undefined
            ? blockHref(page, 'index.html')
            : blockHref(page, page.movedTo),
      }),
    );
  else
    for (const block of page.resolved.blocks) {
      const bundle = block.source === 'system' ? undefined : findMatchingBundle(block, bundles);
      const prefix = buildSectionOpenTag(block, page, bundle);
      if (block.state !== 'ready') {
        body.push(
          prefix +
            renderNeutralState(
              block.state === 'neutral-empty'
                ? 'empty'
                : block.state === 'neutral-insufficient'
                  ? 'insufficient'
                  : 'invalid',
              {
                title: page.title,
                locale: page.locale,
                href: blockHref(page, 'index.html'),
                heading: false,
              },
            ) +
            '</section>',
        );
        continue;
      }
      if (block.source === 'system') {
        try {
          const neutralRendered = neutralBlock(block, page);
          body.push(prefix + neutralRendered.html + '</section>');
          for (const hash of neutralRendered.styleHashes) hashes.add(hash);
          if (neutralRendered.preloadCandidates.length > 0) {
            pagePreloadCandidates.push(neutralRendered.preloadCandidates);
          }
          for (const item of Object.values(block.inputs).flatMap((input) =>
            contentItems(input.value),
          )) {
            const { fallbackFiles, avifFiles } = selectDualFormatResponsiveFiles(item.image.files);
            for (const file of [...avifFiles, ...fallbackFiles]) {
              imagePaths.add(file.path);
            }
          }
        } catch {
          if (purpose === 'production')
            return { ok: false, diagnostics: [diagnostic(page, block, 'resource-missing')] };
          body.push(prefix + invalidState(page.title) + '</section>');
        }
        continue;
      }
      if (
        bundle === undefined ||
        (purpose === 'production' &&
          (bundle.resource.admission !== 'production-approved' ||
            bundle.bundle.manifest.provenance.status !== 'approved'))
      ) {
        if (purpose === 'production')
          return { ok: false, diagnostics: [diagnostic(page, block, 'review-only')] };
        body.push(prefix + invalidState(page.title) + '</section>');
        continue;
      }
      const scriptAllowedInProduction =
        bundle.enhancement !== undefined &&
        (bundle.enhancement.admission === 'host-reviewed' ||
          (block.source === 'project' && bundle.enhancement.admission === 'project-guarded'));
      if (
        (bundle.bundle.script !== undefined || bundle.enhancement !== undefined) &&
        (bundle.enhancement === undefined ||
          bundle.enhancement.sha256 !==
            sha256Hex(new TextEncoder().encode(bundle.enhancement.source)) ||
          bundle.enhancement.source !== bundle.bundle.script ||
          (purpose === 'production' && !scriptAllowedInProduction))
      ) {
        if (purpose === 'production')
          return { ok: false, diagnostics: [diagnostic(page, block, 'script-not-admitted')] };
        body.push(prefix + invalidState(page.title) + '</section>');
        continue;
      }
      const requiredVendors =
        bundle.resource.runtimeAssets ?? bundle.bundle.variant.runtimeAssets ?? [];
      let vendorMissing = false;
      for (const vendorId of requiredVendors) {
        const vendor = runtimeVendors?.[vendorId];
        if (
          vendor === undefined ||
          vendor.bytes.byteLength === 0 ||
          vendor.sha256 !== sha256Hex(vendor.bytes)
        ) {
          vendorMissing = true;
          break;
        }
      }
      if (vendorMissing) {
        if (purpose === 'production')
          return { ok: false, diagnostics: [diagnostic(page, block, 'resource-missing')] };
        body.push(prefix + invalidState(page.title) + '</section>');
        continue;
      }
      let result: ReturnType<typeof renderBlock>;
      try {
        result = renderBlock({ block, page, bundle, sha256Hex });
      } catch {
        result = { ok: false, diagnostics: [diagnostic(page, block, 'resource-missing')] };
      }
      if (!result.ok) {
        if (purpose === 'production') return result;
        body.push(prefix + invalidState(page.title) + '</section>');
        continue;
      }
      const readyHasImages =
        result.value.imagePaths.length > 0 && /<img\b/iu.test(result.value.html);
      const readyPrefix = buildSectionOpenTag(block, page, bundle, readyHasImages);
      body.push(readyPrefix + result.value.html + '</section>');
      if (result.value.lightboxActive) {
        pageHasLightbox = true;
      }
      if (result.value.preloadCandidates.length > 0) {
        pagePreloadCandidates.push(result.value.preloadCandidates);
      }
      for (const path of result.value.imagePaths) imagePaths.add(path);
      for (const file of result.value.resources) use(file);
      for (const hash of result.value.styleHashes) hashes.add(hash);
      for (const capability of bundle.bundle.variant.capabilities?.provides ?? []) {
        const mode = capability === 'site-navigation' ? page.chrome.navigation : page.chrome.footer;
        if (mode === 'neutral' || capabilities.includes(capability))
          return { ok: false, diagnostics: [diagnostic(page, block, 'chrome-conflict')] };
        capabilities.push(capability);
      }
      blocks.push({
        instanceId: block.instanceId,
        blockId: block.blockId,
        blockVersion: block.blockVersion,
        variantId: block.variantId,
        adapterVersion: bundle.resource.adapterVersion,
        digest: bundle.resource.digest,
      });
      for (const vendorId of requiredVendors) {
        neededVendors.add(vendorId);
      }
      if (bundle.enhancement !== undefined) {
        const module = outputFile('script', bundle.enhancement.source, 'mjs', sha256Hex);
        use(module);
        scripts.push({
          instanceId: block.instanceId,
          module: module.path,
          inputs: Object.fromEntries(
            Object.entries(block.inputs).map(([name, input]) => [name, input.value]),
          ),
          params: block.params,
          motion: bundle.enhancement.motion,
        });
      }
    }
  if (body.length === 0)
    body.push(
      renderNeutralState('empty', {
        locale: page.locale,
        title: page.title,
        href: blockHref(page, 'index.html'),
        heading: false,
      }),
    );
  const vendorScripts: BlockOutputFile[] = [];
  for (const vendorId of neededVendors) {
    const vendor = runtimeVendors?.[vendorId];
    if (vendor === undefined) continue;
    const vendorFile: BlockOutputFile = {
      kind: 'script',
      bytes: vendor.bytes,
      sha256: vendor.sha256,
      path: 'assets/' + vendor.sha256 + '.js',
    };
    use(vendorFile);
    vendorScripts.push(vendorFile);
  }
  let boot: BlockOutputFile | undefined;
  if (scripts.length > 0) {
    const runtime = outputFile('script', BLOCK_ENHANCEMENT_SOURCE, 'mjs', sha256Hex);
    use(runtime);
    const relativeToAssets = (path: string): string =>
      path.startsWith('assets/') ? `./${path.slice('assets/'.length)}` : `./${path}`;
    const imports = [...new Set(scripts.map((spec) => spec.module))]
      .map(
        (module) =>
          JSON.stringify(module) + ':()=>import(' + JSON.stringify(relativeToAssets(module)) + ')',
      )
      .join(',');
    const source =
      'import {createEnhancementController} from ' +
      JSON.stringify(relativeToAssets(runtime.path)) +
      ';const loaders={' +
      imports +
      '};const controller=createEnhancementController({load:id=>loaders[id](),reducedMotion:matchMedia("(prefers-reduced-motion: reduce)").matches,errorMessage:' +
      JSON.stringify(neutralMessage('ui.block.enhancement-failed', page.locale)) +
      '});const specs=' +
      JSON.stringify(scripts).replaceAll('<', '\\u003c') +
      ';const roots=new Map();for(const spec of specs){const root=document.getElementById("block-"+spec.instanceId);if(root){roots.set(root,spec);controller.mount({...spec,root});}}const observer=new MutationObserver(()=>{for(const root of roots.keys())if(!root.isConnected){roots.delete(root);controller.unmount(root);}});observer.observe(document.getElementById("psb-main"),{childList:true,subtree:true});addEventListener("pagehide",(event)=>{if(!event.persisted){observer.disconnect();controller.dispose();}});';
    boot = outputFile('script', source, 'mjs', sha256Hex);
    use(boot);
  }
  let scrollRuntime: BlockOutputFile | undefined;
  if (hasActiveScrollTransitions(page.resolved.blocks)) {
    scrollRuntime = outputFile('script', BLOCK_SCROLL_TRANSITION_SOURCE, 'mjs', sha256Hex);
    use(scrollRuntime);
  }
  let antiTheftRuntime: BlockOutputFile | undefined;
  if (page.antiTheft?.enabled === true) {
    use(outputFile('style', ANTI_THEFT_CSS, 'css', sha256Hex));
    antiTheftRuntime = outputFile(
      'script',
      buildAntiTheftScriptSource(page.antiTheft),
      'mjs',
      sha256Hex,
    );
    use(antiTheftRuntime);
  }
  let lightboxRuntime: BlockOutputFile | undefined;
  if (pageHasLightbox) {
    use(outputFile('style', LIGHTBOX_CSS, 'css', sha256Hex));
    lightboxRuntime = outputFile('script', LIGHTBOX_SCRIPT_SOURCE, 'mjs', sha256Hex);
    use(lightboxRuntime);
  }
  const preloadLinks = selectHeroPreloadLinks(pagePreloadCandidates);
  const chrome = renderNeutralChrome(page, capabilities);
  let localeSwitcherRuntime: BlockOutputFile | undefined;
  if (chrome.needsLocaleSwitcherScript) {
    localeSwitcherRuntime = outputFile('script', LOCALE_SWITCHER_SCRIPT_SOURCE, 'mjs', sha256Hex);
    use(localeSwitcherRuntime);
  }
  const css = [...resources.values()]
    .filter((file) => file.kind === 'style')
    .map(
      (file) =>
        '<link rel="stylesheet" href="' + escapeBlockText(blockHref(page, file.path)) + '">',
    )
    .join('');
  const csp =
    "default-src 'none'; img-src 'self'; font-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-hashes' " +
    [...hashes].join(' ') +
    "; script-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
  const isFlatSingleLocale =
    (page.locales?.length ?? 0) <= 1 && page.hreflangBasePath === undefined;
  const alternate = page.hreflang
    .map(
      (entry) =>
        '<link rel="alternate" hreflang="' +
        escapeBlockText(entry.locale) +
        '" href="' +
        escapeBlockText(
          resolveHref(
            isFlatSingleLocale
              ? {
                  from: page.path,
                  to: entry.address === 'index' ? 'index.html' : entry.address + '/index.html',
                  basePath: page.basePath,
                }
              : {
                  from: page.locale + '/' + page.path,
                  to:
                    entry.locale +
                    '/' +
                    (entry.address === 'index' ? 'index.html' : entry.address + '/index.html'),
                  basePath: page.hreflangBasePath ?? page.basePath,
                },
          ),
        ) +
        '">',
    )
    .join('');
  const title =
    '<div class="psb-page-heading"><h1>' +
    escapeBlockText(page.title) +
    '</h1>' +
    (page.intro === '' ? '' : '<p>' + escapeBlockText(page.intro) + '</p>') +
    '</div>';
  const showHeading = shouldRenderPageHeading(page, bundles);
  const fields = page.detailFields
    .map(
      (field) =>
        '<p>' + escapeBlockText(field.label) + ': ' + escapeBlockText(field.value) + '</p>',
    )
    .join('');
  const buttonKit = page.theme?.buttonKit ?? 'minimal-rail';
  const paletteAttr =
    page.theme?.palette === undefined
      ? ''
      : page.theme.palette === 'paper' || page.theme.palette === 'pure'
        ? ' data-psb-light="true"'
        : ' data-psb-light="false"';
  const html =
    '<!doctype html>\n<html lang="' +
    escapeBlockText(page.locale) +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="' +
    escapeBlockText(csp) +
    '"><title>' +
    escapeBlockText(page.title) +
    '</title>' +
    (page.kind === 'withdrawn' || page.kind === 'moved-alias'
      ? '<meta name="robots" content="noindex">'
      : '') +
    preloadLinks +
    css +
    alternate +
    '</head><body data-button-kit="' +
    escapeBlockText(buttonKit) +
    '"' +
    paletteAttr +
    '>' +
    chrome.before +
    '<main id="psb-main">' +
    (showHeading ? title : '') +
    body.join('') +
    (fields === '' ? '' : '<section class="psb-neutral-content">' + fields + '</section>') +
    '</main>' +
    chrome.after +
    vendorScripts
      .map(
        (file) =>
          '<script defer src="' + escapeBlockText(blockHref(page, file.path)) + '"></script>',
      )
      .join('') +
    (boot === undefined
      ? ''
      : '<script type="module" src="' +
        escapeBlockText(blockHref(page, boot.path)) +
        '"></script>') +
    (scrollRuntime === undefined
      ? ''
      : '<script type="module" src="' +
        escapeBlockText(blockHref(page, scrollRuntime.path)) +
        '"></script>') +
    (antiTheftRuntime === undefined
      ? ''
      : '<script type="module" src="' +
        escapeBlockText(blockHref(page, antiTheftRuntime.path)) +
        '"></script>') +
    (lightboxRuntime === undefined
      ? ''
      : '<script type="module" src="' +
        escapeBlockText(blockHref(page, lightboxRuntime.path)) +
        '"></script>') +
    (localeSwitcherRuntime === undefined
      ? ''
      : '<script type="module" src="' +
        escapeBlockText(blockHref(page, localeSwitcherRuntime.path)) +
        '"></script>') +
    '</body></html>';
  return {
    ok: true,
    value: {
      rendered: { kind: page.kind, path: page.path, html },
      resources: [...resources.values()],
      blocks,
      imagePaths: [...imagePaths],
    },
  };
}
