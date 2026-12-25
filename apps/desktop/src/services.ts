/**
 * 子进程编排（ADR-0028 / D-145）：壳不复制服务端启动逻辑，spawn 既有入口。
 *
 * 两条路径（Wave 7 / ADR-0029）：
 * - 开发（`app.isPackaged === false`）：先 API（`apps/studio/scripts/serve.mjs`，
 *   端口由内核选）再界面（Vite dev，端口由壳选好经 `PSB_STUDIO_UI_PORT` 传入；
 *   Vite 配置加载时读 `session.json` 配反代，顺序反了会拿到旧端口）。
 * - 安装包（`true`）：只起 `resources/kernel/server.mjs`（esbuild 单文件，S2），
 *   内核同源提供 `resources/ui`；不起 pnpm，也不起第二个子进程。
 *
 * 就绪判定：API 侧轮询 `<项目>/.studio/session.json` 且 `pid === 子进程 pid`
 * 才认（防陈旧文件）；开发界面的就绪另轮询 `http://127.0.0.1:<uiPort>/`。
 * 退出：Windows `taskkill /pid <pid> /T /F` 杀整棵树；只杀自己 spawn 的 pid，
 * 不按名字杀（用户可能有别的 electron/node 进程）。
 *
 * 「新建站点」的初始化进程不走 `killTree` 那条只发请求、不等结果的路：它跑在作业对象
 * 里，收尾确认见下方「初始化守护进程」一节（ADR-0089 D-260）。
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveDesktopGit, type InitInvocation, type InitProcess } from './create-project.js';
import { DEFAULT_DESKTOP_LOCALE, getDesktopMessages, type DesktopLocale } from './i18n.js';

/**
 * 开发布局：`dist/services.js`（apps/desktop/dist）→ 上三层 = 仓库根。
 *
 * 安装包里本文件在 `resources/app.asar/dist/services.js`，这个常量会指进 asar
 * 内部，**生产路径一律不用它**；内核、界面、模板都从 `process.resourcesPath`
 * 拼（见 `packagedLayout`）。保留模块级计算是为了开发路径零改动。
 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SERVE_SCRIPT = join(REPO_ROOT, 'apps', 'studio', 'scripts', 'serve.mjs');

/** 安装包内的固定布局（electron-builder.yml 的 extraResources 与它对账）。 */
export interface PackagedLayout {
  readonly kernelEntry: string;
  readonly uiDir: string;
  readonly styleFamiliesDir: string;
  /** 随包离线运行时厂商脚本目录（`PSB_RUNTIME_VENDORS` 指向）。 */
  readonly runtimeVendorsDir: string;
  /** 随包 Git（MinGit）入口；安装版所有 Git 操作都由它解析，不读系统 PATH。 */
  readonly gitExecutable: string;
  /** 随包正式命令入口目录（`psb.cmd`）。 */
  readonly binDir: string;
}

export function packagedLayout(
  resourcesPath: string,
  platform: NodeJS.Platform = process.platform,
): PackagedLayout {
  return {
    kernelEntry: join(resourcesPath, 'kernel', 'server.mjs'),
    uiDir: join(resourcesPath, 'ui'),
    styleFamiliesDir: join(resourcesPath, 'style-families'),
    runtimeVendorsDir: join(resourcesPath, 'runtime-vendors'),
    gitExecutable: platform === 'win32' ? join(resourcesPath, 'git', 'cmd', 'git.exe') : '',
    binDir: join(resourcesPath, 'bin'),
  };
}

/**
 * 安装包会话的预览路由 MatchPattern 列表：覆盖整站预览 `/api/preview/*`、
 * 单板块实时预览与子资源/互动路由 `/api/blocks/preview*`、板块缩略图 `/api/blocks/thumb*`，
 * 以及同源原型沙盒预览 `/api/ai/prototypes/:protoId/preview*` 与白名单静态资源 `/api/ai/prototypes/:protoId/assets/*`。
 */
export function previewTokenFilterUrls(apiPort: number): string[] {
  const origin = `http://127.0.0.1:${String(apiPort)}`;
  return [
    `${origin}/api/preview/*`,
    `${origin}/api/blocks/preview*`,
    `${origin}/api/blocks/thumb*`,
    `${origin}/api/ai/prototypes/*/preview*`,
    `${origin}/api/ai/prototypes/*/assets/*`,
  ];
}

/**
 * 判断请求 URL 是否属于本会话的免手写令牌预览面（由 Electron webRequest 补 `x-psb-token`）。
 * 使用 `new URL()` 严格核对环回 origin 与规范化 pathname，拒绝错误端口、外源与路径穿越。
 */
export function shouldAttachPreviewToken(rawUrl: string, apiPort: number): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.origin !== `http://127.0.0.1:${String(apiPort)}`) {
    return false;
  }
  const path = parsed.pathname;
  if (/(?:%2e|%2f|%5c)/iu.test(path) || path.includes('..')) {
    return false;
  }
  if (
    path.startsWith('/api/preview/') ||
    path === '/api/blocks/preview' ||
    path.startsWith('/api/blocks/preview/') ||
    path.startsWith('/api/blocks/preview-') ||
    path === '/api/blocks/thumb' ||
    path.startsWith('/api/blocks/thumb/')
  ) {
    return true;
  }
  const protoMatch = /^\/api\/ai\/prototypes\/([^/]+)\/(.+)$/u.exec(path);
  if (protoMatch !== null) {
    const protoId = protoMatch[1]!;
    const rest = protoMatch[2]!;
    if (protoId === '.' || protoId === '..') {
      return false;
    }
    if (rest === 'preview' || rest.startsWith('preview/') || rest.startsWith('preview-')) {
      return true;
    }
    if (
      rest.startsWith('assets/') &&
      rest.length > 'assets/'.length &&
      !rest.slice('assets/'.length).includes('/')
    ) {
      return true;
    }
  }
  return false;
}

/** API 就绪后从 `.studio/session.json` 读出的会话（形状见 studio-http.md §1）。 */
export interface ApiSession {
  readonly port: number;
  readonly token: string;
}

/**
 * 校验 `session.json` 的内容并只认自己 spawn 的进程：pid 不符 = 陈旧文件（上一
 * 次没清掉的），继续轮询等本次服务覆写；port/token 形状不对也视为还没就绪。
 * 纯函数（D-152 单测覆盖：正常 / 陈旧 pid / 坏 JSON / 字段缺失）。
 */
