/**
 * 页面列表与 1+2 编排的纯模型函数：
 * 1. `canOfferSetHome`（行菜单「设为首页」入口判据，ADR-0086 / D-242）；
 * 2. 严格排序（首页置顶 + `order` 升序）；
 * 3. 1+2 分区（顶部菜单页 / 独立内页 / 详情预设共用页）；
 * 4. 站内跳转链路与无入口孤岛页分析（v2 `layout.blocks` + v1 `modules`）；
 * 5. 顶部导航增删与排序补丁构造。
 */
import { pickLocalizedText as pickI18nLocalizedText } from '@psb/i18n';

import { pickText, resolveLocale, type Locale } from '../app/messages.js';
import type { PageSummaryView, ProjectView, WorkSummaryView } from '../data/types.js';

/**
 * 「设为首页」入口判据（ADR-0086 / D-242，与服务端拒绝面同向，双保险）：
 * 合规候选 = 普通页（about / gallery / custom）、未撤下、根级（parentId === null）
 * 且没有子页——首页行与详情预设行不在候选（kind 判据天然排除）；当前首页带子页时
 * 全部行都不出现：原首页换址会让子页地址 `index/…` 破前缀，服务端同判据拒绝并回
 * `children`（入口先隐藏，不让用户点完确认再被打回）。
 */
export function canOfferSetHome(
  page: Pick<PageSummaryView, 'id' | 'kind' | 'withdrawn' | 'parentId'>,
  pages: readonly PageSummaryView[],
): boolean {
  if (page.kind !== 'about' && page.kind !== 'gallery' && page.kind !== 'custom') {
    return false;
  }
  if (page.withdrawn || page.parentId !== null) {
    return false;
  }
  if (pages.some((child) => child.parentId === page.id)) {
    return false;
  }
  const home = pages.find((candidate) => candidate.kind === 'home');
  return home === undefined || !pages.some((child) => child.parentId === home.id);
}

