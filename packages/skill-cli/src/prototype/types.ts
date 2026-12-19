/**
 * 交互式原型工坊与四步转正工厂共享契约（Wave 2-0 / Track 2B / ADR-0113）。
 */

import type { PrototypeTargetPageKind } from '@psb/project-io';

import type { KernelDeps } from '../types.js';
import type {
  VisualCaptureBackend,
  VisualCaptureProvider,
  VisualCaptureResult,
} from '../visual-audit/types.js';

export interface PrototypeInitInput {
  readonly id: string;
  readonly title: string;
  readonly summary?: string;
  readonly targetPageKinds?: readonly PrototypeTargetPageKind[];
  readonly tone?: 'dark' | 'light';
  readonly html?: string;
  readonly css?: string;
  readonly script?: string;
  readonly dataJson?: string;
  readonly sourceSessionId?: string;
}

export type PrototypeAuditSeverity = 'error' | 'warning' | 'info';
export type PrototypeAuditSource = 'html' | 'css' | 'script' | 'visual' | 'manifest';

export interface PrototypeAuditIssue {
  readonly source: PrototypeAuditSource;
  readonly code: string;
  readonly severity: PrototypeAuditSeverity;
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}

export type PrototypeCheckVerdict = 'green' | 'yellow' | 'red';

export interface PrototypeVisualAuditInfo {
  readonly skipped: boolean;
  readonly reason?: string;
  readonly backend?: VisualCaptureBackend;
  readonly capture?: VisualCaptureResult;
}

export interface PrototypeCheckReport {
  readonly protoId: string;
  readonly passed: boolean;
  readonly verdict: PrototypeCheckVerdict;
  readonly issues: readonly PrototypeAuditIssue[];
  readonly errorCount: number;
  readonly warningCount: number;
  readonly visualAudit: PrototypeVisualAuditInfo;
  readonly checkedAt: string;
}

export interface StagedBlockFilesPayload {
  readonly 'block.json': string;
  readonly 'index.html': string;
  readonly 'style.css': string;
  readonly 'script.mjs'?: string;
  readonly 'thumb-dark.webp'?: string;
  readonly 'thumb-light.webp'?: string;
}

export interface PrototypePromoteInput {
  readonly protoId: string;
  readonly blockId?: string;
  readonly version?: string;
  readonly addToPageId?: string;
  readonly dryRun?: boolean;
  readonly noCommit?: boolean;
  readonly sessionId?: string;
}

export interface PrototypePromoteResult {
  readonly dryRun: boolean;
  readonly mode: 'dry-run' | 'staged' | 'promoted';
  readonly protoId: string;
  readonly blockId: string;
  readonly version: string;
  readonly targetDir: string;
  readonly files: StagedBlockFilesPayload;
  readonly digests: Readonly<Record<string, string>>;
  readonly manifestDigest: string;
  readonly checkReport: PrototypeCheckReport;
  readonly proposalId?: string;
  readonly addedToPageId?: string;
  readonly commitId?: string;
}

export interface PrototypeCloneBlockInput {
  readonly fromBlockId: string;
  readonly familyId?: string;
  readonly version?: string;
  readonly newProtoId: string;
  readonly title?: string;
}

export interface PrototypeCloneBlockResult {
  readonly protoId: string;
  readonly fromBlockId: string;
  readonly familyId?: string;
  readonly version: string;
  readonly path: string;
  readonly files: readonly string[];
}

export interface PrototypeFactoryDeps {
  readonly kernelDeps: KernelDeps;
  readonly visualCaptureProvider?: VisualCaptureProvider;
}
