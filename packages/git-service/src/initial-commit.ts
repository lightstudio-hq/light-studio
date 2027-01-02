/**
 * 首次提交：候选 → 核对 → 转正 → 对齐（ADR-0089 D-261、D-262）。
 *
 * 为什么不直接 `git commit`：普通提交是「先更新 HEAD、再谈其它」。钩子在提交期间改了
 * 候选内容时，等调用方核对出来，HEAD 已经指向一笔含未知内容的提交（r92 红证：钩子把外部
 * 文件加进候选索引，init 报错退出，`git show HEAD:<外部文件>` 却读得回来）。
 *
 * 这里的顺序把「核对」挪到「更新 HEAD」之前：
 *
 * 1. **候选**：在 `<git-dir>/psb-init-<hex>/` 建一个一次性的候选目录——复制真实 `HEAD` 与
 *    `config` 的字节、建空的 `refs/heads/`，没有自己的对象库。以 `GIT_DIR=<候选目录>`、
 *    `GIT_WORK_TREE=<站点根>`、`GIT_OBJECT_DIRECTORY=<站点根>/.git/objects` 执行
 *    `git add -- <本轮路径>` 与普通 `git commit`。对象写进站点真实对象库；引用、操作记录、
 *    `COMMIT_EDITMSG`、索引都落在候选目录里。pre-commit 等钩子照常运行，拒绝即失败。
 *    这一步期间，真实的 `HEAD`、`refs/**`、`logs/**`、`index` 一个字节都不动。
 * 2. **核对**：候选提交无父提交；作者与提交者都是指定身份；文件集合恰好等于本轮路径；
 *    每个路径的对象 ID 等于调用方在写盘后记下的内容 ID。调用方还可以在此核对工作区。
 *    任何一项不符 → 否决候选，站点仍然没有首提交。
 * 3. **转正**：把「原目标引用的预期旧值」放进 Git 的引用事务——`start` →
 *    `update refs/heads/<原目标> <候选> <全零>` → `prepare`。`prepare` 由 Git 同时锁住
 *    `HEAD`（它指向该分支时）与原目标分支；持锁后重新读真实 `HEAD` 字节，确认符号目标
 *    仍是开工时那一条才 `commit`，否则 `abort`。不再执行 `git update-ref HEAD`（那会
 *    解引用「执行那一刻」的 HEAD，把首提交写进外部刚切到的分支）。
 * 4. **对齐**：把本轮路径在真实索引里的条目对齐到 HEAD（`index-align.ts`：持锁校验 →
 *    影子索引 → 原子安装）。用户在同一时间暂存了同一路径的其它内容时保留他的条目并报告。
 *
 * 结果按「HEAD 动没动、索引动没动」分五种，调用方据此刻画收尾：
 * - `ok`：HEAD 是核对过的首提交，真实索引已对齐（`index.preserved` 是被保留的用户暂存）；
 * - `not-committed`：已确证引用未写入，调用方按「未提交」处理；
 * - `head-moved`：外部改了历史；调用方必须整体保留；
 * - `index-unaligned`：首提交已在 HEAD，但真实索引缺本轮路径——此时后续提交会把
 *   「删除本轮文件」写进历史，调用方必须报失败且**不得**按「未提交」清理；
 * - `unconfirmed`：发送 commit 后超时/异常返回，引用现状不足以证明写入或未写入；调用方
 *   必须整体保留，不能把「没等到应答」当成「没写入」（r95 红证）。
 *
 * 候选目录的清理是收尾而不是结果：删不掉时只在结果上附 `leftover` 与一句遗留说明，
 * 绝不抛错盖过已经确定的首提交、索引与失败分档（D-264）。
 *
 * 边界（明写）：钩子在候选阶段看到的 Git 目录是候选目录，它对引用与仓库配置的写入都
 * 落在那里并随候选目录一起删除，不进入站点。
 */

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { assertCommitMessage } from './commit-message.js';
import type { GitIndexEntry } from './commands-isolated.js';
import { GitServiceError } from './errors.js';
import { alignRealIndexEntries, type IndexAlignment } from './index-align.js';
import type { CommitIdentity } from './identity.js';
import { gitIndexLockPath, resolveGitExecutable, runGit, sanitizeGitEnv } from './run.js';

/** 本轮应提交的每个路径作为 Git blob 的内容 ID；仓库对象格式是哪种就比哪种。 */
export interface ExpectedBlob {
  readonly sha1: string;
  readonly sha256: string;
}

export interface InitialCommitInput {
  readonly message: string;
  /** 本轮应提交、且只提交这些路径（项目根相对，posix）。 */
  readonly paths: readonly string[];
  /** 写盘之后、提交之前记下的内容 ID；候选树里每个路径的对象 ID 必须与之一致。 */
  readonly expectedBlobs: ReadonlyMap<string, ExpectedBlob>;
  readonly identity: CommitIdentity;
  /**
   * 候选树核对通过之后、HEAD 转正之前调用；抛错即否决候选。
   * 调用方在这里核对工作区仍是自己写下的字节。
   */
  readonly inspectWorktree?: () => Promise<void>;
  /** 测试隔离用（把全局/系统 Git 配置指向空文件）；产品不传。 */
  readonly env?: NodeJS.ProcessEnv;
  /** 真实索引被占用时的等待上限（毫秒）。 */
  readonly indexLockWaitMs?: number;
  /** 等待 `update-ref` 引用事务应答的上限（毫秒）；产品默认 10 秒，测试可调小。 */
  readonly refCommitWaitMs?: number;
  /**
   * 测试注入口：候选目录清理动作，默认 `rmSync`。产品不传；单测用它模拟
   * 「目录被占用、删不掉」，证明清理异常不会盖过已经确定的结果。
   */
  readonly removeCandidateDir?: (dir: string) => void;
}

