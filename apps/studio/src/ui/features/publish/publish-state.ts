/**
 * 发布面板的纯状态机（studio-http.md §3 /api/publish 行、§4 事件形状同 build、§6 回切版本）。
 *
 * 抽成纯函数与 `data/build-events.ts` 同一个理由：界面只把事件与接口结果喂进来，
 * 不自己拼「进行到哪了」。发布事件按 taskId 过滤——预览页的构建与本面板的发布
 * 共用同一条 `/api/events`，互不认领对方的任务。
 */

import type { BuildViewState } from '../../data/build-events.js';
import type {
  CheckPayload,
  PublishRecordPayload,
  PublishRollbackPayload,
} from '../../data/types.js';
import { diagnosticMessage } from '../../data/mapping.js';
import { interpolate, messages, pickText, type Locale } from '../../app/messages.js';
import type { PublishStepVisualState } from './deploy-sync-state.js';
import type { CheckExportState, ExportState } from './export-state.js';

/** 发布任务的阶段；与 build 共用同一套三帧（queued / precheck / write），不另造形状。 */
export type PublishPhase = 'queued' | 'precheck' | 'write';

/** 本面板关心的 SSE 事件（形状 = build-events 的投影，字段按 §4 原样）。 */
export interface PublishTaskEvent {
  readonly type: 'task.progress' | 'task.done';
  readonly taskId: string;
  readonly phase?: string;
  readonly done?: number;
  readonly total?: number;
  readonly ok?: boolean;
  readonly errorKind?: string;
}

/** 发布动作的状态；`done` 只表示任务完成，记录内容由 `RecordState` 单独展示。 */
export type PublishActionState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'running'; phase: PublishPhase; done: number; total: number }>
  | Readonly<{ status: 'done' }>
  | Readonly<{
      status: 'failed';
      errorKind: string;
      /** POST 期失败时信封带的 precondition 原因。 */ reason?: string;
    }>;

export const initialPublishAction: PublishActionState = { status: 'idle' };

/** 只认领 `taskId` 的发布任务；其它任务（预览构建）原样穿过。 */
export function reducePublishEvent(
  state: PublishActionState,
  taskId: string,
  event: PublishTaskEvent,
): PublishActionState {
  if (event.taskId !== taskId) {
    return state;
  }
  if (event.type === 'task.progress') {
    return {
      status: 'running',
      phase: (event.phase ?? 'queued') as PublishPhase,
      done: event.done ?? 0,
      total: event.total ?? 0,
    };
  }
  if (event.ok === true) {
    return { status: 'done' };
  }
  return { status: 'failed', errorKind: event.errorKind ?? 'internal' };
}

/**
 * 「发布」按钮什么时候可点：自检通过且没有阻塞，且不在发布中。
 * 警告只是提示，不拦发布（CHK-06 的 error/warning 分层）。
 */
export function canPublish(precheck: PrecheckState, action: PublishActionState): boolean {
  return (
    precheck.status === 'ready' &&
    precheck.errors === 0 &&
    precheck.blocking.length === 0 &&
    action.status !== 'running'
  );
}

/** 发布前状态里的阻塞项：机器字段原样 + 按 code 查表得到的可读句子。 */
export interface BlockingItem {
  readonly code: string;
  readonly target: string;
  readonly targetKind: string;
  readonly targetId: string;
  readonly message: string;
  readonly evidencePath?: string;
}

/**
 * 一条检查发现（S11 起保留全部诊断，不只 error）：按页过滤的「本页待处理」
 * 数据源。零新增诊断 code——这里只搬运既有 CHK-* 的机器字段与查表文案。
 */
export interface PendingDiagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: string;
  readonly targetKind: string;
  readonly targetId: string;
  readonly message: string;
}

/**
 * 按页过滤诊断（S11）：target 指向本页（kind=page 且 id 相同）或本页模块
 * （kind=module 且 id 为 `<pageId>#<moduleIndex>`）的都算本页的。
 */
