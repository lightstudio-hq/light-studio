/**
 * 真实索引的条件写入（ADR-0089 D-262）。
 *
 * 「读到什么 → 写回什么」如果不是在同一把锁里完成的，中间落到索引上的他人暂存就会被无声
 * 覆盖：r92 红证里，核对真实索引之后单独执行的 `git reset -- <paths>` 把用户刚暂存同一路径
 * 的内容换成了 HEAD 的对象。这里与 `commands-isolated.ts` 的 D-239 同源——产品自己独占
 * `.git/index.lock`，持锁期间读现状并逐条判定，再把「真实索引当前字节 + 本轮条目」做成
 * 影子索引，原子改名安装。验证与安装之间没有他人可写的窗口。
 *
 * 与 D-239 那个函数的差别只在判定：目标路径上如果已经有**别人的**条目（用户在期间暂存了
 * 同一路径的其它内容），不整体失败，而是把那个条目原样保留、其余路径照常对齐，并在结果里
 * 逐条报告。共享函数本身不改，导入历史与迁移的既有调用方行为不变。
 *
 * 永远不做的事：删他人的 `index.lock`；`git reset`；整份索引覆盖；没持锁就写索引。
 */

import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

import type { GitIndexEntry } from './commands-isolated.js';
import { GitServiceError } from './errors.js';
import { runGit } from './run.js';

/** 真实索引被别人占用时的有界等待上限；等不到就如实报「没写」，不删锁、不硬来。 */
export const INDEX_LOCK_WAIT_MS = 3_000;
const LOCK_RETRY_DELAYS_MS = [50, 100, 200, 400, 800] as const;
const RENAME_RETRY_DELAYS_MS = [50, 100, 200] as const;

/** 一次条件写入的请求。 */
export interface IndexAlignmentInput {
  /** 要对齐的路径（项目根相对，posix）。 */
  readonly paths: readonly string[];
  /** 每个路径的目标条目（通常是 HEAD 提交树里的那一条）。 */
  readonly targets: Readonly<Record<string, GitIndexEntry>>;
  /** 只读命令用的环境变量；调用方传 `GIT_OPTIONAL_LOCKS=0` 与测试隔离用的配置。 */
  readonly env?: NodeJS.ProcessEnv;
  /** 等锁上限（毫秒）。 */
  readonly lockWaitMs?: number;
  /**
   * 影子索引核对通过、安装之前调用。回调必须在返回 `ok` 前自行取得足以阻止
   * 外部改写目标引用的保护，并在 `release` 里释放；返回非 ok 时本函数不安装索引。
   */
  readonly beforeInstall?: () => Promise<
    | { readonly ok: true; readonly release: () => Promise<void> }
    | { readonly ok: false; readonly detail: string }
  >;
}

/**
 * 结果只有三种，调用方据「索引到底动没动」分别收尾：
 * - `aligned`：本轮路径都已与目标一致；`preserved` 是用户在同一路径上自己的暂存，原样保留；
 * - `not-aligned`：什么都没写入（锁一直被占，或安装前出错）；
 * - `unverified`：索引已经安装，但安装后复核没通过——状态不明，调用方必须按最坏情况保留现场。
 */
export type IndexAlignment =
  | { readonly kind: 'aligned'; readonly preserved: readonly string[] }
  | {
      readonly kind: 'not-aligned';
      readonly reason: 'lock-busy' | 'git-failed';
      readonly detail: string;
    }
  | { readonly kind: 'unverified'; readonly detail: string };

