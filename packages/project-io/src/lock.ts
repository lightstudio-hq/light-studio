/**
 * 项目级锁 `.lock`：读取、获取、写权限判定、陈旧锁描述。
 *
 * 规格：
 * - docs/specs/project-layout.md §7（G2-10～G2-14）；
 * - docs/specs/skill-commands.md §4（锁语义）、§3.5（两个判定函数）；
 * - docs/ARCHITECTURE.md §2 D-039 / docs/adr/0003（三个可选字段）；
 * - AGENTS.md 红线 7：任何写操作先取 `.lock`；进程被中断或界面刷新**不自动解锁**；
 *   陈旧锁只显示持有者与时间，**不自动清理**。
 *
 * 本文件**故意不提供**任何「清理陈旧锁 / 超时自动解锁 / 心跳续租」的函数。解除锁只有
 * 两条路：`session end` 与人工 force-unlock（都由 skill-cli 调用，且后者必须带
 * `--ack-i-checked`）。在这里加一个 `clearStaleLock` 就等于实现了一条红线禁止的路径。
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, stat, type FileHandle } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, resolve } from 'node:path';

import { errorMessage, renameWithRetry, unlinkWithRetry } from './atomic.js';
import { lockFilePath, sessionWriteMutexPath } from './paths.js';
import { SUPPORTED_SCHEMA_VERSION } from './project.js';
import { readProjectDocument, readSchemaVersion } from './project-file.js';
import type {
  Diagnostic,
  LockContext,
  LockDescribeResult,
  LockDescription,
  LockInfo,
  LockMode,
  Result,
  WritePermission,
} from './types.js';

const BOM = '\uFEFF';
const TRANSIENT_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** 读锁面对 0 字节创建窗口或 Windows AV 瞬时句柄占用时的退避序列（共 5 次尝试）。 */
const LOCK_READ_RETRY_DELAYS_MS = [15, 25, 35, 50] as const;

const DEFAULT_SESSION_MUTEX_WAIT_MS = 30_000;
const DEFAULT_SESSION_MUTEX_POLL_MS = 25;
const DEFAULT_SESSION_MUTEX_STALE_MS = 60_000;
const CORRUPT_SESSION_MUTEX_GRACE_MS = 2_000;
const RECLAIM_LOCK_WAIT_MS = 2_000;
const RECLAIM_LOCK_POLL_MS = 15;
const RECLAIM_LOCK_STALE_MS = 5_000;
const RECLAIM_LOCK_CORRUPT_GRACE_MS = 1_000;

/** 同进程同异步调用链重入记录（按规范化项目根区分），避免嵌套调用自死锁。 */
const activeSessionMutexRoots = new AsyncLocalStorage<ReadonlySet<string>>();

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function errnoCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return null;
}

function normalizeRootKey(root: string): string {
  const abs = resolve(root);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

/** 该 pid 是否存活。`EPERM` 也算存活——进程在，只是不归我们管。 */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * `git.lock_conflict`——diagnostics.md §6.8 里唯一的 git/锁类 code。
 *
 * `holder` 是机器可读的持有者标识：正常情况写 `host`，读不出内容时写
 * `'unparsable'` / `'unreadable'`。`pid` 读不出时写 `0`。
 */
export function lockConflictDiagnostic(lockPath: string, pid: number, holder: string): Diagnostic {
  return {
    code: 'git.lock_conflict',
    severity: 'error',
    params: { lockPath, pid, holder },
    target: { kind: 'repo', id: 'git' },
    evidence: { path: lockPath },
  };
}

/**
 * 解析锁记录，形状不合规返回 `null`（由调用方按「有锁」处理，G2-14）。
 *
 * 四个必填字段缺一不可；三个可选字段缺省**不补默认值**——旧版本写的锁必须仍然可读
 * （D-039 的理由）。
 */
function parseLockInfo(value: unknown): LockInfo | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;

  const pid = raw['pid'];
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null;

  const host = raw['host'];
  if (typeof host !== 'string' || host === '') return null;

  const startedAt = raw['startedAt'];
  if (typeof startedAt !== 'string' || Number.isNaN(Date.parse(startedAt))) return null;

  const appVersion = raw['appVersion'];
  if (typeof appVersion !== 'string' || appVersion === '') return null;

  const info: LockInfo = { pid, host, startedAt, appVersion };

  const mode = raw['mode'];
  if (mode !== undefined) {
    if (mode !== 'process' && mode !== 'session') return null;
    info.mode = mode;
  }

  const sessionId = raw['sessionId'];
  if (sessionId !== undefined) {
    if (typeof sessionId !== 'string' || sessionId === '') return null;
    info.sessionId = sessionId;
  }

  const task = raw['task'];
  if (task !== undefined) {
    if (typeof task !== 'string') return null;
    info.task = task;
  }

  const clientName = raw['clientName'];
  if (clientName !== undefined) {
    if (typeof clientName !== 'string' || clientName === '') return null;
    info.clientName = clientName;
  }

  const transport = raw['transport'];
  if (transport !== undefined) {
    if (transport !== 'local' && transport !== 'remote-http') return null;
    info.transport = transport;
  }

  return info;
}