export function diagnosticsForPage(
  items: readonly PendingDiagnostic[],
  pageId: string,
): readonly PendingDiagnostic[] {
  return items.filter(
    (item) =>
      (item.targetKind === 'page' && item.targetId === pageId) ||
      (item.targetKind === 'module' && item.targetId.split('#')[0] === pageId),
  );
}

/** 发布级检查（CHK-06 全量哈希 + 关系级）的摘要状态。 */
export type PrecheckState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'loading' }>
  | Readonly<{
      status: 'ready';
      readonly errors: number;
      readonly warnings: number;
      readonly blocking: readonly BlockingItem[];
      /** 全部诊断（S11）：「本页待处理」按页过滤的数据源。 */
      readonly pending: readonly PendingDiagnostic[];
    }>
  | Readonly<{ status: 'failed'; errorKind: string }>;

export const initialPrecheck: PrecheckState = { status: 'idle' };

/**
 * `/api/check` 的载荷 → 面板摘要：数 error/warning、列阻塞项（severity=error）、
 * 保留全部诊断供按页过滤（S11）。
 */
export function precheckFromPayload(payload: CheckPayload): PrecheckState {
  const diagnostics = payload.report.diagnostics ?? [];
  let errors = 0;
  let warnings = 0;
  const blocking: BlockingItem[] = [];
  const pending: PendingDiagnostic[] = [];
  for (const item of diagnostics) {
    const base = {
      severity: item.severity,
      code: item.code,
      targetKind: item.target.kind,
      targetId: item.target.id,
      message: diagnosticMessage(item),
    };
    pending.push(base);
    if (item.severity === 'error') {
      errors += 1;
      const entry = {
        code: item.code,
        target: `${item.target.kind}:${item.target.id}`,
        targetKind: item.target.kind,
        targetId: item.target.id,
        message: diagnosticMessage(item),
      };
      blocking.push(
        item.evidence?.path === undefined ? entry : { ...entry, evidencePath: item.evidence.path },
      );
    } else if (item.severity === 'warning') {
      warnings += 1;
    }
  }
  return { status: 'ready', errors, warnings, blocking, pending };
}

/**
 * 实体目标 → 界面路由 hash；文件级（project / artifact / repo / check）与
 * 地址目标没有可直达的编辑器，返回 null（这类目标给「复制路径」）。
 */
export function targetHash(kind: string, id: string): string | null {
  switch (kind) {
    case 'work':
      return `#/works/${id}`;
    case 'page':
      return `#/pages/${id}`;
    case 'module': {
      const pageId = id.split('#')[0];
      return pageId === '' ? null : `#/pages/${pageId}`;
    }
    case 'collection':
      return '#/collections';
    case 'asset':
      return '#/library';
    default:
      return null;
  }
}

/**
 * 文件级目标的路径：诊断给的 evidence 最具体；项目级回退 `project.json`，
 * 产物/仓库的 id 本身就是相对路径。实体目标没有证据时返回 null。
 */
export function filePathForTarget(kind: string, id: string, evidencePath?: string): string | null {
  if (evidencePath !== undefined) {
    return evidencePath;
  }
  if (kind === 'project') {
    return 'project.json';
  }
  if (kind === 'artifact' || kind === 'repo') {
    return id;
  }
  return null;
}

/** 最近一次发布记录的读取状态；`missing` 是「还没发布过」（常态，不是错误）。 */
export type RecordState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'ready'; record: PublishRecordPayload }>
  | Readonly<{ status: 'missing' }>
  | Readonly<{ status: 'failed'; errorKind: string }>;

export const initialRecord: RecordState = { status: 'idle' };

