/**
 * 自托管远程 MCP 安全守卫：认证失败锁定、滑动窗口限流、只读令牌白名单与脱敏审计日志（ADR-0115 / D-316）。
 *
 * 安全边界：
 * 1. 每来源 IP 在 15 分钟窗口内累计 5 次认证失败即锁定 15 分钟（HTTP 429 + Retry-After）；
 * 2. 滑动窗口限流：默认每令牌/IP 每分钟 60 次；重型工具额外限制每分钟 10 次；
 * 3. `read-only` 作用域严格采用默认拒绝白名单，仅放行只读查询工具（`psb_manage_proposals` 仅允许 `list | inspect | get_policy`）；
 * 4. 审计日志 `<root>/.studio/mcp-audit.jsonl`（权限 `0600`，2 MiB 轮转保留 `.1`）严禁记录明文令牌、Cookie、原始参数或宿主绝对路径。
 */

import { appendFile, chmod, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { renameWithRetry, type McpTokenScope } from '@psb/project-io';

import { expandIpv6Hextets, normalizeClientIp } from './server-auth.js';

export const MCP_AUTH_FAIL_WINDOW_MS = 15 * 60 * 1000;
export const MCP_AUTH_FAIL_MAX = 5;
export const MCP_AUTH_LOCKOUT_MS = 15 * 60 * 1000;

export const MCP_RPC_RATE_WINDOW_MS = 60 * 1000;
export const MCP_RPC_RATE_LIMIT_MAX = 60;

export const MCP_HEAVY_TOOL_RATE_LIMIT_MAX = 10;
export const HEAVY_MCP_TOOLS: ReadonlySet<string> = new Set([
  'psb_build_or_publish',
  'psb_preview_and_audit',
  'psb_publish_and_deploy',
  'psb_deploy_check',
  'psb_query_library',
  'psb_prototype_check',
  'psb_prototype_promote',
  'psb_import_and_rescan',
  'psb_custom_block_studio',
]);

export const MCP_AUDIT_FILE_NAME = 'mcp-audit.jsonl';
export const MCP_AUDIT_MAX_BYTES = 2 * 1024 * 1024;

export const READ_ONLY_MCP_METHODS: ReadonlySet<string> = new Set([
  'initialize',
  'ping',
  'notifications/initialized',
  'notifications/cancelled',
  'tools/list',
  'resources/list',
  'resources/read',
  'prompts/list',
  'prompts/get',
]);

export const READ_ONLY_MCP_TOOLS: ReadonlySet<string> = new Set([
  'psb_site_overview',
  'psb_run_check',
  'psb_list_sites',
  'psb_list_assets_and_works',
  'psb_query_library',
  'psb_list_pages_and_collections',
  'psb_search_blocks_catalog',
  'psb_discover_blocks',
  'psb_inspect_block',
  'psb_custom_block_studio',
  'psb_preview_and_audit',
  'psb_deploy_check',
  'psb_get_deployments',
]);

const READ_ONLY_PROPOSAL_ACTIONS: ReadonlySet<string> = new Set(['list', 'inspect', 'get_policy']);

const MAX_TRACKED_KEYS = 4096;

interface AuthFailureState {
  failures: number[];
  lockedUntil: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSec?: number;
  readonly bucket?: 'auth-lockout' | 'rpc' | 'heavy-tool';
}

export interface McpSecurityGuardOptions {
  readonly authFailWindowMs?: number;
  readonly authFailMax?: number;
  readonly authLockoutMs?: number;
  readonly rpcWindowMs?: number;
  readonly rpcMax?: number;
  readonly heavyToolMax?: number;
}

export function isHeavyMcpTool(toolName: string): boolean {
  return HEAVY_MCP_TOOLS.has(toolName);
}

/**
 * 严格判定某次 JSON-RPC 调用在给定令牌作用域下是否放行（未知工具默认拒绝）。
 */
export function isMcpCallAllowedForScope(
  scope: McpTokenScope,
  method: string,
  params: unknown,
): { readonly allowed: true } | { readonly allowed: false; readonly toolName?: string } {
  if (scope === 'read-write') {
    return { allowed: true };
  }
  if (READ_ONLY_MCP_METHODS.has(method)) {
    return { allowed: true };
  }
  if (method !== 'tools/call') {
    return { allowed: false };
  }
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    return { allowed: false };
  }
  const rec = params as Record<string, unknown>;
  const toolName = typeof rec['name'] === 'string' ? rec['name'] : '';
  if (toolName === '') {
    return { allowed: false };
  }
  if (READ_ONLY_MCP_TOOLS.has(toolName)) {
    return { allowed: true };
  }
  if (toolName === 'psb_manage_proposals') {
    const toolArgs = rec['arguments'];
    const action =
      typeof toolArgs === 'object' && toolArgs !== null && !Array.isArray(toolArgs)
        ? (toolArgs as Record<string, unknown>)['action']
        : undefined;
    if (typeof action === 'string' && READ_ONLY_PROPOSAL_ACTIONS.has(action)) {
      return { allowed: true };
    }
    return { allowed: false, toolName };
  }
  return { allowed: false, toolName };
}

