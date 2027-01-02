/**
 * Electron 离屏视觉截图与 DOM/像素自审环回服务（Wave 2 / Track 2A / ADR-0110 §4）。
 *
 * 边界约束（F1）：
 * - 本文件属于 `apps/desktop`，严禁导入任何 `@psb/*` 或 `packages/*`；
 * - 仅监听 `127.0.0.1:0` 环回随机端口，强制校验 `x-psb-capture-token`（恒定时间比对）；
 * - 每次截图创建隔离内存 partition 的隐藏离屏 `BrowserWindow`（`offscreen: true`、`sandbox: true`、
 *   `contextIsolation: true`、`nodeIntegration: false`），并通过 `webRequest.onBeforeRequest`
 *   拦截全部非环回外网请求；`finally` 中无条件销毁窗口与清理内存路由。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http';

import { BrowserWindow, app, session as electronSession, type Session } from 'electron';

import { DEFAULT_DESKTOP_LOCALE, getDesktopMessages, type DesktopLocale } from './i18n.js';

const MAX_CAPTURE_BODY_BYTES = 4 * 1024 * 1024;
const MAX_VIEWPORTS_PER_REQUEST = 8;
const MAX_FULL_PAGE_HEIGHT = 4096;
const MAX_VIEWPORT_SCALED_PIXELS = 24_000_000;
const MAX_CONSOLE_ERRORS = 20;
const MAX_CAPTURE_CSP_LENGTH = 2048;
const OFFSCREEN_ISOLATED_WORLD_ID = 9473;
function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

const LOCKED_CSP_DIRECTIVES: ReadonlyArray<readonly [string, string]> = [
  ['default-src', "'none'"],
  ['form-action', "'none'"],
  ['object-src', "'none'"],
  ['frame-src', "'none'"],
  ['frame-ancestors', "'none'"],
];

function parseCspDirectives(rawCsp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const segment of rawCsp.split(';')) {
    const trimmed = segment.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const parts = trimmed.split(/\s+/u);
    const name = parts[0]?.toLowerCase();
    if (name === undefined || name.length === 0 || directives.has(name)) {
      continue;
    }
    directives.set(name, parts.slice(1));
  }
  return directives;
}

/**
 * 合并调用方可选 `target.csp` 与离屏渲染安全基线：只允许收紧（交集或 `'none'`），
 * 绝不放宽 `default-src`/`object-src`/`frame-src`/`frame-ancestors`/`form-action` 为非 `'none'`，
 * 也绝不放行基线之外的源或指令（如外网源、`'unsafe-eval'`）。
 */
export function resolveCaptureCsp(
  requestOrigins: ReadonlySet<string>,
  requestedCsp?: string,
): string {
  const baselineOrigins = [...requestOrigins];
  const configurableDirectives: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['script-src', [...baselineOrigins, "'unsafe-inline'"]],
    ['style-src', [...baselineOrigins, "'unsafe-inline'"]],
    ['img-src', [...baselineOrigins, 'data:', 'blob:']],
    ['font-src', [...baselineOrigins, 'data:']],
    ['media-src', [...baselineOrigins, 'data:', 'blob:']],
    ['connect-src', [...baselineOrigins]],
    ['base-uri', [...baselineOrigins]],
  ];

  const callerDirectives =
    requestedCsp !== undefined &&
    requestedCsp.length > 0 &&
    requestedCsp.length <= MAX_CAPTURE_CSP_LENGTH &&
    !hasControlChar(requestedCsp)
      ? parseCspDirectives(requestedCsp)
      : null;

  const out: string[] = [];
  for (const [name, lockedValue] of LOCKED_CSP_DIRECTIVES) {
    out.push(`${name} ${lockedValue}`);
  }

  for (const [name, baselineTokens] of configurableDirectives) {
    const requestedTokens = callerDirectives?.get(name);
    if (requestedTokens === undefined) {
      const effective = baselineTokens.length > 0 ? baselineTokens.join(' ') : "'none'";
      out.push(`${name} ${effective}`);
      continue;
    }
    if (
      requestedTokens.length === 0 ||
      (requestedTokens.length === 1 && requestedTokens[0]?.toLowerCase() === "'none'")
    ) {
      out.push(`${name} 'none'`);
      continue;
    }
    const allowedByLower = new Map<string, string>();
    for (const token of baselineTokens) {
      allowedByLower.set(token.toLowerCase(), token);
    }
    const intersected: string[] = [];
    const seen = new Set<string>();
    for (const token of requestedTokens) {
      const lower = token.toLowerCase();
      if (lower === "'none'" || seen.has(lower)) {
        continue;
      }
      const canonical = allowedByLower.get(lower);
      if (canonical !== undefined) {
        seen.add(lower);
        intersected.push(canonical);
      }
    }
    out.push(`${name} ${intersected.length > 0 ? intersected.join(' ') : "'none'"}`);
  }

  return out.join('; ');
}