/** `/api/publish-record` 的结果 → 记录状态：not-found 归 missing，其余 errorKind 归 failed。 */
export function recordFromResult(result: {
  readonly ok: boolean;
  readonly errorKind?: string;
  readonly precondition?: Readonly<{ reason: string }>;
  readonly value?: PublishRecordPayload;
}): RecordState {
  if (result.ok) {
    return { status: 'ready', record: result.value ?? ({} as PublishRecordPayload) };
  }
  if (result.errorKind === 'precondition' && result.precondition?.reason === 'not-found') {
    return { status: 'missing' };
  }
  return { status: 'failed', errorKind: result.errorKind ?? 'internal' };
}

/**
 * 失败文案的查表键：`kind` 或 `kind:reason`（precondition 按 reason 分流——
 * 清单不一致是最常见的发布失败，给可操作的提示而不是一句「前置条件不满足」）。
 */
export function failureText(errorKind: string, reason?: string): string {
  const failures = messages.publish.failures as Readonly<Record<string, string>>;
  if (errorKind === 'precondition' && reason !== undefined) {
    const keyed = failures[`precondition:${reason}`];
    if (keyed !== undefined) {
      return keyed;
    }
  }
  return failures[errorKind] ?? interpolate(messages.publish.failuresFallback, { kind: errorKind });
}

/** 自托管线上版本回切（POST /api/publish/rollback）的状态机。 */
export type RollbackState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'running' }>
  | Readonly<{ status: 'done'; result: PublishRollbackPayload }>
  | Readonly<{ status: 'failed'; errorKind: string; reason?: string }>;

export const initialRollbackState: RollbackState = { status: 'idle' };

export function rollbackStateFromResult(result: {
  readonly ok: boolean;
  readonly errorKind?: string;
  readonly reason?: string;
  readonly precondition?: Readonly<{ reason: string }>;
  readonly value?: PublishRollbackPayload;
}): RollbackState {
  if (result.ok && result.value !== undefined) {
    return { status: 'done', result: result.value };
  }
  const resolvedReason = result.precondition?.reason ?? result.reason;
  return {
    status: 'failed',
    errorKind: result.errorKind ?? 'internal',
    ...(resolvedReason === undefined ? {} : { reason: resolvedReason }),
  };
}

interface RollbackFailureCopy {
  readonly publishInProgress: string;
  readonly webRootNotConfigured: string;
  readonly noPreviousRelease: string;
  readonly releaseNotFound: string;
  readonly releaseCorrupt: string;
  readonly notFound: string;
}

const ROLLBACK_FAILURE_COPY: Readonly<Record<Locale, RollbackFailureCopy>> = {
  'zh-CN': {
    publishInProgress: '当前正在执行发布或写入任务，请等待完成后再回切版本。',
    webRootNotConfigured: '服务器尚未配置线上站点目录，无法执行版本回切。',
    noPreviousRelease: '当前没有可回切的上一发布版本。',
    releaseNotFound: '服务器上找不到目标发布版本，可能已被清理。',
    releaseCorrupt: '目标版本文件完整性校验未通过，为避免站点异常已中止切换。',
    notFound: '服务器上还没有任何已发布版本记录。',
  },
  'zh-TW': {
    publishInProgress: '目前正在執行發布或寫入任務，請等待完成後再回切版本。',
    webRootNotConfigured: '伺服器尚未設定線上網站目錄，無法執行版本回切。',
    noPreviousRelease: '目前沒有可回切的上一發布版本。',
    releaseNotFound: '伺服器上找不到目標發布版本，可能已被清理。',
    releaseCorrupt: '目標版本檔案完整性校驗未通過，為避免網站異常已中止切換。',
    notFound: '伺服器上還沒有任何已發布版本紀錄。',
  },
  en: {
    publishInProgress:
      'A publish or write operation is currently running; retry rollback once it finishes.',
    webRootNotConfigured: 'Live web root is not configured on the server; rollback is unavailable.',
    noPreviousRelease: 'No previous retained release is available to roll back to.',
    releaseNotFound: 'The target release directory could not be found on the server.',
    releaseCorrupt: 'The target release failed integrity verification and was not activated.',
    notFound: 'No published releases exist on the server yet.',
  },
  ja: {
    publishInProgress:
      '現在公開または書き込み処理が実行中です。完了後にロールバックを再試行してください。',
    webRootNotConfigured:
      'サーバーに公開サイトディレクトリが設定されていないため、ロールバックを実行できません。',
    noPreviousRelease: 'ロールバックできる直前の保持リリースがありません。',
    releaseNotFound:
      'サーバー上に指定のリリースが見つかりません。すでに削除された可能性があります。',
    releaseCorrupt:
      '対象リリースの整合性検証に失敗したため、サイト障害を防ぐため切り替えを中止しました。',
    notFound: 'サーバー上に公開済みリリースの履歴がまだありません。',
  },
};

