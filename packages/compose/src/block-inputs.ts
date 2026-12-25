import type {
  Asset,
  Binding,
  BindingItemOverride,
  BlockDependencySet,
  BlockEntityReference,
  BlockInputContract,
  BlockInstance,
  BlockSourceSnapshot,
  CatalogEntry,
  ComposedImage,
  Diagnostic,
  FooterLinkIcon,
  FooterLinkItem,
  LinkTarget,
  PageV2,
  ResolveBlockOptions,
  ResolvedBlockLink,
  ResolvedBlockWork,
  Work,
} from '@psb/core-schema';
import {
  ModuleSchema,
  computeExifFrameTotalHeight,
  effectiveAssetDimensions,
  isSafeExternalUrl,
  normalizeFocalPoint,
} from '@psb/core-schema';

import type { BlockDependencies } from './block-dependencies.js';
import { diagnostic } from './diagnostics.js';

export interface BlockInputContext {
  readonly snapshot: BlockSourceSnapshot;
  readonly page: PageV2;
  readonly instance: BlockInstance;
  readonly options: ResolveBlockOptions;
  readonly inputName: string;
  readonly dependencies: BlockDependencies;
  readonly diagnostics: Diagnostic[];
}

interface ComposeLocalizedEntry {
  readonly normKey: string;
  readonly value: string;
}

function isComposeTraditionalZh(norm: string): boolean {
  return (
    norm === 'zh-tw' ||
    norm === 'zh-hk' ||
    norm === 'zh-mo' ||
    norm === 'zh-hant' ||
    norm.startsWith('zh-hant-')
  );
}

function matchComposeTag(
  entries: readonly ComposeLocalizedEntry[],
  rawTag: string,
): string | undefined {
  const normTag = rawTag.trim().replace(/_/g, '-').toLowerCase();
  if (normTag === '') {
    return undefined;
  }
  const exact = entries.find((entry) => entry.normKey === normTag);
  if (exact !== undefined) {
    return exact.value;
  }
  const findKey = (key: string): string | undefined =>
    entries.find((entry) => entry.normKey === key)?.value;
  const findSorted = (predicate: (normKey: string) => boolean): string | undefined =>
    entries
      .filter((entry) => predicate(entry.normKey))
      .sort((a, b) => a.normKey.localeCompare(b.normKey))[0]?.value;

  if (normTag === 'en' || normTag.startsWith('en-')) {
    return findKey('en') ?? findKey('en-us') ?? findSorted((key) => key.startsWith('en-'));
  }
  if (normTag === 'ja' || normTag.startsWith('ja-')) {
    return findKey('ja') ?? findKey('ja-jp') ?? findSorted((key) => key.startsWith('ja-'));
  }
  if (isComposeTraditionalZh(normTag)) {
    return (
      findKey('zh-tw') ??
      findKey('zh-hant') ??
      findKey('zh-hant-tw') ??
      findSorted((key) => key.startsWith('zh-hant-')) ??
      findKey('zh-hk') ??
      findKey('zh-mo')
    );
  }
  if (normTag === 'zh' || normTag.startsWith('zh-')) {
    return (
      findKey('zh-cn') ??
      findKey('zh-hans') ??
      findKey('zh-hans-cn') ??
      findSorted((key) => key.startsWith('zh-hans-')) ??
      findKey('zh') ??
      findKey('zh-sg') ??
      findSorted((key) => key.startsWith('zh-') && !isComposeTraditionalZh(key))
    );
  }
  const base = normTag.split('-')[0] ?? normTag;
  return (
    (base !== '' && base !== normTag ? findKey(base) : undefined) ??
    (base !== '' ? findSorted((key) => key.startsWith(`${base}-`)) : undefined)
  );
}

export function localized(
  value: Readonly<Record<string, string | undefined>>,
  locale: string,
  sourceLocale: string,
): string {
  const direct = Object.prototype.hasOwnProperty.call(value, locale) ? value[locale] : undefined;
  if (typeof direct === 'string') {
    return direct;
  }
  const entries: ComposeLocalizedEntry[] = [];
  for (const [rawKey, rawVal] of Object.entries(value)) {
    if (typeof rawVal === 'string') {
      entries.push({
        normKey: rawKey.trim().replace(/_/g, '-').toLowerCase(),
        value: rawVal,
      });
    }
  }
  if (entries.length === 0) {
    return '';
  }
  const targetHit = matchComposeTag(entries, locale);
  if (targetHit !== undefined) {
    return targetHit;
  }
  const sourceDirect = Object.prototype.hasOwnProperty.call(value, sourceLocale)
    ? value[sourceLocale]
    : undefined;
  if (typeof sourceDirect === 'string') {
    return sourceDirect;
  }
  return matchComposeTag(entries, sourceLocale) ?? '';
}

/**
 * 仅在目标语言（含 BCP-47 同源标签）内查找译文，不回退到源语言。
 */