function withDeadline<T>(promise: Promise<T>, deadlineMs: number, label: string): Promise<T> {
  const remaining = deadlineMs - Date.now();
  if (remaining <= 0) {
    return Promise.reject(new Error(`${label} timeout`));
  }
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new Error(`${label} timeout`));
    }, remaining);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolvePromise(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        rejectPromise(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

export function resolveCaptureAllowedOrigins(
  target: ValidatedOffscreenCaptureRequest['target'],
  renderServerOrigin: string,
): {
  readonly navigationOrigins: ReadonlySet<string>;
  readonly requestOrigins: ReadonlySet<string>;
} {
  if (target.kind === 'url') {
    const targetOrigin = new URL(target.url).origin;
    return {
      navigationOrigins: new Set([targetOrigin]),
      requestOrigins: new Set([targetOrigin]),
    };
  }
  const renderOrigin = new URL(renderServerOrigin).origin;
  const requestOrigins = new Set([renderOrigin]);
  if (target.baseUrl !== undefined && isLoopbackHttpUrl(target.baseUrl)) {
    requestOrigins.add(new URL(target.baseUrl).origin);
  }
  return {
    navigationOrigins: new Set([renderOrigin]),
    requestOrigins,
  };
}

export function isAllowedCaptureNavigationUrl(
  rawUrl: string,
  allowedOrigins: ReadonlySet<string>,
  options: { readonly isMainFrame: boolean; readonly exactMainUrl?: string | undefined } = {
    isMainFrame: true,
  },
): boolean {
  if (rawUrl === 'about:blank') {
    return true;
  }
  if (!isLoopbackHttpUrl(rawUrl)) {
    return false;
  }
  const parsed = new URL(rawUrl);
  if (!allowedOrigins.has(parsed.origin)) {
    return false;
  }
  if (options.isMainFrame && options.exactMainUrl !== undefined) {
    return parsed.href === options.exactMainUrl;
  }
  return true;
}

export interface OffscreenViewportRequest {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor?: number;
  readonly fullPage?: boolean;
  readonly tone?: 'dark' | 'light';
}

export interface ValidatedOffscreenCaptureRequest {
  readonly target:
    | {
        readonly kind: 'html';
        readonly html: string;
        readonly baseUrl?: string;
        readonly csp?: string;
      }
    | { readonly kind: 'url'; readonly url: string };
  readonly viewports: readonly OffscreenViewportRequest[];
  readonly format: 'webp' | 'png';
  readonly quality: number;
  readonly timeoutMs: number;
  readonly waitForMs: number;
  readonly reducedMotion: boolean;
}

export interface OffscreenPixelMetrics {
  readonly width: number;
  readonly height: number;
  readonly lumaAvg: number;
  readonly lumaMin: number;
  readonly lumaMax: number;
  readonly isBlankFrame: boolean;
}

export interface OffscreenDomMetrics {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  readonly horizontalOverflowPx: number;
  readonly brokenImageCount: number;
  readonly totalImageCount: number;
  readonly emptySectionCount: number;
  readonly textLength: number;
  readonly invisibleTextCount: number;
  readonly consoleErrorCount: number;
  readonly pageErrorCount: number;
  readonly consoleErrors: readonly string[];
  readonly contrastWarningCount: number;
  readonly contrastWarnings: readonly unknown[];
}

export interface OffscreenViewportCaptureResult {
  readonly viewport: OffscreenViewportRequest;
  readonly ok: boolean;
  readonly mimeType: 'image/webp' | 'image/png';
  readonly base64: string;
  readonly bytes: number;
  readonly domMetrics?: OffscreenDomMetrics;
  readonly pixelMetrics?: OffscreenPixelMetrics;
  readonly error?: string;
}

export interface OffscreenCaptureResponse {
  readonly available: boolean;
  readonly backend: 'desktop-electron';
  readonly viewports: readonly OffscreenViewportCaptureResult[];
  readonly reason?: string;
}

export interface OffscreenCaptureServer {
  readonly url: string;
  readonly token: string;
  readonly port: number;
  close(): Promise<void>;
}

export function isLoopbackHttpUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.hostname !== '127.0.0.1') {
    return false;
  }
  return parsed.username === '' && parsed.password === '';
}

export function isAllowedCaptureRequestUrl(rawUrl: string): boolean {
  if (rawUrl === 'about:blank' || rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
    return true;
  }
  return isLoopbackHttpUrl(rawUrl);
}

