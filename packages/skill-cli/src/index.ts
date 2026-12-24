/**
 * `@psb/skill-cli` 的公开面（`docs/architecture/packages.md` §5.12）。
 *
 * 契约要求的六件事在这里都能拿到：`ERROR_KINDS`、`EXIT_BY_ERROR_KIND`、`CommandContext`、
 * `CommandSpec`、`createProgram`、`main`。其余导出是让 Studio 与测试复用同一实现用的
 * （读盘层、检查装配、锁用法），不是第二套入口。
 *
 * 公开面按 ADR-0019 收口：零第三方依赖（D-086），`CommandSpec` / `Program` / `KernelDeps`
 * 用本包自有类型而不是 `commander` 或 zod（D-087），`RuleDescriptor.level` 由 `@psb/checks`
 * 提供、本包不再另存映射表（D-089）。
 */

export {
  ERROR_KINDS,
  EXIT_BY_ERROR_KIND,
  EXIT_OK,
  ENVELOPE_SCHEMA_VERSION,
  exitCodeForConclusions,
  failure,
  serializeEnvelope,
  success,
} from './envelope.js';
export type {
  Envelope,
  EnvelopeBase,
  EnvelopeConclusionSummary,
  ErrorKind,
  Failure,
  FailureEnvelope,
  LockSnapshot,
  SchemaIssue,
  SuccessEnvelope,
} from './envelope.js';

export { OK, failed, succeeded } from './types.js';
export type { CommandContext, CommandOutcome, KernelDeps } from './types.js';

export { COMMAND_SPECS, createProgram } from './program.js';
export type { CommandSpec, Program } from './program.js';

export { HELP_TEXT, main } from './main.js';
export { PSB_VERSION, BUILTIN_TEMPLATES_ENV, RUNTIME_VENDORS_ENV, systemDeps } from './deps.js';
export { createUlid } from './ulid.js';
export { validateBlockPageDraft } from './page-draft.js';

export {
  COMMAND_NAMES,
  COMMAND_OPTIONS,
  GLOBAL_OPTIONS,
  SESSION_ACTIONS,
  SESSION_OPTIONS,
  CHECK_LEVELS,
  DEPLOY_CHECK_PLATFORMS,
  parseInvocation,
} from './args.js';
export type {
  BuildArgs,
  CheckArgs,
  CommandName,
  DeployCheckArgs,
  DeployCheckPlatform,
  ExportArgs,
  GlobalArgs,
  InitArgs,
  Invocation,
  OptionSpec,
  ParseOutcome,
  PublishArgs,
  PublishExclude,
  SessionAction,
  SessionArgs,
} from './args.js';

export { runChecks, summarize, blockingDiagnostics, hasRuleCrashed } from './check-run.js';
export type { CheckLevel, CheckRun, CheckRunOptions, Conclusion } from './check-run.js';

export {
  loadLayers,
  loadLayersTolerant,
  loadContent,
  loadContentTolerant,
  loadAssetFiles,
  versionGate,
} from './project.js';
export type { ContentLayers, LoadResult, ProjectLayers } from './project.js';

export { loadPreset, RENDER_CONTRACT_VERSION } from './templates.js';
export type { PresetLoad, PresetLoadInput } from './templates.js';

/** 模板清单与加载的转口（Wave 5 S4 / Wave 9 S2）：Studio 与 CLI 复用 templates 的同一实现。 */
export { checkSwapCompatibility, listTemplates, loadTemplate } from '@psb/templates';
export type { ListTemplatesInput, TemplateListing } from '@psb/templates';

export {
  RUNTIME_VENDOR_RELATIVE_PATHS,
  collectOfficialBlockIds,
  createNodeResourceSource,
  loadRuntimeVendors,
} from './block-source.js';
export {
  MAX_CUSTOM_BLOCK_SCRIPT_BYTES,
  blockResourceView,
  buildThemeTokensSnapshot,
  computeManifestDigest,
  isWithinRoot,
  loadBlock,
  loadProductionFamilyCatalog,
  loadProjectBlock,
  loadProjectBlocksCatalog,
  loadStyleFamily,
  projectBlockResourceView,
  sanitizePrototypeCss,
  sanitizePrototypeFragmentHtml,
  validateCustomBlockScript,
  validateParamsValue,
  validateRelativePath,
  type BlockBundle,
  type BlockManifest,
  type FamilyTokensSnapshotInput,
  type ProductionBlockListing,
  type ProductionCompositionListing,
  type ProductionFamilyCatalog,
  type ProjectBlockCatalogEntry,
  type ProjectBlocksCatalog,
  type ProjectLoadedBlock,
  type ScriptGuardReason,
  type ScriptGuardResult,
  type ScriptGuardViolation,
  type ThemeTokensSnapshot,
} from '@psb/templates';
export { createBlockPageView, createBlockSourceSnapshot, resolvePageBlocks } from '@psb/compose';
export {
  renderBlockPage,
  type BlockOutputFile,
  type BlockRenderBundle,
  type RenderedBlockPage,
  type RuntimeVendorAsset,
  type RuntimeVendorId,
  type RuntimeVendorMap,
} from '@psb/site-runtime';

