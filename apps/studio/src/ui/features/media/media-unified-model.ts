import { formatDate, formatDimensions } from '@psb/ui-kit';

import { pickText, uiLanguage, type Locale } from '../../app/messages.js';
import type {
  AssetPickFlagView,
  AssetRatingView,
  AssetSummaryView,
  AssetUsageView,
  CollectionSummaryView,
  Localized,
  WorkSummaryView,
} from '../../data/types.js';
import { fileNameOf, pickLocalizedText } from '../library/library-filter.js';

const UNCATEGORIZED_LABELS: Readonly<Record<Locale, string>> = {
  'zh-CN': '未归类',
  'zh-TW': '未歸類',
  en: 'Uncategorized',
  ja: '未分類',
};

const UNTITLED_WORK_LABELS: Readonly<Record<Locale, string>> = {
  'zh-CN': '未命名作品',
  'zh-TW': '未命名作品',
  en: 'Untitled work',
  ja: '無題の作品',
};

export type UnifiedMediaItemType = 'single' | 'series' | 'raw';
export type UnifiedMediaKind = 'all' | UnifiedMediaItemType;
export type UnifiedStatusFilter = 'all' | 'public' | 'withdrawn';
export type UnifiedAspectFilter = 'all' | 'land' | 'port' | 'square';
export type UnifiedMediaViewMode = 'grid' | 'list';
export type UnifiedMinRatingFilter = 0 | 3 | 4 | 5;
export type UnifiedPickFlagFilter = 'all' | 'picked' | 'not-rejected' | 'rejected' | 'unflagged';

export interface WorkCustomFieldItem {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

export interface WorkMetaCacheEntry {
  readonly id: string;
  readonly kind: 'single' | 'series';
  readonly title: string;
  readonly titleLocalized?: Readonly<Record<string, string>>;
  readonly body: string;
  readonly text: Localized<string>;
  readonly customFields: readonly WorkCustomFieldItem[];
  readonly withdrawn: boolean;
  readonly assetId: string | null;
  readonly members: readonly string[];
  readonly coverAssetId: string | null;
  readonly sceneNotes: Readonly<Record<string, string>>;
  readonly sceneNotesLocalized?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly createdAt: string;
}

export interface UnifiedMediaItem {
  readonly key: string;
  readonly itemType: UnifiedMediaItemType;
  readonly work: WorkSummaryView | null;
  readonly asset: AssetSummaryView | null;
  readonly coverAssetId: string | null;
  readonly title: string;
  readonly subtitleLeft: string;
  readonly subtitleRight: string;
  readonly searchText: string;
  readonly aspect: 'land' | 'port' | 'square';
  readonly withdrawn: boolean;
  readonly seriesCount: number;
  readonly usageCount: number;
  readonly pageRefCount: number;
  readonly collectionIds: readonly string[];
  readonly rating: AssetRatingView;
  readonly pickFlag: AssetPickFlagView;
}

export function computeAssetAspect(
  width: number | undefined,
  height: number | undefined,
): 'land' | 'port' | 'square' {
  const w = width ?? 0;
  const h = height ?? 0;
  if (w <= 0 || h <= 0) {
    return 'land';
  }
  const maxSide = Math.max(w, h);
  if (Math.abs(w - h) / maxSide < 0.08) {
    return 'square';
  }
  return w > h ? 'land' : 'port';
}

export function formatShortDate(iso: string | undefined): string {
  return formatDate(iso);
}

export function readLocalizedMap(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const next: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val === 'string') {
      next[key] = val;
    }
  }
  return next;
}

export function readCustomFieldList(raw: unknown): WorkCustomFieldItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: WorkCustomFieldItem[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      continue;
    }
    const rec = entry as Record<string, unknown>;
    out.push({
      key: typeof rec['key'] === 'string' ? rec['key'] : '',
      label: typeof rec['label'] === 'string' ? rec['label'] : '',
      value: typeof rec['value'] === 'string' ? rec['value'] : '',
    });
  }
  return out;
}

