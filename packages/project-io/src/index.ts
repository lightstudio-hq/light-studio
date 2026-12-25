/**
 * `@psb/project-io` —— 用户项目的目录结构与读写（packages.md §5.2）。
 *
 * 分层：L2，只可依赖 L0 `core-schema`（packages.md §3）。第三方运行时依赖只有
 * `yaml@2.9.1`（`toolchain.md` §4.2 分配给本包：frontmatter 的解析/序列化）。
 * 写盘所有权：`project.json`、`content/**`、`.drafts/**`、`.lock`、`.txn/**` 的唯一
 * 写者是本包（packages.md §2 G4、AGENTS.md 红线 5）。`.git/**` 不在这里——那是
 * git-service 的地盘。
 *
 * 显式点名导出、无默认导出（packages.md §4 I1 / I3）。
 */

// —— 公共形状 ——
// Result / Diagnostic / LockInfo / WritePermission 见 packages.md §5.2 与 ARCHITECTURE §11.5；
// 临时同构副本的理由见 types.ts 顶部注释。
export type {
  ActiveSitePointer,
  AiFocusSelection,
  AiFocusTargetKind,
  AiPolicyConfig,
  ContentRevisionInfo,
  Diagnostic,
  DiagnosticParam,
  DiagnosticTarget,
  DiagnosticTargetKind,
  KnownSiteEntry,
  KnownSitesStore,
  LockContext,
  LockDescribeResult,
  LockDescription,
  LockInfo,
  LockMode,
  LockTransport,
  ProposalItem,
  ProposalOperationKind,
  ProposalOverlaySummary,
  ProposalRecord,
  ProposalRiskLevel,
  ProposalStatus,
  ProposalTargetKind,
  Result,
  SafetyTier,
  Severity,
  TasteProfile,
  TasteSpacingPreference,
  TasteTonePreference,
  TasteVoicePreference,
  TasteWatermarkPreference,
  WritePermission,
} from './types.js';

// —— 项目根定位（project-layout.md §3）——
export { isProjectRoot, isReadable, locateProjectRoot } from './locate.js';

// —— 目录结构与必备目录校验（project-layout.md §2）——
export type {
  LayoutCheck,
  LayoutEntry,
  LayoutEntryKind,
  LayoutEntryState,
  LayoutRequirement,
} from './layout.js';
export { PROJECT_LAYOUT, checkProjectLayout, ensureProjectLayout } from './layout.js';

// —— project.json 形状（data-model.md §6.4）——
export type {
  Localized,
  Project,
  ProjectNavigationItem,
  ProjectSettings,
  ProjectSite,
} from './project.js';
export {
  ID_PATTERN,
  LOCALE_PATTERN,
  SUPPORTED_SCHEMA_VERSION,
  parseProjectDocument,
} from './project.js';

// —— 原片路径归一化与防符号链接逃逸校验（L2 唯一安全解析入口）——
export type { SafeOriginalPathFailureReason, SafeOriginalPathResult } from './original-path.js';
export { normalizeOriginalRelativePath, resolveSafeOriginalPath } from './original-path.js';

// —— Markdown frontmatter（project-layout.md §4：YAML frontmatter + 正文）——
export { readFrontMatter, readFrontMatterBody, writeFrontMatter } from './frontmatter.js';

// —— JSON 规范化（build-output.md §4.1）——
export { canonicalJson, stableJson } from './canonical.js';

// —— 摘要拼接口径（build-output.md §4.3 / §4.4；哈希原语由调用方注入，ADR-0008）——
export type { ScopeDigestEntry, Sha256Hex } from './scope-digest.js';
export { pageDigest, scopeDigest } from './scope-digest.js';

// —— 单文件原子写（ARCHITECTURE.md §11.4、testing.md §7.1）——
export { renameWithRetry, writeTextAtomic } from './atomic.js';
export { writeAssetsIndex } from './assets-index.js';

// —— 读不出来 / 形状不合法（没有对应诊断 code，走类型化异常）——
export type { ProjectFileErrorReason } from './errors.js';
export { ProjectFileError } from './errors.js';

