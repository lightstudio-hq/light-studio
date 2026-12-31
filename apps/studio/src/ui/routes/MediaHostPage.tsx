/**
 * 照片与作品主页面（1:1 复刻新版原型 `#view-media`）：
 * - 顶层 `.media-browse-pane[data-psb="media-page"]`；
 * - 第一行 `.media-top-bar`：左「全部 | 单图 | 组照 | 未展出原图」四切页，右「一键补扫相机参数 / 新建组照 / 导入照片 / 折叠右侧属性栏」；
 * - 主工作区 `.media-workspace`：左 `.media-stage-col`（`.media-filter-bar` 搜索 + 状态/画幅双下拉 + 网格/列表切换 + 4 列/列表视区），右常驻轻量快速编辑栏 `.media-inspector`（选中即可就地改标题/说明/自定义文字栏/所属合集/暂不公开/换图/退回或解散）；
 * - 保留真实后端协议、`.lock` 只读保护、EXIF 补扫、桌面资源管理器定位与引用删除校验；严禁渲染 GPS 经纬度。
 */
import {
  memo,
  startTransition,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import {
  ApertureIcon,
  Checkbox,
  CheckIcon,
  CircleIcon,
  CloseIcon,
  ESCAPE_LAYER_PRIORITY,
  EditIcon,
  FocusTargetIcon,
  GridIcon,
  ImportIcon,
  ImportPhotoIcon,
  ListIcon,
  PanelRightIcon,
  RefreshIcon,
  Select,
  SeriesIcon,
  StarIcon,
  Switch,
  Tooltip,
  TrashIcon,
  ZoomInIcon,
  useEscapeLayer,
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
import {
  createAssetPatchSaveQueue,
  focalPointToObjectPosition,
  type AssetPatchField,
  type AssetPatchFieldSeq,
  type AssetPatchSaveQueue,
} from '../features/media/media-adjustments-model.js';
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
  countGraphemes,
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
  readonly colActions: string;
  readonly loadFailedFallback: string;
  readonly retryLoadBtn: string;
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
  readonly batchWithdrawnDone: string;
  readonly batchPublishedDone: string;
  readonly batchWithdrawnPartial: string;
  readonly unsavedSwitchConfirm: string;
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
    colActions: '操作',
    loadFailedFallback: '照片库加载失败，请重试。',
    retryLoadBtn: '重试加载',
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
    batchWithdrawnDone: '已将 {count} 件作品设为暂不公开。',
    batchPublishedDone: '已将 {count} 件作品恢复公开。',
    batchWithdrawnPartial: '已完成 {succeeded} 件，{failed} 件失败：{reason}',
    unsavedSwitchConfirm: '右侧面板还有未保存的更改，确定切换到其他条目？',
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
      'series-scene-note': '组照场景图注',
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
    colActions: '操作',
    loadFailedFallback: '照片庫載入失敗，請重試。',
    retryLoadBtn: '重試載入',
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
    batchWithdrawnDone: '已將 {count} 件作品設為暫不公開。',
    batchPublishedDone: '已將 {count} 件作品恢復公開。',
    batchWithdrawnPartial: '已完成 {succeeded} 件，{failed} 件失敗：{reason}',
    unsavedSwitchConfirm: '右側面板還有未儲存的變更，確定切換到其他項目？',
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
      'series-scene-note': '組照場景圖註',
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
    searchPlaceholder: 'Search title, story, collection…',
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
    colActions: 'Actions',
    loadFailedFallback: 'Could not load the photo library. Please try again.',
    retryLoadBtn: 'Retry',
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
    batchWithdrawnDone: 'Hidden {count} work(s) from published site.',
    batchPublishedDone: 'Published {count} work(s).',
    batchWithdrawnPartial: 'Updated {succeeded}, failed {failed}: {reason}',
    unsavedSwitchConfirm: 'You have unsaved edits in the inspector. Switch item anyway?',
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
      'series-scene-note': 'Series scene note',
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
    colActions: '操作',
    loadFailedFallback: 'ライブラリーの読み込みに失敗しました。再試行してください。',
    retryLoadBtn: '再試行',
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
    batchWithdrawnDone: '{count} 件の作品を非公開にしました。',
    batchPublishedDone: '{count} 件の作品を公開に戻しました。',
    batchWithdrawnPartial: '{succeeded} 件更新、{failed} 件失敗：{reason}',
    unsavedSwitchConfirm: '右パネルに未保存の変更があります。別の項目へ切り替えますか？',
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
      'series-scene-note': '組写真シーン注記',
      'page-catalog': 'ページ目録',
      'page-block-binding': 'ページブロック',
      'watermark-logo': '透かしロゴ',
    },
  },
};

const MemoMediaInspectorPane = memo(MediaInspectorPane);

interface MediaGridTileProps {
  readonly item: UnifiedMediaItem;
  readonly isActive: boolean;
  readonly isChecked: boolean;
  readonly text: MediaHostText;
  readonly onSelect: (key: string, shiftKey: boolean) => void;
  readonly onToggleCheck: (key: string, shiftKey: boolean) => void;
  readonly onOpenDetail: (item: UnifiedMediaItem) => void;
}

const MediaGridTile = memo(function MediaGridTile(props: MediaGridTileProps): ReactElement {
  const { item, isActive, isChecked, text, onSelect, onToggleCheck, onOpenDetail } = props;
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onOpenDetail(item);
    } else if (event.key === ' ') {
      event.preventDefault();
      onSelect(item.key, false);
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
      onClick={(event) => onSelect(item.key, event.shiftKey)}
      onDoubleClick={() => onOpenDetail(item)}
      onKeyDown={handleKeyDown}
      tabIndex={0}
    >
      <div className="media-tile-frame">
        <MediaThumbImage
          alt={item.title}
          assetId={item.coverAssetId}
          mime={item.asset?.mime}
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
            onToggleCheck(item.key, event.shiftKey);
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
              <span className="media-badge media-badge-warn">{text.badgeHidden}</span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="media-tile-title" title={item.title}>
        {item.title}
      </div>
      <div className="media-tile-sub">
        <span className="media-tile-sub-left" title={item.subtitleLeft}>
          {item.subtitleLeft}
        </span>
        <span className="media-tile-sub-right num" title={item.subtitleRight}>
          {item.subtitleRight}
        </span>
      </div>
    </div>
  );
});

interface MediaListRowProps {
  readonly item: UnifiedMediaItem;
  readonly isActive: boolean;
  readonly isChecked: boolean;
  readonly text: MediaHostText;
  readonly onSelect: (key: string, shiftKey: boolean) => void;
  readonly onToggleCheck: (key: string, shiftKey: boolean) => void;
  readonly onOpenListAction: (item: UnifiedMediaItem) => void;
}

const MediaListRow = memo(function MediaListRow(props: MediaListRowProps): ReactElement {
  const { item, isActive, isChecked, text, onSelect, onToggleCheck, onOpenListAction } = props;
  const checkShiftRef = useRef(false);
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
    item.itemType === 'raw' ? 'var(--text-dim)' : item.withdrawn ? 'var(--warn)' : 'var(--gold)';

  return (
    <li
      className="media-list-row"
      data-active={String(isActive)}
      data-key={item.key}
      data-psb="media-list-row"
      onClick={(event) => onSelect(item.key, event.shiftKey)}
      onDoubleClick={() => onOpenListAction(item)}
    >
      <span
        className="media-list-chk"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onMouseDownCapture={(event) => {
          checkShiftRef.current = event.shiftKey;
        }}
        onPointerDownCapture={(event) => {
          checkShiftRef.current = event.shiftKey;
        }}
      >
        <Checkbox
          ariaLabel={`${text.checkAction} ${item.title}`}
          checked={isChecked}
          dataPsb="media-list-check"
          onCheckedChange={() => {
            const shiftKey = checkShiftRef.current;
            checkShiftRef.current = false;
            onToggleCheck(item.key, shiftKey);
          }}
        />
      </span>
      <div className="work-list-thumb">
        <MediaThumbImage
          alt={item.title}
          assetId={item.coverAssetId}
          mime={item.asset?.mime}
          objectPosition={focalPointToObjectPosition(item.asset?.focalPoint)}
          width={480}
        />
      </div>
      <div className="media-list-title" title={item.title}>
        {item.title}
      </div>
      <div className="media-list-cell-muted num" title={kindText}>
        {kindText}
      </div>
      <div className="media-list-cell-muted" title={item.subtitleLeft || undefined}>
        {item.subtitleLeft || '—'}
      </div>
      <div className="media-list-cell-muted" style={{ color: statusColor }} title={statusText}>
        {statusText}
      </div>
      <div className="media-list-cell-muted media-col-date num" title={item.subtitleRight}>
        {item.subtitleRight}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Tooltip content={isSeries ? text.listActionEditSeries : text.listActionViewLarge}>
          <button
            aria-label={
              isSeries
                ? `${text.listActionEditSeries} ${item.title}`
                : `${text.listActionPreview} ${item.title}`
            }
            className="icon-btn icon-btn-sm"
            onClick={(event) => {
              event.stopPropagation();
              onOpenListAction(item);
            }}
            type="button"
          >
            {isSeries ? <EditIcon size={14} /> : <ZoomInIcon size={14} />}
          </button>
        </Tooltip>
      </div>
    </li>
  );
});

