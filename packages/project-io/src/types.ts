/**
 * 本包对外的公共形状。
 *
 * 契约来源：
 * - `Diagnostic` / `Severity` / `DiagnosticTarget`：docs/ARCHITECTURE.md §11.5
 * - `LockInfo` / `LockMode`：docs/architecture/packages.md §5.2、docs/ARCHITECTURE.md §2 D-039、
 *   docs/adr/0003 —— D-052 把唯一实现收敛到 `@psb/core-schema`，本包 re-export 保持公开面不变。
 * - `Result`：packages.md §5.1 说 core-schema 拥有它，但 D-051 与现行公开面都没有这个形状；
 *   两处契约不一致，先留在本包（手记 A-01）。
 * - `WritePermission` / `LockDescription` / `LockContext`：packages.md §5.2、skill-commands.md §3.5
 */

import type { Diagnostic, LockInfo, LockMode, LockTransport } from '@psb/core-schema';

export type {
  Diagnostic,
  DiagnosticParamValue as DiagnosticParam,
  DiagnosticTarget,
  DiagnosticTargetKind,
  LockInfo,
  LockMode,
  LockTransport,
  Severity,
} from '@psb/core-schema';

/** 内核导出函数统一的失败模型（ARCHITECTURE.md §11.5）。 */
export type Result<T> = { ok: true; value: T } | { ok: false; diagnostics: Diagnostic[] };

/** 写权限判定结果（packages.md §5.2、skill-commands.md §3.5）。 */
export interface WritePermission {
  writable: boolean;
  blockedBy: 'none' | 'lock' | 'version';
  lock: LockInfo | null;
}

/**
 * 锁的语义分类，只描述、不动作（skill-commands.md §3.5 / §4.5）。
 *
 * 本包**不提供**任何自动清理陈旧锁的函数：陈旧锁只允许被展示，解除必须由人显式发起
 * （AGENTS.md 红线 7、G2-13、M09-R03）。
 */
export interface LockDescription {
  kind: 'none' | 'process' | 'session-mine' | 'session-other' | 'unparsable';
  pidAlive: boolean;
  /** 仅 `session` 且 pid 已不存活时为 true；其它情形一律 false。 */
  safeToUnlock: boolean;
}

/** 取锁时需要调用方提供的上下文（内核不知道自己的 appVersion，必须由上层传入）。 */
export interface LockContext {
  appVersion: string;
  mode?: LockMode;
  sessionId?: string;
  task?: string;
  clientName?: string;
  transport?: LockTransport;
}

/** 锁描述增强结果（Track 1A 供 `describeLock` / Studio 协同展示消费）。 */
export interface LockDescribeResult {
  readonly kind: LockDescription['kind'];
  readonly pidAlive: boolean;
  readonly safeToUnlock: boolean;
  readonly safeToForceUnlock: boolean;
  readonly lock: LockInfo | null;
  readonly readable: boolean;
}

/** `.studio/ai-focus.json` 与 `psb://studio/selection` 的焦点目标类型（Track 1A）。 */
export type AiFocusTargetKind = 'page' | 'block' | 'work' | 'asset' | 'collection';

/** Studio 当前焦点上下文投影（Track 1A）。 */
export interface AiFocusSelection {
  readonly version: 1;
  readonly targetKind: AiFocusTargetKind;
  readonly pageId?: string;
  readonly blockInstanceId?: string;
  readonly workId?: string;
  readonly assetId?: string;
  readonly collectionId?: string;
  readonly label?: string;
  readonly updatedAt: string;
  readonly staleAfterMs?: number;
}

/** 内容修订指纹信息（Track 1A 与 Track 1D `If-Match` 乐观并发控制）。 */
export interface ContentRevisionInfo {
  readonly revision: string;
  readonly computedAt: string;
  readonly entityRevisions?: Readonly<Record<string, string>>;
}

/** AI 写入安全档位（Track 1B 与 Track 1D）。 */
export type SafetyTier = 'auto' | 'tiered' | 'staging';

/** `.studio/ai-policy.json` 配置形状（Track 1B 与 Track 1D）。 */
export interface AiPolicyConfig {
  readonly version: 1;
  readonly safetyTier: SafetyTier;
  readonly updatedAt: string;
}

/** AI 变更提案状态（Track 1D）。 */
export type ProposalStatus = 'pending' | 'applied' | 'partially-applied' | 'discarded';

/** AI 变更提案单条风险等级（Track 1D）。 */
export type ProposalRiskLevel = 'low' | 'medium' | 'high';

/** AI 变更提案目标实体类别（Track 1D）。 */
export type ProposalTargetKind =
  'project' | 'page' | 'work' | 'collection' | 'asset' | 'block' | 'deploy';

/** AI 变更提案操作类型（Track 1D）。 */
export type ProposalOperationKind =
  | 'update-page-blocks'
  | 'upsert-page'
  | 'delete-page'
  | 'upsert-work'
  | 'delete-work'
  | 'upsert-collection'
  | 'delete-collection'
  | 'update-site-theme'
  | 'style-swap'
  | 'update-copy-i18n'
  | 'update-media-protection'
  | 'curate-media'
  | 'publish-site'
  | 'record-deployment'
  | 'promote-block'
  | 'custom';

/** AI 变更提案条目（Track 1D）。 */
export interface ProposalItem {
  readonly id: string;
  readonly title: string;
  readonly meta?: string;
  readonly operation: ProposalOperationKind;
  readonly targetKind: ProposalTargetKind;
  readonly targetId: string;
  readonly targetPath?: string;
  readonly risk: ProposalRiskLevel;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly patch?: Readonly<Record<string, unknown>>;
  readonly selectedByDefault?: boolean;
  readonly status?: 'pending' | 'applied' | 'skipped' | 'discarded';
}