function pruneMapIfLarge<V>(
  map: Map<string, V>,
  isExpired?: (val: V) => boolean,
  isProtected?: (val: V) => boolean,
): void {
  if (map.size <= MAX_TRACKED_KEYS) {
    return;
  }
  if (isExpired !== undefined) {
    for (const [key, val] of map.entries()) {
      if (isExpired(val)) {
        map.delete(key);
      }
    }
    if (map.size <= MAX_TRACKED_KEYS) {
      return;
    }
  }
  const dropCount = map.size - MAX_TRACKED_KEYS;
  let removed = 0;
  if (isProtected !== undefined) {
    for (const [key, val] of map.entries()) {
      if (!isProtected(val)) {
        map.delete(key);
        removed += 1;
        if (removed >= dropCount) {
          return;
        }
      }
    }
  }
  for (const key of map.keys()) {
    map.delete(key);
    removed += 1;
    if (removed >= dropCount) {
      break;
    }
  }
}

export class McpSecurityGuard {
  private readonly authFailWindowMs: number;
  private readonly authFailMax: number;
  private readonly authLockoutMs: number;
  private readonly rpcWindowMs: number;
  private readonly rpcMax: number;
  private readonly heavyToolMax: number;

  private readonly authFailures = new Map<string, AuthFailureState>();
  private readonly rpcHits = new Map<string, number[]>();
  private readonly heavyToolHits = new Map<string, number[]>();
  private readonly lockoutAuditByIp = new Map<string, number>();
  private lockoutAuditWindowStart = 0;
  private lockoutAuditWindowCount = 0;

  constructor(options: McpSecurityGuardOptions = {}) {
    this.authFailWindowMs = options.authFailWindowMs ?? MCP_AUTH_FAIL_WINDOW_MS;
    this.authFailMax = options.authFailMax ?? MCP_AUTH_FAIL_MAX;
    this.authLockoutMs = options.authLockoutMs ?? MCP_AUTH_LOCKOUT_MS;
    this.rpcWindowMs = options.rpcWindowMs ?? MCP_RPC_RATE_WINDOW_MS;
    this.rpcMax = options.rpcMax ?? MCP_RPC_RATE_LIMIT_MAX;
    this.heavyToolMax = options.heavyToolMax ?? MCP_HEAVY_TOOL_RATE_LIMIT_MAX;
  }

  shouldLogAuthLockout(ip: string, nowMs: number): boolean {
    const key = normalizeClientIp(ip);
    if (nowMs - this.lockoutAuditWindowStart >= 60_000) {
      this.lockoutAuditWindowStart = nowMs;
      this.lockoutAuditWindowCount = 0;
    }
    const lastForIp = this.lockoutAuditByIp.get(key);
    if (lastForIp !== undefined && nowMs - lastForIp < 60_000) {
      return false;
    }
    if (this.lockoutAuditWindowCount >= 20) {
      return false;
    }
    this.lockoutAuditByIp.set(key, nowMs);
    pruneMapIfLarge(this.lockoutAuditByIp, (ts) => nowMs - ts >= 60_000);
    this.lockoutAuditWindowCount += 1;
    return true;
  }

