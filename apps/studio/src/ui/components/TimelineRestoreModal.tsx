/**
 * Git 历史差异预览与双保险正向还原弹框（SettingsPage → 版本历史）：
 * - 打开时拉取 `GET /api/timeline/:commit/diff` 展示变动文件与安全截断 diff；
 * - 清楚说明双保险机制：先自动快照当前未提交改动，再创建正向还原提交，不改写历史；
 * - 执行还原后展示新提交 SHA、自动快照 SHA 与重新检查提醒。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  CloseIcon,
  ESCAPE_LAYER_PRIORITY,
  HistoryRestoreIcon,
  formatDateTime,
  useEscapeLayer,
} from '@psb/ui-kit';

import { pickText, useUiLanguage, type Locale } from '../app/messages.js';
import { useDialogFocus } from '../hooks/use-dialog-focus.js';
import {
  createSafetyClient,
  type SafetyClient,
  type TimelineCommitDiffPayload,
  type TimelineRestorePayload,
} from '../data/safety-client.js';

interface RestoreCopy {
  readonly title: string;
  readonly closeBtn: string;
  readonly loadingDiff: string;
  readonly diffError: string;
  readonly changedFiles: string;
  readonly truncatedNotice: string;
  readonly safetyNote: string;
  readonly restoreBtn: string;
  readonly restoringBtn: string;
  readonly doneTitle: string;
  readonly restoredCommitLabel: string;
  readonly snapshotCommitLabel: string;
  readonly checkReminder: string;
  readonly restoreError: string;
  readonly doneCloseBtn: string;
}

const RESTORE_COPY: Readonly<Record<Locale, RestoreCopy>> = {
  'zh-CN': {
    title: '版本差异与安全还原',
    closeBtn: '关闭',
    loadingDiff: '正在读取改动内容…',
    diffError: '读取版本差异失败',
    changedFiles: '涉及文件',
    truncatedNotice: '差异内容过长，已安全截断显示',
    safetyNote:
      '双保险还原：若工作区有未提交改动将先自动保存快照，再新增正向还原提交，不会抹除历史记录。',
    restoreBtn: '恢复此版本',
    restoringBtn: '恢复中…',
    doneTitle: '已完成正向还原',
    restoredCommitLabel: '新提交',
    snapshotCommitLabel: '自动快照',
    checkReminder: '请立即重新运行站点检查以确认链接与页面完整。',
    restoreError: '还原失败，请确认项目未被锁定',
    doneCloseBtn: '完成',
  },
  'zh-TW': {
    title: '版本差異與安全還原',
    closeBtn: '關閉',
    loadingDiff: '正在讀取改動內容…',
    diffError: '讀取版本差異失敗',
    changedFiles: '涉及檔案',
    truncatedNotice: '差異內容過長，已安全截斷顯示',
    safetyNote:
      '雙保險還原：若工作區有未提交改動將先自動儲存快照，再新增正向還原提交，不會抹除歷史紀錄。',
    restoreBtn: '還原此版本',
    restoringBtn: '還原中…',
    doneTitle: '已完成正向還原',
    restoredCommitLabel: '新提交',
    snapshotCommitLabel: '自動快照',
    checkReminder: '請立即重新執行網站檢查以確認連結與頁面完整。',
    restoreError: '還原失敗，請確認專案未被鎖定',
    doneCloseBtn: '完成',
  },
  en: {
    title: 'Commit Diff & Safe Restore',
    closeBtn: 'Close',
    loadingDiff: 'Loading commit diff…',
    diffError: 'Failed to load commit diff',
    changedFiles: 'Changed files',
    truncatedNotice: 'Diff output exceeded preview limit and was safely truncated',
    safetyNote:
      'Double-insurance restore saves any uncommitted changes as a snapshot commit first, then adds a forward restore commit without rewriting history.',
    restoreBtn: 'Restore version',
    restoringBtn: 'Restoring…',
    doneTitle: 'Forward restore completed',
    restoredCommitLabel: 'New commit',
    snapshotCommitLabel: 'Auto snapshot',
    checkReminder: 'Re-run site check now to verify pages and links.',
    restoreError: 'Restore failed. Verify the project is unlocked.',
    doneCloseBtn: 'Done',
  },
  ja: {
    title: '変更差分と安全復元',
    closeBtn: '閉じる',
    loadingDiff: '差分を読み込み中…',
    diffError: '差分の読み込みに失敗しました',
    changedFiles: '変更ファイル',
    truncatedNotice: '差分が大きいため安全のため省略表示しています',
    safetyNote:
      '未コミットの変更があれば先に自動スナップショットを保存し、履歴を書き換えずに新しい復元コミットを追加します。',
    restoreBtn: 'この版へ復元',
    restoringBtn: '復元中…',
    doneTitle: '安全復元が完了しました',
    restoredCommitLabel: '新規コミット',
    snapshotCommitLabel: '自動スナップショット',
    checkReminder: 'ページとリンクの整合性を確認するためサイトチェックを再実行してください。',
    restoreError: '復元に失敗しました。ロック状態を確認してください。',
    doneCloseBtn: '完了',
  },
};

export interface TimelineRestoreModalProps {
  readonly commitId: string;
  readonly commitSummary: string;
  readonly commitDate: string;
  readonly isCurrent?: boolean;
  readonly readOnly?: boolean;
  readonly client?: SafetyClient;
  readonly onClose: () => void;
  readonly onRestored: (result: TimelineRestorePayload) => void;
}

export function TimelineRestoreModal(props: TimelineRestoreModalProps): ReactElement {
  const lang = useUiLanguage();
  const copy = pickText(RESTORE_COPY, lang);
  const copyRef = useRef(copy);
  useEffect(() => {
    copyRef.current = copy;
  }, [copy]);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const pointerDownInsideRef = useRef(false);
  const aliveRef = useRef(true);
  const restoringRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  useDialogFocus(modalRef, true);
  const client = useMemo(() => props.client ?? createSafetyClient(), [props.client]);

  const [diffState, setDiffState] = useState<{
    readonly commitId: string;
    readonly error: string | null;
    readonly data: TimelineCommitDiffPayload | null;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreOutcome, setRestoreOutcome] = useState<{
    readonly commitId: string;
    readonly error: string | null;
    readonly result: TimelineRestorePayload | null;
  } | null>(null);

  const isDiffForCurrent = diffState?.commitId === props.commitId;
  const diffLoading = !isDiffForCurrent;
  const diffError = isDiffForCurrent ? diffState.error : null;
  const diffData = isDiffForCurrent ? diffState.data : null;
  const isRestoreForCurrent = restoreOutcome?.commitId === props.commitId;
  const restoreError = isRestoreForCurrent ? restoreOutcome.error : null;
  const restoreResult = isRestoreForCurrent ? restoreOutcome.result : null;

  useEffect(() => {
    let alive = true;
    const targetCommitId = props.commitId;
    void client
      .getTimelineCommitDiff(targetCommitId)
      .then((res) => {
        if (!alive) {
          return;
        }
        if (!res.ok) {
          setDiffState({ commitId: targetCommitId, error: copyRef.current.diffError, data: null });
          return;
        }
        setDiffState({ commitId: targetCommitId, error: null, data: res.value });
      })
      .catch(() => {
        if (!alive) {
          return;
        }
        setDiffState({ commitId: targetCommitId, error: copyRef.current.diffError, data: null });
      });
    return () => {
      alive = false;
    };
  }, [client, props.commitId]);

  const onCloseCallback = props.onClose;
  useEscapeLayer(true, ESCAPE_LAYER_PRIORITY.modal, () => {
    if (!restoring) {
      onCloseCallback();
    }
    return true;
  });

  const handleRestore = async (): Promise<void> => {
    if (props.readOnly === true || props.isCurrent === true || restoring || restoringRef.current) {
      return;
    }
    const targetCommitId = props.commitId;
    restoringRef.current = true;
    setRestoring(true);
    setRestoreOutcome({ commitId: targetCommitId, error: null, result: null });
    try {
      const res = await client.restoreTimelineCommit(targetCommitId);
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setRestoreOutcome({
          commitId: targetCommitId,
          error: copyRef.current.restoreError,
          result: null,
        });
        return;
      }
      setRestoreOutcome({ commitId: targetCommitId, error: null, result: res.value });
      props.onRestored(res.value);
    } catch {
      if (aliveRef.current) {
        setRestoreOutcome({
          commitId: targetCommitId,
          error: copyRef.current.restoreError,
          result: null,
        });
      }
    } finally {
      restoringRef.current = false;
      if (aliveRef.current) {
        setRestoring(false);
      }
    }
  };

  return (
    <div
      ref={modalRef}
      aria-labelledby="timeline-restore-title"
      aria-modal="true"
      className="psb-safety-backdrop"
      data-psb="timeline-restore-modal"
      onClick={(event) => {
        const startedInside = pointerDownInsideRef.current;
        pointerDownInsideRef.current = false;
        if (!startedInside && event.target === event.currentTarget && !restoring) {
          props.onClose();
        }
      }}
      onPointerDown={(event) => {
        pointerDownInsideRef.current = event.target !== event.currentTarget;
      }}
      role="dialog"
    >
      <div className="psb-safety-dialog">
        <div className="psb-safety-dialog-head">
          <h3 className="psb-safety-dialog-title" id="timeline-restore-title">
            {copy.title}
          </h3>
          <button
            aria-label={copy.closeBtn}
            className="psb-dialog-close"
            data-psb="timeline-restore-close"
            disabled={restoring}
            onClick={props.onClose}
            title={copy.closeBtn}
            type="button"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="psb-safety-dialog-body">
          <div className="psb-trash-meta">
            <span className="psb-trash-title">{props.commitSummary}</span>
            <span className="psb-trash-sub num">
              {props.commitId.slice(0, 7)} · {formatDateTime(props.commitDate) || props.commitDate}
            </span>
          </div>

          {restoreResult !== null ? (
            <div data-psb="timeline-restore-result" role="status">
              <p className="st-inline-ok">{copy.doneTitle}</p>
              <dl className="st-fact-list">
                <div className="st-fact">
                  <dt>{copy.restoredCommitLabel}</dt>
                  <dd className="num">{restoreResult.restoredCommitId.slice(0, 7)}</dd>
                </div>
                {restoreResult.snapshotCommitId !== null ? (
                  <div className="st-fact">
                    <dt>{copy.snapshotCommitLabel}</dt>
                    <dd className="num">{restoreResult.snapshotCommitId.slice(0, 7)}</dd>
                  </div>
                ) : null}
              </dl>
              <p className="st-hint">{copy.checkReminder}</p>
            </div>
          ) : (
            <>
              <div className="st-callout" data-tone="info">
                <span>{copy.safetyNote}</span>
              </div>

              {diffLoading ? (
                <p className="st-hint">{copy.loadingDiff}</p>
              ) : diffError !== null ? (
                <p className="st-inline-err" role="alert">
                  {diffError}
                </p>
              ) : diffData !== null ? (
                <>
                  {diffData.files.length > 0 ? (
                    <div>
                      <div className="st-subhead-label" style={{ marginBottom: '6px' }}>
                        {copy.changedFiles}
                      </div>
                      <ul className="psb-diff-files" data-psb="timeline-diff-files">
                        {diffData.files.map((file) => (
                          <li className="psb-diff-file-chip num" key={file}>
                            {file}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <pre className="psb-diff-pre" data-psb="timeline-diff-preview">
                    {diffData.diff}
                  </pre>
                  {diffData.truncated ? <p className="st-hint">{copy.truncatedNotice}</p> : null}
                </>
              ) : null}

              {restoreError !== null ? (
                <p className="st-inline-err" role="alert">
                  {restoreError}
                </p>
              ) : null}
            </>
          )}
        </div>

        <div className="psb-safety-dialog-foot">
          <button className="btn btn-sm" disabled={restoring} onClick={props.onClose} type="button">
            {restoreResult !== null ? copy.doneCloseBtn : copy.closeBtn}
          </button>
          {restoreResult === null && props.isCurrent !== true ? (
            <button
              className="btn btn-primary btn-sm btn-with-icon"
              data-psb="timeline-restore-confirm"
              disabled={props.readOnly === true || restoring || diffLoading || diffError !== null}
              onClick={() => void handleRestore()}
              type="button"
            >
              <HistoryRestoreIcon size={16} />
              <span>{restoring ? copy.restoringBtn : copy.restoreBtn}</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