/** 严格按 `order` 升序排列页面，并把 `kind === 'home'` 置顶高亮。 */
export function sortPagesForWorkbench(
  pages: readonly PageSummaryView[],
): readonly PageSummaryView[] {
  return [...pages].sort((a, b) => {
    const aHome = a.kind === 'home' ? 0 : 1;
    const bHome = b.kind === 'home' ? 0 : 1;
    if (aHome !== bHome) {
      return aHome - bHome;
    }
    if (a.order !== b.order) {
      return a.order - b.order;
    }
    const aDetail = a.kind === 'detail-preset' ? 1 : 0;
    const bDetail = b.kind === 'detail-preset' ? 1 : 0;
    if (aDetail !== bDetail) {
      return aDetail - bDetail;
    }
    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) {
      return titleCmp;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export interface Pages1Plus2Partition {
  readonly navPages: readonly PageSummaryView[];
  readonly innerPages: readonly PageSummaryView[];
  readonly detailPresetPage: PageSummaryView | null;
}

/**
 * 1+2 编排分区：
 * - 顶部菜单页：按 `navigation.order` 排列（未加载 navigation 时按 `page.inNavigation` + `page.order`），首页置顶；
 * - 独立内页：不在顶部菜单且非 `detail-preset` 的页面，按 `order` 升序；
 * - 详情预设页：独立锚定在底部，不占顶部菜单。
 */
export function partitionPages1Plus2(
  pages: readonly PageSummaryView[],
  navigation?: ProjectView['navigation'],
): Pages1Plus2Partition {
  const navOrderMap = new Map<string, number>();
  if (navigation !== undefined) {
    for (const entry of navigation) {
      navOrderMap.set(entry.pageId, entry.order);
    }
  }
  const hasExplicitNav = navigation !== undefined;
  const isNavPage = (page: PageSummaryView): boolean =>
    hasExplicitNav ? navOrderMap.has(page.id) : page.inNavigation;

  const detailPresetPage = pages.find((page) => page.kind === 'detail-preset') ?? null;

  const navPages = pages
    .filter((page) => page.kind !== 'detail-preset' && isNavPage(page))
    .sort((a, b) => {
      if (a.kind === 'home' && b.kind !== 'home') return -1;
      if (b.kind === 'home' && a.kind !== 'home') return 1;
      const aOrder = navOrderMap.get(a.id) ?? a.order;
      const bOrder = navOrderMap.get(b.id) ?? b.order;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return a.order - b.order;
    });

  const navIds = new Set(navPages.map((page) => page.id));
  const innerPages = sortPagesForWorkbench(
    pages.filter((page) => page.kind !== 'detail-preset' && !navIds.has(page.id)),
  );

  return { navPages, innerPages, detailPresetPage };
}

export interface PageOutgoingLink {
  readonly targetType: 'page' | 'work' | 'block-anchor' | 'external';
  readonly targetId?: string;
  readonly anchorInstanceId?: string;
  readonly url?: string;
  readonly label: string;
  readonly sourceLabel: string;
  readonly linkOrigin?: 'blockLink' | 'links' | 'works' | 'v1-catalog';
  readonly blockInstanceId?: string;
  readonly slotName?: string;
  readonly entryIndex?: number;
}

export interface PageIncomingLink {
  readonly fromPageId: string;
  readonly fromPageTitle: string;
  readonly sourceLabel: string;
  readonly label: string;
}

export interface PageLinkGraph {
  readonly incomingByPageId: Readonly<Record<string, readonly PageIncomingLink[]>>;
  readonly orphanPageIds: readonly string[];
}

export interface PageTreeRow {
  readonly page: PageSummaryView;
  readonly depth: number;
}

/** 非首页与非详情预设才允许删除。 */
export function canOfferDeletePage(page: Pick<PageSummaryView, 'kind'>): boolean {
  return page.kind !== 'home' && page.kind !== 'detail-preset';
}

/**
 * 将同组页面按 parentId 折叠缩进成树序（cycle-safe，最多 4 层缩进）。
 * 若某子页的父页不在此组（例如父页在顶部菜单而子页在内页），按深度 0 兜底呈现。
 */
export function orderPagesAsTree(pages: readonly PageSummaryView[]): readonly PageTreeRow[] {
  const inGroup = new Set(pages.map((p) => p.id));
  const childrenMap = new Map<string | null, PageSummaryView[]>();
  for (const p of pages) {
    const parent =
      p.parentId !== null && inGroup.has(p.parentId) && p.parentId !== p.id ? p.parentId : null;
    const bucket = childrenMap.get(parent) ?? [];
    bucket.push(p);
    childrenMap.set(parent, bucket);
  }
  const result: PageTreeRow[] = [];
  const visited = new Set<string>();
  const visit = (parentId: string | null, depth: number): void => {
    const siblings = childrenMap.get(parentId) ?? [];
    for (const node of siblings) {
      if (visited.has(node.id)) continue;
      visited.add(node.id);
      result.push({ page: node, depth: Math.min(depth, 4) });
      visit(node.id, depth + 1);
    }
  };
  visit(null, 0);
  // 防御环路遗漏
  for (const node of pages) {
    if (!visited.has(node.id)) {
      result.push({ page: node, depth: 0 });
    }
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickLocalizedText(value: unknown, locale: string): string {
  return pickI18nLocalizedText(value, locale);
}

function linkFromTarget(
  target: unknown,
  label: string,
  sourceLabel: string,
  pagesById: ReadonlyMap<string, PageSummaryView>,
  worksById: ReadonlyMap<string, WorkSummaryView>,
): PageOutgoingLink | null {
  if (!isRecord(target)) {
    return null;
  }
  const type = target['type'];
  if (type === 'page' && typeof target['pageId'] === 'string') {
    const targetPage = pagesById.get(target['pageId']);
    return {
      targetType: 'page',
      targetId: target['pageId'],
      label: label || targetPage?.title || target['pageId'],
      sourceLabel,
    };
  }
  if (type === 'work' && typeof target['workId'] === 'string') {
    const targetWork = worksById.get(target['workId']);
    return {
      targetType: 'work',
      targetId: target['workId'],
      label: label || targetWork?.title || target['workId'],
      sourceLabel,
    };
  }
  if (
    type === 'block-anchor' &&
    typeof target['pageId'] === 'string' &&
    typeof target['instanceId'] === 'string'
  ) {
    const targetPage = pagesById.get(target['pageId']);
    return {
      targetType: 'block-anchor',
      targetId: target['pageId'],
      anchorInstanceId: target['instanceId'],
      label: label || targetPage?.title || target['pageId'],
      sourceLabel,
    };
  }
  if (type === 'external' && typeof target['url'] === 'string') {
    return {
      targetType: 'external',
      url: target['url'],
      label: label || target['url'],
      sourceLabel,
    };
  }
  return null;
}

const PAGE_SECTION_FALLBACK: Readonly<Record<Locale, string>> = {
  'zh-CN': '页面区块',
  'zh-TW': '頁面區塊',
  en: 'Page section',
  ja: 'ページセクション',
};

const CATALOG_ITEM_FALLBACK: Readonly<Record<Locale, string>> = {
  'zh-CN': '目录条目',
  'zh-TW': '目錄條目',
  en: 'Catalog item',
  ja: 'カタログ項目',
};

const BLOCK_FALLBACK_BY_LOCALE: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  'zh-CN': {
    hero: '主视觉区块',
    'nav-bar': '顶部菜单',
    nav: '顶部菜单',
    gallery: '作品画廊',
    'featured-works': '精选作品',
    'works-grid': '作品网格',
    'about-intro': '关于简介',
    about: '关于简介',
    footer: '页脚',
    credits: '致谢与版权',
    'contact-panel': '联系板块',
    cta: '行动引导',
    'split-feature': '图文分栏',
    'text-block': '文字区块',
    showcase: '展陈区块',
    'index-list': '索引列表',
  },
  'zh-TW': {
    hero: '主視覺區塊',
    'nav-bar': '頂部選單',
    nav: '頂部選單',
    gallery: '作品畫廊',
    'featured-works': '精選作品',
    'works-grid': '作品網格',
    'about-intro': '關於簡介',
    about: '關於簡介',
    footer: '頁尾',
    credits: '致謝與版權',
    'contact-panel': '聯絡板塊',
    cta: '行動引導',
    'split-feature': '圖文分欄',
    'text-block': '文字區塊',
    showcase: '展陳區塊',
    'index-list': '索引列表',
  },
  en: {
    hero: 'Hero section',
    'nav-bar': 'Header navigation',
    nav: 'Header navigation',
    gallery: 'Gallery section',
    'featured-works': 'Featured works',
    'works-grid': 'Works grid',
    'about-intro': 'About intro',
    about: 'About section',
    footer: 'Footer',
    credits: 'Credits section',
    'contact-panel': 'Contact section',
    cta: 'Call to action',
    'split-feature': 'Split feature',
    'text-block': 'Text section',
    showcase: 'Showcase section',
    'index-list': 'Index list',
  },
  ja: {
    hero: 'ヒーローセクション',
    'nav-bar': 'ヘッダーナビ',
    nav: 'ヘッダーナビ',
    gallery: '作品ギャラリー',
    'featured-works': '注目作品',
    'works-grid': '作品グリッド',
    'about-intro': 'プロフィール概要',
    about: 'プロフィール概要',
    footer: 'フッター',
    credits: 'クレジットと著作権',
    'contact-panel': 'お問い合わせセクション',
    cta: '行動喚起',
    'split-feature': '画像・テキスト分割',
    'text-block': 'テキストセクション',
    showcase: '展示セクション',
    'index-list': '索引リスト',
  },
};

export function friendlyBlockFallbackLabel(blockId: string, locale: string): string {
  const resolved = resolveLocale(locale);
  const table = pickText(BLOCK_FALLBACK_BY_LOCALE, resolved);
  const normalized = blockId.trim();
  if (normalized === '' || normalized === 'block') {
    return pickText(PAGE_SECTION_FALLBACK, resolved);
  }
  const suffix = normalized.includes('/')
    ? (normalized.split('/').pop() ?? normalized)
    : normalized;
  const direct = table[suffix];
  if (direct !== undefined) {
    return direct;
  }
  for (const [key, label] of Object.entries(table)) {
    if (suffix.includes(key)) {
      return label;
    }
  }
  return pickText(PAGE_SECTION_FALLBACK, resolved);
}

export function extractBlockNamesFromCatalog(
  payload:
    | Readonly<{
        readonly families?: readonly Readonly<{
          readonly blocks?: readonly Readonly<{
            readonly blockId: string;
            readonly manifest?: Readonly<{ readonly name?: unknown }>;
          }>[];
        }>[];
        readonly projectBlocks?: readonly Readonly<{
          readonly blockId: string;
          readonly manifest?: Readonly<{ readonly name?: unknown }>;
        }>[];
      }>
    | null
    | undefined,
  locale: string,
): Readonly<Record<string, string>> {
  if (payload === null || payload === undefined) {
    return {};
  }
  const map: Record<string, string> = {};
  const collect = (
    list:
      | readonly Readonly<{
          readonly blockId: string;
          readonly manifest?: Readonly<{ readonly name?: unknown }>;
        }>[]
      | undefined,
  ): void => {
    if (list === undefined) return;
    for (const item of list) {
      const name = pickLocalizedText(item.manifest?.name, locale);
      if (name !== '') {
        map[item.blockId] = name;
      }
    }
  };
  for (const fam of payload.families ?? []) {
    collect(fam.blocks);
  }
  collect(payload.projectBlocks);
  return map;
}

/**
 * 从页面 frontmatter 抽取本页的所有出口跳转（兼容 v2 `layout.blocks` 与 v1 `modules`）。
 */
export function extractOutgoingLinksFromFrontmatter(
  frontmatter: Readonly<Record<string, unknown>>,
  pages: readonly PageSummaryView[],
  works: readonly WorkSummaryView[],
  locale: string,
  blockNames: Readonly<Record<string, string>> = {},
): readonly PageOutgoingLink[] {
  const pagesById = new Map(pages.map((page) => [page.id, page] as const));
  const worksById = new Map(works.map((work) => [work.id, work] as const));
  const out: PageOutgoingLink[] = [];

  const layout = frontmatter['layout'];
  if (isRecord(layout) && Array.isArray(layout['blocks'])) {
    for (const rawBlock of layout['blocks']) {
      if (!isRecord(rawBlock)) continue;
      const blockId = typeof rawBlock['blockId'] === 'string' ? rawBlock['blockId'] : 'block';
      const instanceId =
        typeof rawBlock['instanceId'] === 'string' ? rawBlock['instanceId'] : undefined;
      const params = isRecord(rawBlock['params']) ? rawBlock['params'] : {};
      const headerTitle =
        typeof params['headerTitle'] === 'string' && params['headerTitle'].trim() !== ''
          ? params['headerTitle'].trim()
          : (blockNames[blockId] ?? friendlyBlockFallbackLabel(blockId, locale));

      if (rawBlock['blockLink'] !== undefined) {
        const direct = linkFromTarget(rawBlock['blockLink'], '', headerTitle, pagesById, worksById);
        if (direct !== null) {
          out.push({
            ...direct,
            linkOrigin: 'blockLink',
            ...(instanceId === undefined ? {} : { blockInstanceId: instanceId }),
          });
        }
      }

      const bindings = isRecord(rawBlock['bindings']) ? rawBlock['bindings'] : {};
      for (const [slotName, binding] of Object.entries(bindings)) {
        if (!isRecord(binding)) continue;
        if (binding['type'] === 'links' && Array.isArray(binding['entries'])) {
          binding['entries'].forEach((entry, entryIndex) => {
            if (!isRecord(entry)) return;
            const entryLabel = pickLocalizedText(entry['label'], locale);
            const parsed = linkFromTarget(
              entry['target'],
              entryLabel,
              headerTitle,
              pagesById,
              worksById,
            );
            if (parsed !== null) {
              out.push({
                ...parsed,
                linkOrigin: 'links',
                ...(instanceId === undefined ? {} : { blockInstanceId: instanceId }),
                slotName,
                entryIndex,
              });
            }
          });
        } else if (binding['type'] === 'works' && Array.isArray(binding['workIds'])) {
          for (const workId of binding['workIds']) {
            if (typeof workId !== 'string') continue;
            const work = worksById.get(workId);
            out.push({
              targetType: 'work',
              targetId: workId,
              label: work?.title || workId,
              sourceLabel: headerTitle,
              linkOrigin: 'works',
              ...(instanceId === undefined ? {} : { blockInstanceId: instanceId }),
              slotName,
            });
          }
        }
      }
    }
    return out;
  }

  // v1 modules 兼容读取
  const modules = frontmatter['modules'];
  if (Array.isArray(modules)) {
    for (const rawMod of modules) {
      if (!isRecord(rawMod)) continue;
      if (rawMod['type'] === 'catalog' && Array.isArray(rawMod['entries'])) {
        for (const entry of rawMod['entries']) {
          if (!isRecord(entry)) continue;
          const entryTitle = typeof entry['title'] === 'string' ? entry['title'] : '';
          const target = entry['target'];
          if (
            isRecord(target) &&
            target['kind'] === 'page' &&
            typeof target['pageId'] === 'string'
          ) {
            const targetPage = pagesById.get(target['pageId']);
            out.push({
              targetType: 'page',
              targetId: target['pageId'],
              label: entryTitle || targetPage?.title || target['pageId'],
              sourceLabel: entryTitle || pickText(CATALOG_ITEM_FALLBACK, resolveLocale(locale)),
              linkOrigin: 'v1-catalog',
            });
          }
        }
      }
    }
  }
  return out;
}

/**
 * 计算全站页面入向引用与无入口孤岛页面。
 * 使用全图 BFS（从首页与顶部菜单中的在架页面出发，经页面/锚点出边可达传播），
 * 可识别脱离主循环的独立孤立环路（例如 A ⇄ B）。自动排除 `detail-preset` 与 `withdrawn`。
 */
export function computePageLinkGraph(
  pages: readonly PageSummaryView[],
  navigation: ProjectView['navigation'] | undefined,
  outgoingByPageId: Readonly<Record<string, readonly PageOutgoingLink[]>>,
): PageLinkGraph {
  const pagesById = new Map(pages.map((page) => [page.id, page] as const));
  const incomingMap = new Map<string, PageIncomingLink[]>();
  const outEdgeMap = new Map<string, Set<string>>();
  for (const page of pages) {
    incomingMap.set(page.id, []);
    outEdgeMap.set(page.id, new Set());
  }
  for (const fromPage of pages) {
    const outgoing = outgoingByPageId[fromPage.id] ?? [];
    for (const link of outgoing) {
      if (
        (link.targetType === 'page' || link.targetType === 'block-anchor') &&
        link.targetId !== undefined &&
        link.targetId !== fromPage.id
      ) {
        const bucket = incomingMap.get(link.targetId);
        if (bucket !== undefined) {
          bucket.push({
            fromPageId: fromPage.id,
            fromPageTitle: fromPage.title,
            sourceLabel: link.sourceLabel,
            label: link.label,
          });
        }
        if (!fromPage.withdrawn) {
          const targetPage = pagesById.get(link.targetId);
          if (
            targetPage !== undefined &&
            !targetPage.withdrawn &&
            targetPage.kind !== 'detail-preset'
          ) {
            outEdgeMap.get(fromPage.id)?.add(link.targetId);
          }
        }
      }
    }
  }

  const { navPages, innerPages } = partitionPages1Plus2(pages, navigation);
  const visited = new Set<string>();
  const queue: string[] = [];

  for (const page of pages) {
    if (page.kind === 'home' && !page.withdrawn && !visited.has(page.id)) {
      visited.add(page.id);
      queue.push(page.id);
    }
  }
  for (const navPage of navPages) {
    if (!navPage.withdrawn && !visited.has(navPage.id)) {
      visited.add(navPage.id);
      queue.push(navPage.id);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head]!;
    head += 1;
    for (const nextId of outEdgeMap.get(cur) ?? []) {
      if (!visited.has(nextId)) {
        visited.add(nextId);
        queue.push(nextId);
      }
    }
  }

  const orphanPageIds = innerPages
    .filter((page) => !page.withdrawn && page.kind !== 'detail-preset' && !visited.has(page.id))
    .map((page) => page.id);

  const incomingByPageId: Record<string, readonly PageIncomingLink[]> = {};
  for (const [id, list] of incomingMap.entries()) {
    incomingByPageId[id] = list;
  }

  return { incomingByPageId, orphanPageIds };
}

/** 放入 / 移出顶部菜单，返回规范化后的 `navigation` 数组。 */
export function buildToggledNavigation(
  currentNav: ProjectView['navigation'],
  page: PageSummaryView,
  putInNav: boolean,
  sourceLocale: string,
): ProjectView['navigation'] {
  if (page.kind === 'home' || page.kind === 'detail-preset') {
    return currentNav;
  }
  const ordered = [...currentNav].sort((a, b) => a.order - b.order);
  const filtered = ordered.filter((entry) => entry.pageId !== page.id);
  const next = putInNav
    ? [
        ...filtered,
        {
          pageId: page.id,
          label: { [sourceLocale]: page.title },
          order: filtered.length,
        },
      ]
    : filtered;
  return next.map((entry, index) => ({ ...entry, order: index }));
}

/** 顶部菜单内上移 / 下移（首页保持第 0 位），返回更新后的 `navigation` 数组。 */
export function buildMovedNavigation(
  currentNav: ProjectView['navigation'],
  pageId: string,
  delta: -1 | 1,
  pages: readonly PageSummaryView[],
): ProjectView['navigation'] | null {
  const ordered = [...currentNav].sort((a, b) => a.order - b.order);
  const index = ordered.findIndex((entry) => entry.pageId === pageId);
  if (index < 0) {
    return null;
  }
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= ordered.length) {
    return null;
  }
  const targetPage = pages.find((page) => page.id === ordered[targetIndex]?.pageId);
  const currentPage = pages.find((page) => page.id === pageId);
  if (currentPage?.kind === 'home' || targetPage?.kind === 'home') {
    return null;
  }
  const swapped = [...ordered];
  const currentItem = swapped[index]!;
  swapped[index] = swapped[targetIndex]!;
  swapped[targetIndex] = currentItem;
  return swapped.map((entry, pos) => ({ ...entry, order: pos }));
}

export interface BoardNodePosition {
  readonly x: number;
  readonly y: number;
}

/** 为动线白板计算整齐的默认卡片坐标（首页 + 顶栏第一行，独立内页第二行；动态留足行间距防止压卡）。 */
export function computeDefaultBoardPositions(
  navPages: readonly PageSummaryView[],
  innerPages: readonly PageSummaryView[],
  cardSizes?: Readonly<Record<string, { readonly width: number; readonly height: number }>>,
): Readonly<Record<string, BoardNodePosition>> {
  const positions: Record<string, BoardNodePosition> = {};
  const homePage =
    navPages.find((page) => page.kind === 'home') ??
    innerPages.find((page) => page.kind === 'home');
  const topRowPages = [
    ...(homePage === undefined ? [] : [homePage]),
    ...navPages.filter((page) => page.kind !== 'home'),
  ];
  const lowerRowPages = innerPages.filter((page) => page.kind !== 'home');

  const navCols = 4;
  const innerCols = 3;
  const rowGap = 84;
  const fallbackCardHeight = 236;

  let currentY = 176;
  for (let rowStart = 0; rowStart < topRowPages.length; rowStart += navCols) {
    const rowSlice = topRowPages.slice(rowStart, rowStart + navCols);
    let rowMaxH = fallbackCardHeight;
    rowSlice.forEach((page, colIndex) => {
      positions[page.id] = {
        x: 24 + colIndex * 316,
        y: currentY,
      };
      const h = cardSizes?.[page.id]?.height ?? fallbackCardHeight;
      rowMaxH = Math.max(rowMaxH, h);
    });
    currentY += rowMaxH + rowGap;
  }

  let innerY = Math.max(488, currentY);
  for (let rowStart = 0; rowStart < lowerRowPages.length; rowStart += innerCols) {
    const rowSlice = lowerRowPages.slice(rowStart, rowStart + innerCols);
    let rowMaxH = fallbackCardHeight;
    rowSlice.forEach((page, colIndex) => {
      positions[page.id] = {
        x: 48 + colIndex * 304,
        y: innerY,
      };
      const h = cardSizes?.[page.id]?.height ?? fallbackCardHeight;
      rowMaxH = Math.max(rowMaxH, h);
    });
    innerY += rowMaxH + rowGap;
  }
  return positions;
}

export interface BoardCardRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BoardCurveGeometry {
  readonly path: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly midX: number;
  readonly midY: number;
  readonly isLeftward: boolean;
}

/**
 * 检测某一点是否落入任意障碍卡片（带安全净空）。
 */
function pointHitsAnyRect(
  px: number,
  py: number,
  obstacles: readonly BoardCardRect[],
  pad: number,
): boolean {
  return obstacles.some(
    (r) =>
      px >= r.x - pad && px <= r.x + r.width + pad && py >= r.y - pad && py <= r.y + r.height + pad,
  );
}

function pointInsideRectInterior(px: number, py: number, rect: BoardCardRect, inset = 1): boolean {
  return (
    px > rect.x + inset &&
    px < rect.x + rect.width - inset &&
    py > rect.y + inset &&
    py < rect.y + rect.height - inset
  );
}

function segmentHitsAnyRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  obstacles: readonly BoardCardRect[],
  pad: number,
): boolean {
  const minX = Math.min(ax, bx);
  const maxX = Math.max(ax, bx);
  const minY = Math.min(ay, by);
  const maxY = Math.max(ay, by);
  return obstacles.some(
    (r) =>
      maxX > r.x - pad &&
      minX < r.x + r.width + pad &&
      maxY > r.y - pad &&
      minY < r.y + r.height + pad,
  );
}

function bezierHitsAnyCard(
  x1: number,
  y1: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x2: number,
  y2: number,
  otherRects: readonly BoardCardRect[],
  from: BoardCardRect,
  to: BoardCardRect,
  pad: number,
): boolean {
  const steps = 40;
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const bx = u * u * u * x1 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x2;
    const by = u * u * u * y1 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y2;
    if (otherRects.length > 0 && pointHitsAnyRect(bx, by, otherRects, pad)) {
      return true;
    }
    if (pointInsideRectInterior(bx, by, from, 0.5) || pointInsideRectInterior(bx, by, to, 0.5)) {
      return true;
    }
  }
  return false;
}

function buildRoundedOrthoPath(
  points: readonly Readonly<{ x: number; y: number }>[],
  radius = 10,
): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${Math.round(points[0]!.x)} ${Math.round(points[0]!.y)}`;
  const cmds: string[] = [`M ${Math.round(points[0]!.x)} ${Math.round(points[0]!.y)}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 2 || len2 < 2) {
      cmds.push(`L ${Math.round(curr.x)} ${Math.round(curr.y)}`);
      continue;
    }
    const r = Math.min(radius, len1 * 0.45, len2 * 0.45);
    const pInX = curr.x - (dx1 / len1) * r;
    const pInY = curr.y - (dy1 / len1) * r;
    const pOutX = curr.x + (dx2 / len2) * r;
    const pOutY = curr.y + (dy2 / len2) * r;
    cmds.push(`L ${Math.round(pInX)} ${Math.round(pInY)}`);
    cmds.push(
      `Q ${Math.round(curr.x)} ${Math.round(curr.y)}, ${Math.round(pOutX)} ${Math.round(pOutY)}`,
    );
  }
  const last = points[points.length - 1]!;
  cmds.push(`L ${Math.round(last.x)} ${Math.round(last.y)}`);
  return cmds.join(' ');
}