export function parseSessionFile(raw: string, expectedPid: number): ApiSession | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (record.pid !== expectedPid) {
    return null;
  }
  if (typeof record.port !== 'number' || !Number.isInteger(record.port) || record.port <= 0) {
    return null;
  }
  if (typeof record.token !== 'string' || record.token.length === 0) {
    return null;
  }
  return { port: record.port, token: record.token };
}

/** 环绕字符串读法：路径 a 是否在根 b 之内（含相等）。纯函数，S4 的路径校验也用它。 */
export function isInside(
  root: string,
  target: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform === 'win32' || /^[A-Za-z]:[\\/]/u.test(root) || root.includes('\\')) {
    const normalize = (value: string): string =>
      value.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();
    const a = normalize(root);
    const b = normalize(target);
    return b === a || b.startsWith(`${a}\\`);
  }
  const rel = posix.relative(posix.resolve(root), posix.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !posix.isAbsolute(rel));
}

/**
 * 壳级最小项目根校验（D-146）：`project.json` 存在且能读出 `schemaVersion`
 * 字段即认；是否真的是合法项目由服务端 `startStudio` 再验一次（不合法退出码 2，
 * 走启动失败路径），两次校验以服务端那次为准。
 */
export async function isProjectRootDir(dir: string): Promise<boolean> {
  try {
    const parsed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return false;
    }
    return (
      typeof (parsed as Record<string, unknown>).schemaVersion === 'string' ||
      typeof (parsed as Record<string, unknown>).schemaVersion === 'number'
    );
  } catch {
    return false;
  }
}

/**
 * 选一个空闲端口：`listen(0)` 由内核分配后立刻关掉再用。竞态明写在这里——
 * close 到 Vite 真正 listen 之间端口可能被抢；Vite 是 `strictPort: true`，抢不到
 * 会直接报错退出，壳在外面重选重试（见 main.ts 的 boot，最多 3 次）。
 */
export function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

/**
 * 轮询 `session.json` 直到它属于 `expectedPid` 这个进程（防陈旧文件：上一轮没清
 * 干净的文件 pid 不符，继续等本次服务覆写）。纯 Node 逻辑（D-152 单测：临时目录
 * + 假 pid，含陈旧与超时分支）；`read` 供测试注入。
 */
export async function waitForSession(
  sessionFile: string,
  expectedPid: number,
  timeoutMs: number,
  read: (path: string) => Promise<string> = readFileOrEmpty,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<ApiSession> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const session = parseSessionFile(await read(sessionFile), expectedPid);
    if (session !== null) {
      return session;
    }
    if (Date.now() > deadline) {
      throw new Error(
        getDesktopMessages(locale).services.waitForSessionTimeout(timeoutMs, sessionFile),
      );
    }
    await sleep(250);
  }
}

export interface DesktopCaptureBridgeEnv {
  readonly url: string;
  readonly token: string;
}

export const DESKTOP_CAPTURE_POINTER_FILE = 'desktop-capture.json';

export interface DesktopCapturePointerRecord {
  readonly version: 1;
  readonly url: string;
  readonly token: string;
  readonly pid: number;
  readonly updatedAt: string;
}

/**
 * 起 API 子进程：Electron 自带 Node（`ELECTRON_RUN_AS_NODE=1`）直接跑
 * `serve.mjs`，参数只有 `--project`（端口由内核选，D-111 的入口不变）；
 * `INIT_CWD` 指向项目根，serve.mjs 按它解析相对路径。返回子进程与会话。
 */
export async function startApi(
  projectRoot: string,
  timeoutMs: number,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
  captureBridge?: DesktopCaptureBridgeEnv,
): Promise<{ child: ChildProcess; session: ApiSession }> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    INIT_CWD: projectRoot,
    PSB_DESKTOP_PARENT_PID: String(process.pid),
    PSB_DESKTOP_PARENT_STDIN_WATCH: '1',
    ...(captureBridge === undefined
      ? {}
      : {
          PSB_DESKTOP_CAPTURE_URL: captureBridge.url,
          PSB_DESKTOP_CAPTURE_TOKEN: captureBridge.token,
        }),
  };
  const child = spawn(process.execPath, [SERVE_SCRIPT, '--project', projectRoot], {
    cwd: REPO_ROOT,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  child.stdin?.on('error', () => undefined);
  const started = await awaitWithSession(child, projectRoot, timeoutMs, locale);
  await updateDesktopUserPointer(projectRoot, started.child.pid).catch(() => undefined);
  return started;
}

/**
 * 安装包路径（Wave 7 S4）：`process.execPath` 就是 `LightStudio.exe`（macOS 为 `LightStudio.app`），带
 * `ELECTRON_RUN_AS_NODE=1` 仍按 Node 跑 `resources/kernel/server.mjs`；`--ui-dir`
 * 让内核同源提供构建后的界面（S1），并显式注入随包模板与生产风格族目录。
 * 不再 spawn pnpm / Vite。
 */
export async function startPackagedApi(
  projectRoot: string,
  resourcesPath: string,
  timeoutMs: number,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
  captureBridge?: DesktopCaptureBridgeEnv,
): Promise<{ child: ChildProcess; session: ApiSession }> {
  const layout = packagedLayout(resourcesPath);
  if (!existsSync(layout.kernelEntry)) {
    throw new Error(getDesktopMessages(locale).services.packagedKernelMissing(layout.kernelEntry));
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    INIT_CWD: projectRoot,
    PSB_PRODUCTION_STYLE_FAMILIES: layout.styleFamiliesDir,
    PSB_RUNTIME_VENDORS: layout.runtimeVendorsDir,
    PSB_DESKTOP_PARENT_PID: String(process.pid),
    PSB_DESKTOP_PARENT_STDIN_WATCH: '1',
    ...(captureBridge === undefined
      ? {}
      : {
          PSB_DESKTOP_CAPTURE_URL: captureBridge.url,
          PSB_DESKTOP_CAPTURE_TOKEN: captureBridge.token,
        }),
  };
  const resolvedGit = resolveDesktopGit({ packaged: true, resourcesPath });
  if (layout.gitExecutable.length > 0) {
    env['PSB_GIT_EXECUTABLE'] = layout.gitExecutable;
  } else if (resolvedGit.available && resolvedGit.command !== 'git') {
    env['PSB_GIT_EXECUTABLE'] = resolvedGit.command;
  }
  const child = spawn(
    process.execPath,
    [layout.kernelEntry, '--project', projectRoot, '--ui-dir', layout.uiDir],
    {
      cwd: projectRoot,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    },
  );
  child.stdin?.on('error', () => undefined);
  const started = await awaitWithSession(child, projectRoot, timeoutMs, locale);
  await updateDesktopUserPointer(projectRoot, started.child.pid).catch(() => undefined);
  return started;
}

interface DesktopKnownSiteEntry {
  readonly root: string;
  readonly siteName: string;
  readonly lastOpenedAt: string;
  readonly schemaVersion?: number;
}

export function resolveDesktopUserPointerDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const explicitPointer = env['PSB_USER_POINTER_DIR']?.trim();
  if (explicitPointer !== undefined && explicitPointer.length > 0) {
    return resolve(explicitPointer);
  }
  const desktopUserData = env['PSB_DESKTOP_USER_DATA']?.trim();
  if (desktopUserData !== undefined && desktopUserData.length > 0) {
    return resolve(desktopUserData);
  }
  if (platform === 'win32') {
    const appData = env['APPDATA']?.trim();
    const base =
      appData !== undefined && appData.length > 0 ? appData : join(home, 'AppData', 'Roaming');
    return join(base, 'light-studio');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'light-studio');
  }
  const xdgConfig = env['XDG_CONFIG_HOME']?.trim();
  const base = xdgConfig !== undefined && xdgConfig.length > 0 ? xdgConfig : join(home, '.config');
  return join(base, 'light-studio');
}

