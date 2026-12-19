/**
 * 隔离 index 的专属提交与「按 blob 找提交」原语（ADR-0079 / D-229）。
 *
 * 与 `gitCommit`（commands.ts）的区别：`gitCommit` 先 `git add -- paths` 再普通
 * `git commit`，会把用户**全部既有暂存**一并提交；本文件的全部命令都走
 * `GIT_INDEX_FILE` 指向的临时 index，用户的真实 `.git/index` 全程不被读写——
 * 已有暂存天然保持、不被夹带、不被清掉。调用方（project-io 的迁移历史注入）
 * 负责提交前的同路径暂存预检与幂等判定，本文件只提供与领域无关的 git 能力。
 *
 * 失败全部抛 `GitIsolatedCommitError`（带机器可读 reason），不返回 Result——
 * 与 commands.ts「只有锁冲突走 ok:false」的分工一致。
 */

import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { assertCommitMessage } from './commit-message.js';
import { GitServiceError } from './errors.js';
import { runGit, throwForFailure } from './run.js';

export interface IsolatedCommitInput {
  /** 提交信息（skill-commands.md §7：不含时间戳/UUID；先过 assertCommitMessage）。 */
  readonly message: string;
  /** 项目根相对路径（posix）；绝对路径与 `..` 一律拒绝。 */
  readonly paths: readonly string[];
  /** 临时 index 文件路径（父目录会被创建；文件本身由 git 生成）。 */
  readonly indexFile: string;
  /** 额外环境变量（测试隔离全局配置用；产品不传）。 */
  readonly env?: NodeJS.ProcessEnv;
}

export interface IsolatedCommitResult {
  readonly commitId: string;
  readonly parentHead: string;
  readonly treeId: string;
  /** 与父提交的实际差异路径集合（自验证读出，排序后返回）。 */
  readonly changedPaths: readonly string[];
}

export type GitIsolatedCommitReason =
  | 'no-repository'
  | 'unborn-head'
  | 'index-lock'
  | 'head-moved'
  | 'identity-missing'
  | 'path-outside'
  | 'path-dirty'
  | 'path-conflict'
  | 'path-missing'
  | 'git-failed'
  | 'verify-failed';

/** 真实 index 的 stage-0 条目；`null` 表示该路径当前没有被跟踪。 */
export interface GitIndexEntry {
  readonly mode: string;
  readonly blob: string;
}

/** 真实 index 在提交前对本次路径的快照（用于判定「待对齐遗留」是否仍是原状）。 */
export type GitIndexSnapshot = Readonly<Record<string, GitIndexEntry | null>>;

/** 失败时 HEAD 的归属：`headUpdated=true` 表示 `update-ref` 已成功，提交已落到 HEAD。 */
export interface GitIsolatedCommitErrorState {
  readonly headUpdated?: boolean;
  readonly commitId?: string;
  /**
   * HEAD 已更新，但真实 index 是否对齐尚未确认（刷新失败 / 刷新前自验证失败）。
   * 调用方据此留下待对齐标记，下一次写历史前自愈。
   */
  readonly indexRefreshFailed?: boolean;
  /**
   * `update-ref` 之前真实 index 对本次路径的快照；`headUpdated=true` 时用于确认
   * 自愈看到的暂存条目仍是本次故障遗留，而不是用户之后的修改。
   */
  readonly indexBefore?: GitIndexSnapshot;
}

export class GitIsolatedCommitError extends Error {
  readonly reason: GitIsolatedCommitReason;
  readonly detail: string;
  readonly stderr: string;
  /** `update-ref` 是否已经成功（之后不可把提交当未提交回滚）。 */
  readonly headUpdated: boolean;
  /** 已落到 HEAD 的提交（仅 `headUpdated=true` 时有值）。 */
  readonly commitId: string | null;
  /** HEAD 已更新但真实 index 未确认对齐（调用方应留下待对齐标记）。 */
  readonly indexRefreshFailed: boolean;
  /** 提交前真实 index 快照（未捕获时为 `null`）。 */
  readonly indexBefore: GitIndexSnapshot | null;

  constructor(
    reason: GitIsolatedCommitReason,
    detail: string,
    stderr = '',
    state: GitIsolatedCommitErrorState = {},
  ) {
    super(`git isolated commit ${reason}: ${detail}`);
    this.name = 'GitIsolatedCommitError';
    this.reason = reason;
    this.detail = detail;
    this.stderr = stderr;
    this.headUpdated = state.headUpdated === true;
    this.commitId = state.commitId ?? null;
    this.indexRefreshFailed = state.indexRefreshFailed === true;
    this.indexBefore = state.indexBefore ?? null;
  }
}

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}

/** 项目根相对路径白名单形态：非绝对、不含 `..` 段、非空。 */
function assertRelativePath(path: string): string {
  const posix = toPosix(path);
  if (posix === '' || isAbsolute(path) || posix.split('/').includes('..')) {
    throw new GitIsolatedCommitError('path-outside', posix);
  }
  return posix;
}

