/**
 * git 最小命令面：`init` / `status` / `add` / `commit` / `log` / `diff`。
 *
 * 六个函数都返回 `Promise<Result<...>>`，**只有两种失败会以 `ok: false` 出现**：
 * 1. `.git/index.lock` 已存在（前置拦下，`git.lock_conflict`，不重试）；
 * 2. 上游 `gitAdd` 失败时原样上抛（`gitCommit` 里不会出现）。
 *
 * 其它失败一律抛 `GitServiceError`（无对应诊断 code，见 errors.ts）。
 */

import { existsSync } from 'node:fs';

import { assertCommitMessage } from './commit-message.js';
import { indexLockConflictDiagnostic } from './diagnostics.js';
import { GitServiceError } from './errors.js';
import { resolveCommitIdentity, type CommitIdentity } from './identity.js';
import { verifyOwnRepository } from './repo-guard.js';
import { gitIndexLockPath, runGit, throwForFailure } from './run.js';
import type { CommitEntry, CommitResult, GitStatus, Result } from './types.js';

/**
 * `git init`——总是重新初始化一个仓（skill-commands.md §5.1：`--no-commit` 只跳过首次
 * commit，`git init` 照跑）。已存在的仓调它是幂等的，不会清空历史。
 */
export async function gitInit(
  root: string,
  options: { initialBranch?: string } = {},
): Promise<Result<void>> {
  const args =
    options.initialBranch === undefined
      ? ['init', '--quiet']
      : ['init', '--quiet', `--initial-branch=${options.initialBranch}`];

  const result = await runGit(root, args);
  if (result.exitCode !== 0) throw throwForFailure(args, result);
  return { ok: true, value: undefined };
}

/** 一条 porcelain 记录 → 更新三个列表。 */
function collectStatusEntry(
  record: string,
  staged: string[],
  unstaged: string[],
  untracked: string[],
): void {
  const indexStatus = record[0] ?? ' ';
  const worktreeStatus = record[1] ?? ' ';
  const path = record.slice(3);

  if (indexStatus === '?' && worktreeStatus === '?') {
    untracked.push(path);
    return;
  }
  if (indexStatus !== ' ') staged.push(path);
  if (worktreeStatus !== ' ') unstaged.push(path);
}

interface ParsedHeader {
  branch: string | null;
  ahead: number;
  behind: number;
}

function parseStatusHeader(header: string): ParsedHeader {
  // 形态：`## main` / `## main...origin/main [ahead 1, behind 2]` / `## No commits yet on main`
  // / `## HEAD (no branch)`
  const tracked = /^## (.+)$/.exec(header);
  const raw = (tracked?.[1] ?? '').trim();

  if (raw.startsWith('HEAD (no branch)')) return { branch: null, ahead: 0, behind: 0 };

  const withoutPrefix = raw.startsWith('No commits yet on ')
    ? raw.slice('No commits yet on '.length)
    : raw;
  const branch = (withoutPrefix.split('...')[0] ?? '').trim();

  const aheadMatch = /ahead (\d+)/.exec(raw);
  const behindMatch = /behind (\d+)/.exec(raw);
  return {
    branch: branch === '' ? null : branch,
    ahead: aheadMatch === null ? 0 : Number(aheadMatch[1]),
    behind: behindMatch === null ? 0 : Number(behindMatch[1]),
  };
}

/**
 * `git status`——结构化的工作区状态。
 *
 * 用 `--porcelain=v1 -z`：路径不被引号包裹、中文不用八进制转义，空格与换行的文件名都能
 * 原样读出（`core.quotepath=false` 已在 run.ts 统一加过）。
 */
async function ensureOwnRepository(root: string, args: readonly string[]): Promise<void> {
  const checked = await verifyOwnRepository(root);
  if (!checked.ok) {
    if (checked.reason === 'no-repository') {
      throw new GitServiceError('not-a-repository', `不是站点自有 Git 仓库：${checked.detail}`, {
        command: args,
        stderr: checked.stderr,
      });
    }
    throw new GitServiceError('git-failed', checked.detail, {
      command: args,
      stderr: checked.stderr,
    });
  }
}

export async function gitStatus(root: string): Promise<Result<GitStatus>> {
  const args = ['status', '--porcelain=v1', '--branch', '--untracked-files=all', '-z'];
  await ensureOwnRepository(root, args);
  const result = await runGit(root, args);
  if (result.exitCode !== 0) throw throwForFailure(args, result);

  const records = result.stdout.split('\u0000');
  const headerRecord = records.find((record) => record.startsWith('## '));
  const header =
    headerRecord === undefined
      ? { branch: null, ahead: 0, behind: 0 }
      : parseStatusHeader(headerRecord);

  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] ?? '';
    if (record === '' || record.startsWith('## ')) continue;

    collectStatusEntry(record, staged, unstaged, untracked);

    // 重命名/复制在 -z 里是两条记录：重命名需把原路径也记入 staged（复制原路径未改）。
    const indexStatus = record[0];
    if (indexStatus === 'R' || indexStatus === 'C') {
      const oldPath = records[index + 1] ?? '';
      if (indexStatus === 'R' && oldPath !== '' && !staged.includes(oldPath)) {
        staged.push(oldPath);
      }
      index += 1;
    }
  }

  return {
    ok: true,
    value: {
      ...header,
      staged,
      unstaged,
      untracked,
      clean: staged.length === 0 && unstaged.length === 0 && untracked.length === 0,
    },
  };
}