export function matchLocalizedTargetOnly(
  value: Readonly<Record<string, string | undefined>> | undefined,
  locale: string,
): string {
  if (value === undefined) {
    return '';
  }
  const direct = Object.prototype.hasOwnProperty.call(value, locale) ? value[locale] : undefined;
  if (typeof direct === 'string' && direct.trim().length > 0) {
    return direct;
  }
  const entries: ComposeLocalizedEntry[] = [];
  for (const [rawKey, rawVal] of Object.entries(value)) {
    if (typeof rawVal === 'string' && rawVal.trim().length > 0) {
      entries.push({
        normKey: rawKey.trim().replace(/_/g, '-').toLowerCase(),
        value: rawVal,
      });
    }
  }
  return matchComposeTag(entries, locale) ?? '';
}

export interface ResolvedFooterLinkItem {
  readonly label: string;
  readonly url: string;
  readonly icon: FooterLinkIcon;
}

/**
 * 解析站点页脚附加链接（ADR-0122 / D-324）：按目标语言 → 源语言 → 首个非空译文（按语言键排序）
 * 解析展示文案，并过滤空白项；缺省图标回退 `'none'`。
 */
export function resolveFooterLinks(
  items: readonly FooterLinkItem[] | undefined,
  locale: string,
  sourceLocale: string,
): readonly ResolvedFooterLinkItem[] {
  if (items === undefined || items.length === 0) {
    return [];
  }
  const resolved: ResolvedFooterLinkItem[] = [];
  for (const item of items) {
    let label =
      matchLocalizedTargetOnly(item.label, locale) ||
      matchLocalizedTargetOnly(item.label, sourceLocale);
    if (label === '') {
      const fallbackEntry = Object.entries(item.label)
        .filter(([, val]) => typeof val === 'string' && val.trim().length > 0)
        .sort(([left], [right]) => left.localeCompare(right))[0];
      label = fallbackEntry?.[1] ?? '';
    }
    const trimmed = label.trim();
    if (trimmed === '') {
      continue;
    }
    const trimmedUrl = typeof item.url === 'string' ? item.url.trim() : '';
    if (!isSafeExternalUrl(trimmedUrl)) {
      continue;
    }
    resolved.push({
      label: trimmed,
      url: trimmedUrl,
      icon: item.icon ?? 'none',
    });
  }
  return resolved;
}

/**
 * 解析实体多语言标题 / 名称 / 场景补充说明（ADR-0117 / D-318）。
 *
 * 与 `@psb/i18n` 的 `resolveEntityTitle` 同口径：按 BCP-47 精确键 → 同源语言标签 → `sourceLocale`
 * 匹配非空值，未命中时回退必填主值 `primary`（不做首条可用值回退，也不返回纯空白条目）。
 */
export function resolveEntityTitle(
  primary: string,
  localizedMap: Readonly<Record<string, string | undefined>> | undefined,
  locale: string,
  sourceLocale?: string,
): string {
  if (localizedMap === undefined) {
    return primary;
  }
  const entries: ComposeLocalizedEntry[] = [];
  for (const [rawKey, rawVal] of Object.entries(localizedMap)) {
    if (typeof rawVal === 'string' && rawVal.trim().length > 0) {
      entries.push({
        normKey: rawKey.trim().replace(/_/g, '-').toLowerCase(),
        value: rawVal,
      });
    }
  }
  if (entries.length === 0) {
    return primary;
  }
  const direct = Object.prototype.hasOwnProperty.call(localizedMap, locale)
    ? localizedMap[locale]
    : undefined;
  if (typeof direct === 'string' && direct.trim().length > 0) {
    return direct;
  }
  const targetHit = matchComposeTag(entries, locale);
  if (targetHit !== undefined) {
    return targetHit;
  }
  if (typeof sourceLocale === 'string' && sourceLocale.trim() !== '') {
    const sourceDirect = Object.prototype.hasOwnProperty.call(localizedMap, sourceLocale)
      ? localizedMap[sourceLocale]
      : undefined;
    if (typeof sourceDirect === 'string' && sourceDirect.trim().length > 0) {
      return sourceDirect;
    }
    const sourceHit = matchComposeTag(entries, sourceLocale);
    if (sourceHit !== undefined) {
      return sourceHit;
    }
  }
  return primary;
}

function missing(context: BlockInputContext, kind: string, entityId: string): void {
  context.diagnostics.push(
    diagnostic(
      'block.binding_missing',
      { kind: 'page', id: context.page.id },
      {
        blockId: context.instance.blockId,
        instanceId: context.instance.instanceId,
        inputName: context.inputName,
        entityId,
        kind,
      },
    ),
  );
}

