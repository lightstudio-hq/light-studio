/**
 * 桌面壳 e2e（Wave 8 S2）。
 *
 * 用 Playwright `_electron.launch` 起**已构建**的 `apps/desktop`（`pnpm test:desktop`
 * 会先 build），覆盖四件事：起窗与桥、`--project` 自动打开、拖拽导入、reveal 的
 * 根内放行/根外拒绝，以及单实例。默认的 `pnpm test:e2e` 用 testIgnore 排除本文件，
 * CI 不跑 Electron。
 *
 * 拖拽这条走 CDP `Input.dispatchDragEvent` 注入真实文件路径，让 Electron 的
 * `webUtils.getPathForFile` 拿到 OS 路径；若 CDP 在某个 Electron 版本上不可用，
 * 测试会失败而不是静默改成假桩（覆盖差异需要显式记录）。
 */
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const APP_DIR = join(REPO_ROOT, 'apps', 'desktop');
const FIXTURE_DIR = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const TMP_ROOT = join(REPO_ROOT, 'tests', '.tmp', 'desktop-e2e');
const PROJECT_DIR = join(TMP_ROOT, 'project');
const ELECTRON_EXE = createRequire(join(APP_DIR, 'package.json'))('electron') as string;

const apps: ElectronApplication[] = [];

/** 测试在主进程里留下的通知桩（S3 通知用例）。 */
interface NotifyProbe {
  __psbNotifyShown?: { title: string; body: string }[];
  __psbNotifyClick?: (() => void) | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

/**
 * 关壳并保证测试进程树一定回收。
 *
 * 开发模式下壳会再拉 API + Vite；先 `app.close()` 偶尔会让 Electron 先退出、
 * 子进程被挂到别处，随后按壳 pid 的 `/T` 就杀不到它们（Playwright worker 会被
 * 这些孤儿进程的句柄拖住）。所以这里趁壳还活着直接杀整棵树，再让 Playwright
 * 断开连接。只有测试自己 launch 的 Electron 会被杀，不碰常驻服务。
 */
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

function userDataFor(label: string): string {
  return mkdtempSync(join(TMP_ROOT, `userdata-${label}-`));
}

/** 共用同一 userData 的第二个实例（单实例锁落在 userData 上）。 */
function launchSecond(userData: string): ChildProcess {
  return spawn(ELECTRON_EXE, [APP_DIR], {
    cwd: REPO_ROOT,
    env: baseEnv(userData),
    stdio: 'ignore',
    windowsHide: true,
  });
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
  return new Promise<number | null>((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      child.kill();
      rejectExit(new Error(`第二个实例 ${String(timeoutMs)}ms 内没有退出`));
    }, timeoutMs);
    child.once('exit', (exitCode) => {
      clearTimeout(timer);
      resolveExit(exitCode);
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      rejectExit(error);
    });
  });
}

function isWindowVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false,
  );
}

async function launchApp(
  label: string,
): Promise<{ app: ElectronApplication; page: Page; userData: string }> {
  const userData = userDataFor(label);
  const app = await electron.launch({
    executablePath: ELECTRON_EXE,
    args: [APP_DIR, '--project', PROJECT_DIR],
    cwd: REPO_ROOT,
    env: baseEnv(userData),
  });
  apps.push(app);
  const page = await app.firstWindow({ timeout: 120_000 });
  await expect(page).toHaveTitle('Light Studio · 光影工坊', { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => typeof window.psbDesktop)).toBe('object');
  await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible({ timeout: 120_000 });
  // 自动开项目完成的标志：概览读到了夹具的项目名（5 件作品由 /api/state 聚合）。
  await expect(page.getByText('典型样本').first()).toBeVisible({ timeout: 120_000 });
  return { app, page, userData };
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  rmSync(PROJECT_DIR, { recursive: true, force: true });
  cpSync(FIXTURE_DIR, PROJECT_DIR, { recursive: true });
  rmSync(join(PROJECT_DIR, '.studio'), { recursive: true, force: true });
  const git = (args: string[]): void => {
    execFileSync('git', args, { cwd: PROJECT_DIR, stdio: 'ignore' });
  };
  const identity = ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid'];
  git(['init', '-q']);
  git([...identity, 'add', '-A']);
  git([...identity, 'commit', '-q', '-m', 'fixture']);
});

