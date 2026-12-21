/**
 * NavIcon——侧栏导航的 16px 线性图标（基于 `lucide-react`，ADR-0120 / D-321）。
 *
 * 全部入口共享统一 `24×24` 视框与 `1.75` 描边粗细，颜色跟随 `currentColor`；
 * 严格区分语义：`import` 向下进托盘、`publish` 发出上线、`preview` 眼睛、`ai` 星芒、
 * `works` 与 `media` 视觉区隔。
 */
import {
  Code2,
  Compass,
  Download,
  Eye,
  FileText,
  FolderOpen,
  GalleryHorizontalEnd,
  Images,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Send,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import type { ReactElement } from 'react';

import { DEFAULT_ICON_STROKE_WIDTH } from './icons.js';

export type NavIconName =
  | 'project'
  | 'works'
  | 'media'
  | 'collections'
  | 'import'
  | 'library'
  | 'pages'
  | 'templates'
  | 'navigation'
  | 'settings'
  | 'preview'
  | 'publish'
  | 'ai'
  | 'prototypes';

const NAV_ICONS: Readonly<Record<NavIconName, LucideIcon>> = {
  project: LayoutGrid,
  works: GalleryHorizontalEnd,
  media: Images,
  collections: Layers,
  import: Download,
  library: FolderOpen,
  pages: FileText,
  templates: LayoutTemplate,
  navigation: Compass,
  settings: SlidersHorizontal,
  preview: Eye,
  publish: Send,
  ai: Sparkles,
  prototypes: Code2,
};

export interface NavIconProps {
  readonly name: NavIconName;
}

export function NavIcon(props: NavIconProps): ReactElement {
  const Icon = NAV_ICONS[props.name];
  return (
    <Icon
      aria-hidden="true"
      className="psb-nav-icon"
      data-icon={props.name}
      data-psb="nav-icon"
      focusable="false"
      strokeWidth={DEFAULT_ICON_STROKE_WIDTH}
    />
  );
}
