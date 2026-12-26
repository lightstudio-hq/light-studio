/**
 * 历史提交差异预览与双保险正向还原提交（ADR-0118 / D-319）。
 *
 * 硬约束：
 * - 绝不执行 `git reset --hard`，绝不改写已有提交历史；
 * - 恢复前若工作区有任何未提交改动（含未跟踪的非忽略文件），先自动提交一笔安全快照；
 * - 基于目标提交的 tree 用 `git commit-tree` 生成一条新的正向还原提交，再用 CAS
 *   `git update-ref HEAD <new> <parent>` 前进当前分支，最后用 `git read-tree -m -u`
 *   对齐真实索引与工作区（删除新版新增文件、恢复旧版删除文件、保持 `.gitignore` 忽略文件零改动）。
 */

import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GitServiceError } from './errors.js';
import { APP_GIT_IDENTITY, resolveCommitIdentity, type CommitIdentity } from './identity.js';
import { verifyOwnRepository } from './repo-guard.js';
import { gitIndexLockPath, runGit, throwForFailure } from './run.js';

const COMMIT_HASH_PATTERN = /^[0-9a-f]{7,64}$/iu;
const DEFAULT_MAX_DIFF_BYTES = 256 * 1024;
const SNAPSHOT_EXCLUDED_EXACT = new Set(['.lock']);
const SNAPSHOT_EXCLUDED_PREFIXES = [
  '.studio/',
  '.drafts/',
  '.txn/',
  '.trash/',
  '.preview/',
  '.git/',
  'dist/',
  'exports/',
  'assets/originals/',
  'assets/public/',
  'checks/',
] as const;