export function verifyCaptureToken(
  headerValue: string | string[] | undefined,
  expectedToken: string,
): boolean {
  const actual = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof actual !== 'string' || actual.length === 0 || expectedToken.length === 0) {
    return false;
  }
  const actualBuf = Buffer.from(actual, 'utf8');
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  if (actualBuf.byteLength !== expectedBuf.byteLength) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function validateCapturePayload(
  raw: unknown,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
):
  | { readonly ok: true; readonly value: ValidatedOffscreenCaptureRequest }
  | { readonly ok: false; readonly error: string } {
  const m = getDesktopMessages(locale).capture;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: m.bodyMustBeObject };
  }
  const obj = raw as Record<string, unknown>;
  const rawTarget = obj['target'];
  if (typeof rawTarget !== 'object' || rawTarget === null || Array.isArray(rawTarget)) {
    return { ok: false, error: m.missingTarget };
  }
  const targetRec = rawTarget as Record<string, unknown>;
  let target: ValidatedOffscreenCaptureRequest['target'];
  if (targetRec['kind'] === 'html') {
    if (typeof targetRec['html'] !== 'string' || targetRec['html'].length === 0) {
      return { ok: false, error: m.htmlRequired };
    }
    const baseUrl =
      typeof targetRec['baseUrl'] === 'string' && targetRec['baseUrl'].trim().length > 0
        ? targetRec['baseUrl'].trim()
        : undefined;
    if (baseUrl !== undefined && !isLoopbackHttpUrl(baseUrl)) {
      return { ok: false, error: m.baseUrlLoopbackOnly };
    }
    let csp: string | undefined;
    if (targetRec['csp'] !== undefined) {
      if (
        typeof targetRec['csp'] !== 'string' ||
        targetRec['csp'].length > MAX_CAPTURE_CSP_LENGTH ||
        hasControlChar(targetRec['csp'])
      ) {
        return { ok: false, error: m.invalidCsp };
      }
      const trimmedCsp = targetRec['csp'].trim();
      if (trimmedCsp.length > 0) {
        csp = trimmedCsp;
      }
    }
    target = {
      kind: 'html',
      html: targetRec['html'],
      ...(baseUrl === undefined ? {} : { baseUrl }),
      ...(csp === undefined ? {} : { csp }),
    };
  } else if (targetRec['kind'] === 'url') {
    if (typeof targetRec['url'] !== 'string' || !isLoopbackHttpUrl(targetRec['url'])) {
      return { ok: false, error: m.urlLoopbackOnly };
    }
    target = { kind: 'url', url: targetRec['url'].trim() };
  } else {
    return { ok: false, error: m.invalidTargetKind };
  }

  const rawViewports = obj['viewports'];
  if (!Array.isArray(rawViewports) || rawViewports.length === 0) {
    return { ok: false, error: m.viewportsRequired };
  }
  if (rawViewports.length > MAX_VIEWPORTS_PER_REQUEST) {
    return { ok: false, error: m.viewportsTooMany(MAX_VIEWPORTS_PER_REQUEST) };
  }

  const viewports: OffscreenViewportRequest[] = [];
  for (const item of rawViewports) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { ok: false, error: m.viewportMustBeObject };
    }
    const vp = item as Record<string, unknown>;
    const name =
      typeof vp['name'] === 'string' && vp['name'].trim().length > 0 ? vp['name'].trim() : 'custom';
    const width = vp['width'];
    const height = vp['height'];
    if (
      typeof width !== 'number' ||
      !Number.isFinite(width) ||
      width < 100 ||
      width > 3840 ||
      typeof height !== 'number' ||
      !Number.isFinite(height) ||
      height < 100 ||
      height > 4096
    ) {
      return { ok: false, error: m.viewportSizeOutOfRange(name) };
    }
    const dprRaw = vp['deviceScaleFactor'];
    const deviceScaleFactor =
      typeof dprRaw === 'number' && Number.isFinite(dprRaw)
        ? Math.max(1, Math.min(3, dprRaw))
        : undefined;
    const roundedWidth = Math.round(width);
    const roundedHeight = Math.round(height);
    const effDpr = deviceScaleFactor ?? 1;
    if (roundedWidth * roundedHeight * effDpr * effDpr > MAX_VIEWPORT_SCALED_PIXELS) {
      return { ok: false, error: m.viewportSizeOutOfRange(name) };
    }
    const toneRaw = vp['tone'];
    const tone = toneRaw === 'dark' || toneRaw === 'light' ? toneRaw : undefined;
    viewports.push({
      name,
      width: roundedWidth,
      height: roundedHeight,
      ...(deviceScaleFactor === undefined ? {} : { deviceScaleFactor }),
      ...(typeof vp['fullPage'] === 'boolean' ? { fullPage: vp['fullPage'] } : {}),
      ...(tone === undefined ? {} : { tone }),
    });
  }

  const format: 'webp' | 'png' = obj['format'] === 'png' ? 'png' : 'webp';
  const qualityRaw = obj['quality'];
  const quality =
    typeof qualityRaw === 'number' && Number.isFinite(qualityRaw)
      ? Math.max(1, Math.min(100, Math.round(qualityRaw)))
      : 82;
  const timeoutRaw = obj['timeoutMs'];
  const timeoutMs =
    typeof timeoutRaw === 'number' && Number.isFinite(timeoutRaw)
      ? Math.max(1000, Math.min(60_000, Math.round(timeoutRaw)))
      : 15_000;
  const waitRaw = obj['waitForMs'];
  const waitForMs =
    typeof waitRaw === 'number' && Number.isFinite(waitRaw)
      ? Math.max(0, Math.min(5000, Math.round(waitRaw)))
      : 120;

  return {
    ok: true,
    value: {
      target,
      viewports,
      format,
      quality,
      timeoutMs,
      waitForMs,
      reducedMotion: obj['reducedMotion'] === true,
    },
  };
}

export function computeOffscreenPixelMetrics(
  bgraBitmap: Buffer,
  width: number,
  height: number,
): OffscreenPixelMetrics {
  if (width <= 0 || height <= 0 || bgraBitmap.byteLength < width * height * 4) {
    return {
      width: Math.max(0, width),
      height: Math.max(0, height),
      lumaAvg: 0,
      lumaMin: 0,
      lumaMax: 0,
      isBlankFrame: true,
    };
  }
  const totalPixels = width * height;
  const stride = totalPixels > 120_000 ? Math.max(1, Math.floor(totalPixels / 120_000)) : 1;
  let sum = 0;
  let count = 0;
  let min = 255;
  let max = 0;
  for (let px = 0; px < totalPixels; px += stride) {
    const offset = px * 4;
    const b = bgraBitmap[offset] ?? 0;
    const g = bgraBitmap[offset + 1] ?? 0;
    const r = bgraBitmap[offset + 2] ?? 0;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += luma;
    count += 1;
    if (luma < min) min = luma;
    if (luma > max) max = luma;
  }
  const lumaAvg = count > 0 ? Math.round((sum / count) * 100) / 100 : 0;
  const lumaMin = Math.round(min * 100) / 100;
  const lumaMax = Math.round(max * 100) / 100;
  return {
    width,
    height,
    lumaAvg,
    lumaMin,
    lumaMax,
    isBlankFrame: count === 0 || lumaMax - lumaMin < 4,
  };
}