async function writePointerJsonAtomic(
  target: string,
  value: unknown,
  mode?: number,
): Promise<void> {
  const dir = dirname(target);
  const temp = join(
    dir,
    `${basename(target)}.${String(process.pid)}.${String(Date.now())}.${Math.random().toString(36).slice(2, 8)}.tmp`,
  );
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      ...(mode === undefined ? {} : { mode }),
    });
    if (mode !== undefined) {
      await chmod(temp, mode).catch(() => undefined);
    }
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function writeDesktopCapturePointer(
  input: { readonly url: string; readonly token: string; readonly pid?: number },
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly platform?: NodeJS.Platform;
    readonly homeDir?: string;
    readonly now?: () => Date;
  },
): Promise<DesktopCapturePointerRecord> {
  const platform = options?.platform ?? process.platform;
  const dir = resolveDesktopUserPointerDir(options?.env, platform, options?.homeDir);
  const record: DesktopCapturePointerRecord = {
    version: 1,
    url: input.url,
    token: input.token,
    pid: input.pid ?? process.pid,
    updatedAt: (options?.now ?? (() => new Date()))().toISOString(),
  };
  await writePointerJsonAtomic(join(dir, DESKTOP_CAPTURE_POINTER_FILE), record, 0o600);
  return record;
}

export async function removeDesktopCapturePointer(
  expectedPid: number = process.pid,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly platform?: NodeJS.Platform;
    readonly homeDir?: string;
  },
): Promise<boolean> {
  const platform = options?.platform ?? process.platform;
  const dir = resolveDesktopUserPointerDir(options?.env, platform, options?.homeDir);
  const target = join(dir, DESKTOP_CAPTURE_POINTER_FILE);
  try {
    const raw = await readFile(target, 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/u, '')) as { pid?: unknown };
    if (parsed?.pid !== expectedPid) {
      return false;
    }
    await rm(target, { force: true });
    return true;
  } catch {
    return false;
  }
}

export function removeDesktopCapturePointerSync(
  expectedPid: number = process.pid,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly platform?: NodeJS.Platform;
    readonly homeDir?: string;
  },
): boolean {
  const platform = options?.platform ?? process.platform;
  const dir = resolveDesktopUserPointerDir(options?.env, platform, options?.homeDir);
  const target = join(dir, DESKTOP_CAPTURE_POINTER_FILE);
  try {
    const raw = readFileSync(target, 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/u, '')) as { pid?: unknown };
    if (parsed?.pid !== expectedPid) {
      return false;
    }
    rmSync(target, { force: true });
    return true;
  } catch {
    return false;
  }
}

async function readSiteMetaLite(
  projectRoot: string,
): Promise<{ readonly siteName: string; readonly schemaVersion?: number }> {
  try {
    const raw = await readFile(join(projectRoot, 'project.json'), 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/u, '')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { siteName: '' };
    }
    const doc = parsed as Record<string, unknown>;
    const site = doc['site'];
    const siteName =
      typeof site === 'object' && site !== null && !Array.isArray(site)
        ? typeof (site as Record<string, unknown>)['name'] === 'string'
          ? ((site as Record<string, unknown>)['name'] as string)
          : ''
        : '';
    const schemaVersion =
      typeof doc['schemaVersion'] === 'number' && Number.isInteger(doc['schemaVersion'])
        ? doc['schemaVersion']
        : undefined;
    return {
      siteName,
      ...(schemaVersion === undefined ? {} : { schemaVersion }),
    };
  } catch {
    return { siteName: '' };
  }
}

function normalizePointerRootKey(root: string, platform: NodeJS.Platform): string {
  const normalized = resolve(root).replace(/[\\/]+$/u, '');
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export async function updateDesktopUserPointer(
  projectRoot: string,
  pid?: number,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly platform?: NodeJS.Platform;
    readonly homeDir?: string;
    readonly now?: () => Date;
  },
): Promise<void> {
  const platform = options?.platform ?? process.platform;
  const dir = resolveDesktopUserPointerDir(options?.env, platform, options?.homeDir);
  const resolvedRoot = resolve(projectRoot);
  const nowIso = (options?.now ?? (() => new Date()))().toISOString();
  const meta = await readSiteMetaLite(resolvedRoot);

  const activePointer = {
    version: 1 as const,
    root: resolvedRoot,
    siteName: meta.siteName,
    updatedAt: nowIso,
    updatedBy: 'studio' as const,
    ...(pid !== undefined && Number.isInteger(pid) && pid > 0 ? { pid } : {}),
  };
  await writePointerJsonAtomic(join(dir, 'active-project.json'), activePointer);

  const knownFile = join(dir, 'known-sites.json');
  let existingSites: DesktopKnownSiteEntry[] = [];
  try {
    const raw = await readFile(knownFile, 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/u, '')) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      (parsed as Record<string, unknown>)['version'] === 1 &&
      Array.isArray((parsed as Record<string, unknown>)['sites'])
    ) {
      for (const item of (parsed as Record<string, unknown>)['sites'] as unknown[]) {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        if (
          typeof rec['root'] === 'string' &&
          rec['root'].trim().length > 0 &&
          typeof rec['siteName'] === 'string' &&
          typeof rec['lastOpenedAt'] === 'string'
        ) {
          existingSites.push({
            root: resolve(rec['root']),
            siteName: rec['siteName'],
            lastOpenedAt: rec['lastOpenedAt'],
            ...(typeof rec['schemaVersion'] === 'number' && Number.isInteger(rec['schemaVersion'])
              ? { schemaVersion: rec['schemaVersion'] }
              : {}),
          });
        }
      }
    }
  } catch {
    existingSites = [];
  }

  const targetKey = normalizePointerRootKey(resolvedRoot, platform);
  const nextEntry: DesktopKnownSiteEntry = {
    root: resolvedRoot,
    siteName: meta.siteName,
    lastOpenedAt: nowIso,
    ...(meta.schemaVersion === undefined ? {} : { schemaVersion: meta.schemaVersion }),
  };
  const nextSites = [
    nextEntry,
    ...existingSites.filter((item) => normalizePointerRootKey(item.root, platform) !== targetKey),
  ]
    .sort((left, right) => right.lastOpenedAt.localeCompare(left.lastOpenedAt))
    .slice(0, 50);

  await writePointerJsonAtomic(knownFile, {
    version: 1 as const,
    sites: nextSites,
    updatedAt: nowIso,
  });
}