interface MediaItemsViewportProps {
  readonly allItemsCount: number;
  readonly visibleItems: readonly UnifiedMediaItem[];
  readonly activeKey: string | null;
  readonly checkedKeySet: ReadonlySet<string>;
  readonly selecting: boolean;
  readonly hasVisibleFilters: boolean;
  readonly viewMode: UnifiedMediaViewMode;
  readonly text: MediaHostText;
  readonly onResetFilters: () => void;
  readonly onSelect: (key: string, shiftKey: boolean) => void;
  readonly onToggleCheck: (key: string, shiftKey: boolean) => void;
  readonly onOpenDetail: (item: UnifiedMediaItem) => void;
  readonly onOpenListAction: (item: UnifiedMediaItem) => void;
}

const MediaItemsViewport = memo(function MediaItemsViewport(
  props: MediaItemsViewportProps,
): ReactElement {
  const {
    allItemsCount,
    visibleItems,
    activeKey,
    checkedKeySet,
    selecting,
    hasVisibleFilters,
    viewMode,
    text,
    onResetFilters,
    onSelect,
    onToggleCheck,
    onOpenDetail,
    onOpenListAction,
  } = props;

  if (allItemsCount === 0) {
    return (
      <div className="media-empty" data-psb="media-empty">
        <div aria-hidden="true" className="psb-empty-state-icon">
          <ImportPhotoIcon size={36} weight="duotone" />
        </div>
        <div>{text.emptyTitle}</div>
        <a className="btn btn-primary" data-psb="empty-state-action" href={routeToHash('import')}>
          {text.emptyAction}
        </a>
      </div>
    );
  }
  if (visibleItems.length === 0) {
    return (
      <div className="media-empty" data-psb="media-no-match">
        <div>{text.noMatchTitle}</div>
        {hasVisibleFilters ? (
          <button
            className="btn"
            data-psb="media-reset-filters"
            onClick={onResetFilters}
            type="button"
          >
            {text.resetFilters}
          </button>
        ) : null}
      </div>
    );
  }
  if (viewMode === 'grid') {
    return (
      <div className="media-grid" data-psb="media-grid" data-selecting={String(selecting)}>
        {visibleItems.map((item) => (
          <MediaGridTile
            isActive={activeKey === item.key}
            isChecked={checkedKeySet.has(item.key)}
            item={item}
            key={item.key}
            onOpenDetail={onOpenDetail}
            onSelect={onSelect}
            onToggleCheck={onToggleCheck}
            text={text}
          />
        ))}
      </div>
    );
  }
  return (
    <>
      <div className="media-list-head">
        <span />
        <span>{text.colThumb}</span>
        <span>{text.colName}</span>
        <span>{text.colKind}</span>
        <span>{text.colCollectionRef}</span>
        <span>{text.colStatus}</span>
        <span className="media-col-date">{text.colDateDim}</span>
        <span className="media-col-actions">{text.colActions}</span>
      </div>
      <ul className="media-list" data-psb="media-list">
        {visibleItems.map((item) => (
          <MediaListRow
            isActive={activeKey === item.key}
            isChecked={checkedKeySet.has(item.key)}
            item={item}
            key={item.key}
            onOpenListAction={onOpenListAction}
            onSelect={onSelect}
            onToggleCheck={onToggleCheck}
            text={text}
          />
        ))}
      </ul>
    </>
  );
});