/** AI 变更提案虚拟校验摘要（Track 1D）。 */
export interface ProposalOverlaySummary {
  readonly passed: boolean;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly previewPageIds?: readonly string[];
}

/** `.studio/ai-proposals/<id>.json` 持久化形状（Track 1D）。 */
export interface ProposalRecord {
  readonly version: 1;
  readonly id: string;
  readonly title: string;
  readonly summary?: string;
  readonly status: ProposalStatus;
  readonly safetyTier: SafetyTier;
  readonly baseRevision: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly createdBy?: {
    readonly clientName?: string;
    readonly sessionId?: string;
  };
  readonly items: readonly ProposalItem[];
  readonly overlay?: ProposalOverlaySummary;
  readonly appliedItemIds?: readonly string[];
  readonly commitId?: string;
}

/** 用户级当前活跃站点指针（Track 1B：`user-pointer.ts`）。 */
export interface ActiveSitePointer {
  readonly version: 1;
  readonly root: string;
  readonly siteName?: string;
  readonly updatedAt: string;
  readonly updatedBy?: 'studio' | 'cli' | 'mcp';
  readonly pid?: number;
}

/** 用户级已知站点历史记录项（Track 1B：`user-pointer.ts`）。 */
export interface KnownSiteEntry {
  readonly root: string;
  readonly siteName: string;
  readonly lastOpenedAt: string;
  readonly schemaVersion?: number;
}

/** 用户级已知站点列表存储（Track 1B：`user-pointer.ts`）。 */
export interface KnownSitesStore {
  readonly version: 1;
  readonly sites: readonly KnownSiteEntry[];
  readonly updatedAt: string;
}

/** 摄影师站风偏好：留白密度（Track 1E）。 */
export type TasteSpacingPreference = 'airy' | 'dense' | 'spacious';

/** 摄影师站风偏好：基调色温（Track 1E）。 */
export type TasteTonePreference = 'carbon' | 'warm-slate' | 'paper';

/** 摄影师站风偏好：文案语态（Track 1E）。 */
export type TasteVoicePreference = 'restraint' | 'narrative' | 'minimal';

/** 摄影师站风偏好：水印策略（Track 1E）。 */
export type TasteWatermarkPreference = 'none' | 'corner' | 'footer';

/** `.studio/TASTE.md` 对应站风偏好配置（Track 1E）。 */
export interface TasteProfile {
  readonly version: 1;
  readonly spacing: TasteSpacingPreference;
  readonly tone: TasteTonePreference;
  readonly voice: TasteVoicePreference;
  readonly watermark: TasteWatermarkPreference;
  readonly rules: readonly string[];
  readonly notes?: string;
  readonly preferredFamilies?: readonly string[];
  readonly updatedAt: string;
  readonly source?: 'heuristic' | 'manual';
}

/** `.studio/ai-prototypes/<protoId>/` 原型草案状态（Wave 2-0 / Track 2B）。 */
export type PrototypeStatus = 'draft' | 'ready' | 'staged' | 'promoted' | 'archived';

/** `.studio/ai-prototypes/<protoId>/` 允许的白名单文件名（严格扁平结构）。 */
export type PrototypeFileName =
  'prototype.json' | 'fragment.html' | 'style.css' | 'script.mjs' | 'data.json';

/** 原型草案适用的页面类型。 */
export type PrototypeTargetPageKind = 'home' | 'gallery' | 'about' | 'detail-preset' | 'custom';

/** `.studio/ai-prototypes/<protoId>/prototype.json` 清单形状。 */
export interface PrototypeManifest {
  readonly version: 1;
  readonly id: string;
  readonly title: string;
  readonly summary?: string;
  readonly status: PrototypeStatus;
  readonly targetPageKinds: readonly PrototypeTargetPageKind[];
  readonly suggestedBlockId?: string;
  readonly suggestedVersion?: string;
  readonly tone?: 'dark' | 'light';
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly sourceSessionId?: string;
  readonly promotedBlockId?: string;
  readonly promotedVersion?: string;
  readonly promotedProposalId?: string;
}

/** 单个原型工作区读取/写入结果。 */
export interface PrototypeWorkspace {
  readonly manifest: PrototypeManifest;
  readonly files: Readonly<Partial<Record<PrototypeFileName, string>>>;
  readonly path: string;
}

/** 自托管远程 MCP 独立 Bearer 令牌权限作用域（ADR-0115 / D-316）。 */
export type McpTokenScope = 'read-only' | 'read-write';

/** 自托管远程 MCP 独立 Bearer 令牌持久化记录（`<root>/.studio/mcp-tokens.json`，Wave 2-0 / Track 2C）。 */
export interface McpTokenRecord {
  readonly tokenId: string;
  readonly label: string;
  readonly prefix: string;
  readonly saltHex: string;
  readonly hashHex: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
  readonly revokedAt?: string;
  readonly scope?: McpTokenScope;
  readonly expiresAt?: string;
}

/** `.studio/mcp-tokens.json` 存储结构。 */
export interface McpTokensStore {
  readonly version: 1;
  readonly tokens: readonly McpTokenRecord[];
}

/** 面向管理界面展示的脱敏令牌摘要（绝不含 `saltHex` / `hashHex` / 明文令牌）。 */
export interface McpTokenSummary {
  readonly tokenId: string;
  readonly label: string;
  readonly prefix: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
  readonly revokedAt?: string;
  readonly scope?: McpTokenScope;
  readonly expiresAt?: string;
  readonly expired?: boolean;
  readonly active: boolean;
}
