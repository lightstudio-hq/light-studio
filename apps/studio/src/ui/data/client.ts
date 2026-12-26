/**
 * Studio 数据入口：本机 HTTP 接口的唯一封装（`docs/architecture/studio-http.md`）。
 *
 * 界面层不碰 fs / git（ARCHITECTURE.md §11.1）；一切数据经 `StudioClient`。
 * - 鉴权：`x-psb-token` 一次性令牌（§1）。来源按序：sessionStorage（壳或开发工具
 *   注入，键 `psb.studio.token`）→ `/api/health` 载荷里的可选 `token` 字段。
 *   两处都没有时请求照发，401 由 errorKind 分支兜住。
 * - 信封（§2）：成功 `{ ok: true, value }`，失败 `{ ok: false, errorKind }`；
 *   业务失败 HTTP 200，401/403/404 只用于鉴权与路由，非信封响应按状态码映射。
 * - Studio 必须起本机服务使用（建仓期「无服务跑 dev」的内存通路已随波次 3 S2
 *   删除；界面单测的数据源在 tests/unit/studio/ui/client-fixture.ts）。
 */
import type { BuildEvent } from './build-events.js';
import type {
  BlockManifestView,
  CompositionView,
} from '../features/page-editor/block-editor-model.js';

export interface BlocksPayload {
  readonly families: readonly Readonly<{
    id: string;
    version: string;
    digest: string;
    blocks: readonly BlockManifestView[];
  }>[];
  readonly projectBlocks?: readonly BlockManifestView[];
  readonly projectBlockDiagnostics?: readonly AppDiagnostic[];
}

export interface CompositionsPayload {
  readonly families: readonly Readonly<{
    id: string;
    version: string;
    digest: string;
    compositions: readonly CompositionView[];
  }>[];
}
import type {
  ApiFailure,
  ApiResult,
  AppDiagnostic,
  AssetDetailPayload,
  AuthStatusPayload,
  BackupArchivePayload,
  BackupArchiveRequest,
  BackupRestoreCommitPayload,
  BackupRestoreCommitRequest,
  BackupRestoreInitPayload,
  BackupRestoreInitRequest,
  BackupRestoreProgress,
  BatchCreateWorksPayload,
  BatchCreateWorksRequest,
  BatchUpdateAssetsPayload,
  BatchUpdateAssetsRequest,
  BlockThumbRequest,
  BuildPayload,
  CheckPayload,
  CollectionIdPayload,
  CreatePageRequest,
  CreateWorkRequest,
  DeployClearSnapshotsPayload,
  DeployOverviewPayload,
  DeploySyncTargetView,
  DeployTaskStatusPayload,
  ExportPayload,
  ExportSiteCheckPayload,
  HealthPayload,
  HomeSetPayload,
  ImportApplyPayload,
  ImportApplyRequest,
  ImportScanPayload,
  LibraryPayload,
  LoginRequest,
  McpApplyPayload,
  McpClientId,
  McpPresetsPayload,
  OpenPayload,
  PageContentPayload,
  PageFallbackDigestsPayload,
  PageIdPayload,
  PreviewBuildView,
  PreviewProbe,
  PublishPayload,
  PublishRecordPayload,
  PublishReleasesPayload,
  PublishRollbackPayload,
  PublishRollbackRequest,
  ReapplyProtectionPayload,
  RemoveFromCollectionPayload,
  RemoveFromCollectionRequest,
  RescanExifPayload,
  ServerSiteInitPayload,
  ServerSiteInitRequest,
  SetupRequest,
  TemplateDuplicatePayload,
  TemplateSwapPayload,
  TemplatesPayload,
  SaveAssetPatch,
  SavePayload,
  SaveRequest,
  SiteTemplatesPayload,
  StatePayload,
  StyleSwapPayload,
  StyleSwapRequest,
  StyleSwapRestorePayload,
  StyleSwapSnapshotPayload,
  TimelinePayload,
  UpdatePageAddressRequest,
  UpdatePageStructureRequest,
  UploadCommitPayload,
  UploadCommitRequest,
  UploadInitPayload,
  UploadInitRequest,
  WorkContentPayload,
  WorkIdPayload,
} from './types.js';

/** 契约允许的派生图宽度（studio-http.md §3 的 `/api/asset/:id/image`）。 */
export type AssetImageWidth = 480 | 960 | 1440 | 2160;

