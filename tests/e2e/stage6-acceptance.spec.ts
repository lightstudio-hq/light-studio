/**
 * Stage 6 双视口（1440×900 & 1100×800）与自托管服务端（/admin/）全链路 E2E 验收测试。
 *
 * 隔离原则：
 * - 自备独立临时目录（`os.tmpdir()` 下 `psb-s6-*`，避免 Windows worktree 长路径触发 Sharp/libvips 260 字符上限，`afterAll` 清理）；
 * - 使用 Vite 构建两套临时静态产物（`/` 与 `/admin/`）进临时目录，绝不触碰 `apps/studio/dist`；
 * - 通过 Vite SSR 加载器起独立的 `createStudioServer({ port: 0 })`（桌面模式 + 自托管模式），
 *   绝不与 `studio-smoke.spec.ts` 的 `e2e-studio` 目录或共享端口冲突。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { selectUiOption } from '../support/select-option.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STUDIO_DIR = join(REPO_ROOT, 'apps', 'studio');
const TYPICAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const BUILTIN_TEMPLATES = join(REPO_ROOT, 'tests', 'fixtures', 'legacy-test-templates');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const CUSTOM_INNER_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP099';
const COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC001';
const WORK_IDS = [
  '01JD8Q2W3X4Y5Z6A7B8C9DW001',
  '01JD8Q2W3X4Y5Z6A7B8C9DW002',
  '01JD8Q2W3X4Y5Z6A7B8C9DW003',
] as const;

const SETUP_CODE = 'S6-ACCEPT-2026';
const ADMIN_PASS = 'Stage6AdminPass!9';

const DUAL_VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1100x800', width: 1100, height: 800 },
] as const;

/** 最小合法 64×48 PNG（用于自托管 3 步断点分片上传真解码验证）。 */
function makeSolidPng(width: number, height: number): Buffer {
  // 直接复写 PNG IHDR + IDAT（zlib store）+ IEND，零依赖生成真图
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height, 0x7a);
  for (let y = 0; y < height; y += 1) {
    raw[y * rowSize] = 0; // filter none
  }
  const adler32 = (buf: Buffer): number => {
    let s1 = 1;
    let s2 = 0;
    for (let i = 0; i < buf.length; i += 1) {
      s1 = (s1 + buf[i]!) % 65521;
      s2 = (s2 + s1) % 65521;
    }
    return ((s2 << 16) | s1) >>> 0;
  };
  // zlib uncompressed stream: CMF=0x78, FLG=0x01, BFINAL=1 + LEN + NLEN + raw + ADLER32
  const len = raw.length;
  const zlibHeader = Buffer.from([
    0x78,
    0x01,
    0x01,
    len & 0xff,
    (len >>> 8) & 0xff,
    ~len & 0xff,
    (~len >>> 8) & 0xff,
  ]);
  const adler = Buffer.alloc(4);
  adler.writeUInt32BE(adler32(raw), 0);
  const idat = Buffer.concat([zlibHeader, raw, adler]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

interface StudioServerHandle {
  readonly url: string;
  readonly port: number;
  readonly token: string;
  close(): Promise<void>;
}

interface ServerRuntimeApi {
  createStudioServer(options: Record<string, unknown>): Promise<StudioServerHandle>;
  readStyleFamilyRoots(dir: string): Promise<string[]>;
  upgradeDirToV2(root: string): Promise<void>;
  readPageDocuments(root: string): Promise<
    ReadonlyArray<{
      kind: string;
      value: Record<string, unknown> & { id: string; order: number };
    }>
  >;
  writeFrontMatter(frontmatter: Record<string, unknown>, body: string): string;
  writeTextAtomic(path: string, content: string): Promise<void>;
  deriveOriginals(root: string): Promise<void>;
}

async function loadRuntimeModules(): Promise<ServerRuntimeApi> {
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
    const projectIo = await vite.ssrLoadModule('/packages/project-io/src/index.ts');
    const fixtureMod = await vite.ssrLoadModule('/tests/support/block-build-fixture.ts');
    const deriveMod = await vite.ssrLoadModule('/tests/visual/prepare-site.entry.ts');
    return {
      createStudioServer: serverIdx['createStudioServer'] as ServerRuntimeApi['createStudioServer'],
      readStyleFamilyRoots: rootsMod[
        'readStyleFamilyRoots'
      ] as ServerRuntimeApi['readStyleFamilyRoots'],
      upgradeDirToV2: fixtureMod['upgradeDirToV2'] as ServerRuntimeApi['upgradeDirToV2'],
      readPageDocuments: projectIo['readPageDocuments'] as ServerRuntimeApi['readPageDocuments'],
      writeFrontMatter: projectIo['writeFrontMatter'] as ServerRuntimeApi['writeFrontMatter'],
      writeTextAtomic: projectIo['writeTextAtomic'] as ServerRuntimeApi['writeTextAtomic'],
      deriveOriginals: deriveMod['deriveOriginals'] as ServerRuntimeApi['deriveOriginals'],
    };
  } finally {
    await vite.close();
  }
}

function buildStudioUi(outDir: string, basePrefix: string): void {
  const requireStudio = createRequire(join(STUDIO_DIR, 'package.json'));
  const vitePkg = requireStudio.resolve('vite/package.json');
  const viteBin = join(dirname(vitePkg), 'bin', 'vite.js');
  execFileSync(process.execPath, [viteBin, 'build', '--outDir', outDir], {
    cwd: STUDIO_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PSB_UI_BASE: basePrefix,
    },
    stdio: 'pipe',
  });
}

