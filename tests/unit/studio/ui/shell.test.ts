/**
 * U-：壳结构断言（renderToStaticMarkup，SSR 初渲）与真实检查状态胶囊断言。
 * 副作用都在 effect 里，初渲只有「加载中 + 壳」；顶栏、导航项、右栏诊断在此可断言。
 */
import { describe, expect, it } from 'vitest';

import { AuthGate } from '../../../../apps/studio/src/ui/app/AuthGate.js';
import {
  DiagnosticsPanel,
  DiagnosticsTrigger,
} from '../../../../apps/studio/src/ui/app/DiagnosticsPanel.js';
import { StudioApp } from '../../../../apps/studio/src/ui/app/StudioApp.js';
import { interpolate, messages } from '../../../../apps/studio/src/ui/app/messages.js';
import { DEFAULT_DRAWER_OPEN, NAV_GROUPS } from '../../../../apps/studio/src/ui/app/navigation.js';
import { routeToHash } from '../../../../apps/studio/src/ui/app/router.js';
import { SiteThemePanel } from '../../../../apps/studio/src/ui/components/SiteThemePanel.js';
import {
  RuntimeProvider,
  useRuntimeContext,
} from '../../../../apps/studio/src/ui/data/runtime-context.js';
import { MediaHostPage } from '../../../../apps/studio/src/ui/routes/MediaHostPage.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';
import { withImageStore } from './image-store-fixture.js';

function renderShell(): string {
  return renderToStaticMarkup(createElement(StudioApp, { client: createClientFixture() }));
}

describe('StudioApp 壳结构', () => {
  it('左侧导航严格为十个入口且按「概览/页面/模板库/AI 助手/原型工坊 | 照片与作品/合集管理 | 底部：导入照片/发布/设置」顺序排列', () => {
    const html = renderShell();
    const allIds = NAV_GROUPS.flatMap((group) => group.items.map((item) => item.id));
    expect(allIds).toEqual([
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
    ]);
    let cursor = -1;
    for (const group of NAV_GROUPS) {
      const captionAt = html.indexOf(`>${messages.navGroups[group.id]}<`);
      expect(captionAt, `缺少分组 ${group.id}`).toBeGreaterThan(cursor);
      cursor = captionAt;
      for (const item of group.items) {
        const at = html.indexOf(`href="${routeToHash(item.id)}"`);
        expect(at, `缺少入口 ${item.id}`).toBeGreaterThan(cursor);
        cursor = at;
      }
    }
    expect(html).toContain('psb-nav-group--footer');
    expect(html).toContain('psb-nav-item--publish');
  });

  it('当前入口带 aria-current（默认 project）', () => {
    const html = renderShell();
    expect(html).toContain('aria-current="page"');
    expect(html.indexOf('aria-current="page"')).toBeLessThan(html.indexOf('href="#/pages"'));
  });

  it('导航有可访问名，主区是加载态', () => {
    const html = renderShell();
    expect(html).toContain(messages.app.navLabel);
    expect(html).toContain(messages.app.loading);
  });

  it('渲染 42px 一体化顶栏：PS 徽标、折叠侧栏按钮、站点触发器、主题切换、Portal 插槽与检查入口', () => {
    const html = renderShell();
    expect(Object.values(DEFAULT_DRAWER_OPEN).every((open) => open === false)).toBe(true);
    expect(html).toContain('data-drawer="closed"');
    expect(html).toContain('data-psb="topbar"');
    expect(html).toContain('data-psb="topbar-logo"');
    expect(html).toContain('data-psb="sidebar-toggle"');
    expect(html).toContain('data-psb="topbar-site-trigger"');
    expect(html).toContain('id="psb-topbar-left-slot"');
    expect(html).toContain('id="psb-topbar-center-slot"');
    expect(html).toContain('id="psb-topbar-right-save-slot"');
    expect(html).toContain('data-psb="theme-toggle"');
    expect(html).toContain('data-psb="drawer-trigger"');
    expect(html).toContain('psb-topbar-check-btn');
    expect(html).toContain('psb-topbar-check-dot');
    expect(html).toMatch(/aria-expanded="false"[^>]*data-psb="drawer-trigger"/u);
    expect(html).toContain('data-check-state="idle"');
    expect(html).toContain(messages.status.idle);
    expect(html).not.toContain(messages.status.pass);
    expect(html).toContain('data-psb="topbar-preview"');
    expect(html).toContain(messages.topbar.previewShortcut);
    expect(html).not.toContain('psb-topbar-server-badge');
  });

  it('右栏诊断面板在壳里（aria-label 可访问名）', () => {
    const html = renderShell();
    expect(html).toContain(`aria-label="${messages.aside.heading}"`);
    expect(html).toContain(messages.aside.empty);
  });
});