/** 两个路径是否指向同一处（Windows 大小写不敏感；`native` 展开 8.3 短路径；解析失败一律按不同处理）。 */
function sameRealPath(left: string, right: string): boolean {
  try {
    const a = realpathSync.native(left);
    const b = realpathSync.native(right);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}

/**
 * 只允许写站点自己的 Git 历史。
 *
 * `rev-parse --show-toplevel` 在「站点没有 .git、上级目录是仓库」时会返回上级根；
 * 这里要求它等于站点根，避免隔离提交把父仓 HEAD 当成自己的 HEAD。`.git` 是
 * gitfile（worktree）时 toplevel 仍是站点根，属于站点自己的历史，放行。
 */
async function assertOwnRepository(root: string, env?: NodeJS.ProcessEnv): Promise<void> {
  const top = await runGit(root, ['rev-parse', '--show-toplevel'], {
    ...(env === undefined ? {} : { env }),
  });
  if (top.exitCode !== 0) {
    if (/not a git repository/i.test(top.stderr)) {
      throw new GitIsolatedCommitError('no-repository', root, top.stderr);
    }
    throw new GitIsolatedCommitError('git-failed', 'rev-parse --show-toplevel', top.stderr);
  }
  const topLevel = top.stdout.trim();
  if (topLevel === '' || !sameRealPath(topLevel, root)) {
    throw new GitIsolatedCommitError(
      'no-repository',
      `top-level is ${topLevel === '' ? '(empty)' : topLevel}, expected ${root}`,
    );
  }
}

/** 从子命令的 stderr 分类失败原因（read-tree / add / write-tree 阶段共用）。 */
function classifyStageError(
  stage: string,
  stderr: string,
  state: GitIsolatedCommitErrorState = {},
): GitIsolatedCommitError {
  if (/index\.lock/i.test(stderr)) {
    return new GitIsolatedCommitError('index-lock', stage, stderr, state);
  }
  return new GitIsolatedCommitError('git-failed', stage, stderr, state);
}

/** 真实 index 被短暂占用时的有界重试间隔（毫秒）；不删锁、不无限等待。 */
const INDEX_LOCK_RETRY_DELAYS_MS = [50, 150] as const;

/**
 * 读真实 index 的 stage-0 条目（只读；不刷新、不写 index）。
 *
 * `null` 表示该路径没有被跟踪；冲突条目（stage ≠ 0）不进入快照——预检已拒绝
 * 同路径暂存冲突，这里只服务于「提交前遗留状态」的取证。
 */
async function readIndexEntries(
  root: string,
  paths: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<GitIndexSnapshot> {
  const result = await runGit(root, ['ls-files', '--stage', '-z', '--', ...paths], { env });
  if (result.exitCode !== 0) {
    throw new GitIsolatedCommitError('git-failed', 'ls-files --stage', result.stderr);
  }
  const snapshot: Record<string, GitIndexEntry | null> = {};
  for (const path of paths) snapshot[path] = null;
  for (const record of result.stdout.split('\0')) {
    if (record === '') continue;
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [mode, blob, stage] = record.slice(0, tab).split(' ');
    const path = record.slice(tab + 1);
    if (stage !== '0' || mode === undefined || blob === undefined) continue;
    if (path in snapshot) snapshot[path] = { mode, blob };
  }
  return snapshot;
}

function sameIndexEntry(
  left: GitIndexEntry | null | undefined,
  right: GitIndexEntry | null | undefined,
): boolean {
  if (left === null || left === undefined || right === null || right === undefined) {
    return left === right;
  }
  return left.mode === right.mode && left.blob === right.blob;
}

/** 真实 index 与其锁文件的绝对路径（worktree 仓库由 git 自己给出）。 */
async function resolveRealIndexPaths(
  root: string,
  env: NodeJS.ProcessEnv,
): Promise<{ readonly indexFile: string; readonly lockFile: string }> {
  const index = await runGit(root, ['rev-parse', '--path-format=absolute', '--git-path', 'index'], {
    env,
  });
  const lock = await runGit(
    root,
    ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock'],
    { env },
  );
  if (index.exitCode !== 0 || lock.exitCode !== 0) {
    throw new GitIsolatedCommitError(
      'git-failed',
      'rev-parse --git-path index',
      `${index.stderr}${lock.stderr}`,
    );
  }
  return { indexFile: index.stdout.trim(), lockFile: lock.stdout.trim() };
}

/**
 * 真实 index 不存在时影子索引的最小合法起点：12 字节 DIRC v2 空头 + 其 20 字节
 * 校验和。git 拒绝 0 字节索引文件，但接受这个 32 字节空索引并继续 `--cacheinfo`。
 */
function emptyIndexSeed(): Buffer {
  const header = Buffer.alloc(12);
  header.write('DIRC', 0, 'latin1');
  header.writeUInt32BE(2, 4);
  header.writeUInt32BE(0, 8);
  return Buffer.concat([header, createHash('sha1').update(header).digest()]);
}

export interface ConditionalIndexWriteInput {
  /** 要写入的项目根相对路径（posix）。 */
  readonly paths: readonly string[];
  /** 每个路径的预期旧值（写入前必须在持锁状态下成立；`null` = 该路径未被跟踪）。 */
  readonly expected: GitIndexSnapshot;
  /** 每个路径要写入的条目（只增/替，不做删除）。 */
  readonly entries: Readonly<Record<string, GitIndexEntry>>;
  /** 只读命令用的环境变量（调用方传 `GIT_OPTIONAL_LOCKS=0` 与测试隔离 env）。 */
  readonly env: NodeJS.ProcessEnv;
}

/**
 * 真实 index 的条件写入（D-239；第五轮返修）。
 *
 * 「验证预期旧值 → 写入」必须是原子的：任何在验证之后、写入之前落到 index 的他人
 * 暂存都会被无条件覆盖。做法是产品自己独占 `.git/index.lock`（`wx` 创建，存在即让位
 * 有界重试，绝不删除他人锁），在持锁状态下证明每个目标路径的预期旧值仍成立（stage-0
 * 条目精确相等、无未合并条目），再把基于已验证状态的影子索引（复制真实 index 字节；
 * 缺失时用最小空索引）写进锁文件、用 git 自己的 `update-index --cacheinfo` 更新、
 * 原子改名安装为真实 index——验证与安装之间没有他人可写的窗口。
 *
 * 预期旧值不再成立 → `path-conflict`：真实 index、工作目录、HEAD、他人锁、待对齐
 * 现场全部原样保留；锁占用超界 → `index-lock`；git 层失败 → `git-failed`。
 */
async function writeRealIndexEntriesConditional(
  root: string,
  input: ConditionalIndexWriteInput,
): Promise<void> {
  for (const path of input.paths) {
    if (input.entries[path] === undefined) {
      throw new GitIsolatedCommitError('path-outside', `missing write entry for ${path}`);
    }
  }
  const { indexFile, lockFile } = await resolveRealIndexPaths(root, input.env);

  let fd: number | null = null;
  let owned = false;
  /** rename 安装成功的那一刻置位：旧锁路径的所有权就此结束，其后该路径上的任何文件
   * 都属于下一位写入者，清理绝不按同名路径触碰。 */
  let installed = false;
  try {
    // 1) 独占取得锁：存在即让位（有界重试），不删他人锁。
    for (let attempt = 0; ; attempt += 1) {
      try {
        fd = openSync(lockFile, 'wx');
        owned = true;
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw new GitIsolatedCommitError('git-failed', `open ${lockFile}`, String(error));
        }
        if (attempt >= INDEX_LOCK_RETRY_DELAYS_MS.length) {
          throw new GitIsolatedCommitError('index-lock', lockFile);
        }
        await delay(INDEX_LOCK_RETRY_DELAYS_MS[attempt]);
      }
    }

    // 2) 持锁验证预期旧值：此刻没有任何持锁写者能改真实 index。
    const unmerged = await runGit(root, ['ls-files', '--unmerged', '--', ...input.paths], {
      env: input.env,
    });
    if (unmerged.exitCode !== 0) {
      throw new GitIsolatedCommitError('git-failed', 'ls-files --unmerged', unmerged.stderr);
    }
    if (unmerged.stdout.trim() !== '') {
      throw new GitIsolatedCommitError(
        'path-conflict',
        `${input.paths.join(', ')} 存在未解决的暂存冲突（写入前验证）`,
      );
    }
    const current = await readIndexEntries(root, input.paths, input.env);
    for (const path of input.paths) {
      if (!sameIndexEntry(current[path] ?? null, input.expected[path] ?? null)) {
        throw new GitIsolatedCommitError(
          'path-conflict',
          `${path} 的真实 index 条目已不是预期旧值（写入前验证：current=${current[path]?.blob ?? 'absent'}, expected=${input.expected[path]?.blob ?? 'absent'}）`,
        );
      }
    }

    // 已是目标条目：无需写入（幂等返回）。
    const pending = input.paths.filter(
      (path) => !sameIndexEntry(current[path] ?? null, input.entries[path]),
    );
    if (pending.length === 0) return;

    // 3) 影子索引：基于已验证状态更新后原子安装。
    closeSync(fd);
    fd = null;
    const shadow = existsSync(indexFile) ? readFileSync(indexFile) : emptyIndexSeed();
    writeFileSync(lockFile, shadow);
    const cacheArgs: string[] = [];
    for (const path of pending) {
      const entry = input.entries[path]!;
      cacheArgs.push('--cacheinfo', `${entry.mode},${entry.blob},${path}`);
    }
    const update = await runGit(root, ['update-index', '--add', ...cacheArgs], {
      env: { GIT_INDEX_FILE: lockFile, ...input.env },
    });
    if (update.exitCode !== 0) {
      if (/index\.lock/i.test(update.stderr)) {
        throw new GitIsolatedCommitError('index-lock', 'update-index（影子索引）', update.stderr);
      }
      throw new GitIsolatedCommitError('git-failed', 'update-index（影子索引）', update.stderr);
    }
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(lockFile, indexFile);
        installed = true;
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        const transient = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
        if (transient && attempt < INDEX_LOCK_RETRY_DELAYS_MS.length) {
          await delay(INDEX_LOCK_RETRY_DELAYS_MS[attempt]);
          continue;
        }
        throw new GitIsolatedCommitError('git-failed', `install ${indexFile}`, String(error));
      }
    }
  } finally {
    if (fd !== null) closeSync(fd);
    // 只清理「自己创建且尚未改名安装」的锁：从未拿到锁时它属于他人（owned=false），
    // rename 安装成功后所有权已结束（installed=true）——旧锁路径上随后出现的任何文件
    // 都是下一位写入者独占新建的锁，绝不按同名路径删除或改写。
    if (owned && !installed && existsSync(lockFile)) {
      try {
        unlinkSync(lockFile);
      } catch {
        // 被并发改名/删除：不影响结论。
      }
    }
  }
}

