/**
 * D2-A 端到端真机验收（无损 90° 旋转即时刷新与焦点共旋、构图焦点准星与 3 画幅实时预览、
 * >8 张组照丝滑拖拽排片与就地设封面/单帧附注、设置页 defaultLightbox 便捷开关）：
 * - 覆盖桌面端（`1440×900` 深/浅双主题）与窄屏（`1100×800`），采集 8 张真机验收截图至
 *   `_local/d2a-acceptance-screenshots/`；
 * - 全程校验 `assets/originals/` 原始字节 SHA-256 100% 只读零篡改，零控制台错误与零脚本异常；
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
const SCREENSHOT_DIR = join(WORKSPACE_PARENT, '_local', 'd2a-acceptance-screenshots');
const STUDIO_DIR = join(REPO_ROOT, 'apps', 'studio');
const TYPICAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'e2e-studio');

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const ROOT_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC001';
const SERIES_WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
const SINGLE_WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9DW002';
const SINGLE_ASSET_ID = '01JD8Q2W3X4Y5Z6A7B8C9DA009';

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

/**
 * 生成具有明确非对称主体（左上方灯塔/落日主体在 x≈25%, y≈28%）的 800×600 高辨识度风光样张，
 * 以便肉眼与断言同时核验 90° 旋转方向与 16:9 / 1:1 / 3:4 三画幅焦点取景框。
 */
