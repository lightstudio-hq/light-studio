import { useContext, useEffect, useRef, useState } from 'react';
import type { DragEvent, FormEvent, KeyboardEvent, ReactElement } from 'react';
import {
  BookmarkIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  FolderIcon,
  HistoryRestoreIcon,
  LayersIcon,
  PhotoIcon,
  PlusIcon,
  SeriesIcon,
  SwapIcon,
  Switch,
  Tooltip,
  TrashIcon,
  ZoomInIcon,
  formatDimensions,
  useFluidTabIndicator,
  useScrollEdgeFade,
} from '@psb/ui-kit';

import {
  formatLocaleList,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import { BEFORE_ROUTE_CHANGE, workEditorHash } from '../../app/router.js';
import { localeDisplayName } from '../../components/site-locales-model.js';
import { StudioClientContext } from '../../data/context.js';
import type {
  AssetDetailPayload,
  AssetSummaryView,
  CollectionSummaryView,
  SaveAssetPatch,
} from '../../data/types.js';
import {
  buildExifRows,
  dedupeExifExtraParams,
  fileNameOf,
  formatExifTimestamp,
  formatMiddleEllipsis,
  pickLocalizedText,
} from '../library/library-filter.js';
import type { ExifDisplayFieldKey } from '../library/library-filter.js';
import { u3Copy } from '../library/u3-copy.js';
import { moveMember } from '../series-editor/series-editor-model.js';
import { CullingToolbar, type CullingPatch } from './CullingControls.js';
import { FocalPointEditor, PhotoRotationBar } from './MediaAdjustmentControls.js';
import {
  focalPointToObjectPosition,
  reorderMembersByDrop,
  type DropInsertPosition,
} from './media-adjustments-model.js';
import { MediaThumbImage } from './MediaModals.js';
import { countGraphemes, readLocalizedMap, readNestedLocalizedMap } from './media-unified-model.js';
import type {
  UnifiedMediaItem,
  WorkCustomFieldItem,
  WorkMetaCacheEntry,
} from './media-unified-model.js';

export interface MediaInspectorPaneProps {
  readonly item: UnifiedMediaItem | null;
  readonly assetById: ReadonlyMap<string, AssetSummaryView>;
  readonly workMeta: WorkMetaCacheEntry | null;
  readonly workMetaLoading: boolean;
  readonly assetDetail: AssetDetailPayload | null;
  readonly collections: readonly CollectionSummaryView[];
  readonly pageTitleListByWork: Readonly<Record<string, readonly string[]>>;
  readonly sourceLocale: string;
  readonly locales?: readonly string[];
  readonly readOnly: boolean;
  readonly canRevealInFolder: boolean;
  readonly busyAction: boolean;
  readonly libraryLoaded?: boolean;
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly onOpenLightbox: (entries: readonly AssetSummaryView[], startIndex: number) => void;
  readonly onRevealAsset: (relativePath: string) => void;
  readonly onCreateSingle: (assetId: string) => Promise<void>;
  readonly onSaveAssetMeta: (
    assetId: string,
    locationText: string,
    captionText: string,
  ) => Promise<boolean>;
  readonly onSaveWorkMeta: (
    workId: string,
    patch: Readonly<Record<string, unknown>>,
  ) => Promise<boolean>;
  readonly onToggleWorkCollection: (
    workId: string,
    collectionId: string,
    member: boolean,
  ) => Promise<void>;
  readonly onOpenSwapPhoto: (workId: string, currentAssetId: string | null) => void;
  readonly onOpenWorkEditor: (workId: string) => void;
  readonly onUpdateCulling?: ((assetId: string, patch: CullingPatch) => void) | undefined;
  readonly onSaveAssetPatch?:
    ((assetId: string, patch: SaveAssetPatch) => Promise<boolean> | void) | undefined;
  readonly onRequestDeleteWork: (
    workId: string,
    mode: 'demote-single' | 'dissolve-series',
    workTitle: string,
  ) => void;
}

const EXIF_LABEL_KEYS: Readonly<
  Record<
    ExifDisplayFieldKey,
    'capturedAt' | 'camera' | 'lens' | 'focalLength' | 'aperture' | 'shutter' | 'iso'
  >
> = {
  capturedAt: 'capturedAt',
  camera: 'camera',
  lens: 'lens',
  focalLength: 'focalLength',
  aperture: 'aperture',
  shutter: 'shutter',
  iso: 'iso',
};

interface InspectorText {
  readonly exifDetailsSummary: string;
  readonly sourceFile: string;
  readonly resolution: string;
  readonly format: string;
  readonly aspect: string;
  readonly unknownDim: string;
  readonly aspectLand: string;
  readonly aspectPort: string;
  readonly aspectSquare: string;
  readonly viewLargePhoto: string;
  readonly unexhibitedRawPill: string;
  readonly exhibitAsSingle: string;
  readonly rawFooterNote: string;
  readonly saveFailed: string;
  readonly unsavedEdits: string;
  readonly autoSaved: string;
  readonly swapPhoto: string;
  readonly seriesStripAria: string;
  readonly seriesMemberCardTitle: string;
  readonly noSceneNote: string;
  readonly editThisPhoto: string;
  readonly seriesPill: string;
  readonly singleWorkPill: string;
  readonly editSeriesAndPhotos: string;
  readonly seriesTitleLabel: string;
  readonly titleLabel: string;
  readonly seriesStoryLabel: string;
  readonly descriptionLabel: string;
  readonly seriesStoryPlaceholder: string;
  readonly singleStoryPlaceholder: string;
  readonly customFieldsLabel: string;
  readonly addFieldBtn: string;
  readonly customFieldsHint: string;
  readonly fieldLabelPlaceholder: string;
  readonly fieldValuePlaceholder: string;
  readonly removeFieldBtn: string;
  readonly collectionsMultiLabel: string;
  readonly noCollectionsYet: string;
  readonly hideFromSiteTitle: string;
  readonly hideSeriesDesc: string;
  readonly hideSingleDesc: string;
  readonly undoEdits: string;
  readonly saveBtn: string;
  readonly detailEditorLink: string;
  readonly usedInPages: string;
  readonly moreActions: string;
  readonly membersLabel: string;
  readonly membersCount: string;
  readonly coverLabel: string;
  readonly dissolveSeries: string;
  readonly demoteToRaw: string;
  readonly noSelectionEmpty: string;
  readonly coverBadgeShort: string;
  readonly setCoverBtn: string;
  readonly coverPinnedBtn: string;
  readonly coverAutoBtn: string;
  readonly moveMemberEarlier: string;
  readonly moveMemberLater: string;
  readonly sceneNoteLabel: string;
  readonly sceneNotePlaceholder: string;
  readonly saveSceneNoteBtn: string;
  readonly rawTitleLabel: string;
  readonly rawTitlePlaceholder: string;
  readonly leaveConfirm: string;
  readonly overLimitOtherLocales: string;
  readonly copyFilenameAria: string;
  readonly copiedFilenameAria: string;
}

const INSPECTOR_TEXT: Readonly<Record<Locale, InspectorText>> = {
  'zh-CN': {
    exifDetailsSummary: '文件信息',
    sourceFile: '对应原图',
    resolution: '分辨率',
    format: '格式',
    aspect: '画幅',
    unknownDim: '未知',
    aspectLand: '横图',
    aspectPort: '竖图',
    aspectSquare: '方图',
    viewLargePhoto: '查看大图',
    unexhibitedRawPill: '未展出原图',
    exhibitAsSingle: '作为单图展出',
    rawFooterNote: '原始照片文件保留在项目目录内，可转为单图或打包进组照展出',
    saveFailed: '保存失败',
    unsavedEdits: '待保存改动',
    autoSaved: '已自动保存',
    swapPhoto: '更换照片',
    seriesStripAria: '组内照片预览',
    seriesMemberCardTitle: '第 {index}/{total} 张 · {name}',
    noSceneNote: '暂无组内单张附注，点下方「编辑此张」可补充说明或调整顺序',
    editThisPhoto: '编辑此张',
    seriesPill: '组照 · {count} 张',
    singleWorkPill: '单图作品',
    editSeriesAndPhotos: '编辑组照与单张内容',
    seriesTitleLabel: '组照标题',
    titleLabel: '标题',
    seriesStoryLabel: '整组简介',
    descriptionLabel: '说明',
    seriesStoryPlaceholder: '写一段这组照片的故事…',
    singleStoryPlaceholder: '写一句拍摄时的故事或记忆…',
    customFieldsLabel: '自定义文字栏',
    addFieldBtn: '新增一栏',
    customFieldsHint: '可补充拍摄年份、器材或地点',
    fieldLabelPlaceholder: '栏名',
    fieldValuePlaceholder: '内容',
    removeFieldBtn: '删除此栏',
    collectionsMultiLabel: '所属合集（可多选）',
    noCollectionsYet: '尚未创建合集，可在「合集管理」新建',
    hideFromSiteTitle: '暂不公开',
    hideSeriesDesc: '开启后在展示站中暂时隐藏整组',
    hideSingleDesc: '开启后在展示站中暂时隐藏',
    undoEdits: '撤销修改',
    saveBtn: '保存',
    detailEditorLink: '精编详情',
    usedInPages: '被页面引用',
    moreActions: '更多操作',
    membersLabel: '成员数',
    membersCount: '{count} 张',
    coverLabel: '当前封面',
    dissolveSeries: '解散整组…',
    demoteToRaw: '退回为未展出原片',
    noSelectionEmpty: '当前筛选下暂无选中内容',
    coverBadgeShort: '封面',
    setCoverBtn: '设为封面',
    coverPinnedBtn: '当前封面',
    coverAutoBtn: '自动随第 1 张',
    moveMemberEarlier: '前移此张',
    moveMemberLater: '后移此张',
    sceneNoteLabel: '单帧场景附注',
    sceneNotePlaceholder: '填写这张照片的场景附注…',
    saveSceneNoteBtn: '保存附注',
    rawTitleLabel: '照片标题',
    rawTitlePlaceholder: '填写这张照片的标题…',
    leaveConfirm: '右侧面板还有未保存的更改，确定离开当前页面？',
    overLimitOtherLocales: '以下语言的标题超出 20 字上限：{locales}',
    copyFilenameAria: '复制原图文件名',
    copiedFilenameAria: '已复制文件名',
  },
  'zh-TW': {
    exifDetailsSummary: '檔案資訊',
    sourceFile: '對應原片',
    resolution: '解析度',
    format: '格式',
    aspect: '畫幅',
    unknownDim: '未知',
    aspectLand: '橫圖',
    aspectPort: '直圖',
    aspectSquare: '方圖',
    viewLargePhoto: '檢視大圖',
    unexhibitedRawPill: '未展出原片',
    exhibitAsSingle: '作為單圖展出',
    rawFooterNote: '原始照片檔案保留在專案目錄內，可轉為單圖或打包進組照展出',
    saveFailed: '儲存失敗',
    unsavedEdits: '待儲存改動',
    autoSaved: '已自動儲存',
    swapPhoto: '更換照片',
    seriesStripAria: '組內照片預覽',
    seriesMemberCardTitle: '第 {index}/{total} 張 · {name}',
    noSceneNote: '暫無組內單張附註，點下方「編輯此張」可補充說明或調整順序',
    editThisPhoto: '編輯此張',
    seriesPill: '組照 · {count} 張',
    singleWorkPill: '單圖作品',
    editSeriesAndPhotos: '編輯組照與單張內容',
    seriesTitleLabel: '組照標題',
    titleLabel: '標題',
    seriesStoryLabel: '整組簡介',
    descriptionLabel: '說明',
    seriesStoryPlaceholder: '寫一段這組照片的故事…',
    singleStoryPlaceholder: '寫一句拍攝時的故事或記憶…',
    customFieldsLabel: '自訂文字欄',
    addFieldBtn: '新增一欄',
    customFieldsHint: '可補充拍攝年份、器材或地點',
    fieldLabelPlaceholder: '欄名',
    fieldValuePlaceholder: '內容',
    removeFieldBtn: '刪除此欄',
    collectionsMultiLabel: '所屬合集（可多選）',
    noCollectionsYet: '尚未建立合集，可在「合集管理」新建',
    hideFromSiteTitle: '暫不公開',
    hideSeriesDesc: '開啟後在展示站中暫時隱藏整組',
    hideSingleDesc: '開啟後在展示站中暫時隱藏',
    undoEdits: '復原修改',
    saveBtn: '儲存',
    detailEditorLink: '精編詳情',
    usedInPages: '被頁面引用',
    moreActions: '更多操作',
    membersLabel: '成員數',
    membersCount: '{count} 張',
    coverLabel: '目前封面',
    dissolveSeries: '解散組照…',
    demoteToRaw: '退回為未展出原圖',
    noSelectionEmpty: '目前篩選下暫無選取內容',
    coverBadgeShort: '封面',
    setCoverBtn: '設為封面',
    coverPinnedBtn: '目前封面',
    coverAutoBtn: '自動隨第 1 張',
    moveMemberEarlier: '前移此張',
    moveMemberLater: '後移此張',
    sceneNoteLabel: '單幀場景附註',
    sceneNotePlaceholder: '填寫這張照片的場景附註…',
    saveSceneNoteBtn: '儲存附註',
    rawTitleLabel: '照片標題',
    rawTitlePlaceholder: '填寫這張照片的標題…',
    leaveConfirm: '右側面板還有未儲存的變更，確定離開目前頁面？',
    overLimitOtherLocales: '以下語言的標題超出 20 字上限：{locales}',
    copyFilenameAria: '複製原圖檔名',
    copiedFilenameAria: '已複製檔名',
  },
  en: {
    exifDetailsSummary: 'File info',
    sourceFile: 'Source file',
    resolution: 'Resolution',
    format: 'Format',
    aspect: 'Aspect',
    unknownDim: 'Unknown',
    aspectLand: 'Landscape',
    aspectPort: 'Portrait',
    aspectSquare: 'Square',
    viewLargePhoto: 'View large photo',
    unexhibitedRawPill: 'Unexhibited raw',
    exhibitAsSingle: 'Exhibit as single work',
    rawFooterNote:
      'Original files remain in your project folder; this view manages exhibitions without deleting source images',
    saveFailed: 'Save failed',
    unsavedEdits: 'Unsaved edits',
    autoSaved: 'Saved',
    swapPhoto: 'Swap photo',
    seriesStripAria: 'Series photos',
    seriesMemberCardTitle: 'Photo {index}/{total} · {name}',
    noSceneNote: 'No scene note yet. Click "Edit this photo" to write a caption or reorder.',
    editThisPhoto: 'Edit this photo',
    seriesPill: 'Series · {count}',
    singleWorkPill: 'Single work',
    editSeriesAndPhotos: 'Edit series & photos',
    seriesTitleLabel: 'Series title',
    titleLabel: 'Title',
    seriesStoryLabel: 'Series story',
    descriptionLabel: 'Description',
    seriesStoryPlaceholder: 'Write the story behind this series…',
    singleStoryPlaceholder: 'Write a note or story for this photo…',
    customFieldsLabel: 'Custom fields',
    addFieldBtn: 'Add field',
    customFieldsHint: 'Optional shooting year, gear or location',
    fieldLabelPlaceholder: 'Label',
    fieldValuePlaceholder: 'Value',
    removeFieldBtn: 'Remove field',
    collectionsMultiLabel: 'Collections (multi-select)',
    noCollectionsYet: 'No collections yet',
    hideFromSiteTitle: 'Hide from site',
    hideSeriesDesc: 'Temporarily hide this series on published site',
    hideSingleDesc: 'Temporarily hide this work on published site',
    undoEdits: 'Undo',
    saveBtn: 'Save',
    detailEditorLink: 'Detail editor',
    usedInPages: 'Used in pages',
    moreActions: 'More actions',
    membersLabel: 'Members',
    membersCount: '{count} photos',
    coverLabel: 'Cover',
    dissolveSeries: 'Dissolve series…',
    demoteToRaw: 'Demote to raw photo',
    noSelectionEmpty: 'No matching item selected',
    coverBadgeShort: 'Cover',
    setCoverBtn: 'Set cover',
    coverPinnedBtn: 'Pinned cover',
    coverAutoBtn: 'Auto 1st photo',
    moveMemberEarlier: 'Move earlier',
    moveMemberLater: 'Move later',
    sceneNoteLabel: 'Frame scene note',
    sceneNotePlaceholder: 'Write a scene note for this frame…',
    saveSceneNoteBtn: 'Save note',
    rawTitleLabel: 'Photo title',
    rawTitlePlaceholder: 'Enter a title for this photo…',
    leaveConfirm: 'You have unsaved edits in the inspector. Leave this page anyway?',
    overLimitOtherLocales: 'Title exceeds 20 characters in: {locales}',
    copyFilenameAria: 'Copy filename',
    copiedFilenameAria: 'Filename copied',
  },
  ja: {
    exifDetailsSummary: 'ファイル情報',
    sourceFile: '元ファイル',
    resolution: '解像度',
    format: '形式',
    aspect: '比率',
    unknownDim: '不明',
    aspectLand: '横長',
    aspectPort: '縦長',
    aspectSquare: 'スクエア',
    viewLargePhoto: '拡大表示',
    unexhibitedRawPill: '未展示原版',
    exhibitAsSingle: '単写真として展示',
    rawFooterNote:
      '元の写真ファイルはプロジェクトフォルダー内に保持され、ここから単写真化や組写真への追加が行えます',
    saveFailed: '保存に失敗しました',
    unsavedEdits: '未保存の変更',
    autoSaved: '自動保存済み',
    swapPhoto: '写真を差し替え',
    seriesStripAria: '組写真プレビュー',
    seriesMemberCardTitle: '{index}/{total} 枚目 · {name}',
    noSceneNote:
      'この写真のメモはまだありません。下の「この写真を編集」から説明の追加や並び替えができます',
    editThisPhoto: 'この写真を編集',
    seriesPill: '組写真 · {count} 枚',
    singleWorkPill: '単写真作品',
    editSeriesAndPhotos: '組写真と各写真を編集',
    seriesTitleLabel: '組写真タイトル',
    titleLabel: 'タイトル',
    seriesStoryLabel: '組写真の概要',
    descriptionLabel: '説明',
    seriesStoryPlaceholder: 'この組写真のストーリーを入力…',
    singleStoryPlaceholder: '撮影時のストーリーやメモを入力…',
    customFieldsLabel: 'カスタム項目',
    addFieldBtn: '項目を追加',
    customFieldsHint: '撮影年、機材、撮影地などを追記できます',
    fieldLabelPlaceholder: '項目名',
    fieldValuePlaceholder: '内容',
    removeFieldBtn: 'この項目を削除',
    collectionsMultiLabel: '所属コレクション（複数選択可）',
    noCollectionsYet: 'コレクションがまだありません（「コレクション管理」から作成可）',
    hideFromSiteTitle: '非公開にする',
    hideSeriesDesc: 'オンにすると公開サイトでこの組写真を一時非表示にします',
    hideSingleDesc: 'オンにすると公開サイトでこの作品を一時非表示にします',
    undoEdits: '変更を元に戻す',
    saveBtn: '保存',
    detailEditorLink: '詳細編集',
    usedInPages: '参照されているページ',
    moreActions: 'その他の操作',
    membersLabel: 'メンバー数',
    membersCount: '{count} 枚',
    coverLabel: '現在のカバー',
    dissolveSeries: '組写真を解散…',
    demoteToRaw: '未展示原版に戻す',
    noSelectionEmpty: '現在の絞り込みでは選択項目がありません',
    coverBadgeShort: 'カバー',
    setCoverBtn: 'カバーに設定',
    coverPinnedBtn: 'カバー固定中',
    coverAutoBtn: '1枚目に自動追従',
    moveMemberEarlier: '前へ移動',
    moveMemberLater: '後ろへ移動',
    sceneNoteLabel: 'この写真の注釈',
    sceneNotePlaceholder: 'この写真のシーン注釈を入力…',
    saveSceneNoteBtn: '注釈を保存',
    rawTitleLabel: '写真タイトル',
    rawTitlePlaceholder: 'この写真のタイトルを入力…',
    leaveConfirm: '右パネルに未保存の変更があります。このページを離れますか？',
    overLimitOtherLocales: '次の言語のタイトルが 20 文字を超えています：{locales}',
    copyFilenameAria: 'ファイル名をコピー',
    copiedFilenameAria: 'コピーしました',
  },
};

function cleanLocalizedMap(
  raw: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw === undefined) {
    return out;
  }
  for (const [loc, val] of Object.entries(raw)) {
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      out[loc] = trimmed;
    }
  }
  return out;
}

