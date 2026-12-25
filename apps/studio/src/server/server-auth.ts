/**
 * 自托管单站长认证、首次网页引导、签名会话 Cookie 与防暴力限流（ADR-0097 / D-292）。
 *
 * 凭证持久化：`<project>/.studio/auth.json`（权限 `0600`，Node 原生 `scryptSync` + 16B 随机盐 + `timingSafeEqual`）
 * 会话状态：`<project>/.studio/sessions.json`（权限 `0600`，支撑重启保留与登出/改密立即吊销）
 */

import { createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { join } from 'node:path';

import { isLoopbackOrigin, normalizeOrigin } from './auth.js';
import type {
  AuthSessionView,
  AuthStatusPayload,
  StudioEnvelope,
  StudioRuntimeMode,
  TransportFailure,
} from './types.js';

export const AUTH_FILE_NAME = 'auth.json';
export const SESSIONS_FILE_NAME = 'sessions.json';
export const SESSION_COOKIE_NAME = 'psb_session';

export const SCRYPT_PARAMS = {
  N: 16384,
  r: 8,
  p: 1,
} as const;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const SALT_BYTES = 16;
const SECRET_BYTES = 32;

const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const IP_MAX_FAILURES = 5;
const GLOBAL_MAX_FAILURES = 15;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const MAX_IP_BUCKETS = 4096;
const DEFAULT_FAIL_DELAYS_MS: readonly number[] = [300, 800, 1500];
const MAX_PASSWORD_LENGTH = 1024;

export interface AuthCredentialRecord {
  readonly version: 1;
  readonly algorithm: 'scrypt';
  readonly params: {
    readonly N: number;
    readonly r: number;
    readonly p: number;
  };
  readonly saltHex: string;
  readonly hashHex: string;
  readonly updatedAt: string;
  readonly sessionSecretHex: string;
}

export interface PersistedSessionEntry extends AuthSessionView {
  readonly revoked?: boolean;
}

export interface SessionsFileRecord {
  readonly version: 1;
  readonly sessions: readonly PersistedSessionEntry[];
}

export interface ServerAuthOptions {
  readonly root: string;
  readonly now: () => Date;
  readonly adminOrigin?: string;
  readonly setupCode?: string;
  readonly initPasswordHash?: string;
  readonly sessionTtlMs?: number;
  readonly authFailDelaysMs?: readonly number[];
  readonly onSessionsRevoked?: (
    event:
      | { readonly kind: 'single'; readonly sid: string }
      | { readonly kind: 'all'; readonly exceptSid?: string },
  ) => void;
}

export interface AuthActionResponse {
  readonly status: number;
  readonly envelope: StudioEnvelope;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
}

interface FailureBucket {
  failures: number;
  lockedUntil: number;
  lastFailureAt?: number;
}

interface FileStamp {
  readonly ino: number;
  readonly mtimeMs: number;
  readonly size: number;
}

export function deriveScryptHashHex(
  password: string,
  saltHex: string,
  params: { readonly N: number; readonly r: number; readonly p: number },
  keylen = SCRYPT_KEYLEN,
): string {
  const derived = scryptSync(password, Buffer.from(saltHex, 'hex'), keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: SCRYPT_MAXMEM,
  });
  return derived.toString('hex');
}

export function buildCredentialRecord(
  password: string,
  updatedAt: string,
  params: { readonly N: number; readonly r: number; readonly p: number } = SCRYPT_PARAMS,
): AuthCredentialRecord {
  const saltHex = randomBytes(SALT_BYTES).toString('hex');
  const hashHex = deriveScryptHashHex(password, saltHex, params);
  const sessionSecretHex = randomBytes(SECRET_BYTES).toString('hex');
  return {
    version: 1,
    algorithm: 'scrypt',
    params: { N: params.N, r: params.r, p: params.p },
    saltHex,
    hashHex,
    updatedAt,
    sessionSecretHex,
  };
}

/**
 * 解析 `PSB_INIT_PASSWORD_HASH`（格式：`scrypt$N$r$p$saltHex$hashHex`）。
 */
export function parseInitPasswordHash(raw: string, updatedAt: string): AuthCredentialRecord | null {
  const parts = raw.trim().split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return null;
  }
  const nVal = Number(parts[1]);
  const rVal = Number(parts[2]);
  const pVal = Number(parts[3]);
  const saltHex = parts[4] ?? '';
  const hashHex = parts[5] ?? '';
  if (
    !Number.isInteger(nVal) ||
    nVal < 1024 ||
    (nVal & (nVal - 1)) !== 0 ||
    !Number.isInteger(rVal) ||
    rVal < 1 ||
    !Number.isInteger(pVal) ||
    pVal < 1 ||
    !/^[0-9a-f]{32,}$/iu.test(saltHex) ||
    saltHex.length % 2 !== 0 ||
    !/^[0-9a-f]{64,}$/iu.test(hashHex) ||
    hashHex.length % 2 !== 0
  ) {
    return null;
  }
  return {
    version: 1,
    algorithm: 'scrypt',
    params: { N: nVal, r: rVal, p: pVal },
    saltHex: saltHex.toLowerCase(),
    hashHex: hashHex.toLowerCase(),
    updatedAt,
    sessionSecretHex: randomBytes(SECRET_BYTES).toString('hex'),
  };
}

export function deriveScryptHashHexAsync(
  password: string,
  saltHex: string,
  params: { readonly N: number; readonly r: number; readonly p: number },
  keylen = SCRYPT_KEYLEN,
): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      Buffer.from(saltHex, 'hex'),
      keylen,
      {
        N: params.N,
        r: params.r,
        p: params.p,
        maxmem: SCRYPT_MAXMEM,
      },
      (err, derived) => {
        if (err !== null) {
          reject(err);
          return;
        }
        resolve(derived.toString('hex'));
      },
    );
  });
}

