/**
 * U-：壳结构断言（renderToStaticMarkup，SSR 初渲）与真实检查状态胶囊断言。
 * 副作用都在 effect 里，初渲只有「加载中 + 壳」；顶栏、导航项、右栏诊断在此可断言。
 */
import fs from 'node:fs';
import path from 'node:path';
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
import { CommandPalette } from '../../../../apps/studio/src/ui/components/CommandPalette.js';
import {
  hasBlockingOverlayForCommandPalette,
  hasOpenNativeDialog,
  stepCommandPaletteIndex,
} from '../../../../apps/studio/src/ui/components/command-palette-model.js';
import { normalizeMediaProtection } from '../../../../apps/studio/src/ui/components/media-protection-model.js';
import { SiteThemePanel } from '../../../../apps/studio/src/ui/components/SiteThemePanel.js';
import {
  RuntimeProvider,
  useRuntimeContext,
} from '../../../../apps/studio/src/ui/data/runtime-context.js';
import { MediaHostPage } from '../../../../apps/studio/src/ui/routes/MediaHostPage.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';
import { withImageStore } from './image-store-fixture.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../');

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
    expect(html).not.toContain('psb-topbar-check-dot');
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

describe('Wave 2B 全局壳层与基础样式护栏', () => {
  it('CommandPalette 列表启用垂直滚动羽化且关闭键带图标线索', () => {
    const html = renderToStaticMarkup(
      createElement(CommandPalette, {
        open: true,
        pages: [],
        works: [],
        collections: [],
        onClose: () => undefined,
        onNavigate: () => undefined,
      }),
    );
    expect(html).toContain('psb-cmdk-list psb-scroll-fade-y');
    expect(html).toContain('data-psb="command-palette-close"');
    expect(html).toContain('data-icon="close"');
    expect(html).toContain('aria-label="关闭"');
    expect(html).not.toMatch(/data-psb="command-palette-close"[^>]*>[\s\S]*?<span>关闭<\/span>/u);
  });

  it('prototype-theme.css 与 onboarding.css 保持滚动条、窄屏抽屉、3x2 引导卡与隐藏文件输入规范', () => {
    const protoCss = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/studio/src/ui/styles/prototype-theme.css'),
      'utf8',
    );
    expect(protoCss).toContain('@supports not selector(::-webkit-scrollbar)');
    expect(protoCss).not.toMatch(/\.site-canvas-shell\s*\{[^}]*max-width:\s*1000px/s);
    expect(protoCss).toContain('top: var(--psb-topbar-height, 50px) !important;');

    const onboardingCss = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/studio/src/ui/styles/onboarding.css'),
      'utf8',
    );
    expect(onboardingCss).toContain('.psb-sr-file-input');
    expect(onboardingCss).toContain('grid-template-columns: repeat(3, minmax(0, 1fr));');

    expect(
      fs.existsSync(path.join(REPO_ROOT, 'apps/studio/src/ui/features/library/u3-icons.tsx')),
    ).toBe(false);
  });

  it('Wave 3B 精修护栏：浅色输入框描边、灯箱焦点归还与壳层记忆化', () => {
    const readRepoFile = (relPath: string): string =>
      fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');

    const protoCss = readRepoFile('apps/studio/src/ui/styles/prototype-theme.css');
    expect(protoCss).not.toMatch(
      /:root\[data-theme='light'\]\s+\.field-input,\s*:root\[data-theme='light'\]\s+\.field-textarea\s*\{[^}]*border-color:\s*transparent/s,
    );
    expect(protoCss).not.toMatch(
      /:is\(\.psb-input,\s*\.psb-address-input,\s*\.field-input,\s*\.field-textarea\)\s*\{[^}]*border-color:\s*transparent/s,
    );

    const dialogFocus = readRepoFile('apps/studio/src/ui/hooks/use-dialog-focus.ts');
    expect(dialogFocus).toContain('useIsomorphicLayoutEffect');
    expect(dialogFocus).toContain('isInsideOrSelfDialog');
    expect(dialogFocus).toContain('requestAnimationFrame');

    const proposalsCss = readRepoFile('apps/studio/src/ui/styles/proposals.css');
    expect(proposalsCss).toMatch(
      /\.psb-proposals-nav-btn\s*\{[^}]*font-size:\s*var\(--psb-text-sm,\s*14px\);/s,
    );

    const studioApp = readRepoFile('apps/studio/src/ui/app/StudioApp.tsx');
    expect(studioApp).toContain('const MainArea = memo(');
    expect(studioApp).toContain('useDeferredValue(sidebarCollapsed)');
  });

  it('PR 4B 审查防线：命令面板缩容绕回、焦点陷阱降级、模态 Ctrl+K 拦截、零 box-shadow 过渡与 40 套按钮小样完好', () => {
    // 1. CommandPalette filtered 列表动态缩容时 ArrowDown/ArrowUp 必须先收敛再循环
    expect(stepCommandPaletteIndex(4, 1, 3)).toBe(0);
    expect(stepCommandPaletteIndex(4, -1, 3)).toBe(1);
    expect(stepCommandPaletteIndex(0, -1, 3)).toBe(2);
    expect(stepCommandPaletteIndex(2, 1, 3)).toBe(0);
    expect(stepCommandPaletteIndex(3, 1, 0)).toBe(0);

    const readRepoFile = (relPath: string): string =>
      fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');

    // 2. CommandPalette 顶层 IME isComposing 守卫与 stepCommandPaletteIndex 接入
    const cmdkSrc = readRepoFile('apps/studio/src/ui/components/CommandPalette.tsx');
    expect(cmdkSrc).toContain('if (event.nativeEvent.isComposing)');
    expect(cmdkSrc).toContain('stepCommandPaletteIndex(');

    // 3. use-dialog-focus 过滤隐藏/inert 祖先并在无焦点元素时为容器补 tabindex=-1
    const focusSrc = readRepoFile('apps/studio/src/ui/hooks/use-dialog-focus.ts');
    expect(focusSrc).toContain('el.closest(\'[hidden], [inert], [aria-hidden="true"]\') === null');
    expect(focusSrc).toContain("root.setAttribute('tabindex', '-1')");

    // 4. StudioApp Ctrl+K 拦截 ARIA 模态并防范 runCheck/buildPreview/refreshPreview 过期竞态与吞错
    const studioAppSrc = readRepoFile('apps/studio/src/ui/app/StudioApp.tsx');
    const cmdkModelSrc = readRepoFile('apps/studio/src/ui/components/command-palette-model.ts');
    expect(cmdkModelSrc).toContain('[role="dialog"][aria-modal="true"]');
    expect(studioAppSrc).toContain('hasBlockingOverlayForCommandPalette');
    expect(studioAppSrc).toContain('checkSeqRef');
    expect(studioAppSrc).toContain('previewSeqRef');
    expect(studioAppSrc).toContain('buildTaskRef.current !== started');

    // 5. TimelineRestoreModal 与 ChangePasswordSection 具备双提交锁与异常释放
    const restoreSrc = readRepoFile('apps/studio/src/ui/components/TimelineRestoreModal.tsx');
    expect(restoreSrc).toContain('restoringRef');
    expect(restoreSrc).toContain('finally {');
    const pwdSrc = readRepoFile('apps/studio/src/ui/components/ChangePasswordSection.tsx');
    expect(pwdSrc).toContain('submittingRef');
    expect(pwdSrc).toContain('finally {');

    // 6. 所有 PR 4B CSS 零 box-shadow 过渡、零未定义 switch 变量、40/40 按钮小样规则完好
    const ownedCssFiles = [
      'apps/studio/src/ui/components/site-theme-panel.css',
      'apps/studio/src/ui/features/publish/publish.css',
      'apps/studio/src/ui/styles/ai-hub.css',
      'apps/studio/src/ui/styles/language-switcher.css',
      'apps/studio/src/ui/styles/multilocale-polish.css',
      'apps/studio/src/ui/styles/onboarding.css',
      'apps/studio/src/ui/styles/proposals.css',
      'apps/studio/src/ui/styles/prototype-lab.css',
      'apps/studio/src/ui/styles/prototype-theme.css',
      'apps/studio/src/ui/styles/responsive.css',
      'apps/studio/src/ui/styles/safety-ux.css',
      'apps/studio/src/ui/styles/settings-preview.css',
      'apps/studio/src/ui/styles/topbar.css',
    ];
    for (const cssPath of ownedCssFiles) {
      const stripped = readRepoFile(cssPath).replace(/\/\*[\s\S]*?\*\//gu, '');
      const transitions = stripped.match(/transition(?:-property)?\s*:[^;{}]+;/gu) ?? [];
      for (const decl of transitions) {
        expect(decl, `${cssPath} 不得过渡 box-shadow`).not.toMatch(/\bbox-shadow\b/u);
      }
    }
    const protoCss = readRepoFile('apps/studio/src/ui/styles/prototype-theme.css');
    expect(protoCss).not.toContain('--psb-switch-off-border');
    expect(protoCss).not.toContain('--psb-switch-off-bg');

    const kitCss = readRepoFile('apps/studio/src/ui/components/site-theme-panel.css').replace(
      /\/\*[\s\S]*?\*\//gu,
      '',
    );
    const kitIds = new Set(
      [...kitCss.matchAll(/\.psb-theme-kit-preview\[data-kit='([^']+)'\]/gu)].map((m) => m[1]),
    );
    expect(kitIds.size).toBe(40);
  });

  it('PR 4B R2 审查防线：StrictMode aliveRef、遮罩拖出保护、叠层焦点栈、Select/Menu 阻断 Ctrl+K 与数值钳位', () => {
    const readRepoFile = (relPath: string): string =>
      fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');

    // 1. normalizeMediaProtection 必须钳位 NaN / Infinity / 越界数值，防止脏配置传入保存接口
    const clamped = normalizeMediaProtection({
      watermark: {
        enabled: true,
        mode: 'text',
        text: '©',
        position: 'bottom-right',
        opacity: Number.NaN,
        scale: 9.5,
        margin: -0.5,
        logoAssetId: null,
        logoPath: null,
      },
      exifFrame: {
        enabled: true,
        theme: 'paper',
        borderRatio: Number.POSITIVE_INFINITY,
        fields: {
          camera: true,
          lens: true,
          exposure: true,
          year: false,
          title: true,
          author: true,
        },
      },
    });
    expect(clamped.watermark.opacity).toBe(0.45);
    expect(clamped.watermark.scale).toBe(0.4);
    expect(clamped.watermark.margin).toBe(0.01);
    expect(clamped.exifFrame.borderRatio).toBe(0.12);

    // 2. 所有持有 aliveRef 的 PR 4B 组件必须在挂载 effect 中重设 aliveRef.current = true（兼容 React 19 StrictMode）
    const aliveFiles = [
      'apps/studio/src/ui/app/AuthGate.tsx',
      'apps/studio/src/ui/app/ServerOnboardingGate.tsx',
      'apps/studio/src/ui/app/StudioApp.tsx',
      'apps/studio/src/ui/components/ChangePasswordSection.tsx',
      'apps/studio/src/ui/components/TimelineRestoreModal.tsx',
      'apps/studio/src/ui/features/ai-hub/AiHubPage.tsx',
      'apps/studio/src/ui/features/proposals/ProposalsDrawer.tsx',
      'apps/studio/src/ui/features/prototype-lab/PrototypeLabPage.tsx',
      'apps/studio/src/ui/features/publish/DeploySyncSection.tsx',
      'apps/studio/src/ui/features/publish/PublishPanel.tsx',
      'apps/studio/src/ui/routes/SettingsPage.tsx',
    ];
    for (const rel of aliveFiles) {
      const src = readRepoFile(rel);
      const falseCount = (src.match(/aliveRef\.current\s*=\s*false/gu) ?? []).length;
      const trueCount = (src.match(/aliveRef\.current\s*=\s*true/gu) ?? []).length;
      expect(falseCount, `${rel} 应有 aliveRef cleanup`).toBeGreaterThan(0);
      expect(trueCount, `${rel} 每个 aliveRef cleanup 必须配对 aliveRef.current = true`).toBe(
        falseCount,
      );
    }

    // 3. StudioApp Ctrl+K 仅阻断真正开态可见的 Select/Menu 弹层，关闭后驻留 DOM 的 [data-closed] / [hidden] 弹层不得锁死 Ctrl+K；并具备同步双提交防重与 task.done 清理
    const studioAppSrc = readRepoFile('apps/studio/src/ui/app/StudioApp.tsx');
    const cmdkModelSrc = readRepoFile('apps/studio/src/ui/components/command-palette-model.ts');
    expect(cmdkModelSrc).toContain(
      '.psb-select-popup[data-open]:not([hidden]):not([data-closed]):not([data-ending-style])',
    );
    expect(cmdkModelSrc).toContain(
      '.psb-row-menu-list[data-open]:not([hidden]):not([data-closed]):not([data-ending-style])',
    );
    expect(studioAppSrc).toContain('hasBlockingOverlayForCommandPalette');
    expect(studioAppSrc).toContain('collabRecoveringRef');
    expect(studioAppSrc).toContain('buildStartingRef');
    expect(studioAppSrc).toContain('creatingStarterPageRef');

    // 3b. 实测 hasBlockingOverlayForCommandPalette / hasOpenNativeDialog：
    // - Base UI <Select>/<Menu>/<Dialog>/<ConfirmDialog>/<SideDialog>/<Lightbox> 开态须拦截，闭态/驻留 [data-closed]/[hidden]/[data-open="false"] 不得误伤 Ctrl+K
    // - 永久挂载的关闭态 <Drawer>（data-open="false" aria-hidden="true" inert）与 <Tooltip> 不得误伤 Ctrl+K
    interface FakeEl {
      readonly matchesSelector: (sel: string) => boolean;
      readonly hasAttribute: (name: string) => boolean;
      readonly getAttribute: (name: string) => string | null;
      readonly closest: (selector: string) => FakeEl | null;
    }
    const makeEl = (
      classes: readonly string[],
      attrs: Readonly<Record<string, string>>,
      parent: FakeEl | null = null,
    ): FakeEl => {
      const hasAttr = (name: string): boolean => Object.prototype.hasOwnProperty.call(attrs, name);
      const getAttr = (name: string): string | null => (hasAttr(name) ? (attrs[name] ?? '') : null);
      const matchesAttrToken = (tok: string): boolean => {
        const eq = /^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/u.exec(tok.trim());
        if (eq !== null) {
          return getAttr(eq[1]!) === eq[2]!;
        }
        const bare = /^\[([a-zA-Z0-9_-]+)\]$/u.exec(tok.trim());
        return bare !== null && hasAttr(bare[1]!);
      };
      const matchesPart = (part: string): boolean => {
        const trimmed = part.trim();
        if (trimmed.startsWith('.psb-select-popup') && !classes.includes('psb-select-popup')) {
          return false;
        }
        if (trimmed.startsWith('.psb-row-menu-list') && !classes.includes('psb-row-menu-list')) {
          return false;
        }
        if (trimmed.startsWith('dialog[open]') && !classes.includes('__tag_dialog__')) {
          return false;
        }
        if (trimmed.startsWith('[role="dialog"]') && attrs['role'] !== 'dialog') {
          return false;
        }
        if (trimmed.startsWith('[role="alertdialog"]') && attrs['role'] !== 'alertdialog') {
          return false;
        }
        if (trimmed.startsWith('[role="listbox"]') && attrs['role'] !== 'listbox') {
          return false;
        }
        if (trimmed.startsWith('[role="menu"]') && attrs['role'] !== 'menu') {
          return false;
        }
        if (trimmed.includes('[aria-modal="true"]') && attrs['aria-modal'] !== 'true') {
          return false;
        }
        if (trimmed.includes('[open]') && !hasAttr('open')) {
          return false;
        }
        if (trimmed.includes('[data-open]') && !hasAttr('data-open')) {
          return false;
        }
        if (trimmed.includes(':not([data-open="false"])') && getAttr('data-open') === 'false') {
          return false;
        }
        if (trimmed.includes(':not([aria-hidden="true"])') && getAttr('aria-hidden') === 'true') {
          return false;
        }
        if (trimmed.includes(':not([hidden])') && hasAttr('hidden')) {
          return false;
        }
        if (trimmed.includes(':not([data-closed])') && hasAttr('data-closed')) {
          return false;
        }
        if (trimmed.includes(':not([data-ending-style])') && hasAttr('data-ending-style')) {
          return false;
        }
        return true;
      };
      const el: FakeEl = {
        matchesSelector: (sel: string) => sel.split(',').some((part) => matchesPart(part)),
        hasAttribute: hasAttr,
        getAttribute: getAttr,
        closest: (sel: string): FakeEl | null => {
          if (sel.split(',').some((tok) => matchesAttrToken(tok))) {
            return el;
          }
          return parent ? parent.closest(sel) : null;
        },
      };
      return el;
    };
    const makeDoc = (nodes: readonly FakeEl[]): Document =>
      ({
        querySelectorAll: (sel: string) => nodes.filter((n) => n.matchesSelector(sel)),
      }) as unknown as Document;

    const openPositioner = makeEl(['psb-select-positioner'], { 'data-open': '' });
    const openSelect = makeEl(['psb-select-popup'], { 'data-open': '' }, openPositioner);
    const closedPositioner = makeEl(['psb-select-positioner'], { 'data-closed': '', hidden: '' });
    const closedSelect = makeEl(['psb-select-popup'], { 'data-closed': '' }, closedPositioner);
    const hiddenOpenSelect = makeEl(['psb-select-popup'], { 'data-open': '' }, closedPositioner);
    const endingMenu = makeEl(['psb-row-menu-list'], { 'data-open': '', 'data-ending-style': '' });
    const openMenu = makeEl(['psb-row-menu-list'], { 'data-open': '' });
    const openModal = makeEl(['tl-modal-surface'], { role: 'dialog', 'aria-modal': 'true' });
    // Base UI <Dialog>/<ConfirmDialog>/<SideDialog>/<Lightbox> renders role="dialog" + data-open="" without aria-modal
    const openBaseUiConfirm = makeEl(['psb-dialog'], {
      role: 'dialog',
      'data-psb': 'confirm-dialog',
      'data-open': '',
    });
    const openBaseUiSideDialog = makeEl(['psb-side-dialog'], {
      role: 'dialog',
      'data-open': '',
    });
    const openBaseUiLightbox = makeEl(['psb-lightbox'], {
      role: 'dialog',
      'data-psb': 'lightbox',
      'data-open': '',
    });
    const closedBaseUiDialog = makeEl(['psb-dialog'], { role: 'dialog', 'data-closed': '' });
    const endingBaseUiDialog = makeEl(['psb-dialog'], {
      role: 'dialog',
      'data-open': '',
      'data-ending-style': '',
    });
    const openAlertDialog = makeEl([], { role: 'alertdialog', 'data-open': '' });
    const closedDrawer = makeEl(['psb-drawer'], {
      role: 'dialog',
      'data-open': 'false',
      'aria-hidden': 'true',
      inert: '',
    });
    const closedDrawerNoInert = makeEl(['psb-drawer'], {
      role: 'dialog',
      'data-open': 'false',
    });
    const openDrawer = makeEl(['psb-drawer'], {
      role: 'dialog',
      'data-open': 'true',
      'aria-hidden': 'false',
    });
    const openTooltip = makeEl(['psb-tooltip-popup'], { role: 'tooltip', 'data-open': '' });
    const editorSidePane = makeEl(['editor-left'], { 'data-open': 'true' });
    const openNativeDialog = makeEl(['__tag_dialog__', 'modal-dialog'], { open: '' });
    const closedNativeDialog = makeEl(['__tag_dialog__', 'modal-dialog'], {});
    const hiddenNativeDialog = makeEl(['__tag_dialog__', 'modal-dialog'], {
      open: '',
      hidden: '',
    });

    expect(hasBlockingOverlayForCommandPalette(makeDoc([]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openSelect]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([closedSelect]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([hiddenOpenSelect]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([endingMenu]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openMenu]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openModal]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openBaseUiConfirm]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openBaseUiSideDialog]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openBaseUiLightbox]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([closedBaseUiDialog]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([endingBaseUiDialog]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openAlertDialog]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([closedDrawer]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([closedDrawerNoInert]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openDrawer]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openTooltip]))).toBe(false);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([editorSidePane]))).toBe(false);
    expect(hasOpenNativeDialog(makeDoc([openNativeDialog]))).toBe(true);
    expect(hasBlockingOverlayForCommandPalette(makeDoc([openNativeDialog]))).toBe(true);
    expect(hasOpenNativeDialog(makeDoc([closedNativeDialog]))).toBe(false);
    expect(hasOpenNativeDialog(makeDoc([hiddenNativeDialog]))).toBe(false);

    // 3c. 新建页面弹窗宽度与实底回归护栏：覆盖 .tl-modal-surface { width: 100% } 且弹窗使用实底防透字
    const pageBuilderCss = readRepoFile('apps/studio/src/ui/styles/page-builder.css');
    expect(pageBuilderCss).toMatch(
      /\.tl-modal-surface\.psb-new-page-dialog\s*\{[^}]*width:\s*min\(500px,\s*92vw\);[^}]*max-width:\s*min\(500px,\s*92vw\);/su,
    );
    const templateLibCss = readRepoFile('apps/studio/src/ui/styles/template-library.css');
    expect(templateLibCss).toMatch(
      /\.tl-modal-surface\s*\{[^}]*background-color:\s*var\(--psb-surface-popover,\s*var\(--psb-surface\)\);/su,
    );

    // 4. use-dialog-focus 叠层栈、断连顶层过滤与安全焦点击活检查
    const focusSrc = readRepoFile('apps/studio/src/ui/hooks/use-dialog-focus.ts');
    expect(focusSrc).toContain('activeDialogTraps');
    expect(focusSrc).toContain('isTopmostActiveTrap');
    expect(focusSrc).toContain('canReceiveFocus');

    // 4b. PrototypeLabPage 删除确认弹框以目标 ID 驱动并在外部删除时同步释放 Esc/焦点层
    const protoLabSrc = readRepoFile(
      'apps/studio/src/ui/features/prototype-lab/PrototypeLabPage.tsx',
    );
    expect(protoLabSrc).toContain('const deleteModalOpen = deleteTarget !== null;');
    expect(protoLabSrc).toContain('useDialogFocus(deleteModalRef, deleteModalOpen);');
    expect(protoLabSrc).toContain('useEscapeLayer(deleteModalOpen,');

    // 4c. studio-http.md /api/mcp/audit 桌面端拒绝口径与 routes.ts（403 server-only）一致
    const httpDocSrc = readRepoFile('docs/architecture/studio-http.md');
    expect(httpDocSrc).toContain('`/api/mcp/audit`');
    expect(httpDocSrc).toContain('桌面模式返回 `403 server-only`');

    // 5. 三处自建模态遮罩具备 onPointerDown 拖出防误关保护
    for (const modalFile of [
      'apps/studio/src/ui/components/CommandPalette.tsx',
      'apps/studio/src/ui/components/TimelineRestoreModal.tsx',
      'apps/studio/src/ui/features/prototype-lab/PrototypeLabPage.tsx',
    ]) {
      const src = readRepoFile(modalFile);
      expect(src, `${modalFile} 必须具备 onPointerDown 拖出防误关`).toContain('onPointerDown');
    }

    // 6. SiteThemePanel 圆角单选组采用 roving tabIndex（选中项 0，未选中 -1）
    const themeHtml = renderToStaticMarkup(
      createElement(SiteThemePanel, {
        value: { radiusTier: 'round' },
        onChange: () => undefined,
      }),
    );
    expect(themeHtml).toMatch(/data-psb="site-theme-radius-round"[^>]*tabindex="0"/u);
    expect(themeHtml).toMatch(/data-psb="site-theme-radius-sharp"[^>]*tabindex="-1"/u);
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
    expect(html).not.toContain('psb-topbar-check-dot');
  });

  it('检查通过后显示「检查 · 通过」且不挂静态绿点，Panel 区分空结果说明且按钮为次要框线样式', () => {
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
    expect(trigger).not.toContain('psb-topbar-check-dot');

    const panel = renderToStaticMarkup(
      createElement(DiagnosticsPanel, {
        items: [],
        checking: false,
        hasChecked: true,
        onRunCheck: () => undefined,
      }),
    );
    expect(panel).toContain(messages.aside.passed);
    expect(panel).toContain('psb-button--secondary');
    expect(panel).not.toContain('btn-primary');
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
    expect(blocked).toContain('psb-topbar-check-dot');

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
    expect(warningOnly).toContain('psb-topbar-check-dot');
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
