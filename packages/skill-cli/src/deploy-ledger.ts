/**
 * 站点本地无密钥「上线档案单」（`.studio/deployments.json`）。
 *
 * 设计铁律：
 * - 只保存公开与非敏感部署元数据（平台、公网 URL、自定义域名、basePath、公开项目名/桶名、版本标签、巡检状态）；
 * - 严禁写入任何账号密码、API Token、SecretKey、Cookie 或带凭证的 URL；
 * - 最多保留最近 10 条历史记录，供用户与 AI 助手快速了解上次发版位置与状态。
 */

import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { writeTextAtomic } from '@psb/project-io';

import { createUlid } from './ulid.js';

export const DEPLOY_LEDGER_RELATIVE_PATH = '.studio/deployments.json';
export const DEPLOY_LEDGER_SCHEMA_VERSION = 1 as const;
export const MAX_DEPLOY_HISTORY = 10;

export const DEPLOY_PLATFORMS = [
  'cloudflare-pages',
  'github-pages',
  'alibaba-oss',
  'tencent-cos',
  'custom-static',
  'self-hosted',
] as const;

export type DeployPlatform = (typeof DEPLOY_PLATFORMS)[number];

export const DEPLOY_VERIFY_STATUSES = ['passed', 'warnings', 'failed', 'unverified'] as const;
export type DeployVerifyStatus = (typeof DEPLOY_VERIFY_STATUSES)[number];

export interface DeployLedgerEntry {
  readonly id: string;
  readonly platform: DeployPlatform;
  readonly url: string;
  readonly customDomain?: string;
  readonly basePath: string;
  readonly projectOrBucket: string;
  readonly editionTag?: string;
  readonly publishedAt: string;
  readonly verifyStatus: DeployVerifyStatus;
  readonly filesCount?: number;
  readonly note?: string;
  readonly remoteDeploymentId?: string;
  readonly commitSha?: string;
  readonly snapshotId?: string;
}

export interface DeployLedger {
  readonly schemaVersion: typeof DEPLOY_LEDGER_SCHEMA_VERSION;
  readonly updatedAt: string | null;
  readonly latest: DeployLedgerEntry | null;
  readonly history: readonly DeployLedgerEntry[];
}

export interface RecordDeployEntryInput {
  readonly platform: DeployPlatform;
  readonly url: string;
  readonly customDomain?: string;
  readonly basePath?: string;
  readonly projectOrBucket: string;
  readonly editionTag?: string;
  readonly verifyStatus?: DeployVerifyStatus;
  readonly filesCount?: number;
  readonly note?: string;
  readonly remoteDeploymentId?: string;
  readonly commitSha?: string;
  readonly snapshotId?: string;
}

export type ReadDeployLedgerResult =
  | {
      readonly ok: true;
      readonly exists: boolean;
      readonly path: string;
      readonly ledger: DeployLedger;
    }
  | {
      readonly ok: false;
      readonly path: string;
      readonly error: string;
    };

export type RecordDeployLedgerResult =
  | {
      readonly ok: true;
      readonly path: string;
      readonly entry: DeployLedgerEntry;
      readonly ledger: DeployLedger;
    }
  | {
      readonly ok: false;
      readonly path: string;
      readonly error: string;
    };

const SECRET_TOKEN_RE =
  /\b(?:ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|LTAI[A-Za-z0-9]{8,}|AKID[A-Za-z0-9]{8,}|sk-[A-Za-z0-9]{10,}|Bearer\s+[A-Za-z0-9._-]{8,})/u;
const SECRET_KV_RE =
  /(?:access[_-]?key[_-]?secret|secret[_-]?key|api[_-]?key|password|token)\s*[:=]/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isDeployPlatform(value: unknown): value is DeployPlatform {
  return typeof value === 'string' && (DEPLOY_PLATFORMS as readonly string[]).includes(value);
}

export function isDeployVerifyStatus(value: unknown): value is DeployVerifyStatus {
  return typeof value === 'string' && (DEPLOY_VERIFY_STATUSES as readonly string[]).includes(value);
}

