/**
 * `content` / `link` 写入命令的共享机制（ADR-0037 §2.3 / skill-commands.md §7）。
 *
 * 本文件不实现任何命令：只放「一次调用 = 一个意图 = 一次提交」的收尾动作与失败映射。
 * 与 `build-shared.ts` 的分工同理——命令编排留在各命令文件，提交与 git 失败翻译在这里。
 *
 * 两条硬规则：
 * 1. 提交信息由 `@psb/git-service` 的 `formatCommitMessage` 生成：subject
 *    `psb <command>: <summary>`、正文 `- <key>: <value>`、无时间戳无随机串（§7）；
 * 2. 只 stage 本次改动点名的路径（`paths`），不碰工作区里别人的未提交改动。
 */

import type { Diagnostic } from '@psb/core-schema';
import {
  GitServiceError,
  createGitService,
  formatCommitMessage,
  gitStatus,
} from '@psb/git-service';
import { createDiagnostic } from '@psb/validation';

import { PROJECT_FILE_NAME, readProjectDocument } from '@psb/project-io';

import { envError, internalError, preconditionError, type CliFailure } from '../errors.js';
import { reconcilePendingHistory } from '../import-pending.js';

/** 提交动作的结果：`commitId: null` = 没有可提交的改动或 `--no-commit`。 */
export type CommitAttempt =
  | { readonly ok: true; readonly commitId: string | null }
  | { readonly ok: false; readonly failure: CliFailure };

/**
 * 收尾提交（§7）。
 *
 * `paths` 在工作区里没有变化时不提交——空 commit 是幂等性最容易被破坏的地方（§6）。
 * `--no-commit` 直接跳过。
 */
export async function commitChanges(options: {
  readonly root: string;
  /** 提交 subject 的命令名（如 `content work delete`；多词小写由 formatCommitMessage 校验）。 */
  readonly command: string;
  readonly summary: string;
  readonly details?: Readonly<Record<string, string | number>>;
  /** 本次改动点名的路径（POSIX 相对项目根）；`.trash/` 不在其中（不进 Git）。 */
  readonly paths: readonly string[];
  readonly noCommit: boolean;
}): Promise<CommitAttempt> {
  if (options.noCommit) {
    return { ok: true, commitId: null };
  }
  // 兜底：任何写命令的提交都不得把「HEAD 已记录、index 未对齐」的残留删除带走。
  const pendingGate = await pendingHistoryGate(options.root);
  if (pendingGate !== null) {
    return { ok: false, failure: pendingGate };
  }
  try {
    const status = await gitStatus(options.root);
    if (!status.ok) {
      return { ok: false, failure: envError({ reason: 'git-nonzero' }) };
    }
    const dirty = new Set([
      ...status.value.staged,
      ...status.value.unstaged,
      ...status.value.untracked,
    ]);
    const touched = options.paths.filter((path) => dirty.has(path));
    if (touched.length === 0) {
      return { ok: true, commitId: null };
    }

    const message = formatCommitMessage({
      command: options.command,
      summary: options.summary,
      ...(options.details === undefined ? {} : { details: options.details }),
    });
    const service = createGitService(options.root);
    const committed = await service.commit({ message, paths: touched });
    if (!committed.ok) {
      // `.git/index.lock` 冲突不是重试信号（§7）：env/git-index-locked，退出码 4。
      return { ok: false, failure: envError({ reason: 'git-index-locked' }) };
    }
    return { ok: true, commitId: committed.value.id };
  } catch (error) {
    return { ok: false, failure: gitFailureOf(error) };
  }
}

/** git 异常 → env（§3.4 的封闭 reason 集）。 */
export function gitFailureOf(error: unknown): CliFailure {
  if (error instanceof GitServiceError) {
    const tail = error.stderr.trim();
    return envError({
      reason: tail.includes('index.lock') ? 'git-index-locked' : 'git-nonzero',
      ...(error.exitCode === null ? {} : { exitCode: error.exitCode }),
      ...(tail === '' ? {} : { stderrTail: tail.slice(-2000) }),
    });
  }
  return internalError('content.git');
}

/** IO 异常 → env（磁盘满单独给 reason，其余 io-error；§3.4）。 */
export function ioFailureOf(error: unknown): CliFailure {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOSPC') {
    return envError({ reason: 'disk-full' });
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return envError({ reason: 'permission-denied' });
  }
  return envError({
    reason: 'io-error',
    ...(error instanceof Error ? { stderrTail: error.message } : {}),
  });
}

