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
  useFluidTabIndicator,
} from '@psb/ui-kit';

import { pickText, useUiLanguage, type Locale } from '../app/messages.js';
import {
  createSafetyClient,
  type SafetyClient,
  type TrashCategoryCountsView,
  type TrashItemKindView,
  type TrashedItemView,
} from '../data/safety-client.js';

type TrashFilterTab = 'all' | TrashItemKindView;

interface TrashCopy {
  readonly heading: string;
  readonly localNotice: string;
  readonly refreshBtn: string;
  readonly tabAll: string;
  readonly tabAsset: string;
  readonly tabWork: string;
  readonly tabCollection: string;
  readonly tabPage: string;
  readonly kindAsset: string;
  readonly kindWork: string;
  readonly kindCollection: string;
  readonly kindPage: string;
  readonly loading: string;
  readonly empty: string;
  readonly emptyCategory: string;
  readonly fileMissing: string;
  readonly detachedCollections: (count: number) => string;
  readonly detachedWorks: (count: number) => string;
  readonly prevInNav: string;
  readonly restoreBtn: string;
  readonly restoringBtn: string;
  readonly purgeBtn: string;
  readonly confirmPurgeBtn: string;
  readonly purgingBtn: string;
  readonly cancelBtn: string;
  readonly restoredAssetNotice: string;
  readonly restoredWorkNotice: string;
  readonly restoredCollectionNotice: string;
  readonly restoredPageNotice: string;
  readonly promotedToRootSuffix: string;
  readonly navNotRestoredSuffix: string;
  readonly addressAdjustedSuffix: string;
  readonly purgedNotice: string;
  readonly errorLoad: string;
  readonly errorRestore: string;
  readonly errorMissingAsset: (count: number) => string;
  readonly jumpToAssetsBtn: string;
  readonly errorHomeProtected: string;
  readonly errorDetailPresetExists: string;
  readonly errorAlreadyExists: string;
  readonly errorLocked: string;
  readonly errorTargetExists: string;
  readonly errorFileMissing: string;
  readonly errorNotFound: string;
  readonly skippedCollectionsSuffix: (count: number) => string;
  readonly skippedWorksSuffix: (count: number) => string;
  readonly errorPurge: string;
}

