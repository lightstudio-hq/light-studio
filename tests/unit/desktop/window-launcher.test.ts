/**
 * 桌面无框外壳、快捷键保留、680×480 暗房双栏启动页与 preload 白名单单测（阶段 3-1）。
 */
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

import type { BrowserWindow } from 'electron';
import { describe, expect, it } from 'vitest';

import {
  DESKTOP_LOCALES,
  getDesktopMessages,
  readUiPrefs,
  writeUiPrefs,
} from '../../../apps/desktop/src/i18n.js';
import {
  addRecent,
  DEFAULT_DESKTOP_THEME,
  parseWindowTheme,
  readRecentFile,
  readWindowTheme,
  readWindowThemeSync,
  togglePinRecent,
  updateRecentFile,
  writeJsonAtomic,
  writeWindowTheme,
} from '../../../apps/desktop/src/session.js';
import {
  applyWindowTheme,
  applyWindowZoom,
  classifyWindowOpenUrl,
  DARKROOM_TITLEBAR_OVERLAY,
  isAllowedMainWindowUiUrl,
  isAllowedSubframeUrl,
  LIGHT_TITLEBAR_OVERLAY,
  MAC_TRAFFIC_LIGHT_POSITION,
  macTrafficLightPositionForZoom,
  MAIN_WINDOW_SIZE,
  matchWindowShortcut,
  nextZoomFactor,
  syncWindowChromeForZoom,
  titlebarOverlayForTheme,
  windowBackgroundForTheme,
} from '../../../apps/desktop/src/window.js';
import { LAUNCHER_WINDOW_SIZE } from '../../../apps/desktop/src/launcher-window.js';

const DESKTOP_SRC = join(process.cwd(), 'apps', 'desktop', 'src');