function containsPotentialSecret(value: string): boolean {
  return SECRET_TOKEN_RE.test(value) || SECRET_KV_RE.test(value);
}

function validateSafeUrl(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'url 不能为空' };
  }
  if (containsPotentialSecret(trimmed)) {
    return { ok: false, error: '安全限制：url 中疑似包含密钥或令牌，拒绝写入上线档案单' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'url 必须是合法的 http 或 https 网址' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'url 仅支持 http:// 或 https:// 协议地址' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: '安全限制：url 不得包含用户名或密码' };
  }
  return { ok: true, value: parsed.toString() };
}

function normalizeBasePath(
  raw: string | undefined,
): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: '' };
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '/') {
    return { ok: true, value: '' };
  }
  if (containsPotentialSecret(trimmed)) {
    return { ok: false, error: '安全限制：basePath 中疑似包含密钥信息' };
  }
  if (trimmed.includes('?') || trimmed.includes('#') || /\s/u.test(trimmed)) {
    return { ok: false, error: 'basePath 不能包含空格、? 或 #' };
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const cleaned = withLeading.replace(/\/+$/u, '');
  return { ok: true, value: cleaned };
}

function validateOptionalText(
  field: string,
  raw: string | undefined,
  maxLength = 240,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, value: undefined };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${field} 长度不能超过 ${maxLength} 个字符` };
  }
  if (containsPotentialSecret(trimmed)) {
    return { ok: false, error: `安全限制：${field} 中疑似包含密钥或令牌，拒绝写入上线档案单` };
  }
  return { ok: true, value: trimmed };
}

export function createEmptyDeployLedger(): DeployLedger {
  return {
    schemaVersion: DEPLOY_LEDGER_SCHEMA_VERSION,
    updatedAt: null,
    latest: null,
    history: [],
  };
}

function parseLedgerEntry(raw: unknown): DeployLedgerEntry | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (
    typeof raw['id'] !== 'string' ||
    raw['id'].trim() === '' ||
    !isDeployPlatform(raw['platform']) ||
    typeof raw['url'] !== 'string' ||
    typeof raw['basePath'] !== 'string' ||
    typeof raw['projectOrBucket'] !== 'string' ||
    typeof raw['publishedAt'] !== 'string' ||
    !isDeployVerifyStatus(raw['verifyStatus'])
  ) {
    return null;
  }
  if (raw['customDomain'] !== undefined && typeof raw['customDomain'] !== 'string') {
    return null;
  }
  if (raw['editionTag'] !== undefined && typeof raw['editionTag'] !== 'string') {
    return null;
  }
  if (raw['note'] !== undefined && typeof raw['note'] !== 'string') {
    return null;
  }
  if (raw['remoteDeploymentId'] !== undefined && typeof raw['remoteDeploymentId'] !== 'string') {
    return null;
  }
  if (raw['commitSha'] !== undefined && typeof raw['commitSha'] !== 'string') {
    return null;
  }
  if (raw['snapshotId'] !== undefined && typeof raw['snapshotId'] !== 'string') {
    return null;
  }
  if (
    raw['filesCount'] !== undefined &&
    (typeof raw['filesCount'] !== 'number' ||
      !Number.isInteger(raw['filesCount']) ||
      raw['filesCount'] < 0)
  ) {
    return null;
  }
  return {
    id: raw['id'],
    platform: raw['platform'],
    url: raw['url'],
    ...(raw['customDomain'] === undefined ? {} : { customDomain: raw['customDomain'] }),
    basePath: raw['basePath'],
    projectOrBucket: raw['projectOrBucket'],
    ...(raw['editionTag'] === undefined ? {} : { editionTag: raw['editionTag'] }),
    publishedAt: raw['publishedAt'],
    verifyStatus: raw['verifyStatus'],
    ...(raw['filesCount'] === undefined ? {} : { filesCount: raw['filesCount'] }),
    ...(raw['note'] === undefined ? {} : { note: raw['note'] }),
    ...(raw['remoteDeploymentId'] === undefined
      ? {}
      : { remoteDeploymentId: raw['remoteDeploymentId'] }),
    ...(raw['commitSha'] === undefined ? {} : { commitSha: raw['commitSha'] }),
    ...(raw['snapshotId'] === undefined ? {} : { snapshotId: raw['snapshotId'] }),
  };
}

function parseDeployLedger(raw: unknown): DeployLedger | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (raw['schemaVersion'] !== DEPLOY_LEDGER_SCHEMA_VERSION) {
    return null;
  }
  if (raw['updatedAt'] !== null && typeof raw['updatedAt'] !== 'string') {
    return null;
  }
  if (!Array.isArray(raw['history'])) {
    return null;
  }
  const history: DeployLedgerEntry[] = [];
  for (const item of raw['history']) {
    const parsed = parseLedgerEntry(item);
    if (parsed === null) {
      return null;
    }
    history.push(parsed);
  }
  let latest: DeployLedgerEntry | null = null;
  if (raw['latest'] !== null) {
    latest = parseLedgerEntry(raw['latest']);
    if (latest === null) {
      return null;
    }
  }
  return {
    schemaVersion: DEPLOY_LEDGER_SCHEMA_VERSION,
    updatedAt: raw['updatedAt'],
    latest,
    history,
  };
}

export async function readDeployLedger(root: string): Promise<ReadDeployLedgerResult> {
  const path = join(root, '.studio', 'deployments.json');
  let rawText: string;
  try {
    rawText = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: true, exists: false, path, ledger: createEmptyDeployLedger() };
    }
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, path, error: `读取上线档案单失败：${detail}` };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return { ok: false, path, error: `${DEPLOY_LEDGER_RELATIVE_PATH} 不是合法的 JSON 格式` };
  }

  const ledger = parseDeployLedger(parsedJson);
  if (ledger === null) {
    return { ok: false, path, error: `${DEPLOY_LEDGER_RELATIVE_PATH} 数据结构不符合版本 1 规范` };
  }
  return { ok: true, exists: true, path, ledger };
}

export interface ValidatedDeployEntryFields {
  readonly platform: DeployPlatform;
  readonly url: string;
  readonly customDomain?: string;
  readonly basePath: string;
  readonly projectOrBucket: string;
  readonly editionTag?: string;
  readonly verifyStatus: DeployVerifyStatus;
  readonly filesCount?: number;
  readonly note?: string;
  readonly remoteDeploymentId?: string;
  readonly commitSha?: string;
  readonly snapshotId?: string;
}

export function validateDeployLedgerEntryInput(
  input: RecordDeployEntryInput,
):
  | { readonly ok: true; readonly value: ValidatedDeployEntryFields }
  | { readonly ok: false; readonly error: string } {
  if (!isDeployPlatform(input.platform)) {
    return {
      ok: false,
      error: `platform 必须是 ${DEPLOY_PLATFORMS.join(' | ')} 之一`,
    };
  }

  const urlCheck = validateSafeUrl(input.url);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }

  const basePathCheck = normalizeBasePath(input.basePath);
  if (!basePathCheck.ok) {
    return { ok: false, error: basePathCheck.error };
  }

  const projectCheck = validateOptionalText('projectOrBucket', input.projectOrBucket, 120);
  if (!projectCheck.ok) {
    return { ok: false, error: projectCheck.error };
  }
  if (projectCheck.value === undefined) {
    return { ok: false, error: 'projectOrBucket 不能为空' };
  }

  const domainCheck = validateOptionalText('customDomain', input.customDomain, 160);
  if (!domainCheck.ok) {
    return { ok: false, error: domainCheck.error };
  }
  if (
    domainCheck.value !== undefined &&
    (domainCheck.value.includes('@') ||
      domainCheck.value.includes('://') ||
      /\s/u.test(domainCheck.value))
  ) {
    return {
      ok: false,
      error: 'customDomain 请只填纯域名（例如 photos.example.com），不要带 http:// 或账号信息',
    };
  }

  const editionCheck = validateOptionalText('editionTag', input.editionTag, 64);
  if (!editionCheck.ok) {
    return { ok: false, error: editionCheck.error };
  }

  const noteCheck = validateOptionalText('note', input.note, 280);
  if (!noteCheck.ok) {
    return { ok: false, error: noteCheck.error };
  }

  const remoteDeploymentIdCheck = validateOptionalText(
    'remoteDeploymentId',
    input.remoteDeploymentId,
    120,
  );
  if (!remoteDeploymentIdCheck.ok) {
    return { ok: false, error: remoteDeploymentIdCheck.error };
  }

  const commitShaCheck = validateOptionalText('commitSha', input.commitSha, 80);
  if (!commitShaCheck.ok) {
    return { ok: false, error: commitShaCheck.error };
  }

  const snapshotIdCheck = validateOptionalText('snapshotId', input.snapshotId, 80);
  if (!snapshotIdCheck.ok) {
    return { ok: false, error: snapshotIdCheck.error };
  }

  const verifyStatus = input.verifyStatus ?? 'unverified';
  if (!isDeployVerifyStatus(verifyStatus)) {
    return {
      ok: false,
      error: `verifyStatus 必须是 ${DEPLOY_VERIFY_STATUSES.join(' | ')} 之一`,
    };
  }

  let filesCount: number | undefined;
  if (input.filesCount !== undefined) {
    if (!Number.isInteger(input.filesCount) || input.filesCount < 0) {
      return { ok: false, error: 'filesCount 必须是非负整数' };
    }
    filesCount = input.filesCount;
  }

  return {
    ok: true,
    value: {
      platform: input.platform,
      url: urlCheck.value,
      ...(domainCheck.value === undefined ? {} : { customDomain: domainCheck.value }),
      basePath: basePathCheck.value,
      projectOrBucket: projectCheck.value,
      ...(editionCheck.value === undefined ? {} : { editionTag: editionCheck.value }),
      verifyStatus,
      ...(filesCount === undefined ? {} : { filesCount }),
      ...(noteCheck.value === undefined ? {} : { note: noteCheck.value }),
      ...(remoteDeploymentIdCheck.value === undefined
        ? {}
        : { remoteDeploymentId: remoteDeploymentIdCheck.value }),
      ...(commitShaCheck.value === undefined ? {} : { commitSha: commitShaCheck.value }),
      ...(snapshotIdCheck.value === undefined ? {} : { snapshotId: snapshotIdCheck.value }),
    },
  };
}

export async function recordDeployLedgerEntry(
  root: string,
  input: RecordDeployEntryInput,
  options?: { readonly now?: () => Date; readonly newId?: () => string },
): Promise<RecordDeployLedgerResult> {
  const ledgerPath = join(root, '.studio', 'deployments.json');

  const validated = validateDeployLedgerEntryInput(input);
  if (!validated.ok) {
    return { ok: false, path: ledgerPath, error: validated.error };
  }

  const existing = await readDeployLedger(root);
  if (!existing.ok) {
    return { ok: false, path: ledgerPath, error: existing.error };
  }

  const nowIso = (options?.now ? options.now() : new Date()).toISOString();
  const id = options?.newId ? options.newId() : createUlid();

  const entry: DeployLedgerEntry = {
    id,
    ...validated.value,
    publishedAt: nowIso,
  };

  const history = [entry, ...existing.ledger.history].slice(0, MAX_DEPLOY_HISTORY);
  const ledger: DeployLedger = {
    schemaVersion: DEPLOY_LEDGER_SCHEMA_VERSION,
    updatedAt: nowIso,
    latest: entry,
    history,
  };

  try {
    await mkdir(dirname(ledgerPath), { recursive: true });
    await writeTextAtomic(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, path: ledgerPath, error: `写入上线档案单失败：${detail}` };
  }

  return { ok: true, path: ledgerPath, entry, ledger };
}