/**
 * 读 `.lock`。
 *
 * - 文件不存在 → `ok: true, value: null`；
 * - 遇到刚 `open('wx')` 尚未刷盘的 0 字节窗口或 Windows AV 瞬时占用（`EPERM`/`EBUSY`/`EACCES`）
 *   时按短退避重试最多 5 次，消除假阳性 `unparsable` / `unreadable`（V-09）；
 * - 存在但持续不可读 / 不是 JSON / 缺字段 → `ok: false`，带 `git.lock_conflict`
 *   （G2-14：锁文件损坏或不可读时按「有锁」处理，不能当成没有锁）。
 */
export async function readLockInfo(root: string): Promise<Result<LockInfo | null>> {
  const file = lockFilePath(root);

  for (let attempt = 0; ; attempt += 1) {
    const delayMs = LOCK_READ_RETRY_DELAYS_MS[attempt];
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      const code = errnoCode(error);
      if (code === 'ENOENT') return { ok: true, value: null };
      if (code !== null && TRANSIENT_FS_CODES.has(code) && delayMs !== undefined) {
        await defaultSleep(delayMs);
        continue;
      }
      return { ok: false, diagnostics: [lockConflictDiagnostic(file, 0, 'unreadable')] };
    }

    const stripped = text.startsWith(BOM) ? text.slice(BOM.length) : text;
    if (stripped.trim().length === 0) {
      if (delayMs !== undefined) {
        await defaultSleep(delayMs);
        continue;
      }
      return { ok: false, diagnostics: [lockConflictDiagnostic(file, 0, 'unparsable')] };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripped);
    } catch {
      return { ok: false, diagnostics: [lockConflictDiagnostic(file, 0, 'unparsable')] };
    }

    const info = parseLockInfo(parsed);
    if (info === null)
      return { ok: false, diagnostics: [lockConflictDiagnostic(file, 0, 'unparsable')] };

    return { ok: true, value: info };
  }
}

/** 落盘格式：字段顺序照 G2-11 + D-039 写，方便人直接打开看是谁占着。 */
function serializeLock(info: LockInfo): string {
  const ordered: Record<string, string | number> = {
    pid: info.pid,
    host: info.host,
    startedAt: info.startedAt,
    appVersion: info.appVersion,
  };
  if (info.mode !== undefined) ordered['mode'] = info.mode;
  if (info.sessionId !== undefined) ordered['sessionId'] = info.sessionId;
  if (info.task !== undefined) ordered['task'] = info.task;
  if (info.clientName !== undefined) ordered['clientName'] = info.clientName;
  if (info.transport !== undefined) ordered['transport'] = info.transport;
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

function buildLockRecord(context: LockContext, mode: LockMode): LockInfo {
  const record: LockInfo = {
    pid: process.pid,
    host: hostname(),
    startedAt: new Date().toISOString(),
    appVersion: context.appVersion,
    mode,
  };
  if (context.sessionId !== undefined) record.sessionId = context.sessionId;
  if (context.task !== undefined) record.task = context.task;
  if (context.clientName !== undefined) record.clientName = context.clientName;
  if (context.transport !== undefined) record.transport = context.transport;
  return record;
}

export type ExclusiveLockAcquireResult =
  | { readonly acquired: true }
  | { readonly acquired: false; readonly existing: Result<LockInfo | null> };

async function readContendingLockInfo(root: string): Promise<Result<LockInfo | null>> {
  let latest = await readLockInfo(root);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (latest.ok && latest.value !== null) return latest;
    await new Promise((resolve) => setTimeout(resolve, 15));
    latest = await readLockInfo(root);
  }
  return latest;
}

/**
 * 原子独占创建 `.lock`（OS 级 `O_CREAT | O_EXCL` / `'wx'`）。
 * 若 `.lock` 已存在则绝不覆盖，返回 `{ acquired: false, existing }`（带短退避读取获胜方锁信息，
 * 避免在获胜方刚创建空文件、200 字节正文尚未刷完的极短窗口内误读成空文件）。
 */
export async function acquireLockFileExclusive(
  root: string,
  record: LockInfo,
): Promise<ExclusiveLockAcquireResult> {
  const file = lockFilePath(root);
  await mkdir(dirname(file), { recursive: true });
  let handle: FileHandle;
  try {
    handle = await open(file, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      const existing = await readContendingLockInfo(root);
      return { acquired: false, existing };
    }
    throw error;
  }

  let wrote = false;
  try {
    await handle.writeFile(serializeLock(record), { encoding: 'utf8' });
    wrote = true;
  } finally {
    await handle.close().catch(() => undefined);
    if (!wrote) {
      await unlinkWithRetry(file).catch(() => undefined);
    }
  }
  return { acquired: true };
}