function reference(
  context: BlockInputContext,
  kind: BlockEntityReference['kind'],
  entityId: string,
  targetPageId?: string,
): void {
  context.dependencies.reference({
    pageId: context.page.id,
    instanceId: context.instance.instanceId,
    blockId: context.instance.blockId,
    inputName: context.inputName,
    kind,
    entityId,
    ...(targetPageId === undefined ? {} : { targetPageId }),
  });
}

function publicExif(exif: Asset['exif']): Asset['exif'] {
  if (exif === null) {
    return null;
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

const FULL_IMAGE_FORMAT_RANK: Record<'webp' | 'jpeg' | 'avif', number> = {
  webp: 0,
  jpeg: 1,
  avif: 2,
};

function selectFullImagePath(
  files: readonly {
    readonly path: string;
    readonly w: number;
    readonly format: 'avif' | 'webp' | 'jpeg';
  }[],
): string | undefined {
  let best:
    | { readonly path: string; readonly w: number; readonly format: 'avif' | 'webp' | 'jpeg' }
    | undefined;
  for (const file of files) {
    if (
      best === undefined ||
      file.w > best.w ||
      (file.w === best.w &&
        FULL_IMAGE_FORMAT_RANK[file.format] < FULL_IMAGE_FORMAT_RANK[best.format])
    ) {
      best = file;
    }
  }
  return best?.path;
}

function image(context: BlockInputContext, assetId: string): ComposedImage | null {
  reference(context, 'asset', assetId);
  const asset = context.snapshot.assets.find((candidate) => candidate.id === assetId);
  if (asset === undefined) {
    missing(context, 'asset', assetId);
    return null;
  }
  context.dependencies.consume('asset', assetId);
  const files = [...(context.snapshot.assetFiles?.[assetId] ?? [])]
    .sort((left, right) => left.w - right.w || left.format.localeCompare(right.format))
    .map((file) => ({
      ...file,
      path: `assets/${asset.sha256.slice(0, 12)}-${String(file.w)}.${file.format}`,
    }));
  const fullImage = selectFullImagePath(files);
  const alt = resolveEntityTitle(
    asset.title,
    asset.titleLocalized,
    context.options.locale,
    context.snapshot.project.site.sourceLocale,
  );
  const text = localized(
    asset.text,
    context.options.locale,
    context.snapshot.project.site.sourceLocale,
  );
  const locationName = localized(
    asset.locationName ?? {},
    context.options.locale,
    context.snapshot.project.site.sourceLocale,
  );
  const paramsEnabled = context.snapshot.project.settings.params.enabled;
  const exifFrame = context.snapshot.project.settings.mediaProtection?.exifFrame;
  const dims = effectiveAssetDimensions(asset);
  const effectiveHeight =
    exifFrame?.enabled === true
      ? computeExifFrameTotalHeight(dims.width, dims.height, exifFrame.borderRatio)
      : dims.height;
  const exif = paramsEnabled ? publicExif(asset.exif) : null;
  const params = paramsEnabled ? asset.params.map((item) => ({ ...item })) : [];
  const normalizedFocal =
    asset.focalPoint === undefined ? undefined : normalizeFocalPoint(asset.focalPoint);
  const ambientColors =
    asset.ambientColors === undefined
      ? undefined
      : { top: asset.ambientColors.top, bottom: asset.ambientColors.bottom };
  const value: ComposedImage = {
    assetId,
    sha256: asset.sha256,
    width: dims.width,
    height: effectiveHeight,
    alt,
    files,
    text,
    ...(locationName === '' ? {} : { locationName }),
    exif,
    params,
    ...(asset.rotation === undefined ? {} : { rotation: asset.rotation }),
    ...(normalizedFocal === undefined ? {} : { focalPoint: normalizedFocal }),
    ...(ambientColors === undefined ? {} : { ambientColors }),
    ...(fullImage === undefined ? {} : { fullImage }),
  };
  context.dependencies.add('assets', `assets/${asset.id}/pixels`, {
    sha256: asset.sha256,
    width: dims.width,
    height: effectiveHeight,
    files,
    ...(asset.rotation === undefined ? {} : { rotation: asset.rotation }),
  });
  context.dependencies.add('content', `content/assets/${asset.id}/alt`, alt);
  context.dependencies.add('content', `content/assets/${asset.id}/meta`, {
    text,
    locationName,
    exif,
    params,
    ...(normalizedFocal === undefined ? {} : { focalPoint: normalizedFocal }),
    ...(ambientColors === undefined ? {} : { ambientColors }),
  });
  return value;
}

function href(context: BlockInputContext, entityId: string): string | null {
  const address = context.snapshot.project.addresses[context.options.locale]?.[entityId];
  context.dependencies.add(
    'project',
    `project/addresses/${context.options.locale}/${entityId}`,
    address ?? null,
  );
  if (!address) {
    missing(context, 'address', entityId);
    return null;
  }
  const base = context.snapshot.project.site.basePath;
  return `${base}/${address === 'index' ? '' : `${address}/`}`;
}

function workView(
  context: BlockInputContext,
  workId: string,
  expand: 'cover' | 'members',
): ResolvedBlockWork | null {
  reference(context, 'work', workId);
  const work = context.snapshot.works.find((candidate) => candidate.id === workId);
  context.dependencies.add('content', `content/works/${workId}/visibility`, {
    exists: work !== undefined,
    withdrawn: work?.withdrawn ?? false,
    excluded: context.snapshot.exclude?.workIds.includes(workId) ?? false,
  });
  if (work === undefined) {
    missing(context, 'work', workId);
    return null;
  }
  if (work.withdrawn || context.snapshot.exclude?.workIds.includes(workId)) return null;
  context.dependencies.consume('work', workId);
  const coverId = work.kind === 'single' ? work.assetId : (work.coverAssetId ?? work.members[0]);
  const ids =
    work.kind === 'single'
      ? [work.assetId]
      : expand === 'cover'
        ? coverId === undefined
          ? []
          : [coverId]
        : work.members;
  const images = ids
    .map((assetId) => image(context, assetId))
    .filter((value): value is ComposedImage => value !== null);
  const cover =
    coverId === undefined
      ? null
      : (images.find((item) => item.assetId === coverId) ??
        (expand === 'members' ? image(context, coverId) : null));
  const { locale } = context.options;
  const { sourceLocale } = context.snapshot.project.site;
  const customFields = context.snapshot.project.settings.params.enabled ? work.customFields : [];
  const title = resolveEntityTitle(work.title, work.titleLocalized, locale, sourceLocale);
  const sceneNotes =
    work.kind === 'series'
      ? Object.fromEntries(
          ids.flatMap((memberId) => {
            const primaryNote = work.sceneNotes[memberId];
            const localizedNote = work.sceneNotesLocalized?.[memberId];
            if (primaryNote === undefined && localizedNote === undefined) return [];
            const resolvedNote = resolveEntityTitle(
              primaryNote ?? '',
              localizedNote,
              locale,
              sourceLocale,
            );
            return primaryNote === undefined && resolvedNote === ''
              ? []
              : ([[memberId, resolvedNote]] as const);
          }),
        )
      : undefined;
  const value: ResolvedBlockWork = {
    id: work.id,
    kind: work.kind,
    title,
    text: localized(work.text, locale, sourceLocale),
    customFields,
    images,
    cover,
    href: context.snapshot.project.addresses[locale]?.[workId] ? href(context, workId) : null,
    ...(work.kind === 'series' && work.members.length > 1
      ? { memberCount: work.members.length }
      : {}),
    ...(sceneNotes === undefined ? {} : { sceneNotes }),
  };
  context.dependencies.add('content', `content/works/${work.id}/${expand}`, {
    ...value,
    images: images.map((item) => item.assetId),
    cover: cover?.assetId ?? null,
  });
  return value;
}

function collectionWorks(
  context: BlockInputContext,
  collectionId: string,
  includeDescendants: boolean,
  ancestors: readonly string[] = [],
): string[] {
  reference(context, 'collection', collectionId);
  if (ancestors.includes(collectionId)) {
    context.diagnostics.push(
      diagnostic(
        'collection.cycle',
        { kind: 'collection', id: collectionId },
        { collectionId, count: ancestors.length + 1, ids: [...ancestors, collectionId] },
      ),
    );
    return [];
  }
  const collection = context.snapshot.collections.find(
    (candidate) => candidate.id === collectionId,
  );
  if (collection === undefined) {
    missing(context, 'collection', collectionId);
    return [];
  }
  context.dependencies.add('content', `content/collections/${collectionId}/members`, {
    workIds: collection.withdrawn ? [] : collection.workIds,
    withdrawn: collection.withdrawn,
  });
  if (!collection.withdrawn) context.dependencies.consume('collection', collectionId);
  const children = includeDescendants
    ? context.snapshot.collections
        .filter((candidate) => candidate.parentId === collectionId)
        .sort(
          (left, right) =>
            left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
        )
    : [];
  if (includeDescendants)
    context.dependencies.add(
      'content',
      `content/collections/${collectionId}/children`,
      children.map((child) => child.id),
    );
  return [
    ...(collection.withdrawn ? [] : collection.workIds),
    ...children.flatMap((child) =>
      collectionWorks(context, child.id, true, [...ancestors, collectionId]),
    ),
  ];
}

function entityField(
  context: BlockInputContext,
  binding: Extract<Binding, { type: 'entity-field' }>,
): unknown {
  const { snapshot, page } = context;
  const entityId =
    binding.id ??
    (binding.entity === 'page'
      ? page.id
      : binding.entity === 'work'
        ? context.options.currentWorkId
        : binding.entity === 'site'
          ? 'site'
          : undefined);
  const allowed: Record<typeof binding.entity, readonly string[]> = {
    site: ['name', 'author', 'footer'],
    page: ['title', 'intro'],
    work: ['title', 'text', 'customFields', 'cover', 'members'],
    asset: ['title', 'text', 'params', 'image'],
  };
  if (!allowed[binding.entity].includes(binding.field) || entityId === undefined) {
    missing(context, 'field', entityId ?? binding.entity);
    return null;
  }
  let entity: ProjectFieldEntity | undefined;
  if (binding.entity === 'site') entity = snapshot.project.site;
  if (binding.entity === 'page')
    entity = snapshot.pages.find((candidate) => candidate.id === entityId);
  if (binding.entity === 'work')
    entity = snapshot.works.find((candidate) => candidate.id === entityId);
  if (binding.entity === 'asset')
    entity = snapshot.assets.find((candidate) => candidate.id === entityId);
  if (binding.entity !== 'site') reference(context, binding.entity, entityId);
  if (entity === undefined) {
    missing(context, binding.entity, entityId);
    return null;
  }
  if (
    binding.entity === 'work' &&
    'withdrawn' in entity &&
    (entity.withdrawn || snapshot.exclude?.workIds.includes(entityId))
  )
    return null;
  if (
    binding.entity === 'page' &&
    'withdrawn' in entity &&
    (entity.withdrawn || snapshot.exclude?.pageIds.includes(entityId))
  )
    return null;
  if (binding.entity === 'work') context.dependencies.consume('work', entityId);
  if (binding.entity === 'asset' && binding.field === 'image') return image(context, entityId);
  if (binding.entity === 'work' && (binding.field === 'cover' || binding.field === 'members'))
    return workView(context, entityId, binding.field === 'cover' ? 'cover' : 'members');
  if (
    !snapshot.project.settings.params.enabled &&
    ['params', 'customFields'].includes(binding.field)
  )
    return [];
  const raw = (entity as unknown as Readonly<Record<string, unknown>>)[binding.field];
  const value =
    binding.entity !== 'site' && binding.field === 'title' && typeof raw === 'string'
      ? resolveEntityTitle(
          raw,
          (entity as PageV2 | Work | Asset).titleLocalized,
          context.options.locale,
          snapshot.project.site.sourceLocale,
        )
      : typeof raw === 'object' && raw !== null && !Array.isArray(raw)
        ? localized(
            raw as Readonly<Record<string, string | undefined>>,
            context.options.locale,
            snapshot.project.site.sourceLocale,
          )
        : (raw ?? null);
  context.dependencies.add(
    binding.entity === 'site' ? 'project' : 'content',
    `${binding.entity === 'site' ? 'project' : 'content'}/${binding.entity}/${entityId}/${binding.field}`,
    value,
  );
  return value;
}

type ProjectFieldEntity = BlockSourceSnapshot['project']['site'] | PageV2 | Work | Asset;

export function legacyCatalogMetadata(
  context: BlockInputContext,
  entry: CatalogEntry,
): { showCount: boolean; count: number | null } {
  const target = entry.target;
  const metadata = { showCount: entry.showCount, count: null as number | null };
  if (!entry.showCount || target.kind !== 'page') return metadata;
  const page = context.snapshot.pages.find((candidate) => candidate.id === target.pageId);
  const module = page?.layout.blocks.flatMap((block) => {
    if (block.source !== 'system' || block.blockId !== 'system.legacy-module') return [];
    const parsed = ModuleSchema.safeParse(block.legacyPayload);
    return parsed.success && parsed.data.type !== 'catalog' ? [parsed.data] : [];
  })[0];
  context.dependencies.add('content', `content/pages/${target.pageId}/catalog-source`, {
    withdrawn: page?.withdrawn ?? true,
    source: module?.source ?? null,
  });
  if (
    page === undefined ||
    page.withdrawn ||
    context.snapshot.exclude?.pageIds.includes(page.id) ||
    module?.source.mode !== 'follow'
  )
    return metadata;
  const collectionId = module.source.collectionId;
  reference(context, 'collection', collectionId);
  const collection = context.snapshot.collections.find(
    (candidate) => candidate.id === collectionId,
  );
  context.dependencies.add(
    'content',
    `content/collections/${module.source.collectionId}/catalog-members`,
    collection === undefined
      ? null
      : { workIds: collection.workIds, withdrawn: collection.withdrawn },
  );
  if (collection === undefined || collection.withdrawn) return metadata;
  context.dependencies.consume('collection', collection.id);
  metadata.count = collection.workIds.filter((id) => {
    const work = context.snapshot.works.find((candidate) => candidate.id === id);
    const visible =
      work !== undefined && !work.withdrawn && !context.snapshot.exclude?.workIds.includes(id);
    context.dependencies.add('content', `content/works/${id}/catalog-visible`, visible);
    return visible;
  }).length;
  return metadata;
}

function parseTimestamp(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || raw === '') return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function workSortTimestamp(context: BlockInputContext, workId: string): number | null {
  const rawWork = context.snapshot.works.find((candidate) => candidate.id === workId);
  if (rawWork === undefined) return null;
  const coverId =
    rawWork.kind === 'single' ? rawWork.assetId : (rawWork.coverAssetId ?? rawWork.members[0]);
  const coverAsset =
    coverId === undefined
      ? undefined
      : context.snapshot.assets.find((candidate) => candidate.id === coverId);
  return parseTimestamp(coverAsset?.exif?.capturedAt) ?? parseTimestamp(rawWork.createdAt);
}

function applyImageOverride(
  context: BlockInputContext,
  img: ComposedImage,
  overrides?: Readonly<Record<string, BindingItemOverride>>,
): ComposedImage {
  const override = overrides?.[img.assetId];
  if (override === undefined) return img;
  const { locale } = context.options;
  const { sourceLocale } = context.snapshot.project.site;
  const titleOverride = override.title ? localized(override.title, locale, sourceLocale) : '';
  const textOverride = override.text ? localized(override.text, locale, sourceLocale) : '';
  const locationNameOverride = override.locationName
    ? localized(override.locationName, locale, sourceLocale)
    : '';
  if (titleOverride === '' && textOverride === '' && locationNameOverride === '') return img;
  return {
    ...img,
    ...(titleOverride === '' ? {} : { titleOverride }),
    ...(textOverride === '' ? {} : { textOverride }),
    ...(locationNameOverride === '' ? {} : { locationNameOverride }),
  };
}

function applyWorkOverrides(
  context: BlockInputContext,
  work: ResolvedBlockWork,
  overrides?: Readonly<Record<string, BindingItemOverride>>,
): ResolvedBlockWork {
  if (overrides === undefined) return work;
  const { locale } = context.options;
  const { sourceLocale } = context.snapshot.project.site;
  const workOverride = overrides[work.id];
  const titleOverride = workOverride?.title
    ? localized(workOverride.title, locale, sourceLocale)
    : '';
  const textOverride = workOverride?.text ? localized(workOverride.text, locale, sourceLocale) : '';
  const images = work.images.map((item) => applyImageOverride(context, item, overrides));
  const cover = work.cover === null ? null : applyImageOverride(context, work.cover, overrides);
  return {
    ...work,
    ...(titleOverride === '' ? {} : { title: titleOverride }),
    ...(textOverride === '' ? {} : { text: textOverride }),
    images,
    cover,
  };
}

export function resolveLinkTarget(context: BlockInputContext, target: LinkTarget): string | null {
  if (target.type === 'external') {
    const valid = isSafeExternalUrl(target.url);
    if (!valid) missing(context, 'external', target.url);
    return valid ? target.url : null;
  }
  const entityId = target.type === 'work' ? target.workId : target.pageId;
  reference(context, target.type === 'work' ? 'work' : 'page', entityId);
  const entity =
    target.type === 'work'
      ? context.snapshot.works.find((work) => work.id === entityId)
      : context.snapshot.pages.find((page) => page.id === entityId);
  let valid =
    entity !== undefined &&
    !entity.withdrawn &&
    !(
      target.type === 'work' ? context.snapshot.exclude?.workIds : context.snapshot.exclude?.pageIds
    )?.includes(entityId);
  context.dependencies.add(
    'content',
    `content/${target.type === 'work' ? 'works' : 'pages'}/${entityId}/link-visible`,
    valid,
  );
  if (target.type === 'block-anchor') {
    reference(context, 'instance', target.instanceId, target.pageId);
    const targetPage = context.snapshot.pages.find((page) => page.id === target.pageId);
    valid =
      valid &&
      targetPage?.layout.blocks.some((block) => block.instanceId === target.instanceId) === true;
    context.dependencies.add(
      'content',
      `content/pages/${target.pageId}/anchors/${target.instanceId}`,
      valid,
    );
  }
  if (!valid)
    missing(context, target.type, target.type === 'block-anchor' ? target.instanceId : entityId);
  const address = valid ? href(context, entityId) : null;
  return address === null
    ? null
    : `${address}${target.type === 'block-anchor' ? `#block-${target.instanceId}` : ''}`;
}

export function resolveBinding(
  context: BlockInputContext,
  binding: Binding,
  contract: Pick<BlockInputContract, 'expand'>,
): { value: unknown; count: number; format?: 'plain' | 'rich' } {
  switch (binding.type) {
    case 'collection': {
      const expand = binding.expand ?? contract.expand ?? 'cover';
      const workIds = collectionWorks(context, binding.collectionId, binding.includeDescendants);
      let works = [...new Set(workIds)]
        .map((id) => workView(context, id, expand))
        .filter((work): work is ResolvedBlockWork => work !== null);
      const sortBy = binding.sortBy ?? 'collection';
      if (sortBy === 'captured-desc' || sortBy === 'captured-asc') {
        const timestamps = new Map(
          works.map((work) => {
            const ts = workSortTimestamp(context, work.id);
            context.dependencies.add('content', `content/works/${work.id}/sort-captured-at`, ts);
            return [work.id, ts] as const;
          }),
        );
        works = [...works].sort((left, right) => {
          const leftTs = timestamps.get(left.id) ?? null;
          const rightTs = timestamps.get(right.id) ?? null;
          if (leftTs === null && rightTs === null) {
            return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
          }
          if (leftTs === null) return 1;
          if (rightTs === null) return -1;
          const diff = sortBy === 'captured-desc' ? rightTs - leftTs : leftTs - rightTs;
          if (diff !== 0) return diff;
          return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
        });
      } else if (sortBy === 'title-asc') {
        works = [...works].sort(
          (left, right) =>
            left.title.localeCompare(right.title, context.options.locale) ||
            (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
        );
      }
      if (binding.limit !== undefined) {
        works = works.slice(0, binding.limit);
      }
      const value = works.map((work) => applyWorkOverrides(context, work, binding.itemOverrides));
      return {
        value,
        count: value.reduce(
          (count, work) => count + (expand === 'members' ? work.images.length : 1),
          0,
        ),
      };
    }
    case 'works': {
      const expand = binding.expand ?? contract.expand ?? 'cover';
      let works = [...new Set(binding.workIds)]
        .map((id) => workView(context, id, expand))
        .filter((work): work is ResolvedBlockWork => work !== null);
      if (binding.limit !== undefined) {
        works = works.slice(0, binding.limit);
      }
      const value = works.map((work) => applyWorkOverrides(context, work, binding.itemOverrides));
      return {
        value,
        count: value.reduce(
          (count, work) => count + (expand === 'members' ? work.images.length : 1),
          0,
        ),
      };
    }
    case 'assets': {
      let images = binding.assetIds
        .map((id) => image(context, id))
        .filter((item): item is ComposedImage => item !== null);
      if (binding.limit !== undefined) {
        images = images.slice(0, binding.limit);
      }
      const value = images.map((item) => applyImageOverride(context, item, binding.itemOverrides));
      return { value, count: value.length };
    }
    case 'text': {
      const value = localized(
        binding.value,
        context.options.locale,
        context.snapshot.project.site.sourceLocale,
      );
      return {
        value,
        count: value === '' ? 0 : 1,
        ...(binding.format === undefined ? {} : { format: binding.format }),
      };
    }
    case 'entity-field': {
      const value = entityField(context, binding);
      return {
        value,
        count: value === null || value === '' ? 0 : Array.isArray(value) ? value.length : 1,
      };
    }
    case 'current-work': {
      const workId = context.options.currentWorkId;
      if (context.page.kind !== 'detail-preset' || workId === undefined) {
        missing(context, 'current-work', workId ?? '');
        return { value: null, count: 0 };
      }
      const value = Object.fromEntries(
        binding.fields.map((field) => [
          field,
          entityField(context, { type: 'entity-field', entity: 'work', id: workId, field }),
        ]),
      );
      return {
        value,
        count:
          contract.expand !== undefined &&
          binding.fields.length === 1 &&
          binding.fields[0] === (contract.expand === 'members' ? 'members' : 'cover')
            ? ((value[binding.fields[0]] as ResolvedBlockWork | null)?.images.length ?? 0)
            : Object.values(value).some((field) => field !== null && field !== '')
              ? 1
              : 0,
      };
    }
    case 'links': {
      const value: ResolvedBlockLink[] = binding.entries.map((entry) => {
        const { target } = entry;
        const label = localized(
          entry.label,
          context.options.locale,
          context.snapshot.project.site.sourceLocale,
        );
        const resolvedHref = resolveLinkTarget(context, target);
        return {
          label,
          target,
          href: resolvedHref,
          ...(entry.role === undefined ? {} : { role: entry.role }),
        };
      });
      return { value, count: value.length };
    }
  }
}

function collectEntityIds(
  baseIds: readonly string[],
  references: readonly BlockEntityReference[],
  kind: BlockEntityReference['kind'],
): string[] {
  const ids = new Set<string>(baseIds);
  for (const ref of references) {
    if (ref.kind === kind) {
      ids.add(ref.entityId);
    }
  }
  return [...ids].sort();
}

export function acknowledgementContentSnapshot(
  snapshot: BlockSourceSnapshot,
  dependencies: BlockDependencySet,
  binding: Binding,
  resolvedCount: number,
  currentWorkId?: string,
): unknown {
  const paramsEnabled = snapshot.project.settings.params.enabled;
  const assetIds = collectEntityIds(dependencies.assetIds, dependencies.references, 'asset');
  const workIds = collectEntityIds(dependencies.workIds, dependencies.references, 'work');
  const collectionIds = collectEntityIds(
    dependencies.collectionIds,
    dependencies.references,
    'collection',
  );
  const pageIdSet = new Set<string>();
  const instanceRefMap = new Map<
    string,
    { readonly targetPageId: string; readonly instanceId: string; readonly exists: boolean }
  >();
  for (const ref of dependencies.references) {
    if (ref.kind === 'page') {
      pageIdSet.add(ref.entityId);
    } else if (ref.kind === 'instance' && ref.targetPageId !== undefined) {
      pageIdSet.add(ref.targetPageId);
      const targetPage = snapshot.pages.find((candidate) => candidate.id === ref.targetPageId);
      instanceRefMap.set(`${ref.targetPageId}\0${ref.entityId}`, {
        targetPageId: ref.targetPageId,
        instanceId: ref.entityId,
        exists:
          targetPage?.layout.blocks.some((block) => block.instanceId === ref.entityId) === true,
      });
    }
  }
  const pageIds = [...pageIdSet].sort();
  const instanceRefs = [...instanceRefMap.values()].sort((left, right) =>
    left.targetPageId < right.targetPageId
      ? -1
      : left.targetPageId > right.targetPageId
        ? 1
        : left.instanceId < right.instanceId
          ? -1
          : left.instanceId > right.instanceId
            ? 1
            : 0,
  );

  const assets = assetIds.map((id) => {
    const asset = snapshot.assets.find((candidate) => candidate.id === id);
    if (asset === undefined) {
      return { id, exists: false };
    }
    const dims = effectiveAssetDimensions(asset);
    return {
      id: asset.id,
      exists: true,
      sha256: asset.sha256,
      width: dims.width,
      height: dims.height,
      ...(asset.rotation === undefined ? {} : { rotation: asset.rotation }),
      title: asset.title,
      ...(asset.titleLocalized === undefined ? {} : { titleLocalized: asset.titleLocalized }),
      text: asset.text,
      locationName: asset.locationName ?? {},
      exif: paramsEnabled ? publicExif(asset.exif) : null,
      params: paramsEnabled ? asset.params : [],
      files: snapshot.assetFiles?.[asset.id] ?? [],
    };
  });

  const works = workIds.map((id) => {
    const work = snapshot.works.find((candidate) => candidate.id === id);
    if (work === undefined) {
      return { id, exists: false };
    }
    return {
      id: work.id,
      exists: true,
      withdrawn: work.withdrawn,
      excluded: snapshot.exclude?.workIds.includes(work.id) ?? false,
      kind: work.kind,
      title: work.title,
      ...(work.titleLocalized === undefined ? {} : { titleLocalized: work.titleLocalized }),
      text: work.text,
      customFields: paramsEnabled ? work.customFields : [],
      createdAt: work.createdAt,
      ...(work.kind === 'single'
        ? { assetId: work.assetId }
        : {
            coverAssetId: work.coverAssetId ?? null,
            members: work.members,
            sceneNotes: work.sceneNotes,
            ...(work.sceneNotesLocalized === undefined
              ? {}
              : { sceneNotesLocalized: work.sceneNotesLocalized }),
          }),
    };
  });

  const collections = collectionIds.map((id) => {
    const collection = snapshot.collections.find((candidate) => candidate.id === id);
    if (collection === undefined) {
      return { id, exists: false };
    }
    const children =
      binding.type === 'collection' && binding.includeDescendants
        ? snapshot.collections
            .filter((candidate) => candidate.parentId === collection.id)
            .sort(
              (left, right) =>
                left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
            )
            .map((child) => child.id)
        : undefined;
    return {
      id: collection.id,
      exists: true,
      withdrawn: collection.withdrawn,
      workIds: collection.withdrawn ? [] : collection.workIds,
      ...(children === undefined ? {} : { children }),
    };
  });

  const pages = pageIds.map((id) => {
    const page = snapshot.pages.find((candidate) => candidate.id === id);
    if (page === undefined) {
      return { id, exists: false };
    }
    return {
      id: page.id,
      exists: true,
      withdrawn: page.withdrawn,
      excluded: snapshot.exclude?.pageIds.includes(page.id) ?? false,
      title: page.title,
      ...(page.titleLocalized === undefined ? {} : { titleLocalized: page.titleLocalized }),
      intro: page.intro,
    };
  });

  return {
    count: resolvedCount,
    paramsEnabled,
    ...(currentWorkId === undefined ? {} : { currentWorkId }),
    ...(binding.type === 'entity-field' && binding.entity === 'site'
      ? {
          site: {
            name: snapshot.project.site.name,
            author: snapshot.project.site.author,
            footer: snapshot.project.site.footer,
          },
        }
      : {}),
    assets,
    works,
    collections,
    pages,
    ...(instanceRefs.length === 0 ? {} : { instanceRefs }),
  };
}
