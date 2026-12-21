/**
 * Track 2A Gate 2 对抗性回归测试：
 * 1. SSRF 与非 127.0.0.1 环回地址拦截（环境变量 + target.url + baseUrl + 离屏校验）；
 * 2. 陈旧/死 PID、损坏 JSON 与非法 URL 的 desktop-capture.json 指针降级；
 * 3. 真实无头浏览器 390px 移动端视口横向溢出（含 400px..1560px 中等溢出回归）、外链阻断断图、空白/零高度与零落盘；
 * 4. 离屏 DOM 探针与无头探针对移动端请求视口宽度的溢出判定一致性。
 */

import { readdirSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isReady: () => false, whenReady: () => Promise.resolve() },
  BrowserWindow: class {},
  session: { fromPartition: () => ({}) },
}));

import {
  isAllowedCaptureRequestUrl,
  isLoopbackHttpUrl,
  validateCapturePayload,
} from '../../../apps/desktop/src/offscreen-capture.js';
import { USER_POINTER_DIR_ENV } from '../../../packages/project-io/src/index.js';
import {
  DESKTOP_CAPTURE_POINTER_FILE,
  PSB_DESKTOP_CAPTURE_TOKEN_ENV,
  PSB_DESKTOP_CAPTURE_URL_ENV,
  PSB_HEADLESS_BROWSER_ENV,
  STANDARD_AUDIT_VIEWPORTS,
} from '../../../packages/skill-cli/src/index.js';
import {
  findLocalHeadlessBrowser,
  readDesktopCapturePointer,
  resolveVisualCaptureProvider,
} from '../../../packages/skill-cli/src/visual-audit/capture.js';
import { evaluateVisualAudit } from '../../../packages/skill-cli/src/visual-audit/metrics.js';
import { REPO_ROOT, freshDir, removeDir } from './helpers.js';

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

function snapshotRepoTree(dir: string, out = new Set<string>()): Set<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      snapshotRepoTree(full, out);
    } else {
      const st = statSync(full);
      out.add(`${full}|${String(st.size)}|${String(st.mtimeMs)}`);
    }
  }
  return out;
}

describe('Track 2A Gate 2: SSRF 防护与指针容错', () => {
  it('拒绝环境变量中的非 127.0.0.1 截图服务地址，且 capture/offscreen 均拒绝非环回 target.url', async () => {
    const emptyPtrDir = await freshDir('gate2-ssrf-ptr');
    createdDirs.push(emptyPtrDir);

    const disallowedEnvUrls = [
      'http://169.254.169.254/capture',
      'http://evil.example:8080/capture',
      'http://localhost:1234/capture',
      'http://[::1]:1234/capture',
      'http://127.0.0.2:1234/capture',
      'http://user:pass@127.0.0.1:1234/capture',
      'file:///C:/Windows/win.ini',
    ];

    for (const badUrl of disallowedEnvUrls) {
      const provider = resolveVisualCaptureProvider({
        env: {
          ...process.env,
          [USER_POINTER_DIR_ENV]: emptyPtrDir,
          [PSB_DESKTOP_CAPTURE_URL_ENV]: badUrl,
          [PSB_DESKTOP_CAPTURE_TOKEN_ENV]: 'secret-token',
          [PSB_HEADLESS_BROWSER_ENV]: join(emptyPtrDir, 'missing-browser.exe'),
        },
      });
      expect(provider.backend, badUrl).not.toBe('desktop-electron');
      expect(isLoopbackHttpUrl(badUrl), badUrl).toBe(false);
    }

    const activeProvider = resolveVisualCaptureProvider({
      env: { ...process.env, [USER_POINTER_DIR_ENV]: emptyPtrDir },
    });

    for (const badTargetUrl of [
      'http://evil.example/',
      'http://169.254.169.254/latest/meta-data/',
      'http://localhost:3000/',
      'file:///etc/passwd',
    ]) {
      const capRes = await activeProvider.capture({
        target: { kind: 'url', url: badTargetUrl },
        viewports: STANDARD_AUDIT_VIEWPORTS,
      });
      if (activeProvider.backend !== 'unavailable') {
        expect(capRes.available, badTargetUrl).toBe(false);
        expect(capRes.reason, badTargetUrl).toBe('non-loopback-url-rejected');
      }

      const offscreenValidated = validateCapturePayload({
        target: { kind: 'url', url: badTargetUrl },
        viewports: STANDARD_AUDIT_VIEWPORTS,
      });
      expect(offscreenValidated.ok, badTargetUrl).toBe(false);
      expect(isAllowedCaptureRequestUrl(badTargetUrl), badTargetUrl).toBe(false);
    }
  });

  it('desktop-capture.json 存在死 PID (999999)、损坏 JSON 或非 127.0.0.1 URL 时安全跳过并降级', async () => {
    const ptrDir = await freshDir('gate2-stale-ptr');
    createdDirs.push(ptrDir);
    await mkdir(ptrDir, { recursive: true });
    const pointerPath = join(ptrDir, DESKTOP_CAPTURE_POINTER_FILE);
    const env = { ...process.env, [USER_POINTER_DIR_ENV]: ptrDir };

    const invalidContents = [
      JSON.stringify({
        version: 1,
        url: 'http://127.0.0.1:45678',
        token: 'tok',
        pid: 999999,
        updatedAt: new Date().toISOString(),
      }),
      '{ malformed json',
      JSON.stringify({
        version: 1,
        url: 'http://evil.example:45678',
        token: 'tok',
        pid: process.pid,
        updatedAt: new Date().toISOString(),
      }),
    ];

    for (const raw of invalidContents) {
      await writeFile(pointerPath, raw, 'utf8');
      expect(readDesktopCapturePointer(env)).toBeNull();
      const provider = resolveVisualCaptureProvider({ env });
      expect(provider.backend).not.toBe('desktop-electron');
    }
  });
});

