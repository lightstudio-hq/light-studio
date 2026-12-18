/**
 * Track 2A 双轨视觉截图与自审（ADR-0110 §4）黑盒验收测试：
 * 1. `evaluateVisualAudit` / `evaluateThemeContrastAlerts` / `computeWcagContrastRatio` / `buildThumbViewportSpec`；
 * 2. `resolveVisualCaptureProvider` 四级解析优先级（注入 → ENV 环回 → `desktop-capture.json` 指针 → 本机无头浏览器/降级）；
 * 3. `psb_preview_and_audit`（`html` / `block` / `page` / `prototype`、WebP ImageContent、`localeGaps`、零临时文件、`serverMode` 防线）；
 * 4. `apps/desktop/src/services.ts` `writeDesktopCapturePointer` / `removeDesktopCapturePointer` 原子写与 PID 归属清理。
 */

import { existsSync, readdirSync } from 'node:fs';
import type * as FsModule from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type * as NodeModule from 'node:module';
import { join, relative } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DESKTOP_CAPTURE_POINTER_FILE as DESKTOP_SERVICE_POINTER_FILE,
  removeDesktopCapturePointer,
  removeDesktopCapturePointerSync,
  resolveDesktopUserPointerDir,
  writeDesktopCapturePointer,
} from '../../../apps/desktop/src/services.js';
import {
  USER_POINTER_DIR_ENV,
  writePrototypeFiles,
} from '../../../packages/project-io/src/index.js';
import {
  DESKTOP_CAPTURE_POINTER_FILE,
  MCP_TOOLS,
  PSB_DESKTOP_CAPTURE_TOKEN_ENV,
  PSB_DESKTOP_CAPTURE_URL_ENV,
  PSB_HEADLESS_BROWSER_ENV,
  STANDARD_AUDIT_VIEWPORTS,
  type VisualCaptureProvider,
  type VisualCaptureRequest,
  type VisualCaptureResult,
  type VisualCaptureViewportResult,
  type VisualPixelMetrics,
} from '../../../packages/skill-cli/src/index.js';
import { callMcpTool } from '../../../packages/skill-cli/src/mcp/tools.js';
import type {
  McpImageContent,
  McpRichContentItem,
  McpRuntimeContext,
} from '../../../packages/skill-cli/src/mcp/tools/shared.js';
import {
  findLocalHeadlessBrowser,
  isLoopbackCaptureUrl,
  readDesktopCapturePointer,
  resolveVisualCaptureProvider,
} from '../../../packages/skill-cli/src/visual-audit/capture.js';
import {
  NO_CAPTURE_BACKEND_GUIDANCE,
  buildThumbViewportSpec,
  computeWcagContrastRatio,
  decodePngPixelMetrics,
  evaluateThemeContrastAlerts,
  evaluateVisualAudit,
  type VisualExtendedDomMetrics,
} from '../../../packages/skill-cli/src/visual-audit/metrics.js';
import { S5_PAGE, upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import {
  FIXED_NOW,
  REPO_ROOT,
  copyMinimalFixture,
  freshDir,
  makeDeps,
  removeDir,
} from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

const TINY_WEBP_BASE64 = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAQAcJaQAA3AA/v3AgAA=';
const TINY_WEBP_BYTES = Buffer.from(TINY_WEBP_BASE64, 'base64').byteLength;

// 1x1 合法 PNG，用于测试环回服务端返回 PNG 时客户端自动按 format=webp 归一化。
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

const createdDirs: string[] = [];
const activeServers: HttpServer[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop()!;
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
  }
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

function cleanDomMetrics(
  overrides: Partial<VisualExtendedDomMetrics> = {},
): VisualExtendedDomMetrics {
  return {
    viewportWidth: 1200,
    viewportHeight: 800,
    scrollWidth: 1200,
    scrollHeight: 960,
    horizontalOverflowPx: 0,
    brokenImageCount: 0,
    totalImageCount: 2,
    emptySectionCount: 0,
    textLength: 180,
    invisibleTextCount: 0,
    consoleErrorCount: 0,
    pageErrorCount: 0,
    consoleErrors: [],
    contrastWarningCount: 0,
    contrastWarnings: [],
    ...overrides,
  };
}

function cleanPixelMetrics(overrides: Partial<VisualPixelMetrics> = {}): VisualPixelMetrics {
  return {
    width: 1200,
    height: 800,
    lumaAvg: 48,
    lumaMin: 8,
    lumaMax: 230,
    isBlankFrame: false,
    ...overrides,
  };
}

function makeViewportResult(
  name: 'desktop' | 'mobile',
  domOverrides: Partial<VisualExtendedDomMetrics> = {},
  pixelOverrides: Partial<VisualPixelMetrics> = {},
  extra: Partial<VisualCaptureViewportResult> = {},
): VisualCaptureViewportResult {
  const viewport = STANDARD_AUDIT_VIEWPORTS.find((vp) => vp.name === name)!;
  return {
    viewport,
    ok: true,
    mimeType: 'image/webp',
    base64: TINY_WEBP_BASE64,
    bytes: TINY_WEBP_BYTES,
    domMetrics: cleanDomMetrics({
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      scrollWidth: viewport.width,
      ...domOverrides,
    }),
    pixelMetrics: cleanPixelMetrics({
      width: viewport.width,
      height: viewport.height,
      ...pixelOverrides,
    }),
    ...extra,
  };
}

function createDeterministicProvider(options?: {
  readonly desktopDom?: Partial<VisualExtendedDomMetrics>;
  readonly mobileDom?: Partial<VisualExtendedDomMetrics>;
  readonly desktopPixel?: Partial<VisualPixelMetrics>;
  readonly mobilePixel?: Partial<VisualPixelMetrics>;
  readonly onCapture?: (req: VisualCaptureRequest) => void;
}): VisualCaptureProvider {
  return {
    backend: 'injected',
    capture(request: VisualCaptureRequest): Promise<VisualCaptureResult> {
      options?.onCapture?.(request);
      return Promise.resolve({
        available: true,
        backend: 'injected',
        viewports: request.viewports.map((vp) => {
          const isMobile = vp.name === 'mobile' || vp.width <= 480;
          const domOverrides = isMobile ? options?.mobileDom : options?.desktopDom;
          const pixelOverrides = isMobile ? options?.mobilePixel : options?.desktopPixel;
          return {
            viewport: vp,
            ok: true,
            mimeType: 'image/webp',
            base64: TINY_WEBP_BASE64,
            bytes: TINY_WEBP_BYTES,
            domMetrics: cleanDomMetrics({
              viewportWidth: vp.width,
              viewportHeight: vp.height,
              scrollWidth: vp.width,
              ...domOverrides,
            }),
            pixelMetrics: cleanPixelMetrics({
              width: vp.width,
              height: vp.height,
              ...pixelOverrides,
            }),
          };
        }),
      });
    },
  };
}

function snapshotTree(rootDir: string): string[] {
  const entries: string[] = [];
  const walk = (dir: string): void => {
    for (const dirent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, dirent.name);
      entries.push(relative(rootDir, full).replaceAll('\\', '/'));
      if (dirent.isDirectory()) {
        walk(full);
      }
    }
  };
  walk(rootDir);
  return entries.sort();
}

