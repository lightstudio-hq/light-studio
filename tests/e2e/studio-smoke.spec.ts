/**
 * Studio 全链路冒烟（按阶段四 U1–U5 新版统一工作台 + ADR-0078 v2 写门翻新，基线 `4d8ef8be`）。
 *
 * 覆盖链路：
 * 0. v1 兼容保护（ADR-0078 / D-227）：v1 夹具进入 `#/pages` 展示只读兼容摘要与 `#/settings` 升级引导；
 * 1. 壳与统一工作台：左侧 7 项导航、四切页（全部 / 单图 / 组照 / 未展出原图）计数与预览构建 iframe；
 * 2. 统一工作台交互：右侧属性栏联动、原生灯箱 ←/→/Esc、状态筛选重置、批量勾选操作条；
 * 3. 发布与导出闭环：阻断跳转单图编辑器修复 → 重检 → 确认发布 → 失败保留记录 → `publish-record.json` 断言 → 导出 ZIP（v2 排除 `.preview/`）→ 二次发布与作品撤下；
 * 4. 内容与素材核心流：弹窗建组照、弹窗建合集、含子合集删除弹窗保护、扫描目录导入并建单图、单图编辑器保存与未保存离开三选一守卫。
 *
 * 已随 U1–U5 与 ADR-0078 界面重构清理退场的旧版 UI 用例（功能均已由新版测试承接）：
 * - 旧设置页 `TemplateSwapCard` 3 条（换版 UI 已改由 `BlocksStyleCard` 承载；后端换版产物由 `template-swap.spec.ts` 7 条覆盖）；
 * - 旧 `PagesPage` 表格行菜单与 `#navigation-add-select` 5 条（`#/pages` 已直达编辑器，`#/pages?view=board` 已改用 `FlowWhiteboard`，由 `stage6-acceptance.spec.ts` 覆盖）；
 * - 旧独立 `LibraryPage`（`[data-psb="media-tab-library"]`）与 `video` 下拉过滤 1 条（已由统一工作台 `MediaHostPage` 四切页与状态/画幅筛选覆盖）；
 * - 旧 v1 `PageEditorView` 模块清单编排 10 条（v1 页面编辑已替换为只读 `LegacyPageSummary`，v2 模块/画布/构建全链路已由 `stage6-acceptance.spec.ts` 与 `block-build.spec.ts` 覆盖）；
 * - 旧 v1 专属 ADR-0052 `work.series_single_member` 发布自动排除留档断言（仅存在于 `publish.ts` 的 v1 分支，仍由 `tests/unit/skill-cli/publish.test.ts` 覆盖；v2 板块站由 `runBlockBuild` 承接，发布记录串联 `previousPublishId` 且 `blocking`/`excluded` 恒为空数组，撤下内容通过实体 `withdrawn: true` 生效）。
 *
 * 用例在单 worker 内按声明顺序跑：先用 v1 夹具验证兼容只读入口，再就地迁至 v2 验证统一工作台主链路，结束后还原 v1 夹具供后续独立 spec 使用（保留 `.studio/` 会话目录）。
 */
import { execFileSync } from 'node:child_process';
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
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import { expect, test, type Page } from '@playwright/test';
import { selectUiOption } from '../support/select-option.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STUDIO_DIR = join(REPO_ROOT, 'apps', 'studio');
const TYPICAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'e2e-studio');
const IMPORT_SOURCE_DIR = join(REPO_ROOT, 'tests', '.tmp', 'e2e-import-src');

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const ROOT_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC001';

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

async function upgradeFixtureToV2(): Promise<void> {
  resetProjectFromTypicalPreservingStudio();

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
  initFixtureGit(PROJECT_DIR, 'v2-fixture');
}

function restoreFixtureToV1(): void {
  resetProjectFromTypicalPreservingStudio();
  initFixtureGit(PROJECT_DIR, 'fixture');
}

/**
 * 零依赖解 zip（ADR-0050 e2e 断言用；zip.ts 只产出「仅存储 / deflate」子集）。
 */