function areLocalizedMapsEqual(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const cleanA = cleanLocalizedMap(a);
  const cleanB = cleanLocalizedMap(b);
  const keysA = Object.keys(cleanA);
  const keysB = Object.keys(cleanB);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) => cleanA[key] === cleanB[key]);
}

function areCustomFieldsEqual(
  a: readonly WorkCustomFieldItem[],
  b: readonly WorkCustomFieldItem[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === undefined || right === undefined) {
      return false;
    }
    if (left.key !== right.key || left.label !== right.label || left.value !== right.value) {
      return false;
    }
  }
  return true;
}

function friendlyFormatLabel(mime: string): string {
  const normalized = mime.trim().toLowerCase();
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'JPEG';
  if (normalized === 'image/png') return 'PNG';
  if (normalized === 'image/webp') return 'WebP';
  if (normalized === 'image/heic' || normalized === 'image/heif') return 'HEIC';
  if (normalized === 'image/tiff') return 'TIFF';
  if (normalized === 'image/gif') return 'GIF';
  if (normalized === 'image/avif') return 'AVIF';
  const slash = normalized.indexOf('/');
  if (slash >= 0 && slash < normalized.length - 1) {
    return normalized.slice(slash + 1).toUpperCase();
  }
  return mime;
}

function copyTextViaExecCommand(text: string): boolean {
  if (typeof document === 'undefined' || document.body === null) {
    return false;
  }
  const previousActive =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  let copied: boolean;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    copied = typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
    if (previousActive !== null && previousActive.isConnected) {
      try {
        previousActive.focus({ preventScroll: true });
      } catch {
        // 忽略还原焦点异常
      }
    }
  }
  return copied;
}