function sameCardRect(a: BoardCardRect, b: BoardCardRect): boolean {
  return (
    Math.abs(a.x - b.x) < 1 &&
    Math.abs(a.y - b.y) < 1 &&
    Math.abs(a.width - b.width) < 1 &&
    Math.abs(a.height - b.height) < 1
  );
}

/**
 * 计算白板连线 SVG 路径与精确中点：
 * - 当终点卡片在起点左侧或与起点水平重叠时，向外（上方/下方）绕弧；
 * - 传入 `allRects` 时自动做障碍卡片检测：一旦默认三次贝塞尔会穿刺任何中间卡片，
 *   立即改道上下空白走廊（圆角正交通道），保证 0 条连线压过中间卡片文字。
 */
export function computeBoardCurvePath(
  from: BoardCardRect,
  to: BoardCardRect,
  slotIndex = 0,
  totalSlots = 1,
  allRects?: readonly BoardCardRect[],
): BoardCurveGeometry {
  const safeTotal = Math.max(1, totalSlots);
  const fraction = (slotIndex + 1) / (safeTotal + 1);
  const x1 = from.x + from.width;
  const y1 =
    from.y + Math.max(46, Math.min(from.height - 20, from.height * (0.42 + fraction * 0.42)));
  const x2 = to.x;
  const y2 = to.y + Math.max(32, Math.min(to.height - 24, 44 + ((slotIndex % 3) - 1) * 18));

  const horizontalGap = x2 - x1;
  const isLeftward = horizontalGap < 16;
  const isCrossRow = Math.abs(from.y - to.y) >= 120;
  const isSameRowHop = !isCrossRow && horizontalGap >= 220;

  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;

  if (!isCrossRow && !isLeftward && !isSameRowHop) {
    const dx = Math.max(10, horizontalGap * 0.44);
    c1x = x1 + dx;
    c1y = y1;
    c2x = x2 - dx;
    c2y = y2;
  } else if (isCrossRow && !isLeftward && horizontalGap < 220) {
    const dx = Math.max(16, horizontalGap * 0.44);
    c1x = x1 + dx;
    c1y = y1;
    c2x = x2 - dx;
    c2y = y2;
  } else if (isSameRowHop) {
    const laneOffset = 28 + (slotIndex % 3) * 14;
    const goAbove = Math.min(from.y, to.y) >= 136;
    const targetArcY = goAbove
      ? Math.min(from.y, to.y) - laneOffset
      : Math.max(from.y + from.height, to.y + to.height) + laneOffset;
    const cY = (targetArcY - 0.125 * (y1 + y2)) / 0.75;
    const extendX = Math.min(96, horizontalGap * 0.24);
    c1x = x1 + extendX;
    c1y = cY;
    c2x = x2 - extendX;
    c2y = cY;
  } else if (isCrossRow) {
    const upper = from.y < to.y ? from : to;
    const lower = from.y < to.y ? to : from;
    const upperBottom = upper.y + upper.height;
    const lowerTop = lower.y;
    const laneShift = ((slotIndex % 3) - 1) * 14;
    const targetCorridorY =
      lowerTop - upperBottom >= 24
        ? (upperBottom + lowerTop) / 2 + laneShift
        : Math.max(upperBottom, lower.y + lower.height) + 52 + (slotIndex % 3) * 18;
    const cY = (targetCorridorY - 0.125 * (y1 + y2)) / 0.75;
    const extendX = isLeftward
      ? Math.max(56, Math.min(115, Math.abs(horizontalGap) * 0.22 + 52))
      : Math.min(115, horizontalGap * 0.24);
    c1x = x1 + extendX;
    c1y = cY;
    c2x = x2 - extendX;
    c2y = cY;
  } else {
    const goBelow = from.y >= 300 || Math.min(from.y, to.y) < 136;
    const laneOffset = (goBelow ? 84 : 48) + (slotIndex % 3) * 20;
    const targetArcY = goBelow
      ? Math.max(from.y + from.height, to.y + to.height) + laneOffset
      : Math.min(from.y, to.y) - laneOffset;
    const cY = (targetArcY - 0.125 * (y1 + y2)) / 0.75;
    const extendX = Math.max(60, Math.min(120, Math.abs(horizontalGap) * 0.24 + 56));
    c1x = x1 + extendX;
    c1y = cY;
    c2x = x2 - extendX;
    c2y = cY;
  }

  // C-04 避障路由：若提供了画布上全部卡片矩形，检测贝塞尔是否穿刺任何中间卡片或起终点卡片内部；
  // 一旦穿刺，自动切换为圆角正交安全走廊路径，并在多档净空（最高 18px）下校验全部折线段，保证 0 条线压过任何卡片。
  if (allRects !== undefined && allRects.length >= 2) {
    const obstacles = allRects.filter((r) => !sameCardRect(r, from) && !sameCardRect(r, to));
    const allCards: readonly BoardCardRect[] = [from, to, ...obstacles];
    const bezierClearance = horizontalGap > 0 && horizontalGap < 44 ? 4 : 14;
    if (
      bezierHitsAnyCard(x1, y1, c1x, c1y, c2x, c2y, x2, y2, obstacles, from, to, bezierClearance)
    ) {
      const globalTopMost = allCards.reduce((m, r) => Math.min(m, r.y), Number.POSITIVE_INFINITY);
      const globalBottomMost = allCards.reduce((m, r) => Math.max(m, r.y + r.height), 0);
      const globalMaxRight = allCards.reduce((m, r) => Math.max(m, r.x + r.width), x1);
      const laneStagger = (slotIndex % 4) * 12;

      // 1) 为起点出口与终点入口计算绝不侵占邻卡的垂直通道 X 候选
      const rightBlockingAtY1 = obstacles.filter(
        (r) => r.x >= x1 - 1 && r.y - 18 <= y1 && r.y + r.height + 18 >= y1,
      );
      const nearestRightWall = rightBlockingAtY1.reduce(
        (m, r) => Math.min(m, r.x),
        Number.POSITIVE_INFINITY,
      );
      const exitCandidates: number[] = [];
      if (Number.isFinite(nearestRightWall)) {
        const gapW = nearestRightWall - x1;
        const safeMargin = Math.min(18, Math.max(4, gapW * 0.28));
        if (gapW > safeMargin * 2) {
          const usable = gapW - safeMargin * 2;
          const slotFrac = ((slotIndex % 3) + 1) / 4;
          exitCandidates.push(Math.round(x1 + safeMargin + usable * slotFrac));
        }
        exitCandidates.push(Math.round(x1 + Math.max(4, gapW / 2)));
      } else {
        exitCandidates.push(Math.round(x1 + 20 + (slotIndex % 3) * 8));
        exitCandidates.push(Math.round(globalMaxRight + 24 + (slotIndex % 3) * 10));
      }

      const leftBlockingAtY2 = obstacles.filter(
        (r) => r.x + r.width <= x2 + 1 && r.y - 18 <= y2 && r.y + r.height + 18 >= y2,
      );
      const nearestLeftWall = leftBlockingAtY2.reduce(
        (m, r) => Math.max(m, r.x + r.width),
        Number.NEGATIVE_INFINITY,
      );
      const entryCandidates: number[] = [];
      if (Number.isFinite(nearestLeftWall)) {
        const gapW = x2 - nearestLeftWall;
        const safeMargin = Math.min(18, Math.max(4, gapW * 0.28));
        if (gapW > safeMargin * 2) {
          const usable = gapW - safeMargin * 2;
          const slotFrac = ((slotIndex % 3) + 1) / 4;
          entryCandidates.push(Math.round(nearestLeftWall + safeMargin + usable * slotFrac));
        }
        entryCandidates.push(Math.round(nearestLeftWall + Math.max(4, gapW / 2)));
      } else if (x2 >= 40) {
        entryCandidates.push(Math.max(10, Math.round(x2 - 20 - (slotIndex % 2) * 6)));
        entryCandidates.push(Math.max(10, Math.round(x2 / 2)));
      } else {
        const midLeft = Math.max(6, Math.round(x2 / 2));
        entryCandidates.push(Math.max(6, Math.min(x2 - 6, midLeft + ((slotIndex % 3) - 1) * 2)));
        entryCandidates.push(midLeft);
      }

      // 2) 收集全部候选水平走廊 Y：全局行间缝隙、起终点局部缝隙、顶廊（导航栏下 >=108px）、底廊（100% 兜底）
      const candidateYs: number[] = [];
      const addGapLanes = (rects: readonly BoardCardRect[]): void => {
        if (rects.length < 2) return;
        const sorted = [...rects].sort((a, b) => a.y - b.y);
        let runningBottom = sorted[0]!.y + sorted[0]!.height;
        for (let i = 1; i < sorted.length; i += 1) {
          const nextTop = sorted[i]!.y;
          const bandH = nextTop - runningBottom;
          if (bandH >= 20) {
            const midBand = Math.round((runningBottom + nextTop) / 2);
            const inset = Math.min(18, Math.floor(bandH / 2) - 2);
            const staggered = Math.max(
              runningBottom + inset,
              Math.min(nextTop - inset, midBand + ((slotIndex % 3) - 1) * 10),
            );
            candidateYs.push(staggered);
            if (staggered !== midBand) {
              candidateYs.push(midBand);
            }
          }
          runningBottom = Math.max(runningBottom, sorted[i]!.y + sorted[i]!.height);
        }
      };

      addGapLanes(allCards);
      // 也加入 from 与 to 之间的自然间隙（若两卡无纵向重叠）
      const upperCard = from.y <= to.y ? from : to;
      const lowerCard = from.y <= to.y ? to : from;
      const directGap = lowerCard.y - (upperCard.y + upperCard.height);
      if (directGap >= 20) {
        const directMid = Math.round((upperCard.y + upperCard.height + lowerCard.y) / 2);
        const inset = Math.min(18, Math.floor(directGap / 2) - 2);
        candidateYs.push(
          Math.max(
            upperCard.y + upperCard.height + inset,
            Math.min(lowerCard.y - inset, directMid + ((slotIndex % 3) - 1) * 10),
          ),
        );
        candidateYs.push(directMid);
      }

      const aboveY = globalTopMost - 22 - (slotIndex % 3) * 10;
      if (aboveY >= 108) {
        candidateYs.push(aboveY);
      } else if (globalTopMost >= 126) {
        candidateYs.push(Math.max(108, globalTopMost - 18));
      }

      const belowY = globalBottomMost + 24 + laneStagger;
      candidateYs.push(belowY);

      const uniqueExitXs = [...new Set(exitCandidates)];
      const uniqueEntryXs = [...new Set(entryCandidates)];
      const uniqueYs = [...new Set(candidateYs)];

      const isOrthoRouteClear = (
        ex: number,
        cy: number,
        en: number,
        clearance: number,
      ): boolean => {
        const stubPad = Math.min(clearance, 2);
        const selfPad = Math.min(clearance, 1);
        // 段 1：(x1, y1) -> (ex, y1) 出口短柄：只允许紧贴 from 右边界，不得碰任何其他卡片或 to 内部
        if (segmentHitsAnyRect(x1 + 1, y1, ex, y1, obstacles, stubPad)) return false;
        if (segmentHitsAnyRect(x1 + 1, y1, ex, y1, [to], selfPad)) return false;
        // 段 5：(en, y2) -> (x2, y2) 入口短柄：只允许紧贴 to 左边界，不得碰任何其他卡片或 from 内部
        if (segmentHitsAnyRect(en, y2, x2 - 1, y2, obstacles, stubPad)) return false;
        if (segmentHitsAnyRect(en, y2, x2 - 1, y2, [from], selfPad)) return false;
        // 段 2：(ex, y1) -> (ex, cy) 出口垂线：对全部卡片做净空校验
        if (segmentHitsAnyRect(ex, y1, ex, cy, obstacles, clearance)) return false;
        if (segmentHitsAnyRect(ex, y1, ex, cy, [from, to], selfPad)) return false;
        // 段 3：(ex, cy) -> (en, cy) 水平主走廊：对全部卡片做净空校验
        if (segmentHitsAnyRect(ex, cy, en, cy, allCards, clearance)) return false;
        // 段 4：(en, cy) -> (en, y2) 入口垂线：对全部卡片做净空校验
        if (segmentHitsAnyRect(en, cy, en, y2, obstacles, clearance)) return false;
        if (segmentHitsAnyRect(en, cy, en, y2, [from, to], selfPad)) return false;
        return true;
      };

      let bestRoute:
        { readonly exitX: number; readonly entryX: number; readonly chosenY: number } | undefined;
      for (const clearance of [18, 12, 8, 4, 1]) {
        let bestCost = Number.POSITIVE_INFINITY;
        for (const ex of uniqueExitXs) {
          for (const en of uniqueEntryXs) {
            for (const cy of uniqueYs) {
              if (!isOrthoRouteClear(ex, cy, en, clearance)) continue;
              const travel =
                Math.abs(ex - x1) +
                Math.abs(cy - y1) +
                Math.abs(en - ex) +
                Math.abs(y2 - cy) +
                Math.abs(x2 - en);
              if (travel < bestCost) {
                bestCost = travel;
                bestRoute = { exitX: ex, entryX: en, chosenY: cy };
              }
            }
          }
        }
        if (bestRoute !== undefined) break;
      }

      if (bestRoute !== undefined) {
        const { exitX, entryX, chosenY } = bestRoute;
        const routePoints = [
          { x: x1, y: y1 },
          { x: exitX, y: y1 },
          { x: exitX, y: chosenY },
          { x: entryX, y: chosenY },
          { x: entryX, y: y2 },
          { x: x2, y: y2 },
        ];
        const maxStubRadius = Math.min(
          8,
          Math.abs(exitX - x1) * 0.45,
          Math.abs(x2 - entryX) * 0.45,
        );
        return {
          path: buildRoundedOrthoPath(routePoints, Math.max(3, maxStubRadius)),
          x1,
          y1,
          x2,
          y2,
          midX: (exitX + entryX) / 2,
          midY: chosenY,
          isLeftward,
        };
      }

      // 极端多层交错兜底：外绕安全侧廊（左边缘或最右侧外部），保证绝不穿刺任何卡片
      const fallbackExitX = uniqueExitXs[0] ?? x1 + 16;
      const fallbackEntryX = uniqueEntryXs[0] ?? Math.max(8, x2 - 16);
      const outerRightX = globalMaxRight + 24 + (slotIndex % 3) * 10;
      const fromBelowY = from.y + from.height + 20;
      const toAboveY = to.y - 20;
      const multiRoute = [
        { x: x1, y: y1 },
        { x: fallbackExitX, y: y1 },
        { x: fallbackExitX, y: fromBelowY },
        { x: outerRightX, y: fromBelowY },
        { x: outerRightX, y: belowY },
        { x: fallbackEntryX, y: belowY },
        { x: fallbackEntryX, y: Math.min(belowY, toAboveY) },
        { x: fallbackEntryX, y: y2 },
        { x: x2, y: y2 },
      ];
      return {
        path: buildRoundedOrthoPath(multiRoute, 6),
        x1,
        y1,
        x2,
        y2,
        midX: (outerRightX + fallbackEntryX) / 2,
        midY: belowY,
        isLeftward,
      };
    }
  }

  // 三次贝塞尔 B(0.5) = 0.125*P0 + 0.375*P1 + 0.375*P2 + 0.125*P3
  const midX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
  const midY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;

  return {
    path: `M ${Math.round(x1)} ${Math.round(y1)} C ${Math.round(c1x)} ${Math.round(c1y)}, ${Math.round(c2x)} ${Math.round(c2y)}, ${Math.round(x2)} ${Math.round(y2)}`,
    x1,
    y1,
    x2,
    y2,
    midX,
    midY,
    isLeftward,
  };
}