const OFFSCREEN_SETTLE_AND_PROBE_JS = `(async (waitForMs, expectedWidth, expectedHeight) => {
  if (document.fonts && typeof document.fonts.ready?.then === 'function') {
    await Promise.race([
      document.fonts.ready,
      new Promise((r) => setTimeout(r, 1500)),
    ]);
  }
  const imgs = Array.from(document.querySelectorAll('img'));
  await Promise.race([
    Promise.all(
      imgs.map((img) => {
        if (img.complete) {
          return typeof img.decode === 'function' ? img.decode().catch(() => {}) : undefined;
        }
        return new Promise((resolveImg) => {
          img.addEventListener('load', () => resolveImg(undefined), { once: true });
          img.addEventListener('error', () => resolveImg(undefined), { once: true });
        });
      }),
    ),
    new Promise((r) => setTimeout(r, 3000)),
  ]);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
  if (waitForMs > 0) {
    await new Promise((r) => setTimeout(r, waitForMs));
  }

  const docEl = document.documentElement;
  const body = document.body;
  const innerW = Math.max(0, window.innerWidth || docEl?.clientWidth || 0);
  const innerH = Math.max(0, window.innerHeight || docEl?.clientHeight || 0);
  const viewportWidth = typeof expectedWidth === 'number' && expectedWidth > 0 ? expectedWidth : innerW;
  const viewportHeight = typeof expectedHeight === 'number' && expectedHeight > 0 ? expectedHeight : innerH;

  let maxUnclippedRight = 0;
  if (body) {
    const allEls = body.querySelectorAll('*');
    const limit = Math.min(allEls.length, 600);
    for (let i = 0; i < limit; i += 1) {
      const el = allEls[i];
      if (!el) continue;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      let clipped = false;
      let p = el.parentElement;
      while (p && p !== docEl) {
        const pcs = window.getComputedStyle(p);
        const ox = pcs.overflowX;
        if (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') {
          clipped = true;
          break;
        }
        p = p.parentElement;
      }
      if (!clipped && rect.right > maxUnclippedRight) {
        maxUnclippedRight = rect.right;
      }
    }
  }

  const scrollWidth = Math.max(
    viewportWidth,
    Math.round(docEl?.scrollWidth || 0),
    Math.round(body?.scrollWidth || 0),
    Math.round(maxUnclippedRight),
  );
  const scrollHeight = Math.max(0, Math.round(docEl?.scrollHeight || 0), Math.round(body?.scrollHeight || 0));
  const horizontalOverflowPx = Math.max(0, scrollWidth - viewportWidth);

  let brokenImageCount = 0;
  for (const img of imgs) {
    const style = window.getComputedStyle(img);
    if (style.display === 'none') continue;
    if (!img.complete || img.naturalWidth === 0) {
      brokenImageCount += 1;
    }
  }

  const sectionCandidates = Array.from(
    document.querySelectorAll('section, main#psb-main, [data-block-instance]'),
  );
  let emptySectionCount = 0;
  for (const sec of sectionCandidates) {
    const style = window.getComputedStyle(sec);
    if (style.display === 'none') continue;
    const rect = sec.getBoundingClientRect();
    if (rect.height < 2) {
      emptySectionCount += 1;
    }
  }

  const rawText = (body?.innerText || '').trim();
  const textLength = rawText.length;

  let invisibleTextCount = 0;
  const contrastWarnings = [];
  const parseRgba = (str) => {
    const m = /^rgba?\\(\\s*([\\d.]+)\\s*[,\\s]\\s*([\\d.]+)\\s*[,\\s]\\s*([\\d.]+)(?:\\s*[,/]\\s*([\\d.]+))?\\s*\\)$/i.exec(String(str || ''));
    if (!m) return null;
    const a = m[4] === undefined ? 1 : Number(m[4]);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: Number.isFinite(a) ? a : 1 };
  };
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const contrast = (c1, c2) => {
    const l1 = lum(c1);
    const l2 = lum(c2);
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  };
  const resolveEffectiveBg = (el) => {
    let cur = el;
    while (cur) {
      const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
      if (bg && bg.a > 0.05) return bg;
      cur = cur.parentElement;
    }
    const htmlBg = docEl ? parseRgba(window.getComputedStyle(docEl).backgroundColor) : null;
    if (htmlBg && htmlBg.a > 0.05) return htmlBg;
    return { r: 255, g: 255, b: 255, a: 1 };
  };

  const textNodes = Array.from(document.querySelectorAll('h1,h2,h3,h4,p,a,button,figcaption,li,span'));
  let checked = 0;
  for (const el of textNodes) {
    if (checked >= 80) break;
    const directText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => (n.textContent || '').trim())
      .join(' ')
      .trim();
    if (!directText) continue;
    checked += 1;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') {
      invisibleTextCount += 1;
      continue;
    }
    const fg = parseRgba(cs.color);
    if (Number(cs.opacity) === 0 || (fg && fg.a === 0)) {
      invisibleTextCount += 1;
      continue;
    }
    if (fg && contrastWarnings.length < 10) {
      const bg = resolveEffectiveBg(el);
      const ratio = contrast(fg, bg);
      const fontSize = Number.parseFloat(cs.fontSize) || 16;
      const fontWeight = Number.parseInt(cs.fontWeight, 10) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const minRatio = isLarge ? 3.0 : 4.5;
      if (ratio < minRatio) {
        contrastWarnings.push({
          selector: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''),
          ratio,
          minimumRatio: minRatio,
          foreground: cs.color,
          background: 'rgb(' + bg.r + ', ' + bg.g + ', ' + bg.b + ')',
          textSample: directText.slice(0, 40),
        });
      }
    }
  }

  return {
    viewportWidth,
    viewportHeight,
    scrollWidth,
    scrollHeight,
    horizontalOverflowPx,
    brokenImageCount,
    totalImageCount: imgs.length,
    emptySectionCount,
    textLength,
    invisibleTextCount,
    contrastWarningCount: contrastWarnings.length,
    contrastWarnings,
  };
})`;

