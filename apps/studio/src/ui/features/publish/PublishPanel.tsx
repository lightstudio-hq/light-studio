/**
 * 发布面板（1:1 对齐原型 `#publish-rail` + `.pub-body` + 3 张 `.pub-step-box`）：
 * - Step 1（发布前检查）：真实检查状态、按页待处理、阻塞项列表与「去处理 / 复制路径 / 在文件夹中显示」；
 * - Step 2（构建预览与正式发布）：预览构建进度、`打开本地预览` 链接、正式发布按钮、SSE 进度、
 *   成功/失败反馈与人话版最近发布摘要（技术版本号收纳进可折叠详情，不亮刺眼 ULID）；
 * - Step 3（检查、导出 ZIP 与自托管 K=3 历史版本）：导出成品校验、ZIP 导出（桌面端支持目录打开）、
 *   自托管模式近 K=3 线上版本清单与秒级回切、`.lock` 只读保护。
 *
 * 结构保持两层（容器 `PublishPanel` + 纯展示 `PublishPanelView`）与全部既有导出符号不变。
 */
import './publish.css';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  ConfirmDialog,
  CopyIcon,
  ExternalLinkIcon,
  FolderIcon,
  HistoryRestoreIcon,
  InlineAlert,
  PackageIcon,
  PublishIcon,
  SparklesIcon,
  Toast,
  formatBytes,
  formatDateTime,
} from '@psb/ui-kit';

