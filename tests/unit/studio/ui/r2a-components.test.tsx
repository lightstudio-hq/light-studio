/**
 * R2-A 新增界面组件与页面集成渲染断言：
 * - AssetTrashSection / TimelineRestoreModal / ChangePasswordSection
 * - CommandPalette（构建/过滤/打开关闭）
 * - PrototypeLabPage readOnly 禁用写控件与删除确认入口
 * - SettingsPage desktop/server 备份对称、原片回收站、历史差异/还原与改密区
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { AssetTrashSection } from '../../../../apps/studio/src/ui/components/AssetTrashSection.js';
import { ChangePasswordSection } from '../../../../apps/studio/src/ui/components/ChangePasswordSection.js';
import {
  buildCommandPaletteItems,
  filterCommandPaletteItems,
} from '../../../../apps/studio/src/ui/components/command-palette-model.js';
import { CommandPalette } from '../../../../apps/studio/src/ui/components/CommandPalette.js';
import { TimelineRestoreModal } from '../../../../apps/studio/src/ui/components/TimelineRestoreModal.js';
import { RuntimeProvider } from '../../../../apps/studio/src/ui/data/runtime-context.js';
import { PrototypeLabPage } from '../../../../apps/studio/src/ui/features/prototype-lab/PrototypeLabPage.js';
import { SettingsPage } from '../../../../apps/studio/src/ui/routes/SettingsPage.js';
import { createClientFixture } from './client-fixture.js';

const NOOP = (): void => undefined;

const SAMPLE_SITE = {
  name: '临水映像',
  author: '林澈',
  sourceLocale: 'zh-CN',
  locales: ['zh-CN', 'en'],
  favicon: null,
  footer: { 'zh-CN': '© 2026 临水映像', en: '© 2026 Linshui' },
  basePath: '',
  styleFamily: { id: 'gallery-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
};

describe('R2-A 组件渲染与纯逻辑', () => {
  it('AssetTrashSection：渲染统一回收站标题、本地提示、四类筛选标签与刷新按钮', () => {
    const html = renderToStaticMarkup(createElement(AssetTrashSection, {}));
    expect(html).toContain('data-psb="settings-asset-trash"');
    expect(html).toContain('回收站');
    expect(html).toContain('data-psb="trash-local-notice"');
    expect(html).toContain('data-psb="trash-tab-all"');
    expect(html).toContain('data-psb="trash-tab-asset"');
    expect(html).toContain('data-psb="trash-tab-work"');
    expect(html).toContain('data-psb="trash-tab-collection"');
    expect(html).toContain('data-psb="trash-tab-page"');
    expect(html).toContain('刷新列表');
    expect(html).toContain('data-psb="trash-refresh-btn"');
  });

  it('TimelineRestoreModal：渲染双保险提示与关闭按钮；isCurrent 隐藏恢复按钮，非当前态 readOnly 禁用恢复', () => {
    const currentHtml = renderToStaticMarkup(
      createElement(TimelineRestoreModal, {
        commitId: 'abc1234000000000000000000000000000000000',
        commitSummary: '首版上线',
        commitDate: '2026-12-19T00:00:00Z',
        isCurrent: true,
        onClose: NOOP,
        onRestored: NOOP,
      }),
    );
    expect(currentHtml).toContain('data-psb="timeline-restore-modal"');
    expect(currentHtml).toContain('双保险还原');
    expect(currentHtml).toContain('abc1234');
    expect(currentHtml).not.toContain('data-psb="timeline-restore-confirm"');

    const olderReadOnlyHtml = renderToStaticMarkup(
      createElement(TimelineRestoreModal, {
        commitId: 'def5678000000000000000000000000000000000',
        commitSummary: '旧版本',
        commitDate: '2026-12-18T00:00:00Z',
        isCurrent: false,
        readOnly: true,
        onClose: NOOP,
        onRestored: NOOP,
      }),
    );
    expect(olderReadOnlyHtml).toContain('data-psb="timeline-restore-confirm"');
    expect(olderReadOnlyHtml).toMatch(/data-psb="timeline-restore-confirm"[^>]*disabled=""/);
  });

  it('ChangePasswordSection：渲染三项密码输入与更新按钮；readOnly 下全部禁用', () => {
    const editable = renderToStaticMarkup(createElement(ChangePasswordSection, {}));
    expect(editable).toContain('data-psb="settings-change-password"');
    expect(editable).toContain('修改登录密码');
    expect(editable).toContain('data-psb="pwd-submit-btn"');

    const locked = renderToStaticMarkup(createElement(ChangePasswordSection, { readOnly: true }));
    expect(locked).toMatch(/data-psb="pwd-submit-btn"[^>]*disabled=""/);
  });

  it('CommandPalette：build/filter 覆盖入口、页面、作品与合集；open=false 不渲染', () => {
    const pages = [
      {
        id: 'p-home',
        kind: 'home' as const,
        title: '首页作品集',
        intro: {},
        parentId: null,
        order: 0,
        inNavigation: true,
        withdrawn: false,
      },
    ];
    const works = [
      {
        id: 'w-1',
        kind: 'single' as const,
        title: '晨雾西湖',
        badge: 'saved' as const,
        coverAssetId: null,
      },
    ];
    const collections = [
      {
        id: 'c-1',
        parentId: null,
        name: '江南纪实',
        order: 0,
        memberCount: 1,
        workIds: ['w-1'],
      },
    ];
    const items = buildCommandPaletteItems({
      locale: 'zh-CN',
      pages,
      works,
      collections,
    });
    expect(items.some((item) => item.kind === 'route' && item.hash === '#/settings')).toBe(true);
    expect(items.some((item) => item.kind === 'page' && item.label === '首页作品集')).toBe(true);
    expect(items.some((item) => item.kind === 'work' && item.label === '晨雾西湖')).toBe(true);
    expect(items.some((item) => item.kind === 'collection' && item.label === '江南纪实')).toBe(
      true,
    );

    expect(filterCommandPaletteItems(items, '西湖').map((item) => item.id)).toEqual(['work:w-1']);
    expect(filterCommandPaletteItems(items, 'not-found-xyz')).toEqual([]);

    const closed = renderToStaticMarkup(
      createElement(CommandPalette, {
        open: false,
        pages,
        works,
        collections,
        onClose: NOOP,
        onNavigate: NOOP,
      }),
    );
    expect(closed).toBe('');

    const opened = renderToStaticMarkup(
      createElement(CommandPalette, {
        open: true,
        pages,
        works,
        collections,
        onClose: NOOP,
        onNavigate: NOOP,
      }),
    );
    expect(opened).toContain('data-psb="command-palette"');
    expect(opened).toContain('role="combobox"');
    expect(opened).toContain('aria-activedescendant=');
    expect(opened).not.toMatch(/role="option"[^>]*><button/u);
    expect(opened).toContain('晨雾西湖');
    expect(opened).toContain('首页作品集');
    expect(opened).toContain('江南纪实');
  });

  it('PrototypeLabPage：接受 readOnly 参数并禁用新建草案按钮', () => {
    const html = renderToStaticMarkup(createElement(PrototypeLabPage, { readOnly: true }));
    expect(html).toContain('data-psb="prototype-lab"');
    expect(html).toMatch(/data-psb="proto-new-btn"[^>]*disabled=""/);
    expect(html).toMatch(/data-psb="proto-delete-btn"[^>]*disabled=""/);
  });

  it('SettingsPage：desktop 对称显示备份导出与回收站（隐藏分片恢复与改密），server 额外显示分片恢复与改密', () => {
    const desktopHtml = renderToStaticMarkup(
      createElement(SettingsPage, {
        site: SAMPLE_SITE,
        schemaVersion: 2,
        client: createClientFixture(),
        onSave: () => Promise.resolve({ ok: true as const, value: { savedAt: '', revision: 1 } }),
        timeline: {
          status: 'ready',
          commits: [
            {
              id: '1234567890abcdef1234567890abcdef12345678',
              summary: 'feat: initial commit',
              author: 'Tester',
              date: '2026-12-19T00:00:00Z',
            },
          ],
        },
      }),
    );
    expect(desktopHtml).toContain('data-psb="settings-backup-card"');
    expect(desktopHtml).not.toContain('data-psb="settings-restore-section"');
    expect(desktopHtml).toContain('data-psb="settings-asset-trash"');
    expect(desktopHtml).toContain('data-psb="settings-history-restore-1234567"');
    expect(desktopHtml).not.toContain('data-psb="settings-change-password"');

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
        createElement(SettingsPage, {
          site: SAMPLE_SITE,
          schemaVersion: 2,
          client: createClientFixture(),
          onSave: () => Promise.resolve({ ok: true as const, value: { savedAt: '', revision: 1 } }),
        }),
      ),
    );
    expect(serverHtml).toContain('data-psb="settings-backup-card"');
    expect(serverHtml).toContain('data-psb="settings-restore-section"');
    expect(serverHtml).toContain('data-psb="settings-change-password"');
    expect(serverHtml).toContain('node apps/studio/scripts/server-password.mjs reset-password');
    expect(serverHtml).not.toContain('psb server reset-password');
    expect(serverHtml).toContain('placeholder="/photo"');
  });
});
