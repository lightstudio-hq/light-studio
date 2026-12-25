/**
 * `psb session` 的四个动作（skill-commands.md §4.3 / §4.5 / §5.5）。
 *
 * 四条命令的共同点：锁一旦被人拿在手里，程序只负责把事实说清、把状态改对，不替人猜。
 * - `begin` **不幂等**（§4.3 约定 3）：已有锁时第二次录入必须退出码 3，不许当成「已经开好了」；
 * - `status` 只陈述事实（模式、持有者、pid 是否存活、记录读不读得出来），**不判断陈旧**（§4.5）；
 * - `end` 要求 `sessionId` 完全匹配（§4.3），不匹配就退出码 3，且一个字节都不删；
 * - `force-unlock` 必须带 `--ack-i-checked`，删掉的原内容原样交还——它不留副本（§4.3 约定 4）。
 *
 * 「能不能写」的判断只有 `resolveWritePermission` 一份实现（§4.2），这里只负责把它翻译成
 * `psb session` 的语义，绝不自己再走一遍 §4.2 的六步顺序。stdout 只放信封（§3.2），
 * 所以下面所有人读的文字都走 `deps.stderr`，并且受 `--quiet` 抑制（§3.1）。
 */

import { readFile, rm } from 'node:fs/promises';
import { hostname } from 'node:os';

import {
  SUPPORTED_SCHEMA_VERSION,
  acquireLockFileExclusive,
  isPidAlive,
  isProjectRoot,
  lockFilePath,
  readLockInfo,
  readSchemaVersion,
  releaseLockIfMatches,
  resolveWritePermission,
  type ExclusiveLockAcquireResult,
  type LockInfo,
} from '@psb/project-io';

import type { GlobalArgs, SessionArgs } from '../args.js';
import {
  envError,
  lockedError,
  preconditionError,
  readonlyError,
  usageError,
  type CliFailure,
} from '../errors.js';
import type { LockSnapshot } from '../envelope.js';
import { toLockSnapshot, waitForWritable } from '../lock.js';
import { versionGate } from '../project.js';
import { finishAiSession } from '../session-lifecycle.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

/** 与 `main` 的调用处同形（args.ts 已经解析完）；抽成别名只为让四个动作不必重复这串内联类型。 */
type SessionInput = { readonly global: GlobalArgs; readonly session: SessionArgs };

/** 交出去的锁记录（§5.5）：永远带 `mode`，`task` 只回给持有者本人。 */
interface VisibleLock extends LockSnapshot {
  readonly task?: string;
}

/**
 * `psb session`（§5.5）。四个动作的退出码各不相同，交给各自的函数决定，这里不做二次改判。
 */
export async function runSession(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs; readonly session: SessionArgs },
): Promise<CommandOutcome> {
  switch (input.session.action) {
    case 'begin':
      return runBegin(ctx, input);
    case 'status':
      return runStatus(ctx, input);
    case 'end':
      return runEnd(ctx, input);
    case 'force-unlock':
      return runForceUnlock(ctx, input);
  }
}

/**
 * `session begin`：新建一把会话锁（§4.3）。退出码只有 0 / 2 / 3 / 6。
 */
