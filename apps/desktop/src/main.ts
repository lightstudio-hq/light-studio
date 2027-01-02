/**
 * Electron 主进程入口（`pnpm desktop` → `apps/desktop/scripts/start.mjs` → 本文件编译产物）。
 *
 * 壳只做三件事（ADR-0028 / D-144）：起服务、开窗口、转交能力（选目录 / 拖拽路径 /
 * 显示文件）。业务能力全部留在 `apps/studio` 与内核包，本文件不 import 任何
 * `packages/*` 与 `apps/studio`。
 *
 * 启动编排（D-145 / D-146 / D-245）：项目根按 `--project` → 最近项目解析；两者
 * 都没有时显示**启动页**（新建站点 / 打开站点），不再用原生选择器逼用户猜。先
 * API 再界面（Vite 配置加载时读 `session.json` 配反代），界面端口由壳选好重试至多
 * 三次；启动/重启失败 → 弹错误框并退出，启动页路径失败则留在启动页（D-247）。
 * 单实例：第二次启动聚焦已有窗口（被收进托盘时先唤出），带 `--project` 时直接
 * 切到那个项目。会话交接（D-147）：`psb:session:sync` 在窗口加载前可同步取
 * `{ root, apiPort, token, uiUrl }`，preload 转交界面。
 *
 * Wave 8 S3：窗口关闭改为收进托盘（托盘不可用时退回关窗即退出），托盘菜单提供
 * 显示窗口 / 打开最近项目 / 退出；构建任务成功完成且窗口不可见时发系统通知，
 * 点击唤回窗口。托盘与通知的失败一律只记日志，不阻断主流程。
 */
import { existsSync, realpathSync } from 'node:fs';
import { appendFile, lstat, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  safeStorage,
  session as electronSession,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type OpenDialogOptions,
} from 'electron';

import {
  inspectNewSiteDirectoryInfo,
  runCreateSite,
  type CreateSiteResult,
  type NewSiteDirectoryInspection,
} from './create-project.js';
import {
  DEFAULT_DESKTOP_LOCALE,
  formatStudioWindowTitle,
  getDesktopMessages,
  readUiPrefs,
  readUiPrefsSync,
  resolveDesktopLocale,
  writeUiPrefs,
  type DesktopLocale,
} from './i18n.js';
import { createLauncherWindow } from './launcher-window.js';
import {
  deleteVaultSecret,
  listVaultStatus,
  runStudioDeployWithVault,
  saveVaultSecret,
} from './deploy-vault.js';
import { isAllowedBackupFileName, restoreProjectArchive } from './restore-project.js';

import { startOffscreenCaptureServer, type OffscreenCaptureServer } from './offscreen-capture.js';
import {
  detectActiveWriteOperation,
  gracefulStopProcessPair,
  isInside,
  isProjectRootDir,
  isSupportedPhotoPath,
  killTree,
  pickFreePort,
  previewTokenFilterUrls,
  removeDesktopCapturePointerSync,
  resolveImportPaths,
  shouldAttachPreviewToken,
  stageSeedFilesToTempDir,
  startApi,
  startPackagedApi,
  startUi,
  startUiWithRetry,
  waitForUi,
  writeDesktopCapturePointer,
  type ResolveImportPathsResult,
} from './services.js';
import {
  addRecent,
  DEFAULT_DESKTOP_THEME,
  isSameProjectRoot,
  readRecentFileDetailed,
  readWindowBounds,
  readWindowTheme,
  readWindowThemeSync,
  removeRecent,
  togglePinRecent,
  updateRecentFile,
  writeWindowBounds,
  writeWindowTheme,
} from './session.js';
import type { DesktopTheme, RecentEntry, WindowBounds } from './session.js';
import { BUILD_DONE_PROTOCOL, buildBuildDoneToast } from './toast.js';
import { checkUpdateFrom, isManifestUrl } from './update.js';
import { applyWindowTheme, createMainWindow, isAllowedMainWindowUiUrl } from './window.js';
import type { ShellState } from './window.js';

/** API 与界面的就绪超时（任务书 S2：15s）。 */
const START_TIMEOUT_MS = 15_000;
/** 目录选择器的不合格重选上限（任务书 S3：3 次后退出）。 */
const PICK_ATTEMPTS = 3;
/**
 * 开发态的仓库根：`dist/main.js` 上三层。安装包里指向 asar 内部，生产路径不用它
 * （初始化改走 `process.resourcesPath`，见 `create-project.ts`）。
 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/**
 * 是否运行在安装包里。Electron 44 在本机以 `electron.exe <appDir>`（含 Playwright
 * 的 `--inspect` 启动）时 `app.isPackaged` 会误报 `true`，但 `process.defaultApp`
 * 仍如实为 `true`；两者必须同时成立才走安装包路径（内核在 resources、只起
 * 单进程）。否则开发态会去找 `electron/dist/resources/kernel` 并启动失败。
 */
function isPackagedRuntime(): boolean {
  return app.isPackaged && process.defaultApp !== true;
}

/** 界面挂载前要拿到的会话（preload 同步转交；`getSession` 的返回值）。 */
interface DesktopSession {
  readonly root: string;
  readonly apiPort: number;
  readonly token: string;
  readonly uiUrl: string;
}

