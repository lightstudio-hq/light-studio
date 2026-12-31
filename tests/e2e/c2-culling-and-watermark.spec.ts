/**
 * C2 端到端实机验收（看片选片快捷键、多维筛选、增强批量条、设置实时预览与全链路无损水印/防盗）：
 * - 严格跑在 1440×900 桌面视口，按连贯用户路径采集 8 张实机验收截图至 `_local/c2-acceptance-screenshots/`。
 * - `beforeAll` 就地把临时夹具升级为 v2（swiss-editorial）并生成 800×600 高质感摄影样张与 EXIF（含模拟敏感 GPS 以验证屏蔽）；
 * - `afterAll` 还原 v1 夹具（保留 `.studio/`），不污染同批 e2e spec。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { selectUiOption } from '../support/select-option.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORKSPACE_PARENT = resolve(REPO_ROOT, '../..');
const SCREENSHOT_DIR = join(WORKSPACE_PARENT, '_local', 'c2-acceptance-screenshots');
const STUDIO_DIR = join(REPO_ROOT, 'apps', 'studio');
const TYPICAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'e2e-studio');

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const ROOT_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC001';

const requireFromMedia = createRequire(join(REPO_ROOT, 'packages', 'media', 'package.json'));
const sharp = requireFromMedia('sharp') as (input: unknown) => {
  jpeg(options?: { quality?: number }): ReturnType<typeof sharp>;
  toBuffer(): Promise<Buffer>;
};

function readToken(): string {
  const raw = readFileSync(join(PROJECT_DIR, '.studio', 'session.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as { token?: unknown }).token !== 'string'
  ) {
    throw new Error(`session.json 形状不对：${raw}`);
  }
  return (parsed as { token: string }).token;
}

async function injectToken(page: Page): Promise<void> {
  await page.addInitScript((token: string) => {
    window.sessionStorage.setItem('psb.studio.token', token);
  }, readToken());
}

function initFixtureGit(root: string, message: string): void {
  const identity = ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid'];
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'add', '-A'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'commit', '-q', '-m', message], {
    cwd: root,
    stdio: 'ignore',
  });
}

function resetProjectFromTypicalPreservingStudio(): void {
  if (existsSync(PROJECT_DIR)) {
    for (const entry of readdirSync(PROJECT_DIR)) {
      if (entry === '.studio') {
        continue;
      }
      rmSync(join(PROJECT_DIR, entry), { recursive: true, force: true });
    }
  } else {
    mkdirSync(PROJECT_DIR, { recursive: true });
  }
  cpSync(TYPICAL_FIXTURE, PROJECT_DIR, { recursive: true });
}

async function generateScenicJpeg(index: number): Promise<Buffer> {
  const palettes = [
    ['#1e293b', '#334155', '#f59e0b', '#0f172a'],
    ['#1b3b36', '#2d5a50', '#fde68a', '#11221e'],
    ['#2e1f3b', '#5b3a6e', '#fda4af', '#181020'],
    ['#1c2a3a', '#3b5978', '#bae6fd', '#0d151e'],
    ['#36281c', '#6e4e32', '#fed7aa', '#1a120b'],
  ] as const;
  const [skyTop, skyMid, sun, ridge] = palettes[index % palettes.length]!;
  const sunX = 180 + ((index * 137) % 440);
  const sunY = 140 + ((index * 53) % 100);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="${skyTop}"/><stop offset="62%" stop-color="${skyMid}"/>` +
    `<stop offset="100%" stop-color="${sun}"/></linearGradient></defs>` +
    `<rect width="800" height="600" fill="url(#g)"/>` +
    `<circle cx="${sunX}" cy="${sunY}" r="42" fill="${sun}" opacity="0.9"/>` +
    `<path d="M0 405 Q190 ${320 + (index % 3) * 20} 410 385 T800 355 L800 600 L0 600 Z" fill="${ridge}" opacity="0.72"/>` +
    `<path d="M0 475 Q260 415 530 465 T800 445 L800 600 L0 600 Z" fill="${ridge}"/>` +
    `</svg>`;
  return sharp(Buffer.from(svg, 'utf8')).jpeg({ quality: 88 }).toBuffer();
}

function sha256OriginalsSnapshot(root: string): Map<string, string> {
  const dir = join(root, 'assets', 'originals');
  const map = new Map<string, string>();
  if (!existsSync(dir)) {
    return map;
  }
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const buf = readFileSync(abs);
    map.set(name, createHash('sha256').update(buf).digest('hex'));
  }
  return map;
}

async function upgradeFixtureToV2WithScenicPhotos(): Promise<void> {
  resetProjectFromTypicalPreservingStudio();

  // 替换夹具 8×8 PNG 原片为 800×600 高质感样张并注入 EXIF（包含待屏蔽 GPS，用于端到端防泄漏检查）
  const assetsFile = join(PROJECT_DIR, 'content', 'assets.json');
  const assets = JSON.parse(readFileSync(assetsFile, 'utf8')) as Array<Record<string, unknown>>;
  const originalsDir = join(PROJECT_DIR, 'assets', 'originals');
  rmSync(originalsDir, { recursive: true, force: true });
  mkdirSync(originalsDir, { recursive: true });

  const cameras = [
    ['Sony A7C II', 'FE 40mm F2.5 G', '40mm', 'f/2.5', '1/250s', 200],
    ['Fujifilm X-T5', 'XF 35mm F1.4 R', '35mm', 'f/2.0', '1/500s', 160],
    ['Leica M11', 'Summilux-M 50mm f/1.4', '50mm', 'f/2.8', '1/125s', 100],
  ] as const;

  for (let i = 0; i < assets.length; i += 1) {
    const entry = assets[i]!;
    const jpgBuf = await generateScenicJpeg(i);
    const sha = createHash('sha256').update(jpgBuf).digest('hex');
    const relPath = `assets/originals/${sha}.jpg`;
    writeFileSync(join(PROJECT_DIR, relPath), jpgBuf);
    const [camera, lens, focalLength, aperture, shutter, iso] = cameras[i % cameras.length]!;
    entry['sha256'] = sha;
    entry['bytes'] = jpgBuf.length;
    entry['mime'] = 'image/jpeg';
    entry['width'] = 800;
    entry['height'] = 600;
    entry['originalPath'] = relPath;
    entry['exif'] = {
      capturedAt: '2026-10-18T17:30:00.000Z',
      camera,
      lens,
      focalLength,
      aperture,
      shutter,
      iso,
      location: { lat: 39.9042, lon: 116.4074 },
      readOk: true,
    };
  }
  writeFileSync(assetsFile, `${JSON.stringify(assets, null, 2)}\n`, 'utf8');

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
    const projectIo = await vite.ssrLoadModule('/packages/project-io/src/index.ts');
    const fixtureMod = await vite.ssrLoadModule('/tests/support/block-build-fixture.ts');
    const deriveMod = await vite.ssrLoadModule('/tests/visual/prepare-site.entry.ts');

    const upgradeDirToV2 = fixtureMod['upgradeDirToV2'] as (root: string) => Promise<void>;
    const readPageDocuments = projectIo['readPageDocuments'] as (root: string) => Promise<
      ReadonlyArray<{
        kind: string;
        value: Record<string, unknown> & { id: string; order: number };
      }>
    >;
    const writeFrontMatter = projectIo['writeFrontMatter'] as (
      frontmatter: Record<string, unknown>,
      body: string,
    ) => string;
    const writeTextAtomic = projectIo['writeTextAtomic'] as (
      path: string,
      content: string,
    ) => Promise<void>;
    const deriveOriginals = deriveMod['deriveOriginals'] as (root: string) => Promise<void>;

    await upgradeDirToV2(PROJECT_DIR);
    await deriveOriginals(PROJECT_DIR);

    const swissFamily = JSON.parse(
      readFileSync(join(STYLE_FAMILIES_DIR, 'swiss-editorial', 'family.json'), 'utf8'),
    ) as { id: string; version: string; digest: string };
    const project = JSON.parse(readFileSync(join(PROJECT_DIR, 'project.json'), 'utf8')) as {
      site: Record<string, unknown>;
    };
    project.site['styleFamily'] = {
      id: swissFamily.id,
      version: swissFamily.version,
      digest: swissFamily.digest,
    };
    await writeTextAtomic(
      join(PROJECT_DIR, 'project.json'),
      `${JSON.stringify(project, null, 2)}\n`,
    );

    const docs = await readPageDocuments(PROJECT_DIR);
    for (const doc of docs) {
      const isHome = doc.value.id === HOME_PAGE_ID;
      const blocks = isHome
        ? [
            {
              source: 'design',
              instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB101',
              blockId: 'accordion-panels',
              blockVersion: '1.0.0',
              variantId: 'default',
              family: {
                id: swissFamily.id,
                version: swissFamily.version,
                digest: swissFamily.digest,
              },
              params: {
                headerPreset: 'lockup-editorial',
                headerTitle: '首页展陈',
              },
              bindings: {
                works: {
                  type: 'collection',
                  collectionId: ROOT_COLLECTION_ID,
                  includeDescendants: true,
                  selection: 'all',
                },
              },
            },
          ]
        : [];
      const nextPage = {
        ...doc.value,
        layout: {
          mode: 'blocks',
          blocks,
          chrome: { navigation: 'auto', footer: 'auto' },
        },
      };
      await writeTextAtomic(
        join(PROJECT_DIR, 'content', 'pages', `${doc.value.id}.md`),
        writeFrontMatter(nextPage, ''),
      );
    }
  } finally {
    await vite.close();
  }

  writeFileSync(
    join(PROJECT_DIR, '.gitignore'),
    '.studio/\n.lock\n.preview/\nchecks/\ndist/\nexports/\n',
    'utf8',
  );
  initFixtureGit(PROJECT_DIR, 'c2-v2-fixture');
}

function restoreFixtureToV1(): void {
  resetProjectFromTypicalPreservingStudio();
  initFixtureGit(PROJECT_DIR, 'fixture');
}

async function switchUiLanguage(page: Page, locale: 'zh-CN' | 'en'): Promise<void> {
  await page.locator('[data-psb="language-switcher-trigger"]').click();
  await page.locator(`[data-psb="language-option-${locale}"]`).click();
}

test.describe('C2 实机全链路验收：极速看片选片、多维筛选、水印/EXIF 底框与严格 CSP 防盗', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ viewport: { width: 1440, height: 900 } });

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await upgradeFixtureToV2WithScenicPhotos();
  });

  test.afterAll(() => {
    restoreFixtureToV1();
  });

  test('看片选片、筛选批处理、设置实时预览与导出站点 8 步连贯实机验收', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedResponses: string[] = [];
    let trackingExportedSite = false;
    const exportedConsoleErrors: string[] = [];
    const exportedFailedResponses: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
        if (trackingExportedSite) {
          exportedConsoleErrors.push(msg.text());
        }
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        const entry = `${res.status()} ${res.url()}`;
        failedResponses.push(entry);
        if (trackingExportedSite) {
          exportedFailedResponses.push(entry);
        }
      }
    });

    await injectToken(page);
    await page.goto('/#/media');
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
    await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(5);

    // 1. 媒体网格初始视图（zh-CN，含多维筛选栏）
    await expect(page.locator('[data-psb="media-filter-rating"]')).toBeVisible();
    await expect(page.locator('[data-psb="media-filter-flag"]')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '01-media-grid-zh.png') });

    // 2. 双击单图「旷野独帧」进入原生灯箱，真实键盘 4 与 P 标星插旗，刷新验证持久化
    const singleTile1 = page.locator('[data-psb="media-tile"][aria-label="旷野独帧"]');
    await singleTile1.dblclick();
    const lightbox = page.locator('[data-psb="media-lightbox"]');
    await expect(lightbox).toBeVisible();
    await expect(lightbox.locator('[data-psb="lightbox-cull-bar"]')).toBeVisible();

    const waitSave = () =>
      page.waitForResponse(
        (res) => res.url().includes('/api/save') && res.request().method() === 'POST',
      );

    await Promise.all([waitSave(), page.keyboard.press('4')]);
    await Promise.all([waitSave(), page.keyboard.press('p')]);
    await expect(lightbox.locator('[data-psb="lightbox-cull-rate-4"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(lightbox.locator('[data-psb="lightbox-cull-flag-picked"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.screenshot({ path: join(SCREENSHOT_DIR, '02-lightbox-culling-zh.png') });

    // 切下一张「河岸」并按 5 + P，用于后续筛选至少两项命中
    await page.keyboard.press('ArrowRight');
    await expect(lightbox.locator('[data-psb="lightbox-info"]')).toContainText('河岸');
    await Promise.all([waitSave(), page.keyboard.press('5')]);
    await Promise.all([waitSave(), page.keyboard.press('p')]);
    await expect(lightbox.locator('[data-psb="lightbox-cull-rate-5"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // 刷新页面后重开灯箱，验证 4★ + 精选已落盘持久
    await page.keyboard.press('Escape');
    await expect(lightbox).toBeHidden();
    await page.reload();
    await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(5);

    // 3. 切换界面语言至 English，重开灯箱验证英文四语看片界面
    await switchUiLanguage(page, 'en');
    await page.locator('[data-psb="media-tile"][aria-label="旷野独帧"]').dblclick();
    await expect(lightbox).toBeVisible();
    await expect(lightbox.locator('[data-psb="lightbox-cull-rate-4"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(lightbox.locator('[data-psb="lightbox-cull-flag-picked"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(lightbox).toContainText('Picked');
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '03-lightbox-culling-en.png') });

    await page.keyboard.press('Escape');
    await expect(lightbox).toBeHidden();
    await switchUiLanguage(page, 'zh-CN');

    // 4. 多维筛选（≥4★ + 仅精选）+ Shift 区间多选 + 增强批量工具条
    await selectUiOption(page, page.locator('[data-psb="media-filter-rating"]'), '4');
    await selectUiOption(page, page.locator('[data-psb="media-filter-flag"]'), 'picked');
    const filteredTiles = page.locator('[data-psb="media-tile"]');
    await expect(filteredTiles).toHaveCount(2);

    await filteredTiles.nth(0).locator('[data-psb="media-tile-check"]').click();
    await filteredTiles
      .nth(1)
      .locator('[data-psb="media-tile-check"]')
      .click({
        modifiers: ['Shift'],
      });
    const dock = page.locator('[data-psb="media-batch-dock"]');
    await expect(dock).toBeVisible();
    await expect(dock.locator('[data-psb="media-batch-count"]')).toHaveText('已选 2 项');
    await expect(dock.locator('[data-psb="batch-edit-meta"]')).toBeVisible();
    await page.screenshot({ path: join(SCREENSHOT_DIR, '04-filter-and-batch-bar-zh.png') });

    await dock.locator('[data-psb="batch-clear-check"]').click();
    await selectUiOption(page, page.locator('[data-psb="media-filter-rating"]'), '0');
    await selectUiOption(page, page.locator('[data-psb="media-filter-flag"]'), 'all');

    // 5. 设置页 → 图片保护与水印章节 → 开启三项保护并确认实时预览（zh-CN）
    await page.goto('/#/settings');
    await expect(page.locator('[data-psb="settings-page"]')).toBeVisible();
    const protectionTab = page.locator('[data-psb="settings-tab-protection"]');
    await expect(protectionTab).toBeVisible();
    await protectionTab.click();

    await page.locator('[data-psb="protection-watermark-switch"]').click();
    await page.locator('[data-psb="protection-watermark-text"]').fill('© 林澈摄影');
    await page.locator('[data-psb="protection-exif-switch"]').click();
    await page.locator('[data-psb="protection-antitheft-switch"]').click();
    await page.locator('[data-psb="protection-antitheft-notice"]').fill('图片已启用版权保护');

    const livePreview = page.locator('[data-psb="protection-live-preview"]');
    await livePreview.scrollIntoViewIfNeeded();
    await expect(page.locator('[data-psb="protection-preview-watermark"]')).toContainText(
      '© 林澈摄影',
    );
    const exifPreviewStrip = page.locator('[data-psb="protection-preview-exif"]');
    await expect(exifPreviewStrip).toBeVisible();
    await expect(exifPreviewStrip).toContainText('Sony A7C II');
    await expect(exifPreviewStrip).not.toContainText('39.9042');
    await page.waitForTimeout(250);
    await page.screenshot({
      path: join(SCREENSHOT_DIR, '05-settings-protection-preview-zh.png'),
    });

    // 6. 切换至 English，验证设置页图片保护与水印英文视图
    await switchUiLanguage(page, 'en');
    await expect(page.locator('[data-psb="protection-reapply-btn"]')).toContainText(
      /Save, rebuild variants/i,
    );
    await livePreview.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({
      path: join(SCREENSHOT_DIR, '06-settings-protection-preview-en.png'),
    });
    await switchUiLanguage(page, 'zh-CN');

    // 7. 记录原片 SHA-256 → 点击保存并重绘派生图（同时触发预览构建）→ 校验导出站点无 CSP 报错且含 EXIF 底框延展高度
    const originalsBefore = sha256OriginalsSnapshot(PROJECT_DIR);
    expect(originalsBefore.size).toBeGreaterThan(0);

    const waitBuildPost = page.waitForResponse(
      (res) => res.url().includes('/api/build') && res.request().method() === 'POST',
    );
    await page.locator('[data-psb="protection-reapply-btn"]').click();
    await expect(page.locator('[data-psb="protection-reapply-status"]')).toBeVisible({
      timeout: 120_000,
    });
    const buildPostRes = await waitBuildPost;
    const buildPostJson = (await buildPostRes.json()) as Record<string, unknown>;
    expect(buildPostJson).toMatchObject({ ok: true });

    // 轮询预览产物的 /api/preview/zh-CN/index.html 与外置 .mjs 资源，确认防盗模块已随本轮构建落地
    let previewReady = false;
    let lastStatus = 0;
    let lastBody = '';
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const res = await page.request.get('/api/preview/zh-CN/');
      lastStatus = res.status();
      lastBody = await res.text();
      if (lastStatus === 200) {
        const scriptSrcs = [
          ...lastBody.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/gi),
        ].map((m) => m[1]!);
        for (const src of scriptSrcs) {
          const resolvedUrl = src.startsWith('/') ? src : `/api/preview/zh-CN/${src}`;
          const jsRes = await page.request.get(resolvedUrl);
          if (jsRes.status() === 200 && (await jsRes.text()).includes('psb-anti-theft-toast')) {
            previewReady = true;
            break;
          }
        }
        if (previewReady) {
          break;
        }
      }
      await page.waitForTimeout(750);
    }
    if (!previewReady) {
      throw new Error(
        `Preview not ready with anti-theft script: status=${lastStatus}, bodyHead=${lastBody.slice(0, 600)}, buildPost=${JSON.stringify(buildPostJson)}`,
      );
    }

    // 打开导出后的静态站并监测 CSP 违规事件
    await page.addInitScript(() => {
      (window as unknown as { __c2CspViolations?: string[] }).__c2CspViolations = [];
      document.addEventListener('securitypolicyviolation', (ev) => {
        (window as unknown as { __c2CspViolations: string[] }).__c2CspViolations.push(
          `${ev.violatedDirective}:${ev.blockedURI}`,
        );
      });
    });

    trackingExportedSite = true;
    await page.goto('/api/preview/zh-CN/', { waitUntil: 'networkidle' });
    const exportedHtml = await page.content();
    expect(exportedHtml).not.toContain('39.9042');
    expect(exportedHtml).not.toContain('116.4074');
    expect(exportedHtml).not.toContain('oncontextmenu=');

    // 等待所有图片解码加载完成并检查 EXIF 底框让图高显著大于原 4:3 比例（0.75）
    const imgMetrics = await page.evaluate(async () => {
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('img'));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((res) => {
                img.addEventListener('load', () => res(), { once: true });
                img.addEventListener('error', () => res(), { once: true });
              }),
        ),
      );
      return imgs.map((img) => ({
        w: img.naturalWidth,
        h: img.naturalHeight,
        draggable: img.draggable,
      }));
    });
    expect(imgMetrics.length).toBeGreaterThan(0);
    for (const m of imgMetrics) {
      expect(m.w).toBeGreaterThan(0);
      expect(m.h / m.w).toBeGreaterThan(0.8);
      expect(m.draggable).toBe(false);
    }

    const cspViolations = await page.evaluate(
      () => (window as unknown as { __c2CspViolations?: string[] }).__c2CspViolations ?? [],
    );
    expect(cspViolations).toEqual([]);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '07-exported-site-protected.png') });

    // 8. 在导出站点图片上触发真实右键，验证防盗脚本拦截右键并展示自定义提示（且链接右键正常放行）
    const firstImg = page.locator('img').first();
    await firstImg.scrollIntoViewIfNeeded();
    await firstImg.click({ button: 'right' });
    const antiTheftToast = page.locator('.psb-anti-theft-toast.is-visible');
    await expect(antiTheftToast).toBeVisible();
    await expect(antiTheftToast).toContainText('图片已启用版权保护');
    await page.waitForTimeout(200);
    await page.screenshot({
      path: join(SCREENSHOT_DIR, '08-exported-site-antitheft-toast.png'),
    });

    const linkContextAllowed = await page.evaluate(() => {
      const anchor = document.querySelector('a');
      if (anchor === null) {
        return true;
      }
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      return anchor.dispatchEvent(ev);
    });
    expect(linkContextAllowed).toBe(true);

    // 等待后台预览构建任务释放 .lock 后再收尾，防止 afterAll 清理夹具目录时与未结束的构建/读请求撞出 ENOENT
    const sessionToken = readToken();
    await expect
      .poll(
        async () => {
          const stateRes = await page.request.get('/api/state', {
            headers: { 'x-psb-token': sessionToken },
          });
          if (!stateRes.ok()) {
            return false;
          }
          const payload = (await stateRes.json()) as {
            ok?: boolean;
            value?: { lock?: unknown };
          };
          return payload.ok === true && payload.value?.lock === null;
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    // 原片 SHA-256 逐字节完好、导出静态站全链路零 404/零控制台错误、全局零脚本异常
    const originalsAfter = sha256OriginalsSnapshot(PROJECT_DIR);
    expect([...originalsAfter.entries()]).toEqual([...originalsBefore.entries()]);
    expect(exportedFailedResponses).toEqual([]);
    expect(exportedConsoleErrors).toEqual([]);
    expect(failedResponses.filter((entry) => !entry.endsWith('/api/preview/zh-CN/'))).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