export async function buildCredentialRecordAsync(
  password: string,
  updatedAt: string,
  params: { readonly N: number; readonly r: number; readonly p: number } = SCRYPT_PARAMS,
): Promise<AuthCredentialRecord> {
  const saltHex = randomBytes(SALT_BYTES).toString('hex');
  const hashHex = await deriveScryptHashHexAsync(password, saltHex, params);
  const sessionSecretHex = randomBytes(SECRET_BYTES).toString('hex');
  return {
    version: 1,
    algorithm: 'scrypt',
    params: { N: params.N, r: params.r, p: params.p },
    saltHex,
    hashHex,
    updatedAt,
    sessionSecretHex,
  };
}

export async function verifyScryptPasswordAsync(
  password: string,
  record: AuthCredentialRecord,
): Promise<boolean> {
  const expected = Buffer.from(record.hashHex, 'hex');
  if (expected.length === 0) {
    return false;
  }
  const actualHex = await deriveScryptHashHexAsync(
    password,
    record.saltHex,
    record.params,
    expected.length,
  );
  const actual = Buffer.from(actualHex, 'hex');
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

export function verifyScryptPassword(password: string, record: AuthCredentialRecord): boolean {
  const expected = Buffer.from(record.hashHex, 'hex');
  if (expected.length === 0) {
    return false;
  }
  const actualHex = deriveScryptHashHex(password, record.saltHex, record.params, expected.length);
  const actual = Buffer.from(actualHex, 'hex');
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function signPayload(payloadB64: string, secretHex: string): string {
  return createHmac('sha256', Buffer.from(secretHex, 'hex')).update(payloadB64).digest('hex');
}

export function signSessionCookieValue(session: AuthSessionView, secretHex: string): string {
  const payloadB64 = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  const sigHex = signPayload(payloadB64, secretHex);
  return `${payloadB64}.${sigHex}`;
}

function parseCookies(cookieHeader: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (typeof cookieHeader !== 'string' || cookieHeader.length === 0) {
    return map;
  }
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name.length > 0 && !map.has(name)) {
      map.set(name, value);
    }
  }
  return map;
}

function isLoopbackIp(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  return (
    trimmed === '127.0.0.1' ||
    trimmed === '::1' ||
    trimmed === '::ffff:127.0.0.1' ||
    trimmed === 'localhost'
  );
}

function isLoopbackHost(rawHost: string): boolean {
  const trimmed = rawHost.trim().toLowerCase();
  if (trimmed.length === 0) {
    return false;
  }
  return isLoopbackOrigin(`http://${trimmed}`);
}

function parseIpv4Octets(ip: string): readonly [number, number, number, number] | null {
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = normalized.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return null;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    octets.push(value);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function isPrivateOrBridgeIp(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.startsWith('fc') || trimmed.startsWith('fd') || trimmed.startsWith('fe80:')) {
    return true;
  }
  const octets = parseIpv4Octets(trimmed);
  if (octets === null) return false;
  const [a, b] = octets;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isTrustedProxyPeer(rawRemoteAddr: string, configuredRaw?: string): boolean {
  const remote = rawRemoteAddr.trim().toLowerCase();
  if (remote.length === 0) return false;
  const spec = (configuredRaw ?? process.env['PSB_TRUSTED_PROXIES'] ?? '').trim();
  if (spec.length === 0) {
    return isLoopbackIp(remote);
  }
  const normalizedRemote = remote.startsWith('::ffff:') ? remote.slice(7) : remote;
  for (const entry of spec.split(',')) {
    const token = entry.trim().toLowerCase();
    if (token.length === 0) continue;
    if (token === 'loopback') {
      if (isLoopbackIp(remote)) return true;
      continue;
    }
    if (token === 'private' || token === 'docker-bridge') {
      if (isPrivateOrBridgeIp(remote)) return true;
      continue;
    }
    const normalizedToken = token.startsWith('::ffff:') ? token.slice(7) : token;
    if (remote === token || normalizedRemote === normalizedToken) {
      return true;
    }
  }
  return false;
}

export function expandIpv6Hextets(raw: string): number[] | null {
  let text = raw.trim().toLowerCase();
  if (text.startsWith('[') && text.endsWith(']')) {
    text = text.slice(1, -1);
  }
  const zoneIdx = text.indexOf('%');
  if (zoneIdx >= 0) {
    text = text.slice(0, zoneIdx);
  }
  if (isIP(text) !== 6) {
    return null;
  }

  let tailGroups: number[] = [];
  const lastColon = text.lastIndexOf(':');
  if (lastColon >= 0) {
    const tail = text.slice(lastColon + 1);
    if (tail.includes('.')) {
      if (isIP(tail) !== 4) {
        return null;
      }
      const octets = tail.split('.').map((part) => Number.parseInt(part, 10));
      tailGroups = [(octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!];
      text = text.slice(0, lastColon);
      if (text.endsWith(':')) {
        text += ':';
      }
    }
  }

  const halves = text.split('::');
  if (halves.length > 2) {
    return null;
  }
  const parsePart = (part: string): number[] | null => {
    if (part === '') return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/u.test(token)) {
        return null;
      }
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parsePart(halves[0]!);
    if (groups === null || groups.length + tailGroups.length !== 8) {
      return null;
    }
    return [...groups, ...tailGroups];
  }

  const left = parsePart(halves[0]!);
  const right = parsePart(halves[1]!);
  if (left === null || right === null) {
    return null;
  }
  const missing = 8 - left.length - right.length - tailGroups.length;
  if (missing < 0) {
    return null;
  }
  return [...left, ...new Array<number>(missing).fill(0), ...right, ...tailGroups];
}

function formatCanonicalIpv6(groups: readonly number[]): string {
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < groups.length; i += 1) {
    if (groups[i] === 0) {
      if (curStart < 0) {
        curStart = i;
        curLen = 1;
      } else {
        curLen += 1;
      }
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(':');
  }
  const left = groups
    .slice(0, bestStart)
    .map((g) => g.toString(16))
    .join(':');
  const right = groups
    .slice(bestStart + bestLen)
    .map((g) => g.toString(16))
    .join(':');
  return `${left}::${right}`;
}

export function normalizeClientIp(raw: string): string {
  let candidate = raw.trim();
  if (candidate.startsWith('[') && candidate.endsWith(']')) {
    candidate = candidate.slice(1, -1).trim();
  }
  if (candidate.includes(':')) {
    const zoneIdx = candidate.indexOf('%');
    if (zoneIdx >= 0) {
      candidate = candidate.slice(0, zoneIdx);
    }
  }
  candidate = candidate.toLowerCase();
  if (candidate === '') {
    return 'unknown';
  }
  if (isIP(candidate) === 4) {
    return candidate;
  }
  if (isIP(candidate) === 6) {
    const groups = expandIpv6Hextets(candidate);
    if (groups === null) {
      return candidate;
    }
    if (
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0xffff
    ) {
      const g6 = groups[6]!;
      const g7 = groups[7]!;
      return `${String(g6 >> 8)}.${String(g6 & 0xff)}.${String(g7 >> 8)}.${String(g7 & 0xff)}`;
    }
    return formatCanonicalIpv6(groups);
  }
  return candidate;
}

/**
 * 默认仅信任直接环回反代的单一 `X-Real-IP`；容器桥接反代场景可通过 `PSB_TRUSTED_PROXIES`
 * （如 `loopback,private` 或具体 IP）显式放行（严禁盲信可伪造多段的 `X-Forwarded-For`）。
 */
export function extractTrustedClientIp(req: IncomingMessage, trustedProxiesEnv?: string): string {
  const remoteAddr = req.socket?.remoteAddress;
  if (remoteAddr !== undefined && isTrustedProxyPeer(remoteAddr, trustedProxiesEnv)) {
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string') {
      const trimmed = realIp.trim();
      if (trimmed.length > 0) {
        return normalizeClientIp(trimmed);
      }
    }
  }
  return remoteAddr !== undefined ? normalizeClientIp(remoteAddr) : 'unknown';
}