  checkAuthLockout(ip: string, nowMs: number): RateLimitDecision {
    const key = normalizeClientIp(ip);
    const state = this.authFailures.get(key);
    if (state === undefined) {
      return { allowed: true };
    }
    if (state.lockedUntil > nowMs) {
      return {
        allowed: false,
        bucket: 'auth-lockout',
        retryAfterSec: Math.max(1, Math.ceil((state.lockedUntil - nowMs) / 1000)),
      };
    }
    if (state.lockedUntil > 0 && nowMs >= state.lockedUntil) {
      this.authFailures.delete(key);
      return { allowed: true };
    }
    const cutoff = nowMs - this.authFailWindowMs;
    state.failures = state.failures.filter((ts) => ts > cutoff);
    if (state.failures.length === 0) {
      this.authFailures.delete(key);
    }
    return { allowed: true };
  }

  recordAuthFailure(
    ip: string,
    nowMs: number,
  ): { readonly locked: boolean; readonly retryAfterSec?: number } {
    const key = normalizeClientIp(ip);
    const cutoff = nowMs - this.authFailWindowMs;
    let state = this.authFailures.get(key);
    if (state === undefined) {
      state = { failures: [], lockedUntil: 0 };
      this.authFailures.set(key, state);
      pruneMapIfLarge(
        this.authFailures,
        (entry) =>
          (entry.lockedUntil > 0 && nowMs >= entry.lockedUntil) ||
          (entry.lockedUntil === 0 && entry.failures.every((ts) => ts <= cutoff)),
        (entry) => entry.lockedUntil > nowMs,
      );
    }
    if (state.lockedUntil > nowMs) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((state.lockedUntil - nowMs) / 1000)),
      };
    }
    if (state.lockedUntil > 0) {
      state.lockedUntil = 0;
      state.failures = [];
    }
    state.failures = state.failures.filter((ts) => ts > cutoff);
    state.failures.push(nowMs);

    if (state.failures.length >= this.authFailMax) {
      state.failures = [];
      state.lockedUntil = nowMs + this.authLockoutMs;
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil(this.authLockoutMs / 1000)),
      };
    }
    return { locked: false };
  }

  recordAuthSuccess(ip: string): void {
    this.authFailures.delete(normalizeClientIp(ip));
  }

  private consumeSlidingWindow(
    map: Map<string, number[]>,
    key: string,
    maxCount: number,
    nowMs: number,
    bucket: 'rpc' | 'heavy-tool',
  ): RateLimitDecision {
    const cutoff = nowMs - this.rpcWindowMs;
    const existing = map.get(key);
    const active = existing === undefined ? [] : existing.filter((ts) => ts > cutoff);
    if (active.length >= maxCount) {
      const oldest = active[0] ?? nowMs;
      map.set(key, active);
      return {
        allowed: false,
        bucket,
        retryAfterSec: Math.max(1, Math.ceil((oldest + this.rpcWindowMs - nowMs) / 1000)),
      };
    }
    active.push(nowMs);
    map.set(key, active);
    pruneMapIfLarge(map, (timestamps) => timestamps.every((ts) => ts <= cutoff));
    return { allowed: true };
  }

  consumeRpcQuota(key: string, nowMs: number, toolName?: string): RateLimitDecision {
    const general = this.consumeSlidingWindow(this.rpcHits, key, this.rpcMax, nowMs, 'rpc');
    if (!general.allowed) {
      return general;
    }
    if (toolName !== undefined && isHeavyMcpTool(toolName)) {
      return this.consumeSlidingWindow(
        this.heavyToolHits,
        key,
        this.heavyToolMax,
        nowMs,
        'heavy-tool',
      );
    }
    return { allowed: true };
  }
}

const guardsByServerKey = new WeakMap<object, McpSecurityGuard>();

export function getMcpSecurityGuard(serverKey: object): McpSecurityGuard {
  let existing = guardsByServerKey.get(serverKey);
  if (existing === undefined) {
    existing = new McpSecurityGuard();
    guardsByServerKey.set(serverKey, existing);
  }
  return existing;
}

export function scrubSourceForAudit(rawIp: string): string {
  const ip = normalizeClientIp(rawIp);
  if (ip === '' || ip === 'unknown') return 'unknown';
  if (ip === '127.0.0.1' || ip === '::1') {
    return ip;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(ip)) {
    const parts = ip.split('.');
    return `${parts[0]}.${parts[1]}.${parts[2]}.x`;
  }
  if (ip.includes(':')) {
    const groups = expandIpv6Hextets(ip);
    if (groups === null) {
      return 'masked';
    }
    return `${groups[0]!.toString(16)}:${groups[1]!.toString(16)}:${groups[2]!.toString(16)}::x`;
  }
  return 'masked';
}