function unzipEntries(zip: Buffer): Map<string, Buffer> {
  const scanFloor = Math.max(0, zip.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = zip.length - 22; i >= scanFloor; i -= 1) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error('zip: EOCD not found');
  }
  const count = zip.readUInt16LE(eocd + 10);
  const entries = new Map<string, Buffer>();
  let cursor = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n += 1) {
    if (zip.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('zip: bad central directory');
    }
    const method = zip.readUInt16LE(cursor + 10);
    const compressedSize = zip.readUInt32LE(cursor + 20);
    const nameLen = zip.readUInt16LE(cursor + 28);
    const extraLen = zip.readUInt16LE(cursor + 30);
    const commentLen = zip.readUInt16LE(cursor + 32);
    const localOffset = zip.readUInt32LE(cursor + 42);
    const name = zip.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    const localNameLen = zip.readUInt16LE(localOffset + 26);
    const localExtraLen = zip.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = zip.subarray(dataStart, dataStart + compressedSize);
    entries.set(name, method === 0 ? Buffer.from(raw) : inflateRawSync(raw));
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

test('v1 兼容保护：旧版项目进页面编辑展示只读兼容摘要与升级引导（ADR-0078 / D-227）', async ({
  page,
}) => {
  await injectToken(page);
  await page.goto('/');

  const nav = page.getByRole('list', { name: '工作台导航' });
  await expect(nav).toBeVisible();
  await nav.getByRole('link', { name: '页面', exact: true }).click();

  await expect(
    page.getByText('旧版本站点仅支持兼容只读与预览构建；如需使用新版板块编辑器，请新建 v2 站点。'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: '板块与风格' })).toHaveAttribute(
    'href',
    '#/settings',
  );
});