export interface IsolatedPreflightInput {
  /** 要提交的项目根相对路径（posix）；只做形态校验，不写。 */
  readonly paths?: readonly string[];
  /**
   * 是否要求目标路径在 HEAD/index/工作目录之间干净（导入用；迁移不传）。
   * 四态判定：不存在（允许空站首次导入）、存在但未被跟踪（冲突）、已跟踪干净、
   * 已跟踪有暂存或工作目录改动（脏）。
   */
  readonly requireCleanPaths?: boolean;
  /** 额外环境变量（测试隔离 git 仓发现用；产品不传）。 */
  readonly env?: NodeJS.ProcessEnv;
}

export interface IsolatedPreflightResult {
  readonly parentHead: string;
}

/**
 * 写历史之前的只读预检（导入专用）：
 * 站点自有仓库 → HEAD 存在 → 真实 index 锁未被占用 → 目标路径无暂存/工作目录改动。
 *
 * 任何一步失败都在素材复制、索引重写之前抛出，调用方按 reason 映射信封；
 * 预检本身不写 HEAD、不写 index、不删他人的 `.git/index.lock`。
 */
export async function gitPreflightIsolatedCommit(
  root: string,
  input: IsolatedPreflightInput = {},
): Promise<IsolatedPreflightResult> {
  const paths = (input.paths ?? []).map(assertRelativePath);
  await assertOwnRepository(root, input.env);

  const head = await runGit(root, ['rev-parse', 'HEAD'], {
    ...(input.env === undefined ? {} : { env: input.env }),
  });
  if (head.exitCode !== 0) {
    throw new GitIsolatedCommitError('unborn-head', root, head.stderr);
  }

  // 真实 index 的锁路径：普通仓库是 `.git/index.lock`，worktree 由 git 给出。
  const lockPathResult = await runGit(
    root,
    ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock'],
    { ...(input.env === undefined ? {} : { env: input.env }) },
  );
  const lockPath =
    lockPathResult.exitCode === 0 && lockPathResult.stdout.trim() !== ''
      ? lockPathResult.stdout.trim()
      : join(root, '.git', 'index.lock');
  if (existsSync(lockPath)) {
    throw new GitIsolatedCommitError('index-lock', lockPath);
  }

  if (input.requireCleanPaths === true) {
    // 只读 diff，不让 git 顺手刷新 index（GIT_OPTIONAL_LOCKS=0 避免误写/误报锁）。
    const diffEnv = { GIT_OPTIONAL_LOCKS: '0', ...(input.env ?? {}) };
    for (const path of paths) {
      // 先分清「真不存在」与「存在但未跟踪」：前者是空站首次导入，后者是用户文件，
      // 既不能当空表覆盖，也不能顺手提交进历史。
      const inIndex = await runGit(root, ['ls-files', '--error-unmatch', '--', path], {
        env: diffEnv,
      });
      if (inIndex.exitCode !== 0 && inIndex.exitCode !== 1) {
        throw new GitIsolatedCommitError('git-failed', `ls-files -- ${path}`, inIndex.stderr);
      }
      const inHead = await runGit(root, ['cat-file', '-e', `HEAD:${path}`], { env: diffEnv });
      if (inIndex.exitCode === 1 && inHead.exitCode !== 0) {
        if (existsSync(join(root, ...path.split('/')))) {
          throw new GitIsolatedCommitError('path-conflict', `${path}（存在但未被 Git 跟踪）`);
        }
        continue; // 真不存在：空站首次导入，允许
      }
      const staged = await runGit(
        root,
        ['diff', '--no-ext-diff', '--cached', '--quiet', '--', path],
        {
          env: diffEnv,
        },
      );
      if (staged.exitCode === 1) {
        throw new GitIsolatedCommitError('path-dirty', `${path}（已暂存改动）`);
      }
      if (staged.exitCode !== 0) {
        throw new GitIsolatedCommitError('git-failed', `diff --cached -- ${path}`, staged.stderr);
      }
      const unstaged = await runGit(root, ['diff', '--no-ext-diff', '--quiet', '--', path], {
        env: diffEnv,
      });
      if (unstaged.exitCode === 1) {
        throw new GitIsolatedCommitError('path-dirty', `${path}（工作目录改动）`);
      }
      if (unstaged.exitCode !== 0) {
        throw new GitIsolatedCommitError('git-failed', `diff -- ${path}`, unstaged.stderr);
      }
    }
  }

  return { parentHead: head.stdout.trim() };
}

