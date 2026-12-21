/**
 * AppShell——工作台外壳：可选 40px 一体化顶栏 + 192px 侧栏 + 独立滚动主区 + 可选诊断抽屉。
 *
 * 列宽与行高全部走 `workbench-theme.css` 与 `styles/layout.css` 的布局角色；
 * 抽屉在 >=1366px 推挤主区、<1366px 覆盖（CSS 断点），组件只负责开合语义。
 */
import type { MouseEvent, ReactElement, ReactNode } from 'react';

import { Drawer } from './drawer.js';

const NOOP = (): void => undefined;

/**
 * 跳过导航只移动焦点，不改地址：工作室的路由就是 hash，直接跟随
 * `#psb-main-content` 会被 `parseHashRoute` 当成未知路由打回项目总览。
 */
function focusMain(event: MouseEvent<HTMLAnchorElement>): void {
  event.preventDefault();
  document.getElementById('psb-main-content')?.focus();
}

export interface AppShellProps {
  /** 40px 顶栏内容（一体化无框桌面壳与浏览器工作台共用）；不传保持无顶栏旧布局。 */
  readonly topbar?: ReactNode;
  /** 是否处于桌面无框外壳环境（Windows 右侧避让窗口按钮，macOS 左侧避让交通灯）。 */
  readonly desktopShell?: boolean;
  /** 桌面壳平台标识（如 `'win32' | 'darwin' | 'linux'`）。 */
  readonly desktopPlatform?: string | undefined;
  /** 可选收窄侧栏为图标轨（向后兼容，默认 false）。 */
  readonly sidebarCollapsed?: boolean;
  /** 编辑器全屏模式：彻底隐藏主侧栏，画布工作区铺满全宽（原型 `data-editor="true"`）。 */
  readonly editorMode?: boolean;
  /** 主区零内边距贴合铺满（让内部双栏/全高容器直接贴合 10px 圆角外壳）。 */
  readonly flush?: boolean;
  /** 诊断抽屉永远以浮层覆盖展示，不挤压主工作区宽度。 */
  readonly overlayDrawer?: boolean;
  readonly brand?: ReactNode;
  readonly nav: ReactNode;
  readonly status?: ReactNode;
  readonly main: ReactNode;
  /** 跳过导航链接的文案；缺省中文，页面按当前语言传入。 */
  readonly skipLabel?: string;
  /** 抽屉内容；不传则不渲染抽屉。 */
  readonly aside?: ReactNode;
  readonly drawerOpen?: boolean;
  readonly drawerTitle?: string;
  readonly drawerCloseLabel?: string;
  readonly drawerId?: string;
  readonly onDrawerClose?: () => void;
}

export function AppShell(props: AppShellProps): ReactElement {
  const {
    aside,
    brand,
    desktopPlatform,
    desktopShell = false,
    drawerOpen = false,
    editorMode = false,
    flush = false,
    overlayDrawer = false,
    sidebarCollapsed = false,
    topbar,
  } = props;
  return (
    <div
      className="psb-app-shell"
      data-desktop-platform={desktopPlatform}
      data-desktop-shell={desktopShell ? 'true' : undefined}
      data-drawer={aside === undefined ? 'none' : drawerOpen ? 'open' : 'closed'}
      data-editor={editorMode ? 'true' : undefined}
      data-flush={flush ? 'true' : undefined}
      data-overlay-drawer={overlayDrawer ? 'true' : undefined}
      data-psb="app-shell"
      data-sidebar-collapsed={sidebarCollapsed ? 'true' : undefined}
      data-topbar={topbar === undefined ? undefined : 'true'}
    >
      <a className="psb-skip-link" href="#psb-main-content" onClick={focusMain}>
        {props.skipLabel ?? '跳到主内容'}
      </a>
      {topbar === undefined ? null : (
        <header className="psb-topbar" data-psb="topbar">
          {topbar}
        </header>
      )}
      <aside
        className="psb-sidebar"
        data-has-brand={brand === undefined ? 'false' : 'true'}
        data-psb="sidebar"
      >
        {brand === undefined ? null : <div className="psb-brand">{brand}</div>}
        <nav className="psb-sidebar-nav">{props.nav}</nav>
        {props.status === undefined ? null : (
          <div className="psb-sidebar-status">{props.status}</div>
        )}
      </aside>
      <div className="psb-workspace">
        <main className="psb-main" id="psb-main-content" tabIndex={-1}>
          <div className="psb-page">{props.main}</div>
        </main>
      </div>
      {aside === undefined ? null : (
        <Drawer
          closeLabel={props.drawerCloseLabel ?? '关闭'}
          id={props.drawerId}
          onClose={props.onDrawerClose ?? NOOP}
          open={drawerOpen}
          title={props.drawerTitle ?? '检查'}
        >
          {aside}
        </Drawer>
      )}
    </div>
  );
}
