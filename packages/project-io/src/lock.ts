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

import { mkdir, open, readFile, rm, type FileHandle } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname } from 'node:path';

import { errorMessage } from './atomic.js';
import { lockFilePath } from './paths.js';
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
 * - 存在但不可读 / 不是 JSON / 缺字段 → `ok: false`，带 `git.lock_conflict`
 *   （G2-14：锁文件损坏或不可读时按「有锁」处理，不能当成没有锁）。
 */
export async function readLockInfo(root: string): Promise<Result<LockInfo | null>> {
  const file = lockFilePath(root);

  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, value: null };
    return { ok: false, diagnostics: [lockConflictDiagnostic(file, 0, 'unreadable')] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith(BOM) ? text.slice(BOM.length) : text);
  } catch {
    return { ok: false, diagnostics: [lockConflictDiagnostic(file, 0, 'unparsable')] };
  }

  const info = parseLockInfo(parsed);
  if (info === null)
    return { ok: false, diagnostics: [lockConflictDiagnostic(file, 0, 'unparsable')] };

  return { ok: true, value: info };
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
      await rm(file, { force: true }).catch(() => undefined);
    }
  }
  return { acquired: true };
}

/**
 * 只删「确认是自己刚写的那把锁」。
 *
 * 比对 pid + host + startedAt：三者相同才认为还是自己那条记录（startedAt 精确到毫秒，
 * 同一进程同一毫秒重入的概率可以忽略）。读不出当前锁时**不删**——宁可留一把陈旧锁
 * 让人看见，也不误删别人正在用的锁。
 */
async function releaseOwnLock(root: string, expected: LockInfo): Promise<void> {
  const current = await readLockInfo(root);
  if (!current.ok || current.value === null) return;
  const holder = current.value;
  if (holder.pid !== expected.pid || holder.host !== expected.host) return;
  if (holder.startedAt !== expected.startedAt) return;
  await rm(lockFilePath(root), { force: true });
}

/**
 * 仅当当前 `.lock` 的 pid、host、startedAt 与 sessionId 与预期完全一致时才删除，
 * 避免解除锁检查与删除之间的并发窗口误删新持有者的锁。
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
  await rm(lockFilePath(root), { force: true });
  return true;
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
 *   才放人（§4.2 第 3 步：同 sessionId 重入时直接复用，不取也不释放）。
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
    if (reuseOwnSession) return { ok: true, value: await fn() };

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

  let keepLock = false;
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    // 调用方可以显式要求保留锁（例如首提交已写入但状态无法确认）：错误对象上带
    // `keepLock: true` 时，不释放本轮写入的锁；外部替换的锁同样不会被这里删除。
    keepLock = (error as { keepLock?: unknown } | null)?.keepLock === true;
    throw error;
  } finally {
    if (mode === 'process' && !keepLock) await releaseOwnLock(root, record);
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