export type InitialCommitResult =
  | {
      readonly ok: true;
      readonly commitId: string;
      readonly summary: string;
      /** 走到成功这一步，索引一定是「已对齐」；`preserved` 是被保留的用户暂存。 */
      readonly index: Extract<IndexAlignment, { readonly kind: 'aligned' }>;
      /** 一次性候选目录删不掉时保留下来并报告；不影响已确定的首提交与索引。 */
      readonly leftover?: string;
    }
  | {
      readonly ok: false;
      /** HEAD 从未被动过：站点仍然没有首提交。 */
      readonly phase: 'not-committed';
      readonly reason: 'index-locked' | 'git-failed' | 'rejected';
      readonly detail: string;
      /** Git 的 stderr 尾部（钩子输出等），给人看。 */
      readonly stderr: string;
      readonly leftover?: string;
    }
  | {
      readonly ok: false;
      /** 外部改了历史，或转正之后 HEAD 又被外部改动。调用方必须整体保留。 */
      readonly phase: 'head-moved';
      /** 本轮是否已经成功写入过真实 HEAD。 */
      readonly headUpdated: boolean;
      readonly detail: string;
      readonly leftover?: string;
    }
  | {
      readonly ok: false;
      /**
       * 发送 commit 后超时/异常返回，且引用现状不足以证明「已写入」或「未写入」。
       * 调用方必须整体保留，绝不能按未提交回滚（r95）。
       */
      readonly phase: 'unconfirmed';
      readonly headUpdated: boolean;
      readonly detail: string;
      readonly leftover?: string;
    }
  | {
      readonly ok: false;
      /** 核对过的首提交已在 HEAD，但真实索引没对齐。调用方不得按「未提交」清理。 */
      readonly phase: 'index-unaligned';
      readonly commitId: string;
      readonly detail: string;
      readonly leftover?: string;
    };

/** 候选核对没通过。消息是给人看的原因，也是调用方区分分支的依据。 */
class CandidateRejected extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'CandidateRejected';
  }
}

function tailOf(text: string, limit = 600): string {
  const normalized = text.trim();
  return normalized.length <= limit ? normalized : `…${normalized.slice(-limit)}`;
}

/**
 * 把目标 Promise 与可取消的 unref 定时器竞速：任一方先落定即在 `finally` 中中止定时器，
 * 避免 `timers/promises` 的 ref 句柄在首提交结束后继续把进程事件循环拖住。
 */
async function raceWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  const ac = new AbortController();
  const timer = delay(Math.max(0, ms), 'timeout' as const, {
    signal: ac.signal,
    ref: false,
  }).catch((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') {
      return 'timeout' as const;
    }
    throw error;
  });
  try {
    return await Promise.race([promise, timer]);
  } finally {
    ac.abort();
  }
}

