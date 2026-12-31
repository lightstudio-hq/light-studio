/**
 * 桌面首启新建站点 e2e（W16 F1-B 首片 / ADR-0088）。
 *
 * 走**开发态真实链路**：`_electron.launch` 起已构建的 `apps/desktop`，没有
 * `--project`、没有最近项目 → 启动页；点「新建站点」后壳经 `scripts/psb.mjs`
 * 调同一个 `runInit`，再起 API + Vite 进 Studio。
 *
 * 原生目录选择器无法被 Playwright 驱动，主进程提供 `PSB_DESKTOP_E2E_PICK_DIR`
 * 替身（值 `__cancel__` 模拟取消）；选完目录之后的校验、初始化、起会话、错误
 * 映射都是生产代码。真实点击与真实初始化进程仍照常发生。
 *
 * 覆盖：新建→编辑保存→关闭→重开；取消、非空目录、已有站点、搭配资源缺失、
 * 无 Git 中途失败（目标回滚、零 .lock）。`--project` 不回归由
 * `desktop-shell.spec.ts` 覆盖。
 */
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const APP_DIR = join(REPO_ROOT, 'apps', 'desktop');
const TMP_ROOT = join(REPO_ROOT, 'tests', '.tmp', 'desktop-new-site');
const STYLE_FAMILIES = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const ELECTRON_EXE = createRequire(join(APP_DIR, 'package.json'))('electron') as string;

const apps: ElectronApplication[] = [];

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

async function closeApp(app: ElectronApplication): Promise<void> {
  const pid = app.process().pid;
  if (pid !== undefined) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  }
  await Promise.race([app.close().catch(() => undefined), sleep(5_000)]);
}

function baseEnv(userData: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  env.PSB_DESKTOP_USER_DATA = userData;
  return env;
}

function freshDir(label: string): string {
  const dir = join(TMP_ROOT, label);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function launchLauncher(
  label: string,
  extraEnv: Record<string, string> = {},
): Promise<{ app: ElectronApplication; page: Page; userData: string }> {
  const userData = mkdtempSync(join(TMP_ROOT, `userdata-${label}-`));
  const app = await electron.launch({
    executablePath: ELECTRON_EXE,
    args: [APP_DIR],
    cwd: REPO_ROOT,
    env: { ...baseEnv(userData), ...extraEnv },
  });
  apps.push(app);
  const page = await app.firstWindow({ timeout: 120_000 });
  await expect(page).toHaveTitle('Light Studio · 光影工坊');
  await expect(page.getByRole('button', { name: /新建站点/u })).toBeVisible();
  await expect(page.getByRole('button', { name: /打开站点/u })).toBeVisible();
  return { app, page, userData };
}

/** 替身替的是「用户在原生对话框里选了什么」；之后的链路全是生产代码。 */
async function setPick(app: ElectronApplication, dir: string): Promise<void> {
  await app.evaluate((_electronApi, value) => {
    process.env.PSB_DESKTOP_E2E_PICK_DIR = value;
  }, dir);
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
  mkdirSync(TMP_ROOT, { recursive: true });
});

test.afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app !== undefined) {
      await closeApp(app);
    }
  }
});

