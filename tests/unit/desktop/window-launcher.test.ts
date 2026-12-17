/**
 * 桌面无框外壳、快捷键保留、680×480 暗房双栏启动页与 preload 白名单单测（阶段 3-1）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';

import { DESKTOP_LOCALES, getDesktopMessages } from '../../../apps/desktop/src/i18n.js';

import {
  classifyWindowOpenUrl,
  DARKROOM_TITLEBAR_OVERLAY,
  LIGHT_TITLEBAR_OVERLAY,
  MAIN_WINDOW_SIZE,
  matchWindowShortcut,
  titlebarOverlayForTheme,
} from '../../../apps/desktop/src/window.js';
import { LAUNCHER_WINDOW_SIZE } from '../../../apps/desktop/src/launcher-window.js';

const DESKTOP_SRC = join(process.cwd(), 'apps', 'desktop', 'src');

describe('桌面无框主窗口与快捷键', () => {
  it('使用 42px 工具蓝深浅 titleBarOverlay 并保留 Ctrl+R / F12 / Ctrl+O 快捷键', () => {
    expect(DARKROOM_TITLEBAR_OVERLAY).toEqual({
      color: '#21242b',
      symbolColor: '#e6e8ed',
      height: 42,
    });
    expect(LIGHT_TITLEBAR_OVERLAY).toEqual({
      color: '#e6ebf2',
      symbolColor: '#111827',
      height: 42,
    });
    expect(titlebarOverlayForTheme('dark')).toEqual(DARKROOM_TITLEBAR_OVERLAY);
    expect(titlebarOverlayForTheme('light')).toEqual(LIGHT_TITLEBAR_OVERLAY);
    expect(MAIN_WINDOW_SIZE.minWidth).toBe(900);
    expect(MAIN_WINDOW_SIZE.minHeight).toBe(600);
    expect(LAUNCHER_WINDOW_SIZE).toEqual({
      width: 980,
      height: 680,
      minWidth: 840,
      minHeight: 580,
    });

    expect(
      matchWindowShortcut({
        type: 'keyDown',
        key: 'r',
        control: true,
        meta: false,
        shift: false,
        alt: false,
      }),
    ).toBe('reload');
    expect(
      matchWindowShortcut({
        type: 'keyDown',
        key: 'F12',
        control: false,
        meta: false,
        shift: false,
        alt: false,
      }),
    ).toBe('toggle-devtools');
    expect(
      matchWindowShortcut({
        type: 'keyDown',
        key: 'I',
        control: true,
        meta: false,
        shift: true,
        alt: false,
      }),
    ).toBe('toggle-devtools');
    expect(
      matchWindowShortcut({
        type: 'keyDown',
        key: 'o',
        control: true,
        meta: false,
        shift: false,
        alt: false,
      }),
    ).toBe('open-project');
    expect(
      matchWindowShortcut({
        type: 'keyUp',
        key: 'r',
        control: true,
        meta: false,
        shift: false,
        alt: false,
      }),
    ).toBeNull();
  });

  it('classifyWindowOpenUrl：放行同源本地预览与外部 https 链接，拒绝危险协议、路径穿越与后台接口', () => {
    const uiUrl = 'http://127.0.0.1:4317/';
    expect(classifyWindowOpenUrl('http://127.0.0.1:4317/api/preview/zh-CN/', uiUrl)).toEqual({
      kind: 'local-preview',
      url: 'http://127.0.0.1:4317/api/preview/zh-CN/',
    });
    expect(classifyWindowOpenUrl('/api/preview/en/work-1/', uiUrl)).toEqual({
      kind: 'local-preview',
      url: 'http://127.0.0.1:4317/api/preview/en/work-1/',
    });
    expect(classifyWindowOpenUrl('https://dash.cloudflare.com/pages', uiUrl)).toEqual({
      kind: 'external',
      url: 'https://dash.cloudflare.com/pages',
    });
    expect(classifyWindowOpenUrl('http://127.0.0.1:4317/api/deploy/overview', uiUrl)).toEqual({
      kind: 'deny',
    });
    expect(classifyWindowOpenUrl('http://127.0.0.1:4317/api/preview/%2e%2e/secret', uiUrl)).toEqual(
      {
        kind: 'deny',
      },
    );
    expect(classifyWindowOpenUrl('file:///C:/Windows/System32/calc.exe', uiUrl)).toEqual({
      kind: 'deny',
    });
    expect(classifyWindowOpenUrl('javascript:alert(1)', uiUrl)).toEqual({
      kind: 'deny',
    });
    expect(classifyWindowOpenUrl('', uiUrl)).toEqual({
      kind: 'deny',
    });
  });

  it('window.ts 与 launcher-window.ts 按平台配置无框标题栏与 macOS 编辑菜单', () => {
    const windowSource = readFileSync(join(DESKTOP_SRC, 'window.ts'), 'utf8');
    const launcherWindowSource = readFileSync(join(DESKTOP_SRC, 'launcher-window.ts'), 'utf8');
    expect(windowSource).toContain('installDesktopApplicationMenu');
    expect(windowSource).toContain("role: 'editMenu'");
    expect(windowSource).toContain("isMac ? 'hiddenInset' : 'hidden'");
    expect(windowSource).toContain('Menu.setApplicationMenu(null)');
    expect(windowSource).toContain('openLocalPreviewWindow');
    expect(windowSource).toContain('shell.openExternal');
    expect(launcherWindowSource).toContain('installDesktopApplicationMenu()');
    expect(launcherWindowSource).toContain("isMac ? 'hiddenInset' : 'hidden'");
    expect(launcherWindowSource).toContain('trafficLightPosition');
  });
});

describe('preload 白名单通道与暗房双栏启动页', () => {
  it('preload.cjs 暴露阶段 3-1 具名白名单方法，不暴露通用 invoke', () => {
    const preloadSource = readFileSync(join(DESKTOP_SRC, 'preload.cjs'), 'utf8');
    for (const channel of [
      'getRecentProjects',
      'switchProject',
      'newSiteFromApp',
      'setWindowTheme',
      'pickNewSiteDirectory',
      'inspectNewSiteDirectory',
      'pickSeedFiles',
      'pickSeedDirectory',
      'pickBackupArchive',
      'restoreProject',
      'psb:project:recent',
      'psb:project:switch',
      'psb:site:new-from-app',
      'psb:window:theme',
      'psb:site:pick-new-dir',
      'psb:site:inspect-dir',
      'psb:site:pick-seed-files',
      'psb:site:pick-seed-dir',
      'psb:site:pick-backup',
      'psb:site:restore',
    ]) {
      expect(preloadSource).toContain(channel);
    }
    expect(preloadSource).toContain('platform: process.platform');
    expect(preloadSource).not.toMatch(/invoke:\s*\(/u);
  });

  it('launcher.html / launcher.css / launcher.js 为暗房双栏布局且默认选中瑞士编排画册（含 macOS 左侧避让）', () => {
    const html = readFileSync(join(DESKTOP_SRC, 'launcher.html'), 'utf8');
    const css = readFileSync(join(DESKTOP_SRC, 'launcher.css'), 'utf8');
    const js = readFileSync(join(DESKTOP_SRC, 'launcher.js'), 'utf8');

    expect(html).toContain("default-src 'none'; script-src 'self'; style-src 'self'");
    expect(html).toContain('<option value="swiss-editorial-portfolio" selected>');
    for (const templateId of [
      'swiss-editorial-portfolio',
      'soft-minimal-gallery',
      'darkroom-narrative',
      'swiss-exhibition-chronicle',
      'soft-minimal-monograph',
      'blank',
    ]) {
      expect(html).toContain(`<option value="${templateId}"`);
      expect(html).toContain(`data-template="${templateId}"`);
    }
    expect(html).toContain('id="recent-list"');
    expect(html).toContain('id="site-name"');
    expect(html).toContain('id="restore-dialog"');
    expect(css).toContain('color-scheme: dark');
    expect(css).toContain('color-scheme: light');
    expect(css).toContain('#13161d');
    expect(css).toContain('#21242b');
    expect(css).toContain('#2f6feb');
    expect(css).toContain('#e6ebf2');
    expect(css).toContain('#2563eb');
    expect(css).toContain(":root[data-platform='darwin'] .np-titlebar");
    expect(js).toContain('dataset.platform = desktop.platform');
    expect(js).toContain('getRecentProjects');
    expect(js).toContain('switchProject');
    expect(js).toContain('restoreProject');
  });

  it('desktop i18n.ts 与 launcher.js MESSAGES 保持 zh-CN/zh-TW/en/ja 四语全覆盖', () => {
    const cjkOrKana = /[\u3040-\u30ff\u4e00-\u9fff]/u;
    const launcherSrc = readFileSync(join(DESKTOP_SRC, 'launcher.js'), 'utf8');
    const startIdx = launcherSrc.indexOf('var MESSAGES = {');
    const endIdx = launcherSrc.indexOf('\n  function negotiateLocale', startIdx);
    const ctx = { result: null as unknown };
    vm.runInNewContext(
      launcherSrc.slice(startIdx, endIdx).replace(/^var MESSAGES =/, 'result ='),
      ctx,
    );
    const launcherMessages = ctx.result as Record<
      string,
      Record<string, unknown> & { templates: Record<string, Record<string, unknown>> }
    >;
    const cnKeys = Object.keys(launcherMessages['zh-CN']!).sort();
    for (const loc of DESKTOP_LOCALES) {
      expect(Object.keys(launcherMessages[loc]!).sort()).toEqual(cnKeys);
      const tpls = launcherMessages[loc]!.templates;
      expect(Object.keys(tpls).sort()).toEqual(
        Object.keys(launcherMessages['zh-CN']!.templates).sort(),
      );
      for (const tplId of Object.keys(tpls)) {
        const meta = tpls[tplId]!;
        expect(String(meta['name']).trim().length).toBeGreaterThan(0);
        expect(String(meta['cardDesc']).trim().length).toBeGreaterThan(0);
        expect(String(meta['desc']).trim().length).toBeGreaterThan(0);
        if (loc !== 'en') {
          expect(String(meta['name'])).toMatch(cjkOrKana);
          expect(String(meta['desc'])).toMatch(cjkOrKana);
        } else {
          expect(String(meta['name'])).not.toMatch(cjkOrKana);
        }
      }
      const dm = getDesktopMessages(loc);
      expect(dm.window.launcher.trim().length).toBeGreaterThan(0);
      expect(dm.notifications.buildDoneTitle.trim().length).toBeGreaterThan(0);
      expect(dm.errors.cliProjectMissingJson('/x')).toContain('/x');
    }
  });
});