async function runBegin(ctx: CommandContext, input: SessionInput): Promise<CommandOutcome> {
  const root = input.global.root;

  // §4.3 的前置只要求 `project.json` **存在**；内容合法不合法归 `check` 管（§5.2），
  // 在这里另立一道「顺便校验一下」的门只会让两个命令对同一件事给出不同结论。
  if (!(await isProjectRoot(root))) {
    return failed(preconditionError('not-a-project', root));
  }

  // §4.2 第 1 步：版本门先于一切（退出码 6）。schema 比程序新时拒绝写入，否则会写坏别人的项目。
  const schemaVersion = await readSchemaVersion(root);
  const purpose = schemaVersion === 2 ? ('block-project' as const) : undefined;
  const gate = purpose === undefined ? await versionGate(root) : null;
  if (gate !== null) {
    return failed(gate);
  }

  // §4.6：`--wait` 只对写命令有效，等待期间只读锁。等锁只有 `waitForWritable` 一份实现，
  // 但它遵循 §4.2 第 3 步——会把「本会话自己的 session 锁」判成可写；而 §4.3 约定 3 要求
  // 第二次 `begin` 一律退出码 3。所以下面还必须单独确认「锁记录已经真的不在了」。
  const permission = await waitForWritable(root, input.global.session, {
    waitSeconds: input.global.waitSeconds,
    ...(purpose === undefined ? {} : { purpose }),
    now: () => ctx.deps.now().getTime(),
  });

  if (!permission.writable) {
    if (permission.blockedBy === 'version') {
      // 版本门上面已经过了一遍，走到这里只可能是两次读之间文件被改；重新读一次拿真实数字，
      // 读不出来就按「状态在脚下变了」处理，而不是编一个 found。
      return failed((await versionGate(root)) ?? preconditionError('invalid-state'));
    }
    return failed(denialForLock(permission.lock));
  }

  // §4.3 约定 3：`begin` 不幂等。锁记录还在（哪怕持有者就是 `--session` 本人）一律退出码 3；
  // 允许覆盖会把先前持有者的身份悄悄踢掉，它后面的写入全部变成 locked，而人以为一切正常。
  if (permission.lock !== null) {
    return failed(lockedError(toLockSnapshot(permission.lock)));
  }

  const sessionId = ctx.deps.newId();
  const record: LockInfo = {
    pid: process.pid,
    host: hostname(),
    startedAt: ctx.deps.now().toISOString(),
    appVersion: ctx.deps.appVersion,
    mode: 'session',
    sessionId,
    // exactOptionalPropertyTypes：不写 `task: undefined`，没有任务时这个键根本不存在（G2-11）。
    ...(input.session.task === undefined ? {} : { task: input.session.task }),
  };

  let acquireResult: ExclusiveLockAcquireResult;
  try {
    acquireResult = await acquireLockFileExclusive(root, record);
  } catch (error) {
    return failed(envError({ reason: 'io-error', stderrTail: messageOf(error) }));
  }
  if (!acquireResult.acquired) {
    const winner = acquireResult.existing.ok ? acquireResult.existing.value : null;
    return failed(lockedError(winner === null ? null : toLockSnapshot(winner)));
  }

  say(ctx, input.global, `psb: 已写入 .lock（mode=session，sessionId=${sessionId}）\n`);
  say(ctx, input.global, `psb: 写命令请带 --session ${sessionId}\n`);
  // §4.3 约定 2：v1 不加 `--confirm`，复查这一步由**人**决定何时运行 `session end`。
  say(ctx, input.global, 'psb: 复查通过后由人运行 psb session end 释放这把锁\n');

  return succeeded({ sessionId, lock: toLockSnapshot(record), writable: true });
}

/**
 * `session status`：只读地报告锁的现状（§4.5）。除了 `--assert-writable` 拦住不可写，恒退出码 0。
 */
async function runStatus(ctx: CommandContext, input: SessionInput): Promise<CommandOutcome> {
  const root = input.global.root;
  const sessionId = input.global.session;

  // 事实与判定要分开取：`resolveWritePermission` 在版本门处短路（§4.2 第 1 步），那时它回的
  // `lock` 恒为 null，直接拿它当锁快照会把真实存在的 `.lock` 报成「没有锁」（§4.5 只输出事实）。
  // 反过来「可写性」仍然只听它的（§3.5），本文件不自己推 §4.2 的顺序。
  const lockRead = await readLockInfo(root);
  const schemaVersion = await readSchemaVersion(root);
  const purpose = schemaVersion === 2 ? ('block-project' as const) : ('project' as const);
  const permission = await resolveWritePermission(root, sessionId, purpose);

  const lock = lockRead.ok ? lockRead.value : null;
  // 锁读不出来就按有锁处理（§4.2 第 4 步），但那是写命令的退出码纪律；status 不改退出码，
  // 只把结论翻译成 `writable: false` / `blockedBy: 'lock'` 摆出来。
  const writable = permission.ok ? permission.value.writable : false;
  const blockedBy = permission.ok ? permission.value.blockedBy : 'lock';

  const value = {
    writable,
    blockedBy,
    lock: visibleLock(lock, sessionId),
    // 「没有锁」不算读失败；只有不可读 / 不是合法 JSON 才是 false。
    lockReadable: lockRead.ok,
    // 三态（§4.5）：无锁或读不出来 → null，其余看 pid 是否存活。它只是给解冻侧看的事实，
    // 不参与写权限判定，也不构成自动解锁的许可（§4.4：陈旧锁不自动清理）。
    lockPidAlive: lock === null ? null : isPidAlive(lock.pid),
    schemaVersion,
    supportedSchemaVersion: purpose === 'block-project' ? 2 : SUPPORTED_SCHEMA_VERSION,
    session: sessionId ?? null,
  };

  say(ctx, input.global, describeStatus(writable, blockedBy, lock, lockRead.ok));

  if (input.session.assertWritable && !writable) {
    // §5.5 只给 `session status` 这一个「断言可写」的开关。这里用 `readonly` 而不是 `locked`：
    // 退出码同为 3，但这是「调用方要求可写、现场不可写」的断言失败，不是「别人占着锁」的陈述；
    // 写成 locked 会让人以为有人在编辑，而真实原因可能是版本门或锁记录坏掉。
    return failed(readonlyError());
  }

  return succeeded(value);
}

