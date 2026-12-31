/**
 * 工作台板块库 5 大类 + 细分品类智能筛选、全语种搜索与预览地址拼装（Slice B1-5）。
 *
 * 覆盖 swiss-editorial / soft-minimal / black-gold 官方板块品类
 * 及用户自定义项目板块：
 * - 顶排 5 大类快捷胶囊：全部 / 开场大幕 / 画廊与图文 / 特效与叙事 / 详情与关于；
 * - 下方细分品类下拉：随风格体系与当前大类动态收窄并实时计数，编辑详情预设/关于/首页时
 *   自动将兼容高频品类置顶标星；
 * - 实时预览与缩略图明暗口径：`paper` / `pure` 映射为 `light`，`darkroom` / `cinema` 映射为 `dark`。
 */
import type { BlockPreviewTone, SitePaletteIdView } from '../../data/types.js';
import type { BlockManifestView } from './block-editor-model.js';

export type MajorBlockBucket = 'opening' | 'gallery' | 'narrative' | 'detail';
export type MajorBlockCategory = 'all' | MajorBlockBucket;

export const MAJOR_BLOCK_CATEGORIES: readonly MajorBlockCategory[] = [
  'all',
  'opening',
  'gallery',
  'narrative',
  'detail',
] as const;

export const FINE_CATEGORY_TO_MAJOR: Readonly<Record<string, MajorBlockBucket>> = {
  // 开场大幕
  hero: 'opening',
  opening: 'opening',
  titles: 'opening',
  // 画廊与图文
  gallery: 'gallery',
  waterfall: 'gallery',
  'pure-photo': 'gallery',
  'single-photo': 'gallery',
  'full-bleed': 'gallery',
  'editorial-layout': 'gallery',
  'editorial-text': 'gallery',
  'editorial-utility': 'gallery',
  curatorial: 'gallery',
  portfolio: 'gallery',
  // 特效与叙事
  'scroll-story': 'narrative',
  timeline: 'narrative',
  book: 'narrative',
  fan: 'narrative',
  accordion: 'narrative',
  compare: 'narrative',
  interactive: 'narrative',
  'spatial-lab': 'narrative',
  'three-craft': 'narrative',
  // 详情与关于
  detail: 'detail',
  about: 'detail',
};

export const KNOWN_FINE_CATEGORIES: readonly string[] = Object.keys(FINE_CATEGORY_TO_MAJOR);

export interface FineCategoryOption {
  readonly id: string;
  readonly label: string;
  readonly count: number;
  readonly major: MajorBlockBucket;
  readonly recommended: boolean;
}

export type BlockPreviewLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja';

export interface BlockPreviewUrlOptions {
  readonly variantId?: string;
  readonly tone: BlockPreviewTone;
  readonly locale: string;
  readonly buttonKit?: string;
  readonly source?: 'sample' | 'site';
}

/**
 * 将任意 BCP-47 项目语言键归一化为 `/api/blocks/preview` 严格接受的四语之一，
 * 避免 `en-US` / `zh-HK` / `ja-JP` / `fr` 等语言触发服务端 400。
 */
export function normalizeBlockPreviewLocale(locale: string): BlockPreviewLocale {
  const lower = locale.trim().toLowerCase().replaceAll('_', '-');
  if (lower === '') return 'zh-CN';
  if (
    lower === 'zh-tw' ||
    lower === 'zh-hk' ||
    lower === 'zh-mo' ||
    lower.startsWith('zh-hant') ||
    lower.startsWith('zh-tw-') ||
    lower.startsWith('zh-hk-')
  ) {
    return 'zh-TW';
  }
  if (lower === 'zh' || lower.startsWith('zh-')) {
    return 'zh-CN';
  }
  if (lower === 'ja' || lower.startsWith('ja-')) {
    return 'ja';
  }
  if (lower === 'en' || lower.startsWith('en-')) {
    return 'en';
  }
  return 'zh-CN';
}

/** 归一化板块的细分品类 slug；缺失或空白时落回 `'other'`。 */
export function normalizeBlockFineCategory(block: BlockManifestView): string {
  const raw = (block.manifest.category ?? '').trim().toLowerCase();
  return raw === '' ? 'other' : raw;
}

/**
 * 将板块归入 4 个实体大类（opening / gallery / narrative / detail）。
 * 内置 24 个细分品类走精确表查，未知自定义板块按关键词保底归类，确保零遗漏。
 */