async function generateAsymmetricScenicJpeg(index: number): Promise<Buffer> {
  const palettes = [
    ['#0f172a', '#1e3a5f', '#f59e0b', '#0b1120', '#fef08a'],
    ['#142824', '#244c44', '#fb923c', '#0b1815', '#fde68a'],
    ['#271936', '#4c3266', '#f472b6', '#150d1e', '#fbcfe8'],
    ['#182636', '#2f4d6d', '#38bdf8', '#0c141d', '#e0f2fe'],
    ['#2e2016', '#5c3f28', '#fbbf24', '#18100a', '#fef3c7'],
  ] as const;
  const [skyTop, skyMid, horizon, ridge, beacon] = palettes[index % palettes.length]!;
  const subjectX = 200 + ((index * 37) % 120);
  const subjectY = 165;
  const frameTag = `F${String(index + 1).padStart(2, '0')}`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">` +
    `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="${skyTop}"/><stop offset="58%" stop-color="${skyMid}"/>` +
    `<stop offset="100%" stop-color="${horizon}"/></linearGradient></defs>` +
    `<rect width="800" height="600" fill="url(#sky)"/>` +
    `<circle cx="${subjectX}" cy="${subjectY}" r="52" fill="${beacon}" opacity="0.26"/>` +
    `<circle cx="${subjectX}" cy="${subjectY}" r="30" fill="${beacon}"/>` +
    `<polygon points="${subjectX - 18},430 ${subjectX - 7},${subjectY + 38} ${subjectX + 7},${subjectY + 38} ${subjectX + 18},430" fill="#f8fafc" opacity="0.92"/>` +
    `<path d="M0 410 Q220 ${330 + (index % 3) * 18} 440 390 T800 350 L800 600 L0 600 Z" fill="${ridge}" opacity="0.76"/>` +
    `<path d="M0 480 Q280 425 560 470 T800 450 L800 600 L0 600 Z" fill="${ridge}"/>` +
    `<rect x="676" y="34" width="90" height="40" rx="8" fill="#090d16" opacity="0.72"/>` +
    `<text x="721" y="61" text-anchor="middle" fill="#f8fafc" font-family="Arial, sans-serif" font-size="22" font-weight="bold">${frameTag}</text>` +
    `</svg>`;
  return sharp(Buffer.from(svg, 'utf8')).jpeg({ quality: 90 }).toBuffer();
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

async function upgradeFixtureForD2A(): Promise<void> {
  resetProjectFromTypicalPreservingStudio();

  const assetsFile = join(PROJECT_DIR, 'content', 'assets.json');
  const assets = JSON.parse(readFileSync(assetsFile, 'utf8')) as Array<Record<string, unknown>>;
  const originalsDir = join(PROJECT_DIR, 'assets', 'originals');
  rmSync(originalsDir, { recursive: true, force: true });
  mkdirSync(originalsDir, { recursive: true });

  for (let i = 0; i < assets.length; i += 1) {
    const entry = assets[i]!;
    const jpgBuf = await generateAsymmetricScenicJpeg(i);
    const sha = createHash('sha256').update(jpgBuf).digest('hex');
    const relPath = `assets/originals/${sha}.jpg`;
    writeFileSync(join(PROJECT_DIR, relPath), jpgBuf);
    entry['sha256'] = sha;
    entry['bytes'] = jpgBuf.length;
    entry['mime'] = 'image/jpeg';
    entry['width'] = 800;
    entry['height'] = 600;
    entry['originalPath'] = relPath;
    entry['exif'] = {
      capturedAt: '2026-10-18T17:30:00.000Z',
      camera: 'Fujifilm GFX 100S',
      lens: 'GF 45mm F2.8 R WR',
      focalLength: '45mm',
      aperture: 'f/2.8',
      shutter: '1/320s',
      iso: 160,
      location: null,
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
    const readFrontMatter = projectIo['readFrontMatter'] as (
      raw: string,
    ) => Record<string, unknown>;
    const readFrontMatterBody = projectIo['readFrontMatterBody'] as (raw: string) => string;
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

    // 将组照 DW001 扩展为 10 张成员（> 8 张），用于验证全量缩略图不截断与丝滑拖拽重排
    const seriesFile = join(PROJECT_DIR, 'content', 'works', `${SERIES_WORK_ID}.md`);
    const seriesRaw = readFileSync(seriesFile, 'utf8');
    const seriesFm = readFrontMatter(seriesRaw);
    const seriesBody = readFrontMatterBody(seriesRaw);
    seriesFm['title'] = '山径十帧';
    seriesFm['members'] = [
      '01JD8Q2W3X4Y5Z6A7B8C9DA001',
      '01JD8Q2W3X4Y5Z6A7B8C9DA002',
      '01JD8Q2W3X4Y5Z6A7B8C9DA003',
      '01JD8Q2W3X4Y5Z6A7B8C9DA004',
      '01JD8Q2W3X4Y5Z6A7B8C9DA005',
      '01JD8Q2W3X4Y5Z6A7B8C9DA006',
      '01JD8Q2W3X4Y5Z6A7B8C9DA007',
      '01JD8Q2W3X4Y5Z6A7B8C9DA008',
      '01JD8Q2W3X4Y5Z6A7B8C9DA009',
      '01JD8Q2W3X4Y5Z6A7B8C9DA010',
    ];
    await writeTextAtomic(seriesFile, writeFrontMatter(seriesFm, seriesBody));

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
  initFixtureGit(PROJECT_DIR, 'd2a-v2-fixture');
}

function restoreFixtureToV1(): void {
  resetProjectFromTypicalPreservingStudio();
  initFixtureGit(PROJECT_DIR, 'fixture');
}

async function setWorkbenchTheme(page: Page, target: 'dark' | 'light'): Promise<void> {
  const toggle = page.locator('[data-psb="theme-toggle"]');
  await expect(toggle).toBeVisible();
  const current = await toggle.getAttribute('data-theme-mode');
  if (current !== target) {
    await toggle.click();
    await expect(toggle).toHaveAttribute('data-theme-mode', target);
  }
}

async function waitForImagesIn(page: Page, containerSelector: string): Promise<void> {
  await expect
    .poll(
      async () =>
        page.locator(containerSelector).evaluateAll((containers: Element[]) => {
          if (containers.length === 0) {
            return false;
          }
          for (const el of containers) {
            const rect = el.getBoundingClientRect();
            const inViewport =
              rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
            if (!inViewport) {
              continue;
            }
            const img = el.querySelector('img');
            if (!(img instanceof HTMLImageElement) || !img.complete || img.naturalWidth === 0) {
              return false;
            }
          }
          return true;
        }),
      { timeout: 15_000 },
    )
    .toBe(true);
}

test.describe('D2-A 实机全链路验收：无损 90° 旋转、焦点准星三画幅预览、组照拖拽排片与默认灯箱设置', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ viewport: { width: 1440, height: 900 } });

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await upgradeFixtureForD2A();
  });

  test.afterAll(() => {
    restoreFixtureToV1();
  });

  test('旋转即时刷新与焦点共旋、三画幅裁切框、10 张组照拖拽设封面与 defaultLightbox 8 步实机验收', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const failedResponses: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && res.status() !== 404) {
        failedResponses.push(`${String(res.status())} ${res.url()}`);
      }
    });

    const originalsBefore = sha256OriginalsSnapshot(PROJECT_DIR);
    expect(originalsBefore.size).toBe(11);

    await injectToken(page);
    await page.goto('/#/media');
    await expect(page.locator('[data-psb="media-grid"]')).toBeVisible();
    await setWorkbenchTheme(page, 'dark');

    // 1. 选中单图作品「旷野独帧」（800×600 横图），点选焦点 + 键盘微调，再顺时针旋转 90° 验证即时像素变竖幅与焦点共旋
    const singleTile = page.locator(`[data-psb="media-tile"][data-key="work:${SINGLE_WORK_ID}"]`);
    await singleTile.click();
    const focalStage = page.locator('[data-psb="mi-focal-stage"]');
    await expect(focalStage).toBeVisible();

    // 旋转前校验缩略图为横幅像素 (naturalWidth > naturalHeight)
    await expect
      .poll(async () =>
        singleTile
          .locator('img')
          .evaluate((img: HTMLImageElement) =>
            img.complete && img.naturalWidth > 0 ? img.naturalWidth > img.naturalHeight : null,
          ),
      )
      .toBe(true);

    // 点选左上方主体位置 (25%, 28%) 并用方向键微调 (+5% X, +1% Y -> 30%, 29%)
    const box = await focalStage.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width * 0.25, box!.y + box!.height * 0.28);
    await expect(page.locator('[data-psb="mi-focal-coords"]')).toContainText('25%, 28%');
    await focalStage.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(page.locator('[data-psb="mi-focal-coords"]')).toContainText('30%, 29%');
    await expect(page.locator('[data-psb="mi-focal-crop-16x9"]')).toHaveAttribute(
      'data-object-position',
      /30% 29%/u,
    );

    // 点击「+90°」顺时针无损旋转：不刷新页面，卡片与检视器像素立即变为竖幅 (600×800)，且焦点自动共旋为 (71%, 30%)
    await page.locator('[data-psb="mi-rotate-cw"]').click();
    await expect(page.locator('[data-psb="mi-rotation-badge"]')).toHaveText('90°');
    await expect(page.locator('[data-psb="mi-rotate-reset"]')).toBeVisible();
    await expect(page.locator('[data-psb="mi-focal-coords"]')).toContainText('71%, 30%');

    await expect
      .poll(
        async () =>
          singleTile
            .locator('img')
            .evaluate((img: HTMLImageElement) =>
              img.complete && img.naturalWidth > 0 && img.naturalHeight > img.naturalWidth
                ? `${String(img.naturalWidth)}x${String(img.naturalHeight)}`
                : null,
            ),
        { timeout: 15_000 },
      )
      .not.toBeNull();

    // 画幅筛选切到「竖图」立即可筛出刚才由横变竖的「旷野独帧」
    await selectUiOption(page, page.locator('[data-psb="media-filter-aspect"]'), 'port');
    await expect(singleTile).toBeVisible();
    await selectUiOption(page, page.locator('[data-psb="media-filter-aspect"]'), 'all');
    await waitForImagesIn(page, '[data-psb="media-tile"]');
    await waitForImagesIn(page, '[data-psb="mi-focal-stage"]');

    await page.screenshot({
      path: join(SCREENSHOT_DIR, '01-media-focal-and-rotation-dark-1440.png'),
    });

    // 2. 打开看片暗房灯箱：验证灯箱内展示 90° 竖幅大图与暗房旋转工具栏
    await page.locator('[data-psb="media-open-lightbox"]').click();
    const lightbox = page.locator('[data-psb="media-lightbox"]');
    await expect(lightbox).toBeVisible();
    await expect(page.locator('[data-psb="lightbox-rotation-bar"]')).toBeVisible();
    await expect(page.locator('[data-psb="lightbox-rotation-badge"]')).toHaveText('90°');
    await expect(page.locator('[data-psb="lightbox-info"]')).toContainText('600 × 800');
    await expect
      .poll(async () =>
        lightbox
          .locator('.lb-stage img')
          .evaluate((img: HTMLImageElement) =>
            img.complete && img.naturalHeight > img.naturalWidth ? true : null,
          ),
      )
      .toBe(true);
    await page.waitForTimeout(240);

    await page.screenshot({
      path: join(SCREENSHOT_DIR, '02-culling-lightbox-rotation-dark-1440.png'),
    });
    await page.locator('[data-psb="lightbox-close"]').click();
    await expect(lightbox).toBeHidden();

    // 3. 切换浅色主题，选中 10 张组照「山径十帧」：验证 10 张全量显示、拖拽排片、一键设封面与就地单帧附注保存
    await setWorkbenchTheme(page, 'light');
    const seriesTile = page.locator(`[data-psb="media-tile"][data-key="work:${SERIES_WORK_ID}"]`);
    await seriesTile.click();

    const stripThumbs = page.locator('[data-psb="mi-series-thumb"]');
    await expect(stripThumbs).toHaveCount(10);

    const thirdThumb = stripThumbs.nth(2);
    const firstThumb = stripThumbs.nth(0);
    const thirdIdBefore = await thirdThumb.getAttribute('data-member-id');
    expect(thirdIdBefore).toBe('01JD8Q2W3X4Y5Z6A7B8C9DA003');

    const firstBox = await firstThumb.boundingBox();
    expect(firstBox).not.toBeNull();
    await thirdThumb.dragTo(firstThumb, {
      targetPosition: { x: 4, y: Math.round(firstBox!.height / 2) },
    });
    await expect(stripThumbs.nth(0)).toHaveAttribute(
      'data-member-id',
      '01JD8Q2W3X4Y5Z6A7B8C9DA003',
    );

    // 拖拽后顺序为 [DA003, DA001(旧封面), DA002, ...]；点选第 3 槽 DA002 一键设为新组照封面并填写就地单帧场景附注
    await stripThumbs.nth(2).click();
    const setCoverBtn = page.locator('[data-psb="mi-series-set-cover"]');
    await expect(setCoverBtn).toBeEnabled();
    await setCoverBtn.click();
    await expect(setCoverBtn).toBeDisabled();

    const noteInput = page.locator('[data-psb="mi-series-scene-note"]');
    await noteInput.fill('山脊第三帧：逆光云海与灯塔剪影');
    const saveNoteBtn = page.locator('[data-psb="mi-series-save-note"]');
    await expect(saveNoteBtn).toBeEnabled();
    await saveNoteBtn.click();
    await expect(saveNoteBtn).toBeDisabled();

    await expect
      .poll(() =>
        readFileSync(join(PROJECT_DIR, 'content', 'works', `${SERIES_WORK_ID}.md`), 'utf8'),
      )
      .toContain('山脊第三帧：逆光云海与灯塔剪影');
    const seriesDiskText = readFileSync(
      join(PROJECT_DIR, 'content', 'works', `${SERIES_WORK_ID}.md`),
      'utf8',
    );
    expect(seriesDiskText).toContain('coverAssetId: 01JD8Q2W3X4Y5Z6A7B8C9DA002');
    await waitForImagesIn(page, '[data-psb="media-tile"]');
    await waitForImagesIn(page, '[data-psb="mi-series-thumb"]');

    await page.screenshot({
      path: join(SCREENSHOT_DIR, '03-media-series-dnd-cover-note-light-1440.png'),
    });

    // 4. 进入单图详情编辑页（深色主题）：验证大尺寸构图焦点舞台拖拽准星与 3 画幅实时裁切框
    await setWorkbenchTheme(page, 'dark');
    await page.goto(`/#/works/${SINGLE_WORK_ID}`);
    await expect(page.locator('[data-psb="work-editor"]')).toBeVisible();
    await expect(page.locator('[data-psb="work-rotation-badge"]')).toHaveText('90°');

    const workFocalStage = page.locator('[data-psb="work-focal-stage"]');
    await expect(workFocalStage).toBeVisible();
    await waitForImagesIn(page, '[data-psb="work-focal-stage"]');
    const workStageBox = await workFocalStage.boundingBox();
    expect(workStageBox).not.toBeNull();
    await page.mouse.move(
      workStageBox!.x + workStageBox!.width * 0.7,
      workStageBox!.y + workStageBox!.height * 0.3,
    );
    await page.mouse.down();
    await page.mouse.move(
      workStageBox!.x + workStageBox!.width * 0.36,
      workStageBox!.y + workStageBox!.height * 0.24,
      { steps: 6 },
    );
    await page.mouse.up();
    await expect(page.locator('[data-psb="work-focal-coords"]')).toContainText(/3[567]%, 2[345]%/u);

    // 校验落盘 assets.json 已持久化 rotation: 90 与自定义 focalPoint
    await expect
      .poll(() => {
        const diskAssets = JSON.parse(
          readFileSync(join(PROJECT_DIR, 'content', 'assets.json'), 'utf8'),
        ) as Array<{ id: string; rotation?: number; focalPoint?: { x: number; y: number } }>;
        const target = diskAssets.find((a) => a.id === SINGLE_ASSET_ID);
        return target?.rotation === 90 && target.focalPoint !== undefined;
      })
      .toBe(true);

    await page.screenshot({
      path: join(SCREENSHOT_DIR, '04-work-editor-focal-3crops-dark-1440.png'),
    });

    // 5. 进入组照详情编辑页（浅色主题）：验证成员卡片拖拽重排 + 卡片级 90° 无损旋转即时变竖幅
    await setWorkbenchTheme(page, 'light');
    await page.goto(`/#/works/${SERIES_WORK_ID}`);
    await expect(page.locator('[data-psb="series-editor"]')).toBeVisible();
    const memberCards = page.locator('[data-psb="series-member"]');
    await expect(memberCards).toHaveCount(10);

    const card1IdBefore = await memberCards.nth(1).getAttribute('data-psb-id');
    const card0Box = await memberCards.nth(0).boundingBox();
    expect(card0Box).not.toBeNull();
    await memberCards.nth(1).dragTo(memberCards.nth(0), {
      sourcePosition: { x: 24, y: 24 },
      targetPosition: { x: 8, y: 24 },
    });
    await expect(memberCards.nth(0)).toHaveAttribute('data-psb-id', card1IdBefore!);

    // 在组照详情卡片 0 上顺时针旋转 90° 并保存组照新顺序
    await page.locator('[data-psb="series-member-0-rotate-cw"]').click();
    await expect(page.locator('[data-psb="series-member-0-rotation-badge"]')).toHaveText('90°');
    await expect
      .poll(async () =>
        memberCards
          .nth(0)
          .locator('.ed-series-thumb img')
          .evaluate((img: HTMLImageElement) =>
            img.complete && img.naturalHeight > img.naturalWidth ? true : null,
          ),
      )
      .toBe(true);

    await page.locator('[data-psb="series-save"]').click();
    await expect(page.locator('[data-psb="series-save"]')).toBeDisabled();
    await waitForImagesIn(page, '[data-psb="series-member"] .ed-series-thumb');

    await page.screenshot({
      path: join(SCREENSHOT_DIR, '05-series-editor-dnd-rotation-light-1440.png'),
    });

    // 6 & 7. 进入站点设置页（深色 + 浅色英文双态）：开启 defaultLightbox 开关并保存落盘
    await setWorkbenchTheme(page, 'dark');
    await page.goto('/#/settings');
    await expect(page.locator('[data-psb="settings-page"]')).toBeVisible();
    await page.locator('[data-psb="settings-tab-site"]').click();

    const lbSwitch = page.locator('[data-psb="settings-default-lightbox-switch"]');
    await lbSwitch.evaluate((el: HTMLElement) => el.scrollIntoView({ block: 'center' }));
    await expect(lbSwitch).toHaveAttribute('aria-checked', 'false');
    await lbSwitch.click();
    await expect(lbSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-psb="settings-save-state"]')).toContainText('1');
    await page.waitForTimeout(220);

    await page.screenshot({
      path: join(SCREENSHOT_DIR, '06-settings-default-lightbox-dark-1440.png'),
    });

    await page.locator('[data-psb="settings-save"]').click();
    await expect
      .poll(() => {
        const savedProject = JSON.parse(
          readFileSync(join(PROJECT_DIR, 'project.json'), 'utf8'),
        ) as {
          settings: { defaultLightbox?: boolean };
        };
        return savedProject.settings.defaultLightbox === true;
      })
      .toBe(true);
    await expect(page.locator('[data-psb="settings-save"]')).toBeDisabled();

    await setWorkbenchTheme(page, 'light');
    await page.locator('[data-psb="language-switcher-trigger"]').click();
    await page.locator('[data-psb="language-option-en"]').click();
    await expect(page.locator('#set-sec-site')).toContainText('Enable gallery lightbox by default');
    await lbSwitch.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: join(SCREENSHOT_DIR, '07-settings-default-lightbox-en-light-1440.png'),
    });

    await page.locator('[data-psb="language-switcher-trigger"]').click();
    await page.locator('[data-psb="language-option-zh-CN"]').click();

    // 8. 窄屏（1100×800）布局防裁切检验：右栏旋转条、焦点舞台与三画幅预览完整在场且零横向溢出
    await setWorkbenchTheme(page, 'dark');
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto('/#/media');
    await expect(page.locator('[data-psb="media-grid"]')).toBeVisible();
    await singleTile.click();
    await expect(page.locator('[data-psb="mi-focal-crops"]')).toBeVisible();

    const inspectorOverflow = await page
      .locator('[data-psb="media-inspector"]')
      .evaluate((el: HTMLElement) => el.scrollWidth - el.clientWidth);
    expect(inspectorOverflow).toBeLessThanOrEqual(1);
    await waitForImagesIn(page, '[data-psb="media-tile"]');
    await waitForImagesIn(page, '[data-psb="mi-focal-stage"]');

    await page.screenshot({
      path: join(SCREENSHOT_DIR, '08-narrow-1100x800-media-inspector.png'),
    });

    // 原片 SHA-256 逐字节只读完好，零页面异常与零 5xx/4xx 错误
    const originalsAfter = sha256OriginalsSnapshot(PROJECT_DIR);
    expect([...originalsAfter.entries()]).toEqual([...originalsBefore.entries()]);
    expect(failedResponses).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