/**
 * `session end`：按 `sessionId` 跑完收尾校验并释放锁（ADR-0109 / §4.3）。退出码 0（含本来就没锁）/ 1 / 2 / 3 / 4。
 */
async function runEnd(ctx: CommandContext, input: SessionInput): Promise<CommandOutcome> {
  const root = input.global.root;
  const sessionId = input.global.session;
  if (sessionId === undefined) {
    // 参数层已经拦过一次（§5.5：`--session` 必填），这里再拦一次是因为本模块的函数签名
    // 允许被直接调用；缺 id 的 `end` 绝不能落到「那删一把吧」的分支上。
    return failed(usageError({ arg: '--session', expected: '必填', received: '' }));
  }

  const outcome = await finishAiSession(root, {
    sessionId,
    deps: ctx.deps,
    noCommit: input.global.noCommit,
  });
  if (!outcome.ok) {
    return failed(outcome.failure);
  }
  if (!outcome.value.removed) {
    // §5.5：本来就没锁也算成功（幂等）。只有调用方需要知道这件事，回 `removed: false` 即可。
    say(ctx, input.global, 'psb: 没有 .lock，无需释放\n');
    return succeeded({ removed: false });
  }

  say(ctx, input.global, `psb: 已删除 .lock（mode=session，sessionId=${sessionId}）\n`);
  return succeeded({
    removed: true,
    sessionId,
    ...(outcome.value.commitId === null ? {} : { commitId: outcome.value.commitId }),
  });
}

/**
 * `session force-unlock`：人已经确认没有别的实例在编辑时的最后手段（§4.3）。
 * 退出码 0（含幂等）/ 2 / 4。
 */
async function runForceUnlock(ctx: CommandContext, input: SessionInput): Promise<CommandOutcome> {
  const root = input.global.root;

  // §4.3 约定 4：这是「人已确认没有别的实例在编辑」的一句自述，缺它就退出码 2。
  // v1 不再要 `--confirm`（约定 2），多一个参数只会让人以为程序还替他把了第二道关。
  if (!input.session.ackIChecked) {
    return failed(usageError({ arg: '--ack-i-checked', expected: '必填', received: '' }));
  }

  // 原始文本才是这里唯一可信的东西：锁可能根本解析不了，而「解析不了」正是最需要它的场合。
  // 所以先按文本读出来（§4.3 约定 4：本命令不留副本，原文就是证据）。
  const raw = await readRawLock(root);
  if (!raw.ok) {
    return failed(raw.failure);
  }
  if (raw.text === null) {
    say(ctx, input.global, 'psb: 没有 .lock，无需强制解锁\n');
    return succeeded({ removed: false });
  }

  // 只为在 value 里附一份结构化记录；读不出来就是 null，原文已经在 `raw.text` 里了。
  const parsed = await readLockInfo(root);
  const lock = parsed.ok && parsed.value !== null ? toLockSnapshot(parsed.value) : null;

  if (parsed.ok && parsed.value !== null) {
    try {
      const released = await releaseLockIfMatches(root, parsed.value);
      if (!released) {
        return failed(lockedError(lock));
      }
    } catch (error) {
      return failed(envFailureFor(error));
    }
  } else {
    const removeFailure = await removeLockFile(root);
    if (removeFailure !== null) {
      return failed(removeFailure);
    }
  }

  if (input.session.reason !== undefined) {
    // §5.5 只规定了 `--reason <key>` 这个参数，没规定它去哪儿。它是自由文本，和 `task` 一样
    // 不该被下游当结构化字段，所以进人读的那一行，不进 value——但也绝不静默丢弃。
    say(ctx, input.global, `psb: --reason：${input.session.reason}\n`);
  }

  const echoed = raw.text.endsWith('\n') ? raw.text : `${raw.text}\n`;
  // 删除成功之后才回显原文：删失败就报错，不让日志里出现「已解锁」而现场还锁着。
  say(ctx, input.global, `psb: 已强制删除 .lock；原内容如下（不留副本，§4.3 约定 4）：\n${echoed}`);

  // `contents` = 被删掉的锁原文（§4.3 约定 4：CLI 不留副本，所以必须交还给人）。
  // 字段名契约没写死，取「内容」的本义而不是 `echo`：调用方拿到的是**数据**，不是回显动作。
  return succeeded({ removed: true, contents: raw.text, lock });
}