export interface StudioClient {
  saveComposition(input: {
    pageId: string;
    name: string;
    layout: unknown;
  }): Promise<ApiResult<{ id: string }>>;
  blocks(): Promise<ApiResult<BlocksPayload>>;
  compositions(): Promise<ApiResult<CompositionsPayload>>;
  health(): Promise<ApiResult<HealthPayload>>;
  open(root: string): Promise<ApiResult<OpenPayload>>;
  state(): Promise<ApiResult<StatePayload>>;
  save(request: SaveRequest): Promise<ApiResult<SavePayload>>;
  /** 读一件作品的 frontmatter 与正文（`GET /api/content/work/:id`，Wave 2 编辑页）。 */
  getWorkContent(id: string): Promise<ApiResult<WorkContentPayload>>;
  /** 读一个页面的 frontmatter 与正文（`GET /api/content/page/:id`，Wave 4 S5 页面编辑）。 */
  getPageContent(
    id: string,
    options?: { readonly includeFallbackDigests?: boolean },
  ): Promise<ApiResult<PageContentPayload>>;
  /** 基于未保存草稿实时计算只读 `acknowledgementDigest`（`POST /api/content/page/:id/fallback-digests`，S7-B2）。 */
  pageFallbackDigests(
    id: string,
    input?: { readonly layout?: unknown; readonly locale?: string },
  ): Promise<ApiResult<PageFallbackDigestsPayload>>;
  /** 读一件素材的详情与引用（`GET /api/content/asset/:id`，Wave 4 素材库）。 */
  assetDetail(id: string): Promise<ApiResult<AssetDetailPayload>>;
  /**
   * 取素材派生图（`GET /api/asset/:id/image?width=`，B1 前置 P2）：返回二进制，
   * 界面用 `images.ts` 转 object URL；失败（鉴权 / 缺档且原件不可读）返回 null。
   */
  assetImage(id: string, width?: AssetImageWidth): Promise<Blob | null>;
  /**
   * 取导入候选缩略图（`GET /api/import/thumb/:sha`，B1 前置 P2）：
   * sha 必须是最近一次成功扫描里出现过的；未命中返回 null。
   */
  importThumb(sha: string): Promise<Blob | null>;
  /**
   * 取板块真实静态缩略图（`GET /api/blocks/thumb/:familyId/:blockId/:version?variant=&tone=&origin=`，ADR-0099）：
   * 返回 WebP 二进制，界面经对象 URL 展示；未命中返回 null 以优雅回落线框示意。
   */
  blockThumb?(request: BlockThumbRequest): Promise<Blob | null>;
  /**
   * 素材库聚合（`GET /api/library`，studio-http.md §3，ADR-0026 拍板）：
   * 一次拿全部素材（带 usage 反向引用）与组照作品（带 memberCount），消掉
   * 素材网格「被引用」与作品列表「组照 · N 张」的逐条 N 次轻量 GET。
   */
  library(): Promise<ApiResult<LibraryPayload>>;
  /**
   * 建作品（`POST /api/content/work`，studio-http.md §3）：单图给 assetId，
   * 组照给有序 members 与可选 coverAssetId（必须属于 members）；服务端生成
   * ULID 与 createdAt，不自动提交 Git。Wave 4 S3 的「建组照」入口。
   */
  createWork(input: CreateWorkRequest): Promise<ApiResult<WorkIdPayload>>;
  /**
   * 解散作品（`POST /api/content/work/:id/delete`，studio-http.md §3）：移入项目
   * 文件夹的回收区 `.trash/`（ADR-0041 §2.3，与 CLI 同一条写路径），素材与页面引用
   * 不动；仍被页面引用给 precondition 并在信封顶层回 `paths`。
   */
  deleteWork(id: string): Promise<ApiResult<WorkIdPayload>>;
  /** 保存一件作品的补丁（`POST /api/save` 的 `kind: 'work'`；补丁可含 `body` 写正文）。 */
  saveWork(id: string, patch: Readonly<Record<string, unknown>>): Promise<ApiResult<SavePayload>>;
  /** 保存一件素材的受控文字、地点、星级/旗标、无损旋转与构图焦点（`POST /api/save` 的 `kind: 'asset'`，S7-B1 / ADR-0104）。 */
  saveAsset(
    id: string,
    patch: SaveAssetPatch | Readonly<Record<string, unknown>>,
  ): Promise<ApiResult<SavePayload>>;
  /**
   * 保存一个页面的补丁（`POST /api/save` 的 `kind: 'page'`）：顶层字段替换，
   * 补丁可含 `body` 写正文（studio-http.md §3 注对 work 与 page 同样开放
   * `body` 键，ADR-0026 拍板）与 title / intro / inNavigation / withdrawn。
   */
  savePage(id: string, patch: Readonly<Record<string, unknown>>): Promise<ApiResult<SavePayload>>;
  /**
   * 删除页面（`POST /api/content/page/:id/delete`，studio-http.md §3，ADR-0043 /
   * D-182）：移入项目文件夹的回收区 `.trash/`（与 CLI 同一条写路径），指向该页的
   * 导航条目一并移除（I-10）；没有「被引用先拒绝」前置（ADR-0043 §2.2）。首页拒绝
   * （ADR-0044 / D-183）：precondition / home-protected，界面首页不提供删除入口。
   */
  deletePage(id: string): Promise<ApiResult<PageIdPayload>>;
  /**
   * 建页面（`POST /api/content/page`，studio-http.md §3，ADR-0056 / D-195）：服务端
   * 生成 ULID、地址只写源语言、`order` 省略 = 同级最大 +1；`inNavigation: true` 时
   * 同锁追加导航条目并回写本页。首页不可建（usage），`detail-preset` 已存在给
   * precondition / detail-preset-exists，地址被占给 precondition / duplicate-address。
   */
  createPage(input: CreatePageRequest): Promise<ApiResult<PageIdPayload>>;
  /**
   * 复制页面（`POST /api/content/page/:id/duplicate`，studio-http.md §3，ADR-0056 /
   * D-195）：标题 / 简介 / 模块 / 正文深拷贝，地址逐语言 `-2` 自增，不复制导航；
   * 首页与 `detail-preset` 拒绝复制；body 可省略，路由不接受参数。
   */
  duplicatePage(id: string): Promise<ApiResult<PageIdPayload>>;
  /**
   * 设为首页（`POST /api/content/page/:id/set-home`，studio-http.md §3，ADR-0086 /
   * D-242）：目标普通页（about/gallery/custom、未撤下、根级无子页）与现有首页做
   * frontmatter kind 互换，站点入口语言地址随之换绑（新首页持 index，原首页让位
   * index-2 系空闲地址）；导航、标题、简介、正文、排序不动。已是首页 / detail-preset /
   * 撤下页 / 带父页 / 带子页 / 原首页带子页 / 入口语言集合为空给 precondition，
   * 带子页拒绝回顶层 `children`；新首页候选 index 与同语言其他实体冲突同样拒绝。
   * body 恒为 `{ confirm: true }`（路由层确认门）。
   */
  setHomePage(id: string): Promise<ApiResult<HomeSetPayload>>;
  /**
   * 改页面结构（`POST /api/content/page/:id/structure`，studio-http.md §3，ADR-0056 /
   * D-195，12-B S7）：至少一键；父级不存在给 precondition / invalid-parent，指向自己
   * 或后代给 parent-cycle；改父级导致（子）页地址前缀不合法给 invalid-state + 顶层
   * `children`（页面 id，界面翻译成标题回显）。
   */
  updatePageStructure(
    id: string,
    input: UpdatePageStructureRequest,
  ): Promise<ApiResult<PageIdPayload>>;
  /**
   * 按语言改页面地址（`POST /api/content/page/:id/address`，studio-http.md §3，
   * ADR-0056 / D-195，12-B S7）：锁内只改 `project.addresses`；同语言占用给
   * duplicate-address，I-07 向上不满足给 usage、向下（子页前缀）给 invalid-state +
   * 顶层 `children`。旧地址跳转页由构建链按上一版产物自动生成（ADR-0048）。
   */
  updatePageAddress(id: string, input: UpdatePageAddressRequest): Promise<ApiResult<PageIdPayload>>;
  /**
   * 建合集（`POST /api/content/collection`，studio-http.md §3）：服务端生成 ULID，
   * order 取同级最大值 +1；parentId 不存在给 precondition。Wave 4 S4 的建合集入口。
   */
  createCollection(input: {
    readonly name: string;
    readonly parentId?: string | null;
  }): Promise<ApiResult<CollectionIdPayload>>;
  /**
   * 删除合集（`POST /api/content/collection/:id/delete`，studio-http.md §3）：条目
   * 移入项目文件夹的回收区 `.trash/`（ADR-0041 §2.3），作品文件不动；仍有下级合集
   * 给 precondition 回 `children`，被页面 follow 引用给 precondition 回 `paths`。
   */
  deleteCollection(id: string): Promise<ApiResult<CollectionIdPayload>>;
  /**
   * 保存一条合集的补丁（`POST /api/save` 的 `kind: 'collection'`）：改名 `{ name }`、
   * 换父 `{ parentId }`、调序 `{ order }`。「移到自己的子孙下」由界面拦截（S4）。
   */
  assignTopic(input: {
    readonly collectionId: string;
    readonly mode: 'single' | 'series' | 'works';
    readonly ids: readonly string[];
  }): Promise<ApiResult<{ workIds: string[] }>>;
  saveCollection(
    id: string,
    patch: Readonly<Record<string, unknown>>,
  ): Promise<ApiResult<SavePayload>>;
  runCheck(level: 'save' | 'publish'): Promise<ApiResult<CheckPayload>>;
  buildPreview(input?: { allowPartial?: boolean }): Promise<ApiResult<BuildPayload>>;
  /**
   * 发布（`POST /api/publish`，studio-http.md §3，Wave 5）：body 恒为 `{}`——发布
   * 语义（强制重建、排除留档）由内核参数面定义，路由不接受参数。进度走 SSE，
   * 事件形状同 build；发布不更新 `.preview/`，结束**没有** `preview.ready`。
   */
  publish(): Promise<ApiResult<PublishPayload>>;
  /** 最近一次发布记录（`GET /api/publish-record`；没有发布过给 precondition / not-found）。 */
  publishRecord(): Promise<ApiResult<PublishRecordPayload>>;
  /**
   * 导出 zip（`POST /api/export`，studio-http.md §3，ADR-0050）：body 恒为 `{}`——
   * 与发布同款纪律，路由**不接受任何参数**。同步直回（只读打包 dist/，秒级，
   * 不进 runner、不发 SSE）；成功载荷的 `out` 是导出文件的绝对路径；
   * `dist/` 缺失给 precondition / dist-missing。
   */
  exportZip(): Promise<ApiResult<ExportPayload>>;
  /**
   * 检查导出网站（`POST /api/check-export`，ADR-0090）：检查会进 ZIP 的正式产物，
   * 只读；成功载荷列出产物、页面与逐条 finding，dist 缺失给 precondition / dist-missing。
   */
  checkExportedSite(): Promise<ApiResult<ExportSiteCheckPayload>>;
  /** 模板清单（`GET /api/templates`，Wave 5 S4）：内置预设 + 当前预设（用户模板时）。 */
  templates(): Promise<ApiResult<TemplatesPayload>>;
  /**
   * 换版式（`POST /api/template`，Wave 5 S4）：服务端校验兼容后写 `site.preset`，
   * **不自动构建**；不兼容 / 未知 preset 给 precondition + 顶层 diagnostics。
   */
  swapTemplate(preset: string): Promise<ApiResult<TemplateSwapPayload>>;
  /**
   * 复制内置模板成项目模板（`POST /api/templates/duplicate`，Wave 9 S2）：
   * 目标已存在于项目给 precondition / target-not-empty；成功不自动换版。
   */
  duplicateTemplate(input: {
    readonly from: string;
    readonly to: string;
  }): Promise<ApiResult<TemplateDuplicatePayload>>;
  /**
   * 探测某语言的预览是否可展示（只读路由，`/api/preview/:locale/`）。
   * `address` 给当前页地址时探测该页（站点无首页时语言根恒 404，页面自身的
   * 预览仍可展示）；缺省或 `'index'` 探测语言根（W16 F1-B M2 首败修正）。
   */
  probePreview(locale: string, address?: string): Promise<PreviewProbe>;
  /**
   * 预览产物的构建版本与时间（读预览目录下的 `site-manifest.json`，只读；
   * 没构建 / 清单读不出来给 null）。
   */
  previewBuild(locale: string): Promise<PreviewBuildView | null>;
  /**
   * 订阅构建事件流（`/api/events`，SSE）。返回取消函数；连接失败不抛，
   * 界面照旧可用（只是退回手动刷新）。EventSource 带不了 `x-psb-token`，走 fetch 流。
   */
  subscribe(
    onEvent: (event: BuildEvent) => void,
    options?: {
      readonly onStatusChange?: (status: 'connected' | 'reconnecting' | 'disconnected') => void;
      readonly initialRetryMs?: number;
      readonly maxRetryMs?: number;
    },
  ): () => void;
  /** 扫描一个目录，列出可导入的照片候选（只读，studio-http.md §3）。 */
  importScan(input: { directory: string }): Promise<ApiResult<ImportScanPayload>>;
  /** 把选中的候选导入项目（复制原件、写 assets.json 并记录正式历史；只导照片）。 */
  importApply(input: ImportApplyRequest): Promise<ApiResult<ImportApplyPayload>>;
  /** 补扫已导入素材的相机参数（POST /api/assets/rescan-exif）。 */
  rescanAssetsExif(): Promise<ApiResult<RescanExifPayload>>;
  /** 批量修改素材星级 / 旗标 / 地点 / 图注（POST /api/content/assets/batch）。 */
  batchUpdateAssets(input: BatchUpdateAssetsRequest): Promise<ApiResult<BatchUpdateAssetsPayload>>;
  /** 批量生成单图作品或合并新组照（POST /api/content/works/batch-create）。 */
  batchCreateWorks(input: BatchCreateWorksRequest): Promise<ApiResult<BatchCreateWorksPayload>>;
  /** 将选中作品移出指定合集（POST /api/content/collection/remove）。 */
  removeFromCollection(
    input: RemoveFromCollectionRequest,
  ): Promise<ApiResult<RemoveFromCollectionPayload>>;
  /** 按当前站点保护设置同步重绘公开派生图（POST /api/media-protection/reapply）。 */
  reapplyMediaProtection(): Promise<ApiResult<ReapplyProtectionPayload>>;
  /** 查询运行时模式与自托管会话状态（GET /api/auth/status）。 */
  authStatus(): Promise<ApiResult<AuthStatusPayload>>;
  /** 首次引导设置站长密码（POST /api/auth/setup）。 */
  authSetup(request: SetupRequest): Promise<ApiResult<{ readonly authenticated: true }>>;
  /** 自托管站长登录（POST /api/auth/login）。 */
  authLogin(request: LoginRequest): Promise<ApiResult<{ readonly authenticated: true }>>;
  /** 退出登录并清除会话 Cookie（POST /api/auth/logout）。 */
  authLogout(): Promise<ApiResult<{ readonly authenticated: false }>>;
  /** 自托管空目录首次网页建站（POST /api/server/init-site）。 */
  initServerSite(request: ServerSiteInitRequest): Promise<ApiResult<ServerSiteInitPayload>>;
  /** 初始化浏览器分片上传会话（POST /api/upload/init）。 */
  uploadInit(request: UploadInitRequest): Promise<ApiResult<UploadInitPayload>>;
  /** 上传单个二进制分片（PUT /api/upload/:uploadId/chunk/:index）。 */
  uploadChunk(
    uploadId: string,
    index: number,
    chunk: Blob | ArrayBuffer | Uint8Array,
  ): Promise<ApiResult<{ readonly index: number; readonly bytes: number }>>;
  /** 提交分片上传并入库素材（POST /api/upload/:uploadId/commit）。 */
  uploadCommit(
    uploadId: string,
    request?: UploadCommitRequest,
  ): Promise<ApiResult<UploadCommitPayload>>;
  /** 服务器模式下回切上一或指定线上发布版本（POST /api/publish/rollback）。 */
  publishRollback(request?: PublishRollbackRequest): Promise<ApiResult<PublishRollbackPayload>>;
  /** 服务器模式下只读获取保留的最近 K 版线上历史列表（GET /api/publish/releases）。 */
  publishReleases(): Promise<ApiResult<PublishReleasesPayload>>;
  /** 下载完整项目迁移归档（POST /api/backup/archive）。 */
  downloadBackupArchive(request?: BackupArchiveRequest): Promise<ApiResult<BackupArchivePayload>>;
  /** 初始化完整备份归档恢复会话（POST /api/backup/restore/init）。 */
  restoreBackupInit(
    request: BackupRestoreInitRequest,
  ): Promise<ApiResult<BackupRestoreInitPayload>>;
  /** 上传备份归档单个二进制分片（PUT /api/backup/restore/:restoreId/chunk/:index）。 */
  restoreBackupChunk(
    restoreId: string,
    index: number,
    chunk: Blob | ArrayBuffer | Uint8Array,
  ): Promise<ApiResult<{ readonly index: number; readonly bytes: number }>>;
  /** 提交备份归档分片并执行原子恢复（POST /api/backup/restore/:restoreId/commit）。 */
  restoreBackupCommit(
    restoreId: string,
    request?: BackupRestoreCommitRequest,
  ): Promise<ApiResult<BackupRestoreCommitPayload>>;
  /** 项目最近 30 条提交（GET /api/timeline，只读；不写 Git、不做回滚）。 */
  timeline(): Promise<ApiResult<TimelinePayload>>;
  /** 读取外接 AI 助手连接预设与桌面端配置探测结果（GET /api/mcp/presets）。 */
  mcpPresets(): Promise<ApiResult<McpPresetsPayload>>;
  /** 仅桌面端：自动备份并写入指定白名单 AI 客户端配置（POST /api/mcp/apply）。 */
  mcpApply(clientId: McpClientId): Promise<ApiResult<McpApplyPayload>>;
  /** 第 2 期桌面端：读取非敏感目标配置、上线档案单与本地恢复快照摘要（GET /api/deploy/overview）。 */
  deployOverview(): Promise<ApiResult<DeployOverviewPayload>>;
  /** 第 2 期桌面端：保存平台非敏感目标参数（POST /api/deploy/targets）。 */
  saveDeployTarget(
    target: DeploySyncTargetView,
  ): Promise<ApiResult<{ readonly targets: DeployOverviewPayload['targets'] }>>;
  /** 第 2 期桌面端：查询同步或版本恢复后台任务最终结果（GET /api/deploy/status/:taskId）。 */
  deployTaskStatus(taskId: string): Promise<ApiResult<DeployTaskStatusPayload>>;
  /** 第 2 期桌面端：一键清理本地 OSS 恢复快照缓存（POST /api/deploy/snapshots/clear）。 */
  clearDeploySnapshots(): Promise<ApiResult<DeployClearSnapshotsPayload>>;
  /** 只读获取全部官方整站起手模板元数据（GET /api/site-templates）。 */
  siteTemplates(): Promise<ApiResult<SiteTemplatesPayload>>;
  /** 三层渐进式换肤 / 换风格 / 换整站起手模板（POST /api/site/style-swap）。 */
  styleSwap(request: StyleSwapRequest): Promise<ApiResult<StyleSwapPayload>>;
  /** 只读查询最近一次样式切换前快照（GET /api/site/style-swap/snapshot）。 */
  styleSwapSnapshot(): Promise<ApiResult<StyleSwapSnapshotPayload>>;
  /** 恢复至最近一次样式切换前状态（POST /api/site/style-swap/restore）。 */
  styleSwapRestore(): Promise<ApiResult<StyleSwapRestorePayload>>;
}