// —— project.json 的读入与写出（project-layout.md §3、data-model.md §6.4）——
export {
  LATEST_SCHEMA_VERSION,
  readProject,
  readProjectDocument,
  readSchemaVersion,
  schemaTooNewDiagnostic,
  schemaTooNewDiagnosticFor,
  writeProject,
  writeProjectV2,
  writeProjectLocked,
  writeProjectV2Locked,
} from './project-file.js';
export type { ProjectDocument } from './project-file.js';

export { parseProjectV2Document } from './project-v2.js';
export { readPageDocument, readPageDocuments } from './page-layout.js';
export type { PageDocument } from './page-layout.js';
export { readComposition, writeComposition, writeCompositionLocked } from './compositions.js';
export type { ProjectBlocksReader } from './project-blocks.js';
export {
  createProjectBlocksReader,
  isPathWithinRoot,
  validateProjectBlockRelativePath,
} from './project-blocks.js';

// —— 项目锁（project-layout.md §7、skill-commands.md §4、ADR-0003 / D-039）——
export type { ExclusiveLockAcquireResult } from './lock.js';
export {
  acquireLockFileExclusive,
  releaseLockIfMatches,
  describeLock,
  isPidAlive,
  lockConflictDiagnostic,
  readLockInfo,
  resolveWritePermission,
  withProjectLock,
} from './lock.js';

// —— 路径构造（project-layout.md §9：一律 path.join）——
export {
  ASSETS_DIR_NAME,
  BLOCKS_DIR_NAME,
  COMPOSITIONS_DIR_NAME,
  CONTENT_DIR_NAME,
  DRAFTS_DIR_NAME,
  GITIGNORE_FILE_NAME,
  GIT_DIR_NAME,
  LOCK_FILE_NAME,
  MIGRATIONS_DIR_NAME,
  ORIGINALS_DIR_NAME,
  PAGES_DIR_NAME,
  PROJECT_FILE_NAME,
  PUBLIC_DIR_NAME,
  TRASH_DIR_NAME,
  TXN_DIR_NAME,
  WORKS_DIR_NAME,
  assetsDirPath,
  assetsIndexFilePath,
  blocksDirPath,
  compositionFilePath,
  compositionsDirPath,
  collectionsFilePath,
  contentDirPath,
  draftsDirPath,
  gitDirPath,
  lockFilePath,
  migrationDirPath,
  migrationManifestPath,
  migrationPreimageDirPath,
  migrationsDirPath,
  originalsDirPath,
  pagesDirPath,
  projectBlockDirPath,
  projectFilePath,
  publicDirPath,
  trashAssetsDirPath,
  trashContentEntityPath,
  trashDirPath,
  trashManifestPath,
  txnDirPath,
  txnGitIndexPath,
  txnGitResultPath,
  worksDirPath,
} from './paths.js';

// —— 删除 = 移入回收区（project-layout.md §2 的 .trash/、ADR-0038、ADR-0037 §2.3 ④⑥）——
export type {
  TrashFailureReason,
  TrashInput,
  TrashKind,
  TrashLanding,
  TrashManifestEntry,
  TrashOutcome,
  TrashRecord,
  TrashReferences,
} from './trash.js';
export {
  ensureTrashGitignoreLine,
  isActiveTrashEntry,
  moveCollectionToTrash,
  movePageToTrash,
  moveWorkToTrash,
  readTrashManifest,
} from './trash.js';

// —— 作品 / 合集 / 页面统一回收站恢复与永久清理（ADR-0121 / D-323）——
export type {
  ContentTrashKind,
  ListTrashedItemsOptions,
  ListTrashedItemsResult,
  PurgeContentFailureReason,
  PurgeContentOutcome,
  RestoreCollectionFailureReason,
  RestoreCollectionOutcome,
  RestoreContentOptions,
  RestorePageFailureReason,
  RestorePageOutcome,
  RestoreWorkFailureReason,
  RestoreWorkOutcome,
  TrashCategoryCounts,
  TrashedItemEntry,
} from './content-trash.js';
export {
  listTrashedItems,
  purgeTrashedContent,
  restoreCollectionFromTrash,
  restorePageFromTrash,
  restoreWorkFromTrash,
} from './content-trash.js';

