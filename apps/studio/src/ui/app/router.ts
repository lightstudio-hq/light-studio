/**
 * 手写 hash 路由（阶段 4 U1：7 个主入口 + 向后兼容旧 `#/works` / `#/library` / `#/navigation`）。
 *
 * 为什么不引 react-router：依赖白名单（toolchain.md §4.2）没有它，平铺入口
 * 也用不上嵌套路由与 loader；hash 路由零依赖，Vite dev、静态 dist 与 Electron 壳
 * 下行为一致。
 *
 * 规范地址：
 * - `#/project` → 项目概览
 * - `#/pages` → 页面编辑视图；`#/pages?view=board` → 动线白板（NavigationPage）
 * - `#/pages/<id>` → 页面编辑器
 * - `#/media`（与 `?tab=all|works|library`）→ 照片与作品宿主页
 * - `#/works/<id>` → 单图/组照编辑器
 * - `#/collections` / `#/import` / `#/preview` / `#/settings` → 对应主视图
 *
 * 旧地址兼容（只读映射，不抹掉已有业务页内链）：
 * - `#/works` → `media`（`mediaTab: 'works'`）
 * - `#/library` → `media`（`mediaTab: 'library'`）
 * - `#/navigation` → `pages`（`pageView: 'board'`）
 */
export type RouteId =
  | 'project'
  | 'pages'
  | 'templates'
  | 'ai'
  | 'prototypes'
  | 'media'
  | 'collections'
  | 'import'
  | 'preview'
  | 'settings';

/** 旧入口保留只读别名，供未重构业务页与测试使用，解析时自动收拢到 7 个主入口。 */
export type LegacyRouteAlias = 'works' | 'library' | 'navigation';

export type MediaTab = 'all' | 'single' | 'series' | 'raw' | 'works' | 'library';

export type PageView = 'edit' | 'board';

/** 导航顺序（左侧导航栏按此渲染，active 高亮用同一份）。 */
export const ROUTE_ORDER: readonly RouteId[] = [
  'project',
  'pages',
  'templates',
  'ai',
  'prototypes',
  'media',
  'collections',
  'import',
  'preview',
  'settings',
];

export type TemplateLibraryTab = 'sites' | 'pages' | 'blocks' | 'custom';

/** 应用路由：七个主入口之一；media / pages 可带实体 id 与子视图状态。 */
export interface AppRoute {
  readonly page: RouteId;
  /** 仅 `#/works/<id>` 时非空；列表入口与其它入口恒为 null。 */
  readonly workId: string | null;
  /** 仅 `#/pages/<id>` 时非空（页面编辑器）；其它入口恒为 null。 */
  readonly pageId: string | null;
  /** 仅 `#/media` / `#/works` / `#/library` 时指示当前视图页签。 */
  readonly mediaTab?: MediaTab;
  /** 仅 `#/pages` / `#/navigation` 时指示编辑视图或动线白板。 */
  readonly pageView?: PageView;
  /** 仅 `#/templates` 时指示当前页签。 */
  readonly templateTab?: TemplateLibraryTab;
}

export const BEFORE_ROUTE_CHANGE = 'psb:before-route-change';

const HASH_PREFIX = '#/';

export function routeToHash(route: RouteId | LegacyRouteAlias): string {
  return `${HASH_PREFIX}${route}`;
}

/** 照片与作品宿主页地址（默认 `#/media`，或带 `?tab=single|series|raw|works|library`）。 */
export function mediaRouteHash(tab: MediaTab = 'all'): string {
  return tab === 'all' ? `${HASH_PREFIX}media` : `${HASH_PREFIX}media?tab=${tab}`;
}

/** 页面模块「动线白板」视图地址。 */
export function pagesBoardHash(): string {
  return `${HASH_PREFIX}pages?view=board`;
}

