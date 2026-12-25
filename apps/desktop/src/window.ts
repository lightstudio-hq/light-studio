/**
 * 主窗口与无框一体化外壳配置（ADR-0028 / D-150 安全基线 + 阶段 3-1 40px 顶栏）。
 *
 * - D-150：`contextIsolation` / `sandbox` 开、`nodeIntegration` 关；新开窗口一律 deny；
 *   导航只放行本机 UI 这一个源。preload 是 `src/preload.cjs`。
 * - 阶段 3-1：移除原生「文件 / 视图」菜单条，采用 `titleBarStyle: 'hidden'` +
 *   `40px` 暗房 `titleBarOverlay`（保留 Windows 原生最小化/最大化/关闭按钮及贴靠），
 *   通过 `before-input-event` 保留 `Ctrl+R` / `F12` / `Ctrl+O` 快捷键。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BrowserWindow, Menu, screen, shell, type Input } from 'electron';

import { DEFAULT_DESKTOP_LOCALE, formatStudioWindowTitle, type DesktopLocale } from './i18n.js';
import type { WindowBounds } from './session.js';

/** 主进程里流转的「当前会话状态」：项目根随会话更新（S3 起由 main 维护）。 */
export interface ShellState {
  projectRoot: string | null;
}

/** 窗口回调：快捷键动作转回 main 处理（选目录 + 重启会话 / 关窗收托盘）。 */
export interface WindowHandlers {
  onOpenProject: () => void;
  /** true = 拦截关闭并隐藏（托盘可用且不在退出）；false = 正常关闭。 */
  shouldHideOnClose: () => boolean;
  readonly locale?: DesktopLocale;
  readonly siteName?: string | null;
  readonly initialBounds?: WindowBounds | null;
  readonly onBoundsChange?: (bounds: WindowBounds) => void;
}

export interface DisplayWorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const MIN_VISIBLE_OVERLAP_WIDTH = 100;
const MIN_VISIBLE_OVERLAP_HEIGHT = 60;

/**
 * 校验并钳位窗口位置尺寸，确保窗口至少部分落在当前可用显示器工作区内（避免断开外接屏后窗口跑出屏幕）。
 */
export function validateWindowBounds(
  bounds: WindowBounds | null | undefined,
  displays: readonly DisplayWorkArea[],
): WindowBounds | null {
  if (bounds === null || bounds === undefined || displays.length === 0) {
    return null;
  }
  if (
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height)
  ) {
    return null;
  }
  const rawW = Math.round(bounds.width);
  const rawH = Math.round(bounds.height);
  if (rawW < MAIN_WINDOW_SIZE.minWidth || rawH < MAIN_WINDOW_SIZE.minHeight) {
    return null;
  }
  const x = Math.round(bounds.x);
  const y = Math.round(bounds.y);
  let matched: DisplayWorkArea | null = null;
  let bestOverlapArea = 0;
  for (const area of displays) {
    const overlapW = Math.min(x + rawW, area.x + area.width) - Math.max(x, area.x);
    const overlapH = Math.min(y + rawH, area.y + area.height) - Math.max(y, area.y);
    if (overlapW >= MIN_VISIBLE_OVERLAP_WIDTH && overlapH >= MIN_VISIBLE_OVERLAP_HEIGHT) {
      const overlapArea = overlapW * overlapH;
      if (overlapArea > bestOverlapArea) {
        bestOverlapArea = overlapArea;
        matched = area;
      }
    }
  }
  if (matched === null) {
    return null;
  }
  const width = Math.min(
    Math.max(rawW, MAIN_WINDOW_SIZE.minWidth),
    Math.max(matched.width, MAIN_WINDOW_SIZE.minWidth),
  );
  const height = Math.min(
    Math.max(rawH, MAIN_WINDOW_SIZE.minHeight),
    Math.max(matched.height, MAIN_WINDOW_SIZE.minHeight),
  );
  const maxX = Math.max(matched.x, matched.x + matched.width - width);
  const maxY = Math.max(matched.y, matched.y + matched.height - height);
  const clampedX = Math.max(matched.x, Math.min(x, maxX));
  const clampedY = Math.max(matched.y, Math.min(y, maxY));
  return {
    x: clampedX,
    y: clampedY,
    width,
    height,
    maximized: bounds.maximized === true,
  };
}