function sameRealPath(left: string, right: string): boolean {
  try {
    const a = realpathSync.native(left);
    const b = realpathSync.native(right);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}

function show(paths: readonly string[], limit = 5): string {
  return paths.length > limit
    ? `${paths.slice(0, limit).join('、')} 等 ${String(paths.length)} 处`
    : paths.join('、');
}

/** 解析 `git ls-tree -r -z`：`<mode> <type> <oid>\t<path>\0`。 */
function parseTree(stdout: string): Map<string, { mode: string; type: string; oid: string }> {
  const entries = new Map<string, { mode: string; type: string; oid: string }>();
  for (const record of stdout.split('\0')) {
    if (record === '') continue;
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [mode = '', type = '', oid = ''] = record.slice(0, tab).split(' ');
    if (mode === '' || type === '' || oid === '') continue;
    entries.set(record.slice(tab + 1), { mode, type, oid });
  }
  return entries;
}

interface CandidateTree {
  readonly oid: string;
  /** 候选树里每个本轮路径的条目：对齐真实索引时的目标。 */
  readonly targets: Record<string, GitIndexEntry>;
}

/**
 * 核对候选提交。全部用真实仓库的默认环境读：对象库是共享的，读得到就说明对象确实在
 * 站点里；引用不在，因为我们看的是对象 ID 而不是分支名。
 */
async function verifyCandidate(
  root: string,
  oid: string,
  input: InitialCommitInput,
): Promise<CandidateTree> {
  const envOpt = input.env === undefined ? {} : { env: input.env };
  const object = await runGit(root, ['cat-file', '-p', oid], envOpt);
  if (object.exitCode !== 0) throw new CandidateRejected('无法读取候选提交的内容');

  const headerEnd = object.stdout.indexOf('\n\n');
  const lines = (headerEnd < 0 ? object.stdout : object.stdout.slice(0, headerEnd)).split('\n');
  if (!lines.some((line) => line.startsWith('tree '))) {
    throw new CandidateRejected('候选提交缺少树');
  }
  if (lines.some((line) => line.startsWith('parent '))) {
    throw new CandidateRejected('首提交必须是根提交，候选却带着父提交');
  }
  for (const [role, label] of [
    ['author', '作者'],
    ['committer', '提交者'],
  ] as const) {
    const pattern = new RegExp(`^${role} (.*) <([^>]*)> \\d+ [+-]\\d{4}$`, 'u');
    const identity = lines.map((line) => pattern.exec(line)).find((entry) => entry !== null);
    if (
      identity === undefined ||
      identity[1] !== input.identity.name ||
      identity[2] !== input.identity.email
    ) {
      throw new CandidateRejected(`首提交的${label}不是应用身份`);
    }
  }

  const tree = await runGit(root, ['ls-tree', '-r', '-z', oid], envOpt);
  if (tree.exitCode !== 0) throw new CandidateRejected('无法读取候选提交的文件清单');
  const entries = parseTree(tree.stdout);
  const expected = new Set(input.paths);
  const unexpected = [...entries.keys()].filter((path) => !expected.has(path)).sort();
  if (unexpected.length > 0) {
    throw new CandidateRejected(`首提交里出现了本次建站之外的文件（${show(unexpected)}）`);
  }
  const missing = input.paths.filter((path) => !entries.has(path));
  if (missing.length > 0) {
    throw new CandidateRejected(`首提交缺少本次建站的文件（${show(missing)}）`);
  }
  const targets: Record<string, GitIndexEntry> = {};
  const rewritten: string[] = [];
  for (const path of input.paths) {
    const entry = entries.get(path);
    const blob = input.expectedBlobs.get(path);
    if (entry === undefined || blob === undefined) continue;
    const wanted =
      entry.oid.length === 64 ? blob.sha256 : entry.oid.length === 40 ? blob.sha1 : null;
    if (entry.type !== 'blob' || wanted === null || entry.oid !== wanted) {
      rewritten.push(path);
      continue;
    }
    targets[path] = { mode: entry.mode, blob: entry.oid };
  }
  if (rewritten.length > 0) {
    throw new CandidateRejected(`首提交的内容与本轮写入不一致（${show(rewritten)}）`);
  }
  return { oid, targets };
}

/** 真实仓库此刻的 `HEAD`：符号引用的目标分支；不是符号引用时返回 null。 */
async function symbolicTarget(
  root: string,
  env: NodeJS.ProcessEnv | undefined,
): Promise<string | null> {
  const result = await runGit(root, ['symbolic-ref', '--quiet', 'HEAD'], {
    ...(env === undefined ? {} : { env }),
  });
  if (result.exitCode !== 0) return null;
  const target = result.stdout.trim();
  return target.startsWith('refs/heads/') && target.length > 'refs/heads/'.length ? target : null;
}

async function headOf(root: string, env: NodeJS.ProcessEnv | undefined): Promise<string | null> {
  const result = await runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], {
    ...(env === undefined ? {} : { env }),
  });
  return result.exitCode === 0 ? result.stdout.trim() : null;
}

/**
 * 生成首次提交：先在候选目录里提交并核对，核对通过才更新站点 HEAD，最后对齐真实索引。
 * 四种结果见文件头。Git 根本起不来（随包 Git 缺失等）时与其它 git 命令一样抛
 * `GitServiceError`，且此时 HEAD 一定没被动过。
 */
export async function gitCreateInitialCommit(
  root: string,
  input: InitialCommitInput,
): Promise<InitialCommitResult> {
  assertCommitMessage(input.message);
  const paths = [...new Set(input.paths)];
  if (paths.length === 0) throw new Error('gitCreateInitialCommit 需要至少一个相对路径');
  for (const path of paths) {
    if (input.expectedBlobs.get(path) === undefined) {
      throw new Error(`gitCreateInitialCommit 缺少 ${path} 的内容 ID`);
    }
  }
  const summary = input.message.split('\n')[0] ?? '';
  const env = input.env;
  const state: { candidateDir: string | null } = { candidateDir: null };
  const remove = input.removeCandidateDir ?? defaultRemoveCandidateDir;

  try {
    const result = await attemptInitialCommit(root, input, paths, summary, env, state);
    // 候选目录的清理是收尾，不是结果本身：删不掉时只报告，绝不覆盖已经确定的分档
    // （r93 红证：清理抛错被当成「未提交」，回滚删掉了已转正站点的全部文件）。
    return settleCandidateDir(result, state, remove);
  } catch (error) {
    removeCandidateDirQuietly(state, remove);
    throw error;
  }
}

function defaultRemoveCandidateDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

/** 清理失败不改变结果，只把 `leftover` 与一句遗留说明挂到已经确定的结果上。 */
function settleCandidateDir(
  result: InitialCommitResult,
  state: { candidateDir: string | null },
  remove: (dir: string) => void,
): InitialCommitResult {
  const dir = state.candidateDir;
  if (dir === null) return result;
  state.candidateDir = null;
  try {
    remove(dir);
    return result;
  } catch {
    const note = `一次性候选目录未能清理（${dir}），已保留`;
    return result.ok
      ? { ...result, leftover: dir }
      : { ...result, detail: `${result.detail}；${note}`, leftover: dir };
  }
}

function removeCandidateDirQuietly(
  state: { candidateDir: string | null },
  remove: (dir: string) => void,
): void {
  const dir = state.candidateDir;
  if (dir === null) return;
  state.candidateDir = null;
  try {
    remove(dir);
  } catch {
    // 抛错路径（Git 起不来等）保持原异常；残留由回滚按「外部新增 → 保留」处理。
  }
}