/**
 * W16 S7 P3 · CLI 源文件写入口只读门（W03/W04，ADR-0078 / D-227、
 * data-model.md §11.3-5、skill-commands.md §12 W16 增补前半）。
 *
 * 只由 `content` / `link` 的写命令在 `withWriteLock` 回调的**首个业务步骤**调用：
 * v1 项目（以及读不出 / 版本过高的 `project.json`）一律拒绝源文件写入；只有
 * `readProjectDocument` 判定为合法 v2 才放行到原业务代码。
 *
 * W16 F1-02 起，`content collection create` 与 `content work create` 已在命令层
 * 定向放行合法 v2（传 `purpose: 'block-project'` 取锁）；delete / trash / link 等
 * 其余写入仍由上游 `versionGate`（supported = 1）在取锁前拒绝，本函数行为不变。
 *
 * 失败复用既有构造：`precondition / invalid-state / project.json`（退出码 2）；
 * 读盘异常走 `ioFailureOf` → `env / io-error`（退出码 4）。不新增诊断 code。
 */
export async function cliSourceWriteGate(root: string): Promise<CliFailure | null> {
  let document: Awaited<ReturnType<typeof readProjectDocument>>;
  try {
    document = await readProjectDocument(root);
  } catch (error) {
    return ioFailureOf(error);
  }
  if (!document.ok || document.value.kind !== 'v2') {
    return preconditionError('invalid-state', PROJECT_FILE_NAME);
  }
  return null;
}

/**
 * 待对齐状态门（W16 F1-02 第四轮，ADR-0084）：HEAD 已记录本次导入、真实 index
 * 尚未对齐时，任何产品提交都必须先经过这里。
 *
 * 只有当前暂存条目仍是故障遗留、且工作目录未被改动时才自动对齐；用户暂存或
 * 外部 HEAD 变化一律保留现场，返回 `precondition / invalid-state / <路径>`（退出 2），
 * 调用方必须在写任何文件之前阻断。Git 层失败返回 env（锁冲突仍是
 * `git-index-locked`，退出 4）。无标记时零行为变化。
 */
export async function pendingHistoryGate(root: string): Promise<CliFailure | null> {
  const pending = await reconcilePendingHistory(root);
  if (pending.ok) {
    return null;
  }
  if (pending.kind === 'conflict') {
    return preconditionError('invalid-state', pending.path ?? 'content/assets.json');
  }
  return envError({
    reason: pending.reason === 'index-lock' ? 'git-index-locked' : 'git-nonzero',
    ...(pending.detail === '' ? {} : { stderrTail: pending.detail.slice(-2000) }),
  });
}

/**
 * 删除被拦时的既有诊断 code 组装（ADR-0037 §2.4.2：零新增 code）。
 *
 * `work.missing` 的 `field` 是引用位置（diagnostics.md §6.2），本批约定的机器格式：
 * `content/pages/<pageId>.md#module.source.workIds`——路径 + 引用通道，可定位可去重。
 */
export function workMissingDiagnostics(workId: string, pageIds: readonly string[]): Diagnostic[] {
  return pageIds.map((pageId) =>
    createDiagnostic({
      code: 'work.missing',
      params: {
        workId,
        field: `content/pages/${pageId}.md#module.source.workIds`,
      },
      target: { kind: 'work', id: workId },
    }),
  );
}

/** `collection.delete_blocked_by_page`（仍被 follow 模块引用，I-11）。 */
export function collectionBlockedByPageDiagnostic(
  collectionId: string,
  pageIds: readonly string[],
): Diagnostic {
  return createDiagnostic({
    code: 'collection.delete_blocked_by_page',
    params: { collectionId, count: pageIds.length, ids: pageIds.join(',') },
    target: { kind: 'collection', id: collectionId },
  });
}

/** `collection.has_children`（删除父合集前子合集未安置，M05-R01 异常分支）。 */
export function collectionHasChildrenDiagnostic(
  collectionId: string,
  childIds: readonly string[],
): Diagnostic {
  return createDiagnostic({
    code: 'collection.has_children',
    params: { collectionId, count: childIds.length, ids: childIds.join(',') },
    target: { kind: 'collection', id: collectionId },
  });
}