export function createStudioClient(): StudioClient {
  return createHttpClient();
}

export interface HttpClientOptions {
  /** 测试注入；缺省用全局 fetch（浏览器与 Node 24 都有）。 */
  readonly fetchImpl?: typeof fetch;
  /** 显式令牌；缺省从 sessionStorage 读。 */
  readonly token?: string;
}

const TOKEN_STORAGE_KEY = 'psb.studio.token';

export function createHttpClient(options: HttpClientOptions = {}): StudioClient {
  const doFetch = options.fetchImpl ?? fetch;
  let token: string | undefined = options.token ?? readStoredToken();

  function readStoredToken(): string | undefined {
    if (typeof sessionStorage === 'undefined') {
      return undefined;
    }
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? undefined;
  }

  async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
    const headers = new Headers(init?.headers);
    if (token !== undefined) {
      headers.set('x-psb-token', token);
    }
    let response: Response;
    try {
      response = await doFetch(path, { credentials: 'same-origin', ...init, headers });
    } catch {
      // 连接被拒 / 服务没起：不是用户的错，也不是某条诊断，归环境错误。
      return failure('env');
    }
    const body: unknown = await readJson(response);
    if (isEnvelope<T>(body)) {
      const maybeToken = readEnvelopeToken(body);
      if (maybeToken !== undefined) {
        token = maybeToken;
      }
      return body;
    }
    return failure(statusToErrorKind(response.status));
  }

  function post<T>(path: string, payload: unknown): Promise<ApiResult<T>> {
    return request<T>(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  /** 二进制读（图片通道）：非 2xx / 网络失败都返回 null，调用方显示占位。使用 no-cache 触发 ETag 条件协商，确保旋转或保护重绘后立即可见新像素。 */
  async function requestBinary(path: string): Promise<Blob | null> {
    const headers = new Headers();
    if (token !== undefined) {
      headers.set('x-psb-token', token);
    }
    try {
      const response = await doFetch(path, {
        credentials: 'same-origin',
        cache: 'no-cache',
        headers,
      });
      if (!response.ok) {
        return null;
      }
      return await response.blob();
    } catch {
      return null;
    }
  }

  return {
    saveComposition: (input) => post('/api/compositions', input),
    blocks: () => request<BlocksPayload>('/api/blocks'),
    compositions: () => request<CompositionsPayload>('/api/compositions'),
    health: () => request<HealthPayload>('/api/health'),
    open: (root) => post<OpenPayload>('/api/open', { root }),
    state: () => request<StatePayload>('/api/state'),
    save: (input) => post<SavePayload>('/api/save', input),
    getWorkContent: (id) =>
      request<WorkContentPayload>(`/api/content/work/${encodeURIComponent(id)}`),
    getPageContent: (id, options) => {
      const query = options?.includeFallbackDigests === false ? '?includeFallbackDigests=0' : '';
      return request<PageContentPayload>(`/api/content/page/${encodeURIComponent(id)}${query}`);
    },
    pageFallbackDigests: (id, input) =>
      post<PageFallbackDigestsPayload>(
        `/api/content/page/${encodeURIComponent(id)}/fallback-digests`,
        input ?? {},
      ),
    assetDetail: (id) =>
      request<AssetDetailPayload>(`/api/content/asset/${encodeURIComponent(id)}`),
    assetImage: (id, width = 480) =>
      requestBinary(`/api/asset/${encodeURIComponent(id)}/image?width=${String(width)}`),
    importThumb: (sha) => requestBinary(`/api/import/thumb/${encodeURIComponent(sha)}`),
    blockThumb: (input) => {
      const query = new URLSearchParams();
      if (input.variantId !== undefined && input.variantId !== '') {
        query.set('variant', input.variantId);
      }
      if (input.tone !== undefined) query.set('tone', input.tone);
      if (input.origin !== undefined) query.set('origin', input.origin);
      const qs = query.toString();
      const base = `/api/blocks/thumb/${encodeURIComponent(input.familyId)}/${encodeURIComponent(input.blockId)}/${encodeURIComponent(input.version)}`;
      return requestBinary(qs === '' ? base : `${base}?${qs}`);
    },
    library: () => request<LibraryPayload>('/api/library'),
    createWork: (input) =>
      post<WorkIdPayload>('/api/content/work', {
        ...input,
        ...(input.kind === 'series' ? { members: [...input.members] } : {}),
      }),
    deleteWork: (id) =>
      post<WorkIdPayload>(`/api/content/work/${encodeURIComponent(id)}/delete`, {
        confirm: true,
      }),
    saveWork: (id, patch) => post<SavePayload>('/api/save', { kind: 'work', id, patch }),
    saveAsset: (id, patch) =>
      post<SavePayload>('/api/save', {
        kind: 'asset',
        id,
        patch: patch as Readonly<Record<string, unknown>>,
      }),
    savePage: (id, patch) => post<SavePayload>('/api/save', { kind: 'page', id, patch }),
    deletePage: (id) =>
      post<PageIdPayload>(`/api/content/page/${encodeURIComponent(id)}/delete`, {
        confirm: true,
      }),
    createPage: (input) => post<PageIdPayload>('/api/content/page', input),
    duplicatePage: (id) =>
      post<PageIdPayload>(`/api/content/page/${encodeURIComponent(id)}/duplicate`, {}),
    setHomePage: (id) =>
      post<HomeSetPayload>(`/api/content/page/${encodeURIComponent(id)}/set-home`, {
        confirm: true,
      }),
    updatePageStructure: (id, input) =>
      post<PageIdPayload>(`/api/content/page/${encodeURIComponent(id)}/structure`, input),
    updatePageAddress: (id, input) =>
      post<PageIdPayload>(`/api/content/page/${encodeURIComponent(id)}/address`, input),
    createCollection: (input) =>
      post<CollectionIdPayload>('/api/content/collection', {
        name: input.name,
        parentId: input.parentId ?? null,
      }),
    deleteCollection: (id) =>
      post<CollectionIdPayload>(`/api/content/collection/${encodeURIComponent(id)}/delete`, {
        confirm: true,
      }),
    assignTopic: (input) => post('/api/content/collection/assign', input),
    saveCollection: (id, patch) =>
      post<SavePayload>('/api/save', { kind: 'collection', id, patch }),
    runCheck: (level) => post<CheckPayload>('/api/check', { level }),
    buildPreview: (input) => post<BuildPayload>('/api/build', input ?? {}),
    publish: () => post<PublishPayload>('/api/publish', {}),
    publishRecord: () => request<PublishRecordPayload>('/api/publish-record'),
    exportZip: () => post<ExportPayload>('/api/export', {}),
    checkExportedSite: () => post<ExportSiteCheckPayload>('/api/check-export', {}),
    templates: () => request<TemplatesPayload>('/api/templates'),
    swapTemplate: (preset) => post<TemplateSwapPayload>('/api/template', { preset }),
    duplicateTemplate: (input) => post<TemplateDuplicatePayload>('/api/templates/duplicate', input),
    importScan: (input) => post<ImportScanPayload>('/api/import/scan', input),
    importApply: (input) =>
      post<ImportApplyPayload>('/api/import/apply', {
        ...input,
        files: [...input.files],
      }),
    rescanAssetsExif: () => post<RescanExifPayload>('/api/assets/rescan-exif', {}),
    batchUpdateAssets: (input) =>
      post<BatchUpdateAssetsPayload>('/api/content/assets/batch', input),
    batchCreateWorks: (input) =>
      post<BatchCreateWorksPayload>('/api/content/works/batch-create', input),
    removeFromCollection: (input) =>
      post<RemoveFromCollectionPayload>('/api/content/collection/remove', input),
    reapplyMediaProtection: () =>
      post<ReapplyProtectionPayload>('/api/media-protection/reapply', {}),
    authStatus: () => request<AuthStatusPayload>('/api/auth/status'),
    authSetup: (input) => post<{ readonly authenticated: true }>('/api/auth/setup', input),
    authLogin: (input) => post<{ readonly authenticated: true }>('/api/auth/login', input),
    authLogout: () => post<{ readonly authenticated: false }>('/api/auth/logout', {}),
    initServerSite: (input) => post<ServerSiteInitPayload>('/api/server/init-site', input),
    uploadInit: (input) => post<UploadInitPayload>('/api/upload/init', input),
    uploadChunk: async (uploadId, index, chunk) => {
      const headers = new Headers({ 'content-type': 'application/octet-stream' });
      if (token !== undefined) {
        headers.set('x-psb-token', token);
      }
      let response: Response;
      try {
        response = await doFetch(
          `/api/upload/${encodeURIComponent(uploadId)}/chunk/${encodeURIComponent(String(index))}`,
          {
            method: 'PUT',
            credentials: 'same-origin',
            headers,
            body: chunk as unknown as BodyInit,
          },
        );
      } catch {
        return failure('env');
      }
      const body: unknown = await readJson(response);
      if (isEnvelope<{ readonly index: number; readonly bytes: number }>(body)) {
        return body;
      }
      return failure(statusToErrorKind(response.status));
    },
    uploadCommit: (uploadId, input) =>
      post<UploadCommitPayload>(`/api/upload/${encodeURIComponent(uploadId)}/commit`, input ?? {}),
    publishRollback: (input) => post<PublishRollbackPayload>('/api/publish/rollback', input ?? {}),
    publishReleases: () => request<PublishReleasesPayload>('/api/publish/releases'),
    downloadBackupArchive: async (input) => {
      const headers = new Headers({ 'content-type': 'application/json' });
      if (token !== undefined) {
        headers.set('x-psb-token', token);
      }
      let response: Response;
      try {
        response = await doFetch('/api/backup/archive', {
          method: 'POST',
          credentials: 'same-origin',
          headers,
          body: JSON.stringify(input ?? {}),
        });
      } catch {
        return failure('env');
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.toLowerCase().includes('application/json')) {
        const body: unknown = await readJson(response);
        if (isEnvelope<BackupArchivePayload>(body)) {
          return body;
        }
        return failure(statusToErrorKind(response.status));
      }
      if (!response.ok) {
        return failure(statusToErrorKind(response.status));
      }
      const blob = await response.blob();
      const headerName = response.headers.get('x-psb-backup-filename')?.trim();
      const dispositionName = parseContentDispositionFilename(
        response.headers.get('content-disposition'),
      );
      const fileName =
        headerName !== undefined && headerName.length > 0
          ? headerName
          : (dispositionName ?? 'psb-project-backup.tar.gz');
      const headerCreatedAt = response.headers.get('x-psb-backup-created-at')?.trim();
      const createdAt =
        headerCreatedAt !== undefined && headerCreatedAt.length > 0
          ? headerCreatedAt
          : new Date().toISOString();
      return {
        ok: true,
        value: {
          fileName,
          bytes: blob.size,
          createdAt,
          blob,
        },
      };
    },
    restoreBackupInit: (input) => post<BackupRestoreInitPayload>('/api/backup/restore/init', input),
    restoreBackupChunk: async (restoreId, index, chunk) => {
      const headers = new Headers({ 'content-type': 'application/octet-stream' });
      if (token !== undefined) {
        headers.set('x-psb-token', token);
      }
      let response: Response;
      try {
        response = await doFetch(
          `/api/backup/restore/${encodeURIComponent(restoreId)}/chunk/${encodeURIComponent(String(index))}`,
          {
            method: 'PUT',
            credentials: 'same-origin',
            headers,
            body: chunk as unknown as BodyInit,
          },
        );
      } catch {
        return failure('env');
      }
      const body: unknown = await readJson(response);
      if (isEnvelope<{ readonly index: number; readonly bytes: number }>(body)) {
        return body;
      }
      return failure(statusToErrorKind(response.status));
    },
    restoreBackupCommit: (restoreId, input) =>
      post<BackupRestoreCommitPayload>(
        `/api/backup/restore/${encodeURIComponent(restoreId)}/commit`,
        input ?? {},
      ),
    timeline: () => request<TimelinePayload>('/api/timeline'),
    mcpPresets: () => request<McpPresetsPayload>('/api/mcp/presets'),
    mcpApply: (clientId) => post<McpApplyPayload>('/api/mcp/apply', { clientId }),
    deployOverview: () => request<DeployOverviewPayload>('/api/deploy/overview'),
    saveDeployTarget: (target) =>
      post<{ readonly targets: DeployOverviewPayload['targets'] }>('/api/deploy/targets', {
        target,
      }),
    deployTaskStatus: (taskId) =>
      request<DeployTaskStatusPayload>(`/api/deploy/status/${encodeURIComponent(taskId)}`),
    clearDeploySnapshots: () =>
      post<DeployClearSnapshotsPayload>('/api/deploy/snapshots/clear', {}),
    siteTemplates: () => request<SiteTemplatesPayload>('/api/site-templates'),
    styleSwap: (input) => post<StyleSwapPayload>('/api/site/style-swap', input),
    styleSwapSnapshot: () => request<StyleSwapSnapshotPayload>('/api/site/style-swap/snapshot'),
    styleSwapRestore: () =>
      post<StyleSwapRestorePayload>('/api/site/style-swap/restore', { confirm: true }),
    async probePreview(locale, address?): Promise<PreviewProbe> {
      const headers = new Headers();
      if (token !== undefined) {
        headers.set('x-psb-token', token);
      }
      // 页面地址优先：目录请求自动落 index.html（preview.ts），无首页站点的
      // 语言根 404 不应挡住单页预览；`index` 与缺省同义（预览语言根）。
      const addressPath =
        address !== undefined && address.length > 0 && address !== 'index'
          ? `/${address.split('/').map(encodeURIComponent).join('/')}/`
          : '/';
      let response: Response;
      try {
        response = await doFetch(`/api/preview/${encodeURIComponent(locale)}${addressPath}`, {
          credentials: 'same-origin',
          headers,
        });
      } catch {
        return { state: 'unreachable' };
      }
      if (response.ok) {
        return { state: 'ready' };
      }
      return response.status === 404 ? { state: 'missing' } : { state: 'unreachable' };
    },
    async previewBuild(locale): Promise<PreviewBuildView | null> {
      const headers = new Headers();
      if (token !== undefined) {
        headers.set('x-psb-token', token);
      }
      let response: Response;
      try {
        response = await doFetch(`/api/preview/${encodeURIComponent(locale)}/site-manifest.json`, {
          credentials: 'same-origin',
          headers,
        });
      } catch {
        return null;
      }
      if (!response.ok) {
        return null;
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return null;
      }
      if (typeof body !== 'object' || body === null) {
        return null;
      }
      const record = body as Record<string, unknown>;
      const buildId = record['buildId'];
      const builtAt = record['builtAt'];
      if (typeof buildId !== 'string' || typeof builtAt !== 'string') {
        return null;
      }
      return { buildId, builtAt };
    },
    subscribe(onEvent, options) {
      const controller = new AbortController();
      const initialRetryMs = options?.initialRetryMs ?? 1000;
      const maxRetryMs = options?.maxRetryMs ?? 30_000;
      let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
      const waitBackoff = (delayMs: number): Promise<boolean> =>
        new Promise<boolean>((resolveWait) => {
          if (controller.signal.aborted) {
            resolveWait(false);
            return;
          }
          const onAbort = (): void => {
            if (reconnectTimer !== null) {
              clearTimeout(reconnectTimer);
              reconnectTimer = null;
            }
            resolveWait(false);
          };
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            controller.signal.removeEventListener('abort', onAbort);
            resolveWait(!controller.signal.aborted);
          }, delayMs);
          (reconnectTimer as { unref?: () => void }).unref?.();
          controller.signal.addEventListener('abort', onAbort, { once: true });
        });

      void (async () => {
        const headers = new Headers({ accept: 'text/event-stream' });
        if (token !== undefined) {
          headers.set('x-psb-token', token);
        }
        let retryMs = initialRetryMs;
        let hasConnected = false;
        while (!controller.signal.aborted) {
          try {
            const response = await doFetch('/api/events', {
              credentials: 'same-origin',
              headers,
              signal: controller.signal,
            });
            if (response.status === 401 || response.status === 403) {
              if (response.status === 401) {
                try {
                  const errBody = (await response.json()) as {
                    readonly precondition?: { readonly reason?: string };
                    readonly reason?: string;
                  };
                  if (
                    (errBody?.precondition?.reason === 'session' ||
                      errBody?.reason === 'session') &&
                    typeof window !== 'undefined'
                  ) {
                    window.dispatchEvent(new Event('psb:session-expired'));
                  }
                } catch {
                  // ignore non-JSON 401 bodies
                }
              }
              options?.onStatusChange?.('disconnected');
              return;
            }
            if (!response.ok || response.body === null) {
              throw new Error(`SSE HTTP ${String(response.status)}`);
            }
            retryMs = initialRetryMs;
            hasConnected = true;
            options?.onStatusChange?.('connected');
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            for (;;) {
              const chunk = await reader.read();
              if (chunk.done) {
                break;
              }
              buffer += decoder.decode(chunk.value, { stream: true });
              let boundary = buffer.indexOf('\n\n');
              while (boundary >= 0) {
                const frame = buffer.slice(0, boundary);
                buffer = buffer.slice(boundary + 2);
                const event = parseSseFrame(frame);
                if (event !== null) {
                  onEvent(event);
                }
                boundary = buffer.indexOf('\n\n');
              }
            }
          } catch {
            if (controller.signal.aborted) {
              return;
            }
          }
          if (controller.signal.aborted) {
            return;
          }
          options?.onStatusChange?.(hasConnected ? 'reconnecting' : 'disconnected');
          const shouldContinue = await waitBackoff(retryMs);
          if (!shouldContinue) {
            return;
          }
          retryMs = Math.min(maxRetryMs, retryMs * 2);
        }
      })();
      return () => {
        controller.abort();
        if (reconnectTimer !== null) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
      };
    },
  };
}