/**
 * 只删「确认是自己刚写的那把锁」。
 *
 * 比对 pid + host + startedAt：三者相同才认为还是自己那条记录（startedAt 精确到毫秒，
 * 同一进程同一毫秒重入的概率可以忽略）。读不出当前锁时**不删**——宁可留一把陈旧锁
 * 让人看见，也不误删别人正在用的锁。删除走 `unlinkWithRetry` 抵御 Windows AV 瞬时句柄占用。
 */
async function releaseOwnLock(root: string, expected: LockInfo): Promise<void> {
  const current = await readLockInfo(root);
  if (!current.ok || current.value === null) return;
  const holder = current.value;
  if (holder.pid !== expected.pid || holder.host !== expected.host) return;
  if (holder.startedAt !== expected.startedAt) return;
  await unlinkWithRetry(lockFilePath(root), { maxAttempts: 8, retryDelayMs: 50 });
}

/**
 * 仅当当前 `.lock` 的 pid、host、startedAt 与 sessionId 与预期完全一致时才删除，
 * 避免解除锁检查与删除之间的并发窗口误删新持有者的锁；删除走 `unlinkWithRetry` 抵御 Windows 瞬时占用。
 */
export async function releaseLockIfMatches(root: string, expected: LockInfo): Promise<boolean> {
  const current = await readLockInfo(root);
  if (!current.ok || current.value === null) {
    return false;
  }
  const holder = current.value;
  if (
    holder.pid !== expected.pid ||
    holder.host !== expected.host ||
    holder.startedAt !== expected.startedAt ||
    holder.sessionId !== expected.sessionId
  ) {
    return false;
  }
  await unlinkWithRetry(lockFilePath(root));
  return true;
}

interface SessionWriteMutexRecord {
  readonly pid: number;
  readonly host: string;
  readonly sessionId: string;
  readonly token: string;
  readonly acquiredAt: string;
  readonly acquiredAtMs: number;
}

type SessionMutexReadState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'transient' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'empty'; readonly mtimeMs: number | null }
  | { readonly kind: 'corrupt'; readonly mtimeMs: number | null }
  | { readonly kind: 'valid'; readonly record: SessionWriteMutexRecord };

function parseSessionMutexRecord(value: unknown): SessionWriteMutexRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const pid = raw['pid'];
  const host = raw['host'];
  const sessionId = raw['sessionId'];
  const token = raw['token'];
  const acquiredAt = raw['acquiredAt'];
  const acquiredAtMs = raw['acquiredAtMs'];
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null;
  if (typeof host !== 'string' || host === '') return null;
  if (typeof sessionId !== 'string') return null;
  if (typeof token !== 'string' || token === '') return null;
  if (typeof acquiredAt !== 'string' || Number.isNaN(Date.parse(acquiredAt))) return null;
  if (typeof acquiredAtMs !== 'number' || !Number.isFinite(acquiredAtMs)) return null;
  return { pid, host, sessionId, token, acquiredAt, acquiredAtMs };
}

async function readMtimeMs(file: string): Promise<number | null> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
}

async function readSessionMutexFile(file: string): Promise<SessionMutexReadState> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    const code = errnoCode(error);
    if (code === 'ENOENT') return { kind: 'absent' };
    if (code !== null && TRANSIENT_FS_CODES.has(code)) return { kind: 'transient' };
    return { kind: 'unreadable' };
  }

  const stripped = text.startsWith(BOM) ? text.slice(BOM.length) : text;
  if (stripped.trim().length === 0) {
    return { kind: 'empty', mtimeMs: await readMtimeMs(file) };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return { kind: 'corrupt', mtimeMs: await readMtimeMs(file) };
  }
  const record = parseSessionMutexRecord(parsed);
  if (record === null) {
    return { kind: 'corrupt', mtimeMs: await readMtimeMs(file) };
  }
  return { kind: 'valid', record };
}

interface ReclaimLockRecord {
  readonly pid: number;
  readonly host: string;
  readonly token: string;
  readonly acquiredAtMs: number;
}

type ReclaimLockReadState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'transient' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'empty'; readonly mtimeMs: number | null }
  | { readonly kind: 'corrupt'; readonly mtimeMs: number | null }
  | { readonly kind: 'valid'; readonly record: ReclaimLockRecord };

function parseReclaimLockRecord(value: unknown): ReclaimLockRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const pid = raw['pid'];
  const host = raw['host'];
  const token = raw['token'];
  const acquiredAtMs = raw['acquiredAtMs'];
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null;
  if (typeof host !== 'string' || host === '') return null;
  if (typeof token !== 'string' || token === '') return null;
  if (typeof acquiredAtMs !== 'number' || !Number.isFinite(acquiredAtMs)) return null;
  return { pid, host, token, acquiredAtMs };
}