test('首启新建站点 → 编辑保存 → 关闭 → 最近项目重开', async () => {
  const root = freshDir('site-success');
  // 阶段 3-1：启动页默认选中「瑞士编排画册」，使用仓库真实已准入风格库。
  const { app, page, userData } = await launchLauncher('success');
  await setPick(app, root);

  // 阶段 U2：网站名称必填且空值时禁用创建、提示红字；填写后正常创建且不以文件夹名替代。
  const createBtn = page.getByRole('button', { name: /新建站点/u });
  const nameInput = page.locator('#site-name');
  await nameInput.fill('');
  await nameInput.blur();
  await expect(page.locator('#site-name-error')).toBeVisible();
  await expect(createBtn).toBeDisabled();
  await nameInput.fill('山海光影集');
  await expect(createBtn).toBeEnabled();

  const [studio] = await Promise.all([
    app.waitForEvent('window', { timeout: 180_000 }),
    createBtn.click(),
  ]);
  await expect(studio).toHaveTitle('Light Studio · 光影工坊', { timeout: 120_000 });
  // 阶段 3-1：无框一体化主窗移除原生「文件/视图」菜单条，默认选中「瑞士编排画册」生成 5 个页面。
  const hasMenuBar = await app.evaluate(({ Menu }) => Menu.getApplicationMenu() !== null);
  expect(hasMenuBar).toBe(false);
  await expect(studio.locator('[data-psb="topbar"]')).toBeVisible({ timeout: 120_000 });
  await expect(studio.locator('[data-psb="drawer-trigger"]')).toContainText('待检查');

  // 新站是 v2，有默认「摄影作品集」页面（5 页）、随站 Skill 与版本清单。
  const project = readJson(join(root, 'project.json'));
  expect(project['schemaVersion']).toBe(2);
  expect((project['site'] as Record<string, unknown>)['name']).toBe('山海光影集');
  const pages = readdirSync(join(root, 'content', 'pages')).filter((name) => name.endsWith('.md'));
  expect(pages).toHaveLength(5);
  expect(existsSync(join(root, '.agents', 'skills', 'psb-site', 'SKILL.md'))).toBe(true);
  expect(existsSync(join(root, '.agents', '_shared', 'version.json'))).toBe(true);

  // 站点自己的真实 Git 首提交（不是壳伪造的空历史）。
  const commits = git(root, ['log', '--format=%H']).trim().split('\n').filter(Boolean);
  expect(commits).toHaveLength(1);
  expect(git(root, ['status', '--porcelain']).trim()).toBe('');

  // 真实窗口操作：点「页面」直接进入首页全屏编辑器 → 改标题 → 保存 → 退回外壳切设置页。
  const nav = studio.getByRole('list', { name: '工作台导航' });
  await expect(nav).toBeVisible({ timeout: 120_000 });
  await nav.getByRole('link', { name: '页面', exact: true }).click();
  await expect(studio.locator('[data-psb="editor-back"]')).toContainText('退出编辑');
  await expect(studio.locator('[data-psb="builder-page-switcher"]')).toContainText('首页');
  await expect(studio.locator('[data-psb="editor-right-tab-page"]')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const title = studio.locator('#page-editor-title');
  await expect(title).toHaveValue('首页');
  await title.fill('我的第一站');
  await studio.locator('[data-psb="save-page"]').click();
  await expect(studio.getByText(/^已保存/u)).toBeVisible({ timeout: 30_000 });
  await studio.locator('[data-psb="editor-back"]').click();

  // 设置页「AI 助手」单行跳转卡：点击直达 `#/ai` 接入向导。
  await nav.getByRole('link', { name: '设置', exact: true }).click();
  await studio.locator('[data-psb="settings-tab-agent"]').click();
  await expect(studio.locator('[data-psb="settings-ai-section"]')).toBeVisible({ timeout: 30_000 });
  await studio.locator('[data-psb="settings-ai-redirect"]').click();
  await expect(studio.locator('[data-psb="ai-hub-page"]')).toBeVisible({ timeout: 30_000 });
  await expect(studio.locator('[data-psb="ai-config-snippet"]')).toContainText('--follow-active');

  // 最近项目已落盘后再关，保证重开走「最近项目」而不是启动页。
  await expect
    .poll(() => {
      try {
        const entries = JSON.parse(readFileSync(join(userData, 'recent.json'), 'utf8')) as unknown;
        return Array.isArray(entries)
          ? ((entries[0] as Record<string, unknown> | undefined)?.['root'] ?? null)
          : null;
      } catch {
        return null;
      }
    })
    .toBe(root);
  await closeApp(app);
  apps.pop();

  // 重开：同一 userData、无 --project → 直接进同一个站（不是启动页）。
  const app2 = await electron.launch({
    executablePath: ELECTRON_EXE,
    args: [APP_DIR],
    cwd: REPO_ROOT,
    env: baseEnv(userData),
  });
  apps.push(app2);
  const page2 = await app2.firstWindow({ timeout: 120_000 });
  await expect(page2).toHaveTitle('Light Studio · 光影工坊', { timeout: 120_000 });
  await expect(page2.getByRole('list', { name: '工作台导航' })).toBeVisible({
    timeout: 120_000,
  });
  await page2.getByRole('list', { name: '工作台导航' }).getByRole('link', { name: '页面' }).click();
  // 重开后点「页面」直接进首页编辑器，右栏「页面」页签里核对持久化结果；同时验证 getRecentProjects。
  await page2.locator('[data-psb="editor-right-tab-page"]').click();
  await expect(page2.locator('[data-psb="builder-page-switcher"]')).toContainText('我的第一站');
  await expect(page2.locator('#page-editor-title')).toHaveValue('我的第一站');
  const recents = await page2.evaluate(() =>
    (
      window.psbDesktop as unknown as {
        getRecentProjects?: () => Promise<readonly { root: string; name: string }[]>;
      }
    )?.getRecentProjects?.(),
  );
  expect(Array.isArray(recents)).toBe(true);
  expect(recents?.[0]?.root).toBe(root);
});

test('失败保护：取消 / 非空 / 已有站点 / 无风格族 / 无 Git 中途失败', async () => {
  const { app, page } = await launchLauncher('failures', {
    PSB_PRODUCTION_STYLE_FAMILIES: STYLE_FAMILIES,
  });
  const create = page.getByRole('button', { name: /新建站点/u });
  await page.locator('#site-name').fill('失败保护测试站');
  await expect(create).toBeEnabled();

  // 1. 取消：留在启动页，按钮恢复可用。
  await setPick(app, '__cancel__');
  await create.click();
  await expect(page.getByText('已取消，可以继续选择。')).toBeVisible();
  await expect(create).toBeEnabled();

  // 2. 非空目录：拒绝且用户字节原样。
  const nonEmpty = freshDir('non-empty');
  writeFileSync(join(nonEmpty, 'keep.txt'), 'user-bytes');
  await setPick(app, nonEmpty);
  await create.click();
  await expect(page.getByRole('alert')).toContainText('不是空的');
  expect(readFileSync(join(nonEmpty, 'keep.txt'), 'utf8')).toBe('user-bytes');
  expect(existsSync(join(nonEmpty, 'project.json'))).toBe(false);

  // 3. 已有站点：引导到「打开站点」，不覆盖。
  const existing = freshDir('existing');
  writeFileSync(join(existing, 'project.json'), '{"schemaVersion":2}\n');
  await setPick(app, existing);
  await create.click();
  await expect(page.getByRole('alert')).toContainText('已经是站点');
  expect(readFileSync(join(existing, 'project.json'), 'utf8')).toBe('{"schemaVersion":2}\n');

  // 4. 搭配资源缺失：默认生产库没有 approved 族，init 在写盘前停止。
  const noStyle = freshDir('no-style');
  await app.evaluate((_api, directory) => {
    process.env.PSB_PRODUCTION_STYLE_FAMILIES = directory;
  }, freshDir('empty-resource-catalog'));
  await page.locator('[data-template="swiss-editorial-portfolio"]').click();
  await setPick(app, noStyle);
  await create.click();
  await expect(page.getByRole('alert')).toContainText('所选搭配的资源缺失或未通过检查', {
    timeout: 120_000,
  });
  expect(readdirSync(noStyle)).toEqual([]);

  // 5. 无 Git：骨架写完后首提交失败 → init 回滚；目标为空、无 .lock。
  //    只替换本进程的 PATH，不改系统 PATH / Git 配置。
  const noGit = freshDir('no-git');
  const emptyPath = freshDir('empty-path');
  await app.evaluate(
    (_electronApi, input) => {
      process.env.PSB_PRODUCTION_STYLE_FAMILIES = input.styleFamilies;
      process.env.PATH = input.emptyPath;
    },
    { styleFamilies: STYLE_FAMILIES, emptyPath },
  );
  await page.locator('[data-template="blank"]').click();
  await setPick(app, noGit);
  await create.click();
  await expect(page.getByRole('alert')).toContainText('找不到或无法执行 Git', {
    timeout: 120_000,
  });
  expect(readdirSync(noGit)).toEqual([]);
  expect(existsSync(join(noGit, '.lock'))).toBe(false);

  // 启动页仍然可继续操作。
  await expect(create).toBeEnabled();
  await expect(page.getByRole('button', { name: /打开站点/u })).toBeEnabled();
});

function buildSimpleTarGz(entries: ReadonlyArray<{ path: string; content: string }>): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.content, 'utf8');
    const header = Buffer.alloc(512, 0);
    Buffer.from(entry.path, 'utf8').copy(header, 0, 0, 100);
    Buffer.from('0000644\0', 'ascii').copy(header, 100);
    Buffer.from('0000000\0', 'ascii').copy(header, 108);
    Buffer.from('0000000\0', 'ascii').copy(header, 116);
    Buffer.from(`${body.length.toString(8).padStart(11, '0')}\0`, 'ascii').copy(header, 124);
    Buffer.from('00000000000\0', 'ascii').copy(header, 136);
    Buffer.from('        ', 'ascii').copy(header, 148);
    header[156] = '0'.charCodeAt(0);
    Buffer.from('ustar\0', 'ascii').copy(header, 257);
    Buffer.from('00', 'ascii').copy(header, 263);
    let sum = 0;
    for (let i = 0; i < 512; i += 1) {
      sum += header[i]!;
    }
    Buffer.from(`${sum.toString(8).padStart(6, '0')}\0 `, 'ascii').copy(header, 148);
    chunks.push(header);
    if (body.length > 0) {
      chunks.push(body);
      const pad = (512 - (body.length % 512)) % 512;
      if (pad > 0) {
        chunks.push(Buffer.alloc(pad, 0));
      }
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(chunks));
}