/** 一帧 SSE：取 `data:` 行并解析成构建事件；注释行（心跳 `: ping`）返回 null。 */
function parseSseFrame(frame: string): BuildEvent | null {
  for (const line of frame.split('\n')) {
    if (!line.startsWith('data:')) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(line.slice('data:'.length).trim());
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        typeof (parsed as { type?: unknown }).type === 'string'
      ) {
        return parsed as BuildEvent;
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function isEnvelope<T>(body: unknown): body is ApiResult<T> {
  return typeof body === 'object' && body !== null && 'ok' in body && typeof body.ok === 'boolean';
}

/** 宽容位：健康载荷若带 `token` 字段，后续请求直接复用（见文件头鉴权说明）。 */
function readEnvelopeToken(envelope: ApiResult<unknown>): string | undefined {
  if (envelope.ok && typeof envelope.value === 'object' && envelope.value !== null) {
    const token = (envelope.value as { token?: unknown }).token;
    if (typeof token === 'string') {
      return token;
    }
  }
  return undefined;
}

function statusToErrorKind(status: number): ApiFailure['errorKind'] {
  if (status === 401 || status === 403 || status === 429) {
    return 'precondition';
  }
  if (status === 404 || status === 413) {
    return 'usage';
  }
  return 'internal';
}

function failure(errorKind: ApiFailure['errorKind']): ApiFailure {
  return { ok: false, errorKind };
}

function parseContentDispositionFilename(header: string | null): string | undefined {
  if (header === null || header.length === 0) {
    return undefined;
  }
  const quoted = /filename="([^"]+)"/iu.exec(header);
  if (quoted?.[1] !== undefined && quoted[1].trim().length > 0) {
    return quoted[1].trim();
  }
  const bare = /filename=([^;]+)/iu.exec(header);
  if (bare?.[1] !== undefined && bare[1].trim().length > 0) {
    return bare[1].trim();
  }
  return undefined;
}