async function readReclaimLockFile(file: string): Promise<ReclaimLockReadState> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    const code = errnoCode(error);
    if (code === 'ENOENT') return { kind: 'absent' };
    if (code !== null && TRANSIENT_FS_CODES.has(code)) return { kind: 'transient' };
    return { kind: 'unreadable' };
  }

  const stripped = text.startsWith(BOM) ? text.slice(BOM.length) : text;
  if (stripped.trim().length === 0) {
    return { kind: 'empty', mtimeMs: await readMtimeMs(file) };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return { kind: 'corrupt', mtimeMs: await readMtimeMs(file) };
  }
  const record = parseReclaimLockRecord(parsed);
  if (record === null) {
    return { kind: 'corrupt', mtimeMs: await readMtimeMs(file) };
  }
  return { kind: 'valid', record };
}

async function releaseReclaimLock(reclaimFile: string, expectedToken: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await readReclaimLockFile(reclaimFile);
    if (current.kind === 'absent') return;
    if (current.kind === 'transient') {
      await defaultSleep(20);
      continue;
    }
    if (current.kind === 'valid' && current.record.token === expectedToken) {
      await unlinkWithRetry(reclaimFile, { maxAttempts: 8, retryDelayMs: 25 }).catch(
        () => undefined,
      );
    }
    return;
  }
}

/**
 * 在 `.txn/` 下获取极短命的同级元锁 `${mutexFile}.reclaim.lock`，串行化陈旧子锁回收与本令牌释放。
 *
 * 绝不把 `session-write.lock` 移离原位去验证陈旧性（消除 absent-file 并发双写窗口与墓碑复活风险），
 * 且严格不触碰项目 `.lock`（红线 7）。
 */
async function withReclaimLock<T>(
  mutexFile: string,
  fn: () => Promise<T>,
): Promise<{ readonly acquired: true; readonly value: T } | { readonly acquired: false }> {
  const reclaimFile = `${mutexFile}.reclaim.lock`;
  const localHost = hostname();
  const deadline = Date.now() + RECLAIM_LOCK_WAIT_MS;
  let staleCleanups = 0;

  let acquiredToken: string | null = null;
  while (acquiredToken === null) {
    const record: ReclaimLockRecord = {
      pid: process.pid,
      host: localHost,
      token: randomBytes(8).toString('hex'),
      acquiredAtMs: Date.now(),
    };

    let handle: FileHandle;
    try {
      handle = await open(reclaimFile, 'wx');
    } catch (error) {
      const code = errnoCode(error);
      if (code === 'ENOENT') {
        return { acquired: false };
      }
      if (code !== 'EEXIST' && (code === null || !TRANSIENT_FS_CODES.has(code))) {
        throw error;
      }

      const existing = await readReclaimLockFile(reclaimFile);
      if (existing.kind === 'absent') {
        continue;
      }
      if (existing.kind === 'valid') {
        const deadLocal = existing.record.host === localHost && !isPidAlive(existing.record.pid);
        const expired = Date.now() - existing.record.acquiredAtMs >= RECLAIM_LOCK_STALE_MS;
        if ((deadLocal || expired) && staleCleanups < 5) {
          staleCleanups += 1;
          await unlinkWithRetry(reclaimFile, { maxAttempts: 4, retryDelayMs: 20 }).catch(
            () => undefined,
          );
          continue;
        }
      } else if (existing.kind === 'empty' || existing.kind === 'corrupt') {
        const ageMs = existing.mtimeMs === null ? 0 : Date.now() - existing.mtimeMs;
        if (ageMs >= RECLAIM_LOCK_CORRUPT_GRACE_MS && staleCleanups < 5) {
          staleCleanups += 1;
          await unlinkWithRetry(reclaimFile, { maxAttempts: 4, retryDelayMs: 20 }).catch(
            () => undefined,
          );
          continue;
        }
      }

      if (Date.now() >= deadline) {
        return { acquired: false };
      }
      await defaultSleep(RECLAIM_LOCK_POLL_MS);
      continue;
    }

    let wrote = false;
    try {
      await handle.writeFile(`${JSON.stringify(record)}\n`, { encoding: 'utf8' });
      wrote = true;
    } finally {
      await handle.close().catch(() => undefined);
      if (!wrote) {
        await unlinkWithRetry(reclaimFile, { maxAttempts: 4, retryDelayMs: 20 }).catch(
          () => undefined,
        );
      }
    }
    acquiredToken = record.token;
  }

  try {
    const value = await fn();
    return { acquired: true, value };
  } finally {
    await releaseReclaimLock(reclaimFile, acquiredToken);
  }
}

type StaleReclaimResult = 'acquired' | 'kept' | 'absent' | 'transient';

/**
 * 在 `${mutexFile}.reclaim.lock` 保护下复核陈旧/损坏子锁并用临时文件原子就地替换，
 * 全程保持 `mutexFile` 存在（零空窗期），直接接管所有权而不惊动并发新获锁的存活持有者。
 */
