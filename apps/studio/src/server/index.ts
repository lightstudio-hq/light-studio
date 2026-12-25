/**
 * Studio 本机/自托管服务（`apps/studio` 的 HTTP + SSE 入口）。
 *
 * `createStudioServer` 是唯一对外装配点：
 * - `runtimeMode: 'desktop'`（默认）：只 bind `127.0.0.1`，生成一次性 token 写 `<项目>/.studio/session.json`，
 *   鉴权走 `desktop-token`，行为 100% 沿用既有桌面端契约；
 * - `runtimeMode: 'server'`（ADR-0097）：启动即钉死唯一 `root`，默认 `server-session` 会话门卫与
 *   `/admin/` 同域托管，支持 3 步断点分片上传、`PSB_WEB_ROOT` 原子目录切换与 K=3 回退、整站归档下载
 *   以及禁用 5 类桌面专属路由；支持通过 `host` 在容器场景绑定内网桥接地址。
 */

import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { createUlid } from '@psb/skill-cli';

import { generateToken, writeSessionFile } from './auth.js';
import { BackupRestoreManager } from './backup-restore.js';
import { BlockPreviewAssetStore } from './block-preview.js';
import { CollabSyncTracker } from './collab-sync.js';
import { DeployTaskRegistry } from './deploy-sync.js';
import { sendEnvelope } from './http.js';
import { getRemoteMcpSessionStore } from './mcp-sessions.js';
import { MediaSession } from './media.js';
import { handleRequest, type RouterDeps } from './routes.js';
import { ServerAuthManager } from './server-auth.js';
import { inspectServerProjectDir, ServerLifecycleMutex } from './server-init.js';
import { SERVICE_APP_VERSION, StudioService } from './state.js';
import { normalizeUiBasePrefix } from './static.js';
import { EventHub, TaskRunner } from './tasks.js';
import type { StudioServer, StudioServerOptions } from './types.js';
import { DEFAULT_MAX_UPLOAD_FILE_BYTES, UploadManager } from './upload.js';
import { ProjectWatcher } from './watch.js';
import {
  createPosixReleaseLinkAdapter,
  DEFAULT_KEEP_RELEASES,
  syncReleaseToWebRoot,
} from './web-release.js';

const require = createRequire(import.meta.url);

/**
 * Studio 服务自身版本（`/api/health` 的 `version`；`appVersion` 才是 `psb` 的）。
 * 打包后内核在 `resources/kernel/`，`../../package.json` 指向安装根（不存在）；
 * 读不到时退回服务版本，不因版本展示而拒绝启动。
 */
const STUDIO_VERSION: string = (() => {
  try {
    return (require('../../package.json') as { version: string }).version;
  } catch {
    return SERVICE_APP_VERSION;
  }
})();

const DEFAULT_ORPHAN_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export type { StudioServer, StudioServerOptions } from './types.js';