describe('桌面无框主窗口与快捷键', () => {
  it('使用 50px 工具蓝深浅 titleBarOverlay、1080 最小宽并保留刷新/开发者工具/打开/缩放快捷键', () => {
    expect(DARKROOM_TITLEBAR_OVERLAY).toEqual({
      color: '#21242b',
      symbolColor: '#e6e8ed',
      height: 50,
    });
    expect(LIGHT_TITLEBAR_OVERLAY).toEqual({
      color: '#e6ebf2',
      symbolColor: '#111827',
      height: 50,
    });
    expect(MAC_TRAFFIC_LIGHT_POSITION).toEqual({ x: 14, y: 19 });
    expect(titlebarOverlayForTheme('dark')).toEqual(DARKROOM_TITLEBAR_OVERLAY);
    expect(titlebarOverlayForTheme('light')).toEqual(LIGHT_TITLEBAR_OVERLAY);
    expect(windowBackgroundForTheme('dark')).toBe('#13161d');
    expect(windowBackgroundForTheme('light')).toBe('#f4f6fa');
    expect(MAIN_WINDOW_SIZE.minWidth).toBe(1080);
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
        type: 'keyDown',
        key: '=',
        control: true,
        meta: false,
        shift: false,
        alt: false,
      }),
    ).toBe('zoom-in');
    expect(
      matchWindowShortcut({
        type: 'keyDown',
        key: '+',
        control: true,
        meta: false,
        shift: true,
        alt: false,
      }),
    ).toBe('zoom-in');
    expect(
      matchWindowShortcut({
        type: 'keyDown',
        key: '-',
        control: true,
        meta: false,
        shift: false,
        alt: false,
      }),
    ).toBe('zoom-out');
    expect(
      matchWindowShortcut({
        type: 'keyDown',
        key: '0',
        control: true,
        meta: false,
        shift: false,
        alt: false,
      }),
    ).toBe('zoom-reset');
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

    expect(nextZoomFactor(1, 'zoom-in')).toBe(1.1);
    expect(nextZoomFactor(1, 'zoom-out')).toBe(0.9);
    expect(nextZoomFactor(1.4, 'zoom-reset')).toBe(1);
    expect(nextZoomFactor(2, 'zoom-in')).toBe(2);
    expect(nextZoomFactor(0.5, 'zoom-out')).toBe(0.5);

    // 缩放同步标题栏浮层高度与 macOS 交通灯垂直居中位置
    expect(titlebarOverlayForTheme('dark', 1.5)).toEqual({
      color: '#21242b',
      symbolColor: '#e6e8ed',
      height: 75,
    });
    expect(titlebarOverlayForTheme('light', 0.5)).toEqual({
      color: '#e6ebf2',
      symbolColor: '#111827',
      height: 25,
    });
    expect(titlebarOverlayForTheme('dark', Number.NaN)).toEqual(DARKROOM_TITLEBAR_OVERLAY);
    expect(macTrafficLightPositionForZoom(1)).toEqual(MAC_TRAFFIC_LIGHT_POSITION);
    expect(macTrafficLightPositionForZoom(1.5)).toEqual({ x: 14, y: 32 });
    expect(macTrafficLightPositionForZoom(0.5)).toEqual({ x: 14, y: 7 });
  });

  it('window-theme 持久化可安全读写、并发顺序落盘且缺损时回退暗色默认', async () => {
    expect(parseWindowTheme('{"theme":"light"}')).toBe('light');
    expect(parseWindowTheme('{"theme":"dark"}')).toBe('dark');
    expect(parseWindowTheme('{"theme":"sepia"}')).toBeNull();
    expect(parseWindowTheme('not-json')).toBeNull();

    const dir = await mkdtemp(join(tmpdir(), 'psb-window-theme-'));
    try {
      expect(await readWindowTheme(dir)).toBe(DEFAULT_DESKTOP_THEME);
      expect(readWindowThemeSync(dir)).toBe(DEFAULT_DESKTOP_THEME);
      await writeWindowTheme(dir, 'light');
      expect(await readWindowTheme(dir)).toBe('light');
      expect(readWindowThemeSync(dir)).toBe('light');
      await writeWindowTheme(dir, 'dark');
      expect(await readWindowTheme(dir)).toBe('dark');

      // 连续高频切换不触发并发 rename 冲突，且磁盘最终值严格为最后一次写入
      const nestedDir = join(dir, 'nested-profile');
      const sequence = ['light', 'dark', 'light', 'dark', 'light'] as const;
      await Promise.all(sequence.map((t) => writeWindowTheme(nestedDir, t)));
      expect(await readWindowTheme(nestedDir)).toBe('light');
      expect(readWindowThemeSync(nestedDir)).toBe('light');

      // 单次写入失败不会毒化同路径 FIFO 队列，且不残留 .tmp 临时文件
      const poisonedTarget = join(dir, 'poison-check.json');
      await mkdir(poisonedTarget, { recursive: true });
      await expect(writeJsonAtomic(poisonedTarget, { ok: false })).rejects.toThrow();
      const leftovers = (await readdir(dir)).filter((f) => f.includes('.tmp'));
      expect(leftovers).toEqual([]);
      await rm(poisonedTarget, { recursive: true, force: true });
      await writeJsonAtomic(poisonedTarget, { recovered: true });
      expect(JSON.parse(readFileSync(poisonedTarget, 'utf8'))).toEqual({ recovered: true });

      // ui-prefs 并发写入同样走原子 FIFO 队列，最终值严格等于最后一次写入
      const localeSeq = ['en', 'ja', 'zh-TW', 'zh-CN', 'ja'] as const;
      await Promise.all(localeSeq.map((loc) => writeUiPrefs(nestedDir, loc)));
      expect(await readUiPrefs(nestedDir)).toBe('ja');

      // recent.json 并发读-改-写串行化：同时新增并置顶多个站点不会互相覆盖丢失更新
      const recentDir = join(dir, 'recent-race');
      const siteA = join(dir, 'site-a');
      const siteB = join(dir, 'site-b');
      const recentResults = await Promise.all([
        updateRecentFile(recentDir, (entries) => addRecent(entries, siteA)),
        updateRecentFile(recentDir, (entries) => addRecent(entries, siteB)),
        updateRecentFile(recentDir, (entries) => togglePinRecent(entries, siteA)),
      ]);
      expect(recentResults.every((res) => res.ok)).toBe(true);
      const finalRecent = await readRecentFile(recentDir);
      expect(finalRecent).toHaveLength(2);
      expect(finalRecent.find((e) => e.root === siteA)?.pinned).toBe(true);
      expect(finalRecent.some((e) => e.root === siteB)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('applyWindowZoom / syncWindowChromeForZoom：已销毁窗口安全早退，存活窗口按实时主题与缩放同步浮层', () => {
    // 已销毁窗口不得访问 webContents，防止 Electron 抛 Object has been destroyed
    let accessedWebContents = false;
    const destroyedWin = {
      isDestroyed: () => true,
      get webContents() {
        accessedWebContents = true;
        throw new Error('Object has been destroyed');
      },
    } as unknown as BrowserWindow;
    expect(applyWindowZoom(destroyedWin, 'zoom-in', 'dark')).toBe(1);
    expect(() => syncWindowChromeForZoom(destroyedWin, 'dark')).not.toThrow();
    expect(accessedWebContents).toBe(false);

    // 存活窗口：先切换浅色主题，再缩放与 did-finish-load 复同步，overlay/trafficLight 均保持一致
    let zoom = 1;
    let lastBg = '';
    let lastOverlay: unknown = null;
    let lastTrafficPos: unknown = null;
    const liveWin = {
      isDestroyed: () => false,
      setBackgroundColor: (bg: string) => {
        lastBg = bg;
      },
      setTitleBarOverlay: (overlay: unknown) => {
        lastOverlay = overlay;
      },
      setWindowButtonPosition: (pos: unknown) => {
        lastTrafficPos = pos;
      },
      webContents: {
        isDestroyed: () => false,
        getZoomFactor: () => zoom,
        setZoomFactor: (next: number) => {
          zoom = next;
        },
      },
    } as unknown as BrowserWindow;

    applyWindowTheme(liveWin, 'light');
    expect(lastBg).toBe('#f4f6fa');
    const zoomed = applyWindowZoom(liveWin, 'zoom-in', 'dark');
    expect(zoomed).toBe(1.1);
    if (process.platform === 'darwin') {
      expect(lastTrafficPos).toEqual(macTrafficLightPositionForZoom(1.1));
    } else {
      expect(lastOverlay).toEqual(titlebarOverlayForTheme('light', 1.1));
    }

    // 模拟 Chromium 重载恢复持久缩放 1.5 后触发 did-finish-load 复同步
    zoom = 1.5;
    syncWindowChromeForZoom(liveWin, 'dark');
    if (process.platform === 'darwin') {
      expect(lastTrafficPos).toEqual(macTrafficLightPositionForZoom(1.5));
    } else {
      expect(lastOverlay).toEqual(titlebarOverlayForTheme('light', 1.5));
    }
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
    expect(classifyWindowOpenUrl('https://user:pass@example.com/path', uiUrl)).toEqual({
      kind: 'deny',
    });
    expect(classifyWindowOpenUrl('https://example.com/\r\ninjected', uiUrl)).toEqual({
      kind: 'deny',
    });
    expect(classifyWindowOpenUrl('', uiUrl)).toEqual({
      kind: 'deny',
    });
  });

  it('C-1：isAllowedMainWindowUiUrl / isAllowedSubframeUrl 阻断主窗口落入 /api/* 并严控子帧白名单与预览令牌注入', () => {
    const uiUrl = 'http://127.0.0.1:4317/';

    // 主窗口仅允许同源非 /api 界面路径
    expect(isAllowedMainWindowUiUrl('http://127.0.0.1:4317/', uiUrl)).toBe(true);
    expect(isAllowedMainWindowUiUrl('http://127.0.0.1:4317/?lang=zh-CN#pages', uiUrl)).toBe(true);
    expect(isAllowedMainWindowUiUrl('http://127.0.0.1:4317/index.html', uiUrl)).toBe(true);
    expect(
      isAllowedMainWindowUiUrl(
        'http://127.0.0.1:4317/admin/?lang=en',
        'http://127.0.0.1:4317/admin/',
      ),
    ).toBe(true);
    expect(
      isAllowedMainWindowUiUrl('http://127.0.0.1:4317/other', 'http://127.0.0.1:4317/admin/'),
    ).toBe(false);

    // 拒绝所有同源 /api 与 /api/* 路径（含大小写、双斜杠、百分号编码、点段穿越）
    for (const blockedMain of [
      'http://127.0.0.1:4317/api',
      'http://127.0.0.1:4317/api/',
      'http://127.0.0.1:4317/api/preview/zh-CN/',
      'http://127.0.0.1:4317/api/blocks/preview/swiss-editorial/hero/1.0.0',
      'http://127.0.0.1:4317/api/ai/prototypes/proto-1/preview',
      'http://127.0.0.1:4317/API/preview/zh-CN/',
      'http://127.0.0.1:4317/%61pi/preview/zh-CN/',
      'http://127.0.0.1:4317//api/preview/zh-CN/',
      'http://127.0.0.1:4317/foo/../api/preview/zh-CN/',
      'http://127.0.0.1:4317/api%2fpreview/zh-CN/',
      'http://127.0.0.1:4318/',
      'https://evil.example/',
      'http://user:pass@127.0.0.1:4317/',
      'http://127.0.0.1:4317/\r\n',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'about:blank',
      '/relative-only',
      '',
    ]) {
      expect(isAllowedMainWindowUiUrl(blockedMain, uiUrl), blockedMain).toBe(false);
    }

    // 子帧仅放行 about:blank / about:srcdoc 与明确同源受控预览路由
    for (const allowedSubframe of [
      'about:blank',
      'about:srcdoc',
      'http://127.0.0.1:4317/api/preview/zh-CN/',
      'http://127.0.0.1:4317/api/preview/en/works/1/?v=2',
      'http://127.0.0.1:4317/api/blocks/preview/swiss-editorial/hero/1.0.0?tone=dark',
      'http://127.0.0.1:4317/api/blocks/preview-composition/swiss-editorial/comp-1?tone=light',
      'http://127.0.0.1:4317/api/blocks/preview-starter/swiss-editorial-portfolio?tone=dark',
      'http://127.0.0.1:4317/api/ai/prototypes/proto-1/preview?tone=dark',
    ]) {
      expect(isAllowedSubframeUrl(allowedSubframe, uiUrl), allowedSubframe).toBe(true);
    }

    for (const blockedSubframe of [
      'http://127.0.0.1:4317/',
      'http://127.0.0.1:4317/api/state',
      'http://127.0.0.1:4317/api/deploy/overview',
      'http://127.0.0.1:4317/api/ai/prototypes/proto-1/assets/photo-1.webp',
      'http://127.0.0.1:4317/api/ai/prototypes/../preview',
      'http://127.0.0.1:4317/api/preview/%2e%2e/secret',
      'http://127.0.0.1:4318/api/preview/zh-CN/',
      'https://evil.example/api/preview/zh-CN/',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<h1>x</h1>',
      'blob:http://127.0.0.1:4317/0000-0000',
      '',
    ]) {
      expect(isAllowedSubframeUrl(blockedSubframe, uiUrl), blockedSubframe).toBe(false);
    }

    // 静态核对 window.ts 与 main.ts 全部主帧导航、子帧导航、IPC 验真与主帧令牌跳过逻辑
    const windowSource = readFileSync(join(DESKTOP_SRC, 'window.ts'), 'utf8');
    const mainSource = readFileSync(join(DESKTOP_SRC, 'main.ts'), 'utf8');
    expect(windowSource).toContain('if (!isAllowedMainWindowUiUrl(url, uiUrl))');
    expect(windowSource).toContain('if (!isAllowedSubframeUrl(details.url, uiUrl))');
    expect(windowSource).toContain('if (!isAllowedMainWindowUiUrl(details.url, uiUrl))');
    expect(mainSource).toContain('return isAllowedMainWindowUiUrl(frameUrl, session.uiUrl);');
    expect(mainSource).toContain("details.resourceType === 'mainFrame'");
    expect(mainSource).toContain('details.webContentsId === mainWindow.webContents.id');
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
    expect(windowSource).toContain('setZoomFactor');
    expect(windowSource).toContain('MAC_TRAFFIC_LIGHT_POSITION');
    expect(windowSource).toContain("'zoom-changed'");
    expect(windowSource).toContain("'did-finish-load'");
    expect(windowSource).toContain('syncWindowChromeForZoom');
    expect(launcherWindowSource).toContain('installDesktopApplicationMenu()');
    expect(launcherWindowSource).toContain("isMac ? 'hiddenInset' : 'hidden'");
    expect(launcherWindowSource).toContain('trafficLightPosition');
    expect(launcherWindowSource).toContain('page-title-updated');
    expect(launcherWindowSource).toContain('windowBackgroundForTheme');
    expect(launcherWindowSource).toContain('will-frame-navigate');
    expect(launcherWindowSource).toContain('applyWindowZoom');
    expect(launcherWindowSource).toContain("'zoom-changed'");
    expect(launcherWindowSource).toContain("'did-finish-load'");
    expect(launcherWindowSource).toContain('syncWindowChromeForZoom');
    expect(launcherWindowSource).toContain('clampInitialWindowSize');
    expect(launcherWindowSource).toContain('keepWindowOnDisplays');

    // 启动页点击最近站点走 psb:project:switch，IPC 守门必须允许 launcher、统一走 enterSessionFromLauncher 且防重入
    const mainSource = readFileSync(join(DESKTOP_SRC, 'main.ts'), 'utf8');
    expect(mainSource).toMatch(
      /ipcMain\.handle\(\s*'psb:project:switch'[\s\S]*?assertTrustedIpc\(event,\s*\{\s*allowLauncher:\s*true\s*\}\)/u,
    );
    expect(mainSource).toMatch(
      /if\s*\(fromLauncher\)\s*\{\s*const result = await enterSessionFromLauncher\(abs\);/u,
    );
    // psb:ui-lang:set 必须先同步应用到壳层再写盘，避免高频切换语言逆序回弹
    expect(mainSource).toMatch(
      /ipcMain\.handle\('psb:ui-lang:set'[\s\S]*?applyLocaleToShell\(next,\s*event\.sender\);\s*await writeUiPrefs/u,
    );
    // switchProject 必须在 await isProjectRootDir 之前同步锁定 fromLauncher 与互斥标记
    expect(mainSource).toMatch(
      /const fromLauncher =[\s\S]*?projectSwitchInFlight = true;[\s\S]*?isProjectRootDir/u,
    );
    expect(mainSource).toMatch(
      /async function restartSession[\s\S]*?if \(booting \|\| restartingSession\) \{\s*return false;[\s\S]*?await startSession\(projectRoot\);\s*closeLauncher\(\);/u,
    );
    // handleSecondInstance 必须持 projectSwitchInFlight 互斥、校验非空 trim，且不得在 restartSession 前提前污染 state.projectRoot
    expect(mainSource).toMatch(
      /async function handleSecondInstance[\s\S]*?projectSwitchInFlight = true;[\s\S]*?switched = await restartSession\(abs\);[\s\S]*?finally \{\s*projectSwitchInFlight = false;/u,
    );
    expect(mainSource).not.toMatch(
      /async function handleSecondInstance[\s\S]*?state\.projectRoot = abs;/u,
    );
    // refreshTrayMenu 必须按递增序号丢弃过期异步读取；macOS activate 在启动/重启途中不得误弹启动页
    expect(mainSource).toMatch(
      /async function refreshTrayMenu[\s\S]*?const seq = \+\+trayRefreshSeq;[\s\S]*?seq !== trayRefreshSeq/u,
    );
    expect(mainSource).toMatch(
      /app\.on\('activate'[\s\S]*?if \(booting \|\| restartingSession\) \{\s*return;\s*\}[\s\S]*?activatingMainWindow/u,
    );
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
    expect(html).toContain("font-src 'self'");
    expect(html).toContain('<option value="swiss-editorial-portfolio" selected>');
    expect(html).toContain('已选：瑞士编排画册 · 简体中文');
    expect(html).not.toContain('id="tpl-preview-cancel"');
    expect(html).not.toContain('width="15"');
    expect(html).toContain('class="np-seg-indicator"');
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
    expect(css).toContain('#1d4ed8');
    expect(css).not.toContain('MiSans');
    expect(css).toContain('@font-face');
    expect(css).toContain('./fonts/PlusJakartaSans-Latin-VF.woff2');
    expect(css).toContain('./fonts/PlusJakartaSans-LatinExt-VF.woff2');
    expect(css).toContain('./fonts/JetBrainsMono-Latin-VF.woff2');
    expect(existsSync(join(DESKTOP_SRC, 'fonts', 'PlusJakartaSans-Latin-VF.woff2'))).toBe(true);
    expect(existsSync(join(DESKTOP_SRC, 'fonts', 'PlusJakartaSans-LatinExt-VF.woff2'))).toBe(true);
    expect(existsSync(join(DESKTOP_SRC, 'fonts', 'JetBrainsMono-Latin-VF.woff2'))).toBe(true);
    expect(css).toContain(':root:lang(ja)');
    expect(css).toContain(':root:lang(zh-TW)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('@media (prefers-contrast: more)');
    expect(css).toContain('@media (prefers-reduced-transparency: reduce)');
    expect(css).toContain('@media (forced-colors: active)');
    expect(css).toContain('.np-tpl-card.is-selected:focus-visible');
    expect(css).toContain(":root[data-platform='win32'] .np-titlebar");
    expect(css).toContain(":root[data-platform='linux'] .np-titlebar");
    expect(css).toContain('[hidden]');
    expect(css).toContain('.np-seg-indicator');
    expect(css).toContain(":root[data-platform='darwin'] .np-titlebar");
    // 三个隐藏镜像 <select> 均不可被 Tab 聚焦且对屏幕阅读器隐藏
    expect(html).toMatch(/id="site-template"[\s\S]*?tabindex="-1"[\s\S]*?aria-hidden="true"/u);
    expect(html).toMatch(/id="ui-lang-select"[\s\S]*?tabindex="-1"[\s\S]*?aria-hidden="true"/u);
    expect(html).toMatch(/id="site-source-locale"[\s\S]*?tabindex="-1"[\s\S]*?aria-hidden="true"/u);
    expect(html).toMatch(/id="restore-error"[\s\S]*?role="alert"/u);
    expect(js).toContain('dataset.platform = desktop.platform');
    expect(js).toContain('getRecentProjects');
    expect(js).toContain('switchProject');
    expect(js).toContain('restoreProject');
    expect(js).toContain('bindDialogBackdropClose');
    expect(js).toContain('updateLocaleSegIndicator');
    expect(js).not.toContain('柔雾胶囊按钮');
    expect(js).toContain('+ 英語を追加');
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

  it('DCI-03：launcher.js 模板卡片 keydown 在事件来自预览按钮时跳过卡片处理', () => {
    const launcherSrc = readFileSync(join(DESKTOP_SRC, 'launcher.js'), 'utf8');
    const startIdx = launcherSrc.indexOf(
      '  for (var i = 0; i < templateCards.length; i += 1) {\n    (function (card) {',
    );
    const endIdx = launcherSrc.indexOf('\n  for (var j = 0; j < previewButtons.length;', startIdx);
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);

    class FakeElement {
      private readonly matchesPreview: boolean;
      constructor(matchesPreview: boolean) {
        this.matchesPreview = matchesPreview;
      }
      closest(selector: string): FakeElement | null {
        return selector === '[data-preview-template]' && this.matchesPreview ? this : null;
      }
    }

    type Handler = (event: { target: unknown; key: string; preventDefault: () => void }) => void;
    const makeCard = (tpl: string) => {
      const listeners = new Map<string, Handler>();
      return {
        tpl,
        focused: 0,
        addEventListener(type: string, fn: Handler) {
          listeners.set(type, fn);
        },
        getAttribute(name: string) {
          return name === 'data-template' ? tpl : null;
        },
        focus() {
          this.focused += 1;
        },
        fire(type: string, target: unknown, key: string) {
          let prevented = false;
          listeners.get(type)?.({
            target,
            key,
            preventDefault() {
              prevented = true;
            },
          });
          return prevented;
        },
      };
    };

    const card0 = makeCard('swiss-editorial-portfolio');
    const card1 = makeCard('soft-minimal-gallery');
    const selected: string[] = [];
    vm.runInNewContext(launcherSrc.slice(startIdx, endIdx), {
      Element: FakeElement,
      busy: false,
      templateCards: [card0, card1],
      syncTemplateSelection(tpl: string) {
        selected.push(tpl);
      },
    });

    const previewBtn = new FakeElement(true);
    expect(card0.fire('keydown', previewBtn, 'Enter')).toBe(false);
    expect(card0.fire('keydown', previewBtn, ' ')).toBe(false);
    expect(card0.fire('keydown', previewBtn, 'ArrowRight')).toBe(false);
    expect(selected).toEqual([]);
    expect(card1.focused).toBe(0);

    const cardTarget = new FakeElement(false);
    expect(card0.fire('keydown', cardTarget, 'Enter')).toBe(true);
    expect(card0.fire('keydown', cardTarget, 'ArrowRight')).toBe(true);
    expect(selected).toEqual(['swiss-editorial-portfolio', 'soft-minimal-gallery']);
    expect(card1.focused).toBe(1);
  });

  it('DCI-11：备份归档原生文件选择器仅放行 .tar.gz 与 .tgz', () => {
    const mainSource = readFileSync(join(DESKTOP_SRC, 'main.ts'), 'utf8');
    expect(mainSource).toContain(
      "filters: [{ name: dialogs.backupArchiveFilterName, extensions: ['tar.gz', 'tgz'] }]",
    );
    expect(mainSource).not.toContain("extensions: ['tar.gz', 'tgz', 'gz']");
  });

  it('视频 10 条规范（V2-01..V2-10）与 ADR-0123 Phosphor 图标统一：零渐变、零滚动跳动、无双层框、字号收敛与真实空态', () => {
    const html = readFileSync(join(DESKTOP_SRC, 'launcher.html'), 'utf8');
    const css = readFileSync(join(DESKTOP_SRC, 'launcher.css'), 'utf8');
    const js = readFileSync(join(DESKTOP_SRC, 'launcher.js'), 'utf8');

    // V2-01: 启动器样式零装饰性渐变与发光
    expect(css).not.toMatch(/(linear|radial|conic)-gradient\(/u);
    expect(css).not.toContain('text-shadow');

    // V2-02 + ADR-0123 (#46): 所有 UI 内联 SVG（除 64x64 品牌标志外）统一 Phosphor 256x256 / fill="currentColor" / 偶数尺寸（14/16/18/20）
    const svgTags = html.match(/<svg[\s\S]*?>/gu) ?? [];
    const uiSvgs = svgTags.filter((tag) => !tag.includes('viewBox="0 0 64 64"'));
    expect(uiSvgs.length).toBeGreaterThanOrEqual(10);
    for (const tag of uiSvgs) {
      expect(tag).toContain('viewBox="0 0 256 256"');
      expect(tag).toContain('fill="currentColor"');
      expect(tag).toContain('aria-hidden="true"');
      expect(tag).toContain('focusable="false"');
      expect(tag).toMatch(/width="(14|16|18|20)"/u);
      expect(tag).toMatch(/height="(14|16|18|20)"/u);
    }
    expect(html).not.toContain('viewBox="0 0 16 16"');
    expect(html).not.toContain('viewBox="0 0 24 24"');
    expect(js).not.toContain("'0 0 16 16'");
    expect(js).not.toContain("'0 0 24 24'");
    expect(js).toContain("'0 0 256 256'");
    expect(js).toContain('PH_SUN_PATH');
    expect(js).toContain('PH_MOON_PATH');
    expect(js).toContain('PH_PIN_REGULAR_PATH');
    expect(js).toContain('PH_PIN_FILL_PATH');
    expect(js).toContain('PH_X_PATH');

    // V2-03: 所有纵向滚动容器配置 scrollbar-gutter: stable
    expect(css).toMatch(/\.np-recent-list\s*\{[\s\S]*?scrollbar-gutter:\s*stable;/u);
    expect(css).toMatch(/\.np-scroll\s*\{[\s\S]*?scrollbar-gutter:\s*stable;/u);
    expect(css).toMatch(/\.np-dialog-body\s*\{[\s\S]*?scrollbar-gutter:\s*stable;/u);

    // V2-04: 分段滑块与预览标签去内框，消除框套框
    expect(css).toMatch(/\.np-seg-indicator\s*\{[\s\S]*?border:\s*none;/u);
    expect(css).toMatch(/\.np-preview-pages li\s*\{[\s\S]*?border:\s*none;/u);

    // V2-07: 所有 font-size 声明严格收敛至 {12px, 14px, 16px, 20px, 24px}
    const allowedFontSizes = new Set(['12px', '14px', '16px', '20px', '24px']);
    const fontSizeMatches = [...css.matchAll(/font-size:\s*([^;]+);/gu)];
    expect(fontSizeMatches.length).toBeGreaterThan(15);
    for (const match of fontSizeMatches) {
      expect(allowedFontSizes.has(match[1]!.trim())).toBe(true);
    }

    // V2-08: 本地 YYYY-MM-DD HH:mm 日期格式化、统一文件体积与等宽数字
    expect(js).toContain('function formatLocalDateTime');
    expect(js).toContain('function formatBytes');
    expect(css).toMatch(/\.np-recent-time\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums;/u);
    expect(css).toMatch(/\.np-restore-step\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums;/u);

    // V2-09: 移除预填虚构站名与虚构人名
    expect(html).not.toContain('value="光影纪事"');
    expect(html).not.toContain('林晚');
    expect(js).not.toContain('siteNameDefault');
    expect(js).not.toContain('光影纪事');
    expect(js).not.toContain('光影紀事');
    expect(js).not.toContain('Light & Frame');
    expect(js).not.toContain('光と影のノート');
    expect(js).not.toContain('林晚');
    expect(js).not.toContain('Alex Lin');
    expect(js).not.toContain('林 蓮');

    // V2-10: 顶栏语言分段器、双语开关 role="switch"、模板 radiogroup 与弹窗 Phosphor X 关闭图标
    expect(html).toContain('data-psb="launcher-ui-lang-seg"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('data-psb="launcher-site-bilingual"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('id="tpl-preview-close"');
    expect(html).toContain('id="restore-close"');
    expect(html).toContain('M205.66,194.34a8,8,0,0,1-11.32,11.32');
  });
});