function errno(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

function tailOf(text: string): string {
  const normalized = text.trim();
  return normalized.length <= 400 ? normalized : `…${normalized.slice(-400)}`;
}

/** 真实索引与其锁文件的绝对路径（worktree 仓库由 git 自己给出）。 */
async function resolveRealIndexPaths(
  root: string,
  env: NodeJS.ProcessEnv,
): Promise<{ readonly indexFile: string; readonly lockFile: string } | null> {
  const index = await runGit(root, ['rev-parse', '--path-format=absolute', '--git-path', 'index'], {
    env,
  });
  const lock = await runGit(
    root,
    ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock'],
    {
      env,
    },
  );
  if (index.exitCode !== 0 || lock.exitCode !== 0 || index.stdout.trim() === '') return null;
  return { indexFile: index.stdout.trim(), lockFile: lock.stdout.trim() };
}

/**
 * 真实索引不存在时影子索引的最小合法起点：12 字节 DIRC v2 空头 + 其校验和
 * （sha1 仓库 20 字节，sha256 仓库 32 字节——尾校验跟着仓库的对象格式走）。
 * git 拒绝 0 字节索引文件，但接受这个空索引并继续 `--cacheinfo`。
 */
function emptyIndexSeed(algorithm: 'sha1' | 'sha256'): Buffer {
  const header = Buffer.alloc(12);
  header.write('DIRC', 0, 'latin1');
  header.writeUInt32BE(2, 4);
  header.writeUInt32BE(0, 8);
  return Buffer.concat([header, createHash(algorithm).update(header).digest()]);
}

/** `ls-files --stage -z` 的一条记录：`<mode> <oid> <stage>\t<path>`。 */
interface StageRecord {
  readonly mode: string;
  readonly blob: string;
  readonly stage: string;
  readonly path: string;
}

function parseStageRecords(stdout: string): StageRecord[] {
  const records: StageRecord[] = [];
  for (const record of stdout.split('\0')) {
    if (record === '') continue;
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [mode = '', blob = '', stage = ''] = record.slice(0, tab).split(' ');
    if (mode === '' || blob === '' || stage === '') continue;
    records.push({ mode, blob, stage, path: record.slice(tab + 1) });
  }
  return records;
}

function sameEntry(
  left: GitIndexEntry | null | undefined,
  right: GitIndexEntry | null | undefined,
): boolean {
  if (left === null || left === undefined || right === null || right === undefined) {
    return left === right;
  }
  return left.mode === right.mode && left.blob === right.blob;
}

/** 真实索引里指定路径的 stage-0 条目；没有就是 `null`。Git 出错时整个返回 `null`。 */
async function readIndexEntries(
  root: string,
  paths: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<Map<string, GitIndexEntry | null> | null> {
  const result = await runGit(root, ['ls-files', '--stage', '-z', '--', ...paths], { env });
  if (result.exitCode !== 0) return null;
  const snapshot = new Map<string, GitIndexEntry | null>();
  for (const path of paths) snapshot.set(path, null);
  for (const record of parseStageRecords(result.stdout)) {
    if (record.stage === '0' && paths.includes(record.path)) {
      snapshot.set(record.path, { mode: record.mode, blob: record.blob });
    }
  }
  return snapshot;
}

/** 整份索引的 stage 条目（排序后的文本行），用于逐条核对「其他路径原样」。 */
async function listAllEntries(root: string, env: NodeJS.ProcessEnv): Promise<string[] | null> {
  const result = await runGit(root, ['ls-files', '--stage', '-z'], { env });
  if (result.exitCode !== 0) return null;
  return parseStageRecords(result.stdout)
    .map((record) => `${record.mode} ${record.blob} ${record.stage}\t${record.path}`)
    .sort();
}

/** 独占取得索引锁：存在即有界等待，到点放弃；任何情况下都不碰别人的锁文件。 */
async function acquireExclusiveLock(lockFile: string, waitMs: number): Promise<number | null> {
  const deadline = Date.now() + waitMs;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return openSync(lockFile, 'wx');
    } catch (error) {
      if (errno(error) !== 'EEXIST') {
        throw new GitServiceError('git-failed', `无法创建索引锁 ${lockFile}`, { cause: error });
      }
      const wait = LOCK_RETRY_DELAYS_MS[Math.min(attempt, LOCK_RETRY_DELAYS_MS.length - 1)] ?? 50;
      if (Date.now() + wait > deadline) return null;
      await delay(wait);
    }
  }
}

/** 原子改名安装；被杀软或索引器短暂占住时有限重试。 */
async function installShadow(lockFile: string, indexFile: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(lockFile, indexFile);
      return;
    } catch (error) {
      const code = errno(error);
      const transient = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      if (!transient || attempt >= RENAME_RETRY_DELAYS_MS.length) {
        throw new GitServiceError('git-failed', `安装索引失败 ${indexFile}`, { cause: error });
      }
      await delay(RENAME_RETRY_DELAYS_MS[attempt] ?? 50);
    }
  }
}

