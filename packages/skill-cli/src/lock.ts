/**
 * 写权限的 CLI 侧用法（`skill-commands.md` §3.5 / §4.2 / §4.6）。
 *
 * **判断只有一份实现**：`project-io` 的 `resolveWritePermission`。本文件不重新判断锁，
 * 只做三件契约要求 CLI 做的事：
 * 1. 按 §4.2 的顺序调它（版本门 → 锁）；
 * 2. `--wait` 的有界等待（只读锁，不写锁、不改 mtime，§4.6）；
 * 3. 把 `WritePermission` 的 `blockedBy` 翻成 `locked` / `version` 两种失败（§3.4）。
 *
 * §6 的「可重入」也落在这里：一条命令**只取一次锁**，真正落盘前由 `assertStillWritable` 做
 * **只读复查**（重新读 `.lock` 确认持有者仍是自己），不二次抢锁（D-091）。
 */

import type { LockInfo, WritePermission } from '@psb/project-io';
import {
  readLockInfo,
  resolveWritePermission,
  withProjectLock,
  type LockContext,
} from '@psb/project-io';

import { lockedError, preconditionError, type CliFailure } from './errors.js';
import type { LockSnapshot } from './envelope.js';

/** §4.6：轮询间隔固定 500ms，且只读锁。 */
export const LOCK_POLL_MS = 500;

/** 默认锁模式（§4.1：缺省 `process`）。 */
export type LockModeLike = 'process' | 'session';

/** `LockInfo` → 信封里的锁快照：**丢掉 `task`**（§3.4 / §4.1）。 */
export function toLockSnapshot(lock: LockInfo): LockSnapshot {
  return {
    pid: lock.pid,
    host: lock.host,
    startedAt: lock.startedAt,
    appVersion: lock.appVersion,
    mode: lock.mode ?? 'process',
    ...(lock.sessionId === undefined ? {} : { sessionId: lock.sessionId }),
  };
}

/** 权限 → 失败（`blockedBy` 直接决定退出码 3 / 6，§3.5）。 */
export function failureForPermission(permission: WritePermission): CliFailure | null {
  if (permission.writable) {
    return null;
  }
  if (permission.blockedBy === 'version') {
    // §3.4 的 `version` 载荷要 `{found, supported}`，而 `WritePermission` 只带 `blockedBy`。
    // 正常路径上版本门由调用方先跑（`versionGate`）并回真正的 6；能走到这里说明两次读之间
    // `project.json` 被换掉了。此时不编造 found（`Number.NaN` 会变成 JSON 的 `null`），
    // 按「状态在脚下变了」报 precondition / invalid-state，让调用方重读。
    return preconditionError('invalid-state');
  }
  // §4.2 第 4 步：`.lock` 在但读不出来，按「被占用」处理，退出码同样是 3。
  return lockedError(permission.lock === null ? null : toLockSnapshot(permission.lock));
}

export interface WaitOptions {
  readonly purpose?: 'block-artifacts' | 'block-project';
  /** `--wait` 秒数（0–300，已由参数层校验）。 */
  readonly waitSeconds: number;
  /** 注入是为了测试不真的睡 500ms 乘 N 次。 */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 等锁（§4.6）：只读 `.lock`，绝不写、绝不改 mtime、绝不删除。
 *
 * 超时回 `locked`，不是 `env`，也不是 `precondition`——晚到的人就是被锁挡住了。
 */
export async function waitForWritable(
  root: string,
  sessionId: string | undefined,
  options: WaitOptions,
): Promise<WritePermission> {
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const deadline = now() + options.waitSeconds * 1000;

  let permission = unwrap(await resolveWritePermission(root, sessionId, options.purpose));
  while (!permission.writable && now() < deadline) {
    await sleep(LOCK_POLL_MS);
    permission = unwrap(await resolveWritePermission(root, sessionId, options.purpose));
  }
  return permission;
}

function unwrap(result: Awaited<ReturnType<typeof resolveWritePermission>>): WritePermission {
  if (!result.ok) {
    // 读锁失败（不可读/不可解析）在 §4.2 里等同「被占用」，不是环境错误。
    return { writable: false, blockedBy: 'lock', lock: null };
  }
  return result.value;
}

/**
 * 取锁并执行 `fn`；`fn` 内部若失败，锁照样按模式释放（`process`）或保留（`session`）。
 *
 * `session` 且 `sessionId` 与持有者一致时**不取也不放**（§4.2 第 3 步）。
 */
export async function withWriteLock<T>(
  root: string,
  context: LockContext,
  options: WaitOptions,
  fn: () => Promise<T>,
): Promise<
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: CliFailure }
> {
  const permission = await waitForWritable(root, context.sessionId, options);
  if (!permission.writable) {
    return {
      ok: false,
      failure: failureForPermission(permission) ?? preconditionError('invalid-state'),
    };
  }

  // 已有、且是本会话的 session 锁：直接执行，不重复取（§4.2 第 3 步）。
  if (permission.lock !== null) {
    return { ok: true, value: await fn() };
  }

  const locked = await withProjectLock(root, { ...context, mode: context.mode ?? 'process' }, fn);
  if (!locked.ok) {
    return { ok: false, failure: await lockedErrorFromRead(root) };
  }
  return { ok: true, value: locked.value };
}

/**
 * `withProjectLock` 只回一条诊断，不回锁记录；这里补读一次拿原始快照（只读，不删不改）。
 *
 * §3.4 的 `locked` 载荷是「原始记录快照」；读不出来（不可读/不可解析）时**不伪造**一个
 * pid/host，改回 `lock: null` + `lockReadable: false`——退出码仍是 3（§4.2 第 4 步）。
 */
async function lockedErrorFromRead(root: string): Promise<CliFailure> {
  const read = await readLockInfo(root);
  if (read.ok && read.value !== null) {
    return lockedError(toLockSnapshot(read.value));
  }
  return lockedError(null);
}

/** §6 可重入：落盘前再确认一次仍然可写。 */
export async function assertStillWritable(
  root: string,
  sessionId: string | undefined,
  purpose?: 'project' | 'block-artifacts' | 'block-project',
): Promise<CliFailure | null> {
  const permission = unwrap(await resolveWritePermission(root, sessionId, purpose));
  return permission.writable
    ? null
    : (failureForPermission(permission) ?? preconditionError('invalid-state'));
}
