/**
 * 双轨视觉截图提供者解析与无头浏览器 CDP 采集实现（Wave 2 / Track 2A / ADR-0110 §4）。
 *
 * 解析优先级：
 * 1. `deps?.visualCaptureProvider`（调用方 / 测试注入）
 * 2. `PSB_DESKTOP_CAPTURE_URL` + `PSB_DESKTOP_CAPTURE_TOKEN`（仅限 127.0.0.1 环回）
 * 3. 用户指针目录中的 `desktop-capture.json`（校验 version=1、127.0.0.1 与 `isPidAlive(pid)`）
 * 4. 本机无头 Edge / Chrome / Chromium（CDP `--headless=new --remote-debugging-port=0`）或可选 Playwright
 * 5. 不可用时优雅返回 `{ available: false, backend: 'unavailable', viewports: [], reason: 'no-capture-backend' }`
 *
 * 硬约束：
 * - F1：严禁导入任何 `apps/*` 包或文件；
 * - 零静态 `import('playwright')` 字面量，保证 `apps/desktop/scripts/build-kernel.mjs` 打包零报错；
 * - 严禁向任何用户站点目录写临时文件；临时用户配置目录仅落在系统 `os.tmpdir()` 并于 `finally` 清理；
 * - 严禁放行外部网络请求（仅允许 `data:`、`blob:`、`about:blank` 与 `127.0.0.1` 环回）。
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { normalizePreviewWebp } from '@psb/media';
import { isPidAlive, resolveUserPointerDir } from '@psb/project-io';

import type { KernelDeps } from '../types.js';
import {
  buildDomAuditProbeExpression,
  decodePngPixelMetrics,
  type VisualContrastWarning,
  type VisualExtendedDomMetrics,
} from './metrics.js';
import {
  DESKTOP_CAPTURE_POINTER_FILE,
  PSB_DESKTOP_CAPTURE_TOKEN_ENV,
  PSB_DESKTOP_CAPTURE_URL_ENV,
  PSB_HEADLESS_BROWSER_ENV,
  type DesktopCapturePointer,
  type VisualCaptureFormat,
  type VisualCaptureProvider,
  type VisualCaptureRequest,
  type VisualCaptureResult,
  type VisualCaptureViewport,
  type VisualCaptureViewportResult,
  type VisualPixelMetrics,
} from './types.js';

const OPTIONAL_PLAYWRIGHT_PACKAGES = ['playwright', 'playwright-core', '@playwright/test'] as const;

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_WAIT_FOR_MS = 120;
const DEFAULT_QUALITY = 82;
const MAX_FULL_PAGE_HEIGHT = 4096;
const MAX_CONSOLE_ERRORS = 20;

export function isLoopbackCaptureUrl(rawUrl: string): URL | null {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.hostname !== '127.0.0.1') {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return null;
  }
  return parsed;
}

function isAllowedCaptureNetworkUrl(rawUrl: string, allowedOrigin?: string): boolean {
  if (rawUrl === 'about:blank' || rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
    return true;
  }
  const parsed = isLoopbackCaptureUrl(rawUrl);
  if (parsed === null) {
    return false;
  }
  if (allowedOrigin !== undefined && allowedOrigin.length > 0) {
    return parsed.origin === allowedOrigin;
  }
  return true;
}

export function readDesktopCapturePointer(
  env: Readonly<Record<string, string | undefined>> = process.env,
): DesktopCapturePointer | null {
  const pointerPath = join(resolveUserPointerDir(env), DESKTOP_CAPTURE_POINTER_FILE);
  let rawText: string;
  try {
    rawText = readFileSync(pointerPath, 'utf8');
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  if (rec['version'] !== 1) {
    return null;
  }
  const url = rec['url'];
  const token = rec['token'];
  const pid = rec['pid'];
  const updatedAt = rec['updatedAt'];
  if (
    typeof url !== 'string' ||
    isLoopbackCaptureUrl(url) === null ||
    typeof token !== 'string' ||
    token.trim().length === 0 ||
    typeof pid !== 'number' ||
    !Number.isInteger(pid) ||
    pid <= 0 ||
    typeof updatedAt !== 'string'
  ) {
    return null;
  }
  if (!isPidAlive(pid)) {
    return null;
  }
  return {
    version: 1,
    url: url.trim(),
    token: token.trim(),
    pid,
    updatedAt,
  };
}

interface PlaywrightChromiumLike {
  executablePath?: () => string;
  launch?: (options: Record<string, unknown>) => Promise<unknown>;
}

type LocalBrowserCandidate =
  | { readonly kind: 'cdp'; readonly executablePath: string }
  | { readonly kind: 'playwright'; readonly chromium: PlaywrightChromiumLike };

function candidateBrowserPaths(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const out: string[] = [];
  const push = (candidate: string | undefined): void => {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      out.push(candidate.trim());
    }
  };
  push(env[PSB_HEADLESS_BROWSER_ENV]);
  push(env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH']);

  if (platform === 'win32') {
    const localAppData = env['LOCALAPPDATA'];
    const programFiles = env['ProgramFiles'] ?? 'C:\\Program Files';
    const programFilesX86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
    push(join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    push(join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    push(join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    push(join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    if (localAppData) {
      push(join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
      push(join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'));
      push(join(localAppData, 'Chromium', 'Application', 'chrome.exe'));
    }
    push(join(programFiles, 'Chromium', 'Application', 'chrome.exe'));
  } else if (platform === 'darwin') {
    push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    push('/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    push('/usr/bin/google-chrome');
    push('/usr/bin/google-chrome-stable');
    push('/usr/bin/chromium');
    push('/usr/bin/chromium-browser');
    push('/usr/bin/microsoft-edge');
    push('/snap/bin/chromium');
  }
  return out;
}

function tryLoadOptionalPlaywright(): PlaywrightChromiumLike | null {
  try {
    const req = createRequire(import.meta.url);
    for (const pkgName of OPTIONAL_PLAYWRIGHT_PACKAGES) {
      try {
        const mod = req(pkgName) as { chromium?: PlaywrightChromiumLike } | undefined;
        if (mod?.chromium !== undefined) {
          return mod.chromium;
        }
      } catch {
        // 可选依赖未安装时静默跳过。
      }
    }
  } catch {
    // 非支持动态 require 的环境时跳过。
  }
  return null;
}

export function findLocalHeadlessBrowser(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
): LocalBrowserCandidate | null {
  for (const executablePath of candidateBrowserPaths(env, platform)) {
    if (existsSync(executablePath)) {
      return { kind: 'cdp', executablePath };
    }
  }
  const pwChromium = tryLoadOptionalPlaywright();
  if (pwChromium !== null) {
    if (typeof pwChromium.executablePath === 'function') {
      try {
        const exe = pwChromium.executablePath();
        if (typeof exe === 'string' && exe.length > 0 && existsSync(exe)) {
          return { kind: 'cdp', executablePath: exe };
        }
      } catch {
        // 若浏览器未下载到本地缓存则回退 launch 检测。
      }
    }
    if (typeof pwChromium.launch === 'function') {
      return { kind: 'playwright', chromium: pwChromium };
    }
  }
  return null;
}

function normalizeCaptureRequest(request: VisualCaptureRequest): {
  readonly format: VisualCaptureFormat;
  readonly quality: number;
  readonly timeoutMs: number;
  readonly waitForMs: number;
  readonly reducedMotion: boolean;
} {
  return {
    format: request.format === 'png' ? 'png' : 'webp',
    quality:
      typeof request.quality === 'number' && Number.isFinite(request.quality)
        ? Math.max(1, Math.min(100, Math.round(request.quality)))
        : DEFAULT_QUALITY,
    timeoutMs:
      typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs)
        ? Math.max(1000, Math.min(60_000, Math.round(request.timeoutMs)))
        : DEFAULT_TIMEOUT_MS,
    waitForMs:
      typeof request.waitForMs === 'number' && Number.isFinite(request.waitForMs)
        ? Math.max(0, Math.min(5000, Math.round(request.waitForMs)))
        : DEFAULT_WAIT_FOR_MS,
    reducedMotion: request.reducedMotion === true,
  };
}

function validateCaptureTarget(request: VisualCaptureRequest): string | null {
  if (request.target.kind === 'url') {
    if (isLoopbackCaptureUrl(request.target.url) === null) {
      return 'non-loopback-url-rejected';
    }
    return null;
  }
  if (
    request.target.baseUrl !== undefined &&
    isLoopbackCaptureUrl(request.target.baseUrl) === null
  ) {
    return 'non-loopback-base-url-rejected';
  }
  return null;
}

function createDesktopHttpCaptureProvider(baseUrl: URL, token: string): VisualCaptureProvider {
  return {
    backend: 'desktop-electron',
    async capture(request: VisualCaptureRequest): Promise<VisualCaptureResult> {
      const targetError = validateCaptureTarget(request);
      if (targetError !== null) {
        return {
          available: false,
          backend: 'desktop-electron',
          viewports: [],
          reason: targetError,
        };
      }
      const opts = normalizeCaptureRequest(request);
      const endpoint = new URL('/capture', baseUrl);
      const totalTimeout = Math.max(
        10_000,
        opts.timeoutMs * Math.max(1, request.viewports.length) + 5_000,
      );
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-psb-capture-token': token,
          },
          body: JSON.stringify({
            target: request.target,
            viewports: request.viewports,
            format: opts.format,
            quality: opts.quality,
            timeoutMs: opts.timeoutMs,
            waitForMs: opts.waitForMs,
            reducedMotion: opts.reducedMotion,
          }),
          signal: AbortSignal.timeout(totalTimeout),
        });
      } catch (error: unknown) {
        return {
          available: false,
          backend: 'desktop-electron',
          viewports: [],
          reason: `desktop-capture-unreachable: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      if (!response.ok) {
        return {
          available: false,
          backend: 'desktop-electron',
          viewports: [],
          reason: `desktop-capture-http-${String(response.status)}`,
        };
      }
      const rawPayload = (await response.json().catch(() => null)) as {
        available?: unknown;
        viewports?: unknown;
        reason?: unknown;
      } | null;
      if (
        rawPayload === null ||
        typeof rawPayload.available !== 'boolean' ||
        !Array.isArray(rawPayload.viewports)
      ) {
        return {
          available: false,
          backend: 'desktop-electron',
          viewports: [],
          reason: 'desktop-capture-invalid-payload',
        };
      }

      const normalizedViewports: VisualCaptureViewportResult[] = [];
      for (const rawItem of rawPayload.viewports) {
        if (typeof rawItem !== 'object' || rawItem === null || Array.isArray(rawItem)) {
          continue;
        }
        const item = rawItem as VisualCaptureViewportResult;
        if (
          opts.format === 'webp' &&
          item.ok &&
          item.mimeType === 'image/png' &&
          item.base64.length > 0
        ) {
          try {
            const rawPng = Buffer.from(item.base64, 'base64');
            const dpr = item.viewport.deviceScaleFactor ?? 1;
            const maxWidth =
              item.viewport.name === 'thumb'
                ? 640
                : Math.max(item.viewport.width, Math.round(item.viewport.width * dpr));
            const webpBuf = await normalizePreviewWebp(rawPng, maxWidth);
            normalizedViewports.push({
              ...item,
              mimeType: 'image/webp',
              base64: webpBuf.toString('base64'),
              bytes: webpBuf.byteLength,
            });
            continue;
          } catch {
            // 若转换失败则保留原始 PNG 帧
          }
        }
        normalizedViewports.push(item);
      }

      return {
        available: rawPayload.available,
        backend: 'desktop-electron',
        viewports: normalizedViewports,
        ...(typeof rawPayload.reason === 'string' ? { reason: rawPayload.reason } : {}),
      };
    },
  };
}

function injectBaseTagIfLoopback(html: string, baseUrl: string | undefined): string {
  if (baseUrl === undefined || isLoopbackCaptureUrl(baseUrl) === null) {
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

async function startEphemeralHtmlServer(
  html: string,
  baseUrl?: string,
  csp?: string,
): Promise<{ readonly url: string; close(): Promise<void> }> {
  const docBytes = Buffer.from(injectBaseTagIfLoopback(html, baseUrl), 'utf8');
  const server: HttpServer = createHttpServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0] ?? '/';
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': String(docBytes.byteLength),
        'cache-control': 'no-store',
        ...(csp === undefined || csp.length === 0 ? {} : { 'content-security-policy': csp }),
      });
      res.end(docBytes);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });
  const port = await new Promise<number>((resolvePort, rejectPort) => {
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePort(typeof addr === 'object' && addr !== null ? addr.port : 0);
    });
  });
  return {
    url: `http://127.0.0.1:${String(port)}/index.html`,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

class CdpWebSocketClient {
  private readonly ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      readonly resolve: (value: Record<string, unknown>) => void;
      readonly reject: (reason: Error) => void;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly eventListeners = new Set<
    (method: string, params: Record<string, unknown>, sessionId?: string) => void
  >();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener('message', (event) => {
      const raw = typeof event.data === 'string' ? event.data : String(event.data);
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }
      if (typeof msg['id'] === 'number') {
        const waiter = this.pending.get(msg['id']);
        if (waiter !== undefined) {
          this.pending.delete(msg['id']);
          clearTimeout(waiter.timer);
          if (msg['error'] !== undefined) {
            const errObj = msg['error'] as { message?: unknown };
            waiter.reject(
              new Error(typeof errObj?.message === 'string' ? errObj.message : 'CDP command error'),
            );
          } else {
            waiter.resolve((msg['result'] as Record<string, unknown> | undefined) ?? {});
          }
        }
        return;
      }
      if (typeof msg['method'] === 'string') {
        const params = (msg['params'] as Record<string, unknown> | undefined) ?? {};
        const sid = typeof msg['sessionId'] === 'string' ? msg['sessionId'] : undefined;
        for (const listener of this.eventListeners) {
          listener(msg['method'], params, sid);
        }
      }
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const [id, waiter] of this.pending.entries()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('CDP WebSocket closed'));
        this.pending.delete(id);
      }
    });
  }

  static connect(wsUrl: string, timeoutMs: number): Promise<CdpWebSocketClient> {
    return new Promise((resolveConn, rejectConn) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        rejectConn(new Error('CDP WebSocket connect timeout'));
      }, timeoutMs);

      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolveConn(new CdpWebSocketClient(ws));
        },
        { once: true },
      );
      ws.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          rejectConn(new Error('CDP WebSocket connect error'));
        },
        { once: true },
      );
    });
  }

  onEvent(
    listener: (method: string, params: Record<string, unknown>, sessionId?: string) => void,
  ): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  send(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = 15_000,
  ): Promise<Record<string, unknown>> {
    if (this.closed) {
      return Promise.reject(new Error('CDP WebSocket is closed'));
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolveCmd, rejectCmd) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCmd(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveCmd, reject: rejectCmd, timer });
      this.ws.send(
        JSON.stringify({
          id,
          method,
          params,
          ...(sessionId === undefined ? {} : { sessionId }),
        }),
      );
    });
  }

  close(): void {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

function launchCdpBrowser(
  executablePath: string,
  userDataDir: string,
  timeoutMs: number,
): Promise<{ readonly proc: ChildProcess; readonly wsUrl: string }> {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--mute-audio',
    '--hide-scrollbars',
    `--user-data-dir=${userDataDir}`,
    ...(process.platform === 'linux' &&
    typeof process.getuid === 'function' &&
    process.getuid() === 0
      ? ['--no-sandbox']
      : []),
    'about:blank',
  ];

  return new Promise((resolveLaunch, rejectLaunch) => {
    const proc = spawn(executablePath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    let stderrText = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killBrowserProcess(proc);
      rejectLaunch(new Error(`Headless browser CDP startup timed out: ${stderrText.slice(-300)}`));
    }, timeoutMs);

    const onError = (err: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectLaunch(err);
    };
    const onExit = (code: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectLaunch(
        new Error(`Headless browser exited early (${String(code)}): ${stderrText.slice(-300)}`),
      );
    };
    proc.once('error', onError);
    proc.once('exit', onExit);

    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrText += chunk.toString('utf8');
      const match = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/u.exec(stderrText);
      if (match !== null && !settled) {
        settled = true;
        clearTimeout(timer);
        proc.off('error', onError);
        proc.off('exit', onExit);
        resolveLaunch({ proc, wsUrl: match[1]! });
      }
    });
  });
}

function killBrowserProcess(proc: ChildProcess): void {
  const pid = proc.pid;
  try {
    proc.kill('SIGKILL');
  } catch {
    // ignore
  }
  if (process.platform === 'win32' && pid !== undefined) {
    try {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      // ignore
    }
  }
}

const SETTLE_PAGE_EXPRESSION = `(async (waitForMs) => {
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
})`;

function buildFullDomMetrics(
  probeRaw: unknown,
  consoleErrors: readonly string[],
  pageErrorCount: number,
): VisualExtendedDomMetrics {
  const obj =
    typeof probeRaw === 'object' && probeRaw !== null && !Array.isArray(probeRaw)
      ? (probeRaw as Record<string, unknown>)
      : {};
  const num = (key: string): number =>
    typeof obj[key] === 'number' && Number.isFinite(obj[key]) ? obj[key] : 0;
  const warnings = Array.isArray(obj['contrastWarnings'])
    ? (obj['contrastWarnings'] as VisualContrastWarning[])
    : [];
  return {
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
    contrastWarningCount: warnings.length,
    contrastWarnings: warnings,
  };
}

async function encodeScreenshotOutput(
  pngBytes: Buffer,
  viewport: VisualCaptureViewport,
  format: VisualCaptureFormat,
): Promise<{
  readonly mimeType: 'image/webp' | 'image/png';
  readonly base64: string;
  readonly bytes: number;
  readonly pixelMetrics: VisualPixelMetrics | undefined;
}> {
  const pixelMetrics = decodePngPixelMetrics(pngBytes) ?? undefined;
  if (format === 'png') {
    return {
      mimeType: 'image/png',
      base64: pngBytes.toString('base64'),
      bytes: pngBytes.byteLength,
      pixelMetrics,
    };
  }
  const dpr = viewport.deviceScaleFactor ?? 1;
  const maxWidth =
    viewport.name === 'thumb' ? 640 : Math.max(viewport.width, Math.round(viewport.width * dpr));
  const webpBuffer = await normalizePreviewWebp(pngBytes, maxWidth);
  return {
    mimeType: 'image/webp',
    base64: webpBuffer.toString('base64'),
    bytes: webpBuffer.byteLength,
    pixelMetrics,
  };
}

async function captureWithCdpBinary(
  executablePath: string,
  request: VisualCaptureRequest,
): Promise<VisualCaptureResult> {
  const targetError = validateCaptureTarget(request);
  if (targetError !== null) {
    return {
      available: false,
      backend: 'headless-chromium',
      viewports: [],
      reason: targetError,
    };
  }
  if (request.viewports.length === 0) {
    return { available: true, backend: 'headless-chromium', viewports: [] };
  }

  const opts = normalizeCaptureRequest(request);
  const userDataDir = await mkdtemp(join(tmpdir(), 'psb-cdp-'));
  let htmlServer: { readonly url: string; close(): Promise<void> } | null = null;
  let proc: ChildProcess | null = null;
  let client: CdpWebSocketClient | null = null;

  try {
    const targetUrl =
      request.target.kind === 'url'
        ? request.target.url
        : ((htmlServer = await startEphemeralHtmlServer(
            request.target.html,
            request.target.baseUrl,
            request.target.csp,
          )),
          htmlServer.url);
    const allowedOrigin = isLoopbackCaptureUrl(targetUrl)?.origin;

    const launched = await launchCdpBrowser(executablePath, userDataDir, opts.timeoutMs);
    proc = launched.proc;
    client = await CdpWebSocketClient.connect(launched.wsUrl, opts.timeoutMs);

    const { targetId } = (await client.send('Target.createTarget', {
      url: 'about:blank',
    })) as { targetId?: string };
    if (typeof targetId !== 'string' || targetId.length === 0) {
      throw new Error('Failed to create CDP page target');
    }
    const { sessionId } = (await client.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    })) as { sessionId?: string };
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new Error('Failed to attach to CDP page target');
    }

    const consoleErrors: string[] = [];
    let pageErrorCount = 0;
    let loadResolve: (() => void) | null = null;

    client.onEvent((method, params, sid) => {
      if (sid !== sessionId) return;
      if (method === 'Fetch.requestPaused') {
        const reqObj = params['request'] as Record<string, unknown> | undefined;
        const reqUrl = typeof reqObj?.['url'] === 'string' ? reqObj['url'] : '';
        const requestId = typeof params['requestId'] === 'string' ? params['requestId'] : '';
        if (requestId.length > 0) {
          if (isAllowedCaptureNetworkUrl(reqUrl, allowedOrigin)) {
            void client
              ?.send('Fetch.continueRequest', { requestId }, sessionId)
              .catch(() => undefined);
          } else {
            void client
              ?.send('Fetch.failRequest', { requestId, errorReason: 'AccessDenied' }, sessionId)
              .catch(() => undefined);
          }
        }
      } else if (method === 'Page.loadEventFired') {
        loadResolve?.();
        loadResolve = null;
      } else if (method === 'Runtime.consoleAPICalled' && params['type'] === 'error') {
        const args = Array.isArray(params['args']) ? params['args'] : [];
        const msg = args
          .map((item) => {
            const rec = item as { value?: unknown; description?: unknown };
            return typeof rec?.value === 'string'
              ? rec.value
              : typeof rec?.description === 'string'
                ? rec.description
                : '';
          })
          .filter(Boolean)
          .join(' ')
          .slice(0, 300);
        if (consoleErrors.length < MAX_CONSOLE_ERRORS) {
          consoleErrors.push(msg || 'console.error');
        }
      } else if (method === 'Runtime.exceptionThrown') {
        pageErrorCount += 1;
        const details = params['exceptionDetails'] as
          { text?: unknown; exception?: { description?: unknown } } | undefined;
        const msg =
          typeof details?.exception?.description === 'string'
            ? details.exception.description
            : typeof details?.text === 'string'
              ? details.text
              : 'Uncaught page exception';
        if (consoleErrors.length < MAX_CONSOLE_ERRORS) {
          consoleErrors.push(msg.slice(0, 300));
        }
      }
    });

    await client.send('Page.enable', {}, sessionId, opts.timeoutMs);
    await client.send('Runtime.enable', {}, sessionId, opts.timeoutMs);
    await client.send(
      'Fetch.enable',
      { patterns: [{ urlPattern: '*' }] },
      sessionId,
      opts.timeoutMs,
    );

    const firstVp = request.viewports[0]!;
    await client.send(
      'Emulation.setDeviceMetricsOverride',
      {
        width: firstVp.width,
        height: firstVp.height,
        screenWidth: firstVp.width,
        screenHeight: firstVp.height,
        deviceScaleFactor: firstVp.deviceScaleFactor ?? 1,
        mobile: false,
      },
      sessionId,
      opts.timeoutMs,
    );

    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    const loadDone = new Promise<void>((resolveLoad) => {
      loadResolve = () => {
        if (loadTimer !== undefined) {
          clearTimeout(loadTimer);
          loadTimer = undefined;
        }
        resolveLoad();
      };
      loadTimer = setTimeout(() => {
        loadResolve = null;
        loadTimer = undefined;
        resolveLoad();
      }, opts.timeoutMs);
    });
    const navResult = await client.send(
      'Page.navigate',
      { url: targetUrl },
      sessionId,
      opts.timeoutMs,
    );
    if (typeof navResult['errorText'] === 'string' && navResult['errorText'].length > 0) {
      if (loadTimer !== undefined) {
        clearTimeout(loadTimer);
        loadTimer = undefined;
      }
      throw new Error(`Navigation failed: ${navResult['errorText']}`);
    }
    await loadDone;

    const results: VisualCaptureViewportResult[] = [];
    for (const vp of request.viewports) {
      const mimeType = opts.format === 'png' ? 'image/png' : 'image/webp';
      try {
        const dpr = vp.deviceScaleFactor ?? 1;
        await client.send(
          'Emulation.setDeviceMetricsOverride',
          {
            width: vp.width,
            height: vp.height,
            screenWidth: vp.width,
            screenHeight: vp.height,
            deviceScaleFactor: dpr,
            mobile: false,
          },
          sessionId,
          opts.timeoutMs,
        );
        const mediaFeatures = [
          {
            name: 'prefers-reduced-motion',
            value: opts.reducedMotion ? 'reduce' : 'no-preference',
          },
          ...(vp.tone === undefined ? [] : [{ name: 'prefers-color-scheme', value: vp.tone }]),
        ];
        await client.send(
          'Emulation.setEmulatedMedia',
          { media: 'screen', features: mediaFeatures },
          sessionId,
          opts.timeoutMs,
        );
        await client.send(
          'Runtime.evaluate',
          {
            expression: `${SETTLE_PAGE_EXPRESSION}(${String(opts.waitForMs)})`,
            awaitPromise: true,
          },
          sessionId,
          opts.timeoutMs,
        );

        if (vp.fullPage === true) {
          const hEval = await client.send(
            'Runtime.evaluate',
            {
              expression:
                'Math.min(' +
                String(MAX_FULL_PAGE_HEIGHT) +
                ', Math.max(' +
                String(vp.height) +
                ', Math.ceil(document.documentElement?.scrollHeight || 0)))',
              returnByValue: true,
            },
            sessionId,
            opts.timeoutMs,
          );
          const nextHeight = (hEval['result'] as { value?: unknown } | undefined)?.value;
          if (
            typeof nextHeight === 'number' &&
            Number.isFinite(nextHeight) &&
            nextHeight > vp.height
          ) {
            await client.send(
              'Emulation.setDeviceMetricsOverride',
              {
                width: vp.width,
                height: Math.round(nextHeight),
                screenWidth: vp.width,
                screenHeight: Math.round(nextHeight),
                deviceScaleFactor: dpr,
                mobile: false,
              },
              sessionId,
              opts.timeoutMs,
            );
          }
        }

        const domEval = await client.send(
          'Runtime.evaluate',
          {
            expression: buildDomAuditProbeExpression(vp.width, vp.height),
            returnByValue: true,
          },
          sessionId,
          opts.timeoutMs,
        );
        const domMetrics = buildFullDomMetrics(
          (domEval['result'] as { value?: unknown } | undefined)?.value,
          consoleErrors,
          pageErrorCount,
        );

        const shot = await client.send(
          'Page.captureScreenshot',
          { format: 'png', fromSurface: true },
          sessionId,
          opts.timeoutMs,
        );
        const base64Png = typeof shot['data'] === 'string' ? shot['data'] : '';
        if (base64Png.length === 0) {
          throw new Error('Empty screenshot data from CDP');
        }
        const pngBytes = Buffer.from(base64Png, 'base64');
        const encoded = await encodeScreenshotOutput(pngBytes, vp, opts.format);

        results.push({
          viewport: vp,
          ok: true,
          mimeType: encoded.mimeType,
          base64: encoded.base64,
          bytes: encoded.bytes,
          domMetrics,
          ...(encoded.pixelMetrics === undefined ? {} : { pixelMetrics: encoded.pixelMetrics }),
        });
      } catch (error: unknown) {
        results.push({
          viewport: vp,
          ok: false,
          mimeType,
          base64: '',
          bytes: 0,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      available: true,
      backend: 'headless-chromium',
      viewports: results,
    };
  } catch (error: unknown) {
    return {
      available: false,
      backend: 'headless-chromium',
      viewports: [],
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    client?.close();
    if (proc !== null) {
      killBrowserProcess(proc);
    }
    if (htmlServer !== null) {
      await htmlServer.close().catch(() => undefined);
    }
    await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

interface PlaywrightRouteLike {
  request(): { url(): string };
  continue(): Promise<void>;
  abort(): Promise<void>;
}

interface PlaywrightPageLike {
  on(ev: string, fn: (...args: unknown[]) => void): void;
  setViewportSize(s: { width: number; height: number }): Promise<void>;
  emulateMedia(m: Record<string, unknown>): Promise<void>;
  goto(u: string, o: Record<string, unknown>): Promise<void>;
  evaluate<T>(fn: string): Promise<T>;
  screenshot(o: Record<string, unknown>): Promise<Buffer>;
}

interface PlaywrightContextLike {
  route(pattern: string, handler: (route: PlaywrightRouteLike) => Promise<void>): Promise<void>;
  newPage(): Promise<PlaywrightPageLike>;
}

interface PlaywrightBrowserLike {
  newContext(o: Record<string, unknown>): Promise<PlaywrightContextLike>;
  close(): Promise<void>;
}

async function captureWithPlaywrightFallback(
  chromium: PlaywrightChromiumLike,
  request: VisualCaptureRequest,
): Promise<VisualCaptureResult> {
  const targetError = validateCaptureTarget(request);
  if (targetError !== null) {
    return {
      available: false,
      backend: 'headless-chromium',
      viewports: [],
      reason: targetError,
    };
  }
  if (typeof chromium.launch !== 'function') {
    return {
      available: false,
      backend: 'unavailable',
      viewports: [],
      reason: 'no-capture-backend',
    };
  }
  const opts = normalizeCaptureRequest(request);
  let htmlServer: { readonly url: string; close(): Promise<void> } | null = null;
  let browser: PlaywrightBrowserLike | null = null;

  try {
    const targetUrl =
      request.target.kind === 'url'
        ? request.target.url
        : ((htmlServer = await startEphemeralHtmlServer(
            request.target.html,
            request.target.baseUrl,
            request.target.csp,
          )),
          htmlServer.url);
    const allowedOrigin = isLoopbackCaptureUrl(targetUrl)?.origin;

    const launched = (await chromium.launch({ headless: true })) as PlaywrightBrowserLike;
    browser = launched;
    const firstVp = request.viewports[0] ?? { name: 'desktop', width: 1200, height: 800 };
    const context = await launched.newContext({
      viewport: { width: firstVp.width, height: firstVp.height },
      deviceScaleFactor: firstVp.deviceScaleFactor ?? 1,
      reducedMotion: opts.reducedMotion ? 'reduce' : 'no-preference',
    });
    await context.route('**/*', async (route: PlaywrightRouteLike) => {
      if (isAllowedCaptureNetworkUrl(route.request().url(), allowedOrigin)) {
        await route.continue();
      } else {
        await route.abort();
      }
    });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    let pageErrorCount = 0;
    page.on('console', (msg: unknown) => {
      const m = msg as { type?: () => string; text?: () => string };
      if (m.type?.() === 'error' && consoleErrors.length < MAX_CONSOLE_ERRORS) {
        consoleErrors.push((m.text?.() ?? 'console.error').slice(0, 300));
      }
    });
    page.on('pageerror', (err: unknown) => {
      pageErrorCount += 1;
      if (consoleErrors.length < MAX_CONSOLE_ERRORS) {
        consoleErrors.push((err instanceof Error ? err.message : String(err)).slice(0, 300));
      }
    });

    await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: opts.timeoutMs });

    const results: VisualCaptureViewportResult[] = [];
    for (const vp of request.viewports) {
      const mimeType = opts.format === 'png' ? 'image/png' : 'image/webp';
      try {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.emulateMedia({
          reducedMotion: opts.reducedMotion ? 'reduce' : 'no-preference',
          ...(vp.tone === undefined ? {} : { colorScheme: vp.tone }),
        });
        await page.evaluate(`${SETTLE_PAGE_EXPRESSION}(${String(opts.waitForMs)})`);
        const probeRaw = await page.evaluate(buildDomAuditProbeExpression(vp.width, vp.height));
        const domMetrics = buildFullDomMetrics(probeRaw, consoleErrors, pageErrorCount);
        const pngBytes = await page.screenshot({
          type: 'png',
          fullPage: vp.fullPage === true,
        });
        const encoded = await encodeScreenshotOutput(Buffer.from(pngBytes), vp, opts.format);
        results.push({
          viewport: vp,
          ok: true,
          mimeType: encoded.mimeType,
          base64: encoded.base64,
          bytes: encoded.bytes,
          domMetrics,
          ...(encoded.pixelMetrics === undefined ? {} : { pixelMetrics: encoded.pixelMetrics }),
        });
      } catch (error: unknown) {
        results.push({
          viewport: vp,
          ok: false,
          mimeType,
          base64: '',
          bytes: 0,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      available: true,
      backend: 'headless-chromium',
      viewports: results,
    };
  } catch (error: unknown) {
    return {
      available: false,
      backend: 'headless-chromium',
      viewports: [],
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await browser?.close().catch(() => undefined);
    if (htmlServer !== null) {
      await htmlServer.close().catch(() => undefined);
    }
  }
}

/**
 * 解析当前可用的双轨视觉截图提供者（桌面离屏注入 / 环回桥接 / 用户指针 / 本机无头浏览器 / 降级）。
 */
export function resolveVisualCaptureProvider(
  deps?: Pick<KernelDeps, 'visualCaptureProvider' | 'env'>,
): VisualCaptureProvider {
  if (deps?.visualCaptureProvider !== undefined) {
    return deps.visualCaptureProvider;
  }

  const env = deps?.env ?? process.env;
  const envUrl = env[PSB_DESKTOP_CAPTURE_URL_ENV]?.trim();
  const envToken = env[PSB_DESKTOP_CAPTURE_TOKEN_ENV]?.trim();
  if (envUrl !== undefined && envUrl.length > 0 && envToken !== undefined && envToken.length > 0) {
    const parsed = isLoopbackCaptureUrl(envUrl);
    if (parsed !== null) {
      return createDesktopHttpCaptureProvider(parsed, envToken);
    }
  }

  const pointer = readDesktopCapturePointer(env);
  if (pointer !== null) {
    const parsed = isLoopbackCaptureUrl(pointer.url);
    if (parsed !== null) {
      return createDesktopHttpCaptureProvider(parsed, pointer.token);
    }
  }

  const localBrowser = findLocalHeadlessBrowser(env);
  if (localBrowser !== null) {
    return {
      backend: 'headless-chromium',
      capture: (request) =>
        localBrowser.kind === 'cdp'
          ? captureWithCdpBinary(localBrowser.executablePath, request)
          : captureWithPlaywrightFallback(localBrowser.chromium, request),
    };
  }

  return {
    backend: 'unavailable',
    capture: () =>
      Promise.resolve({
        available: false,
        backend: 'unavailable',
        viewports: [],
        reason: 'no-capture-backend',
      }),
  };
}
