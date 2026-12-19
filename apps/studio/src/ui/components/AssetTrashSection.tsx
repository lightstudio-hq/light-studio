/**
 * 原片回收站管理区（SettingsPage → 存储与备份）：
 * - 列出 `.trash/assets/` 中可恢复原片；
 * - 一键恢复到原路径与索引；
 * - 2 步显式确认彻底清理单条原片。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { pickText, useUiLanguage, type Locale } from '../app/messages.js';
import {
  createSafetyClient,
  type SafetyClient,
  type TrashedAssetEntryView,
} from '../data/safety-client.js';

interface TrashCopy {
  readonly heading: string;
  readonly refreshBtn: string;
  readonly loading: string;
  readonly empty: string;
  readonly fileMissing: string;
  readonly restoreBtn: string;
  readonly restoringBtn: string;
  readonly purgeBtn: string;
  readonly confirmPurgeBtn: string;
  readonly purgingBtn: string;
  readonly cancelBtn: string;
  readonly restoredNotice: string;
  readonly purgedNotice: string;
  readonly errorLoad: string;
  readonly errorRestore: string;
  readonly errorPurge: string;
}

const TRASH_COPY: Readonly<Record<Locale, TrashCopy>> = {
  'zh-CN': {
    heading: '原片回收站',
    refreshBtn: '刷新列表',
    loading: '正在读取回收站…',
    empty: '回收站为空',
    fileMissing: '原文件缺失',
    restoreBtn: '恢复原片',
    restoringBtn: '恢复中…',
    purgeBtn: '彻底清理',
    confirmPurgeBtn: '确认清理',
    purgingBtn: '清理中…',
    cancelBtn: '取消',
    restoredNotice: '已恢复至原片库',
    purgedNotice: '已永久清理',
    errorLoad: '读取回收站失败',
    errorRestore: '恢复原片失败',
    errorPurge: '彻底清理失败',
  },
  'zh-TW': {
    heading: '原片資源回收筒',
    refreshBtn: '重新整理',
    loading: '正在讀取回收筒…',
    empty: '回收筒為空',
    fileMissing: '原檔遺失',
    restoreBtn: '還原原片',
    restoringBtn: '還原中…',
    purgeBtn: '徹底清除',
    confirmPurgeBtn: '確認清除',
    purgingBtn: '清除中…',
    cancelBtn: '取消',
    restoredNotice: '已還原至原片庫',
    purgedNotice: '已永久清除',
    errorLoad: '讀取回收筒失敗',
    errorRestore: '還原原片失敗',
    errorPurge: '徹底清除失敗',
  },
  en: {
    heading: 'Asset Trash',
    refreshBtn: 'Refresh',
    loading: 'Loading trash…',
    empty: 'Trash is empty',
    fileMissing: 'File missing',
    restoreBtn: 'Restore',
    restoringBtn: 'Restoring…',
    purgeBtn: 'Purge',
    confirmPurgeBtn: 'Confirm purge',
    purgingBtn: 'Purging…',
    cancelBtn: 'Cancel',
    restoredNotice: 'Asset restored to library',
    purgedNotice: 'Asset permanently purged',
    errorLoad: 'Failed to load trash',
    errorRestore: 'Failed to restore asset',
    errorPurge: 'Failed to purge asset',
  },
  ja: {
    heading: '原版ゴミ箱',
    refreshBtn: '再読込',
    loading: 'ゴミ箱を読み込み中…',
    empty: 'ゴミ箱は空です',
    fileMissing: '元ファイルなし',
    restoreBtn: '復元する',
    restoringBtn: '復元中…',
    purgeBtn: '完全削除',
    confirmPurgeBtn: '削除確定',
    purgingBtn: '削除中…',
    cancelBtn: 'キャンセル',
    restoredNotice: 'ライブラリーへ復元しました',
    purgedNotice: '完全に削除しました',
    errorLoad: 'ゴミ箱の読み込みに失敗しました',
    errorRestore: '復元に失敗しました',
    errorPurge: '完全削除に失敗しました',
  },
};

export interface AssetTrashSectionProps {
  readonly readOnly?: boolean;
  readonly client?: SafetyClient;
  readonly onChanged?: () => void;
  readonly refreshKey?: number;
}

export function AssetTrashSection(props: AssetTrashSectionProps): ReactElement {
  const lang = useUiLanguage();
  const copy = pickText(TRASH_COPY, lang);
  const copyRef = useRef(copy);
  useEffect(() => {
    copyRef.current = copy;
  }, [copy]);
  const client = useMemo(() => props.client ?? createSafetyClient(), [props.client]);
  const readOnly = props.readOnly === true;

  const [items, setItems] = useState<readonly TrashedAssetEntryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingPurgeId, setPendingPurgeId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    readonly tone: 'ok' | 'err';
    readonly text: string;
  } | null>(null);

  const loadTrash = useCallback(async (): Promise<void> => {
    setLoading(true);
    const result = await client.listTrashedAssets();
    setLoading(false);
    if (!result.ok) {
      setLoadError(true);
      setNotice({ tone: 'err', text: copy.errorLoad });
      return;
    }
    setLoadError(false);
    setNotice((prev) => (prev?.tone === 'err' ? null : prev));
    setItems(result.value.items);
  }, [client, copy.errorLoad]);

  useEffect(() => {
    let alive = true;
    void client.listTrashedAssets().then((result) => {
      if (!alive) {
        return;
      }
      setLoading(false);
      if (!result.ok) {
        setLoadError(true);
        setNotice({ tone: 'err', text: copyRef.current.errorLoad });
        return;
      }
      setLoadError(false);
      setNotice((prev) => (prev?.tone === 'err' ? null : prev));
      setItems(result.value.items);
    });
    return () => {
      alive = false;
    };
  }, [client, props.refreshKey]);

  const handleRestore = async (assetId: string): Promise<void> => {
    if (readOnly || busyId !== null) {
      return;
    }
    setBusyId(assetId);
    setNotice(null);
    const result = await client.restoreTrashedAsset(assetId);
    setBusyId(null);
    if (!result.ok) {
      setNotice({ tone: 'err', text: copy.errorRestore });
      return;
    }
    setPendingPurgeId((prev) => (prev === assetId ? null : prev));
    setNotice({ tone: 'ok', text: copy.restoredNotice });
    props.onChanged?.();
    await loadTrash();
  };

  const handlePurge = async (assetId: string): Promise<void> => {
    if (readOnly || busyId !== null) {
      return;
    }
    setBusyId(assetId);
    setNotice(null);
    const result = await client.purgeTrashedAsset(assetId);
    setBusyId(null);
    if (!result.ok) {
      setNotice({ tone: 'err', text: copy.errorPurge });
      return;
    }
    setPendingPurgeId(null);
    setNotice({ tone: 'ok', text: copy.purgedNotice });
    props.onChanged?.();
    await loadTrash();
  };

  return (
    <div className="psb-trash-section" data-psb="settings-asset-trash">
      <div className="psb-trash-head">
        <div className="st-subhead" style={{ margin: 0 }}>
          <h3 className="st-subhead-label">{copy.heading}</h3>
        </div>
        <button
          className="btn btn-sm btn-with-icon"
          data-psb="trash-refresh-btn"
          disabled={loading || busyId !== null}
          onClick={() => void loadTrash()}
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="13"
            stroke="currentColor"
            strokeWidth="1.5"
            viewBox="0 0 16 16"
            width="13"
          >
            <path
              d="M13 8a5 5 0 1 1-1.5-3.6M13 3v3h-3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>{copy.refreshBtn}</span>
        </button>
      </div>

      {notice !== null ? (
        <p
          className={notice.tone === 'ok' ? 'st-inline-ok' : 'st-inline-err'}
          data-psb="trash-notice"
          role={notice.tone === 'err' ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      ) : null}

      {loading ? (
        <p className="st-hint">{copy.loading}</p>
      ) : loadError ? null : items.length === 0 ? (
        <p className="st-hint" data-psb="trash-empty">
          {copy.empty}
        </p>
      ) : (
        <ul className="psb-trash-list" data-psb="trash-asset-list">
          {items.map((item) => {
            const isBusy = busyId === item.id;
            const confirming = pendingPurgeId === item.id;
            const displayTitle = item.title.trim().length > 0 ? item.title : item.id;
            return (
              <li className="psb-trash-row" data-psb={`trash-row-${item.id}`} key={item.id}>
                <div className="psb-trash-meta">
                  <span className="psb-trash-title">{displayTitle}</span>
                  <span className="psb-trash-sub num">
                    {item.originalPath} · {item.deletedAt.slice(0, 16).replace('T', ' ')}
                    {item.fileMissing === true ? ` · ${copy.fileMissing}` : ''}
                  </span>
                </div>
                <div className="psb-trash-actions">
                  <button
                    className="btn btn-sm btn-with-icon"
                    data-psb={`trash-restore-${item.id}`}
                    disabled={readOnly || busyId !== null || item.fileMissing === true}
                    onClick={() => void handleRestore(item.id)}
                    type="button"
                  >
                    <svg
                      aria-hidden="true"
                      fill="none"
                      height="13"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      viewBox="0 0 16 16"
                      width="13"
                    >
                      <path
                        d="M3.5 6.5H10a3 3 0 1 1 0 6H7M3.5 6.5 6 4M3.5 6.5 6 9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>{isBusy && !confirming ? copy.restoringBtn : copy.restoreBtn}</span>
                  </button>

                  {confirming ? (
                    <>
                      <button
                        className="btn btn-danger btn-sm btn-with-icon"
                        data-psb={`trash-purge-confirm-${item.id}`}
                        disabled={readOnly || busyId !== null}
                        onClick={() => void handlePurge(item.id)}
                        type="button"
                      >
                        <svg
                          aria-hidden="true"
                          fill="none"
                          height="13"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          viewBox="0 0 16 16"
                          width="13"
                        >
                          <path
                            d="M3 4.5h10M6.2 4.5V3h3.6v1.5M5 4.5l.6 8.5h4.8L11 4.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                        <span>{isBusy ? copy.purgingBtn : copy.confirmPurgeBtn}</span>
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={busyId !== null}
                        onClick={() => setPendingPurgeId(null)}
                        type="button"
                      >
                        {copy.cancelBtn}
                      </button>
                    </>
                  ) : (
                    <button
                      className="btn btn-danger btn-sm btn-with-icon"
                      data-psb={`trash-purge-${item.id}`}
                      disabled={readOnly || busyId !== null}
                      onClick={() => setPendingPurgeId(item.id)}
                      type="button"
                    >
                      <svg
                        aria-hidden="true"
                        fill="none"
                        height="13"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        viewBox="0 0 16 16"
                        width="13"
                      >
                        <path
                          d="M3 4.5h10M6.2 4.5V3h3.6v1.5M5 4.5l.6 8.5h4.8L11 4.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>{copy.purgeBtn}</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