/** 取 `--name value` 形式的参数（与 `apps/studio/scripts/serve.mjs` 同款）。 */
function argValue(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

const state: ShellState = {
  projectRoot: argValue(process.argv, '--project') ?? null,
};

// 冒烟与自动化测试的隔离开关：重定向 userData（最近项目、Chromium 缓存都进去），
// 不碰真实用户数据，也不与正在运行的壳抢单实例锁。必须先于 app ready 调用。
const userDataOverride = process.env.PSB_DESKTOP_USER_DATA;
if (userDataOverride !== undefined && userDataOverride.length > 0) {
  app.setPath('userData', userDataOverride);
}

// Windows 通知按 AppUserModelID 归组；安装包的开始菜单快捷方式由 electron-builder
// 按同一个 appId 写入。开发期没有快捷方式时系统可能静默不显示（notifyBuildDone
// 已把它降级为日志），不影响主流程。
if (process.platform === 'win32') {
  app.setAppUserModelId('com.lightstudiohq.app');
}

/**
 * D-166：toast 点击唤回走协议激活（通知中心里 Electron `click` 不触发，
 * electron#49002），协议由壳运行时注册。测试/冒烟隔离模式下跳过——注册写
 * HKCU，是机器级共享状态，不随自动化测试产生。
 */
const isPortableRuntime = Boolean(process.env['PORTABLE_EXECUTABLE_FILE']);
let protocolRegistered = false;

if (process.platform === 'win32' && userDataOverride === undefined && !isPortableRuntime) {
  const registered =
    process.defaultApp && process.argv[1] !== undefined
      ? app.setAsDefaultProtocolClient(BUILD_DONE_PROTOCOL, process.execPath, [
          resolve(process.argv[1]),
        ])
      : app.setAsDefaultProtocolClient(BUILD_DONE_PROTOCOL);
  protocolRegistered = registered;
  if (!registered) {
    console.warn(
      `[psb-desktop] Failed to register protocol ${BUILD_DONE_PROTOCOL}; notification clicks cannot restore the window`,
    );
  }
}

let openDialogInFlight = false;

async function showSingleOpenDialog(
  win: BrowserWindow | undefined,
  options: OpenDialogOptions,
): Promise<Electron.OpenDialogReturnValue> {
  if (openDialogInFlight) {
    return { canceled: true, filePaths: [] };
  }
  openDialogInFlight = true;
  try {
    return await (win === undefined
      ? dialog.showOpenDialog(options)
      : dialog.showOpenDialog(win, options));
  } finally {
    openDialogInFlight = false;
  }
}

/** 本壳拉起的子进程（安装包里只有内核，没有界面子进程）；null = 还没起或已收尾。 */
let running: { api: ChildProcess; ui: ChildProcess | null } | null = null;
let session: DesktopSession | null = null;
/** 主动退出时置位：子进程 exit 监听只在意外退出时弹窗，避免退出途中自我触发。 */
let quitting = false;
/** 崩溃对话框防重入标记：避免开发态 API/UI 双进程先后退出时弹出叠加对话框。 */
let crashDialogOpen = false;
/** 会话代数：重启项目时自增，旧子进程的崩溃监听随之失效。 */
let generation = 0;
/** 起会话进行中（防重入：openProject 与启动流程并发时后者直接拒绝）。 */
let booting = false;
/** 项目切换/创建/恢复/打开的顶层互斥标记：避免异步预检与选择器期间发生并发重入。 */
let projectSwitchInFlight = false;
/** 托盘菜单刷新序号：防止并发读取 recent.json 乱序回写旧菜单或旧语言。 */
let trayRefreshSeq = 0;
/** macOS Dock 点击恢复主窗防重入标记：避免双击期间并发建出重复主窗口。 */
let activatingMainWindow = false;
/** 渲染进程导入页通过 `psb:import:busy` 上报的在途导入标记。 */
let rendererImportBusy = false;
/** 托盘：创建失败保持 null，此时关窗走「关窗即退出」。 */
let tray: Tray | null = null;
/** Studio 主窗口引用：与本地预览窗区分，防止预览窗覆盖主窗尺寸或抢占聚焦。 */
let mainWindow: BrowserWindow | null = null;
/** 首启启动页（W16 F1-03）：只在没有可自动打开的项目时存在。 */
let launcherWindow: BrowserWindow | null = null;
/** 最近一条通知的引用：持有到关闭，避免通知对象被回收后点击回调失效。 */
let lastNotification: Notification | null = null;
/** 离屏视觉截图环回服务（ADR-0110 §4）：随桌面壳启停，指针写至 desktop-capture.json。 */
let captureServer: OffscreenCaptureServer | null = null;
let captureServerPromise: Promise<OffscreenCaptureServer | null> | null = null;
/** 当前桌面壳界面语言（启动前由 userData/ui-prefs.json 初始化）。 */
let activeLocale: DesktopLocale = DEFAULT_DESKTOP_LOCALE;
let activeLocaleLoaded = false;
/** 当前桌面壳外观主题（启动前由 userData/window-theme.json 初始化，避免浅色启动黑闪）。 */
let activeTheme: DesktopTheme = DEFAULT_DESKTOP_THEME;
let activeThemeLoaded = false;
/** 当前已打开站点的显示名（用于同步主窗口标题）。 */
let activeSiteName: string | null = null;

function getSystemLocaleCandidates(): readonly string[] {
  try {
    if (typeof app.getPreferredSystemLanguages === 'function') {
      const preferred = app.getPreferredSystemLanguages();
      if (preferred.length > 0) {
        return preferred;
      }
    }
    const single = app.getLocale();
    return single.trim() !== '' ? [single] : [];
  } catch {
    return [];
  }
}

async function initUiLocale(): Promise<void> {
  if (activeLocaleLoaded) {
    return;
  }
  const loaded = await readUiPrefs(app.getPath('userData'), getSystemLocaleCandidates());
  if (!activeLocaleLoaded) {
    activeLocale = loaded;
    activeLocaleLoaded = true;
  }
}

async function initWindowTheme(): Promise<void> {
  if (activeThemeLoaded) {
    return;
  }
  const loaded = await readWindowTheme(app.getPath('userData'));
  if (!activeThemeLoaded) {
    activeTheme = loaded;
    activeThemeLoaded = true;
  }
}

function getActiveTheme(): DesktopTheme {
  if (!activeThemeLoaded) {
    try {
      activeTheme = readWindowThemeSync(app.getPath('userData'));
      activeThemeLoaded = true;
    } catch {
      // app ready 之前尚未初始化路径时先退回默认主题。
    }
  }
  return activeTheme;
}

function getActiveLocale(): DesktopLocale {
  if (!activeLocaleLoaded) {
    try {
      activeLocale = readUiPrefsSync(app.getPath('userData'), getSystemLocaleCandidates());
      activeLocaleLoaded = true;
    } catch {
      // app ready 之前尚未初始化路径时先退回默认语言。
    }
  }
  return activeLocale;
}

function applyLocaleToShell(locale: DesktopLocale, senderWebContents?: Electron.WebContents): void {
  const m = getDesktopMessages(locale);
  if (tray !== null) {
    tray.setToolTip(m.window.launcher);
    void refreshTrayMenu();
  }
  if (launcherWindow !== null && !launcherWindow.isDestroyed()) {
    launcherWindow.setTitle(m.window.launcher);
    if (senderWebContents !== launcherWindow.webContents) {
      launcherWindow.webContents.send('psb:ui-lang:changed', locale);
    }
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (win !== launcherWindow && !win.isDestroyed()) {
      win.setTitle(formatStudioWindowTitle(locale, activeSiteName));
    }
  }
}

function isTrustedIpcEvent(
  event: IpcMainEvent | IpcMainInvokeEvent,
  options: { readonly allowLauncher?: boolean } = {},
): boolean {
  const frame = event.senderFrame;
  if (frame === null || frame !== event.sender.mainFrame) {
    return false;
  }
  const frameUrl = frame.url;
  if (
    options.allowLauncher === true &&
    launcherWindow !== null &&
    !launcherWindow.isDestroyed() &&
    event.sender === launcherWindow.webContents &&
    frameUrl.startsWith('file://')
  ) {
    return true;
  }
  if (session === null) {
    return false;
  }
  return isAllowedMainWindowUiUrl(frameUrl, session.uiUrl);
}

function assertTrustedIpc(
  event: IpcMainInvokeEvent,
  options: { readonly allowLauncher?: boolean } = {},
): void {
  if (!isTrustedIpcEvent(event, options)) {
    throw new Error('Untrusted IPC sender');
  }
}

// D-147：preload 在窗口加载时 sendSync 一次，处理器必须先于第一个窗口注册。
ipcMain.on('psb:session:sync', (event) => {
  event.returnValue = isTrustedIpcEvent(event, { allowLauncher: false }) ? session : null;
});
ipcMain.on('psb:ui-lang:sync', (event) => {
  event.returnValue = isTrustedIpcEvent(event, { allowLauncher: true })
    ? getActiveLocale()
    : DEFAULT_DESKTOP_LOCALE;
});
ipcMain.handle('psb:ui-lang:set', async (event, rawLang: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  const current = getActiveLocale();
  const next = resolveDesktopLocale(typeof rawLang === 'string' ? rawLang : undefined, current);
  activeLocale = next;
  activeLocaleLoaded = true;
  applyLocaleToShell(next, event.sender);
  await writeUiPrefs(app.getPath('userData'), next);
  return next;
});
ipcMain.handle('psb:project:pick', (event) => {
  assertTrustedIpc(event);
  return pickProjectRoot(1);
});
// 导入页的照片来源目录：任意本机文件夹（校验与扫描由内核导入链路负责）。
ipcMain.handle('psb:directory:pick', (event) => {
  assertTrustedIpc(event);
  return pickDirectory(
    BrowserWindow.fromWebContents(event.sender) ?? undefined,
    getDesktopMessages(getActiveLocale()).dialogs.pickPhotosTitle,
  );
});
ipcMain.handle('psb:project:open', (event, root: unknown) => {
  assertTrustedIpc(event);
  return openProject(root);
});
// 阶段 3-1 顶栏与启动页最近站点管理：严格白名单具名通道。
ipcMain.handle('psb:project:recent', (event) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return getRecentProjectsForUi();
});
ipcMain.handle('psb:project:recent-remove', (event, root: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return removeRecentProject(root);
});
ipcMain.handle('psb:project:recent-pin', (event, root: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return togglePinRecentProject(root);
});
ipcMain.handle('psb:logs:open', (event) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return openLogsFolder();
});
ipcMain.handle('psb:project:switch', (event, root: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return switchProject(event, root);
});
ipcMain.handle('psb:site:new-from-app', (event) => {
  assertTrustedIpc(event);
  showLauncher();
  return { ok: true };
});
// 首启启动页（W16 F1-03 / ADR-0088 D-245 / 阶段 U2）：新建、目录预检、照片预选、备份恢复与打开。
ipcMain.handle('psb:site:create', (event, payload: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return createSiteFromLauncher(event, payload);
});
ipcMain.handle('psb:site:open', (event, dirPath: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return openSiteFromLauncher(event, dirPath);
});
ipcMain.handle('psb:site:pick-new-dir', (event) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return pickNewSiteDirectoryForLauncher(event);
});
ipcMain.handle('psb:site:inspect-dir', (event, dirPath: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return inspectDirectoryForLauncher(dirPath);
});
ipcMain.handle('psb:site:pick-seed-files', (event) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return pickSeedFilesForLauncher(event);
});
ipcMain.handle('psb:site:pick-seed-dir', (event) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return pickSeedDirectoryForLauncher(event);
});
ipcMain.handle('psb:site:pick-backup', (event) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return pickBackupArchiveForLauncher(event);
});
ipcMain.handle('psb:site:restore', (event, payload: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return restoreSiteFromLauncher(event, payload);
});
ipcMain.handle('psb:reveal', (event, target: unknown) => {
  assertTrustedIpc(event);
  return revealInFolder(target);
});
ipcMain.handle('psb:import:paths', (event, paths: unknown) => {
  assertTrustedIpc(event);
  return resolveImportPathsForSession(paths);
});
ipcMain.on('psb:import:busy', (event, busy: unknown) => {
  if (!isTrustedIpcEvent(event, { allowLauncher: false })) {
    return;
  }
  rendererImportBusy = busy === true;
});
ipcMain.handle('psb:notify:build-done', (event) => {
  assertTrustedIpc(event);
  return notifyBuildDone();
});
ipcMain.handle('psb:window:theme', async (event, rawTheme: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  const theme: DesktopTheme = rawTheme === 'light' ? 'light' : 'dark';
  activeTheme = theme;
  activeThemeLoaded = true;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win !== null && !win.isDestroyed()) {
    applyWindowTheme(win, theme);
  }
  await writeWindowTheme(app.getPath('userData'), theme).catch(() => undefined);
});
// 检查更新·手动提示（ADR-0060）：只读清单 + 比版本，不下载不执行；失败收敛成
// 固定形态枚举。开下载页是第二个具名通道，协议在主进程再校验一道。
ipcMain.handle('psb:update:check', (event, url: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return checkUpdateFrom(url, app.getVersion(), fetch);
});
ipcMain.handle('psb:update:open-page', (event, url: unknown) => {
  assertTrustedIpc(event, { allowLauncher: true });
  return openUpdatePage(url);
});
// AI 协作说明（ADR-0089）：本机生成，含当前站点绝对目录、正式命令与冲突处置。
// 返回空串表示还没有打开的站点（设置页据此不渲染卡片）。
ipcMain.handle('psb:ai:instructions', (event) => {
  assertTrustedIpc(event);
  return buildAiInstructions();
});
// 第 2 期一键同步上线凭证保险箱与主进程安全中继（ADR-0106）：只回传脱敏摘要，永不向渲染层泄露明文密钥。
ipcMain.handle('psb:deploy-vault:status', (event) => {
  assertTrustedIpc(event);
  return listVaultStatus(app.getPath('userData'), safeStorage);
});
ipcMain.handle('psb:deploy-vault:save', (event, payload: unknown) => {
  assertTrustedIpc(event);
  return saveVaultSecret(app.getPath('userData'), safeStorage, payload);
});
ipcMain.handle('psb:deploy-vault:delete', (event, profileKey: unknown) => {
  assertTrustedIpc(event);
  return deleteVaultSecret(app.getPath('userData'), profileKey);
});
ipcMain.handle('psb:deploy:run', (event, rawRequest: unknown) => {
  assertTrustedIpc(event);
  return runStudioDeployWithVault({
    userDataDir: app.getPath('userData'),
    adapter: safeStorage,
    session,
    rawRequest,
  });
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    void handleSecondInstance(argv);
  });

  void app.whenReady().then(async () => {
    await Promise.all([initUiLocale(), initWindowTheme()]);
    await ensureOffscreenCaptureServer();
    await boot();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length > 0) {
      showMainWindow();
      return;
    }
    if (booting || restartingSession) {
      return;
    }
    if (session !== null && state.projectRoot !== null) {
      if (activatingMainWindow) {
        return;
      }
      activatingMainWindow = true;
      void createMainWindowWithBounds(session.uiUrl).finally(() => {
        activatingMainWindow = false;
      });
      return;
    }
    showLauncher();
  });
}