/**
 * `WritePermission` 说「不可写」但给不出锁记录时怎么报。
 *
 * `resolveWritePermission` 只在「`.lock` 读不出来」时这么回（§4.2 第 4 步：按有锁处理），
 * 而 `locked` 的载荷是锁快照——没有原始记录就填不出来。这里沿用 `lock.ts:51-52` 的先例
 * 回 `invalid-state`，不捏造一个 pid/host 假快照：status 的 pid 事实全靠它，造一次后面全错。
 */
function denialForLock(lock: LockInfo | null): CliFailure {
  // `null` = 锁在但读不出来（§4.2 第 4 步）：退出码 3，载荷说明「读不出来」而不编造记录。
  return lockedError(lock === null ? null : toLockSnapshot(lock));
}

/**
 * 锁记录 → 交出去的样子（§5.5）。
 *
 * `mode` 缺省补 `'process'`（`toLockSnapshot` 负责，§4.1 向后兼容），`task` 只回给
 * 「`--session` 与记录里 `sessionId` 相等」的持有者本人：别人的 task 是自由文本，
 * 不该被当成全局广播的字段（§4.5 对可见性的要求与写锁时一致）。
 */
function visibleLock(lock: LockInfo | null, viewer: string | undefined): VisibleLock | null {
  if (lock === null) {
    return null;
  }
  const snapshot = toLockSnapshot(lock);
  const mine = lock.mode === 'session' && lock.sessionId !== undefined && lock.sessionId === viewer;
  return mine && lock.task !== undefined ? { ...snapshot, task: lock.task } : snapshot;
}

/**
 * `status` 的人读摘要：只陈述事实，不给「陈旧 / 可解除 / 建议强制解锁」的结论（§4.5）。
 * 唯一能说「安全」的地方是 `describeLock`，这里连近似判断都不做。
 */
function describeStatus(
  writable: boolean,
  blockedBy: string,
  lock: LockInfo | null,
  readable: boolean,
): string {
  const verdict = writable ? '可写' : `不可写（blockedBy=${blockedBy}）`;
  if (!readable) {
    return `psb: ${verdict}；.lock 在但读不出来（§4.2 第 4 步按「被占用」处理）\n`;
  }
  if (lock === null) {
    return `psb: ${verdict}；当前没有 .lock\n`;
  }
  const holder = [
    `mode=${lock.mode ?? 'process'}`,
    `pid=${lock.pid}`,
    `host=${lock.host}`,
    `startedAt=${lock.startedAt}`,
    ...(lock.sessionId === undefined ? [] : [`sessionId=${lock.sessionId}`]),
  ].join(', ');
  return `psb: ${verdict}；.lock 持有者：${holder}\n`;
}

/** 读 `.lock` 的结果：成功时 `text === null` 表示文件不存在（不是错误）。 */
type RawLockRead =
  | { readonly ok: true; readonly text: string | null }
  | { readonly ok: false; readonly failure: CliFailure };

/** 读 `.lock` 的原始文本；不存在回 `text: null`，其它 IO 失败回 `env`（退出码 4）。 */
async function readRawLock(root: string): Promise<RawLockRead> {
  try {
    return { ok: true, text: await readFile(lockFilePath(root), 'utf8') };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: true, text: null };
    }
    return { ok: false, failure: envFailureFor(error) };
  }
}

/** 删掉 `.lock`；成功回 null，失败回已经填好 `reason` 的 `env`（§5.5 的退出码 4）。 */
async function removeLockFile(root: string): Promise<CliFailure | null> {
  try {
    // `force: true`：删的瞬间文件已经被别人拿走了，目标状态已经达成，不必报错（§5.5 的幂等）。
    await rm(lockFilePath(root), { force: true });
    return null;
  } catch (error) {
    return envFailureFor(error);
  }
}

/** 写盘 / 删文件的失败 → §3.4 的 `env`：没权限与其它 IO 失败要分开，人能照着实情处理。 */
function envFailureFor(error: unknown): CliFailure {
  const code = (error as NodeJS.ErrnoException).code;
  const reason = code === 'EACCES' || code === 'EPERM' ? 'permission-denied' : 'io-error';
  return envError({ reason, stderrTail: messageOf(error) });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `--quiet` 只压 stderr 上的摘要与进度（§3.1）：stdout 与退出码一律照旧。 */
function say(ctx: CommandContext, global: GlobalArgs, text: string): void {
  if (global.quiet) {
    return;
  }
  ctx.deps.stderr(text);
}