/** 等子进程写出的 `session.json` 并认 pid；失败路径按 pid 杀树，不留孤儿。 */
async function awaitWithSession(
  child: ChildProcess,
  projectRoot: string,
  timeoutMs: number,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<{ child: ChildProcess; session: ApiSession }> {
  const m = getDesktopMessages(locale).services;
  const stderrTail = createTail(child);
  const pid = child.pid;
  if (pid === undefined) {
    throw new Error(m.apiMissingPid);
  }
  const sessionFile = join(projectRoot, '.studio', 'session.json');
  const deadline = Date.now() + timeoutMs;
  try {
    for (;;) {
      // 子进程先退了就不必等超时（多半是 --project 无效，入口退出码 2）。
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(m.apiExitedEarly(child.exitCode, stderrTail()));
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(m.apiReadyTimeout(timeoutMs, stderrTail()));
      }
      try {
        // 短窗轮询：窗口内要么拿到会话，要么回头检查子进程是否已退、时间是否耗尽。
        const session = await waitForSession(
          sessionFile,
          pid,
          Math.min(remaining, 250),
          readFileOrEmpty,
          locale,
        );
        return { child, session };
      } catch {
        // 本轮窗口没等到：回循环顶。
      }
    }
  } catch (error: unknown) {
    // 失败路径不留孤儿：ELECTRON_RUN_AS_NODE 的进程名仍是 electron.exe，只能按 pid 杀。
    killTree(pid);
    throw error;
  }
}

/**
 * 起界面子进程：`pnpm --filter @psb/studio dev`。pnpm 是 .cmd 垫片，`spawn` 不做
 * PATHEXT 解析，包一层 `ComSpec /c`（已知坑：Electron 继承的 PATH 里有 pnpm，
 * 但直接 spawn 'pnpm' 在 Windows 上找不到）。就绪由调用方轮询 UI 地址。
 */