function headerFirstToken(value: string | string[] | undefined): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const first = value.split(',')[0]?.trim();
  return first !== undefined && first.length > 0 ? first : undefined;
}

async function writePrivateJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = join(filePath, '..');
  await mkdir(dir, { recursive: true });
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

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isAuthCredentialRecord(value: unknown): value is AuthCredentialRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  const params = rec['params'];
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    return false;
  }
  const p = params as Record<string, unknown>;
  return (
    rec['version'] === 1 &&
    rec['algorithm'] === 'scrypt' &&
    typeof p['N'] === 'number' &&
    typeof p['r'] === 'number' &&
    typeof p['p'] === 'number' &&
    typeof rec['saltHex'] === 'string' &&
    typeof rec['hashHex'] === 'string' &&
    typeof rec['updatedAt'] === 'string' &&
    typeof rec['sessionSecretHex'] === 'string'
  );
}

function isSessionsFileRecord(value: unknown): value is SessionsFileRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  if (rec['version'] !== 1 || !Array.isArray(rec['sessions'])) {
    return false;
  }
  return rec['sessions'].every((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return false;
    }
    const item = entry as Record<string, unknown>;
    return (
      typeof item['sid'] === 'string' &&
      typeof item['iat'] === 'number' &&
      typeof item['exp'] === 'number'
    );
  });
}

export class ServerAuthManager {
  private readonly studioDir: string;
  private readonly authFilePath: string;
  private readonly sessionsFilePath: string;
  private readonly normalizedAdminOrigin: string | null;
  private readonly sessionTtlMs: number;
  private readonly failDelaysMs: readonly number[];
  private readonly ipBuckets = new Map<string, FailureBucket>();
  private readonly globalBucket: FailureBucket = { failures: 0, lockedUntil: 0 };