// 托盘可用时关窗只隐藏；托盘不可用（或正在退出）才走到这里，此时关窗即退出。
let restartingSession = false;
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !booting && !restartingSession) {
    app.quit();
  }
});

let quitCleanupDone = false;
let quitCleanupPromise: Promise<void> | null = null;
app.on('before-quit', (event) => {
  if (quitCleanupDone) {
    return;
  }
  quitting = true;
  tray?.destroy();
  tray = null;
  if (quitCleanupPromise === null) {
    event.preventDefault();
    const captureToClose = captureServer;
    captureServer = null;
    quitCleanupPromise = (async () => {
      try {
        await stopRunningGracefully();
      } catch {
        stopRunning();
      }
      removeDesktopCapturePointerSync(process.pid);
      if (captureToClose !== null) {
        await captureToClose.close().catch(() => undefined);
      }
    })().finally(() => {
      quitCleanupDone = true;
      app.quit();
    });
    return;
  }
  event.preventDefault();
});

async function ensureOffscreenCaptureServer(): Promise<OffscreenCaptureServer | null> {
  if (captureServer !== null) {
    return captureServer;
  }
  if (captureServerPromise !== null) {
    return captureServerPromise;
  }
  captureServerPromise = (async () => {
    try {
      const server = await startOffscreenCaptureServer(() => getActiveLocale());
      captureServer = server;
      await writeDesktopCapturePointer({
        url: server.url,
        token: server.token,
        pid: process.pid,
      }).catch(() => undefined);
      return server;
    } catch (error) {
      console.warn('[psb-desktop] Offscreen capture service failed to start; falling back:', error);
      return null;
    } finally {
      captureServerPromise = null;
    }
  })();
  return captureServerPromise;
}

async function boot(): Promise<void> {
  const projectRoot = await resolveProjectRoot();
  if (projectRoot === null) {
    // D-245：没有 --project 也没有有效最近项目 → 启动页，不再用原生选择器逼用户猜。
    showLauncher();
    return;
  }
  try {
    await startSession(projectRoot);
  } catch (error: unknown) {
    failStartup(error);
  }
}

/**
 * 项目根解析（D-146 / D-245）：`--project` 优先且必须有效；其次最近项目（失效条目
 * 丢弃）；两者都没有返回 null，由调用方显示启动页。
 */
async function resolveProjectRoot(): Promise<string | null> {
  const arg = state.projectRoot;
  if (arg !== null) {
    const abs = resolve(arg);
    if (!(await isProjectRootDir(abs))) {
      const m = getDesktopMessages(getActiveLocale()).errors;
      dialog.showErrorBox(m.notProjectRootTitle, m.cliProjectMissingJson(abs));
      return null;
    }
    return abs;
  }
  const validRecent = await readValidRecent();
  if (validRecent.length > 0) {
    let latest = validRecent[0]!;
    for (const entry of validRecent.slice(1)) {
      if (entry.openedAt.localeCompare(latest.openedAt) > 0) {
        latest = entry;
      }
    }
    return latest.root;
  }
  return null;
}

/**
 * 原生目录选择器 + 项目根校验；不合格弹框重选，`attempts` 次后放弃（返回 null，
 * 调用方退出）。启动期还没有窗口，`showOpenDialog` 不传 parent。
 */
async function pickProjectRoot(attempts: number): Promise<string | null> {
  for (let remaining = attempts; remaining > 0; remaining -= 1) {
    const win = BrowserWindow.getAllWindows()[0];
    const picked = await pickDirectory(win);
    if (picked === null) {
      return null;
    }
    if (await isProjectRootDir(picked)) {
      return picked;
    }
    const m = getDesktopMessages(getActiveLocale()).errors;
    dialog.showErrorBox(m.notProjectRootTitle, m.pickedMissingJson(remaining - 1, picked));
  }
  return null;
}

/** 已起好的会话（开发两棵树 / 安装包只有内核，界面由内核同源提供）。 */
interface StartedSession {
  readonly api: ChildProcess;
  readonly ui: ChildProcess | null;
  readonly apiPort: number;
  readonly token: string;
  readonly uiUrl: string;
}

async function readSiteDisplayName(projectRoot: string): Promise<string> {
  try {
    const raw = await readFile(join(projectRoot, 'project.json'), 'utf8');
    const parsed = JSON.parse(raw) as { site?: { name?: unknown } };
    if (typeof parsed.site?.name === 'string' && parsed.site.name.trim().length > 0) {
      return parsed.site.name.trim();
    }
  } catch {
    // 回退目录名
  }
  return basename(projectRoot);
}

/**
 * 起一整套会话：API →（开发期）界面 → 窗口，成功后记最近项目。
 *
 * D-247：失败**抛错**，由调用方决定处置——启动/重启路径弹框退出，启动页路径把
 * 错误留在页面上（不关启动页、不删已建成的站点）。本函数不吞异常。
 */
async function startSession(projectRoot: string): Promise<void> {
  const locale = getActiveLocale();
  if (booting) {
    throw new Error(getDesktopMessages(locale).errors.bootAlreadyRunning);
  }
  booting = true;
  try {
    const started = isPackagedRuntime()
      ? await startPackagedSession(projectRoot)
      : await startDevSession(projectRoot);
    running = { api: started.api, ui: started.ui };
    state.projectRoot = projectRoot;
    activeSiteName = await readSiteDisplayName(projectRoot);
    session = {
      root: projectRoot,
      apiPort: started.apiPort,
      token: started.token,
      uiUrl: started.uiUrl,
    };
    if (isPackagedRuntime()) {
      // 安装包内核不带 Vite 反代：界面里预览 iframe 的令牌头由壳补（S4）。
      installPreviewToken(started.apiPort, started.token);
      // 生产界面构建时 VITE_STUDIO_PROJECT 为空，壳负责调 open（D-147 的交接面不变）。
      await openProjectOnServer(started.uiUrl, started.token, projectRoot);
    }
    await createMainWindowWithBounds(started.uiUrl);
    createTray();
    // 最近项目写完再刷一次托盘菜单：本次打开的项目排在最前。
    void recordRecent(projectRoot).then(() => refreshTrayMenu());
  } finally {
    booting = false;
  }
}

/** 启动/重启失败：清掉半起的进程与会话，弹框后退出（启动页路径不用它）。 */
function failStartup(error: unknown): void {
  stopRunning();
  session = null;
  activeSiteName = null;
  dialog.showErrorBox(
    getDesktopMessages(getActiveLocale()).errors.startupFailedTitle,
    error instanceof Error ? error.message : String(error),
  );
  app.quit();
}

/** 开发路径（D-145）：serve.mjs + Vite dev，两棵子进程都看护。 */
async function startDevSession(projectRoot: string, attachWatch = true): Promise<StartedSession> {
  const locale = getActiveLocale();
  const bridge = await ensureOffscreenCaptureServer();
  const captureEnv = bridge === null ? undefined : { url: bridge.url, token: bridge.token };
  const { child: api, session: apiSession } = await startApi(
    projectRoot,
    START_TIMEOUT_MS,
    locale,
    captureEnv,
  );
  if (attachWatch) {
    watchForCrash(api, 'apiService');
  }
  let ui: Awaited<ReturnType<typeof startUiWithRetry>>;
  try {
    ui = await startUiWithRetry(
      projectRoot,
      {
        pickPort: pickFreePort,
        start: startUi,
        wait: (uiPort) => waitForUi(uiPort, START_TIMEOUT_MS, getActiveLocale()),
        kill: killTree,
      },
      locale,
    );
  } catch (error: unknown) {
    if (api.pid !== undefined) {
      killTree(api.pid);
    }
    throw error;
  }
  if (attachWatch) {
    watchForCrash(ui.child, 'uiProcess');
  }
  return {
    api,
    ui: ui.child,
    apiPort: apiSession.port,
    token: apiSession.token,
    uiUrl: `http://127.0.0.1:${String(ui.port)}/`,
  };
}

