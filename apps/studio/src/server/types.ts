/**
 * Studio 本机服务的公共形状（studio-http.md §1–§4）。
 *
 * 本文只冻结「路径、方法、载荷形状、错误码与 SSE 事件」；业务语义仍在各契约里。
 * 失败载荷直接复用 `skill-cli` 的 `Failure`（九个 `errorKind` 与附带字段一一对应，
 * skill-commands.md §3.4），本文件不另造第二套失败形状。
 */

import type { Failure, VisualCaptureProvider } from '@psb/skill-cli';
import type { McpConfigEnv } from './mcp-config.js';

/** 信封的失败半边：`{ ok: false, ...Failure }`（HTTP 层统一 200，界面按 errorKind 分支）。 */
export type StudioFailure = Failure & { readonly ok: false };

/** 任一路由的返回信封（studio-http.md §2）。 */
export type StudioEnvelope = { readonly ok: true; readonly value: unknown } | StudioFailure;

/** 鉴权/路由层失败（studio-http.md §1：仅这两类用 401/403/404，限流用 429）。 */
export interface TransportFailure {
  readonly status: 401 | 403 | 404 | 429;
  readonly body: { readonly ok: false; readonly errorKind: 'precondition' | 'usage' } & Record<
    string,
    unknown
  >;
  readonly headers?: Readonly<Record<string, string>>;
}

/** 发布目录 `current` 软链接替换适配器（POSIX 原生 `symlink` + `rename`，单测可注入适配器）。 */
export interface ReleaseLinkAdapter {
  swapCurrent(webRoot: string, targetRelative: string): Promise<void>;
  readCurrent(webRoot: string): Promise<string | null>;
}

/** studio-http.md §4：SSE 的四种事件；`data:` 里的 JSON 自带 `type` 字段。 */
export interface TaskProgressEvent {
  readonly type: 'task.progress';
  readonly taskId: string;
  readonly phase: string;
  readonly done: number;
  readonly total: number;
}

export interface TaskDoneEvent {
  readonly type: 'task.done';
  readonly taskId: string;
  readonly ok: boolean;
  readonly artifacts?: readonly string[];
  readonly errorKind?: string;
}

export interface PreviewReadyEvent {
  readonly type: 'preview.ready';
  readonly buildId: string;
  readonly locales: readonly string[];
}

export interface FileChangedEvent {
  readonly type: 'file.changed';
  readonly path: string;
}

export interface SessionLockedEvent {
  readonly type: 'session.locked';
  readonly sessionId: string;
  readonly clientName?: string;
  readonly startedAt: string;
  readonly task?: string;
  readonly transport?: 'local' | 'remote-http';
}

export interface SessionReleasedEvent {
  readonly type: 'session.released';
  readonly sessionId: string;
  readonly releasedAt: string;
  readonly proposalId?: string;
}

export interface ProposalCreatedEvent {
  readonly type: 'proposal.created';
  readonly proposalId: string;
  readonly title: string;
  readonly itemCount: number;
}

export interface ProposalResolvedEvent {
  readonly type: 'proposal.resolved';
  readonly proposalId: string;
  readonly status: 'applied' | 'partially-applied' | 'discarded';
}

export interface StateChangedEvent {
  readonly type: 'state.changed';
  readonly reason: string;
  readonly id?: string;
  readonly path?: string;
  readonly commit?: string;
}

export type StudioEvent =
  | TaskProgressEvent
  | TaskDoneEvent
  | PreviewReadyEvent
  | FileChangedEvent
  | SessionLockedEvent
  | SessionReleasedEvent
  | ProposalCreatedEvent
  | ProposalResolvedEvent
  | StateChangedEvent;

/** `.studio/session.json` 的形状（studio-http.md §1；git 忽略由 init 侧负责，本服务不碰 .gitignore）。 */
export interface SessionRecord {
  readonly token: string;
  readonly pid: number;
  readonly startedAt: string;
  readonly port: number;
}

export type StudioRuntimeMode = 'desktop' | 'server';
export type StudioAuthMode = 'desktop-token' | 'server-session';

/** `GET /api/auth/status` 载荷（ADR-0097 / SELF-HOSTED-SPEC）。 */
export interface AuthStatusPayload {
  readonly runtimeMode: StudioRuntimeMode;
  readonly authMode: StudioAuthMode;
  readonly initialized: boolean;
  readonly projectInitialized?: boolean;
  readonly projectCorrupt?: boolean;
  readonly authenticated: boolean;
  readonly setupCodeRequired: boolean;
  readonly lockRetryAfterSec?: number;
}