export function MediaHostPage(props: MediaHostPageProps): ReactElement {
  const { client, focusWorkId, onFocused, onOpenWork, onTabChange } = props;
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

  const propKind = normalizeActiveKind(props.activeTab);
  const [urgentKind, setUrgentKind] = useState<UnifiedMediaKind>(propKind);
  const [contentKind, setContentKind] = useState<UnifiedMediaKind>(propKind);
  const prevPropKindRef = useRef<UnifiedMediaKind>(propKind);

  useEffect(() => {
    if (propKind !== prevPropKindRef.current) {
      prevPropKindRef.current = propKind;
      setUrgentKind(propKind);
      startTransition(() => {
        setContentKind(propKind);
      });
    }
  }, [propKind]);

  const handleSelectKindTab = useCallback(
    (nextKind: UnifiedMediaKind): void => {
      setUrgentKind(nextKind);
      prevPropKindRef.current = nextKind;
      startTransition(() => {
        setContentKind(nextKind);
      });
      onTabChange(nextKind);
    },
    [onTabChange],
  );

  // 聚合状态（来自 /api/library, /api/state, 页面引用与作品元数据）
  const [libraryLoaded, setLibraryLoaded] = useState(false);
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
  const [libraryLoadError, setLibraryLoadError] = useState<string | null>(null);
  const [retryingLoad, setRetryingLoad] = useState(false);
  const retryBusyRef = useRef(false);
  const needsInitialHydration =
    typeof window !== 'undefined' && props.works.length > 0 && props.assets.length > 0;
  const [initialHydrated, setInitialHydrated] = useState(!needsInitialHydration);
  const aliveRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const workMetaByIdRef = useRef(workMetaById);
  const selectedKeyRef = useRef<string | null>(null);
  const inspectorDirtyRef = useRef(false);
  const cullingFieldSeqRef = useRef<Map<string, AssetPatchFieldSeq>>(new Map());
  const nextCullingSeqRef = useRef(0);
  const assetPatchQueueRef = useRef<AssetPatchSaveQueue | null>(null);
  const worksRef = useRef(props.works);
  useEffect(() => {
    worksRef.current = props.works;
  }, [props.works]);
  useEffect(() => {
    workMetaByIdRef.current = workMetaById;
  }, [workMetaById]);
  useEffect(() => {
    aliveRef.current = true;
    const fieldSeqMap = cullingFieldSeqRef.current;
    return () => {
      aliveRef.current = false;
      fieldSeqMap.clear();
      void assetPatchQueueRef.current?.flushAllOnUnmount();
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
  const [urgentViewMode, setUrgentViewMode] = useState<UnifiedMediaViewMode>('grid');
  const [renderedViewMode, setRenderedViewMode] = useState<UnifiedMediaViewMode>('grid');
  const handleSelectViewMode = useCallback((nextMode: UnifiedMediaViewMode): void => {
    setUrgentViewMode(nextMode);
    startTransition(() => {
      setRenderedViewMode(nextMode);
    });
  }, []);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [inspectorDirty, setInspectorDirty] = useState(false);
  const handleInspectorDirtyChange = useCallback((dirty: boolean): void => {
    inspectorDirtyRef.current = dirty;
    setInspectorDirty(dirty);
  }, []);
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
  const rescanBusyRef = useRef(false);
  const focusBusyRef = useRef(false);
  const busyActionRef = useRef(false);
  const createSeriesBusyRef = useRef(false);
  const [notice, setNotice] = useState<NoticeBannerState | null>(null);
  const [batchMetaOpen, setBatchMetaOpen] = useState(false);
  const batchMetaDialogRef = useRef<HTMLDialogElement | null>(null);
  const batchMetaPointerInsideRef = useRef(false);
  const trashModalRef = useRef<HTMLDivElement | null>(null);
  const trashModalPointerInsideRef = useRef(false);
  useRestoreOpenerFocus(batchMetaOpen);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const resetPointerDown = (): void => {
      batchMetaPointerInsideRef.current = false;
      trashModalPointerInsideRef.current = false;
    };
    window.addEventListener('blur', resetPointerDown);
    window.addEventListener('pointercancel', resetPointerDown);
    return () => {
      window.removeEventListener('blur', resetPointerDown);
      window.removeEventListener('pointercancel', resetPointerDown);
    };
  }, []);
  useEscapeLayer(batchMetaOpen && !busyAction, ESCAPE_LAYER_PRIORITY.modal, () => {
    setBatchMetaOpen(false);
    return true;
  });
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

  useEscapeLayer(trashTarget !== null, ESCAPE_LAYER_PRIORITY.modal, () => {
    if (trashTarget !== null && !trashTarget.deleting) {
      setTrashTarget(null);
    }
    return true;
  });

  const canRevealInFolder =
    runtimeMode === 'desktop' &&
    typeof window !== 'undefined' &&
    window.psbDesktop?.revealInFolder !== undefined;

  const refreshData = useCallback(
    async (options?: { readonly skipPages?: boolean; readonly skipWorkMeta?: boolean }) => {
      const seq = ++refreshSeqRef.current;
      let libRes: Awaited<ReturnType<StudioClient['library']>>;
      let stateRes: Awaited<ReturnType<StudioClient['state']>>;
      try {
        const libTask = client.library().then((res) => {
          if (aliveRef.current && seq === refreshSeqRef.current && !res.ok) {
            setLibraryLoadError(explainStudioFailure(res) || text.loadFailedFallback);
          }
          return res;
        });
        [libRes, stateRes] = await Promise.all([libTask, client.state()]);
      } catch {
        if (aliveRef.current && seq === refreshSeqRef.current) {
          setLibraryLoadError(text.loadFailedFallback);
          setInitialHydrated(true);
        }
        return;
      }
      if (!aliveRef.current || seq !== refreshSeqRef.current) {
        return;
      }

      let nextAssets: Record<string, AssetSummaryView> | null = null;
      let nextUsage: Record<string, AssetUsageView> | null = null;
      let nextSeries: Record<string, number> | null = null;
      let nextLoadError: string | null = null;
      if (libRes.ok) {
        nextAssets = {};
        nextUsage = {};
        for (const item of libRes.value.assets) {
          nextAssets[item.id] = item;
          nextUsage[item.id] = item.usage;
        }
        nextSeries = {};
        for (const s of libRes.value.series) {
          nextSeries[s.id] = s.memberCount;
        }
      } else {
        nextLoadError = explainStudioFailure(libRes) || text.loadFailedFallback;
        setLibraryLoadError(nextLoadError);
      }

      let nextCols: readonly CollectionSummaryView[] | null = null;
      let nextPages: readonly PageSummaryView[] = [];
      let nextWorks: readonly WorkSummaryView[] = worksRef.current;
      let nextSourceLocale: string | null = null;
      let nextLoadedLocales: readonly string[] | null = null;
      if (stateRes.ok) {
        nextCols = stateRes.value.collections ?? [];
        nextPages = stateRes.value.pages ?? [];
        nextWorks = stateRes.value.works ?? worksRef.current;
        nextSourceLocale = stateRes.value.project.site.sourceLocale;
        nextLoadedLocales = stateRes.value.project.site.locales ?? [nextSourceLocale];
      } else if (nextLoadError === null) {
        nextLoadError = explainStudioFailure(stateRes) || text.loadFailedFallback;
        setLibraryLoadError(nextLoadError);
      }

      const liveWorkIds = new Set(nextWorks.map((w) => w.id));

      const pageTask =
        options?.skipPages !== true &&
        typeof client.getPageContent === 'function' &&
        nextPages.length > 0
          ? Promise.all(nextPages.map((p) => client.getPageContent(p.id).catch(() => null))).then(
              (pageContents) => {
                const colMap = new Map<string, readonly string[]>(
                  (nextCols ?? []).map((c) => [c.id, c.workIds]),
                );
                const titleMap: Record<string, string[]> = {};
                pageContents.forEach((res, idx) => {
                  const page = nextPages[idx];
                  if (res === null || !res.ok || page === undefined) {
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
                return titleMap;
              },
            )
          : Promise.resolve<Record<string, string[]> | null>(null);

      const activeSelectedWorkId =
        selectedKeyRef.current !== null && selectedKeyRef.current.startsWith('work:')
          ? selectedKeyRef.current.slice('work:'.length)
          : null;
      const workIdsToFetch: string[] = [];
      if (options?.skipWorkMeta !== true && typeof client.getWorkContent === 'function') {
        if (activeSelectedWorkId !== null && liveWorkIds.has(activeSelectedWorkId)) {
          workIdsToFetch.push(activeSelectedWorkId);
        }
        for (const w of nextWorks) {
          if (
            w.withdrawn === undefined &&
            workMetaByIdRef.current[w.id] === undefined &&
            !workIdsToFetch.includes(w.id)
          ) {
            workIdsToFetch.push(w.id);
          }
        }
      }

      const workTask =
        workIdsToFetch.length > 0
          ? Promise.all(
              workIdsToFetch.map((wid) => client.getWorkContent(wid).catch(() => null)),
            ).then((workContents) => {
              const metaMap: Record<string, WorkMetaCacheEntry> = {};
              workContents.forEach((res, idx) => {
                const wid = workIdsToFetch[idx];
                if (res === null || !res.ok || wid === undefined) {
                  return;
                }
                metaMap[wid] = parseWorkContentToMeta(wid, res.value.frontmatter, res.value.body);
              });
              return metaMap;
            })
          : Promise.resolve<Record<string, WorkMetaCacheEntry> | null>(null);

      const [resolvedPageTitles, resolvedWorkMeta] = await Promise.all([pageTask, workTask]);
      if (!aliveRef.current || seq !== refreshSeqRef.current) {
        return;
      }

      // 所有快照数据一次性合并提交，消除分步水合造成的计数 36→29→22 跳动
      setLibraryLoadError(nextLoadError);
      if (nextAssets !== null && nextUsage !== null && nextSeries !== null) {
        setLibraryAssetsById(nextAssets);
        setUsageByAssetId(nextUsage);
        setSeriesCounts(nextSeries);
        setLibraryLoaded(true);
      }
      if (nextCols !== null) {
        setCollections(nextCols);
      }
      if (nextSourceLocale !== null) {
        setSourceLocale(nextSourceLocale);
      }
      if (nextLoadedLocales !== null) {
        setLoadedLocales(nextLoadedLocales);
      }
      if (resolvedPageTitles !== null) {
        setPageTitleListByWork(resolvedPageTitles);
      }
      setWorkMetaById((prev) => {
        let changed = false;
        const next: Record<string, WorkMetaCacheEntry> = {};
        for (const [wid, entry] of Object.entries(prev)) {
          if (liveWorkIds.has(wid)) {
            next[wid] = entry;
          } else {
            changed = true;
          }
        }
        if (resolvedWorkMeta !== null && Object.keys(resolvedWorkMeta).length > 0) {
          Object.assign(next, resolvedWorkMeta);
          changed = true;
        }
        return changed ? next : prev;
      });
      if (resolvedWorkMeta !== null && Object.keys(resolvedWorkMeta).length > 0) {
        setFailedWorkIds((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const wid of Object.keys(resolvedWorkMeta)) {
            if (wid in next) {
              delete next[wid];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
      setInitialHydrated(true);
    },
    [client, text.loadFailedFallback],
  );

  const handleRetryLoad = useCallback(async (): Promise<void> => {
    if (retryBusyRef.current) {
      return;
    }
    retryBusyRef.current = true;
    setRetryingLoad(true);
    setFailedWorkIds({});
    try {
      await refreshData();
      await Promise.resolve(props.onImported()).catch(() => undefined);
    } finally {
      retryBusyRef.current = false;
      if (aliveRef.current) {
        setRetryingLoad(false);
      }
    }
  }, [props, refreshData]);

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
    try {
      const refsRes = await safetyClient.getAssetReferences(assetId);
      if (!aliveRef.current) {
        return;
      }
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
    } catch {
      if (!aliveRef.current) {
        return;
      }
      setTrashTarget((prev) =>
        prev === null || prev.assetId !== assetId
          ? prev
          : { ...prev, loading: false, refsLoaded: false, checkError: text.trashCheckError },
      );
    }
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
    const targetKey = `asset:${targetId}`;
    setTrashTarget((prev) => (prev === null ? null : { ...prev, deleting: true, error: null }));
    try {
      const result = await safetyClient.deleteAssetToTrash(targetId);
      if (!aliveRef.current) {
        return;
      }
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
          prev === null ? null : { ...prev, deleting: false, error: explainStudioFailure(result) },
        );
        return;
      }
      setTrashTarget(null);
      setSelectedKey((prev) => (prev === targetKey ? null : prev));
      setCheckedKeys((prev) => prev.filter((key) => key !== targetKey));
      if (lastCheckedKeyRef.current === targetKey) {
        lastCheckedKeyRef.current = null;
      }
      invalidateAssetDetails([targetId]);
      setAssetCullingOverrides((prev) => {
        if (!(targetId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      setNotice({ tone: 'ok', text: text.trashDoneNotice });
      void props.onImported();
      await refreshData();
    } catch {
      if (aliveRef.current) {
        setTrashTarget((prev) =>
          prev === null ? null : { ...prev, deleting: false, error: text.trashErrorNotice },
        );
      }
    }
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

  const deferredStatusFilter = useDeferredValue(statusFilter);
  const deferredAspectFilter = useDeferredValue(aspectFilter);
  const deferredMinRatingFilter = useDeferredValue(minRatingFilter);
  const deferredPickFlagFilter = useDeferredValue(pickFlagFilter);
  const deferredQuery = useDeferredValue(query);

  const visibleItems = useMemo(
    () =>
      filterUnifiedMediaItems(allItems, {
        kind: contentKind,
        status: deferredStatusFilter,
        aspect: deferredAspectFilter,
        query: deferredQuery,
        minRating: deferredMinRatingFilter,
        pickFlag: deferredPickFlagFilter,
      }),
    [
      allItems,
      contentKind,
      deferredAspectFilter,
      deferredMinRatingFilter,
      deferredPickFlagFilter,
      deferredQuery,
      deferredStatusFilter,
    ],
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

  useEffect(() => {
    selectedKeyRef.current = activeItem?.key ?? selectedKey;
  }, [activeItem?.key, selectedKey]);

  const selectTile = useCallback(
    (nextKey: string): void => {
      if (nextKey === (activeItem?.key ?? selectedKey)) {
        return;
      }
      if (
        inspectorDirtyRef.current &&
        typeof window !== 'undefined' &&
        !window.confirm(text.unsavedSwitchConfirm)
      ) {
        return;
      }
      setSelectedKey(nextKey);
    },
    [activeItem?.key, selectedKey, text.unsavedSwitchConfirm],
  );

  const visiblePhotoAssets = useMemo(
    () =>
      visibleItems
        .filter((entry) => entry.itemType !== 'series' && entry.asset !== null)
        .map((entry) => entry.asset!),
    [visibleItems],
  );
  const visibleItemsRef = useRef(visibleItems);
  const visiblePhotoAssetsRef = useRef(visiblePhotoAssets);
  useEffect(() => {
    visibleItemsRef.current = visibleItems;
  }, [visibleItems]);
  useEffect(() => {
    visiblePhotoAssetsRef.current = visiblePhotoAssets;
  }, [visiblePhotoAssets]);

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
      void client
        .getWorkContent(wid)
        .then((res) => {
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
        })
        .catch(() => {
          if (alive) {
            setFailedWorkIds((prev) => ({ ...prev, [wid]: true }));
          }
        });
    } else if (
      activeItem.itemType === 'raw' &&
      activeItem.asset !== null &&
      assetDetailById[activeItem.asset.id] === undefined
    ) {
      const aid = activeItem.asset.id;
      void client
        .assetDetail(aid)
        .then((res) => {
          if (!alive || !res.ok) {
            return;
          }
          setAssetDetailById((prev) => ({ ...prev, [aid]: res.value }));
        })
        .catch(() => undefined);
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
  const checkedKeySet = useMemo(() => new Set(validCheckedKeys), [validCheckedKeys]);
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

  const toggleCheckedKey = useCallback((key: string, shiftKey = false): void => {
    if (shiftKey && lastCheckedKeyRef.current !== null) {
      const list = visibleItemsRef.current;
      const startIdx = list.findIndex((it) => it.key === lastCheckedKeyRef.current);
      const endIdx = list.findIndex((it) => it.key === key);
      if (startIdx >= 0 && endIdx >= 0) {
        const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        const rangeKeys = list.slice(from, to + 1).map((it) => it.key);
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
  }, []);

  const handleSelectTile = useCallback(
    (key: string, shiftKey: boolean): void => {
      if (shiftKey) {
        toggleCheckedKey(key, true);
      }
      selectTile(key);
    },
    [selectTile, toggleCheckedKey],
  );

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

  const clearAssetFieldOverrides = useCallback(
    (assetId: string, targetFields: AssetPatchFieldSeq): void => {
      const currentMap = cullingFieldSeqRef.current.get(assetId);
      const keysToClear: AssetPatchField[] = [];
      for (const [k, s] of Object.entries(targetFields) as Array<[AssetPatchField, number]>) {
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
    },
    [],
  );

  const queueDepsRef = useRef({
    client,
    imageStore,
    onImported: props.onImported,
    refreshData,
    invalidateAssetDetails,
    loadFailedFallback: text.loadFailedFallback,
  });
  useEffect(() => {
    queueDepsRef.current = {
      client,
      imageStore,
      onImported: props.onImported,
      refreshData,
      invalidateAssetDetails,
      loadFailedFallback: text.loadFailedFallback,
    };
  });

  const getAssetPatchQueue = useCallback((): AssetPatchSaveQueue => {
    if (assetPatchQueueRef.current === null) {
      assetPatchQueueRef.current = createAssetPatchSaveQueue({
        saveAsset: (targetAssetId, targetPatch) =>
          queueDepsRef.current.client.saveAsset(targetAssetId, targetPatch),
        isAlive: () => aliveRef.current,
        onBatchCommitted: ({ assetId: targetId, patch: committedPatch, hasMoreRotationQueued }) => {
          if ('rotation' in committedPatch && !hasMoreRotationQueued) {
            queueDepsRef.current.imageStore?.invalidateAsset?.(targetId);
          }
        },
        onBatchFailed: ({ assetId: targetId, reqFields, result, alive }) => {
          if (!alive) {
            return;
          }
          clearAssetFieldOverrides(targetId, reqFields);
          setNotice({
            tone: 'error',
            text:
              result !== null && !result.ok
                ? explainStudioFailure(result)
                : queueDepsRef.current.loadFailedFallback,
          });
        },
        onQueueDrained: async ({ assetId: targetId, committedFields, needsRefresh, alive }) => {
          if (!needsRefresh) {
            return;
          }
          if (!alive) {
            void Promise.resolve(queueDepsRef.current.onImported()).catch(() => undefined);
            return;
          }
          queueDepsRef.current.invalidateAssetDetails([targetId]);
          await queueDepsRef.current.refreshData({ skipPages: true, skipWorkMeta: true });
          if (aliveRef.current) {
            clearAssetFieldOverrides(targetId, committedFields);
          }
          void Promise.resolve(queueDepsRef.current.onImported()).catch(() => undefined);
        },
      });
    }
    return assetPatchQueueRef.current;
  }, [clearAssetFieldOverrides]);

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
    const reqFields: AssetPatchFieldSeq = {};
    const seqMap = cullingFieldSeqRef.current.get(assetId) ?? {};
    const recordField = (field: AssetPatchField): void => {
      const nextSeq = ++nextCullingSeqRef.current;
      reqFields[field] = nextSeq;
      seqMap[field] = nextSeq;
    };
    if (patch.rating !== undefined && patch.rating !== null) recordField('rating');
    if (patch.pickFlag !== undefined && patch.pickFlag !== null) recordField('pickFlag');
    if (rotationOverride !== undefined) recordField('rotation');
    if ('focalPoint' in patch) recordField('focalPoint');
    cullingFieldSeqRef.current.set(assetId, seqMap);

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

    return getAssetPatchQueue().enqueue(assetId, patch, reqFields);
  };

  const handleUpdateAssetCulling = (assetId: string, patch: CullingPatch): void => {
    void handleSaveAssetPatch(assetId, patch);
  };

  const handleOpenLightbox = useCallback(
    (entries: readonly AssetSummaryView[], startIndex: number): void => {
      if (entries.length === 0) {
        return;
      }
      setLightboxState({
        entries: entries.map((asset) => ({ asset })),
        index: Math.max(0, Math.min(startIndex, entries.length - 1)),
      });
    },
    [],
  );

  const handleOpenGridItemDetail = useCallback(
    (item: UnifiedMediaItem): void => {
      if (item.itemType === 'series' && item.work !== null) {
        onOpenWork(item.work.id);
      } else if (item.asset !== null) {
        const photoAssets = visiblePhotoAssetsRef.current;
        const idx = photoAssets.findIndex((a) => a.id === item.asset?.id);
        handleOpenLightbox(photoAssets.length > 0 ? photoAssets : [item.asset], idx >= 0 ? idx : 0);
      }
    },
    [handleOpenLightbox, onOpenWork],
  );

  const handleOpenListItemAction = useCallback(
    (item: UnifiedMediaItem): void => {
      if (item.itemType === 'series' && item.work !== null) {
        onOpenWork(item.work.id);
      } else if (item.asset !== null) {
        handleOpenLightbox([item.asset], 0);
      }
    },
    [handleOpenLightbox, onOpenWork],
  );

  const handleRevealAsset = (relativePath: string): void => {
    if (!canRevealInFolder) {
      return;
    }
    void window.psbDesktop?.revealInFolder(relativePath).catch(() => undefined);
  };

  const handleRescanExif = (): void => {
    if (readOnly || rescanBusy || rescanBusyRef.current || effectiveAssets.length === 0) {
      return;
    }
    rescanBusyRef.current = true;
    setRescanBusy(true);
    setNotice(null);
    void client
      .rescanAssetsExif()
      .then(async (res) => {
        if (!aliveRef.current) {
          return;
        }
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
      })
      .catch(() => {
        if (aliveRef.current) {
          setNotice({ tone: 'error', text: text.loadFailedFallback });
        }
      })
      .finally(() => {
        rescanBusyRef.current = false;
        if (aliveRef.current) {
          setRescanBusy(false);
        }
      });
  };

  const handleCreateSingle = async (assetId: string): Promise<void> => {
    if (readOnly || busyAction || !libraryLoaded) {
      return;
    }
    if (busyActionRef.current) {
      return;
    }
    if (usageByAssetId[assetId]?.singleWorkId != null) {
      return;
    }
    busyActionRef.current = true;
    setBusyAction(true);
    setNotice(null);
    try {
      const res = await client.createWork({ kind: 'single', assetId });
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return;
      }
      if (urgentKind === 'raw') {
        handleSelectKindTab('all');
      }
      setNotice({
        tone: 'ok',
        text: text.createdSingleNotice,
      });
      await refreshData();
      try {
        await props.onImported();
      } catch {
        // 忽略外层刷新回调异常，确保按钮锁释放
      }
      if (aliveRef.current) {
        setSelectedKey(`work:${res.value.id}`);
      }
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
    } finally {
      busyActionRef.current = false;
      if (aliveRef.current) {
        setBusyAction(false);
      }
    }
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
    try {
      const res = await client.saveAsset(assetId, {
        text: nextText,
        locationName: nextLocation,
      });
      if (!aliveRef.current) {
        return res.ok;
      }
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return false;
      }
      invalidateAssetDetails([assetId]);
      await refreshData();
      void props.onImported();
      return true;
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
      return false;
    }
  };

  const handleSaveWorkMeta = async (
    workId: string,
    patch: Readonly<Record<string, unknown>>,
  ): Promise<boolean> => {
    if (readOnly) {
      return false;
    }
    try {
      const res = await client.saveWork(workId, patch);
      if (!aliveRef.current) {
        return res.ok;
      }
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return false;
      }
      const detail = await client.getWorkContent(workId).catch(() => null);
      if (aliveRef.current && detail !== null && detail.ok) {
        setWorkMetaById((prev) => ({
          ...prev,
          [workId]: parseWorkContentToMeta(workId, detail.value.frontmatter, detail.value.body),
        }));
      }
      await refreshData();
      void props.onImported();
      return true;
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
      return false;
    }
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
    try {
      const res = await client.saveCollection(collectionId, { workIds: nextIds });
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return;
      }
      await refreshData();
      void props.onImported();
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
    }
  };

  const resolveCheckedPhotoIds = async (): Promise<readonly string[]> => {
    const missingSeriesIds = checkedItems
      .filter(
        (it) =>
          it.itemType === 'series' && it.work !== null && workMetaById[it.work.id] === undefined,
      )
      .map((it) => it.work!.id);
    let extraMeta: Record<string, WorkMetaCacheEntry> = {};
    if (missingSeriesIds.length > 0 && typeof client.getWorkContent === 'function') {
      const fetched = await Promise.all(
        missingSeriesIds.map((wid) => client.getWorkContent(wid).catch(() => null)),
      );
      const next: Record<string, WorkMetaCacheEntry> = {};
      fetched.forEach((res, idx) => {
        const wid = missingSeriesIds[idx];
        if (res !== null && res.ok && wid !== undefined) {
          next[wid] = parseWorkContentToMeta(wid, res.value.frontmatter, res.value.body);
        }
      });
      if (Object.keys(next).length > 0) {
        extraMeta = next;
        if (aliveRef.current) {
          setWorkMetaById((prev) => ({ ...prev, ...next }));
        }
      }
    }
    const ids: string[] = [];
    for (const it of checkedItems) {
      if (it.itemType === 'series' && it.work !== null) {
        const meta = workMetaById[it.work.id] ?? extraMeta[it.work.id];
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

  const openCreateSeriesFromChecked = async (): Promise<void> => {
    if (readOnly || effectiveAssets.length === 0) {
      return;
    }
    const resolved = await resolveCheckedPhotoIds();
    if (!aliveRef.current) {
      return;
    }
    openCreateSeriesModal(resolved);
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
    if (
      readOnly ||
      createSeriesBusy ||
      createSeriesBusyRef.current ||
      seriesMemberDraft.length === 0
    ) {
      return;
    }
    const title = seriesTitleDraft.trim();
    if (countGraphemes(title) > 20) {
      return;
    }
    createSeriesBusyRef.current = true;
    setCreateSeriesBusy(true);
    setNotice(null);
    try {
      const created = await client.createWork({
        kind: 'series',
        members: seriesMemberDraft,
        coverAssetId: seriesMemberDraft[0] ?? null,
      });
      if (!aliveRef.current) {
        return;
      }
      if (!created.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(created) });
        return;
      }
      const newSeriesId = created.value.id;
      let titleError: string | null = null;
      if (title.length > 0) {
        const titleRes = await client.saveWork(newSeriesId, { title }).catch(() => null);
        if (aliveRef.current && titleRes !== null && !titleRes.ok) {
          titleError = explainStudioFailure(titleRes);
        }
      }

      let blocked = 0;
      let collectionError: string | null = null;
      if (!keepSinglesDraft && singleWorkIdsInSeriesDraft.length > 0) {
        const removableIds = singleWorkIdsInSeriesDraft.filter(
          (singleId) => (pageTitleListByWork[singleId]?.length ?? 0) === 0,
        );
        blocked += singleWorkIdsInSeriesDraft.length - removableIds.length;
        const deletedIds = new Set<string>();
        for (const singleId of removableIds) {
          const delRes = await client.deleteWork(singleId).catch(() => null);
          if (delRes !== null && delRes.ok) {
            deletedIds.add(singleId);
          } else {
            blocked += 1;
          }
        }
        if (deletedIds.size > 0) {
          for (const col of collections) {
            if (!col.workIds.some((id) => deletedIds.has(id))) {
              continue;
            }
            const nextIds: string[] = [];
            const seen = new Set<string>();
            for (const id of col.workIds) {
              const next = deletedIds.has(id) ? newSeriesId : id;
              if (!seen.has(next)) {
                seen.add(next);
                nextIds.push(next);
              }
            }
            try {
              const colRes = await client.saveCollection(col.id, { workIds: nextIds });
              if (aliveRef.current && !colRes.ok && collectionError === null) {
                collectionError = explainStudioFailure(colRes);
              }
            } catch {
              // 忽略单个合集更新异常，继续处理其余合集
            }
          }
        }
      }

      if (!aliveRef.current) {
        return;
      }
      setCreateSeriesOpen(false);
      setCheckedKeys([]);
      lastCheckedKeyRef.current = null;
      setSelectedKey(`work:${newSeriesId}`);
      await refreshData();
      await Promise.resolve(props.onImported()).catch(() => undefined);
      if (!aliveRef.current) {
        return;
      }
      if (blocked > 0) {
        setNotice({
          tone: 'error',
          text: copy.media.createSeriesPartialRemoveWarn.replace('{count}', String(blocked)),
        });
      } else if (titleError !== null) {
        setNotice({ tone: 'error', text: titleError });
      } else if (collectionError !== null) {
        setNotice({ tone: 'error', text: collectionError });
      } else {
        onOpenWork(newSeriesId);
      }
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
    } finally {
      createSeriesBusyRef.current = false;
      if (aliveRef.current) {
        setCreateSeriesBusy(false);
      }
    }
  };

  const handleConfirmDeleteWork = async (): Promise<void> => {
    if (readOnly || deleteTarget === null || busyAction || busyActionRef.current) {
      return;
    }
    const targetWorkId = deleteTarget.workId;
    const targetKey = `work:${targetWorkId}`;
    const targetMode = deleteTarget.mode;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await client.deleteWork(targetWorkId);
      if (!aliveRef.current) {
        return;
      }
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
      const deletedMeta = workMetaById[targetWorkId];
      const fallbackAssetKey =
        targetMode === 'demote-single' && deletedMeta?.assetId
          ? `asset:${deletedMeta.assetId}`
          : null;
      setDeleteTarget(null);
      setDeleteBlockedPaths([]);
      setSelectedKey(fallbackAssetKey);
      setCheckedKeys((prev) => prev.filter((key) => key !== targetKey));
      if (lastCheckedKeyRef.current === targetKey) {
        lastCheckedKeyRef.current = null;
      }
      setWorkMetaById((prev) => {
        if (!(targetWorkId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[targetWorkId];
        return next;
      });
      setNotice({
        tone: 'ok',
        text:
          targetMode === 'demote-single' ? text.demotedSingleNotice : text.dissolvedSeriesNotice,
      });
      await refreshData();
      void props.onImported();
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
        setDeleteTarget(null);
        setDeleteBlockedPaths([]);
      }
    } finally {
      busyActionRef.current = false;
      if (aliveRef.current) {
        setBusyAction(false);
      }
    }
  };

  // 批量操作栏逻辑
  const handleBatchAssetsPatch = async (patch: {
    readonly rating?: AssetRatingView;
    readonly pickFlag?: AssetPickFlagView;
    readonly locationName?: Readonly<Record<string, string>>;
    readonly text?: Readonly<Record<string, string>>;
  }): Promise<boolean> => {
    if (readOnly || checkedPhotoIdsForSeries.length === 0 || busyAction || busyActionRef.current) {
      return false;
    }
    busyActionRef.current = true;
    setBusyAction(true);
    setNotice(null);
    try {
      const resolvedIds = await resolveCheckedPhotoIds();
      const res = await client.batchUpdateAssets({
        ids: resolvedIds,
        ...patch,
      });
      if (!aliveRef.current) {
        return res.ok;
      }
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
      invalidateAssetDetails(res.value.updatedIds.length > 0 ? res.value.updatedIds : resolvedIds);
      await refreshData({ skipPages: true, skipWorkMeta: true });
      void props.onImported();
      return true;
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
      return false;
    } finally {
      busyActionRef.current = false;
      if (aliveRef.current) {
        setBusyAction(false);
      }
    }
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
    if (ok && aliveRef.current) {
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
    if (
      readOnly ||
      !libraryLoaded ||
      assetIds.length === 0 ||
      busyAction ||
      busyActionRef.current
    ) {
      return;
    }
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await client.batchCreateWorks({ mode: 'single', assetIds });
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return;
      }
      setCheckedKeys([]);
      lastCheckedKeyRef.current = null;
      setNotice({
        tone: 'ok',
        text: messages.culling.batchWorksSummary
          .replace('{created}', String(res.value.createdIds.length))
          .replace('{skipped}', String(res.value.skippedAssetIds.length)),
      });
      await refreshData();
      await Promise.resolve(props.onImported()).catch(() => undefined);
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
    } finally {
      busyActionRef.current = false;
      if (aliveRef.current) {
        setBusyAction(false);
      }
    }
  };

  const handleBatchRemoveCollection = async (collectionId: string): Promise<void> => {
    if (
      readOnly ||
      collectionId.length === 0 ||
      checkedWorkItems.length === 0 ||
      busyAction ||
      busyActionRef.current
    ) {
      return;
    }
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const workIds = checkedWorkItems
        .map((it) => it.work?.id)
        .filter((id): id is string => id !== undefined);
      const res = await client.removeFromCollection({ collectionId, workIds });
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return;
      }
      setCheckedKeys([]);
      lastCheckedKeyRef.current = null;
      setNotice({
        tone: 'ok',
        text: messages.culling.batchRemovedSummary.replace(
          '{count}',
          String(res.value.removedIds.length),
        ),
      });
      await refreshData();
      void props.onImported();
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
    } finally {
      busyActionRef.current = false;
      if (aliveRef.current) {
        setBusyAction(false);
      }
    }
  };

  const handleBatchAssignCollection = async (collectionId: string): Promise<void> => {
    if (
      readOnly ||
      collectionId.length === 0 ||
      checkedWorkItems.length === 0 ||
      busyAction ||
      busyActionRef.current
    ) {
      return;
    }
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const workIds = checkedWorkItems
        .map((it) => it.work?.id)
        .filter((id): id is string => id !== undefined);
      const res = await client.assignTopic({ collectionId, mode: 'works', ids: workIds });
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return;
      }
      setCheckedKeys([]);
      lastCheckedKeyRef.current = null;
      setNotice({ tone: 'ok', text: copy.common.saved });
      await refreshData();
      void props.onImported();
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: text.loadFailedFallback });
      }
    } finally {
      busyActionRef.current = false;
      if (aliveRef.current) {
        setBusyAction(false);
      }
    }
  };

  const handleBatchToggleWithdrawn = async (): Promise<void> => {
    if (readOnly || checkedWorkItems.length === 0 || busyAction || busyActionRef.current) {
      return;
    }
    const nextWithdrawn = !checkedAllWithdrawn;
    busyActionRef.current = true;
    setBusyAction(true);
    let succeededCount = 0;
    const failedKeys: string[] = [];
    let firstFailure: Parameters<typeof explainStudioFailure>[0] | null = null;
    try {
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
      if (!aliveRef.current) {
        return;
      }
      setCheckedKeys(failedKeys);
      if (failedKeys.length === 0) {
        lastCheckedKeyRef.current = null;
      }
      if (firstFailure !== null && succeededCount > 0) {
        setNotice({
          tone: 'error',
          text: interpolate(text.batchWithdrawnPartial, {
            succeeded: succeededCount,
            failed: failedKeys.length,
            reason: explainStudioFailure(firstFailure),
          }),
        });
      } else if (firstFailure !== null) {
        setNotice({ tone: 'error', text: explainStudioFailure(firstFailure) });
      } else if (succeededCount > 0) {
        setNotice({
          tone: 'ok',
          text: interpolate(nextWithdrawn ? text.batchWithdrawnDone : text.batchPublishedDone, {
            count: succeededCount,
          }),
        });
      }
      if (succeededCount > 0) {
        await refreshData();
        void props.onImported();
      }
    } finally {
      busyActionRef.current = false;
      if (aliveRef.current) {
        setBusyAction(false);
      }
    }
  };

  const resetFilters = useCallback((): void => {
    setUrgentKind('all');
    prevPropKindRef.current = 'all';
    setStatusFilter('all');
    setAspectFilter('all');
    setMinRatingFilter(0);
    setPickFlagFilter('all');
    setQuery('');
    startTransition(() => {
      setContentKind('all');
    });
    onTabChange('all');
  }, [onTabChange]);

  const hasVisibleFilters =
    contentKind !== 'all' ||
    statusFilter !== 'all' ||
    aspectFilter !== 'all' ||
    minRatingFilter !== 0 ||
    pickFlagFilter !== 'all' ||
    query.trim().length > 0;

  const isZeroDataEmpty = allItems.length === 0 && libraryLoadError === null;

  const kindTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: urgentKind,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${lang}:${String(initialHydrated)}:${allItems.length}:${singleCount}:${seriesCount}:${rawCount}`,
  });

  const viewModeFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: urgentViewMode,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: lang,
  });

  const inspectorActionsRef = useRef({
    handleCreateSingle,
    handleRevealAsset,
    handleSaveAssetMeta,
    handleSaveAssetPatch,
    handleSaveWorkMeta,
    handleToggleWorkCollection,
    handleUpdateAssetCulling,
  });
  useEffect(() => {
    inspectorActionsRef.current = {
      handleCreateSingle,
      handleRevealAsset,
      handleSaveAssetMeta,
      handleSaveAssetPatch,
      handleSaveWorkMeta,
      handleToggleWorkCollection,
      handleUpdateAssetCulling,
    };
  });
  const stableCreateSingle = useCallback(
    (assetId: string) => inspectorActionsRef.current.handleCreateSingle(assetId),
    [],
  );
  const stableOpenSwapPhoto = useCallback((workId: string, currentAssetId: string | null) => {
    setSwapPhotoTarget({ workId, currentAssetId });
  }, []);
  const stableRequestDeleteWork = useCallback(
    (workId: string, mode: 'demote-single' | 'dissolve-series', workTitle: string) => {
      setDeleteBlockedPaths([]);
      setDeleteTarget({ workId, mode, workTitle });
    },
    [],
  );
  const stableRevealAsset = useCallback(
    (relativePath: string) => inspectorActionsRef.current.handleRevealAsset(relativePath),
    [],
  );
  const stableSaveAssetMeta = useCallback(
    (assetId: string, locationText: string, captionText: string) =>
      inspectorActionsRef.current.handleSaveAssetMeta(assetId, locationText, captionText),
    [],
  );
  const stableSaveAssetPatch = useCallback(
    (assetId: string, patch: SaveAssetPatch) =>
      inspectorActionsRef.current.handleSaveAssetPatch(assetId, patch),
    [],
  );
  const stableSaveWorkMeta = useCallback(
    (workId: string, patch: Readonly<Record<string, unknown>>) =>
      inspectorActionsRef.current.handleSaveWorkMeta(workId, patch),
    [],
  );
  const stableToggleWorkCollection = useCallback(
    (workId: string, collectionId: string, member: boolean) =>
      inspectorActionsRef.current.handleToggleWorkCollection(workId, collectionId, member),
    [],
  );
  const stableUpdateCulling = useCallback(
    (assetId: string, patch: CullingPatch) =>
      inspectorActionsRef.current.handleUpdateAssetCulling(assetId, patch),
    [],
  );
  const inspectorLocales = useMemo(
    () => props.locales ?? loadedLocales,
    [loadedLocales, props.locales],
  );

  return (
    <div
      className="media-browse-pane"
      data-media-kind={urgentKind}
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
              aria-selected={urgentKind === tab.id}
              className="media-seg-btn"
              data-media-kind={tab.id}
              data-psb={`media-tab-${tab.id}`}
              key={tab.id}
              onClick={() => handleSelectKindTab(tab.id)}
              role="tab"
              type="button"
            >
              <span>{tab.label}</span>
              <span aria-busy={!initialHydrated ? 'true' : undefined} className="media-seg-cnt num">
                {initialHydrated ? tab.count : '—'}
              </span>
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
              if (readOnly || activeItem === null || focusBusy || focusBusyRef.current) {
                return;
              }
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
                return;
              }
              focusBusyRef.current = true;
              setFocusBusy(true);
              void setCollabFocus(payload)
                .then((res) => {
                  if (!aliveRef.current) {
                    return;
                  }
                  if (res.ok) {
                    setNotice({ tone: 'ok', text: text.focusUpdated });
                  } else {
                    setNotice({ tone: 'error', text: explainStudioFailure(res) });
                  }
                })
                .catch(() => {
                  if (aliveRef.current) {
                    setNotice({ tone: 'error', text: text.loadFailedFallback });
                  }
                })
                .finally(() => {
                  focusBusyRef.current = false;
                  if (aliveRef.current) {
                    setFocusBusy(false);
                  }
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
            onClick={() => void openCreateSeriesFromChecked()}
            type="button"
          >
            <SeriesIcon size={16} />
            <span>{text.newSeries}</span>
          </button>

          <a
            className={
              validCheckedKeys.length > 0 ||
              allItems.length === 0 ||
              (inspectorDirty && !inspectorCollapsed)
                ? 'btn btn-with-icon'
                : 'btn btn-primary btn-with-icon'
            }
            data-psb="media-import-link"
            href={routeToHash('import')}
          >
            <ImportIcon size={16} />
            <span>{copy.media.importAction}</span>
          </a>

          {!isZeroDataEmpty ? (
            <Tooltip content={text.toggleInspectorAria}>
              <button
                aria-label={text.toggleInspectorAria}
                aria-pressed={inspectorCollapsed}
                className="pane-fold-btn"
                data-psb="media-fold-inspector"
                onClick={() => setInspectorCollapsed((prev) => !prev)}
                type="button"
              >
                <PanelRightIcon size={16} />
              </button>
            </Tooltip>
          ) : null}
        </div>
      </div>

      {readOnly ? (
        <div className="media-readonly-banner" data-psb="media-readonly-banner" role="status">
          <span>{copy.common.readonlyBanner}</span>
        </div>
      ) : null}

      {libraryLoadError !== null ? (
        <div
          className="media-notice-banner"
          data-psb="media-load-error"
          data-tone="error"
          role="alert"
        >
          <span>{libraryLoadError}</span>
          <button
            className="btn btn-sm btn-with-icon"
            data-psb="media-load-retry"
            disabled={retryingLoad}
            onClick={() => void handleRetryLoad()}
            type="button"
          >
            <RefreshIcon size={14} />
            <span>{text.retryLoadBtn}</span>
          </button>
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
      <div
        className="media-workspace"
        data-empty={isZeroDataEmpty ? 'true' : undefined}
        data-right-collapsed={String(inspectorCollapsed || isZeroDataEmpty)}
      >
        <section aria-label={text.listRegionAria} className="media-stage-col">
          {/* 第二行：搜索 + 状态/画幅双下拉 + 网格/列表视图切换（0 照片空态隐藏筛选条避免视觉噪音） */}
          {!isZeroDataEmpty ? (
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
                <Select
                  className="media-filter-select"
                  dataPsb="media-filter-status"
                  disabled={urgentKind === 'raw'}
                  label={text.statusFilterAria}
                  onValueChange={(nextValue) => setStatusFilter(nextValue as UnifiedStatusFilter)}
                  options={[
                    { value: 'all', label: text.statusAll },
                    { value: 'public', label: text.statusPublic },
                    { value: 'withdrawn', label: text.statusHidden },
                  ]}
                  size="sm"
                  value={statusFilter}
                  variant="pill"
                />

                <Select
                  className="media-filter-select"
                  dataPsb="media-filter-aspect"
                  label={text.aspectFilterAria}
                  onValueChange={(nextValue) => setAspectFilter(nextValue as UnifiedAspectFilter)}
                  options={[
                    { value: 'all', label: text.aspectAll },
                    { value: 'land', label: text.aspectLand },
                    { value: 'port', label: text.aspectPort },
                    { value: 'square', label: text.aspectSquare },
                  ]}
                  size="sm"
                  value={aspectFilter}
                  variant="pill"
                />

                <Select
                  className="media-filter-select"
                  dataPsb="media-filter-rating"
                  label={messages.culling.ratingLabel}
                  onValueChange={(nextValue) =>
                    setMinRatingFilter(Number(nextValue) as UnifiedMinRatingFilter)
                  }
                  options={[
                    { value: '0', label: messages.culling.filterRatingAll },
                    { value: '3', label: messages.culling.filterRating3Plus },
                    { value: '4', label: messages.culling.filterRating4Plus },
                    { value: '5', label: messages.culling.filterRating5 },
                  ]}
                  size="sm"
                  value={String(minRatingFilter)}
                  variant="pill"
                />

                <Select
                  className="media-filter-select"
                  dataPsb="media-filter-flag"
                  label={messages.culling.pickLabel}
                  onValueChange={(nextValue) =>
                    setPickFlagFilter(nextValue as UnifiedPickFlagFilter)
                  }
                  options={[
                    { value: 'all', label: messages.culling.filterFlagAll },
                    { value: 'picked', label: messages.culling.filterFlagPicked },
                    { value: 'not-rejected', label: messages.culling.filterFlagNotRejected },
                    { value: 'rejected', label: messages.culling.filterFlagRejected },
                    { value: 'unflagged', label: messages.culling.filterFlagUnflagged },
                  ]}
                  size="sm"
                  value={pickFlagFilter}
                  variant="pill"
                />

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
                  <Tooltip content={text.viewGrid}>
                    <button
                      aria-label={text.viewGrid}
                      aria-pressed={urgentViewMode === 'grid'}
                      className="icon-btn"
                      data-media-view="grid"
                      data-psb="media-view-grid"
                      onClick={() => handleSelectViewMode('grid')}
                      type="button"
                    >
                      <GridIcon size={16} />
                    </button>
                  </Tooltip>
                  <Tooltip content={text.viewList}>
                    <button
                      aria-label={text.viewList}
                      aria-pressed={urgentViewMode === 'list'}
                      className="icon-btn"
                      data-media-view="list"
                      data-psb="media-view-list"
                      onClick={() => handleSelectViewMode('list')}
                      type="button"
                    >
                      <ListIcon size={16} />
                    </button>
                  </Tooltip>
                </div>
              </div>
            </div>
          ) : null}

          <div className="media-scroll">
            <MediaItemsViewport
              activeKey={activeItem?.key ?? null}
              allItemsCount={allItems.length}
              checkedKeySet={checkedKeySet}
              hasVisibleFilters={hasVisibleFilters}
              onOpenDetail={handleOpenGridItemDetail}
              onOpenListAction={handleOpenListItemAction}
              onResetFilters={resetFilters}
              onSelect={handleSelectTile}
              onToggleCheck={toggleCheckedKey}
              selecting={validCheckedKeys.length > 0}
              text={text}
              viewMode={renderedViewMode}
              visibleItems={visibleItems}
            />
          </div>
        </section>

        {!isZeroDataEmpty ? (
          <MemoMediaInspectorPane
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
            libraryLoaded={libraryLoaded}
            onCreateSingle={stableCreateSingle}
            onDirtyChange={handleInspectorDirtyChange}
            onOpenLightbox={handleOpenLightbox}
            onOpenSwapPhoto={stableOpenSwapPhoto}
            onOpenWorkEditor={onOpenWork}
            onRequestDeleteWork={stableRequestDeleteWork}
            onRevealAsset={stableRevealAsset}
            onSaveAssetMeta={stableSaveAssetMeta}
            onSaveAssetPatch={stableSaveAssetPatch}
            onSaveWorkMeta={stableSaveWorkMeta}
            onToggleWorkCollection={stableToggleWorkCollection}
            onUpdateCulling={stableUpdateCulling}
            locales={inspectorLocales}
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
        ) : null}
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
            onClick={() => void openCreateSeriesFromChecked()}
            type="button"
          >
            {text.batchCreateSeries}
          </button>

          {checkedRawItems.length > 0 ? (
            <button
              className="btn btn-sm"
              data-psb="batch-create-singles"
              disabled={readOnly || !libraryLoaded || busyAction}
              onClick={() => void handleBatchSingles()}
              type="button"
            >
              {text.batchExhibitSingles}
            </button>
          ) : null}

          {checkedWorkItems.length > 0 && collections.length > 0 ? (
            <>
              <Select
                className="batch-col-select"
                dataPsb="batch-assign-collection"
                disabled={readOnly || busyAction}
                label={text.batchAssignColAria}
                onValueChange={(cid) => {
                  if (cid.length > 0) {
                    void handleBatchAssignCollection(cid);
                  }
                }}
                options={collections.map((c) => ({
                  value: c.id,
                  label: c.parentId !== null ? `└ ${c.name}` : c.name,
                }))}
                placeholder={text.batchAssignColPlaceholder}
                size="sm"
                value=""
                variant="pill"
              />

              <Select
                className="batch-col-select"
                dataPsb="batch-remove-collection"
                disabled={readOnly || busyAction}
                label={messages.culling.batchRemoveCollection}
                onValueChange={(cid) => {
                  if (cid.length > 0) {
                    void handleBatchRemoveCollection(cid);
                  }
                }}
                options={collections.map((c) => ({
                  value: c.id,
                  label: c.parentId !== null ? `└ ${c.name}` : c.name,
                }))}
                placeholder={messages.culling.batchRemoveCollection}
                size="sm"
                value=""
                variant="pill"
              />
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
            onClick={() => {
              setCheckedKeys([]);
              lastCheckedKeyRef.current = null;
            }}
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
                if (!busyAction) {
                  setBatchMetaOpen(false);
                }
              }}
              onClick={(event) => {
                const startedInside = batchMetaPointerInsideRef.current;
                batchMetaPointerInsideRef.current = false;
                if (!busyAction && !startedInside && event.target === event.currentTarget) {
                  setBatchMetaOpen(false);
                }
              }}
              onMouseDown={(event) => {
                batchMetaPointerInsideRef.current = event.target !== event.currentTarget;
              }}
              onPointerCancel={() => {
                batchMetaPointerInsideRef.current = false;
              }}
              onPointerDown={(event) => {
                batchMetaPointerInsideRef.current = event.target !== event.currentTarget;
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
                    disabled={readOnly || batchClearLocation || busyAction}
                    id="batch-meta-location"
                    onChange={(event) => setBatchLocationDraft(event.target.value)}
                    placeholder={messages.culling.batchLocationPlaceholder}
                    type="text"
                    value={batchLocationDraft}
                  />
                  <div className="psb-cull-toggle">
                    <Switch
                      checked={batchClearLocation}
                      dataPsb="batch-meta-clear-location"
                      disabled={readOnly || busyAction}
                      label={messages.culling.batchMetaClearLocation}
                      onCheckedChange={setBatchClearLocation}
                    />
                  </div>
                  <label className="insp-label" htmlFor="batch-meta-caption">
                    {messages.culling.batchCaptionLabel}
                  </label>
                  <textarea
                    className="field-textarea"
                    data-psb="batch-meta-caption"
                    disabled={readOnly || busyAction}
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
          readOnly={readOnly}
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
            if (readOnly || busyAction || busyActionRef.current) {
              return;
            }
            busyActionRef.current = true;
            setBusyAction(true);
            void handleSaveWorkMeta(swapPhotoTarget.workId, { assetId: nextAssetId })
              .catch(() => undefined)
              .finally(() => {
                busyActionRef.current = false;
                if (aliveRef.current) {
                  setBusyAction(false);
                  setSwapPhotoTarget(null);
                }
              });
          }}
          readOnly={readOnly}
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
          readOnly={readOnly}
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
            const startedInside = trashModalPointerInsideRef.current;
            trashModalPointerInsideRef.current = false;
            if (!startedInside && event.target === event.currentTarget && !trashTarget.deleting) {
              setTrashTarget(null);
            }
          }}
          onMouseDown={(event) => {
            trashModalPointerInsideRef.current = event.target !== event.currentTarget;
          }}
          onPointerCancel={() => {
            trashModalPointerInsideRef.current = false;
          }}
          onPointerDown={(event) => {
            trashModalPointerInsideRef.current = event.target !== event.currentTarget;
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
                        <span>{text.trashRefKinds[ref.kind] ?? ref.kind}</span>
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
