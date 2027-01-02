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
import { DEFAULT_DESKTOP_THEME, type DesktopTheme, type WindowBounds } from './session.js';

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
  readonly theme?: DesktopTheme;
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
  minSize: Pick<WindowSizePreset, 'minWidth' | 'minHeight'> = MAIN_WINDOW_SIZE,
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
  if (rawW <= 0 || rawH <= 0) {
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
  const effectiveMinW = Math.min(minSize.minWidth, matched.width);
  const effectiveMinH = Math.min(minSize.minHeight, matched.height);
  if (rawW < effectiveMinW || rawH < effectiveMinH) {
    return null;
  }
  const width = Math.min(rawW, matched.width);
  const height = Math.min(rawH, matched.height);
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

export interface WindowSizePreset {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
}

/**
 * 钳位初始窗口宽高到当前可用工作区，避免高 DPI（如 1080p@150%/200%）下窗口底部溢出任务栏或超出屏幕。
 */
export function clampInitialWindowSize(
  size: WindowSizePreset,
  workArea: DisplayWorkArea | null | undefined,
): WindowSizePreset {
  if (
    workArea === null ||
    workArea === undefined ||
    !Number.isFinite(workArea.width) ||
    !Number.isFinite(workArea.height) ||
    workArea.width <= 0 ||
    workArea.height <= 0
  ) {
    return size;
  }
  const availW = Math.round(workArea.width);
  const availH = Math.round(workArea.height);
  const minWidth = Math.min(size.minWidth, availW);
  const minHeight = Math.min(size.minHeight, availH);
  const width = Math.max(minWidth, Math.min(size.width, availW));
  const height = Math.max(minHeight, Math.min(size.height, availH));
  return { width, height, minWidth, minHeight };
}

export const MAIN_WINDOW_SIZE = {
  width: 1280,
  height: 820,
  minWidth: 1080,
  minHeight: 600,
} as const;
export const DARKROOM_TITLEBAR_OVERLAY = {
  color: '#21242b',
  symbolColor: '#e6e8ed',
  height: 50,
} as const;

export const LIGHT_TITLEBAR_OVERLAY = {
  color: '#e6ebf2',
  symbolColor: '#111827',
  height: 50,
} as const;

export const MAC_TRAFFIC_LIGHT_POSITION = {
  x: 14,
  y: 19,
} as const;

export function titlebarOverlayForTheme(
  theme: DesktopTheme,
  zoomFactor = 1,
): {
  readonly color: string;
  readonly symbolColor: string;
  readonly height: number;
} {
  const base = theme === 'light' ? LIGHT_TITLEBAR_OVERLAY : DARKROOM_TITLEBAR_OVERLAY;
  const safeZoom =
    Number.isFinite(zoomFactor) && zoomFactor > 0
      ? Math.min(WINDOW_ZOOM_MAX, Math.max(WINDOW_ZOOM_MIN, zoomFactor))
      : 1;
  if (safeZoom === 1) {
    return base;
  }
  return {
    color: base.color,
    symbolColor: base.symbolColor,
    height: Math.max(25, Math.round(base.height * safeZoom)),
  };
}

export function macTrafficLightPositionForZoom(zoomFactor = 1): {
  readonly x: number;
  readonly y: number;
} {
  const safeZoom =
    Number.isFinite(zoomFactor) && zoomFactor > 0
      ? Math.min(WINDOW_ZOOM_MAX, Math.max(WINDOW_ZOOM_MIN, zoomFactor))
      : 1;
  if (safeZoom === 1) {
    return MAC_TRAFFIC_LIGHT_POSITION;
  }
  return {
    x: MAC_TRAFFIC_LIGHT_POSITION.x,
    y: Math.max(6, Math.round((DARKROOM_TITLEBAR_OVERLAY.height * safeZoom - 12) / 2)),
  };
}

export function windowBackgroundForTheme(theme: DesktopTheme): string {
  return theme === 'light' ? '#f4f6fa' : '#13161d';
}

const windowThemes = new WeakMap<BrowserWindow, DesktopTheme>();

export function registerWindowTheme(win: BrowserWindow, theme: DesktopTheme): void {
  windowThemes.set(win, theme);
}

export function getWindowTheme(
  win: BrowserWindow,
  fallback: DesktopTheme = DEFAULT_DESKTOP_THEME,
): DesktopTheme {
  return windowThemes.get(win) ?? fallback;
}

export function applyWindowTheme(win: BrowserWindow, theme: DesktopTheme): void {
  windowThemes.set(win, theme);
  if (win.isDestroyed()) {
    return;
  }
  try {
    win.setBackgroundColor(windowBackgroundForTheme(theme));
    if (
      process.platform !== 'darwin' &&
      typeof win.setTitleBarOverlay === 'function' &&
      !win.webContents.isDestroyed()
    ) {
      const zoom = win.webContents.getZoomFactor();
      win.setTitleBarOverlay(titlebarOverlayForTheme(theme, zoom));
    }
  } catch {
    // 非 Windows/Linux 或无标题栏浮层环境下忽略。
  }
}

export function syncWindowChromeForZoom(
  win: BrowserWindow,
  fallbackTheme: DesktopTheme = DEFAULT_DESKTOP_THEME,
  zoomFactor?: number,
): void {
  if (win.isDestroyed() || win.webContents.isDestroyed()) {
    return;
  }
  const zoom = zoomFactor ?? win.webContents.getZoomFactor();
  try {
    if (process.platform === 'darwin') {
      if (typeof win.setWindowButtonPosition === 'function') {
        win.setWindowButtonPosition(macTrafficLightPositionForZoom(zoom));
      }
    } else if (typeof win.setTitleBarOverlay === 'function') {
      const currentTheme = getWindowTheme(win, fallbackTheme);
      win.setTitleBarOverlay(titlebarOverlayForTheme(currentTheme, zoom));
    }
  } catch {
    // 无标题栏浮层或平台不支持时忽略。
  }
}

export function applyWindowZoom(
  win: BrowserWindow,
  action: 'zoom-in' | 'zoom-out' | 'zoom-reset',
  fallbackTheme: DesktopTheme = DEFAULT_DESKTOP_THEME,
): number {
  if (win.isDestroyed() || win.webContents.isDestroyed()) {
    return 1;
  }
  const nextZoom = nextZoomFactor(win.webContents.getZoomFactor(), action);
  win.webContents.setZoomFactor(nextZoom);
  syncWindowChromeForZoom(win, fallbackTheme, nextZoom);
  return nextZoom;
}

function findMatchedDisplay(
  bounds: Pick<WindowBounds, 'x' | 'y' | 'width' | 'height'>,
  displays: readonly DisplayWorkArea[],
): DisplayWorkArea | null {
  let matched: DisplayWorkArea | null = null;
  let bestOverlapArea = 0;
  for (const area of displays) {
    const overlapW =
      Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapH =
      Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    if (overlapW > 0 && overlapH > 0) {
      const overlapArea = overlapW * overlapH;
      if (overlapArea > bestOverlapArea) {
        bestOverlapArea = overlapArea;
        matched = area;
      }
    }
  }
  return matched;
}

export function resolveInitialWindowMinSize(
  validatedBounds: WindowBounds | null,
  displays: readonly DisplayWorkArea[],
  primaryWorkArea: DisplayWorkArea | null | undefined,
  size: WindowSizePreset = MAIN_WINDOW_SIZE,
): { readonly minWidth: number; readonly minHeight: number } {
  const targetArea =
    validatedBounds !== null
      ? (findMatchedDisplay(validatedBounds, displays) ?? primaryWorkArea)
      : primaryWorkArea;
  const fitted = clampInitialWindowSize(size, targetArea);
  return {
    minWidth:
      validatedBounds !== null ? Math.min(fitted.minWidth, validatedBounds.width) : fitted.minWidth,
    minHeight:
      validatedBounds !== null
        ? Math.min(fitted.minHeight, validatedBounds.height)
        : fitted.minHeight,
  };
}

export function keepWindowOnDisplays(
  win: BrowserWindow,
  minSize: Pick<WindowSizePreset, 'minWidth' | 'minHeight'>,
): void {
  if (typeof screen?.on !== 'function' || typeof screen?.removeListener !== 'function') {
    return;
  }
  let pendingReconcile = false;
  const syncMinimumSizeForArea = (area: DisplayWorkArea): void => {
    if (typeof win.setMinimumSize !== 'function') {
      return;
    }
    const fittedMinW = Math.max(1, Math.min(minSize.minWidth, Math.round(area.width)));
    const fittedMinH = Math.max(1, Math.min(minSize.minHeight, Math.round(area.height)));
    win.setMinimumSize(fittedMinW, fittedMinH);
  };
  const reconcile = (): void => {
    if (win.isDestroyed()) {
      return;
    }
    const isFullScreen = typeof win.isFullScreen === 'function' && win.isFullScreen();
    const isVisible = typeof win.isVisible === 'function' ? win.isVisible() : true;
    if (win.isMinimized() || win.isMaximized() || isFullScreen || !isVisible) {
      pendingReconcile = true;
      return;
    }
    pendingReconcile = false;
    const displays = screen.getAllDisplays().map((display) => display.workArea);
    if (displays.length === 0) {
      return;
    }
    const current = win.getBounds();
    const clamped = validateWindowBounds({ ...current, maximized: false }, displays, minSize);
    if (clamped !== null) {
      const targetArea = findMatchedDisplay(clamped, displays) ?? displays[0]!;
      syncMinimumSizeForArea(targetArea);
      if (
        clamped.x !== current.x ||
        clamped.y !== current.y ||
        clamped.width !== current.width ||
        clamped.height !== current.height
      ) {
        win.setBounds({
          x: clamped.x,
          y: clamped.y,
          width: clamped.width,
          height: clamped.height,
        });
      }
      return;
    }
    const primary = screen.getPrimaryDisplay().workArea;
    const fitted = clampInitialWindowSize(
      {
        width: current.width,
        height: current.height,
        minWidth: minSize.minWidth,
        minHeight: minSize.minHeight,
      },
      primary,
    );
    syncMinimumSizeForArea(primary);
    const x = primary.x + Math.max(0, Math.round((primary.width - fitted.width) / 2));
    const y = primary.y + Math.max(0, Math.round((primary.height - fitted.height) / 2));
    win.setBounds({ x, y, width: fitted.width, height: fitted.height });
  };
  const reconcileIfPending = (): void => {
    if (pendingReconcile) {
      reconcile();
    }
  };
  screen.on('display-removed', reconcile);
  screen.on('display-metrics-changed', reconcile);
  win.on('restore', reconcileIfPending);
  win.on('show', reconcileIfPending);
  win.on('unmaximize', reconcileIfPending);
  win.on('leave-full-screen', reconcileIfPending);
  win.on('closed', () => {
    screen.removeListener('display-removed', reconcile);
    screen.removeListener('display-metrics-changed', reconcile);
  });
}

export type WindowShortcutAction =
  'reload' | 'toggle-devtools' | 'open-project' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | null;

export const WINDOW_ZOOM_MIN = 0.5;
export const WINDOW_ZOOM_MAX = 2;
export const WINDOW_ZOOM_STEP = 0.1;

export function nextZoomFactor(
  current: number,
  action: 'zoom-in' | 'zoom-out' | 'zoom-reset',
): number {
  if (action === 'zoom-reset') {
    return 1;
  }
  const safeCurrent = Number.isFinite(current) && current > 0 ? current : 1;
  const delta = action === 'zoom-in' ? WINDOW_ZOOM_STEP : -WINDOW_ZOOM_STEP;
  const clamped = Math.min(WINDOW_ZOOM_MAX, Math.max(WINDOW_ZOOM_MIN, safeCurrent + delta));
  return Math.round(clamped * 100) / 100;
}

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
  if (mod && !input.alt && (key === '+' || (key === '=' && !input.shift))) {
    return 'zoom-in';
  }
  if (mod && !input.shift && !input.alt && key === '-') {
    return 'zoom-out';
  }
  if (mod && !input.shift && !input.alt && key === '0') {
    return 'zoom-reset';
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

function extractRawUrlPath(rawUrl: string): string {
  const withoutHashOrQuery = rawUrl.split('#')[0]?.split('?')[0] ?? '';
  const schemeEnd = withoutHashOrQuery.indexOf('://');
  if (schemeEnd >= 0) {
    const pathStart = withoutHashOrQuery.indexOf('/', schemeEnd + 3);
    return pathStart >= 0 ? withoutHashOrQuery.slice(pathStart) : '/';
  }
  return withoutHashOrQuery;
}

function parseSameOriginPath(
  rawUrl: string,
  uiUrl: string,
): {
  readonly allowed: URL;
  readonly parsed: URL;
  readonly decodedPathname: string;
} | null {
  // eslint-disable-next-line no-control-regex
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '' || /[\u0000-\u001f\u007f]/u.test(rawUrl)) {
    return null;
  }
  let allowed: URL;
  let parsed: URL;
  try {
    allowed = new URL(uiUrl);
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    (allowed.protocol !== 'http:' && allowed.protocol !== 'https:') ||
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
  ) {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.origin !== allowed.origin) {
    return null;
  }
  const rawPathPart = extractRawUrlPath(rawUrl);
  if (PATH_TRAVERSAL_RE.test(rawPathPart) || PATH_TRAVERSAL_RE.test(parsed.pathname)) {
    return null;
  }
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (decodedPathname.includes('\\') || decodedPathname.split('/').includes('..')) {
    return null;
  }
  return { allowed, parsed, decodedPathname };
}

/**
 * 校验主窗口顶层导航与 IPC 发送方 URL（ADR-0028 / D-150）：
 * 仅允许同源且落在 Studio UI 前缀下的页面地址，明确拒绝 `/api` 与 `/api/*`
 * （含大小写、重复斜杠与百分号编码变形），防止不可信项目/板块预览页落入带 preload 的主帧。
 */
export function isAllowedMainWindowUiUrl(rawUrl: string, uiUrl: string): boolean {
  const checked = parseSameOriginPath(rawUrl, uiUrl);
  if (checked === null) {
    return false;
  }
  const { allowed, parsed, decodedPathname } = checked;
  const normalizedDecoded = decodedPathname.replace(/\/+/gu, '/');
  const normalizedLower = normalizedDecoded.toLowerCase();
  if (
    parsed.pathname === '/api' ||
    parsed.pathname.startsWith('/api/') ||
    normalizedLower === '/api' ||
    normalizedLower.startsWith('/api/')
  ) {
    return false;
  }
  return (
    parsed.pathname.startsWith(allowed.pathname) && normalizedDecoded.startsWith(allowed.pathname)
  );
}

/**
 * 校验主窗口内嵌子帧（iframe）导航目标（ADR-0028 / D-150）：
 * 仅放行 `about:blank`、`about:srcdoc` 以及 Studio UI 实际使用的同源受控预览路由
 * （`/api/preview*`、`/api/blocks/preview*`、`/api/ai/prototypes/:id/preview*`），
 * 拒绝其余同源敏感接口、主界面路由、外域及危险协议。
 */
export function isAllowedSubframeUrl(rawUrl: string, uiUrl: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '' || /[\u0000-\u001f\u007f]/u.test(rawUrl)) {
    return false;
  }
  if (rawUrl === 'about:blank' || rawUrl === 'about:srcdoc') {
    return true;
  }
  if (classifyWindowOpenUrl(rawUrl, uiUrl).kind === 'local-preview') {
    return true;
  }
  const checked = parseSameOriginPath(rawUrl, uiUrl);
  if (checked === null) {
    return false;
  }
  const path = checked.parsed.pathname;
  if (
    path === '/api/preview' ||
    path.startsWith('/api/preview/') ||
    path === '/api/blocks/preview' ||
    path.startsWith('/api/blocks/preview/') ||
    path.startsWith('/api/blocks/preview-')
  ) {
    return true;
  }
  const protoMatch = /^\/api\/ai\/prototypes\/([^/]+)\/preview(?:$|\/|-)/u.exec(path);
  if (protoMatch !== null) {
    const protoId = protoMatch[1]!;
    return protoId !== '.' && protoId !== '..';
  }
  return false;
}