export const MAIN_WINDOW_SIZE = {
  width: 1280,
  height: 820,
  minWidth: 900,
  minHeight: 600,
} as const;
export const DARKROOM_TITLEBAR_OVERLAY = {
  color: '#21242b',
  symbolColor: '#e6e8ed',
  height: 42,
} as const;

export const LIGHT_TITLEBAR_OVERLAY = {
  color: '#e6ebf2',
  symbolColor: '#111827',
  height: 42,
} as const;

export function titlebarOverlayForTheme(theme: 'dark' | 'light'): {
  readonly color: string;
  readonly symbolColor: string;
  readonly height: number;
} {
  return theme === 'light' ? LIGHT_TITLEBAR_OVERLAY : DARKROOM_TITLEBAR_OVERLAY;
}

export type WindowShortcutAction = 'reload' | 'toggle-devtools' | 'open-project' | null;

/** 无原生菜单条下保留的核心窗口快捷键（纯函数，供单测直接验证）。 */
export function matchWindowShortcut(
  input: Pick<Input, 'type' | 'key' | 'control' | 'meta' | 'shift' | 'alt'>,
): WindowShortcutAction {
  if (input.type !== 'keyDown') {
    return null;
  }
  const mod = input.control || input.meta;
  const key = input.key.toLowerCase();
  if (key === 'f12' && !mod && !input.alt && !input.shift) {
    return 'toggle-devtools';
  }
  if (mod && input.shift && key === 'i' && !input.alt) {
    return 'toggle-devtools';
  }
  if (mod && !input.shift && !input.alt && key === 'r') {
    return 'reload';
  }
  if (mod && !input.shift && !input.alt && key === 'o') {
    return 'open-project';
  }
  return null;
}

export function withUiLanguageParam(uiUrl: string, locale: DesktopLocale): string {
  try {
    const parsed = new URL(uiUrl);
    const existing = parsed.searchParams.get('lang');
    if (existing === null || existing.trim() === '') {
      parsed.searchParams.set('lang', locale);
    }
    return parsed.toString();
  } catch {
    return uiUrl;
  }
}