async function encodePngToWebpInBrowser(
  win: BrowserWindow,
  pngBytes: Buffer,
  quality: number,
  maxWidth: number,
  deadlineMs: number,
): Promise<Buffer | null> {
  try {
    const b64 = pngBytes.toString('base64');
    const q = Math.max(0.05, Math.min(1, quality / 100));
    const webpB64 = (await withDeadline(
      win.webContents.executeJavaScriptInIsolatedWorld(
        OFFSCREEN_ISOLATED_WORLD_ID,
        [
          {
            code: `(async (inputB64, qVal, maxW) => {
        if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') {
          return null;
        }
        const bin = atob(inputB64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const scale = maxW > 0 && bmp.width > maxW ? maxW / bmp.width : 1;
        const w = Math.max(1, Math.round(bmp.width * scale));
        const h = Math.max(1, Math.round(bmp.height * scale));
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d');
        if (!ctx) { bmp.close(); return null; }
        ctx.drawImage(bmp, 0, 0, w, h);
        bmp.close();
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality: qVal });
        if (blob.type !== 'image/webp') return null;
        const out = new Uint8Array(await blob.arrayBuffer());
        let str = '';
        const chunk = 0x8000;
        for (let i = 0; i < out.length; i += chunk) {
          str += String.fromCharCode(...out.subarray(i, i + chunk));
        }
        return btoa(str);
      })(${JSON.stringify(b64)}, ${String(q)}, ${String(maxWidth)})`,
          },
        ],
        true,
      ),
      deadlineMs,
      'Offscreen WebP encode',
    )) as unknown;
    if (typeof webpB64 === 'string' && webpB64.length > 0) {
      return Buffer.from(webpB64, 'base64');
    }
    return null;
  } catch {
    return null;
  }
}

function injectBaseTagIfLoopback(html: string, baseUrl: string | undefined): string {
  if (baseUrl === undefined || !isLoopbackHttpUrl(baseUrl)) {
    return html;
  }
  if (/<base\b/iu.test(html)) {
    return html;
  }
  const safeBase = baseUrl
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  const baseTag = `<base href="${safeBase}">`;
  if (/<head\b[^>]*>/iu.test(html)) {
    return html.replace(/<head\b([^>]*)>/iu, `<head$1>${baseTag}`);
  }
  return `${baseTag}${html}`;
}

const MAX_DISCARD_CAPTURE_BYTES = 2 * 1024 * 1024;
const OVERSIZED_DRAIN_WAIT_MS = 250;

function discardCaptureRequestBounded(
  req: IncomingMessage,
  maxBodyBytes: number,
  alreadyReadBytes: number,
): Promise<void> {
  if (req.complete || req.readableEnded || req.destroyed) {
    return Promise.resolve();
  }
  const rawContentLength = req.headers['content-length'];
  const declared =
    typeof rawContentLength === 'string' && /^\d+$/u.test(rawContentLength.trim())
      ? Number.parseInt(rawContentLength.trim(), 10)
      : Number.NaN;
  const maxDrainBytes = Math.max(0, maxBodyBytes - alreadyReadBytes) + MAX_DISCARD_CAPTURE_BYTES;
  if (Number.isFinite(declared) && declared > maxBodyBytes + MAX_DISCARD_CAPTURE_BYTES) {
    req.pause();
    return Promise.resolve();
  }
  return new Promise<void>((resolveDrain) => {
    let discarded = 0;
    let done = false;
    const cleanup = (pause: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req.off('data', onDiscard);
      req.off('end', onDone);
      req.off('close', onDone);
      req.off('error', onDone);
      if (pause && !req.destroyed) {
        req.pause();
      }
      resolveDrain();
    };
    const onDone = (): void => cleanup(false);
    const onDiscard = (chunk: Buffer): void => {
      discarded += chunk.byteLength;
      if (discarded > maxDrainBytes) {
        cleanup(true);
      }
    };
    const timer = setTimeout(() => cleanup(true), OVERSIZED_DRAIN_WAIT_MS);
    timer.unref();
    req.on('data', onDiscard);
    req.once('end', onDone);
    req.once('close', onDone);
    req.once('error', onDone);
    req.resume();
  });
}