export function readNestedLocalizedMap(raw: unknown): Record<string, Record<string, string>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, Record<string, string>> = {};
  for (const [assetId, locMap] of Object.entries(raw as Record<string, unknown>)) {
    const cleaned: Record<string, string> = {};
    for (const [loc, val] of Object.entries(readLocalizedMap(locMap))) {
      const trimmed = val.trim();
      if (trimmed.length > 0) {
        cleaned[loc] = trimmed;
      }
    }
    if (Object.keys(cleaned).length > 0) {
      out[assetId] = cleaned;
    }
  }
  return out;
}

function joinLocalizedValues(map: Localized<string> | undefined): string {
  if (map === undefined) {
    return '';
  }
  return Object.values(map)
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ');
}

export function parseWorkContentToMeta(
  workId: string,
  frontmatter: Readonly<Record<string, unknown>>,
  body: string,
): WorkMetaCacheEntry {
  const kind = frontmatter['kind'] === 'series' ? 'series' : 'single';
  const rawMembers = frontmatter['members'];
  const members = Array.isArray(rawMembers)
    ? rawMembers.filter((m): m is string => typeof m === 'string')
    : [];
  const rawSceneNotes = frontmatter['sceneNotes'];
  const sceneNotes: Record<string, string> = {};
  if (
    typeof rawSceneNotes === 'object' &&
    rawSceneNotes !== null &&
    !Array.isArray(rawSceneNotes)
  ) {
    for (const [k, v] of Object.entries(rawSceneNotes as Record<string, unknown>)) {
      if (typeof v === 'string') {
        sceneNotes[k] = v;
      }
    }
  }
  const titleLocalized: Record<string, string> = {};
  for (const [loc, val] of Object.entries(readLocalizedMap(frontmatter['titleLocalized']))) {
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      titleLocalized[loc] = trimmed;
    }
  }
  return {
    id: workId,
    kind,
    title: typeof frontmatter['title'] === 'string' ? frontmatter['title'] : '',
    titleLocalized,
    body,
    text: readLocalizedMap(frontmatter['text']),
    customFields: readCustomFieldList(frontmatter['customFields']),
    withdrawn: frontmatter['withdrawn'] === true,
    assetId: typeof frontmatter['assetId'] === 'string' ? frontmatter['assetId'] : null,
    members,
    coverAssetId:
      typeof frontmatter['coverAssetId'] === 'string' ? frontmatter['coverAssetId'] : null,
    sceneNotes,
    sceneNotesLocalized: readNestedLocalizedMap(frontmatter['sceneNotesLocalized']),
    createdAt: typeof frontmatter['createdAt'] === 'string' ? frontmatter['createdAt'] : '',
  };
}