/**
 * 把本轮路径在真实索引里的条目对齐到目标条目，全程在同一把索引锁的保护下。
 *
 * 持锁后逐条判定：已是目标 → 不动；索引里没有 → 写入目标；已有别人的条目 → 原样保留并报告。
 * 随后以真实索引的当前字节为底做影子索引（其他路径的暂存原样带过去），核对无误才原子安装。
 */
export async function alignRealIndexEntries(
  root: string,
  input: IndexAlignmentInput,
): Promise<IndexAlignment> {
  const paths = [...input.paths];
  // 只读命令不让 git 顺手刷新索引：既避免误写，也避免撞我们自己持有的锁。
  const env: NodeJS.ProcessEnv = { GIT_OPTIONAL_LOCKS: '0', ...(input.env ?? {}) };
  if (paths.length === 0) return { kind: 'aligned', preserved: [] };
  for (const path of paths) {
    if (input.targets[path] === undefined) {
      throw new GitServiceError('git-failed', `alignRealIndexEntries 缺少 ${path} 的目标条目`, {
        command: ['ls-files', '--stage'],
      });
    }
  }

  const located = await resolveRealIndexPaths(root, env);
  if (located === null) {
    return { kind: 'not-aligned', reason: 'git-failed', detail: '无法定位真实索引与索引锁' };
  }
  const { indexFile, lockFile } = located;

  let handle: number | null = null;
  /** 锁文件是我们独占创建的：只有这时清理才轮得到我们。 */
  let owned = false;
  /** rename 安装成功的那一刻置位：其后旧锁路径上的任何文件都属于下一位写入者。 */
  let installed = false;
  try {
    const acquired = await acquireExclusiveLock(lockFile, input.lockWaitMs ?? INDEX_LOCK_WAIT_MS);
    if (acquired === null) {
      return {
        kind: 'not-aligned',
        reason: 'lock-busy',
        detail: `真实索引一直被占用（${lockFile}），未写入任何条目`,
      };
    }
    handle = acquired;
    owned = true;

    // ── 持锁判定 ────────────────────────────────────────────────────────────────
    const unmerged = await runGit(root, ['ls-files', '--unmerged', '-z', '--', ...paths], { env });
    if (unmerged.exitCode !== 0) {
      return {
        kind: 'not-aligned',
        reason: 'git-failed',
        detail: `读取未合并条目失败：${tailOf(unmerged.stderr)}`,
      };
    }
    const conflicted = new Set(
      unmerged.stdout
        .split('\0')
        .filter((record) => record !== '')
        .map((record) => record.slice(record.indexOf('\t') + 1)),
    );
    const current = await readIndexEntries(root, paths, env);
    if (current === null) {
      return { kind: 'not-aligned', reason: 'git-failed', detail: '读取真实索引失败' };
    }
    const preserved: string[] = [];
    const pending: string[] = [];
    for (const path of paths) {
      const now = current.get(path) ?? null;
      const target = input.targets[path];
      if (target === undefined) continue;
      if (conflicted.has(path)) {
        // 未解决的冲突条目是别人的现场：不碰。
        preserved.push(path);
      } else if (sameEntry(now, target)) {
        continue;
      } else if (now === null) {
        pending.push(path);
      } else {
        preserved.push(path);
      }
    }
    if (pending.length === 0) return { kind: 'aligned', preserved };

    // ── 影子索引：以真实索引当前字节为底 ───────────────────────────────────────
    closeSync(handle);
    handle = null;
    const before = await listAllEntries(root, env);
    if (before === null) {
      return { kind: 'not-aligned', reason: 'git-failed', detail: '读取真实索引全部条目失败' };
    }
    // 仓库的对象格式从目标条目的对象 ID 长度看：64 位是 sha256，其余按 sha1。
    const firstTarget = pending
      .map((path) => input.targets[path]?.blob ?? '')
      .find((blob) => blob !== '');
    const algorithm: 'sha1' | 'sha256' = firstTarget?.length === 64 ? 'sha256' : 'sha1';
    writeFileSync(
      lockFile,
      existsSync(indexFile) ? readFileSync(indexFile) : emptyIndexSeed(algorithm),
    );
    // 三参数形态：路径里有逗号也不会被当成分隔符。
    const cacheArgs: string[] = [];
    for (const path of pending) {
      const target = input.targets[path];
      if (target === undefined) continue;
      cacheArgs.push('--cacheinfo', target.mode, target.blob, path);
    }
    const update = await runGit(root, ['update-index', '--add', ...cacheArgs], {
      env: { ...env, GIT_INDEX_FILE: lockFile },
    });
    if (update.exitCode !== 0) {
      return {
        kind: 'not-aligned',
        reason: 'git-failed',
        detail: `影子索引更新失败：${tailOf(update.stderr)}`,
      };
    }
    const shadow = await listAllEntries(root, { ...env, GIT_INDEX_FILE: lockFile });
    if (shadow === null) {
      return { kind: 'not-aligned', reason: 'git-failed', detail: '读取影子索引失败' };
    }
    // 预期 = 原索引逐条（本轮待写路径换成目标条目）；保留其他路径（含多阶段冲突条目）完整不变。
    const pendingSet = new Set(pending);
    const expectedLines = before.filter(
      (line) => !pendingSet.has(line.slice(line.indexOf('\t') + 1)),
    );
    for (const path of pending) {
      const target = input.targets[path];
      if (target === undefined) continue;
      expectedLines.push(`${target.mode} ${target.blob} 0\t${path}`);
    }
    const expected = expectedLines.sort();
    if (
      expected.length !== shadow.length ||
      expected.some((line, index) => line !== shadow[index])
    ) {
      return {
        kind: 'not-aligned',
        reason: 'git-failed',
        detail: '影子索引与预期不一致，未安装',
      };
    }

    // ── 安装前保护：持索引锁取得引用保护并复核，再安装 ─────────────────────────
    let releaseGuard: (() => Promise<void>) | undefined;
    if (input.beforeInstall !== undefined) {
      let guarded: Awaited<ReturnType<NonNullable<IndexAlignmentInput['beforeInstall']>>>;
      try {
        guarded = await input.beforeInstall();
      } catch (error) {
        return {
          kind: 'not-aligned',
          reason: 'git-failed',
          detail: `安装前复核失败：${error instanceof Error ? error.message : String(error)}`,
        };
      }
      if (!guarded.ok) {
        return {
          kind: 'not-aligned',
          reason: 'git-failed',
          detail: `安装前复核失败：${guarded.detail}`,
        };
      }
      releaseGuard = guarded.release;
    }

    try {
      // ── 原子安装 ──────────────────────────────────────────────────────────────
      await installShadow(lockFile, indexFile);
      installed = true;

      // ── 安装后复核：本轮路径已是目标，保留下来的他人条目没被动过 ───────────────
      const written = await readIndexEntries(root, pending, env);
      const kept =
        preserved.length === 0
          ? new Map<string, GitIndexEntry | null>()
          : await readIndexEntries(root, preserved, env);
      const intact =
        written !== null &&
        kept !== null &&
        pending.every((path) => {
          const target = input.targets[path];
          return target !== undefined && sameEntry(written.get(path) ?? null, target);
        }) &&
        preserved.every((path) => sameEntry(kept.get(path) ?? null, current.get(path) ?? null));
      if (!intact) {
        return { kind: 'unverified', detail: '索引已安装，但安装后复核未通过' };
      }
      return { kind: 'aligned', preserved };
    } finally {
      if (releaseGuard !== undefined) {
        try {
          await releaseGuard();
        } catch {
          // 引用保护释放失败不改变索引结论；引用锁会随 Git 进程退出释放。
        }
      }
    }
  } finally {
    if (handle !== null) closeSync(handle);
    // 只清理「自己创建且尚未改名安装」的锁：从未拿到锁时它属于他人；rename 安装成功后
    // 旧锁路径上随后出现的任何文件都是下一位写入者独占新建的锁，绝不按同名路径删除。
    if (owned && !installed && existsSync(lockFile)) {
      try {
        unlinkSync(lockFile);
      } catch {
        // 被并发改名/删除：不影响结论。
      }
    }
  }
}
