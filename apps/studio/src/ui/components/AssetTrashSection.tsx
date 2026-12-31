/**
 * 统一回收站管理区（SettingsPage → 目录与备份，ADR-0118 / ADR-0121）：
 * - 统一列出 `.trash/assets/` 与 `.trash/content/{works,collections,pages}/` 中可恢复条目；
 * - 支持按全部分类 / 原片 / 作品 / 合集 / 页面筛选；
 * - 支持一键恢复（含缺原片提示、父级升顶提示、顶部导航提示、地址避让提示）；
 * - 2 步显式确认单条彻底删除（绝不自动清空）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  CollectionIcon,
  FileTextIcon,
  HistoryRestoreIcon,
  InfoIcon,
  PhotoIcon,
  RefreshIcon,
  TrashIcon,
  WorksIcon,
  formatDateTime,
  useFluidTabIndicator,
} from '@psb/ui-kit';

import { pickText, useUiLanguage } from '../app/messages.js';
import {
  createSafetyClient,
  type SafetyClient,
  type TrashCategoryCountsView,
  type TrashItemKindView,
  type TrashedItemView,
} from '../data/safety-client.js';
import {
  resolveTrashPurgeFailureMessage,
  resolveTrashRestoreFailureMessage,
  TRASH_COPY,
  type TrashCopy,
} from './asset-trash-copy.js';

type TrashFilterTab = 'all' | TrashItemKindView;

const EMPTY_COUNTS: TrashCategoryCountsView = {
  all: 0,
  asset: 0,
  work: 0,
  collection: 0,
  page: 0,
};

function kindIcon(kind: TrashItemKindView): ReactElement {
  switch (kind) {
    case 'asset':
      return <PhotoIcon size={12} />;
    case 'work':
      return <WorksIcon size={12} />;
    case 'collection':
      return <CollectionIcon size={12} />;
    case 'page':
      return <FileTextIcon size={12} />;
  }
}

function kindLabel(copy: TrashCopy, kind: TrashItemKindView): string {
  switch (kind) {
    case 'asset':
      return copy.kindAsset;
    case 'work':
      return copy.kindWork;
    case 'collection':
      return copy.kindCollection;
    case 'page':
      return copy.kindPage;
  }
}

function buildSubtitle(copy: TrashCopy, item: TrashedItemView): string {
  const parts: string[] = [];
  if (item.kind === 'asset') {
    parts.push(item.originalPath);
  } else if (item.kind === 'work' && item.detached.length > 0) {
    parts.push(copy.detachedCollections(item.detached.length));
  } else if (item.kind === 'collection' && item.detached.length > 0) {
    parts.push(copy.detachedWorks(item.detached.length));
  } else if (item.kind === 'page' && item.references.navigationSlots.length > 0) {
    parts.push(copy.prevInNav);
  }
  parts.push(formatDateTime(item.deletedAt) || item.deletedAt);
  if (item.fileMissing) {
    parts.push(copy.fileMissing);
  }
  return parts.join(' · ');
}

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

  const [activeTab, setActiveTab] = useState<TrashFilterTab>('all');
  const [items, setItems] = useState<readonly TrashedItemView[]>([]);
  const [counts, setCounts] = useState<TrashCategoryCountsView>(EMPTY_COUNTS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pendingPurgeKey, setPendingPurgeKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    readonly tone: 'ok' | 'err';
    readonly text: string;
    readonly jumpToAssets?: boolean;
  } | null>(null);

  const aliveRef = useRef(true);
  const loadSeqRef = useRef(0);
  const busyRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadTrash = useCallback(async (): Promise<void> => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const result = await client.listTrash();
      if (!aliveRef.current || seq !== loadSeqRef.current) {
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
      setCounts(result.value.counts);
    } catch {
      if (!aliveRef.current || seq !== loadSeqRef.current) {
        return;
      }
      setLoading(false);
      setLoadError(true);
      setNotice({ tone: 'err', text: copyRef.current.errorLoad });
    }
  }, [client]);

  useEffect(() => {
    const seq = ++loadSeqRef.current;
    void client
      .listTrash()
      .then((result) => {
        if (!aliveRef.current || seq !== loadSeqRef.current) {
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
        setCounts(result.value.counts);
      })
      .catch(() => {
        if (!aliveRef.current || seq !== loadSeqRef.current) {
          return;
        }
        setLoading(false);
        setLoadError(true);
        setNotice({ tone: 'err', text: copyRef.current.errorLoad });
      });
  }, [client, props.refreshKey]);

  const visibleItems = useMemo(
    () => (activeTab === 'all' ? items : items.filter((item) => item.kind === activeTab)),
    [activeTab, items],
  );

  const resolveRestoreFailureText = (
    errorKind: string,
    reason: string | undefined,
    conflictingWorkId?: string,
  ): string => resolveTrashRestoreFailureMessage(lang, errorKind, reason, conflictingWorkId);

  const handleRestore = async (item: TrashedItemView): Promise<void> => {
    const rowKey = `${item.kind}:${item.id}`;
    if (readOnly || busyKey !== null || busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusyKey(rowKey);
    setNotice(null);

    try {
      if (item.kind === 'asset') {
        const result = await client.restoreTrashedAsset(item.id);
        if (!aliveRef.current) {
          return;
        }
        if (!result.ok) {
          setNotice({
            tone: 'err',
            text: resolveRestoreFailureText(result.errorKind, result.precondition?.reason),
          });
          return;
        }
        setPendingPurgeKey((prev) => (prev === rowKey ? null : prev));
        setNotice({ tone: 'ok', text: copy.restoredAssetNotice });
        props.onChanged?.();
        await loadTrash();
        return;
      }

      const result = await client.restoreTrashedContent(item.kind, item.id);
      if (!aliveRef.current) {
        return;
      }
      if (!result.ok) {
        const reason = result.precondition?.reason;
        if (reason === 'missing-asset') {
          const missingCount = Math.max(1, result.missingAssetIds?.length ?? 1);
          setNotice({
            tone: 'err',
            text: copy.errorMissingAsset(missingCount),
            jumpToAssets: true,
          });
          return;
        }
        if (reason === 'home-protected') {
          setNotice({ tone: 'err', text: copy.errorHomeProtected });
          return;
        }
        if (reason === 'detail-preset-exists') {
          setNotice({ tone: 'err', text: copy.errorDetailPresetExists });
          return;
        }
        setNotice({
          tone: 'err',
          text: resolveRestoreFailureText(result.errorKind, reason, result.conflictingWorkId),
        });
        return;
      }

      let okText =
        item.kind === 'work'
          ? copy.restoredWorkNotice
          : item.kind === 'collection'
            ? copy.restoredCollectionNotice
            : copy.restoredPageNotice;
      if (result.value.parentPromotedToRoot === true) {
        okText += copy.promotedToRootSuffix;
      }
      if (result.value.hadNavigationSlots === true) {
        okText += copy.navNotRestoredSuffix;
      }
      if (
        result.value.adjustedAddresses !== undefined &&
        Object.keys(result.value.adjustedAddresses).length > 0
      ) {
        okText += copy.addressAdjustedSuffix;
      }
      const skippedCols = result.value.skippedCollectionIds?.length ?? 0;
      if (skippedCols > 0) {
        okText += copy.skippedCollectionsSuffix(skippedCols);
      }
      const skippedWorks = result.value.skippedWorkIds?.length ?? 0;
      if (skippedWorks > 0) {
        okText += copy.skippedWorksSuffix(skippedWorks);
      }

      setPendingPurgeKey((prev) => (prev === rowKey ? null : prev));
      setNotice({ tone: 'ok', text: okText });
      props.onChanged?.();
      await loadTrash();
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'err', text: copy.errorRestore });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusyKey(null);
      }
    }
  };

  const handlePurge = async (item: TrashedItemView): Promise<void> => {
    const rowKey = `${item.kind}:${item.id}`;
    if (readOnly || busyKey !== null || busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusyKey(rowKey);
    setNotice(null);

    try {
      const result =
        item.kind === 'asset'
          ? await client.purgeTrashedAsset(item.id)
          : await client.purgeTrashedContent(item.kind, item.id);
      if (!aliveRef.current) {
        return;
      }
      if (!result.ok) {
        setNotice({
          tone: 'err',
          text: resolveTrashPurgeFailureMessage(
            lang,
            result.errorKind,
            result.precondition?.reason,
          ),
        });
        return;
      }
      setPendingPurgeKey(null);
      setNotice({ tone: 'ok', text: copy.purgedNotice });
      props.onChanged?.();
      await loadTrash();
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'err', text: copy.errorPurge });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusyKey(null);
      }
    }
  };

  const tabs: ReadonlyArray<{
    readonly key: TrashFilterTab;
    readonly label: string;
    readonly count: number;
  }> = [
    { key: 'all', label: copy.tabAll, count: counts.all },
    { key: 'asset', label: copy.tabAsset, count: counts.asset },
    { key: 'work', label: copy.tabWork, count: counts.work },
    { key: 'collection', label: copy.tabCollection, count: counts.collection },
    { key: 'page', label: copy.tabPage, count: counts.page },
  ];

  const trashTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: activeTab,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${lang}:${counts.all}:${counts.asset}:${counts.work}:${counts.collection}:${counts.page}`,
  });

  return (
    <div className="psb-trash-section" data-psb="settings-asset-trash">
      <div className="psb-trash-head">
        <div className="st-subhead" style={{ margin: 0 }}>
          <h3 className="st-subhead-label">{copy.heading}</h3>
        </div>
        <button
          className="btn btn-sm btn-with-icon"
          data-psb="trash-refresh-btn"
          disabled={loading || busyKey !== null}
          onClick={() => void loadTrash()}
          type="button"
        >
          <RefreshIcon size={14} />
          <span>{copy.refreshBtn}</span>
        </button>
      </div>

      <p className="psb-trash-local-note" data-psb="trash-local-notice">
        <InfoIcon size={14} />
        <span>{copy.localNotice}</span>
      </p>

      <div {...trashTabsFluid.railProps} className="psb-trash-tabs" role="tablist">
        {trashTabsFluid.indicator}
        {tabs.map((tab) => (
          <button
            aria-selected={activeTab === tab.key}
            className={`btn btn-sm psb-trash-tab${activeTab === tab.key ? ' is-active' : ''}`}
            data-psb={`trash-tab-${tab.key}`}
            key={tab.key}
            onClick={() => {
              setActiveTab(tab.key);
              setPendingPurgeKey(null);
            }}
            role="tab"
            type="button"
          >
            <span>{tab.label}</span>
            <span className="psb-trash-tab-count num">{tab.count}</span>
          </button>
        ))}
      </div>

      {notice !== null ? (
        <div className="psb-trash-notice-row">
          <p
            className={notice.tone === 'ok' ? 'st-inline-ok' : 'st-inline-err'}
            data-psb="trash-notice"
            role={notice.tone === 'err' ? 'alert' : 'status'}
          >
            {notice.text}
          </p>
          {notice.jumpToAssets === true ? (
            <button
              className="btn btn-sm btn-with-icon"
              data-psb="trash-jump-assets"
              onClick={() => setActiveTab('asset')}
              type="button"
            >
              <PhotoIcon size={12} />
              <span>{copy.jumpToAssetsBtn}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <p className="st-hint">{copy.loading}</p>
      ) : loadError ? null : visibleItems.length === 0 ? (
        <p className="st-hint" data-psb="trash-empty">
          {counts.all === 0 ? copy.empty : copy.emptyCategory}
        </p>
      ) : (
        <ul className="psb-trash-list" data-psb="trash-asset-list">
          {visibleItems.map((item) => {
            const rowKey = `${item.kind}:${item.id}`;
            const isBusy = busyKey === rowKey;
            const confirming = pendingPurgeKey === rowKey;
            const displayTitle = item.title.trim().length > 0 ? item.title : item.id;
            return (
              <li
                className="psb-trash-row"
                data-psb={`trash-row-${item.id}`}
                data-trash-kind={item.kind}
                key={rowKey}
              >
                <div className="psb-trash-meta">
                  <div className="psb-trash-title-line">
                    {activeTab === 'all' ? (
                      <span className={`psb-trash-kind-meta psb-trash-kind-meta--${item.kind}`}>
                        {kindIcon(item.kind)}
                        <span>{kindLabel(copy, item.kind)}</span>
                      </span>
                    ) : null}
                    <span className="psb-trash-title">{displayTitle}</span>
                  </div>
                  <span className="psb-trash-sub num">{buildSubtitle(copy, item)}</span>
                </div>
                <div className="psb-trash-actions">
                  <button
                    className="btn btn-sm btn-with-icon"
                    data-psb={`trash-restore-${item.id}`}
                    disabled={readOnly || busyKey !== null || item.fileMissing}
                    onClick={() => void handleRestore(item)}
                    type="button"
                  >
                    <HistoryRestoreIcon size={14} />
                    <span>{isBusy && !confirming ? copy.restoringBtn : copy.restoreBtn}</span>
                  </button>

                  {confirming ? (
                    <>
                      <button
                        className="btn btn-danger btn-sm btn-with-icon"
                        data-psb={`trash-purge-confirm-${item.id}`}
                        disabled={readOnly || busyKey !== null}
                        onClick={() => void handlePurge(item)}
                        type="button"
                      >
                        <TrashIcon size={14} />
                        <span>{isBusy ? copy.purgingBtn : copy.confirmPurgeBtn}</span>
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={busyKey !== null}
                        onClick={() => setPendingPurgeKey(null)}
                        type="button"
                      >
                        {copy.cancelBtn}
                      </button>
                    </>
                  ) : (
                    <button
                      className="btn btn-danger btn-sm btn-with-icon"
                      data-psb={`trash-purge-${item.id}`}
                      disabled={readOnly || busyKey !== null}
                      onClick={() => setPendingPurgeKey(rowKey)}
                      type="button"
                    >
                      <TrashIcon size={14} />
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