/**
 * 隔离 index 的专属提交：`read-tree <HEAD> → add -- paths → write-tree →
 * commit-tree -p <HEAD> → update-ref HEAD <new> <old>`（CAS）。
 *
 * 每一步的真实输出都会被自验证：提交对象存在、父提交等于提交前的 HEAD、差异路径
 * 是传入路径的子集、HEAD 已指向新提交。任一步失败即抛错，HEAD 保持原值（CAS）或
 * 由调用方按「历史待记录」收尾。
 */
export async function gitCommitPathsIsolated(
  root: string,
  input: IsolatedCommitInput,
): Promise<IsolatedCommitResult> {
  assertCommitMessage(input.message);
  const paths = input.paths.map(assertRelativePath);
  if (paths.length === 0) {
    throw new GitIsolatedCommitError('path-outside', 'paths must not be empty');
  }

  const headArgs = ['rev-parse', 'HEAD'];
  const head = await runGit(root, headArgs, {
    ...(input.env === undefined ? {} : { env: input.env }),
  });
  if (head.exitCode !== 0) {
    if (/not a git repository/i.test(head.stderr)) {
      throw new GitIsolatedCommitError('no-repository', root, head.stderr);
    }
    throw new GitIsolatedCommitError('unborn-head', root, head.stderr);
  }
  const parentHead = head.stdout.trim();
  // 上级仓库可被发现不等于可以写：站点自己的 .git 不在根上时拒绝。
  await assertOwnRepository(root, input.env);

  const env = { GIT_INDEX_FILE: input.indexFile, ...input.env };
  await mkdir(dirname(input.indexFile), { recursive: true });

  const readTree = await runGit(root, ['read-tree', parentHead], { env });
  if (readTree.exitCode !== 0) throw classifyStageError('read-tree', readTree.stderr);

  const add = await runGit(root, ['add', '--', ...paths], { env });
  if (add.exitCode !== 0) throw classifyStageError('add', add.stderr);

  const writeTree = await runGit(root, ['write-tree'], { env });
  if (writeTree.exitCode !== 0) throw classifyStageError('write-tree', writeTree.stderr);
  const treeId = writeTree.stdout.trim();

  const commit = await runGit(root, ['commit-tree', treeId, '-p', parentHead], {
    env,
    input: `${input.message.replace(/\r\n/g, '\n').replace(/\n*$/, '')}\n`,
  });
  if (commit.exitCode !== 0) {
    if (/tell me who you are|identity unknown|unable to auto-detect/i.test(commit.stderr)) {
      throw new GitIsolatedCommitError('identity-missing', root, commit.stderr);
    }
    if (/index\.lock/i.test(commit.stderr)) {
      throw new GitIsolatedCommitError('index-lock', 'commit-tree', commit.stderr);
    }
    throw new GitIsolatedCommitError('git-failed', 'commit-tree', commit.stderr);
  }
  const commitId = commit.stdout.trim();

  // 提交前取证真实 index：HEAD 已更新但刷新失败时，调用方要能区分「遗留条目仍是
  // 本次故障原状」与「用户随后改了同一路径的暂存」。只读，不写 index。
  const indexBefore = await readIndexEntries(root, paths, {
    GIT_OPTIONAL_LOCKS: '0',
    ...(input.env ?? {}),
  });

  // CAS：第三个参数是期望的旧值；HEAD 被外部移动时 update-ref 失败，不覆盖别人。
  const update = await runGit(root, ['update-ref', 'HEAD', commitId, parentHead], { env });
  if (update.exitCode !== 0) {
    throw new GitIsolatedCommitError('head-moved', update.stderr.trim(), update.stderr);
  }

  // HEAD 更新之后的所有失败都带 headUpdated=true：提交已落地，调用方不得按
  // 「未提交」回滚工作目录；本函数也不 reset HEAD。
  const committedState: GitIsolatedCommitErrorState = { headUpdated: true, commitId, indexBefore };

  // 先确认 HEAD 确实是本次提交（防止 update-ref 之后被外部抢改），再刷新真实 index。
  const verifyHead = await runGit(root, ['rev-parse', 'HEAD'], {
    ...(input.env === undefined ? {} : { env: input.env }),
  });
  if (verifyHead.exitCode !== 0 || verifyHead.stdout.trim() !== commitId) {
    throw new GitIsolatedCommitError(
      'verify-failed',
      `HEAD is ${verifyHead.stdout.trim()} but committed ${commitId}`,
      verifyHead.stderr,
      { ...committedState, indexRefreshFailed: true },
    );
  }

  // 提交成功后把目标路径在用户真实 index 里对齐到 HEAD（等价于普通 add 后提交留下的
  // index 状态）：不做这一步，用户的 status 会对这些路径显示幻影删除。只动传入路径，
  // 用户其他暂存不受影响；同路径冲突已在提交前被调用方预检拒绝。
  //
  // 条件写入（D-239）：持锁证明「预期旧值仍是提交前快照 indexBefore」后才写入提交树
  // 条目。锁等待期间有人对同一路径做了新暂存（包括用户自己的版本）→ path-conflict，
  // 保留用户暂存/工作目录/已有提交/待对齐现场，绝不覆盖。写入内容取提交树的
  // --cacheinfo（不按工作目录 add），索引与 HEAD 精确一致；工作目录漂移由下方三方
  // 校验拦截。失败一律带 headUpdated=true + indexRefreshFailed=true，调用方留下
  // 待对齐标记。
  const readOnlyEnv = { GIT_OPTIONAL_LOCKS: '0', ...(input.env ?? {}) };
  const committedEntries: Record<string, GitIndexEntry> = {};
  for (const path of paths) {
    const entry = await readTreeEntry(root, commitId, path, readOnlyEnv);
    if (entry === null) {
      throw new GitIsolatedCommitError(
        'verify-failed',
        `${path} missing from committed tree ${commitId}`,
        '',
        committedState,
      );
    }
    committedEntries[path] = entry;
  }
  try {
    await writeRealIndexEntriesConditional(root, {
      paths,
      expected: indexBefore,
      entries: committedEntries,
      env: readOnlyEnv,
    });
  } catch (error) {
    if (error instanceof GitIsolatedCommitError) {
      throw new GitIsolatedCommitError(error.reason, error.detail, error.stderr, {
        ...committedState,
        indexRefreshFailed: true,
      });
    }
    throw error;
  }

  // 成功路径的三向校验：HEAD / 真实 index / 工作目录必须对同一份字节。
  // 任何一边不一致都不能报成功，否则后续提交会把幻影改动一起带走。
  const gitEnvOpt = input.env === undefined ? {} : { env: input.env };
  const staged = await runGit(
    root,
    ['diff', '--no-ext-diff', '--cached', '--quiet', '--', ...paths],
    gitEnvOpt,
  );
  const unstaged = await runGit(
    root,
    ['diff', '--no-ext-diff', '--quiet', '--', ...paths],
    gitEnvOpt,
  );
  if (staged.exitCode !== 0 || unstaged.exitCode !== 0) {
    throw new GitIsolatedCommitError(
      'verify-failed',
      `index/worktree not aligned after commit (staged=${staged.exitCode}, unstaged=${unstaged.exitCode})`,
      `${staged.stderr}${unstaged.stderr}`,
      { ...committedState, indexRefreshFailed: true },
    );
  }

  // 自验证：差异路径是传入路径的子集（防止临时 index 状态异常）。
  const diffTree = await runGit(
    root,
    ['diff-tree', '-z', '--no-commit-id', '--name-only', '-r', commitId],
    gitEnvOpt,
  );
  if (diffTree.exitCode !== 0) {
    throw new GitIsolatedCommitError('verify-failed', 'diff-tree', diffTree.stderr, committedState);
  }
  const changed = diffTree.stdout
    .split('\0')
    .filter((line) => line !== '')
    .sort();
  const outside = changed.filter((path) => !paths.includes(path));
  if (outside.length > 0) {
    throw new GitIsolatedCommitError(
      'verify-failed',
      `committed paths outside the requested set: ${outside.join(', ')}`,
      '',
      committedState,
    );
  }

  return { commitId, parentHead, treeId, changedPaths: changed };
}