function findDeadPid(): number {
  for (const candidate of [999_999, 888_888, 777_777, 4_194_300]) {
    try {
      process.kill(candidate, 0);
    } catch {
      return candidate;
    }
  }
  return 999_999_999;
}

async function startMockCaptureServer(expectedToken: string): Promise<{
  readonly url: string;
  readonly received: Array<{
    readonly tokenHeader: string | string[] | undefined;
    readonly body: Record<string, unknown>;
  }>;
}> {
  const received: Array<{
    readonly tokenHeader: string | string[] | undefined;
    readonly body: Record<string, unknown>;
  }> = [];

  const server = createHttpServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const tokenHeader = req.headers['x-psb-capture-token'];
      if (req.method !== 'POST' || req.url !== '/capture' || tokenHeader !== expectedToken) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ available: false, reason: 'unauthorized' }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      received.push({ tokenHeader, body });
      const viewports = (body['viewports'] as VisualCaptureRequest['viewports']) ?? [];
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          available: true,
          backend: 'desktop-electron',
          viewports: viewports.map((vp) => ({
            viewport: vp,
            ok: true,
            mimeType: 'image/png',
            base64: TINY_PNG_BASE64,
            bytes: Buffer.from(TINY_PNG_BASE64, 'base64').byteLength,
            domMetrics: cleanDomMetrics({
              viewportWidth: vp.width,
              viewportHeight: vp.height,
              scrollWidth: vp.width,
            }),
            pixelMetrics: cleanPixelMetrics({ width: vp.width, height: vp.height }),
          })),
        }),
      );
    });
  });

  activeServers.push(server);
  const port = await new Promise<number>((resolvePort, rejectPort) => {
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePort(typeof addr === 'object' && addr !== null ? addr.port : 0);
    });
  });
  return { url: `http://127.0.0.1:${String(port)}`, received };
}

