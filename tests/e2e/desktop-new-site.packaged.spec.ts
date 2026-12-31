/**
 * 安装包态新建站点 e2e（W16 F1-B 首片 / ADR-0088 D-246、D-247；W16 F1-03 返修）。
 *
 * 用 `pnpm --filter @psb/desktop package:dir` 的产物 `win-unpacked`，**整个复制到
 * 仓库外**的临时目录再跑：证明运行只看 `resources/`，不回读工具源码。受控风格族
 * 只复制进这份测试副本的 `resources/style-families`，生产风格登记不动。
 *
 * 本轮新增（ADR-0089）：
 * - PATH 上放一个会失败的假 git，新建仍成功 → 证明用的是随包 MinGit；
 * - 重命名 `resources/git` 后新建 → 明确失败、零残留；
 * - 桌面关闭后由独立外部进程跑 `resources/bin/psb.cmd`：check → content collection
 *   create（正式记录一笔提交）→ 随包 Git 查看历史 → 桌面重开读到同一修改；
 * - 设置页「AI 协作」卡片含本机站点目录与完整命令。
 */
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';

import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const RELEASE_ROOT = join(REPO_ROOT, 'apps', 'desktop', 'release');
const STYLE_FAMILIES = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const EXE_NAME = 'LightStudio.exe';

const apps: ElectronApplication[] = [];
let copyRoot = '';
let exePath = '';
/** 首个用例建好的站点，供外部命令接手用例复用（serial 模式下才有效）。 */
let handoffSiteRoot = '';
let handoffUserData = '';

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

/** 找最近一次 `package:dir` 的 win-unpacked；没有就跳过并给出明确命令。 */
function findPackagedDir(): string | null {
  if (!existsSync(RELEASE_ROOT)) {
    return null;
  }
  const candidates = readdirSync(RELEASE_ROOT)
    .map((name) => join(RELEASE_ROOT, name, 'win-unpacked'))
    .filter((dir) => existsSync(join(dir, EXE_NAME)));
  if (candidates.length === 0) {
    return null;
  }
  candidates.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return candidates[0] ?? null;
}

/** 安装包里随包 Git 的可执行位置（验收与测试都用它，不用系统 Git）。 */
function bundledGit(): string {
  return join(copyRoot, 'resources', 'git', 'cmd', 'git.exe');
}

/** 正式命令行入口（安装包内）。 */
function psbCmd(): string {
  return join(copyRoot, 'resources', 'bin', 'psb.cmd');
}

/**
 * 以**独立外部进程**跑 psb.cmd（不经桌面窗口）。Node 在 Windows 上不能直接 spawn
 * `.cmd`（需要 shell），这里交给系统 shell；参数由测试代码生成，路径全是临时目录。
 */
function runPsb(
  args: readonly string[],
  extraEnv: Record<string, string> = {},
): { status: number; stdout: string; stderr: string } {
  const command = `"${psbCmd()}" ${args.map((arg) => `"${arg}"`).join(' ')}`;
  const result = spawnSync(command, {
    shell: true,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180_000,
    env: { ...baseEnv(''), ...extraEnv },
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  const packaged = findPackagedDir();
  if (packaged === null) {
    return;
  }
  copyRoot = mkdtempSync(join(tmpdir(), 'psb-f1-03-packaged-'));
  cpSync(packaged, copyRoot, { recursive: true });
  // 写入仓内正式生产风格族（swiss-editorial / soft-minimal），验证纯资源目录可独立运行。
  cpSync(STYLE_FAMILIES, join(copyRoot, 'resources', 'style-families'), {
    recursive: true,
  });
  exePath = join(copyRoot, EXE_NAME);
});

test.afterAll(async () => {
  if (copyRoot !== '') {
    // Windows can still be releasing handles after the Electron process tree exits.
    await rm(copyRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  }
});

test.afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app !== undefined) {
      await closeApp(app);
    }
  }
});