export function classifyBlockMajorCategory(block: BlockManifestView): MajorBlockBucket {
  const cat = normalizeBlockFineCategory(block);
  const mapped = FINE_CATEGORY_TO_MAJOR[cat];
  if (mapped !== undefined) {
    return mapped;
  }
  const probe = `${cat} ${block.blockId.toLowerCase()}`;
  if (
    probe.includes('hero') ||
    probe.includes('opening') ||
    probe.includes('cover') ||
    probe.includes('title')
  ) {
    return 'opening';
  }
  if (
    probe.includes('detail') ||
    probe.includes('about') ||
    probe.includes('contact') ||
    probe.includes('author') ||
    probe.includes('pricing') ||
    probe.includes('folio')
  ) {
    return 'detail';
  }
  if (
    probe.includes('scroll') ||
    probe.includes('timeline') ||
    probe.includes('book') ||
    probe.includes('fan') ||
    probe.includes('accordion') ||
    probe.includes('compare') ||
    probe.includes('interactive') ||
    probe.includes('spatial') ||
    probe.includes('three') ||
    probe.includes('motion')
  ) {
    return 'narrative';
  }
  return 'gallery';
}

/** 细分品类的本地化显示名；未知自定义品类保留原名，`'other'` 走通用标签。 */
export function fineCategoryDisplayLabel(
  category: string,
  fineLabels: Readonly<Record<string, string>>,
): string {
  const normalized = category.trim().toLowerCase();
  if (normalized === '' || normalized === 'other') {
    return fineLabels['other'] ?? 'other';
  }
  return fineLabels[normalized] ?? category;
}

/** 站点配色方案映射为缩略图与实时预览的明暗口径（ADR-0099）。 */
export function resolveSitePreviewTone(palette?: SitePaletteIdView): BlockPreviewTone {
  return palette === 'paper' || palette === 'pure' ? 'light' : 'dark';
}

/** 解析板块所属风格体系 ID，供 `/api/blocks/thumb` 与 `/api/blocks/preview` 路由使用。 */
export function resolveBlockFamilyId(block: BlockManifestView): string {
  return block.family?.id ?? block.manifest.styleFamilyId ?? 'project';
}

/** 构造同源单板块实时交互预览 iframe 地址（`docs/architecture/studio-http.md` §3）。 */
export function buildBlockPreviewUrl(
  block: BlockManifestView,
  options: BlockPreviewUrlOptions,
): string {
  const familyId = resolveBlockFamilyId(block);
  const origin = block.origin === 'project' ? 'project' : 'official';
  const query = new URLSearchParams();
  if (options.variantId !== undefined && options.variantId !== '') {
    query.set('variant', options.variantId);
  }
  query.set('tone', options.tone);
  query.set('locale', normalizeBlockPreviewLocale(options.locale));
  if (options.buttonKit !== undefined && options.buttonKit !== '') {
    query.set('buttonKit', options.buttonKit);
  }
  if (options.source !== undefined) {
    query.set('source', options.source);
  }
  query.set('origin', origin);
  return `/api/blocks/preview/${encodeURIComponent(familyId)}/${encodeURIComponent(block.blockId)}/${encodeURIComponent(block.version)}?${query.toString()}`;
}

/** 依据当前编辑页面类型给出优先推荐的细分品类顺序（编辑详情页/关于页/首页时智能置顶）。 */
export function recommendedFineCategoriesForPageKind(pageKind: string): readonly string[] {
  switch (pageKind) {
    case 'detail-preset':
      return ['detail'];
    case 'about':
      return ['about', 'editorial-text', 'editorial-layout', 'curatorial'];
    case 'home':
      return ['hero', 'opening', 'titles', 'gallery', 'waterfall', 'full-bleed', 'scroll-story'];
    case 'gallery':
      return ['gallery', 'waterfall', 'pure-photo', 'single-photo', 'full-bleed', 'curatorial'];
    default:
      return [];
  }
}

/** 统计 5 大类数量（已受当前风格体系过滤）。 */
export function countMajorBlockCategories(
  blocks: readonly BlockManifestView[],
): Readonly<Record<MajorBlockCategory, number>> {
  const counts: Record<MajorBlockCategory, number> = {
    all: blocks.length,
    opening: 0,
    gallery: 0,
    narrative: 0,
    detail: 0,
  };
  for (const block of blocks) {
    counts[classifyBlockMajorCategory(block)] += 1;
  }
  return counts;
}

/**
 * 动态构建细分品类下拉选项：
 * - 先按 `majorCategory` 收窄；
 * - 实时统计每个细分品类下实际可用板块数（跳过 0 项）；
 * - 当前页面类型兼容的推荐品类排在前面并带 `recommended: true`，其余按数量降序排列。
 */