/** 自托管首次网页建站参数（用于 `auth/setup` 附带建站及 `POST /api/server/init-site`）。 */
export interface ServerSiteInitRequest {
  readonly name: string;
  readonly author?: string;
  readonly siteTemplate?: string;
}

/** `POST /api/server/init-site` 成功载荷。 */
export interface ServerSiteInitPayload {
  readonly root: string;
  readonly siteName: string;
  readonly siteTemplate: string;
  readonly createdCount: number;
}

/** `POST /api/auth/setup` 请求。 */
export interface AuthSetupRequest {
  readonly password: string;
  readonly setupCode?: string;
  readonly siteInit?: ServerSiteInitRequest;
}

/** `POST /api/auth/login` 请求。 */
export interface AuthLoginRequest {
  readonly password: string;
}

/** 服务端签发/校验后的会话视图（`.studio/sessions.json` / Cookie 载荷投影）。 */
export interface AuthSessionView {
  readonly sid: string;
  readonly iat: number;
  readonly exp: number;
}

/** `POST /api/upload/init` 请求。 */
export interface UploadInitRequest {
  readonly fileName: string;
  readonly bytes: number;
  readonly mime: string;
  readonly totalChunks: number;
  readonly chunkSize: number;
  readonly sha256?: string;
}

/** `POST /api/upload/init` 成功载荷：秒传命中或返回分片会话参数。 */
export type UploadInitPayload =
  | Readonly<{ status: 'duplicate'; existingAssetId: string }>
  | Readonly<{
      status?: 'ready';
      uploadId: string;
      chunkSize: number;
      maxConcurrency: number;
    }>;

/** `POST /api/upload/:uploadId/commit` 请求。 */
export interface UploadCommitRequest {
  readonly createWorks?: boolean;
}

/** `POST /api/upload/:uploadId/commit` 成功载荷。 */
export interface UploadCommitPayload {
  readonly assetId: string;
  readonly sha256: string;
  readonly originalPath: string;
  readonly workId: string | null;
}

/** `POST /api/publish/rollback` 请求。 */
export interface PublishRollbackRequest {
  readonly targetPublishId?: string;
}

/** `POST /api/publish/rollback` 成功载荷。 */
export interface PublishRollbackPayload {
  readonly publishId: string;
  readonly previousPublishId: string | null;
  readonly rolledBackAt: string;
  readonly retainedReleases: readonly string[];
}

/** `GET /api/publish/releases` 单条已保留发布版本信息。 */
export interface WebReleaseEntryView {
  readonly publishId: string;
  readonly publishedAt: string;
  readonly locales: readonly string[];
  readonly primaryLocale: string;
}

/** `GET /api/publish/releases` 成功载荷（只读返回保留的最近 K 版列表）。 */
export interface PublishReleasesPayload {
  readonly configured: boolean;
  readonly currentPublishId: string | null;
  readonly releases: readonly WebReleaseEntryView[];
}

/** `POST /api/backup/archive` 请求。 */
export interface BackupArchiveRequest {
  readonly includeGit?: boolean;
}

/** `POST /api/backup/archive` 元信息载荷（流式响应头或审计记录投影）。 */
export interface BackupArchivePayload {
  readonly fileName: string;
  readonly bytes: number;
  readonly createdAt: string;
}

/** `POST /api/backup/restore/init` 请求。 */
export interface BackupRestoreInitRequest {
  readonly fileName: string;
  readonly bytes: number;
  readonly totalChunks: number;
  readonly chunkSize: number;
  readonly sha256?: string;
  readonly confirmReplace?: boolean;
}

/** `POST /api/backup/restore/init` 成功载荷。 */
export interface BackupRestoreInitPayload {
  readonly restoreId: string;
  readonly chunkSize: number;
  readonly maxConcurrency: number;
}

/** `POST /api/backup/restore/:restoreId/commit` 请求。 */
export interface BackupRestoreCommitRequest {
  readonly confirmReplace?: boolean;
}

/** `POST /api/backup/restore/:restoreId/commit` 成功载荷。 */
export interface BackupRestoreCommitPayload {
  readonly siteName: string;
  readonly restoredFiles: number;
  readonly gitRestored: boolean;
  readonly initializedGit: boolean;
  readonly restoredAt: string;
}