function initGitRepo(root: string): void {
  const identity = ['-c', 'user.name=e2e-stage6', '-c', 'user.email=stage6@example.invalid'];
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'add', '-A'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'commit', '-q', '-m', 'stage6-fixture'], {
    cwd: root,
    stdio: 'ignore',
  });
}

async function prepareMigratedV2Project(
  runtime: ServerRuntimeApi,
  targetDir: string,
  options: { readonly withInnerAndBrokenOrder?: boolean },
): Promise<void> {
  await cp(TYPICAL_FIXTURE, targetDir, { recursive: true });
  await runtime.upgradeDirToV2(targetDir);
  await runtime.deriveOriginals(targetDir);

  const swissFamily = JSON.parse(
    await readFile(join(STYLE_FAMILIES_DIR, 'swiss-editorial', 'family.json'), 'utf8'),
  ) as { id: string; version: string; digest: string };
  const project = JSON.parse(await readFile(join(targetDir, 'project.json'), 'utf8')) as {
    schemaVersion: number;
    site: Record<string, unknown>;
    addresses: Record<string, Record<string, string>>;
    navigation: Array<{ pageId: string; label: Record<string, string>; order: number }>;
  };
  project.site['styleFamily'] = {
    id: swissFamily.id,
    version: swissFamily.version,
    digest: swissFamily.digest,
  };

  if (options.withInnerAndBrokenOrder) {
    project.addresses['zh-CN']![CUSTOM_INNER_PAGE_ID] = 'inner-exhibit';
    project.addresses['en']![CUSTOM_INNER_PAGE_ID] = 'inner-exhibit';
  }
  await runtime.writeTextAtomic(
    join(targetDir, 'project.json'),
    `${JSON.stringify(project, null, 2)}\n`,
  );

  const docs = await runtime.readPageDocuments(targetDir);
  const homeDoc = docs.find((entry) => entry.value.id === HOME_PAGE_ID);
  if (homeDoc === undefined) {
    throw new Error('找不到首页文档');
  }

  // 清空其余页的旧映射块（保留干净的 v2 layout），并给首页装入 swiss-editorial/accordion-panels
  for (const doc of docs) {
    const isHome = doc.value.id === HOME_PAGE_ID;
    const nextOrder =
      options.withInnerAndBrokenOrder && isHome
        ? 10 // 故意设为 10，验证首页仍置顶、其余按 order 严格升序
        : doc.value.order;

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
              works: options.withInnerAndBrokenOrder
                ? {
                    type: 'collection',
                    collectionId: COLLECTION_ID,
                    includeDescendants: true,
                    selection: 'all',
                  }
                : {
                    type: 'works',
                    workIds: [...WORK_IDS],
                  },
            },
            ...(options.withInnerAndBrokenOrder
              ? {
                  clickAction: 'link',
                  blockLink: { type: 'page', pageId: CUSTOM_INNER_PAGE_ID },
                }
              : {}),
          },
        ]
      : [];

    const nextPage = {
      ...doc.value,
      order: nextOrder,
      layout: {
        mode: 'blocks',
        blocks,
        chrome: { navigation: 'auto', footer: 'auto' },
      },
    };
    await runtime.writeTextAtomic(
      join(targetDir, 'content', 'pages', `${doc.value.id}.md`),
      runtime.writeFrontMatter(nextPage, ''),
    );
  }

  if (options.withInnerAndBrokenOrder) {
    const innerPage = {
      id: CUSTOM_INNER_PAGE_ID,
      kind: 'custom',
      parentId: null,
      title: '隐藏特展内页',
      intro: { 'zh-CN': '通过首页板块点击进入的独立内页' },
      inNavigation: false,
      order: 2, // 介于 展列(1) 与 关于(2) / 详情预设(3) 之间
      withdrawn: false,
      layout: {
        mode: 'blocks',
        blocks: [],
        chrome: { navigation: 'auto', footer: 'auto' },
      },
    };
    await runtime.writeTextAtomic(
      join(targetDir, 'content', 'pages', `${CUSTOM_INNER_PAGE_ID}.md`),
      runtime.writeFrontMatter(innerPage, ''),
    );
  }

  await writeFile(
    join(targetDir, '.gitignore'),
    '.studio/\n.lock\n.preview/\nchecks/\ndist/\nexports/\n',
    'utf8',
  );
  initGitRepo(targetDir);
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `存在横向滚动条: scrollWidth=${overflow.scrollWidth}, innerWidth=${overflow.innerWidth}`,
  ).toBeLessThanOrEqual(overflow.innerWidth);
}

let tempRoot = '';
let desktopUiDir = '';
let serverUiDir = '';
let desktopProjectDir = '';
let serverProjectDir = '';
let webRootDir = '';
let runtimeApi: ServerRuntimeApi;
let styleFamilyRoots: string[] = [];
let desktopServer: StudioServerHandle;