export function computeBoardCanvasBounds(
  positions: Readonly<Record<string, BoardNodePosition>>,
  cardSizes: Readonly<Record<string, { readonly width: number; readonly height: number }>> = {},
  minWidth = 1040,
  minHeight = 620,
): { readonly width: number; readonly height: number } {
  let maxX = minWidth;
  let maxY = minHeight;
  for (const [id, pos] of Object.entries(positions)) {
    const size = cardSizes[id];
    const w = size?.width ?? 244;
    const h = size?.height ?? 184;
    maxX = Math.max(maxX, pos.x + w + 140);
    maxY = Math.max(maxY, pos.y + h + 140);
  }
  return { width: Math.ceil(maxX), height: Math.ceil(maxY) };
}

export interface BoardSourceSlotSpec {
  readonly blockInstanceId?: string;
  readonly linkOrigin?: 'blockLink' | 'links';
  readonly slotName?: string;
  readonly entryIndex?: number;
}

export type FrontmatterLinkMutationResult =
  | { readonly ok: true; readonly layout: Record<string, unknown> }
  | {
      readonly ok: false;
      readonly reason: 'self-link' | 'no-layout' | 'non-page-occupied' | 'no-available-slot';
    };

/**
 * 把起点页面 frontmatter 的指定槽位（或空余链接槽位）指向目标页面；
 * 绝不静默覆写既有的非页面目标（work / external / block-anchor）。
 */
