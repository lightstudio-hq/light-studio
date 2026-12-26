/**
 * 照片与作品主页面（1:1 复刻新版原型 `#view-media`）：
 * - 顶层 `.media-browse-pane[data-psb="media-page"]`；
 * - 第一行 `.media-top-bar`：左「全部 | 单图 | 组照 | 未展出原图」四切页，右「一键补扫相机参数 / 新建组照 / 导入照片 / 折叠右侧属性栏」；
 * - 主工作区 `.media-workspace`：左 `.media-stage-col`（`.media-filter-bar` 搜索 + 状态/画幅双下拉 + 网格/列表切换 + 4 列/列表视区），右常驻轻量快速编辑栏 `.media-inspector`（选中即可就地改标题/说明/自定义文字栏/所属合集/暂不公开/换图/退回或解散）；
 * - 保留真实后端协议、`.lock` 只读保护、EXIF 补扫、桌面资源管理器定位与引用删除校验；严禁渲染 GPS 经纬度。
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import {
  ApertureIcon,
  CheckIcon,
  CircleIcon,
  CloseIcon,
  EditIcon,
  FocusTargetIcon,
  GridIcon,
  ImportIcon,
  ImportPhotoIcon,
  ListIcon,
  PanelRightIcon,
  SeriesIcon,
  StarIcon,
  TrashIcon,
  ZoomInIcon,
  useFluidTabIndicator,
} from '@psb/ui-kit';

import '../styles/culling-protection.css';
import { interpolate, messages, pickText, useUiLanguage, type Locale } from '../app/messages.js';
import type { MediaTab } from '../app/router.js';
import { routeToHash } from '../app/router.js';
import type { StudioClient } from '../data/client.js';
import { setCollabFocus } from '../data/collab-client.js';
import {
  createSafetyClient,
  type AssetReferenceKindView,
  type AssetReferenceView,
} from '../data/safety-client.js';
import { ImageStoreContext } from '../data/image-context.js';
import { resolveEffectiveAssetDimensions } from '../data/mapping.js';
import { useRuntimeContext } from '../data/runtime-context.js';
import type {
  AssetDetailPayload,
  AssetFocalPointView,
  AssetPickFlagView,
  AssetRatingView,
  AssetRotationView,
  AssetSummaryView,
  AssetUsageView,
  CollectionSummaryView,
  PageSummaryView,
  SaveAssetPatch,
  WorkSummaryView,
} from '../data/types.js';
import { u3Copy } from '../features/library/u3-copy.js';
import { explainStudioFailure, useReadOnlyLock } from '../features/library/use-readonly-lock.js';
import { CullingCornerBadges, type CullingPatch } from '../features/media/CullingControls.js';
import { useDialogFocus, useRestoreOpenerFocus } from '../hooks/use-dialog-focus.js';
import { focalPointToObjectPosition } from '../features/media/media-adjustments-model.js';
import { MediaInspectorPane } from '../features/media/MediaInspectorPane.js';
import {
  CreateSeriesModal,
  DeleteWorkConfirmModal,
  MediaNativeLightbox,
  MediaThumbImage,
  SwapSinglePhotoModal,
} from '../features/media/MediaModals.js';
import type { LightboxPhotoEntry } from '../features/media/MediaModals.js';
import {
  buildUnifiedMediaItems,
  collectPageReferencedWorks,
  filterUnifiedMediaItems,
  parseWorkContentToMeta,
  readLocalizedMap,
} from '../features/media/media-unified-model.js';
import type {
  UnifiedAspectFilter,
  UnifiedMediaItem,
  UnifiedMediaKind,
  UnifiedMediaViewMode,
  UnifiedMinRatingFilter,
  UnifiedPickFlagFilter,
  UnifiedStatusFilter,
  WorkMetaCacheEntry,
} from '../features/media/media-unified-model.js';

export interface MediaHostPageProps {
  readonly activeTab: MediaTab;
  readonly works: readonly WorkSummaryView[];
  readonly totalWorks: number;
  readonly assets: readonly AssetSummaryView[];
  readonly client: StudioClient;
  readonly focusWorkId?: string | null | undefined;
  readonly onFocused?: (() => void) | undefined;
  readonly onOpenWork: (workId: string) => void;
  readonly onImported: () => void | Promise<void>;
  readonly onTabChange: (tab: MediaTab) => void;
  readonly readOnly?: boolean;
  readonly isAiTakeoverLocked?: boolean;
  readonly locales?: readonly string[];
  readonly sourceLocale?: string;
}

interface NoticeBannerState {
  readonly tone: 'ok' | 'error';
  readonly text: string;
}

function normalizeActiveKind(tab: MediaTab): UnifiedMediaKind {
  if (tab === 'single' || tab === 'series' || tab === 'raw') {
    return tab;
  }
  if (tab === 'library') {
    return 'raw';
  }
  return 'all';
}

interface MediaHostText {
  readonly createdSingleNotice: string;
  readonly demotedSingleNotice: string;
  readonly dissolvedSeriesNotice: string;
  readonly filterByKindAria: string;
  readonly tabAll: string;
  readonly tabSingle: string;
  readonly tabSeries: string;
  readonly tabRaw: string;
  readonly rescanExifTitle: string;
  readonly newSeries: string;
  readonly toggleInspectorAria: string;
  readonly listRegionAria: string;
  readonly searchAria: string;
  readonly searchPlaceholder: string;
  readonly filtersToolbarAria: string;
  readonly statusFilterAria: string;
  readonly statusAll: string;
  readonly statusPublic: string;
  readonly statusHidden: string;
  readonly aspectFilterAria: string;
  readonly aspectAll: string;
  readonly aspectLand: string;
  readonly aspectPort: string;
  readonly aspectSquare: string;
  readonly viewModeAria: string;
  readonly viewGrid: string;
  readonly viewList: string;
  readonly emptyTitle: string;
  readonly emptyAction: string;
  readonly noMatchTitle: string;
  readonly resetFilters: string;
  readonly checkAction: string;
  readonly uncheckAction: string;
  readonly seriesBadgeCount: string;
  readonly badgeRaw: string;
  readonly badgeHidden: string;
  readonly colThumb: string;
  readonly colName: string;
  readonly colKind: string;
  readonly colCollectionRef: string;
  readonly colStatus: string;
  readonly colDateDim: string;
  readonly listKindSeries: string;
  readonly listKindSingle: string;
  readonly listKindRaw: string;
  readonly listStatusUnexhibited: string;
  readonly listStatusHidden: string;
  readonly listStatusPublished: string;
  readonly listActionEditSeries: string;
  readonly listActionPreview: string;
  readonly listActionViewLarge: string;
  readonly batchAria: string;
  readonly batchSelectedCount: string;
  readonly batchCreateSeries: string;
  readonly batchExhibitSingles: string;
  readonly batchAssignColAria: string;
  readonly batchAssignColPlaceholder: string;
  readonly batchPublishSelected: string;
  readonly batchHideSelected: string;
  readonly setFocus: string;
  readonly focusUpdated: string;
  readonly trashRawBtn: string;
  readonly trashModalTitle: string;
  readonly trashCheckingRefs: string;
  readonly trashBlockedTitle: string;
  readonly trashConfirmBody: string;
  readonly trashConfirmBtn: string;
  readonly trashDeletingBtn: string;
  readonly trashCloseBtn: string;
  readonly trashDoneNotice: string;
  readonly trashErrorNotice: string;
  readonly trashCheckError: string;
  readonly trashRetryBtn: string;
  readonly trashRefKinds: Readonly<Record<AssetReferenceKindView, string>>;
}

const MEDIA_HOST_TEXT: Readonly<Record<Locale, MediaHostText>> = {
  'zh-CN': {
    createdSingleNotice: '已作为单图作品展出。',
    demotedSingleNotice: '已退回为未展出原片，原片文件已保留。',
    dissolvedSeriesNotice: '组照已解散。',
    filterByKindAria: '按内容分类筛选',
    tabAll: '全部',
    tabSingle: '单图',
    tabSeries: '组照',
    tabRaw: '未展出原片',
    rescanExifTitle: '扫描未读取过相机参数的老照片',
    newSeries: '新建组照',
    toggleInspectorAria: '折叠右侧属性栏',
    listRegionAria: '照片与作品列表',
    searchAria: '搜索照片与作品',
    searchPlaceholder: '搜索标题、说明或合集…',
    filtersToolbarAria: '筛选与视图',
    statusFilterAria: '按公开状态筛选',
    statusAll: '全部状态',
    statusPublic: '已公开',
    statusHidden: '暂不公开',
    aspectFilterAria: '按画幅筛选',
    aspectAll: '全部画幅',
    aspectLand: '横图',
    aspectPort: '竖图',
    aspectSquare: '方图',
    viewModeAria: '显示模式',
    viewGrid: '网格视图',
    viewList: '列表视图',
    emptyTitle: '还没有照片或作品',
    emptyAction: '导入第一批照片',
    noMatchTitle: '没有符合当前条件的照片或作品',
    resetFilters: '清除筛选',
    checkAction: '勾选',
    uncheckAction: '取消勾选',
    seriesBadgeCount: '{count} 张',
    badgeRaw: '仅原片',
    badgeHidden: '暂不公开',
    colThumb: '缩略图',
    colName: '名称',
    colKind: '类型',
    colCollectionRef: '归属 / 引用',
    colStatus: '状态',
    colDateDim: '日期 / 尺寸',
    listKindSeries: '组照 {count}张',
    listKindSingle: '单图',
    listKindRaw: '仅原片',
    listStatusUnexhibited: '未展出',
    listStatusHidden: '暂不公开',
    listStatusPublished: '已公开',
    listActionEditSeries: '编排组照',
    listActionPreview: '查看大图',
    listActionViewLarge: '查看大图',
    batchAria: '批量操作',
    batchSelectedCount: '已选 {count} 项',
    batchCreateSeries: '新建组照',
    batchExhibitSingles: '设为单图',
    batchAssignColAria: '批量加入合集',
    batchAssignColPlaceholder: '加入合集…',
    batchPublishSelected: '恢复公开',
    batchHideSelected: '设为暂不公开',
    setFocus: '设为焦点',
    focusUpdated: '已设为 AI 关注焦点',
    trashRawBtn: '移入回收站',
    trashModalTitle: '移入原片回收站',
    trashCheckingRefs: '正在检查引用关系…',
    trashBlockedTitle: '该原片仍被以下内容引用，暂无法移入回收站',
    trashConfirmBody: '原片将安全移入回收站，可在设置目录与备份中恢复。',
    trashConfirmBtn: '确认移入',
    trashDeletingBtn: '移入中…',
    trashCloseBtn: '关闭',
    trashDoneNotice: '原片已移入回收站',
    trashErrorNotice: '移入回收站失败',
    trashCheckError: '引用检查失败，请重试后再移入回收站。',
    trashRetryBtn: '重试检查',
    trashRefKinds: {
      'single-work': '单图作品',
      'series-member': '组照成员',
      'series-cover': '组照封面',
      'page-catalog': '页面目录',
      'page-block-binding': '页面板块',
      'watermark-logo': '水印徽标',
    },
  },
  'zh-TW': {
    createdSingleNotice: '已作為單圖作品展出。',
    demotedSingleNotice: '已退回為未展出原片，原片檔案已保留。',
    dissolvedSeriesNotice: '組照已解散。',
    filterByKindAria: '依內容分類篩選',
    tabAll: '全部',
    tabSingle: '單圖',
    tabSeries: '組照',
    tabRaw: '未展出原圖',
    rescanExifTitle: '掃描未讀取過相機參數的老照片',
    newSeries: '新增組照',
    toggleInspectorAria: '摺疊右側屬性欄',
    listRegionAria: '照片與作品列表',
    searchAria: '搜尋照片與作品',
    searchPlaceholder: '搜尋標題、說明或合集…',
    filtersToolbarAria: '篩選與檢視',
    statusFilterAria: '依公開狀態篩選',
    statusAll: '全部狀態',
    statusPublic: '已公開',
    statusHidden: '暫不公開',
    aspectFilterAria: '依畫幅篩選',
    aspectAll: '全部畫幅',
    aspectLand: '橫圖',
    aspectPort: '直圖',
    aspectSquare: '方圖',
    viewModeAria: '顯示模式',
    viewGrid: '格狀檢視',
    viewList: '列表檢視',
    emptyTitle: '還沒有照片或作品',
    emptyAction: '匯入第一批照片',
    noMatchTitle: '沒有符合目前條件的照片或作品',
    resetFilters: '清除篩選',
    checkAction: '勾選',
    uncheckAction: '取消勾選',
    seriesBadgeCount: '{count} 張',
    badgeRaw: '僅原圖',
    badgeHidden: '未公開',
    colThumb: '縮圖',
    colName: '名稱',
    colKind: '類型',
    colCollectionRef: '歸屬 / 引用',
    colStatus: '狀態',
    colDateDim: '日期 / 尺寸',
    listKindSeries: '組照 {count}張',
    listKindSingle: '單圖',
    listKindRaw: '僅原圖',
    listStatusUnexhibited: '未展出',
    listStatusHidden: '暫不公開',
    listStatusPublished: '已公開',
    listActionEditSeries: '編排組照',
    listActionPreview: '檢視大圖',
    listActionViewLarge: '檢視大圖',
    batchAria: '批次操作',
    batchSelectedCount: '已選 {count} 項',
    batchCreateSeries: '建組照',
    batchExhibitSingles: '設為單圖',
    batchAssignColAria: '批次加入合集',
    batchAssignColPlaceholder: '加入合集…',
    batchPublishSelected: '恢復公開',
    batchHideSelected: '設為暫不公開',
    setFocus: '設為焦點',
    focusUpdated: '已設為 AI 關注焦點',
    trashRawBtn: '移入回收筒',
    trashModalTitle: '移入原片回收筒',
    trashCheckingRefs: '正在檢查引用關係…',
    trashBlockedTitle: '該原片仍被以下內容引用，暫無法移入回收筒',
    trashConfirmBody: '原片將安全移入回收筒，可在設定目錄與備份中還原。',
    trashConfirmBtn: '確認移入',
    trashDeletingBtn: '移入中…',
    trashCloseBtn: '關閉',
    trashDoneNotice: '原片已移入回收筒',
    trashErrorNotice: '移入回收筒失敗',
    trashCheckError: '引用檢查失敗，請重試後再移入回收筒。',
    trashRetryBtn: '重試檢查',
    trashRefKinds: {
      'single-work': '單圖作品',
      'series-member': '組照成員',
      'series-cover': '組照封面',
      'page-catalog': '頁面目錄',
      'page-block-binding': '頁面板塊',
      'watermark-logo': '浮水印徽標',
    },
  },
  en: {
    createdSingleNotice: 'Exhibited as a single work.',
    demotedSingleNotice: 'Demoted back to raw photo.',
    dissolvedSeriesNotice: 'Series dissolved.',
    filterByKindAria: 'Filter by content type',
    tabAll: 'All',
    tabSingle: 'Singles',
    tabSeries: 'Series',
    tabRaw: 'Unexhibited',
    rescanExifTitle: 'Scan EXIF for existing photos',
    newSeries: 'New series',
    toggleInspectorAria: 'Toggle right inspector',
    listRegionAria: 'Photos and works list',
    searchAria: 'Search photos and works',
    searchPlaceholder: 'Search title, story, or collection…',
    filtersToolbarAria: 'Filters and view',
    statusFilterAria: 'Filter by publish status',
    statusAll: 'All status',
    statusPublic: 'Published',
    statusHidden: 'Hidden',
    aspectFilterAria: 'Filter by aspect ratio',
    aspectAll: 'All aspect',
    aspectLand: 'Landscape',
    aspectPort: 'Portrait',
    aspectSquare: 'Square',
    viewModeAria: 'View mode',
    viewGrid: 'Grid view',
    viewList: 'List view',
    emptyTitle: 'No photos or works yet.',
    emptyAction: 'Import first photos',
    noMatchTitle: 'No matching photos or works.',
    resetFilters: 'Reset filters',
    checkAction: 'Check',
    uncheckAction: 'Uncheck',
    seriesBadgeCount: '{count}',
    badgeRaw: 'Raw',
    badgeHidden: 'Hidden',
    colThumb: 'Thumb',
    colName: 'Name',
    colKind: 'Kind',
    colCollectionRef: 'Collection / Ref',
    colStatus: 'Status',
    colDateDim: 'Date / Dim',
    listKindSeries: 'Series {count}',
    listKindSingle: 'Single',
    listKindRaw: 'Raw',
    listStatusUnexhibited: 'Unexhibited',
    listStatusHidden: 'Hidden',
    listStatusPublished: 'Published',
    listActionEditSeries: 'Edit series',
    listActionPreview: 'Preview',
    listActionViewLarge: 'View large',
    batchAria: 'Batch actions',
    batchSelectedCount: '{count} selected',
    batchCreateSeries: 'Create series',
    batchExhibitSingles: 'Exhibit as singles',
    batchAssignColAria: 'Add selected works to collection',
    batchAssignColPlaceholder: 'Add to collection…',
    batchPublishSelected: 'Publish selected',
    batchHideSelected: 'Hide selected',
    setFocus: 'Focus',
    focusUpdated: 'AI focus updated',
    trashRawBtn: 'Move to trash',
    trashModalTitle: 'Move raw asset to trash',
    trashCheckingRefs: 'Checking references…',
    trashBlockedTitle: 'This asset is still referenced and cannot be moved to trash',
    trashConfirmBody: 'The original photo moves safely to trash and can be restored from Settings.',
    trashConfirmBtn: 'Move to trash',
    trashDeletingBtn: 'Moving…',
    trashCloseBtn: 'Close',
    trashDoneNotice: 'Asset moved to trash',
    trashErrorNotice: 'Failed to move asset to trash',
    trashCheckError: 'Failed to check references. Retry before moving to trash.',
    trashRetryBtn: 'Retry check',
    trashRefKinds: {
      'single-work': 'Single work',
      'series-member': 'Series member',
      'series-cover': 'Series cover',
      'page-catalog': 'Page catalog',
      'page-block-binding': 'Page block',
      'watermark-logo': 'Watermark logo',
    },
  },
  ja: {
    createdSingleNotice: '単写真作品として展示しました。',
    demotedSingleNotice: '未展示原版に戻しました（元ファイルは保持されています）。',
    dissolvedSeriesNotice: '組写真を解散しました。',
    filterByKindAria: 'コンテンツ種別で絞り込む',
    tabAll: 'すべて',
    tabSingle: '単写真',
    tabSeries: '組写真',
    tabRaw: '未展示原版',
    rescanExifTitle: '撮影情報が未読み取りの既存写真をスキャン',
    newSeries: '新規組写真',
    toggleInspectorAria: '右パネルを切り替え',
    listRegionAria: '写真と作品の一覧',
    searchAria: '写真と作品を検索',
    searchPlaceholder: 'タイトル・説明・コレクションを検索…',
    filtersToolbarAria: '絞り込みと表示',
    statusFilterAria: '公開状態で絞り込む',
    statusAll: 'すべての状態',
    statusPublic: '公開中',
    statusHidden: '非公開',
    aspectFilterAria: 'アスペクト比で絞り込む',
    aspectAll: 'すべての比率',
    aspectLand: '横長',
    aspectPort: '縦長',
    aspectSquare: 'スクエア',
    viewModeAria: '表示モード',
    viewGrid: 'グリッド表示',
    viewList: 'リスト表示',
    emptyTitle: '写真や作品がまだありません',
    emptyAction: '最初の写真をインポート',
    noMatchTitle: '条件に一致する写真や作品がありません',
    resetFilters: '絞り込みを解除',
    checkAction: '選択',
    uncheckAction: '選択解除',
    seriesBadgeCount: '{count} 枚',
    badgeRaw: '原版のみ',
    badgeHidden: '非公開',
    colThumb: 'サムネイル',
    colName: '名前',
    colKind: '種類',
    colCollectionRef: '所属 / 参照',
    colStatus: '状態',
    colDateDim: '日付 / サイズ',
    listKindSeries: '組写真 {count}枚',
    listKindSingle: '単写真',
    listKindRaw: '原版のみ',
    listStatusUnexhibited: '未展示',
    listStatusHidden: '非公開',
    listStatusPublished: '公開中',
    listActionEditSeries: '組写真を編集',
    listActionPreview: '拡大表示',
    listActionViewLarge: '拡大表示',
    batchAria: '一括操作',
    batchSelectedCount: '{count} 件選択中',
    batchCreateSeries: '組写真を作成',
    batchExhibitSingles: '単写真にする',
    batchAssignColAria: '選択した作品をコレクションに追加',
    batchAssignColPlaceholder: 'コレクションに追加…',
    batchPublishSelected: '公開に戻す',
    batchHideSelected: '非公開にする',
    setFocus: '焦点設定',
    focusUpdated: 'AI 焦点を設定しました',
    trashRawBtn: 'ゴミ箱へ移動',
    trashModalTitle: '原版をゴミ箱へ移動',
    trashCheckingRefs: '参照関係を確認中…',
    trashBlockedTitle: 'この原版は次の項目から参照中のため移動できません',
    trashConfirmBody: '原版は安全にゴミ箱へ移動され、設定画面からいつでも復元できます。',
    trashConfirmBtn: '移動する',
    trashDeletingBtn: '移動中…',
    trashCloseBtn: '閉じる',
    trashDoneNotice: '原版をゴミ箱へ移動しました',
    trashErrorNotice: 'ゴミ箱への移動に失敗しました',
    trashCheckError: '参照チェックに失敗しました。再試行してください。',
    trashRetryBtn: '再チェック',
    trashRefKinds: {
      'single-work': '単写真作品',
      'series-member': '組写真メンバー',
      'series-cover': '組写真カバー',
      'page-catalog': 'ページ目録',
      'page-block-binding': 'ページブロック',
      'watermark-logo': '透かしロゴ',
    },
  },
};

export function MediaHostPage(props: MediaHostPageProps): ReactElement {
  const { client, focusWorkId, onFocused } = props;
  const imageStore = useContext(ImageStoreContext);
  const { locked: readOnly } = useReadOnlyLock(
    client,
    props.readOnly === true || props.isAiTakeoverLocked === true,
  );
  const { runtimeMode } = useRuntimeContext();
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const text = pickText(MEDIA_HOST_TEXT, lang);
  const rootRef = useRef<HTMLDivElement>(null);

  const effectiveKind = normalizeActiveKind(props.activeTab);

  // 聚合状态（来自 /api/library, /api/state, 页面引用与作品元数据）
  const [libraryAssetsById, setLibraryAssetsById] = useState<
    Readonly<Record<string, AssetSummaryView>>
  >({});
  const [usageByAssetId, setUsageByAssetId] = useState<Readonly<Record<string, AssetUsageView>>>(
    {},
  );
  const [seriesCounts, setSeriesCounts] = useState<Readonly<Record<string, number>>>({});
  const [collections, setCollections] = useState<readonly CollectionSummaryView[]>([]);
  const [pageTitleListByWork, setPageTitleListByWork] = useState<
    Readonly<Record<string, readonly string[]>>
  >({});
  const [sourceLocale, setSourceLocale] = useState('zh-CN');
  const [loadedLocales, setLoadedLocales] = useState<readonly string[]>(['zh-CN']);
  const [workMetaById, setWorkMetaById] = useState<Readonly<Record<string, WorkMetaCacheEntry>>>(
    {},
  );
  const [failedWorkIds, setFailedWorkIds] = useState<Readonly<Record<string, boolean>>>({});
  const [assetDetailById, setAssetDetailById] = useState<
    Readonly<Record<string, AssetDetailPayload>>
  >({});
  const aliveRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const cullingFieldSeqRef = useRef<
    Map<string, Partial<Record<'rating' | 'pickFlag' | 'rotation' | 'focalPoint', number>>>
  >(new Map());
  const nextCullingSeqRef = useRef(0);
  const worksRef = useRef(props.works);
  useEffect(() => {
    worksRef.current = props.works;
  }, [props.works]);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const invalidateAssetDetails = useCallback((ids?: readonly string[]): void => {
    if (ids === undefined) {
      setAssetDetailById({});
      return;
    }
    if (ids.length === 0) {
      return;
    }
    setAssetDetailById((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of ids) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  // 浏览与筛选控制状态
  const [statusFilter, setStatusFilter] = useState<UnifiedStatusFilter>('all');
  const [aspectFilter, setAspectFilter] = useState<UnifiedAspectFilter>('all');
  const [minRatingFilter, setMinRatingFilter] = useState<UnifiedMinRatingFilter>(0);
  const [pickFlagFilter, setPickFlagFilter] = useState<UnifiedPickFlagFilter>('all');
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<UnifiedMediaViewMode>('grid');
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [checkedKeys, setCheckedKeys] = useState<readonly string[]>([]);
  const lastCheckedKeyRef = useRef<string | null>(null);
  const [assetCullingOverrides, setAssetCullingOverrides] = useState<
    Readonly<
      Record<
        string,
        {
          readonly rating?: AssetRatingView;
          readonly pickFlag?: AssetPickFlagView;
          readonly rotation?: AssetRotationView;
          readonly focalPoint?: AssetFocalPointView | null;
        }
      >
    >
  >({});

  // 操作与弹窗状态
  const [rescanBusy, setRescanBusy] = useState(false);
  const [focusBusy, setFocusBusy] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [notice, setNotice] = useState<NoticeBannerState | null>(null);
  const [batchMetaOpen, setBatchMetaOpen] = useState(false);
  const batchMetaDialogRef = useRef<HTMLDialogElement | null>(null);
  const trashModalRef = useRef<HTMLDivElement | null>(null);
  useRestoreOpenerFocus(batchMetaOpen);
  const [batchLocationDraft, setBatchLocationDraft] = useState('');
  const [batchCaptionDraft, setBatchCaptionDraft] = useState('');
  const [batchClearLocation, setBatchClearLocation] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    readonly entries: readonly LightboxPhotoEntry[];
    readonly index: number;
  } | null>(null);
  const [createSeriesOpen, setCreateSeriesOpen] = useState(false);
  const [seriesTitleDraft, setSeriesTitleDraft] = useState('');
  const [seriesMemberDraft, setSeriesMemberDraft] = useState<readonly string[]>([]);
  const [keepSinglesDraft, setKeepSinglesDraft] = useState(true);
  const [createSeriesBusy, setCreateSeriesBusy] = useState(false);
  const [swapPhotoTarget, setSwapPhotoTarget] = useState<{
    readonly workId: string;
    readonly currentAssetId: string | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    readonly workId: string;
    readonly mode: 'demote-single' | 'dissolve-series';
    readonly workTitle: string;
  } | null>(null);
  const [deleteBlockedPaths, setDeleteBlockedPaths] = useState<readonly string[]>([]);
  const safetyClient = useMemo(() => createSafetyClient(), []);
  const [trashTarget, setTrashTarget] = useState<{
    readonly assetId: string;
    readonly title: string;
    readonly loading: boolean;
    readonly deleting: boolean;
    readonly refsLoaded: boolean;
    readonly references: readonly AssetReferenceView[];
    readonly checkError: string | null;
    readonly error: string | null;
  } | null>(null);

  useDialogFocus(trashModalRef, trashTarget !== null);

  useEffect(() => {
    if (!batchMetaOpen) {
      return;
    }
    const dialog = batchMetaDialogRef.current;
    if (dialog === null) {
      return;
    }
    if (!dialog.open && typeof dialog.showModal === 'function') {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
    }
  }, [batchMetaOpen]);

  useEffect(() => {
    if (trashTarget === null || typeof window === 'undefined') {
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape' && !trashTarget.deleting) {
        event.preventDefault();
        setTrashTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [trashTarget]);

  const canRevealInFolder =
    runtimeMode === 'desktop' &&
    typeof window !== 'undefined' &&
    window.psbDesktop?.revealInFolder !== undefined;

  const refreshData = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const [libRes, stateRes] = await Promise.all([client.library(), client.state()]);
    if (!aliveRef.current || seq !== refreshSeqRef.current) {
      return;
    }
    if (libRes.ok) {
      const nextAssets: Record<string, AssetSummaryView> = {};
      const nextUsage: Record<string, AssetUsageView> = {};
      for (const item of libRes.value.assets) {
        nextAssets[item.id] = item;
        nextUsage[item.id] = item.usage;
      }
      const nextSeries: Record<string, number> = {};
      for (const s of libRes.value.series) {
        nextSeries[s.id] = s.memberCount;
      }
      setLibraryAssetsById(nextAssets);
      setUsageByAssetId(nextUsage);
      setSeriesCounts(nextSeries);
    }

    let nextCols: readonly CollectionSummaryView[] = [];
    let nextPages: readonly PageSummaryView[] = [];
    let nextWorks: readonly WorkSummaryView[] = worksRef.current;
    if (stateRes.ok) {
      nextCols = stateRes.value.collections ?? [];
      nextPages = stateRes.value.pages ?? [];
      nextWorks = stateRes.value.works ?? worksRef.current;
      setCollections(nextCols);
      const nextSource = stateRes.value.project.site.sourceLocale;
      setSourceLocale(nextSource);
      setLoadedLocales(stateRes.value.project.site.locales ?? [nextSource]);
    }

    const pageTask =
      typeof client.getPageContent === 'function' && nextPages.length > 0
        ? Promise.all(nextPages.map((p) => client.getPageContent(p.id))).then((pageContents) => {
            if (!aliveRef.current || seq !== refreshSeqRef.current) {
              return;
            }
            const colMap = new Map<string, readonly string[]>(
              nextCols.map((c) => [c.id, c.workIds]),
            );
            const titleMap: Record<string, string[]> = {};
            pageContents.forEach((res, idx) => {
              const page = nextPages[idx];
              if (!res.ok || page === undefined) {
                return;
              }
              for (const workId of collectPageReferencedWorks(res.value.frontmatter, colMap)) {
                const list = titleMap[workId] ?? [];
                if (!list.includes(page.title)) {
                  list.push(page.title);
                }
                titleMap[workId] = list;
              }
            });
            setPageTitleListByWork(titleMap);
          })
        : Promise.resolve();

    const workTask =
      typeof client.getWorkContent === 'function' && nextWorks.length > 0
        ? Promise.all(nextWorks.map((w) => client.getWorkContent(w.id))).then((workContents) => {
            if (!aliveRef.current || seq !== refreshSeqRef.current) {
              return;
            }
            const metaMap: Record<string, WorkMetaCacheEntry> = {};
            workContents.forEach((res, idx) => {
              const work = nextWorks[idx];
              if (!res.ok || work === undefined) {
                return;
              }
              metaMap[work.id] = parseWorkContentToMeta(
                work.id,
                res.value.frontmatter,
                res.value.body,
              );
            });
            setWorkMetaById((prev) => ({ ...prev, ...metaMap }));
          })
        : Promise.resolve();

    await Promise.all([pageTask, workTask]);
  }, [client]);

  const handleOpenRawTrash = async (assetId: string, title: string): Promise<void> => {
    if (readOnly) {
      return;
    }
    setTrashTarget({
      assetId,
      title,
      loading: true,
      deleting: false,
      refsLoaded: false,
      references: [],
      checkError: null,
      error: null,
    });
    const refsRes = await safetyClient.getAssetReferences(assetId);
    if (!refsRes.ok) {
      setTrashTarget((prev) =>
        prev === null || prev.assetId !== assetId
          ? prev
          : { ...prev, loading: false, refsLoaded: false, checkError: text.trashCheckError },
      );
      return;
    }
    setTrashTarget((prev) =>
      prev === null || prev.assetId !== assetId
        ? prev
        : {
            ...prev,
            loading: false,
            refsLoaded: true,
            checkError: null,
            references: refsRes.value.references,
          },
    );
  };

  const handleConfirmRawTrash = async (): Promise<void> => {
    if (
      trashTarget === null ||
      trashTarget.loading ||
      trashTarget.deleting ||
      !trashTarget.refsLoaded ||
      trashTarget.checkError !== null ||
      readOnly
    ) {
      return;
    }
    const targetId = trashTarget.assetId;
    setTrashTarget((prev) => (prev === null ? null : { ...prev, deleting: true, error: null }));
    const result = await safetyClient.deleteAssetToTrash(targetId);
    if (!result.ok) {
      if (Array.isArray(result.references) && result.references.length > 0) {
        setTrashTarget((prev) =>
          prev === null
            ? null
            : { ...prev, deleting: false, references: result.references ?? [], error: null },
        );
        return;
      }
      setTrashTarget((prev) =>
        prev === null ? null : { ...prev, deleting: false, error: text.trashErrorNotice },
      );
      return;
    }
    setTrashTarget(null);
    setSelectedKey(null);
    setNotice({ tone: 'ok', text: text.trashDoneNotice });
    void props.onImported();
    await refreshData();
  };

  useEffect(() => {
    let alive = true;
    void Promise.resolve()
      .then(() => (alive ? refreshData().catch(() => undefined) : undefined))
      .catch(() => undefined);
    const onStateChanged = (): void => {
      if (alive) {
        void refreshData().catch(() => undefined);
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('psb:state-changed', onStateChanged);
    }
    return () => {
      alive = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('psb:state-changed', onStateChanged);
      }
    };
  }, [refreshData]);

  // 外部聚焦定位（如从总览点击某件作品或空态跳转）
  useEffect(() => {
    if (focusWorkId === undefined || focusWorkId === null) {
      return;
    }
    let alive = true;
    if (focusWorkId.length > 0) {
      queueMicrotask(() => {
        if (!alive) {
          return;
        }
        setSelectedKey(`work:${focusWorkId}`);
        onFocused?.();
      });
      return () => {
        alive = false;
      };
    }
    const actionBtn = rootRef.current?.querySelector<HTMLElement>(
      '[data-psb="empty-state-action"]',
    );
    if (actionBtn != null) {
      actionBtn.focus();
      onFocused?.();
    }
    return () => {
      alive = false;
    };
  }, [focusWorkId, onFocused]);

  const effectiveAssets = useMemo(
    () =>
      props.assets.map((asset) => {
        const base = libraryAssetsById[asset.id] ?? asset;
        const override = assetCullingOverrides[asset.id];
        if (override === undefined) {
          return base;
        }
        const nextRotation = override.rotation ?? base.rotation;
        const rawWidth =
          base.rawWidth ??
          (base.rotation === 90 || base.rotation === 270 ? base.height : base.width);
        const rawHeight =
          base.rawHeight ??
          (base.rotation === 90 || base.rotation === 270 ? base.width : base.height);
        const dims =
          override.rotation !== undefined
            ? resolveEffectiveAssetDimensions({
                width: base.width,
                height: base.height,
                rawWidth,
                rawHeight,
                ...(nextRotation === undefined ? {} : { rotation: nextRotation }),
              })
            : { width: base.width, height: base.height };
        const { focalPoint: overrideFocal, ...restOverride } = override;
        const merged: AssetSummaryView = {
          ...base,
          ...restOverride,
          width: dims.width,
          height: dims.height,
        };
        if (overrideFocal === null) {
          const { focalPoint: _dropped, ...withoutFocal } = merged;
          return withoutFocal;
        }
        if (overrideFocal !== undefined) {
          return { ...merged, focalPoint: overrideFocal };
        }
        return merged;
      }),
    [assetCullingOverrides, libraryAssetsById, props.assets],
  );

  const assetById = useMemo(() => {
    const map = new Map<string, AssetSummaryView>();
    for (const asset of effectiveAssets) {
      map.set(asset.id, asset);
    }
    return map;
  }, [effectiveAssets]);

  const collectionsByWork = useMemo(() => {
    const map = new Map<string, CollectionSummaryView[]>();
    for (const col of collections) {
      for (const workId of col.workIds) {
        const list = map.get(workId) ?? [];
        list.push(col);
        map.set(workId, list);
      }
    }
    return map;
  }, [collections]);

  const pageRefCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [wid, titles] of Object.entries(pageTitleListByWork)) {
      map[wid] = titles.length;
    }
    return map;
  }, [pageTitleListByWork]);

  const allItems = useMemo(
    () =>
      buildUnifiedMediaItems({
        works: props.works,
        assets: effectiveAssets,
        assetById,
        usageByAssetId,
        collectionsByWork,
        seriesCounts,
        pageRefCounts,
        workMetaById,
        sourceLocale,
        lang,
      }),
    [
      assetById,
      collectionsByWork,
      effectiveAssets,
      lang,
      pageRefCounts,
      props.works,
      seriesCounts,
      sourceLocale,
      usageByAssetId,
      workMetaById,
    ],
  );

  const singleCount = useMemo(
    () => allItems.filter((item) => item.itemType === 'single').length,
    [allItems],
  );
  const seriesCount = useMemo(
    () => allItems.filter((item) => item.itemType === 'series').length,
    [allItems],
  );
  const rawCount = useMemo(
    () => allItems.filter((item) => item.itemType === 'raw').length,
    [allItems],
  );

  const visibleItems = useMemo(
    () =>
      filterUnifiedMediaItems(allItems, {
        kind: effectiveKind,
        status: statusFilter,
        aspect: aspectFilter,
        query,
        minRating: minRatingFilter,
        pickFlag: pickFlagFilter,
      }),
    [allItems, aspectFilter, effectiveKind, minRatingFilter, pickFlagFilter, query, statusFilter],
  );

  const activeItem: UnifiedMediaItem | null = useMemo(() => {
    if (visibleItems.length === 0) {
      return null;
    }
    if (selectedKey !== null) {
      const matched = visibleItems.find((item) => item.key === selectedKey);
      if (matched !== undefined) {
        return matched;
      }
    }
    return visibleItems[0] ?? null;
  }, [selectedKey, visibleItems]);

  // 选中项未加载明细时，按需补齐 Work / Asset 详情
  useEffect(() => {
    if (activeItem === null) {
      return;
    }
    let alive = true;
    if (
      activeItem.work !== null &&
      workMetaById[activeItem.work.id] === undefined &&
      failedWorkIds[activeItem.work.id] !== true
    ) {
      const wid = activeItem.work.id;
      void client.getWorkContent(wid).then((res) => {
        if (!alive) {
          return;
        }
        if (res.ok) {
          setWorkMetaById((prev) => ({
            ...prev,
            [wid]: parseWorkContentToMeta(wid, res.value.frontmatter, res.value.body),
          }));
        } else {
          setFailedWorkIds((prev) => ({ ...prev, [wid]: true }));
        }
      });
    } else if (
      activeItem.itemType === 'raw' &&
      activeItem.asset !== null &&
      assetDetailById[activeItem.asset.id] === undefined
    ) {
      const aid = activeItem.asset.id;
      void client.assetDetail(aid).then((res) => {
        if (!alive || !res.ok) {
          return;
        }
        setAssetDetailById((prev) => ({ ...prev, [aid]: res.value }));
      });
    }
    return () => {
      alive = false;
    };
  }, [activeItem, assetDetailById, client, failedWorkIds, workMetaById]);

  const itemByKey = useMemo(() => {
    const map = new Map<string, UnifiedMediaItem>();
    for (const item of allItems) {
      map.set(item.key, item);
    }
    return map;
  }, [allItems]);

  const validCheckedKeys = useMemo(
    () => checkedKeys.filter((k) => itemByKey.has(k)),
    [checkedKeys, itemByKey],
  );
  const checkedItems = useMemo(
    () =>
      validCheckedKeys
        .map((k) => itemByKey.get(k))
        .filter((it): it is UnifiedMediaItem => it !== undefined),
    [itemByKey, validCheckedKeys],
  );
  const checkedRawItems = useMemo(
    () => checkedItems.filter((it) => it.itemType === 'raw'),
    [checkedItems],
  );
  const checkedWorkItems = useMemo(
    () => checkedItems.filter((it) => it.work !== null),
    [checkedItems],
  );
  const checkedAllWithdrawn =
    checkedWorkItems.length > 0 && checkedWorkItems.every((it) => it.withdrawn);
  const checkedPhotoIdsForSeries = useMemo(() => {
    const ids: string[] = [];
    for (const it of checkedItems) {
      if (it.itemType === 'series' && it.work !== null) {
        const meta = workMetaById[it.work.id];
        const members =
          meta !== undefined && meta.members.length > 0
            ? meta.members
            : it.coverAssetId !== null
              ? [it.coverAssetId]
              : [];
        for (const mid of members) {
          if (!ids.includes(mid)) {
            ids.push(mid);
          }
        }
      } else if (it.coverAssetId !== null && !ids.includes(it.coverAssetId)) {
        ids.push(it.coverAssetId);
      }
    }
    return ids;
  }, [checkedItems, workMetaById]);

  const toggleCheckedKey = (key: string, shiftKey = false): void => {
    if (shiftKey && lastCheckedKeyRef.current !== null) {
      const startIdx = visibleItems.findIndex((it) => it.key === lastCheckedKeyRef.current);
      const endIdx = visibleItems.findIndex((it) => it.key === key);
      if (startIdx >= 0 && endIdx >= 0) {
        const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        const rangeKeys = visibleItems.slice(from, to + 1).map((it) => it.key);
        setCheckedKeys((prev) => {
          const next = new Set(prev);
          for (const rk of rangeKeys) {
            next.add(rk);
          }
          return [...next];
        });
        lastCheckedKeyRef.current = key;
        return;
      }
    }
    lastCheckedKeyRef.current = key;
    setCheckedKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const handleSelectAllFiltered = (): void => {
    const visibleKeys = visibleItems.map((it) => it.key);
    setCheckedKeys(visibleKeys);
    lastCheckedKeyRef.current = visibleKeys[visibleKeys.length - 1] ?? null;
  };

  const handleInvertSelection = (): void => {
    const current = new Set(validCheckedKeys);
    const next = visibleItems.filter((it) => !current.has(it.key)).map((it) => it.key);
    setCheckedKeys(next);
    lastCheckedKeyRef.current = next[next.length - 1] ?? null;
  };

  const handleSaveAssetPatch = async (assetId: string, patch: SaveAssetPatch): Promise<boolean> => {
    if (readOnly) {
      return false;
    }
    const rotationOverride: AssetRotationView | undefined =
      patch.rotation === null
        ? 0
        : patch.rotation === 0 ||
            patch.rotation === 90 ||
            patch.rotation === 180 ||
            patch.rotation === 270
          ? patch.rotation
          : undefined;
    const reqFields: Partial<Record<'rating' | 'pickFlag' | 'rotation' | 'focalPoint', number>> =
      {};
    const seqMap = cullingFieldSeqRef.current.get(assetId) ?? {};
    const recordField = (field: 'rating' | 'pickFlag' | 'rotation' | 'focalPoint'): void => {
      const nextSeq = ++nextCullingSeqRef.current;
      reqFields[field] = nextSeq;
      seqMap[field] = nextSeq;
    };
    if (patch.rating !== undefined && patch.rating !== null) recordField('rating');
    if (patch.pickFlag !== undefined && patch.pickFlag !== null) recordField('pickFlag');
    if (rotationOverride !== undefined) recordField('rotation');
    if ('focalPoint' in patch) recordField('focalPoint');
    cullingFieldSeqRef.current.set(assetId, seqMap);

    const clearMatchingOverrides = (): void => {
      const currentMap = cullingFieldSeqRef.current.get(assetId);
      const keysToClear: Array<'rating' | 'pickFlag' | 'rotation' | 'focalPoint'> = [];
      for (const [k, s] of Object.entries(reqFields) as Array<
        ['rating' | 'pickFlag' | 'rotation' | 'focalPoint', number]
      >) {
        if (currentMap?.[k] === s) {
          delete currentMap[k];
          keysToClear.push(k);
        }
      }
      if (currentMap !== undefined && Object.keys(currentMap).length === 0) {
        cullingFieldSeqRef.current.delete(assetId);
      }
      if (keysToClear.length === 0) {
        return;
      }
      setAssetCullingOverrides((prev) => {
        const existing = prev[assetId];
        if (existing === undefined) {
          return prev;
        }
        const nextEntry = { ...existing };
        for (const k of keysToClear) {
          delete nextEntry[k];
        }
        const next = { ...prev };
        if (Object.keys(nextEntry).length === 0) {
          delete next[assetId];
        } else {
          next[assetId] = nextEntry;
        }
        return next;
      });
    };

    setAssetCullingOverrides((prev) => ({
      ...prev,
      [assetId]: {
        ...(prev[assetId] ?? {}),
        ...(patch.rating === undefined || patch.rating === null ? {} : { rating: patch.rating }),
        ...(patch.pickFlag === undefined || patch.pickFlag === null
          ? {}
          : { pickFlag: patch.pickFlag }),
        ...(rotationOverride === undefined ? {} : { rotation: rotationOverride }),
        ...('focalPoint' in patch ? { focalPoint: patch.focalPoint ?? null } : {}),
      },
    }));

    const res = await client.saveAsset(assetId, patch);
    if (!res.ok) {
      clearMatchingOverrides();
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return false;
    }

    if ('rotation' in patch) {
      imageStore?.invalidateAsset?.(assetId);
    }
    invalidateAssetDetails([assetId]);
    await refreshData();
    clearMatchingOverrides();
    void props.onImported();
    return true;
  };

  const handleUpdateAssetCulling = (assetId: string, patch: CullingPatch): void => {
    void handleSaveAssetPatch(assetId, patch);
  };

  const handleOpenLightbox = (entries: readonly AssetSummaryView[], startIndex: number): void => {
    if (entries.length === 0) {
      return;
    }
    setLightboxState({
      entries: entries.map((asset) => ({ asset })),
      index: Math.max(0, Math.min(startIndex, entries.length - 1)),
    });
  };

  const handleRevealAsset = (relativePath: string): void => {
    if (!canRevealInFolder) {
      return;
    }
    void window.psbDesktop?.revealInFolder(relativePath).catch(() => undefined);
  };

  const handleRescanExif = (): void => {
    if (readOnly || rescanBusy || effectiveAssets.length === 0) {
      return;
    }
    setRescanBusy(true);
    setNotice(null);
    void client.rescanAssetsExif().then(async (res) => {
      setRescanBusy(false);
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return;
      }
      setNotice({
        tone: 'ok',
        text: interpolate(messages.library.rescanExifDone, {
          scanned: res.value.scanned,
          updated: res.value.updated,
          skipped: res.value.skipped,
          failed: res.value.failed,
        }),
      });
      invalidateAssetDetails();
      await refreshData();
      void props.onImported();
    });
  };

  const handleCreateSingle = async (assetId: string): Promise<void> => {
    if (readOnly || busyAction) {
      return;
    }
    setBusyAction(true);
    setNotice(null);
    const res = await client.createWork({ kind: 'single', assetId });
    setBusyAction(false);
    if (!res.ok) {
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return;
    }
    if (effectiveKind === 'raw') {
      props.onTabChange('all');
    }
    setSelectedKey(`work:${res.value.id}`);
    setNotice({
      tone: 'ok',
      text: text.createdSingleNotice,
    });
    await refreshData();
    void props.onImported();
  };

  const handleSaveAssetMeta = async (
    assetId: string,
    locationText: string,
    captionText: string,
  ): Promise<boolean> => {
    if (readOnly) {
      return false;
    }
    const current = assetById.get(assetId);
    const nextText = readLocalizedMap(current?.text);
    const nextLocation = readLocalizedMap(current?.locationName);
    if (captionText.trim().length > 0) {
      nextText[sourceLocale] = captionText.trim();
    } else {
      delete nextText[sourceLocale];
    }
    if (locationText.trim().length > 0) {
      nextLocation[sourceLocale] = locationText.trim();
    } else {
      delete nextLocation[sourceLocale];
    }
    const res = await client.saveAsset(assetId, {
      text: nextText,
      locationName: nextLocation,
    });
    if (!res.ok) {
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return false;
    }
    invalidateAssetDetails([assetId]);
    await refreshData();
    void props.onImported();
    return true;
  };

  const handleSaveWorkMeta = async (
    workId: string,
    patch: Readonly<Record<string, unknown>>,
  ): Promise<boolean> => {
    if (readOnly) {
      return false;
    }
    const res = await client.saveWork(workId, patch);
    if (!res.ok) {
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return false;
    }
    const detail = await client.getWorkContent(workId);
    if (detail.ok) {
      setWorkMetaById((prev) => ({
        ...prev,
        [workId]: parseWorkContentToMeta(workId, detail.value.frontmatter, detail.value.body),
      }));
    }
    await refreshData();
    void props.onImported();
    return true;
  };

  const handleToggleWorkCollection = async (
    workId: string,
    collectionId: string,
    member: boolean,
  ): Promise<void> => {
    if (readOnly) {
      return;
    }
    const col = collections.find((c) => c.id === collectionId);
    if (col === undefined) {
      return;
    }
    const nextIds = member
      ? col.workIds.includes(workId)
        ? col.workIds
        : [...col.workIds, workId]
      : col.workIds.filter((id) => id !== workId);
    const res = await client.saveCollection(collectionId, { workIds: nextIds });
    if (!res.ok) {
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return;
    }
    await refreshData();
    void props.onImported();
  };

  const openCreateSeriesModal = (initialIds?: readonly string[]): void => {
    if (readOnly || effectiveAssets.length === 0) {
      return;
    }
    setSeriesTitleDraft('');
    setKeepSinglesDraft(true);
    setSeriesMemberDraft(initialIds !== undefined ? [...initialIds] : []);
    setCreateSeriesOpen(true);
  };

  const singleWorkIdsInSeriesDraft = useMemo(() => {
    const ids: string[] = [];
    for (const assetId of seriesMemberDraft) {
      const singleId = usageByAssetId[assetId]?.singleWorkId ?? null;
      if (singleId !== null && !ids.includes(singleId)) {
        ids.push(singleId);
      }
    }
    return ids;
  }, [seriesMemberDraft, usageByAssetId]);

  const handleSubmitCreateSeries = async (): Promise<void> => {
    if (readOnly || createSeriesBusy || seriesMemberDraft.length === 0) {
      return;
    }
    setCreateSeriesBusy(true);
    setNotice(null);
    const created = await client.createWork({
      kind: 'series',
      members: seriesMemberDraft,
      coverAssetId: seriesMemberDraft[0] ?? null,
    });
    if (!created.ok) {
      setCreateSeriesBusy(false);
      setNotice({ tone: 'error', text: explainStudioFailure(created) });
      return;
    }
    const newSeriesId = created.value.id;
    const title = seriesTitleDraft.trim();
    if (title.length > 0) {
      const titleRes = await client.saveWork(newSeriesId, { title });
      if (!titleRes.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(titleRes) });
      }
    }

    let blocked = 0;
    if (!keepSinglesDraft && singleWorkIdsInSeriesDraft.length > 0) {
      const removableIds = singleWorkIdsInSeriesDraft.filter(
        (singleId) => (pageTitleListByWork[singleId]?.length ?? 0) === 0,
      );
      blocked += singleWorkIdsInSeriesDraft.length - removableIds.length;
      const replaced = new Set(removableIds);
      if (replaced.size > 0) {
        for (const col of collections) {
          if (!col.workIds.some((id) => replaced.has(id))) {
            continue;
          }
          const nextIds: string[] = [];
          const seen = new Set<string>();
          for (const id of col.workIds) {
            const next = replaced.has(id) ? newSeriesId : id;
            if (!seen.has(next)) {
              seen.add(next);
              nextIds.push(next);
            }
          }
          const colRes = await client.saveCollection(col.id, { workIds: nextIds });
          if (!colRes.ok) {
            setNotice({ tone: 'error', text: explainStudioFailure(colRes) });
          }
        }
        for (const singleId of removableIds) {
          const delRes = await client.deleteWork(singleId);
          if (!delRes.ok) {
            blocked += 1;
          }
        }
      }
    }

    setCreateSeriesBusy(false);
    setCreateSeriesOpen(false);
    setCheckedKeys([]);
    setSelectedKey(`work:${newSeriesId}`);
    await refreshData();
    await props.onImported();
    if (blocked > 0) {
      setNotice({
        tone: 'error',
        text: copy.media.createSeriesPartialRemoveWarn.replace('{count}', String(blocked)),
      });
    } else {
      props.onOpenWork(newSeriesId);
    }
  };

  const handleConfirmDeleteWork = async (): Promise<void> => {
    if (readOnly || deleteTarget === null || busyAction) {
      return;
    }
    setBusyAction(true);
    const res = await client.deleteWork(deleteTarget.workId);
    setBusyAction(false);
    if (!res.ok) {
      if (res.errorKind === 'precondition' && res.paths !== undefined && res.paths.length > 0) {
        setDeleteBlockedPaths(res.paths);
        return;
      }
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      setDeleteTarget(null);
      setDeleteBlockedPaths([]);
      return;
    }
    const deletedMeta = workMetaById[deleteTarget.workId];
    const fallbackAssetKey =
      deleteTarget.mode === 'demote-single' && deletedMeta?.assetId
        ? `asset:${deletedMeta.assetId}`
        : null;
    setDeleteTarget(null);
    setDeleteBlockedPaths([]);
    setSelectedKey(fallbackAssetKey);
    setNotice({
      tone: 'ok',
      text:
        deleteTarget.mode === 'demote-single'
          ? text.demotedSingleNotice
          : text.dissolvedSeriesNotice,
    });
    await refreshData();
    void props.onImported();
  };

  // 批量操作栏逻辑
  const handleBatchAssetsPatch = async (patch: {
    readonly rating?: AssetRatingView;
    readonly pickFlag?: AssetPickFlagView;
    readonly locationName?: Readonly<Record<string, string>>;
    readonly text?: Readonly<Record<string, string>>;
  }): Promise<boolean> => {
    if (readOnly || checkedPhotoIdsForSeries.length === 0 || busyAction) {
      return false;
    }
    setBusyAction(true);
    setNotice(null);
    const res = await client.batchUpdateAssets({
      ids: checkedPhotoIdsForSeries,
      ...patch,
    });
    setBusyAction(false);
    if (!res.ok) {
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return false;
    }
    setNotice({
      tone: 'ok',
      text: messages.culling.batchDoneSummary.replace(
        '{count}',
        String(res.value.updatedIds.length),
      ),
    });
    invalidateAssetDetails(
      res.value.updatedIds.length > 0 ? res.value.updatedIds : checkedPhotoIdsForSeries,
    );
    await refreshData();
    void props.onImported();
    return true;
  };

  const handleSubmitBatchMeta = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const locPatch: Record<string, string> | undefined = batchClearLocation
      ? { [sourceLocale]: '' }
      : batchLocationDraft.trim().length > 0
        ? { [sourceLocale]: batchLocationDraft.trim() }
        : undefined;
    const textPatch: Record<string, string> | undefined =
      batchCaptionDraft.trim().length > 0
        ? { [sourceLocale]: batchCaptionDraft.trim() }
        : undefined;
    if (locPatch === undefined && textPatch === undefined) {
      setBatchMetaOpen(false);
      return;
    }
    const ok = await handleBatchAssetsPatch({
      ...(locPatch === undefined ? {} : { locationName: locPatch }),
      ...(textPatch === undefined ? {} : { text: textPatch }),
    });
    if (ok) {
      setBatchMetaOpen(false);
      setBatchLocationDraft('');
      setBatchCaptionDraft('');
      setBatchClearLocation(false);
    }
  };

  const handleBatchSingles = async (): Promise<void> => {
    const assetIds = checkedRawItems
      .map((it) => it.asset?.id)
      .filter((id): id is string => id !== undefined);
    if (readOnly || assetIds.length === 0 || busyAction) {
      return;
    }
    setBusyAction(true);
    const res = await client.batchCreateWorks({ mode: 'single', assetIds });
    setBusyAction(false);
    if (!res.ok) {
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return;
    }
    setCheckedKeys([]);
    setNotice({
      tone: 'ok',
      text: messages.culling.batchWorksSummary
        .replace('{created}', String(res.value.createdIds.length))
        .replace('{skipped}', String(res.value.skippedAssetIds.length)),
    });
    await refreshData();
    void props.onImported();
  };

  const handleBatchRemoveCollection = async (collectionId: string): Promise<void> => {
    if (readOnly || collectionId.length === 0 || checkedWorkItems.length === 0 || busyAction) {
      return;
    }
    setBusyAction(true);
    const workIds = checkedWorkItems
      .map((it) => it.work?.id)
      .filter((id): id is string => id !== undefined);
    const res = await client.removeFromCollection({ collectionId, workIds });
    setBusyAction(false);
    if (!res.ok) {
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return;
    }
    setCheckedKeys([]);
    setNotice({
      tone: 'ok',
      text: messages.culling.batchRemovedSummary.replace(
        '{count}',
        String(res.value.removedIds.length),
      ),
    });
    await refreshData();
    void props.onImported();
  };

  const handleBatchAssignCollection = async (collectionId: string): Promise<void> => {
    if (readOnly || collectionId.length === 0 || checkedWorkItems.length === 0 || busyAction) {
      return;
    }
    setBusyAction(true);
    const workIds = checkedWorkItems
      .map((it) => it.work?.id)
      .filter((id): id is string => id !== undefined);
    const res = await client.assignTopic({ collectionId, mode: 'works', ids: workIds });
    setBusyAction(false);
    if (!res.ok) {
      setNotice({ tone: 'error', text: explainStudioFailure(res) });
      return;
    }
    setCheckedKeys([]);
    setNotice({ tone: 'ok', text: copy.common.saved });
    await refreshData();
    void props.onImported();
  };

  const handleBatchToggleWithdrawn = async (): Promise<void> => {
    if (readOnly || checkedWorkItems.length === 0 || busyAction) {
      return;
    }
    const nextWithdrawn = !checkedAllWithdrawn;
    setBusyAction(true);
    let succeededCount = 0;
    const failedKeys: string[] = [];
    let firstFailure: Parameters<typeof explainStudioFailure>[0] | null = null;
    for (const it of checkedWorkItems) {
      if (it.work === null) {
        continue;
      }
      try {
        const res = await client.saveWork(it.work.id, { withdrawn: nextWithdrawn });
        if (res.ok) {
          succeededCount += 1;
        } else {
          failedKeys.push(it.key);
          if (firstFailure === null) {
            firstFailure = res;
          }
        }
      } catch {
        failedKeys.push(it.key);
        if (firstFailure === null) {
          firstFailure = { ok: false, errorKind: 'env' };
        }
      }
    }
    setBusyAction(false);
    setCheckedKeys(failedKeys);
    if (firstFailure !== null) {
      setNotice({ tone: 'error', text: explainStudioFailure(firstFailure) });
    }
    if (succeededCount > 0) {
      await refreshData();
      void props.onImported();
    }
  };

  const resetFilters = (): void => {
    props.onTabChange('all');
    setStatusFilter('all');
    setAspectFilter('all');
    setMinRatingFilter(0);
    setPickFlagFilter('all');
    setQuery('');
  };

  const hasVisibleFilters =
    effectiveKind !== 'all' ||
    statusFilter !== 'all' ||
    aspectFilter !== 'all' ||
    minRatingFilter !== 0 ||
    pickFlagFilter !== 'all' ||
    query.trim().length > 0;

  const kindTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: effectiveKind,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${lang}:${allItems.length}:${singleCount}:${seriesCount}:${rawCount}`,
  });

  const viewModeFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: viewMode,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: lang,
  });

  return (
    <div
      className="media-browse-pane"
      data-media-kind={effectiveKind}
      data-psb="media-page"
      id="view-media"
      ref={rootRef}
    >
      {/* 第一行：统一 4 分类分段栏 + 右侧工具钮 */}
      <div className="media-top-bar">
        <div
          {...kindTabsFluid.railProps}
          aria-label={text.filterByKindAria}
          className="media-seg-tabs"
          data-psb="media-host-tabs"
          role="tablist"
        >
          {kindTabsFluid.indicator}
          {(
            [
              { id: 'all', label: text.tabAll, count: allItems.length },
              { id: 'single', label: text.tabSingle, count: singleCount },
              { id: 'series', label: text.tabSeries, count: seriesCount },
              { id: 'raw', label: text.tabRaw, count: rawCount },
            ] as const
          ).map((tab) => (
            <button
              aria-selected={effectiveKind === tab.id}
              className="media-seg-btn"
              data-media-kind={tab.id}
              data-psb={`media-tab-${tab.id}`}
              key={tab.id}
              onClick={() => props.onTabChange(tab.id)}
              role="tab"
              type="button"
            >
              <span>{tab.label}</span>
              <span className="media-seg-cnt num">{tab.count}</span>
            </button>
          ))}
        </div>

        <div className="tb-cluster">
          <button
            className="btn btn-with-icon"
            data-psb="library-rescan-exif"
            disabled={readOnly || rescanBusy || effectiveAssets.length === 0}
            onClick={handleRescanExif}
            title={text.rescanExifTitle}
            type="button"
          >
            <ApertureIcon size={16} />
            <span>{rescanBusy ? copy.media.rescanning : copy.media.rescanExif}</span>
          </button>

          <button
            className="btn btn-with-icon"
            data-psb="set-ai-focus"
            disabled={readOnly || activeItem === null || focusBusy}
            onClick={() => {
              if (readOnly || activeItem === null || focusBusy) {
                return;
              }
              setFocusBusy(true);
              const payload =
                activeItem.work !== null
                  ? {
                      targetKind: 'work' as const,
                      workId: activeItem.work.id,
                      ...(activeItem.asset === null ? {} : { assetId: activeItem.asset.id }),
                      label: activeItem.title,
                    }
                  : activeItem.asset !== null
                    ? {
                        targetKind: 'asset' as const,
                        assetId: activeItem.asset.id,
                        label: activeItem.title,
                      }
                    : null;
              if (payload === null) {
                setFocusBusy(false);
                return;
              }
              void setCollabFocus(payload)
                .then((res) => {
                  if (res.ok) {
                    setNotice({ tone: 'ok', text: text.focusUpdated });
                  } else {
                    setNotice({ tone: 'error', text: explainStudioFailure(res) });
                  }
                })
                .finally(() => {
                  setFocusBusy(false);
                });
            }}
            type="button"
          >
            <FocusTargetIcon size={14} />
            <span>{text.setFocus}</span>
          </button>

          <button
            className="btn btn-with-icon"
            data-psb="new-series-btn"
            disabled={readOnly || effectiveAssets.length === 0}
            onClick={() => openCreateSeriesModal(checkedPhotoIdsForSeries)}
            type="button"
          >
            <SeriesIcon size={16} />
            <span>{text.newSeries}</span>
          </button>

          <a
            className="btn btn-primary btn-with-icon"
            data-psb="media-import-link"
            href={routeToHash('import')}
          >
            <ImportIcon size={16} />
            <span>{copy.media.importAction}</span>
          </a>

          <button
            aria-label={text.toggleInspectorAria}
            aria-pressed={inspectorCollapsed}
            className="pane-fold-btn"
            data-psb="media-fold-inspector"
            onClick={() => setInspectorCollapsed((prev) => !prev)}
            title={text.toggleInspectorAria}
            type="button"
          >
            <PanelRightIcon size={16} />
          </button>
        </div>
      </div>

      {readOnly ? (
        <div className="media-readonly-banner" data-psb="media-readonly-banner" role="status">
          <span>{copy.common.readonlyBanner}</span>
        </div>
      ) : null}

      {notice !== null ? (
        <div
          className="media-notice-banner"
          data-tone={notice.tone}
          role={notice.tone === 'error' ? 'alert' : 'status'}
        >
          <span>{notice.text}</span>
          <button
            aria-label={copy.common.close}
            className="icon-btn icon-btn-sm"
            onClick={() => setNotice(null)}
            type="button"
          >
            <CloseIcon size={14} />
          </button>
        </div>
      ) : null}

      {/* 主体：左 筛选栏 + 网格/列表区，右 常驻快速编辑与属性栏 */}
      <div className="media-workspace" data-right-collapsed={String(inspectorCollapsed)}>
        <section aria-label={text.listRegionAria} className="media-stage-col">
          {/* 第二行：搜索 + 状态/画幅双下拉 + 网格/列表视图切换 */}
          <div className="media-filter-bar">
            <input
              aria-label={text.searchAria}
              className="field-input media-search-input"
              data-psb="media-search"
              onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
              placeholder={text.searchPlaceholder}
              type="search"
              value={query}
            />

            <div aria-label={text.filtersToolbarAria} className="tb-cluster" role="toolbar">
              <select
                aria-label={text.statusFilterAria}
                className="field-select media-filter-select"
                data-psb="media-filter-status"
                disabled={effectiveKind === 'raw'}
                onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                  setStatusFilter(event.target.value as UnifiedStatusFilter)
                }
                value={statusFilter}
              >
                <option value="all">{text.statusAll}</option>
                <option value="public">{text.statusPublic}</option>
                <option value="withdrawn">{text.statusHidden}</option>
              </select>

              <select
                aria-label={text.aspectFilterAria}
                className="field-select media-filter-select"
                data-psb="media-filter-aspect"
                onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                  setAspectFilter(event.target.value as UnifiedAspectFilter)
                }
                value={aspectFilter}
              >
                <option value="all">{text.aspectAll}</option>
                <option value="land">{text.aspectLand}</option>
                <option value="port">{text.aspectPort}</option>
                <option value="square">{text.aspectSquare}</option>
              </select>

              <select
                aria-label={messages.culling.ratingLabel}
                className="field-select media-filter-select"
                data-psb="media-filter-rating"
                onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                  setMinRatingFilter(Number(event.target.value) as UnifiedMinRatingFilter)
                }
                value={String(minRatingFilter)}
              >
                <option value="0">{messages.culling.filterRatingAll}</option>
                <option value="3">{messages.culling.filterRating3Plus}</option>
                <option value="4">{messages.culling.filterRating4Plus}</option>
                <option value="5">{messages.culling.filterRating5}</option>
              </select>

              <select
                aria-label={messages.culling.pickLabel}
                className="field-select media-filter-select"
                data-psb="media-filter-flag"
                onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                  setPickFlagFilter(event.target.value as UnifiedPickFlagFilter)
                }
                value={pickFlagFilter}
              >
                <option value="all">{messages.culling.filterFlagAll}</option>
                <option value="picked">{messages.culling.filterFlagPicked}</option>
                <option value="not-rejected">{messages.culling.filterFlagNotRejected}</option>
                <option value="rejected">{messages.culling.filterFlagRejected}</option>
                <option value="unflagged">{messages.culling.filterFlagUnflagged}</option>
              </select>

              <button
                className="btn btn-sm"
                data-psb="media-select-all"
                disabled={visibleItems.length === 0}
                onClick={handleSelectAllFiltered}
                type="button"
              >
                {messages.culling.selectAllFiltered}
              </button>

              {validCheckedKeys.length > 0 ? (
                <button
                  className="btn btn-sm"
                  data-psb="media-invert-select"
                  onClick={handleInvertSelection}
                  type="button"
                >
                  {messages.culling.invertSelection}
                </button>
              ) : null}

              <div
                {...viewModeFluid.railProps}
                aria-label={text.viewModeAria}
                className="icon-group"
                role="group"
              >
                {viewModeFluid.indicator}
                <button
                  aria-label={text.viewGrid}
                  aria-pressed={viewMode === 'grid'}
                  className="icon-btn"
                  data-media-view="grid"
                  data-psb="media-view-grid"
                  onClick={() => setViewMode('grid')}
                  title={text.viewGrid}
                  type="button"
                >
                  <GridIcon size={16} />
                </button>
                <button
                  aria-label={text.viewList}
                  aria-pressed={viewMode === 'list'}
                  className="icon-btn"
                  data-media-view="list"
                  data-psb="media-view-list"
                  onClick={() => setViewMode('list')}
                  title={text.viewList}
                  type="button"
                >
                  <ListIcon size={16} />
                </button>
              </div>
            </div>
          </div>

          <div className="media-scroll">
            {allItems.length === 0 ? (
              <div className="media-empty" data-psb="media-empty">
                <div aria-hidden="true" className="psb-empty-state-icon">
                  <ImportPhotoIcon size={36} weight="duotone" />
                </div>
                <div>{text.emptyTitle}</div>
                <a
                  className="btn btn-primary"
                  data-psb="empty-state-action"
                  href={routeToHash('import')}
                >
                  {text.emptyAction}
                </a>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="media-empty" data-psb="media-no-match">
                <div>{text.noMatchTitle}</div>
                {hasVisibleFilters ? (
                  <button
                    className="btn"
                    data-psb="media-reset-filters"
                    onClick={resetFilters}
                    type="button"
                  >
                    {text.resetFilters}
                  </button>
                ) : null}
              </div>
            ) : viewMode === 'grid' ? (
              <div
                className="media-grid"
                data-psb="media-grid"
                data-selecting={String(validCheckedKeys.length > 0)}
              >
                {visibleItems.map((item) => {
                  const isActive = activeItem?.key === item.key;
                  const isChecked = validCheckedKeys.includes(item.key);
                  const visiblePhotoAssets = visibleItems
                    .filter((entry) => entry.itemType !== 'series' && entry.asset !== null)
                    .map((entry) => entry.asset!);
                  const openItemDetail = (): void => {
                    if (item.itemType === 'series' && item.work !== null) {
                      props.onOpenWork(item.work.id);
                    } else if (item.asset !== null) {
                      const idx = visiblePhotoAssets.findIndex((a) => a.id === item.asset?.id);
                      handleOpenLightbox(
                        visiblePhotoAssets.length > 0 ? visiblePhotoAssets : [item.asset],
                        idx >= 0 ? idx : 0,
                      );
                    }
                  };
                  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      openItemDetail();
                    } else if (event.key === ' ') {
                      event.preventDefault();
                      setSelectedKey(item.key);
                    }
                  };
                  return (
                    <div
                      aria-label={item.title}
                      className="media-tile"
                      data-active={String(isActive)}
                      data-checked={String(isChecked)}
                      data-key={item.key}
                      data-kind={item.itemType}
                      data-psb="media-tile"
                      data-rejected={String(item.pickFlag === 'rejected')}
                      key={item.key}
                      onClick={(event) => {
                        if (event.shiftKey) {
                          toggleCheckedKey(item.key, true);
                        }
                        setSelectedKey(item.key);
                      }}
                      onDoubleClick={openItemDetail}
                      onKeyDown={handleKeyDown}
                      tabIndex={0}
                    >
                      <div className="media-tile-frame">
                        <MediaThumbImage
                          alt={item.title}
                          assetId={item.coverAssetId}
                          objectPosition={focalPointToObjectPosition(item.asset?.focalPoint)}
                          width={480}
                        />
                        <button
                          aria-label={`${isChecked ? text.uncheckAction : text.checkAction} ${item.title}`}
                          aria-pressed={isChecked}
                          className="media-tile-check"
                          data-psb="media-tile-check"
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleCheckedKey(item.key, event.shiftKey);
                          }}
                          type="button"
                        >
                          {isChecked ? <CheckIcon size={12} /> : null}
                        </button>
                        <CullingCornerBadges pickFlag={item.pickFlag} rating={item.rating} />
                        {item.itemType === 'series' || item.itemType === 'raw' || item.withdrawn ? (
                          <div className="media-tile-badges">
                            {item.itemType === 'series' ? (
                              <span className="media-badge">
                                <SeriesIcon size={12} />
                                <span>
                                  {interpolate(text.seriesBadgeCount, {
                                    count: item.seriesCount,
                                  })}
                                </span>
                              </span>
                            ) : item.itemType === 'raw' ? (
                              <span className="media-badge media-badge-raw">{text.badgeRaw}</span>
                            ) : null}
                            {item.withdrawn ? (
                              <span className="media-badge media-badge-warn">
                                {text.badgeHidden}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      <div className="media-tile-title" title={item.title}>
                        {item.title}
                      </div>
                      <div className="media-tile-sub">
                        <span className="media-tile-sub-left">{item.subtitleLeft}</span>
                        <span className="media-tile-sub-right num">{item.subtitleRight}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="media-list-head">
                  <span />
                  <span>{text.colThumb}</span>
                  <span>{text.colName}</span>
                  <span>{text.colKind}</span>
                  <span>{text.colCollectionRef}</span>
                  <span>{text.colStatus}</span>
                  <span className="media-col-date">{text.colDateDim}</span>
                  <span />
                </div>
                <ul className="media-list" data-psb="media-list">
                  {visibleItems.map((item) => {
                    const isActive = activeItem?.key === item.key;
                    const isChecked = validCheckedKeys.includes(item.key);
                    const isSeries = item.itemType === 'series';
                    const kindText = isSeries
                      ? interpolate(text.listKindSeries, { count: item.seriesCount })
                      : item.itemType === 'single'
                        ? text.listKindSingle
                        : text.listKindRaw;
                    const statusText =
                      item.itemType === 'raw'
                        ? text.listStatusUnexhibited
                        : item.withdrawn
                          ? text.listStatusHidden
                          : text.listStatusPublished;
                    const statusColor =
                      item.itemType === 'raw'
                        ? 'var(--text-dim)'
                        : item.withdrawn
                          ? 'var(--warn)'
                          : 'var(--gold)';
                    const openAction = (): void => {
                      if (isSeries && item.work !== null) {
                        props.onOpenWork(item.work.id);
                      } else if (item.asset !== null) {
                        handleOpenLightbox([item.asset], 0);
                      }
                    };
                    return (
                      <li
                        className="media-list-row"
                        data-active={String(isActive)}
                        data-key={item.key}
                        data-psb="media-list-row"
                        key={item.key}
                        onClick={() => setSelectedKey(item.key)}
                        onDoubleClick={openAction}
                      >
                        <input
                          aria-label={`${text.checkAction} ${item.title}`}
                          checked={isChecked}
                          className="media-list-chk"
                          onChange={() => toggleCheckedKey(item.key)}
                          onClick={(event) => event.stopPropagation()}
                          type="checkbox"
                        />
                        <div className="work-list-thumb">
                          <MediaThumbImage
                            alt={item.title}
                            assetId={item.coverAssetId}
                            objectPosition={focalPointToObjectPosition(item.asset?.focalPoint)}
                            width={480}
                          />
                        </div>
                        <div className="media-list-title" title={item.title}>
                          {item.title}
                        </div>
                        <div className="media-list-cell-muted num">{kindText}</div>
                        <div className="media-list-cell-muted">{item.subtitleLeft || '—'}</div>
                        <div className="media-list-cell-muted" style={{ color: statusColor }}>
                          {statusText}
                        </div>
                        <div className="media-list-cell-muted media-col-date num">
                          {item.subtitleRight}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            aria-label={
                              isSeries
                                ? `${text.listActionEditSeries} ${item.title}`
                                : `${text.listActionPreview} ${item.title}`
                            }
                            className="icon-btn icon-btn-sm"
                            onClick={(event) => {
                              event.stopPropagation();
                              openAction();
                            }}
                            title={isSeries ? text.listActionEditSeries : text.listActionViewLarge}
                            type="button"
                          >
                            {isSeries ? <EditIcon size={14} /> : <ZoomInIcon size={14} />}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        </section>

        <MediaInspectorPane
          assetById={assetById}
          assetDetail={
            activeItem?.itemType === 'raw' && activeItem.asset !== null
              ? (assetDetailById[activeItem.asset.id] ?? null)
              : null
          }
          busyAction={busyAction}
          canRevealInFolder={canRevealInFolder}
          collections={collections}
          item={activeItem}
          onCreateSingle={handleCreateSingle}
          onOpenLightbox={handleOpenLightbox}
          onOpenSwapPhoto={(workId, currentAssetId) =>
            setSwapPhotoTarget({ workId, currentAssetId })
          }
          onOpenWorkEditor={props.onOpenWork}
          onRequestDeleteWork={(workId, mode, workTitle) => {
            setDeleteBlockedPaths([]);
            setDeleteTarget({ workId, mode, workTitle });
          }}
          onRevealAsset={handleRevealAsset}
          onSaveAssetMeta={handleSaveAssetMeta}
          onSaveAssetPatch={handleSaveAssetPatch}
          onSaveWorkMeta={handleSaveWorkMeta}
          onToggleWorkCollection={handleToggleWorkCollection}
          onUpdateCulling={handleUpdateAssetCulling}
          locales={props.locales ?? loadedLocales}
          pageTitleListByWork={pageTitleListByWork}
          readOnly={readOnly}
          sourceLocale={props.sourceLocale ?? sourceLocale}
          workMeta={
            activeItem?.work !== null && activeItem !== null
              ? (workMetaById[activeItem.work.id] ?? null)
              : null
          }
          workMetaLoading={
            activeItem !== null &&
            activeItem.work !== null &&
            workMetaById[activeItem.work.id] === undefined &&
            failedWorkIds[activeItem.work.id] !== true
          }
        />
      </div>

      {activeItem?.itemType === 'raw' &&
      activeItem.asset !== null &&
      validCheckedKeys.length === 0 ? (
        <div className="psb-media-raw-trash-bar" data-psb="media-raw-trash-bar">
          <span className="psb-media-raw-trash-info">{activeItem.title}</span>
          <button
            className="btn btn-danger btn-sm btn-with-icon"
            data-psb="media-raw-trash-btn"
            disabled={readOnly || busyAction}
            onClick={() => void handleOpenRawTrash(activeItem.asset!.id, activeItem.title)}
            type="button"
          >
            <TrashIcon size={14} />
            <span>{text.trashRawBtn}</span>
          </button>
        </div>
      ) : null}

      {/* 多选批量操作底栏 (.batch-dock) */}
      {validCheckedKeys.length > 0 ? (
        <div
          aria-label={text.batchAria}
          className="batch-dock"
          data-psb="media-batch-dock"
          role="region"
        >
          <span
            className="num"
            data-psb="media-batch-count"
            style={{ fontSize: '12px', padding: '0 6px' }}
          >
            {interpolate(text.batchSelectedCount, { count: validCheckedKeys.length })}
          </span>

          {checkedPhotoIdsForSeries.length > 0 ? (
            <div className="psb-batch-dock-row">
              {([1, 2, 3, 4, 5] as const).map((star) => (
                <button
                  className="psb-cull-btn"
                  data-psb={`batch-rate-${star}`}
                  disabled={readOnly || busyAction}
                  key={star}
                  onClick={() => void handleBatchAssetsPatch({ rating: star })}
                  type="button"
                >
                  <StarIcon filled size={12} /> {star}
                </button>
              ))}
              <button
                className="psb-cull-btn"
                data-psb="batch-rate-0"
                disabled={readOnly || busyAction}
                onClick={() => void handleBatchAssetsPatch({ rating: 0 })}
                type="button"
              >
                <StarIcon size={12} /> 0
              </button>
              <button
                className="psb-cull-btn"
                data-psb="batch-flag-picked"
                disabled={readOnly || busyAction}
                onClick={() => void handleBatchAssetsPatch({ pickFlag: 'picked' })}
                type="button"
              >
                <CheckIcon size={12} /> {messages.culling.batchPickAction}
              </button>
              <button
                className="psb-cull-btn"
                data-psb="batch-flag-rejected"
                disabled={readOnly || busyAction}
                onClick={() => void handleBatchAssetsPatch({ pickFlag: 'rejected' })}
                type="button"
              >
                <CloseIcon size={12} /> {messages.culling.batchRejectAction}
              </button>
              <button
                className="psb-cull-btn"
                data-psb="batch-flag-unflagged"
                disabled={readOnly || busyAction}
                onClick={() => void handleBatchAssetsPatch({ pickFlag: 'unflagged' })}
                type="button"
              >
                <CircleIcon size={12} /> {messages.culling.batchUnflagAction}
              </button>
              <button
                className="btn btn-sm"
                data-psb="batch-edit-meta"
                disabled={readOnly || busyAction}
                onClick={() => setBatchMetaOpen(true)}
                type="button"
              >
                {messages.culling.batchMetaAction}
              </button>
            </div>
          ) : null}

          <button
            className="btn btn-primary btn-sm"
            data-psb="batch-create-series"
            disabled={readOnly || checkedPhotoIdsForSeries.length < 2 || busyAction}
            onClick={() => openCreateSeriesModal(checkedPhotoIdsForSeries)}
            type="button"
          >
            {text.batchCreateSeries}
          </button>

          {checkedRawItems.length > 0 ? (
            <button
              className="btn btn-sm"
              data-psb="batch-create-singles"
              disabled={readOnly || busyAction}
              onClick={() => void handleBatchSingles()}
              type="button"
            >
              {text.batchExhibitSingles}
            </button>
          ) : null}

          {checkedWorkItems.length > 0 && collections.length > 0 ? (
            <>
              <select
                aria-label={text.batchAssignColAria}
                className="field-select batch-col-select"
                data-psb="batch-assign-collection"
                disabled={readOnly || busyAction}
                onChange={(event) => {
                  const cid = event.target.value;
                  event.target.value = '';
                  if (cid.length > 0) {
                    void handleBatchAssignCollection(cid);
                  }
                }}
                value=""
              >
                <option value="">{text.batchAssignColPlaceholder}</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parentId !== null ? `└ ${c.name}` : c.name}
                  </option>
                ))}
              </select>

              <select
                aria-label={messages.culling.batchRemoveCollection}
                className="field-select batch-col-select"
                data-psb="batch-remove-collection"
                disabled={readOnly || busyAction}
                onChange={(event) => {
                  const cid = event.target.value;
                  event.target.value = '';
                  if (cid.length > 0) {
                    void handleBatchRemoveCollection(cid);
                  }
                }}
                value=""
              >
                <option value="">{messages.culling.batchRemoveCollection}</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parentId !== null ? `└ ${c.name}` : c.name}
                  </option>
                ))}
              </select>
            </>
          ) : null}

          {checkedWorkItems.length > 0 ? (
            <button
              className="btn btn-sm"
              data-psb="batch-toggle-withdrawn"
              disabled={readOnly || busyAction}
              onClick={() => void handleBatchToggleWithdrawn()}
              type="button"
            >
              {checkedAllWithdrawn ? text.batchPublishSelected : text.batchHideSelected}
            </button>
          ) : null}

          <button
            className="btn btn-sm"
            data-psb="batch-clear-check"
            onClick={() => setCheckedKeys([])}
            type="button"
          >
            {copy.media.clearSelection}
          </button>
        </div>
      ) : null}

      {lightboxState !== null ? (
        <MediaNativeLightbox
          entries={lightboxState.entries.map((entry) => ({
            ...entry,
            asset: assetById.get(entry.asset.id) ?? entry.asset,
          }))}
          index={lightboxState.index}
          onChangeIndex={(next) =>
            setLightboxState((prev) => (prev === null ? null : { ...prev, index: next }))
          }
          onClose={() => setLightboxState(null)}
          onSaveAssetPatch={(assetId, patch) => {
            void handleSaveAssetPatch(assetId, patch);
          }}
          onUpdateCulling={handleUpdateAssetCulling}
          readOnly={readOnly}
        />
      ) : null}

      {batchMetaOpen && typeof document !== 'undefined'
        ? createPortal(
            <dialog
              ref={batchMetaDialogRef}
              aria-label={messages.culling.batchMetaTitle}
              className="lightbox-dialog"
              data-psb="batch-meta-modal"
              onCancel={(event) => {
                event.preventDefault();
                setBatchMetaOpen(false);
              }}
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setBatchMetaOpen(false);
                }
              }}
            >
              <div className="psb-batch-modal-card">
                <h3 style={{ margin: '0 0 8px' }}>{messages.culling.batchMetaTitle}</h3>
                <p className="mi-note-sub" style={{ margin: '0 0 12px' }}>
                  {messages.culling.batchMetaHint}
                </p>
                <form
                  className="psb-batch-modal-form"
                  onSubmit={(event) => void handleSubmitBatchMeta(event)}
                >
                  <label className="insp-label" htmlFor="batch-meta-location">
                    {messages.culling.batchLocationLabel}
                  </label>
                  <input
                    className="field-input"
                    data-psb="batch-meta-location"
                    disabled={batchClearLocation || busyAction}
                    id="batch-meta-location"
                    onChange={(event) => setBatchLocationDraft(event.target.value)}
                    placeholder={messages.culling.batchLocationPlaceholder}
                    type="text"
                    value={batchLocationDraft}
                  />
                  <label className="psb-cull-toggle">
                    <input
                      checked={batchClearLocation}
                      onChange={(event) => setBatchClearLocation(event.target.checked)}
                      type="checkbox"
                    />
                    <span>{messages.culling.batchMetaClearLocation}</span>
                  </label>
                  <label className="insp-label" htmlFor="batch-meta-caption">
                    {messages.culling.batchCaptionLabel}
                  </label>
                  <textarea
                    className="field-textarea"
                    data-psb="batch-meta-caption"
                    disabled={busyAction}
                    id="batch-meta-caption"
                    onChange={(event) => setBatchCaptionDraft(event.target.value)}
                    placeholder={messages.culling.batchCaptionPlaceholder}
                    rows={3}
                    value={batchCaptionDraft}
                  />
                  <div className="psb-batch-modal-actions">
                    <button
                      className="btn btn-sm"
                      onClick={() => setBatchMetaOpen(false)}
                      type="button"
                    >
                      {copy.common.cancel}
                    </button>
                    <button
                      className="btn btn-primary btn-sm"
                      data-psb="batch-meta-submit"
                      disabled={readOnly || busyAction}
                      type="submit"
                    >
                      {messages.culling.batchMetaApply}
                    </button>
                  </div>
                </form>
              </div>
            </dialog>,
            document.body,
          )
        : null}

      {createSeriesOpen ? (
        <CreateSeriesModal
          assets={effectiveAssets}
          busy={createSeriesBusy}
          keepSingles={keepSinglesDraft}
          onClose={() => setCreateSeriesOpen(false)}
          onKeepSinglesChange={setKeepSinglesDraft}
          onSubmit={() => void handleSubmitCreateSeries()}
          onTitleChange={setSeriesTitleDraft}
          onToggleAsset={(aid) =>
            setSeriesMemberDraft((prev) =>
              prev.includes(aid) ? prev.filter((id) => id !== aid) : [...prev, aid],
            )
          }
          selectedIds={seriesMemberDraft}
          singleWorkCount={singleWorkIdsInSeriesDraft.length}
          titleDraft={seriesTitleDraft}
        />
      ) : null}

      {swapPhotoTarget !== null ? (
        <SwapSinglePhotoModal
          assets={effectiveAssets.filter((asset) => {
            const ownerSingleId = usageByAssetId[asset.id]?.singleWorkId ?? null;
            return ownerSingleId === null || ownerSingleId === swapPhotoTarget.workId;
          })}
          busy={busyAction}
          currentAssetId={swapPhotoTarget.currentAssetId}
          onClose={() => setSwapPhotoTarget(null)}
          onPick={(nextAssetId) => {
            if (readOnly) {
              return;
            }
            setBusyAction(true);
            void handleSaveWorkMeta(swapPhotoTarget.workId, { assetId: nextAssetId }).finally(
              () => {
                setBusyAction(false);
                setSwapPhotoTarget(null);
              },
            );
          }}
        />
      ) : null}

      {deleteTarget !== null ? (
        <DeleteWorkConfirmModal
          blockedPaths={deleteBlockedPaths}
          busy={busyAction}
          mode={deleteTarget.mode}
          onClose={() => {
            setDeleteTarget(null);
            setDeleteBlockedPaths([]);
          }}
          onConfirm={() => void handleConfirmDeleteWork()}
          workTitle={deleteTarget.workTitle}
        />
      ) : null}

      {trashTarget !== null ? (
        <div
          ref={trashModalRef}
          aria-labelledby="raw-asset-trash-title"
          aria-modal="true"
          className="psb-safety-backdrop"
          data-psb="media-raw-trash-modal"
          onClick={(event) => {
            if (event.target === event.currentTarget && !trashTarget.deleting) {
              setTrashTarget(null);
            }
          }}
          role="dialog"
        >
          <div className="psb-safety-dialog psb-safety-dialog--compact">
            <div className="psb-safety-dialog-head">
              <h3 className="psb-safety-dialog-title" id="raw-asset-trash-title">
                {text.trashModalTitle}
              </h3>
              <button
                className="btn btn-sm"
                disabled={trashTarget.deleting}
                onClick={() => setTrashTarget(null)}
                type="button"
              >
                {text.trashCloseBtn}
              </button>
            </div>
            <div className="psb-safety-dialog-body">
              <span className="psb-trash-title">{trashTarget.title}</span>
              {trashTarget.loading ? (
                <p className="st-hint" style={{ margin: 0 }}>
                  {text.trashCheckingRefs}
                </p>
              ) : trashTarget.checkError !== null ? (
                <>
                  <p className="st-inline-err" style={{ margin: 0 }} role="alert">
                    {trashTarget.checkError}
                  </p>
                  <div>
                    <button
                      className="btn btn-sm"
                      data-psb="media-raw-trash-retry"
                      onClick={() =>
                        void handleOpenRawTrash(trashTarget.assetId, trashTarget.title)
                      }
                      type="button"
                    >
                      {text.trashRetryBtn}
                    </button>
                  </div>
                </>
              ) : trashTarget.references.length > 0 ? (
                <>
                  <p className="st-inline-err" style={{ margin: 0 }} role="alert">
                    {text.trashBlockedTitle}
                  </p>
                  <ul className="psb-ref-list" data-psb="media-raw-trash-refs">
                    {trashTarget.references.map((ref) => (
                      <li className="psb-ref-item" key={`${ref.kind}:${ref.id}`}>
                        <span>{text.trashRefKinds[ref.kind]}</span>
                        <span className="num">{ref.id}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : trashTarget.refsLoaded ? (
                <p className="st-hint" style={{ margin: 0 }}>
                  {text.trashConfirmBody}
                </p>
              ) : null}
              {trashTarget.error !== null ? (
                <p className="st-inline-err" style={{ margin: 0 }} role="alert">
                  {trashTarget.error}
                </p>
              ) : null}
            </div>
            <div className="psb-safety-dialog-foot">
              <button
                className="btn btn-sm"
                disabled={trashTarget.deleting}
                onClick={() => setTrashTarget(null)}
                type="button"
              >
                {text.trashCloseBtn}
              </button>
              {!trashTarget.loading &&
              trashTarget.refsLoaded &&
              trashTarget.checkError === null &&
              trashTarget.references.length === 0 ? (
                <button
                  className="btn btn-danger btn-sm"
                  data-psb="media-raw-trash-confirm"
                  disabled={readOnly || trashTarget.deleting}
                  onClick={() => void handleConfirmRawTrash()}
                  type="button"
                >
                  {trashTarget.deleting ? text.trashDeletingBtn : text.trashConfirmBtn}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