/** 安装包路径（S4）：只起 resources/kernel，界面也由它提供，不再依赖 pnpm。 */
async function startPackagedSession(
  projectRoot: string,
  attachWatch = true,
): Promise<StartedSession> {
  const locale = getActiveLocale();
  const bridge = await ensureOffscreenCaptureServer();
  const captureEnv = bridge === null ? undefined : { url: bridge.url, token: bridge.token };
  const { child: api, session: apiSession } = await startPackagedApi(
    projectRoot,
    process.resourcesPath,
    START_TIMEOUT_MS,
    locale,
    captureEnv,
  );
  if (attachWatch) {
    watchForCrash(api, 'kernelProcess');
  }
  return {
    api,
    ui: null,
    apiPort: apiSession.port,
    token: apiSession.token,
    uiUrl: `http://127.0.0.1:${String(apiSession.port)}/`,
  };
}

/**
 * 安装包里预览与板块实时预览弹窗是同源请求（`/api/preview/:locale/`、
 * `/api/blocks/preview*` 及其静态子资源与缩略图 `/api/blocks/thumb*`），浏览器不给
 * iframe / script / link / img 加自定义头；开发期由 Vite 反代补 `x-psb-token`
 * （vite.config.mjs），生产由壳在会话层补。filter 只命中本会话 API 的预览路径。
 */
function installPreviewToken(apiPort: number, token: string): void {
  electronSession.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: previewTokenFilterUrls(apiPort) },
    (details, callback) => {
      const isMainWindowMainFrame =
        details.resourceType === 'mainFrame' &&
        mainWindow !== null &&
        !mainWindow.isDestroyed() &&
        details.webContentsId === mainWindow.webContents.id;
      if (!isMainWindowMainFrame && shouldAttachPreviewToken(details.url, apiPort)) {
        details.requestHeaders['x-psb-token'] = token;
      }
      callback({ requestHeaders: details.requestHeaders });
    },
  );
}

