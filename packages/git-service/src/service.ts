/**
 * `GitService`——packages.md §5.4 的对外门面。
 *
 * 门面存在的意义不是多一层壳，而是**把队列焊死在所有 git 调用上**：调用方只能拿到
 * `status()` / `commit()` / `log()` / `restoreProtection()`，没法绕开队列直接开子进程。
 * 需要 `init` / `add` / `diff` 的编排（`skill-cli` 的 `init` 命令）用 `commands.ts` 里的
 * 独立函数，那些函数本身不排队——调用方要么在外面套 `queue.run`，要么接受单次调用。
 *
 * 队列的 key 就是项目根：不同项目并行，同一项目串行（ARCHITECTURE.md §11.4）。
 */

import { formatCommitMessage } from './commit-message.js';
import { gitCommit, gitLog, gitStatus } from './commands.js';
import { GitServiceError } from './errors.js';
import type { CommitIdentity } from './identity.js';
import { createGitQueue } from './queue.js';
import type { GitQueue } from './queue.js';
import {
  gitRestoreCommitForward,
  gitShowCommitDiff,
  type CommitDiffOptions,
  type CommitDiffResult,
  type RestoreCommitForwardOutcome,
} from './restore.js';
import type { CommitEntry, CommitResult, GitStatus, Result } from './types.js';

export interface GitService {
  status(): Promise<Result<GitStatus>>;
  commit(input: { message: string; paths?: readonly string[] }): Promise<Result<CommitResult>>;
  log(input?: { limit?: number }): Promise<Result<CommitEntry[]>>;
  /** 保护现场：把当前工作区整体留档成一次提交（原因写进正文）。 */
  restoreProtection(input: { reason: string }): Promise<Result<{ id: string }>>;
  /** 只读预览指定提交的变更文件与 patch。 */
  showCommitDiff(commitHash: string, options?: CommitDiffOptions): Promise<CommitDiffResult>;
  /** 双保险正向还原提交（脏工作区先自动快照，再基于目标 tree 创建正向提交）。 */
  restoreCommitForward(
    targetCommitHash: string,
    identity?: CommitIdentity,
  ): Promise<RestoreCommitForwardOutcome>;
}

/**
 * 保护现场（ARCHITECTURE.md §11.4：强杀后「保护现场」，不自动重放）。
 *
 * 语义：把**所有**当前改动（含未跟踪文件）提交一次，提交信息的正文记录原因。不改文件、
 * 不回滚、不做任何「自动修复」——红线 1 与 M07-R05 都不允许归因不明时猜。
 *
 * 工作区本来就干净时抛 `GitServiceError('git-failed')`：没有现场可保护，静默返回成功会让
 * 调用方以为留下了记录。
 */
async function restoreProtection(
  root: string,
  input: { reason: string },
): Promise<Result<{ id: string }>> {
  const message = formatCommitMessage({
    command: 'restore',
    summary: '保护现场',
    details: { reason: input.reason },
  });

  const committed = await gitCommit(root, { message, paths: [] });
  if (!committed.ok) return committed;

  if (committed.value.id === '') {
    throw new GitServiceError('git-failed', '保护现场失败：commit 没有返回提交 id', {
      command: ['commit'],
    });
  }
  return { ok: true, value: { id: committed.value.id } };
}

/** 建一个项目级门面。`queue` 可注入，便于测试观察串行化行为。 */
export function createGitService(root: string, options: { queue?: GitQueue } = {}): GitService {
  const queue = options.queue ?? createGitQueue();
  const key = root;

  return {
    status: () => queue.run(key, () => gitStatus(root)),
    commit: (input) => queue.run(key, () => gitCommit(root, input)),
    log: (input) => queue.run(key, () => gitLog(root, input)),
    restoreProtection: (input) => queue.run(key, () => restoreProtection(root, input)),
    showCommitDiff: (commitHash, opts) =>
      queue.run(key, () => gitShowCommitDiff(root, commitHash, opts)),
    restoreCommitForward: (targetCommitHash, identity) =>
      queue.run(key, () => gitRestoreCommitForward(root, targetCommitHash, identity)),
  };
}