export interface AlignIndexInput {
  /** 已落到历史的提交；必须仍是当前 HEAD 的祖先（或就是 HEAD）。 */
  readonly commitId: string;
  /** 项目根相对路径（posix）。 */
  readonly path: string;
  /**
   * 提交前真实 index 对该路径的条目（`null` = 当时未跟踪）。
   *
   * 传 `undefined` 时按提交的第一父树推导：待对齐提交之前该路径的 index 条目
   * 应与父提交一致（调用方预检已要求路径干净）。无论哪种来源，都只在当前暂存
   * 条目仍等于它时才自动对齐。
   */
  readonly expectedIndex?: GitIndexEntry | null;
  /** 额外环境变量（测试隔离 git 仓发现用；产品不传）。 */
  readonly env?: NodeJS.ProcessEnv;
}

/** 读某个提交树里单一路径的 blob 条目；路径不在树中返回 `null`。 */
async function readTreeEntry(
  root: string,
  commitish: string,
  path: string,
  env: NodeJS.ProcessEnv,
): Promise<GitIndexEntry | null> {
  const tree = await runGit(root, ['ls-tree', '-z', commitish, '--', path], { env });
  if (tree.exitCode !== 0) {
    throw new GitIsolatedCommitError('git-failed', `ls-tree ${commitish} -- ${path}`, tree.stderr);
  }
  const entry = tree.stdout.split('\0').find((line) => line !== '');
  if (entry === undefined) return null;
  const matched = /^(\d{6}) blob ([0-9a-f]+)\t/.exec(entry);
  if (matched === null) {
    throw new GitIsolatedCommitError('git-failed', `ls-tree output: ${entry}`);
  }
  return { mode: matched[1]!, blob: matched[2]! };
}