/** 扫描某页面 frontmatter（v2 blocks + bindings/links/blockLink/legacy + v1 modules）中引用到的作品 id（含合集间接展开）。 */
export function collectPageReferencedWorks(
  frontmatter: Readonly<Record<string, unknown>>,
  collectionsById: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  const referenced = new Set<string>();
  const addCollectionWorks = (collectionId: unknown): void => {
    if (typeof collectionId !== 'string') {
      return;
    }
    const workIds = collectionsById.get(collectionId);
    if (workIds !== undefined) {
      for (const wid of workIds) {
        referenced.add(wid);
      }
    }
  };
  const visitLinkTarget = (target: unknown): void => {
    if (typeof target !== 'object' || target === null || Array.isArray(target)) {
      return;
    }
    const rec = target as Record<string, unknown>;
    if (rec['type'] === 'work' && typeof rec['workId'] === 'string') {
      referenced.add(rec['workId']);
      return;
    }
    if (typeof rec['target'] === 'object' && rec['target'] !== null) {
      visitLinkTarget(rec['target']);
    }
  };
  const visitLegacyPayload = (payload: unknown): void => {
    if (typeof payload !== 'object' || payload === null) {
      return;
    }
    if (Array.isArray(payload)) {
      for (const item of payload) {
        visitLegacyPayload(item);
      }
      return;
    }
    const rec = payload as Record<string, unknown>;
    if (typeof rec['workId'] === 'string') {
      referenced.add(rec['workId']);
    }
    if (Array.isArray(rec['workIds'])) {
      for (const wid of rec['workIds']) {
        if (typeof wid === 'string') {
          referenced.add(wid);
        }
      }
    }
    if (typeof rec['collectionId'] === 'string') {
      addCollectionWorks(rec['collectionId']);
    }
    if (typeof rec['target'] === 'object' && rec['target'] !== null) {
      visitLinkTarget(rec['target']);
    }
    if (Array.isArray(rec['items'])) {
      visitLegacyPayload(rec['items']);
    }
    if (Array.isArray(rec['entries'])) {
      visitLegacyPayload(rec['entries']);
    }
    if (Array.isArray(rec['links'])) {
      visitLegacyPayload(rec['links']);
    }
    if (typeof rec['source'] === 'object' && rec['source'] !== null) {
      visitLegacyPayload(rec['source']);
    }
  };

  const layout = frontmatter['layout'];
  if (typeof layout === 'object' && layout !== null && !Array.isArray(layout)) {
    const blocks = (layout as Record<string, unknown>)['blocks'];
    if (Array.isArray(blocks)) {
      for (const blk of blocks) {
        if (typeof blk !== 'object' || blk === null || Array.isArray(blk)) {
          continue;
        }
        const blkRec = blk as Record<string, unknown>;
        if ('blockLink' in blkRec) {
          visitLinkTarget(blkRec['blockLink']);
        }
        if (blkRec['source'] === 'system' && 'legacyPayload' in blkRec) {
          visitLegacyPayload(blkRec['legacyPayload']);
        }
        const bindings = blkRec['bindings'];
        if (typeof bindings !== 'object' || bindings === null || Array.isArray(bindings)) {
          continue;
        }
        for (const binding of Object.values(bindings as Record<string, unknown>)) {
          if (typeof binding !== 'object' || binding === null || Array.isArray(binding)) {
            continue;
          }
          const b = binding as Record<string, unknown>;
          if (b['type'] === 'works' && Array.isArray(b['workIds'])) {
            for (const wid of b['workIds']) {
              if (typeof wid === 'string') {
                referenced.add(wid);
              }
            }
          } else if (b['type'] === 'collection') {
            addCollectionWorks(b['collectionId']);
          } else if (
            b['type'] === 'entity-field' &&
            b['entity'] === 'work' &&
            typeof b['id'] === 'string'
          ) {
            referenced.add(b['id']);
          } else if (b['type'] === 'links') {
            const linkList = Array.isArray(b['entries'])
              ? b['entries']
              : Array.isArray(b['items'])
                ? b['items']
                : [];
            for (const entry of linkList) {
              if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
                visitLinkTarget((entry as Record<string, unknown>)['target']);
              }
            }
          }
        }
      }
    }
  }

  const modules = frontmatter['modules'];
  if (Array.isArray(modules)) {
    visitLegacyPayload(modules);
  }
  return referenced;
}

export function countGraphemes(input: string): number {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let count = 0;
    for (const _item of seg.segment(input)) {
      count += 1;
    }
    return count;
  }
  return Array.from(input).length;
}