  private cachedAuthStamp: FileStamp | null = null;
  private cachedAuth: AuthCredentialRecord | null = null;
  private cachedSessionsStamp: FileStamp | null = null;
  private cachedSessions: SessionsFileRecord = { version: 1, sessions: [] };
  private setupChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: ServerAuthOptions) {
    this.studioDir = join(options.root, '.studio');
    this.authFilePath = join(this.studioDir, AUTH_FILE_NAME);
    this.sessionsFilePath = join(this.studioDir, SESSIONS_FILE_NAME);
    this.normalizedAdminOrigin =
      options.adminOrigin !== undefined ? normalizeOrigin(options.adminOrigin) : null;
    if (options.adminOrigin !== undefined && this.normalizedAdminOrigin === null) {
      throw new Error(`无效的 adminOrigin：${options.adminOrigin}`);
    }
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.failDelaysMs = options.authFailDelaysMs ?? DEFAULT_FAIL_DELAYS_MS;
  }

  get expectedOrigin(): string | null {
    return this.normalizedAdminOrigin;
  }

  get setupCodeRequired(): boolean {
    return typeof this.options.setupCode === 'string' && this.options.setupCode.length > 0;
  }

  async initialize(): Promise<void> {
    const existing = await this.readAuthRecord();
    if (existing !== null) {
      return;
    }
    const rawInitHash = this.options.initPasswordHash;
    if (rawInitHash !== undefined && rawInitHash.trim().length > 0) {
      const parsed = parseInitPasswordHash(rawInitHash, this.options.now().toISOString());
      if (parsed === null) {
        throw new Error('无效的 PSB_INIT_PASSWORD_HASH 格式（应为 scrypt$N$r$p$saltHex$hashHex）');
      }
      await writePrivateJsonAtomic(this.authFilePath, parsed);
      await this.readAuthRecord();
    }
  }

  async isInitialized(): Promise<boolean> {
    return (await this.readAuthRecord()) !== null;
  }

  /** 校验来路：仅允许 `same-origin`/`none`（或无头非浏览器省略）与白名单 `Origin`。 */
  checkOriginForServer(headers: IncomingHttpHeaders): TransportFailure | null {
    const secFetchSite = headers['sec-fetch-site'];
    if (secFetchSite !== undefined && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return {
        status: 403,
        body: {
          ok: false,
          errorKind: 'precondition',
          reason: 'origin',
          precondition: { reason: 'origin' },
        },
      };
    }
    const origin = headers['origin'];
    if (typeof origin === 'string') {
      const normalized = normalizeOrigin(origin);
      const allowed =
        this.normalizedAdminOrigin !== null
          ? normalized !== null && normalized === this.normalizedAdminOrigin
          : isLoopbackOrigin(origin);
      if (!allowed) {
        return {
          status: 403,
          body: {
            ok: false,
            errorKind: 'precondition',
            reason: 'origin',
            precondition: { reason: 'origin' },
          },
        };
      }
    }
    return null;
  }

  /**
   * `server-session` 请求总门卫（在路由分发前运行）。
   * 豁免白名单仅：`GET /api/health`、`GET /api/auth/status`、`POST /api/auth/setup`、
   * `POST /api/auth/login`，以及改用独立 Bearer 令牌鉴权的 `POST /api/mcp` 与携带
   * `Mcp-Session-Id` 的 `DELETE /api/mcp`（绝不含 `GET /api/mcp`、无会话头的
   * `DELETE /api/mcp` 或 `/api/mcp/tokens*`）。豁免路径仍必须通过 `checkOriginForServer` 同源防跨站拦截。
   */
  async checkRequestAuth(
    req: IncomingMessage,
    pathname: string,
    method: string,
  ): Promise<TransportFailure | null> {
    const rawMcpSessionId = req.headers['mcp-session-id'];
    const hasMcpSessionId =
      typeof rawMcpSessionId === 'string' && rawMcpSessionId.trim().length > 0;
    const isExempt =
      (method === 'GET' && (pathname === '/api/health' || pathname === '/api/auth/status')) ||
      (method === 'POST' &&
        (pathname === '/api/auth/setup' ||
          pathname === '/api/auth/login' ||
          pathname === '/api/mcp')) ||
      (method === 'DELETE' && pathname === '/api/mcp' && hasMcpSessionId);

    if (isExempt) {
      return this.checkOriginForServer(req.headers);
    }

    const session = await this.authenticateRequest(req);
    if (session === null) {
      return {
        status: 401,
        body: {
          ok: false,
          errorKind: 'precondition',
          reason: 'session',
          precondition: { reason: 'session' },
        },
      };
    }

    const originFailure = this.checkOriginForServer(req.headers);
    if (originFailure !== null) {
      return originFailure;
    }

    return null;
  }

  async authenticateRequest(req: IncomingMessage): Promise<AuthSessionView | null> {
    const authRecord = await this.readAuthRecord();
    if (authRecord === null) {
      return null;
    }
    const cookies = parseCookies(req.headers['cookie']);
    const rawCookie = cookies.get(SESSION_COOKIE_NAME);
    if (rawCookie === undefined) {
      return null;
    }
    const dot = rawCookie.indexOf('.');
    if (dot <= 0 || dot !== rawCookie.lastIndexOf('.')) {
      return null;
    }
    const payloadB64 = rawCookie.slice(0, dot);
    const sigHex = rawCookie.slice(dot + 1);
    if (!/^[0-9a-f]{64}$/iu.test(sigHex)) {
      return null;
    }
    const expectedSig = signPayload(payloadB64, authRecord.sessionSecretHex);
    if (
      !timingSafeEqual(Buffer.from(sigHex.toLowerCase(), 'hex'), Buffer.from(expectedSig, 'hex'))
    ) {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const view = parsed as Record<string, unknown>;
    const sid = view['sid'];
    const iat = view['iat'];
    const exp = view['exp'];
    if (
      typeof sid !== 'string' ||
      sid.length === 0 ||
      typeof iat !== 'number' ||
      typeof exp !== 'number'
    ) {
      return null;
    }
    const nowSec = Math.floor(this.options.now().getTime() / 1000);
    if (exp <= nowSec) {
      return null;
    }
    const sessionsRecord = await this.readSessionsRecord();
    const matched = sessionsRecord.sessions.find((entry) => entry.sid === sid);
    if (matched === undefined || matched.revoked === true || matched.exp <= nowSec) {
      return null;
    }
    return { sid, iat, exp };
  }

  async getStatus(
    req: IncomingMessage,
    runtimeMode: StudioRuntimeMode,
    projectInitialized?: boolean,
  ): Promise<AuthStatusPayload> {
    const initialized = (await this.readAuthRecord()) !== null;
    const session = initialized ? await this.authenticateRequest(req) : null;
    const ip = extractTrustedClientIp(req);
    const lockRetryAfterSec = this.currentLockRetryAfterSec(
      ip,
      this.options.now().getTime(),
      session === null,
    );
    return {
      runtimeMode,
      authMode: 'server-session',
      initialized,
      ...(projectInitialized === undefined ? {} : { projectInitialized }),
      authenticated: session !== null,
      setupCodeRequired: !initialized && this.setupCodeRequired,
      ...(lockRetryAfterSec !== undefined ? { lockRetryAfterSec } : {}),
    };
  }

  async setup(
    req: IncomingMessage,
    body: unknown,
    hooks?: {
      readonly beforeCommit?: (
        siteInit: unknown,
        writeAuth: () => Promise<void>,
      ) => Promise<AuthActionResponse | null>;
    },
  ): Promise<AuthActionResponse> {
    const outcome = await this.runSetupSerialized(
      async (): Promise<{
        readonly response: AuthActionResponse;
        readonly delayMs?: number;
      }> => {
        if (typeof body !== 'object' || body === null || Array.isArray(body)) {
          return {
            response: {
              status: 200,
              envelope: {
                ok: false,
                errorKind: 'usage',
                usage: {
                  arg: 'body',
                  expected: '{ password, setupCode?, siteInit? }',
                  received: typeof body,
                },
              },
            },
          };
        }
        const recordBody = body as Record<string, unknown>;
        const password = recordBody['password'];
        const setupCode = recordBody['setupCode'];
        const siteInit = recordBody['siteInit'];
        if (
          typeof password !== 'string' ||
          password.length === 0 ||
          password.length > MAX_PASSWORD_LENGTH
        ) {
          return {
            response: {
              status: 200,
              envelope: {
                ok: false,
                errorKind: 'usage',
                usage: {
                  arg: 'password',
                  expected: `1-${MAX_PASSWORD_LENGTH} 字符的非空口令`,
                  received: typeof password,
                },
              },
            },
          };
        }
        if (setupCode !== undefined && typeof setupCode !== 'string') {
          return {
            response: {
              status: 200,
              envelope: {
                ok: false,
                errorKind: 'usage',
                usage: { arg: 'setupCode', expected: 'string', received: typeof setupCode },
              },
            },
          };
        }
        if ((await this.readAuthRecord()) !== null) {
          return {
            response: {
              status: 403,
              envelope: {
                ok: false,
                errorKind: 'precondition',
                precondition: { reason: 'auth-already-initialized' },
              },
            },
          };
        }
        const ip = extractTrustedClientIp(req);
        const nowMs = this.options.now().getTime();
        if (this.setupCodeRequired) {
          const activeLockSec = this.currentLockRetryAfterSec(ip, nowMs);
          if (activeLockSec !== undefined) {
            return { response: this.lockedResponse(activeLockSec) };
          }
          const expectedCode = this.options.setupCode ?? '';
          if (typeof setupCode !== 'string' || !timingSafeStringEqual(setupCode, expectedCode)) {
            const { retryAfterSec, delayMs } = this.recordFailureAndGetDelay(ip, nowMs);
            if (retryAfterSec !== undefined) {
              return { response: this.lockedResponse(retryAfterSec), delayMs };
            }
            return {
              response: {
                status: 403,
                envelope: {
                  ok: false,
                  errorKind: 'precondition',
                  precondition: { reason: 'invalid-setup-code' },
                },
              },
              delayMs,
            };
          }
        }

        const cookieSecurity = this.resolveCookieSecurity(req);
        if (!cookieSecurity.ok) {
          return { response: this.httpsRequiredResponse() };
        }

        const nowDate = this.options.now();
        const credential = await buildCredentialRecordAsync(password, nowDate.toISOString());
        let authWritten = false;
        const writeAuth = async (): Promise<void> => {
          await writePrivateJsonAtomic(this.authFilePath, credential);
          await this.readAuthRecord();
          authWritten = true;
        };

        if (siteInit !== undefined && hooks?.beforeCommit !== undefined) {
          const preFailure = await hooks.beforeCommit(siteInit, writeAuth);
          if (preFailure !== null) {
            if (authWritten) {
              await rm(this.authFilePath, { force: true }).catch(() => undefined);
              this.cachedAuth = null;
              this.cachedAuthStamp = null;
            }
            return { response: preFailure };
          }
        }

        if (!authWritten) {
          await writeAuth();
        }
        this.resetFailureBuckets(ip);

        const cookieHeader = await this.issueSessionCookie(
          credential,
          nowDate.getTime(),
          cookieSecurity.secure,
        );
        return {
          response: {
            status: 200,
            envelope: { ok: true, value: { authenticated: true } },
            headers: { 'set-cookie': cookieHeader },
          },
        };
      },
    );
    // 退避等待移出串行队列，避免恶意错码把正常请求阻塞在队列里。
    if (outcome.delayMs !== undefined && outcome.delayMs > 0) {
      await sleepMs(outcome.delayMs);
    }
    return outcome.response;
  }

  async login(req: IncomingMessage, body: unknown): Promise<AuthActionResponse> {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return {
        status: 200,
        envelope: {
          ok: false,
          errorKind: 'usage',
          usage: { arg: 'body', expected: '{ password }', received: typeof body },
        },
      };
    }
    const password = (body as Record<string, unknown>)['password'];
    if (
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      return {
        status: 200,
        envelope: {
          ok: false,
          errorKind: 'usage',
          usage: {
            arg: 'password',
            expected: `1-${MAX_PASSWORD_LENGTH} 字符的非空口令`,
            received: typeof password,
          },
        },
      };
    }

    const ip = extractTrustedClientIp(req);
    const nowMs = this.options.now().getTime();
    const activeLockSec = this.currentLockRetryAfterSec(ip, nowMs);
    if (activeLockSec !== undefined) {
      return this.lockedResponse(activeLockSec);
    }

    const credential = await this.readAuthRecord();
    if (credential === null) {
      return {
        status: 403,
        envelope: {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'auth-not-initialized' },
        },
      };
    }

    const cookieSecurity = this.resolveCookieSecurity(req);
    if (!cookieSecurity.ok) {
      return this.httpsRequiredResponse();
    }

    if (!(await verifyScryptPasswordAsync(password, credential))) {
      const retryAfterSec = await this.recordFailureAndBackoff(ip, nowMs);
      if (retryAfterSec !== undefined) {
        return this.lockedResponse(retryAfterSec);
      }
      return {
        status: 401,
        envelope: {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'invalid-credentials' },
        },
      };
    }

    this.resetFailureBuckets(ip);
    const cookieHeader = await this.runSetupSerialized(() =>
      this.issueSessionCookie(credential, nowMs, cookieSecurity.secure),
    );
    return {
      status: 200,
      envelope: { ok: true, value: { authenticated: true } },
      headers: { 'set-cookie': cookieHeader },
    };
  }

  async logout(req: IncomingMessage): Promise<AuthActionResponse> {
    return this.runSetupSerialized(async () => {
      const session = await this.authenticateRequest(req);
      if (session !== null) {
        const current = await this.readSessionsRecord();
        const nowSec = Math.floor(this.options.now().getTime() / 1000);
        const nextSessions = current.sessions
          .filter((entry) => entry.exp > nowSec)
          .map((entry) => (entry.sid === session.sid ? { ...entry, revoked: true } : entry));
        await writePrivateJsonAtomic(this.sessionsFilePath, {
          version: 1,
          sessions: nextSessions,
        } satisfies SessionsFileRecord);
        await this.readSessionsRecord();
        this.options.onSessionsRevoked?.({ kind: 'single', sid: session.sid });
      }
      const remoteAddr = req.socket?.remoteAddress;
      const trustedProxy = remoteAddr !== undefined && isTrustedProxyPeer(remoteAddr);
      const secureFlag = trustedProxy
        ? headerFirstToken(req.headers['x-forwarded-proto'])?.toLowerCase() === 'https'
        : Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
      const clearCookie = `${SESSION_COOKIE_NAME}=; Path=/api; HttpOnly; SameSite=Lax${
        secureFlag ? '; Secure' : ''
      }; Max-Age=0`;
      return {
        status: 200,
        envelope: { ok: true, value: { authenticated: false } },
        headers: { 'set-cookie': clearCookie },
      };
    });
  }

  async changePassword(req: IncomingMessage, body: unknown): Promise<AuthActionResponse> {
    const outcome = await this.runSetupSerialized(
      async (): Promise<{
        readonly response: AuthActionResponse;
        readonly delayMs?: number;
      }> => {
        const session = await this.authenticateRequest(req);
        if (session === null) {
          return {
            response: {
              status: 401,
              envelope: {
                ok: false,
                errorKind: 'precondition',
                reason: 'session',
                precondition: { reason: 'session' },
              } as unknown as StudioEnvelope,
            },
          };
        }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) {
          return {
            response: {
              status: 200,
              envelope: {
                ok: false,
                errorKind: 'usage',
                usage: {
                  arg: 'body',
                  expected: '{ currentPassword, newPassword }',
                  received: typeof body,
                },
              },
            },
          };
        }
        const recordBody = body as Record<string, unknown>;
        for (const key of Object.keys(recordBody)) {
          if (key !== 'currentPassword' && key !== 'newPassword') {
            return {
              response: {
                status: 200,
                envelope: {
                  ok: false,
                  errorKind: 'usage',
                  usage: { arg: key, expected: 'currentPassword | newPassword', received: key },
                },
              },
            };
          }
        }
        const currentPassword = recordBody['currentPassword'];
        const newPassword = recordBody['newPassword'];
        if (
          typeof currentPassword !== 'string' ||
          currentPassword.length === 0 ||
          currentPassword.length > MAX_PASSWORD_LENGTH
        ) {
          return {
            response: {
              status: 200,
              envelope: {
                ok: false,
                errorKind: 'usage',
                usage: {
                  arg: 'currentPassword',
                  expected: `1-${MAX_PASSWORD_LENGTH} 字符的非空口令`,
                  received: typeof currentPassword,
                },
              },
            },
          };
        }
        if (
          typeof newPassword !== 'string' ||
          newPassword.length === 0 ||
          newPassword.length > MAX_PASSWORD_LENGTH
        ) {
          return {
            response: {
              status: 200,
              envelope: {
                ok: false,
                errorKind: 'usage',
                usage: {
                  arg: 'newPassword',
                  expected: `1-${MAX_PASSWORD_LENGTH} 字符的非空口令`,
                  received: typeof newPassword,
                },
              },
            },
          };
        }

        const ip = extractTrustedClientIp(req);
        const nowDate = this.options.now();
        const nowMs = nowDate.getTime();
        // 已通过会话验证的站长改密不受未登录全局失败桶误伤，仅受单 IP 限流保护。
        const activeLockSec = this.currentLockRetryAfterSec(ip, nowMs, false);
        if (activeLockSec !== undefined) {
          return { response: this.lockedResponse(activeLockSec) };
        }

        const existing = await this.readAuthRecord();
        if (existing === null) {
          return {
            response: {
              status: 403,
              envelope: {
                ok: false,
                errorKind: 'precondition',
                precondition: { reason: 'auth-not-initialized' },
              },
            },
          };
        }

        const cookieSecurity = this.resolveCookieSecurity(req);
        if (!cookieSecurity.ok) {
          return { response: this.httpsRequiredResponse() };
        }

        if (!(await verifyScryptPasswordAsync(currentPassword, existing))) {
          const { retryAfterSec, delayMs } = this.recordFailureAndGetDelay(ip, nowMs);
          if (retryAfterSec !== undefined) {
            return { response: this.lockedResponse(retryAfterSec), delayMs };
          }
          return {
            response: {
              status: 401,
              envelope: {
                ok: false,
                errorKind: 'precondition',
                precondition: { reason: 'invalid-credentials' },
              },
            },
            delayMs,
          };
        }

        this.resetFailureBuckets(ip);
        const nextCredential = await buildCredentialRecordAsync(newPassword, nowDate.toISOString());
        await writePrivateJsonAtomic(this.authFilePath, nextCredential);
        await this.readAuthRecord();

        const cookieHeader = await this.issueSessionCookie(
          nextCredential,
          nowMs,
          cookieSecurity.secure,
          true,
        );
        this.options.onSessionsRevoked?.({ kind: 'all' });
        return {
          response: {
            status: 200,
            envelope: { ok: true, value: { changed: true, authenticated: true } },
            headers: { 'set-cookie': cookieHeader },
          },
        };
      },
    );
    if (outcome.delayMs !== undefined && outcome.delayMs > 0) {
      await sleepMs(outcome.delayMs);
    }
    return outcome.response;
  }

  private runSetupSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.setupChain.then(task, task);
    this.setupChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async issueSessionCookie(
    credential: AuthCredentialRecord,
    nowMs: number,
    secure: boolean,
    revokeOthers = false,
  ): Promise<string> {
    const iat = Math.floor(nowMs / 1000);
    const ttlSec = Math.max(1, Math.floor(this.sessionTtlMs / 1000));
    const exp = iat + ttlSec;
    const sid = randomBytes(16).toString('hex');
    const view: AuthSessionView = { sid, iat, exp };

    const active: PersistedSessionEntry[] = revokeOthers
      ? []
      : (await this.readSessionsRecord()).sessions.filter(
          (entry) => entry.exp > iat && entry.revoked !== true,
        );
    active.push(view);
    await writePrivateJsonAtomic(this.sessionsFilePath, {
      version: 1,
      sessions: active,
    } satisfies SessionsFileRecord);
    await this.readSessionsRecord();

    const tokenValue = signSessionCookieValue(view, credential.sessionSecretHex);
    return `${SESSION_COOKIE_NAME}=${tokenValue}; Path=/api; HttpOnly; SameSite=Lax${
      secure ? '; Secure' : ''
    }; Max-Age=${ttlSec}`;
  }

  /** 返回当前未吊销、未过期的有效会话 sid 集合（供 SSE 旁路对账）。 */
  async getActiveSessionIds(): Promise<ReadonlySet<string>> {
    const auth = await this.readAuthRecord();
    if (auth === null) {
      return new Set();
    }
    const sessions = await this.readSessionsRecord();
    const nowSec = Math.floor(this.options.now().getTime() / 1000);
    const active = new Set<string>();
    for (const entry of sessions.sessions) {
      if (entry.revoked !== true && entry.exp > nowSec) {
        active.add(entry.sid);
      }
    }
    return active;
  }

  private resolveCookieSecurity(
    req: IncomingMessage,
  ): { readonly ok: true; readonly secure: boolean } | { readonly ok: false } {
    const remoteAddr = req.socket?.remoteAddress;
    const trustedProxy = remoteAddr !== undefined && isTrustedProxyPeer(remoteAddr);
    const xfProto = trustedProxy
      ? headerFirstToken(req.headers['x-forwarded-proto'])?.toLowerCase()
      : undefined;
    const socketEncrypted = Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
    if (xfProto === 'https' || socketEncrypted) {
      return { ok: true, secure: true };
    }
    const adminRequiresHttps =
      this.normalizedAdminOrigin !== null && this.normalizedAdminOrigin.startsWith('https://');
    if (adminRequiresHttps) {
      return { ok: false };
    }
    const effectiveHost =
      (trustedProxy ? headerFirstToken(req.headers['x-forwarded-host']) : undefined) ??
      headerFirstToken(req.headers['host']);
    const hostIsLoopback = effectiveHost !== undefined && isLoopbackHost(effectiveHost);
    if (!hostIsLoopback) {
      return { ok: false };
    }
    if (xfProto !== undefined) {
      if (xfProto !== 'http') {
        return { ok: false };
      }
      const realIp = headerFirstToken(req.headers['x-real-ip']);
      if (realIp !== undefined && !isLoopbackIp(realIp)) {
        return { ok: false };
      }
      return { ok: true, secure: false };
    }
    if (remoteAddr !== undefined && !isLoopbackIp(remoteAddr)) {
      return { ok: false };
    }
    return { ok: true, secure: false };
  }

  private httpsRequiredResponse(): AuthActionResponse {
    return {
      status: 403,
      envelope: {
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'https-required' },
      },
    };
  }

  private lockedResponse(retryAfterSec: number): AuthActionResponse {
    return {
      status: 429,
      envelope: {
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'auth-locked' },
        retryAfterSec,
        lockRetryAfterSec: retryAfterSec,
      } as unknown as StudioEnvelope,
      headers: {
        'retry-after': String(retryAfterSec),
      },
    };
  }

  private pruneExpiredBucket(bucket: FailureBucket, nowMs: number): void {
    if (bucket.lockedUntil > 0 && nowMs >= bucket.lockedUntil) {
      bucket.lockedUntil = 0;
      bucket.failures = 0;
      delete bucket.lastFailureAt;
      return;
    }
    if (
      bucket.lockedUntil === 0 &&
      bucket.lastFailureAt !== undefined &&
      nowMs - bucket.lastFailureAt >= FAILURE_WINDOW_MS
    ) {
      bucket.failures = 0;
      delete bucket.lastFailureAt;
    }
  }

  private sweepIpBuckets(nowMs: number): void {
    for (const [key, bucket] of this.ipBuckets.entries()) {
      this.pruneExpiredBucket(bucket, nowMs);
      if (bucket.failures === 0 && bucket.lockedUntil === 0) {
        this.ipBuckets.delete(key);
      }
    }
    if (this.ipBuckets.size <= MAX_IP_BUCKETS) {
      return;
    }
    const dropCount = this.ipBuckets.size - MAX_IP_BUCKETS;
    let removed = 0;
    for (const [key, bucket] of this.ipBuckets.entries()) {
      if (bucket.lockedUntil <= nowMs) {
        this.ipBuckets.delete(key);
        removed += 1;
        if (removed >= dropCount) return;
      }
    }
    for (const key of this.ipBuckets.keys()) {
      this.ipBuckets.delete(key);
      removed += 1;
      if (removed >= dropCount) break;
    }
  }

  private currentLockRetryAfterSec(
    ip: string,
    nowMs: number,
    includeGlobal = true,
  ): number | undefined {
    this.pruneExpiredBucket(this.globalBucket, nowMs);
    const ipBucket = this.ipBuckets.get(ip);
    if (ipBucket !== undefined) {
      this.pruneExpiredBucket(ipBucket, nowMs);
      if (ipBucket.failures === 0 && ipBucket.lockedUntil === 0) {
        this.ipBuckets.delete(ip);
      }
    }
    const maxLockedUntil = Math.max(
      includeGlobal ? this.globalBucket.lockedUntil : 0,
      ipBucket?.lockedUntil ?? 0,
    );
    if (maxLockedUntil <= nowMs) {
      return undefined;
    }
    return Math.max(1, Math.ceil((maxLockedUntil - nowMs) / 1000));
  }

  private recordFailureAndGetDelay(
    ip: string,
    nowMs: number,
  ): { readonly retryAfterSec: number | undefined; readonly delayMs: number } {
    let ipBucket = this.ipBuckets.get(ip);
    if (ipBucket === undefined) {
      ipBucket = { failures: 0, lockedUntil: 0 };
      this.ipBuckets.set(ip, ipBucket);
      if (this.ipBuckets.size > MAX_IP_BUCKETS) {
        this.sweepIpBuckets(nowMs);
      }
    }
    ipBucket.failures += 1;
    ipBucket.lastFailureAt = nowMs;
    this.globalBucket.failures += 1;
    this.globalBucket.lastFailureAt = nowMs;

    // 必须在退避等待前立即落锁，防止并发请求趁 sleep 窗口绕过失败上限。
    if (ipBucket.failures >= IP_MAX_FAILURES) {
      ipBucket.lockedUntil = Math.max(ipBucket.lockedUntil, nowMs + LOCK_DURATION_MS);
    }
    if (this.globalBucket.failures >= GLOBAL_MAX_FAILURES) {
      this.globalBucket.lockedUntil = Math.max(
        this.globalBucket.lockedUntil,
        nowMs + LOCK_DURATION_MS,
      );
    }

    let delayMs = 0;
    if (this.failDelaysMs.length > 0) {
      const idx = Math.min(ipBucket.failures - 1, this.failDelaysMs.length - 1);
      delayMs = this.failDelaysMs[idx] ?? 0;
    }
    return { retryAfterSec: this.currentLockRetryAfterSec(ip, nowMs), delayMs };
  }

  private async recordFailureAndBackoff(ip: string, nowMs: number): Promise<number | undefined> {
    const { retryAfterSec, delayMs } = this.recordFailureAndGetDelay(ip, nowMs);
    if (delayMs > 0) {
      await sleepMs(delayMs);
    }
    return retryAfterSec;
  }

  private resetFailureBuckets(ip: string): void {
    this.ipBuckets.delete(ip);
    this.globalBucket.failures = 0;
    this.globalBucket.lockedUntil = 0;
  }

  private async readAuthRecord(): Promise<AuthCredentialRecord | null> {
    try {
      const info = await stat(this.authFilePath);
      if (
        this.cachedAuth !== null &&
        this.cachedAuthStamp !== null &&
        this.cachedAuthStamp.ino === info.ino &&
        this.cachedAuthStamp.mtimeMs === info.mtimeMs &&
        this.cachedAuthStamp.size === info.size
      ) {
        return this.cachedAuth;
      }
      const raw: unknown = JSON.parse(await readFile(this.authFilePath, 'utf8'));
      if (!isAuthCredentialRecord(raw)) {
        this.cachedAuth = null;
        this.cachedAuthStamp = null;
        return null;
      }
      const prevSecret = this.cachedAuth?.sessionSecretHex ?? null;
      this.cachedAuth = raw;
      this.cachedAuthStamp = { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size };
      if (prevSecret !== null && prevSecret !== raw.sessionSecretHex) {
        this.options.onSessionsRevoked?.({ kind: 'all' });
      }
      return raw;
    } catch {
      this.cachedAuth = null;
      this.cachedAuthStamp = null;
      return null;
    }
  }

  private async readSessionsRecord(): Promise<SessionsFileRecord> {
    try {
      const info = await stat(this.sessionsFilePath);
      if (
        this.cachedSessionsStamp !== null &&
        this.cachedSessionsStamp.ino === info.ino &&
        this.cachedSessionsStamp.mtimeMs === info.mtimeMs &&
        this.cachedSessionsStamp.size === info.size
      ) {
        return this.cachedSessions;
      }
      const raw: unknown = JSON.parse(await readFile(this.sessionsFilePath, 'utf8'));
      if (!isSessionsFileRecord(raw)) {
        this.cachedSessions = { version: 1, sessions: [] };
        this.cachedSessionsStamp = null;
        return this.cachedSessions;
      }
      this.cachedSessions = raw;
      this.cachedSessionsStamp = { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size };
      return raw;
    } catch {
      this.cachedSessions = { version: 1, sessions: [] };
      this.cachedSessionsStamp = null;
      return this.cachedSessions;
    }
  }
}