test.beforeAll(async () => {
  tempRoot = mkdtempSync(join(tmpdir(), 'psb-s6-'));

  desktopUiDir = join(tempRoot, 'ui-desktop');
  serverUiDir = join(tempRoot, 'ui-server-admin');
  desktopProjectDir = join(tempRoot, 'project-desktop');
  serverProjectDir = join(tempRoot, 'project-server');
  webRootDir = join(tempRoot, 'web-root');
  await mkdir(webRootDir, { recursive: true });

  buildStudioUi(desktopUiDir, '/');
  buildStudioUi(serverUiDir, '/admin/');

  runtimeApi = await loadRuntimeModules();
  styleFamilyRoots = await runtimeApi.readStyleFamilyRoots(STYLE_FAMILIES_DIR);

  await prepareMigratedV2Project(runtimeApi, desktopProjectDir, {
    withInnerAndBrokenOrder: true,
  });
  await prepareMigratedV2Project(runtimeApi, serverProjectDir, {
    withInnerAndBrokenOrder: false,
  });

  desktopServer = await runtimeApi.createStudioServer({
    root: desktopProjectDir,
    appVersion: '0.0.0-stage6-accept',
    runtimeMode: 'desktop',
    authMode: 'desktop-token',
    uiDir: desktopUiDir,
    uiBasePrefix: '/',
    builtinTemplatesDir: BUILTIN_TEMPLATES,
    productionStyleFamilyRoots: styleFamilyRoots,
    backgroundDerivation: false,
    port: 0,
  });

  const openRes = await fetch(`${desktopServer.url}/api/open`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-psb-token': desktopServer.token,
    },
    body: JSON.stringify({ root: desktopProjectDir }),
  });
  const openJson = (await openRes.json()) as { ok: boolean };
  if (!openJson.ok) {
    throw new Error(`桌面测试服务打开项目失败：${JSON.stringify(openJson)}`);
  }
});

test.afterAll(async () => {
  if (desktopServer !== undefined) {
    await desktopServer.close();
  }
  if (tempRoot !== '') {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  }
});