/**
 * `git add`——**必须给路径数组**；传空数组等于 `git add --all`。
 *
 * `--` 之后全是路径，所以以 `-` 开头的文件名也不会被当成选项。
 */
export async function gitAdd(root: string, paths: readonly string[]): Promise<Result<void>> {
  const args = paths.length === 0 ? ['add', '--all'] : ['add', '--', ...paths];
  await ensureOwnRepository(root, args);
  const result = await runGit(root, args);
  if (result.exitCode !== 0) throw throwForFailure(args, result);
  return { ok: true, value: undefined };
}

/**
 * `git commit`——「保存 = 一次 commit」的唯一入口（C-03）。
 *
 * 顺序是硬的：
 * 1. 先校验提交信息格式（§7）——不合规的信息不该走到 git 前面；
 * 2. **再前置检查 `.git/index.lock`**——存在就返回 `git.lock_conflict`，绝不重试
 *    （testing.md §7.3 `F-GIT-04`：重试只是把竞态往后推）；
 * 3. 需要时先 `add`，再 `commit --file -`（多行信息走 stdin，不拼 shell、不进命令行历史）。
 *
 * 身份：`identity` 显式传入时只以 `-c user.name/email` 作用于**这一条**命令（首笔提交走
 * 应用身份）；未传时看用户是否已配置，缺失则回退应用身份。任何情况下都不写配置文件。
 */
export async function gitCommit(
  root: string,
  input: { message: string; paths?: readonly string[]; identity?: CommitIdentity },
): Promise<Result<CommitResult>> {
  assertCommitMessage(input.message);
  await ensureOwnRepository(root, ['commit']);

  const lockPath = gitIndexLockPath(root);
  if (existsSync(lockPath)) {
    return { ok: false, diagnostics: [indexLockConflictDiagnostic(lockPath)] };
  }

  if (input.paths !== undefined) {
    const added = await gitAdd(root, input.paths);
    if (!added.ok) return added;
  }

  const identity = input.identity ?? (await resolveCommitIdentity(root));
  // 应用生成的提交不依赖用户的签名环境：随包 MinGit 不带 ssh-keygen，用户也可能在
  // 全局开着 commit.gpgsign。`-c` 只作用于这一条命令，不改用户的任何 Git 配置。
  const define: (readonly [string, string])[] = [['commit.gpgsign', 'false']];
  if (identity !== null) {
    define.push(['user.name', identity.name], ['user.email', identity.email]);
  }

  const args = ['commit', '--quiet', '--file', '-'];
  const result = await runGit(root, args, {
    define,
    input: `${input.message.replace(/\r\n/g, '\n').replace(/\n*$/, '')}\n`,
  });
  if (result.exitCode !== 0) throw throwForFailure(args, result);

  const headArgs = ['rev-parse', 'HEAD'];
  const head = await runGit(root, headArgs);
  if (head.exitCode !== 0) throw throwForFailure(headArgs, head);

  return {
    ok: true,
    value: { id: head.stdout.trim(), summary: input.message.split('\n')[0] ?? '' },
  };
}

function parseCommitRecords(stdout: string): CommitEntry[] {
  return stdout
    .split('\u0000')
    .map((record) => record.replace(/^\n+/, ''))
    .filter((record) => record !== '')
    .map((record) => {
      const [id = '', summary = '', author = '', date = ''] = record.split('\u001f');
      return { id, summary, author, date };
    });
}

/** `git log` 的 limit 不合法属于调用方编程错误，单独一个错误类型便于测试断言。 */
class GitServiceErrorInvalidLimit extends Error {
  constructor(limit: number) {
    super(`git log 的 limit 必须是正整数，收到 ${String(limit)}`);
    this.name = 'GitServiceErrorInvalidLimit';
  }
}

/** 空仓时 git 的退出码是 128 且 stderr 含 `does not have any commits yet`，那是空历史而不是故障。 */
function isUnbornBranch(stderr: string): boolean {
  return /does not have any commits yet|unknown revision|bad default revision/i.test(stderr);
}

/** `git log`——新到旧，默认 20 条；空仓返回空数组而不是失败。 */
export async function gitLog(
  root: string,
  input: { limit?: number } = {},
): Promise<Result<CommitEntry[]>> {
  const limit = input.limit ?? 20;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new GitServiceErrorInvalidLimit(limit);
  }

  const args = ['log', `--max-count=${limit}`, '--format=%H%x1f%s%x1f%an%x1f%aI', '-z'];
  await ensureOwnRepository(root, args);
  const result = await runGit(root, args);
  if (result.exitCode !== 0) {
    if (isUnbornBranch(result.stderr)) return { ok: true, value: [] };
    throw throwForFailure(args, result);
  }

  return { ok: true, value: parseCommitRecords(result.stdout) };
}

/**
 * `git diff`——默认看工作区与索引的差异，`staged: true` 看已暂存的改动。
 * `path` 只允许一个相对路径（要全量就别传）。
 */
export async function gitDiff(
  root: string,
  input: { staged?: boolean; path?: string } = {},
): Promise<Result<string>> {
  const args = ['diff', '--no-ext-diff', '--no-color'];
  if (input.staged === true) args.push('--cached');
  if (input.path !== undefined) args.push('--', input.path);

  await ensureOwnRepository(root, args);
  const result = await runGit(root, args);
  if (result.exitCode !== 0) throw throwForFailure(args, result);
  return { ok: true, value: result.stdout };
}