test.afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app !== undefined) {
      await closeApp(app);
    }
  }
});

test('起窗：标题正确、preload 桥存在，--project 自动打开夹具项目', async () => {
  const { app, page } = await launchApp('open');
  const nav = page.getByRole('list', { name: '工作台导航' });
  // Wave 2 含模板库、AI 建站助手与原型工坊：左侧主导航共 10 项（router.ts ROUTE_ORDER）。
  await expect(nav.getByRole('link')).toHaveCount(10);
  await expect(nav.locator('a[href="#/prototypes"]')).toBeVisible();
  // 无原生菜单条、42px L 形一体化顶栏与初始「待检查」真实检查入口，运行检查后更新状态。
  expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu() !== null)).toBe(false);
  await expect(page.locator('[data-psb="topbar"]')).toBeVisible();
  const checkTrigger = page.locator('[data-psb="drawer-trigger"]');
  await expect(checkTrigger).toContainText('待检查');
  await checkTrigger.click();
  await expect(page.locator('[data-psb="drawer"]')).toHaveAttribute('data-open', 'true');
  await page.locator('[data-psb="run-check"]').click();
  await expect(checkTrigger).not.toContainText('待检查', { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-psb="drawer"]')).toHaveAttribute('data-open', 'false');
  // 统一照片与作品工作台灯箱遮罩隔离：打开大图时遮罩覆盖中心视口，无底层卡片或详情卡穿透。
  await nav.getByRole('link', { name: '照片与作品', exact: true }).click();
  await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
  await page.locator('[data-psb="media-tile"]').first().click();
  await page.locator('[data-psb="media-open-lightbox"]').click();
  const lightbox = page.locator('[data-psb="media-lightbox"]');
  await expect(lightbox).toBeVisible();
  const centerInsideLightbox = await page.evaluate(() => {
    const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    return hit !== null && hit.closest('[data-psb="media-lightbox"]') !== null;
  });
  expect(centerInsideLightbox).toBe(true);
  await page.keyboard.press('Escape');
  await expect(lightbox).toBeHidden();
  await expect(page.locator('[data-psb="media-tab-all"] .media-seg-cnt')).toHaveText('5');
  await expect(page.locator('[data-psb="media-tile"]')).toHaveCount(5);
});

test('拖拽：CDP 注入项目内图片路径 → 导入页扫描到 11 张', async () => {
  const { page } = await launchApp('drop');
  const nav = page.getByRole('list', { name: '工作台导航' });
  await nav.getByRole('link', { name: '导入照片', exact: true }).click();
  await expect(page.getByRole('heading', { name: '导入照片', exact: true })).toBeVisible();

  const dropzone = page.locator('[data-psb="import-dropzone"]');
  await expect(dropzone).toBeVisible();
  const box = await dropzone.boundingBox();
  if (box === null) {
    throw new Error('拖拽区没有布局盒');
  }
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const assetDir = join(PROJECT_DIR, 'assets', 'originals');
  const assetFile = readdirSync(assetDir).find((name) => name.endsWith('.png'));
  if (assetFile === undefined) {
    throw new Error('夹具里没有 PNG 素材');
  }
  const assetPath = join(assetDir, assetFile);

  const cdp = await page.context().newCDPSession(page);
  const data = {
    items: [{ mimeType: 'text/plain', data: '' }],
    files: [assetPath],
    dragOperationsMask: 1,
  };
  try {
    await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data });
    await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data });
    await cdp.send('Input.dispatchDragEvent', { type: 'drop', x, y, data });

    // 路径由 webUtils.getPathForFile 从真实 drag 数据里取；目录收敛到 assets/originals。
    await expect(page.locator('#imp-top-meta')).toHaveText(assetDir, { timeout: 120_000 });
    await expect(page.locator('[data-ifilt="all"]')).toContainText('全部 (11)', {
      timeout: 120_000,
    });
  } finally {
    await cdp.detach().catch(() => undefined);
  }
});

