/**
 * Studio 本机/自托管服务的**生产入口**（`pnpm studio` → `apps/studio/scripts/serve.mjs` → 本文件）。
 *
 * 负责的三件事（studio-http.md §1 / §6）：
 * 1. 解析项目根（`--project` / `PSB_PROJECT_ROOT` / `PSB_STUDIO_PROJECT` / 当前目录）与运行模式环境变量；
 * 2. 调 `createStudioServer`；
 * 3. 把接入地址（桌面输出令牌，自托管输出入口路径与首次引导初始化码）打到控制台，并把 Ctrl+C 转成优雅关闭。
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isProjectRoot } from '@psb/project-io';
import { RUNTIME_VENDORS_ENV } from '@psb/skill-cli';

import { createStudioServer } from './index.js';
import { AUTH_FILE_NAME } from './server-auth.js';
import { inspectServerProjectDir } from './server-init.js';
import { readStyleFamilyRoots } from './style-family-roots.js';
import type { StudioAuthMode, StudioRuntimeMode } from './types.js';

const SERVER_DIR = fileURLToPath(new URL('.', import.meta.url));
const BUILTIN_TEMPLATES =
  typeof process.env.PSB_BUILTIN_TEMPLATES === 'string' &&
  process.env.PSB_BUILTIN_TEMPLATES.length > 0
    ? process.env.PSB_BUILTIN_TEMPLATES
    : undefined;
const PRODUCTION_STYLE_FAMILIES =
  process.env.PSB_PRODUCTION_STYLE_FAMILIES ??
  resolve(SERVER_DIR, '..', '..', '..', 'site-runtime', 'style-families');
const RUNTIME_VENDORS_DIR =
  process.env[RUNTIME_VENDORS_ENV] ??
  resolve(SERVER_DIR, '..', '..', '..', 'site-runtime', 'runtime-vendors');

export interface StartStudioOptions {
  /** 被打开的项目根（绝对路径）。 */
  readonly root: string;
  /** 监听端口；缺省由内核选空闲端口。 */
  readonly port?: number;
  /** 进锁记录与 /api/health 的 `appVersion`；缺省由 `createStudioServer` 读取 `@psb/skill-cli` 真实版本。 */
  readonly appVersion?: string;
  /**
   * 生产模式界面目录（Wave 7 S1）：有值时由本服务提供界面静态文件与 SPA
   * 兜底，界面与 `/api/*` 同源；缺省不提供（开发 / 测试路径零回归）。
   */
  readonly uiDir?: string;
  readonly runtimeMode?: StudioRuntimeMode;
  readonly authMode?: StudioAuthMode;
  readonly host?: string;
  readonly adminOrigin?: string;
  readonly uiBasePrefix?: string;
  readonly webRoot?: string;
  readonly keepReleases?: number;
  readonly maxUploadFileBytes?: number;
  readonly maxStorageBytes?: number;
  readonly setupCode?: string;
  readonly initPasswordHash?: string;
}

function readOptionalEnv(name: string): string | undefined {
  const value = process.env[name];
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseOptionalIntEnv(name: string): number | undefined {
  const raw = readOptionalEnv(name);
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`环境变量 ${name} 必须是正整数：${raw}`);
  }
  return parsed;
}

function parseRuntimeMode(explicit?: StudioRuntimeMode): StudioRuntimeMode {
  if (explicit !== undefined) {
    return explicit;
  }
  const raw = readOptionalEnv('PSB_RUNTIME_MODE');
  if (raw === undefined || raw === 'desktop') {
    return 'desktop';
  }
  if (raw === 'server') {
    return 'server';
  }
  throw new Error(`无效的 PSB_RUNTIME_MODE：${raw}（应为 desktop | server）`);
}

function parseAuthMode(
  explicit: StudioAuthMode | undefined,
  runtimeMode: StudioRuntimeMode,
): StudioAuthMode {
  if (explicit !== undefined) {
    return explicit;
  }
  const raw = readOptionalEnv('PSB_AUTH_MODE');
  if (raw === undefined) {
    return runtimeMode === 'server' ? 'server-session' : 'desktop-token';
  }
  if (raw === 'desktop-token' || raw === 'server-session') {
    return raw;
  }
  throw new Error(`无效的 PSB_AUTH_MODE：${raw}（应为 desktop-token | server-session）`);
}

/**
 * 起服务并打印接入信息。返回后由 `node:http` 的监听句柄让进程保持存活；
 * 调用方（`scripts/serve.mjs`）可以在返回后关掉自己的 Vite 加载器。
 */