export function linkPageFrontmatterTarget(
  frontmatter: Readonly<Record<string, unknown>>,
  fromPageId: string,
  targetPageId: string,
  targetTitle: string,
  locale: string,
  sourceSlot?: BoardSourceSlotSpec,
): FrontmatterLinkMutationResult {
  if (fromPageId === targetPageId) {
    return { ok: false, reason: 'self-link' };
  }
  const rawLayout = frontmatter['layout'];
  if (!isRecord(rawLayout) || !Array.isArray(rawLayout['blocks'])) {
    return { ok: false, reason: 'no-layout' };
  }

  const nextBlocks = structuredClone(rawLayout['blocks']) as Record<string, unknown>[];

  const isPageTarget = (target: unknown): boolean => isRecord(target) && target['type'] === 'page';

  // 1) 若明确选中了某一槽位圆点
  if (sourceSlot?.blockInstanceId !== undefined) {
    const block = nextBlocks.find((b) => b['instanceId'] === sourceSlot.blockInstanceId);
    if (block !== undefined) {
      if (sourceSlot.linkOrigin === 'blockLink') {
        const cur = block['blockLink'];
        if (cur !== undefined && !isPageTarget(cur)) {
          return { ok: false, reason: 'non-page-occupied' };
        }
        block['clickAction'] = 'link';
        block['blockLink'] = { type: 'page', pageId: targetPageId };
        return { ok: true, layout: { ...rawLayout, blocks: nextBlocks } };
      }
      if (
        sourceSlot.linkOrigin === 'links' &&
        sourceSlot.slotName !== undefined &&
        isRecord(block['bindings'])
      ) {
        const slot = block['bindings'][sourceSlot.slotName];
        if (isRecord(slot) && slot['type'] === 'links' && Array.isArray(slot['entries'])) {
          const entries = slot['entries'] as Record<string, unknown>[];
          const idx = sourceSlot.entryIndex;
          if (idx !== undefined && idx >= 0 && idx < entries.length) {
            const existing = entries[idx]!;
            if (existing['target'] !== undefined && !isPageTarget(existing['target'])) {
              return { ok: false, reason: 'non-page-occupied' };
            }
            existing['target'] = { type: 'page', pageId: targetPageId };
            return { ok: true, layout: { ...rawLayout, blocks: nextBlocks } };
          }
          entries.push({
            label: { [locale]: targetTitle },
            target: { type: 'page', pageId: targetPageId },
            role: 'primary',
          });
          return { ok: true, layout: { ...rawLayout, blocks: nextBlocks } };
        }
      }
    }
  }

  // 2) 未指定具体槽位或兜底：优先往第一个带 `links` 槽位的非系统板块追加（若尚无指向同一页面）
  for (const block of nextBlocks) {
    if (block['source'] === 'system') continue;
    const bindings = block['bindings'];
    if (!isRecord(bindings)) continue;
    for (const slot of Object.values(bindings)) {
      if (isRecord(slot) && slot['type'] === 'links' && Array.isArray(slot['entries'])) {
        const entries = slot['entries'] as Record<string, unknown>[];
        const dup = entries.some(
          (entry) =>
            isRecord(entry['target']) &&
            entry['target']['type'] === 'page' &&
            entry['target']['pageId'] === targetPageId,
        );
        if (!dup) {
          entries.push({
            label: { [locale]: targetTitle },
            target: { type: 'page', pageId: targetPageId },
            role: 'primary',
          });
        }
        return { ok: true, layout: { ...rawLayout, blocks: nextBlocks } };
      }
    }
  }

  // 3) 其次找一个未占用的非系统 blockLink 槽位（不覆写既有非页面 / 他页跳转）
  let hadOccupiedNonPage = false;
  for (const block of nextBlocks) {
    if (block['source'] === 'system') continue;
    const existing = block['blockLink'];
    if (existing === undefined) {
      block['clickAction'] = 'link';
      block['blockLink'] = { type: 'page', pageId: targetPageId };
      return { ok: true, layout: { ...rawLayout, blocks: nextBlocks } };
    }
    if (!isPageTarget(existing)) {
      hadOccupiedNonPage = true;
    }
  }

  return { ok: false, reason: hadOccupiedNonPage ? 'non-page-occupied' : 'no-available-slot' };
}