test('reveal：根内素材放行到 shell.showItemInFolder，根外路径拒绝', async () => {
  const { app, page } = await launchApp('reveal');
  await app.evaluate(({ shell }) => {
    const scope = globalThis as typeof globalThis & { __psbRevealCalls?: string[] };
    scope.__psbRevealCalls = [];
    shell.showItemInFolder = (target: string) => {
      scope.__psbRevealCalls?.push(target);
    };
  });

  const relative = join(
    'assets',
    'originals',
    readdirSync(join(PROJECT_DIR, 'assets', 'originals'))[0] ?? '',
  );
  await expect
    .poll(() => page.evaluate((target) => window.psbDesktop?.revealInFolder(target), relative))
    .toBe(true);

  const insideCalls = await app.evaluate(() => {
    const scope = globalThis as typeof globalThis & { __psbRevealCalls?: string[] };
    return scope.__psbRevealCalls ?? [];
  });
  expect(insideCalls).toHaveLength(1);
  expect(insideCalls[0]?.endsWith(relative)).toBe(true);

  const outside = join(process.env.WINDIR ?? 'C:\\Windows', 'notepad.exe');
  await expect
    .poll(() => page.evaluate((target) => window.psbDesktop?.revealInFolder(target), outside))
    .toBe(false);

  const afterCalls = await app.evaluate(() => {
    const scope = globalThis as typeof globalThis & { __psbRevealCalls?: string[] };
    return scope.__psbRevealCalls ?? [];
  });
  expect(afterCalls).toHaveLength(1);
});

test('单实例：同一 userData 再起一个进程立即退出，首窗还在', async () => {
  // launchApp 返回它实际使用的 userData；第二个进程必须共用它才会撞单实例锁。
  const { page, userData } = await launchApp('single');
  const code = await waitForExit(launchSecond(userData), 30_000);
  expect(code).toBe(0);
  await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible();
});

test('托盘：关窗只隐藏不退出，第二个实例把窗口唤回', async () => {
  const { app, page, userData } = await launchApp('tray');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
  });
  // 关窗被 close 拦截 → hide；进程仍在（还能 evaluate），说明走的是托盘路径。
  await expect.poll(() => isWindowVisible(app)).toBe(false);
  const code = await waitForExit(launchSecond(userData), 30_000);
  expect(code).toBe(0);
  await expect.poll(() => isWindowVisible(app)).toBe(true);
  await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible();
});

test('协议激活（D-166 / D-322）：第二实例带 light-studio:// 参数把收进托盘的窗口唤回', async () => {
  // 真实 toast 点击无法自动化；这里验证协议激活链路的接收端——Windows 把
  // 通知中心点击转成 shell 打开 light-studio://，落到壳上是第二次启动带该参数。
  const { app, page, userData } = await launchApp('protocol');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
  });
  await expect.poll(() => isWindowVisible(app)).toBe(false);
  const second = spawn(ELECTRON_EXE, [APP_DIR, 'light-studio://build-done'], {
    cwd: REPO_ROOT,
    env: baseEnv(userData),
    stdio: 'ignore',
    windowsHide: true,
  });
  const code = await waitForExit(second, 30_000);
  expect(code).toBe(0);
  await expect.poll(() => isWindowVisible(app)).toBe(true);
  await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible();
});