function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly status: 400 | 413; readonly error: string }
> {
  const m = getDesktopMessages(locale).capture;
  return new Promise((resolveBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let finished = false;
    let abortingOversized = false;
    const settle = (
      result:
        | { readonly ok: true; readonly body: unknown }
        | { readonly ok: false; readonly status: 400 | 413; readonly error: string },
    ): void => {
      if (finished) return;
      finished = true;
      resolveBody(result);
    };
    const abortOversized = (): void => {
      if (finished || abortingOversized) return;
      abortingOversized = true;
      chunks.length = 0;
      req.off('data', onData);
      void discardCaptureRequestBounded(req, maxBytes, total).finally(() => {
        settle({ ok: false, status: 413, error: m.bodyTooLarge });
      });
    };
    const onData = (chunk: Buffer): void => {
      if (finished || abortingOversized) return;
      total += chunk.byteLength;
      if (total > maxBytes) {
        abortOversized();
        return;
      }
      chunks.push(chunk);
    };

    const rawContentLength = req.headers['content-length'];
    if (typeof rawContentLength === 'string' && /^\d+$/u.test(rawContentLength.trim())) {
      const declared = Number.parseInt(rawContentLength.trim(), 10);
      if (Number.isFinite(declared) && declared > maxBytes) {
        abortOversized();
        return;
      }
    }

    req.on('data', onData);
    req.on('end', () => {
      if (finished || abortingOversized) return;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        settle({ ok: true, body: JSON.parse(text) as unknown });
      } catch {
        settle({ ok: false, status: 400, error: m.invalidJsonBody });
      }
    });
    req.on('error', () => {
      if (abortingOversized) return;
      settle({ ok: false, status: 400, error: m.readRequestFailed });
    });
    req.on('close', () => {
      if (finished || abortingOversized || req.complete) return;
      settle({ ok: false, status: 400, error: m.readRequestAborted });
    });
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  const bytes = Buffer.from(`${JSON.stringify(payload)}\n`, 'utf8');
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(bytes.byteLength),
    'cache-control': 'no-store',
    ...(status === 413 ? { connection: 'close' } : {}),
  };
  try {
    res.writeHead(status, headers);
    res.end(bytes);
  } catch {
    // 忽略连接已提前关闭时的写出异常
  }
}

/**
 * 启动 Electron 主进程内置的离屏视觉截图环回服务（`127.0.0.1:0`）。
 */