export interface StudioServerOptions {
  /** 项目根：服务从这里启动；`.studio/session.json` 写在这里。 */
  readonly root: string;
  /** 监听端口；缺省 0（由内核选空闲端口，测试依赖这一点）。 */
  readonly port?: number;
  /** 进锁记录与 /api/health 的 `appVersion`；缺省取 `@psb/skill-cli` 的版本。 */
  readonly appVersion?: string;
  /** 可选内置模板根（`PSB_BUILTIN_TEMPLATES` 或测试注入）。 */
  readonly builtinTemplatesDir?: string;
  /** W16 S6 生产风格族根；不接受 review/quarantined 资产目录。 */
  readonly productionStyleFamilyRoots?: readonly string[];
  /** 离线运行时厂商脚本根（例如 `apps/site-runtime/runtime-vendors`，ADR-0099）。 */
  readonly runtimeVendorRoots?: readonly string[];
  /**
   * 生产模式界面目录（Wave 7 S1）：有值时非 `/api/*` 的 GET 由本服务提供静态
   * 文件与 SPA 兜底；缺省（开发 / 测试）不提供静态面。
   */
  readonly uiDir?: string;
  /** 注入时钟/ULID：只为了测试可复现，生产用真实时钟。 */
  readonly now?: () => Date;
  readonly newId?: () => string;
  /**
   * 导入成功后是否后台补全完整派生档（性能批，默认开）。单测传 false 保确定性，
   * 补全行为由用例显式调 import.ts 的 completePublicVariants 验证。
   */
  readonly backgroundDerivation?: boolean;
  /** 运行模式（ADR-0097）：桌面模式 `'desktop'`（默认）或自托管 `'server'`。 */
  readonly runtimeMode?: StudioRuntimeMode;
  /** 鉴权模式（ADR-0097）：`'desktop-token'`（默认）或 `'server-session'`。 */
  readonly authMode?: StudioAuthMode;
  /** 自托管管理台允许的来源 Origin（如 `https://photos.example.com`）。 */
  readonly adminOrigin?: string;
  /** 自托管静态界面挂载前缀（如 `'/admin/'`），默认 `'/'`。 */
  readonly uiBasePrefix?: string;
  /** 公开静态站发布挂载根目录（`PSB_WEB_ROOT`，含 `releases/` 与 `current`）。 */
  readonly webRoot?: string;
  /** `PSB_WEB_ROOT/releases/` 保留最近版本数（默认 3）。 */
  readonly keepReleases?: number;
  /** 单文件分片上传字节上限（默认 104857600 = 100 MiB）。 */
  readonly maxUploadFileBytes?: number;
  /** 服务器项目总存储配额字节数。 */
  readonly maxStorageBytes?: number;
  /** 首次网页引导初始化口令的一次性校验码（`PSB_SETUP_CODE`）。 */
  readonly setupCode?: string;
  /** 仅在 `runtimeMode === 'server'` 下允许改绑的监听地址（默认仍为 `'127.0.0.1'`）。 */
  readonly host?: string;
  /** 预置 scrypt 口令哈希（`PSB_INIT_PASSWORD_HASH`，格式 `scrypt$N$r$p$saltHex$hashHex`）。 */
  readonly initPasswordHash?: string;
  /** 自托管会话有效期毫秒数（默认 7 天）。 */
  readonly sessionTtlMs?: number;
  /** 登录失败渐进退避延迟列表（毫秒，默认 `[300, 800, 1500]`；测试可注入低延迟）。 */
  readonly authFailDelaysMs?: readonly number[];
  /** 可注入磁盘可用空间探测函数（默认 `statfs`；测试可注入低余量场景）。 */
  readonly getAvailableDiskBytes?: (dir: string) => Promise<number>;
  /** 可注入线上发布软链接切换适配器（默认 POSIX `symlink` + `rename`）。 */
  readonly releaseLinkAdapter?: ReleaseLinkAdapter;
  /** 孤儿分片目录定期清理间隔毫秒数（默认 1 小时）。 */
  readonly orphanCleanupIntervalMs?: number;
  /** 孤儿分片目录超时阈值毫秒数（默认 24 小时）。 */
  readonly orphanMaxAgeMs?: number;
  /** 备份恢复 `.tar.gz` 上传压缩包字节上限（默认 512 MiB）。 */
  readonly maxRestoreArchiveBytes?: number;
  /** 备份恢复 `.tar.gz` 解压总字节上限（默认 2 GiB，防压缩炸弹）。 */
  readonly maxRestoreExtractedBytes?: number;
  /** 可注入 MCP 客户端配置探测与写入环境（单测隔离用）。 */
  readonly mcpConfigEnv?: McpConfigEnv;
  /** 第 2 期多平台同步上线可注入 fetch（测试模拟云平台用）。 */
  readonly deployFetchImpl?: typeof fetch;
  /** 可注入视觉拍图提供者（桌面离屏或无头浏览器，Wave 2-0）。 */
  readonly visualCaptureProvider?: VisualCaptureProvider;
}

export interface StudioServer {
  readonly token: string;
  readonly port: number;
  readonly url: string;
  readonly startedAt: string;
  close(): Promise<void>;
}