async function tryAcquireStaleSessionMutex(
  mutexFile: string,
  candidate: SessionWriteMutexRecord,
  shouldReclaim: (current: SessionMutexReadState) => boolean,
): Promise<StaleReclaimResult> {
  const locked = await withReclaimLock(mutexFile, async (): Promise<StaleReclaimResult> => {
    let current: SessionMutexReadState = { kind: 'transient' };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      current = await readSessionMutexFile(mutexFile);
      if (current.kind !== 'transient') break;
      await defaultSleep(20);
    }
    if (current.kind === 'absent') return 'absent';
    if (current.kind === 'transient' || current.kind === 'unreadable') return 'transient';
    if (!shouldReclaim(current)) return 'kept';

    const candidateTmp = `${mutexFile}.candidate-${process.pid}-${randomBytes(6).toString('hex')}.tmp`;
    let renamed = false;
    let handle: FileHandle | null = null;
    try {
      handle = await open(candidateTmp, 'wx');
      await handle.writeFile(`${JSON.stringify(candidate, null, 2)}\n`, { encoding: 'utf8' });
      await handle.close();
      handle = null;
      await renameWithRetry(candidateTmp, mutexFile, { maxAttempts: 8, retryDelayMs: 25 });
      renamed = true;
      return 'acquired';
    } catch (error) {
      const code = errnoCode(error);
      if (code !== null && TRANSIENT_FS_CODES.has(code)) {
        return 'transient';
      }
      throw error;
    } finally {
      if (handle !== null) {
        await handle.close().catch(() => undefined);
      }
      if (!renamed) {
        await unlinkWithRetry(candidateTmp, { maxAttempts: 8, retryDelayMs: 25 }).catch(
          () => undefined,
        );
      }
    }
  });
  return locked.acquired ? locked.value : 'transient';
}

async function releaseSessionWriteMutex(file: string, expectedToken: string): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const precheck = await readSessionMutexFile(file);
    if (precheck.kind === 'absent') return;
    if (precheck.kind === 'valid' && precheck.record.token !== expectedToken) return;

    const locked = await withReclaimLock(file, async () => {
      for (let readAttempt = 0; readAttempt < 5; readAttempt += 1) {
        const current = await readSessionMutexFile(file);
        if (current.kind === 'absent') return 'done' as const;
        if (current.kind === 'transient') {
          await defaultSleep(20);
          continue;
        }
        if (current.kind === 'valid' && current.record.token === expectedToken) {
          await unlinkWithRetry(file, { maxAttempts: 8, retryDelayMs: 50 });
        }
        return 'done' as const;
      }
      return 'retry' as const;
    });
    if (locked.acquired && locked.value === 'done') {
      return;
    }
    await defaultSleep(25);
  }
}

/** 同会话并发写入子锁参数（作用于 `<root>/.txn/session-write.lock`，绝不触碰项目 `.lock`）。 */
export interface SessionWriteMutexOptions {
  /** 当前复用的会话 ID（供子锁记录归属诊断，缺省写入 `'session'`）。 */
  readonly sessionId?: string | undefined;
  /** 等待获取子锁的超时毫秒数，默认 30_000ms。 */
  readonly waitTimeoutMs?: number | undefined;
  /** 等待轮询间隔毫秒数，默认 25ms。 */
  readonly pollIntervalMs?: number | undefined;
  /** 子锁陈旧阈值毫秒数（同主机已死 PID 立即视为陈旧），默认 60_000ms。 */
  readonly staleMs?: number | undefined;
  /** 可注入时钟与睡眠，便于单测确定性验证。 */
  readonly now?: (() => number) | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
}

/**
 * 在同一 `mode: 'session'` 会话内跨进程串行化短命写操作（V-19）。
 *
 * 独占创建 `<root>/.txn/session-write.lock`（OS 级 `'wx'`），防止共享 `--session` /
 * `PSB_SESSION_ID` 的并行 CLI 进程或同进程并发任务在 `content/assets.json` 等文件上发生
 * 读-改-写丢失更新。仅管理 `.txn/` 下的短命写互斥子锁，严格不触碰项目 `.lock`（红线 7）。
 * 同一异步调用链内对同一项目根重入时直接放行，避免嵌套调用自死锁。
 */
