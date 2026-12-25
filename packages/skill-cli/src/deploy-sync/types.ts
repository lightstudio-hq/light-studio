import type { DeployLedger, DeployLedgerEntry } from '../deploy-ledger.js';
import type { DeployCheckValue } from '../commands/deploy-check.js';

export const SYNC_PLATFORMS = ['cloudflare-pages', 'github-pages', 'alibaba-oss'] as const;
export type SyncPlatform = (typeof SYNC_PLATFORMS)[number];

export function isSyncPlatform(value: unknown): value is SyncPlatform {
  return typeof value === 'string' && (SYNC_PLATFORMS as readonly string[]).includes(value);
}

export interface CloudflarePagesTarget {
  readonly platform: 'cloudflare-pages';
  readonly accountId: string;
  readonly projectName: string;
  readonly branch: string;
  readonly environment: 'production' | 'preview';
  readonly customDomain?: string;
}

export interface GitHubPagesTarget {
  readonly platform: 'github-pages';
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  readonly publishDir: '/' | '/docs';
  readonly customDomain?: string;
}

export interface AlibabaOssTarget {
  readonly platform: 'alibaba-oss';
  readonly region: string;
  readonly bucket: string;
  readonly prefix?: string;
  readonly customDomain?: string;
}

export type DeploySyncTarget = CloudflarePagesTarget | GitHubPagesTarget | AlibabaOssTarget;

export interface CloudflarePagesCredentials {
  readonly apiToken: string;
}

export interface GitHubPagesCredentials {
  readonly token: string;
}

export interface AlibabaOssCredentials {
  readonly accessKeyId: string;
  readonly accessKeySecret: string;
}

export type DeploySyncCredentials =
  CloudflarePagesCredentials | GitHubPagesCredentials | AlibabaOssCredentials;

export interface DeployTargetsStore {
  readonly schemaVersion: 1;
  readonly targets: Readonly<Partial<Record<SyncPlatform, DeploySyncTarget>>>;
}

export interface DeployBundleFile {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly contentType: string;
  readonly cacheControl: string;
}

export interface DeployBundleSummary {
  readonly layout: 'single-flat' | 'multi-locale';
  readonly locales: readonly string[];
  readonly basePath: string;
  readonly totalFiles: number;
  readonly totalBytes: number;
  readonly maxFileBytes: number;
  readonly maxFilePath: string;
  readonly hasNoJekyll: boolean;
  readonly hasHeaders: boolean;
  readonly hasRootGateway: boolean;
}

export interface DeploySyncNotice {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
}

export interface DeployDiffSummary {
  readonly added: readonly string[];
  readonly updated: readonly string[];
  readonly deleted: readonly string[];
  readonly unchangedCount: number;
}

export interface DeploySyncPlan {
  readonly platform: SyncPlatform;
  readonly bundle: DeployBundleSummary;
  readonly diff: DeployDiffSummary;
  readonly notices: readonly DeploySyncNotice[];
  readonly managedManifestFound: boolean;
  readonly resolvedUrl?: string;
}

export interface DeployPreflightResult {
  readonly ok: boolean;
  readonly platform: SyncPlatform;
  readonly resolvedUrl?: string;
  readonly notices: readonly DeploySyncNotice[];
  readonly bundle: DeployBundleSummary | null;
}

export type DeploySyncPhase =
  'preflight' | 'diff' | 'upload' | 'cleanup' | 'poll' | 'verify' | 'record';

export interface DeploySyncProgress {
  readonly phase: DeploySyncPhase;
  readonly done: number;
  readonly total: number;
  readonly detail?: string;
}

export interface DeploySyncResult {
  readonly ok: boolean;
  readonly platform: SyncPlatform;
  readonly url?: string;
  readonly uploadedCount: number;
  readonly deletedCount: number;
  readonly skippedCount: number;
  readonly remoteDeploymentId?: string;
  readonly commitSha?: string;
  readonly snapshotId?: string;
  readonly snapshotWarning?: string;
  readonly verify?: DeployCheckValue;
  readonly entry?: DeployLedgerEntry;
  readonly ledger?: DeployLedger;
  readonly error?: string;
}