function normalizePorcelainPath(raw: string): string {
  return raw.replace(/\\/gu, '/').replace(/^\.\//u, '');
}

function isExcludedSnapshotPath(rawPath: string): boolean {
  const normalized = normalizePorcelainPath(rawPath);
  if (normalized === '' || SNAPSHOT_EXCLUDED_EXACT.has(normalized)) {
    return true;
  }
  return SNAPSHOT_EXCLUDED_PREFIXES.some(
    (prefix) => normalized === prefix.slice(0, -1) || normalized.startsWith(prefix),
  );
}

/**
 * 解析 `git status --porcelain=v1 --untracked-files=all -z` 输出，
 * 过滤掉内部运行态与派生缓存目录（兼容重命名/复制的双路径格式）。
 */
function parseAllowedSnapshotPaths(porcelainStdout: string): string[] {
  const tokens = porcelainStdout.split('\0');
  const allowed: string[] = [];
  const seen = new Set<string>();
  const pushIfAllowed = (candidate: string | undefined): void => {
    if (candidate === undefined || candidate.length === 0) {
      return;
    }
    if (!isExcludedSnapshotPath(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      allowed.push(candidate);
    }
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (entry === undefined || entry.length < 4) {
      continue;
    }
    const xy = entry.slice(0, 2);
    const firstPath = entry.slice(3);
    pushIfAllowed(firstPath);
    if (xy.includes('R') || xy.includes('C')) {
      i += 1;
      pushIfAllowed(tokens[i]);
    }
  }
  return allowed;
}

export interface CommitDiffResult {
  readonly commit: string;
  readonly files: readonly string[];
  readonly diff: string;
  readonly truncated: boolean;
}

export interface CommitDiffOptions {
  readonly maxBytes?: number;
}

export interface RestoreCommitForwardResult {
  readonly ok: true;
  readonly restoredCommitId: string;
  readonly targetCommitId: string;
  readonly previousCommitId: string;
  readonly snapshotCommitId: string | null;
}

export type RestoreCommitForwardFailureReason =
  | 'invalid-commit'
  | 'commit-not-found'
  | 'not-a-repository'
  | 'unborn-head'
  | 'index-lock'
  | 'head-moved'
  | 'git-failed';

export type RestoreCommitForwardOutcome =
  | RestoreCommitForwardResult
  | {
      readonly ok: false;
      readonly reason: RestoreCommitForwardFailureReason;
      readonly detail: string;
      readonly snapshotCommitId?: string | null;
    };

function truncateUtf8Safe(
  input: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  const bytes = Buffer.from(input, 'utf8');
  if (bytes.byteLength <= maxBytes) {
    return { text: input, truncated: false };
  }
  let end = Math.max(0, maxBytes);
  // 向前回退，避免截断多字节 UTF-8 字符中间字节（continuation byte: 10xxxxxx）。
  while (end > 0 && end < bytes.byteLength && (bytes[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return { text: bytes.subarray(0, end).toString('utf8'), truncated: true };
}

function isValidCommitHash(value: string): boolean {
  return typeof value === 'string' && COMMIT_HASH_PATTERN.test(value);
}

/**
 * 读取指定提交的变更文件列表与 patch 预览（兼容根提交，严格校验 commit hash，按字节安全截断）。
 */
export async function gitShowCommitDiff(
  root: string,
  commitHash: string,
  options: CommitDiffOptions = {},
): Promise<CommitDiffResult> {
  if (!isValidCommitHash(commitHash)) {
    throw new GitServiceError('git-failed', `非法的提交哈希：${JSON.stringify(commitHash)}`, {
      command: ['show'],
    });
  }

  const repoCheck = await verifyOwnRepository(root);
  if (!repoCheck.ok) {
    throw new GitServiceError(
      repoCheck.reason === 'no-repository' ? 'not-a-repository' : 'git-failed',
      repoCheck.detail,
      { command: ['rev-parse', '--show-toplevel'], stderr: repoCheck.stderr },
    );
  }

  const verifyArgs = ['rev-parse', '--verify', `${commitHash}^{commit}`];
  const verified = await runGit(root, verifyArgs);
  if (verified.exitCode !== 0) {
    throw throwForFailure(verifyArgs, verified);
  }
  const fullCommit = verified.stdout.trim();

  const filesArgs = ['show', '--no-color', '--name-only', '--pretty=format:', '-z', fullCommit];
  const filesResult = await runGit(root, filesArgs);
  if (filesResult.exitCode !== 0) {
    throw throwForFailure(filesArgs, filesResult);
  }
  const seen = new Set<string>();
  const files: string[] = [];
  for (const part of filesResult.stdout.split('\u0000')) {
    const cleaned = part.replace(/^[\r\n]+/u, '').replace(/[\r\n]+$/u, '');
    if (cleaned !== '' && !seen.has(cleaned)) {
      seen.add(cleaned);
      files.push(cleaned);
    }
  }

  const diffArgs = ['show', '--no-ext-diff', '--no-color', '--stat', '--patch', fullCommit];
  const diffResult = await runGit(root, diffArgs);
  if (diffResult.exitCode !== 0) {
    throw throwForFailure(diffArgs, diffResult);
  }

  const maxBytes = options.maxBytes ?? DEFAULT_MAX_DIFF_BYTES;
  const safeMax = Number.isInteger(maxBytes) && maxBytes >= 0 ? maxBytes : DEFAULT_MAX_DIFF_BYTES;
  const { text, truncated } = truncateUtf8Safe(diffResult.stdout, safeMax);

  return {
    commit: fullCommit,
    files,
    diff: text,
    truncated,
  };
}

/**
 * 双保险正向还原提交：
 * 1. 校验目标哈希并确认提交存在；
 * 2. 若工作区存在任何未提交改动（已暂存/未暂存/未跟踪非忽略），先自动提交一笔安全快照；
 * 3. 基于目标提交的 tree 创建一条新的正向还原提交，CAS 推进 `HEAD` 并同步索引与工作区。
 */
export async function gitRestoreCommitForward(
  root: string,
  targetCommitHash: string,
  identity?: CommitIdentity,
): Promise<RestoreCommitForwardOutcome> {
  if (!isValidCommitHash(targetCommitHash)) {
    return {
      ok: false,
      reason: 'invalid-commit',
      detail: `invalid commit hash: ${JSON.stringify(targetCommitHash)}`,
    };
  }

  const repoCheck = await verifyOwnRepository(root);
  if (!repoCheck.ok) {
    return {
      ok: false,
      reason: repoCheck.reason === 'no-repository' ? 'not-a-repository' : 'git-failed',
      detail: repoCheck.detail,
    };
  }

  const lockPath = gitIndexLockPath(root);
  if (existsSync(lockPath)) {
    return { ok: false, reason: 'index-lock', detail: lockPath };
  }

  const targetVerify = await runGit(root, [
    'rev-parse',
    '--verify',
    `${targetCommitHash}^{commit}`,
  ]);
  if (targetVerify.exitCode !== 0) {
    if (/not a git repository/i.test(targetVerify.stderr)) {
      return { ok: false, reason: 'not-a-repository', detail: targetVerify.stderr.trim() };
    }
    return {
      ok: false,
      reason: 'commit-not-found',
      detail: targetVerify.stderr.trim() || targetCommitHash,
    };
  }
  const targetCommitId = targetVerify.stdout.trim();

  const treeVerify = await runGit(root, ['rev-parse', '--verify', `${targetCommitId}^{tree}`]);
  if (treeVerify.exitCode !== 0) {
    return { ok: false, reason: 'git-failed', detail: treeVerify.stderr.trim() };
  }
  const targetTreeId = treeVerify.stdout.trim();

  const headVerify = await runGit(root, ['rev-parse', '--verify', 'HEAD']);
  if (headVerify.exitCode !== 0) {
    if (/not a git repository/i.test(headVerify.stderr)) {
      return { ok: false, reason: 'not-a-repository', detail: headVerify.stderr.trim() };
    }
    return { ok: false, reason: 'unborn-head', detail: headVerify.stderr.trim() };
  }
  const previousCommitId = headVerify.stdout.trim();

  const symbolicHead = await runGit(root, ['symbolic-ref', '-q', 'HEAD']);
  if (symbolicHead.exitCode !== 0) {
    return {
      ok: false,
      reason: 'git-failed',
      detail: 'detached-head',
    };
  }

  const shortHash = targetCommitId.slice(0, 7);
  const resolvedIdentity = identity ?? (await resolveCommitIdentity(root)) ?? APP_GIT_IDENTITY;
  const commitEnv: NodeJS.ProcessEnv = {
    GIT_AUTHOR_NAME: resolvedIdentity.name,
    GIT_AUTHOR_EMAIL: resolvedIdentity.email,
    GIT_COMMITTER_NAME: resolvedIdentity.name,
    GIT_COMMITTER_EMAIL: resolvedIdentity.email,
  };
  const commitDefine: (readonly [string, string])[] = [
    ['commit.gpgsign', 'false'],
    ['user.name', resolvedIdentity.name],
    ['user.email', resolvedIdentity.email],
  ];

  const previousTreeVerify = await runGit(root, [
    'rev-parse',
    '--verify',
    `${previousCommitId}^{tree}`,
  ]);
  if (previousTreeVerify.exitCode !== 0) {
    return { ok: false, reason: 'git-failed', detail: previousTreeVerify.stderr.trim() };
  }
  const previousTreeId = previousTreeVerify.stdout.trim();

  // 检查是否存在未提交改动（含未跟踪的非忽略文件），如有则用隔离临时索引提交安全快照，绝不卷入已暂存的排除路径。
  let parentHead = previousCommitId;
  let snapshotCommitId: string | null = null;
  const statusResult = await runGit(root, [
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
    '-z',
  ]);
  if (statusResult.exitCode !== 0) {
    return { ok: false, reason: 'git-failed', detail: statusResult.stderr.trim() };
  }
  if (statusResult.stdout.length > 0) {
    const allowedPaths = parseAllowedSnapshotPaths(statusResult.stdout);
    if (allowedPaths.length > 0) {
      const tempDir = await mkdtemp(join(tmpdir(), 'psb-restore-idx-'));
      const snapEnv: NodeJS.ProcessEnv = { GIT_INDEX_FILE: join(tempDir, 'index') };
      try {
        const seedRes = await runGit(root, ['read-tree', previousCommitId], { env: snapEnv });
        if (seedRes.exitCode !== 0) {
          return { ok: false, reason: 'git-failed', detail: seedRes.stderr.trim() };
        }
        const addResult = await runGit(
          root,
          ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'],
          { env: snapEnv, input: `${allowedPaths.join('\0')}\0` },
        );
        if (addResult.exitCode !== 0) {
          return { ok: false, reason: 'git-failed', detail: addResult.stderr.trim() };
        }
        const writeTreeRes = await runGit(root, ['write-tree'], { env: snapEnv });
        if (writeTreeRes.exitCode !== 0) {
          return { ok: false, reason: 'git-failed', detail: writeTreeRes.stderr.trim() };
        }
        const snapshotTreeId = writeTreeRes.stdout.trim();
        if (snapshotTreeId !== previousTreeId) {
          const snapshotMessage = `chore(snapshot): auto-save before restore to ${shortHash}\n`;
          const snapshotCommit = await runGit(
            root,
            ['commit-tree', snapshotTreeId, '-p', previousCommitId],
            {
              define: commitDefine,
              env: commitEnv,
              input: snapshotMessage,
            },
          );
          if (snapshotCommit.exitCode !== 0) {
            return { ok: false, reason: 'git-failed', detail: snapshotCommit.stderr.trim() };
          }
          const candidateSnapId = snapshotCommit.stdout.trim();
          const snapUpdateRef = await runGit(root, [
            'update-ref',
            'HEAD',
            candidateSnapId,
            previousCommitId,
          ]);
          if (snapUpdateRef.exitCode !== 0) {
            return { ok: false, reason: 'head-moved', detail: snapUpdateRef.stderr.trim() };
          }
          snapshotCommitId = candidateSnapId;
          parentHead = snapshotCommitId;

          // 同步允许路径进真实索引（避免 read-tree -m -u 拒绝覆盖未暂存修改，同时不触碰排除路径的既有暂存）。
          const lsIndexed = await runGit(root, ['ls-files', '-z', '--', ...allowedPaths], {
            env: { GIT_OPTIONAL_LOCKS: '0' },
          });
          const indexedSet = new Set(
            lsIndexed.exitCode === 0
              ? lsIndexed.stdout.split('\u0000').filter((item) => item !== '')
              : [],
          );
          const syncPaths = allowedPaths.filter(
            (rel) => indexedSet.has(rel) || existsSync(join(root, ...rel.split('/'))),
          );
          if (syncPaths.length > 0) {
            const syncRes = await runGit(
              root,
              ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'],
              { input: `${syncPaths.join('\0')}\0` },
            );
            if (syncRes.exitCode !== 0) {
              return {
                ok: false,
                reason: 'git-failed',
                detail: syncRes.stderr.trim(),
                snapshotCommitId,
              };
            }
          }
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  // 直接用目标提交的 tree 创建新的正向提交，绝不改写历史或执行 reset --hard。
  const restoreMessage = `chore(restore): restore content to ${shortHash}\n`;
  const commitTree = await runGit(root, ['commit-tree', targetTreeId, '-p', parentHead], {
    define: [['commit.gpgsign', 'false']],
    env: commitEnv,
    input: restoreMessage,
  });
  if (commitTree.exitCode !== 0) {
    return {
      ok: false,
      reason: 'git-failed',
      detail: commitTree.stderr.trim(),
      ...(snapshotCommitId === null ? {} : { snapshotCommitId }),
    };
  }
  const restoredCommitId = commitTree.stdout.trim();

  // CAS 前进 HEAD：外部并发移动 HEAD 时失败，不覆盖他人提交。
  const updateRef = await runGit(root, ['update-ref', 'HEAD', restoredCommitId, parentHead]);
  if (updateRef.exitCode !== 0) {
    return {
      ok: false,
      reason: 'head-moved',
      detail: updateRef.stderr.trim(),
      ...(snapshotCommitId === null ? {} : { snapshotCommitId }),
    };
  }

  // 两树合并同步索引与工作区：删除新版新增文件、恢复旧版删除文件、保留 .gitignore 忽略文件零改动。
  const readTree = await runGit(root, ['read-tree', '-m', '-u', parentHead, restoredCommitId]);
  if (readTree.exitCode !== 0) {
    await runGit(root, ['update-ref', 'HEAD', parentHead, restoredCommitId]);
    return {
      ok: false,
      reason: 'git-failed',
      detail: readTree.stderr.trim(),
      ...(snapshotCommitId === null ? {} : { snapshotCommitId }),
    };
  }

  // 两树合并对 parentHead 与 restoredCommitId 同哈希的已跟踪文件不做覆写；
  // 若此类受跟踪文件在工作区已被删除（例如被排除快照目录内已入库的历史原片），
  // 仅按索引补齐磁盘缺失项，绝不覆写已存在或被忽略的文件。
  const missingTracked = await runGit(root, ['ls-files', '--deleted', '-z'], {
    env: { GIT_OPTIONAL_LOCKS: '0' },
  });
  if (missingTracked.exitCode === 0 && missingTracked.stdout.length > 0) {
    const checkoutMissing = await runGit(root, ['checkout-index', '--stdin', '-z', '--'], {
      input: missingTracked.stdout,
    });
    if (checkoutMissing.exitCode !== 0) {
      await runGit(root, ['update-ref', 'HEAD', parentHead, restoredCommitId]);
      return {
        ok: false,
        reason: 'git-failed',
        detail: checkoutMissing.stderr.trim(),
        ...(snapshotCommitId === null ? {} : { snapshotCommitId }),
      };
    }
  }

  return {
    ok: true,
    restoredCommitId,
    targetCommitId,
    previousCommitId,
    snapshotCommitId,
  };
}