function ExifDetailsSection(props: {
  readonly asset: AssetSummaryView | null;
  readonly detail: AssetDetailPayload | null;
  readonly lang: Locale;
}): ReactElement | null {
  const [copiedFile, setCopiedFile] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const { asset, detail, lang } = props;
  if (asset === null && detail === null) {
    return null;
  }
  const copy = u3Copy(lang);
  const text = pickText(INSPECTOR_TEXT, lang);
  const exif = asset?.exif ?? detail?.exif ?? null;
  const hasExif = exif !== null && exif.readOk;
  const rows = hasExif ? buildExifRows(exif, '—') : [];
  const exifLabels: Readonly<Record<ExifDisplayFieldKey, string>> = {
    capturedAt: messages.library.exifCapturedAt,
    camera: messages.library.exifCamera,
    lens: messages.library.exifLens,
    focalLength: messages.library.exifFocalLength,
    aperture: messages.library.exifAperture,
    shutter: messages.library.exifShutter,
    iso: messages.library.exifIso,
  };
  const rawParams =
    asset?.params !== undefined && asset.params.length > 0 ? asset.params : (detail?.params ?? []);
  // 当标准 7 项 EXIF 已输出时，仅去除与已展示 7 项重复的条目，保留非标准 EXIF 与手动补充/覆写项
  const extraParams = dedupeExifExtraParams(rawParams, rows, '—');
  const filePath = asset?.path ?? detail?.path ?? '';
  const baseFileName = filePath.length > 0 ? fileNameOf(filePath) : '';
  const displayFileName = formatMiddleEllipsis(baseFileName, 24);
  const width = asset?.width ?? detail?.width ?? 0;
  const height = asset?.height ?? detail?.height ?? 0;
  const mime = asset?.mime ?? detail?.mime ?? '';

  const markCopied = (): void => {
    if (!aliveRef.current) {
      return;
    }
    setCopiedFile(true);
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      if (aliveRef.current) {
        setCopiedFile(false);
      }
    }, 1600);
  };

  const handleCopyFilename = (): void => {
    if (baseFileName.length === 0) {
      return;
    }
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
      void clipboard.writeText(baseFileName).then(
        () => {
          markCopied();
        },
        () => {
          if (copyTextViaExecCommand(baseFileName)) {
            markCopied();
          }
        },
      );
      return;
    }
    if (copyTextViaExecCommand(baseFileName)) {
      markCopied();
    }
  };

  return (
    <details className="insp-details" data-psb="mi-exif-details">
      <summary>{text.exifDetailsSummary}</summary>
      <div className="insp-details-body">
        {filePath.length > 0 ? (
          <div className="meta-row">
            <span className="meta-k">{text.sourceFile}</span>
            <span className="meta-v meta-v--file" title={filePath}>
              <span className="meta-v-file-name num">{displayFileName}</span>
              <Tooltip content={copiedFile ? text.copiedFilenameAria : text.copyFilenameAria}>
                <button
                  aria-label={copiedFile ? text.copiedFilenameAria : text.copyFilenameAria}
                  className="meta-copy-btn"
                  data-copied={copiedFile ? 'true' : undefined}
                  data-psb="mi-copy-filename"
                  onClick={handleCopyFilename}
                  type="button"
                >
                  {copiedFile ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                </button>
              </Tooltip>
            </span>
          </div>
        ) : null}
        {width > 0 && height > 0 ? (
          <div className="meta-row">
            <span className="meta-k">{text.resolution}</span>
            <span className="meta-v num">{formatDimensions(width, height)}</span>
          </div>
        ) : null}
        {mime.length > 0 ? (
          <div className="meta-row">
            <span className="meta-k">{text.format}</span>
            <span className="meta-v num">{friendlyFormatLabel(mime)}</span>
          </div>
        ) : null}
        {rows.length === 0 ? (
          <div className="meta-row">
            <span className="meta-k">EXIF</span>
            <span className="meta-v">{copy.media.techNoExif}</span>
          </div>
        ) : (
          rows.map((row) => (
            <div className="meta-row" key={row.key}>
              <span className="meta-k">{exifLabels[EXIF_LABEL_KEYS[row.key]]}</span>
              <span className="meta-v num">{row.value}</span>
            </div>
          ))
        )}
        {extraParams.map((p) => (
          <div className="meta-row" key={`${p.source}:${p.key}`}>
            <span className="meta-k">{p.label}</span>
            <span className="meta-v num">
              {p.key === 'capturedAt' ? formatExifTimestamp(p.value) : p.value}
            </span>
          </div>
        ))}
      </div>
    </details>
  );
}

function orderedCollections(
  collections: readonly CollectionSummaryView[],
): Array<{ readonly col: CollectionSummaryView; readonly isChild: boolean }> {
  const byParent = new Map<string | null, CollectionSummaryView[]>();
  for (const c of collections) {
    const bucket = byParent.get(c.parentId) ?? [];
    bucket.push(c);
    byParent.set(c.parentId, bucket);
  }
  const sortList = (arr: CollectionSummaryView[]): CollectionSummaryView[] =>
    [...arr].sort((a, b) => a.order - b.order);

  const out: Array<{ readonly col: CollectionSummaryView; readonly isChild: boolean }> = [];
  for (const root of sortList(byParent.get(null) ?? [])) {
    out.push({ col: root, isChild: false });
    for (const child of sortList(byParent.get(root.id) ?? [])) {
      out.push({ col: child, isChild: true });
    }
  }
  const seen = new Set(out.map((e) => e.col.id));
  for (const orphan of collections) {
    if (!seen.has(orphan.id)) {
      out.push({ col: orphan, isChild: false });
    }
  }
  return out;
}

