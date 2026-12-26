/**
 * 自托管远程 MCP 独立 Bearer 令牌管理器（`<root>/.studio/mcp-tokens.json`，Track 2C / ADR-0108）。
 *
 * 安全边界：
 * 1. 令牌格式固定为 `psb_mcp_<32-hex>`，仅在签发当次返回明文，盘面只保存 16B 随机盐与 SHA-256 哈希；
 * 2. 文件原子落盘并强制 `0600` 权限，校验全程使用 `timingSafeEqual`；
 * 3. 严格隔离：仅用于 `POST /api/mcp` 的 `Authorization: Bearer <token>`，绝不接受 `psb_session` Cookie
 *    或桌面 `x-psb-token`，也绝不授予 `/api/save`、`/api/auth/*` 或 `/api/mcp/tokens*` 访问权。
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import {
  mcpTokensFilePath,
  renameWithRetry,
  type McpTokenRecord,
  type McpTokenScope,
  type McpTokenSummary,
  type McpTokensStore,
} from '@psb/project-io';

const TOKEN_PREFIX = 'psb_mcp_';
const TOKEN_HEX_PATTERN = /^psb_mcp_[0-9a-f]{32}$/u;
const SALT_BYTES = 16;
const SECRET_BYTES = 16;
const MAX_LABEL_LENGTH = 80;
const DISPLAY_PREFIX_LENGTH = 12;

export const MAX_ACTIVE_MCP_TOKENS = 20;
export const LAST_USED_THROTTLE_MS = 60_000;
export const DEFAULT_MCP_TOKEN_SCOPE: McpTokenScope = 'read-write';

const writeChainsByRoot = new Map<string, Promise<void>>();

function runSerializedForRoot<T>(root: string, task: () => Promise<T>): Promise<T> {
  const key = resolve(root);
  const previous = writeChainsByRoot.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  writeChainsByRoot.set(key, settled);
  return next.finally(() => {
    if (writeChainsByRoot.get(key) === settled) {
      writeChainsByRoot.delete(key);
    }
  });
}

function hashTokenWithSalt(plaintextToken: string, saltHex: string): string {
  return createHash('sha256')
    .update(Buffer.from(saltHex, 'hex'))
    .update(':')
    .update(plaintextToken, 'utf8')
    .digest('hex');
}

async function writePrivateJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(tmpPath, 0o600).catch(() => undefined);
  try {
    await renameWithRetry(tmpPath, filePath);
    await chmod(filePath, 0o600).catch(() => undefined);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export function isMcpTokenScope(value: unknown): value is McpTokenScope {
  return value === 'read-only' || value === 'read-write';
}

function isTokenRecord(value: unknown): value is McpTokenRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return (
    typeof rec['tokenId'] === 'string' &&
    rec['tokenId'].length > 0 &&
    typeof rec['label'] === 'string' &&
    typeof rec['prefix'] === 'string' &&
    typeof rec['saltHex'] === 'string' &&
    /^[0-9a-f]{32}$/iu.test(rec['saltHex']) &&
    typeof rec['hashHex'] === 'string' &&
    /^[0-9a-f]{64}$/iu.test(rec['hashHex']) &&
    typeof rec['createdAt'] === 'string' &&
    (rec['lastUsedAt'] === undefined || typeof rec['lastUsedAt'] === 'string') &&
    (rec['revokedAt'] === undefined || typeof rec['revokedAt'] === 'string') &&
    (rec['scope'] === undefined || isMcpTokenScope(rec['scope'])) &&
    (rec['expiresAt'] === undefined ||
      (typeof rec['expiresAt'] === 'string' && Number.isFinite(Date.parse(rec['expiresAt']))))
  );
}

export class McpTokenStoreCorruptError extends Error {
  constructor(message = 'MCP token store is unreadable or corrupted') {
    super(message);
    this.name = 'McpTokenStoreCorruptError';
  }
}

type ReadTokensStoreResult =
  | { readonly ok: true; readonly store: McpTokensStore }
  | { readonly ok: false; readonly reason: 'store-corrupt' };

async function readTokensStore(root: string): Promise<ReadTokensStoreResult> {
  const filePath = mcpTokensFilePath(root);
  let rawText: string;
  try {
    rawText = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
      return { ok: true, store: { version: 1, tokens: [] } };
    }
    return { ok: false, reason: 'store-corrupt' };
  }
  try {
    const parsed = JSON.parse(rawText.replace(/^\uFEFF/u, '')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, reason: 'store-corrupt' };
    }
    const rec = parsed as Record<string, unknown>;
    if (rec['version'] !== 1 || !Array.isArray(rec['tokens'])) {
      return { ok: false, reason: 'store-corrupt' };
    }
    const tokens: McpTokenRecord[] = [];
    for (const item of rec['tokens']) {
      if (!isTokenRecord(item)) {
        return { ok: false, reason: 'store-corrupt' };
      }
      tokens.push(item);
    }
    return { ok: true, store: { version: 1, tokens } };
  } catch {
    return { ok: false, reason: 'store-corrupt' };
  }
}

function effectiveScope(record: McpTokenRecord): McpTokenScope {
  return record.scope ?? DEFAULT_MCP_TOKEN_SCOPE;
}

function isTokenExpired(record: McpTokenRecord, nowMs: number): boolean {
  if (record.expiresAt === undefined) {
    return false;
  }
  const expiresMs = Date.parse(record.expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return true;
  }
  return nowMs >= expiresMs;
}

function toSummary(record: McpTokenRecord, nowMs: number): McpTokenSummary {
  const expired = isTokenExpired(record, nowMs);
  return {
    tokenId: record.tokenId,
    label: record.label,
    prefix: record.prefix,
    createdAt: record.createdAt,
    ...(record.lastUsedAt === undefined ? {} : { lastUsedAt: record.lastUsedAt }),
    ...(record.revokedAt === undefined ? {} : { revokedAt: record.revokedAt }),
    scope: effectiveScope(record),
    ...(record.expiresAt === undefined ? {} : { expiresAt: record.expiresAt }),
    ...(expired ? { expired: true } : {}),
    active: record.revokedAt === undefined && !expired,
  };
}

function normalizeLabel(
  raw: unknown,
): { readonly ok: true; readonly label: string } | { readonly ok: false; readonly reason: string } {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'label 必须是字符串' };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'label 不能为空' };
  }
  if (trimmed.length > MAX_LABEL_LENGTH) {
    return { ok: false, reason: `label 长度不能超过 ${String(MAX_LABEL_LENGTH)} 个字符` };
  }
  if (/[\r\n\0]/u.test(trimmed)) {
    return { ok: false, reason: 'label 不能包含换行或控制字符' };
  }
  return { ok: true, label: trimmed };
}

export function extractBearerToken(authHeader: string | string[] | undefined): string | null {
  if (typeof authHeader !== 'string') {
    return null;
  }
  const match = /^Bearer\s+([^\s]+)$/iu.exec(authHeader.trim());
  if (match === null) {
    return null;
  }
  const token = match[1] ?? '';
  return TOKEN_HEX_PATTERN.test(token) ? token : null;
}

export interface McpTokenManagerOptions {
  readonly now: () => Date;
  readonly newId: () => string;
}

export interface IssueTokenOptions {
  readonly scope?: unknown;
  readonly expiresAt?: unknown;
}

export interface IssueTokenResult {
  readonly ok: true;
  readonly token: McpTokenSummary;
  readonly plaintextToken: string;
}

export type IssueTokenOutcome =
  | IssueTokenResult
  | {
      readonly ok: false;
      readonly reason: string;
      readonly code?: 'invalid-input' | 'token-limit' | 'store-corrupt';
      readonly field?: 'label' | 'scope' | 'expiresAt';
    };

export type RevokeTokenOutcome =
  | { readonly ok: true; readonly revoked: true; readonly tokenId: string }
  | { readonly ok: false; readonly reason: 'not-found' | 'invalid-id' | 'store-corrupt' };

export type VerifyTokenOutcome =
  | { readonly ok: true; readonly token: McpTokenSummary }
  | {
      readonly ok: false;
      readonly reason: 'missing' | 'invalid' | 'revoked' | 'expired' | 'store-corrupt';
    };

export class McpTokenManager {
  constructor(private readonly options: McpTokenManagerOptions) {}

  async listTokens(root: string): Promise<readonly McpTokenSummary[]> {
    const read = await readTokensStore(root);
    if (!read.ok) {
      throw new McpTokenStoreCorruptError();
    }
    const store = read.store;
    const nowMs = this.options.now().getTime();
    return [...store.tokens]
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0))
      .map((entry) => toSummary(entry, nowMs));
  }

  async issueToken(
    root: string,
    rawLabel: unknown,
    options: IssueTokenOptions = {},
  ): Promise<IssueTokenOutcome> {
    const checked = normalizeLabel(rawLabel);
    if (!checked.ok) {
      return { ok: false, reason: checked.reason, code: 'invalid-input', field: 'label' };
    }

    let scope: McpTokenScope = DEFAULT_MCP_TOKEN_SCOPE;
    if (options.scope !== undefined) {
      if (!isMcpTokenScope(options.scope)) {
        return {
          ok: false,
          reason: 'scope 必须是 read-only 或 read-write',
          code: 'invalid-input',
          field: 'scope',
        };
      }
      scope = options.scope;
    }

    let expiresAt: string | undefined;
    const nowDate = this.options.now();
    const nowMs = nowDate.getTime();
    if (options.expiresAt !== undefined && options.expiresAt !== null) {
      if (typeof options.expiresAt !== 'string' || options.expiresAt.trim().length === 0) {
        return {
          ok: false,
          reason: 'expiresAt 必须是未来的 ISO 时间字符串',
          code: 'invalid-input',
          field: 'expiresAt',
        };
      }
      const parsedMs = Date.parse(options.expiresAt);
      if (!Number.isFinite(parsedMs) || parsedMs <= nowMs) {
        return {
          ok: false,
          reason: 'expiresAt 必须是未来的 ISO 时间字符串',
          code: 'invalid-input',
          field: 'expiresAt',
        };
      }
      expiresAt = new Date(parsedMs).toISOString();
    }

    return runSerializedForRoot(root, async () => {
      const read = await readTokensStore(root);
      if (!read.ok) {
        return {
          ok: false,
          reason: '令牌存储文件损坏或无法读取，已拒绝写入以防覆盖已有记录',
          code: 'store-corrupt',
        };
      }
      const store = read.store;
      const currentNow = this.options.now();
      const currentNowMs = currentNow.getTime();
      const activeCount = store.tokens.filter(
        (entry) => entry.revokedAt === undefined && !isTokenExpired(entry, currentNowMs),
      ).length;
      if (activeCount >= MAX_ACTIVE_MCP_TOKENS) {
        return {
          ok: false,
          reason: `已达活跃令牌上限（${String(MAX_ACTIVE_MCP_TOKENS)} 个），请先吊销旧令牌`,
          code: 'token-limit',
        };
      }
      if (expiresAt !== undefined && Date.parse(expiresAt) <= currentNowMs) {
        return {
          ok: false,
          reason: 'expiresAt 必须是未来的 ISO 时间字符串',
          code: 'invalid-input',
          field: 'expiresAt',
        };
      }

      const plaintextToken = `${TOKEN_PREFIX}${randomBytes(SECRET_BYTES).toString('hex')}`;
      const saltHex = randomBytes(SALT_BYTES).toString('hex');
      const hashHex = hashTokenWithSalt(plaintextToken, saltHex);
      const createdAt = currentNow.toISOString();
      const record: McpTokenRecord = {
        tokenId: this.options.newId(),
        label: checked.label,
        prefix: plaintextToken.slice(0, DISPLAY_PREFIX_LENGTH),
        saltHex,
        hashHex,
        createdAt,
        scope,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      };
      const nextStore: McpTokensStore = {
        version: 1,
        tokens: [...store.tokens, record],
      };
      await writePrivateJsonAtomic(mcpTokensFilePath(root), nextStore);
      return {
        ok: true,
        token: toSummary(record, currentNowMs),
        plaintextToken,
      };
    });
  }

  async revokeToken(root: string, tokenId: string): Promise<RevokeTokenOutcome> {
    const trimmed = tokenId.trim();
    if (trimmed.length === 0) {
      return { ok: false, reason: 'invalid-id' };
    }

    return runSerializedForRoot(root, async () => {
      const read = await readTokensStore(root);
      if (!read.ok) {
        return { ok: false, reason: 'store-corrupt' };
      }
      const store = read.store;
      const index = store.tokens.findIndex((entry) => entry.tokenId === trimmed);
      if (index < 0) {
        return { ok: false, reason: 'not-found' };
      }
      const existing = store.tokens[index]!;
      if (existing.revokedAt !== undefined) {
        return { ok: true, revoked: true, tokenId: trimmed };
      }
      const updated: McpTokenRecord = {
        ...existing,
        revokedAt: this.options.now().toISOString(),
      };
      const nextTokens = [...store.tokens];
      nextTokens[index] = updated;
      await writePrivateJsonAtomic(mcpTokensFilePath(root), {
        version: 1,
        tokens: nextTokens,
      } satisfies McpTokensStore);
      return { ok: true, revoked: true, tokenId: trimmed };
    });
  }

  async verifyBearerHeader(
    root: string,
    authHeader: string | string[] | undefined,
  ): Promise<VerifyTokenOutcome> {
    if (authHeader === undefined || (typeof authHeader === 'string' && authHeader.trim() === '')) {
      return { ok: false, reason: 'missing' };
    }
    const candidate = extractBearerToken(authHeader);
    if (candidate === null) {
      return { ok: false, reason: 'invalid' };
    }

    const read = await readTokensStore(root);
    if (!read.ok) {
      return { ok: false, reason: 'store-corrupt' };
    }
    const store = read.store;
    const nowDate = this.options.now();
    const nowMs = nowDate.getTime();
    let matchedActive: McpTokenRecord | null = null;
    let matchedRevoked = false;
    let matchedExpired = false;

    for (const entry of store.tokens) {
      const actualHex = hashTokenWithSalt(candidate, entry.saltHex);
      const actualBuf = Buffer.from(actualHex, 'hex');
      const expectedBuf = Buffer.from(entry.hashHex.toLowerCase(), 'hex');
      if (actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf)) {
        if (entry.revokedAt !== undefined) {
          matchedRevoked = true;
          continue;
        }
        if (isTokenExpired(entry, nowMs)) {
          matchedExpired = true;
          continue;
        }
        matchedActive = entry;
      }
    }

    if (matchedActive === null) {
      if (matchedRevoked) {
        return { ok: false, reason: 'revoked' };
      }
      if (matchedExpired) {
        return { ok: false, reason: 'expired' };
      }
      return { ok: false, reason: 'invalid' };
    }

    const lastUsedMs =
      matchedActive.lastUsedAt === undefined ? Number.NaN : Date.parse(matchedActive.lastUsedAt);
    if (Number.isFinite(lastUsedMs) && nowMs - lastUsedMs < LAST_USED_THROTTLE_MS) {
      return { ok: true, token: toSummary(matchedActive, nowMs) };
    }

    const matchedId = matchedActive.tokenId;
    const updatedOutcome = await runSerializedForRoot<VerifyTokenOutcome>(root, async () => {
      const freshRead = await readTokensStore(root);
      if (!freshRead.ok) {
        return { ok: false, reason: 'store-corrupt' };
      }
      const freshStore = freshRead.store;
      const freshNowDate = this.options.now();
      const freshNowMs = freshNowDate.getTime();
      const idx = freshStore.tokens.findIndex((entry) => entry.tokenId === matchedId);
      if (idx < 0) {
        return { ok: false, reason: 'revoked' };
      }
      const current = freshStore.tokens[idx]!;
      if (current.revokedAt !== undefined) {
        return { ok: false, reason: 'revoked' };
      }
      if (isTokenExpired(current, freshNowMs)) {
        return { ok: false, reason: 'expired' };
      }
      const currentLastUsedMs =
        current.lastUsedAt === undefined ? Number.NaN : Date.parse(current.lastUsedAt);
      if (
        Number.isFinite(currentLastUsedMs) &&
        freshNowMs - currentLastUsedMs < LAST_USED_THROTTLE_MS
      ) {
        return { ok: true, token: toSummary(current, freshNowMs) };
      }
      const nextRecord: McpTokenRecord = {
        ...current,
        lastUsedAt: freshNowDate.toISOString(),
      };
      const nextTokens = [...freshStore.tokens];
      nextTokens[idx] = nextRecord;
      await writePrivateJsonAtomic(mcpTokensFilePath(root), {
        version: 1,
        tokens: nextTokens,
      } satisfies McpTokensStore);
      return { ok: true, token: toSummary(nextRecord, freshNowMs) };
    });

    return updatedOutcome;
  }
}