const AUDIT_SECRET_RE = /\bpsb_mcp_[0-9a-f]+\b/giu;
const AUDIT_BEARER_RE = /\bBearer\s+[^\s"'`]+/giu;
const AUDIT_COOKIE_RE = /\bpsb_session=[^;\s"'`]+/giu;
const AUDIT_WIN_DRIVE_RE =
  /[A-Za-z]:(?:\\|\/(?!\/))[^\r\n"'`,;>)}\]]*(?:\\|\/)[^\s"'`,;>)}\]]*|[A-Za-z]:(?:\\|\/(?!\/))[^\s"'`,;>)}\]]*/gu;
const AUDIT_WIN_UNC_RE = /\\\\[^\s"'`,;>)}\]]+/gu;
const AUDIT_POSIX_PATH_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;]|file:\/\/)\/(?:Users|home|var|tmp|etc|opt|srv|root|mnt|app|data|private|usr|Library|Volumes|proc|sys|dev|run|boot|lib|lib64|bin|sbin|workspace|workspaces|media|nix|snap|storage|System|Applications)(?:\/[^\s"'`,;>)}\]]*)?/gu;

function scrubAuditText(value: string, maxLength: number): string {
  const scrubbed = value
    .replaceAll('\r', ' ')
    .replaceAll('\n', ' ')
    .replace(AUDIT_SECRET_RE, '[redacted]')
    .replace(AUDIT_BEARER_RE, 'Bearer [redacted]')
    .replace(AUDIT_COOKIE_RE, 'psb_session=[redacted]')
    .replace(AUDIT_WIN_UNC_RE, '[redacted]')
    .replace(AUDIT_WIN_DRIVE_RE, '[redacted]')
    .replace(AUDIT_POSIX_PATH_RE, '[redacted]')
    .trim();
  return scrubbed.length > maxLength ? scrubbed.slice(0, maxLength) : scrubbed;
}

export interface McpAuditEntry {
  readonly ts: string;
  readonly tokenId: string | null;
  readonly label: string | null;
  readonly source: string;
  readonly method: string;
  readonly tool?: string;
  readonly outcome: string;
  readonly status: number;
  readonly durationMs: number;
}

export function mcpAuditFilePath(root: string): string {
  return join(root, '.studio', MCP_AUDIT_FILE_NAME);
}

const auditWriteChainsByRoot = new Map<string, Promise<void>>();

function runSerializedAudit(root: string, task: () => Promise<void>): Promise<void> {
  const key = resolve(root);
  const previous = auditWriteChainsByRoot.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  auditWriteChainsByRoot.set(key, settled);
  return next.finally(() => {
    if (auditWriteChainsByRoot.get(key) === settled) {
      auditWriteChainsByRoot.delete(key);
    }
  });
}

export type McpAuditFilter = 'all' | 'blocked';

export interface ReadMcpAuditOptions {
  readonly limit?: number;
  readonly filter?: McpAuditFilter;
  readonly tokenId?: string;
}

export interface ReadMcpAuditResult {
  readonly events: readonly McpAuditEntry[];
  readonly total: number;
}

const DEFAULT_AUDIT_READ_LIMIT = 50;
const MAX_AUDIT_READ_LIMIT = 200;

async function readFileTextIfExists(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, 'utf8');
  } catch {
    return '';
  }
}

function parseAuditEntryLine(line: string): McpAuditEntry | null {
  const trimmed = line.trim();
  if (trimmed === '') {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec['ts'] !== 'string' ||
    typeof rec['source'] !== 'string' ||
    typeof rec['method'] !== 'string' ||
    typeof rec['outcome'] !== 'string' ||
    typeof rec['status'] !== 'number' ||
    !Number.isFinite(rec['status']) ||
    typeof rec['durationMs'] !== 'number' ||
    !Number.isFinite(rec['durationMs'])
  ) {
    return null;
  }
  const tokenId = typeof rec['tokenId'] === 'string' ? scrubAuditText(rec['tokenId'], 64) : null;
  const label = typeof rec['label'] === 'string' ? scrubAuditText(rec['label'], 80) : null;
  const tool = typeof rec['tool'] === 'string' ? scrubAuditText(rec['tool'], 80) : undefined;
  return {
    ts: scrubAuditText(rec['ts'], 40),
    tokenId,
    label,
    source: scrubSourceForAudit(rec['source']),
    method: scrubAuditText(rec['method'], 80),
    ...(tool === undefined ? {} : { tool }),
    outcome: scrubAuditText(rec['outcome'], 40),
    status: rec['status'],
    durationMs: Math.max(0, Math.round(rec['durationMs'])),
  };
}