export function buildUnifiedMediaItems(params: {
  readonly works: readonly WorkSummaryView[];
  readonly assets: readonly AssetSummaryView[];
  readonly assetById: ReadonlyMap<string, AssetSummaryView>;
  readonly usageByAssetId: Readonly<Record<string, AssetUsageView>>;
  readonly collectionsByWork: ReadonlyMap<string, readonly CollectionSummaryView[]>;
  readonly seriesCounts: Readonly<Record<string, number>>;
  readonly pageRefCounts: Readonly<Record<string, number>>;
  readonly workMetaById: Readonly<Record<string, WorkMetaCacheEntry>>;
  readonly sourceLocale: string;
  readonly lang?: Locale | undefined;
  readonly isEn?: boolean | undefined;
}): UnifiedMediaItem[] {
  const items: UnifiedMediaItem[] = [];
  const {
    works,
    assets,
    assetById,
    usageByAssetId,
    collectionsByWork,
    seriesCounts,
    pageRefCounts,
    workMetaById,
    sourceLocale,
  } = params;
  const lang: Locale = params.lang ?? (params.isEn === true ? 'en' : uiLanguage());

  const workIdsSeen = new Set<string>();
  const exhibitedAssetIds = new Set<string>();

  for (const w of works) {
    workIdsSeen.add(w.id);
    const meta = workMetaById[w.id];
    const hasAssetCatalog = assetById.size > 0;
    const assetExists = (aid: string | null | undefined): aid is string =>
      aid !== null && aid !== undefined && (!hasAssetCatalog || assetById.has(aid));
    const preferredCover = meta?.coverAssetId ?? w.coverAssetId ?? null;
    const effectiveCoverId = assetExists(preferredCover)
      ? preferredCover
      : (meta?.members.find((mid) => assetExists(mid)) ??
        (w.kind === 'single' && assetExists(meta?.assetId) ? meta.assetId : null));
    if (w.coverAssetId !== null) {
      exhibitedAssetIds.add(w.coverAssetId);
    }
    if (w.kind === 'single') {
      const aid = meta?.assetId ?? w.coverAssetId;
      if (aid !== null) {
        exhibitedAssetIds.add(aid);
      }
    }
    for (const mId of meta?.members ?? []) {
      exhibitedAssetIds.add(mId);
    }
    const coverAsset = effectiveCoverId !== null ? (assetById.get(effectiveCoverId) ?? null) : null;
    const cols = collectionsByWork.get(w.id) ?? [];
    const colLabel =
      cols.length > 0 ? cols.map((c) => c.name).join(' · ') : pickText(UNCATEGORIZED_LABELS, lang);
    const colLocalizedText = cols.map((c) => joinLocalizedValues(c.nameLocalized)).join(' ');
    const title = w.title.length > 0 ? w.title : (meta?.title ?? '');
    const story = meta !== undefined ? pickLocalizedText(meta.text, sourceLocale) : '';
    const dimFallback =
      coverAsset !== null ? formatDimensions(coverAsset.width, coverAsset.height) : '';
    const dateRight = formatShortDate(meta?.createdAt) || dimFallback;
    const memberCount =
      w.kind === 'series' ? Math.max(meta?.members.length ?? 0, seriesCounts[w.id] ?? 0, 1) : 1;
    const memberNames = (meta?.members ?? [])
      .map((mid) => {
        const a = assetById.get(mid);
        return a === undefined
          ? ''
          : `${a.title} ${joinLocalizedValues(a.titleLocalized)} ${fileNameOf(a.path)}`;
      })
      .join(' ');
    const searchText = [
      title,
      joinLocalizedValues(w.titleLocalized),
      joinLocalizedValues(meta?.titleLocalized),
      story,
      joinLocalizedValues(meta?.text),
      meta?.body ?? '',
      colLabel,
      colLocalizedText,
      coverAsset?.title ?? '',
      joinLocalizedValues(coverAsset?.titleLocalized),
      joinLocalizedValues(coverAsset?.locationName),
      joinLocalizedValues(coverAsset?.text),
      coverAsset !== null ? fileNameOf(coverAsset.path) : '',
      memberNames,
    ]
      .join(' ')
      .toLowerCase();

    const memberAssets =
      w.kind === 'series'
        ? (meta?.members ?? [])
            .map((mid) => assetById.get(mid))
            .filter((a): a is AssetSummaryView => a !== undefined)
        : [];
    const itemRating = memberAssets.reduce<AssetRatingView>((best, a) => {
      const candidate = a.rating ?? 0;
      return candidate > best ? candidate : best;
    }, coverAsset?.rating ?? 0);
    const itemPickFlag: AssetPickFlagView =
      coverAsset?.pickFlag ??
      (memberAssets.some((a) => a.pickFlag === 'picked')
        ? 'picked'
        : memberAssets.length > 0 && memberAssets.every((a) => a.pickFlag === 'rejected')
          ? 'rejected'
          : 'unflagged');

    items.push({
      key: `work:${w.id}`,
      itemType: w.kind,
      work: w,
      asset: coverAsset,
      coverAssetId: effectiveCoverId,
      title: title || pickText(UNTITLED_WORK_LABELS, lang),
      subtitleLeft: colLabel,
      subtitleRight: dateRight,
      searchText,
      aspect: computeAssetAspect(coverAsset?.width, coverAsset?.height),
      withdrawn: meta?.withdrawn ?? w.withdrawn ?? false,
      seriesCount: memberCount,
      usageCount: pageRefCounts[w.id] ?? 0,
      pageRefCount: pageRefCounts[w.id] ?? 0,
      collectionIds: cols.map((c) => c.id),
      rating: itemRating,
      pickFlag: itemPickFlag,
    });
  }

  for (const a of assets) {
    const usage = usageByAssetId[a.id];
    const hasSingleWork = usage !== undefined && usage.singleWorkId !== null;
    const hasSeriesWork = usage !== undefined && usage.seriesWorkIds.length > 0;
    if (hasSingleWork || hasSeriesWork || exhibitedAssetIds.has(a.id)) {
      continue;
    }
    const fileLabel = a.title || fileNameOf(a.path);
    const dimText = formatDimensions(a.width, a.height);
    const locText = pickLocalizedText(a.locationName, sourceLocale);
    const captionText = pickLocalizedText(a.text, sourceLocale);
    items.push({
      key: `asset:${a.id}`,
      itemType: 'raw',
      work: null,
      asset: a,
      coverAssetId: a.id,
      title: fileLabel,
      subtitleLeft: '',
      subtitleRight: dimText,
      searchText: [
        a.title,
        joinLocalizedValues(a.titleLocalized),
        fileNameOf(a.path),
        a.exif?.camera ?? '',
        locText,
        joinLocalizedValues(a.locationName),
        captionText,
        joinLocalizedValues(a.text),
      ]
        .join(' ')
        .toLowerCase(),
      aspect: computeAssetAspect(a.width, a.height),
      withdrawn: false,
      seriesCount: 0,
      usageCount: 0,
      pageRefCount: 0,
      collectionIds: [],
      rating: a.rating ?? 0,
      pickFlag: a.pickFlag ?? 'unflagged',
    });
  }

  return items;
}

