/**
 * AI 会话接管与收尾生命周期编排（ADR-0109）。
 *
 * 协调 `@psb/project-io`（锁与焦点）、`@psb/git-service`（确定性交接/收尾提交）
 * 与 `runCheck`（快速仓储校验）：
 * - `preTakeoverCleanup`：接管前检查 `.drafts/` 与未解决冲突，将人类未提交修改自动保存为规范检查点；
 * - `beginAiSession`：先跑 `preTakeoverCleanup` 再写入带 `clientName` 的会话锁；
 * - `finishAiSession`：校验 `sessionId`、执行快速校验（有阻塞错误绝不释放锁）、提交脏改动并删除 `.lock`。
 */

import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { hostname } from 'node:os';

import {
  createGitService,
  formatCommitMessage,
  gitIndexLockPath,
  gitStatus,
  runGit,
} from '@psb/git-service';
import {
  acquireLockFileExclusive,
  draftsDirPath,
  gitDirPath,
  isProjectRoot,
  readLockInfo,
  readSchemaVersion,
  releaseLockIfMatches,
  resolveWritePermission,
  type ExclusiveLockAcquireResult,
  type LockInfo,
  type LockTransport,
} from '@psb/project-io';

import { runCheck } from './commands/check.js';
import { gitFailureOf, pendingHistoryGate } from './commands/content-shared.js';
import { systemDeps } from './deps.js';
import type { LockSnapshot } from './envelope.js';
import { envError, lockedError, preconditionError, usageError, type CliFailure } from './errors.js';
import { toLockSnapshot } from './lock.js';
import { effectiveDeps } from './mcp/tools/shared.js';
import { versionGate } from './project.js';
import type { KernelDeps } from './types.js';

export interface PreTakeoverCleanupValue {
  readonly committed: boolean;
  readonly commitId: string | null;
  readonly committedPaths: readonly string[];
}

export type PreTakeoverCleanupResult =
  | { readonly ok: true; readonly value: PreTakeoverCleanupValue }
  | { readonly ok: false; readonly failure: CliFailure };

export interface BeginAiSessionOptions {
  readonly appVersion?: string;
  readonly clientName?: string;
  readonly task?: string;
  readonly sessionId?: string;
  readonly transport?: LockTransport;
  readonly deps?: KernelDeps;
}

export interface BeginAiSessionValue {
  readonly sessionId: string;
  readonly lock: LockSnapshot;
  readonly rawLock: LockInfo;
  readonly preTakeoverCommitId: string | null;
  readonly committedPaths: readonly string[];
}

export type BeginAiSessionResult =
  | { readonly ok: true; readonly value: BeginAiSessionValue }
  | { readonly ok: false; readonly failure: CliFailure };

export interface FinishAiSessionOptions {
  readonly sessionId: string;
  readonly deps?: KernelDeps;
  readonly allowSkipChecks?: boolean;
  readonly noCommit?: boolean;
  readonly summary?: string;
}

export interface FinishAiSessionValue {
  readonly removed: boolean;
  readonly sessionId: string;
  readonly commitId: string | null;
  readonly committedPaths: readonly string[];
  readonly checkPassed: boolean;
}

export type FinishAiSessionResult =
  | { readonly ok: true; readonly value: FinishAiSessionValue }
  | { readonly ok: false; readonly failure: CliFailure };