test('通知：窗口隐藏时构建完成才通知，点击回到窗口', async () => {
  const { app, page } = await launchApp('notify');
  // Notification 导出不可替换（getter），改桩原型：show 只记录，不发真 toast；
  // on 捕获 click，测试里直接调用回调来验证「点击聚焦」。
  await app.evaluate(({ Notification }) => {
    const scope = globalThis as unknown as NotifyProbe;
    scope.__psbNotifyShown = [];
    scope.__psbNotifyClick = null;
    Object.defineProperty(Notification.prototype, 'show', {
      configurable: true,
      writable: true,
      value(this: { title: string; body: string }) {
        scope.__psbNotifyShown?.push({ title: this.title, body: this.body });
      },
    });
    Object.defineProperty(Notification.prototype, 'on', {
      configurable: true,
      writable: true,
      value(event: string, listener: () => void) {
        if (event === 'click') {
          scope.__psbNotifyClick = listener;
        }
      },
    });
  });

  // 窗口可见：调桥不弹通知。
  expect(await page.evaluate(() => window.psbDesktop?.notifyBuildDone() ?? false)).toBe(false);
  await expect
    .poll(() =>
      app.evaluate(() => (globalThis as unknown as NotifyProbe).__psbNotifyShown?.length ?? 0),
    )
    .toBe(0);

  // 隐藏窗口后走真实构建：SSE task.done → StudioApp 调桥 → 通知。
  await page
    .getByRole('list', { name: '工作台导航' })
    .getByRole('link', { name: '发布', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: '预览与发布', exact: true })).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.hide();
  });
  // 窗口已隐藏，Playwright 的可见性检查会拦住 click；直接触发 DOM click，
  // 模拟「用户点了构建之后把窗口收进托盘」。
  await page.evaluate(() => {
    const button = document.querySelector('[data-psb="preview-build-btn"]');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('没有构建预览按钮');
    }
    button.click();
  });
  await expect
    .poll(
      () =>
        app.evaluate(() => (globalThis as unknown as NotifyProbe).__psbNotifyShown?.length ?? 0),
      { timeout: 120_000 },
    )
    .toBe(1);

  const shown = await app.evaluate(
    () => (globalThis as unknown as NotifyProbe).__psbNotifyShown ?? [],
  );
  expect(shown[0]?.title).toBe('构建完成');
  expect(shown[0]?.body).toContain('预览已更新');

  await app.evaluate(() => {
    (globalThis as unknown as NotifyProbe).__psbNotifyClick?.();
  });
  await expect.poll(() => isWindowVisible(app)).toBe(true);
});

test('检查更新：本地清单服务喂新版本 → 设置页手动检查 → 行内提示带版本号（ADR-0060）', async () => {
  // 本地静态清单服务：latest 高于壳版本（0.0.0）与一个下载页地址；端口随机。
  const manifest = {
    latest: '9.9.9',
    notes: '一次测试更新',
    url: 'https://example.invalid/download',
  };
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(manifest));
  });
  const port = await new Promise<number>((resolvePort) => {
    server.listen(0, '127.0.0.1', () => {
      resolvePort((server.address() as AddressInfo).port);
    });
  });
  try {
    const { page } = await launchApp('update');
    const nav = page.getByRole('list', { name: '工作台导航' });
    await nav.getByRole('link', { name: '设置', exact: true }).click();
    await page.locator('[data-psb="settings-tab-agent"]').click();
    // 有壳桥：检查更新行在场；未填自定义地址时走默认官方更新清单（ADR-0116），按钮直接可用。
    await expect(page.getByTestId('settings-update-check')).toBeEnabled();
    await page
      .getByTestId('settings-update-url')
      .fill(`http://127.0.0.1:${String(port)}/latest.json`);
    await expect(page.getByTestId('settings-update-check')).toBeEnabled();
    await page.getByTestId('settings-update-check').click();
    await expect(page.getByTestId('settings-update-result')).toContainText('新版本 9.9.9 可用');
    // 清单给了 url：「打开下载页」动作在场（点击会真开外部浏览器，这里只断言在场）。
    await expect(page.getByTestId('settings-update-open')).toBeVisible();

    // 失败形态：换成不存在的端口 → 固定失败句，不拼技术报错。
    await page.getByTestId('settings-update-url').fill('http://127.0.0.1:9/latest.json');
    await page.getByTestId('settings-update-check').click();
    await expect(page.getByTestId('settings-update-result')).toContainText('更新清单地址不可达');
  } finally {
    server.close();
  }
});