export { computePageFallbackDigests } from './page-draft.js';
export { buildCheckInput } from './check-input.js';
export type { CheckInputOptions } from './check-input.js';

export {
  LOCK_POLL_MS,
  assertStillWritable,
  failureForPermission,
  toLockSnapshot,
  waitForWritable,
  withWriteLock,
} from './lock.js';

export {
  PENDING_HISTORY_FILE,
  clearPendingHistory,
  readPendingHistory,
  reconcilePendingHistory,
  writePendingHistory,
} from './import-pending.js';
export type {
  PendingHistoryConflict,
  PendingHistoryMarker,
  PendingHistoryReconcile,
} from './import-pending.js';

export { runInit } from './commands/init.js';
export { runCheck } from './commands/check.js';
export { runBuild } from './commands/build.js';
export {
  ensureProjectProtectedVariants,
  renderSingleAssetPublicVariants,
  resolveProjectAssetProtection,
} from './commands/media-protection.js';
export type { ReapplyProtectionSummary } from './commands/media-protection.js';
export { runPublish } from './commands/publish.js';
/** 旧记录 `blocking[].origin` 的全仓唯一推断（ADR-0054 §2.2-4）：Studio 投影等读取方共用。 */
export { inferBlockingOrigin } from './commands/publish.js';
export type { BlockingOrigin } from './commands/publish.js';
export { applyProposal, discardProposal } from './proposal-engine.js';
export type { ApplyProposalOptions, ApplyProposalResult } from './proposal-engine.js';
export { runSession } from './commands/session.js';
export { runContent } from './commands/content.js';
export { runLinkSet } from './commands/link.js';
export { runExport } from './commands/export.js';
export {
  CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES,
  CLOUDFLARE_MAX_FILE_BYTES,
  DEFAULT_LIVE_PROBE_TIMEOUT_MS,
  MAX_LIVE_PROBE_REDIRECTS,
  isBlockedPrivateAddress,
  runDeployCheck,
} from './commands/deploy-check.js';
export type {
  DeployCheckItem,
  DeployCheckOptions,
  DeployCheckSeverity,
  DeployCheckValue,
  DnsLookupFn,
  LiveDeployProbe,
  LiveProbeResourceResult,
  PreDeploySummary,
} from './commands/deploy-check.js';
export {
  DEPLOY_LEDGER_RELATIVE_PATH,
  DEPLOY_LEDGER_SCHEMA_VERSION,
  DEPLOY_PLATFORMS,
  DEPLOY_VERIFY_STATUSES,
  MAX_DEPLOY_HISTORY,
  createEmptyDeployLedger,
  readDeployLedger,
  recordDeployLedgerEntry,
} from './deploy-ledger.js';
export type {
  DeployLedger,
  DeployLedgerEntry,
  DeployPlatform,
  DeployVerifyStatus,
  ReadDeployLedgerResult,
  RecordDeployEntryInput,
  RecordDeployLedgerResult,
} from './deploy-ledger.js';
export {
  DEPLOY_DEBUG_ENV,
  DEPLOY_TARGETS_RELATIVE_PATH,
  MANAGED_MANIFEST_FILE,
  MAX_DEPLOY_SNAPSHOTS,
  SYNC_PLATFORMS,
  blake3,
  blake3Hex,
  cacheControlForPath,
  clearDeploySnapshots,
  cloudflareAssetHash,
  collectDeployReadyBundle,
  computeGitBlobSha1,
  computeManagedDiff,
  contentTypeForPath,
  executeDeploySync,
  formatOssV4SignatureDebug,
  isDeployDebugEnabled,
  isOssSignatureMismatchError,
  isSyncPlatform,
  listDeploySnapshots,
  normalizeOssRegion,
  parseOssXmlError,
  planDeploySync,
  preflightDeploySync,
  readDeploySnapshot,
  readDeployTargets,
  rollbackDeploySync,
  sanitizeSecretText,
  saveDeploySnapshot,
  saveDeployTarget,
  serializeManagedManifest,
  signOssV4Request,
  validateDeploySyncTarget,
} from './deploy-sync/index.js';
export type {
  AlibabaOssCredentials,
  AlibabaOssTarget,
  CloudflarePagesCredentials,
  CloudflarePagesTarget,
  DeployBundleFile,
  DeployBundleSummary,
  DeployDiffSummary,
  DeployPreflightResult,
  DeployRollbackResult,
  DeploySnapshotEntry,
  DeploySnapshotsSummary,
  DeploySyncCredentials,
  DeploySyncNotice,
  DeploySyncPhase,
  DeploySyncPlan,
  DeploySyncProgress,
  DeploySyncResult,
  DeploySyncRunnerOptions,
  DeploySyncTarget,
  DeployTargetsStore,
  GitHubPagesCredentials,
  GitHubPagesTarget,
  SyncPlatform,
} from './deploy-sync/index.js';
/** 「检查导出网站」：与 runExport 共用正式产物判定，额外检查成品 HTML 引用（ADR-0090）。 */
export { checkExportedSite } from './commands/export-check.js';
export type {
  ExportSiteFinding,
  ExportSiteFindingKind,
  ExportSiteArtifact,
  ExportSiteValue,
} from './commands/export-check.js';

