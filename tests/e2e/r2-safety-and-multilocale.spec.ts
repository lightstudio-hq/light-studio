/**
 * R2 安全护栏与多语言端到端验收（ADR-0117 / ADR-0118）：
 *
 * 复用隔离临时 v2 站点（通过 `POST /api/open` 切入、`afterAll` 切回并清理），不污染共享夹具：
 * 1. 全局命令面板（`Ctrl+K`、过滤、方向键与回车跳转、Escape 关闭）；
 * 2. 原片回收站完整生命周期（未引用原片移入回收站 -> 设置页恢复 -> 再次移入 -> 2 步彻底清理）；
 * 3. 版本差异预览与双保险正向还原（存在未提交保存时自动快照 + 创建正向还原提交 + 设置页刷新）；
 * 4. 多语言端到端构建与渲染（设置页启用 `en` -> 编辑页面与作品英文标题 -> 正式构建 -> 核验英文 HTML 同时渲染英文 `<title>` 与英文 `<nav>`，锁定 H1 导航本地化修复）。
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { selectUiOption } from '../support/select-option.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MINIMAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'minimal');
const DEFAULT_E2E_PROJECT = join(REPO_ROOT, 'tests', '.tmp', 'e2e-studio');
const SWISS_FAMILY_ROOT = join(
  REPO_ROOT,
  'apps',
  'site-runtime',
  'style-families',
  'swiss-editorial',
);

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';
const ABOUT_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3A';
const DETAIL_PRESET_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3D';
const WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E2G';
const RAW_ASSET_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E9R';
const RAW_ASSET_TITLE = '未引用样片';

// 合法 1x1 像素纯蓝 PNG（与 minimal 内置灰底 PNG 不同字节，保证独立 SHA-256）
const RAW_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==',
  'base64',
);

let v2Root = '';
let studioToken = '';
let initialCommitId = '';

function readStudioToken(): string {
  const raw = readFileSync(join(DEFAULT_E2E_PROJECT, '.studio', 'session.json'), 'utf8');
  const parsed = JSON.parse(raw) as { token?: unknown };
  if (typeof parsed.token !== 'string' || parsed.token.length === 0) {
    throw new Error(`session.json 缺少 token：${raw}`);
  }
  return parsed.token;
}

function runGit(args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolveOut, reject) => {
    execFile(
      'git',
      [
        '--no-optional-locks',
        '-c',
        'user.name=psb-e2e',
        '-c',
        'user.email=e2e@test.local',
        ...args,
      ],
      { cwd, windowsHide: true },
      (error, stdout, stderr) => {
        if (error === null) {
          resolveOut(String(stdout).trim());
        } else {
          reject(new Error(`git ${args.join(' ')} failed: ${String(stderr || error.message)}`));
        }
      },
    );
  });
}

async function apiPost<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(path, {
    headers: { 'x-psb-token': studioToken },
    data,
  });
  return (await res.json()) as T;
}

async function prepareV2SafetyMultilocaleSite(): Promise<{ root: string; initialCommit: string }> {
  const root = await mkdtemp(join(tmpdir(), 'psb-e2e-r2-'));
  for (const entry of await readdir(MINIMAL_FIXTURE)) {
    await cp(join(MINIMAL_FIXTURE, entry), join(root, entry), { recursive: true });
  }

  const familyRaw = JSON.parse(await readFile(join(SWISS_FAMILY_ROOT, 'family.json'), 'utf8')) as {
    id: string;
    version: string;
    digest: string;
  };
  const projectRaw = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as {
    site: Record<string, unknown>;
    addresses: Record<string, Record<string, string>>;
    [key: string]: unknown;
  };
  const nextSite = { ...projectRaw.site };
  delete nextSite['preset'];
  nextSite['name'] = '光影样站初始名';
  nextSite['locales'] = ['zh-CN'];
  nextSite['sourceLocale'] = 'zh-CN';
  nextSite['styleFamily'] = {
    id: familyRaw.id,
    version: familyRaw.version,
    digest: familyRaw.digest,
  };
  nextSite['theme'] = {
    palette: 'darkroom',
    fontPair: 'serif-editorial',
    radiusTier: 'sharp',
    buttonKit: 'minimal-rail',
    scalePreset: 'standard',
  };

  await writeFile(
    join(root, 'project.json'),
    `${JSON.stringify(
      {
        ...projectRaw,
        schemaVersion: 2,
        site: nextSite,
        navigation: [
          { pageId: HOME_PAGE_ID, label: { 'zh-CN': '首页' }, order: 0 },
          // 刻意不写 en 键，验证 H1 修复：构建英文导航时须读取 Page.titleLocalized.en 而非回退源语言标签
          { pageId: ABOUT_PAGE_ID, label: { 'zh-CN': '关于与联系' }, order: 1 },
        ],
        addresses: {
          'zh-CN': {
            [WORK_ID]: 'morning',
            [HOME_PAGE_ID]: 'index',
            [ABOUT_PAGE_ID]: 'about-contact',
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  const pageLayout = {
    mode: 'blocks',
    pageHeading: 'show',
    blocks: [],
    chrome: { navigation: 'neutral', footer: 'neutral' },
  };
  const homeMd = `---\n${JSON.stringify(
    {
      id: HOME_PAGE_ID,
      kind: 'home',
      parentId: null,
      title: '首页作品集',
      intro: { 'zh-CN': '首页导语' },
      inNavigation: true,
      order: 0,
      withdrawn: false,
      layout: pageLayout,
    },
    null,
    2,
  )}\n---\n\n`;
  const aboutMd = `---\n${JSON.stringify(
    {
      id: ABOUT_PAGE_ID,
      kind: 'about',
      parentId: null,
      title: '关于与联系',
      intro: { 'zh-CN': '摄影师简介' },
      inNavigation: true,
      order: 1,
      withdrawn: false,
      layout: pageLayout,
    },
    null,
    2,
  )}\n---\n\n`;
  const detailPresetMd = `---\n${JSON.stringify(
    {
      id: DETAIL_PRESET_ID,
      kind: 'detail-preset',
      parentId: null,
      title: '作品详情预设',
      intro: { 'zh-CN': '' },
      inNavigation: false,
      order: 2,
      withdrawn: false,
      layout: pageLayout,
    },
    null,
    2,
  )}\n---\n\n`;
  await writeFile(join(root, 'content', 'pages', `${HOME_PAGE_ID}.md`), homeMd, 'utf8');
  await writeFile(join(root, 'content', 'pages', `${ABOUT_PAGE_ID}.md`), aboutMd, 'utf8');
  await writeFile(join(root, 'content', 'pages', `${DETAIL_PRESET_ID}.md`), detailPresetMd, 'utf8');

  // 追加 1 张未被任何作品或页面引用的原片，供原片回收站生命周期测试使用
  const rawSha = createHash('sha256').update(RAW_PNG_BYTES).digest('hex');
  await mkdir(join(root, 'assets', 'originals'), { recursive: true });
  await writeFile(join(root, 'assets', 'originals', `${rawSha}.png`), RAW_PNG_BYTES);

  const existingAssets = JSON.parse(
    await readFile(join(root, 'content', 'assets.json'), 'utf8'),
  ) as Array<Record<string, unknown>>;
  existingAssets.push({
    id: RAW_ASSET_ID,
    sha256: rawSha,
    bytes: RAW_PNG_BYTES.length,
    mime: 'image/png',
    width: 1,
    height: 1,
    originalPath: `assets/originals/${rawSha}.png`,
    importedAt: '2026-12-19T00:00:00.000Z',
    title: RAW_ASSET_TITLE,
    text: { 'zh-CN': '供回收站生命周期验证使用。' },
    exif: null,
    params: [],
  });
  await writeFile(
    join(root, 'content', 'assets.json'),
    `${JSON.stringify(existingAssets, null, 2)}\n`,
    'utf8',
  );

  await writeFile(
    join(root, '.gitignore'),
    '.studio/\n.lock\n.preview/\n.drafts/\n.trash/\nchecks/\ndist/\n',
    'utf8',
  );

  await runGit(['init', '-q'], root);
  await runGit(['add', '-A'], root);
  await runGit(['commit', '-q', '-m', 'chore: initial v2 fixture'], root);
  const initialCommit = await runGit(['rev-parse', 'HEAD'], root);

  // 追加第二个提交，使设置页版本历史出现可对比/还原的旧版本
  const updatedProject = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as {
    site: Record<string, unknown>;
    [key: string]: unknown;
  };
  updatedProject.site['name'] = '光影样站二版';
  await writeFile(
    join(root, 'project.json'),
    `${JSON.stringify(updatedProject, null, 2)}\n`,
    'utf8',
  );
  await runGit(['add', 'project.json'], root);
  await runGit(['commit', '-q', '-m', 'chore: rename site to v2'], root);

  return { root, initialCommit };
}

async function openWorkbench(page: Page, hash = '/#/project'): Promise<void> {
  await page.addInitScript((tok: string) => {
    window.sessionStorage.setItem('psb.studio.token', tok);
  }, studioToken);
  await page.route('**/api/open', async (route) => {
    if (route.request().method() === 'POST') {
      await route.continue({
        postData: JSON.stringify({ root: v2Root }),
      });
      return;
    }
    await route.continue();
  });
  await page.goto(hash);
  await expect(page.locator('[data-psb="topbar-cmdk-trigger"]')).toBeVisible();
  await expect(page.locator('[data-psb="topbar-site-trigger"]')).toContainText('光影样站');
  await expect(page.locator('main')).toBeVisible();
}