interface PromotionOutcome {
  readonly kind: 'promoted' | 'conflict' | 'failed' | 'unconfirmed';
  readonly detail: string;
  readonly headUpdated: boolean;
  /** 仅当 HEAD、原目标引用与 HEAD 符号目标三者都确认指向候选提交时为 true。 */
  readonly consistentWithCandidate?: boolean;
}

/**
 * 发送 commit 后等待超时：用引用现状判读，而不是把「没等到应答」当成「没写入」。
 *
 * 只有「目标引用仍不存在 + HEAD 仍指向原目标且无提交 + Git 进程已确认终止」才允许
 * 判为未写入；其余无法确认的情形一律保留现场（r95 红证：committed 钩子暂停时 HEAD
 * 已有首提交，r94 超时后按未提交回滚，工作区成批删除）。
 */
async function classifyCommitTimeout(
  root: string,
  env: NodeJS.ProcessEnv | undefined,
  branch: string,
  candidateOid: string,
  processExited: boolean,
  timedOut: boolean,
): Promise<PromotionOutcome> {
  const read = (args: readonly string[]) =>
    runGit(root, args, { ...(env === undefined ? {} : { env }) });
  const symbolic = await read(['symbolic-ref', '--quiet', 'HEAD']);
  const head = await read(['rev-parse', '--verify', '--quiet', 'HEAD']);
  const target = await read(['rev-parse', '--verify', '--quiet', branch]);
  const unknown = [symbolic, head, target].some(
    (result) => result.exitCode !== 0 && result.exitCode !== 1,
  );
  if (unknown) {
    return {
      kind: 'unconfirmed',
      headUpdated: false,
      detail: '等待引用事务结果超时后无法读取引用状态',
    };
  }

  const symbolicTargetNow = symbolic.exitCode === 0 ? symbolic.stdout.trim() : null;
  const headOid = head.exitCode === 0 ? head.stdout.trim() : null;
  const targetOid = target.exitCode === 0 ? target.stdout.trim() : null;
  const state = `原目标 ${targetOid ?? '无提交'}，HEAD ${headOid ?? '无提交'}，符号目标 ${symbolicTargetNow ?? '非符号引用'}`;

  if (targetOid === candidateOid && headOid === candidateOid && symbolicTargetNow === branch) {
    if (timedOut) {
      return {
        kind: 'unconfirmed',
        headUpdated: true,
        consistentWithCandidate: true,
        detail: `引用已指向候选提交 ${candidateOid}，但等待引用事务结束超时，无法确认本次写进程已停止；已整体保留`,
      };
    }
    return {
      kind: 'promoted',
      headUpdated: true,
      consistentWithCandidate: true,
      detail: `引用事务未在等待预算内返回，但原目标与 HEAD 已指向候选提交 ${candidateOid}`,
    };
  }
  if (targetOid !== null && targetOid !== candidateOid) {
    return {
      kind: 'conflict',
      headUpdated: false,
      detail: `等待引用事务结果时检测到外部引用变化（${state}），已整体保留`,
    };
  }
  if (targetOid === candidateOid) {
    return {
      kind: 'conflict',
      headUpdated: true,
      detail: `原目标已写入候选提交，但 HEAD 不指向它（${state}），已整体保留`,
    };
  }
  if (!timedOut && processExited && headOid === null && symbolicTargetNow === branch) {
    return {
      kind: 'failed',
      headUpdated: false,
      detail: `引用事务未写入（${state}），按未提交收尾`,
    };
  }
  return {
    kind: 'unconfirmed',
    headUpdated: false,
    detail: `等待引用事务结果超时且无法确认是否写入（进程已终止=${String(processExited)}，${state}），已整体保留`,
  };
}

/**
 * 写入真实索引前的最后一次复核：HEAD、原目标引用与 HEAD 的符号目标必须同时
 * 指向候选提交。任何读取失败、引用缺失、外部替换或符号目标变化都返回 false，
 * 调用方不得再写真实索引（r98：无有效首提交时误改用户索引）。
 */