/** 模板库入口地址；无参返回 `#/templates`，传参时附带 `?tab=<tab>`。 */
export function templateLibraryHash(tab?: TemplateLibraryTab): string {
  return tab === undefined ? `${HASH_PREFIX}templates` : `${HASH_PREFIX}templates?tab=${tab}`;
}

/** 作品编辑页的链接地址（WorksPage 行内链接与编辑页返回链接共用）。 */
export function workEditorHash(workId: string): string {
  return `${HASH_PREFIX}works/${workId}`;
}

/** 页面编辑页的链接地址（PagesPage 行内链接与编辑页返回链接共用）。 */
export function pageEditorHash(pageId: string): string {
  return `${HASH_PREFIX}pages/${pageId}`;
}

/**
 * 新建向导跳转目标：页面搭建器 + `?focus=title`——编辑器装载后
 * 把焦点落进标题输入框。
 */
export function pageCreateTargetHash(pageId: string): string {
  return `${pageEditorHash(pageId)}?focus=title`;
}

function parseMediaTab(value: string | null): MediaTab {
  if (
    value === 'single' ||
    value === 'series' ||
    value === 'raw' ||
    value === 'works' ||
    value === 'library'
  ) {
    return value;
  }
  return 'all';
}

export function parseHashRoute(hash: string): AppRoute {
  const raw = hash.startsWith(HASH_PREFIX) ? hash.slice(HASH_PREFIX.length) : hash;
  const clean = raw.split('#', 1)[0] ?? '';
  const qIndex = clean.indexOf('?');
  const path = qIndex >= 0 ? clean.slice(0, qIndex) : clean;
  const query = new URLSearchParams(qIndex >= 0 ? clean.slice(qIndex + 1) : '');
  const segments = path.split('/').filter((segment) => segment.length > 0);

  if (segments.length === 2 && segments[0] === 'works') {
    return {
      page: 'media',
      workId: segments[1] ?? null,
      pageId: null,
      mediaTab: 'works',
    };
  }
  if (segments.length === 2 && segments[0] === 'pages') {
    return {
      page: 'pages',
      workId: null,
      pageId: segments[1] ?? null,
      pageView: 'edit',
    };
  }

  const single = segments.length === 1 ? segments[0] : undefined;
  if (single === 'works') {
    return { page: 'media', workId: null, pageId: null, mediaTab: 'works' };
  }
  if (single === 'library') {
    return { page: 'media', workId: null, pageId: null, mediaTab: 'library' };
  }
  if (single === 'media') {
    return {
      page: 'media',
      workId: null,
      pageId: null,
      mediaTab: parseMediaTab(query.get('tab')),
    };
  }
  if (single === 'navigation') {
    return { page: 'pages', workId: null, pageId: null, pageView: 'board' };
  }
  if (single === 'pages') {
    return {
      page: 'pages',
      workId: null,
      pageId: null,
      pageView: query.get('view') === 'board' ? 'board' : 'edit',
    };
  }
  if (single === 'templates') {
    const rawTab = query.get('tab');
    const templateTab: TemplateLibraryTab =
      rawTab === 'sites' || rawTab === 'pages' || rawTab === 'blocks' || rawTab === 'custom'
        ? rawTab
        : 'blocks';
    return {
      page: 'templates',
      workId: null,
      pageId: null,
      templateTab,
    };
  }

  const page =
    single !== undefined && (ROUTE_ORDER as readonly string[]).includes(single)
      ? (single as RouteId)
      : 'project';
  return { page, workId: null, pageId: null };
}

/** 页面级的解析（导航高亮等只关心入口、不关心 id 的地方）。 */
export function parseHash(hash: string): RouteId {
  return parseHashRoute(hash).page;
}

/** 读取当前路由；Node/SSR 环境（单测）没有 window，回默认入口。 */
export function readCurrentRoute(): AppRoute {
  return typeof window === 'undefined'
    ? { page: 'project', workId: null, pageId: null }
    : parseHashRoute(window.location.hash);
}