export async function createStudioServer(options: StudioServerOptions): Promise<StudioServer> {
  const root = resolve(options.root);
  const uiDir = options.uiDir === undefined ? undefined : resolve(options.uiDir);
  const now = options.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const runtimeMode = options.runtimeMode ?? 'desktop';
  const authMode =
    options.authMode ?? (runtimeMode === 'server' ? 'server-session' : 'desktop-token');
  const uiBasePrefix = normalizeUiBasePrefix(
    options.uiBasePrefix ?? (runtimeMode === 'server' ? '/admin/' : '/'),
  );
  const keepReleases = options.keepReleases ?? DEFAULT_KEEP_RELEASES;
  if (!Number.isInteger(keepReleases) || keepReleases < 1) {
    throw new Error(`无效的 keepReleases：${String(keepReleases)}`);
  }
  const maxUploadFileBytes = options.maxUploadFileBytes ?? DEFAULT_MAX_UPLOAD_FILE_BYTES;
  if (!Number.isInteger(maxUploadFileBytes) || maxUploadFileBytes < 1) {
    throw new Error(`无效的 maxUploadFileBytes：${String(maxUploadFileBytes)}`);
  }

  const webRoot = options.webRoot === undefined ? undefined : resolve(options.webRoot);
  const releaseLinkAdapter = options.releaseLinkAdapter ?? createPosixReleaseLinkAdapter();
  const listenHost = runtimeMode === 'server' ? (options.host ?? '127.0.0.1') : '127.0.0.1';
  const token = authMode === 'desktop-token' ? generateToken() : '';

  const hubRef: { current: EventHub | null } = { current: null };
  let reconcileSseInFlight = false;
  const serverAuth =
    authMode === 'server-session'
      ? new ServerAuthManager({
          root,
          now,
          ...(options.adminOrigin === undefined ? {} : { adminOrigin: options.adminOrigin }),
          ...(options.setupCode === undefined ? {} : { setupCode: options.setupCode }),
          ...(options.initPasswordHash === undefined
            ? {}
            : { initPasswordHash: options.initPasswordHash }),
          ...(options.sessionTtlMs === undefined ? {} : { sessionTtlMs: options.sessionTtlMs }),
          ...(options.authFailDelaysMs === undefined
            ? {}
            : { authFailDelaysMs: options.authFailDelaysMs }),
          onSessionsRevoked: (event) => {
            const currentHub = hubRef.current;
            if (currentHub === null) {
              return;
            }
            if (event.kind === 'single') {
              currentHub.closeBySid(event.sid);
            } else {
              currentHub.closeAllAuthenticated(event.exceptSid);
            }
          },
        })
      : undefined;

  if (serverAuth !== undefined) {
    await serverAuth.initialize();
  }

  const uploadManager =
    runtimeMode === 'server'
      ? new UploadManager({
          now,
          maxUploadFileBytes,
          ...(options.maxStorageBytes === undefined
            ? {}
            : { maxStorageBytes: options.maxStorageBytes }),
          ...(options.getAvailableDiskBytes === undefined
            ? {}
            : { getAvailableDiskBytes: options.getAvailableDiskBytes }),
          ...(options.orphanMaxAgeMs === undefined
            ? {}
            : { orphanMaxAgeMs: options.orphanMaxAgeMs }),
        })
      : undefined;

  const backupRestoreManager =
    runtimeMode === 'server'
      ? new BackupRestoreManager({
          now,
          onBeforeSwap: () => {
            watcher.stop();
            collabSync.stop();
          },
          onAfterSwap: async (_restoredRoot, restored) => {
            if (restored) {
              getRemoteMcpSessionStore(service).clearSessions();
            }
            if (service.root !== null) {
              watcher.start(service.root);
            }
            await collabSync.syncNow();
          },
          ...(options.maxRestoreArchiveBytes === undefined
            ? {}
            : { maxRestoreArchiveBytes: options.maxRestoreArchiveBytes }),
          ...(options.maxRestoreExtractedBytes === undefined
            ? {}
            : { maxRestoreExtractedBytes: options.maxRestoreExtractedBytes }),
          ...(options.getAvailableDiskBytes === undefined
            ? {}
            : { getAvailableDiskBytes: options.getAvailableDiskBytes }),
          ...(options.orphanMaxAgeMs === undefined
            ? {}
            : { orphanMaxAgeMs: options.orphanMaxAgeMs }),
        })
      : undefined;
  const lifecycleMutex = new ServerLifecycleMutex();

  const reconcileSseSessions = (): void => {
    if (serverAuth === undefined || reconcileSseInFlight) {
      return;
    }
    const currentHub = hubRef.current;
    if (currentHub === null || currentHub.size === 0) {
      return;
    }
    reconcileSseInFlight = true;
    void serverAuth
      .getActiveSessionIds()
      .then((activeSids) => {
        currentHub.syncActiveSessions(activeSids);
      })
      .catch(() => undefined)
      .finally(() => {
        reconcileSseInFlight = false;
      });
  };
  const hub = new EventHub({ onHeartbeat: reconcileSseSessions });
  hubRef.current = hub;
  const media = new MediaSession();
  const blockPreviewAssets = new BlockPreviewAssetStore();
  const deployTaskRegistry = new DeployTaskRegistry();
  const collabSync = new CollabSyncTracker({ hub, now });
  const watcher = new ProjectWatcher(
    (path) => {
      hub.broadcast({ type: 'file.changed', path });
    },
    Date.now,
    () => {
      collabSync.scheduleSync();
    },
    reconcileSseSessions,
  );
  const service = new StudioService({
    appVersion: options.appVersion ?? SERVICE_APP_VERSION,
    now,
    newId: options.newId ?? createUlid,
    onFilesWritten: (paths) => {
      watcher.suppress(paths);
    },
    runner: new TaskRunner(hub),
    ...(options.builtinTemplatesDir === undefined
      ? {}
      : { builtinTemplatesDir: options.builtinTemplatesDir }),
    ...(options.productionStyleFamilyRoots === undefined
      ? {}
      : { productionStyleFamilyRoots: options.productionStyleFamilyRoots }),
    ...(options.runtimeVendorRoots === undefined
      ? {}
      : { runtimeVendorRoots: options.runtimeVendorRoots }),
    ...(options.backgroundDerivation === undefined
      ? {}
      : { backgroundDerivation: options.backgroundDerivation }),
    ...(options.visualCaptureProvider === undefined
      ? {}
      : { visualCaptureProvider: options.visualCaptureProvider }),
    ...(runtimeMode === 'server' && webRoot !== undefined
      ? {
          onPublished: ({ root: projectRoot, publishId, locales }) =>
            syncReleaseToWebRoot({
              projectRoot,
              webRoot,
              publishId,
              locales,
              keepReleases,
              now,
              linkAdapter: releaseLinkAdapter,
            }),
        }
      : {}),
  });

  if (runtimeMode === 'server') {
    const dirState = await inspectServerProjectDir(root);
    if (dirState === 'file') {
      throw new Error(`自托管根目录指向普通文件，无法启动：${root}`);
    }
    if (dirState === 'non-empty') {
      throw new Error(`自托管根目录非空且缺少 project.json，拒绝启动：${root}`);
    }
    if (dirState === 'project') {
      // 已有站点：启动即内部打开并钉死唯一项目根目录（ADR-0097）；
      // 若 project.json 损坏，降级为恢复模式启动 /admin/，允许站长在线上传备份恢复。
      const opened = await service.open(root);
      if (!opened.ok) {
        process.stderr.write(
          `light-studio: 自托管模式打开项目失败（${root}）：${opened.errorKind}；已进入恢复模式，请访问 ${uiBasePrefix} 上传备份恢复。\n`,
        );
      }
    } else {
      // 空目录或仅含 `.studio`：允许进入首次建站向导或备份恢复流程。
      await mkdir(root, { recursive: true });
    }
    if (uploadManager !== undefined) {
      await uploadManager.cleanupOrphans(root);
    }
    if (backupRestoreManager !== undefined) {
      await backupRestoreManager.cleanupOrphans(root);
    }
  }

  const server = createServer((req, res) => {
    // 防御：任何一边的 socket 错误都不允许变成未捕获异常（进程崩溃 = 正在编辑的人遭殃）。
    req.on('error', () => {});
    res.on('error', () => {});
    const deps: RouterDeps = {
      token,
      service,
      hub,
      media,
      blockPreviewAssets,
      startedAt,
      version: STUDIO_VERSION,
      runtimeMode,
      authMode,
      uiBasePrefix,
      releaseLinkAdapter,
      pinnedProjectRoot: root,
      lifecycleMutex,
      deployTaskRegistry,
      collabSync,
      onProjectOpened: async (openedRoot) => {
        watcher.start(openedRoot);
        await collabSync.initialize(openedRoot);
      },
      ...(options.deployFetchImpl === undefined
        ? {}
        : { deployFetchImpl: options.deployFetchImpl }),
      ...(options.adminOrigin === undefined ? {} : { adminOrigin: options.adminOrigin }),
      ...(serverAuth === undefined ? {} : { serverAuth }),
      ...(uploadManager === undefined ? {} : { uploadManager }),
      ...(backupRestoreManager === undefined ? {} : { backupRestoreManager }),
      ...(webRoot === undefined ? {} : { webRoot }),
      ...(uiDir === undefined ? {} : { uiDir }),
      ...(options.mcpConfigEnv === undefined ? {} : { mcpConfigEnv: options.mcpConfigEnv }),
    };
    handleRequest(req, res, deps).catch((error: unknown) => {
      // 走到这里是程序 bug：按信封的 `internal` 回（头还没发时），并把栈留在 stderr。
      process.stderr.write(`light-studio: 请求处理失败：${describe(error)}\n`);
      sendEnvelope(res, {
        ok: false,
        errorKind: 'internal',
        params: { stage: 'http' },
      });
    });
  });

  const port = await new Promise<number>((resolvePort, rejectPort) => {
    server.once('error', rejectPort);
    // 桌面模式恒监听 127.0.0.1；仅 server 模式允许按 host 绑定容器内网桥接地址。
    server.listen(options.port ?? 0, listenHost, () => {
      const address = server.address();
      resolvePort(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

  if (authMode === 'desktop-token') {
    await writeSessionFile(root, { token, pid: process.pid, startedAt, port });
  }
  await collabSync.initialize(root);
  watcher.start(root);

  let orphanTimer: NodeJS.Timeout | null = null;
  if (
    runtimeMode === 'server' &&
    (uploadManager !== undefined || backupRestoreManager !== undefined)
  ) {
    const intervalMs = options.orphanCleanupIntervalMs ?? DEFAULT_ORPHAN_CLEANUP_INTERVAL_MS;
    orphanTimer = setInterval(() => {
      if (uploadManager !== undefined) {
        void uploadManager.cleanupOrphans(root).catch(() => undefined);
      }
      if (backupRestoreManager !== undefined) {
        void backupRestoreManager.cleanupOrphans(root).catch(() => undefined);
      }
    }, intervalMs);
    orphanTimer.unref();
  }

  const displayHost =
    listenHost === '0.0.0.0' || listenHost === '::'
      ? '127.0.0.1'
      : listenHost.includes(':') && !listenHost.startsWith('[')
        ? `[${listenHost}]`
        : listenHost;

  let closed = false;
  return {
    token,
    port,
    url: `http://${displayHost}:${String(port)}`,
    startedAt,
    close: async () => {
      if (closed) {
        return;
      }
      closed = true;
      collabSync.stop();
      getRemoteMcpSessionStore(service).clear();
      await closeServer(server, watcher, hub, orphanTimer);
    },
  };
}

async function closeServer(
  server: Server,
  watcher: ProjectWatcher,
  hub: EventHub,
  orphanTimer: NodeJS.Timeout | null,
): Promise<void> {
  if (orphanTimer !== null) {
    clearInterval(orphanTimer);
  }
  watcher.stop();
  hub.closeAll();
  if (!server.listening) {
    return;
  }
  server.closeIdleConnections?.();
  await new Promise<void>((resolveClose) => {
    const timer = setTimeout(() => {
      server.closeAllConnections?.();
      resolveClose();
    }, 4000);
    timer.unref();
    server.close(() => {
      clearTimeout(timer);
      resolveClose();
    });
  });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