async function candidateIsStillCurrent(
  root: string,
  env: NodeJS.ProcessEnv | undefined,
  branch: string,
  candidateOid: string,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly detail: string }> {
  const read = (args: readonly string[]) =>
    runGit(root, args, { ...(env === undefined ? {} : { env }) });
  try {
    const symbolic = await read(['symbolic-ref', '--quiet', 'HEAD']);
    const head = await read(['rev-parse', '--verify', '--quiet', 'HEAD']);
    const target = await read(['rev-parse', '--verify', '--quiet', branch]);
    if (symbolic.exitCode !== 0 || head.exitCode !== 0 || target.exitCode !== 0) {
      return { ok: false, detail: '当前 HEAD、原目标引用或符号目标无法完整读取' };
    }
    const symbolicTarget = symbolic.stdout.trim();
    const headOid = head.stdout.trim();
    const targetOid = target.stdout.trim();
    if (symbolicTarget !== branch) {
      return { ok: false, detail: `HEAD 的符号目标是 ${symbolicTarget || '无'}，不是 ${branch}` };
    }
    if (headOid !== candidateOid) {
      return { ok: false, detail: `HEAD 是 ${headOid || '无提交'}，不是候选提交 ${candidateOid}` };
    }
    if (targetOid !== candidateOid) {
      return { ok: false, detail: `原目标 ${branch} 是 ${targetOid || '无提交'}，不是候选提交` };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      detail: `无法复核当前引用状态：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * 对齐后列出真实索引里不属于本次建站路径的条目。首提交场景下 HEAD 只有这些建站
 * 路径，因此其余条目一定是用户/外部暂存；用于在提示里如实说明「保留了哪些」。
 * 读取失败时返回空数组，不把未知当成没有。
 */
async function listStagedOutside(
  root: string,
  paths: readonly string[],
  env: NodeJS.ProcessEnv | undefined,
): Promise<string[]> {
  try {
    const listed = await runGit(root, ['ls-files', '-z'], {
      ...(env === undefined ? {} : { env: { GIT_OPTIONAL_LOCKS: '0', ...env } }),
    });
    if (listed.exitCode !== 0) return [];
    const owned = new Set(paths);
    return [
      ...new Set(listed.stdout.split('\0').filter((path) => path !== '' && !owned.has(path))),
    ].sort();
  } catch {
    return [];
  }
}

/**
 * 在真实索引安装期间锁住候选引用：no-op 引用事务 `prepare` 会锁住原目标分支与
 * HEAD（HEAD 符号指向该分支时），本函数持有该事务直到索引安装完成，再 `abort`
 * 释放。事务不改变任何引用，也不写 reflog。拿不到锁或复核不一致时返回失败，
 * 调用方不得安装索引（r99：索引锁等待期间引用被删的竞态）。
 */
async function holdCandidateRefs(
  root: string,
  env: NodeJS.ProcessEnv | undefined,
  gitDir: string,
  headPath: string,
  headBytes: Buffer,
  branch: string,
  candidateOid: string,
): Promise<
  | { readonly ok: true; readonly release: () => Promise<void> }
  | { readonly ok: false; readonly detail: string }
> {
  const git = resolveGitExecutable({ ...process.env, ...(env ?? {}) });
  const child = spawn(
    git.command,
    ['-c', 'core.quotepath=false', '-c', 'core.hooksPath=', 'update-ref', '--no-deref', '--stdin'],
    {
      cwd: root,
      env: { ...sanitizeGitEnv(process.env), ...(env ?? {}) },
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let stderrText = '';
  let stdoutText = '';
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderrText = `${stderrText}${String(chunk)}`.slice(-2_000);
  });
  child.stdout?.on('data', (chunk: Buffer | string) => {
    stdoutText = `${stdoutText}${String(chunk)}`.slice(-2_000);
  });
  child.stdin?.on('error', () => undefined);
  let exited = false;
  const exitedPromise = new Promise<void>((resolve) => {
    const finish = (): void => {
      exited = true;
      resolve();
    };
    child.once('error', finish);
    child.once('exit', finish);
  });
  const send = (text: string): void => {
    try {
      child.stdin?.write(text);
    } catch {
      // 子进程已退出：下面的 prepared/exited 会给出结论。
    }
  };
  let released = false;
  const release = async (): Promise<void> => {
    if (released) return;
    released = true;
    if (exited) return;
    send('abort\n');
    try {
      child.stdin?.end();
    } catch {
      // 同上。
    }
    const finished = await raceWithTimeout(exitedPromise, 2_000);
    if (finished === 'timeout') child.kill();
  };

  send(`start\nupdate ${branch} ${candidateOid} ${candidateOid}\nprepare\n`);
  const branchLock = `${join(gitDir, ...branch.split('/'))}.lock`;
  const headLock = join(gitDir, 'HEAD.lock');
  const deadline = Date.now() + 2_000;
  let prepared = false;
  while (Date.now() < deadline) {
    if (
      !exited &&
      stdoutText.includes('prepare: ok') &&
      existsSync(branchLock) &&
      existsSync(headLock)
    ) {
      prepared = true;
      break;
    }
    if (exited) break;
    await delay(20);
  }
  if (!prepared || exited) {
    await release();
    return {
      ok: false,
      detail:
        stderrText.trim() === ''
          ? '本次 update-ref 未确认 prepare 成功，无法锁住 HEAD 与原目标分支'
          : `本次 update-ref 未确认 prepare 成功（${stderrText.trim()}）`,
    };
  }

  let headNow: Buffer | null;
  try {
    headNow = readFileSync(headPath);
  } catch {
    headNow = null;
  }
  if (headNow === null || !headNow.equals(headBytes)) {
    await release();
    return { ok: false, detail: 'HEAD 的符号目标在索引安装前发生变化' };
  }
  const read = (args: readonly string[]) =>
    runGit(root, args, { ...(env === undefined ? {} : { env }) });
  try {
    const symbolic = await read(['symbolic-ref', '--quiet', 'HEAD']);
    const head = await read(['rev-parse', '--verify', '--quiet', 'HEAD']);
    const target = await read(['rev-parse', '--verify', '--quiet', branch]);
    const symbolicNow = symbolic.exitCode === 0 ? symbolic.stdout.trim() : null;
    const headOid = head.exitCode === 0 ? head.stdout.trim() : null;
    const targetOid = target.exitCode === 0 ? target.stdout.trim() : null;
    if (symbolicNow !== branch || headOid !== candidateOid || targetOid !== candidateOid) {
      await release();
      return {
        ok: false,
        detail: `引用在索引安装前已变化（HEAD ${headOid ?? '无提交'}，原目标 ${targetOid ?? '无提交'}，符号目标 ${symbolicNow ?? '无'}）`,
      };
    }
  } catch (error) {
    await release();
    return {
      ok: false,
      detail: `无法复核引用锁内的引用状态：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return { ok: true, release };
}

/**
 * 把核对过的候选提交转正（D-263）。
 *
 * 不再执行 `git update-ref HEAD`——那会解引用「执行那一刻」的 HEAD，外部刚切到另一条
 * 未出生分支时会把首提交写进别人的分支（r93 红证）。这里把「原目标引用的预期旧值」
 * 放进 Git 的引用事务：`start → update <refs/heads/原目标> <候选> <全零> → prepare`。
 *
 * `prepare` 由 Git 同时锁住 `HEAD`（HEAD 的符号目标指向该分支时）和原目标分支；锁住之后
 * 再读 `<git-dir>/HEAD` 原始字节，确认符号目标仍是开工时那一条。一致才 `commit`，不一致
 * 就 `abort`。`prepare` 之后外部 `git symbolic-ref HEAD` 会撞 `HEAD.lock` 失败。
 */
async function promoteInitialCommit(
  root: string,
  input: InitialCommitInput,
  gitDir: string,
  headPath: string,
  headBytes: Buffer,
  branch: string,
  candidateOid: string,
  summary: string,
): Promise<PromotionOutcome> {
  const env = input.env;
  const git = resolveGitExecutable({ ...process.env, ...(env ?? {}) });
  const argv: string[] = ['-c', 'core.quotepath=false', '-c', 'core.hooksPath='];
  for (const [key, value] of [
    ['user.name', input.identity.name],
    ['user.email', input.identity.email],
  ] as const) {
    argv.push('-c', `${key}=${value}`);
  }
  argv.push('update-ref', '--no-deref', '--stdin', '-m', `commit (initial): ${summary}`);

  const child = spawn(git.command, argv, {
    cwd: root,
    env: { ...sanitizeGitEnv(process.env), ...(env ?? {}) },
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderrText = '';
  let stdoutText = '';
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderrText = `${stderrText}${String(chunk)}`.slice(-8_000);
  });
  child.stdout?.on('data', (chunk: Buffer | string) => {
    stdoutText = `${stdoutText}${String(chunk)}`.slice(-8_000);
  });
  child.stdin?.on('error', () => undefined);
  const exited = new Promise<{ code: number | null; error?: Error }>((resolve) => {
    let settled = false;
    const finish = (value: { code: number | null; error?: Error }): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    child.once('error', (error) => finish({ code: null, error }));
    // 用 exit 而不是 close：生活记录钩子可能继承并占住 stdio，close 会等到钩子结束；
    // 判断「Git 进程是否还可能写引用」只需要进程本身终止。
    child.once('exit', (code) => finish({ code }));
  });
  let exitedSeen = false;
  void exited.then(() => {
    exitedSeen = true;
  });

  const send = (text: string): void => {
    try {
      child.stdin?.write(text);
    } catch {
      // 子进程已退出：下面的 exited 会给出退出码与 stderr。
    }
  };
  const conclude = async (
    command: 'commit' | 'abort',
  ): Promise<{
    code: number | null;
    error?: Error;
    processExited: boolean;
    timedOut: boolean;
  }> => {
    send(`${command}\n`);
    try {
      child.stdin?.end();
    } catch {
      // 同上。
    }
    const settled = await raceWithTimeout(exited, input.refCommitWaitMs ?? 10_000);
    if (settled === 'timeout') {
      child.kill();
      const afterKill = await raceWithTimeout(exited, 2_000);
      return { code: null, processExited: afterKill !== 'timeout', timedOut: true };
    }
    return { ...settled, processExited: true, timedOut: false };
  };

  send(`start\nupdate ${branch} ${candidateOid} ${'0'.repeat(candidateOid.length)}\nprepare\n`);

  // `prepare` 成功的信号必须同时满足：本次子进程 stdout 收到 `prepare: ok`，
  // 且原目标分支锁与 HEAD 锁存在。只看锁文件会把外部事务的锁误当成自己的。
  const branchLock = `${join(gitDir, ...branch.split('/'))}.lock`;
  const headLock = join(gitDir, 'HEAD.lock');
  const deadline = Date.now() + 5_000;
  let prepared = false;
  while (Date.now() < deadline) {
    if (!exitedSeen && stdoutText.includes('prepare: ok') && existsSync(branchLock)) {
      prepared = true;
      break;
    }
    if (exitedSeen) break;
    await delay(20);
  }

  if (!prepared) {
    const finished = await conclude('abort');
    if (finished.error !== undefined) {
      if ((finished.error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new GitServiceError(
          'git-not-found',
          git.bundled ? `随包 Git 不可用：${git.command}` : 'PATH 上找不到 git 可执行文件',
          { command: ['update-ref', '--stdin'] },
        );
      }
      return {
        kind: 'failed',
        headUpdated: false,
        detail: `引用事务无法启动：${finished.error.message}`,
      };
    }
    const detail = tailOf(stderrText);
    const locked = /cannot lock|File exists|index\.lock|HEAD\.lock/iu.test(stderrText);
    if (finished.timedOut) {
      return {
        kind: 'unconfirmed',
        headUpdated: false,
        detail: `等待本次 update-ref prepare 应答超时，未发送 commit，站点与锁保留`,
      };
    }
    if (finished.code === 0 || finished.code === null) {
      return {
        kind: 'unconfirmed',
        headUpdated: false,
        detail: `本次 update-ref 未确认 prepare 成功，未发送 commit，站点与锁保留`,
      };
    }
    return {
      kind: locked ? 'conflict' : 'failed',
      headUpdated: false,
      detail:
        detail === ''
          ? '引用事务未能锁定 HEAD 与原目标分支，未生成首提交'
          : `引用事务未能锁定 HEAD 与原目标分支：${detail}`,
    };
  }

  let headNow: Buffer | null;
  try {
    headNow = readFileSync(headPath);
  } catch {
    headNow = null;
  }
  if (headNow === null || !headNow.equals(headBytes) || !existsSync(headLock)) {
    await conclude('abort');
    return {
      kind: 'conflict',
      headUpdated: false,
      detail:
        headNow === null
          ? '转正之前 HEAD 被外部改动，引用事务已撤销'
          : headNow.equals(headBytes)
            ? '引用事务没有锁住 HEAD，未生成首提交'
            : '转正之前 HEAD 的符号目标被外部改动，引用事务已撤销',
    };
  }

  const finished = await conclude('commit');
  if (finished.code === null || finished.code !== 0) {
    try {
      return await classifyCommitTimeout(
        root,
        env,
        branch,
        candidateOid,
        finished.processExited,
        finished.timedOut,
      );
    } catch (error) {
      return {
        kind: 'unconfirmed',
        headUpdated: false,
        detail: `等待引用事务结果后无法读取引用状态（${error instanceof Error ? error.message : String(error)}），已整体保留`,
      };
    }
  }
  try {
    if (
      (await headOf(root, env)) !== candidateOid ||
      (await symbolicTarget(root, env)) !== branch
    ) {
      return {
        kind: 'conflict',
        headUpdated: true,
        detail: '转正之后 HEAD 立刻被外部改动',
      };
    }
  } catch (error) {
    return {
      kind: 'unconfirmed',
      headUpdated: true,
      detail: `转正之后无法复核引用状态（${error instanceof Error ? error.message : String(error)}），已整体保留`,
    };
  }
  return { kind: 'promoted', headUpdated: true, detail: '' };
}

async function attemptInitialCommit(
  root: string,
  input: InitialCommitInput,
  paths: readonly string[],
  summary: string,
  env: NodeJS.ProcessEnv | undefined,
  state: { candidateDir: string | null },
): Promise<InitialCommitResult> {
  // 与普通提交同一条约定：真实索引已被占用时直接以锁冲突结束，不重试、不删他人的锁。
  const lockPath = gitIndexLockPath(root);
  if (existsSync(lockPath)) {
    return {
      ok: false,
      phase: 'not-committed',
      reason: 'index-locked',
      detail: `索引被占用（${lockPath}），未生成首提交`,
      stderr: '',
    };
  }

  // 从这里到转正之前：任何失败都意味着 HEAD 没被动过。
  let stage: 'candidate' | 'promoted' = 'candidate';
  let candidateOid: string | null = null;
  try {
    const resolved = await runGit(root, ['rev-parse', '--absolute-git-dir'], {
      ...(env === undefined ? {} : { env }),
    });
    const gitDir = resolved.stdout.trim();
    if (resolved.exitCode !== 0 || !sameRealPath(gitDir, join(root, '.git'))) {
      return {
        ok: false,
        phase: 'not-committed',
        reason: 'git-failed',
        detail: '站点根下不是标准的 .git 目录，未生成首提交',
        stderr: tailOf(resolved.stderr),
      };
    }
    const headPath = join(gitDir, 'HEAD');
    const configPath = join(gitDir, 'config');
    const headBytes = readFileSync(headPath);
    const headMatch = /^ref: (refs\/heads\/[^\r\n]+?)\r?\n?$/u.exec(headBytes.toString('utf8'));
    const branch = headMatch?.[1];
    if (branch === undefined) {
      return notCommitted('git-failed', 'HEAD 不是指向分支的符号引用，未生成首提交', '');
    }
    if ((await headOf(root, env)) !== null) {
      return {
        ok: false,
        phase: 'head-moved',
        headUpdated: false,
        detail: `目标分支 ${branch} 已经有提交`,
      };
    }

    // ── 候选目录 ────────────────────────────────────────────────────────────────
    state.candidateDir = join(gitDir, `psb-init-${randomBytes(8).toString('hex')}`);
    const candidateDir = state.candidateDir;
    mkdirSync(join(candidateDir, 'refs', 'heads'), { recursive: true });
    copyFileSync(headPath, join(candidateDir, 'HEAD'));
    copyFileSync(configPath, join(candidateDir, 'config'));
    const candidateEnv: NodeJS.ProcessEnv = {
      ...env,
      GIT_DIR: candidateDir,
      GIT_WORK_TREE: root,
      GIT_OBJECT_DIRECTORY: join(gitDir, 'objects'),
    };
    const candidate = (args: readonly string[], more: Parameters<typeof runGit>[2] = {}) =>
      runGit(root, args, { ...more, env: { ...candidateEnv, ...(more.env ?? {}) } });

    const added = await candidate(['add', '--', ...paths]);
    if (added.exitCode !== 0) {
      return notCommitted('git-failed', '把本轮文件加入候选索引失败', added.stderr);
    }
    const committed = await candidate(['commit', '--quiet', '--file', '-'], {
      allowHooks: true,
      define: [
        ['commit.gpgsign', 'false'],
        ['user.name', input.identity.name],
        ['user.email', input.identity.email],
      ],
      input: `${input.message.replace(/\r\n/g, '\n').replace(/\n*$/, '')}\n`,
    });
    if (committed.exitCode !== 0) {
      return notCommitted('git-failed', '提交没有完成（钩子拒绝或 Git 出错）', committed.stderr);
    }
    const pointed = await candidate(['rev-parse', '--verify', '--quiet', branch]);
    candidateOid = pointed.exitCode === 0 ? pointed.stdout.trim() : null;
    if (candidateOid === null || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(candidateOid)) {
      return notCommitted('git-failed', '候选提交没有落在候选分支上', pointed.stderr);
    }

    // ── 核对 ────────────────────────────────────────────────────────────────────
    let tree: CandidateTree;
    try {
      tree = await verifyCandidate(root, candidateOid, input);
      await (input.inspectWorktree?.() ?? Promise.resolve());
    } catch (error) {
      if (error instanceof GitServiceError && error.reason === 'git-not-found') throw error;
      if (error instanceof CandidateRejected) return rejected(error.message, '');
      return rejected(error instanceof Error ? error.message : String(error), '');
    }

    // ── 转正前：目标分支仍无提交（HEAD 的符号目标由 prepared transaction 核对）────────
    const currentHead = await headOf(root, env);
    if (currentHead !== null) {
      return {
        ok: false,
        phase: 'head-moved',
        headUpdated: false,
        detail: `目标分支 ${branch} 在转正之前出现了提交`,
      };
    }

    // ── 转正：原目标引用与 HEAD 符号目标放进同一个受保护的更新边界 ─────────────────
    const promotion = await promoteInitialCommit(
      root,
      input,
      gitDir,
      headPath,
      headBytes,
      branch,
      candidateOid,
      summary,
    );
    if (promotion.kind === 'promoted') {
      stage = 'promoted';
    } else if (promotion.kind === 'conflict') {
      return {
        ok: false,
        phase: 'head-moved',
        headUpdated: promotion.headUpdated,
        detail: promotion.detail,
      };
    } else if (promotion.kind === 'unconfirmed') {
      let indexNote: string;
      if (promotion.consistentWithCandidate !== true) {
        indexNote = '真实索引未改动：当前 HEAD、原目标引用与符号目标没有同时确认指向候选提交';
      } else {
        const alignCandidate = candidateOid;
        if (alignCandidate === null) {
          indexNote = '真实索引未改动：候选提交不可用';
        } else {
          const guard = await candidateIsStillCurrent(root, env, branch, alignCandidate);
          if (!guard.ok) {
            indexNote = `真实索引未改动：${guard.detail}`;
          } else {
            try {
              const index = await alignRealIndexEntries(root, {
                paths,
                targets: tree.targets,
                ...(env === undefined ? {} : { env }),
                ...(input.indexLockWaitMs === undefined
                  ? {}
                  : { lockWaitMs: input.indexLockWaitMs }),
                beforeInstall: () =>
                  holdCandidateRefs(root, env, gitDir, headPath, headBytes, branch, alignCandidate),
              });
              if (index.kind === 'aligned') {
                const outside = await listStagedOutside(root, paths, env);
                const kept = [...new Set([...index.preserved, ...outside])];
                indexNote =
                  kept.length === 0
                    ? '真实索引已对齐'
                    : `真实索引已对齐；保留用户暂存 ${String(kept.length)} 条（${kept.join('、')}）`;
              } else {
                indexNote =
                  index.kind === 'not-aligned'
                    ? `真实索引未对齐：${index.detail}`
                    : `真实索引状态未确认：${index.detail}`;
              }
            } catch (error) {
              indexNote = `对齐真实索引时出错：${error instanceof Error ? error.message : String(error)}`;
            }
          }
        }
      }
      return {
        ok: false,
        phase: 'unconfirmed',
        headUpdated: promotion.headUpdated,
        detail: `${promotion.detail}；${indexNote}`,
      };
    } else {
      return notCommitted('git-failed', promotion.detail, '');
    }

    // ── 对齐真实索引 ────────────────────────────────────────────────────────────
    const index = await alignRealIndexEntries(root, {
      paths,
      targets: tree.targets,
      ...(env === undefined ? {} : { env }),
      ...(input.indexLockWaitMs === undefined ? {} : { lockWaitMs: input.indexLockWaitMs }),
    });
    if (index.kind === 'aligned') {
      return { ok: true, commitId: candidateOid, summary, index };
    }
    return {
      ok: false,
      phase: 'index-unaligned',
      commitId: candidateOid,
      detail: index.detail,
    };
  } catch (error) {
    if (
      error instanceof GitServiceError &&
      error.reason === 'git-not-found' &&
      stage !== 'promoted'
    ) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (stage === 'promoted') {
      return {
        ok: false,
        phase: 'index-unaligned',
        commitId: candidateOid ?? '',
        detail: `对齐真实索引时出错：${message}`,
      };
    }
    return notCommitted('git-failed', message, '');
  }
}

function notCommitted(reason: 'git-failed', detail: string, stderr: string): InitialCommitResult {
  return { ok: false, phase: 'not-committed', reason, detail, stderr: tailOf(stderr) };
}

function rejected(detail: string, stderr: string): InitialCommitResult {
  return { ok: false, phase: 'not-committed', reason: 'rejected', detail, stderr: tailOf(stderr) };
}