/**
 * 把真实 index 的单个路径对齐到当前 HEAD，用于「HEAD 已记录、index 未刷新」的自愈。
 *
 * 只读判定 + 至多一次 `update-index --cacheinfo`：不碰工作目录、不移动 HEAD、不删锁。
 * 待对齐提交必须仍在当前 HEAD 的祖先链上，且 HEAD 里该路径必须仍与待对齐提交一致
 * （外部提交改过同一路径就拒绝，不做猜测性修复）。
 *
 * 自动对齐的前提是「当前暂存条目仍是本次故障遗留」：当前 index 条目必须等于提交前
 * 快照（或按父提交推导出的遗留值），工作目录也必须与 HEAD 一致。用户之后对该路径
 * 的暂存/工作目录修改一律 `path-conflict`，原始字节保持不动。
 */
export async function gitAlignIndexToCommit(root: string, input: AlignIndexInput): Promise<void> {
  const path = assertRelativePath(input.path);
  await assertOwnRepository(root, input.env);
  const readOnlyEnv = { GIT_OPTIONAL_LOCKS: '0', ...(input.env ?? {}) };
  const head = await runGit(root, ['rev-parse', 'HEAD'], { env: readOnlyEnv });
  if (head.exitCode !== 0) {
    throw new GitIsolatedCommitError('unborn-head', root, head.stderr);
  }
  const headId = head.stdout.trim();

  const ancestor = await runGit(root, ['merge-base', '--is-ancestor', input.commitId, headId], {
    env: readOnlyEnv,
  });
  if (ancestor.exitCode === 1) {
    throw new GitIsolatedCommitError(
      'head-moved',
      `${input.commitId} is not an ancestor of ${headId}`,
    );
  }
  if (ancestor.exitCode !== 0) {
    throw new GitIsolatedCommitError('git-failed', 'merge-base --is-ancestor', ancestor.stderr);
  }

  const headEntry = await readTreeEntry(root, headId, path, readOnlyEnv);
  if (headEntry === null) {
    throw new GitIsolatedCommitError('path-missing', `${path} not in ${headId}`);
  }
  const commitEntry = await readTreeEntry(root, input.commitId, path, readOnlyEnv);
  if (commitEntry === null) {
    throw new GitIsolatedCommitError('path-missing', `${path} not in ${input.commitId}`);
  }

  const unmerged = await runGit(root, ['ls-files', '--unmerged', '--', path], {
    env: readOnlyEnv,
  });
  if (unmerged.exitCode !== 0) {
    throw new GitIsolatedCommitError(
      'git-failed',
      `ls-files --unmerged -- ${path}`,
      unmerged.stderr,
    );
  }
  if (unmerged.stdout.trim() !== '') {
    throw new GitIsolatedCommitError('path-conflict', `${path} 存在未解决的暂存冲突`);
  }

  const current = (await readIndexEntries(root, [path], readOnlyEnv))[path] ?? null;
  if (sameIndexEntry(current, headEntry)) {
    // 已对齐（或用户暂存的内容恰好就是 HEAD）：只验证暂存区干净，不做写操作。
    // 外部提交即使随后改过该路径，只要 index 已与 HEAD 一致，待对齐状态就已解除。
    const staged = await runGit(
      root,
      ['diff', '--no-ext-diff', '--cached', '--quiet', '--', path],
      {
        env: readOnlyEnv,
      },
    );
    if (staged.exitCode !== 0) {
      throw new GitIsolatedCommitError(
        'verify-failed',
        `index not aligned to ${headId} for ${path}`,
        staged.stderr,
      );
    }
    return;
  }

  if (commitEntry.mode !== headEntry.mode || commitEntry.blob !== headEntry.blob) {
    throw new GitIsolatedCommitError(
      'path-conflict',
      `${path} 在待对齐提交之后被外部提交改过（commit=${commitEntry.blob}, head=${headEntry.blob}）`,
    );
  }

  let expected: GitIndexEntry | null;
  if (input.expectedIndex !== undefined) {
    expected = input.expectedIndex;
  } else {
    const parent = await runGit(root, ['rev-parse', '--verify', `${input.commitId}^`], {
      env: readOnlyEnv,
    });
    expected =
      parent.exitCode === 0
        ? await readTreeEntry(root, parent.stdout.trim(), path, readOnlyEnv)
        : null;
  }
  if (!sameIndexEntry(current, expected)) {
    throw new GitIsolatedCommitError(
      'path-conflict',
      `${path} 的暂存条目已不是待对齐遗留状态（index=${current?.blob ?? 'absent'}, expected=${expected?.blob ?? 'absent'}）`,
    );
  }

  // 工作目录也必须是待对齐提交写入的那份字节；用户改过就保留现场并阻断。
  // 不能用 `git diff HEAD`：index 里的遗留删除会把未跟踪的工作目录文件挡在 diff 之外。
  const worktree = await runGit(root, ['hash-object', '--', path], { env: readOnlyEnv });
  if (worktree.exitCode !== 0) {
    throw new GitIsolatedCommitError('path-conflict', `${path} 工作目录文件不可读`);
  }
  if (worktree.stdout.trim() !== headEntry.blob) {
    throw new GitIsolatedCommitError('path-conflict', `${path} 工作目录内容与 HEAD 不一致`);
  }

  // 条件写入（D-239）：持锁状态下证明「当前暂存条目仍是刚验证过的遗留条目」后才
  // 写入 HEAD 条目。上方各道前置是在锁外读的，锁等待期间（含本次调用之前）用户对
  // 同一路径的新暂存一律在写入前被拦下 → path-conflict，用户暂存/工作目录/HEAD/
  // 待对齐标记全部原样保留，绝不覆盖。
  await writeRealIndexEntriesConditional(root, {
    paths: [path],
    expected: { [path]: current },
    entries: { [path]: headEntry },
    env: readOnlyEnv,
  });

  const staged = await runGit(root, ['diff', '--no-ext-diff', '--cached', '--quiet', '--', path], {
    env: readOnlyEnv,
  });
  if (staged.exitCode !== 0) {
    throw new GitIsolatedCommitError(
      'verify-failed',
      `index not aligned to ${headId} for ${path}`,
      staged.stderr,
    );
  }
}