describe('MediaHostPage 宿主页签', () => {
  it('默认全部分类展示统一工作台，切换 library 页签对应未展出原图；零素材时收敛空态', () => {
    const sampleAssets = [
      {
        id: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
        path: 'assets/originals/a1.jpg',
        mime: 'image/jpeg',
        width: 1600,
        height: 1000,
        sha256: 'a'.repeat(64),
        title: '港湾晨光',
      },
    ] as const;
    const baseProps = {
      client: createClientFixture(),
      works: [],
      totalWorks: 0,
      assets: sampleAssets,
      onOpenWork: () => undefined,
      onImported: () => undefined,
      onTabChange: () => undefined,
    } as const;
    const worksHtml = renderToStaticMarkup(
      withImageStore(createElement(MediaHostPage, { ...baseProps, activeTab: 'works' })),
    );
    expect(worksHtml).toContain('class="media-browse-pane"');
    expect(worksHtml).toContain('data-psb="media-page"');
    expect(worksHtml).toContain('data-media-kind="all"');
    expect(worksHtml).toContain('data-psb="media-host-tabs"');
    expect(worksHtml).toContain('data-psb="media-tab-all"');
    expect(worksHtml).toMatch(/aria-selected="true"[^>]*data-psb="media-tab-all"/u);
    expect(worksHtml).toContain('data-psb="media-tab-single"');
    expect(worksHtml).toContain('data-psb="media-tab-series"');
    expect(worksHtml).toContain('data-psb="media-tab-raw"');
    expect(worksHtml).toContain('data-psb="media-filter-status"');
    expect(worksHtml).toContain('data-psb="media-filter-aspect"');
    expect(worksHtml).toContain('data-psb="media-search"');
    expect(worksHtml).toContain('data-psb="media-view-grid"');
    expect(worksHtml).toContain('data-psb="media-view-list"');
    expect(worksHtml).toContain('data-psb="media-fold-inspector"');
    expect(worksHtml).toContain('data-psb="new-series-btn"');
    expect(worksHtml).toContain('data-psb="media-inspector"');

    const libraryHtml = renderToStaticMarkup(
      withImageStore(createElement(MediaHostPage, { ...baseProps, activeTab: 'library' })),
    );
    expect(libraryHtml).toContain('data-media-kind="raw"');
    expect(libraryHtml).toMatch(/aria-selected="true"[^>]*data-psb="media-tab-raw"/u);
    expect(libraryHtml).toContain('data-psb="library-rescan-exif"');
    expect(libraryHtml).toContain('data-psb="media-import-link"');
    expect(libraryHtml).toMatch(
      /<[^>]*disabled=""[^>]*data-psb="media-filter-status"|<[^>]*data-psb="media-filter-status"[^>]*disabled=""/u,
    );

    const rawHtml = renderToStaticMarkup(
      withImageStore(createElement(MediaHostPage, { ...baseProps, activeTab: 'raw' })),
    );
    expect(rawHtml).toContain('data-media-kind="raw"');
    expect(rawHtml).toMatch(/aria-selected="true"[^>]*data-psb="media-tab-raw"/u);
    expect(rawHtml).toMatch(
      /<[^>]*disabled=""[^>]*data-psb="media-filter-status"|<[^>]*data-psb="media-filter-status"[^>]*disabled=""/u,
    );

    // D-14：零素材空库时隐藏无意义的筛选栏与右侧空检查器，保留单一主引导
    const emptyHtml = renderToStaticMarkup(
      withImageStore(
        createElement(MediaHostPage, { ...baseProps, assets: [], activeTab: 'works' }),
      ),
    );
    expect(emptyHtml).toContain('data-empty="true"');
    expect(emptyHtml).not.toContain('data-psb="media-filter-status"');
    expect(emptyHtml).not.toContain('data-psb="media-inspector"');
  });
});

