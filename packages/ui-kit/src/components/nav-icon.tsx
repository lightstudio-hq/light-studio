/* eslint-disable @typescript-eslint/no-unsafe-assignment -- @phosphor-icons/react@2.1.10 dist/ssr/*.d.ts imports '../lib/types' without '.js' under nodenext; NAV_ICONS is strictly typed via Record<NavIconName, PhosphorIcon>. */
/**
 * NavIcon——侧栏导航图标（基于 `@phosphor-icons/react/dist/ssr/*`，ADR-0123 / D-325）。
 *
 * 未激活态渲染 `regular`（等效 `1.5px@24px`），激活态切换为手绘实心 `fill`，
 * 在暗房无彩度低干扰界面中给出清晰焦点，不干扰摄影师判断色温。
 */
import type { Icon as PhosphorIcon } from '@phosphor-icons/react/dist/lib/types';
import { BooksIcon } from '@phosphor-icons/react/dist/ssr/Books';
import { EyeIcon } from '@phosphor-icons/react/dist/ssr/Eye';
import { FileTextIcon } from '@phosphor-icons/react/dist/ssr/FileText';
import { FlaskIcon } from '@phosphor-icons/react/dist/ssr/Flask';
import { FolderOpenIcon } from '@phosphor-icons/react/dist/ssr/FolderOpen';
import { FrameCornersIcon } from '@phosphor-icons/react/dist/ssr/FrameCorners';
import { GearSixIcon } from '@phosphor-icons/react/dist/ssr/GearSix';
import { GraphIcon } from '@phosphor-icons/react/dist/ssr/Graph';
import { ImagesSquareIcon } from '@phosphor-icons/react/dist/ssr/ImagesSquare';
import { LayoutIcon } from '@phosphor-icons/react/dist/ssr/Layout';
import { RocketLaunchIcon } from '@phosphor-icons/react/dist/ssr/RocketLaunch';
import { SparkleIcon } from '@phosphor-icons/react/dist/ssr/Sparkle';
import { SquaresFourIcon } from '@phosphor-icons/react/dist/ssr/SquaresFour';
import { UploadSimpleIcon } from '@phosphor-icons/react/dist/ssr/UploadSimple';
import type { ReactElement } from 'react';

import { normalizeEvenIconSize } from './icons.js';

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

const NAV_ICONS: Readonly<Record<NavIconName, PhosphorIcon>> = {
  project: SquaresFourIcon,
  works: FrameCornersIcon,
  media: ImagesSquareIcon,
  collections: BooksIcon,
  import: UploadSimpleIcon,
  library: FolderOpenIcon,
  pages: FileTextIcon,
  templates: LayoutIcon,
  navigation: GraphIcon,
  settings: GearSixIcon,
  preview: EyeIcon,
  publish: RocketLaunchIcon,
  ai: SparkleIcon,
  prototypes: FlaskIcon,
};

export interface NavIconProps {
  readonly name: NavIconName;
  readonly active?: boolean;
  readonly size?: number;
}

export function NavIcon(props: NavIconProps): ReactElement {
  const Icon = NAV_ICONS[props.name];
  const active = props.active === true;
  return (
    <Icon
      aria-hidden="true"
      className="psb-nav-icon"
      data-active={active ? 'true' : 'false'}
      data-icon={props.name}
      data-psb="nav-icon"
      focusable="false"
      size={normalizeEvenIconSize(props.size ?? 16)}
      weight={active ? 'fill' : 'regular'}
    />
  );
}