export function filterUnifiedMediaItems(
  items: readonly UnifiedMediaItem[],
  filter: {
    readonly kind: UnifiedMediaKind;
    readonly status: UnifiedStatusFilter;
    readonly aspect: UnifiedAspectFilter;
    readonly query: string;
    readonly minRating?: UnifiedMinRatingFilter;
    readonly pickFlag?: UnifiedPickFlagFilter;
  },
): UnifiedMediaItem[] {
  const needle = filter.query.trim().toLowerCase();
  const minRating = filter.minRating ?? 0;
  const pickFilter = filter.pickFlag ?? 'all';
  return items.filter((it) => {
    if (filter.kind !== 'all' && it.itemType !== filter.kind) {
      return false;
    }
    if (filter.kind !== 'raw' && filter.status !== 'all') {
      if (it.itemType === 'raw') {
        // 原型规则：选定“已公开 / 暂不公开”时仅筛作品
        return false;
      }
      if (filter.status === 'public' && it.withdrawn) {
        return false;
      }
      if (filter.status === 'withdrawn' && !it.withdrawn) {
        return false;
      }
    }
    if (filter.aspect !== 'all' && it.aspect !== filter.aspect) {
      return false;
    }
    if (minRating > 0 && it.rating < minRating) {
      return false;
    }
    if (pickFilter === 'picked' && it.pickFlag !== 'picked') {
      return false;
    }
    if (pickFilter === 'not-rejected' && it.pickFlag === 'rejected') {
      return false;
    }
    if (pickFilter === 'rejected' && it.pickFlag !== 'rejected') {
      return false;
    }
    if (pickFilter === 'unflagged' && it.pickFlag !== 'unflagged') {
      return false;
    }
    if (needle.length > 0 && !it.searchText.includes(needle)) {
      return false;
    }
    return true;
  });
}
