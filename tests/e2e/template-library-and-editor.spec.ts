/**
 * Stage F4 模板库与页面编辑器统一闭环 E2E 验收测试（F1–F3 全链路覆盖）。
 *
 * 隔离原则（严格对齐 `stage6-acceptance.spec.ts`）：
 * - 自备独立临时目录（`os.tmpdir()/psb-f4-*`，`afterAll` 清理）；
 * - 使用 Vite 构建临时静态产物进临时目录，绝不触碰 `apps/studio/dist`；
 * - 通过 Vite SSR 加载器起独立的 `createStudioServer({ port: 0 })`，绝不与 `e2e-studio` 或固定端口冲突；
 * - 绝不使用 `waitUntil: 'networkidle'`（Studio 保持长连 SSE `/api/events`）；
 * - 全程断言 0 console error / 0 pageerror / 0 HTTP>=400 响应。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STUDIO_DIR = join(REPO_ROOT, 'apps', 'studio');
const BUILTIN_TEMPLATES = join(REPO_ROOT, 'tests', 'fixtures', 'legacy-test-templates');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const RUNTIME_VENDORS_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors');
const PREVIEW_SAMPLES_IMAGES = join(STUDIO_DIR, 'src', 'server', 'preview-samples', 'images');

interface StudioServerHandle {
  readonly url: string;
  readonly port: number;
  readonly token: string;
  close(): Promise<void>;
}

interface RuntimeApi {
  createStudioServer(options: Record<string, unknown>): Promise<StudioServerHandle>;
  readStyleFamilyRoots(dir: string): Promise<string[]>;
  runInit(
    ctx: Record<string, unknown>,
    args: Record<string, unknown>,
  ): Promise<{ kind: string; failure?: unknown }>;
  runBuild(
    ctx: Record<string, unknown>,
    args: Record<string, unknown>,
  ): Promise<{ kind: string; failure?: unknown; value?: unknown }>;
  systemDeps(opts: Record<string, unknown>): Record<string, unknown>;
  sha256Hex(buf: Uint8Array): string;
  deriveOriginals(root: string): Promise<void>;
}

async function loadRuntimeModules(): Promise<RuntimeApi> {
  const requireStudio = createRequire(join(STUDIO_DIR, 'package.json'));
  const viteMod = (await import(pathToFileURL(requireStudio.resolve('vite')).href)) as {
    createServer: (config: Record<string, unknown>) => Promise<{
      ssrLoadModule(url: string): Promise<Record<string, unknown>>;
      close(): Promise<void>;
    }>;
  };
  const vite = await viteMod.createServer({
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    resolve: { conditions: ['@psb/source', 'node', 'import'] },
    ssr: { resolve: { conditions: ['@psb/source', 'node'] } },
  });
  try {
    const serverIdx = await vite.ssrLoadModule('/apps/studio/src/server/index.ts');
    const rootsMod = await vite.ssrLoadModule('/apps/studio/src/server/style-family-roots.ts');
    const skillCli = await vite.ssrLoadModule('/packages/skill-cli/src/index.ts');
    const mediaMod = await vite.ssrLoadModule('/packages/media/src/index.ts');
    const deriveMod = await vite.ssrLoadModule('/tests/visual/prepare-site.entry.ts');
    return {
      createStudioServer: serverIdx['createStudioServer'] as RuntimeApi['createStudioServer'],
      readStyleFamilyRoots: rootsMod['readStyleFamilyRoots'] as RuntimeApi['readStyleFamilyRoots'],
      runInit: skillCli['runInit'] as RuntimeApi['runInit'],
      runBuild: skillCli['runBuild'] as RuntimeApi['runBuild'],
      systemDeps: skillCli['systemDeps'] as RuntimeApi['systemDeps'],
      sha256Hex: mediaMod['sha256Hex'] as RuntimeApi['sha256Hex'],
      deriveOriginals: deriveMod['deriveOriginals'] as RuntimeApi['deriveOriginals'],
    };
  } finally {
    await vite.close();
  }
}

function buildStudioUi(outDir: string): void {
  const requireStudio = createRequire(join(STUDIO_DIR, 'package.json'));
  const vitePkg = requireStudio.resolve('vite/package.json');
  const viteBin = join(dirname(vitePkg), 'bin', 'vite.js');
  execFileSync(process.execPath, [viteBin, 'build', '--outDir', outDir], {
    cwd: STUDIO_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PSB_UI_BASE: '/',
    },
    stdio: 'pipe',
  });
}

async function seedSwissSiteWithSamplePhotos(
  runtime: RuntimeApi,
  root: string,
  styleFamilyRoots: string[],
): Promise<void> {
  await mkdir(root, { recursive: true });
  const deps = runtime.systemDeps({
    appVersion: '0.0.0-f4-e2e',
    productionStyleFamilyRoots: styleFamilyRoots,
    runtimeVendorRoots: [RUNTIME_VENDORS_DIR],
    stdout: () => {},
    stderr: () => {},
  });
  const initRes = await runtime.runInit(
    { cwd: root, deps, json: true },
    {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      init: {
        name: 'F4 E2E Studio',
        author: 'Light Studio Tester',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN', 'en'],
        preset: 'editorial',
        siteTemplate: 'swiss-editorial-portfolio',
      },
    },
  );
  if (initRes.kind !== 'none') {
    throw new Error(`runInit failed: ${JSON.stringify(initRes.failure)}`);
  }

  // 注入两张真实样片与对应单图作品 + 合集，确保「示例图」与「我的照片」模式均有真实大图
  const samples = [
    {
      file: 'landscape-01.webp',
      assetId: '01JF4E2E0000000000000AS001',
      workId: '01JF4E2E0000000000000WK001',
      title: '山谷晨雾',
      width: 1600,
      height: 1067,
    },
    {
      file: 'portrait-01.webp',
      assetId: '01JF4E2E0000000000000AS002',
      workId: '01JF4E2E0000000000000WK002',
      title: '静物肖像',
      width: 1067,
      height: 1600,
    },
  ] as const;

  const originalsDir = join(root, 'assets', 'originals');
  await mkdir(originalsDir, { recursive: true });
  const assetRecords: Array<Record<string, unknown>> = [];

  for (const item of samples) {
    const srcPath = join(PREVIEW_SAMPLES_IMAGES, item.file);
    const bytes = await readFile(srcPath);
    const sha256 = runtime.sha256Hex(bytes);
    const originalRelPath = `assets/originals/${sha256}.webp`;
    await writeFile(join(root, originalRelPath), bytes);
    assetRecords.push({
      id: item.assetId,
      originalPath: originalRelPath,
      mime: 'image/webp',
      bytes: bytes.byteLength,
      width: item.width,
      height: item.height,
      sha256,
      title: item.title,
      importedAt: '2026-12-17T00:00:00.000Z',
      text: { 'zh-CN': item.title, en: item.title },
      exif: null,
      params: [],
    });

    await writeFile(
      join(root, 'content', 'works', `${item.workId}.md`),
      [
        '---',
        `id: ${item.workId}`,
        'kind: single',
        `assetId: ${item.assetId}`,
        `title: ${item.title}`,
        'text:',
        `  zh-CN: ${item.title}`,
        `  en: ${item.title}`,
        'customFields: []',
        'createdAt: 2026-12-17T00:00:00.000Z',
        'withdrawn: false',
        '---',
        '',
      ].join('\n'),
      'utf8',
    );
  }

  await writeFile(
    join(root, 'content', 'assets.json'),
    `${JSON.stringify(assetRecords, null, 2)}\n`,
    'utf8',
  );

  // 保留 swiss-editorial-portfolio 起步搭配自建的合集并将样片作品挂入，确保预览构建零缺绑定
  const existingCollectionsRaw = await readFile(join(root, 'content', 'collections.json'), 'utf8');
  const existingCollections = JSON.parse(existingCollectionsRaw) as Array<{
    id: string;
    parentId: string | null;
    name: string;
    order: number;
    workIds: string[];
    withdrawn: boolean;
  }>;
  const workIds = samples.map((s) => s.workId);
  const mergedCollections = [
    ...existingCollections.map((col) => ({
      ...col,
      workIds: col.workIds.length > 0 ? col.workIds : workIds,
    })),
    {
      id: '01JF4E2E0000000000000CT001',
      parentId: null,
      name: '测试精选集',
      order: existingCollections.length,
      workIds,
      withdrawn: false,
    },
  ];
  await writeFile(
    join(root, 'content', 'collections.json'),
    `${JSON.stringify(mergedCollections, null, 2)}\n`,
    'utf8',
  );

  await runtime.deriveOriginals(root);

  const identity = ['-c', 'user.name=e2e-f4', '-c', 'user.email=f4@example.invalid'];
  execFileSync('git', [...identity, 'add', '-A'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'commit', '-q', '-m', 'f4-seed-sample-works'], {
    cwd: root,
    stdio: 'ignore',
  });
}

function attachErrorCollector(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const httpErrors: string[] = [];

  const isExpectedUnbuiltNewPageProbe = (url: string): boolean => {
    try {
      return new URL(url).pathname === '/api/preview/zh-CN/f4-exhibit/';
    } catch {
      return false;
    }
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      const locUrl = msg.location().url;
      if (text.includes('status of 404 (Not Found)') && isExpectedUnbuiltNewPageProbe(locUrl)) {
        return;
      }
      consoleErrors.push(`${text} (${locUrl})`);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      if (res.status() === 404 && isExpectedUnbuiltNewPageProbe(res.url())) {
        return;
      }
      httpErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  return {
    assertZeroErrors(stage: string) {
      expect(httpErrors, `${stage} HTTP>=400`).toEqual([]);
      expect(consoleErrors, `${stage} console.error`).toEqual([]);
      expect(pageErrors, `${stage} pageerror`).toEqual([]);
    },
  };
}

async function waitForLockClear(projectDir: string): Promise<void> {
  await expect.poll(() => existsSync(join(projectDir, '.lock')), { timeout: 60_000 }).toBe(false);
}

let tempRoot = '';
let uiDir = '';
let projectDir = '';
let runtimeApi: RuntimeApi;
let server: StudioServerHandle;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  tempRoot = mkdtempSync(join(tmpdir(), 'psb-f4-e2e-'));
  uiDir = join(tempRoot, 'ui-dist');
  projectDir = join(tempRoot, 'site-root');

  buildStudioUi(uiDir);
  runtimeApi = await loadRuntimeModules();
  const styleFamilyRoots = await runtimeApi.readStyleFamilyRoots(STYLE_FAMILIES_DIR);

  await seedSwissSiteWithSamplePhotos(runtimeApi, projectDir, styleFamilyRoots);

  server = await runtimeApi.createStudioServer({
    root: projectDir,
    appVersion: '0.0.0-f4-e2e',
    runtimeMode: 'desktop',
    authMode: 'desktop-token',
    uiDir,
    uiBasePrefix: '/',
    builtinTemplatesDir: BUILTIN_TEMPLATES,
    productionStyleFamilyRoots: styleFamilyRoots,
    runtimeVendorRoots: [RUNTIME_VENDORS_DIR],
    backgroundDerivation: false,
    port: 0,
  });

  const openRes = await fetch(`${server.url}/api/open`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-psb-token': server.token,
    },
    body: JSON.stringify({ root: projectDir }),
  });
  const openJson = (await openRes.json()) as { ok: boolean };
  if (!openJson.ok) {
    throw new Error(`打开测试项目失败：${JSON.stringify(openJson)}`);
  }

  // 先构建一版初始预览，确保页面编辑器挂载时 /api/preview/zh-CN/ 与 site-manifest.json 已就绪
  const deps = runtimeApi.systemDeps({
    appVersion: '0.0.0-f4-e2e',
    productionStyleFamilyRoots: styleFamilyRoots,
    runtimeVendorRoots: [RUNTIME_VENDORS_DIR],
    stdout: () => {},
    stderr: () => {},
  });
  const buildOutcome = await runtimeApi.runBuild(
    { cwd: projectDir, deps, json: true },
    {
      global: { root: projectDir, waitSeconds: 0, noCommit: true, quiet: true },
      build: { locales: [], preview: true, allowPartial: true },
    },
  );
  if (buildOutcome.kind !== 'none') {
    throw new Error(`初始预览构建失败：${JSON.stringify(buildOutcome)}`);
  }
});

test.afterAll(async () => {
  if (server !== undefined) {
    await server.close();
  }
  if (tempRoot !== '') {
    await rm(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(
      () => undefined,
    );
  }
});

test('F1–F3 模板库瀑布流、多设备双源预览、建页/加块与页面编辑器三档换风格闭环', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const collector = attachErrorCollector(page);

  await page.addInitScript((token: string) => {
    window.sessionStorage.setItem('psb.studio.token', token);
  }, server.token);

  // 同 Electron installPreviewToken / Vite proxy：为浏览器直接发起的预览 iframe 与子资源补齐令牌头
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const needsToken =
      url.pathname.startsWith('/api/preview/') ||
      url.pathname.startsWith('/api/blocks/preview') ||
      url.pathname.startsWith('/api/blocks/thumb');
    if (needsToken && req.headers()['x-psb-token'] === undefined) {
      await route.continue({
        headers: {
          ...req.headers(),
          'x-psb-token': server.token,
        },
      });
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${server.url}/`);

  // 1) 左侧导航 10 入口 -> 进入「模板库」(#/templates)
  const nav = page.getByRole('list', { name: '工作台导航' });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('link')).toHaveCount(10);

  await nav.getByRole('link', { name: '模板库', exact: true }).click();
  await expect(page.locator('[data-psb="tpl-lib-page"]')).toBeVisible();

  // 2) 切换 4 个页签（整站模板 / 整页模板 / 单个板块 / 自定义）
  await page.locator('[data-psb="tpl-lib-tab-sites"]').click();
  await expect(page.locator('[data-psb="tpl-sites-panel"]')).toBeVisible();
  await expect(page.locator('[data-psb="tpl-starters-grid"]')).toBeVisible();

  await page.locator('[data-psb="tpl-lib-tab-pages"]').click();
  await expect(page.locator('[data-psb="tpl-pages-panel"]')).toBeVisible();
  await expect(page.locator('[data-psb="tpl-compositions-masonry"]')).toBeVisible();

  await page.locator('[data-psb="tpl-lib-tab-custom"]').click();
  await expect(page.locator('[data-psb="tpl-custom-panel"]')).toBeVisible();

  await page.locator('[data-psb="tpl-lib-tab-blocks"]').click();
  await expect(page.locator('[data-psb="tpl-blocks-panel"]')).toBeVisible();

  // 3) 校验展开的筛选矩阵、自然高宽比瀑布流（至少 3 种不同卡片高度）与回到顶部按钮
  const facetPanel = page.locator('[data-psb="tpl-facet-panel"]');
  await expect(facetPanel).toBeVisible();
  await expect(page.locator('[data-psb="tpl-facet-toggle"]')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(page.locator('[data-psb="tpl-family-all"]')).toBeVisible();
  await expect(page.locator('[data-psb="tpl-major-all"]')).toBeVisible();
  await expect(page.locator('[data-psb="tpl-fine-all"]')).toBeVisible();
  await expect(page.locator('[data-psb="tpl-trait-any"]')).toBeVisible();

  const masonry = page.locator('[data-psb="tpl-blocks-masonry"]');
  await expect(masonry).toBeVisible();
  let lastThumbStats: Record<string, unknown> = {};
  try {
    await expect
      .poll(
        async () => {
          const stats = await masonry.evaluate((root) => {
            const imgs = Array.from(root.querySelectorAll('img'));
            const loaded = imgs.filter((img) => img.naturalWidth > 0).length;
            return {
              cards: root.querySelectorAll('.tl-card').length,
              imgs: imgs.length,
              loaded,
            };
          });
          lastThumbStats = stats;
          return stats.loaded;
        },
        { timeout: 30_000 },
      )
      .toBeGreaterThanOrEqual(2);
  } catch (err) {
    collector.assertZeroErrors(`before-thumb-fail stats=${JSON.stringify(lastThumbStats)}`);
    throw new Error(`Thumb stats=${JSON.stringify(lastThumbStats)}`, { cause: err });
  }

  const distinctHeights = await masonry.evaluate((root) => {
    const stages = Array.from(root.querySelectorAll<HTMLElement>('.tl-thumb-stage'));
    const heights = new Set(
      stages.slice(0, 24).map((el) => Math.round(el.getBoundingClientRect().height)),
    );
    return heights.size;
  });
  expect(distinctHeights).toBeGreaterThanOrEqual(3);

  // 滚动超过 300px 后出现「↑ 回到顶部」并懒加载更多缩略图，点击后回到顶部
  await page.evaluate(() => {
    const root = document.querySelector('[data-psb="tpl-lib-page"]');
    let cur: HTMLElement | null = root instanceof HTMLElement ? root : null;
    while (cur !== null) {
      if (cur.scrollHeight > cur.clientHeight + 400) {
        cur.scrollTop = 900;
        return;
      }
      cur = cur.parentElement;
    }
    window.scrollTo(0, 900);
  });
  const backToTop = page.locator('[data-psb="tpl-back-to-top"]');
  await expect(backToTop).toBeVisible();
  await expect
    .poll(
      async () =>
        await masonry.evaluate(
          (root) =>
            Array.from(root.querySelectorAll('img')).filter((img) => img.naturalWidth > 0).length,
        ),
      { timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(4);
  await backToTop.click();
  await expect
    .poll(async () => {
      return await page.evaluate(() => {
        const root = document.querySelector('[data-psb="tpl-lib-page"]');
        let cur: HTMLElement | null = root instanceof HTMLElement ? root : null;
        while (cur !== null) {
          if (cur.scrollHeight > cur.clientHeight + 400) {
            return Math.round(cur.scrollTop);
          }
          cur = cur.parentElement;
        }
        return Math.round(window.scrollY);
      });
    })
    .toBeLessThanOrEqual(5);

  // 4) DevicePreviewModal：1280×800 / 768×1024 / 390×844、深浅切色、示例图/我的照片、iframe 加载与关闭
  await page.locator('[data-psb="tpl-major-gallery"]').click();
  const firstPreviewBtn = masonry.locator('[data-psb^="tpl-block-preview-"]').first();
  await firstPreviewBtn.click();
  const previewModal = page.locator('[data-psb="device-preview-modal"]');
  await expect(previewModal).toBeVisible();

  const iframeEl = previewModal.locator('[data-psb="preview-iframe"]');
  await expect(iframeEl).toBeVisible();

  const verifyPreviewIframeLoaded = async (label: string, requireImages = true): Promise<void> => {
    const frame = previewModal.frameLocator('[data-psb="preview-iframe"]');
    await expect
      .poll(
        async () => {
          return await frame.locator('body').evaluate((body) => {
            const textLen = (body.textContent ?? '').trim().length;
            const rect = body.getBoundingClientRect();
            const hasBlockDom =
              body.querySelector('[data-psb-root], [data-block-instance]') !== null;
            const imgs = Array.from(body.querySelectorAll('img'));
            const loadedImgs = imgs.filter((img) => img.complete && img.naturalWidth > 0).length;
            return {
              hasDom: rect.height > 0 && hasBlockDom && (body.children.length > 0 || textLen > 0),
              imgCount: imgs.length,
              loadedImgs,
            };
          });
        },
        { timeout: 30_000, message: `iframe 未就绪 (${label})` },
      )
      .toMatchObject({ hasDom: true });

    const imgCheck = await frame.locator('body').evaluate((body) => {
      const imgs = Array.from(body.querySelectorAll('img'));
      return {
        total: imgs.length,
        broken: imgs.filter((img) => !img.complete || img.naturalWidth === 0).length,
      };
    });
    if (requireImages) {
      expect(imgCheck.total, `${label} image count`).toBeGreaterThan(0);
    }
    expect(imgCheck.broken, `${label} broken images`).toBe(0);
  };

  await expect(previewModal.locator('.tl-preview-dims')).toContainText('1280 × 800');
  await expect(previewModal.locator('[data-psb="preview-frame-desktop"]')).toBeVisible();
  await verifyPreviewIframeLoaded('sample-desktop');

  await previewModal.locator('[data-psb="preview-device-tablet"]').click();
  await expect(previewModal.locator('[data-psb="preview-frame-tablet"]')).toBeVisible();
  await expect(previewModal.locator('.tl-preview-dims')).toContainText('768 × 1024');

  await previewModal.locator('[data-psb="preview-device-mobile"]').click();
  await expect(previewModal.locator('[data-psb="preview-frame-mobile"]')).toBeVisible();
  await expect(previewModal.locator('.tl-preview-dims')).toContainText('390 × 844');

  await previewModal.locator('[data-psb="preview-device-desktop"]').click();
  await expect(previewModal.locator('.tl-preview-dims')).toContainText('1280 × 800');

  await previewModal.locator('[data-psb="preview-tone-light"]').click();
  await expect(previewModal.locator('[data-psb="preview-tone-light"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(iframeEl).toHaveAttribute('src', /tone=light/);
  await verifyPreviewIframeLoaded('sample-light');

  await previewModal.locator('[data-psb="preview-tone-dark"]').click();
  await expect(previewModal.locator('[data-psb="preview-tone-dark"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(iframeEl).toHaveAttribute('src', /tone=dark/);

  await previewModal.locator('[data-psb="preview-source-site"]').click();
  await expect(previewModal.locator('[data-psb="preview-source-site"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(iframeEl).toHaveAttribute('src', /source=site/);
  await verifyPreviewIframeLoaded('site-source');

  await previewModal.locator('[data-psb="preview-source-sample"]').click();
  await expect(previewModal.locator('[data-psb="preview-source-sample"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(iframeEl).toHaveAttribute('src', /source=sample/);

  await previewModal.locator('[data-psb="preview-modal-close"]').click();
  await expect(previewModal).toHaveCount(0);
  await page.locator('[data-psb="tpl-major-all"]').click();

  // 5) TargetPagePickerModal：把板块添加到已有页面（选画廊类板块加入首页，保证 pageKinds 兼容）
  await page.locator('[data-psb="tpl-major-gallery"]').click();
  await masonry.locator('[data-psb^="tpl-block-add-"]').first().click();
  const pickerModal = page.locator('[data-psb="target-page-picker"]');
  await expect(pickerModal).toBeVisible();
  await pickerModal.getByRole('button', { name: /首页/u }).click();
  await expect(pickerModal.locator('[data-psb="picker-success-banner"]')).toBeVisible({
    timeout: 30_000,
  });
  await pickerModal.locator('[data-psb="picker-close-btn"]').click();
  await expect(pickerModal).toHaveCount(0);
  await page.locator('[data-psb="tpl-major-all"]').click();
  await waitForLockClear(projectDir);

  // 6) CreatePageFromTemplateModal：从「整页模板」新建页面（显示在网站顶部菜单）并进入页面编辑器
  await page.locator('[data-psb="tpl-lib-tab-pages"]').click();
  const compMasonry = page.locator('[data-psb="tpl-compositions-masonry"]');
  await expect(compMasonry).toBeVisible();
  await compMasonry.locator('[data-psb^="tpl-comp-create-"]').first().click();

  const createModal = page.locator('[data-psb="create-page-from-template"]');
  await expect(createModal).toBeVisible();
  await createModal.locator('[data-psb="create-page-title-input"]').fill('F4 专题展');
  await createModal.locator('[data-psb="create-page-slug-input"]').fill('f4-exhibit');
  await createModal.locator('[data-psb="create-page-placement-nav"]').click();
  await createModal.locator('[data-psb="create-page-submit-btn"]').click();

  await expect(page.locator('[data-psb="block-editor"]')).toBeVisible({ timeout: 30_000 });
  await waitForLockClear(projectDir);

  // 7) 页面编辑器 F3 特性验证：
  // 7a) 左栏「全部模板 ↗」桥接
  await page.locator('[data-psb="editor-left-tab-blocks"]').click();
  const bridgeBtn = page.locator('[data-psb="editor-open-template-library"]');
  await expect(bridgeBtn).toBeVisible();
  await bridgeBtn.click();
  await expect(page.locator('[data-psb="tpl-lib-page"]')).toBeVisible();
  await expect(page).toHaveURL(/#\/templates\?tab=blocks$/);

  // 返回编辑器（点左侧导航「页面」）
  await page
    .getByRole('list', { name: '工作台导航' })
    .getByRole('link', { name: '页面', exact: true })
    .click();
  await expect(page.locator('[data-psb="block-editor"]')).toBeVisible();
  await page.locator('[data-psb="editor-left-tab-blocks"]').click();

  // 7b) .tpl-thumb-frame 自然夹持高宽比（至少 3 种不同比值）
  await expect(page.locator('.tpl-grid .tpl-thumb-frame').first()).toBeVisible({
    timeout: 30_000,
  });
  const distinctEditorRatios = await page
    .locator('.tpl-grid .tpl-thumb-frame')
    .evaluateAll((els) => {
      const ratios = new Set(els.slice(0, 24).map((el) => el.style.aspectRatio));
      return ratios.size;
    });
  expect(distinctEditorRatios).toBeGreaterThanOrEqual(3);

  // 7c) 卡片收藏同步与「已收藏」筛选开关
  const firstFavBtn = page.locator('.tpl-grid [data-psb^="editor-block-fav-"]').first();
  const firstFavAttr = await firstFavBtn.getAttribute('data-psb');
  expect(firstFavAttr).toBeTruthy();
  await firstFavBtn.click();
  await expect(firstFavBtn).toHaveAttribute('aria-pressed', 'true');

  const favFilterBtn = page.locator('[data-psb="editor-blocks-favorites-toggle"]');
  await favFilterBtn.click();
  await expect(favFilterBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`.tpl-grid [data-psb="${firstFavAttr}"]`)).toBeVisible();
  await favFilterBtn.click();
  await expect(favFilterBtn).toHaveAttribute('aria-pressed', 'false');

  // 7d) 编辑画布正下方「+ 插入板块」聚焦左栏搜索框
  await page.locator('[data-psb="editor-stage-insert-block"]').click();
  await expect(page.locator('[data-psb="block-search-input"]')).toBeFocused();

  // 7e) 通过 DevicePreviewModal 插入板块并更新大纲计数
  await page.locator('[data-psb="editor-left-tab-outline"]').click();
  const outlineCountBefore = await page
    .locator('[data-psb="editor-left-outline"] .outline-row')
    .count();

  await page.locator('[data-psb="editor-left-tab-blocks"]').click();
  await page.locator('.tpl-grid .psb-tpl-thumb-btn').first().click();
  await expect(previewModal).toBeVisible();
  await verifyPreviewIframeLoaded('editor-block-preview', false);
  await previewModal.locator('[data-psb="preview-action-insert-block"]').click();
  await expect(previewModal).toHaveCount(0);

  await page.locator('[data-psb="editor-left-tab-outline"]').click();
  await expect(page.locator('[data-psb="editor-left-outline"] .outline-row')).toHaveCount(
    outlineCountBefore + 1,
  );

  // 保存当前页面草稿并等自动触发的预览构建彻底释放 .lock，避免后续换风格撞锁
  const buildAfterSavePromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/build' && res.request().method() === 'POST',
    { timeout: 30_000 },
  );
  await page.locator('[data-psb="save-page"]').click();
  await expect(page.locator('[data-psb="editor-save-cluster"]')).toContainText('已保存', {
    timeout: 30_000,
  });
  await buildAfterSavePromise;
  await expect(page.locator('[data-testid="builder-preview-building"]')).toHaveCount(0, {
    timeout: 60_000,
  });
  await waitForLockClear(projectDir);

  // 7f) 三档 StyleSwapDialog（二档 remap-blocks -> soft-minimal）+ tpl-restore-btn 一键还原
  await page.locator('[data-psb="editor-theme-shortcut"]').click();
  await page.locator('[data-psb="builder-open-template-swap"]').click();

  const swapDialog = page.locator('[data-psb="style-swap-dialog"]');
  await expect(swapDialog).toBeVisible();
  await expect(swapDialog.locator('[data-psb="swap-tier-1"]')).toBeVisible();
  await expect(swapDialog.locator('[data-psb="swap-tier-2"]')).toBeVisible();
  await expect(swapDialog.locator('[data-psb="swap-tier-3"]')).toBeVisible();

  await swapDialog.locator('[data-psb="swap-tier-2"]').click();
  await swapDialog.locator('[data-psb="swap-family-soft-minimal"]').click();
  const buildAfterSwapPromise = page
    .waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/build' && res.request().method() === 'POST',
      { timeout: 60_000 },
    )
    .catch(() => undefined);
  await swapDialog.locator('[data-psb="swap-confirm-btn"]').click();
  await expect(swapDialog.locator('[data-psb="swap-outcome-banner"]')).toBeVisible({
    timeout: 60_000,
  });
  await swapDialog.locator('[data-psb="swap-close-btn"]').click();
  await expect(swapDialog).toHaveCount(0);
  await buildAfterSwapPromise;
  await expect(page.locator('[data-testid="builder-preview-building"]')).toHaveCount(0, {
    timeout: 60_000,
  });
  await waitForLockClear(projectDir);

  const projectAfterSwap = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8')) as {
    site: { styleFamily?: { id: string } };
  };
  expect(projectAfterSwap.site.styleFamily?.id).toBe('soft-minimal');

  // 跳至模板库，确认收藏同步生效且顶部显示可还原横幅，执行一键还原
  await page.locator('[data-psb="editor-left-tab-blocks"]').click();
  await page.locator('[data-psb="editor-open-template-library"]').click();
  await expect(page.locator('[data-psb="tpl-lib-page"]')).toBeVisible();
  await expect(page.locator('[data-psb="tpl-filter-favorites"]')).toContainText('(1)');

  const restoreBtn = page.locator('[data-psb="tpl-restore-btn"]');
  await expect(restoreBtn).toBeVisible();
  await restoreBtn.click();
  const confirmDialog = page.locator('[data-psb="confirm-dialog"]');
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.locator('[data-psb="confirm-dialog-confirm"]').click();

  await expect(page.locator('[data-psb="tpl-status-notice"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-psb="tpl-restore-banner"]')).toHaveCount(0);
  await waitForLockClear(projectDir);

  const projectAfterRestore = JSON.parse(
    await readFile(join(projectDir, 'project.json'), 'utf8'),
  ) as { site: { styleFamily?: { id: string } } };
  expect(projectAfterRestore.site.styleFamily?.id).toBe('swiss-editorial');

  collector.assertZeroErrors('F1–F3 E2E full flow');
});