/**
 * 读取并二次脱敏远程 MCP 审计日志（含 `.1` 轮转文件，按时间倒序返回）。
 */
export async function readMcpAuditEvents(
  root: string,
  options: ReadMcpAuditOptions = {},
): Promise<ReadMcpAuditResult> {
  const rawLimit = options.limit ?? DEFAULT_AUDIT_READ_LIMIT;
  const limit = Math.min(MAX_AUDIT_READ_LIMIT, Math.max(1, Math.trunc(rawLimit)));
  const filter = options.filter ?? 'all';
  const tokenIdFilter =
    options.tokenId !== undefined && options.tokenId.trim() !== ''
      ? options.tokenId.trim()
      : undefined;

  const filePath = mcpAuditFilePath(root);
  const [rotatedText, currentText] = await Promise.all([
    readFileTextIfExists(`${filePath}.1`),
    readFileTextIfExists(filePath),
  ]);
  const combinedLines = [...rotatedText.split(/\r?\n/u), ...currentText.split(/\r?\n/u)];
  const parsed: McpAuditEntry[] = [];
  for (let i = combinedLines.length - 1; i >= 0; i -= 1) {
    const entry = parseAuditEntryLine(combinedLines[i] ?? '');
    if (entry === null) {
      continue;
    }
    if (tokenIdFilter !== undefined && entry.tokenId !== tokenIdFilter) {
      continue;
    }
    if (filter === 'blocked' && entry.outcome === 'ok' && entry.status < 400) {
      continue;
    }
    parsed.push(entry);
  }
  return {
    events: parsed.slice(0, limit),
    total: parsed.length,
  };
}

export interface AppendMcpAuditOptions {
  readonly maxBytes?: number;
}

/**
 * 追加写入一条严格脱敏的远程 MCP 审计记录（0600 权限，超限自动轮转保留 `.1`）。
 */
export async function appendMcpAuditEvent(
  root: string,
  entry: McpAuditEntry,
  options: AppendMcpAuditOptions = {},
): Promise<void> {
  const maxBytes = options.maxBytes ?? MCP_AUDIT_MAX_BYTES;
  const sanitized: McpAuditEntry = {
    ts: scrubAuditText(entry.ts, 40),
    tokenId: entry.tokenId === null ? null : scrubAuditText(entry.tokenId, 64),
    label: entry.label === null ? null : scrubAuditText(entry.label, 80),
    source: scrubSourceForAudit(entry.source),
    method: scrubAuditText(entry.method, 80),
    ...(entry.tool === undefined ? {} : { tool: scrubAuditText(entry.tool, 80) }),
    outcome: scrubAuditText(entry.outcome, 40),
    status: entry.status,
    durationMs: Math.max(0, Math.round(entry.durationMs)),
  };
  const line = `${JSON.stringify(sanitized)}\n`;
  const lineBytes = Buffer.byteLength(line, 'utf8');
  const filePath = mcpAuditFilePath(root);
  const rotatedPath = `${filePath}.1`;

  await runSerializedAudit(root, async () => {
    try {
      await mkdir(dirname(filePath), { recursive: true });
      let currentSize = 0;
      try {
        const info = await stat(filePath);
        currentSize = info.size;
      } catch {
        currentSize = 0;
      }
      if (currentSize > 0 && currentSize + lineBytes > maxBytes) {
        if (sanitized.outcome === 'auth-locked' || sanitized.outcome.startsWith('auth-locked-')) {
          return;
        }
        await rm(rotatedPath, { force: true }).catch(() => undefined);
        await renameWithRetry(filePath, rotatedPath);
      }
      await appendFile(filePath, line, { encoding: 'utf8', mode: 0o600 });
      await chmod(filePath, 0o600).catch(() => undefined);
    } catch {
      // 审计写盘失败不得拖垮业务请求，也不在响应中泄露宿主路径。
    }
  });
}