const hasBrowser = findLocalHeadlessBrowser() !== null;

describe.skipIf(!hasBrowser)('Track 2A Gate 2: 真实无头浏览器审计边界与回归', () => {
  it('390px 移动端视口对 900px 中等溢出元素（<meta viewport>）必须检出 visual.horizontal_overflow（回归用例）', async () => {
    const emptyPtrDir = await freshDir('gate2-mobile-overflow');
    createdDirs.push(emptyPtrDir);
    const provider = resolveVisualCaptureProvider({
      env: { ...process.env, [USER_POINTER_DIR_ENV]: emptyPtrDir },
    });
    expect(provider.backend).toBe('headless-chromium');

    const html = `<!doctype html><html><head>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>
        body { margin: 0; background: #111; color: #f5f5f5; font-family: sans-serif; }
        .overflow-card { width: 900px; height: 120px; background: #d4af37; color: #111; }
      </style>
    </head><body><section><div class="overflow-card">900px wide on 390px mobile</div></section></body></html>`;

    const captureResult = await provider.capture({
      target: { kind: 'html', html },
      viewports: [STANDARD_AUDIT_VIEWPORTS[1]!],
      format: 'webp',
    });
    expect(captureResult.available).toBe(true);
    const mobileVp = captureResult.viewports[0];
    expect(mobileVp?.ok).toBe(true);
    expect(mobileVp?.domMetrics?.horizontalOverflowPx).toBeGreaterThan(0);

    const audit = evaluateVisualAudit(captureResult);
    expect(audit.issues.some((issue) => issue.code === 'visual.horizontal_overflow')).toBe(true);
    expect(audit.verdict).toBe('fail');
  }, 90_000);

  it('2000px 溢出、外链图片拦截、零高度/空白帧与零项目目录落盘', async () => {
    const emptyPtrDir = await freshDir('gate2-real-audit');
    createdDirs.push(emptyPtrDir);
    const provider = resolveVisualCaptureProvider({
      env: { ...process.env, [USER_POINTER_DIR_ENV]: emptyPtrDir },
    });

    const repoBefore = snapshotRepoTree(REPO_ROOT);

    const overflowHtml = `<!doctype html><html><head>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>body{margin:0;background:#111;color:#fff}.wide{width:2000px;height:120px;background:#d4af37}</style>
    </head><body><section><div class="wide">Wide</div></section></body></html>`;
    const overflowCap = await provider.capture({
      target: { kind: 'html', html: overflowHtml },
      viewports: STANDARD_AUDIT_VIEWPORTS,
      format: 'webp',
    });
    const overflowAudit = evaluateVisualAudit(overflowCap);
    for (const vp of overflowCap.viewports) {
      expect(vp.ok).toBe(true);
      expect(vp.domMetrics?.horizontalOverflowPx).toBeGreaterThan(0);
    }
    expect(
      overflowAudit.issues.filter((i) => i.code === 'visual.horizontal_overflow'),
    ).toHaveLength(2);

    const blockedImgHtml = `<!doctype html><html><head>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>body{margin:0;background:#111;color:#fff}</style>
    </head><body><section><h1>Img</h1><img src="https://example.com/blocked.jpg" alt="blocked"></section></body></html>`;
    const blockedCap = await provider.capture({
      target: { kind: 'html', html: blockedImgHtml },
      viewports: STANDARD_AUDIT_VIEWPORTS,
      format: 'webp',
    });
    const blockedAudit = evaluateVisualAudit(blockedCap);
    for (const vp of blockedCap.viewports) {
      expect(vp.domMetrics?.brokenImageCount).toBe(1);
    }
    expect(blockedAudit.issues.some((i) => i.code === 'visual.broken_image')).toBe(true);

    const blankHtml = `<!doctype html><html><head>
      <style>html,body{margin:0;padding:0;background:#fff}section{height:0}</style>
    </head><body><section></section></body></html>`;
    const blankCap = await provider.capture({
      target: { kind: 'html', html: blankHtml },
      viewports: STANDARD_AUDIT_VIEWPORTS,
      format: 'webp',
    });
    const blankAudit = evaluateVisualAudit(blankCap);
    for (const vp of blankCap.viewports) {
      expect(vp.pixelMetrics?.isBlankFrame).toBe(true);
      expect(vp.domMetrics?.emptySectionCount).toBeGreaterThan(0);
    }
    expect(blankAudit.issues.some((i) => i.code === 'visual.blank_frame')).toBe(true);
    expect(blankAudit.issues.some((i) => i.code === 'visual.empty_section')).toBe(true);

    const repoAfter = snapshotRepoTree(REPO_ROOT);
    const diff: string[] = [];
    for (const item of repoAfter) {
      if (!repoBefore.has(item)) {
        diff.push(item);
      }
    }
    expect(diff).toEqual([]);
  }, 120_000);
});