export async function startStudio(options: StartStudioOptions): Promise<void> {
  const root = resolve(options.root);
  const runtimeMode = parseRuntimeMode(options.runtimeMode);
  const authMode = parseAuthMode(options.authMode, runtimeMode);

  let serverDirState: 'project' | 'empty' = 'project';
  if (runtimeMode === 'desktop') {
    if (!(await isProjectRoot(root))) {
      throw new Error(`不是项目根（缺 project.json）：${root}`);
    }
  } else {
    const detected = await inspectServerProjectDir(root);
    if (detected === 'file') {
      throw new Error(`自托管根目录指向普通文件，无法启动：${root}`);
    }
    if (detected === 'non-empty') {
      throw new Error(`自托管根目录非空且缺少 project.json，拒绝启动：${root}`);
    }
    serverDirState = detected;
  }
  const host =
    options.host ?? (runtimeMode === 'server' ? readOptionalEnv('PSB_STUDIO_HOST') : undefined);
  const rawUiDir = options.uiDir ?? readOptionalEnv('PSB_UI_DIR');
  const uiDir = rawUiDir === undefined ? undefined : resolve(rawUiDir);
  const adminOrigin = options.adminOrigin ?? readOptionalEnv('PSB_ADMIN_ORIGIN');
  const uiBasePrefix =
    options.uiBasePrefix ??
    readOptionalEnv('PSB_UI_BASE') ??
    (runtimeMode === 'server' ? '/admin/' : undefined);
  const rawWebRoot = options.webRoot ?? readOptionalEnv('PSB_WEB_ROOT');
  const webRoot = rawWebRoot === undefined ? undefined : resolve(rawWebRoot);
  const keepReleases = options.keepReleases ?? parseOptionalIntEnv('PSB_KEEP_RELEASES');
  const maxUploadFileBytes =
    options.maxUploadFileBytes ?? parseOptionalIntEnv('PSB_MAX_UPLOAD_FILE_BYTES');
  const maxStorageBytes = options.maxStorageBytes ?? parseOptionalIntEnv('PSB_MAX_STORAGE_BYTES');
  const initPasswordHash = options.initPasswordHash ?? readOptionalEnv('PSB_INIT_PASSWORD_HASH');

  let setupCode = options.setupCode ?? readOptionalEnv('PSB_SETUP_CODE');
  let generatedSetupCode = false;
  const authExists = existsSync(join(root, '.studio', AUTH_FILE_NAME));
  if (
    authMode === 'server-session' &&
    !authExists &&
    initPasswordHash === undefined &&
    setupCode === undefined
  ) {
    setupCode = randomBytes(8).toString('hex');
    generatedSetupCode = true;
  }

  const server = await createStudioServer({
    root,
    ...(options.appVersion === undefined ? {} : { appVersion: options.appVersion }),
    ...(BUILTIN_TEMPLATES === undefined ? {} : { builtinTemplatesDir: BUILTIN_TEMPLATES }),
    productionStyleFamilyRoots: await readStyleFamilyRoots(PRODUCTION_STYLE_FAMILIES).catch(
      (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      },
    ),
    runtimeVendorRoots: existsSync(RUNTIME_VENDORS_DIR) ? [RUNTIME_VENDORS_DIR] : [],
    runtimeMode,
    authMode,
    ...(options.port === undefined ? {} : { port: options.port }),
    ...(uiDir === undefined ? {} : { uiDir }),
    ...(host === undefined ? {} : { host }),
    ...(adminOrigin === undefined ? {} : { adminOrigin }),
    ...(uiBasePrefix === undefined ? {} : { uiBasePrefix }),
    ...(webRoot === undefined ? {} : { webRoot }),
    ...(keepReleases === undefined ? {} : { keepReleases }),
    ...(maxUploadFileBytes === undefined ? {} : { maxUploadFileBytes }),
    ...(maxStorageBytes === undefined ? {} : { maxStorageBytes }),
    ...(setupCode === undefined ? {} : { setupCode }),
    ...(initPasswordHash === undefined ? {} : { initPasswordHash }),
  });

  if (runtimeMode === 'server') {
    const lines = [
      '',
      'Studio 自托管服务已启动',
      `  项目：${root}`,
      `  监听：${server.url}`,
      `  管理入口前缀：${uiBasePrefix ?? '/admin/'}`,
      ...(serverDirState === 'empty'
        ? ['  站点状态：目录为空，请在浏览器访问管理入口完成首次选模板建站或导入 .tar.gz 备份']
        : []),
      ...(webRoot === undefined ? [] : [`  公开站发布目录：${webRoot}`]),
      ...(adminOrigin === undefined ? [] : [`  允许来源：${adminOrigin}`]),
      ...(generatedSetupCode && setupCode !== undefined
        ? [`  首次网页初始化码（一次性）：${setupCode}`]
        : []),
      '',
    ];
    process.stdout.write(lines.join('\n'));
  } else {
    process.stdout.write(
      [
        '',
        'Studio 已启动',
        `  项目：${root}`,
        `  地址：${server.url}`,
        `  令牌：${server.token}`,
        '',
        '（界面另开一个终端：pnpm --filter @psb/studio dev；Ctrl+C 关闭服务）',
        '',
      ].join('\n'),
    );
  }

  let shuttingDown = false;
  let parentWatchTimer: NodeJS.Timeout | null = null;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (parentWatchTimer !== null) {
      clearInterval(parentWatchTimer);
      parentWatchTimer = null;
    }
    const forceTimer = setTimeout(() => process.exit(1), 6000);
    forceTimer.unref();
    void server
      .close()
      .then(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      })
      .catch(() => {
        clearTimeout(forceTimer);
        process.exit(1);
      });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  if (process.env['PSB_DESKTOP_PARENT_STDIN_WATCH'] === '1') {
    process.stdin.resume();
    process.stdin.once('end', shutdown);
    process.stdin.once('close', shutdown);
  }
  const rawParentPid = process.env['PSB_DESKTOP_PARENT_PID']?.trim();
  const parentPid =
    rawParentPid !== undefined && /^\d+$/u.test(rawParentPid) ? Number(rawParentPid) : NaN;
  if (Number.isInteger(parentPid) && parentPid > 0) {
    parentWatchTimer = setInterval(() => {
      try {
        process.kill(parentPid, 0);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ESRCH') {
          shutdown();
        }
      }
    }, 2000);
    parentWatchTimer.unref();
  }
}