test('桌面启动页：搭配预览、目录三态即时校验与 .tar.gz 备份恢复直开工作台', async () => {
  const { app, page } = await launchLauncher('u2-restore', {
    PSB_PRODUCTION_STYLE_FAMILIES: STYLE_FAMILIES,
  });

  // 1. 搭配结构预览弹窗与切换（默认已选中 swiss-editorial-portfolio，预览并改用 soft-minimal-gallery）
  await page.locator('[data-preview-template="soft-minimal-gallery"]').click();
  await expect(page.locator('#tpl-preview-dialog')).toBeVisible();
  await expect(page.locator('#tpl-preview-pages')).toContainText('画廊首页');
  await page.locator('#tpl-preview-apply').click();
  await expect(page.locator('#tpl-preview-dialog')).toBeHidden();
  await expect(page.locator('#site-template')).toHaveValue('soft-minimal-gallery');

  // 2. 目录三态即时检查：非空红标拦截 → 已有站点黄标提醒 → 清除恢复
  await page.locator('#site-name').fill('目录预检测试站');
  const nonEmpty = freshDir('precheck-non-empty');
  writeFileSync(join(nonEmpty, 'file.txt'), 'keep');
  await setPick(app, nonEmpty);
  await page.locator('#pick-dir').click();
  await expect(page.locator('#dir-status')).toHaveClass(/is-danger/u);
  await expect(page.locator('#create')).toBeDisabled();

  const existing = freshDir('precheck-existing');
  writeFileSync(
    join(existing, 'project.json'),
    JSON.stringify({ schemaVersion: 2, site: { name: '已有测试站点' } }),
  );
  await setPick(app, existing);
  await page.locator('#pick-dir').click();
  await expect(page.locator('#dir-status')).toHaveClass(/is-warn/u);
  await expect(page.locator('#open-existing-dir')).toBeVisible();
  await expect(page.locator('#create')).toBeDisabled();

  await page.locator('#clear-dir').click();
  await expect(page.locator('#create')).toBeEnabled();

  // 3. 从无 .git/ 的 .tar.gz 备份包恢复并自动建史直入工作台
  const archiveDir = freshDir('backup-src');
  const archivePath = join(archiveDir, 'site-backup.tar.gz');
  const restoreTarget = freshDir('restored-site');
  writeFileSync(
    archivePath,
    buildSimpleTarGz([
      {
        path: 'project.json',
        content: JSON.stringify({
          schemaVersion: 2,
          site: {
            name: '云端迁回影集',
            author: '林晚',
            sourceLocale: 'zh',
            locales: ['zh'],
          },
          pages: { order: [], items: {} },
          collections: { order: [], items: {} },
          navigation: { top: [], footer: [] },
        }),
      },
      {
        path: 'content/pages/home.md',
        content: '---\ntitle: 首页\nslug: index\n---\n\n欢迎来到云端迁回影集。\n',
      },
    ]),
  );

  await app.evaluate(
    (_electronApi, input) => {
      process.env.PSB_DESKTOP_E2E_PICK_BACKUP = input.archive;
      process.env.PSB_DESKTOP_E2E_PICK_DIR = input.target;
    },
    { archive: archivePath, target: restoreTarget },
  );

  await page.locator('#restore').click();
  await expect(page.locator('#restore-dialog')).toBeVisible();
  await page.locator('#restore-pick-archive').click();
  await page.locator('#restore-pick-dir').click();
  await expect(page.locator('#restore-dir-status')).toHaveClass(/is-ok/u);

  const [studio] = await Promise.all([
    app.waitForEvent('window', { timeout: 180_000 }),
    page.locator('#restore-submit').click(),
  ]);
  await expect(studio).toHaveTitle('Light Studio · 光影工坊', { timeout: 120_000 });
  await expect(studio.getByRole('list', { name: '工作台导航' })).toBeVisible({ timeout: 120_000 });
  expect(existsSync(join(restoreTarget, '.git', 'HEAD'))).toBe(true);
});