test.describe('v2 统一工作台核心主链路', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await upgradeFixtureToV2();
  });

  test.afterAll(() => {
    restoreFixtureToV1();
  });

  test('打开项目 → 照片与作品统一工作台 5 件 → 构建预览后 iframe 有内容', async ({ page }) => {
    await injectToken(page);
    await page.goto('/');

    // 壳：左侧导航 10 个主入口（router.ts ROUTE_ORDER）。
    const nav = page.getByRole('list', { name: '工作台导航' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link')).toHaveCount(10);

    // 照片与作品统一工作台：夹具 typical 有 5 件（单图 3 + 组照 2，未展出原图 0）。
    await nav.getByRole('link', { name: '照片与作品', exact: true }).click();
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
    await expect(page.locator('[data-psb="media-tab-all"]')).toContainText('5');
    await expect(page.locator('[data-psb="media-tab-single"]')).toContainText('3');
    await expect(page.locator('[data-psb="media-tab-series"]')).toContainText('2');
    await expect(page.locator('[data-psb="media-tab-raw"]')).toContainText('0');
    await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(5);

    // 预览与发布：点「构建预览」后 iframe 命中 /api/preview/zh-CN/ 且页面 <title> 非空。
    await nav.getByRole('link', { name: '发布', exact: true }).click();
    await page.locator('[data-psb="preview-build-btn"]').click();

    const frame = page.locator('iframe[data-psb="preview-frame"]');
    await expect(async () => {
      if ((await frame.count()) === 0) {
        await page.locator('[data-psb="preview-refresh-btn"]').click();
      }
      await expect(frame.first()).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 120_000, intervals: [1_000] });

    await expect(frame.first()).toHaveAttribute('src', /\/api\/preview\/zh-CN\//);

    await expect
      .poll(
        async () => {
          const handle = await frame.first().elementHandle();
          const child = await handle?.contentFrame();
          if (child === null || child === undefined) {
            return '';
          }
          try {
            return await child.title();
          } catch {
            return '';
          }
        },
        { timeout: 60_000, intervals: [500] },
      )
      .not.toBe('');
  });

  test('照片与作品工作台：右侧属性栏、灯箱 ←/→/Esc、切页筛选与批量勾选', async ({ page }) => {
    await injectToken(page);
    await page.goto('/#/media');
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();

    // 选中组照「山径八帧」，右侧属性栏显示组照成员信息并可打开多张灯箱。
    const seriesTile = page.locator('[data-psb="media-tile"][aria-label="山径八帧"]');
    await seriesTile.click();
    const inspector = page.locator('[data-psb="media-inspector"]');
    await expect(inspector).toContainText('组照 · 8 张');
    await expect(inspector.locator('[data-psb="mi-work-title"]')).toHaveValue('山径八帧');

    await inspector.locator('[data-psb="media-open-lightbox"]').click();
    const lightbox = page.locator('[data-psb="media-lightbox"]');
    const info = lightbox.locator('[data-psb="lightbox-info"]');
    await expect(lightbox).toBeVisible();
    await expect(info).toContainText('1 / 8');

    await page.keyboard.press('ArrowRight');
    await expect(info).toContainText('2 / 8');

    await page.keyboard.press('ArrowLeft');
    await expect(info).toContainText('1 / 8');

    await page.keyboard.press('Escape');
    await expect(lightbox).toBeHidden();

    // 四切页计数切换。
    await page.locator('[data-psb="media-tab-single"]').click();
    await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(3);
    await page.locator('[data-psb="media-tab-series"]').click();
    await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(2);
    await page.locator('[data-psb="media-tab-raw"]').click();
    await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(0);
    await page.locator('[data-psb="media-tab-all"]').click();
    await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(5);

    // 公开状态筛选与清除筛选。
    await selectUiOption(page, page.locator('[data-psb="media-filter-status"]'), 'withdrawn');
    await expect(page.locator('[data-psb="media-no-match"]')).toBeVisible();
    await page.locator('[data-psb="media-reset-filters"]').click();
    await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(5);

    // 勾选两张单图 → 批量底栏出现 → 清空取消。
    await page
      .locator('[data-psb="media-tile"][aria-label="旷野独帧"] [data-psb="media-tile-check"]')
      .click();
    await page
      .locator('[data-psb="media-tile"][aria-label="河岸速写"] [data-psb="media-tile-check"]')
      .click();
    const dock = page.locator('[data-psb="media-batch-dock"]');
    await expect(dock).toBeVisible();
    await expect(dock.locator('[data-psb="media-batch-count"]')).toHaveText('已选 2 项');
    await expect(dock.locator('[data-psb="batch-create-series"]')).toBeEnabled();

    await dock.locator('[data-psb="batch-clear-check"]').click();
    await expect(dock).toBeHidden();
  });

  test('发布：阻断 → 去处理 → 修复 → 重检 → 确认 → 成功；失败保留上次记录（B1 S5）', async ({
    page,
  }) => {
    const workFile = join(PROJECT_DIR, 'content', 'works', '01JD8Q2W3X4Y5Z6A7B8C9DW002.md');
    const original = readFileSync(workFile, 'utf8');
    const blockedTitle = '这是一个明显超过二十个字符上限的作品标题用于发布阻断验证';
    writeFileSync(workFile, original.replace('title: 旷野独帧', `title: ${blockedTitle}`), 'utf8');
    let published = false;
    try {
      await injectToken(page);
      await page.goto('/');
      const nav = page.getByRole('list', { name: '工作台导航' });
      await nav.getByRole('link', { name: '发布', exact: true }).click();
      await expect(page.getByRole('heading', { name: '预览与发布', exact: true })).toBeVisible();

      // 发布级检查发现超长标题：按钮禁用，阻塞项可直达单图编辑器。
      const blockers = page.getByTestId('publish-blocking-list');
      await expect(blockers).toBeVisible({ timeout: 120_000 });
      await expect(blockers).toContainText('work.title_too_long');
      await expect(blockers).toContainText(blockedTitle.length.toString());
      await expect(page.getByTestId('publish-button')).toBeDisabled();
      await blockers.getByRole('button', { name: '去处理' }).first().click();

      // 改回合法标题并保存；保存成功后回发布页，自检应放行。
      await expect(page.locator('[data-psb="work-editor"]')).toBeVisible();
      const titleInput = page.locator('[data-psb="work-title-input"]');
      await expect(titleInput).toHaveValue(blockedTitle);
      await titleInput.fill('旷野独帧');
      await page.locator('[data-psb="work-save"]').click();
      await expect(page.locator('[data-psb="work-save-status"]')).toHaveAttribute(
        'data-tone',
        'ok',
        { timeout: 30_000 },
      );

      await nav.getByRole('link', { name: '发布', exact: true }).click();
      await expect(page.getByTestId('publish-precheck')).toContainText('无阻塞结论', {
        timeout: 120_000,
      });
      await expect(page.getByTestId('publish-button')).toBeEnabled();
      await page.getByTestId('publish-recheck').click();
      await expect(page.getByTestId('publish-precheck')).toContainText('无阻塞结论');

      // 发布前确认：站点名 / 输出目录 / 覆盖哪次发布 / 不可撤回。
      await page.getByTestId('publish-button').click();
      const dialog = page.locator('[data-psb="confirm-dialog"]');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('典型样本');
      await expect(dialog).toContainText('dist/zh-CN/');
      await expect(dialog).toContainText('首次发布');
      await expect(dialog).toContainText('不能从界面撤回');
      await dialog.locator('[data-psb="confirm-dialog-confirm"]').click();

      // 成功卡就地显示并带 publishId。
      const success = page.getByTestId('publish-success');
      await expect(success).toBeVisible({ timeout: 120_000 });
      published = true;
      const publishIdCell = success.locator('dd code').first();
      await expect(publishIdCell).toBeVisible({ timeout: 30_000 });
      const publishId = (await publishIdCell.textContent()) ?? '';
      expect(publishId.length).toBeGreaterThan(0);

      // 失败分支：POST 失败不抹掉上一次成功记录。
      await page.route('**/api/publish', (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, errorKind: 'internal' }),
        }),
      );
      await page.getByTestId('publish-button').click();
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('覆盖的发布');
      await dialog.locator('[data-psb="confirm-dialog-confirm"]').click();
      const failure = page.getByTestId('publish-failure');
      await expect(failure).toBeVisible({ timeout: 30_000 });
      await expect(failure).toContainText('程序内部错误');
      await expect(page.getByTestId('publish-record')).toContainText(publishId);
    } finally {
      if (!published) {
        writeFileSync(workFile, original, 'utf8');
      }
    }
  });

  test('发布后 dist/<locale>/publish-record.json 存在且字段齐全（Wave 5 S6-4）', () => {
    const file = join(PROJECT_DIR, 'dist', 'zh-CN', 'publish-record.json');
    expect(existsSync(file)).toBe(true);
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    expect(typeof (raw as { publishId?: unknown }).publishId).toBe('string');
    expect(typeof (raw as { buildId?: unknown }).buildId).toBe('string');
    expect((raw as { previousPublishId?: unknown }).previousPublishId).toBeNull();
    expect(Array.isArray((raw as { blocking?: unknown }).blocking)).toBe(true);
    expect(Array.isArray((raw as { excluded?: unknown }).excluded)).toBe(true);
    expect(typeof (raw as { manifestDigest?: unknown }).manifestDigest).toBe('string');
  });

  test('导出 zip：正式发布产物未过期 → 点「导出 zip」→ exports/ 落 zip（ADR-0050 / ADR-0085）', async ({
    page,
  }) => {
    await injectToken(page);
    await page.goto('/');
    const nav = page.getByRole('list', { name: '工作台导航' });
    await nav.getByRole('link', { name: '发布', exact: true }).click();

    await page.locator('[data-psb="preview-build-btn"]').click();
    await expect(page.locator('.psb-preview-status').first()).toContainText('预览已更新', {
      timeout: 120_000,
    });

    const exportResponse = page.waitForResponse('**/api/export');
    await page.locator('[data-psb="export-zip"]').click();
    const envelope = (await (await exportResponse).json()) as {
      ok: boolean;
      value?: { out: string; files: number; bytes: number };
    };
    expect(envelope.ok).toBe(true);
    const out = envelope.value?.out ?? '';
    expect(out.endsWith('.zip')).toBe(true);
    expect(existsSync(out)).toBe(true);

    const toast = page.locator('[data-psb="toast"]');
    await expect(toast).toContainText(`已导出到 ${basename(out)}`);
    await expect(toast).toBeHidden({ timeout: 6_000 });
    await expect(page.locator('[data-psb="export-reveal"]')).toHaveCount(0);

    // v2 导出放行口径（ADR-0085 / D-240）：只打正式语言目录，不含 `.preview/`。
    const entries = unzipEntries(readFileSync(out));
    expect(entries.has('zh-CN/index.html')).toBe(true);
    expect(entries.has('.preview/zh-CN/index.html')).toBe(false);
    expect(entries.get('zh-CN/index.html')?.toString('utf8')).toContain('<html');
  });

  test('二次发布与撤下：作品标记 withdrawn 后再发布 → 串联 previousPublishId 且首页不再展出（ADR-0041 / v2 发布）', async ({
    page,
  }) => {
    const firstRecord = JSON.parse(
      readFileSync(join(PROJECT_DIR, 'dist', 'zh-CN', 'publish-record.json'), 'utf8'),
    ) as { publishId: string };
    const firstPublishId = firstRecord.publishId;
    expect(firstPublishId.length).toBeGreaterThan(0);

    const workFile = join(PROJECT_DIR, 'content', 'works', '01JD8Q2W3X4Y5Z6A7B8C9DW001.md');
    const original = readFileSync(workFile, 'utf8');
    const withdrawn = original.replace(
      /title: 山径八帧(\r?\n)/,
      'title: 山径八帧$1withdrawn: true$1',
    );
    expect(withdrawn).not.toBe(original);
    writeFileSync(workFile, withdrawn, 'utf8');
    try {
      await injectToken(page);
      await page.goto('/');
      const nav = page.getByRole('list', { name: '工作台导航' });
      await nav.getByRole('link', { name: '发布', exact: true }).click();

      await expect(page.getByTestId('publish-precheck')).toContainText('无阻塞结论', {
        timeout: 120_000,
      });
      await expect(page.getByTestId('publish-button')).toBeEnabled();
      await page.getByTestId('publish-button').click();
      const dialog = page.locator('[data-psb="confirm-dialog"]');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('覆盖的发布');
      await dialog.locator('[data-psb="confirm-dialog-confirm"]').click();
      await expect(page.getByTestId('publish-success')).toBeVisible({ timeout: 120_000 });

      const record = JSON.parse(
        readFileSync(join(PROJECT_DIR, 'dist', 'zh-CN', 'publish-record.json'), 'utf8'),
      ) as {
        publishId: string;
        previousPublishId: string | null;
        blocking: unknown[];
        excluded: unknown[];
      };
      expect(record.previousPublishId).toBe(firstPublishId);
      expect(record.publishId).not.toBe(firstPublishId);
      expect(record.blocking).toEqual([]);
      expect(record.excluded).toEqual([]);

      const homeHtml = readFileSync(join(PROJECT_DIR, 'dist', 'zh-CN', 'index.html'), 'utf8');
      expect(homeHtml).not.toContain('沿着北岭山脊走的八帧');
      expect(homeHtml).toContain('草原上的一张独照。');

      const manifest = JSON.parse(
        readFileSync(join(PROJECT_DIR, 'dist', 'zh-CN', 'site-manifest.json'), 'utf8'),
      ) as {
        pages: Array<{ id: string; kind: string; indexable: boolean }>;
      };
      const homeEntry = manifest.pages.find((entry) => entry.id === HOME_PAGE_ID);
      expect(homeEntry?.kind).toBe('page');
      const withdrawnWork = manifest.pages.find(
        (entry) => entry.id === '01JD8Q2W3X4Y5Z6A7B8C9DW001',
      );
      if (withdrawnWork !== undefined) {
        expect(withdrawnWork.kind).toBe('withdrawn');
        expect(withdrawnWork.indexable).toBe(false);
      }
    } finally {
      writeFileSync(workFile, original, 'utf8');
    }
  });

  test('建组照：工作台打开「新建组照」弹窗选两张 → 创建并跳转组照编辑', async ({ page }) => {
    await injectToken(page);
    await page.goto('/#/media');
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();

    await page.locator('[data-psb="new-series-btn"]').click();
    const modal = page.locator('[data-psb="create-series-modal"]');
    await expect(modal).toBeVisible();

    const pickerTiles = modal.locator('.media-picker-tile');
    await expect(pickerTiles.nth(1)).toBeVisible();
    await pickerTiles.nth(0).click();
    await pickerTiles.nth(1).click();
    await modal.getByRole('textbox', { name: '组照标题' }).fill('秋山拾影');
    await modal.locator('[data-psb="create-series-confirm"]').click();

    await expect(modal).toBeHidden({ timeout: 30_000 });
    await expect(page.locator('[data-psb="series-editor"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-psb="series-editor"] .ed-tb-title')).toHaveText('秋山拾影');
    await expect(page.locator('[data-psb="series-editor"] .ed-kind-badge')).toHaveText(
      '组照 · 2 张',
    );
  });

  test('建合集：新建弹窗填名称 → 合集树出现新节点', async ({ page }) => {
    await injectToken(page);
    await page.goto('/#/collections');
    await expect(page.locator('[data-psb="collections-page"]')).toBeVisible();

    await page.locator('[data-psb="collection-new-open"]').click();
    const dialog = page.locator('[data-psb="collection-create-dialog"]');
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-psb="collection-create-name"]').fill('山野四季');
    await dialog.locator('[data-psb="collection-create"]').click();

    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(page.locator('[data-psb="collection-tree"]')).toContainText('山野四季', {
      timeout: 30_000,
    });
  });

  test('合集删除保护：对含下级合集的「山野合集」弹出删除确认并显示牵连子合集，取消后保留', async ({
    page,
  }) => {
    await injectToken(page);
    await page.goto('/#/collections');
    await expect(page.locator('[data-psb="collections-page"]')).toBeVisible();

    const targetRow = page
      .locator('[data-psb="collection-row"]')
      .filter({ hasText: '山野合集' })
      .first();
    await targetRow.locator('[data-psb="collection-select"]').click();
    await page.locator('[data-psb="collection-manage-btn"]').click();
    await page.locator('[data-psb="collection-delete"]').click();

    const dialog = page.locator('[data-psb="collection-delete-dialog"]');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('河岸子集');
    await dialog.locator('[data-psb="collection-delete-cancel"]').click();

    await expect(dialog).toBeHidden();
    await expect(
      page.locator('[data-psb="collection-row"]').filter({ hasText: '山野合集' }),
    ).toBeVisible();
  });

  test('导入：扫描目录 → 选「每张建单作」→ 导入建作摘要与工作台计数联动（W16 F1-B / Q03）', async ({
    page,
  }) => {
    rmSync(IMPORT_SOURCE_DIR, { recursive: true, force: true });
    mkdirSync(IMPORT_SOURCE_DIR, { recursive: true });
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    writeFileSync(join(IMPORT_SOURCE_DIR, 'e2e-alpha.png'), png);
    writeFileSync(
      join(IMPORT_SOURCE_DIR, 'e2e-beta.png'),
      Buffer.concat([png, Buffer.from('beta')]),
    );

    await injectToken(page);
    await page.goto('/#/import');
    await expect(page.locator('[data-psb="import-page"]')).toBeVisible();

    await page.getByRole('textbox', { name: '照片目录' }).fill(IMPORT_SOURCE_DIR);
    await page.getByRole('button', { name: '扫描目录' }).click();
    await expect(page.getByRole('checkbox', { name: 'e2e-alpha.png' })).toBeChecked({
      timeout: 30_000,
    });
    await expect(page.getByRole('checkbox', { name: 'e2e-beta.png' })).toBeChecked();

    await page
      .locator('[data-psb="import-post-options"] input[value="create-singles"]')
      .check({ force: true });
    await page.getByRole('button', { name: '开始导入' }).click();

    await expect(page.locator('.imp-done-summary[role="status"]')).toContainText(
      '已导入 2 张照片',
      { timeout: 60_000 },
    );
    await expect(page.locator('[data-psb="import-post-summary"]')).toContainText(
      '同时已为你新建了 2 件单图作品。',
      { timeout: 30_000 },
    );
    await expect(page.getByRole('link', { name: '去预览' })).toHaveAttribute('href', '#/preview');
    const toMedia = page.getByRole('link', { name: '前往照片与作品' });
    await expect(toMedia).toHaveAttribute('href', '#/media');

    await toMedia.click();
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
    await expect(page.locator('[data-psb="media-tab-single"]')).toContainText('5');
    await expect(page.locator('[data-psb="media-tab-series"]')).toContainText('3');
  });

  test('单图编辑器：改标题 → 保存 → 刷新仍在（B1 S3）', async ({ page }) => {
    await injectToken(page);
    await page.goto('/#/works/01JD8Q2W3X4Y5Z6A7B8C9DW002');
    await expect(page.locator('[data-psb="work-editor"]')).toBeVisible();

    const title = page.locator('[data-psb="work-title-input"]');
    await expect(title).toHaveValue('旷野独帧');

    await title.fill('旷野独帧（B1）');
    await page.locator('[data-psb="work-save"]').click();
    await expect(page.locator('[data-psb="work-save-status"]')).toHaveAttribute('data-tone', 'ok', {
      timeout: 30_000,
    });

    await page.reload();
    await expect(page.locator('[data-psb="work-title-input"]')).toHaveValue('旷野独帧（B1）');
  });

  test('未保存离开：三选一齐全，继续编辑 / 放弃修改并离开 / 保存并离开（B1 S3）', async ({
    page,
  }) => {
    await injectToken(page);
    await page.goto('/#/works/01JD8Q2W3X4Y5Z6A7B8C9DW002');
    await expect(page.locator('[data-psb="work-editor"]')).toBeVisible();

    const title = page.locator('[data-psb="work-title-input"]');
    const savedTitle = await title.inputValue();
    const nav = page.getByRole('list', { name: '工作台导航' });
    const dialog = page.locator('[data-psb="work-leave-dialog"]');
    const footer = dialog.locator('.media-modal-foot');

    // 一：继续编辑——对话框关掉，输入保持原样，路由不变。
    await title.fill('未保存的标题');
    await nav.getByRole('link', { name: '照片与作品', exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(footer.getByRole('button', { name: '继续编辑' })).toBeVisible();
    await expect(footer.getByRole('button', { name: '放弃修改并离开' })).toBeVisible();
    await expect(footer.getByRole('button', { name: '保存并离开' })).toBeVisible();
    await footer.getByRole('button', { name: '继续编辑' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/#\/works\/01JD8Q2W3X4Y5Z6A7B8C9DW002/);
    await expect(title).toHaveValue('未保存的标题');

    // 二：放弃修改并离开——离开到照片与作品，再回来读到的仍是上次落盘的标题。
    await nav.getByRole('link', { name: '照片与作品', exact: true }).click();
    await expect(dialog).toBeVisible();
    await footer.getByRole('button', { name: '放弃修改并离开' }).click();
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
    await page.goto('/#/works/01JD8Q2W3X4Y5Z6A7B8C9DW002');
    await expect(page.locator('[data-psb="work-title-input"]')).toHaveValue(savedTitle);

    // 三：保存并离开——先落盘再走，回到编辑器能读出新标题。
    const nextTitle = page.locator('[data-psb="work-title-input"]');
    await nextTitle.fill('保存并离开（B1）');
    await nav.getByRole('link', { name: '照片与作品', exact: true }).click();
    await expect(dialog).toBeVisible();
    await footer.getByRole('button', { name: '保存并离开' }).click();
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
    await page.goto('/#/works/01JD8Q2W3X4Y5Z6A7B8C9DW002');
    await expect(page.locator('[data-psb="work-title-input"]')).toHaveValue('保存并离开（B1）');
  });
});
