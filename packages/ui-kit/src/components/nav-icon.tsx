/**
 * NavIcon——侧栏导航的 16px 线性图标。
 *
 * 不引图标库（任务书 S0）：九个入口各一条 24×24 视框的描边路径，颜色跟随
 * `currentColor`；图标只做装饰，`aria-hidden`，可访问名来自链接文字。
 */
import type { ReactElement, ReactNode } from 'react';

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
  | 'ai'
  | 'prototypes';

const PATHS: Readonly<Record<NavIconName, ReactNode>> = {
  project: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" />
      <rect x="13.5" y="3.5" width="7" height="7" />
      <rect x="3.5" y="13.5" width="7" height="7" />
      <rect x="13.5" y="13.5" width="7" height="7" />
    </>
  ),
  works: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m4 17 5-5 4 4 3-3 4 4" />
    </>
  ),
  media: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m4 17 5-5 4 4 3-3 4 4" />
    </>
  ),
  collections: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 12 9 5 9-5" />
      <path d="m3 16 9 5 9-5" />
    </>
  ),
  import: (
    <>
      <path d="M12 3v11" />
      <path d="m7.5 10 4.5 4.5L16.5 10" />
      <path d="M4 15v4.5h16V15" />
    </>
  ),
  library: (
    <>
      <path d="M3.5 6.5h6l2 2h9v10h-17z" />
      <path d="M3.5 6.5v-2h6l2 2" />
    </>
  ),
  pages: (
    <>
      <path d="M6 3.5h8l4 4v13H6z" />
      <path d="M14 3.5v4h4" />
      <path d="M9 12h6M9 15.5h6" />
    </>
  ),
  templates: (
    <>
      <rect x="3.5" y="4" width="7.5" height="9" rx="1" />
      <rect x="13" y="4" width="7.5" height="5.5" rx="1" />
      <rect x="13" y="11.5" width="7.5" height="8.5" rx="1" />
      <rect x="3.5" y="15" width="7.5" height="5" rx="1" />
    </>
  ),
  navigation: (
    <>
      <path d="M4 6.5h10M18 6.5h2" />
      <path d="M4 12h2M10 12h10" />
      <path d="M4 17.5h10M18 17.5h2" />
      <circle cx="16" cy="6.5" r="1.6" />
      <circle cx="8" cy="12" r="1.6" />
      <circle cx="16" cy="17.5" r="1.6" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h4M12 7h8" />
      <circle cx="10" cy="7" r="2" />
      <path d="M4 17h8M16 17h4" />
      <circle cx="14" cy="17" r="2" />
    </>
  ),
  preview: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  ai: (
    <>
      <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
      <path d="M18.5 15.5 19.3 17.7 21.5 18.5 19.3 19.3 18.5 21.5 17.7 19.3 15.5 18.5 17.7 17.7 18.5 15.5Z" />
    </>
  ),
  prototypes: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5M12.5 8.5l-1 7" />
    </>
  ),
};

export interface NavIconProps {
  readonly name: NavIconName;
}

export function NavIcon(props: NavIconProps): ReactElement {
  return (
    <svg
      className="psb-nav-icon"
      data-icon={props.name}
      data-psb="nav-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[props.name]}
    </svg>
  );
}