/** 从页面 frontmatter 精确摘除一条已知出口跳转（供白板连线中点 `×` 取消跳转）。 */
export function unlinkPageFrontmatterTarget(
  frontmatter: Readonly<Record<string, unknown>>,
  link: PageOutgoingLink,
): { readonly ok: true; readonly layout: Record<string, unknown> } | { readonly ok: false } {
  const rawLayout = frontmatter['layout'];
  if (!isRecord(rawLayout) || !Array.isArray(rawLayout['blocks'])) {
    return { ok: false };
  }
  const nextBlocks = structuredClone(rawLayout['blocks']) as Record<string, unknown>[];
  const block =
    link.blockInstanceId !== undefined
      ? nextBlocks.find((b) => b['instanceId'] === link.blockInstanceId)
      : nextBlocks.find((b) => {
          if (link.linkOrigin === 'blockLink') {
            return isRecord(b['blockLink']) && b['blockLink']['pageId'] === link.targetId;
          }
          return false;
        });

  if (block === undefined) {
    return { ok: false };
  }

  if (link.linkOrigin === 'blockLink') {
    delete block['blockLink'];
    if (block['clickAction'] === 'link') {
      delete block['clickAction'];
    }
    return { ok: true, layout: { ...rawLayout, blocks: nextBlocks } };
  }

  if (link.linkOrigin === 'links' && link.slotName !== undefined && isRecord(block['bindings'])) {
    const slot = block['bindings'][link.slotName];
    if (isRecord(slot) && slot['type'] === 'links' && Array.isArray(slot['entries'])) {
      const entries = slot['entries'] as Record<string, unknown>[];
      const idx =
        link.entryIndex !== undefined && link.entryIndex >= 0 && link.entryIndex < entries.length
          ? link.entryIndex
          : entries.findIndex(
              (entry) => isRecord(entry['target']) && entry['target']['pageId'] === link.targetId,
            );
      if (idx >= 0) {
        entries.splice(idx, 1);
        return { ok: true, layout: { ...rawLayout, blocks: nextBlocks } };
      }
    }
  }

  return { ok: false };
}