/**
 * 浏览器端计算文件 SHA-256 十六进制串（用于自托管分片上传秒传去重）。
 * 在非安全上下文（如纯 HTTP 局域网）`crypto.subtle` 不可用时优雅返回 `undefined`。
 */
export async function computeFileSha256(file: Blob): Promise<string | undefined> {
  const subtle = typeof globalThis.crypto === 'object' ? globalThis.crypto?.subtle : undefined;
  if (subtle === undefined || typeof subtle.digest !== 'function') {
    return undefined;
  }
  try {
    const buffer = await file.arrayBuffer();
    const digest = await subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
      '',
    );
  } catch {
    return undefined;
  }
}

/** 备份恢复分片固定 4 MiB（匹配反代默认 16m 单请求限制）。 */
export const DEFAULT_BACKUP_RESTORE_CHUNK_SIZE = 4_194_304;
const MAX_CLIENT_HASH_BYTES = 128 * 1024 * 1024;

export interface UploadAndRestoreBackupOptions {
  readonly confirmReplace?: boolean;
  readonly chunkSize?: number;
  readonly onProgress?: (progress: BackupRestoreProgress) => void;
}

/**
 * 执行完整 3 步分片上传与备份归档恢复：init → chunk[0..N-1] → commit。
 */
export async function uploadAndRestoreBackup(
  client: StudioClient,
  file: Blob & { readonly name?: string },
  options: UploadAndRestoreBackupOptions = {},
): Promise<ApiResult<BackupRestoreCommitPayload>> {
  const fileName =
    typeof file.name === 'string' && file.name.trim().length > 0
      ? file.name.trim()
      : 'psb-project-backup.tar.gz';
  const bytes = file.size;
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'empty-file' },
    };
  }
  const chunkSize = Math.max(65_536, options.chunkSize ?? DEFAULT_BACKUP_RESTORE_CHUNK_SIZE);
  const totalChunks = Math.max(1, Math.ceil(bytes / chunkSize));

  let sha256: string | undefined;
  if (bytes <= MAX_CLIENT_HASH_BYTES) {
    options.onProgress?.({ phase: 'hashing', uploadedChunks: 0, totalChunks });
    sha256 = await computeFileSha256(file);
  }

  options.onProgress?.({ phase: 'uploading', uploadedChunks: 0, totalChunks });
  const initRes = await client.restoreBackupInit({
    fileName,
    bytes,
    totalChunks,
    chunkSize,
    ...(sha256 === undefined ? {} : { sha256 }),
    ...(options.confirmReplace === undefined ? {} : { confirmReplace: options.confirmReplace }),
  });
  if (!initRes.ok) {
    return initRes;
  }

  const serverChunkSize = Math.max(65_536, initRes.value.chunkSize);
  const effectiveChunks = Math.max(1, Math.ceil(bytes / serverChunkSize));
  const restoreId = initRes.value.restoreId;

  for (let index = 0; index < effectiveChunks; index += 1) {
    const start = index * serverChunkSize;
    const end = Math.min(bytes, start + serverChunkSize);
    const slice = file.slice(start, end);
    const chunkRes = await client.restoreBackupChunk(restoreId, index, slice);
    if (!chunkRes.ok) {
      return chunkRes;
    }
    options.onProgress?.({
      phase: 'uploading',
      uploadedChunks: index + 1,
      totalChunks: effectiveChunks,
    });
  }

  options.onProgress?.({
    phase: 'committing',
    uploadedChunks: effectiveChunks,
    totalChunks: effectiveChunks,
  });
  return client.restoreBackupCommit(
    restoreId,
    options.confirmReplace === undefined ? undefined : { confirmReplace: options.confirmReplace },
  );
}