/** 零依赖 zip 打包（`psb export` 用；导出为测试与后续消费方）。 */
export { createZip, dosDateTimeOf } from './zip.js';
export type { ZipArchive, ZipEntryInput } from './zip.js';
export {
  SITE_TEMPLATE_RECIPES,
  assembleSiteTemplate,
  assembleSiteTemplateSkeleton,
} from './site-templates.js';
export type { LocalizedRecipeText, SiteTemplateMetadata } from './site-templates.js';
export {
  MCP_PROMPTS,
  MCP_RESOURCES,
  MCP_TOOLS,
  createMcpServer,
  listMcpToolsForContext,
  runMcpStdio,
  searchBlocksCatalog,
} from './mcp/index.js';
export type {
  CatalogBlockSummary,
  JsonRpcResponse,
  McpPromptDefinition,
  McpResourceDefinition,
  McpServerInstance,
  McpServerOptions,
  McpToolCallResult,
  McpToolDefinition,
  SearchBlocksOptions,
  SearchBlocksResult,
} from './mcp/index.js';

// === Wave 2-0 exports ===
export {
  DESKTOP_CAPTURE_POINTER_FILE,
  PSB_DESKTOP_CAPTURE_TOKEN_ENV,
  PSB_DESKTOP_CAPTURE_URL_ENV,
  PSB_HEADLESS_BROWSER_ENV,
  STANDARD_AUDIT_VIEWPORTS,
} from './visual-audit/types.js';
export type {
  DesktopCapturePointer,
  VisualCaptureBackend,
  VisualCaptureFormat,
  VisualCaptureProvider,
  VisualCaptureRequest,
  VisualCaptureResult,
  VisualCaptureViewport,
  VisualCaptureViewportResult,
  VisualDomMetrics,
  VisualPixelMetrics,
  VisualPreviewTone,
} from './visual-audit/types.js';
export { resolveVisualCaptureProvider } from './visual-audit/capture.js';
export { buildThumbViewportSpec, evaluateVisualAudit } from './visual-audit/metrics.js';
export type {
  VisualAuditIssue,
  VisualAuditSeverity,
  VisualAuditSummary,
  VisualAuditVerdict,
  VisualContrastAlert,
  VisualContrastWarning,
  VisualExtendedDomMetrics,
  VisualViewportAuditSummary,
} from './visual-audit/metrics.js';
export type {
  PrototypeAuditIssue,
  PrototypeAuditSeverity,
  PrototypeAuditSource,
  PrototypeCheckReport,
  PrototypeCheckVerdict,
  PrototypeCloneBlockInput,
  PrototypeCloneBlockResult,
  PrototypeFactoryDeps,
  PrototypeInitInput,
  PrototypePromoteInput,
  PrototypePromoteResult,
  PrototypeVisualAuditInfo,
  StagedBlockFilesPayload,
} from './prototype/types.js';