test('安装包副本（仓外）新建 → 编辑保存 → 关闭 → 重开；随包 Git 首提交真实', async () => {
  test.skip(exePath === '', '没有 win-unpacked；先运行 pnpm --filter @psb/desktop package:dir');
  expect(copyRoot.startsWith(REPO_ROOT)).toBe(false);

  const siteRoot = mkdtempSync(join(tmpdir(), 'psb-f1-03-site-'));
  const userData = mkdtempSync(join(tmpdir(), 'psb-f1-03-userdata-'));
  // PATH 上只放一个必失败的假 git：如果应用没走随包 Git，新建一定失败。
  const fakeGitDir = mkdtempSync(join(tmpdir(), 'psb-f1-03-fakegit-'));
  cpSync(
    join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'where.exe'),
    join(fakeGitDir, 'git.exe'),
  );
  const env = {
    ...baseEnv(userData),
    PATH: fakeGitDir,
    PSB_DESKTOP_E2E_PICK_DIR: siteRoot,
  };
  // Keep the process working directory outside the installation copy removed by afterAll.
  const app = await electron.launch({ executablePath: exePath, args: [], cwd: userData, env });
  apps.push(app);
  const launcher = await app.firstWindow({ timeout: 120_000 });
  await expect(launcher).toHaveTitle('Light Studio · 光影工坊');
  expect(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged)).toBe(true);
  expect(await app.evaluate(() => process.defaultApp)).not.toBe(true);

  await launcher.locator('#site-name').fill('打包态站点');
  const [studio] = await Promise.all([
    app.waitForEvent('window', { timeout: 180_000 }),
    launcher.getByRole('button', { name: '新建站点' }).click(),
  ]);
  await expect(studio).toHaveTitle('Light Studio · 光影工坊', { timeout: 120_000 });
  await expect(studio.getByRole('list', { name: '工作台导航' })).toBeVisible({
    timeout: 120_000,
  });

  const project = JSON.parse(readFileSync(join(siteRoot, 'project.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  expect(project['schemaVersion']).toBe(2);
  expect(existsSync(join(siteRoot, '.agents', 'skills', 'psb-site', 'SKILL.md'))).toBe(true);
  expect(existsSync(join(siteRoot, '.agents', '_shared', 'version.json'))).toBe(true);

  // 用随包 Git 核对：恰一笔首提交、工作区干净、作者是应用身份。
  const bundled = bundledGit();
  const commits = execFileSync(bundled, ['log', '--format=%H'], {
    cwd: siteRoot,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter(Boolean);
  expect(commits).toHaveLength(1);
  expect(
    execFileSync(bundled, ['status', '--porcelain'], { cwd: siteRoot, encoding: 'utf8' }).trim(),
  ).toBe('');
  expect(
    execFileSync(bundled, ['log', '-1', '--format=%an|%ae'], {
      cwd: siteRoot,
      encoding: 'utf8',
    }).trim(),
  ).toBe('PSB 摄影建站工具|psb@localhost');

  // 设置页「AI 助手」单行跳转卡：直达 `#/ai`，验证 `--follow-active` 与一键复制。
  await studio
    .getByRole('list', { name: '工作台导航' })
    .getByRole('link', { name: '设置', exact: true })
    .click();
  await studio.locator('[data-psb="settings-tab-agent"]').click();
  await expect(studio.locator('[data-psb="settings-ai-section"]')).toBeVisible({ timeout: 30_000 });
  await studio.locator('[data-psb="settings-ai-redirect"]').click();
  await expect(studio.locator('[data-psb="ai-hub-page"]')).toBeVisible({ timeout: 30_000 });
  await expect(studio.locator('[data-psb="ai-config-snippet"]')).toContainText('--follow-active');
  await studio.locator('[data-psb="ai-copy-prompt-btn"]').click();
  await expect(studio.locator('[data-psb="ai-copy-prompt-btn"]')).toContainText('已复制');

  // 真实窗口操作：点「页面」直接进首页全屏编辑器，改标题并保存。
  await studio
    .getByRole('list', { name: '工作台导航' })
    .getByRole('link', { name: '页面' })
    .click();
  await studio.locator('[data-psb="editor-right-tab-page"]').click();
  await studio.locator('#page-editor-title').fill('打包态站点');
  await studio.locator('[data-psb="save-page"]').click();
  await expect(studio.getByText(/^已保存/u)).toBeVisible({ timeout: 30_000 });

  const rawSourceLocale = (project['site'] as Record<string, unknown> | undefined)?.[
    'sourceLocale'
  ];
  const sourceLocale = typeof rawSourceLocale === 'string' ? rawSourceLocale : 'zh';
  // 保存块页面后 Studio 会自动触发一次预览构建（写入 dist/.preview/<locale>/ 并持 .lock）；
  // 等构建完成并释放 .lock 后再关闭进程，避免 taskkill /F 中途截断留下孤立 .lock 影响下一用例。
  await expect
    .poll(
      () =>
        existsSync(join(siteRoot, 'dist', '.preview', sourceLocale, 'site-manifest.json')) &&
        !existsSync(join(siteRoot, '.lock')),
      { timeout: 60_000 },
    )
    .toBe(true);

  // 关闭后用同一 userData 重开：最近项目直接进同一站。
  await closeApp(app);
  apps.pop();
  const app2 = await electron.launch({
    executablePath: exePath,
    args: [],
    cwd: userData,
    env: baseEnv(userData),
  });
  apps.push(app2);
  const page2 = await app2.firstWindow({ timeout: 120_000 });
  await expect(page2).toHaveTitle('Light Studio · 光影工坊', { timeout: 120_000 });
  await page2.getByRole('list', { name: '工作台导航' }).getByRole('link', { name: '页面' }).click();
  await page2.locator('[data-psb="editor-right-tab-page"]').click();
  await expect(page2.locator('#page-editor-title')).toHaveValue('打包态站点');

  handoffSiteRoot = siteRoot;
  handoffUserData = userData;
});

test('桌面关闭后外部 psb.cmd 接手：check → 建合集 → 随包 Git 历史 → 桌面重开', async () => {
  test.skip(exePath === '', '没有 win-unpacked；先运行 pnpm --filter @psb/desktop package:dir');
  test.skip(handoffSiteRoot === '', '首个用例未建站（前一个用例失败或被跳过）');

  // 模拟「用户没有 Git 作者配置」：正式记录应回退到应用身份。
  const emptyConfigDir = mkdtempSync(join(tmpdir(), 'psb-f1-03-gitconfig-'));
  const globalConfig = join(emptyConfigDir, 'global.gitconfig');
  const systemConfig = join(emptyConfigDir, 'system.gitconfig');
  writeFileSync(globalConfig, '', 'utf8');
  writeFileSync(systemConfig, '', 'utf8');
  const cliEnv = {
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_SYSTEM: systemConfig,
    GIT_CONFIG_NOSYSTEM: '1',
  };

  const before = runPsb(['check', '--root', handoffSiteRoot], cliEnv);
  expect(before.status).toBe(0);
  expect(JSON.parse(before.stdout.trim()) as { ok: boolean }).toMatchObject({ ok: true });

  // 桌面的「保存」是草稿：只写文件、不记正式历史，所以此时工作区本来就有改动。
  const bundled = bundledGit();
  const dirtyBefore = execFileSync(bundled, ['status', '--porcelain'], {
    cwd: handoffSiteRoot,
    encoding: 'utf8',
  });
  expect(dirtyBefore).toContain('content/pages/');

  // v2 站点当前开放的受保护编辑：content collection create（取写锁 + 正式提交）。
  const edit = runPsb(['content', 'collection', 'create', '--root', handoffSiteRoot], cliEnv);
  expect(edit.status, edit.stderr).toBe(0);
  const editEnvelope = JSON.parse(edit.stdout.trim()) as {
    ok: boolean;
    value?: { id?: string; commit?: string };
  };
  expect(editEnvelope.ok).toBe(true);
  expect(editEnvelope.value?.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
  expect(editEnvelope.value?.commit).toMatch(/^[0-9a-f]{40,64}$/u);

  // 随包 Git 只读核对：历史变成两笔，最新一笔是应用身份，改动只含合集文件；
  // 正式入口没有给草稿页留下新的脏改动（相对编辑前的工作区不变）。
  const log = execFileSync(bundled, ['log', '--format=%H|%an|%ae'], {
    cwd: handoffSiteRoot,
    encoding: 'utf8',
  })
    .trim()
    .split('\n');
  expect(log).toHaveLength(2);
  expect(log[0]).toContain('PSB 摄影建站工具|psb@localhost');
  const dirtyAfter = execFileSync(bundled, ['status', '--porcelain'], {
    cwd: handoffSiteRoot,
    encoding: 'utf8',
  });
  expect(dirtyAfter).toBe(dirtyBefore);
  const shown = execFileSync(bundled, ['show', 'HEAD', '--', 'content/collections.json'], {
    cwd: handoffSiteRoot,
    encoding: 'utf8',
  });
  expect(shown).toContain('未命名合集');

  // 桌面重开：读到同一修改（合集树里出现外部进程建的未命名合集），页面标题仍在。
  const app = await electron.launch({
    executablePath: exePath,
    args: [],
    cwd: handoffUserData,
    env: baseEnv(handoffUserData),
  });
  apps.push(app);
  const page = await app.firstWindow({ timeout: 120_000 });
  await expect(page).toHaveTitle('Light Studio · 光影工坊', { timeout: 120_000 });
  await page
    .getByRole('list', { name: '工作台导航' })
    .getByRole('link', { name: '合集管理' })
    .click();
  await expect(page.getByRole('tree', { name: '合集树' })).toContainText('未命名合集', {
    timeout: 30_000,
  });
  await page.getByRole('list', { name: '工作台导航' }).getByRole('link', { name: '页面' }).click();
  await page.locator('[data-psb="editor-right-tab-page"]').click();
  await expect(page.locator('#page-editor-title')).toHaveValue('打包态站点');
});

test('安装包失败保护：取消 / 非空 / 已有站点 / 随包 Git 不可用', async () => {
  test.skip(exePath === '', '没有 win-unpacked；先运行 pnpm --filter @psb/desktop package:dir');

  const userData = mkdtempSync(join(tmpdir(), 'psb-f1-03-userdata-fail-'));
  const nonEmpty = mkdtempSync(join(tmpdir(), 'psb-f1-03-nonempty-'));
  writeFileSync(join(nonEmpty, 'keep.txt'), 'user-bytes');
  const existing = mkdtempSync(join(tmpdir(), 'psb-f1-03-existing-'));
  writeFileSync(join(existing, 'project.json'), '{"schemaVersion":2}\n');
  const noGitRoot = mkdtempSync(join(tmpdir(), 'psb-f1-03-nogit-'));

  const app = await electron.launch({
    executablePath: exePath,
    args: [],
    cwd: userData,
    env: baseEnv(userData),
  });
  apps.push(app);
  const page = await app.firstWindow({ timeout: 120_000 });
  const create = page.getByRole('button', { name: '新建站点' });
  await page.locator('#site-name').fill('打包态失败保护站');
  await expect(create).toBeEnabled();

  await app.evaluate((_electronApi, value) => {
    process.env.PSB_DESKTOP_E2E_PICK_DIR = value;
  }, '__cancel__');
  await create.click();
  await expect(page.getByText('已取消，可以继续选择。')).toBeVisible();
  await expect(create).toBeEnabled();

  await app.evaluate((_electronApi, value) => {
    process.env.PSB_DESKTOP_E2E_PICK_DIR = value;
  }, nonEmpty);
  await create.click();
  await expect(page.getByRole('alert')).toContainText('不是空的');
  expect(readFileSync(join(nonEmpty, 'keep.txt'), 'utf8')).toBe('user-bytes');

  await app.evaluate((_electronApi, value) => {
    process.env.PSB_DESKTOP_E2E_PICK_DIR = value;
  }, existing);
  await create.click();
  await expect(page.getByRole('alert')).toContainText('已经是站点');
  expect(readFileSync(join(existing, 'project.json'), 'utf8')).toBe('{"schemaVersion":2}\n');

  // 随包 Git 不可用：临时移走 resources/git，新建必须明确失败且零残留。
  // 只改这份仓外测试副本，不动真实安装与源码。
  const bundledDir = join(copyRoot, 'resources', 'git');
  const parkedDir = join(copyRoot, 'resources', 'git.parked');
  await app.evaluate(
    (_electronApi, input) => {
      process.env.PSB_DESKTOP_E2E_PICK_DIR = input.pick;
      process.env.PSB_GIT_EXECUTABLE = input.missing;
    },
    { pick: noGitRoot, missing: join(bundledDir, 'cmd', 'git.exe') },
  );
  renameSync(bundledDir, parkedDir);
  try {
    await create.click();
    await expect(page.getByRole('alert')).toContainText('安装包自带的 Git 组件不可用', {
      timeout: 120_000,
    });
  } finally {
    renameSync(parkedDir, bundledDir);
  }
  expect(readdirSync(noGitRoot)).toEqual([]);
  expect(existsSync(join(noGitRoot, '.lock'))).toBe(false);
});
