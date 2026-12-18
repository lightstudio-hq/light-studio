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
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import {
  mcpTokensFilePath,
  type McpTokenRecord,
  type McpTokenSummary,
  type McpTokensStore,
} from '@psb/project-io';

const TOKEN_PREFIX = 'psb_mcp_';
const TOKEN_HEX_PATTERN = /^psb_mcp_[0-9a-f]{32}$/u;
const SALT_BYTES = 16;
const SECRET_BYTES = 16;
const MAX_LABEL_LENGTH = 80;
const DISPLAY_PREFIX_LENGTH = 12;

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
    await rename(tmpPath, filePath);
    await chmod(filePath, 0o600).catch(() => undefined);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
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
    (rec['revokedAt'] === undefined || typeof rec['revokedAt'] === 'string')
  );
}

async function readTokensStore(root: string): Promise<McpTokensStore> {
  const filePath = mcpTokensFilePath(root);
  try {
    const rawText = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(rawText.replace(/^\uFEFF/u, '')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { version: 1, tokens: [] };
    }
    const rec = parsed as Record<string, unknown>;
    if (rec['version'] !== 1 || !Array.isArray(rec['tokens'])) {
      return { version: 1, tokens: [] };
    }
    const tokens = rec['tokens'].filter(isTokenRecord);
    return { version: 1, tokens };
  } catch {
    return { version: 1, tokens: [] };
  }
}

function toSummary(record: McpTokenRecord): McpTokenSummary {
  return {
    tokenId: record.tokenId,
    label: record.label,
    prefix: record.prefix,
    createdAt: record.createdAt,
    ...(record.lastUsedAt === undefined ? {} : { lastUsedAt: record.lastUsedAt }),
    ...(record.revokedAt === undefined ? {} : { revokedAt: record.revokedAt }),
    active: record.revokedAt === undefined,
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

export interface IssueTokenResult {
  readonly ok: true;
  readonly token: McpTokenSummary;
  readonly plaintextToken: string;
}

export type IssueTokenOutcome = IssueTokenResult | { readonly ok: false; readonly reason: string };

export type RevokeTokenOutcome =
  | { readonly ok: true; readonly revoked: true; readonly tokenId: string }
  | { readonly ok: false; readonly reason: 'not-found' | 'invalid-id' };

export type VerifyTokenOutcome =
  | { readonly ok: true; readonly token: McpTokenSummary }
  | { readonly ok: false; readonly reason: 'missing' | 'invalid' | 'revoked' };

export class McpTokenManager {
  constructor(private readonly options: McpTokenManagerOptions) {}

  async listTokens(root: string): Promise<readonly McpTokenSummary[]> {
    const store = await readTokensStore(root);
    return [...store.tokens]
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0))
      .map(toSummary);
  }

  async issueToken(root: string, rawLabel: unknown): Promise<IssueTokenOutcome> {
    const checked = normalizeLabel(rawLabel);
    if (!checked.ok) {
      return checked;
    }

    return runSerializedForRoot(root, async () => {
      const store = await readTokensStore(root);
      const plaintextToken = `${TOKEN_PREFIX}${randomBytes(SECRET_BYTES).toString('hex')}`;
      const saltHex = randomBytes(SALT_BYTES).toString('hex');
      const hashHex = hashTokenWithSalt(plaintextToken, saltHex);
      const createdAt = this.options.now().toISOString();
      const record: McpTokenRecord = {
        tokenId: this.options.newId(),
        label: checked.label,
        prefix: plaintextToken.slice(0, DISPLAY_PREFIX_LENGTH),
        saltHex,
        hashHex,
        createdAt,
      };
      const nextStore: McpTokensStore = {
        version: 1,
        tokens: [...store.tokens, record],
      };
      await writePrivateJsonAtomic(mcpTokensFilePath(root), nextStore);
      return {
        ok: true,
        token: toSummary(record),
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
      const store = await readTokensStore(root);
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

    const store = await readTokensStore(root);
    let matchedRecord: McpTokenRecord | null = null;
    for (const entry of store.tokens) {
      const actualHex = hashTokenWithSalt(candidate, entry.saltHex);
      const actualBuf = Buffer.from(actualHex, 'hex');
      const expectedBuf = Buffer.from(entry.hashHex.toLowerCase(), 'hex');
      if (actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf)) {
        matchedRecord = entry;
      }
    }

    if (matchedRecord === null) {
      return { ok: false, reason: 'invalid' };
    }
    if (matchedRecord.revokedAt !== undefined) {
      return { ok: false, reason: 'revoked' };
    }

    const matchedId = matchedRecord.tokenId;
    const usedAt = this.options.now().toISOString();
    const updatedSummary = await runSerializedForRoot(root, async () => {
      const freshStore = await readTokensStore(root);
      const idx = freshStore.tokens.findIndex((entry) => entry.tokenId === matchedId);
      if (idx < 0) {
        return null;
      }
      const current = freshStore.tokens[idx]!;
      if (current.revokedAt !== undefined) {
        return null;
      }
      const nextRecord: McpTokenRecord = {
        ...current,
        lastUsedAt: usedAt,
      };
      const nextTokens = [...freshStore.tokens];
      nextTokens[idx] = nextRecord;
      await writePrivateJsonAtomic(mcpTokensFilePath(root), {
        version: 1,
        tokens: nextTokens,
      } satisfies McpTokensStore);
      return toSummary(nextRecord);
    });

    if (updatedSummary === null) {
      return { ok: false, reason: 'revoked' };
    }
    return { ok: true, token: updatedSummary };
  }
}
