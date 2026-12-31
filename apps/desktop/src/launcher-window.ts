/**
 * 首启/新建启动页窗口（阶段 U2 升级为 980×680 工具蓝无框双栏启动窗口 + C4-Mac 适配）。
 */
import { fileURLToPath } from 'node:url';

import { BrowserWindow, screen } from 'electron';

import { DEFAULT_DESKTOP_LOCALE, getDesktopMessages, type DesktopLocale } from './i18n.js';
import { DEFAULT_DESKTOP_THEME, type DesktopTheme } from './session.js';
import {
  applyWindowZoom,
  clampInitialWindowSize,
  installDesktopApplicationMenu,
  keepWindowOnDisplays,
  MAC_TRAFFIC_LIGHT_POSITION,
  matchWindowShortcut,
  registerWindowTheme,
  resolveDesktopWindowIconPath,
  syncWindowChromeForZoom,
  titlebarOverlayForTheme,
  windowBackgroundForTheme,
} from './window.js';

export const LAUNCHER_WINDOW_SIZE = {
  width: 980,
  height: 680,
  minWidth: 840,
  minHeight: 580,
} as const;

export function createLauncherWindow(
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
  theme: DesktopTheme = DEFAULT_DESKTOP_THEME,
): BrowserWindow {
  installDesktopApplicationMenu();
  const iconPath = resolveDesktopWindowIconPath();
  const isMac = process.platform === 'darwin';
  const primaryWorkArea =
    typeof screen?.getPrimaryDisplay === 'function' ? screen.getPrimaryDisplay().workArea : null;
  const initialSize = clampInitialWindowSize(LAUNCHER_WINDOW_SIZE, primaryWorkArea);

  const win = new BrowserWindow({
    title: getDesktopMessages(locale).window.launcher,
    ...(iconPath === undefined ? {} : { icon: iconPath }),
    width: initialSize.width,
    height: initialSize.height,
    minWidth: initialSize.minWidth,
    minHeight: initialSize.minHeight,
    backgroundColor: windowBackgroundForTheme(theme),
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: MAC_TRAFFIC_LIGHT_POSITION }
      : { titleBarOverlay: titlebarOverlayForTheme(theme), autoHideMenuBar: true }),
    show: false,
    resizable: true,
    maximizable: true,
    fullscreenable: false,
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  registerWindowTheme(win, theme);
  keepWindowOnDisplays(win, LAUNCHER_WINDOW_SIZE);

  if (!isMac) {
    win.setMenu(null);
  }

  // 防止 launcher.html 固定 <title> 在非简体中文语言下覆写原生窗口标题栏。
  win.on('page-title-updated', (event) => {
    event.preventDefault();
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  // 启动页没有站内链接：任何导航或新窗口一律拒绝。
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  win.webContents.on('will-frame-navigate', (details) => {
    details.preventDefault();
  });

  // 去除原生菜单条后，启动页同步保留缩放快捷键（Ctrl+= / Ctrl+- / Ctrl+0）与滚轮缩放同步。
  win.webContents.on('before-input-event', (event, input) => {
    const action = matchWindowShortcut(input);
    if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-reset') {
      event.preventDefault();
      applyWindowZoom(win, action, theme);
    }
  });
  win.webContents.on('zoom-changed', (_event, zoomDirection) => {
    applyWindowZoom(win, zoomDirection === 'in' ? 'zoom-in' : 'zoom-out', theme);
  });
  win.webContents.on('did-finish-load', () => {
    syncWindowChromeForZoom(win, theme);
  });

  void win
    .loadFile(fileURLToPath(new URL('./launcher.html', import.meta.url)), {
      query: { lang: locale, theme },
    })
    .catch(() => undefined);
  return win;
}