describe('视觉审计纯函数与对比度评估（metrics.ts）', () => {
  it('evaluateVisualAudit 对健康双视口给出 pass / 100 分，对不可用环境给出 warn / 0 分与引导文案', () => {
    const passAudit = evaluateVisualAudit({
      available: true,
      backend: 'injected',
      viewports: [makeViewportResult('desktop'), makeViewportResult('mobile')],
    });
    expect(passAudit.verdict).toBe('pass');
    expect(passAudit.score).toBe(100);
    expect(passAudit.errorCount).toBe(0);
    expect(passAudit.warningCount).toBe(0);
    expect(passAudit.issues).toEqual([]);
    expect(passAudit.viewportSummaries).toHaveLength(2);

    const unavailableAudit = evaluateVisualAudit({
      available: false,
      backend: 'unavailable',
      viewports: [],
      reason: 'no-capture-backend',
    });
    expect(unavailableAudit.available).toBe(false);
    expect(unavailableAudit.verdict).toBe('warn');
    expect(unavailableAudit.score).toBe(0);
    expect(unavailableAudit.installGuidance).toBe(NO_CAPTURE_BACKEND_GUIDANCE);
  });

  it('表驱动校验各类视觉缺陷码、严重度、分数扣减与 verdict 判定', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly capture: VisualCaptureResult;
      readonly extraAlerts?: ReturnType<typeof evaluateThemeContrastAlerts>;
      readonly expectedCode: string;
      readonly expectedSeverity: 'error' | 'warning';
      readonly expectedVerdict: 'warn' | 'fail';
      readonly expectedScore: number;
    }> = [
      {
        name: '横向溢出 > 0（visual.horizontal_overflow）',
        capture: {
          available: true,
          backend: 'injected',
          viewports: [makeViewportResult('mobile', { horizontalOverflowPx: 42, scrollWidth: 432 })],
        },
        expectedCode: 'visual.horizontal_overflow',
        expectedSeverity: 'error',
        expectedVerdict: 'fail',
        expectedScore: 75,
      },
      {
        name: '图片损坏（visual.broken_image）',
        capture: {
          available: true,
          backend: 'injected',
          viewports: [makeViewportResult('desktop', { brokenImageCount: 2, totalImageCount: 4 })],
        },
        expectedCode: 'visual.broken_image',
        expectedSeverity: 'error',
        expectedVerdict: 'fail',
        expectedScore: 75,
      },
      {
        name: '空白/纯色帧（visual.blank_frame）',
        capture: {
          available: true,
          backend: 'injected',
          viewports: [
            makeViewportResult('desktop', {}, { isBlankFrame: true, lumaMin: 255, lumaMax: 255 }),
          ],
        },
        expectedCode: 'visual.blank_frame',
        expectedSeverity: 'error',
        expectedVerdict: 'fail',
        expectedScore: 65,
      },
      {
        name: '空高度板块（visual.empty_section）',
        capture: {
          available: true,
          backend: 'injected',
          viewports: [makeViewportResult('desktop', { emptySectionCount: 1 })],
        },
        expectedCode: 'visual.empty_section',
        expectedSeverity: 'warning',
        expectedVerdict: 'warn',
        expectedScore: 90,
      },
      {
        name: '控制台错误（visual.console_error -> warning）',
        capture: {
          available: true,
          backend: 'injected',
          viewports: [
            makeViewportResult('desktop', {
              consoleErrorCount: 1,
              consoleErrors: ['console boom'],
            }),
          ],
        },
        expectedCode: 'visual.console_error',
        expectedSeverity: 'warning',
        expectedVerdict: 'warn',
        expectedScore: 90,
      },
      {
        name: '未捕获页面异常（visual.console_error -> error）',
        capture: {
          available: true,
          backend: 'injected',
          viewports: [
            makeViewportResult('desktop', {
              pageErrorCount: 1,
              consoleErrors: ['ReferenceError: x is not defined'],
            }),
          ],
        },
        expectedCode: 'visual.console_error',
        expectedSeverity: 'error',
        expectedVerdict: 'fail',
        expectedScore: 80,
      },
      {
        name: 'DOM 低对比度（visual.low_contrast -> warning）',
        capture: {
          available: true,
          backend: 'injected',
          viewports: [
            makeViewportResult('desktop', {
              contrastWarningCount: 1,
              contrastWarnings: [
                {
                  selector: 'p.caption',
                  ratio: 1.8,
                  minimumRatio: 4.5,
                  foreground: 'rgb(120, 120, 120)',
                  background: 'rgb(150, 150, 150)',
                  textSample: 'low contrast text',
                },
              ],
            }),
          ],
        },
        expectedCode: 'visual.low_contrast',
        expectedSeverity: 'warning',
        expectedVerdict: 'warn',
        expectedScore: 90,
      },
      {
        name: '主题令牌对比度告警（extraContrastAlerts -> warning -5）',
        capture: {
          available: true,
          backend: 'injected',
          viewports: [makeViewportResult('desktop')],
        },
        extraAlerts: evaluateThemeContrastAlerts({
          '--psb-ink': '#333333',
          '--psb-bg': '#222222',
        }),
        expectedCode: 'visual.low_contrast',
        expectedSeverity: 'warning',
        expectedVerdict: 'warn',
        expectedScore: 95,
      },
    ];

    for (const tc of cases) {
      const summary = evaluateVisualAudit(
        tc.capture,
        tc.extraAlerts === undefined ? undefined : { extraContrastAlerts: tc.extraAlerts },
      );
      expect(summary.verdict, tc.name).toBe(tc.expectedVerdict);
      expect(summary.score, tc.name).toBe(tc.expectedScore);
      expect(
        summary.issues.some(
          (item) => item.code === tc.expectedCode && item.severity === tc.expectedSeverity,
        ),
        tc.name,
      ).toBe(true);
    }

    // 多重致命错误叠加时分数最低钳位在 0，不出现负分。
    const severe = evaluateVisualAudit({
      available: true,
      backend: 'injected',
      viewports: [
        makeViewportResult(
          'desktop',
          { horizontalOverflowPx: 20, brokenImageCount: 1, pageErrorCount: 1 },
          { isBlankFrame: true },
        ),
        makeViewportResult('mobile', { horizontalOverflowPx: 10 }, { isBlankFrame: true }),
      ],
    });
    expect(severe.verdict).toBe('fail');
    expect(severe.score).toBe(0);
    expect(severe.errorCount).toBeGreaterThanOrEqual(5);
  });

  it('computeWcagContrastRatio、evaluateThemeContrastAlerts 与 buildThumbViewportSpec 计算准确', () => {
    expect(computeWcagContrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBe(21);
    expect(computeWcagContrastRatio({ r: 255, g: 255, b: 255 }, { r: 255, g: 255, b: 255 })).toBe(
      1,
    );

    const healthyAlerts = evaluateThemeContrastAlerts({
      '--psb-ink': '#f0eee6',
      '--psb-bg': '#0b0c0e',
      '--psb-bg-alt': '#14161a',
      '--psb-muted': '#9ca3af',
      '--psb-accent': '#d4af37',
      '--psb-accent-ink': '#0b0c0e',
    });
    expect(healthyAlerts).toEqual([]);

    const badAlerts = evaluateThemeContrastAlerts({
      '--psb-ink': '#666666',
      '--psb-bg': '#555555',
      '--psb-muted': 'rgb(95, 95, 95)',
      '--psb-accent': '#cccccc',
      '--psb-accent-ink': '#bbbbbb',
    });
    expect(badAlerts.map((a) => a.pair)).toEqual([
      'ink-on-bg',
      'muted-on-bg',
      'accent-ink-on-accent',
    ]);

    expect(buildThumbViewportSpec('dark')).toEqual({
      name: 'thumb',
      width: 640,
      height: 400,
      deviceScaleFactor: 1,
      fullPage: true,
      tone: 'dark',
    });
    expect(buildThumbViewportSpec('light')).toEqual({
      name: 'thumb',
      width: 640,
      height: 400,
      deviceScaleFactor: 1,
      fullPage: true,
      tone: 'light',
    });
  });
});