function isExcludedInternalPath(rawPath: string): boolean {
  const posix = rawPath.split('\\').join('/').replace(/^\.\//u, '');
  return (
    posix === '.lock' ||
    posix === '.studio' ||
    posix.startsWith('.studio/') ||
    posix === '.drafts' ||
    posix.startsWith('.drafts/') ||
    posix === '.txn' ||
    posix.startsWith('.txn/') ||
    posix === '.trash' ||
    posix.startsWith('.trash/') ||
    posix === '.preview' ||
    posix.startsWith('.preview/') ||
    posix === '.git' ||
    posix.startsWith('.git/') ||
    posix === 'dist' ||
    posix.startsWith('dist/') ||
    posix === 'exports' ||
    posix.startsWith('exports/') ||
    posix === 'checks' ||
    posix.startsWith('checks/') ||
    posix === 'assets/originals' ||
    posix.startsWith('assets/originals/') ||
    posix === 'assets/public' ||
    posix.startsWith('assets/public/')
  );
}

async function listPendingDraftFiles(root: string): Promise<readonly string[]> {
  const dir = draftsDirPath(root);
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.name !== '.gitkeep')
      .map((entry) => `.drafts/${entry.name}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

async function listUnmergedConflictPaths(root: string): Promise<readonly string[]> {
  const res = await runGit(root, ['ls-files', '--unmerged', '-z']);
  if (res.exitCode !== 0 || res.stdout.length === 0) {
    return [];
  }
  const paths = new Set<string>();
  for (const record of res.stdout.split('\u0000')) {
    if (record.length === 0) continue;
    const tabIdx = record.indexOf('\t');
    const path = tabIdx >= 0 ? record.slice(tabIdx + 1) : record;
    if (path.length > 0) {
      paths.add(path.split('\\').join('/'));
    }
  }
  return [...paths].sort();
}

function collectPathsToStage(status: {
  readonly unstaged: readonly string[];
  readonly untracked: readonly string[];
}): readonly string[] {
  const unique = new Set<string>();
  for (const item of [...status.unstaged, ...status.untracked]) {
    const posix = item.split('\\').join('/');
    if (!isExcludedInternalPath(posix)) {
      unique.add(posix);
    }
  }
  return [...unique].sort();
}

function collectDirtyHumanPaths(status: {
  readonly staged: readonly string[];
  readonly unstaged: readonly string[];
  readonly untracked: readonly string[];
}): readonly string[] {
  const unique = new Set<string>();
  for (const item of [...status.staged, ...status.unstaged, ...status.untracked]) {
    const posix = item.split('\\').join('/');
    if (!isExcludedInternalPath(posix)) {
      unique.add(posix);
    }
  }
  return [...unique].sort();
}

const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;

function commitFailureOf(diagnostics: readonly { readonly code: string }[]) {
  if (diagnostics.some((entry) => entry.code === 'git.lock_conflict')) {
    return envError({ reason: 'git-index-locked' });
  }
  return envError({
    reason: 'git-nonzero',
    stderrTail: diagnostics.map((entry) => entry.code).join(', '),
  });
}

/**
 * AI 接管前工作区清理与交接快照（ADR-0109）：
 * 1. 检查 `.drafts/` 是否残留未保存草稿（有则拒绝接管）；
 * 2. 检查 Git 冲突与 pending history；
 * 3. 若有干净的人工改动，按确定性提交信息 `psb session: human: pre-ai handoff checkpoint` 自动入库。
 */
export async function preTakeoverCleanup(
  root: string,
  _deps?: KernelDeps,
): Promise<PreTakeoverCleanupResult> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }

  let drafts: readonly string[];
  try {
    drafts = await listPendingDraftFiles(root);
  } catch (error) {
    return {
      ok: false,
      failure: envError({
        reason: 'io-error',
        stderrTail: error instanceof Error ? error.message : String(error),
      }),
    };
  }
  if (drafts.length > 0) {
    return { ok: false, failure: preconditionError('invalid-state', drafts[0] ?? '.drafts') };
  }

  if (!existsSync(gitDirPath(root))) {
    return {
      ok: true,
      value: { committed: false, commitId: null, committedPaths: [] },
    };
  }

  if (existsSync(gitIndexLockPath(root))) {
    return { ok: false, failure: envError({ reason: 'git-index-locked' }) };
  }

  const pendingGate = await pendingHistoryGate(root);
  if (pendingGate !== null) {
    return { ok: false, failure: pendingGate };
  }

  try {
    const conflicts = await listUnmergedConflictPaths(root);
    if (conflicts.length > 0) {
      return {
        ok: false,
        failure: preconditionError('invalid-state', conflicts[0] ?? '.git'),
      };
    }

    const status = await gitStatus(root);
    if (!status.ok) {
      return { ok: false, failure: envError({ reason: 'git-nonzero' }) };
    }

    const pathsToCommit = collectDirtyHumanPaths(status.value);
    const pathsToStage = collectPathsToStage(status.value);
    if (pathsToCommit.length === 0) {
      return {
        ok: true,
        value: { committed: false, commitId: null, committedPaths: [] },
      };
    }

    const message = formatCommitMessage({
      command: 'session',
      summary: 'human: pre-ai handoff checkpoint',
    });
    const service = createGitService(root);
    const committed = await service.commit({
      message,
      ...(pathsToStage.length > 0 ? { paths: pathsToStage } : {}),
    });
    if (!committed.ok) {
      return { ok: false, failure: commitFailureOf(committed.diagnostics) };
    }
    return {
      ok: true,
      value: {
        committed: true,
        commitId: committed.value.id,
        committedPaths: pathsToCommit,
      },
    };
  } catch (error) {
    return { ok: false, failure: gitFailureOf(error) };
  }
}

/**
 * 开启 AI 协作会话：先跑 `preTakeoverCleanup`，全部就绪后再写 `.lock`（`mode: 'session'`）。
 */
export async function beginAiSession(
  root: string,
  options: BeginAiSessionOptions = {},
): Promise<BeginAiSessionResult> {
  const deps = options.deps ?? systemDeps();

  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }

  const schemaVersion = await readSchemaVersion(root);
  const purpose = schemaVersion === 2 ? ('block-project' as const) : ('project' as const);
  if (purpose !== 'block-project') {
    const gate = await versionGate(root);
    if (gate !== null) {
      return { ok: false, failure: gate };
    }
  }

  const permission = await resolveWritePermission(root, undefined, purpose);
  if (!permission.ok) {
    return { ok: false, failure: lockedError(null) };
  }
  if (!permission.value.writable) {
    if (permission.value.blockedBy === 'version') {
      return {
        ok: false,
        failure: (await versionGate(root)) ?? preconditionError('invalid-state'),
      };
    }
    return {
      ok: false,
      failure:
        permission.value.lock === null
          ? lockedError(null)
          : lockedError(toLockSnapshot(permission.value.lock)),
    };
  }
  if (permission.value.lock !== null) {
    return { ok: false, failure: lockedError(toLockSnapshot(permission.value.lock)) };
  }

  const cleanup = await preTakeoverCleanup(root, deps);
  if (!cleanup.ok) {
    return { ok: false, failure: cleanup.failure };
  }

  // 取锁前复核一次，防止清理期间外部进程抢先写入 `.lock`。
  const recheck = await readLockInfo(root);
  if (!recheck.ok) {
    return { ok: false, failure: lockedError(null) };
  }
  if (recheck.value !== null) {
    return { ok: false, failure: lockedError(toLockSnapshot(recheck.value)) };
  }

  const rawSessionId =
    options.sessionId !== undefined && options.sessionId.trim().length > 0
      ? options.sessionId.trim()
      : undefined;
  if (rawSessionId !== undefined && !SESSION_ID_PATTERN.test(rawSessionId)) {
    return {
      ok: false,
      failure: usageError({
        arg: '--session',
        expected: '1-64 ASCII letters, digits, _ or -',
        received: rawSessionId,
      }),
    };
  }
  const sessionId = rawSessionId ?? deps.newId();
  const record: LockInfo = {
    pid: process.pid,
    host: hostname(),
    startedAt: deps.now().toISOString(),
    appVersion: options.appVersion ?? deps.appVersion,
    mode: 'session',
    sessionId,
    ...(options.task === undefined ? {} : { task: options.task }),
    ...(options.clientName === undefined || options.clientName.trim().length === 0
      ? {}
      : { clientName: options.clientName.trim() }),
    ...(options.transport === undefined ? {} : { transport: options.transport }),
  };

  let acquireResult: ExclusiveLockAcquireResult;
  try {
    acquireResult = await acquireLockFileExclusive(root, record);
  } catch (error) {
    return {
      ok: false,
      failure: envError({
        reason: 'io-error',
        stderrTail: error instanceof Error ? error.message : String(error),
      }),
    };
  }
  if (!acquireResult.acquired) {
    const winner = acquireResult.existing.ok ? acquireResult.existing.value : null;
    return {
      ok: false,
      failure: lockedError(winner === null ? null : toLockSnapshot(winner)),
    };
  }

  return {
    ok: true,
    value: {
      sessionId,
      lock: toLockSnapshot(record),
      rawLock: record,
      preTakeoverCommitId: cleanup.value.commitId,
      committedPaths: cleanup.value.committedPaths,
    },
  };
}

/**
 * 结束 AI 协作会话：
 * 1. 验证 `sessionId` 与 `.lock` 完全匹配；
 * 2. 执行快速仓储检查（`save`/`relation`/`source`），存在阻塞性错误时拒绝释放 `.lock`；
 * 3. 若校验通过且仍有脏文件，使用确定性提交信息提交后删除 `.lock`。
 */
export async function finishAiSession(
  root: string,
  options: FinishAiSessionOptions,
): Promise<FinishAiSessionResult> {
  const sessionId = options.sessionId;
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    return {
      ok: false,
      failure: usageError({ arg: '--session', expected: '必填', received: '' }),
    };
  }
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    return {
      ok: false,
      failure: usageError({
        arg: '--session',
        expected: '1-64 ASCII letters, digits, _ or -',
        received: sessionId,
      }),
    };
  }

  const read = await readLockInfo(root);
  if (!read.ok) {
    return { ok: false, failure: lockedError(null) };
  }
  if (read.value === null) {
    return {
      ok: true,
      value: {
        removed: false,
        sessionId,
        commitId: null,
        committedPaths: [],
        checkPassed: true,
      },
    };
  }

  const lock = read.value;
  if (lock.mode !== 'session' || lock.sessionId !== sessionId) {
    return { ok: false, failure: lockedError(toLockSnapshot(lock)) };
  }

  const deps = effectiveDeps(options.deps ?? systemDeps());
  if (options.allowSkipChecks !== true) {
    const checkOutcome = await runCheck(
      { cwd: root, deps, json: true },
      {
        global: { root, waitSeconds: 0, noCommit: true, quiet: true },
        check: { levels: ['save', 'relation', 'source'], only: [], assertWritable: false },
      },
    );
    if (checkOutcome.failure !== undefined) {
      return { ok: false, failure: checkOutcome.failure };
    }
  }

  let commitId: string | null = null;
  let committedPaths: readonly string[] = [];

  if (options.noCommit !== true && existsSync(gitDirPath(root))) {
    if (existsSync(gitIndexLockPath(root))) {
      return { ok: false, failure: envError({ reason: 'git-index-locked' }) };
    }
    const pendingGate = await pendingHistoryGate(root);
    if (pendingGate !== null) {
      return { ok: false, failure: pendingGate };
    }
    try {
      const conflicts = await listUnmergedConflictPaths(root);
      if (conflicts.length > 0) {
        return {
          ok: false,
          failure: preconditionError('invalid-state', conflicts[0] ?? '.git'),
        };
      }
      const status = await gitStatus(root);
      if (!status.ok) {
        return { ok: false, failure: envError({ reason: 'git-nonzero' }) };
      }
      const pathsToCommit = collectDirtyHumanPaths(status.value);
      const pathsToStage = collectPathsToStage(status.value);
      if (pathsToCommit.length > 0) {
        const message = formatCommitMessage({
          command: 'session',
          summary: options.summary ?? 'ai: complete session edits',
        });
        const service = createGitService(root);
        const committed = await service.commit({
          message,
          ...(pathsToStage.length > 0 ? { paths: pathsToStage } : {}),
        });
        if (!committed.ok) {
          return { ok: false, failure: commitFailureOf(committed.diagnostics) };
        }
        commitId = committed.value.id;
        committedPaths = pathsToCommit;
      }
    } catch (error) {
      return { ok: false, failure: gitFailureOf(error) };
    }
  }

  const removeFailure = await removeLockSafe(root, lock);
  if (removeFailure !== null) {
    return { ok: false, failure: removeFailure };
  }

  return {
    ok: true,
    value: {
      removed: true,
      sessionId,
      commitId,
      committedPaths,
      checkPassed: true,
    },
  };
}

async function removeLockSafe(root: string, expected: LockInfo): Promise<CliFailure | null> {
  try {
    const released = await releaseLockIfMatches(root, expected);
    if (!released) {
      return lockedError(toLockSnapshot(expected));
    }
    return null;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const reason = code === 'EACCES' || code === 'EPERM' ? 'permission-denied' : 'io-error';
    return envError({
      reason,
      stderrTail: error instanceof Error ? error.message : String(error),
    });
  }
}