const BOARD_LAYOUT_PREFIX = 'psb.board.layout.v1.';

export function readBoardPositions(
  siteKey: string,
): Readonly<Record<string, BoardNodePosition>> | null {
  try {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return null;
    }
    const raw = window.localStorage.getItem(BOARD_LAYOUT_PREFIX + siteKey);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return null;
    const out: Record<string, BoardNodePosition> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (
        isRecord(v) &&
        typeof v['x'] === 'number' &&
        typeof v['y'] === 'number' &&
        Number.isFinite(v['x']) &&
        Number.isFinite(v['y'])
      ) {
        out[k] = { x: Math.max(12, Math.round(v['x'])), y: Math.max(12, Math.round(v['y'])) };
      }
    }
    return out;
  } catch {
    return null;
  }
}

export interface BoardDropHitElement {
  readonly closest?: (selector: string) => {
    readonly getAttribute: (name: string) => string | null;
  } | null;
}

export interface BoardDropDocumentLike {
  readonly elementsFromPoint?: (x: number, y: number) => readonly BoardDropHitElement[];
  readonly elementFromPoint?: (x: number, y: number) => BoardDropHitElement | null;
}

/**
 * 解析白板拖拽连线释放时的目标卡片 ID：
 * 起点 `.anchor-dot` 调用 `setPointerCapture` 后，浏览器会把 `pointerup` 的 `event.target`
 * 重定向回起点圆点自身，因此必须优先使用 `elementsFromPoint` / `elementFromPoint` 做坐标命中，
 * 仅在坐标命中无结果或环境未提供几何命中 API 时回退到 `event.target.closest('[data-board-card-id]')`。
 */