export interface FindRecordedCommitInput {
  /** 仓库内相对路径（posix）。 */
  readonly path: string;
  /** 期望的文件内容（与历史 blob 逐字节比对）。 */
  readonly expectedText: string;
  /** 最多检查的候选提交数（默认 20；新到旧）。 */
  readonly maxCommits?: number;
  /** 额外环境变量（测试隔离 git 仓发现用；产品不传）。 */
  readonly env?: NodeJS.ProcessEnv;
}

export type FindRecordedCommitResult =
  | { readonly kind: 'found'; readonly commitId: string }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'unavailable'; readonly stderr: string };

/**
 * 「Git 已记录」的权威判定：历史中是否存在「树中 `<path>` 的 blob 与 expectedText
 * 逐字节一致」的提交。走 `git log -- <path>` 的候选提交新到旧逐个 `git show` 比对。
 * 不是仓库 → `unavailable`（调用方按无仓库分层）；空历史 → `not-found`。
 */
export async function gitFindRecordedCommit(
  root: string,
  input: FindRecordedCommitInput,
): Promise<FindRecordedCommitResult> {
  const path = assertRelativePath(input.path);
  const maxCommits = input.maxCommits ?? 20;
  const logArgs = ['log', `--max-count=${maxCommits}`, '--format=%H', '--', path];
  const log = await runGit(root, logArgs, {
    ...(input.env === undefined ? {} : { env: input.env }),
  });
  if (log.exitCode !== 0) {
    if (/not a git repository/i.test(log.stderr)) {
      return { kind: 'unavailable', stderr: log.stderr };
    }
    // 空历史（还没有任何提交）＝肯定没记录过，不是故障。
    if (/does not have any commits yet|unknown revision|bad default revision/i.test(log.stderr)) {
      return { kind: 'not-found' };
    }
    throw throwForFailure(logArgs, log);
  }
  const candidates = log.stdout.split('\n').filter((line) => line !== '');
  for (const candidate of candidates) {
    const show = await runGit(root, ['show', `${candidate}:${path}`], {
      ...(input.env === undefined ? {} : { env: input.env }),
    });
    if (show.exitCode !== 0) continue; // 该提交树里没有这个路径，看下一个候选。
    if (show.stdout === input.expectedText) return { kind: 'found', commitId: candidate };
  }
  return { kind: 'not-found' };
}

/** 与 commands.ts 的既有错误同型：不是仓库的失败用独立 reason 便于上层映射。 */
export { GitServiceError };