const TRASH_COPY: Readonly<Record<Locale, TrashCopy>> = {
  'zh-CN': {
    heading: '回收站',
    localNotice: '回收站仅保存在本机项目目录中，切换设备或重新克隆仓库后不可用。',
    refreshBtn: '刷新列表',
    tabAll: '全部',
    tabAsset: '原片',
    tabWork: '作品',
    tabCollection: '合集',
    tabPage: '页面',
    kindAsset: '原片',
    kindWork: '作品',
    kindCollection: '合集',
    kindPage: '页面',
    loading: '正在读取回收站…',
    empty: '回收站为空',
    emptyCategory: '当前分类为空',
    fileMissing: '原文件缺失',
    detachedCollections: (n) => `原属 ${n} 个合集`,
    detachedWorks: (n) => `原含 ${n} 件作品`,
    prevInNav: '删除前在顶部导航中',
    restoreBtn: '恢复',
    restoringBtn: '恢复中…',
    purgeBtn: '彻底删除',
    confirmPurgeBtn: '确认彻底删除',
    purgingBtn: '删除中…',
    cancelBtn: '取消',
    restoredAssetNotice: '已恢复至原片库',
    restoredWorkNotice: '已恢复作品',
    restoredCollectionNotice: '已恢复合集',
    restoredPageNotice: '已恢复页面',
    promotedToRootSuffix: '（原上级已不存在，已自动移至顶层）',
    navNotRestoredSuffix: '（未自动挂回顶部导航，可在页面设置中按需开启）',
    addressAdjustedSuffix: '（已自动避开冲突网址）',
    purgedNotice: '已彻底删除',
    errorLoad: '读取回收站失败',
    errorRestore: '恢复失败',
    errorMissingAsset: (n) => `该作品引用的 ${n} 张原片不在照片库中，请先恢复对应原片`,
    jumpToAssetsBtn: '查看原片回收站',
    errorHomeProtected: '站点已有首页，无法重复恢复另一个首页',
    errorDetailPresetExists: '站点已有作品详情样板页，无法重复恢复',
    errorAlreadyExists: '项目中已存在相同编号的内容，无法重复恢复',
    errorLocked: '当前有其他操作正在写入站点，请稍后重试',
    errorTargetExists: '目标位置已存在同名文件，无法覆盖恢复',
    errorFileMissing: '回收站中的备份文件已缺失，无法恢复',
    errorNotFound: '未找到对应的回收站条目，请刷新列表后重试',
    skippedCollectionsSuffix: (n) => `（有 ${n} 个关联已失效的合集未自动恢复）`,
    skippedWorksSuffix: (n) => `（有 ${n} 件关联已失效的作品未自动恢复）`,
    errorPurge: '彻底删除失败',
  },
  'zh-TW': {
    heading: '回收站',
    localNotice: '回收站僅保存在本機專案目錄中，更換裝置或重新下載儲存庫後無法使用。',
    refreshBtn: '重新整理',
    tabAll: '全部',
    tabAsset: '原片',
    tabWork: '作品',
    tabCollection: '合集',
    tabPage: '頁面',
    kindAsset: '原片',
    kindWork: '作品',
    kindCollection: '合集',
    kindPage: '頁面',
    loading: '正在讀取回收站…',
    empty: '回收站為空',
    emptyCategory: '目前分類為空',
    fileMissing: '原檔遺失',
    detachedCollections: (n) => `原屬 ${n} 個合集`,
    detachedWorks: (n) => `原含 ${n} 件作品`,
    prevInNav: '刪除前位於頂部導覽',
    restoreBtn: '還原',
    restoringBtn: '還原中…',
    purgeBtn: '徹底刪除',
    confirmPurgeBtn: '確認徹底刪除',
    purgingBtn: '刪除中…',
    cancelBtn: '取消',
    restoredAssetNotice: '已還原至原片庫',
    restoredWorkNotice: '已還原作品',
    restoredCollectionNotice: '已還原合集',
    restoredPageNotice: '已還原頁面',
    promotedToRootSuffix: '（原上層已不存在，已自動移至頂層）',
    navNotRestoredSuffix: '（未自動加回頂部導覽，可於頁面設定按需開啟）',
    addressAdjustedSuffix: '（已自動避開衝突網址）',
    purgedNotice: '已徹底刪除',
    errorLoad: '讀取回收站失敗',
    errorRestore: '還原失敗',
    errorMissingAsset: (n) => `此作品引用的 ${n} 張原片不在相片庫中，請先還原對應原片`,
    jumpToAssetsBtn: '前往原片分類',
    errorHomeProtected: '網站已有首頁，無法重複還原另一個首頁',
    errorDetailPresetExists: '網站已有作品詳情樣板頁，無法重複還原',
    errorAlreadyExists: '專案中已存在相同編號的內容，無法重複還原',
    errorLocked: '目前有其他操作正在寫入網站，請稍後再試',
    errorTargetExists: '目標位置已存在同名檔案，無法覆蓋還原',
    errorFileMissing: '回收站中的備份檔案已遺失，無法還原',
    errorNotFound: '找不到對應的回收站項目，請重新整理後再試',
    skippedCollectionsSuffix: (n) => `（有 ${n} 個關聯已失效的合集未自動還原）`,
    skippedWorksSuffix: (n) => `（有 ${n} 件關聯已失效的作品未自動還原）`,
    errorPurge: '徹底刪除失敗',
  },
  en: {
    heading: 'Trash',
    localNotice:
      'Trash is stored locally in this project folder and is not synced across machines.',
    refreshBtn: 'Refresh',
    tabAll: 'All',
    tabAsset: 'Originals',
    tabWork: 'Works',
    tabCollection: 'Collections',
    tabPage: 'Pages',
    kindAsset: 'Original',
    kindWork: 'Work',
    kindCollection: 'Collection',
    kindPage: 'Page',
    loading: 'Loading trash…',
    empty: 'Trash is empty',
    emptyCategory: 'No items in this category',
    fileMissing: 'File missing',
    detachedCollections: (n) => `Previously in ${n} collection${n === 1 ? '' : 's'}`,
    detachedWorks: (n) => `${n} work${n === 1 ? '' : 's'} previously included`,
    prevInNav: 'Previously in top navigation',
    restoreBtn: 'Restore',
    restoringBtn: 'Restoring…',
    purgeBtn: 'Delete permanently',
    confirmPurgeBtn: 'Confirm delete',
    purgingBtn: 'Deleting…',
    cancelBtn: 'Cancel',
    restoredAssetNotice: 'Original restored to library',
    restoredWorkNotice: 'Work restored',
    restoredCollectionNotice: 'Collection restored',
    restoredPageNotice: 'Page restored',
    promotedToRootSuffix: ' (moved to top level because its parent no longer exists)',
    navNotRestoredSuffix: ' (not added back to top navigation automatically)',
    addressAdjustedSuffix: ' (URL adjusted to avoid conflict)',
    purgedNotice: 'Permanently deleted',
    errorLoad: 'Failed to load trash',
    errorRestore: 'Failed to restore item',
    errorMissingAsset: (n) =>
      `${n} original photo${n === 1 ? '' : 's'} referenced by this work ${n === 1 ? 'is' : 'are'} missing — restore them first`,
    jumpToAssetsBtn: 'Go to Originals',
    errorHomeProtected: 'Site already has a home page and cannot restore a second one',
    errorDetailPresetExists: 'Site already has a detail preset page and cannot restore another',
    errorAlreadyExists: 'An active item with the same ID already exists',
    errorLocked: 'Another operation is currently writing to this site; please retry shortly',
    errorTargetExists: 'A file already exists at the target path and cannot be overwritten',
    errorFileMissing: 'The trashed backup file is missing and cannot be restored',
    errorNotFound: 'Trash entry not found; please refresh the list',
    skippedCollectionsSuffix: (n) => ` (${n} stale collection link${n === 1 ? '' : 's'} skipped)`,
    skippedWorksSuffix: (n) => ` (${n} stale work link${n === 1 ? '' : 's'} skipped)`,
    errorPurge: 'Failed to delete permanently',
  },
  ja: {
    heading: 'ゴミ箱',
    localNotice: 'ゴミ箱はこの端末のプロジェクトフォルダ内にのみ保存されます。',
    refreshBtn: '再読込',
    tabAll: 'すべて',
    tabAsset: '原版',
    tabWork: '作品',
    tabCollection: 'コレクション',
    tabPage: 'ページ',
    kindAsset: '原版',
    kindWork: '作品',
    kindCollection: 'コレクション',
    kindPage: 'ページ',
    loading: 'ゴミ箱を読み込み中…',
    empty: 'ゴミ箱は空です',
    emptyCategory: 'この分類には項目がありません',
    fileMissing: '元ファイルなし',
    detachedCollections: (n) => `元のコレクション: ${n}件`,
    detachedWorks: (n) => `元の作品数: ${n}件`,
    prevInNav: '削除前はナビゲーションに表示',
    restoreBtn: '復元',
    restoringBtn: '復元中…',
    purgeBtn: '完全削除',
    confirmPurgeBtn: '完全削除を確定',
    purgingBtn: '削除中…',
    cancelBtn: 'キャンセル',
    restoredAssetNotice: '原版をライブラリーへ復元しました',
    restoredWorkNotice: '作品を復元しました',
    restoredCollectionNotice: 'コレクションを復元しました',
    restoredPageNotice: 'ページを復元しました',
    promotedToRootSuffix: '（親項目が存在しないため最上位へ復元しました）',
    navNotRestoredSuffix: '（上部ナビゲーションへは自動追加していません）',
    addressAdjustedSuffix: '（重複回避のためURLを調整しました）',
    purgedNotice: '完全に削除しました',
    errorLoad: 'ゴミ箱の読み込みに失敗しました',
    errorRestore: '復元に失敗しました',
    errorMissingAsset: (n) =>
      `この作品が参照する原版 ${n} 枚が不足しています。先に原版を復元してください`,
    jumpToAssetsBtn: '原版タブへ移動',
    errorHomeProtected: 'ホームページが既に存在するため復元できません',
    errorDetailPresetExists: '詳細テンプレートページが既に存在するため復元できません',
    errorAlreadyExists: '同じ ID の項目が既に存在します',
    errorLocked: '別の処理が書き込み中のため、しばらくしてから再試行してください',
    errorTargetExists: '復元先に同名ファイルが存在するため上書きできません',
    errorFileMissing: 'ゴミ箱内の元ファイルが失われているため復元できません',
    errorNotFound: '該当するゴミ箱項目が見つかりません。再読込してください',
    skippedCollectionsSuffix: (n) => `（無効なコレクション参照 ${n} 件をスキップしました）`,
    skippedWorksSuffix: (n) => `（無効な作品参照 ${n} 件をスキップしました）`,
    errorPurge: '完全削除に失敗しました',
  },
};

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
  parts.push(item.deletedAt.slice(0, 16).replace('T', ' '));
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
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadTrash = useCallback(async (): Promise<void> => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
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
  }, [client]);

  useEffect(() => {
    const seq = ++loadSeqRef.current;
    void client.listTrash().then((result) => {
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
    });
  }, [client, props.refreshKey]);

  const visibleItems = useMemo(
    () => (activeTab === 'all' ? items : items.filter((item) => item.kind === activeTab)),
    [activeTab, items],
  );

  const resolveRestoreFailureText = (errorKind: string, reason: string | undefined): string => {
    if (errorKind === 'locked') {
      return copy.errorLocked;
    }
    if (reason === 'already-exists') {
      return copy.errorAlreadyExists;
    }
    if (reason === 'target-exists') {
      return copy.errorTargetExists;
    }
    if (reason === 'file-missing') {
      return copy.errorFileMissing;
    }
    if (reason === 'not-found') {
      return copy.errorNotFound;
    }
    return copy.errorRestore;
  };

  const handleRestore = async (item: TrashedItemView): Promise<void> => {
    const rowKey = `${item.kind}:${item.id}`;
    if (readOnly || busyKey !== null) {
      return;
    }
    setBusyKey(rowKey);
    setNotice(null);

    if (item.kind === 'asset') {
      const result = await client.restoreTrashedAsset(item.id);
      if (!aliveRef.current) {
        return;
      }
      setBusyKey(null);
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
    setBusyKey(null);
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
      setNotice({ tone: 'err', text: resolveRestoreFailureText(result.errorKind, reason) });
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
  };

  const handlePurge = async (item: TrashedItemView): Promise<void> => {
    const rowKey = `${item.kind}:${item.id}`;
    if (readOnly || busyKey !== null) {
      return;
    }
    setBusyKey(rowKey);
    setNotice(null);

    const result =
      item.kind === 'asset'
        ? await client.purgeTrashedAsset(item.id)
        : await client.purgeTrashedContent(item.kind, item.id);
    if (!aliveRef.current) {
      return;
    }
    setBusyKey(null);
    if (!result.ok) {
      setNotice({ tone: 'err', text: copy.errorPurge });
      return;
    }
    setPendingPurgeKey(null);
    setNotice({ tone: 'ok', text: copy.purgedNotice });
    props.onChanged?.();
    await loadTrash();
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
                    <span className={`psb-trash-kind-badge psb-trash-kind-badge--${item.kind}`}>
                      {kindIcon(item.kind)}
                      <span>{kindLabel(copy, item.kind)}</span>
                    </span>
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