export function resolveDesktopWindowIconPath(): string | undefined {
  const candidates = [
    typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0
      ? join(process.resourcesPath, 'icon.png')
      : '',
    fileURLToPath(new URL('../build/icon.png', import.meta.url)),
  ];
  for (const candidate of candidates) {
    if (candidate !== '' && existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

export function installDesktopApplicationMenu(platform: NodeJS.Platform = process.platform): void {
  if (platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
    );
    return;
  }
  Menu.setApplicationMenu(null);
}

export type WindowOpenClassification =
  | { readonly kind: 'local-preview'; readonly url: string }
  | { readonly kind: 'external'; readonly url: string }
  | { readonly kind: 'deny' };

const PATH_TRAVERSAL_RE = /(?:%2e|%2f|%5c|\.\.|\\)/iu;

/**
 * 校验从渲染进程窗口触发的新窗口 / 外链请求（ADR-0028 安全边界）：
 * - 仅放行 `http:` / `https:`，拒绝 `file:`、`javascript:`、`data:` 等危险协议；
 * - 同源仅放行本地预览路径 `/api/preview/...`（无路径穿越）到独立无 preload 预览窗；
 * - 非同源 `http:` / `https:` 转交系统默认浏览器 `shell.openExternal`。
 */
export function classifyWindowOpenUrl(rawUrl: string, uiUrl: string): WindowOpenClassification {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return { kind: 'deny' };
  }
  let uiOrigin: string;
  try {
    uiOrigin = new URL(uiUrl).origin;
  } catch {
    return { kind: 'deny' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, uiOrigin);
  } catch {
    return { kind: 'deny' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { kind: 'deny' };
  }
  if (parsed.origin === uiOrigin) {
    const rawPathPart = rawUrl.split('?')[0]?.split('#')[0] ?? '';
    if (PATH_TRAVERSAL_RE.test(rawPathPart) || PATH_TRAVERSAL_RE.test(parsed.pathname)) {
      return { kind: 'deny' };
    }
    if (parsed.pathname === '/api/preview' || parsed.pathname.startsWith('/api/preview/')) {
      return { kind: 'local-preview', url: parsed.toString() };
    }
    return { kind: 'deny' };
  }
  return { kind: 'external', url: parsed.toString() };
}

let previewWindow: BrowserWindow | null = null;

function openLocalPreviewWindow(previewUrl: string, uiUrl: string, locale: DesktopLocale): void {
  if (previewWindow !== null && !previewWindow.isDestroyed()) {
    if (previewWindow.isMinimized()) {
      previewWindow.restore();
    }
    previewWindow.focus();
    void previewWindow.loadURL(previewUrl);
    return;
  }
  const iconPath = resolveDesktopWindowIconPath();
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    title: formatStudioWindowTitle(locale),
    ...(iconPath === undefined ? {} : { icon: iconPath }),
    width: MAIN_WINDOW_SIZE.width,
    height: 860,
    minWidth: 420,
    minHeight: 540,
    backgroundColor: '#13161d',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (!isMac) {
    win.setMenu(null);
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    const classified = classifyWindowOpenUrl(url, uiUrl);
    if (classified.kind === 'external') {
      void shell.openExternal(classified.url);
    } else if (classified.kind === 'local-preview') {
      openLocalPreviewWindow(classified.url, uiUrl, locale);
    }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (classifyWindowOpenUrl(url, uiUrl).kind !== 'local-preview') {
      event.preventDefault();
    }
  });
  win.webContents.on('will-frame-navigate', (details) => {
    if (classifyWindowOpenUrl(details.url, uiUrl).kind !== 'local-preview') {
      details.preventDefault();
    }
  });
  win.on('closed', () => {
    if (previewWindow === win) {
      previewWindow = null;
    }
  });
  previewWindow = win;
  void win.loadURL(previewUrl);
}

export function createMainWindow(
  _state: ShellState,
  uiUrl: string,
  handlers: WindowHandlers,
): BrowserWindow {
  installDesktopApplicationMenu();

  const locale = handlers.locale ?? DEFAULT_DESKTOP_LOCALE;
  const initialTitle = formatStudioWindowTitle(locale, handlers.siteName);
  const iconPath = resolveDesktopWindowIconPath();
  const isMac = process.platform === 'darwin';
  const workAreas = screen.getAllDisplays().map((display) => display.workArea);
  const validatedBounds = validateWindowBounds(handlers.initialBounds, workAreas);

  const win = new BrowserWindow({
    title: initialTitle,
    ...(iconPath === undefined ? {} : { icon: iconPath }),
    ...(validatedBounds === null
      ? {
          width: MAIN_WINDOW_SIZE.width,
          height: MAIN_WINDOW_SIZE.height,
        }
      : {
          x: validatedBounds.x,
          y: validatedBounds.y,
          width: validatedBounds.width,
          height: validatedBounds.height,
        }),
    minWidth: MAIN_WINDOW_SIZE.minWidth,
    minHeight: MAIN_WINDOW_SIZE.minHeight,
    backgroundColor: '#21242b',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 14, y: 14 } }
      : { titleBarOverlay: DARKROOM_TITLEBAR_OVERLAY, autoHideMenuBar: true }),
    show: false,
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  let boundsTimer: ReturnType<typeof setTimeout> | null = null;
  const emitBounds = (): void => {
    if (handlers.onBoundsChange === undefined || win.isDestroyed() || win.isMinimized()) {
      return;
    }
    const maximized = win.isMaximized();
    const rect = maximized ? win.getNormalBounds() : win.getBounds();
    handlers.onBoundsChange({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      maximized,
    });
  };
  const scheduleBoundsSave = (): void => {
    if (handlers.onBoundsChange === undefined) {
      return;
    }
    if (boundsTimer !== null) {
      clearTimeout(boundsTimer);
    }
    boundsTimer = setTimeout(() => {
      boundsTimer = null;
      emitBounds();
    }, 250);
  };
  win.on('resize', scheduleBoundsSave);
  win.on('move', scheduleBoundsSave);
  win.on('maximize', scheduleBoundsSave);
  win.on('unmaximize', scheduleBoundsSave);
  win.on('close', () => {
    if (boundsTimer !== null) {
      clearTimeout(boundsTimer);
      boundsTimer = null;
    }
    emitBounds();
  });

  if (!isMac) {
    win.setMenu(null);
  }

  // 防止 index.html 固定 <title> 在非简体中文语言下覆写原生窗口标题栏。
  win.on('page-title-updated', (event) => {
    event.preventDefault();
  });

  win.once('ready-to-show', () => {
    if (validatedBounds?.maximized === true) {
      win.maximize();
    }
    win.show();
  });

  // S3 关窗到托盘：真正的退出走托盘「退出」（进 before-quit，由 shouldHideOnClose 放行）。
  win.on('close', (event) => {
    if (handlers.shouldHideOnClose()) {
      event.preventDefault();
      win.hide();
    }
  });

  // D-150：页面不可信——主窗口只放行本机 UI 导航；同源本地预览打开独立无 preload 沙箱窗，
  // 外部 https/http 转交系统默认浏览器，其余协议或敏感接口一概拒绝。
  let allowedPrefix = uiUrl;
  try {
    const parsedBase = new URL(uiUrl);
    allowedPrefix = `${parsedBase.origin}${parsedBase.pathname}`;
  } catch {
    allowedPrefix = uiUrl;
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    const classified = classifyWindowOpenUrl(url, uiUrl);
    if (classified.kind === 'local-preview') {
      openLocalPreviewWindow(classified.url, uiUrl, locale);
    } else if (classified.kind === 'external') {
      void shell.openExternal(classified.url);
    }
    return { action: 'deny' };
  });
  win.on('closed', () => {
    if (previewWindow !== null && !previewWindow.isDestroyed()) {
      previewWindow.close();
      previewWindow = null;
    }
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(allowedPrefix)) {
      event.preventDefault();
    }
  });
  win.webContents.on('will-frame-navigate', (details) => {
    if (!details.isMainFrame) {
      const classified = classifyWindowOpenUrl(details.url, uiUrl);
      if (classified.kind !== 'local-preview' && !details.url.startsWith(allowedPrefix)) {
        details.preventDefault();
      }
      return;
    }
    if (!details.url.startsWith(allowedPrefix)) {
      details.preventDefault();
    }
  });

  // 去除原生菜单条后，继续保留刷新（Ctrl+R）、开发者工具（F12 / Ctrl+Shift+I）与打开站点（Ctrl+O）。
  win.webContents.on('before-input-event', (event, input) => {
    const action = matchWindowShortcut(input);
    if (action === 'reload') {
      event.preventDefault();
      win.webContents.reload();
    } else if (action === 'toggle-devtools') {
      event.preventDefault();
      win.webContents.toggleDevTools();
    } else if (action === 'open-project') {
      event.preventDefault();
      handlers.onOpenProject();
    }
  });

  void win.loadURL(withUiLanguageParam(uiUrl, locale));
  return win;
}