/** 显式 `POST /api/open`（生产界面不会自己开项目）；信封 `ok !== true` 即失败。 */
async function openProjectOnServer(
  baseUrl: string,
  token: string,
  projectRoot: string,
): Promise<void> {
  const m = getDesktopMessages(getActiveLocale()).errors;
  let response: Response;
  try {
    response = await fetch(new URL('/api/open', baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-psb-token': token },
      body: JSON.stringify({ root: projectRoot }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error: unknown) {
    throw new Error(m.cannotConnectKernel(error instanceof Error ? error.message : String(error)), {
      cause: error,
    });
  }
  const payload = (await response.json().catch(() => null)) as {
    ok?: unknown;
    errorKind?: unknown;
  } | null;
  if (payload === null || payload.ok !== true) {
    const kind = typeof payload?.errorKind === 'string' ? ` / ${payload.errorKind}` : '';
    throw new Error(m.kernelRejectedOpen(response.status, kind));
  }
}

/** 切换或重启会话前检查在途导入/写锁，命中时弹出确认对话框防止强杀破坏数据。 */
async function confirmSwitchIfWriteBusy(): Promise<boolean> {
  if (running === null && !rendererImportBusy) {
    return true;
  }
  const active = await detectActiveWriteOperation({
    root: state.projectRoot,
    apiBaseUrl: session !== null ? `http://127.0.0.1:${String(session.apiPort)}` : null,
    token: session?.token ?? null,
    rendererImportBusy,
  });
  if (!active.busy) {
    return true;
  }
  const m = getDesktopMessages(getActiveLocale()).errors;
  const parent =
    (mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow : undefined) ??
    BrowserWindow.getAllWindows().find((win) => !win.isDestroyed());
  const boxOptions = {
    type: 'warning' as const,
    title: 'Light Studio',
    message: m.busySwitchTitle,
    detail: m.busySwitchBody,
    buttons: [m.busySwitchCancelButton, m.busySwitchForceButton],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const choice = await (parent === undefined
    ? dialog.showMessageBox(boxOptions)
    : dialog.showMessageBox(parent, boxOptions));
  return choice.response === 1;
}

/** 打开/切换项目（菜单「打开项目…」与 `openProject` IPC 共用）：检查在途写入、温和停旧树、关旧窗、重开。 */
async function openProject(root: unknown): Promise<{ ok: boolean }> {
  if (booting || restartingSession || projectSwitchInFlight) {
    return { ok: false };
  }
  projectSwitchInFlight = true;
  try {
    let target: string | null;
    if (typeof root === 'string' && root.trim().length > 0) {
      if (root.includes('\0')) {
        return { ok: false };
      }
      const abs = resolve(root.trim());
      target = (await isProjectRootDir(abs)) ? abs : null;
    } else {
      target = await pickProjectRoot(PICK_ATTEMPTS);
    }
    if (target === null) {
      return { ok: false };
    }
    const switched = await restartSession(target);
    return { ok: switched };
  } finally {
    projectSwitchInFlight = false;
  }
}

async function restartSession(projectRoot: string): Promise<boolean> {
  if (booting || restartingSession) {
    return false;
  }
  if (!(await confirmSwitchIfWriteBusy())) {
    return false;
  }
  restartingSession = true;
  try {
    await stopRunningGracefully();
    session = null;
    const prevMain = mainWindow;
    mainWindow = null;
    for (const win of BrowserWindow.getAllWindows()) {
      if (win !== launcherWindow && !win.isDestroyed()) {
        if (win === prevMain && !win.isMinimized()) {
          const maximized = win.isMaximized();
          const rect = maximized ? win.getNormalBounds() : win.getBounds();
          void writeWindowBounds(app.getPath('userData'), {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            maximized,
          }).catch(() => undefined);
        }
        win.destroy();
      }
    }
    await startSession(projectRoot);
    closeLauncher();
    return true;
  } catch (error: unknown) {
    failStartup(error);
    return false;
  } finally {
    restartingSession = false;
  }
}

export interface RecentProjectSummary {
  readonly root: string;
  readonly name: string;
  readonly openedAt: string;
  readonly templateId?: string;
  readonly pinned?: boolean;
}

/** 读取最近站点并附带可读站点名称与当前风格家族 ID（project.json 优先，缺省回退目录名）。 */
async function getRecentProjectsForUi(): Promise<RecentProjectSummary[]> {
  const valid = await readValidRecent();
  const summaries: RecentProjectSummary[] = [];
  for (const entry of valid) {
    let siteName = basename(entry.root);
    let templateId: string | undefined;
    try {
      const raw = await readFile(join(entry.root, 'project.json'), 'utf8');
      const parsed = JSON.parse(raw) as {
        site?: { name?: unknown; styleFamily?: { id?: unknown } };
      };
      if (typeof parsed.site?.name === 'string' && parsed.site.name.trim().length > 0) {
        siteName = parsed.site.name.trim();
      }
      if (
        typeof parsed.site?.styleFamily?.id === 'string' &&
        parsed.site.styleFamily.id.trim().length > 0
      ) {
        templateId = parsed.site.styleFamily.id.trim();
      }
    } catch {
      // 回退目录名
    }
    summaries.push({
      root: entry.root,
      name: siteName,
      openedAt: entry.openedAt,
      ...(templateId !== undefined ? { templateId } : {}),
      ...(entry.pinned === true ? { pinned: true } : {}),
    });
  }
  return summaries;
}

async function createMainWindowWithBounds(uiUrl: string): Promise<BrowserWindow> {
  const userDataDir = app.getPath('userData');
  const initialBounds = await readWindowBounds(userDataDir).catch(() => null);
  const win = createMainWindow(state, uiUrl, {
    onOpenProject: () => void openProject(undefined),
    shouldHideOnClose: () => tray !== null && !quitting,
    locale: getActiveLocale(),
    theme: getActiveTheme(),
    siteName: activeSiteName,
    initialBounds,
    onBoundsChange: (bounds: WindowBounds) => {
      void writeWindowBounds(userDataDir, bounds).catch(() => undefined);
    },
  });
  mainWindow = win;
  win.once('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });
  return win;
}

function resolveLogsDir(): string {
  try {
    const logsPath = app.getPath('logs');
    if (logsPath.trim().length > 0) {
      return logsPath;
    }
  } catch {
    // 回退 userData/logs
  }
  return join(app.getPath('userData'), 'logs');
}

async function appendDesktopLog(line: string): Promise<void> {
  try {
    const dir = resolveLogsDir();
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'desktop.log'), `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch {
    // 日志写入失败静默降级
  }
}

async function openLogsFolder(): Promise<{ readonly ok: boolean; readonly path: string }> {
  const dir = resolveLogsDir();
  try {
    await mkdir(dir, { recursive: true });
    const err = await shell.openPath(dir);
    return { ok: err.length === 0, path: dir };
  } catch {
    return { ok: false, path: dir };
  }
}

async function removeRecentProject(root: unknown): Promise<RecentProjectSummary[]> {
  if (typeof root !== 'string' || root.trim().length === 0 || root.includes('\0')) {
    return getRecentProjectsForUi();
  }
  try {
    const dir = app.getPath('userData');
    const trimmed = root.trim();
    const updated = await updateRecentFile(dir, (entries) => removeRecent(entries, trimmed));
    if (!updated.ok) {
      console.warn(`[psb-desktop] Skipped updating recent.json (${updated.reason ?? 'error'})`);
    } else {
      void refreshTrayMenu();
    }
  } catch {
    // 写失败静默降级
  }
  return getRecentProjectsForUi();
}

async function togglePinRecentProject(root: unknown): Promise<RecentProjectSummary[]> {
  if (typeof root !== 'string' || root.trim().length === 0 || root.includes('\0')) {
    return getRecentProjectsForUi();
  }
  try {
    const dir = app.getPath('userData');
    const trimmed = root.trim();
    const updated = await updateRecentFile(dir, (entries) => togglePinRecent(entries, trimmed));
    if (!updated.ok) {
      console.warn(`[psb-desktop] Skipped updating recent.json (${updated.reason ?? 'error'})`);
    } else {
      void refreshTrayMenu();
    }
  } catch {
    // 写失败静默降级
  }
  return getRecentProjectsForUi();
}

/** 启动页/工作台统一切换入口：严格校验目标仍为有效项目根并防重入。 */
async function switchProject(
  event: IpcMainInvokeEvent,
  root: unknown,
): Promise<{ ok: boolean; message?: string }> {
  const m = getDesktopMessages(getActiveLocale()).errors;
  if (booting || restartingSession || projectSwitchInFlight) {
    return { ok: false, message: m.switchingSiteBusy };
  }
  if (typeof root !== 'string' || root.trim().length === 0 || root.includes('\0')) {
    return { ok: false, message: m.invalidSitePath };
  }
  const fromLauncher =
    launcherWindow !== null &&
    !launcherWindow.isDestroyed() &&
    event.sender === launcherWindow.webContents;
  projectSwitchInFlight = true;
  try {
    const abs = resolve(root.trim());
    if (!(await isProjectRootDir(abs))) {
      return {
        ok: false,
        message: m.siteDirInvalid,
      };
    }
    if (!fromLauncher && state.projectRoot !== null && isSameProjectRoot(state.projectRoot, abs)) {
      showMainWindow();
      return { ok: true };
    }
    if (fromLauncher) {
      const result = await enterSessionFromLauncher(abs);
      if (result.ok) {
        return { ok: true };
      }
      return {
        ok: false,
        message: result.canceled ? m.actionCanceled : result.message,
      };
    }
    const switched = await restartSession(abs);
    if (!switched) {
      return { ok: false, message: m.actionCanceled };
    }
    return { ok: true };
  } finally {
    projectSwitchInFlight = false;
  }
}

/** 显示启动页（已存在则唤到前台）；主窗口出现后由 `closeLauncher` 销毁。 */
function showLauncher(): void {
  if (launcherWindow !== null && !launcherWindow.isDestroyed()) {
    if (launcherWindow.isMinimized()) {
      launcherWindow.restore();
    }
    launcherWindow.show();
    launcherWindow.focus();
    return;
  }
  launcherWindow = createLauncherWindow(getActiveLocale(), getActiveTheme());
  launcherWindow.once('closed', () => {
    launcherWindow = null;
  });
}

function closeLauncher(): void {
  const win = launcherWindow;
  launcherWindow = null;
  if (win !== null && !win.isDestroyed()) {
    win.destroy();
  }
}

const PHOTO_DIALOG_EXTENSIONS = [
  'jpg',
  'jpeg',
  'png',
  'webp',
  'tif',
  'tiff',
  'heic',
  'heif',
  'dng',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'raf',
  'orf',
  'rw2',
];

async function countSupportedPhotosInDir(dirPath: string, limit: number = 5000): Promise<number> {
  let count = 0;
  const queue: string[] = [dirPath];
  while (queue.length > 0 && count < limit) {
    const current = queue.shift()!;
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        continue;
      }
      const abs = join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(abs);
      } else if (entry.isFile() && isSupportedPhotoPath(entry.name)) {
        count += 1;
        if (count >= limit) {
          break;
        }
      }
    }
  }
  return count;
}

async function pickNewSiteDirectoryForLauncher(event: IpcMainInvokeEvent): Promise<
  | { readonly canceled: true }
  | {
      readonly canceled: false;
      readonly path: string;
      readonly inspection: NewSiteDirectoryInspection;
    }
> {
  const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const picked = await pickDirectory(
    parent,
    getDesktopMessages(getActiveLocale()).dialogs.pickNewSiteDirTitle,
  );
  if (picked === null) {
    return { canceled: true };
  }
  const abs = resolve(picked);
  const inspection = await inspectNewSiteDirectoryInfo(abs);
  return { canceled: false, path: abs, inspection };
}

async function inspectDirectoryForLauncher(
  rawDirPath: unknown,
): Promise<{ readonly path: string; readonly inspection: NewSiteDirectoryInspection } | null> {
  if (
    typeof rawDirPath !== 'string' ||
    rawDirPath.trim().length === 0 ||
    rawDirPath.includes('\0')
  ) {
    return null;
  }
  const abs = resolve(rawDirPath.trim());
  const inspection = await inspectNewSiteDirectoryInfo(abs);
  return { path: abs, inspection };
}

async function pickSeedFilesForLauncher(event: IpcMainInvokeEvent): Promise<{
  readonly canceled: boolean;
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly name: string;
    readonly bytes: number;
  }>;
}> {
  let candidatePaths: string[];
  const envOverride = process.env.PSB_DESKTOP_E2E_PICK_FILES;
  if (envOverride === '__cancel__') {
    return { canceled: true, files: [] };
  }
  if (envOverride !== undefined && envOverride.trim().length > 0) {
    candidatePaths = envOverride
      .split(';')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  } else {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const dialogs = getDesktopMessages(getActiveLocale()).dialogs;
    const options: OpenDialogOptions = {
      title: dialogs.pickSeedFilesTitle,
      buttonLabel: dialogs.selectFilesButton,
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: dialogs.photoFilesFilterName, extensions: PHOTO_DIALOG_EXTENSIONS }],
    };
    const res = await showSingleOpenDialog(parent, options);
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true, files: [] };
    }
    candidatePaths = res.filePaths;
  }

  const seen = new Set<string>();
  const files: Array<{ readonly path: string; readonly name: string; readonly bytes: number }> = [];
  for (const rawPath of candidatePaths) {
    const abs = resolve(rawPath);
    if (seen.has(abs) || !isSupportedPhotoPath(abs)) {
      continue;
    }
    const info = await lstat(abs).catch(() => null);
    if (info === null || info.isSymbolicLink() || !info.isFile()) {
      continue;
    }
    seen.add(abs);
    files.push({ path: abs, name: basename(abs), bytes: info.size });
  }
  return { canceled: files.length === 0, files };
}

async function pickSeedDirectoryForLauncher(
  event: IpcMainInvokeEvent,
): Promise<
  | { readonly canceled: true }
  | { readonly canceled: false; readonly path: string; readonly photoCount: number }
> {
  let picked: string | null;
  const envOverride = process.env.PSB_DESKTOP_E2E_PICK_SEED_DIR;
  if (envOverride === '__cancel__') {
    return { canceled: true };
  }
  if (envOverride !== undefined && envOverride.trim().length > 0) {
    picked = resolve(envOverride.trim());
  } else {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const dialogs = getDesktopMessages(getActiveLocale()).dialogs;
    const options: OpenDialogOptions = {
      title: dialogs.pickSeedDirTitle,
      buttonLabel: dialogs.selectFolderButton,
      properties: ['openDirectory'],
    };
    const res = await showSingleOpenDialog(parent, options);
    const first = res.filePaths[0];
    picked = res.canceled || first === undefined ? null : first;
  }
  if (picked === null) {
    return { canceled: true };
  }
  const abs = resolve(picked);
  const info = await stat(abs).catch(() => null);
  if (info === null || !info.isDirectory()) {
    return { canceled: true };
  }
  const photoCount = await countSupportedPhotosInDir(abs);
  return { canceled: false, path: abs, photoCount };
}

async function pickBackupArchiveForLauncher(event: IpcMainInvokeEvent): Promise<
  | { readonly canceled: true }
  | {
      readonly canceled: false;
      readonly path: string;
      readonly name: string;
      readonly bytes: number;
      readonly mtime: string;
    }
> {
  let candidate: string | null;
  const envOverride = process.env.PSB_DESKTOP_E2E_PICK_BACKUP;
  if (envOverride === '__cancel__') {
    return { canceled: true };
  }
  if (envOverride !== undefined && envOverride.trim().length > 0) {
    candidate = resolve(envOverride.trim());
  } else {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const dialogs = getDesktopMessages(getActiveLocale()).dialogs;
    const options: OpenDialogOptions = {
      title: dialogs.pickBackupArchiveTitle,
      buttonLabel: dialogs.selectFileButton,
      properties: ['openFile'],
      filters: [{ name: dialogs.backupArchiveFilterName, extensions: ['tar.gz', 'tgz'] }],
    };
    const res = await showSingleOpenDialog(parent, options);
    const first = res.filePaths[0];
    candidate = res.canceled || first === undefined ? null : first;
  }
  if (candidate === null) {
    return { canceled: true };
  }
  const abs = resolve(candidate);
  const info = await lstat(abs).catch(() => null);
  if (info === null || info.isSymbolicLink() || !info.isFile()) {
    return { canceled: true };
  }
  return {
    canceled: false,
    path: abs,
    name: basename(abs),
    bytes: info.size,
    mtime: info.mtime.toISOString(),
  };
}

interface ParsedLauncherCreatePayload {
  readonly siteTemplate: string;
  readonly hasExplicitName: boolean;
  readonly name?: string;
  readonly author?: string;
  readonly sourceLocale?: string;
  readonly locales?: readonly string[];
  readonly root?: string;
  readonly seedDirectory?: string;
  readonly seedFiles?: readonly string[];
}

function parseLauncherCreatePayload(raw: unknown): ParsedLauncherCreatePayload | null {
  if (typeof raw === 'string') {
    return { siteTemplate: raw, hasExplicitName: false };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const siteTemplate = typeof obj['siteTemplate'] === 'string' ? obj['siteTemplate'] : '';
  const hasExplicitName = Object.prototype.hasOwnProperty.call(obj, 'name');
  const name = typeof obj['name'] === 'string' ? obj['name'] : undefined;
  const author = typeof obj['author'] === 'string' ? obj['author'] : undefined;
  const sourceLocale =
    typeof obj['sourceLocale'] === 'string' ? obj['sourceLocale'].trim() : undefined;
  const locales = Array.isArray(obj['locales'])
    ? obj['locales'].filter((item): item is string => typeof item === 'string').map((s) => s.trim())
    : undefined;
  const root =
    typeof obj['root'] === 'string' && obj['root'].trim().length > 0
      ? obj['root'].trim()
      : undefined;
  const seedDirectory =
    typeof obj['seedDirectory'] === 'string' && obj['seedDirectory'].trim().length > 0
      ? obj['seedDirectory'].trim()
      : undefined;
  const seedFiles = Array.isArray(obj['seedFiles'])
    ? obj['seedFiles'].filter((item): item is string => typeof item === 'string')
    : undefined;
  return {
    siteTemplate,
    hasExplicitName,
    ...(name !== undefined ? { name } : {}),
    ...(author !== undefined ? { author } : {}),
    ...(sourceLocale !== undefined ? { sourceLocale } : {}),
    ...(locales !== undefined ? { locales } : {}),
    ...(root !== undefined ? { root } : {}),
    ...(seedDirectory !== undefined ? { seedDirectory } : {}),
    ...(seedFiles !== undefined ? { seedFiles } : {}),
  };
}

/**
 * 启动页「新建站点」（D-245 / D-246 / D-247 / 阶段 U2）：支持表单字段、可选首批照片与预检空目录 → 初始化 → 起会话。
 *
 * 失败一律返回结构化结果并保留启动页；只有会话起好、主窗口已创建后才关启动页。
 * 创建成功但编辑器启动失败时不删站点，提示用户用「打开站点」重试。
 */
async function createSiteFromLauncher(
  event: IpcMainInvokeEvent,
  rawPayload: unknown,
): Promise<CreateSiteResult> {
  const locale = getActiveLocale();
  const m = getDesktopMessages(locale);
  if (booting || restartingSession || projectSwitchInFlight) {
    return {
      ok: false,
      canceled: false,
      code: 'busy',
      message: m.errors.switchingSiteBusy,
    };
  }
  const payload = parseLauncherCreatePayload(rawPayload);
  if (payload === null || !/^[a-z0-9-]{1,64}$/u.test(payload.siteTemplate)) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-template',
      message: m.launcherErrors.invalidTemplate,
    };
  }
  if (payload.hasExplicitName) {
    const trimmedName = payload.name?.trim() ?? '';
    if (trimmedName.length === 0) {
      return {
        ok: false,
        canceled: false,
        code: 'invalid-name',
        message: m.launcherErrors.emptyName,
      };
    }
    if (trimmedName.endsWith('.')) {
      return {
        ok: false,
        canceled: false,
        code: 'invalid-name',
        message: m.launcherErrors.trailingDotName,
      };
    }
  }
  if (payload.sourceLocale !== undefined && !/^[a-z]{2}(-[A-Z]{2})?$/u.test(payload.sourceLocale)) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-locale',
      message: m.launcherErrors.invalidSourceLocale,
    };
  }
  if (
    payload.locales !== undefined &&
    payload.locales.some((item) => !/^[a-z]{2}(-[A-Z]{2})?$/u.test(item))
  ) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-locale',
      message: m.launcherErrors.invalidLocales,
    };
  }
  if (payload.root !== undefined && payload.root.includes('\0')) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-path',
      message: m.errors.invalidSitePath,
    };
  }
  if (payload.seedDirectory !== undefined && payload.seedDirectory.includes('\0')) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-seed-dir',
      message: m.launcherErrors.invalidSeedDir,
    };
  }

  projectSwitchInFlight = true;
  try {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const picked =
      payload.root !== undefined
        ? payload.root
        : await pickDirectory(parent, m.dialogs.pickNewSiteDirTitle);
    if (picked === null) {
      return { ok: false, canceled: true };
    }
    const root = resolve(picked);

    let stagedSeedDir: string | null = null;
    let assetsDir: string | undefined;
    let result: CreateSiteResult;
    try {
      if (payload.seedDirectory !== undefined) {
        const absSeed = resolve(payload.seedDirectory);
        const seedInfo = await stat(absSeed).catch(() => null);
        if (seedInfo === null || !seedInfo.isDirectory()) {
          return {
            ok: false,
            canceled: false,
            code: 'invalid-seed-dir',
            message: m.launcherErrors.invalidSeedDir,
          };
        }
        assetsDir = absSeed;
      } else if (payload.seedFiles !== undefined && payload.seedFiles.length > 0) {
        try {
          stagedSeedDir = await stageSeedFilesToTempDir(payload.seedFiles);
        } catch (error: unknown) {
          const detail = error instanceof Error ? error.message : String(error);
          return {
            ok: false,
            canceled: false,
            code: 'seed-stage-failed',
            message: m.launcherErrors.seedStageFailed(detail),
          };
        }
        if (stagedSeedDir !== null) {
          assetsDir = stagedSeedDir;
        }
      }

      result = await runCreateSite({
        root,
        siteTemplate: payload.siteTemplate,
        ...(payload.name !== undefined ? { name: payload.name.trim() } : {}),
        ...(payload.author !== undefined && payload.author.trim().length > 0
          ? { author: payload.author.trim() }
          : {}),
        ...(payload.sourceLocale !== undefined ? { sourceLocale: payload.sourceLocale } : {}),
        ...(payload.locales !== undefined ? { locales: payload.locales } : {}),
        ...(assetsDir !== undefined ? { assetsDir } : {}),
        locale: getActiveLocale(),
        packaged: isPackagedRuntime(),
        resourcesPath: process.resourcesPath,
        repoRoot: REPO_ROOT,
      });
    } finally {
      if (stagedSeedDir !== null) {
        await rm(stagedSeedDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    if (!result.ok) {
      return result;
    }
    return await enterSessionFromLauncher(root);
  } finally {
    projectSwitchInFlight = false;
  }
}

/** 启动页「从备份包恢复 (.tar.gz)」：校验归档与空目录 → 解包并自动补齐 Git → 起会话。 */
async function restoreSiteFromLauncher(
  event: IpcMainInvokeEvent,
  rawPayload: unknown,
): Promise<CreateSiteResult> {
  const m = getDesktopMessages(getActiveLocale());
  if (booting || restartingSession || projectSwitchInFlight) {
    return {
      ok: false,
      canceled: false,
      code: 'busy',
      message: m.errors.switchingSiteBusy,
    };
  }
  if (typeof rawPayload !== 'object' || rawPayload === null || Array.isArray(rawPayload)) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-restore-payload',
      message: m.launcherErrors.invalidRestorePayload,
    };
  }
  const obj = rawPayload as Record<string, unknown>;
  const rawArchive = typeof obj['archivePath'] === 'string' ? obj['archivePath'].trim() : '';
  if (
    rawArchive.length === 0 ||
    rawArchive.includes('\0') ||
    !isAllowedBackupFileName(basename(rawArchive))
  ) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-archive-extension',
      message: m.launcherErrors.invalidArchiveExtension,
    };
  }
  const rawTarget = typeof obj['targetRoot'] === 'string' ? obj['targetRoot'].trim() : '';
  if (rawTarget.includes('\0')) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-path',
      message: m.errors.invalidSitePath,
    };
  }

  projectSwitchInFlight = true;
  try {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const picked =
      rawTarget.length > 0 ? rawTarget : await pickDirectory(parent, m.dialogs.pickRestoreDirTitle);
    if (picked === null) {
      return { ok: false, canceled: true };
    }
    const targetRoot = resolve(picked);
    const restored = await restoreProjectArchive({
      archivePath: resolve(rawArchive),
      targetRoot,
      locale: getActiveLocale(),
      packaged: isPackagedRuntime(),
      resourcesPath: process.resourcesPath,
    });
    if (!restored.ok) {
      return {
        ok: false,
        canceled: false,
        code: restored.code,
        message: restored.message,
      };
    }
    return await enterSessionFromLauncher(restored.root);
  } finally {
    projectSwitchInFlight = false;
  }
}

/** 启动页「打开站点」：只接受已有站点；可传入已检查目录或弹出原生选择器，取消或失败同样留在启动页。 */
async function openSiteFromLauncher(
  event: IpcMainInvokeEvent,
  rawDirPath?: unknown,
): Promise<CreateSiteResult> {
  const m = getDesktopMessages(getActiveLocale());
  if (booting || restartingSession || projectSwitchInFlight) {
    return {
      ok: false,
      canceled: false,
      code: 'busy',
      message: m.errors.switchingSiteBusy,
    };
  }
  if (typeof rawDirPath === 'string' && rawDirPath.includes('\0')) {
    return {
      ok: false,
      canceled: false,
      code: 'invalid-path',
      message: m.errors.invalidSitePath,
    };
  }
  projectSwitchInFlight = true;
  try {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const picked =
      typeof rawDirPath === 'string' && rawDirPath.trim().length > 0
        ? rawDirPath.trim()
        : await pickDirectory(parent, m.dialogs.pickOpenSiteDirTitle);
    if (picked === null) {
      return { ok: false, canceled: true };
    }
    const root = resolve(picked);
    if (!(await isProjectRootDir(root))) {
      return {
        ok: false,
        canceled: false,
        code: 'not-a-project',
        message: m.launcherErrors.notAProject,
      };
    }
    return await enterSessionFromLauncher(root);
  } finally {
    projectSwitchInFlight = false;
  }
}

function killProcessPair(
  pair: { readonly api: ChildProcess; readonly ui: ChildProcess | null } | null,
): void {
  if (pair === null) {
    return;
  }
  for (const child of [pair.api, pair.ui]) {
    if (child !== null && child.pid !== undefined) {
      killTree(child.pid);
    }
  }
}

/** 启动页两条路径的收尾：同站短路；先起新后端、建新窗成功后再停旧树与旧窗，失败保留旧会话。 */
async function enterSessionFromLauncher(root: string): Promise<CreateSiteResult> {
  if (
    running !== null &&
    session !== null &&
    state.projectRoot !== null &&
    isSameProjectRoot(state.projectRoot, root)
  ) {
    if (mainWindow === null || mainWindow.isDestroyed()) {
      await createMainWindowWithBounds(session.uiUrl);
    }
    closeLauncher();
    showMainWindow();
    return { ok: true, projectRoot: root };
  }
  if (booting || restartingSession) {
    const m = getDesktopMessages(getActiveLocale());
    return {
      ok: false,
      canceled: false,
      code: 'editor-start-failed',
      message: m.launcherErrors.editorStartFailed(root, m.errors.bootAlreadyRunning),
    };
  }
  if (running !== null && !(await confirmSwitchIfWriteBusy())) {
    return { ok: false, canceled: true };
  }
  booting = true;
  let started: StartedSession | null = null;
  let nextSiteName: string | null;
  try {
    try {
      started = isPackagedRuntime()
        ? await startPackagedSession(root, false)
        : await startDevSession(root, false);
      if (isPackagedRuntime()) {
        await openProjectOnServer(started.uiUrl, started.token, root);
      }
      nextSiteName = await readSiteDisplayName(root);
    } catch (error: unknown) {
      if (started !== null) {
        killProcessPair({ api: started.api, ui: started.ui });
      }
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        canceled: false,
        code: 'editor-start-failed',
        message: getDesktopMessages(getActiveLocale()).launcherErrors.editorStartFailed(
          root,
          detail,
        ),
      };
    }

    const prevRunning = running;
    const prevSession = session;
    const prevRoot = state.projectRoot;
    const prevSiteName = activeSiteName;
    const prevMain = mainWindow;
    const prevWindows = BrowserWindow.getAllWindows().filter(
      (win) => win !== launcherWindow && !win.isDestroyed(),
    );

    const nextGeneration = generation + 1;
    generation = nextGeneration;
    running = { api: started.api, ui: started.ui };
    state.projectRoot = root;
    activeSiteName = nextSiteName;
    session = {
      root,
      apiPort: started.apiPort,
      token: started.token,
      uiUrl: started.uiUrl,
    };
    if (isPackagedRuntime()) {
      installPreviewToken(started.apiPort, started.token);
    }

    try {
      await createMainWindowWithBounds(started.uiUrl);
    } catch (error: unknown) {
      generation += 1;
      running = prevRunning;
      state.projectRoot = prevRoot;
      activeSiteName = prevSiteName;
      session = prevSession;
      mainWindow = prevMain;
      if (isPackagedRuntime() && prevSession !== null) {
        installPreviewToken(prevSession.apiPort, prevSession.token);
      }
      if (prevRunning !== null) {
        watchForCrash(prevRunning.api, isPackagedRuntime() ? 'kernelProcess' : 'apiService');
        if (prevRunning.ui !== null) {
          watchForCrash(prevRunning.ui, 'uiProcess');
        }
      }
      killProcessPair({ api: started.api, ui: started.ui });
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        canceled: false,
        code: 'editor-start-failed',
        message: getDesktopMessages(getActiveLocale()).launcherErrors.editorStartFailed(
          root,
          detail,
        ),
      };
    }

    watchForCrash(started.api, isPackagedRuntime() ? 'kernelProcess' : 'apiService');
    if (started.ui !== null) {
      watchForCrash(started.ui, 'uiProcess');
    }

    for (const win of prevWindows) {
      if (!win.isDestroyed()) {
        if (win === prevMain && !win.isMinimized()) {
          const maximized = win.isMaximized();
          const rect = maximized ? win.getNormalBounds() : win.getBounds();
          void writeWindowBounds(app.getPath('userData'), {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            maximized,
          }).catch(() => undefined);
        }
        win.destroy();
      }
    }
    rendererImportBusy = false;
    await gracefulStopProcessPair(prevRunning);
    createTray();
    void recordRecent(root).then(() => refreshTrayMenu());
    closeLauncher();
    return { ok: true, projectRoot: root };
  } finally {
    booting = false;
    if (
      process.platform !== 'darwin' &&
      !quitting &&
      tray === null &&
      BrowserWindow.getAllWindows().length === 0
    ) {
      app.quit();
    }
  }
}

/**
 * 本机生成的 AI 协作说明（ADR-0089）。只在内存里拼文本、不落盘、不含令牌：
 * 用户复制给外部 AI 后，AI 从同一个站点目录用正式命令接手。
 *
 * 安装包用 `resources/bin/psb.cmd` 与 `resources/git/cmd/git.exe`；开发态用仓库
 * 脚本与 PATH 上的 Git，并明确标注。绝对路径只出现在这份本机说明里，站点内的
 * `.agents/skills` 与版本清单保持可移用。
 */
function buildAiInstructions(): string {
  const root = state.projectRoot;
  if (root === null) {
    return '';
  }
  const packaged = isPackagedRuntime();
  const isWin = process.platform === 'win32';
  const portable = packaged && isWin && isPortableRuntime;
  const command = portable
    ? 'psb'
    : packaged
      ? `"${join(process.resourcesPath, 'bin', isWin ? 'psb.cmd' : 'psb')}"`
      : `node "${join(REPO_ROOT, 'scripts', 'psb.mjs')}"`;
  const git = portable
    ? 'git'
    : packaged && isWin
      ? `"${join(process.resourcesPath, 'git', 'cmd', 'git.exe')}"`
      : 'git';
  return getDesktopMessages(getActiveLocale()).aiInstructions.format({
    root,
    command,
    git,
    packaged,
    portable,
  });
}

function watchForCrash(
  child: ChildProcess,
  labelKey: 'apiService' | 'uiProcess' | 'kernelProcess',
): void {
  const mine = generation;
  child.once('exit', (code) => {
    if (quitting || mine !== generation || crashDialogOpen) {
      return; // 主动退出、重启换代或已弹出故障对话框时不再重复弹窗。
    }
    crashDialogOpen = true;
    stopRunning();
    void (async () => {
      try {
        const m = getDesktopMessages(getActiveLocale());
        const label = m.processLabels[labelKey];
        await appendDesktopLog(`${labelKey} exited unexpectedly with code ${String(code)}`);
        for (;;) {
          const result = await dialog.showMessageBox({
            type: 'error',
            title: 'Light Studio',
            message: m.errors.processExitedTitle(label),
            detail: m.errors.processExitedBody(label, code),
            buttons: [
              m.errors.processRestartButton,
              m.errors.processOpenLogsButton,
              m.errors.processQuitButton,
            ],
            defaultId: 0,
            cancelId: 2,
            noLink: true,
          });
          if (result.response === 1) {
            await openLogsFolder();
            continue;
          }
          if (result.response === 0) {
            if (state.projectRoot !== null) {
              await restartSession(state.projectRoot);
            } else {
              showLauncher();
            }
            return;
          }
          app.quit();
          return;
        }
      } finally {
        crashDialogOpen = false;
      }
    })();
  });
}

/** 杀当前两棵树并使它们的崩溃监听失效（退出兜底共用）。 */
function stopRunning(): void {
  generation += 1;
  rendererImportBusy = false;
  killProcessPair(running);
  running = null;
}

/** 温和停当前两棵树：先发温和退出信号并短暂等待，超时再强制 `killTree`（重启/切站共用）。 */
async function stopRunningGracefully(): Promise<void> {
  generation += 1;
  rendererImportBusy = false;
  const target = running;
  running = null;
  await gracefulStopProcessPair(target);
}

async function handleSecondInstance(argv: readonly string[]): Promise<void> {
  const rawProject = argValue(argv, '--project');
  const project = typeof rawProject === 'string' ? rawProject.trim() : '';
  if (
    project.length > 0 &&
    !project.includes('\0') &&
    !booting &&
    !restartingSession &&
    !projectSwitchInFlight
  ) {
    projectSwitchInFlight = true;
    let switched = false;
    let sameSite = false;
    try {
      const abs = resolve(project);
      if (await isProjectRootDir(abs)) {
        if (
          state.projectRoot !== null &&
          isSameProjectRoot(state.projectRoot, abs) &&
          running !== null
        ) {
          closeLauncher();
          sameSite = true;
        } else {
          switched = await restartSession(abs);
        }
      }
    } finally {
      projectSwitchInFlight = false;
    }
    if (switched) {
      return;
    }
    if (sameSite) {
      showMainWindow();
      return;
    }
  }
  showMainWindow();
}

/** 托盘与第二实例共用的前台动作：隐藏/最小化的窗口先恢复再聚焦（优先主窗口）。 */
function showMainWindow(): void {
  const win =
    (mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow : undefined) ??
    BrowserWindow.getAllWindows().find((item) => item !== launcherWindow) ??
    BrowserWindow.getAllWindows()[0];
  if (win === undefined) {
    return;
  }
  if (win.isMinimized()) {
    win.restore();
  }
  if (!win.isVisible()) {
    win.show();
  }
  win.focus();
}

/** 托盘图标：开发期读 build/icon.png（make-icon 产物），安装包读 extraResources。 */
function trayIconPath(): string {
  return isPackagedRuntime()
    ? join(process.resourcesPath, 'icon.png')
    : join(app.getAppPath(), 'build', 'icon.png');
}

/**
 * 建托盘。图标缺失 / 系统不允许 tray 时只记日志并保持 tray === null——关窗随之
 * 退回「关窗即退出」，不会把窗口藏进一个无法唤回的状态。
 */
function createTray(): void {
  if (tray !== null) {
    return;
  }
  try {
    const icon = nativeImage.createFromPath(trayIconPath());
    if (icon.isEmpty()) {
      throw new Error(getDesktopMessages(getActiveLocale()).capture.trayIconEmpty(trayIconPath()));
    }
    const traySize = process.platform === 'darwin' ? 18 : 16;
    tray = new Tray(icon.resize({ width: traySize, height: traySize }));
    tray.setToolTip(getDesktopMessages(getActiveLocale()).window.launcher);
    if (process.platform !== 'darwin') {
      tray.on('click', showMainWindow);
    }
    void refreshTrayMenu();
  } catch (error) {
    tray = null;
    console.warn('[psb-desktop] Tray unavailable; closing the window will quit the app:', error);
  }
}

/** 托盘菜单（打开工作台 / 最近项目 / 切换或打开站点 / 新建站点 / 退出）。 */
async function refreshTrayMenu(): Promise<void> {
  if (tray === null) {
    return;
  }
  const seq = ++trayRefreshSeq;
  let recent: RecentEntry[] = [];
  try {
    recent = await readValidRecent();
  } catch (error) {
    console.warn('[psb-desktop] Failed to read recent projects; using empty tray menu:', error);
  }
  if (tray === null || seq !== trayRefreshSeq) {
    return;
  }
  const t = getDesktopMessages(getActiveLocale()).tray;
  const recentItems: MenuItemConstructorOptions[] =
    recent.length === 0
      ? [{ label: t.noRecentSites, enabled: false }]
      : recent.map((entry) => ({
          label: basename(entry.root),
          click: () => {
            void openProject(entry.root);
          },
        }));
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t.openWorkbench, click: showMainWindow },
      { label: t.recentSites, submenu: recentItems },
      {
        label: t.openSite,
        click: () => {
          void openProject(undefined);
        },
      },
      { label: t.newSite, click: showLauncher },
      { type: 'separator' },
      {
        label: t.quit,
        click: () => {
          app.quit();
        },
      },
    ]),
  );
}

/**
 * 构建完成通知（S3）：窗口可见时不打扰；不可见（含最小化/收进托盘）才发。
 * 通知不可用或创建失败只记日志，返回 false。
 */
function notifyBuildDone(): boolean {
  const win =
    (mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow : undefined) ??
    BrowserWindow.getAllWindows().find((item) => item !== launcherWindow);
  if (win !== undefined && win.isVisible() && !win.isMinimized()) {
    return false;
  }
  try {
    if (!Notification.isSupported()) {
      console.warn('[psb-desktop] OS notifications unavailable; skipping build-done notification');
      return false;
    }
    const { title, body, xml } = buildBuildDoneToast(getActiveLocale(), {
      useProtocolActivation: protocolRegistered,
    });
    const notification = new Notification({
      title,
      body,
      // D-166 / D-322：Windows 用协议激活的 toast XML——仅当协议成功注册时启用，
      // 便携版/未注册时退回普通通知，由 click 回调唤回窗口。
      ...(process.platform === 'win32' && protocolRegistered ? { toastXml: xml } : {}),
    });
    lastNotification = notification;
    notification.on('click', () => {
      showMainWindow();
    });
    notification.on('close', () => {
      if (lastNotification === notification) {
        lastNotification = null;
      }
    });
    notification.show();
    return true;
  } catch (error) {
    console.warn('[psb-desktop] Build-done notification failed:', error);
    return false;
  }
}

/**
 * 「在文件夹里显示」（D-148）：只接受项目根之内的路径——渲染进程传来的一般是
 * 相对 `session.root` 的素材路径，绝对路径也认（resolve 后落在根下才放行）。
 */
function revealInFolder(target: unknown): boolean {
  if (session === null || typeof target !== 'string' || target.trim().length === 0) {
    return false;
  }
  const abs = resolve(session.root, target);
  if (!isInside(session.root, abs) || !existsSync(abs)) {
    return false;
  }
  try {
    const realRoot = realpathSync(session.root);
    const realAbs = realpathSync(abs);
    if (!isInside(realRoot, realAbs)) {
      return false;
    }
    shell.showItemInFolder(realAbs);
    return true;
  } catch {
    return false;
  }
}

/**
 * 拖拽导入的路径校验（D-148）：真正的校验逻辑在 services（可单测）；这里只补
 * 「还没有项目」这层会话判断。
 */
async function resolveImportPathsForSession(
  paths: unknown,
): Promise<ResolveImportPathsResult | { readonly ok: false; readonly reason: 'no-project' }> {
  if (session === null) {
    return { ok: false, reason: 'no-project' };
  }
  return resolveImportPaths(session.root, paths);
}

/**
 * 「打开下载页」（ADR-0060）：只放行 http/https 绝对地址——`shell.openExternal`
 * 吃任意协议，渲染进程传来的字符串必须在主进程再校验一道，防 file: 等协议注入。
 */
async function openUpdatePage(url: unknown): Promise<boolean> {
  if (!isManifestUrl(url)) {
    return false;
  }
  try {
    await shell.openExternal(url);
    return true;
  } catch {
    return false;
  }
}

/** 记最近项目（写失败忽略；损坏时先隔离为 .corrupt 备份，读失败不覆盖原文件）。 */
async function recordRecent(projectRoot: string): Promise<void> {
  try {
    const dir = app.getPath('userData');
    const updated = await updateRecentFile(dir, (entries) => addRecent(entries, projectRoot), {
      quarantineCorrupt: true,
    });
    if (!updated.ok) {
      console.warn(`[psb-desktop] Skipped recording recent.json (${updated.reason ?? 'error'})`);
    } else if (updated.quarantinedPath !== undefined) {
      console.warn(`[psb-desktop] Quarantined corrupted recent.json to ${updated.quarantinedPath}`);
    }
  } catch {
    // 忽略。
  }
}

/** 读最近项目并丢弃已失效的条目（目录被删 / 不再是项目根）。 */
async function readValidRecent(): Promise<RecentEntry[]> {
  const res = await readRecentFileDetailed(app.getPath('userData'));
  if (!res.ok) {
    console.warn(`[psb-desktop] Failed to read recent.json (${res.reason})`);
    return [];
  }
  const valid: RecentEntry[] = [];
  for (const entry of res.entries) {
    if (await isProjectRootDir(entry.root)) {
      valid.push(entry);
    }
  }
  return valid;
}

/**
 * 原生目录选择器；用户取消返回 null。标题按用途区分（项目根 / 照片来源）。
 *
 * `PSB_DESKTOP_E2E_PICK_DIR` 是**仅测试**的替身：原生选择器无法被 Playwright
 * 驱动，e2e 用它指定「用户在对话框里会选的那个目录」；值 `__cancel__` 模拟取消。
 * 生产不设置该变量，代码路径与真实选择器一致（选完后的校验/初始化/起会话不变）。
 */
async function pickDirectory(
  win: BrowserWindow | undefined,
  title?: string,
): Promise<string | null> {
  const override = process.env.PSB_DESKTOP_E2E_PICK_DIR;
  if (override === '__cancel__') {
    return null;
  }
  if (override !== undefined && override !== '') {
    return resolve(override);
  }
  const dialogs = getDesktopMessages(getActiveLocale()).dialogs;
  const options: OpenDialogOptions = {
    title: title ?? dialogs.pickProjectDirTitle,
    buttonLabel: dialogs.selectFolderButton,
    properties: ['openDirectory'],
  };
  const result = await showSingleOpenDialog(win, options);
  const first = result.filePaths[0];
  return result.canceled || first === undefined ? null : first;
}