export function startUi(projectRoot: string, uiPort: number): ChildProcess {
  const env = {
    ...process.env,
    PSB_STUDIO_PROJECT: projectRoot,
    PSB_STUDIO_UI_PORT: String(uiPort),
    NODE_ENV: 'development',
  };
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec ?? 'cmd.exe';
    return spawn(comspec, ['/d', '/s', '/c', 'pnpm --filter @psb/studio dev'], {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  }
  return spawn('pnpm', ['--filter', '@psb/studio', 'dev'], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
}

/** 轮询 UI 首页直到 200（Vite 起来之前连接被拒，视为未就绪继续等）。 */
export async function waitForUi(
  uiPort: number,
  timeoutMs: number,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(uiPort)}/`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        return;
      }
    } catch {
      // 还没起来：继续轮询。
    }
    if (Date.now() > deadline) {
      throw new Error(getDesktopMessages(locale).services.uiReadyTimeout(uiPort));
    }
    await sleep(250);
  }
}

/** 杀整棵进程树（Windows taskkill /T；POSIX 平台先尝试 -pid 整组 SIGTERM，超时补发 SIGKILL）。 */
export function killTree(pid: number): void {
  if (process.platform === 'win32') {
    const res = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 3000,
    });
    if (res.error !== undefined || (res.status !== 0 && res.status !== 128)) {
      console.warn(
        `[psb-desktop] taskkill failed for pid ${String(pid)} (status=${String(res.status)}, error=${res.error?.message ?? 'none'}); falling back to SIGKILL`,
      );
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // 已退出。
      }
    }
    return;
  }
  let targetPid: number | null = null;
  try {
    process.kill(-pid, 'SIGTERM');
    targetPid = -pid;
  } catch {
    // 非进程组首进程或已退出，回退单 pid。
  }
  if (targetPid === null) {
    try {
      process.kill(pid, 'SIGTERM');
      targetPid = pid;
    } catch {
      // 进程已经不在了：退出清理不需要报错。
      return;
    }
  }
  const killTarget = targetPid;
  const timer = setTimeout(() => {
    try {
      process.kill(killTarget, 'SIGKILL');
    } catch {
      // 已退出。
    }
  }, 1500);
  timer.unref();
}

/*
 * ───────────────────────── 初始化守护进程（ADR-0089 D-260）─────────────────────────
 *
 * 把一次新建站点的整棵写进程树圈进 Windows 作业对象。
 *
 * 为什么需要它：桌面只看得见自己直接启动的那个内核进程；内核或它跑的 Git 钩子可以留下
 * 任意映像名、只靠工作目录访问站点的后代。这类进程不按父子链排队，命令行和映像名也没有
 * 共同特征——任何靠「认领可疑孤儿」的进程表枚举都只是推断，还会随机器上无关进程的有无
 * 而变（r92 红证）。作业对象是操作系统自带的进程生命周期边界：进程一旦在作业内创建，
 * 它的后代除非显式获准否则都在作业里；作业里还剩什么，由系统回答，不由我们猜。
 *
 * 分工：
 * - 桌面只 spawn 一个守护进程（系统自带 PowerShell 5.1，脚本作为命令参数传入，不落脚本
 *   文件），把「启动参数」写在它标准输入的第一行，之后读它追加写出的报告文件；
 * - 守护进程创建作业（`KILL_ON_JOB_CLOSE`，不允许脱离），把内核以挂起状态创建、加入作业
 *   后才恢复——内核执行第一条指令之前已经在作业里；内核退出后先把作业清空再报告；
 * - 桌面只在报告写明「作业内已无活动进程」时才认为本轮写进程全部停止。
 *
 * 与守护进程的约定（报告是只追加的 JSON 行，位于系统临时目录下本轮专属的子目录）：
 * - `starting`：即将创建内核。此前不会有任何子进程；
 * - `started`：内核已恢复运行，带 pid（`.lock` 归属证明用）；
 * - `final`：内核已退出、作业已收尾，带内核退出码与 `jobEmpty`（是否观察到作业清空）；
 * - `failed` / `unavailable`：守护进程自己没能完成，带说明。
 * 标准输入在第一行之后出现任何内容（或读到结尾）都表示「结束整棵树」——桌面应用意外
 * 退出时管道关闭，走的也是这条路，不会留下无人看管的初始化进程。
 *
 * 内核的标准输出/错误直接继承自守护进程，桌面按原来的方式读尾部，不经过转发。
 */

/** 守护进程等待作业清空的上限；必须小于调用方等待守护进程退出的上限。 */
export const SUPERVISOR_DRAIN_MS = 8_000;

/** 等守护进程报告「内核已启动」的上限（含 PowerShell 启动与内嵌代码编译，实测约 0.7 秒）。 */
export const SUPERVISOR_START_TIMEOUT_MS = 60_000;

/** 轮询报告文件的间隔。 */
const SUPERVISOR_POLL_MS = 15;

/**
 * 守护进程脚本。保持纯 ASCII、不含反引号与 `${`：它作为 `-Command` 的参数原文传给
 * PowerShell（编码后 base64 会逼近命令行 3.27 万字符的上限，原文只有约 1.15 万）。
 * 内嵌的 C# 只用 .NET Framework 自带编译器支持的老语法（系统自带的 csc 是 C# 5）。
 */
export const SUPERVISOR_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
# The launch request is the first line of stdin, UTF-8 (site paths may be non-ASCII).
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$line = $reader.ReadLine()
$report = ''
$exe = ''
$args0 = @()
$cwd = ''
$drainMs = 8000
if ($null -ne $line) {
  $spec = $line | ConvertFrom-Json
  $report = [string]$spec.report
  $exe = [string]$spec.exe
  $args0 = @($spec.args | ForEach-Object { [string]$_ })
  $cwd = [string]$spec.cwd
  $drainMs = [int]$spec.drainMs
}
$source = @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class PsbInitSupervisor
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX; public int dwY; public int dwXSize; public int dwYSize;
        public int dwXCountChars; public int dwYCountChars; public int dwFillAttribute; public int dwFlags;
        public short wShowWindow; public short cbReserved2; public IntPtr lpReserved2;
        public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId; }
    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS { public ulong ReadOperationCount; public ulong WriteOperationCount; public ulong OtherOperationCount; public ulong ReadTransferCount; public ulong WriteTransferCount; public ulong OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_ACCOUNTING_INFORMATION
    {
        public long TotalUserTime; public long TotalKernelTime; public long ThisPeriodTotalUserTime; public long ThisPeriodTotalKernelTime;
        public uint TotalPageFaultCount; public uint TotalProcesses; public uint ActiveProcesses; public uint TotalTerminatedProcesses;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public int bInheritHandle; }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION lpInfo, uint cb);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(IntPtr hJob, int infoClass, out JOBOBJECT_BASIC_ACCOUNTING_INFORMATION lpInfo, uint cb, IntPtr lpReturnLength);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr hJob, uint uExitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcessW(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr hThread);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateFileW(string name, uint access, uint share, ref SECURITY_ATTRIBUTES sa, uint disposition, uint flags, IntPtr template);

    private sealed class Win32Failed : Exception
    {
        public Win32Failed(string what) : base(what + " failed: " + new Win32Exception(Marshal.GetLastWin32Error()).Message) { }
    }

    // Windows command-line quoting (the rules CreateProcess consumers expect).
    private static string Quote(string arg)
    {
        StringBuilder b = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in arg)
        {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { b.Append('\\', (slashes * 2) + 1); b.Append('"'); }
            else { if (slashes > 0) b.Append('\\', slashes); b.Append(c); }
            slashes = 0;
        }
        if (slashes > 0) b.Append('\\', slashes * 2);
        return b.Append('"').ToString();
    }

    private static string Json(string value)
    {
        StringBuilder b = new StringBuilder("\"");
        foreach (char c in value)
        {
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }

    private static void Emit(string report, string line)
    {
        File.AppendAllText(report, line + "\n", new UTF8Encoding(false));
    }

    private static uint ActiveProcesses(IntPtr job)
    {
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info;
        if (!QueryInformationJobObject(job, 1, out info, (uint)Marshal.SizeOf(typeof(JOBOBJECT_BASIC_ACCOUNTING_INFORMATION)), IntPtr.Zero))
            throw new Win32Failed("QueryInformationJobObject");
        return info.ActiveProcesses;
    }

    // End whatever the job still holds and observe it empty. A member that was itself in the
    // middle of creating a child when TerminateJobObject ran can leave that child behind, so
    // terminate and query again until the count stays at zero or the budget is spent.
    private static bool Drain(IntPtr job, int budgetMs)
    {
        DateTime deadline = DateTime.UtcNow.AddMilliseconds(budgetMs);
        for (;;)
        {
            if (!TerminateJobObject(job, 1)) throw new Win32Failed("TerminateJobObject");
            if (ActiveProcesses(job) == 0)
            {
                Thread.Sleep(40);
                if (!TerminateJobObject(job, 1)) throw new Win32Failed("TerminateJobObject");
                if (ActiveProcesses(job) == 0) return true;
            }
            if (DateTime.UtcNow > deadline) return false;
            Thread.Sleep(25);
        }
    }

    public static int Run(StreamReader stdin, string report, string exe, string[] args, string cwd, int drainMs)
    {
        IntPtr job = IntPtr.Zero; IntPtr process = IntPtr.Zero; IntPtr nul = IntPtr.Zero;
        int pid = 0; bool created = false;
        try
        {
            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new Win32Failed("CreateJobObject");
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            limits.BasicLimitInformation.LimitFlags = 0x00002000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION))))
                throw new Win32Failed("SetInformationJobObject");

            SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES();
            sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)); sa.bInheritHandle = 1;
            nul = CreateFileW("NUL", 0x80000000, 3, ref sa, 3, 0, IntPtr.Zero);
            if (nul == new IntPtr(-1)) throw new Win32Failed("CreateFile(NUL)");

            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO)); si.dwFlags = 0x00000100; // STARTF_USESTDHANDLES
            si.hStdInput = nul; si.hStdOutput = GetStdHandle(-11); si.hStdError = GetStdHandle(-12);

            StringBuilder command = new StringBuilder(Quote(exe));
            foreach (string arg in args) command.Append(' ').Append(Quote(arg));

            // From this line on, a failure no longer means "nothing was ever created".
            Emit(report, "{\"v\":1,\"state\":\"starting\"}");
            PROCESS_INFORMATION pi;
            // CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW.
            if (!CreateProcessW(exe, command, IntPtr.Zero, IntPtr.Zero, true, 0x00000004 | 0x00000400 | 0x08000000, IntPtr.Zero, cwd, ref si, out pi))
                throw new Win32Failed("CreateProcess");
            created = true; process = pi.hProcess; pid = pi.dwProcessId;
            // In the job before its first instruction. If it cannot be put there, it never runs.
            if (!AssignProcessToJobObject(job, pi.hProcess))
            {
                int error = Marshal.GetLastWin32Error();
                TerminateProcess(pi.hProcess, 1);
                WaitForSingleObject(pi.hProcess, 5000);
                throw new Win32Failed("AssignProcessToJobObject (" + error + ")");
            }
            if (ResumeThread(pi.hThread) == 0xFFFFFFFF) throw new Win32Failed("ResumeThread");
            CloseHandle(pi.hThread);
            Emit(report, "{\"v\":1,\"state\":\"started\",\"pid\":" + pid.ToString() + "}");

            ManualResetEvent stop = new ManualResetEvent(false);
            Thread reader = new Thread(delegate()
            {
                try { while (stdin.ReadLine() != null) { } }
                catch { }
                stop.Set();
            });
            reader.IsBackground = true;
            reader.Start();

            for (;;)
            {
                if (WaitForSingleObject(process, 20) == 0) break;
                if (stop.WaitOne(0)) { TerminateJobObject(job, 1); WaitForSingleObject(process, 5000); break; }
            }

            bool empty = Drain(job, drainMs);
            uint code;
            GetExitCodeProcess(process, out code);
            Emit(report, "{\"v\":1,\"state\":\"final\",\"pid\":" + pid.ToString() + ",\"exitCode\":" + ((int)code).ToString() + ",\"jobEmpty\":" + (empty ? "true" : "false") + "}");
            return (int)code;
        }
        catch (Exception error)
        {
            if (created)
            {
                TerminateJobObject(job, 1);
                TerminateProcess(process, 1);
                WaitForSingleObject(process, 5000);
            }
            try
            {
                Emit(report, "{\"v\":1,\"state\":\"failed\",\"pid\":" + pid.ToString() + ",\"detail\":" + Json(error.Message) + "}");
            }
            catch { }
            Console.Error.WriteLine(created
                ? "psb init supervisor: failed after the kernel was created (see report)"
                : "psb init supervisor: failed before the kernel was created (see report)");
            return created ? 1 : 2;
        }
        finally
        {
            // Closing the last job handle ends whatever is still in it.
            if (process != IntPtr.Zero) CloseHandle(process);
            if (job != IntPtr.Zero) CloseHandle(job);
            if (nul != IntPtr.Zero) CloseHandle(nul);
        }
    }
}
'@
try {
  Add-Type -TypeDefinition $source -IgnoreWarnings
} catch {
  # Containment cannot be built on this machine. The kernel has NOT been created yet; say so.
  if ($report -ne '') {
    try { [System.IO.File]::AppendAllText($report, (@{ v = 1; state = 'unavailable'; detail = [string]$_.Exception.Message } | ConvertTo-Json -Compress) + [char]10, $utf8) } catch {}
  }
  [Console]::Error.WriteLine('psb init supervisor: containment unavailable')
  exit 2
}
if ($null -eq $line) {
  if ($report -eq '') { exit 2 }
  try { [System.IO.File]::AppendAllText($report, '{"v":1,"state":"unavailable","detail":"no launch request"}' + [char]10, $utf8) } catch {}
  exit 2
}
exit [PsbInitSupervisor]::Run($reader, $report, $exe, $args0, $cwd, $drainMs)
`;

/** 守护进程报告里的一条事件。 */
export type SupervisorEvent =
  | { readonly state: 'starting' }
  | { readonly state: 'started'; readonly pid: number }
  | {
      readonly state: 'final';
      readonly pid: number;
      readonly exitCode: number;
      readonly jobEmpty: boolean;
    }
  | { readonly state: 'failed'; readonly pid: number }
  | { readonly state: 'unavailable' };

/** 守护进程追加写的报告：一行一条 JSON；读不全或解析不了的那一行不算数。 */
export function parseSupervisorReport(text: string): SupervisorEvent[] {
  const events: SupervisorEvent[] = [];
  for (const line of text.split(/\r?\n/u)) {
    if (line === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) continue;
    const record = parsed as Record<string, unknown>;
    const pid =
      typeof record['pid'] === 'number' && Number.isInteger(record['pid']) ? record['pid'] : null;
    switch (record['state']) {
      case 'starting':
        events.push({ state: 'starting' });
        break;
      case 'started':
        if (pid !== null) events.push({ state: 'started', pid });
        break;
      case 'final':
        if (
          pid !== null &&
          typeof record['exitCode'] === 'number' &&
          typeof record['jobEmpty'] === 'boolean'
        ) {
          events.push({
            state: 'final',
            pid,
            exitCode: record['exitCode'],
            jobEmpty: record['jobEmpty'],
          });
        }
        break;
      case 'failed':
        if (pid !== null) events.push({ state: 'failed', pid });
        break;
      case 'unavailable':
        events.push({ state: 'unavailable' });
        break;
      default:
        break;
    }
  }
  return events;
}

/** PowerShell 绝对路径：不依赖 PATH（用户环境里 PATH 可能缺项或被改坏）。 */
export function resolvePowershellPath(): string {
  return join(
    process.env['SystemRoot'] ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
}

/** 守护进程启动参数；桌面 spawn 它时只缺这份环境（内核原样继承）。 */
export interface SupervisorInvocation {
  readonly command: string;
  readonly args: readonly string[];
}

export function supervisorInvocation(
  powershell: string = resolvePowershellPath(),
): SupervisorInvocation {
  return {
    command: powershell,
    args: ['-NoProfile', '-NonInteractive', '-Command', SUPERVISOR_SCRIPT],
  };
}

/** 测试注入：换 PowerShell 路径、缩短等待、给守护进程加环境变量（模拟受限环境）。 */
export interface SupervisorDeps {
  readonly powershell?: string;
  readonly startTimeoutMs?: number;
  readonly pollMs?: number;
  readonly reportRoot?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * 圈护环境没能建立，且无法证明目标文件夹没被碰过：调用方必须零删除并如实报告。
 * 「守护进程从未报告内核启动」不等于「内核从未运行」——报告文件本身可能写不进去。
 */
export class InitIsolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InitIsolationError';
  }
}

export type SupervisedLaunch =
  /** 内核已在作业里运行。 */
  | { readonly kind: 'supervised'; readonly process: InitProcess }
  /** 守护进程没能启动内核就结束了：内核不在运行，调用方可以退回无圈护直跑。 */
  | { readonly kind: 'not-running'; readonly detail: string };

interface CloseTracker {
  isClosed(): boolean;
  wait(ms: number): Promise<boolean>;
}

/** 跟踪子进程结束：`close` 与启动失败（`error`）都算，保证等待一定有结果。 */
function trackClose(child: ChildProcess): CloseTracker {
  let closed = child.exitCode !== null || child.signalCode !== null;
  let resolveClose: (() => void) | undefined;
  const done = new Promise<void>((resolve) => {
    resolveClose = resolve;
  });
  const mark = (): void => {
    if (closed) return;
    closed = true;
    resolveClose?.();
  };
  child.once('close', mark);
  child.once('error', mark);
  if (closed) mark();
  return {
    isClosed: () => closed,
    wait: async (ms: number) => {
      if (closed) return true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), ms);
      });
      try {
        return await Promise.race([done.then(() => true), timedOut]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function readReport(path: string): SupervisorEvent[] {
  try {
    return parseSupervisorReport(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
}

/** 最近一条带说明的事件里的说明（报告里的 `detail` 字段只用于人读）。 */
function describeEvents(
  events: readonly SupervisorEvent[],
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): string {
  const m = getDesktopMessages(locale).services;
  const last = events.at(-1);
  if (last === undefined) return m.supervisorNoReport;
  return m.supervisorLastReport(last.state);
}

/**
 * 启动守护进程并等到内核在作业里跑起来。
 *
 * 返回 `not-running` 的前提是守护进程已经结束（或被结束）且从未报告 `started`：此时内核
 * 要么从未创建，要么随守护进程的作业句柄一起被系统结束。
 */
function isProcessGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function launchPosixProcessGroupInit(
  invocation: InitInvocation,
  sleepFn: (ms: number) => Promise<void>,
): SupervisedLaunch {
  const child = spawn(invocation.command, [...invocation.args], {
    cwd: invocation.cwd,
    env: invocation.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  const closed = trackClose(child);
  let finishing: Promise<boolean> | undefined;
  const finish = (timedOut: boolean, waitMs: number): Promise<boolean> => {
    if (finishing !== undefined) return finishing;
    finishing = (async (): Promise<boolean> => {
      const pid = child.pid;
      if (pid === undefined) {
        return true;
      }
      if (timedOut && !closed.isClosed()) {
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          try {
            process.kill(pid, 'SIGTERM');
          } catch {
            // already exited
          }
        }
      }
      await closed.wait(Math.min(waitMs, 3_000));
      const deadline = Date.now() + Math.max(500, waitMs);
      let sentKill = false;
      for (;;) {
        if (!isProcessGroupAlive(pid)) {
          return true;
        }
        if (Date.now() >= deadline) {
          return false;
        }
        if (!sentKill) {
          sentKill = true;
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            // ignore
          }
        }
        await sleepFn(25);
      }
    })();
    return finishing;
  };
  return {
    kind: 'supervised',
    process: {
      child,
      kernelPid: child.pid,
      finish,
    },
  };
}

export async function launchSupervisedInit(
  invocation: InitInvocation,
  deps: SupervisorDeps = {},
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<SupervisedLaunch> {
  if (process.platform !== 'win32' && deps.powershell === undefined) {
    return launchPosixProcessGroupInit(invocation, deps.sleep ?? sleep);
  }
  const m = getDesktopMessages(locale).services;
  const powershell = supervisorInvocation(deps.powershell);
  const startTimeoutMs = deps.startTimeoutMs ?? SUPERVISOR_START_TIMEOUT_MS;
  const pollMs = deps.pollMs ?? SUPERVISOR_POLL_MS;
  const sleepFn = deps.sleep ?? sleep;

  const reportDir = mkdtempSync(join(deps.reportRoot ?? tmpdir(), 'psb-init-'));
  const reportPath = join(reportDir, 'supervisor.jsonl');
  /** 交给守护进程后由它负责清理；这里只在没交接出去时删。 */
  let handedOff = false;
  const cleanup = (): void => {
    if (!handedOff) rmSync(reportDir, { recursive: true, force: true });
  };

  // 「没有报告」只有在报告确实写得出去时才能当证据：先自己写一次。
  const probe = join(reportDir, 'probe');
  writeFileSync(probe, '');
  rmSync(probe, { force: true });

  const child = spawn(powershell.command, [...powershell.args], {
    cwd: invocation.cwd,
    env: { ...invocation.env, ...deps.env },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const closed = trackClose(child);
  // 标准输入是启动参数与终止信号的通道；对端提前退出时的写失败不是错误。
  child.stdin?.on('error', () => undefined);

  try {
    const request = JSON.stringify({
      report: reportPath,
      exe: invocation.command,
      args: invocation.args,
      cwd: invocation.cwd,
      drainMs: SUPERVISOR_DRAIN_MS,
    });
    child.stdin?.write(`${request}\n`);

    const deadline = Date.now() + startTimeoutMs;
    let events = readReport(reportPath);
    for (;;) {
      const started = events.find((event) => event.state === 'started');
      if (started !== undefined && started.state === 'started') {
        handedOff = true;
        return {
          kind: 'supervised',
          process: makeSupervisedProcess(child, closed, started.pid, reportDir, reportPath),
        };
      }
      if (closed.isClosed()) {
        return { kind: 'not-running', detail: describeEvents(events, locale) };
      }
      if (Date.now() >= deadline) {
        // 迟迟不报告：先尝试发终止信号再结束守护进程；若未能确认退出或晚到 started，抛出隔离异常避免双 init。
        try {
          child.stdin?.end('terminate\n');
        } catch {
          // ignore
        }
        child.kill();
        const exited = await closed.wait(5_000);
        events = readReport(reportPath);
        const lateStarted = events.find((event) => event.state === 'started');
        const confirmedEmpty =
          events.some((event) => event.state === 'final' && event.jobEmpty) &&
          !events.some((event) => event.state === 'failed');
        const detail = m.supervisorStartTimeout(Math.round(startTimeoutMs / 1000));
        if (!exited) {
          if (child.pid !== undefined) {
            killTree(child.pid);
          }
          throw new InitIsolationError(detail);
        }
        if (lateStarted !== undefined && !confirmedEmpty) {
          throw new InitIsolationError(detail);
        }
        return {
          kind: 'not-running',
          detail,
        };
      }
      await sleepFn(pollMs);
      events = readReport(reportPath);
    }
  } finally {
    cleanup();
  }
}

function makeSupervisedProcess(
  child: ChildProcess,
  closed: CloseTracker,
  kernelPid: number,
  reportDir: string,
  reportPath: string,
): InitProcess {
  let finishing: Promise<boolean> | undefined;
  const finish = (timedOut: boolean, waitMs: number): Promise<boolean> => {
    if (finishing !== undefined) return finishing;
    finishing = (async (): Promise<boolean> => {
      try {
        if (timedOut && !closed.isClosed()) {
          // 一行任意内容（随后关闭）就是「结束整棵树」。
          try {
            child.stdin?.end('terminate\n');
          } catch {
            // 对端已经退出：报告文件里已有答案。
          }
        }
        if (!(await closed.wait(waitMs))) {
          // 守护进程没在限时内退出：结束它（它的作业句柄随之关闭，剩下的成员由系统结束），
          // 但这只是「已经发出结束」，不是「观察到已结束」——不确认。
          child.kill();
          return false;
        }
        const events = readReport(reportPath);
        return (
          events.some((event) => event.state === 'final' && event.jobEmpty) &&
          !events.some((event) => event.state === 'failed')
        );
      } finally {
        rmSync(reportDir, { recursive: true, force: true });
      }
    })();
    return finishing;
  };
  return {
    child,
    kernelPid,
    finish,
  };
}

async function readFileOrEmpty(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

/** 留 stderr 尾部（超时 / 意外退出时给弹窗看真正原因）。 */
function createTail(child: ChildProcess, maxLines = 12): () => string {
  const lines: string[] = [];
  child.stderr?.on('data', (chunk: Buffer) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/)) {
      if (line.trim().length > 0) {
        lines.push(line);
      }
    }
    while (lines.length > maxLines) {
      lines.shift();
    }
  });
  return () => lines.join('\n');
}

/** 拖拽路径被拒的原因（界面按它出文案，壳不拼成品句子）。 */
export type ImportPathsReason = 'empty' | 'not-found' | 'outside-root' | 'expect-one-directory';

export type ResolveImportPathsResult =
  | {
      readonly ok: true;
      readonly directory: string;
      readonly directories: readonly string[];
      readonly explicitDirectories?: readonly string[];
      readonly looseFiles?: readonly string[];
      readonly files: readonly string[];
      readonly hasDirectories: boolean;
    }
  | { readonly ok: false; readonly reason: ImportPathsReason };

function pathDedupeKey(target: string, platform: NodeJS.Platform = process.platform): string {
  const normalized = resolve(target).replace(/[\\/]+$/u, '');
  return platform === 'win32' || /^[A-Za-z]:[\\/]/u.test(target)
    ? normalized.toLowerCase()
    : normalized;
}

/**
 * 拖拽导入的路径校验（R2-A）：允许从项目根**外部**拖入任意存在的照片文件或文件夹，
 * 支持单文件夹、多文件夹或多文件混合拖入（与原生目录选择器口径一致），仅拒绝空输入或不存在路径。
 */
export async function resolveImportPaths(
  _root: string,
  paths: unknown,
): Promise<ResolveImportPathsResult> {
  if (!Array.isArray(paths) || paths.length === 0) {
    return { ok: false, reason: 'empty' };
  }
  const directories = new Map<string, string>();
  const explicitDirectories = new Map<string, string>();
  const looseFiles = new Map<string, string>();
  const files = new Map<string, string>();
  let hasDirectories = false;
  let sawCandidate = false;
  for (const entry of paths) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      continue;
    }
    sawCandidate = true;
    const abs = resolve(entry.trim());
    try {
      const info = await stat(abs);
      if (info.isDirectory()) {
        hasDirectories = true;
        const key = pathDedupeKey(abs);
        if (!directories.has(key)) {
          directories.set(key, abs);
        }
        if (!explicitDirectories.has(key)) {
          explicitDirectories.set(key, abs);
        }
      } else if (info.isFile()) {
        const fileKey = pathDedupeKey(abs);
        if (!files.has(fileKey)) {
          files.set(fileKey, abs);
        }
        if (!looseFiles.has(fileKey)) {
          looseFiles.set(fileKey, abs);
        }
        const dir = dirname(abs);
        const dirKey = pathDedupeKey(dir);
        if (!directories.has(dirKey)) {
          directories.set(dirKey, dir);
        }
      } else {
        return { ok: false, reason: 'not-found' };
      }
    } catch {
      return { ok: false, reason: 'not-found' };
    }
  }
  if (!sawCandidate || directories.size === 0) {
    return { ok: false, reason: 'empty' };
  }
  const directoryList = [...directories.values()];
  const fileList = [...files.values()];
  return {
    ok: true,
    directory: directoryList[0]!,
    directories: directoryList,
    explicitDirectories: [...explicitDirectories.values()],
    looseFiles: [...looseFiles.values()],
    files: fileList,
    hasDirectories,
  };
}

/** 起界面子进程的外部依赖（main 注入真实实现，单测注入假件）。 */
export interface UiStartHooks {
  readonly pickPort: () => Promise<number>;
  readonly start: (projectRoot: string, uiPort: number) => ChildProcess;
  readonly wait: (uiPort: number) => Promise<void>;
  readonly kill: (pid: number) => void;
}

/** 界面端口竞态重试上限（Vite `strictPort: true`，抢不到就重选）。 */
export const UI_PORT_ATTEMPTS = 3;

/**
 * 起界面并轮询就绪；端口竞态（选完被抢、Vite strictPort 退出）重选重试至多
 * `UI_PORT_ATTEMPTS` 次，失败路径杀掉起了一半的子进程。逻辑在这里收拢成纯编排
 * （D-152），依赖经 `hooks` 注入，单测用假件覆盖「失败重试 / 耗尽抛错」分支。
 */
export async function startUiWithRetry(
  projectRoot: string,
  hooks: UiStartHooks,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<{ child: ChildProcess; port: number }> {
  let lastError: unknown = new Error(getDesktopMessages(locale).services.uiNotStarted);
  for (let attempt = 1; attempt <= UI_PORT_ATTEMPTS; attempt += 1) {
    const port = await hooks.pickPort();
    const child = hooks.start(projectRoot, port);
    try {
      await hooks.wait(port);
      return { child, port };
    } catch (error: unknown) {
      lastError = error;
      if (child.pid !== undefined) {
        hooks.kill(child.pid);
      }
    }
  }
  throw lastError;
}