export async function withSessionWriteMutex<T>(
  root: string,
  options: SessionWriteMutexOptions,
  fn: () => Promise<T>,
): Promise<Result<T>> {
  const rootKey = normalizeRootKey(root);
  const activeRoots = activeSessionMutexRoots.getStore();
  if (activeRoots?.has(rootKey) === true) {
    return { ok: true, value: await fn() };
  }

  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const waitTimeoutMs =
    options.waitTimeoutMs !== undefined &&
    Number.isFinite(options.waitTimeoutMs) &&
    options.waitTimeoutMs >= 0
      ? options.waitTimeoutMs
      : DEFAULT_SESSION_MUTEX_WAIT_MS;
  const pollIntervalMs =
    options.pollIntervalMs !== undefined &&
    Number.isFinite(options.pollIntervalMs) &&
    options.pollIntervalMs >= 1
      ? options.pollIntervalMs
      : DEFAULT_SESSION_MUTEX_POLL_MS;
  const staleMs =
    options.staleMs !== undefined && Number.isFinite(options.staleMs) && options.staleMs >= 1
      ? options.staleMs
      : DEFAULT_SESSION_MUTEX_STALE_MS;

  const mutexFile = sessionWriteMutexPath(root);
  const localHost = hostname();
  const sessionId = options.sessionId ?? 'session';
  const deadline = now() + waitTimeoutMs;

  await mkdir(dirname(mutexFile), { recursive: true });

  let acquiredRecord: SessionWriteMutexRecord | null = null;
  let staleReclaims = 0;

  while (acquiredRecord === null) {
    const acquiredAtMs = now();
    const candidate: SessionWriteMutexRecord = {
      pid: process.pid,
      host: localHost,
      sessionId,
      token: randomBytes(8).toString('hex'),
      acquiredAt: new Date(acquiredAtMs).toISOString(),
      acquiredAtMs,
    };

    let handle: FileHandle;
    try {
      handle = await open(mutexFile, 'wx');
    } catch (error) {
      const code = errnoCode(error);
      if (code !== 'EEXIST' && (code === null || !TRANSIENT_FS_CODES.has(code))) {
        throw error;
      }

      const contender = await readSessionMutexFile(mutexFile);
      if (contender.kind === 'absent') {
        continue;
      }

      if (contender.kind === 'valid') {
        const deadLocal = contender.record.host === localHost && !isPidAlive(contender.record.pid);
        const expired = now() - contender.record.acquiredAtMs >= staleMs;
        if ((deadLocal || expired) && staleReclaims < 5) {
          staleReclaims += 1;
          const outcome = await tryAcquireStaleSessionMutex(mutexFile, candidate, (current) => {
            if (current.kind !== 'valid') return false;
            if (current.record.token === contender.record.token) return true;
            const currentDeadLocal =
              current.record.host === localHost && !isPidAlive(current.record.pid);
            const currentExpired = now() - current.record.acquiredAtMs >= staleMs;
            return currentDeadLocal || currentExpired;
          });
          if (outcome === 'acquired') {
            acquiredRecord = candidate;
            break;
          }
          if (outcome === 'absent' || outcome === 'kept') {
            continue;
          }
        }
        if (now() >= deadline) {
          return {
            ok: false,
            diagnostics: [
              lockConflictDiagnostic(mutexFile, contender.record.pid, contender.record.host),
            ],
          };
        }
      } else if (contender.kind === 'empty' || contender.kind === 'corrupt') {
        const corruptGraceMs = Math.min(staleMs, CORRUPT_SESSION_MUTEX_GRACE_MS);
        const ageMs =
          contender.mtimeMs === null ? 0 : Math.max(Date.now(), now()) - contender.mtimeMs;
        if (ageMs >= corruptGraceMs && staleReclaims < 5) {
          staleReclaims += 1;
          const outcome = await tryAcquireStaleSessionMutex(mutexFile, candidate, (current) => {
            if (current.kind !== 'empty' && current.kind !== 'corrupt') return false;
            if (current.mtimeMs === null) return false;
            return Math.max(Date.now(), now()) - current.mtimeMs >= corruptGraceMs;
          });
          if (outcome === 'acquired') {
            acquiredRecord = candidate;
            break;
          }
          if (outcome === 'absent' || outcome === 'kept') {
            continue;
          }
        }
        if (now() >= deadline) {
          return {
            ok: false,
            diagnostics: [lockConflictDiagnostic(mutexFile, 0, 'contended')],
          };
        }
      } else if (now() >= deadline) {
        return {
          ok: false,
          diagnostics: [lockConflictDiagnostic(mutexFile, 0, 'contended')],
        };
      }

      const remaining = deadline - now();
      await sleep(Math.min(pollIntervalMs, Math.max(1, remaining)));
      continue;
    }

    let wrote = false;
    try {
      await handle.writeFile(`${JSON.stringify(candidate, null, 2)}\n`, { encoding: 'utf8' });
      wrote = true;
    } finally {
      await handle.close().catch(() => undefined);
      if (!wrote) {
        await withReclaimLock(mutexFile, async () => {
          const current = await readSessionMutexFile(mutexFile);
          if (current.kind === 'empty' || current.kind === 'corrupt') {
            await unlinkWithRetry(mutexFile, { maxAttempts: 8, retryDelayMs: 25 }).catch(
              () => undefined,
            );
          }
        }).catch(() => undefined);
      }
    }
    acquiredRecord = candidate;
  }

  const nextRoots = new Set(activeRoots ?? []);
  nextRoots.add(rootKey);
  try {
    const value = await activeSessionMutexRoots.run(nextRoots, fn);
    return { ok: true, value };
  } finally {
    try {
      await releaseSessionWriteMutex(mutexFile, acquiredRecord.token);
    } catch {
      // 释放子锁时绝不从 finally 抛错掩盖 fn() 的返回值或原始异常。
    }
  }
}

/**
 * 获取 `.txn/session-write.lock` 后再次复核项目 `.lock` 仍属于当前 `sessionId` 才执行 `fn`，
 * 防止排队等待子锁期间 `.lock` 被释放或由 `process` / 其他会话接管后发生并发写入（A-2）。
 */