function RawAssetInspector(props: {
  readonly item: UnifiedMediaItem;
  readonly asset: AssetSummaryView;
  readonly assetDetail: AssetDetailPayload | null;
  readonly sourceLocale: string;
  readonly locales: readonly string[];
  readonly readOnly: boolean;
  readonly canRevealInFolder: boolean;
  readonly busyAction: boolean;
  readonly libraryLoaded: boolean;
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
  readonly onOpenLightbox: (entries: readonly AssetSummaryView[], startIndex: number) => void;
  readonly onRevealAsset: (relativePath: string) => void;
  readonly onCreateSingle: (assetId: string) => Promise<void>;
  readonly onSaveAssetMeta: (
    assetId: string,
    locationText: string,
    captionText: string,
  ) => Promise<boolean>;
  readonly onUpdateCulling?: ((assetId: string, patch: CullingPatch) => void) | undefined;
  readonly onSaveAssetPatch?:
    ((assetId: string, patch: SaveAssetPatch) => Promise<boolean> | void) | undefined;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const text = pickText(INSPECTOR_TEXT, lang);
  const { asset } = props;
  const siteLocales = props.locales.length > 0 ? props.locales : [props.sourceLocale];
  const [activeLocale, setActiveLocale] = useState<string>(props.sourceLocale);
  const effectiveActiveLocale = siteLocales.includes(activeLocale)
    ? activeLocale
    : props.sourceLocale;
  const isEditingSource = effectiveActiveLocale === props.sourceLocale;
  const rawLocaleFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: effectiveActiveLocale,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${lang}:${siteLocales.join(',')}`,
    disabled: siteLocales.length <= 1,
  });
  const rawLocaleFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: rawLocaleFluid.containerRef,
    layoutKey: `${lang}:${siteLocales.join(',')}`,
    disabled: siteLocales.length <= 1,
  });

  const baseTitle = asset.title ?? '';
  const baseTitleLoc = readLocalizedMap(props.assetDetail?.titleLocalized ?? asset.titleLocalized);
  const baseLocationLoc = readLocalizedMap(props.assetDetail?.locationName ?? asset.locationName);
  const baseCaptionLoc = readLocalizedMap(props.assetDetail?.text ?? asset.text);

  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [titleLocDraft, setTitleLocDraft] = useState<Record<string, string> | null>(null);
  const [locationLocDraft, setLocationLocDraft] = useState<Record<string, string> | null>(null);
  const [captionLocDraft, setCaptionLocDraft] = useState<Record<string, string> | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);
  const rawAliveRef = useRef(true);
  const savingMetaRef = useRef(false);
  useEffect(() => {
    rawAliveRef.current = true;
    return () => {
      rawAliveRef.current = false;
    };
  }, []);

  const effectivePrimaryTitle = titleDraft ?? baseTitle;
  const effectiveTitleLoc = titleLocDraft ?? baseTitleLoc;
  const effectiveLocationLoc = locationLocDraft ?? baseLocationLoc;
  const effectiveCaptionLoc = captionLocDraft ?? baseCaptionLoc;

  const activeTitleValue = isEditingSource
    ? effectivePrimaryTitle
    : (effectiveTitleLoc[effectiveActiveLocale] ?? '');
  const activeLocationValue = effectiveLocationLoc[effectiveActiveLocale] ?? '';
  const activeCaptionValue = effectiveCaptionLoc[effectiveActiveLocale] ?? '';
  const sourceLocationFallback =
    effectiveLocationLoc[props.sourceLocale] ??
    pickLocalizedText(baseLocationLoc, props.sourceLocale);
  const sourceCaptionFallback =
    effectiveCaptionLoc[props.sourceLocale] ??
    pickLocalizedText(baseCaptionLoc, props.sourceLocale);

  const metaDirty =
    effectivePrimaryTitle !== baseTitle ||
    !areLocalizedMapsEqual(effectiveTitleLoc, baseTitleLoc) ||
    !areLocalizedMapsEqual(effectiveLocationLoc, baseLocationLoc) ||
    !areLocalizedMapsEqual(effectiveCaptionLoc, baseCaptionLoc);

  const { onDirtyChange: notifyRawDirtyChange } = props;
  useEffect(() => {
    notifyRawDirtyChange?.(metaDirty);
    return () => {
      notifyRawDirtyChange?.(false);
    };
  }, [metaDirty, notifyRawDirtyChange]);

  useEffect(() => {
    if (!metaDirty || typeof window === 'undefined') {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onBeforeRouteChange = (event: Event): void => {
      if (!window.confirm(text.leaveConfirm)) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    };
  }, [metaDirty, text.leaveConfirm]);

  const fileLabel = asset.title || fileNameOf(asset.path);
  const dimText = formatDimensions(asset.width, asset.height) || text.unknownDim;
  const aspectLabel =
    props.item.aspect === 'land'
      ? text.aspectLand
      : props.item.aspect === 'port'
        ? text.aspectPort
        : text.aspectSquare;

  const handleMetaSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (props.readOnly || savingMeta || savingMetaRef.current) {
      return;
    }
    const snapTitleDraft = titleDraft;
    const snapTitleLocDraft = titleLocDraft;
    const snapLocationLocDraft = locationLocDraft;
    const snapCaptionLocDraft = captionLocDraft;
    savingMetaRef.current = true;
    setSavingMeta(true);
    const saveAssetPatch = props.onSaveAssetPatch;
    if (saveAssetPatch !== undefined) {
      const cleanedTitleLoc = cleanLocalizedMap(effectiveTitleLoc);
      const cleanedLocMap = cleanLocalizedMap(effectiveLocationLoc);
      const cleanedCapMap = cleanLocalizedMap(effectiveCaptionLoc);
      const patch: {
        title?: string;
        titleLocalized?: Readonly<Record<string, string>> | null;
        locationName?: Readonly<Record<string, string>> | null;
        text?: Readonly<Record<string, string>>;
      } = {};
      if (snapTitleDraft !== null) {
        patch.title = effectivePrimaryTitle;
      }
      if (
        snapTitleLocDraft !== null ||
        (snapTitleDraft !== null && Object.keys(baseTitleLoc).length > 0)
      ) {
        if (Object.keys(cleanedTitleLoc).length > 0) {
          if (effectivePrimaryTitle.trim().length > 0) {
            cleanedTitleLoc[props.sourceLocale] = effectivePrimaryTitle.trim();
          } else {
            delete cleanedTitleLoc[props.sourceLocale];
          }
          patch.titleLocalized = Object.keys(cleanedTitleLoc).length > 0 ? cleanedTitleLoc : null;
        } else if (Object.keys(cleanLocalizedMap(baseTitleLoc)).length > 0) {
          patch.titleLocalized = null;
        }
      }
      if (snapLocationLocDraft !== null) {
        patch.locationName = Object.keys(cleanedLocMap).length > 0 ? cleanedLocMap : null;
      }
      if (snapCaptionLocDraft !== null) {
        patch.text = cleanedCapMap;
      }
      void (async () => {
        try {
          const res = await saveAssetPatch(asset.id, patch);
          if (!rawAliveRef.current) {
            return;
          }
          if (res !== false) {
            setTitleDraft((prev) => (prev === snapTitleDraft ? null : prev));
            setTitleLocDraft((prev) => (prev === snapTitleLocDraft ? null : prev));
            setLocationLocDraft((prev) => (prev === snapLocationLocDraft ? null : prev));
            setCaptionLocDraft((prev) => (prev === snapCaptionLocDraft ? null : prev));
          }
        } catch {
          // 忽略异常，finally 复位保存态。
        } finally {
          savingMetaRef.current = false;
          if (rawAliveRef.current) {
            setSavingMeta(false);
          }
        }
      })();
      return;
    }
    void props
      .onSaveAssetMeta(asset.id, sourceLocationFallback, sourceCaptionFallback)
      .then((ok) => {
        if (!rawAliveRef.current) {
          return;
        }
        if (ok) {
          // Fallback onSaveAssetMeta only persists source-locale location/caption; keep title drafts intact.
          setLocationLocDraft((prev) => (prev === snapLocationLocDraft ? null : prev));
          setCaptionLocDraft((prev) => (prev === snapCaptionLocDraft ? null : prev));
        }
      })
      .catch(() => undefined)
      .finally(() => {
        savingMetaRef.current = false;
        if (rawAliveRef.current) {
          setSavingMeta(false);
        }
      });
  };

  return (
    <aside className="media-inspector" data-psb="media-inspector">
      <div className="mi-preview-wrap">
        <div className="mi-preview-box">
          <MediaThumbImage
            alt={fileLabel}
            assetId={asset.id}
            iconSize={24}
            mime={asset.mime}
            objectPosition={focalPointToObjectPosition(
              asset.focalPoint ?? props.assetDetail?.focalPoint,
            )}
            width={960}
          />
          <div className="stage-corner-bar" style={{ top: '8px', right: '8px' }}>
            <Tooltip content={text.viewLargePhoto}>
              <button
                aria-label={text.viewLargePhoto}
                className="icon-btn icon-btn-sm"
                data-psb="media-open-lightbox"
                onClick={() => props.onOpenLightbox([asset], 0)}
                type="button"
              >
                <ZoomInIcon size={14} />
              </button>
            </Tooltip>
            {props.canRevealInFolder ? (
              <Tooltip content={messages.library.revealInFolder}>
                <button
                  aria-label={messages.library.revealInFolder}
                  className="icon-btn icon-btn-sm"
                  data-psb="media-reveal-asset"
                  onClick={() => props.onRevealAsset(asset.path)}
                  type="button"
                >
                  <FolderIcon size={14} />
                </button>
              </Tooltip>
            ) : null}
          </div>
        </div>

        <div className="mi-head-row">
          <span className="mi-kind-pill">{text.unexhibitedRawPill}</span>
          <strong
            style={{
              fontSize: '14px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={fileLabel}
          >
            {fileLabel}
          </strong>
        </div>

        <button
          className="btn btn-with-icon mi-stage-action-btn"
          data-psb="mi-to-single-btn"
          disabled={props.readOnly || props.busyAction || !props.libraryLoaded}
          onClick={() => {
            void props.onCreateSingle(asset.id);
          }}
          style={{ width: '100%' }}
          type="button"
        >
          <PhotoIcon size={14} />
          <span>{text.exhibitAsSingle}</span>
        </button>
      </div>

      {props.onSaveAssetPatch !== undefined && !asset.mime.startsWith('video/') ? (
        <div className="insp-group" data-psb="mi-adjustments-group">
          <div className="insp-row">
            <PhotoRotationBar
              disabled={props.readOnly || props.busyAction}
              focalPoint={asset.focalPoint ?? props.assetDetail?.focalPoint}
              onApplyPatch={(patch) => {
                void props.onSaveAssetPatch?.(asset.id, patch);
              }}
              rotation={asset.rotation ?? props.assetDetail?.rotation}
              testPrefix="mi"
            />
          </div>
          <div className="insp-row">
            <FocalPointEditor
              alt={fileLabel}
              assetId={asset.id}
              disabled={props.readOnly || props.busyAction}
              focalPoint={asset.focalPoint ?? props.assetDetail?.focalPoint}
              height={asset.height}
              onCommitFocalPoint={(focalPoint) =>
                props.onSaveAssetPatch?.(asset.id, { focalPoint })
              }
              testPrefix="mi"
              width={asset.width}
            />
          </div>
        </div>
      ) : null}

      <div className="insp-group">
        <div className="meta-row">
          <span className="meta-k">{text.resolution}</span>
          <span className="meta-v num">{dimText}</span>
        </div>
        <div className="meta-row">
          <span className="meta-k">{text.aspect}</span>
          <span className="meta-v">{aspectLabel}</span>
        </div>
        <div className="meta-row" style={{ borderBottom: 0 }}>
          <span className="meta-k">{text.format}</span>
          <span className="meta-v num">{friendlyFormatLabel(asset.mime)}</span>
        </div>
      </div>

      {props.onUpdateCulling !== undefined ? (
        <div className="insp-group">
          <CullingToolbar
            compact
            disabled={props.readOnly || props.busyAction}
            onUpdate={(patch) => props.onUpdateCulling?.(asset.id, patch)}
            pickFlag={asset.pickFlag ?? 'unflagged'}
            rating={asset.rating ?? 0}
            testPrefix="mi-cull"
          />
        </div>
      ) : null}

      <form className="insp-group" onSubmit={handleMetaSubmit}>
        {siteLocales.length > 1 ? (
          <div className="psb-locale-bar" data-psb="mi-raw-locale-bar" style={{ marginBottom: 10 }}>
            <div
              {...rawLocaleFluid.railProps}
              className={`psb-locale-pills ${rawLocaleFade.className}`}
              role="tablist"
            >
              {rawLocaleFluid.indicator}
              {siteLocales.map((loc) => {
                const isSrc = loc === props.sourceLocale;
                const filled =
                  (isSrc
                    ? effectivePrimaryTitle.trim().length > 0
                    : (effectiveTitleLoc[loc] ?? '').trim().length > 0) ||
                  (effectiveLocationLoc[loc] ?? '').trim().length > 0 ||
                  (effectiveCaptionLoc[loc] ?? '').trim().length > 0;
                return (
                  <button
                    aria-selected={effectiveActiveLocale === loc}
                    className={`psb-locale-pill${effectiveActiveLocale === loc ? ' is-active' : ''}`}
                    data-psb={`mi-raw-locale-${loc}`}
                    key={loc}
                    onClick={() => setActiveLocale(loc)}
                    role="tab"
                    type="button"
                  >
                    <span className={`psb-locale-dot${filled ? ' is-filled' : ''}`} />
                    <span>{localeDisplayName(loc)}</span>
                  </button>
                );
              })}
            </div>
            <span className="psb-locale-progress num" data-psb="mi-raw-locale-progress">
              {`${
                siteLocales.filter((loc) =>
                  loc === props.sourceLocale
                    ? effectivePrimaryTitle.trim().length > 0
                    : (effectiveTitleLoc[loc] ?? '').trim().length > 0,
                ).length
              }/${siteLocales.length}`}
            </span>
          </div>
        ) : null}
        {props.onSaveAssetPatch !== undefined ? (
          <div className="insp-row">
            <label className="insp-label" htmlFor="mi-raw-title">
              {text.rawTitleLabel}
            </label>
            <input
              className="field-input"
              data-psb="mi-raw-title"
              disabled={props.readOnly || savingMeta}
              id="mi-raw-title"
              onChange={(event) => {
                const val = event.target.value;
                if (isEditingSource) {
                  setTitleDraft(val);
                  if (props.sourceLocale in effectiveTitleLoc) {
                    setTitleLocDraft({ ...effectiveTitleLoc, [props.sourceLocale]: val });
                  }
                } else {
                  setTitleLocDraft({ ...effectiveTitleLoc, [effectiveActiveLocale]: val });
                }
              }}
              placeholder={
                !isEditingSource && effectivePrimaryTitle
                  ? effectivePrimaryTitle
                  : text.rawTitlePlaceholder
              }
              type="text"
              value={activeTitleValue}
            />
          </div>
        ) : null}
        <div className="insp-row">
          <label className="insp-label" htmlFor="mi-raw-location">
            {messages.library.locationNameLabel}
          </label>
          <input
            className="field-input"
            disabled={props.readOnly || savingMeta}
            id="mi-raw-location"
            onChange={(event) =>
              setLocationLocDraft({
                ...effectiveLocationLoc,
                [effectiveActiveLocale]: event.target.value,
              })
            }
            placeholder={
              !isEditingSource && sourceLocationFallback
                ? sourceLocationFallback
                : messages.library.locationNamePlaceholder
            }
            type="text"
            value={activeLocationValue}
          />
        </div>
        <div className="insp-row">
          <label className="insp-label" htmlFor="mi-raw-caption">
            {messages.library.captionLabel}
          </label>
          <textarea
            className="field-textarea"
            disabled={props.readOnly || savingMeta}
            id="mi-raw-caption"
            onChange={(event) =>
              setCaptionLocDraft({
                ...effectiveCaptionLoc,
                [effectiveActiveLocale]: event.target.value,
              })
            }
            placeholder={
              !isEditingSource && sourceCaptionFallback
                ? sourceCaptionFallback
                : messages.library.captionPlaceholder
            }
            rows={2}
            value={activeCaptionValue}
          />
        </div>
        <button className="btn btn-sm" disabled={props.readOnly || savingMeta} type="submit">
          {savingMeta ? copy.common.saving : messages.library.metaSave}
        </button>
      </form>

      <ExifDetailsSection asset={asset} detail={props.assetDetail} lang={lang} />
    </aside>
  );
}

function WorkQuickInspector(props: {
  readonly item: UnifiedMediaItem;
  readonly assetById: ReadonlyMap<string, AssetSummaryView>;
  readonly workMeta: WorkMetaCacheEntry | null;
  readonly workMetaLoading: boolean;
  readonly collections: readonly CollectionSummaryView[];
  readonly pageTitles: readonly string[];
  readonly sourceLocale: string;
  readonly locales: readonly string[];
  readonly readOnly: boolean;
  readonly canRevealInFolder: boolean;
  readonly busyAction: boolean;
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
  readonly onOpenLightbox: (entries: readonly AssetSummaryView[], startIndex: number) => void;
  readonly onRevealAsset: (relativePath: string) => void;
  readonly onSaveWorkMeta: (
    workId: string,
    patch: Readonly<Record<string, unknown>>,
  ) => Promise<boolean>;
  readonly onToggleWorkCollection: (
    workId: string,
    collectionId: string,
    member: boolean,
  ) => Promise<void>;
  readonly onOpenSwapPhoto: (workId: string, currentAssetId: string | null) => void;
  readonly onOpenWorkEditor: (workId: string) => void;
  readonly onUpdateCulling?: ((assetId: string, patch: CullingPatch) => void) | undefined;
  readonly onSaveAssetPatch?:
    ((assetId: string, patch: SaveAssetPatch) => Promise<boolean> | void) | undefined;
  readonly onRequestDeleteWork: (
    workId: string,
    mode: 'demote-single' | 'dissolve-series',
    workTitle: string,
  ) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const text = pickText(INSPECTOR_TEXT, lang);
  const work = props.item.work!;
  const isSeries = props.item.itemType === 'series';
  const siteLocales = props.locales.length > 0 ? props.locales : [props.sourceLocale];
  const [activeLocale, setActiveLocale] = useState<string>(props.sourceLocale);
  const effectiveActiveLocale = siteLocales.includes(activeLocale)
    ? activeLocale
    : props.sourceLocale;
  const isEditingSource = effectiveActiveLocale === props.sourceLocale;
  const workLocaleFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: effectiveActiveLocale,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${lang}:${siteLocales.join(',')}`,
    disabled: siteLocales.length <= 1,
  });
  const workLocaleFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: workLocaleFluid.containerRef,
    layoutKey: `${lang}:${siteLocales.join(',')}`,
    disabled: siteLocales.length <= 1,
  });

  const baseTitleLocalized = cleanLocalizedMap(props.workMeta?.titleLocalized);
  const baseSceneNotesLocalized = readNestedLocalizedMap(props.workMeta?.sceneNotesLocalized);

  const baselineTitle = props.workMeta?.title ?? props.item.title;
  const baselineTextMap = readLocalizedMap(props.workMeta?.text);
  const baselineStory =
    props.workMeta !== null ? pickLocalizedText(props.workMeta.text, props.sourceLocale) : '';
  const baselineWithdrawn = props.workMeta?.withdrawn ?? props.item.withdrawn;
  const baselineCustomFields = props.workMeta?.customFields ?? [];

  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [titleLocDraft, setTitleLocDraft] = useState<Record<string, string> | null>(null);
  const [storyLocDraft, setStoryLocDraft] = useState<Record<string, string> | null>(null);
  const [withdrawnDraft, setWithdrawnDraft] = useState<boolean | null>(null);
  const [customFieldsDraft, setCustomFieldsDraft] = useState<readonly WorkCustomFieldItem[] | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<'idle' | 'saved' | 'error'>('idle');
  const [previewMemberId, setPreviewMemberId] = useState<string | null>(null);
  const [colBusyId, setColBusyId] = useState<string | null>(null);
  const [membersOptimistic, setMembersOptimistic] = useState<{
    readonly forKey: string;
    readonly list: readonly string[];
  } | null>(null);
  const [draggedMemberId, setDraggedMemberId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{
    readonly targetId: string;
    readonly position: DropInsertPosition;
  } | null>(null);
  const draggedMemberRef = useRef<string | null>(null);
  const [sceneNoteDraftState, setSceneNoteDraftState] = useState<{
    readonly forKey: string;
    readonly value: string;
  } | null>(null);
  const [savingMemberAction, setSavingMemberAction] = useState(false);
  const savingMemberActionRef = useRef(false);

  const effectiveTitle = titleDraft ?? baselineTitle;
  const effectiveTitleLoc = titleLocDraft ?? baseTitleLocalized;
  const effectiveStoryLoc = storyLocDraft ?? baselineTextMap;
  const activeTitleValue = isEditingSource
    ? effectiveTitle
    : (effectiveTitleLoc[effectiveActiveLocale] ?? '');
  const activeStoryValue = isEditingSource
    ? (storyLocDraft?.[props.sourceLocale] ?? baselineStory)
    : (effectiveStoryLoc[effectiveActiveLocale] ?? '');
  const effectiveWithdrawn = withdrawnDraft ?? baselineWithdrawn;
  const effectiveCustomFields = customFieldsDraft ?? baselineCustomFields;

  const titleCount = countGraphemes(activeTitleValue);
  const activeTitleOverLimit = titleCount > 20;
  const overLimitLocales: string[] = [];
  for (const loc of new Set<string>([
    props.sourceLocale,
    ...siteLocales,
    ...Object.keys(effectiveTitleLoc),
  ])) {
    const val = loc === props.sourceLocale ? effectiveTitle : (effectiveTitleLoc[loc] ?? '');
    if (val.trim().length > 0 && countGraphemes(val) > 20) {
      overLimitLocales.push(loc);
    }
  }
  const titleOverLimit = activeTitleOverLimit || overLimitLocales.length > 0;
  const dirty =
    effectiveTitle !== baselineTitle ||
    !areLocalizedMapsEqual(effectiveTitleLoc, baseTitleLocalized) ||
    !areLocalizedMapsEqual(effectiveStoryLoc, baselineTextMap) ||
    effectiveWithdrawn !== baselineWithdrawn ||
    (!isSeries && !areCustomFieldsEqual(effectiveCustomFields, baselineCustomFields));

  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitSaveRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const latestSaveRef = useRef<{
    dirty: boolean;
    ready: boolean;
    flush: () => Promise<void>;
  }>({
    dirty: false,
    ready: false,
    flush: () => Promise.resolve(),
  });
  const latestSceneNoteSaveRef = useRef<{
    dirty: boolean;
    ready: boolean;
    flush: () => void;
  }>({
    dirty: false,
    ready: false,
    flush: () => undefined,
  });
  const aliveRef = useRef(true);
  const savingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (autoSaveTimerRef.current !== null) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (latestSaveRef.current.dirty && latestSaveRef.current.ready) {
        void latestSaveRef.current.flush();
      }
      if (latestSceneNoteSaveRef.current.dirty && latestSceneNoteSaveRef.current.ready) {
        latestSceneNoteSaveRef.current.flush();
      }
    };
  }, []);

  const buildPatchFromCurrent = (overrides?: {
    readonly withdrawn?: boolean;
  }): Record<string, unknown> => {
    const rawText: Record<string, string> = { ...baselineTextMap, ...effectiveStoryLoc };
    const nextText: Record<string, string> = {};
    for (const [loc, val] of Object.entries(rawText)) {
      if (val.trim().length > 0) {
        nextText[loc] = val;
      }
    }
    const patch: Record<string, unknown> = {
      title: effectiveTitle,
      text: nextText,
      withdrawn: overrides?.withdrawn ?? effectiveWithdrawn,
      ...(isSeries ? {} : { customFields: effectiveCustomFields }),
    };
    if (
      titleLocDraft !== null ||
      (titleDraft !== null && Object.keys(baseTitleLocalized).length > 0)
    ) {
      const cleanedTitleLoc = cleanLocalizedMap(effectiveTitleLoc);
      if (Object.keys(cleanedTitleLoc).length > 0) {
        if (effectiveTitle.trim().length > 0) {
          cleanedTitleLoc[props.sourceLocale] = effectiveTitle.trim();
        } else {
          delete cleanedTitleLoc[props.sourceLocale];
        }
        patch['titleLocalized'] = Object.keys(cleanedTitleLoc).length > 0 ? cleanedTitleLoc : null;
      } else if (Object.keys(cleanLocalizedMap(baseTitleLocalized)).length > 0) {
        patch['titleLocalized'] = null;
      }
    }
    return patch;
  };

  const workMetaReady = props.workMeta !== null && !props.workMetaLoading;

  const commitSave = async (overrides?: { readonly withdrawn?: boolean }): Promise<void> => {
    if (props.readOnly || saving || savingRef.current || titleOverLimit || !workMetaReady) {
      return;
    }
    const snapTitleDraft = titleDraft;
    const snapTitleLocDraft = titleLocDraft;
    const snapStoryLocDraft = storyLocDraft;
    const snapWithdrawnDraft = withdrawnDraft;
    const snapCustomFieldsDraft = customFieldsDraft;
    const patch = buildPatchFromCurrent(overrides);
    savingRef.current = true;
    setSaving(true);
    let ok: boolean;
    try {
      ok = await props.onSaveWorkMeta(work.id, patch);
    } catch {
      ok = false;
    } finally {
      savingRef.current = false;
      if (aliveRef.current) {
        setSaving(false);
      }
    }
    if (!aliveRef.current) {
      return;
    }
    if (ok) {
      setTitleDraft((prev) => (prev === snapTitleDraft ? null : prev));
      setTitleLocDraft((prev) => (prev === snapTitleLocDraft ? null : prev));
      setStoryLocDraft((prev) => (prev === snapStoryLocDraft ? null : prev));
      setWithdrawnDraft((prev) => (prev === snapWithdrawnDraft ? null : prev));
      setCustomFieldsDraft((prev) => (prev === snapCustomFieldsDraft ? null : prev));
      setSavedNotice('saved');
    } else {
      setSavedNotice('error');
    }
  };

  useEffect(() => {
    commitSaveRef.current = () => commitSave();
    latestSaveRef.current = {
      dirty: dirty && !props.readOnly && !titleOverLimit && savedNotice !== 'error',
      ready: workMetaReady,
      flush: () => commitSave(),
    };
  });

  // 自动防抖保存（对齐原型 mi-autosave-hint 即时落盘手感，同时有显式撤销和保存按钮）
  useEffect(() => {
    if (autoSaveTimerRef.current !== null) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (
      !dirty ||
      props.readOnly ||
      saving ||
      titleOverLimit ||
      !workMetaReady ||
      savedNotice === 'error'
    ) {
      return;
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void commitSaveRef.current();
    }, 850);
    return () => {
      if (autoSaveTimerRef.current !== null) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    customFieldsDraft,
    dirty,
    props.readOnly,
    props.workMetaLoading,
    savedNotice,
    saving,
    storyLocDraft,
    titleDraft,
    titleLocDraft,
    titleOverLimit,
    withdrawnDraft,
    workMetaReady,
  ]);

  const handleResetEdits = (): void => {
    if (autoSaveTimerRef.current !== null) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setTitleDraft(null);
    setTitleLocDraft(null);
    setStoryLocDraft(null);
    setWithdrawnDraft(null);
    setCustomFieldsDraft(null);
    setSavedNotice('idle');
  };

  const treeCollections = orderedCollections(props.collections);

  // 解析预览图（组照支持全量片条切换、拖拽重排、一键设封面与单帧附注就地编辑）
  const baseMembers = props.workMeta?.members ?? [];
  const baseMembersKey = baseMembers.join(',');
  const memberIds =
    membersOptimistic !== null && membersOptimistic.forKey === baseMembersKey
      ? membersOptimistic.list
      : baseMembers;
  const explicitCoverId = props.workMeta?.coverAssetId ?? null;
  const effectiveSeriesCoverId = explicitCoverId ?? memberIds[0] ?? props.item.coverAssetId;
  const activeSeriesAssetId =
    previewMemberId !== null && memberIds.includes(previewMemberId)
      ? previewMemberId
      : effectiveSeriesCoverId;
  const singleAssetId = props.workMeta?.assetId ?? props.item.coverAssetId;
  const previewAssetId = isSeries ? activeSeriesAssetId : singleAssetId;
  const previewAsset =
    previewAssetId !== null ? (props.assetById.get(previewAssetId) ?? null) : null;
  const dimText =
    previewAsset !== null ? formatDimensions(previewAsset.width, previewAsset.height) : '';

  const seriesMemberAssets = memberIds
    .map((mid) => props.assetById.get(mid))
    .filter((a): a is AssetSummaryView => a !== undefined);
  const activeSeriesIndex =
    activeSeriesAssetId !== null ? Math.max(0, memberIds.indexOf(activeSeriesAssetId)) : 0;
  const primaryMemberNote =
    activeSeriesAssetId !== null ? (props.workMeta?.sceneNotes[activeSeriesAssetId] ?? '') : '';
  const memberNote = isEditingSource
    ? primaryMemberNote
    : activeSeriesAssetId !== null
      ? (baseSceneNotesLocalized[activeSeriesAssetId]?.[effectiveActiveLocale] ?? '')
      : '';
  const memberNoteKey = `${work.id}:${activeSeriesAssetId ?? ''}:${effectiveActiveLocale}:${memberNote}`;
  const effectiveMemberNote =
    sceneNoteDraftState !== null && sceneNoteDraftState.forKey === memberNoteKey
      ? sceneNoteDraftState.value
      : memberNote;
  const memberNoteDirty =
    sceneNoteDraftState !== null &&
    sceneNoteDraftState.forKey === memberNoteKey &&
    sceneNoteDraftState.value !== memberNote;

  useEffect(() => {
    if ((!dirty && !memberNoteDirty) || typeof window === 'undefined') {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onBeforeRouteChange = (event: Event): void => {
      if (!window.confirm(text.leaveConfirm)) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    };
  }, [dirty, memberNoteDirty, text.leaveConfirm]);

  const commitSeriesMembersOrder = (nextMembers: readonly string[]): void => {
    if (props.readOnly || savingMemberAction || nextMembers === memberIds) {
      return;
    }
    const optimistic = { forKey: baseMembersKey, list: nextMembers };
    setMembersOptimistic(optimistic);
    setSavingMemberAction(true);
    void props
      .onSaveWorkMeta(work.id, { members: [...nextMembers] })
      .then((ok) => {
        if (!aliveRef.current) {
          return;
        }
        if (!ok) {
          setMembersOptimistic((prev) => (prev === optimistic ? null : prev));
        }
      })
      .catch(() => {
        if (aliveRef.current) {
          setMembersOptimistic((prev) => (prev === optimistic ? null : prev));
        }
      })
      .finally(() => {
        if (aliveRef.current) {
          setSavingMemberAction(false);
        }
      });
  };

  const handleMoveActiveMember = (direction: 'up' | 'down'): void => {
    if (props.readOnly || activeSeriesAssetId === null) {
      return;
    }
    const next = moveMember(memberIds, activeSeriesAssetId, direction);
    if (next !== memberIds) {
      commitSeriesMembersOrder(next);
    }
  };

  const handleSetSeriesCover = (nextCoverId: string | null): void => {
    if (props.readOnly || savingMemberAction) {
      return;
    }
    setSavingMemberAction(true);
    void props
      .onSaveWorkMeta(work.id, { coverAssetId: nextCoverId })
      .catch(() => undefined)
      .finally(() => {
        if (aliveRef.current) {
          setSavingMemberAction(false);
        }
      });
  };

  const handleSaveMemberNote = (): void => {
    if (
      props.readOnly ||
      !workMetaReady ||
      activeSeriesAssetId === null ||
      !memberNoteDirty ||
      savingMemberAction ||
      savingMemberActionRef.current
    ) {
      return;
    }
    const trimmed = effectiveMemberNote.trim();
    const patch: Record<string, unknown> = {};
    if (isEditingSource) {
      const nextNotes: Record<string, string> = { ...(props.workMeta?.sceneNotes ?? {}) };
      if (trimmed.length === 0) {
        delete nextNotes[activeSeriesAssetId];
      } else {
        nextNotes[activeSeriesAssetId] = effectiveMemberNote;
      }
      patch['sceneNotes'] = nextNotes;
      if (baseSceneNotesLocalized[activeSeriesAssetId] !== undefined) {
        const nextAll = readNestedLocalizedMap(baseSceneNotesLocalized);
        const currentOne = { ...(nextAll[activeSeriesAssetId] ?? {}) };
        if (trimmed.length === 0) {
          delete currentOne[props.sourceLocale];
        } else {
          currentOne[props.sourceLocale] = trimmed;
        }
        if (Object.keys(currentOne).length === 0) {
          delete nextAll[activeSeriesAssetId];
        } else {
          nextAll[activeSeriesAssetId] = currentOne;
        }
        patch['sceneNotesLocalized'] = Object.keys(nextAll).length === 0 ? null : nextAll;
      }
    } else {
      const nextAll = readNestedLocalizedMap(baseSceneNotesLocalized);
      const currentOne = { ...(nextAll[activeSeriesAssetId] ?? {}) };
      if (trimmed.length === 0) {
        delete currentOne[effectiveActiveLocale];
      } else {
        currentOne[effectiveActiveLocale] = trimmed;
      }
      if (Object.keys(currentOne).length === 0) {
        delete nextAll[activeSeriesAssetId];
      } else {
        nextAll[activeSeriesAssetId] = currentOne;
      }
      patch['sceneNotesLocalized'] = Object.keys(nextAll).length === 0 ? null : nextAll;
    }
    const snapNoteDraft = sceneNoteDraftState;
    savingMemberActionRef.current = true;
    setSavingMemberAction(true);
    void props
      .onSaveWorkMeta(work.id, patch)
      .then((ok) => {
        savingMemberActionRef.current = false;
        if (!aliveRef.current) {
          return;
        }
        setSavingMemberAction(false);
        if (ok) {
          setSceneNoteDraftState((prev) => (prev === snapNoteDraft ? null : prev));
        }
      })
      .catch(() => {
        savingMemberActionRef.current = false;
        if (aliveRef.current) {
          setSavingMemberAction(false);
        }
      });
  };

  useEffect(() => {
    latestSceneNoteSaveRef.current = {
      dirty: memberNoteDirty && !props.readOnly,
      ready: workMetaReady,
      flush: () => handleSaveMemberNote(),
    };
  });

  const hasUnflushableEdits =
    (dirty && (titleOverLimit || savedNotice === 'error' || !workMetaReady)) ||
    (memberNoteDirty && !workMetaReady);
  const { onDirtyChange: notifyWorkDirtyChange } = props;
  useEffect(() => {
    notifyWorkDirtyChange?.(hasUnflushableEdits);
    return () => {
      notifyWorkDirtyChange?.(false);
    };
  }, [hasUnflushableEdits, notifyWorkDirtyChange]);

  const resolveThumbDropPosition = (
    event: DragEvent<HTMLButtonElement>,
    targetId: string,
  ): DropInsertPosition => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0) {
      return event.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
    }
    const sourceId = draggedMemberRef.current ?? '';
    const srcIdx = memberIds.indexOf(sourceId);
    const dstIdx = memberIds.indexOf(targetId);
    return srcIdx > dstIdx ? 'before' : 'after';
  };

  const openCurrentLightbox = (): void => {
    if (isSeries && seriesMemberAssets.length > 0) {
      const idx =
        previewAsset !== null
          ? Math.max(
              0,
              seriesMemberAssets.findIndex((a) => a.id === previewAsset.id),
            )
          : 0;
      props.onOpenLightbox(seriesMemberAssets, idx);
    } else if (previewAsset !== null) {
      props.onOpenLightbox([previewAsset], 0);
    }
  };

  const statusLabel = saving
    ? copy.common.saving
    : savedNotice === 'error'
      ? text.saveFailed
      : dirty
        ? text.unsavedEdits
        : text.autoSaved;

  return (
    <aside className="media-inspector" data-psb="media-inspector">
      <div className="mi-preview-wrap">
        <div className="mi-preview-box">
          <MediaThumbImage
            alt={effectiveTitle}
            assetId={previewAssetId}
            iconSize={24}
            mime={previewAsset?.mime}
            objectPosition={focalPointToObjectPosition(previewAsset?.focalPoint)}
            width={960}
          />
          <div className="stage-corner-bar" style={{ top: '8px', right: '8px' }}>
            {!isSeries ? (
              <Tooltip content={text.swapPhoto}>
                <button
                  aria-label={text.swapPhoto}
                  className="icon-btn icon-btn-sm"
                  data-psb="mi-swap-photo-btn"
                  disabled={props.readOnly || props.busyAction}
                  onClick={() => props.onOpenSwapPhoto(work.id, singleAssetId)}
                  type="button"
                >
                  <SwapIcon size={14} />
                </button>
              </Tooltip>
            ) : null}
            {previewAsset !== null ? (
              <Tooltip content={text.viewLargePhoto}>
                <button
                  aria-label={text.viewLargePhoto}
                  className="icon-btn icon-btn-sm"
                  data-psb="media-open-lightbox"
                  onClick={openCurrentLightbox}
                  type="button"
                >
                  <ZoomInIcon size={14} />
                </button>
              </Tooltip>
            ) : null}
            {props.canRevealInFolder && previewAsset !== null ? (
              <Tooltip content={messages.library.revealInFolder}>
                <button
                  aria-label={messages.library.revealInFolder}
                  className="icon-btn icon-btn-sm"
                  data-psb="media-reveal-asset"
                  onClick={() => props.onRevealAsset(previewAsset.path)}
                  type="button"
                >
                  <FolderIcon size={14} />
                </button>
              </Tooltip>
            ) : null}
          </div>
        </div>

        {isSeries && memberIds.length > 0 ? (
          <>
            <div
              aria-label={text.seriesStripAria}
              className="mi-series-strip mi-series-strip--scrollable"
              data-psb="mi-series-strip"
            >
              {memberIds.map((mid, mIdx) => {
                const ma = props.assetById.get(mid);
                const mName = ma ? ma.title || fileNameOf(ma.path) : mid;
                const isCoverFrame = effectiveSeriesCoverId === mid;
                const dropPos =
                  dropHint !== null && dropHint.targetId === mid && draggedMemberId !== mid
                    ? dropHint.position
                    : undefined;
                return (
                  <button
                    aria-current={mid === activeSeriesAssetId ? 'true' : undefined}
                    className="mi-series-thumb"
                    data-dragging={draggedMemberId === mid ? 'true' : undefined}
                    data-drop-pos={dropPos}
                    data-member-id={mid}
                    data-psb="mi-series-thumb"
                    draggable={!props.readOnly && memberIds.length > 1}
                    key={mid}
                    onClick={() => {
                      if (memberNoteDirty) {
                        handleSaveMemberNote();
                      }
                      setPreviewMemberId(mid);
                    }}
                    onDragEnd={() => {
                      draggedMemberRef.current = null;
                      setDraggedMemberId(null);
                      setDropHint(null);
                    }}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                        setDropHint((prev) => (prev?.targetId === mid ? null : prev));
                      }
                    }}
                    onDragOver={(event) => {
                      if (props.readOnly) {
                        return;
                      }
                      event.preventDefault();
                      if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
                        event.dataTransfer.dropEffect = 'move';
                      }
                      const pos = resolveThumbDropPosition(event, mid);
                      setDropHint((prev) =>
                        prev?.targetId === mid && prev.position === pos
                          ? prev
                          : { targetId: mid, position: pos },
                      );
                    }}
                    onDragStart={(event) => {
                      if (props.readOnly) {
                        event.preventDefault();
                        return;
                      }
                      draggedMemberRef.current = mid;
                      setDraggedMemberId(mid);
                      if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', mid);
                      }
                    }}
                    onDrop={(event) => {
                      if (props.readOnly) {
                        return;
                      }
                      event.preventDefault();
                      const sourceId =
                        draggedMemberRef.current ?? event.dataTransfer?.getData('text/plain') ?? '';
                      const pos =
                        dropHint?.targetId === mid
                          ? dropHint.position
                          : resolveThumbDropPosition(event, mid);
                      draggedMemberRef.current = null;
                      setDraggedMemberId(null);
                      setDropHint(null);
                      const next = reorderMembersByDrop(memberIds, sourceId, mid, pos);
                      if (next !== memberIds) {
                        commitSeriesMembersOrder(next);
                      }
                    }}
                    onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                      if (props.readOnly || !event.altKey || event.ctrlKey || event.metaKey) {
                        return;
                      }
                      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        const next = moveMember(memberIds, mid, 'up');
                        if (next !== memberIds) {
                          commitSeriesMembersOrder(next);
                        }
                      } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                        event.preventDefault();
                        const next = moveMember(memberIds, mid, 'down');
                        if (next !== memberIds) {
                          commitSeriesMembersOrder(next);
                        }
                      }
                    }}
                    title={mName}
                    type="button"
                  >
                    <MediaThumbImage
                      alt={mName}
                      assetId={mid}
                      mime={ma?.mime}
                      objectPosition={focalPointToObjectPosition(ma?.focalPoint)}
                      width={480}
                    />
                    <span className="mi-series-thumb-idx">{mIdx + 1}</span>
                    {isCoverFrame ? (
                      <span className="mi-series-thumb-cover">{text.coverBadgeShort}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <div className="mi-mem-card" data-psb="mi-series-member-card">
              <div className="mi-mem-card-head">
                <div className="mi-mem-card-title">
                  {interpolate(text.seriesMemberCardTitle, {
                    index: String(activeSeriesIndex + 1).padStart(2, '0'),
                    total: String(memberIds.length).padStart(2, '0'),
                    name: previewAsset ? previewAsset.title || fileNameOf(previewAsset.path) : '',
                  })}
                </div>
                <div className="psb-adj-bar-group">
                  <Tooltip content={text.moveMemberEarlier}>
                    <button
                      aria-label={text.moveMemberEarlier}
                      className="psb-adj-btn psb-adj-btn--compact"
                      data-psb="mi-series-move-prev"
                      disabled={props.readOnly || savingMemberAction || activeSeriesIndex <= 0}
                      onClick={() => handleMoveActiveMember('up')}
                      type="button"
                    >
                      <ChevronLeftIcon size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip content={text.moveMemberLater}>
                    <button
                      aria-label={text.moveMemberLater}
                      className="psb-adj-btn psb-adj-btn--compact"
                      data-psb="mi-series-move-next"
                      disabled={
                        props.readOnly ||
                        savingMemberAction ||
                        activeSeriesIndex >= memberIds.length - 1
                      }
                      onClick={() => handleMoveActiveMember('down')}
                      type="button"
                    >
                      <ChevronRightIcon size={14} />
                    </button>
                  </Tooltip>
                </div>
              </div>

              <div className="mi-mem-card-actions">
                <button
                  className={`psb-adj-btn psb-adj-btn--compact${
                    activeSeriesAssetId !== null && explicitCoverId === activeSeriesAssetId
                      ? ' psb-adj-btn--accent'
                      : ''
                  }`}
                  data-psb="mi-series-set-cover"
                  disabled={
                    props.readOnly ||
                    savingMemberAction ||
                    activeSeriesAssetId === null ||
                    explicitCoverId === activeSeriesAssetId
                  }
                  onClick={() => {
                    if (activeSeriesAssetId !== null) {
                      handleSetSeriesCover(activeSeriesAssetId);
                    }
                  }}
                  type="button"
                >
                  <BookmarkIcon
                    filled={
                      activeSeriesAssetId !== null && effectiveSeriesCoverId === activeSeriesAssetId
                    }
                    size={14}
                  />
                  <span>
                    {activeSeriesAssetId !== null && explicitCoverId === activeSeriesAssetId
                      ? text.coverPinnedBtn
                      : text.setCoverBtn}
                  </span>
                </button>

                <button
                  className={`psb-adj-btn psb-adj-btn--compact${
                    explicitCoverId === null ? ' psb-adj-btn--accent' : ''
                  }`}
                  data-psb="mi-series-cover-auto"
                  disabled={props.readOnly || savingMemberAction || explicitCoverId === null}
                  onClick={() => handleSetSeriesCover(null)}
                  type="button"
                >
                  <LayersIcon size={14} />
                  <span>{text.coverAutoBtn}</span>
                </button>
              </div>

              <div className="mi-mem-note-box">
                <textarea
                  aria-label={text.sceneNoteLabel}
                  className="field-textarea"
                  data-psb="mi-series-scene-note"
                  disabled={props.readOnly || !workMetaReady || savingMemberAction}
                  onBlur={() => {
                    if (memberNoteDirty) {
                      handleSaveMemberNote();
                    }
                  }}
                  onChange={(event) =>
                    setSceneNoteDraftState({
                      forKey: memberNoteKey,
                      value: event.target.value,
                    })
                  }
                  placeholder={
                    !isEditingSource && primaryMemberNote.length > 0
                      ? primaryMemberNote
                      : text.sceneNotePlaceholder
                  }
                  rows={2}
                  value={effectiveMemberNote}
                />
                <div className="mi-mem-note-foot">
                  <button
                    className="psb-adj-btn psb-adj-btn--compact psb-adj-btn--accent"
                    data-psb="mi-series-save-note"
                    disabled={
                      props.readOnly || !workMetaReady || savingMemberAction || !memberNoteDirty
                    }
                    onClick={handleSaveMemberNote}
                    type="button"
                  >
                    <CheckIcon size={12} />
                    <span>{text.saveSceneNoteBtn}</span>
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : null}

        <div className="mi-head-row">
          <span className="mi-kind-pill" data-tone="gold">
            {isSeries
              ? interpolate(text.seriesPill, { count: props.item.seriesCount })
              : text.singleWorkPill}
          </span>
          {dimText.length > 0 ? <span className="mi-note-sub num">{dimText}</span> : null}
        </div>

        {isSeries ? (
          <button
            className="btn btn-with-icon mi-stage-action-btn"
            data-psb="mi-arrange-series-btn"
            onClick={() => props.onOpenWorkEditor(work.id)}
            style={{ width: '100%' }}
            type="button"
          >
            <SeriesIcon size={14} />
            <span>{text.editSeriesAndPhotos}</span>
          </button>
        ) : null}
      </div>

      {previewAsset !== null &&
      !previewAsset.mime.startsWith('video/') &&
      props.onSaveAssetPatch !== undefined ? (
        <div className="insp-group" data-psb="mi-adjustments-group">
          <div className="insp-row">
            <PhotoRotationBar
              disabled={props.readOnly || props.busyAction}
              focalPoint={previewAsset.focalPoint}
              onApplyPatch={(patch) => {
                void props.onSaveAssetPatch?.(previewAsset.id, patch);
              }}
              rotation={previewAsset.rotation}
              testPrefix="mi"
            />
          </div>
          <div className="insp-row">
            <FocalPointEditor
              alt={previewAsset.title || fileNameOf(previewAsset.path)}
              assetId={previewAsset.id}
              disabled={props.readOnly || props.busyAction}
              focalPoint={previewAsset.focalPoint}
              height={previewAsset.height}
              onCommitFocalPoint={(focalPoint) =>
                props.onSaveAssetPatch?.(previewAsset.id, { focalPoint })
              }
              testPrefix="mi"
              width={previewAsset.width}
            />
          </div>
        </div>
      ) : null}

      {previewAsset !== null && props.onUpdateCulling !== undefined ? (
        <div className="insp-group">
          <CullingToolbar
            compact
            disabled={props.readOnly || props.busyAction}
            onUpdate={(patch) => props.onUpdateCulling?.(previewAsset.id, patch)}
            pickFlag={previewAsset.pickFlag ?? 'unflagged'}
            rating={previewAsset.rating ?? 0}
            testPrefix="mi-cull"
          />
        </div>
      ) : null}

      <div className="insp-group">
        {siteLocales.length > 1 ? (
          <div
            className="psb-locale-bar"
            data-psb="mi-work-locale-bar"
            style={{ marginBottom: 10 }}
          >
            <div
              {...workLocaleFluid.railProps}
              className={`psb-locale-pills ${workLocaleFade.className}`}
              role="tablist"
            >
              {workLocaleFluid.indicator}
              {siteLocales.map((loc) => {
                const isSrc = loc === props.sourceLocale;
                const filled =
                  (isSrc
                    ? effectiveTitle.trim().length > 0
                    : (effectiveTitleLoc[loc] ?? '').trim().length > 0) ||
                  (isSrc
                    ? (storyLocDraft?.[props.sourceLocale] ?? baselineStory).trim().length > 0
                    : (effectiveStoryLoc[loc] ?? '').trim().length > 0);
                const isTabOver = overLimitLocales.includes(loc);
                return (
                  <button
                    aria-selected={effectiveActiveLocale === loc}
                    className={`psb-locale-pill${effectiveActiveLocale === loc ? ' is-active' : ''}${isTabOver ? ' is-over-limit' : ''}`}
                    data-over-limit={isTabOver ? 'true' : undefined}
                    data-psb={`mi-work-locale-${loc}`}
                    key={loc}
                    onClick={() => {
                      if (memberNoteDirty) {
                        handleSaveMemberNote();
                      }
                      setActiveLocale(loc);
                    }}
                    role="tab"
                    type="button"
                  >
                    <span
                      className={`psb-locale-dot${isTabOver ? ' is-over-limit' : filled ? ' is-filled' : ''}`}
                    />
                    <span>{localeDisplayName(loc)}</span>
                  </button>
                );
              })}
            </div>
            <span className="psb-locale-progress num" data-psb="mi-work-locale-progress">
              {`${
                siteLocales.filter((loc) =>
                  loc === props.sourceLocale
                    ? effectiveTitle.trim().length > 0
                    : (effectiveTitleLoc[loc] ?? '').trim().length > 0,
                ).length
              }/${siteLocales.length}`}
            </span>
          </div>
        ) : null}
        <div className="insp-row">
          <div className="insp-label-bar">
            <label className="insp-label" htmlFor="mi-work-title">
              {isSeries ? text.seriesTitleLabel : text.titleLabel}
            </label>
            <span
              className="insp-count num"
              style={activeTitleOverLimit ? { color: 'var(--danger)' } : undefined}
            >
              {titleCount}/20
            </span>
          </div>
          <input
            aria-invalid={activeTitleOverLimit}
            className="field-input"
            data-psb="mi-work-title"
            disabled={props.readOnly || !workMetaReady}
            id="mi-work-title"
            onChange={(event) => {
              if (!workMetaReady) {
                return;
              }
              const val = event.target.value;
              if (isEditingSource) {
                setTitleDraft(val);
                if (props.sourceLocale in effectiveTitleLoc) {
                  setTitleLocDraft({ ...effectiveTitleLoc, [props.sourceLocale]: val });
                }
              } else {
                setTitleLocDraft({ ...effectiveTitleLoc, [effectiveActiveLocale]: val });
              }
              setSavedNotice('idle');
            }}
            placeholder={!isEditingSource ? effectiveTitle : undefined}
            type="text"
            value={activeTitleValue}
          />
          {!activeTitleOverLimit && overLimitLocales.length > 0 ? (
            <p className="ed-status-text" data-tone="error" role="alert">
              {interpolate(text.overLimitOtherLocales, {
                locales: formatLocaleList(
                  overLimitLocales
                    .filter((loc) => loc !== effectiveActiveLocale)
                    .map((loc) => localeDisplayName(loc)),
                  lang,
                ),
              })}
            </p>
          ) : null}
        </div>

        <div className="insp-row">
          <label className="insp-label" htmlFor="mi-work-story">
            {isSeries ? text.seriesStoryLabel : text.descriptionLabel}
          </label>
          <textarea
            className="field-textarea"
            data-psb="mi-work-story"
            disabled={props.readOnly || !workMetaReady}
            id="mi-work-story"
            onChange={(event) => {
              if (!workMetaReady) {
                return;
              }
              setStoryLocDraft({
                ...effectiveStoryLoc,
                [effectiveActiveLocale]: event.target.value,
              });
              setSavedNotice('idle');
            }}
            placeholder={
              !isEditingSource && baselineStory.length > 0
                ? baselineStory
                : isSeries
                  ? text.seriesStoryPlaceholder
                  : text.singleStoryPlaceholder
            }
            rows={3}
            value={activeStoryValue}
          />
        </div>

        {!isSeries ? (
          <div className="insp-row insp-row-cf">
            <div className="insp-label-bar">
              <span className="insp-label">{text.customFieldsLabel}</span>
              <button
                className="btn btn-sm"
                data-psb="mi-cf-add-btn"
                disabled={props.readOnly || !workMetaReady}
                onClick={() => {
                  if (!workMetaReady) {
                    return;
                  }
                  const nextIdx = effectiveCustomFields.length + 1;
                  setCustomFieldsDraft([
                    ...effectiveCustomFields,
                    { key: `field_${Date.now()}_${nextIdx}`, label: '', value: '' },
                  ]);
                  setSavedNotice('idle');
                }}
                type="button"
              >
                <PlusIcon size={12} />
                <span>{text.addFieldBtn}</span>
              </button>
            </div>
            {effectiveCustomFields.length === 0 ? null : (
              <div className="mi-cf-rows">
                {effectiveCustomFields.map((cf, idx) => (
                  <div className="custom-field-row" key={cf.key || idx}>
                    <input
                      aria-label={text.fieldLabelPlaceholder}
                      className="field-input"
                      disabled={props.readOnly || !workMetaReady}
                      onChange={(event) => {
                        if (!workMetaReady) {
                          return;
                        }
                        const updated = effectiveCustomFields.map((entry, i) =>
                          i === idx ? { ...entry, label: event.target.value } : entry,
                        );
                        setCustomFieldsDraft(updated);
                        setSavedNotice('idle');
                      }}
                      placeholder={text.fieldLabelPlaceholder}
                      type="text"
                      value={cf.label}
                    />
                    <input
                      aria-label={text.fieldValuePlaceholder}
                      className="field-input"
                      disabled={props.readOnly || !workMetaReady}
                      onChange={(event) => {
                        if (!workMetaReady) {
                          return;
                        }
                        const updated = effectiveCustomFields.map((entry, i) =>
                          i === idx ? { ...entry, value: event.target.value } : entry,
                        );
                        setCustomFieldsDraft(updated);
                        setSavedNotice('idle');
                      }}
                      placeholder={text.fieldValuePlaceholder}
                      type="text"
                      value={cf.value}
                    />
                    <button
                      aria-label={text.removeFieldBtn}
                      className="icon-btn icon-btn-sm icon-btn-danger"
                      disabled={props.readOnly || !workMetaReady}
                      onClick={() => {
                        if (!workMetaReady) {
                          return;
                        }
                        setCustomFieldsDraft(effectiveCustomFields.filter((_, i) => i !== idx));
                        setSavedNotice('idle');
                      }}
                      title={text.removeFieldBtn}
                      type="button"
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        <div className="insp-row">
          <div className="insp-label-bar">
            <span className="insp-label">{text.collectionsMultiLabel}</span>
            <span className="insp-count num">{props.item.collectionIds.length}</span>
          </div>
          {treeCollections.length === 0 ? (
            <div className="mi-note-sub">{text.noCollectionsYet}</div>
          ) : (
            <div className="mi-col-chips">
              {treeCollections.map(({ col, isChild }) => {
                const picked = col.workIds.includes(work.id);
                const label = isChild ? `${col.name}` : col.name;
                return (
                  <button
                    aria-pressed={picked}
                    className={`mi-col-chip${isChild ? ' is-child' : ''}`}
                    disabled={props.readOnly || colBusyId === col.id}
                    key={col.id}
                    onClick={() => {
                      setColBusyId(col.id);
                      void props
                        .onToggleWorkCollection(work.id, col.id, !picked)
                        .catch(() => undefined)
                        .finally(() => {
                          if (aliveRef.current) {
                            setColBusyId(null);
                          }
                        });
                    }}
                    title={label}
                    type="button"
                  >
                    <span className="mi-col-chip-text">{label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="insp-row">
          <div className="mi-visibility-row">
            <span>{text.hideFromSiteTitle}</span>
            <Switch
              ariaLabel={text.hideFromSiteTitle}
              checked={effectiveWithdrawn}
              dataPsb="mi-withdrawn-switch"
              disabled={props.readOnly || !workMetaReady || saving}
              onCheckedChange={(next) => {
                if (!workMetaReady) return;
                setWithdrawnDraft(next);
                setSavedNotice('idle');
                void commitSave({ withdrawn: next });
              }}
            />
          </div>
        </div>

        <div className="mi-autosave-bar">
          <span
            className="mi-autosave-hint"
            data-dirty={String(dirty)}
            data-state={saving ? 'saving' : savedNotice}
          >
            {!saving && !dirty && savedNotice !== 'error' ? <CheckIcon size={12} /> : null}
            <span>{statusLabel}</span>
          </span>
          <div className="mi-autosave-actions">
            {dirty ? (
              <>
                <button
                  className="btn btn-sm btn-with-icon"
                  disabled={props.readOnly || saving}
                  onClick={handleResetEdits}
                  type="button"
                >
                  <HistoryRestoreIcon size={14} />
                  <span>{text.undoEdits}</span>
                </button>
                <button
                  className="btn btn-primary btn-sm"
                  data-psb="mi-save-work-btn"
                  disabled={props.readOnly || !workMetaReady || saving || titleOverLimit}
                  onClick={() => void commitSave()}
                  type="button"
                >
                  {text.saveBtn}
                </button>
              </>
            ) : !isSeries ? (
              <a
                className="btn btn-sm btn-with-icon"
                data-psb="mi-open-detail-link"
                href={workEditorHash(work.id)}
              >
                <span>{text.detailEditorLink}</span>
                <ChevronRightIcon size={14} />
              </a>
            ) : null}
          </div>
        </div>
      </div>

      {props.pageTitles.length > 0 ? (
        <div className="insp-group">
          <div className="meta-row" style={{ borderBottom: 0 }}>
            <span className="meta-k">{text.usedInPages}</span>
            <span className="meta-v">{formatLocaleList(props.pageTitles, lang)}</span>
          </div>
        </div>
      ) : null}

      {!isSeries ? <ExifDetailsSection asset={previewAsset} detail={null} lang={lang} /> : null}

      {isSeries ? (
        <details className="insp-details">
          <summary>{text.moreActions}</summary>
          <div className="insp-details-body">
            <div className="meta-row">
              <span className="meta-k">{text.membersLabel}</span>
              <span className="meta-v num">
                {interpolate(text.membersCount, {
                  count: memberIds.length > 0 ? memberIds.length : props.item.seriesCount,
                })}
              </span>
            </div>
            <div className="meta-row" style={{ marginBottom: '10px' }}>
              <span className="meta-k">{text.coverLabel}</span>
              <span className="meta-v">
                {(() => {
                  const coverObj =
                    effectiveSeriesCoverId !== null
                      ? props.assetById.get(effectiveSeriesCoverId)
                      : undefined;
                  return coverObj ? coverObj.title || fileNameOf(coverObj.path) : '—';
                })()}
              </span>
            </div>
            <button
              className="btn btn-danger"
              data-psb="mi-dissolve-series-btn"
              disabled={props.readOnly || props.busyAction}
              onClick={() => props.onRequestDeleteWork(work.id, 'dissolve-series', effectiveTitle)}
              style={{ width: '100%' }}
              type="button"
            >
              {text.dissolveSeries}
            </button>
          </div>
        </details>
      ) : (
        <div className="mi-footer-actions">
          <button
            className="btn"
            data-psb="mi-demote-raw-btn"
            disabled={props.readOnly || props.busyAction}
            onClick={() => props.onRequestDeleteWork(work.id, 'demote-single', effectiveTitle)}
            type="button"
          >
            {text.demoteToRaw}
          </button>
        </div>
      )}
    </aside>
  );
}

export function MediaInspectorPane(props: MediaInspectorPaneProps): ReactElement {
  const client = useContext(StudioClientContext);
  const lang = useUiLanguage();
  const text = pickText(INSPECTOR_TEXT, lang);
  const [loadedLocales, setLoadedLocales] = useState<readonly string[] | null>(null);

  useEffect(() => {
    if (props.locales !== undefined || client === null) {
      return;
    }
    let alive = true;
    void client
      .state()
      .then((res) => {
        if (!alive || !res.ok) {
          return;
        }
        setLoadedLocales(res.value.project.site.locales ?? [props.sourceLocale]);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, props.locales, props.sourceLocale]);

  const resolvedLocales = props.locales ?? loadedLocales ?? [props.sourceLocale];

  if (props.item === null) {
    return (
      <aside className="media-inspector" data-psb="media-inspector">
        <div className="media-empty" style={{ margin: 'auto 0' }}>
          <div>{text.noSelectionEmpty}</div>
        </div>
      </aside>
    );
  }

  if (props.item.itemType === 'raw' && props.item.asset !== null) {
    return (
      <RawAssetInspector
        asset={props.item.asset}
        assetDetail={props.assetDetail}
        busyAction={props.busyAction}
        canRevealInFolder={props.canRevealInFolder}
        item={props.item}
        key={props.item.key}
        libraryLoaded={props.libraryLoaded !== false}
        locales={resolvedLocales}
        onCreateSingle={props.onCreateSingle}
        onDirtyChange={props.onDirtyChange}
        onOpenLightbox={props.onOpenLightbox}
        onRevealAsset={props.onRevealAsset}
        onSaveAssetMeta={props.onSaveAssetMeta}
        onSaveAssetPatch={props.onSaveAssetPatch}
        onUpdateCulling={props.onUpdateCulling}
        readOnly={props.readOnly}
        sourceLocale={props.sourceLocale}
      />
    );
  }

  if (props.item.work !== null) {
    return (
      <WorkQuickInspector
        assetById={props.assetById}
        busyAction={props.busyAction}
        canRevealInFolder={props.canRevealInFolder}
        collections={props.collections}
        item={props.item}
        key={props.item.key}
        locales={resolvedLocales}
        onDirtyChange={props.onDirtyChange}
        onOpenLightbox={props.onOpenLightbox}
        onOpenSwapPhoto={props.onOpenSwapPhoto}
        onOpenWorkEditor={props.onOpenWorkEditor}
        onRequestDeleteWork={props.onRequestDeleteWork}
        onRevealAsset={props.onRevealAsset}
        onSaveAssetPatch={props.onSaveAssetPatch}
        onSaveWorkMeta={props.onSaveWorkMeta}
        onToggleWorkCollection={props.onToggleWorkCollection}
        onUpdateCulling={props.onUpdateCulling}
        pageTitles={props.pageTitleListByWork[props.item.work.id] ?? []}
        readOnly={props.readOnly}
        sourceLocale={props.sourceLocale}
        workMeta={props.workMeta}
        workMetaLoading={props.workMetaLoading}
      />
    );
  }

  return (
    <aside className="media-inspector" data-psb="media-inspector">
      <div className="media-empty" style={{ margin: 'auto 0' }}>
        <div>{interpolate(messages.library.detailLoading, {})}</div>
      </div>
    </aside>
  );
}