// —— 原片回收站双保险（ADR-0118 / D-319）——
export type {
  AssetReference,
  AssetReferenceKind,
  AssetTrashRecord,
  MoveAssetToTrashFailureReason,
  MoveAssetToTrashOptions,
  MoveAssetToTrashOutcome,
  PurgeAssetFailureReason,
  PurgeAssetOutcome,
  RestoreAssetFailureReason,
  RestoreAssetOptions,
  RestoreAssetOutcome,
  TrashedAssetEntry,
} from './asset-trash.js';
export {
  findAssetReferences,
  listTrashedAssets,
  moveAssetToTrash,
  purgeTrashedAsset,
  restoreAssetFromTrash,
} from './asset-trash.js';

// —— 撤下 / 取回的状态层（ADR-0037 §2.3 ⑪⑫；ADR-0041 §2.2 扩展到三类实体）——
export type { WithdrawnOutcome } from './withdrawn.js';
export { setCollectionWithdrawn, setPageWithdrawn, setWorkWithdrawn } from './withdrawn.js';

// === Track 1A exports ===
export { describeLockState } from './lock.js';
export {
  AI_FOCUS_FILE_NAME,
  AI_POLICY_FILE_NAME,
  STUDIO_DIR_NAME,
  aiFocusFilePath,
  aiPolicyFilePath,
  studioDirPath,
} from './paths.js';
export {
  DEFAULT_AI_FOCUS_MAX_AGE_MS,
  clearAiFocus,
  isAiFocusStale,
  readAiFocus,
  writeAiFocus,
} from './ai-focus.js';

// === Track 1B exports ===
export {
  ACTIVE_PROJECT_FILE_NAME,
  DESKTOP_USER_DATA_ENV,
  KNOWN_SITES_FILE_NAME,
  USER_POINTER_DIR_ENV,
  USER_POINTER_DIR_NAME,
  activeSitePointerPath,
  knownSitesFilePath,
  readActiveSitePointer,
  readKnownSites,
  resolveUserPointerDir,
  upsertKnownSite,
  writeActiveSitePointer,
} from './user-pointer.js';
export type { UserPointerOptions } from './user-pointer.js';

// === Track 1D exports ===
export {
  AI_PROPOSALS_DIR_NAME,
  DEFAULT_SAFETY_TIER,
  PROPOSAL_ID_PATTERN,
  aiProposalFilePath,
  aiProposalsDirPath,
  computeContentRevision,
  deleteProposal,
  isSafetyTier,
  isValidProposalId,
  listProposals,
  readAiPolicy,
  readProposal,
  writeAiPolicy,
  writeProposal,
} from './ai-proposals.js';

// === Track 1E exports ===
export type { TasteProfileNormalizedInput, HeuristicTasteInput } from './taste-profile.js';
export {
  MAX_TASTE_FILE_BYTES,
  TASTE_FILE_RELATIVE_PATH,
  buildHeuristicTasteProfile,
  parseTasteProfileMarkdown,
  readTasteProfile,
  readTasteProfileOutcome,
  serializeTasteProfileMarkdown,
  tasteProfileFilePath,
  validateTasteProfileInput,
  writeTasteProfile,
} from './taste-profile.js';

// === Wave 2-0 exports ===
export type {
  McpTokenRecord,
  McpTokenScope,
  McpTokenSummary,
  McpTokensStore,
  PrototypeFileName,
  PrototypeManifest,
  PrototypeStatus,
  PrototypeTargetPageKind,
  PrototypeWorkspace,
} from './types.js';
export {
  AI_PROTOTYPES_DIR_NAME,
  MCP_TOKENS_FILE_NAME,
  aiPrototypeDirPath,
  aiPrototypesDirPath,
  mcpTokensFilePath,
} from './paths.js';
export type { PrototypeStorageErrorReason } from './ai-prototypes.js';
export {
  MAX_PROTOTYPE_FILE_BYTES,
  PROTOTYPE_ALLOWED_FILES,
  PROTOTYPE_CANONICAL_HTML_FILE,
  PROTOTYPE_ID_PATTERN,
  PrototypeStorageError,
  deletePrototype,
  ensureStudioGitignore,
  isAllowedPrototypeFileName,
  isValidPrototypeId,
  listPrototypes,
  readPrototype,
  writePrototypeFiles,
} from './ai-prototypes.js';