async function runInSessionWriteMutex<T>(
  root: string,
  sessionId: string,
  fn: () => Promise<T>,
): Promise<Result<T>> {
  type GuardedOutcome =
    | { readonly kind: 'ok'; readonly value: T }
    | { readonly kind: 'rejected'; readonly diagnostics: Diagnostic[] };

  const mutexResult = await withSessionWriteMutex<GuardedOutcome>(
    root,
    { sessionId },
    async (): Promise<GuardedOutcome> => {
      const recheck = await readLockInfo(root);
      if (!recheck.ok) {
        return { kind: 'rejected', diagnostics: recheck.diagnostics };
      }
      const current = recheck.value;
      if (current === null || current.mode !== 'session' || current.sessionId !== sessionId) {
        return {
          kind: 'rejected',
          diagnostics: [
            lockConflictDiagnostic(
              lockFilePath(root),
              current?.pid ?? 0,
              current?.host ?? 'released',
            ),
          ],
        };
      }
      return { kind: 'ok', value: await fn() };
    },
  );

  if (!mutexResult.ok) {
    return { ok: false, diagnostics: mutexResult.diagnostics };
  }
  if (mutexResult.value.kind === 'rejected') {
    return { ok: false, diagnostics: mutexResult.value.diagnostics };
  }
  return { ok: true, value: mutexResult.value.value };
}

/**
 * 持锁执行一段写操作（packages.md §5.2 `withProjectLock`）。
 *
 * 与 §5.2 签名的差异：多一个 `context` 参数。内核在运行时拿不到自己的 `appVersion`
 * （读进程参数、读自身 `package.json` 都属上层特权，见 G5 契约测试），而 `appVersion`
 * 是 G2-11 的必填字段，只能由上层（apps / skill-cli）传入。
 *
 * 释放规则（严格照 §4.1 / §4.4）：
 * - `mode: 'process'`（默认）：`fn` 返回或抛错后释放。进程被中断（Ctrl-C / 强杀 / 断电）
 *   时这个 `finally` 根本不会执行，锁留在磁盘上——这正是 M09-R03 要求的行为；
 * - `mode: 'session'`：**永不**在 `fn` 结束后释放。只有 `session end` 或人工 force-unlock
 *   才放人（§4.2 第 3 步：同 sessionId 重入时复用项目 `.lock`，并经 `.txn/session-write.lock`
 *   短命互斥子锁串行化并行写操作，避免丢失更新）。
 */
export async function withProjectLock<T>(
  root: string,
  context: LockContext,
  fn: () => Promise<T>,
): Promise<Result<T>> {
  const mode: LockMode = context.mode ?? 'process';
  const existing = await readLockInfo(root);
  if (!existing.ok) return { ok: false, diagnostics: existing.diagnostics };

  const holder = existing.value;
  if (holder !== null) {
    const reuseOwnSession =
      mode === 'session' &&
      context.sessionId !== undefined &&
      holder.mode === 'session' &&
      holder.sessionId === context.sessionId;
    if (reuseOwnSession && context.sessionId !== undefined) {
      return runInSessionWriteMutex(root, context.sessionId, fn);
    }

    return {
      ok: false,
      diagnostics: [lockConflictDiagnostic(lockFilePath(root), holder.pid, holder.host)],
    };
  }

  const record = buildLockRecord(context, mode);
  let acquireResult: ExclusiveLockAcquireResult;
  try {
    acquireResult = await acquireLockFileExclusive(root, record);
  } catch (error) {
    throw new Error(`failed to write .lock: ${errorMessage(error)}`, { cause: error });
  }
  if (!acquireResult.acquired) {
    if (!acquireResult.existing.ok) {
      return { ok: false, diagnostics: acquireResult.existing.diagnostics };
    }
    const winner = acquireResult.existing.value;
    if (winner !== null) {
      const reuseWinnerSession =
        mode === 'session' &&
        context.sessionId !== undefined &&
        winner.mode === 'session' &&
        winner.sessionId === context.sessionId;
      if (reuseWinnerSession && context.sessionId !== undefined) {
        return runInSessionWriteMutex(root, context.sessionId, fn);
      }
      return {
        ok: false,
        diagnostics: [lockConflictDiagnostic(lockFilePath(root), winner.pid, winner.host)],
      };
    }
    return {
      ok: false,
      diagnostics: [lockConflictDiagnostic(lockFilePath(root), 0, 'contended')],
    };
  }

  if (mode === 'session' && context.sessionId !== undefined) {
    return runInSessionWriteMutex(root, context.sessionId, fn);
  }

  let keepLock = false;
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    // 调用方可以显式要求保留锁（例如首提交已写入但状态无法确认）：错误对象上带
    // `keepLock: true` 时，不释放本轮写入的锁；外部替换的锁同样不会被这里删除。
    keepLock = (error as { keepLock?: unknown } | null)?.keepLock === true;
    throw error;
  } finally {
    if (mode === 'process' && !keepLock) {
      try {
        await releaseOwnLock(root, record);
      } catch {
        // Windows AV/watcher 持续占用时绝不从 finally 抛错掩盖 fn() 的返回值或原始异常（V-09）。
      }
    }
  }
}