describe('resolveVisualCaptureProvider 四级解析与环回校验', () => {
  it('1) 优先使用注入的 deps.visualCaptureProvider，覆盖环境变量与指针文件', async () => {
    const pointerDir = await freshDir('capture-precedence-injected');
    createdDirs.push(pointerDir);
    const mockServer = await startMockCaptureServer('tok-env');
    await writeDesktopCapturePointer(
      { url: mockServer.url, token: 'tok-ptr', pid: process.pid },
      { env: { [USER_POINTER_DIR_ENV]: pointerDir } },
    );

    const injected = createDeterministicProvider();
    const provider = resolveVisualCaptureProvider({
      visualCaptureProvider: injected,
      env: {
        [PSB_DESKTOP_CAPTURE_URL_ENV]: mockServer.url,
        [PSB_DESKTOP_CAPTURE_TOKEN_ENV]: 'tok-env',
        [USER_POINTER_DIR_ENV]: pointerDir,
      },
    });
    expect(provider).toBe(injected);
    const res = await provider.capture({
      target: { kind: 'html', html: '<h1>hi</h1>' },
      viewports: STANDARD_AUDIT_VIEWPORTS,
    });
    expect(res.backend).toBe('injected');
    expect(mockServer.received).toHaveLength(0);
  });

  it('2) 接受 127.0.0.1 环境变量环回服务端并拒绝对非环回地址的调用', async () => {
    expect(isLoopbackCaptureUrl('http://127.0.0.1:4318')).not.toBeNull();
    for (const badUrl of [
      'http://localhost:4318',
      'https://example.com:4318',
      'http://192.168.1.20:4318',
      'http://user:pass@127.0.0.1:4318',
      'file:///etc/passwd',
      'not-a-url',
    ]) {
      expect(isLoopbackCaptureUrl(badUrl), badUrl).toBeNull();
    }

    const token = 'secret-loopback-token';
    const mockServer = await startMockCaptureServer(token);
    const provider = resolveVisualCaptureProvider({
      env: {
        [PSB_DESKTOP_CAPTURE_URL_ENV]: mockServer.url,
        [PSB_DESKTOP_CAPTURE_TOKEN_ENV]: token,
      },
    });
    expect(provider.backend).toBe('desktop-electron');

    const res = await provider.capture({
      target: { kind: 'html', html: '<main>loopback</main>' },
      viewports: STANDARD_AUDIT_VIEWPORTS,
      format: 'webp',
    });
    expect(res.available).toBe(true);
    expect(res.backend).toBe('desktop-electron');
    expect(res.viewports).toHaveLength(2);
    expect(res.viewports[0]?.mimeType).toBe('image/webp');
    expect(mockServer.received).toHaveLength(1);
    expect(mockServer.received[0]?.tokenHeader).toBe(token);

    // 传入非环回 target.url 时同样拦截，不向服务端发请求。
    const rejectedTarget = await provider.capture({
      target: { kind: 'url', url: 'https://example.com/evil' },
      viewports: STANDARD_AUDIT_VIEWPORTS,
    });
    expect(rejectedTarget.available).toBe(false);
    expect(rejectedTarget.reason).toBe('non-loopback-url-rejected');
    expect(mockServer.received).toHaveLength(1);

    // 若环境变量提供的是非环回地址（如 localhost / 公网地址），必须被忽略并回退到下一级指针。
    const pointerDir = await freshDir('capture-nonloopback-fallback');
    createdDirs.push(pointerDir);
    await writeDesktopCapturePointer(
      { url: mockServer.url, token, pid: process.pid },
      { env: { [USER_POINTER_DIR_ENV]: pointerDir } },
    );
    const fallbackProvider = resolveVisualCaptureProvider({
      env: {
        [PSB_DESKTOP_CAPTURE_URL_ENV]: 'http://localhost:59999',
        [PSB_DESKTOP_CAPTURE_TOKEN_ENV]: 'wrong-token',
        [USER_POINTER_DIR_ENV]: pointerDir,
      },
    });
    const fallbackRes = await fallbackProvider.capture({
      target: { kind: 'html', html: '<p>via pointer</p>' },
      viewports: [STANDARD_AUDIT_VIEWPORTS[0]!],
    });
    expect(fallbackRes.available).toBe(true);
    expect(mockServer.received).toHaveLength(2);
  });

  it('3) 读取 desktop-capture.json 校验 version===1、127.0.0.1 与存活 pid，忽略已死进程与非法指针', async () => {
    const pointerDir = await freshDir('capture-pointer-validation');
    createdDirs.push(pointerDir);
    const env = { [USER_POINTER_DIR_ENV]: pointerDir };
    const pointerPath = join(pointerDir, DESKTOP_CAPTURE_POINTER_FILE);
    const mockServer = await startMockCaptureServer('ptr-token');

    // 合法指针（存活 pid）
    await writeDesktopCapturePointer(
      { url: mockServer.url, token: 'ptr-token', pid: process.pid },
      { env },
    );
    const parsedLive = readDesktopCapturePointer(env);
    expect(parsedLive).toMatchObject({
      version: 1,
      url: mockServer.url,
      token: 'ptr-token',
      pid: process.pid,
    });
    const viaPtr = resolveVisualCaptureProvider({ env });
    expect(viaPtr.backend).toBe('desktop-electron');

    // 已退出 pid / 错误 version / 非环回 url 均被忽略
    const deadPid = findDeadPid();
    const badPayloads: readonly Record<string, unknown>[] = [
      {
        version: 1,
        url: mockServer.url,
        token: 'ptr-token',
        pid: deadPid,
        updatedAt: FIXED_NOW.toISOString(),
      },
      {
        version: 2,
        url: mockServer.url,
        token: 'ptr-token',
        pid: process.pid,
        updatedAt: FIXED_NOW.toISOString(),
      },
      {
        version: 1,
        url: 'http://localhost:4318',
        token: 'ptr-token',
        pid: process.pid,
        updatedAt: FIXED_NOW.toISOString(),
      },
      {
        version: 1,
        url: mockServer.url,
        token: '',
        pid: process.pid,
        updatedAt: FIXED_NOW.toISOString(),
      },
    ];
    for (const payload of badPayloads) {
      await writeFile(pointerPath, JSON.stringify(payload), 'utf8');
      expect(readDesktopCapturePointer(env)).toBeNull();
    }
  });

  it('4a) 本机无可用浏览器或 Playwright 时优雅降级返回 no-capture-backend', async () => {
    const emptyPtrDir = await freshDir('capture-no-backend');
    createdDirs.push(emptyPtrDir);

    vi.resetModules();
    vi.doMock('node:fs', async () => {
      const actual = await vi.importActual<typeof FsModule>('node:fs');
      return {
        ...actual,
        existsSync: () => false,
      };
    });
    vi.doMock('node:module', async () => {
      const actual = await vi.importActual<typeof NodeModule>('node:module');
      return {
        ...actual,
        createRequire: () => () => {
          throw new Error('MODULE_NOT_FOUND');
        },
      };
    });

    try {
      const isolatedCapture =
        await import('../../../packages/skill-cli/src/visual-audit/capture.js');
      const provider = isolatedCapture.resolveVisualCaptureProvider({
        env: {
          [USER_POINTER_DIR_ENV]: emptyPtrDir,
          [PSB_HEADLESS_BROWSER_ENV]: join(emptyPtrDir, 'missing-browser.exe'),
        },
      });
      expect(provider.backend).toBe('unavailable');
      const result = await provider.capture({
        target: { kind: 'html', html: '<p>fallback</p>' },
        viewports: STANDARD_AUDIT_VIEWPORTS,
      });
      expect(result).toEqual({
        available: false,
        backend: 'unavailable',
        viewports: [],
        reason: 'no-capture-backend',
      });
    } finally {
      vi.doUnmock('node:fs');
      vi.doUnmock('node:module');
      vi.resetModules();
    }
  });

  const detectedBrowser = findLocalHeadlessBrowser(process.env);
  it.runIf(detectedBrowser !== null)(
    '4b) 本机检测到无头浏览器时真实执行 1200x800 / 390x844 WebP 截图与 DOM 指标探测',
    async () => {
      const workRoot = await freshDir('capture-real-browser');
      createdDirs.push(workRoot);
      const beforeTree = snapshotTree(workRoot);

      const provider = resolveVisualCaptureProvider({
        env: {
          ...process.env,
          [USER_POINTER_DIR_ENV]: workRoot,
          [PSB_DESKTOP_CAPTURE_URL_ENV]: undefined,
          [PSB_DESKTOP_CAPTURE_TOKEN_ENV]: undefined,
        },
      });
      expect(provider.backend).toBe('headless-chromium');

      const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
        body{margin:0;background:#111;color:#f5f5f5;font-family:sans-serif;}
        .hero{padding:32px;min-height:180px;background:#222;}
        .wide{width:1600px;height:40px;background:#444;}
      </style></head><body>
        <section class="hero"><h1>Real Browser Audit</h1><p>Visible content</p><div class="wide"></div></section>
        <section style="height:0;overflow:hidden"></section>
        <img src="http://127.0.0.1:1/missing.png" alt="broken" />
        <script>console.error('audit-probe-error');</script>
      </body></html>`;

      const res = await provider.capture({
        target: { kind: 'html', html },
        viewports: STANDARD_AUDIT_VIEWPORTS,
        format: 'webp',
        waitForMs: 50,
      });
      expect(res.available).toBe(true);
      expect(res.backend).toBe('headless-chromium');
      expect(res.viewports).toHaveLength(2);
      for (const vp of res.viewports) {
        expect(vp.ok).toBe(true);
        expect(vp.mimeType).toBe('image/webp');
        expect(vp.bytes).toBeGreaterThan(20);
        const raw = Buffer.from(vp.base64, 'base64');
        expect(raw.subarray(0, 4).toString('ascii')).toBe('RIFF');
        expect(raw.subarray(8, 12).toString('ascii')).toBe('WEBP');
        expect(vp.pixelMetrics?.isBlankFrame).toBe(false);
      }

      const audit = evaluateVisualAudit(res);
      expect(audit.verdict).toBe('fail');
      const codes = new Set(audit.issues.map((i) => i.code));
      expect(codes.has('visual.horizontal_overflow')).toBe(true);
      expect(codes.has('visual.broken_image')).toBe(true);
      expect(codes.has('visual.empty_section')).toBe(true);
      expect(codes.has('visual.console_error')).toBe(true);
      expect(snapshotTree(workRoot)).toEqual(beforeTree);
    },
    30_000,
  );
});

describe('psb_preview_and_audit MCP 工具与服务端模式隔离', () => {
  it('在 MCP_TOOLS 中注册为只读离线工具，并对 html / block / page / prototype 返回 WebP 与 structuredContent 且零写盘', async () => {
    const def = MCP_TOOLS.find((tool) => tool.name === 'psb_preview_and_audit');
    expect(def).toBeDefined();
    expect(def?.annotations?.readOnlyHint).toBe(true);
    expect(def?.annotations?.openWorldHint).toBe(false);

    const root = await copyMinimalFixture('preview-audit-all-targets');
    createdDirs.push(root);
    await upgradeDirToV2(root);
    await deriveOriginals(root);

    await writePrototypeFiles(root, 'hero-draft', {
      manifest: {
        version: 1,
        id: 'hero-draft',
        title: '暗房首屏原型',
        status: 'draft',
        targetPageKinds: ['home'],
        tone: 'dark',
        createdAt: FIXED_NOW.toISOString(),
        updatedAt: FIXED_NOW.toISOString(),
      },
      files: {
        'fragment.html': '<section class="hero"><h1>{{text.headline}}</h1></section>',
        'style.css': '.hero{padding:48px;min-height:240px;}',
        'script.mjs': 'export function init() {}',
        'data.json': JSON.stringify({
          headline: { 'zh-CN': '暗房胶片', en: 'Darkroom Film' },
        }),
      },
    });

    const recordedRequests: VisualCaptureRequest[] = [];
    const mockProvider = createDeterministicProvider({
      onCapture: (req) => recordedRequests.push(req),
    });
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      visualCaptureProvider: mockProvider,
    });
    const ctx: McpRuntimeContext = { root, quiet: true, deps };

    const treeBefore = snapshotTree(root);

    // 1. target: 'html'
    const htmlRes = await callMcpTool(ctx, 'psb_preview_and_audit', {
      target: 'html',
      html: '<!doctype html><html><body><section><h1>HTML Target</h1></section></body></html>',
    });
    expect(htmlRes.isError).toBe(false);
    const htmlStructured = htmlRes.structuredContent as Record<string, unknown>;
    expect(htmlStructured['available']).toBe(true);
    expect(htmlStructured['target']).toBe('html');
    expect(htmlStructured['verdict']).toBe('pass');
    expect(htmlStructured['score']).toBe(100);
    const htmlContent = htmlRes.content as unknown as readonly McpRichContentItem[];
    const htmlImages = htmlContent.filter((item): item is McpImageContent => item.type === 'image');
    expect(htmlImages).toHaveLength(2);
    expect(
      htmlImages.every((img) => img.mimeType === 'image/webp' && img.data === TINY_WEBP_BASE64),
    ).toBe(true);

    // 2. target: 'block'（官方风格族板块）
    const blockRes = await callMcpTool(ctx, 'psb_preview_and_audit', {
      target: 'block',
      blockId: 'hero-scroll-aperture',
      familyId: 'swiss-editorial',
      tone: 'dark',
    });
    expect(blockRes.isError).toBe(false);
    const blockStructured = blockRes.structuredContent as Record<string, unknown>;
    expect(blockStructured['target']).toBe('block');
    expect(blockStructured['blockId']).toBe('hero-scroll-aperture');
    expect((blockStructured['localeGaps'] as { checked: boolean }).checked).toBe(true);
    expect(
      (blockRes.content as unknown as readonly McpRichContentItem[]).filter(
        (item) => item.type === 'image',
      ),
    ).toHaveLength(2);

    // 3. target: 'page'（minimal 夹具仅有 zh-CN，localeGaps 应报缺 zh-TW / en / ja）
    const pageRes = await callMcpTool(ctx, 'psb_preview_and_audit', {
      target: 'page',
      pageId: S5_PAGE,
    });
    expect(pageRes.isError).toBe(false);
    const pageStructured = pageRes.structuredContent as Record<string, unknown>;
    expect(pageStructured['target']).toBe('page');
    expect(pageStructured['pageId']).toBe(S5_PAGE);
    expect(pageStructured['localeGaps']).toMatchObject({
      checked: true,
      missingSiteLocales: ['zh-TW', 'en', 'ja'],
    });
    expect(
      (pageRes.content as unknown as readonly McpRichContentItem[]).filter(
        (item) => item.type === 'image',
      ),
    ).toHaveLength(2);

    // 4. target: 'prototype'（带 script.mjs 走内存环回地址，且 data.json 缺 zh-TW / ja）
    const protoRes = await callMcpTool(ctx, 'psb_preview_and_audit', {
      target: 'prototype',
      protoId: 'hero-draft',
    });
    expect(protoRes.isError).toBe(false);
    const protoStructured = protoRes.structuredContent as Record<string, unknown>;
    expect(protoStructured['target']).toBe('prototype');
    expect(protoStructured['protoId']).toBe('hero-draft');
    const protoGaps = protoStructured['localeGaps'] as {
      checked: boolean;
      itemGaps: Array<{ scope: string; missingLocales: string[] }>;
    };
    expect(protoGaps.checked).toBe(true);
    expect(protoGaps.itemGaps).toContainEqual({
      scope: 'data.json:headline',
      missingLocales: ['zh-TW', 'ja'],
    });
    expect(recordedRequests.at(-1)?.target.kind).toBe('url');

    // 四类预览与审计全程零站点目录临时文件落盘
    expect(snapshotTree(root)).toEqual(treeBefore);
  });

  it('serverMode: true 拦截外部 args.root 覆盖，并对正常与报错输出剥离宿主机路径', async () => {
    const root = await copyMinimalFixture('preview-audit-server-mode');
    createdDirs.push(root);
    const leakingReason = `probe failed at ${root}\\secret\\file.html and C:\\Users\\admin\\private.log and /Users/alice/sites/x`;
    const failingProvider: VisualCaptureProvider = {
      backend: 'unavailable',
      capture: () =>
        Promise.resolve({
          available: false,
          backend: 'unavailable',
          viewports: [],
          reason: leakingReason,
        }),
    };
    const { deps } = makeDeps(root, { visualCaptureProvider: failingProvider });
    const serverCtx: McpRuntimeContext = { root, quiet: true, serverMode: true, deps };

    // 拒绝任何外部 root 覆盖
    for (const badRoot of ['C:\\other-site', '../escape', '/var/www/other']) {
      const denied = await callMcpTool(serverCtx, 'psb_preview_and_audit', {
        target: 'html',
        html: '<p>hi</p>',
        root: badRoot,
      });
      expect(denied.isError, badRoot).toBe(true);
      expect(denied.content[0]?.text).toContain('服务端模式禁止传入 root 路径覆盖');
    }

    // 正常调用允许不传 root 或传入 '.'，且输出彻底脱敏宿主机路径
    const okRes = await callMcpTool(serverCtx, 'psb_preview_and_audit', {
      target: 'html',
      html: '<p>hi</p>',
      root: '.',
    });
    expect(okRes.isError).toBe(false);
    const structured = okRes.structuredContent as Record<string, unknown>;
    expect(structured['root']).toBe('.');
    expect(structured['available']).toBe(false);
    const serialized = JSON.stringify(okRes);
    expect(serialized).not.toContain(root);
    expect(serialized).not.toContain('C:\\Users\\admin');
    expect(serialized).not.toContain('/Users/alice');
    expect(serialized).toContain('[redacted]');

    // 站点读取报错同样脱敏宿主机路径
    const pageErr = await callMcpTool(serverCtx, 'psb_preview_and_audit', {
      target: 'page',
    });
    expect(pageErr.isError).toBe(true);
    expect(pageErr.content[0]?.text).not.toContain(root);
  });
});

describe('桌面离屏截图指针助手（apps/desktop/src/services.ts）', () => {
  it('writeDesktopCapturePointer 原子写入 0600 指针文件，removeDesktopCapturePointer 仅清理匹配 PID', async () => {
    expect(DESKTOP_SERVICE_POINTER_FILE).toBe(DESKTOP_CAPTURE_POINTER_FILE);
    const pointerDir = await freshDir('desktop-capture-ptr-helper');
    createdDirs.push(pointerDir);
    const env = { [USER_POINTER_DIR_ENV]: pointerDir };

    expect(resolveDesktopUserPointerDir(env)).toBe(pointerDir);

    const record = await writeDesktopCapturePointer(
      { url: 'http://127.0.0.1:45678', token: 'cap-token-abc', pid: process.pid },
      { env, now: () => FIXED_NOW },
    );
    expect(record).toEqual({
      version: 1,
      url: 'http://127.0.0.1:45678',
      token: 'cap-token-abc',
      pid: process.pid,
      updatedAt: FIXED_NOW.toISOString(),
    });

    const targetPath = join(pointerDir, DESKTOP_CAPTURE_POINTER_FILE);
    expect(existsSync(targetPath)).toBe(true);
    const dirEntries = readdirSync(pointerDir);
    expect(dirEntries).toEqual([DESKTOP_CAPTURE_POINTER_FILE]);

    const rawText = await readFile(targetPath, 'utf8');
    expect(JSON.parse(rawText)).toEqual(record);

    if (process.platform !== 'win32') {
      const fileStat = await stat(targetPath);
      expect(fileStat.mode & 0o777).toBe(0o600);
    }

    // 另一进程 PID 不匹配时，异步与同步清理都不得删除他人的指针文件
    const otherPid = process.pid + 1;
    expect(await removeDesktopCapturePointer(otherPid, { env })).toBe(false);
    expect(existsSync(targetPath)).toBe(true);
    expect(removeDesktopCapturePointerSync(otherPid, { env })).toBe(false);
    expect(existsSync(targetPath)).toBe(true);

    // 匹配自身 PID 时成功清理
    expect(await removeDesktopCapturePointer(process.pid, { env })).toBe(true);
    expect(existsSync(targetPath)).toBe(false);

    // 再次写入后验证同步清理
    await writeDesktopCapturePointer(
      { url: 'http://127.0.0.1:45679', token: 'cap-token-def', pid: process.pid },
      { env, now: () => FIXED_NOW },
    );
    expect(removeDesktopCapturePointerSync(process.pid, { env })).toBe(true);
    expect(existsSync(targetPath)).toBe(false);
  });

  it('desktop capture pointer helper 与 decodePngPixelMetrics 在空/坏输入下保持安全', async () => {
    const pointerDir = await freshDir('desktop-capture-ptr-empty');
    createdDirs.push(pointerDir);
    await mkdir(pointerDir, { recursive: true });
    expect(
      await removeDesktopCapturePointer(process.pid, {
        env: { [USER_POINTER_DIR_ENV]: pointerDir },
      }),
    ).toBe(false);
    expect(decodePngPixelMetrics(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