export function buildFineCategoryOptions(
  blocks: readonly BlockManifestView[],
  majorCategory: MajorBlockCategory,
  pageKind: string,
  fineLabels: Readonly<Record<string, string>>,
): readonly FineCategoryOption[] {
  const scoped =
    majorCategory === 'all'
      ? blocks
      : blocks.filter((block) => classifyBlockMajorCategory(block) === majorCategory);

  const countMap = new Map<string, { count: number; major: MajorBlockBucket }>();
  for (const block of scoped) {
    const fine = normalizeBlockFineCategory(block);
    const existing = countMap.get(fine);
    if (existing !== undefined) {
      existing.count += 1;
    } else {
      countMap.set(fine, { count: 1, major: classifyBlockMajorCategory(block) });
    }
  }

  const recommendedOrder = recommendedFineCategoriesForPageKind(pageKind);
  const recommendedRank = new Map<string, number>();
  recommendedOrder.forEach((cat, idx) => recommendedRank.set(cat, idx));

  const options: FineCategoryOption[] = [];
  for (const [id, info] of countMap.entries()) {
    options.push({
      id,
      label: fineCategoryDisplayLabel(id, fineLabels),
      count: info.count,
      major: info.major,
      recommended: recommendedRank.has(id),
    });
  }

  options.sort((a, b) => {
    const rankA = recommendedRank.get(a.id);
    const rankB = recommendedRank.get(b.id);
    if (rankA !== undefined && rankB !== undefined) {
      return rankA - rankB;
    }
    if (rankA !== undefined) return -1;
    if (rankB !== undefined) return 1;
    if (b.count !== a.count) return b.count - a.count;
    return a.id.localeCompare(b.id);
  });

  return options;
}

/**
 * 关键词检索：同时匹配所有语种板块名（含中英文名）、板块 ID、细分品类原 slug、
 * 本地化细分品类名称与本地化大类名称。
 */
export function blockMatchesSearchQuery(
  block: BlockManifestView,
  normalizedQuery: string,
  fineLabels: Readonly<Record<string, string>>,
  majorLabels: Readonly<Record<MajorBlockBucket, string>>,
): boolean {
  if (normalizedQuery === '') return true;
  if (block.blockId.toLowerCase().includes(normalizedQuery)) return true;

  for (const localized of Object.values(block.manifest.name)) {
    if (typeof localized === 'string' && localized.toLowerCase().includes(normalizedQuery)) {
      return true;
    }
  }

  const rawCategory = (block.manifest.category ?? '').toLowerCase();
  if (rawCategory !== '' && rawCategory.includes(normalizedQuery)) {
    return true;
  }

  const fineSlug = normalizeBlockFineCategory(block);
  const fineLabel = fineCategoryDisplayLabel(fineSlug, fineLabels).toLowerCase();
  if (fineLabel.includes(normalizedQuery)) {
    return true;
  }

  const major = classifyBlockMajorCategory(block);
  const majorLabel = (majorLabels[major] ?? '').toLowerCase();
  if (majorLabel !== '' && majorLabel.includes(normalizedQuery)) {
    return true;
  }

  return false;
}

export interface FineCategorySelectOption {
  readonly value: string;
  readonly label: string;
  readonly group?: string;
}

/**
 * 将细分品类列表转换为 `@psb/ui-kit` `<Select>` 分组选项（推荐品类与细分品类自动分栏）。
 */
export function buildFineCategorySelectOptions(
  fineCategoryOptions: readonly FineCategoryOption[],
  totalCount: number,
  labels: {
    readonly allLabel: string;
    readonly recommendedGroup: string;
    readonly otherGroup: string;
  },
): readonly FineCategorySelectOption[] {
  const hasRecommended = fineCategoryOptions.some((opt) => opt.recommended);
  const hasOther = fineCategoryOptions.some((opt) => !opt.recommended);
  const allOption: FineCategorySelectOption = {
    value: 'all',
    label: `${labels.allLabel} (${totalCount})`,
  };
  if (hasRecommended && hasOther) {
    return [
      allOption,
      ...fineCategoryOptions
        .filter((opt) => opt.recommended)
        .map((opt) => ({
          value: opt.id,
          label: `${opt.label} (${opt.count})`,
          group: labels.recommendedGroup,
        })),
      ...fineCategoryOptions
        .filter((opt) => !opt.recommended)
        .map((opt) => ({
          value: opt.id,
          label: `${opt.label} (${opt.count})`,
          group: labels.otherGroup,
        })),
    ];
  }
  return [
    allOption,
    ...fineCategoryOptions.map((opt) => ({
      value: opt.id,
      label: `${opt.label} (${opt.count})`,
    })),
  ];
}