export function resolveBoardDropTargetCardId(input: {
  readonly clientX: number;
  readonly clientY: number;
  readonly rawTarget: BoardDropHitElement | null;
  readonly doc: BoardDropDocumentLike | null | undefined;
}): string | null {
  if (
    input.doc !== null &&
    input.doc !== undefined &&
    Number.isFinite(input.clientX) &&
    Number.isFinite(input.clientY)
  ) {
    if (typeof input.doc.elementsFromPoint === 'function') {
      const stack = input.doc.elementsFromPoint(input.clientX, input.clientY);
      for (const el of stack) {
        const id = el.closest?.('[data-board-card-id]')?.getAttribute('data-board-card-id');
        if (id) return id;
      }
    } else if (typeof input.doc.elementFromPoint === 'function') {
      const hit = input.doc.elementFromPoint(input.clientX, input.clientY);
      const id = hit?.closest?.('[data-board-card-id]')?.getAttribute('data-board-card-id');
      if (id) return id;
    }
  }
  const fallbackId = input.rawTarget
    ?.closest?.('[data-board-card-id]')
    ?.getAttribute('data-board-card-id');
  return fallbackId ?? null;
}

export function writeBoardPositions(
  siteKey: string,
  positions: Readonly<Record<string, BoardNodePosition>>,
): void {
  try {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }
    window.localStorage.setItem(BOARD_LAYOUT_PREFIX + siteKey, JSON.stringify(positions));
  } catch {
    // 隐私模式或超配额静默忽略，仅本地布局偏好
  }
}

export function clearBoardPositions(siteKey: string): void {
  try {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }
    window.localStorage.removeItem(BOARD_LAYOUT_PREFIX + siteKey);
  } catch {
    // 忽略
  }
}

export function filterBoardOutgoingEdges(
  fromPageId: string,
  outgoing: readonly PageOutgoingLink[],
  boardCards: readonly PageSummaryView[],
): readonly PageOutgoingLink[] {
  return outgoing.filter(
    (link) =>
      (link.targetType === 'page' || link.targetType === 'block-anchor') &&
      link.targetId !== undefined &&
      link.targetId !== fromPageId &&
      boardCards.some((card) => card.id === link.targetId),
  );
}
