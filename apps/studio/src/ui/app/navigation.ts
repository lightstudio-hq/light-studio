/**
 * 侧栏导航分组（阶段 4 U1）：3 组 7 项（工作台 2 + 内容 2 + 底部功能区 3）。
 *
 * 顺序严格对应 v2 原型：
 * 概览、页面 | 照片与作品、合集管理 | 底部：导入照片、发布、设置。
 */
import type { NavIconName } from '@psb/ui-kit';

import type { RouteId } from './router.js';

export type NavGroupId = 'workspace' | 'content' | 'site';

export interface NavItem {
  readonly id: RouteId;
  readonly icon: NavIconName;
  readonly emphasis?: 'publish';
}

export interface NavGroup {
  readonly id: NavGroupId;
  readonly footer?: boolean;
  readonly items: readonly NavItem[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'workspace',
    items: [
      { id: 'project', icon: 'project' },
      { id: 'pages', icon: 'pages' },
      { id: 'templates', icon: 'templates' },
      { id: 'ai', icon: 'ai' },
      { id: 'prototypes', icon: 'prototypes' },
    ],
  },
  {
    id: 'content',
    items: [
      { id: 'media', icon: 'media' },
      { id: 'collections', icon: 'collections' },
    ],
  },
  {
    id: 'site',
    footer: true,
    items: [
      { id: 'import', icon: 'import' },
      { id: 'preview', icon: 'publish', emphasis: 'publish' },
      { id: 'settings', icon: 'settings' },
    ],
  },
];

/** 抽屉与触发按钮共用同一个 id（`aria-controls`）。 */
export const DIAGNOSTICS_DRAWER_ID = 'psb-diagnostics-drawer';

/** 抽屉按路由记默认开合：与原型对齐，默认全部收起，只按需由顶栏按钮展开；手动开合在本会话内保留。 */
export const DEFAULT_DRAWER_OPEN: Readonly<Record<RouteId, boolean>> = {
  project: false,
  pages: false,
  templates: false,
  ai: false,
  prototypes: false,
  media: false,
  collections: false,
  import: false,
  preview: false,
  settings: false,
};

/** <1366 的覆盖式抽屉带遮罩，自动展开会挡住刚进入的页面，所以默认全收起。 */
export const DEFAULT_DRAWER_CLOSED: Readonly<Record<RouteId, boolean>> = {
  project: false,
  pages: false,
  templates: false,
  ai: false,
  prototypes: false,
  media: false,
  collections: false,
  import: false,
  preview: false,
  settings: false,
};