export async function startOffscreenCaptureServer(
  getLocale: () => DesktopLocale = () => DEFAULT_DESKTOP_LOCALE,
): Promise<OffscreenCaptureServer> {
  const token = randomBytes(24).toString('hex');
  const renderedHtmlRoutes = new Map<string, { readonly html: Buffer; readonly csp: string }>();
  let serverPort = 0;
  let captureQueue: Promise<void> = Promise.resolve();
  let sharedCaptureSession: Session | null = null;
  let currentAllowedOrigins: ReadonlySet<string> | null = null;

  const getCaptureSession = (): Session => {
    if (sharedCaptureSession !== null) {
      return sharedCaptureSession;
    }
    const s = electronSession.fromPartition('psb-offscreen-capture');
    s.setPermissionRequestHandler((_wc, _permission, callback) => {
      callback(false);
    });
    s.webRequest.onBeforeRequest((details, callback) => {
      const allowed = isAllowedCaptureRequestUrl(details.url);
      if (!allowed) {
        callback({ cancel: true });
        return;
      }
      if (currentAllowedOrigins !== null && isLoopbackHttpUrl(details.url)) {
        const origin = new URL(details.url).origin;
        callback({ cancel: !currentAllowedOrigins.has(origin) });
        return;
      }
      callback({ cancel: false });
    });
    sharedCaptureSession = s;
    return s;
  };

  const runCaptureSerialized = async (
    request: ValidatedOffscreenCaptureRequest,
  ): Promise<OffscreenCaptureResponse> => {
    const queueDeadline = Date.now() + request.timeoutMs;
    const prev = captureQueue;
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    captureQueue = prev.then(
      () => next,
      () => next,
    );
    try {
      await withDeadline(prev, queueDeadline, 'Offscreen capture queue');
    } catch {
      void prev.finally(() => {
        release();
      });
      return {
        available: false,
        backend: 'desktop-electron',
        viewports: [],
        reason: 'Offscreen capture queue timeout',
      };
    }
    try {
      return await executeOffscreenCapture(request, queueDeadline);
    } finally {
      release();
    }
  };

  const executeOffscreenCapture = async (
    request: ValidatedOffscreenCaptureRequest,
    deadlineMs: number,
  ): Promise<OffscreenCaptureResponse> => {
    if (!app.isReady()) {
      await withDeadline(app.whenReady(), deadlineMs, 'Electron ready');
    }

    const reqId = randomBytes(8).toString('hex');
    const captureSession = getCaptureSession();
    const renderServerOrigin = `http://127.0.0.1:${String(serverPort)}`;

    const { navigationOrigins, requestOrigins } = resolveCaptureAllowedOrigins(
      request.target,
      renderServerOrigin,
    );
    currentAllowedOrigins = requestOrigins;
    const firstVp = request.viewports[0]!;
    let routeKey: string | null = null;
    let targetUrl: string;
    if (request.target.kind === 'url') {
      targetUrl = request.target.url;
    } else {
      const csp = resolveCaptureCsp(requestOrigins, request.target.csp);
      routeKey = `/__render/${reqId}`;
      renderedHtmlRoutes.set(routeKey, {
        html: Buffer.from(
          injectBaseTagIfLoopback(request.target.html, request.target.baseUrl),
          'utf8',
        ),
        csp,
      });
      targetUrl = `${renderServerOrigin}${routeKey}`;
    }
    const exactMainUrl = request.target.kind === 'html' ? new URL(targetUrl).href : undefined;

    const win = new BrowserWindow({
      show: false,
      width: firstVp.width,
      height: firstVp.height,
      useContentSize: true,
      backgroundColor: firstVp.tone === 'light' ? '#f7f5f0' : '#0b0c0e',
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        session: captureSession,
        backgroundThrottling: false,
      },
    });

    const consoleErrors: string[] = [];
    let pageErrorCount = 0;

    win.webContents.on('console-message', (details, level, message) => {
      const detailLevel = (details as unknown as { level?: unknown }).level;
      const isError = detailLevel === 'error' || level >= 3;
      if (isError && consoleErrors.length < MAX_CONSOLE_ERRORS) {
        const detailMsg = (details as unknown as { message?: unknown }).message;
        const text = typeof detailMsg === 'string' && detailMsg.length > 0 ? detailMsg : message;
        consoleErrors.push(String(text || 'console.error').slice(0, 300));
      }
    });

    win.webContents.on('will-navigate', (event, url) => {
      if (
        !isAllowedCaptureNavigationUrl(url, navigationOrigins, {
          isMainFrame: true,
          exactMainUrl,
        })
      ) {
        event.preventDefault();
      }
    });
    win.webContents.on('will-frame-navigate', (details) => {
      if (
        !isAllowedCaptureNavigationUrl(details.url, requestOrigins, {
          isMainFrame: details.isMainFrame,
          exactMainUrl: details.isMainFrame ? exactMainUrl : undefined,
        })
      ) {
        details.preventDefault();
      }
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    let debuggerAttached = false;
    const onDebuggerMessage = (_event: unknown, method: string): void => {
      if (method === 'Runtime.exceptionThrown') {
        pageErrorCount += 1;
      }
    };
    try {
      try {
        win.webContents.debugger.attach('1.3');
        debuggerAttached = true;
        win.webContents.debugger.on('message', onDebuggerMessage);
        await withDeadline(
          win.webContents.debugger.sendCommand('Runtime.enable'),
          deadlineMs,
          'Offscreen CDP Runtime.enable',
        ).catch(() => undefined);
      } catch {
        debuggerAttached = false;
      }

      await withDeadline(win.loadURL(targetUrl), deadlineMs, 'Offscreen loadURL');

      const results: OffscreenViewportCaptureResult[] = [];
      for (const vp of request.viewports) {
        const defaultMime = request.format === 'png' ? 'image/png' : 'image/webp';
        try {
          const dpr = vp.deviceScaleFactor ?? 1;
          win.setContentSize(vp.width, vp.height);
          if (debuggerAttached) {
            await withDeadline(
              win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
                width: vp.width,
                height: vp.height,
                screenWidth: vp.width,
                screenHeight: vp.height,
                deviceScaleFactor: dpr,
                mobile: false,
              }),
              deadlineMs,
              'Offscreen CDP metrics',
            ).catch(() => undefined);
            await withDeadline(
              win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
                media: 'screen',
                features: [
                  {
                    name: 'prefers-reduced-motion',
                    value: request.reducedMotion ? 'reduce' : 'no-preference',
                  },
                  ...(vp.tone === undefined
                    ? []
                    : [{ name: 'prefers-color-scheme', value: vp.tone }]),
                ],
              }),
              deadlineMs,
              'Offscreen CDP media',
            ).catch(() => undefined);
          }

          if (vp.fullPage === true) {
            const maxHeightForPixels = Math.max(
              vp.height,
              Math.floor(MAX_VIEWPORT_SCALED_PIXELS / (vp.width * dpr * dpr)),
            );
            const effectiveMaxFullPageHeight = Math.min(MAX_FULL_PAGE_HEIGHT, maxHeightForPixels);
            const measuredHeight = (await withDeadline(
              win.webContents.executeJavaScriptInIsolatedWorld(
                OFFSCREEN_ISOLATED_WORLD_ID,
                [
                  {
                    code: `Math.min(${String(effectiveMaxFullPageHeight)}, Math.max(${String(vp.height)}, Math.ceil(document.documentElement?.scrollHeight || 0)))`,
                  },
                ],
                true,
              ),
              deadlineMs,
              'Offscreen fullPage measure',
            ).catch(() => vp.height)) as unknown;
            if (
              typeof measuredHeight === 'number' &&
              Number.isFinite(measuredHeight) &&
              measuredHeight > vp.height
            ) {
              const targetH = Math.round(measuredHeight);
              win.setContentSize(vp.width, targetH);
              if (debuggerAttached) {
                await withDeadline(
                  win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
                    width: vp.width,
                    height: targetH,
                    screenWidth: vp.width,
                    screenHeight: targetH,
                    deviceScaleFactor: dpr,
                    mobile: false,
                  }),
                  deadlineMs,
                  'Offscreen CDP fullPage metrics',
                ).catch(() => undefined);
              }
            }
          }

          const rawProbe = (await withDeadline(
            win.webContents.executeJavaScriptInIsolatedWorld(
              OFFSCREEN_ISOLATED_WORLD_ID,
              [
                {
                  code: `${OFFSCREEN_SETTLE_AND_PROBE_JS}(${String(request.waitForMs)}, ${String(vp.width)}, ${String(vp.height)})`,
                },
              ],
              true,
            ),
            deadlineMs,
            'Offscreen DOM probe',
          )) as Record<string, unknown>;

          const num = (key: string): number => {
            const val = rawProbe?.[key];
            return typeof val === 'number' && Number.isFinite(val) ? val : 0;
          };
          const contrastWarnings = Array.isArray(rawProbe?.['contrastWarnings'])
            ? (rawProbe['contrastWarnings'] as unknown[])
            : [];

          const domMetrics: OffscreenDomMetrics = {
            viewportWidth: num('viewportWidth'),
            viewportHeight: num('viewportHeight'),
            scrollWidth: num('scrollWidth'),
            scrollHeight: num('scrollHeight'),
            horizontalOverflowPx: num('horizontalOverflowPx'),
            brokenImageCount: num('brokenImageCount'),
            totalImageCount: num('totalImageCount'),
            emptySectionCount: num('emptySectionCount'),
            textLength: num('textLength'),
            invisibleTextCount: num('invisibleTextCount'),
            consoleErrorCount: consoleErrors.length,
            pageErrorCount,
            consoleErrors: [...consoleErrors],
            contrastWarningCount: contrastWarnings.length,
            contrastWarnings,
          };

          const nativeImg = await withDeadline(
            win.webContents.capturePage(),
            deadlineMs,
            'Offscreen capturePage',
          );
          const imgSize = nativeImg.getSize(1);
          const bitmap = nativeImg.toBitmap({ scaleFactor: 1 });
          const pixelMetrics = computeOffscreenPixelMetrics(bitmap, imgSize.width, imgSize.height);
          const pngBytes = nativeImg.toPNG();

          let mimeType: 'image/webp' | 'image/png' = 'image/png';
          let finalBytes = pngBytes;
          if (request.format === 'webp') {
            const maxWidth =
              vp.name === 'thumb' ? 640 : Math.max(vp.width, Math.round(vp.width * dpr));
            const webpBytes = await encodePngToWebpInBrowser(
              win,
              pngBytes,
              request.quality,
              maxWidth,
              deadlineMs,
            );
            if (webpBytes !== null) {
              mimeType = 'image/webp';
              finalBytes = webpBytes;
            }
          }

          results.push({
            viewport: vp,
            ok: true,
            mimeType,
            base64: finalBytes.toString('base64'),
            bytes: finalBytes.byteLength,
            domMetrics,
            pixelMetrics,
          });
        } catch (error: unknown) {
          results.push({
            viewport: vp,
            ok: false,
            mimeType: defaultMime,
            base64: '',
            bytes: 0,
            error: error instanceof Error ? error.message : String(error),
          });
          if (Date.now() >= deadlineMs) {
            break;
          }
        }
      }

      return {
        available: true,
        backend: 'desktop-electron',
        viewports: results,
      };
    } catch (error: unknown) {
      return {
        available: false,
        backend: 'desktop-electron',
        viewports: [],
        reason: error instanceof Error ? error.message : String(error),
      };
    } finally {
      currentAllowedOrigins = null;
      if (routeKey !== null) {
        renderedHtmlRoutes.delete(routeKey);
      }
      if (debuggerAttached && !win.isDestroyed()) {
        try {
          win.webContents.debugger.removeListener('message', onDebuggerMessage);
          win.webContents.debugger.detach();
        } catch {
          // ignore
        }
      }
      if (!win.isDestroyed()) {
        win.destroy();
      }
      await captureSession.clearStorageData().catch(() => undefined);
      await captureSession.clearCache().catch(() => undefined);
    }
  };

  const server: HttpServer = createHttpServer((req, res) => {
    req.on('error', () => undefined);
    res.on('error', () => undefined);

    const pathname = (req.url ?? '/').split('?')[0] ?? '/';
    if (req.method === 'GET' && pathname.startsWith('/__render/')) {
      const route = renderedHtmlRoutes.get(pathname);
      if (res.writableEnded || res.destroyed) {
        return;
      }
      if (route === undefined) {
        try {
          res.writeHead(404);
          res.end('Not Found');
        } catch {
          // 忽略连接已断开时的写出异常
        }
        return;
      }
      try {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': String(route.html.byteLength),
          'cache-control': 'no-store',
          'content-security-policy': route.csp,
          'x-content-type-options': 'nosniff',
        });
        res.end(route.html);
      } catch {
        // 忽略连接已断开时的写出异常
      }
      return;
    }

    if (req.method !== 'POST' || pathname !== '/capture') {
      sendJson(res, 404, { ok: false, error: 'Not Found' });
      return;
    }

    if (!verifyCaptureToken(req.headers['x-psb-capture-token'], token)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    const activeLocale = getLocale();
    void readJsonBody(req, MAX_CAPTURE_BODY_BYTES, activeLocale)
      .then(async (bodyResult) => {
        if (!bodyResult.ok) {
          sendJson(res, bodyResult.status, { ok: false, error: bodyResult.error });
          return;
        }
        const validated = validateCapturePayload(bodyResult.body, activeLocale);
        if (!validated.ok) {
          sendJson(res, 400, { ok: false, error: validated.error });
          return;
        }
        const captureResult = await runCaptureSerialized(validated.value);
        sendJson(res, 200, captureResult);
      })
      .catch((error: unknown) => {
        sendJson(res, 500, {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  });

  serverPort = await new Promise<number>((resolvePort, rejectPort) => {
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePort(typeof addr === 'object' && addr !== null ? addr.port : 0);
    });
  });

  return {
    url: `http://127.0.0.1:${String(serverPort)}`,
    token,
    port: serverPort,
    close: () =>
      new Promise<void>((resolveClose) => {
        renderedHtmlRoutes.clear();
        currentAllowedOrigins = null;
        if (sharedCaptureSession !== null) {
          sharedCaptureSession.webRequest.onBeforeRequest(null);
          sharedCaptureSession = null;
        }
        server.close(() => resolveClose());
        server.closeAllConnections?.();
      }),
  };
}