/**
 * 锁的语义分类（skill-commands.md §3.5 / §4.5）。
 *
 * 只描述、不动作。陈旧锁的判据只有「mode 是 session 且 pid 已不存活」这一条——
 * 不设时间阈值、不做心跳、不读 mtime 判活（§4.5 明写）。
 */
export function describeLock(lock: LockInfo | null, sessionId?: string): LockDescription {
  if (lock === null) return { kind: 'none', pidAlive: false, safeToUnlock: false };

  const pidAlive = isPidAlive(lock.pid);
  if ((lock.mode ?? 'process') === 'process') {
    return { kind: 'process', pidAlive, safeToUnlock: false };
  }
  if (sessionId !== undefined && lock.sessionId === sessionId) {
    return { kind: 'session-mine', pidAlive, safeToUnlock: false };
  }
  // session 模式：pid 不存活才允许人工解除；pid 存活时只给只读，解除按钮必须禁用。
  return { kind: 'session-other', pidAlive, safeToUnlock: !pidAlive };
}

/**
 * 读取并完整描述当前项目 `.lock` 状态（供 Studio 与 MCP 只读展示及强制解锁门禁消费）。
 *
 * 严格只读：不自动清理、不延长租期、不改写磁盘上的 `.lock`。
 * `safeToForceUnlock` 与 `describeLock` 严格同源：仅当 `.lock` 可读、`mode === 'session'`
 * 且持有进程已不存活（`!pidAlive`）时可为 true；`unparsable` / `process` / 存活会话恒为 false。
 */
export async function describeLockState(
  root: string,
  sessionId?: string,
): Promise<Result<LockDescribeResult>> {
  const read = await readLockInfo(root);
  if (!read.ok) {
    return {
      ok: true,
      value: {
        kind: 'unparsable',
        pidAlive: false,
        safeToUnlock: false,
        safeToForceUnlock: false,
        lock: null,
        readable: false,
      },
    };
  }

  const lock = read.value;
  if (lock === null) {
    return {
      ok: true,
      value: {
        kind: 'none',
        pidAlive: false,
        safeToUnlock: false,
        safeToForceUnlock: false,
        lock: null,
        readable: true,
      },
    };
  }

  const desc = describeLock(lock, sessionId);
  return {
    ok: true,
    value: {
      kind: desc.kind,
      pidAlive: desc.pidAlive,
      safeToUnlock: desc.safeToUnlock,
      safeToForceUnlock: desc.safeToUnlock,
      lock,
      readable: true,
    },
  };
}

/**
 * 写权限判定（skill-commands.md §3.5 / §4.2 的判定顺序）。
 *
 * 只管判定，不做任何写动作。`schemaVersion` 过高 → `blockedBy: 'version'`；
 * 有锁且不是自己的 session → `blockedBy: 'lock'`。**第 5、6 步都不看 pid 是否存活**：
 * 存活与否只影响「能不能人工解除」，不影响「能不能写」。
 *
 * 注意（P3-01）：`purpose` 缺省 `'project'` 仅放行 v1 站点（`SUPPORTED_SCHEMA_VERSION = 1`），
 * 既有 v1 边界门禁与测试依赖此默认行为；v2 站点调用方必须显式传入 `'block-project'` 或 `'block-artifacts'`。
 */
export async function resolveWritePermission(
  root: string,
  sessionId?: string,
  purpose: 'project' | 'block-artifacts' | 'block-project' = 'project',
): Promise<Result<WritePermission>> {
  const version = await readSchemaVersion(root);
  const supported = purpose === 'project' ? SUPPORTED_SCHEMA_VERSION : 2;
  if (version !== null && version > supported) {
    return { ok: true, value: { writable: false, blockedBy: 'version', lock: null } };
  }
  if (purpose !== 'project') {
    let document: Awaited<ReturnType<typeof readProjectDocument>>;
    try {
      document = await readProjectDocument(root);
    } catch {
      return { ok: true, value: { writable: false, blockedBy: 'version', lock: null } };
    }
    if (!document.ok || document.value.kind !== 'v2') {
      return { ok: true, value: { writable: false, blockedBy: 'version', lock: null } };
    }
  }

  const lock = await readLockInfo(root);
  if (!lock.ok) return { ok: false, diagnostics: lock.diagnostics };

  const holder = lock.value;
  if (holder === null) {
    return { ok: true, value: { writable: true, blockedBy: 'none', lock: null } };
  }

  const mine =
    (holder.mode ?? 'process') === 'session' &&
    sessionId !== undefined &&
    holder.sessionId === sessionId;
  if (mine) {
    return { ok: true, value: { writable: true, blockedBy: 'none', lock: holder } };
  }

  return { ok: true, value: { writable: false, blockedBy: 'lock', lock: holder } };
}