export interface DeployRollbackResult {
  readonly ok: boolean;
  readonly platform: SyncPlatform;
  readonly url?: string;
  readonly uploadedCount: number;
  readonly deletedCount: number;
  readonly remoteDeploymentId?: string;
  readonly commitSha?: string;
  readonly snapshotId?: string;
  readonly verify?: DeployCheckValue;
  readonly entry?: DeployLedgerEntry;
  readonly ledger?: DeployLedger;
  readonly error?: string;
}

export interface DeploySnapshotEntry {
  readonly snapshotId: string;
  readonly platform: SyncPlatform;
  readonly targetKey: string;
  readonly editionTag?: string;
  readonly createdAt: string;
  readonly fileCount: number;
  readonly totalBytes: number;
}

export interface DeploySnapshotsSummary {
  readonly snapshots: readonly DeploySnapshotEntry[];
  readonly totalBytes: number;
}

const KNOWN_SECRET_PATTERN =
  /\b(?:ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|LTAI[A-Za-z0-9]{8,}|AKID[A-Za-z0-9]{8,}|sk-[A-Za-z0-9]{10,})\b/gu;

export function extractCredentialSecrets(credentials: DeploySyncCredentials | undefined): string[] {
  if (credentials === undefined) return [];
  const out: string[] = [];
  if ('apiToken' in credentials && credentials.apiToken.trim().length > 0) {
    out.push(credentials.apiToken.trim());
  }
  if ('token' in credentials && credentials.token.trim().length > 0) {
    out.push(credentials.token.trim());
  }
  if ('accessKeyId' in credentials && credentials.accessKeyId.trim().length > 0) {
    out.push(credentials.accessKeyId.trim());
  }
  if ('accessKeySecret' in credentials && credentials.accessKeySecret.trim().length > 0) {
    out.push(credentials.accessKeySecret.trim());
  }
  return out;
}

export const DEPLOY_DEBUG_ENV = 'PSB_DEPLOY_DEBUG';

export function isDeployDebugEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const raw = env[DEPLOY_DEBUG_ENV]?.trim().toLowerCase();
  return raw === '1' || raw === 'true';
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

export function sanitizeSecretText(text: string, secrets: readonly string[] = []): string {
  let cleaned = text;
  const uniqueSecrets = [
    ...new Set(secrets.map((secret) => secret.trim()).filter((secret) => secret.length > 0)),
  ].sort((a, b) => b.length - a.length);
  if (uniqueSecrets.length > 0) {
    const patterns = uniqueSecrets.map((secret) => {
      const escaped = escapeRegExp(secret);
      return secret.length >= 4 ? escaped : `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`;
    });
    cleaned = cleaned.replaceAll(new RegExp(patterns.join('|'), 'gu'), '[REDACTED]');
  }
  cleaned = cleaned
    .replaceAll(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/giu, 'Bearer [REDACTED]')
    .replaceAll(
      /OSS4-HMAC-SHA256\s+Credential=[^,\s]+/giu,
      'OSS4-HMAC-SHA256 Credential=[REDACTED]',
    )
    .replaceAll(/(OSS4-HMAC-SHA256\b[^\r\n]*?\bSignature=)[A-Fa-f0-9]{16,}/giu, '$1[REDACTED]')
    .replaceAll(/Authorization:\s*[^\r\n]+/giu, 'Authorization: [REDACTED]')
    .replaceAll(/(<OSSAccessKeyId>)[^<]*(<\/OSSAccessKeyId>)/giu, '$1[REDACTED]$2')
    .replaceAll(/(<SignatureProvided>)[^<]*(<\/SignatureProvided>)/giu, '$1[REDACTED]$2')
    .replaceAll(KNOWN_SECRET_PATTERN, '[REDACTED]');
  return cleaned;
}