export function rollbackFailureText(errorKind: string, reason?: string, lang?: Locale): string {
  const copy = pickText(ROLLBACK_FAILURE_COPY, lang);
  if (errorKind === 'locked' || reason === 'publish-in-progress') {
    return copy.publishInProgress;
  }
  if (errorKind === 'precondition' && reason !== undefined) {
    switch (reason) {
      case 'web-root-not-configured':
        return copy.webRootNotConfigured;
      case 'no-previous-release':
        return copy.noPreviousRelease;
      case 'release-not-found':
        return copy.releaseNotFound;
      case 'release-corrupt':
        return copy.releaseCorrupt;
      case 'not-found':
        return copy.notFound;
    }
  }
  return failureText(errorKind, reason);
}

/** 计算右侧发布轨第 1～3 步的视觉进度状态（供竖向连线进度步骤轴染色）。 */
export function computePublishStepStates(input: {
  readonly precheck: PrecheckState;
  readonly action: PublishActionState;
  readonly record: RecordState;
  readonly build?: BuildViewState;
  readonly exportState: ExportState;
  readonly checkExport: CheckExportState;
}): {
  readonly step1: PublishStepVisualState;
  readonly step2: PublishStepVisualState;
  readonly step3: PublishStepVisualState;
} {
  const step1: PublishStepVisualState =
    input.precheck.status === 'failed' ||
    (input.precheck.status === 'ready' && input.precheck.blocking.length > 0)
      ? 'error'
      : input.precheck.status === 'ready'
        ? 'done'
        : 'active';

  const isExportStale =
    input.exportState.status === 'failed' &&
    input.exportState.errorKind === 'precondition' &&
    input.exportState.reason === 'invalid-state';

  const exportNeedsRepublish =
    input.exportState.status === 'dist-missing' ||
    isExportStale ||
    input.checkExport.status === 'dist-missing' ||
    (input.checkExport.status === 'done' &&
      (input.checkExport.value.status === 'stale' ||
        input.checkExport.value.status === 'incomplete'));

  const step2: PublishStepVisualState =
    input.action.status === 'failed' || input.build?.status === 'failed'
      ? 'error'
      : exportNeedsRepublish
        ? 'warning'
        : input.action.status === 'running' || input.build?.status === 'running'
          ? 'active'
          : input.action.status === 'done' || input.record.status === 'ready'
            ? 'done'
            : step1 === 'done'
              ? 'active'
              : 'upcoming';

  const step3: PublishStepVisualState =
    (!isExportStale && input.exportState.status === 'failed') ||
    input.checkExport.status === 'failed' ||
    (input.checkExport.status === 'done' && input.checkExport.value.status === 'issues')
      ? 'error'
      : exportNeedsRepublish
        ? 'warning'
        : input.exportState.status === 'running' || input.checkExport.status === 'running'
          ? 'active'
          : input.exportState.status === 'done' ||
              (input.checkExport.status === 'done' && input.checkExport.value.status === 'ok')
            ? 'done'
            : step2 === 'done'
              ? 'active'
              : 'upcoming';

  return { step1, step2, step3 };
}