import {
  errorKindLabels,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import type { BuildEvent, BuildViewState } from '../../data/build-events.js';
import type { StudioClient } from '../../data/client.js';
import { useRuntimeContext } from '../../data/runtime-context.js';
import type { PublishRecordPayload, PublishReleasesPayload } from '../../data/types.js';
import { DeploySyncSection } from './DeploySyncSection.js';
import {
  CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES,
  checkExportStateFromResult,
  exportStateFromResult,
  initialCheckExportState,
  initialExportState,
} from './export-state.js';
import type { CheckExportState, ExportState } from './export-state.js';
import {
  canPublish,
  computePublishStepStates,
  diagnosticsForPage,
  failureText,
  filePathForTarget,
  initialPrecheck,
  initialPublishAction,
  initialRecord,
  initialRollbackState,
  precheckFromPayload,
  recordFromResult,
  reducePublishEvent,
  rollbackFailureText,
  rollbackStateFromResult,
  targetHash,
} from './publish-state.js';
import type {
  BlockingItem,
  PrecheckState,
  PublishActionState,
  RecordState,
  RollbackState,
} from './publish-state.js';

export interface PublishPanelProps {
  readonly client: StudioClient;
  /** 最近一次预览构建的 buildId（兼容既有多处调用；界面不裸露 ULID）。 */
  readonly buildId: string | null;
  /** 确认框里的站点名（来自 project.json）。 */
  readonly siteName: string;
  /** 输出语言，拼正式目录 `dist/<locale>/`。 */
  readonly locale: string;
  /** 预览构建入口（`dist-missing` 的行内提示与 Step 2 重建入口用它）。 */
  readonly onBuild: () => void;
  /** 预览构建实时状态（可选传入，用于在 Step 2 呈现构建进度与失败提示）。 */
  readonly build?: BuildViewState;
  /** 本地预览是否就绪（控制 Step 2 `打开本地预览` 链接可用性）。 */
  readonly previewReady?: boolean;
  /** 当前预览页面完整本地地址。 */
  readonly previewUrl?: string;
  /** 最近编辑的页面（S11「本页待处理」范围；undefined = 没有页面语境）。 */
  readonly pageScope?: Readonly<{ readonly id: string; readonly title: string }>;
  /** 只读锁定状态（存在他人或会话 .lock 时禁写构建/发布/导出/回切）。 */
  readonly readOnly?: boolean;
  /** 本地项目根目录（用于第 3 步输出目录明确展示）。 */
  readonly projectRoot?: string;
}

function formatPublishTime(iso: string): string {
  return formatDateTime(iso, { seconds: true }) || iso.trim();
}

interface PublishStepCopy {
  readonly step1: string;
  readonly step2: string;
  readonly step3: string;
  readonly rollbackActionLabel: string;
  readonly rollbackPickLabel: string;
  readonly rollbackTargetLabel: string;
  readonly rollbackCurrentTag: string;
  readonly precheckIdle: string;
  readonly readonlyNotice: string;
  readonly backupHintServer: string;
  readonly outputDirLabel: string;
  readonly copyPathShort: string;
  readonly republishNow: string;
  readonly openLocalPreview: string;
  readonly rebuildPreview: string;
  readonly previewReadySummary: string;
  readonly previewNotReadySummary: string;
  readonly latestPublishedAt: string;
  readonly liveUpdatedAt: string;
  readonly versionDetails: string;
  readonly publishIdLabel: string;
  readonly buildIdLabel: string;
}

const PUBLISH_STEP_TEXT: Readonly<Record<Locale, PublishStepCopy>> = {
  'zh-CN': {
    step1: '发布前检查',
    step2: '构建预览与正式发布',
    step3: '检查并导出 ZIP',
    rollbackActionLabel: '切回上一发布版本',
    rollbackPickLabel: '切回此版本',
    rollbackTargetLabel: '目标版本',
    rollbackCurrentTag: '当前线上',
    precheckIdle: '尚未运行发布前检查',
    readonlyNotice: '当前项目处于只读保护状态，构建、发布、导出与版本切换已禁用。',
    backupHintServer:
      '静态包仅含成品网页与图片（dist/）；完整备份（.tar.gz）请前往「设置 / 目录与备份」。',
    outputDirLabel: '输出目录',
    copyPathShort: '复制路径',
    republishNow: '立即正式发布',
    openLocalPreview: '打开本地预览',
    rebuildPreview: '重新生成',
    previewReadySummary: '本地预览已就绪',
    previewNotReadySummary: '尚未生成预览页面',
    latestPublishedAt: '最近发布于 {time}',
    liveUpdatedAt: '当前线上更新于 {time}',
    versionDetails: '查看版本详情',
    publishIdLabel: '发布编号',
    buildIdLabel: '构建编号',
  },
  'zh-TW': {
    step1: '發布前檢查',
    step2: '建置預覽與正式發布',
    step3: '檢查並匯出 ZIP',
    rollbackActionLabel: '切回上一發布版本',
    rollbackPickLabel: '切回此版本',
    rollbackTargetLabel: '目標版本',
    rollbackCurrentTag: '目前線上',
    precheckIdle: '尚未執行發布前檢查',
    readonlyNotice: '目前專案處於唯讀保護狀態，建置、發布、匯出與版本切換已停用。',
    backupHintServer:
      '靜態包僅含成品網頁與圖片（dist/）；完整備份（.tar.gz）請前往「設定 / 目錄與備份」。',
    outputDirLabel: '輸出目錄',
    copyPathShort: '複製路徑',
    republishNow: '立即正式發布',
    openLocalPreview: '開啟本機預覽',
    rebuildPreview: '重新生成',
    previewReadySummary: '本地預覽已就緒',
    previewNotReadySummary: '尚未生成預覽頁面',
    latestPublishedAt: '最近發布於 {time}',
    liveUpdatedAt: '目前線上更新於 {time}',
    versionDetails: '檢視版本詳情',
    publishIdLabel: '發布編號',
    buildIdLabel: '建置編號',
  },
  en: {
    step1: 'Pre-publish check',
    step2: 'Preview build & publish',
    step3: 'Verify & export ZIP',
    rollbackActionLabel: 'Roll back to previous release',
    rollbackPickLabel: 'Switch to this version',
    rollbackTargetLabel: 'Target release',
    rollbackCurrentTag: 'Live',
    precheckIdle: 'Pre-publish check has not run yet',
    readonlyNotice:
      'Read-only lock active: building, publishing, exporting, and rollback are disabled.',
    backupHintServer:
      'Static ZIP only contains dist/ output; for full backup (.tar.gz), go to Settings / Directory & Backup.',
    outputDirLabel: 'Output path',
    copyPathShort: 'Copy path',
    republishNow: 'Publish now',
    openLocalPreview: 'Open local preview',
    rebuildPreview: 'Rebuild preview',
    previewReadySummary: 'Local preview is ready',
    previewNotReadySummary: 'Preview has not been built yet',
    latestPublishedAt: 'Last published: {time}',
    liveUpdatedAt: 'Live version updated at {time}',
    versionDetails: 'Version details',
    publishIdLabel: 'Release ID',
    buildIdLabel: 'Build ID',
  },
  ja: {
    step1: '公開前チェック',
    step2: 'プレビュービルドと正式公開',
    step3: '検査して ZIP 出力',
    rollbackActionLabel: '前のバージョンへ戻す',
    rollbackPickLabel: 'このバージョンへ戻す',
    rollbackTargetLabel: '対象バージョン',
    rollbackCurrentTag: '公開中',
    precheckIdle: '公開前チェックはまだ実行されていません',
    readonlyNotice:
      '現在読み取り専用保護中のため、ビルド・公開・エクスポート・バージョン切り替えは無効です。',
    backupHintServer:
      '静的 ZIP には公開用の Web ファイルと画像（dist/）のみ含まれます。完全バックアップ（.tar.gz）は「設定 / ディレクトリとバックアップ」をご利用ください。',
    outputDirLabel: '出力フォルダー',
    copyPathShort: 'コピー',
    republishNow: '今すぐ公開',
    openLocalPreview: 'ローカルプレビューを開く',
    rebuildPreview: 'プレビュー再生成',
    previewReadySummary: 'ローカルプレビューの準備ができました',
    previewNotReadySummary: 'プレビューページはまだ生成されていません',
    latestPublishedAt: '最終公開：{time}',
    liveUpdatedAt: '現在の公開版更新日時：{time}',
    versionDetails: 'バージョン詳細を見る',
    publishIdLabel: '公開 ID',
    buildIdLabel: 'ビルド ID',
  },
};

function publishStepText(lang?: Locale): PublishStepCopy {
  return pickText(PUBLISH_STEP_TEXT, lang);
}

export function PublishPanel(props: PublishPanelProps): ReactElement {
  useUiLanguage();
  const client = props.client;
  const { runtimeMode } = useRuntimeContext();
  const isServer = runtimeMode === 'server';

  const [precheck, setPrecheck] = useState<PrecheckState>(initialPrecheck);
  const [action, setAction] = useState<PublishActionState>(initialPublishAction);
  const [record, setRecord] = useState<RecordState>(initialRecord);
  const task = useRef<{
    id: string | null;
    events: Exclude<BuildEvent, { type: 'preview.ready' }>[];
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [exportState, setExportState] = useState<ExportState>(initialExportState);
  const [exportToast, setExportToast] = useState<string | null>(null);
  const [checkExport, setCheckExport] = useState<CheckExportState>(initialCheckExportState);
  const [rollbackState, setRollbackState] = useState<RollbackState>(initialRollbackState);
  const [rollbackConfirmOpen, setRollbackConfirmOpen] = useState(false);
  const [selectedRollbackTarget, setSelectedRollbackTarget] = useState<string | undefined>(
    undefined,
  );
  const [releases, setReleases] = useState<PublishReleasesPayload | null>(null);
  const [publishEpoch, setPublishEpoch] = useState(0);
  const aliveRef = useRef(true);
  const precheckSeqRef = useRef(0);
  const recordSeqRef = useRef(0);
  const releasesSeqRef = useRef(0);
  const publishBusyRef = useRef(false);
  const rollbackBusyRef = useRef(false);
  const exportBusyRef = useRef(false);
  const checkExportBusyRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      task.current = null;
    };
  }, []);

  const canReveal = !isServer && typeof window !== 'undefined' && window.psbDesktop !== undefined;

  const refreshReleases = useCallback((): void => {
    if (!isServer) {
      return;
    }
    const seq = ++releasesSeqRef.current;
    void client
      .publishReleases()
      .then((result) => {
        if (!aliveRef.current || seq !== releasesSeqRef.current) {
          return;
        }
        if (result.ok) {
          setReleases(result.value);
        }
      })
      .catch(() => undefined);
  }, [client, isServer]);

  const refreshRecord = useCallback((): void => {
    const seq = ++recordSeqRef.current;
    void client
      .publishRecord()
      .then((result) => {
        if (!aliveRef.current || seq !== recordSeqRef.current) {
          return;
        }
        setRecord(
          recordFromResult(
            result.ok
              ? { ok: true, value: result.value }
              : {
                  ok: false,
                  errorKind: result.errorKind,
                  ...(result.precondition === undefined
                    ? {}
                    : { precondition: result.precondition }),
                },
          ),
        );
      })
      .catch(() => {
        if (!aliveRef.current || seq !== recordSeqRef.current) {
          return;
        }
        setRecord({ status: 'failed', errorKind: 'env' });
      });
  }, [client]);

  const refreshPrecheck = useCallback((): void => {
    const seq = ++precheckSeqRef.current;
    void client
      .runCheck('publish')
      .then((result) => {
        if (!aliveRef.current || seq !== precheckSeqRef.current) {
          return;
        }
        if (result.ok) {
          setPrecheck(precheckFromPayload(result.value));
        } else {
          setPrecheck({
            status: 'failed',
            errorKind: result.errorKind,
          });
        }
      })
      .catch(() => {
        if (!aliveRef.current || seq !== precheckSeqRef.current) {
          return;
        }
        setPrecheck({ status: 'failed', errorKind: 'env' });
      });
  }, [client]);

  useEffect(() => {
    refreshPrecheck();
    refreshRecord();
    refreshReleases();
  }, [refreshPrecheck, refreshRecord, refreshReleases]);

  useEffect(() => {
    if (action.status !== 'done') {
      return;
    }
    refreshRecord();
    refreshPrecheck();
    refreshReleases();
  }, [action.status, refreshPrecheck, refreshRecord, refreshReleases]);

  const recheck = useCallback((): void => {
    if (precheck.status === 'loading' || action.status === 'running') {
      return;
    }
    setPrecheck({ status: 'loading' });
    setCopiedPath(null);
    refreshPrecheck();
  }, [action.status, precheck.status, refreshPrecheck]);

  const openConfirm = useCallback((): void => {
    if (props.readOnly === true || !canPublish(precheck, action)) {
      return;
    }
    setConfirmOpen(true);
  }, [action, precheck, props.readOnly]);

  const publish = useCallback((): void => {
    if (props.readOnly === true || publishBusyRef.current || !canPublish(precheck, action)) {
      return;
    }
    publishBusyRef.current = true;
    setConfirmOpen(false);
    setRollbackState(initialRollbackState);
    const started: NonNullable<typeof task.current> = { id: null, events: [] };
    task.current = started;
    const queued: PublishActionState = { status: 'running', phase: 'queued', done: 0, total: 1 };
    setAction(queued);
    void client
      .publish()
      .then((result) => {
        if (!aliveRef.current || task.current !== started) {
          publishBusyRef.current = false;
          return;
        }
        if (!result.ok) {
          task.current = null;
          publishBusyRef.current = false;
          setAction({
            status: 'failed',
            errorKind: result.errorKind,
            ...(result.precondition === undefined ? {} : { reason: result.precondition.reason }),
          });
          return;
        }
        const id = result.value.taskId;
        started.id = id;
        const buffered = started.events.splice(0);
        const resolved = buffered.reduce<PublishActionState>(
          (state, event) => reducePublishEvent(state, id, event),
          queued,
        );
        setAction(resolved);
        if (resolved.status !== 'running') {
          task.current = null;
          publishBusyRef.current = false;
        }
        if (resolved.status === 'done') {
          setCheckExport(initialCheckExportState);
          setExportState(initialExportState);
          setRollbackState(initialRollbackState);
          setPublishEpoch((n) => n + 1);
        }
      })
      .catch(() => {
        publishBusyRef.current = false;
        if (!aliveRef.current || task.current !== started) {
          return;
        }
        task.current = null;
        setAction({ status: 'failed', errorKind: 'env' });
      });
  }, [action, client, precheck, props.readOnly]);

  useEffect(() => {
    let prevStatus: 'connected' | 'reconnecting' | 'disconnected' = 'connected';
    let alive = true;
    const unsubscribe = client.subscribe(
      (event) => {
        if (event.type !== 'task.progress' && event.type !== 'task.done') {
          return;
        }
        const current = task.current;
        if (current === null) return;
        const id = current.id;
        if (id === null) current.events.push(event);
        else {
          setAction((previous) => reducePublishEvent(previous, id, event));
          if (event.type === 'task.done' && event.taskId === id) {
            task.current = null;
            publishBusyRef.current = false;
            if (event.ok) {
              setCheckExport(initialCheckExportState);
              setExportState(initialExportState);
              setRollbackState(initialRollbackState);
              setPublishEpoch((n) => n + 1);
            }
          }
        }
      },
      {
        onStatusChange: (nextStatus) => {
          const wasOffline = prevStatus === 'reconnecting' || prevStatus === 'disconnected';
          prevStatus = nextStatus;
          if (!alive || !wasOffline || nextStatus !== 'connected') {
            return;
          }
          const activeId = task.current?.id ?? null;
          if (activeId === null || typeof client.taskStatus !== 'function') {
            return;
          }
          void client
            .taskStatus(activeId)
            .then((res) => {
              if (!alive || task.current?.id !== activeId) {
                return;
              }
              if (!res.ok) {
                if (
                  res.errorKind === 'precondition' &&
                  (res.precondition?.reason === 'not-found' || res.reason === 'not-found')
                ) {
                  task.current = null;
                  publishBusyRef.current = false;
                  setAction(initialPublishAction);
                }
                return;
              }
              const info = res.value;
              if (info.status === 'done' && info.ok !== false) {
                task.current = null;
                publishBusyRef.current = false;
                setAction({ status: 'done' });
                setCheckExport(initialCheckExportState);
                setExportState(initialExportState);
                setRollbackState(initialRollbackState);
                setPublishEpoch((n) => n + 1);
              } else if (info.status === 'failed' || info.ok === false) {
                task.current = null;
                publishBusyRef.current = false;
                setAction({ status: 'failed', errorKind: info.errorKind ?? 'internal' });
              } else if (info.status === 'running' || info.status === 'queued') {
                setAction({
                  status: 'running',
                  phase: info.phase ?? 'write',
                  done: info.done ?? 0,
                  total: info.total ?? 1,
                });
              }
            })
            .catch(() => undefined);
        },
      },
    );
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [client]);

  const openTarget = useCallback((kind: string, id: string): void => {
    const hash = targetHash(kind, id);
    if (hash !== null && typeof window !== 'undefined') {
      window.location.hash = hash;
    }
  }, []);

  const copyPath = useCallback((path: string): void => {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (clipboard === undefined) {
      return;
    }
    void clipboard.writeText(path).then(
      () => {
        if (aliveRef.current) {
          setCopiedPath(path);
        }
      },
      () => undefined,
    );
  }, []);

  useEffect(() => {
    if (copiedPath === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      setCopiedPath(null);
    }, 3000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [copiedPath]);

  const runExport = useCallback((): void => {
    if (
      props.readOnly === true ||
      action.status === 'running' ||
      exportState.status === 'running' ||
      exportBusyRef.current
    ) {
      return;
    }
    exportBusyRef.current = true;
    setExportState({ status: 'running' });
    void client
      .exportZip()
      .then((result) => {
        if (!aliveRef.current) {
          return;
        }
        const next = exportStateFromResult(result);
        setExportState(next);
        if (next.status === 'done') {
          setExportToast(next.fileName);
        }
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setExportState({ status: 'failed', errorKind: 'env' });
      })
      .finally(() => {
        exportBusyRef.current = false;
      });
  }, [action.status, client, exportState.status, props.readOnly]);

  const runCheckExport = useCallback((): void => {
    if (
      action.status === 'running' ||
      checkExport.status === 'running' ||
      checkExportBusyRef.current
    ) {
      return;
    }
    checkExportBusyRef.current = true;
    setCheckExport({ status: 'running' });
    void client
      .checkExportedSite()
      .then((result) => {
        if (!aliveRef.current) {
          return;
        }
        setCheckExport(checkExportStateFromResult(result));
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setCheckExport({ status: 'failed', errorKind: 'env' });
      })
      .finally(() => {
        checkExportBusyRef.current = false;
      });
  }, [action.status, checkExport.status, client]);

  useEffect(() => {
    if (exportToast === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      setExportToast(null);
    }, 3000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [exportToast]);

  const revealPath = useCallback((path: string): void => {
    if (typeof window === 'undefined') {
      return;
    }
    void window.psbDesktop?.revealInFolder(path).catch(() => undefined);
  }, []);

  const openRollbackConfirm = useCallback(
    (targetPublishId?: string): void => {
      if (
        props.readOnly === true ||
        action.status === 'running' ||
        rollbackState.status === 'running'
      ) {
        return;
      }
      setSelectedRollbackTarget(targetPublishId);
      setRollbackConfirmOpen(true);
    },
    [action.status, props.readOnly, rollbackState.status],
  );

  const confirmRollback = useCallback((): void => {
    if (
      props.readOnly === true ||
      action.status === 'running' ||
      rollbackState.status === 'running' ||
      rollbackBusyRef.current
    ) {
      return;
    }
    rollbackBusyRef.current = true;
    setRollbackConfirmOpen(false);
    setRollbackState({ status: 'running' });
    const req =
      selectedRollbackTarget !== undefined ? { targetPublishId: selectedRollbackTarget } : {};
    void client
      .publishRollback(req)
      .then((result) => {
        if (!aliveRef.current) {
          return;
        }
        const next = rollbackStateFromResult(result);
        setRollbackState(next);
        setSelectedRollbackTarget(undefined);
        if (next.status === 'done') {
          refreshRecord();
          refreshReleases();
        }
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setRollbackState({ status: 'failed', errorKind: 'env' });
      })
      .finally(() => {
        rollbackBusyRef.current = false;
      });
  }, [
    action.status,
    client,
    props.readOnly,
    refreshRecord,
    refreshReleases,
    rollbackState.status,
    selectedRollbackTarget,
  ]);

  const stepStates = computePublishStepStates({
    precheck,
    action,
    record,
    exportState,
    checkExport,
    ...(props.build === undefined ? {} : { build: props.build }),
  });

  return (
    <PublishPanelView
      {...(props.pageScope === undefined ? {} : { pageScope: props.pageScope })}
      {...(props.build === undefined ? {} : { build: props.build })}
      {...(props.previewReady === undefined ? {} : { previewReady: props.previewReady })}
      {...(props.previewUrl === undefined ? {} : { previewUrl: props.previewUrl })}
      buildId={props.buildId}
      siteName={props.siteName}
      locale={props.locale}
      precheck={precheck}
      action={action}
      record={record}
      confirmOpen={confirmOpen}
      canReveal={canReveal}
      copiedPath={copiedPath}
      exportState={exportState}
      exportToast={exportToast}
      checkExport={checkExport}
      isServerMode={isServer}
      readOnly={props.readOnly === true}
      {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
      releases={releases}
      rollbackState={rollbackState}
      rollbackConfirmOpen={rollbackConfirmOpen}
      selectedRollbackTarget={selectedRollbackTarget}
      onCheckExport={runCheckExport}
      onOpenConfirm={openConfirm}
      onCancelConfirm={() => {
        setConfirmOpen(false);
      }}
      onConfirmPublish={publish}
      onRecheck={recheck}
      onExport={runExport}
      onBuild={props.onBuild}
      onOpenTarget={openTarget}
      onCopyPath={copyPath}
      onRevealPath={revealPath}
      onOpenRollbackConfirm={openRollbackConfirm}
      onCancelRollbackConfirm={() => {
        setRollbackConfirmOpen(false);
        setSelectedRollbackTarget(undefined);
      }}
      onConfirmRollback={confirmRollback}
      deploySyncSlot={
        !isServer ? (
          <DeploySyncSection
            buildRunning={props.build?.status === 'running'}
            client={client}
            isServerMode={isServer}
            key={props.projectRoot ?? 'default'}
            {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
            publishEpoch={publishEpoch}
            publishRunning={action.status === 'running'}
            readOnly={props.readOnly === true}
            stepBaseReady={stepStates.step2 === 'done' || stepStates.step3 === 'done'}
          />
        ) : null
      }
    />
  );
}

export interface PublishPanelViewProps {
  /** 最近编辑的页面（S11「本页待处理」；undefined = 无页面语境不渲染该区）。 */
  readonly pageScope?: Readonly<{ readonly id: string; readonly title: string }>;
  readonly buildId: string | null;
  readonly siteName: string;
  readonly locale: string;
  readonly precheck: PrecheckState;
  readonly action: PublishActionState;
  readonly record: RecordState;
  readonly confirmOpen: boolean;
  readonly canReveal: boolean;
  readonly copiedPath: string | null;
  /** 「导出 zip」动作的状态（export-state.ts 五帧）。 */
  readonly exportState: ExportState;
  /** 导出成功的 toast 文件名；null = 不显示（3 秒自动消失，容器管理计时）。 */
  readonly exportToast: string | null;
  /** 「检查导出网站」的状态（与 zip 导出分开）。 */
  readonly checkExport: CheckExportState;
  /** 预览构建实时状态（可选，用于在 Step 2 展示 SSE 进度与状态）。 */
  readonly build?: BuildViewState;
  /** 本地预览是否可打开。 */
  readonly previewReady?: boolean;
  /** 本地预览页面地址。 */
  readonly previewUrl?: string;
  /** 自托管服务端模式：隐藏桌面目录动作并渲染版本回切区。 */
  readonly isServerMode?: boolean;
  /** 只读锁激活（禁用构建、发布、导出与回切动作）。 */
  readonly readOnly?: boolean;
  /** 项目根目录（用于第 3 步输出路径显示）。 */
  readonly projectRoot?: string;
  /** 服务端已保留的最近 K 版列表（GET /api/publish/releases）。 */
  readonly releases?: PublishReleasesPayload | null;
  readonly rollbackState?: RollbackState;
  readonly rollbackConfirmOpen?: boolean;
  readonly selectedRollbackTarget?: string | undefined;
  readonly onCheckExport: () => void;
  readonly onOpenConfirm: () => void;
  readonly onCancelConfirm: () => void;
  readonly onConfirmPublish: () => void;
  readonly onRecheck: () => void;
  readonly onExport: () => void;
  readonly onBuild: () => void;
  readonly onOpenTarget: (kind: string, id: string) => void;
  readonly onCopyPath: (path: string) => void;
  readonly onRevealPath: (path: string) => void;
  readonly onOpenRollbackConfirm?: (targetPublishId?: string) => void;
  readonly onCancelRollbackConfirm?: () => void;
  readonly onConfirmRollback?: () => void;
  /** 第 2 期桌面端多平台一键同步上线面板插槽（自托管模式为 null）。 */
  readonly deploySyncSlot?: ReactElement | null;
}

export function PublishPanelView(props: PublishPanelViewProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.publish;
  const exportText = messages.preview;
  const stepText = publishStepText(lang);
  const running = props.action.status === 'running';
  const readOnly = props.readOnly === true;
  const publishable = !readOnly && canPublish(props.precheck, props.action);
  const rollbackState = props.rollbackState ?? initialRollbackState;
  const rollbackRunning = rollbackState.status === 'running';
  const normalizedRoot = props.projectRoot?.trim().replaceAll('\\', '/').replace(/\/+$/u, '');
  const outputPathDisplay =
    normalizedRoot !== undefined && normalizedRoot.length > 0
      ? `${normalizedRoot}/dist/${props.locale}`
      : `dist/${props.locale}/`;
  const stepStates = computePublishStepStates({
    precheck: props.precheck,
    action: props.action,
    record: props.record,
    exportState: props.exportState,
    checkExport: props.checkExport,
    ...(props.build === undefined ? {} : { build: props.build }),
  });

  return (
    <>
      <div className="pub-body psb-publish-panel" data-psb="publish-panel">
        {readOnly ? (
          <div className="pub-readonly-bar" role="status">
            {stepText.readonlyNotice}
          </div>
        ) : null}

        <div className="pub-step-item" data-step-state={stepStates.step1}>
          <div aria-hidden="true" className="pub-step-rail">
            <span className="pub-step-node">1</span>
            <span className="pub-step-connector" />
          </div>
          <section className="pub-step-box" data-psb="publish-step-check">
            <h3 className="pub-step-title">
              <span>{stepText.step1}</span>
            </h3>

            <PrecheckBlock idleText={stepText.precheckIdle} state={props.precheck} />

            {props.precheck.status === 'ready' && props.pageScope !== undefined
              ? (() => {
                  const scope = props.pageScope;
                  const pageItems = diagnosticsForPage(props.precheck.pending, scope.id);
                  if (pageItems.length === 0) {
                    return null;
                  }
                  return (
                    <div
                      className="pub-page-pending"
                      data-testid="publish-page-pending"
                      role="status"
                    >
                      <p>
                        {interpolate(text.pagePendingHeading, {
                          title: scope.title,
                          count: pageItems.length,
                        })}
                      </p>
                      <ul>
                        {pageItems.map((item, index) => (
                          <li key={`${item.code}:${String(index)}`}>
                            <code>{item.code}</code> <span>{item.message}</span>
                          </li>
                        ))}
                      </ul>
                      <div>
                        <a className="btn btn-sm" href={`#/pages/${scope.id}`}>
                          {text.goCheckPage}
                        </a>
                      </div>
                    </div>
                  );
                })()
              : null}

            {props.precheck.status === 'ready' && props.precheck.blocking.length > 0 ? (
              <BlockingList
                canReveal={props.canReveal}
                items={props.precheck.blocking}
                onCopyPath={props.onCopyPath}
                onOpenTarget={props.onOpenTarget}
                onRevealPath={props.onRevealPath}
              />
            ) : null}

            {running ? null : (
              <button
                className="btn btn-with-icon"
                data-testid="publish-recheck"
                disabled={props.precheck.status === 'loading'}
                onClick={props.onRecheck}
                type="button"
              >
                <ClipboardCheckIcon size={16} />
                <span>{text.recheck}</span>
              </button>
            )}
          </section>
        </div>

        <div className="pub-step-item" data-step-state={stepStates.step2}>
          <div aria-hidden="true" className="pub-step-rail">
            <span className="pub-step-node">2</span>
            <span className="pub-step-connector" />
          </div>
          <section className="pub-step-box" data-psb="publish-step-release">
            <h3 className="pub-step-title">
              <span>{stepText.step2}</span>
            </h3>

            <div className="pub-step-actions">
              <button
                className={
                  props.previewReady === false
                    ? 'btn btn-with-icon'
                    : 'btn btn-primary btn-with-icon'
                }
                data-testid="publish-button"
                disabled={!publishable}
                onClick={props.onOpenConfirm}
                type="button"
              >
                <PublishIcon size={16} />
                <span>
                  {props.action.status === 'running'
                    ? interpolate(text.publishing, {
                        phase:
                          (text.phaseLabels as Readonly<Record<string, string>>)[
                            props.action.phase
                          ] ?? props.action.phase,
                        done: props.action.done,
                        total: props.action.total,
                      })
                    : text.publish}
                </span>
              </button>
            </div>

            {running ? <PublishProgress action={props.action} /> : null}
            {props.action.status === 'done' ? <SuccessCard {...props} /> : null}
            {props.action.status === 'failed' ? (
              <div data-testid="publish-failure">
                <InlineAlert
                  title={failureText(props.action.errorKind, props.action.reason)}
                  tone="danger"
                />
              </div>
            ) : null}

            <RecordBlock
              hideFacts={props.action.status === 'done'}
              state={props.record}
              stepText={stepText}
            />
          </section>
        </div>

        <div className="pub-step-item" data-step-state={stepStates.step3}>
          <div aria-hidden="true" className="pub-step-rail">
            <span className="pub-step-node">3</span>
            <span className="pub-step-connector" />
          </div>
          <section className="pub-step-box" data-psb="publish-step-export">
            <h3 className="pub-step-title">
              <span>{stepText.step3}</span>
            </h3>

            <div className="pub-path-card" data-psb="publish-output-dir-card">
              <div className="pub-path-head">
                <span className="pub-path-label">{stepText.outputDirLabel}</span>
                <div className="pub-path-tools">
                  <button
                    className="btn btn-sm btn-with-icon"
                    data-psb="publish-copy-dist"
                    onClick={() => {
                      props.onCopyPath(outputPathDisplay);
                    }}
                    type="button"
                  >
                    {props.copiedPath === outputPathDisplay ? (
                      <CheckIcon size={14} />
                    ) : (
                      <CopyIcon size={14} />
                    )}
                    <span>{stepText.copyPathShort}</span>
                  </button>
                  {props.canReveal ? (
                    <button
                      className="btn btn-sm btn-with-icon"
                      data-psb="publish-reveal-dist"
                      onClick={() => {
                        props.onRevealPath(`dist/${props.locale}`);
                      }}
                      type="button"
                    >
                      <FolderIcon size={14} />
                      <span>{text.revealFolder}</span>
                    </button>
                  ) : null}
                </div>
              </div>
              <code className="pub-path-value" title={outputPathDisplay}>
                {outputPathDisplay}
              </code>
            </div>

            {props.isServerMode === true ? (
              <p className="pub-muted-note">{stepText.backupHintServer}</p>
            ) : (
              <div className="pub-export-actions">
                <button
                  className="btn btn-sm btn-with-icon pub-export-btn"
                  data-testid="check-export-site"
                  disabled={running || props.checkExport.status === 'running'}
                  onClick={props.onCheckExport}
                  type="button"
                >
                  <CheckCircleIcon size={14} />
                  <span>
                    {props.checkExport.status === 'running'
                      ? text.checkingExport
                      : text.checkExport}
                  </span>
                </button>
                <button
                  className="btn btn-sm btn-with-icon pub-export-btn"
                  data-psb="export-zip"
                  data-testid="export-zip"
                  disabled={readOnly || running || props.exportState.status === 'running'}
                  onClick={props.onExport}
                  type="button"
                >
                  <PackageIcon size={14} />
                  {props.exportState.status === 'running'
                    ? exportText.exporting
                    : exportText.exportZip}
                </button>
              </div>
            )}

            <ExportResult
              canReveal={props.canReveal}
              lang={lang}
              onPublish={props.onOpenConfirm}
              onRevealPath={props.onRevealPath}
              publishDisabled={!publishable}
              republishLabel={stepText.republishNow}
              state={props.exportState}
            />

            <CheckExportResult
              onPublish={props.onOpenConfirm}
              publishDisabled={!publishable}
              republishLabel={stepText.republishNow}
              state={props.checkExport}
            />

            {props.isServerMode === true ? (
              <RollbackPanel
                actionLabel={stepText.rollbackActionLabel}
                currentTag={stepText.rollbackCurrentTag}
                liveUpdatedTemplate={stepText.liveUpdatedAt}
                onOpenRollback={(targetId) => {
                  props.onOpenRollbackConfirm?.(targetId);
                }}
                pickLabel={stepText.rollbackPickLabel}
                publishRunning={running}
                readOnly={readOnly}
                record={props.record}
                releases={props.releases ?? null}
                rollback={rollbackState}
              />
            ) : null}
          </section>
        </div>

        {props.deploySyncSlot ?? null}
      </div>

      <Toast
        message={
          props.copiedPath === null
            ? null
            : interpolate(text.copiedPath, { path: props.copiedPath })
        }
      />

      <Toast
        message={
          props.exportToast === null
            ? null
            : interpolate(exportText.exportDone, { file: props.exportToast })
        }
      />

      <ConfirmDialog
        cancelLabel={text.confirmCancel}
        confirmDisabled={!publishable}
        confirmLabel={text.confirmPublish}
        message={text.confirmIntro}
        onCancel={props.onCancelConfirm}
        onConfirm={props.onConfirmPublish}
        open={props.confirmOpen}
        title={text.confirmTitle}
      >
        <PublishConfirmContent
          locale={props.locale}
          record={props.record}
          siteName={props.siteName}
        />
      </ConfirmDialog>

      {props.isServerMode === true ? (
        <ConfirmDialog
          cancelLabel={text.rollbackCancel}
          confirmLabel={text.rollbackConfirmYes}
          message={
            props.selectedRollbackTarget !== undefined
              ? `${text.rollbackConfirmMessage} (${stepText.rollbackTargetLabel}${messages.app.colon}${props.selectedRollbackTarget})`
              : text.rollbackConfirmMessage
          }
          onCancel={() => {
            props.onCancelRollbackConfirm?.();
          }}
          onConfirm={() => {
            props.onConfirmRollback?.();
          }}
          open={props.rollbackConfirmOpen === true}
          pending={rollbackRunning}
          pendingLabel={text.rollbackRunning}
          title={text.rollbackConfirmTitle}
        />
      ) : null}
    </>
  );
}

function RollbackPanel(props: {
  readonly record: RecordState;
  readonly releases: PublishReleasesPayload | null;
  readonly rollback: RollbackState;
  readonly publishRunning: boolean;
  readonly readOnly: boolean;
  readonly actionLabel: string;
  readonly pickLabel: string;
  readonly currentTag: string;
  readonly liveUpdatedTemplate: string;
  readonly onOpenRollback: (targetPublishId?: string) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const text = messages.publish;
  const rollbackRunning = props.rollback.status === 'running';
  const rollbackResult = props.rollback.status === 'done' ? props.rollback.result : null;
  const livePublishId =
    rollbackResult !== null
      ? rollbackResult.publishId
      : (props.releases?.currentPublishId ??
        (props.record.status === 'ready' ? props.record.record.publishId : null));
  const publishedAt =
    rollbackResult !== null
      ? rollbackResult.rolledBackAt
      : props.record.status === 'ready'
        ? props.record.record.publishedAt
        : null;

  const retainedEntries: readonly {
    readonly publishId: string;
    readonly publishedAt?: string;
  }[] =
    props.releases !== null && props.releases.releases.length > 0
      ? [...props.releases.releases].reverse().map((item) => ({
          publishId: item.publishId,
          publishedAt: item.publishedAt,
        }))
      : rollbackResult !== null
        ? [...rollbackResult.retainedReleases].reverse().map((id) => ({ publishId: id }))
        : [];

  return (
    <div className="pub-rollback-section" data-psb="publish-rollback-panel">
      <div className="pub-rollback-head">
        <div>
          <h4 className="pub-rollback-title">{text.rollbackHeading}</h4>
          <p className="pub-muted-note">{text.rollbackDescription}</p>
        </div>
        <button
          className="btn btn-sm btn-with-icon"
          data-psb="publish-rollback-btn"
          data-testid="publish-rollback-btn"
          disabled={props.readOnly || props.publishRunning || rollbackRunning}
          onClick={() => {
            props.onOpenRollback();
          }}
          type="button"
        >
          <HistoryRestoreIcon size={14} />
          <span>{rollbackRunning ? text.rollbackRunning : props.actionLabel}</span>
        </button>
      </div>

      {publishedAt === null ? null : (
        <p className="pub-muted-note num">
          {interpolate(props.liveUpdatedTemplate, { time: formatPublishTime(publishedAt) })}
        </p>
      )}

      {rollbackResult !== null ? (
        <div data-psb="publish-rollback-result" role="status">
          <InlineAlert tone="success">
            {interpolate(text.rollbackSuccess, { publishId: rollbackResult.publishId })}
          </InlineAlert>
        </div>
      ) : null}

      {retainedEntries.length > 0 ? (
        <div className="pub-record-summary">
          <p className="pub-muted-note" data-psb="publish-retained-releases">
            {interpolate(text.retainedReleases, {
              count: retainedEntries.length,
            })}
          </p>
          <ul className="psb-rollback-releases">
            {retainedEntries.map((entry) => {
              const isLive = entry.publishId === livePublishId;
              return (
                <li className="pub-release-row" key={entry.publishId}>
                  <div className="pub-release-meta">
                    {entry.publishedAt === undefined ? null : (
                      <span className="pub-release-time">
                        {formatPublishTime(entry.publishedAt)}
                      </span>
                    )}
                    <code className="pub-release-id">{entry.publishId}</code>
                  </div>
                  {isLive ? (
                    <span className="pub-live-pill">{props.currentTag}</span>
                  ) : (
                    <button
                      className="btn btn-sm"
                      data-psb="publish-rollback-target"
                      disabled={props.readOnly || props.publishRunning || rollbackRunning}
                      onClick={() => {
                        props.onOpenRollback(entry.publishId);
                      }}
                      type="button"
                    >
                      {props.pickLabel}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {props.rollback.status === 'failed' ? (
        <div data-psb="publish-rollback-failure">
          <InlineAlert title={text.rollbackFailed} tone="danger">
            {rollbackFailureText(props.rollback.errorKind, props.rollback.reason, lang)}
          </InlineAlert>
        </div>
      ) : null}
    </div>
  );
}

function exportGuideText(lang?: Locale): {
  readonly summary: (files: number, size: string) => string;
  readonly folderLayerTip: string;
  readonly cloudflareDrop: string;
  readonly netlifyDrop: string;
  readonly askAi: string;
  readonly overLimitWarning: (files: number) => string;
} {
  const target = lang ?? 'zh-CN';
  if (target === 'zh-TW') {
    return {
      summary: (files, size) => `已打包 ${String(files)} 個檔案 · ${size}`,
      folderLayerTip: '解壓後請直接上傳內含 index.html 的那一層資料夾。',
      cloudflareDrop: 'Cloudflare 網頁拖曳上傳',
      netlifyDrop: 'Netlify Drop 拖曳上傳',
      askAi: '請 AI 助手代傳',
      overLimitWarning: (files) =>
        `本包共有 ${String(files)} 個檔案，已超過 Cloudflare 網頁拖曳上限（${String(CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES)} 個），請改用 AI 助手或命令列上傳。`,
    };
  }
  if (target === 'en') {
    return {
      summary: (files, size) => `${String(files)} files · ${size}`,
      folderLayerTip: 'Unzip and upload the folder level that contains index.html.',
      cloudflareDrop: 'Cloudflare Pages Drop',
      netlifyDrop: 'Netlify Drop',
      askAi: 'Use AI Assistant',
      overLimitWarning: (files) =>
        `This export contains ${String(files)} files, exceeding Cloudflare's ${String(CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES)}-file web drag-and-drop limit. Use AI Assistant or CLI instead.`,
    };
  }
  if (target === 'ja') {
    return {
      summary: (files, size) => `${String(files)} ファイル · ${size}`,
      folderLayerTip: '展開後、index.html を含む階層のフォルダーごとアップロードしてください。',
      cloudflareDrop: 'Cloudflare Pages にドロップ',
      netlifyDrop: 'Netlify Drop にドロップ',
      askAi: 'AI アシスタントで公開',
      overLimitWarning: (files) =>
        `出力ファイル数が ${String(files)} 個となり、Cloudflare Web ドロップ上限（${String(CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES)} 個）を超えています。AI アシスタントまたは CLI で公開してください。`,
    };
  }
  return {
    summary: (files, size) => `共 ${String(files)} 个文件 · ${size}`,
    folderLayerTip: '解压后请直接上传含 index.html 的那一层文件夹。',
    cloudflareDrop: 'Cloudflare 网页拖拽上传',
    netlifyDrop: 'Netlify Drop 拖拽上传',
    askAi: '用 AI 助手代传',
    overLimitWarning: (files) =>
      `本包共 ${String(files)} 个文件，已超过 Cloudflare 网页拖拽上限（${String(CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES)} 个），请改用 AI 助手或命令行上传。`,
  };
}

function formatExportBytes(bytes: number | undefined): string {
  return formatBytes(bytes ?? 0) || '0 B';
}

function ExportResult(props: {
  state: ExportState;
  canReveal: boolean;
  lang: Locale;
  publishDisabled: boolean;
  republishLabel: string;
  onPublish: () => void;
  onRevealPath: (path: string) => void;
}): ReactElement | null {
  const text = messages.preview;
  switch (props.state.status) {
    case 'idle':
    case 'running':
      return null;
    case 'dist-missing':
      return (
        <div className="pub-export-issue" data-testid="export-dist-missing">
          <InlineAlert tone="warning">{text.exportNeedBuild}</InlineAlert>
          <button
            className="btn btn-sm btn-with-icon"
            disabled={props.publishDisabled}
            onClick={props.onPublish}
            type="button"
          >
            <PublishIcon size={14} />
            <span>{props.republishLabel}</span>
          </button>
        </div>
      );
    case 'failed': {
      const needsRepublish =
        props.state.errorKind === 'precondition' && props.state.reason === 'invalid-state';
      return (
        <div
          className={needsRepublish ? 'pub-export-issue' : undefined}
          data-testid="export-failure"
        >
          <InlineAlert tone="danger">
            {failureText(props.state.errorKind, props.state.reason)}
          </InlineAlert>
          {needsRepublish ? (
            <button
              className="btn btn-sm btn-with-icon"
              data-testid="export-stale-republish"
              disabled={props.publishDisabled}
              onClick={props.onPublish}
              type="button"
            >
              <PublishIcon size={14} />
              <span>{props.republishLabel}</span>
            </button>
          ) : null}
        </div>
      );
    }
    case 'done': {
      const { outPath, files, bytes } = props.state;
      const showGuide = files !== undefined;
      if (!props.canReveal && !showGuide) {
        return null;
      }
      const guide = exportGuideText(props.lang);
      const overDirectUploadLimit =
        files !== undefined && files > CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES;
      return (
        <div className="pub-export-done-wrap">
          {props.canReveal ? (
            <div className="pub-step-actions" data-testid="export-success">
              <button
                className="btn btn-sm btn-with-icon"
                data-psb="export-reveal"
                onClick={() => {
                  props.onRevealPath(outPath);
                }}
                type="button"
              >
                <FolderIcon size={14} />
                <span>{messages.publish.revealFolder}</span>
              </button>
            </div>
          ) : null}

          {showGuide ? (
            <div className="pub-export-guide" data-psb="export-deploy-guide">
              <p className="pub-export-guide-summary num">
                {guide.summary(files, formatExportBytes(bytes))}
              </p>
              {overDirectUploadLimit ? (
                <div className="pub-export-warning" data-psb="export-direct-upload-warning">
                  <InlineAlert tone="warning">{guide.overLimitWarning(files)}</InlineAlert>
                  <div className="pub-step-actions">
                    <a
                      className="btn btn-sm btn-with-icon"
                      data-psb="export-open-ai-hub"
                      href="#/ai"
                    >
                      <SparklesIcon size={14} />
                      <span>{guide.askAi}</span>
                    </a>
                  </div>
                </div>
              ) : (
                <>
                  <div className="pub-step-actions">
                    <a
                      className="btn btn-sm btn-with-icon"
                      data-psb="export-drop-cloudflare"
                      href="https://dash.cloudflare.com/?to=/:account/pages/new/upload"
                      rel="noreferrer"
                      target="_blank"
                    >
                      <ExternalLinkIcon size={14} />
                      <span>{guide.cloudflareDrop}</span>
                    </a>
                    <a
                      className="btn btn-sm btn-with-icon"
                      data-psb="export-drop-netlify"
                      href="https://app.netlify.com/drop"
                      rel="noreferrer"
                      target="_blank"
                    >
                      <ExternalLinkIcon size={14} />
                      <span>{guide.netlifyDrop}</span>
                    </a>
                    <a
                      className="btn btn-sm btn-with-icon"
                      data-psb="export-open-ai-hub"
                      href="#/ai"
                    >
                      <SparklesIcon size={14} />
                      <span>{guide.askAi}</span>
                    </a>
                  </div>
                  <p className="pub-muted-note">{guide.folderLayerTip}</p>
                </>
              )}
            </div>
          ) : null}
        </div>
      );
    }
  }
}

/** 成品检查报告：哪份产物、哪些页面、哪页的哪个目标（ADR-0090）。 */
function CheckExportResult(props: {
  state: CheckExportState;
  publishDisabled: boolean;
  republishLabel: string;
  onPublish: () => void;
}): ReactElement | null {
  const text = messages.publish;
  switch (props.state.status) {
    case 'idle':
    case 'running':
      return null;
    case 'dist-missing':
      return (
        <div className="pub-export-issue" data-testid="check-export-need-build">
          <InlineAlert tone="warning">{text.checkExportNeedBuild}</InlineAlert>
          <button
            className="btn btn-sm btn-with-icon"
            data-testid="check-export-republish"
            disabled={props.publishDisabled}
            onClick={props.onPublish}
            type="button"
          >
            <PublishIcon size={14} />
            <span>{props.republishLabel}</span>
          </button>
        </div>
      );
    case 'failed':
      return (
        <div data-testid="check-export-failure">
          <InlineAlert tone="danger">
            {failureText(props.state.errorKind, props.state.reason)}
          </InlineAlert>
        </div>
      );
    case 'done': {
      const { value } = props.state;
      const needsRepublish = value.status === 'stale' || value.status === 'incomplete';
      return (
        <section className="pub-export-check" data-testid="check-export-result">
          <h4>
            {value.status === 'ok'
              ? text.checkExportOk
              : needsRepublish
                ? text.checkExportStale
                : interpolate(text.checkExportIssues, { count: String(value.counts.problems) })}
          </h4>
          {needsRepublish ? (
            <div className="pub-step-actions">
              <button
                className="btn btn-sm btn-with-icon"
                data-testid="check-export-republish"
                disabled={props.publishDisabled}
                onClick={props.onPublish}
                type="button"
              >
                <PublishIcon size={16} />
                <span>{props.republishLabel}</span>
              </button>
            </div>
          ) : null}
          {value.artifacts.map((artifact) => (
            <p key={artifact.dir}>
              {interpolate(text.checkExportArtifact, {
                dir: artifact.dir,
                build: artifact.buildId ?? text.noBuild,
              })}
            </p>
          ))}
          <p>
            {interpolate(text.checkExportPages, {
              count: String(value.counts.pages),
              refs: String(value.counts.checkedReferences),
              external: String(value.counts.externalSkipped),
              anchor: String(value.counts.anchorSkipped),
            })}
          </p>
          {value.findings.length === 0 ? null : (
            <ul>
              {value.findings.map((finding, index) => (
                <li key={`${finding.kind}-${finding.from}-${finding.target}-${index}`}>
                  {interpolate(text.checkExportFinding, {
                    kind: finding.kind,
                    from: finding.from,
                    target: finding.target,
                  })}
                  {finding.detail === undefined ? null : ` — ${finding.detail}`}
                </li>
              ))}
            </ul>
          )}
          {value.hint === undefined ? null : (
            <p>{interpolate(text.checkExportHint, { hint: value.hint })}</p>
          )}
        </section>
      );
    }
  }
}

interface PublishStatusErrorCopy {
  readonly precheckPrecondition: string;
  readonly recordPrecondition: string;
  readonly unknownKind: string;
}

const PUBLISH_STATUS_ERROR_COPY: Readonly<Record<Locale, PublishStatusErrorCopy>> = {
  'zh-CN': {
    precheckPrecondition: '发布前检查尚未全部通过',
    recordPrecondition: '当前无法读取发布记录，请稍后重试。',
    unknownKind: '未知原因',
  },
  'zh-TW': {
    precheckPrecondition: '發布前檢查尚未全部通過',
    recordPrecondition: '目前無法讀取發布紀錄，請稍後重試。',
    unknownKind: '未知原因',
  },
  en: {
    precheckPrecondition: 'Pre-publish checks incomplete',
    recordPrecondition: 'Could not read the publish record yet. Try again shortly.',
    unknownKind: 'unknown reason',
  },
  ja: {
    precheckPrecondition: '公開前チェックがまだ完了していません',
    recordPrecondition: '公開履歴を読み込めませんでした。しばらくしてから再度お試しください。',
    unknownKind: '原因不明',
  },
};

function localizedPublishErrorKind(errorKind: string, lang?: Locale): string {
  const known = (errorKindLabels as Readonly<Record<string, string>>)[errorKind];
  if (known !== undefined && known.trim() !== '') {
    return known;
  }
  return pickText(PUBLISH_STATUS_ERROR_COPY, lang).unknownKind;
}

function formatPrecheckFailure(errorKind: string, lang?: Locale): string {
  if (errorKind === 'precondition') {
    return pickText(PUBLISH_STATUS_ERROR_COPY, lang).precheckPrecondition;
  }
  return interpolate(messages.publish.precheckFailed, {
    kind: localizedPublishErrorKind(errorKind, lang),
  });
}

function formatRecordFailure(errorKind: string, lang?: Locale): string {
  if (errorKind === 'precondition') {
    return pickText(PUBLISH_STATUS_ERROR_COPY, lang).recordPrecondition;
  }
  return interpolate(messages.publish.recordFailed, {
    kind: localizedPublishErrorKind(errorKind, lang),
  });
}

function PrecheckBlock(props: { state: PrecheckState; idleText: string }): ReactElement {
  const lang = useUiLanguage();
  const text = messages.publish;
  switch (props.state.status) {
    case 'idle':
      return (
        <p className="pub-status-line" data-psb="publish-precheck-idle" role="status">
          {props.idleText}
        </p>
      );
    case 'loading':
      return (
        <p className="pub-status-line" role="status">
          {text.precheckRunning}
        </p>
      );
    case 'failed':
      return (
        <p className="pub-status-line" data-tone="danger" role="alert">
          {formatPrecheckFailure(props.state.errorKind, lang)}
        </p>
      );
    case 'ready': {
      const blocked = props.state.blocking.length > 0;
      return (
        <p
          className="pub-status-line"
          data-testid="publish-precheck"
          data-tone={blocked ? 'danger' : 'ok'}
          role={blocked ? 'alert' : 'status'}
        >
          <span>{blocked ? <AlertTriangleIcon size={14} /> : <CheckIcon size={14} />}</span>
          <span>
            {blocked
              ? interpolate(text.precheckBlocked, {
                  errors: props.state.errors,
                  warnings: props.state.warnings,
                })
              : interpolate(text.precheckOk, { warnings: props.state.warnings })}
          </span>
        </p>
      );
    }
  }
}

function BlockingList(props: {
  items: readonly BlockingItem[];
  canReveal: boolean;
  onOpenTarget: (kind: string, id: string) => void;
  onCopyPath: (path: string) => void;
  onRevealPath: (path: string) => void;
}): ReactElement {
  const text = messages.publish;
  return (
    <div className="pub-record-summary">
      <p className="pub-muted-note">
        {interpolate(text.blockingHeading, { count: props.items.length })}
      </p>
      <ul className="pub-issues-list" data-testid="publish-blocking-list">
        {props.items.map((item) => {
          const hash = targetHash(item.targetKind, item.targetId);
          const filePath = filePathForTarget(item.targetKind, item.targetId, item.evidencePath);
          return (
            <li className="pub-issue-card" key={`${item.code}:${item.target}`}>
              <p className="pub-issue-msg">{item.message}</p>
              <div className="pub-issue-meta">
                <code>{item.code}</code>
                <span>{item.target}</span>
              </div>
              <div className="pub-issue-actions">
                {hash === null ? null : (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      props.onOpenTarget(item.targetKind, item.targetId);
                    }}
                    type="button"
                  >
                    {text.openTarget}
                  </button>
                )}
                {filePath === null ? null : (
                  <>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        props.onCopyPath(filePath);
                      }}
                      type="button"
                    >
                      {text.copyPath}
                    </button>
                    {props.canReveal ? (
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          props.onRevealPath(filePath);
                        }}
                        type="button"
                      >
                        {text.revealPath}
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PublishProgress(props: {
  action: Readonly<{ status: 'running'; phase: string; done: number; total: number }>;
}): ReactElement {
  const text = messages.publish;
  const { phase, done, total } = props.action;
  const label = (text.phaseLabels as Readonly<Record<string, string>>)[phase] ?? phase;
  return (
    <div className="pub-progress" data-testid="publish-progress">
      <div className="pub-progress-head">
        <span>{interpolate(text.publishing, { phase: label, done, total })}</span>
        <span>{total > 0 ? `${done}/${total}` : '—'}</span>
      </div>
      {total > 0 ? <progress max={total} value={done} /> : <progress />}
      <p>{text.runningHint}</p>
    </div>
  );
}

function SuccessCard(props: PublishPanelViewProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.publish;
  const stepText = publishStepText(lang);
  const output = `dist/${props.locale}/`;
  return (
    <div className="pub-success-box" data-testid="publish-success">
      <p className="pub-success-title">{text.successTitle}</p>
      <p className="pub-success-hint">{text.successHint}</p>
      {props.record.status === 'ready' ? (
        <dl className="pub-facts">
          <dt>{stepText.publishIdLabel}</dt>
          <dd>
            <code>{props.record.record.publishId}</code>
          </dd>
          <dt>{text.publishedAtLabel}</dt>
          <dd>{formatPublishTime(props.record.record.publishedAt)}</dd>
          <dt>{text.previousLabel}</dt>
          <dd>{props.record.record.previousPublishId ?? text.previousNone}</dd>
          <dt>{text.confirmOutput}</dt>
          <dd>
            <code>{output}</code>
          </dd>
        </dl>
      ) : (
        <p className="pub-muted-note">
          {text.confirmOutput}
          {messages.app.colon}
          <code>{output}</code>
        </p>
      )}
      {props.canReveal ? (
        <div>
          <button
            className="btn btn-sm btn-with-icon"
            onClick={() => {
              props.onRevealPath(`dist/${props.locale}`);
            }}
            type="button"
          >
            <FolderIcon size={14} />
            <span>{text.revealFolder}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function RecordBlock(props: {
  state: RecordState;
  hideFacts: boolean;
  stepText: ReturnType<typeof publishStepText>;
}): ReactElement | null {
  const lang = useUiLanguage();
  const text = messages.publish;
  switch (props.state.status) {
    case 'idle':
    case 'loading':
      return <p className="pub-muted-note">{text.recordLoading}</p>;
    case 'missing':
      return <p className="pub-muted-note">{text.recordNone}</p>;
    case 'failed':
      return (
        <p className="pub-muted-note" role="alert">
          {formatRecordFailure(props.state.errorKind, lang)}
        </p>
      );
    case 'ready': {
      const record = props.state.record;
      const hasArchive = record.excluded.length > 0 || record.blocking.length > 0;
      if (props.hideFacts && !hasArchive) {
        return null;
      }
      return (
        <div className="pub-record-summary" data-testid="publish-record">
          {props.hideFacts ? null : (
            <>
              <p className="pub-muted-note num">
                {interpolate(props.stepText.latestPublishedAt, {
                  time: formatPublishTime(record.publishedAt),
                })}
              </p>
              <details className="pub-details" data-testid="publish-record-details">
                <summary>
                  <ChevronRightIcon className="pub-details-chevron" size={14} />
                  <span>{props.stepText.versionDetails}</span>
                </summary>
                <dl className="pub-facts">
                  <dt>{props.stepText.publishIdLabel}</dt>
                  <dd>
                    <code>{record.publishId}</code>
                  </dd>
                  <dt>{props.stepText.buildIdLabel}</dt>
                  <dd>
                    <code>{record.buildId}</code>
                  </dd>
                  <dt>{text.previousLabel}</dt>
                  <dd>{record.previousPublishId ?? text.previousNone}</dd>
                  <dt>{text.publishedAtLabel}</dt>
                  <dd>{formatPublishTime(record.publishedAt)}</dd>
                </dl>
              </details>
            </>
          )}
          {record.excluded.length > 0 ? (
            <div>
              <p className="pub-muted-note">
                {interpolate(text.excludedHeading, { count: record.excluded.length })}
              </p>
              <ul className="pub-record-list" data-testid="publish-excluded-list">
                {record.excluded.map((item) => (
                  <li key={`${item.kind}:${item.id}`}>
                    {item.kind}:{item.id}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {record.blocking.length > 0 ? (
            <div>
              <p className="pub-muted-note">
                {interpolate(text.blockingArchiveHeading, { count: record.blocking.length })}
              </p>
              <ul className="pub-record-list" data-testid="publish-blocking-archive">
                {record.blocking.map((item) => (
                  <li key={`${item.target}:${item.pageId}`}>
                    <code>{item.code}</code> {item.target}:{item.pageId} ·{' '}
                    {interpolate(
                      item.origin === 'rule' ? text.decisionRule : text.decisionExclude,
                      { decision: item.decision },
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      );
    }
  }
}

export interface PublishConfirmContentProps {
  readonly siteName: string;
  readonly locale: string;
  readonly record: RecordState;
}

/** 确认框正文：站点 / 输出目录 / 覆盖哪次发布 / 不可撤回（Portal 内容不进 SSR，单测直调）。 */
export function PublishConfirmContent(props: PublishConfirmContentProps): ReactElement {
  useUiLanguage();
  const text = messages.publish;
  const site = props.siteName.trim() === '' ? text.siteFallback : props.siteName;
  const previous =
    props.record.status === 'ready'
      ? `${props.record.record.publishId} · ${formatPublishTime(props.record.record.publishedAt)}`
      : props.record.status === 'missing'
        ? text.confirmFirst
        : text.confirmUnknown;
  return (
    <div className="pub-confirm">
      <dl className="pub-facts">
        <dt>{text.confirmSite}</dt>
        <dd>{site}</dd>
        <dt>{text.confirmOutput}</dt>
        <dd>
          <code>{`dist/${props.locale}/`}</code>
        </dd>
        <dt>{text.confirmOverwrite}</dt>
        <dd>{previous}</dd>
      </dl>
      <InlineAlert tone="warning">{text.irreversible}</InlineAlert>
    </div>
  );
}

/** 供容器与测试复用的载荷形状（服务端 §10 投影的字段原样）。 */
export type { PublishRecordPayload };