test.describe('Stage 6 桌面工作台双视口验收（1440×900 & 1100×800）', () => {
  test.describe.configure({ mode: 'serial' });

  test('全站 9 页在 1440×900 与 1100×800 下零横向滚动条、标题与按钮不裁切', async ({ page }) => {
    await page.addInitScript((token: string) => {
      window.sessionStorage.setItem('psb.studio.token', token);
    }, desktopServer.token);

    const routes: ReadonlyArray<{
      readonly hash: string;
      readonly selector: string;
      readonly isEditor?: boolean;
      readonly editorHeaderSelector?: string;
      readonly backButtonSelector?: string;
    }> = [
      { hash: '#/', selector: '[data-psb="overview-page"]' },
      {
        hash: '#/import',
        selector: '[data-psb="import-dropzone"], [data-psb="server-upload-page"], h1',
      },
      { hash: '#/library', selector: '[data-psb="media-page"]' },
      { hash: '#/works', selector: '[data-psb="media-page"]' },
      { hash: '#/collections', selector: 'h1' },
      {
        hash: '#/pages',
        selector: '[data-psb="block-editor"]',
        isEditor: true,
        editorHeaderSelector: '[data-psb="builder-page-switcher"]',
        backButtonSelector: '[data-psb="editor-back"]',
      },
      {
        hash: '#/navigation',
        selector: '[data-psb="flow-whiteboard"]',
        isEditor: true,
        editorHeaderSelector: '[data-psb="board-mode-tabs"]',
        backButtonSelector: '[data-psb="board-exit-editor"]',
      },
      { hash: '#/settings', selector: '[data-psb="settings-page"]' },
      { hash: '#/preview', selector: '[data-psb="preview-page"]' },
    ];

    for (const vp of DUAL_VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${desktopServer.url}/`);
      await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible();

      for (const route of routes) {
        await page.goto(`${desktopServer.url}/${route.hash}`);
        const routeView = page.locator(route.selector).first();
        await expect(routeView).toBeVisible();
        await assertNoHorizontalOverflow(page);

        if (route.isEditor === true) {
          // 编辑器模式会隐藏左侧主侧栏，主工作区占满全宽，标题与返回入口位于顶栏
          await expect(page.getByRole('list', { name: '工作台导航' })).toBeHidden();
          await expect(page.locator('[data-psb="topbar"]')).toBeVisible();

          const workspaceBox = await routeView.boundingBox();
          expect(workspaceBox).not.toBeNull();
          expect(workspaceBox!.x).toBeLessThanOrEqual(10);
          expect(workspaceBox!.width).toBeGreaterThanOrEqual(vp.width - 20);

          const editorHeader = page.locator(route.editorHeaderSelector!).first();
          await expect(editorHeader).toBeVisible();
          if (route.hash === '#/pages') {
            await expect(editorHeader).toContainText('首页');
          }
          const headerBox = await editorHeader.boundingBox();
          expect(headerBox).not.toBeNull();
          expect(headerBox!.width).toBeGreaterThan(0);
          expect(headerBox!.height).toBeGreaterThan(0);
          expect(headerBox!.x + headerBox!.width).toBeLessThanOrEqual(vp.width + 1);

          const backBtn = page.locator(route.backButtonSelector!).first();
          await expect(backBtn).toBeVisible();
          const backBox = await backBtn.boundingBox();
          expect(backBox).not.toBeNull();
          expect(backBox!.width).toBeGreaterThan(0);
          expect(backBox!.x + backBox!.width).toBeLessThanOrEqual(vp.width + 1);

          if (route.hash === '#/pages') {
            // 验证从编辑器顶栏返回工作室可恢复主侧栏
            await backBtn.click();
            await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible();
          }
          continue;
        }

        await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible();
        const heading = page.locator('main h1, [data-psb="media-host-tabs"]').first();
        await expect(heading).toBeVisible();
        const box = await heading.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThan(0);
        expect(box!.height).toBeGreaterThan(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
      }
    }
  });

  test('Pages（编辑左栏页面树 + 动线白板）：首页置顶与 order 升序、1+2 层级、独立内页入度标记与 SVG 连线图', async ({
    page,
  }) => {
    await page.addInitScript((token: string) => {
      window.sessionStorage.setItem('psb.studio.token', token);
    }, desktopServer.token);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${desktopServer.url}/#/pages`);
    await expect(page.locator('[data-psb="block-editor"]')).toBeVisible();

    // 切到左栏「页面」页签：验证 1+2 层级、首页（order=10）置顶与其余导航页按 order 升序
    await page.locator('[data-psb="editor-left-tab-pages"]').click();
    const pagesPane = page.locator('[data-psb="editor-left-pages"]');
    await expect(pagesPane).toBeVisible();

    const treeSections = pagesPane.locator('.ed-tree-sec');
    await expect(treeSections).toHaveCount(2);

    const navSection = treeSections.nth(0);
    await expect(navSection).toContainText('顶部导航');
    const navTitles = await navSection
      .locator('.ed-tree-row .ed-tree-name')
      .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''));
    // 首页在夹具中 order=10 仍置顶；其余导航页按 order 升序（展列 order=1，关于 order=2）
    expect(navTitles).toEqual(['首页', '展列', '关于']);
    await expect(
      navSection.locator('.ed-tree-row').first().locator('.ed-tree-badge.is-home'),
    ).toContainText('首页');

    const innerSection = treeSections.nth(1);
    await expect(innerSection).toContainText('独立内页');
    await expect(innerSection).toContainText('隐藏特展内页');
    await expect(pagesPane.locator('.ed-detail-style-btn')).toContainText('作品详情样式');
    await expect(pagesPane.locator('.ed-detail-style-btn')).toContainText('详情预设');

    // 切换「动线白板」验证 4 张页面卡、独立内页入度标记与 SVG 连线图
    await page.locator('[data-psb="editor-mode-board"]').click();
    const board = page.locator('[data-psb="flow-whiteboard"]');
    await expect(board).toBeVisible();
    await expect(board.locator('[data-psb="board-card"]')).toHaveCount(4);

    // 隐藏特展内页虽不在顶栏导航，但首页板块连向它，入度为 1 且非孤岛
    const innerCard = board.locator(
      `[data-psb="board-card"][data-board-card-id="${CUSTOM_INNER_PAGE_ID}"]`,
    );
    await expect(innerCard).toBeVisible();
    await expect(innerCard).toContainText('隐藏特展内页');
    await expect(innerCard.locator('.board-foot-flow')).toContainText('进 1 · 出 0');
    await expect(board.locator('[data-psb="board-orphan-summary"]')).toHaveCount(0);

    const svg = board.locator('svg.psb-board-svg');
    await expect(svg).toBeVisible();
    // 顶部导航虚线 + 首页到隐藏特展内页的工具蓝实线箭头
    expect(await svg.locator('path').count()).toBeGreaterThanOrEqual(4);
    await expect(svg.locator('path[stroke="var(--psb-accent)"]')).toHaveCount(1);
    await assertNoHorizontalOverflow(page);

    // 1100×800 下白板仍不产生页面级横向溢出
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(board).toBeVisible();
    await assertNoHorizontalOverflow(page);
  });

  test('BlockEditorView + BlockInspector：顶栏模式与设备切换、可折叠侧栏、窄屏抽屉、collection→works 快照、32 套章头 SVG、surface 与 clickAction', async ({
    page,
  }) => {
    await page.addInitScript((token: string) => {
      window.sessionStorage.setItem('psb.studio.token', token);
    }, desktopServer.token);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${desktopServer.url}/#/pages/${HOME_PAGE_ID}`);
    await expect(page.locator('[data-psb="block-editor"]')).toBeVisible();

    // 1) 顶栏模式、画布设备宽度与实时预览切换
    const modeTabs = page.locator('.ed-mode-tabs');
    await expect(modeTabs).toBeVisible();
    await expect(modeTabs.locator('[data-psb="editor-mode-edit"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(modeTabs.locator('[data-psb="editor-mode-board"]')).toHaveAttribute(
      'aria-selected',
      'false',
    );

    const mockup = page.locator('[data-psb="device-mockup"]');
    await expect(mockup).toHaveAttribute('data-device', 'desktop');
    await expect(mockup).toHaveAttribute('data-preview', 'false');
    await expect(page.locator('[data-psb="device-toggle-desktop"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.locator('[data-psb="device-toggle-tablet"]').click();
    await expect(page.locator('[data-psb="device-toggle-tablet"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(mockup).toHaveAttribute('data-device', 'tablet');

    await page.locator('[data-psb="device-toggle-mobile"]').click();
    await expect(page.locator('[data-psb="device-toggle-mobile"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(mockup).toHaveAttribute('data-device', 'mobile');

    await page.locator('[data-psb="device-toggle-desktop"]').click();
    await expect(mockup).toHaveAttribute('data-device', 'desktop');

    const previewToggle = page.locator('[data-psb="editor-preview-toggle"]');
    await previewToggle.click();
    await expect(previewToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(mockup).toHaveAttribute('data-preview', 'true');
    await expect(page.locator('[data-psb="preview-route-bar"]')).toBeVisible();
    await expect(page.locator('[data-psb="builder-left-panel"]')).toBeHidden();
    await previewToggle.click();
    await expect(previewToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(mockup).toHaveAttribute('data-preview', 'false');
    await expect(page.locator('[data-psb="preview-route-bar"]')).toBeHidden();

    // 2) 四页签左栏与可折叠开关
    const leftTabs = page.locator('[data-psb="editor-left-tabs"]');
    await expect(leftTabs).toBeVisible();
    await expect(leftTabs.locator('[role="tab"]')).toHaveCount(4);
    const leftPanel = page.locator('[data-psb="builder-left-panel"]');
    const leftBox = await leftPanel.boundingBox();
    expect(leftBox).not.toBeNull();
    expect(leftBox!.width).toBeGreaterThanOrEqual(200);

    await page.locator('[data-psb="editor-toggle-left"]').click();
    await expect(page.locator('#view-editor')).toHaveAttribute('data-left-collapsed', 'true');
    await expect(leftPanel).toBeHidden();
    await page.locator('[data-psb="editor-toggle-left"]').click();
    await expect(page.locator('#view-editor')).toHaveAttribute('data-left-collapsed', 'false');
    await expect(leftPanel).toBeVisible();

    // 3) 切到顺序页签选中板块 → 右栏切至「板块」页签 → 验证 Stage 4 collection -> works 快照保留
    await page.locator('[data-psb="editor-left-tab-outline"]').click();
    await page.locator('[data-psb="editor-left-outline"] .outline-row').first().click();
    await expect(page.locator('[data-psb="editor-right-tab-block"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const inspector = page.locator('[data-psb="builder-inspector"]');
    await expect(inspector).toBeVisible();
    await selectUiOption(
      page,
      inspector
        .getByRole('group', { name: /^展示作品/u })
        .getByRole('combobox', { name: '来源', exact: true }),
      'works',
    );
    const retainedItems = inspector.locator('[data-psb="selected-list-works"] > li');
    await expect(retainedItems.first()).toBeVisible();
    expect(await retainedItems.count()).toBeGreaterThan(0);

    // 4) 章头与外观：32 套章头 SVG 选单、surface 与 clickAction
    await inspector.getByTestId('inspector-tab-appearance').click();
    await inspector.locator('[data-psb="header-preset-open"]').click();
    const presetDialog = page.locator('[data-psb="header-preset-dialog"]');
    await expect(presetDialog).toBeVisible();
    const presetCards = presetDialog.locator('[data-psb^="header-preset-option-"]');
    await expect(presetCards).toHaveCount(32);
    expect(await presetCards.first().locator('svg').count()).toBe(1);
    await presetDialog
      .locator('[data-psb="header-preset-option-lockup-kunsthalle-poster"]')
      .click();
    await expect(presetDialog).toHaveCount(0);
    await expect(inspector.locator('[data-psb="header-preset-picker"]')).toContainText(
      '美术馆海报',
    );

    // surface: 改底色基调出现「本块覆写」
    await inspector.locator('[data-psb="surface-tone"]').click();
    await page
      .locator(
        '[data-psb="surface-tone-popup"] [data-psb="surface-tone-option"][data-value="darkroom"]',
      )
      .click();
    await expect(inspector.locator('[data-psb="block-surface-section"]')).toContainText('已自定义');

    // clickAction: 切换与目标选择可见
    await expect(inspector.locator('[data-psb="block-link-target"]')).toBeVisible();
    await inspector.locator('[data-psb="block-click-action"]').click();
    await page
      .locator(
        '[data-psb="block-click-action-popup"] [data-psb="block-click-action-option"][data-value="lightbox"]',
      )
      .click();
    await expect(inspector.locator('[data-psb="block-link-target"]')).toHaveCount(0);

    // 5) 1100×800 窄屏抽屉验证
    await page.setViewportSize({ width: 1100, height: 800 });
    const toggleLeftBtn = page.locator('[data-psb="editor-toggle-left"]');
    const toggleRightBtn = page.locator('[data-psb="editor-toggle-right"]');
    const rightDrawer = page.locator('[data-psb="builder-inspector"]');
    await expect(toggleLeftBtn).toBeVisible();
    await expect(toggleRightBtn).toBeVisible();
    await expect(leftPanel).toHaveAttribute('data-open', 'false');
    await expect(leftPanel).toBeHidden();
    await expect(rightDrawer).toHaveAttribute('data-open', 'false');
    await expect(rightDrawer).toBeHidden();
    await assertNoHorizontalOverflow(page);

    await toggleLeftBtn.click();
    await expect(leftPanel).toHaveAttribute('data-open', 'true');
    await expect(leftPanel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(leftPanel).toHaveAttribute('data-open', 'false');
    await expect(leftPanel).toBeHidden();

    await toggleRightBtn.click();
    await expect(rightDrawer).toHaveAttribute('data-open', 'true');
    await expect(rightDrawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(rightDrawer).toHaveAttribute('data-open', 'false');
    await expect(rightDrawer).toBeHidden();
  });

  test('MediaHostPage：1440×900 与 1100×800 灯箱 100% 遮罩隔离验证 + 一键补扫相机参数', async ({
    page,
  }) => {
    await page.addInitScript((token: string) => {
      window.sessionStorage.setItem('psb.studio.token', token);
    }, desktopServer.token);

    await page.goto(`${desktopServer.url}/#/media`);
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
    await expect(page.locator('[data-psb="media-tab-all"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // 勾选卡片，让底部悬浮批量操作条出现，一起验证原生模态灯箱绝对覆盖
    const firstCard = page.locator('[data-psb="media-tile"]').first();
    await expect(firstCard).toBeVisible();
    await firstCard.hover();
    await firstCard.locator('[data-psb="media-tile-check"]').click();
    await expect(page.locator('[data-psb="media-batch-dock"]')).toBeVisible();

    for (const vp of DUAL_VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await firstCard.click();
      await page.locator('[data-psb="media-open-lightbox"]').click();
      const lightbox = page.locator('dialog.lightbox-dialog[data-psb="media-lightbox"]');
      await expect(lightbox).toBeVisible();

      // 采样多个视口坐标，确认不存在卡片勾选框、批量条或页头穿透到灯箱上方
      const leakTargets = await page.evaluate(() => {
        const points: Array<[number, number]> = [
          [Math.round(window.innerWidth * 0.5), Math.round(window.innerHeight * 0.5)],
          [Math.round(window.innerWidth * 0.25), 90],
          [Math.round(window.innerWidth * 0.5), window.innerHeight - 36],
          [Math.round(window.innerWidth * 0.8), Math.round(window.innerHeight * 0.35)],
          [16, 16],
        ];
        const leaks: string[] = [];
        for (const [x, y] of points) {
          const hit = document.elementFromPoint(x, y);
          const insideOverlay = hit?.closest('[data-psb="media-lightbox"]') !== null;
          if (!insideOverlay) {
            leaks.push(`(${x},${y}) -> ${hit?.tagName ?? 'null'}.${hit?.className ?? ''}`);
          }
        }
        return leaks;
      });
      expect(leakTargets, `灯箱遮罩穿透: ${leakTargets.join('; ')}`).toEqual([]);

      await page.keyboard.press('Escape');
      await expect(lightbox).toBeHidden();
    }

    await page
      .locator('[data-psb="media-batch-dock"]')
      .getByRole('button', { name: '取消选择' })
      .click();
    await expect(page.locator('[data-psb="media-batch-dock"]')).toHaveCount(0);
    await page.locator('[data-psb="library-rescan-exif"]').click();
    const feedback = page.locator('.media-notice-banner[role="status"]');
    await expect(feedback).toBeVisible({ timeout: 30_000 });
    await expect(feedback).toContainText('已扫描');
  });

  test('SettingsPage：五维全站外观编辑器保存 + AI 协作指令自动折行无横向滚动条', async ({
    page,
  }) => {
    await page.addInitScript((token: string) => {
      window.sessionStorage.setItem('psb.studio.token', token);
      // 注入桌面 AI 指令桥接测试超长无空格令牌折行表现（提供 getSession 以兼容 bootstrap.tsx）
      (window as unknown as { psbDesktop?: Record<string, unknown> }).psbDesktop = {
        getSession: () => ({ root: '', apiPort: 0, token, uiUrl: '' }),
        getAiInstructions: () =>
          Promise.resolve(`PSB_AI_TOKEN_${'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.repeat(6)}`),
        checkUpdate: () => Promise.resolve({ ok: true, updateAvailable: false }),
        openUpdatePage: () => Promise.resolve(true),
        revealInFolder: () => Promise.resolve(true),
        notifyBuildDone: () => Promise.resolve(false),
      };
    }, desktopServer.token);

    for (const vp of DUAL_VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${desktopServer.url}/#/settings`);
      const panel = page.locator('[data-psb="site-theme-panel"]');
      await expect(panel).toBeVisible();
      await expect(panel.locator('[data-psb^="site-theme-palette-"]')).toHaveCount(4);
      await expect(panel.locator('[data-psb^="site-theme-font-"]')).toHaveCount(3);
      await expect(panel.locator('[data-psb="site-theme-radius"]')).toBeVisible();
      await expect(panel.locator('[data-psb^="site-theme-button-"]')).toHaveCount(40);
      await expect(panel.locator('[data-psb="site-theme-scale"]')).toBeVisible();

      await expect(page.locator('[data-psb="settings-ai-section"]')).toBeVisible();
      await expect(page.locator('[data-psb="settings-ai-redirect"]')).toHaveAttribute(
        'href',
        '#/ai',
      );
      await assertNoHorizontalOverflow(page);
    }

    await page.locator('[data-psb="site-theme-palette-paper"]').click();
    await page.locator('[data-psb="settings-theme-save"]').click();
    await expect(page.getByText('全站外观已保存。', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
  });

  test('PreviewPage：1100×800 下发布面板自然降列到预览台下方，不挤压预览区宽度', async ({
    page,
  }) => {
    await page.addInitScript((token: string) => {
      window.sessionStorage.setItem('psb.studio.token', token);
    }, desktopServer.token);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${desktopServer.url}/#/preview`);
    await expect(page.locator('[data-psb="preview-page"]')).toBeVisible();

    // 1440×900 下保持左右并排（预览区 flex: 1 / 发布栏固定宽）
    const stage = page.locator('.publish-preview-pane');
    const publish = page.locator('.publish-rail');
    await expect(stage).toBeVisible();
    await expect(publish).toBeVisible();

    await expect
      .poll(async () => {
        const s = await stage.boundingBox();
        const p = await publish.boundingBox();
        return s !== null && p !== null && p.x > s.x + s.width - 4;
      })
      .toBe(true);

    await page.setViewportSize({ width: 1100, height: 800 });
    await assertNoHorizontalOverflow(page);
    const narrowStageBox = await stage.boundingBox();
    const narrowPublishBox = await publish.boundingBox();
    expect(narrowStageBox).not.toBeNull();
    expect(narrowPublishBox).not.toBeNull();
    // 发布面板跌到预览台下方，预览台宽度不被挤窄
    expect(narrowPublishBox!.y).toBeGreaterThanOrEqual(
      narrowStageBox!.y + narrowStageBox!.height - 4,
    );
    expect(narrowStageBox!.width).toBeGreaterThanOrEqual(750);
  });
});

test.describe('Stage 6 自托管服务端全链路验收（/admin/ + server-session）', () => {
  test.describe.configure({ mode: 'serial' });

  test('未登录不发 /api/open 与 /api/state → 首次设密 → 登出 → 5 次错密触发 429 倒计时', async ({
    page,
  }) => {
    const server1 = await runtimeApi.createStudioServer({
      root: serverProjectDir,
      appVersion: '0.0.0-stage6-server',
      runtimeMode: 'server',
      authMode: 'server-session',
      uiDir: serverUiDir,
      uiBasePrefix: '/admin/',
      webRoot: webRootDir,
      setupCode: SETUP_CODE,
      authFailDelaysMs: [],
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      productionStyleFamilyRoots: styleFamilyRoots,
      backgroundDerivation: false,
      port: 0,
    });

    try {
      const blockedCalls: string[] = [];
      page.on('request', (req) => {
        const path = new URL(req.url()).pathname;
        if (path === '/api/open' || path === '/api/state') {
          blockedCalls.push(path);
        }
      });

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${server1.url}/admin/`);
      await expect(page.locator('[data-psb="auth-setup-gate"]')).toBeVisible();
      await page.waitForTimeout(300);
      expect(blockedCalls).toEqual([]);

      // 完成首次初始化设密
      await page.locator('[data-psb="auth-setup-code"]').fill(SETUP_CODE);
      await page.locator('[data-psb="auth-setup-password"]').fill(ADMIN_PASS);
      await page.locator('[data-psb="auth-setup-confirm"]').fill(ADMIN_PASS);
      await page.locator('[data-psb="auth-setup-submit"]').click();

      await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('[data-psb="topbar-site-label"]')).toBeVisible();
      await expect(page.locator('[data-psb="topbar-logout"]')).toBeVisible();

      // 登出回登录门
      await page.locator('[data-psb="topbar-logout"]').click();
      await expect(page.locator('[data-psb="auth-login-gate"]')).toBeVisible();

      // 连续 5 次错密触发 429 锁定倒计时
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await page.locator('[data-psb="auth-login-password"]').fill(`WrongPassword#${attempt}`);
        const resPromise = page.waitForResponse(
          (res) => new URL(res.url()).pathname === '/api/auth/login',
        );
        await page.locator('[data-psb="auth-login-submit"]').click();
        const res = await resPromise;
        if (attempt < 4) {
          expect(res.status()).toBe(401);
        } else {
          expect(res.status()).toBe(429);
        }
      }

      const lockedAlert = page.locator('[data-psb="auth-locked-alert"]');
      await expect(lockedAlert).toBeVisible();
      const firstText = (await lockedAlert.textContent()) ?? '';
      const firstMatch = /(\d+)/u.exec(firstText);
      expect(firstMatch).not.toBeNull();
      const firstSec = Number(firstMatch![1]);
      await page.waitForTimeout(1_400);
      const secondText = (await lockedAlert.textContent()) ?? '';
      const secondMatch = /(\d+)/u.exec(secondText);
      expect(secondMatch).not.toBeNull();
      expect(Number(secondMatch![1])).toBeLessThan(firstSec);
    } finally {
      await server1.close();
    }
  });

  test('正常登录 → 桌面控件裁剪 → 3 步断点分片上传入库 → 发布与线上回切 → 整站归档下载', async ({
    page,
  }) => {
    const server2 = await runtimeApi.createStudioServer({
      root: serverProjectDir,
      appVersion: '0.0.0-stage6-server',
      runtimeMode: 'server',
      authMode: 'server-session',
      uiDir: serverUiDir,
      uiBasePrefix: '/admin/',
      webRoot: webRootDir,
      authFailDelaysMs: [],
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      productionStyleFamilyRoots: styleFamilyRoots,
      backgroundDerivation: false,
      port: 0,
    });

    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${server2.url}/admin/`);
      await expect(page.locator('[data-psb="auth-login-gate"]')).toBeVisible();

      await page.locator('[data-psb="auth-login-password"]').fill(ADMIN_PASS);
      await page.locator('[data-psb="auth-login-submit"]').click();
      await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible({
        timeout: 30_000,
      });

      // 1) 桌面端专属控件裁剪核查
      await expect(page.locator('[data-psb="topbar-open-site"]')).toHaveCount(0);
      await expect(page.locator('[data-psb="topbar-new-site"]')).toHaveCount(0);
      await expect(page.locator('[data-psb="topbar-reveal-site"]')).toHaveCount(0);

      await page.goto(`${server2.url}/admin/#/settings`);
      await expect(page.locator('[data-psb="settings-backup-btn"]')).toBeVisible();
      await expect(page.locator('[data-testid^="settings-update-"]')).toHaveCount(0);
      await expect(page.locator('[data-psb="settings-ai-section"]')).toHaveCount(0);

      await page.goto(`${server2.url}/admin/#/preview`);
      await expect(page.locator('[data-psb="preview-page"]')).toBeVisible();
      await expect(page.locator('[data-psb="export-reveal"]')).toHaveCount(0);

      // 2) 3 步断点分片上传
      await page.goto(`${server2.url}/admin/#/import`);
      await expect(page.locator('[data-psb="upload-dropzone"]')).toBeVisible();
      await expect(page.locator('[data-psb="import-pick-directory"]')).toHaveCount(0);

      const uploadHits: string[] = [];
      page.on('response', (res) => {
        const path = new URL(res.url()).pathname;
        if (path.startsWith('/api/upload/')) {
          uploadHits.push(`${res.status()}:${path}`);
        }
      });

      const pngBytes = makeSolidPng(64, 48);
      await page.locator('[data-psb="upload-file-input"]').setInputFiles({
        name: 'stage6-upload-verify.png',
        mimeType: 'image/png',
        buffer: pngBytes,
      });
      await page.locator('[data-psb="upload-start"]').click();
      await expect(page.locator('[data-psb="upload-queue-row"][data-status="done"]')).toHaveCount(
        1,
        { timeout: 30_000 },
      );
      expect(uploadHits.some((h) => h.startsWith('200:/api/upload/init'))).toBe(true);
      expect(uploadHits.some((h) => /200:\/api\/upload\/[^/]+\/chunk\/0/.test(h))).toBe(true);
      expect(uploadHits.some((h) => /200:\/api\/upload\/[^/]+\/commit/.test(h))).toBe(true);

      // 验证未展出原图切页中已出现新上传的照片（0 → 1）
      await page.goto(`${server2.url}/admin/#/library`);
      await expect(page.locator('[data-psb="media-page"]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-psb="media-tab-raw"]')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const unusedCards = page.locator('[data-psb="media-tile"]');
      await expect(unusedCards).toHaveCount(1, { timeout: 30_000 });
      await page.locator('[data-psb="media-search"]').fill('stage6-upload-verify');
      await expect(unusedCards.first()).toContainText('stage6-upload-verify');
      await expect(unusedCards.first()).toContainText('仅原片');

      // 3) 两次发布 + 回切前即见近 K=3 历史版本列表 + 线上版本一键回切（/api/publish/rollback）
      await page.goto(`${server2.url}/admin/#/preview`);
      await expect(page.getByTestId('publish-button')).toBeEnabled({ timeout: 60_000 });

      const runPublishOnce = async (previousPublishId?: string): Promise<string> => {
        await page.getByTestId('publish-button').click();
        const confirmDialog = page.locator('[data-psb="confirm-dialog"]');
        await expect(confirmDialog).toBeVisible();
        await confirmDialog.locator('[data-psb="confirm-dialog-confirm"]').click();
        const success = page.getByTestId('publish-success');
        await expect(success).toBeVisible({ timeout: 120_000 });
        const idCell = success.locator('dd code').first();
        await expect(idCell).toBeVisible({ timeout: 30_000 });
        if (previousPublishId !== undefined) {
          await expect(idCell).not.toHaveText(previousPublishId, { timeout: 30_000 });
        }
        return ((await idCell.textContent()) ?? '').trim();
      };

      const publishId1 = await runPublishOnce();
      expect(publishId1.length).toBeGreaterThan(0);
      // 等 1.1s 保证两次 publishId 时间戳不同
      await page.waitForTimeout(1_100);
      const publishId2 = await runPublishOnce(publishId1);
      expect(publishId2.length).toBeGreaterThan(0);

      // U5 新增：未执行回切前即展示保留的历史版本列表（含 publishId1 与 publishId2）
      await expect(page.locator('[data-psb="publish-retained-releases"]')).toBeVisible({
        timeout: 30_000,
      });
      const releaseList = page.locator('.psb-rollback-releases');
      await expect(releaseList).toContainText(publishId1);
      await expect(releaseList).toContainText(publishId2);

      const rollbackResPromise = page.waitForResponse(
        (res) => new URL(res.url()).pathname === '/api/publish/rollback',
      );
      await page.locator('[data-psb="publish-rollback-btn"]').click();
      const rollbackConfirm = page.locator('[data-psb="confirm-dialog"]');
      await expect(rollbackConfirm).toBeVisible();
      await rollbackConfirm.locator('[data-psb="confirm-dialog-confirm"]').click();
      const rollbackRes = await rollbackResPromise;
      expect(rollbackRes.status()).toBe(200);
      await expect(page.locator('[data-psb="publish-rollback-result"]')).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('[data-psb="publish-rollback-result"]')).toContainText(publishId1);

      // 4) 完整项目备份归档下载（.tar.gz）
      await page.goto(`${server2.url}/admin/#/settings`);
      const downloadPromise = page.waitForEvent('download');
      await page.locator('[data-psb="settings-backup-btn"]').click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/\.tar\.gz$/u);
      const downloadedPath = await download.path();
      if (downloadedPath === null) {
        throw new Error('Expected download.path() to be non-null');
      }
      expect(existsSync(downloadedPath)).toBe(true);
      const archiveBytes = await readFile(downloadedPath);
      expect(archiveBytes.length).toBeGreaterThan(100);
      expect(archiveBytes[0]).toBe(0x1f);
      expect(archiveBytes[1]).toBe(0x8b);
      await expect(page.locator('[data-psb="settings-backup-result"]')).toBeVisible();
    } finally {
      await server2.close();
    }
  });
});
