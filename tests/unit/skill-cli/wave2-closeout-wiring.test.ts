/**
 * Wave 2-Closeout 真实视觉截图接线与原型转正回归测试：
 * 1. `systemDeps()` 默认挂载实况 `VisualCaptureProvider`，且尊重 `overrides.visualCaptureProvider` 覆盖；
 * 2. `promotePrototype`（`auto` 直写与 `tiered` -> `applyProposal` 采纳两条路径）接入 `VisualCaptureProvider`
 *    生成 `thumb-dark.webp` / `thumb-light.webp` 二进制 WebP 文件（验证 RIFF/WEBP 魔数、`block.json`
 *    `preview.thumbnailDark` / `preview.thumbnailLight` 与 `loadProjectBlock` 校验通过）；
 * 3. `checkPrototype` 接入 `VisualCaptureProvider` 采集 `1200px` 与 `390px` 双视口并在存在横向溢出时上报视觉告警。
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createProjectBlocksReader,
  readPrototype,
  writeAiPolicy,
} from '../../../packages/project-io/src/index.js';
import {
  collectOfficialBlockIds,
  loadProjectBlock,
  systemDeps,
  type VisualCaptureProvider,
  type VisualCaptureRequest,
  type VisualCaptureResult,
} from '../../../packages/skill-cli/src/index.js';
import { applyProposal } from '../../../packages/skill-cli/src/proposal-engine.js';
import {
  checkPrototype,
  initPrototype,
  promotePrototype,
} from '../../../packages/skill-cli/src/prototype/factory.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { REPO_ROOT, copyMinimalFixture, makeDeps, removeDir } from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];

const TINY_WEBP_BASE64 = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAQAcJaQAA3AA/v3AgAA=';
const TINY_WEBP_BYTES = Buffer.from(TINY_WEBP_BASE64, 'base64').byteLength;

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

async function createV2Site(name: string): Promise<string> {
  const root = await copyMinimalFixture(name);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  return root;
}

function makeFakeVisualProvider(options?: {
  readonly desktopOverflowPx?: number;
  readonly mobileOverflowPx?: number;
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
          const overflowPx = isMobile
            ? (options?.mobileOverflowPx ?? 0)
            : (options?.desktopOverflowPx ?? 0);
          return {
            viewport: vp,
            ok: true,
            mimeType: 'image/webp' as const,
            base64: TINY_WEBP_BASE64,
            bytes: TINY_WEBP_BYTES,
            domMetrics: {
              viewportWidth: vp.width,
              viewportHeight: vp.height,
              scrollWidth: vp.width + overflowPx,
              scrollHeight: vp.height,
              horizontalOverflowPx: overflowPx,
              brokenImageCount: 0,
              totalImageCount: 1,
              emptySectionCount: 0,
              textLength: 48,
              invisibleTextCount: 0,
              consoleErrorCount: 0,
              pageErrorCount: 0,
              consoleErrors: [],
            },
            pixelMetrics: {
              width: vp.width,
              height: vp.height,
              lumaAvg: 36,
              lumaMin: 10,
              lumaMax: 224,
              isBlankFrame: false,
            },
          };
        }),
      });
    },
  };
}

function expectWebpMagicBytes(bytes: Buffer): void {
  expect(bytes.byteLength).toBeGreaterThanOrEqual(12);
  expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
  expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');
}

describe('Wave 2-Closeout 视觉截图接线与原型转正回归', () => {
  it('systemDeps() 默认提供实况 VisualCaptureProvider，并尊重 overrides.visualCaptureProvider 覆盖', () => {
    const defaultDeps = systemDeps();
    expect(defaultDeps.visualCaptureProvider).toBeDefined();
    expect(typeof defaultDeps.visualCaptureProvider?.capture).toBe('function');
    expect(['desktop-electron', 'headless-chromium', 'unavailable']).toContain(
      defaultDeps.visualCaptureProvider?.backend,
    );

    const injectedProvider = makeFakeVisualProvider();
    const overriddenDeps = systemDeps({ visualCaptureProvider: injectedProvider });
    expect(overriddenDeps.visualCaptureProvider).toBe(injectedProvider);
  });

  it('promotePrototype（auto 与 tiered -> applyProposal）写入合法 RIFF/WEBP 双底色缩略图并通过 loadProjectBlock', async () => {
    const root = await createV2Site('w2-closeout-promote-thumbs');
    const capturedRequests: VisualCaptureRequest[] = [];
    const provider = makeFakeVisualProvider({
      onCapture: (req) => capturedRequests.push(req),
    });
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      visualCaptureProvider: provider,
    });
    const officialBlockIds = await collectOfficialBlockIds(STYLE_FAMILY_ROOTS);

    // 1. auto 档位直接落盘
    await writeAiPolicy(root, 'auto', deps.now);
    const autoInit = await initPrototype(
      root,
      { id: 'auto-thumb-card', title: '直写缩略图卡片', targetPageKinds: ['home'] },
      deps,
    );
    expect(autoInit.ok).toBe(true);

    const autoPromoted = await promotePrototype(
      root,
      {
        protoId: 'auto-thumb-card',
        blockId: 'custom-auto-thumb',
        version: '1.0.0',
        noCommit: true,
      },
      deps,
    );
    expect(autoPromoted.ok).toBe(true);
    if (!autoPromoted.ok) return;
    expect(autoPromoted.value.mode).toBe('promoted');

    const autoBlockDir = join(root, 'blocks', 'custom-auto-thumb', '1.0.0');
    const autoDarkPath = join(autoBlockDir, 'thumb-dark.webp');
    const autoLightPath = join(autoBlockDir, 'thumb-light.webp');
    expect(existsSync(autoDarkPath)).toBe(true);
    expect(existsSync(autoLightPath)).toBe(true);
    expectWebpMagicBytes(await readFile(autoDarkPath));
    expectWebpMagicBytes(await readFile(autoLightPath));

    const autoManifest = JSON.parse(await readFile(join(autoBlockDir, 'block.json'), 'utf8')) as {
      preview?: { thumbnailDark?: string; thumbnailLight?: string };
    };
    expect(autoManifest.preview?.thumbnailDark).toBe('thumb-dark.webp');
    expect(autoManifest.preview?.thumbnailLight).toBe('thumb-light.webp');

    const autoLoaded = await loadProjectBlock(
      createProjectBlocksReader(root),
      { blockId: 'custom-auto-thumb', version: '1.0.0' },
      { officialBlockIds },
    );
    expect(autoLoaded.ok).toBe(true);

    // 验证确以 640px 分别抓取了 dark 与 light 缩略图
    const thumbRequests = capturedRequests.filter((req) =>
      req.viewports.some((vp) => vp.name === 'thumb' && vp.width === 640),
    );
    const capturedTones = thumbRequests.flatMap((req) => req.viewports.map((vp) => vp.tone));
    expect(capturedTones).toEqual(expect.arrayContaining(['dark', 'light']));

    // 2. tiered 档位先入提案箱，经 applyProposal 采纳后同样落盘有效 WebP 缩略图
    await writeAiPolicy(root, 'tiered', deps.now);
    const tieredInit = await initPrototype(
      root,
      { id: 'tiered-thumb-card', title: '提案缩略图卡片', targetPageKinds: ['gallery'] },
      deps,
    );
    expect(tieredInit.ok).toBe(true);

    const staged = await promotePrototype(
      root,
      { protoId: 'tiered-thumb-card', blockId: 'custom-tiered-thumb', version: '1.0.0' },
      deps,
    );
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    expect(staged.value.mode).toBe('staged');
    expect(staged.value.proposalId).toBeDefined();

    const tieredBlockDir = join(root, 'blocks', 'custom-tiered-thumb', '1.0.0');
    expect(existsSync(tieredBlockDir)).toBe(false);

    const applied = await applyProposal(root, staged.value.proposalId!, undefined, deps, {
      noCommit: true,
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.value.proposal.status).toBe('applied');

    const tieredDarkPath = join(tieredBlockDir, 'thumb-dark.webp');
    const tieredLightPath = join(tieredBlockDir, 'thumb-light.webp');
    expect(existsSync(tieredDarkPath)).toBe(true);
    expect(existsSync(tieredLightPath)).toBe(true);
    expectWebpMagicBytes(await readFile(tieredDarkPath));
    expectWebpMagicBytes(await readFile(tieredLightPath));

    const tieredManifest = JSON.parse(
      await readFile(join(tieredBlockDir, 'block.json'), 'utf8'),
    ) as {
      preview?: { thumbnailDark?: string; thumbnailLight?: string };
    };
    expect(tieredManifest.preview?.thumbnailDark).toBe('thumb-dark.webp');
    expect(tieredManifest.preview?.thumbnailLight).toBe('thumb-light.webp');

    const tieredLoaded = await loadProjectBlock(
      createProjectBlocksReader(root),
      { blockId: 'custom-tiered-thumb', version: '1.0.0' },
      { officialBlockIds },
    );
    expect(tieredLoaded.ok).toBe(true);

    const protoAfter = await readPrototype(root, 'tiered-thumb-card');
    expect(protoAfter?.manifest.status).toBe('promoted');
  });

  it('checkPrototype 接入 VisualCaptureProvider 采集 1200px 与 390px 双视口并在横向溢出时上报视觉问题', async () => {
    const root = await createV2Site('w2-closeout-check-visual');
    const capturedRequests: VisualCaptureRequest[] = [];
    const cleanProvider = makeFakeVisualProvider({
      onCapture: (req) => capturedRequests.push(req),
    });
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      visualCaptureProvider: cleanProvider,
    });

    const initRes = await initPrototype(
      root,
      { id: 'visual-check-card', title: '双视口检查卡片' },
      deps,
    );
    expect(initRes.ok).toBe(true);

    const cleanReport = await checkPrototype(root, 'visual-check-card', deps);
    expect(cleanReport.ok).toBe(true);
    if (!cleanReport.ok) return;

    expect(cleanReport.value.visualAudit.skipped).toBe(false);
    expect(cleanReport.value.verdict).toBe('green');
    expect(cleanReport.value.passed).toBe(true);

    expect(capturedRequests).toHaveLength(1);
    const viewportWidths = capturedRequests[0]!.viewports.map((vp) => vp.width);
    expect(viewportWidths).toEqual([1200, 390]);

    // 注入手机端横向溢出，checkPrototype 应捕获 visual.horizontal_overflow（error 级）并判为 red
    const overflowProvider = makeFakeVisualProvider({
      mobileOverflowPx: 42,
    });
    const overflowReport = await checkPrototype(root, 'visual-check-card', deps, {
      visualCaptureProvider: overflowProvider,
    });
    expect(overflowReport.ok).toBe(true);
    if (!overflowReport.ok) return;

    expect(overflowReport.value.visualAudit.skipped).toBe(false);
    expect(overflowReport.value.verdict).toBe('red');
    expect(overflowReport.value.passed).toBe(false);
    const overflowIssue = overflowReport.value.issues.find(
      (issue) => issue.code === 'visual.horizontal_overflow',
    );
    expect(overflowIssue).toBeDefined();
    expect(overflowIssue?.source).toBe('visual');
    expect(overflowIssue?.severity).toBe('error');
  });
});