/**
 * 校验从渲染进程窗口触发的新窗口 / 外链请求（ADR-0028 安全边界）：
 * - 仅放行 `http:` / `https:`，拒绝 `file:`、`javascript:`、`data:` 等危险协议；
 * - 同源仅放行本地预览路径 `/api/preview/...`（无路径穿越）到独立无 preload 预览窗；
 * - 非同源 `http:` / `https:` 转交系统默认浏览器 `shell.openExternal`。
 */
export function classifyWindowOpenUrl(rawUrl: string, uiUrl: string): WindowOpenClassification {
  // eslint-disable-next-line no-control-regex
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '' || /[\u0000-\u001f\u007f]/u.test(rawUrl)) {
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
  if (parsed.username !== '' || parsed.password !== '') {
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

const PREVIEW_WINDOW_SIZE = {
  width: MAIN_WINDOW_SIZE.width,
  height: 860,
  minWidth: 420,
  minHeight: 540,
} as const;

function openLocalPreviewWindow(
  previewUrl: string,
  uiUrl: string,
  locale: DesktopLocale,
  theme: DesktopTheme = DEFAULT_DESKTOP_THEME,
): void {
  if (previewWindow !== null && !previewWindow.isDestroyed()) {
    registerWindowTheme(previewWindow, theme);
    try {
      previewWindow.setBackgroundColor(windowBackgroundForTheme(theme));
    } catch {
      // 忽略背景色同步失败
    }
    if (previewWindow.isMinimized()) {
      previewWindow.restore();
    }
    previewWindow.focus();
    void previewWindow.loadURL(previewUrl).catch(() => undefined);
    return;
  }
  const iconPath = resolveDesktopWindowIconPath();
  const isMac = process.platform === 'darwin';
  const primaryWorkArea =
    typeof screen?.getPrimaryDisplay === 'function' ? screen.getPrimaryDisplay().workArea : null;
  const previewSize = clampInitialWindowSize(PREVIEW_WINDOW_SIZE, primaryWorkArea);
  const win = new BrowserWindow({
    title: formatStudioWindowTitle(locale),
    ...(iconPath === undefined ? {} : { icon: iconPath }),
    width: previewSize.width,
    height: previewSize.height,
    minWidth: previewSize.minWidth,
    minHeight: previewSize.minHeight,
    backgroundColor: windowBackgroundForTheme(theme),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  registerWindowTheme(win, theme);
  keepWindowOnDisplays(win, PREVIEW_WINDOW_SIZE);
  if (!isMac) {
    win.setMenu(null);
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    const classified = classifyWindowOpenUrl(url, uiUrl);
    if (classified.kind === 'external') {
      void shell.openExternal(classified.url).catch(() => undefined);
    } else if (classified.kind === 'local-preview') {
      openLocalPreviewWindow(classified.url, uiUrl, locale, getWindowTheme(win, theme));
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
  void win.loadURL(previewUrl).catch(() => undefined);
}

export function createMainWindow(
  _state: ShellState,
  uiUrl: string,
  handlers: WindowHandlers,
): BrowserWindow {
  installDesktopApplicationMenu();

  const locale = handlers.locale ?? DEFAULT_DESKTOP_LOCALE;
  const theme = handlers.theme ?? DEFAULT_DESKTOP_THEME;
  const initialTitle = formatStudioWindowTitle(locale, handlers.siteName);
  const iconPath = resolveDesktopWindowIconPath();
  const isMac = process.platform === 'darwin';
  const workAreas = screen.getAllDisplays().map((display) => display.workArea);
  const validatedBounds = validateWindowBounds(handlers.initialBounds, workAreas);
  const primaryWorkArea =
    typeof screen.getPrimaryDisplay === 'function'
      ? screen.getPrimaryDisplay().workArea
      : workAreas[0];
  const initialSize = clampInitialWindowSize(MAIN_WINDOW_SIZE, primaryWorkArea);
  const initialMinSize = resolveInitialWindowMinSize(
    validatedBounds,
    workAreas,
    primaryWorkArea,
    MAIN_WINDOW_SIZE,
  );

  const win = new BrowserWindow({
    title: initialTitle,
    ...(iconPath === undefined ? {} : { icon: iconPath }),
    ...(validatedBounds === null
      ? {
          width: initialSize.width,
          height: initialSize.height,
        }
      : {
          x: validatedBounds.x,
          y: validatedBounds.y,
          width: validatedBounds.width,
          height: validatedBounds.height,
        }),
    minWidth: initialMinSize.minWidth,
    minHeight: initialMinSize.minHeight,
    backgroundColor: windowBackgroundForTheme(theme),
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: MAC_TRAFFIC_LIGHT_POSITION }
      : { titleBarOverlay: titlebarOverlayForTheme(theme), autoHideMenuBar: true }),
    show: false,
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  registerWindowTheme(win, theme);
  keepWindowOnDisplays(win, MAIN_WINDOW_SIZE);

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

  // D-150：页面不可信——主窗口只放行本机 UI 导航（明确排除 `/api/*`）；子帧仅放行受控预览路由与 `about:blank`/`about:srcdoc`；
  // 同源本地预览新窗口打开独立无 preload 沙箱窗，外部 https/http 转交系统默认浏览器，其余协议或敏感接口一概拒绝。
  win.webContents.setWindowOpenHandler(({ url }) => {
    const classified = classifyWindowOpenUrl(url, uiUrl);
    if (classified.kind === 'local-preview') {
      openLocalPreviewWindow(classified.url, uiUrl, locale, getWindowTheme(win, theme));
    } else if (classified.kind === 'external') {
      void shell.openExternal(classified.url).catch(() => undefined);
    }
    return { action: 'deny' };
  });
  win.on('closed', () => {
    if (boundsTimer !== null) {
      clearTimeout(boundsTimer);
      boundsTimer = null;
    }
    if (previewWindow !== null && !previewWindow.isDestroyed()) {
      previewWindow.close();
      previewWindow = null;
    }
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedMainWindowUiUrl(url, uiUrl)) {
      event.preventDefault();
    }
  });
  win.webContents.on('will-frame-navigate', (details) => {
    if (!details.isMainFrame) {
      if (!isAllowedSubframeUrl(details.url, uiUrl)) {
        details.preventDefault();
      }
      return;
    }
    if (!isAllowedMainWindowUiUrl(details.url, uiUrl)) {
      details.preventDefault();
    }
  });

  // 去除原生菜单条后，继续保留刷新（Ctrl+R）、开发者工具（F12 / Ctrl+Shift+I）、打开站点（Ctrl+O）与缩放（Ctrl+= / Ctrl+- / Ctrl+0）。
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
    } else if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-reset') {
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

  void win.loadURL(withUiLanguageParam(uiUrl, locale)).catch(() => undefined);
  return win;
}