describe('DiagnosticsTrigger 真实检查状态', () => {
  it('未运行检查且无问题时显示「待检查」而不是误报通过', () => {
    const html = renderToStaticMarkup(
      createElement(DiagnosticsTrigger, {
        items: [],
        open: false,
        hasChecked: false,
        variant: 'topbar',
        onToggle: () => undefined,
      }),
    );
    expect(html).toContain(messages.status.idle);
    expect(html).toContain('data-check-state="idle"');
    expect(html).toContain('data-tone="neutral"');
  });

  it('检查通过后显示「检查 · 通过」，Panel 区分空结果说明', () => {
    const trigger = renderToStaticMarkup(
      createElement(DiagnosticsTrigger, {
        items: [],
        open: false,
        hasChecked: true,
        variant: 'topbar',
        onToggle: () => undefined,
      }),
    );
    expect(trigger).toContain(messages.status.pass);
    expect(trigger).toContain('data-check-state="pass"');
    expect(trigger).toContain('data-tone="success"');

    const panel = renderToStaticMarkup(
      createElement(DiagnosticsPanel, {
        items: [],
        checking: false,
        hasChecked: true,
        onRunCheck: () => undefined,
      }),
    );
    expect(panel).toContain(messages.aside.passed);
  });

  it('有阻塞项优先显示阻塞计数，只有提示时显示提示计数', () => {
    const blocked = renderToStaticMarkup(
      createElement(DiagnosticsTrigger, {
        items: [
          {
            code: 'work.title_too_long',
            severity: 'error',
            message: '标题过长',
            targetLabel: '作品',
          },
          {
            code: 'work.missing_alt',
            severity: 'warning',
            message: '缺少说明',
            targetLabel: '作品',
          },
        ],
        open: false,
        hasChecked: true,
        variant: 'topbar',
        onToggle: () => undefined,
      }),
    );
    expect(blocked).toContain(interpolate(messages.status.blocked, { count: 1 }));
    expect(blocked).toContain('data-check-state="blocked"');
    expect(blocked).toContain('data-tone="danger"');

    const warningOnly = renderToStaticMarkup(
      createElement(DiagnosticsTrigger, {
        items: [
          {
            code: 'work.missing_alt',
            severity: 'warning',
            message: '缺少说明',
            targetLabel: '作品',
          },
        ],
        open: false,
        hasChecked: true,
        variant: 'topbar',
        onToggle: () => undefined,
      }),
    );
    expect(warningOnly).toContain(interpolate(messages.status.warnings, { count: 1 }));
    expect(warningOnly).toContain('data-check-state="warning"');
    expect(warningOnly).toContain('data-tone="warning"');
  });
});