test.describe.serial('R2 安全护栏与多语言全链路 E2E', () => {
  test.use({ actionTimeout: 15_000 });

  test.beforeAll(async ({ request }) => {
    studioToken = readStudioToken();
    const prepared = await prepareV2SafetyMultilocaleSite();
    v2Root = prepared.root;
    initialCommitId = prepared.initialCommit;
    const opened = await apiPost<{ ok: boolean }>(request, '/api/open', { root: v2Root });
    expect(opened.ok).toBe(true);
  });

  test.afterAll(async ({ request }) => {
    await apiPost(request, '/api/open', { root: DEFAULT_E2E_PROJECT }).catch(() => undefined);
    if (v2Root !== '') {
      await rm(v2Root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(
        () => undefined,
      );
    }
  });

  test('命令面板：Ctrl+K 打开、关键词过滤、Escape 关闭、方向键与回车跳转', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWorkbench(page, '/#/project');

    await page.keyboard.press('Control+k');
    const palette = page.locator('[data-psb="command-palette"]');
    await expect(palette).toBeVisible();

    const input = page.locator('[data-psb="command-palette-input"]');
    await input.fill('关于');
    await expect(page.locator(`[data-psb="cmdk-item-page:${ABOUT_PAGE_ID}"]`)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();

    // 重新打开，用方向键选中第二项（页面与板块）并回车跳转
    await page.locator('[data-psb="topbar-cmdk-trigger"]').click();
    await expect(palette).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-psb="cmdk-item-route:pages"]')).toHaveAttribute(
      'data-active',
      'true',
    );
    await page.keyboard.press('Enter');
    await expect(palette).toBeHidden();
    await expect(page).toHaveURL(/#\/pages/u);
  });

  test('原片回收站生命周期：移入回收站 -> 设置页恢复 -> 再次移入 -> 二步彻底清理', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWorkbench(page, '/#/media?tab=raw');

    const rawItem = page.locator('main').getByText(RAW_ASSET_TITLE).first();
    await expect(rawItem).toBeVisible();
    await rawItem.click();

    const trashBtn = page.locator('[data-psb="media-raw-trash-btn"]');
    await expect(trashBtn).toBeVisible();
    await trashBtn.click();

    const modal = page.locator('[data-psb="media-raw-trash-modal"]');
    await expect(modal).toBeVisible();
    const confirmBtn = page.locator('[data-psb="media-raw-trash-confirm"]');
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();
    await expect(modal).toBeHidden();

    // 设置页确认回收站条目并执行恢复
    await page.goto('/#/settings');
    const trashRow = page.locator(`[data-psb="trash-row-${RAW_ASSET_ID}"]`);
    await expect(trashRow).toBeVisible();
    await page.locator(`[data-psb="trash-restore-${RAW_ASSET_ID}"]`).click();
    await expect(page.locator('[data-psb="trash-empty"]')).toBeVisible();

    // 再次移入回收站
    await page.goto('/#/media?tab=raw');
    await expect(page.locator('main').getByText(RAW_ASSET_TITLE).first()).toBeVisible();
    await page.locator('main').getByText(RAW_ASSET_TITLE).first().click();
    await trashBtn.click();
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();
    await expect(modal).toBeHidden();

    // 设置页执行 2 步彻底清理
    await page.goto('/#/settings');
    await expect(trashRow).toBeVisible();
    await page.locator(`[data-psb="trash-purge-${RAW_ASSET_ID}"]`).click();
    await page.locator(`[data-psb="trash-purge-confirm-${RAW_ASSET_ID}"]`).click();
    await expect(page.locator('[data-psb="trash-empty"]')).toBeVisible();
    expect(existsSync(join(v2Root, '.trash', 'assets', RAW_ASSET_ID))).toBe(false);
  });

  test('版本差异与双保险正向还原：未提交改动自动快照并刷新界面状态', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWorkbench(page, '/#/settings');
    const beforeCommitCount = Number(await runGit(['rev-list', '--count', 'HEAD'], v2Root));

    // 先保存一次未提交改动，验证双保险还原会自动先提交快照
    const nameInput = page.locator('#settings-site-name');
    await expect(nameInput).toHaveValue('光影样站二版');
    await nameInput.fill('光影样站未提交草稿');
    const saveResponse = page.waitForResponse(
      (res) => res.url().includes('/api/save') && res.request().method() === 'POST',
    );
    const stateAfterSave = page.waitForResponse(
      (res) => res.url().includes('/api/state') && res.request().method() === 'GET',
    );
    await page.locator('[data-psb="settings-save"]').click();
    await saveResponse;
    await stateAfterSave;
    await expect(page.locator('[data-psb="settings-save-state"]')).toHaveAttribute(
      'data-tone',
      'ok',
    );
    await expect(nameInput).toHaveValue('光影样站未提交草稿');

    const shortInitial = initialCommitId.slice(0, 7);
    await page.locator(`[data-psb="settings-history-restore-${shortInitial}"]`).click();

    const modal = page.locator('[data-psb="timeline-restore-modal"]');
    await expect(modal).toBeVisible();
    await expect(page.locator('[data-psb="timeline-diff-files"]')).toContainText('project.json');
    await page.locator('[data-psb="timeline-restore-confirm"]').click();

    const resultBox = page.locator('[data-psb="timeline-restore-result"]');
    await expect(resultBox).toBeVisible();
    await expect(resultBox).toContainText('自动快照');
    await page.locator('[data-psb="timeline-restore-close"]').click();
    await expect(modal).toBeHidden();

    await expect(nameInput).toHaveValue('光影样站初始名');
    const afterCommitCount = Number(await runGit(['rev-list', '--count', 'HEAD'], v2Root));
    expect(afterCommitCount).toBe(beforeCommitCount + 2);
  });

  test('多语言端到端：启用英文、编辑页面与作品英文标题并构建验证英文导航（锁定 H1）', async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWorkbench(page, '/#/settings');

    // 1. 启用英文语言
    await selectUiOption(page, page.locator('[data-psb="site-locale-add-select"]'), 'en');
    await page.locator('[data-psb="site-locale-add-btn"]').click();
    await expect(page.locator('[data-psb="site-locale-row-en"]')).toBeVisible();
    const stateAfterSave = page.waitForResponse(
      (res) => res.url().includes('/api/state') && res.request().method() === 'GET',
    );
    await page.locator('[data-psb="settings-save"]').click();
    await expect(page.locator('[data-psb="settings-save"]')).toBeDisabled();
    await stateAfterSave;

    // 补充 About 页英文地址（新增语言仅自动初始化首页 index 地址）
    const addrRes = await apiPost<{ ok: boolean }>(
      request,
      `/api/content/page/${ABOUT_PAGE_ID}/address`,
      { locale: 'en', address: 'about-contact' },
    );
    expect(addrRes.ok).toBe(true);

    // 2. 在页面编辑器中填写 About 页英文标题
    await page.goto(`/#/pages/${ABOUT_PAGE_ID}`);
    await expect(page.locator('[data-psb="editor-edit-locale-en"]')).toBeVisible();
    await page.locator('[data-psb="editor-edit-locale-en"]').click();
    const pageTitleInput = page.locator('[data-psb="page-editor-title-input"]');
    await pageTitleInput.fill('About Studio EN');
    await page.locator('[data-psb="save-page"]').click();
    await expect(page.locator('[data-psb="editor-save-cluster"]')).toContainText('已保存');

    // 3. 在作品编辑器中填写英文作品标题
    await page.goto(`/#/works/${WORK_ID}`);
    await expect(page.locator('[data-psb="work-locale-tab-en"]')).toBeVisible();
    await page.locator('[data-psb="work-locale-tab-en"]').click();
    await page.locator('[data-psb="work-title-input"]').fill('Morning Light EN');
    await page.locator('[data-psb="work-save"]').click();
    await expect(page.locator('[data-psb="work-save-status"]')).toContainText('已保存');

    // 4. 触发真实站点构建（若自动构建仍在收尾则短暂重试），轮询直到预览产物落地并核验英文 HTML 的 <title> 与 <nav>
    await expect
      .poll(
        async () => {
          const buildRes = await apiPost<{
            ok: boolean;
            precondition?: { reason?: string };
            reason?: string;
          }>(request, '/api/build', {});
          if (buildRes.ok) {
            return 'started';
          }
          const reason = buildRes.precondition?.reason ?? buildRes.reason ?? '';
          return reason === 'build-in-progress' ? 'busy' : `err:${reason}`;
        },
        { timeout: 30_000, intervals: [500, 1000] },
      )
      .toBe('started');

    let aboutHtml = '';
    await expect
      .poll(
        async () => {
          const rawRes = await request.get('/api/preview/en/about-contact/index.html', {
            headers: { 'x-psb-token': studioToken },
          });
          if (rawRes.status() !== 200) {
            return '';
          }
          aboutHtml = await rawRes.text();
          return aboutHtml.includes('About Studio EN') ? 'ready' : '';
        },
        { timeout: 60_000, intervals: [500, 1000] },
      )
      .toBe('ready');

    expect(aboutHtml).toMatch(/<title[^>]*>[^<]*About Studio EN[^<]*<\/title>/iu);
    const navMatch = /<nav[\s\S]*?<\/nav>/iu.exec(aboutHtml);
    expect(navMatch, '英文产物中应包含 <nav>').not.toBeNull();
    expect(navMatch![0]).toContain('About Studio EN');
    expect(navMatch![0]).not.toContain('关于与联系');
  });

  test('统一回收站（作品 / 合集 / 页面）：分标签筛选、恢复与二步彻底删除', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. 创建一个临时合集与一个临时页面，并将它们与现有作品一起软删除进回收站（若前一用例构建仍在收尾则短暂重试）
    let colId = '';
    await expect
      .poll(
        async () => {
          const res = await apiPost<{
            ok: boolean;
            value?: { id: string };
            errorKind?: string;
          }>(request, '/api/content/collection', { name: '待测回收合集' });
          if (res.ok && res.value !== undefined) {
            colId = res.value.id;
            return 'ok';
          }
          return res.errorKind === 'locked' ? 'locked' : JSON.stringify(res);
        },
        { timeout: 15_000, intervals: [300, 600] },
      )
      .toBe('ok');

    const createdPage = await apiPost<{ ok: boolean; value?: { id: string } }>(
      request,
      '/api/content/page',
      { kind: 'custom', title: '待测回收页面', address: 'trash-demo-page' },
    );
    expect(createdPage.ok).toBe(true);
    const pageId = createdPage.value!.id;

    expect(
      (
        await apiPost<{ ok: boolean }>(request, `/api/content/work/${WORK_ID}/delete`, {
          confirm: true,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await apiPost<{ ok: boolean }>(request, `/api/content/collection/${colId}/delete`, {
          confirm: true,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await apiPost<{ ok: boolean }>(request, `/api/content/page/${pageId}/delete`, {
          confirm: true,
        })
      ).ok,
    ).toBe(true);

    // 2. 打开设置页统一回收站：核验本地提示与四类筛选标签
    await openWorkbench(page, '/#/settings');
    await expect(page.locator('[data-psb="trash-local-notice"]')).toBeVisible();
    await expect(page.locator('[data-psb="trash-tab-all"]')).toContainText('3');

    // 切到「作品」标签并恢复作品
    await page.locator('[data-psb="trash-tab-work"]').click();
    await expect(page.locator(`[data-psb="trash-row-${WORK_ID}"]`)).toBeVisible();
    await page.locator(`[data-psb="trash-restore-${WORK_ID}"]`).click();
    await expect(page.locator(`[data-psb="trash-row-${WORK_ID}"]`)).toBeHidden();
    expect(existsSync(join(v2Root, 'content', 'works', `${WORK_ID}.md`))).toBe(true);

    // 切到「合集」标签并恢复合集
    await page.locator('[data-psb="trash-tab-collection"]').click();
    await expect(page.locator(`[data-psb="trash-row-${colId}"]`)).toBeVisible();
    await page.locator(`[data-psb="trash-restore-${colId}"]`).click();
    await expect(page.locator(`[data-psb="trash-row-${colId}"]`)).toBeHidden();

    // 切到「页面」标签并恢复页面
    await page.locator('[data-psb="trash-tab-page"]').click();
    await expect(page.locator(`[data-psb="trash-row-${pageId}"]`)).toBeVisible();
    await page.locator(`[data-psb="trash-restore-${pageId}"]`).click();
    await expect(page.locator(`[data-psb="trash-row-${pageId}"]`)).toBeHidden();
    expect(existsSync(join(v2Root, 'content', 'pages', `${pageId}.md`))).toBe(true);

    // 3. 再次软删除该临时页面，刷新回收站后执行 2 步彻底删除
    expect(
      (
        await apiPost<{ ok: boolean }>(request, `/api/content/page/${pageId}/delete`, {
          confirm: true,
        })
      ).ok,
    ).toBe(true);
    await page.locator('[data-psb="trash-refresh-btn"]').click();
    await expect(page.locator(`[data-psb="trash-row-${pageId}"]`)).toBeVisible();
    await page.locator(`[data-psb="trash-purge-${pageId}"]`).click();
    await page.locator(`[data-psb="trash-purge-confirm-${pageId}"]`).click();
    await expect(page.locator(`[data-psb="trash-row-${pageId}"]`)).toBeHidden();
    expect(existsSync(join(v2Root, '.trash', 'content', 'pages', `${pageId}.md`))).toBe(false);
  });
});