describe('AuthGate 与 SiteThemePanel 与 RuntimeContext', () => {
  it('AuthGate 未初始化渲染首次设密向导，含可选初始化码输入框', () => {
    const html = renderToStaticMarkup(
      createElement(AuthGate, {
        client: createClientFixture(),
        initialized: false,
        setupCodeRequired: true,
        onAuthenticated: () => undefined,
      }),
    );
    expect(html).toContain('data-psb="auth-setup-gate"');
    expect(html).toContain('data-psb="auth-setup-code"');
    expect(html).toContain('data-psb="auth-setup-password"');
    expect(html).toContain('data-psb="auth-setup-confirm"');
    expect(html).toContain('data-psb="auth-setup-submit"');
  });

  it('AuthGate 已初始化渲染登录门，含 429 锁定倒计时提示与会话过期提示', () => {
    const lockedHtml = renderToStaticMarkup(
      createElement(AuthGate, {
        client: createClientFixture(),
        initialized: true,
        setupCodeRequired: false,
        initialLockRetryAfterSec: 120,
        onAuthenticated: () => undefined,
      }),
    );
    expect(lockedHtml).toContain('data-psb="auth-login-gate"');
    expect(lockedHtml).toContain('data-psb="auth-locked-alert"');
    expect(lockedHtml).toContain('120');
    expect(lockedHtml).toContain('disabled=""');

    const expiredHtml = renderToStaticMarkup(
      createElement(AuthGate, {
        client: createClientFixture(),
        initialized: true,
        setupCodeRequired: false,
        sessionExpired: true,
        onAuthenticated: () => undefined,
      }),
    );
    expect(expiredHtml).toContain('data-psb="auth-session-expired"');
    expect(expiredHtml).toContain(messages.auth.sessionExpired);
  });

  it('SiteThemePanel 渲染 5 维外观控件、40 套分组按钮小样并高亮当前选中项', () => {
    const html = renderToStaticMarkup(
      createElement(SiteThemePanel, {
        value: {
          palette: 'paper',
          fontPair: 'serif-editorial',
          radiusTier: 'round',
          buttonKit: 'chamfer-octa-plate',
          scalePreset: 'display',
        },
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('data-psb="site-theme-panel"');
    expect(html).toContain('data-psb="site-theme-palette-paper"');
    expect(html).toContain('data-psb="site-theme-font-serif-editorial"');
    expect(html).toContain('data-psb="site-theme-kit-current"');
    expect(html).toContain('data-psb="site-theme-kit-groups"');
    expect(html).toContain('data-psb="site-theme-kit-group-all"');
    expect(html).toContain('data-psb="site-theme-kit-group-classic"');
    expect(html).toContain('data-psb="site-theme-kit-group-editorial"');
    expect(html).toContain('data-psb="site-theme-kit-group-craft"');
    expect(html).toContain('data-psb="site-theme-kit-group-softMinimal"');
    expect(html).toContain('data-psb="site-theme-button-chamfer-octa-plate"');
    expect(html).toContain('data-psb="site-theme-button-monolith-slab"');
    expect(html).toContain('data-psb="site-theme-button-liquid-glass"');
    expect(html).toContain('data-psb="site-theme-button-aperture-bezel"');
    expect(html).toContain('data-psb="site-theme-button-sm-kit-05"');
    const kitMatches = html.match(/data-psb="site-theme-button-[a-z0-9-]+"/g) ?? [];
    expect(kitMatches).toHaveLength(40);
    expect(html).toContain('data-kit="chamfer-octa-plate"');
    expect(html).toContain('data-kit="sm-kit-01"');
    expect(html).toContain('aria-pressed="true"');
  });

  it('RuntimeContext 默认回落桌面模式，RuntimeProvider 可切换为 server', () => {
    function Probe() {
      const ctx = useRuntimeContext();
      return createElement('span', {
        'data-runtime': ctx.runtimeMode,
        'data-auth': ctx.authMode,
      });
    }
    const defaultHtml = renderToStaticMarkup(createElement(Probe));
    expect(defaultHtml).toContain('data-runtime="desktop"');
    expect(defaultHtml).toContain('data-auth="desktop-token"');

    const serverHtml = renderToStaticMarkup(
      createElement(
        RuntimeProvider,
        {
          value: {
            runtimeMode: 'server',
            authMode: 'server-session',
            authenticated: true,
            initialized: true,
            onLogout: () => Promise.resolve(),
          },
        },
        createElement(Probe),
      ),
    );
    expect(serverHtml).toContain('data-runtime="server"');
    expect(serverHtml).toContain('data-auth="server-session"');
  });
});
