/**
 * 导入照片页（1:1 原型重构版 `#view-import`）：
 * - `desktop` 模式：空态选片舞台（选择照片 / 选择文件夹 / 拖拽文件夹）→ 挑片队列网格（筛选胶囊 / EXIF 与格式标签 / 灯箱大图 / 原地导入 + 建单作或建组照）。
 * - `server` 模式：浏览器多选 / 选文件夹 / 拖拽队列 → 客户端校验 → 4 MiB 分片断点上传（含 SHA-256 秒传与单分片重试）→ commit 入库 + 可选建作品。
 * - 完整保留全部既有导出符号与真实后端调用链，严禁复制原型的假示例批次。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ChangeEvent,
  DragEvent,
  InputHTMLAttributes,
  KeyboardEvent,
  ReactElement,
} from 'react';
import {
  AlertTriangleIcon,
  CheckIcon,
  FolderIcon,
  HistoryRestoreIcon,
  ImportPhotoIcon,
  PhotoIcon,
  PlusIcon,
  Switch,
  ZoomInIcon,
  formatDimensions,
} from '@psb/ui-kit';

import {
  errorKindLabels,
  interpolate,
  messages,
  pickText,
  uiLanguage,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import { BEFORE_ROUTE_CHANGE } from '../../app/router.js';
import type { StudioClient } from '../../data/client.js';
import { useRuntimeContext } from '../../data/runtime-context.js';
import type {
  ErrorKind,
  ImportApplyPayload,
  ImportCandidateView,
  ImportScanPayload,
} from '../../data/types.js';
import { u3Copy } from '../library/u3-copy.js';
import { useReadOnlyLock } from '../library/use-readonly-lock.js';
import { useSafeImportThumbUrl } from '../library/use-safe-image.js';
import { ImportBottomBar } from './ImportBottomBar.js';
import type { ImportBottomBarCopy, ServerChunkProgressItem } from './ImportBottomBar.js';
import { ImportLightbox } from './ImportLightbox.js';
import type { ImportLightboxItem } from './ImportLightbox.js';

import {
  applyScanCandidateFilter,
  BROWSER_PREVIEWABLE_MIMES,
  createBatchedDimensionProber,
  defaultSelection,
  extractDroppedFiles,
  formatBadgeLabel,
  formatBytes,
  MAX_DIM_PROBE_CONCURRENCY,
  MAX_EAGER_DIM_PROBES,
  normalizeDirPrefix,
  normalizePathKey,
  parentDirectoryOf,
  RAW_MIMES,
  runPostImportWorks,
  UPLOAD_CHUNK_SIZE,
  uploadSingleFile,
  validateUploadFile,
  type BatchedDimensionProber,
  type DimensionProbeTask,
  type PostImportMode,
  type PostImportSummary,
  type ScanCandidateFilter,
  type UploadQueueItemState,
} from './import-model.js';
export type { PostImportMode, PostImportSummary };

const IMPORT_ACCEPT_ATTR =
  '.jpg,.jpeg,.png,.webp,.tiff,.tif,.heic,.heif,.dng,.cr2,.cr3,.nef,.arw,.raf,.orf,.rw2,image/jpeg,image/png,image/webp,image/tiff,image/heic,image/heif';

const WEBKIT_DIRECTORY_ATTR = { webkitdirectory: '' } as InputHTMLAttributes<HTMLInputElement>;

type ImportFilter = 'all' | 'unimported' | 'imported';

type ScanState =
  | Readonly<{ phase: 'idle' }>
  | Readonly<{ phase: 'scanning'; directory: string }>
  | Readonly<{ phase: 'ready'; payload: ImportScanPayload }>
  | Readonly<{ phase: 'failed'; errorKind: ErrorKind }>;

type ApplyState =
  | Readonly<{ phase: 'idle' }>
  | Readonly<{ phase: 'applying'; requested: number; paths: readonly string[] }>
  | Readonly<{
      phase: 'done';
      payload: ImportApplyPayload;
      requested: number;
      paths: readonly string[];
    }>
  | Readonly<{
      phase: 'failed';
      errorKind: ErrorKind;
      requested: number;
      paths: readonly string[];
    }>;

export interface ImportPageProps {
  readonly client: StudioClient;
  /** 应用成功后通知容器拉一遍 `/api/state`（计数与新素材列表）。 */
  readonly onImported: () => void;
  /** 外部只读接管锁（例如 AI 接管或损坏 `.lock` 状态）。 */
  readonly readOnly?: boolean;
}

interface ImportUiCopy {
  readonly desktopHeroTitle: string;
  readonly serverHeroTitle: string;
  readonly pickPhotosBtn: string;
  readonly pickFolderBtn: string;
  readonly appendPhotosBtn: string;
  readonly reselectBtn: string;
  readonly selectAllBtn: string;
  readonly deselectAllBtn: string;
  readonly filterAria: string;
  readonly filterAll: string;
  readonly filterUnimported: string;
  readonly filterImported: string;
  readonly filterEmpty: string;
  readonly statTotal: string;
  readonly statSelected: string;
  readonly statUnimported: string;
  readonly statImported: string;
  readonly selectedSummary: string;
  readonly photoUnitSuffix: string;
  readonly readySummary: string;
  readonly dupSummary: string;
  readonly importedSummary: string;
  readonly failedSummary: string;
  readonly skippedScanNote: string;
  readonly skippedNonImageSummary: string;
  readonly noPhotosFound: string;
  readonly rawHint: string;
  readonly heicHint: string;
  readonly exifOnImportHint: string;
  readonly serverQuotaLeft: string;
  readonly serverQuotaRight: string;
  readonly specFormats: string;
  readonly specOriginals: string;
  readonly specPrivacy: string;
  readonly serverSourcePrefix: string;
  readonly multiFolderError: string;
  readonly recursiveLabel: string;
  readonly dropEmptyError: string;
  readonly dropNotFoundError: string;
  readonly dropSymlinkError: string;
  readonly dropUnsupportedError: string;
  readonly emptyFileError: string;
  readonly invalidFileNameError: string;
  readonly leaveActiveImportConfirm: string;
  readonly viewInLibrary: string;
  readonly duplicateNote: string;
  readonly chunkProgress: string;
  readonly removeItem: string;
  readonly tagImported: string;
  readonly tagDuplicate: string;
  readonly tagCorrupt: string;
  readonly tagFailed: string;
  readonly zoomAria: string;
  readonly zoomTitle: string;
  readonly lightboxDialogAria: string;
  readonly lightboxCloseAria: string;
  readonly lightboxPrevAria: string;
  readonly lightboxNextAria: string;
  readonly lightboxNoPreview: string;
  readonly scanningFolder: string;
  readonly importingProgress: string;
  readonly uploadingProgress: string;
  readonly doneDesktop: string;
  readonly doneDesktopSkipped: string;
  readonly doneDesktopFailed: string;
  readonly doneServer: string;
  readonly doneServerDup: string;
  readonly doneServerFailed: string;
  readonly bottomBar: ImportBottomBarCopy;
}

const IMPORT_BOTTOM_BAR_COPY: Readonly<Record<Locale, ImportBottomBarCopy>> = {
  'zh-CN': {
    modeLibraryOnly: '不建作品',
    modeCreateSingles: '每张建单作',
    modeCreateSeries: '合并建组照',
    modeGroupAria: '导入后处理方式',
    startLabel: '开始导入',
    runningLabel: '正在导入…',
    cancelLabel: '取消导入',
    cancelingLabel: '正在取消…',
    continueNextLabel: '继续导入下一批',
    goMediaLabel: '前往照片与作品',
    goPreviewLabel: '去预览',
    retryFailedLabel: '重试失败项',
    clearDoneLabel: '清空已完成',
    openSeriesEditorLabel: '打开组照编排',
    seriesTitleSaveFailed: '组照已创建，但标题保存失败，可在组照编辑页手动修改。',
    seriesSkippedDuplicates: '已跳过 {count} 张站内已有照片，未重复加入新组照。',
    allDuplicatesSkipped: '所选照片均已存在于站内，未新建作品。',
  },
  'zh-TW': {
    modeLibraryOnly: '不建作品',
    modeCreateSingles: '每張建單作',
    modeCreateSeries: '合併建組照',
    modeGroupAria: '匯入後處理方式',
    startLabel: '開始匯入',
    runningLabel: '正在匯入…',
    cancelLabel: '取消匯入',
    cancelingLabel: '正在取消…',
    continueNextLabel: '繼續匯入下一批',
    goMediaLabel: '前往照片與作品',
    goPreviewLabel: '前往預覽',
    retryFailedLabel: '重試失敗項',
    clearDoneLabel: '清空已完成',
    openSeriesEditorLabel: '開啟組照編排',
    seriesTitleSaveFailed: '組照已建立，但標題儲存失敗，可在組照編輯頁手動修改。',
    seriesSkippedDuplicates: '已略過 {count} 張站內已有照片，未重複加入新組照。',
    allDuplicatesSkipped: '所選照片皆已存在於站內，未新建作品。',
  },
  en: {
    modeLibraryOnly: 'Library only',
    modeCreateSingles: 'As single works',
    modeCreateSeries: 'As one series',
    modeGroupAria: 'After import',
    startLabel: 'Start import',
    runningLabel: 'Importing…',
    cancelLabel: 'Cancel import',
    cancelingLabel: 'Canceling…',
    continueNextLabel: 'Import another batch',
    goMediaLabel: 'Open Photos & Works',
    goPreviewLabel: 'Preview',
    retryFailedLabel: 'Retry failed',
    clearDoneLabel: 'Clear completed',
    openSeriesEditorLabel: 'Open series editor',
    seriesTitleSaveFailed:
      'Series created, but saving its title failed. You can rename it in the series editor.',
    seriesSkippedDuplicates: 'Skipped {count} photo(s) already in the library for the new series.',
    allDuplicatesSkipped: 'All selected photos already exist in the library; no new work created.',
  },
  ja: {
    modeLibraryOnly: '作品を作成しない',
    modeCreateSingles: '1枚ずつ単写真に',
    modeCreateSeries: 'まとめて組写真に',
    modeGroupAria: 'インポート後の処理',
    startLabel: 'インポート開始',
    runningLabel: 'インポート中…',
    cancelLabel: '取り込みを中止',
    cancelingLabel: '中止しています…',
    continueNextLabel: '続けて次のバッチを取り込む',
    goMediaLabel: '写真と作品を開く',
    goPreviewLabel: 'プレビューへ',
    retryFailedLabel: '失敗分を再試行',
    clearDoneLabel: '完了済みをクリア',
    openSeriesEditorLabel: '組写真エディターを開く',
    seriesTitleSaveFailed:
      '組写真は作成されましたが、タイトルの保存に失敗しました。編集画面で変更できます。',
    seriesSkippedDuplicates: '既存の {count} 枚は新しい組写真から除外しました。',
    allDuplicatesSkipped: '選択した写真はすべて登録済みのため、新しい作品は作成されませんでした。',
  },
};

const IMPORT_UI_COPY: Readonly<Record<Locale, ImportUiCopy>> = {
  'zh-CN': {
    desktopHeroTitle: '拖入或选择照片',
    serverHeroTitle: '拖入或选择照片',
    pickPhotosBtn: '选择照片',
    pickFolderBtn: '选择文件夹',
    appendPhotosBtn: '追加照片',
    reselectBtn: '重新选择',
    selectAllBtn: '全选',
    deselectAllBtn: '取消全选',
    filterAria: '按导入状态筛选',
    filterAll: '全部',
    filterUnimported: '未导入',
    filterImported: '已导入',
    filterEmpty: '当前筛选条件下没有照片',
    statTotal: '总计',
    statSelected: '已选',
    statUnimported: '未导入',
    statImported: '已导入',
    selectedSummary: '已选',
    photoUnitSuffix: '张',
    readySummary: '待导入',
    dupSummary: '已存在跳过',
    importedSummary: '已入库',
    failedSummary: '失败',
    skippedScanNote: '另有 {count} 个不支持或损坏文件已跳过',
    skippedNonImageSummary: '已跳过 {count} 个非图片文件',
    noPhotosFound: '该文件夹内没有可导入的照片',
    rawHint: '相机 RAW',
    heicHint: 'HEIC',
    exifOnImportHint: '',
    serverQuotaLeft: '支持 JPG / PNG / WebP / TIFF / HEIC 及相机 RAW',
    serverQuotaRight: '单张上限 100 MB',
    specFormats: 'JPG · PNG · WebP · TIFF · HEIC · RAW',
    specOriginals: '仅复制入库，原文件保持只读',
    specPrivacy: '导出自动去除 GPS 坐标',
    serverSourcePrefix: '本机照片 ({count} 张)',
    multiFolderError: '请一次选择同一个文件夹里的照片',
    recursiveLabel: '包含子文件夹',
    dropEmptyError: '未检测到有效文件或文件夹',
    dropNotFoundError: '拖入的文件或文件夹不存在',
    dropSymlinkError: '为保证素材安全，不支持拖入符号链接文件或目录',
    dropUnsupportedError: '拖入的文件中没有受支持的照片格式',
    emptyFileError: '文件大小为 0，无法上传',
    invalidFileNameError: '文件名不能包含冒号且长度不能超过 255 个字符',
    leaveActiveImportConfirm: '正在导入照片，离开当前页面将中断剩余任务。确定要离开吗？',
    viewInLibrary: '在照片库查看',
    duplicateNote: '站内已存在相同原片',
    chunkProgress: '{done}/{total}',
    removeItem: '移除',
    tagImported: '已入库',
    tagDuplicate: '已存在',
    tagCorrupt: '已跳过',
    tagFailed: '上传失败',
    zoomAria: '查看大图 {name}',
    zoomTitle: '查看大图',
    lightboxDialogAria: '大图预览',
    lightboxCloseAria: '关闭大图预览 (Esc)',
    lightboxPrevAria: '上一张',
    lightboxNextAria: '下一张',
    lightboxNoPreview: '导入后将生成预览图。',
    scanningFolder: '正在扫描文件夹…',
    importingProgress: '正在导入（{count} 张）…',
    uploadingProgress: '正在上传（{done}/{total}）…',
    doneDesktop: '已导入 {added} 张照片',
    doneDesktopSkipped: '跳过 {skipped} 张',
    doneDesktopFailed: '异常 {failed} 个',
    doneServer: '已入库 {done} 张照片',
    doneServerDup: '跳过已有 {dup} 张',
    doneServerFailed: '失败 {failed} 个',
    bottomBar: IMPORT_BOTTOM_BAR_COPY['zh-CN'],
  },
  'zh-TW': {
    desktopHeroTitle: '拖入或選擇照片',
    serverHeroTitle: '拖入或選擇照片',
    pickPhotosBtn: '選擇照片',
    pickFolderBtn: '選擇資料夾',
    appendPhotosBtn: '追加照片',
    reselectBtn: '重新選擇',
    selectAllBtn: '全選',
    deselectAllBtn: '取消全選',
    filterAria: '依匯入狀態篩選',
    filterAll: '全部',
    filterUnimported: '未匯入',
    filterImported: '已匯入',
    filterEmpty: '目前篩選條件下沒有照片',
    statTotal: '總計',
    statSelected: '已選',
    statUnimported: '未匯入',
    statImported: '已匯入',
    selectedSummary: '已選',
    photoUnitSuffix: '張',
    readySummary: '待匯入',
    dupSummary: '已存在略過',
    importedSummary: '已入庫',
    failedSummary: '失敗',
    skippedScanNote: '另有 {count} 個不支援或損壞檔案已略過',
    skippedNonImageSummary: '已略過 {count} 個非圖片檔案',
    noPhotosFound: '該資料夾內沒有可匯入的照片',
    rawHint: '相機 RAW',
    heicHint: 'HEIC',
    exifOnImportHint: '',
    serverQuotaLeft: '支援 JPG / PNG / WebP / TIFF / HEIC 及相機 RAW',
    serverQuotaRight: '單張上限 100 MB',
    specFormats: 'JPG · PNG · WebP · TIFF · HEIC · RAW',
    specOriginals: '僅複製入庫，原檔案維持唯讀',
    specPrivacy: '匯出自動移除 GPS 座標',
    serverSourcePrefix: '本機照片 ({count} 張)',
    multiFolderError: '請一次選擇同一個資料夾裡的照片',
    recursiveLabel: '包含子資料夾',
    dropEmptyError: '未偵測到有效檔案或資料夾',
    dropNotFoundError: '拖入的檔案或資料夾不存在',
    dropSymlinkError: '為確保素材安全，不支援拖入符號連結檔案或目錄',
    dropUnsupportedError: '拖入的檔案中沒有受支援的照片格式',
    emptyFileError: '檔案大小為 0，無法上傳',
    invalidFileNameError: '檔案名稱不能包含冒號且長度不可超過 255 個字元',
    leaveActiveImportConfirm: '正在匯入照片，離開目前頁面將中斷剩餘任務。確定要離開嗎？',
    viewInLibrary: '在照片庫檢視',
    duplicateNote: '站內已存在相同原片',
    chunkProgress: '{done}/{total}',
    removeItem: '移除',
    tagImported: '已入庫',
    tagDuplicate: '已存在',
    tagCorrupt: '已略過',
    tagFailed: '上傳失敗',
    zoomAria: '檢視大圖 {name}',
    zoomTitle: '檢視大圖',
    lightboxDialogAria: '大圖預覽',
    lightboxCloseAria: '關閉大圖預覽 (Esc)',
    lightboxPrevAria: '上一張',
    lightboxNextAria: '下一張',
    lightboxNoPreview: '匯入後將產生預覽圖。',
    scanningFolder: '正在掃描資料夾…',
    importingProgress: '正在匯入（{count} 張）…',
    uploadingProgress: '正在上傳（{done}/{total}）…',
    doneDesktop: '已匯入 {added} 張照片',
    doneDesktopSkipped: '略過 {skipped} 張',
    doneDesktopFailed: '異常 {failed} 個',
    doneServer: '已入庫 {done} 張照片',
    doneServerDup: '略過已有 {dup} 張',
    doneServerFailed: '失敗 {failed} 個',
    bottomBar: IMPORT_BOTTOM_BAR_COPY['zh-TW'],
  },
  en: {
    desktopHeroTitle: 'Drop or choose photos',
    serverHeroTitle: 'Drop or choose photos',
    pickPhotosBtn: 'Choose photos',
    pickFolderBtn: 'Choose folder',
    appendPhotosBtn: 'Add photos',
    reselectBtn: 'Reselect',
    selectAllBtn: 'Select all',
    deselectAllBtn: 'Clear selection',
    filterAria: 'Filter queue by import status',
    filterAll: 'All',
    filterUnimported: 'Unimported',
    filterImported: 'Imported',
    filterEmpty: 'No photos match this filter',
    statTotal: 'Total',
    statSelected: 'Selected',
    statUnimported: 'Unimported',
    statImported: 'Imported',
    selectedSummary: 'Selected',
    photoUnitSuffix: '',
    readySummary: 'Ready',
    dupSummary: 'Already in library',
    importedSummary: 'Imported',
    failedSummary: 'Failed',
    skippedScanNote: 'Skipped {count} unsupported or unreadable file(s)',
    skippedNonImageSummary: 'Skipped {count} non-image file(s)',
    noPhotosFound: 'No importable photos found in this folder',
    rawHint: 'Camera RAW',
    heicHint: 'HEIC',
    exifOnImportHint: '',
    serverQuotaLeft: 'Supports JPG / PNG / WebP / TIFF / HEIC & Camera RAW',
    serverQuotaRight: 'Max 100 MB per file',
    specFormats: 'JPG · PNG · WebP · TIFF · HEIC · RAW',
    specOriginals: 'Originals stay untouched on disk',
    specPrivacy: 'GPS coordinates stripped on export',
    serverSourcePrefix: 'Local photos ({count})',
    multiFolderError: 'Choose photos from a single folder at a time',
    recursiveLabel: 'Include subfolders',
    dropEmptyError: 'No valid files or folders detected',
    dropNotFoundError: 'Dropped file or folder was not found',
    dropSymlinkError: 'Symbolic links are not supported for import',
    dropUnsupportedError: 'No supported photo files were found in the drop',
    emptyFileError: 'File is empty and cannot be uploaded',
    invalidFileNameError: 'Filename must not contain ":" or exceed 255 characters',
    leaveActiveImportConfirm:
      'An import is currently running. Leaving this page will cancel remaining uploads. Leave anyway?',
    viewInLibrary: 'View in library',
    duplicateNote: 'Identical original already in library',
    chunkProgress: '{done}/{total}',
    removeItem: 'Remove',
    tagImported: 'Imported',
    tagDuplicate: 'Exists',
    tagCorrupt: 'Skipped',
    tagFailed: 'Failed',
    zoomAria: 'View full size {name}',
    zoomTitle: 'View full size',
    lightboxDialogAria: 'Photo preview',
    lightboxCloseAria: 'Close preview (Esc)',
    lightboxPrevAria: 'Previous photo',
    lightboxNextAria: 'Next photo',
    lightboxNoPreview: 'Preview is generated after import.',
    scanningFolder: 'Scanning folder…',
    importingProgress: 'Importing ({count})…',
    uploadingProgress: 'Uploading ({done}/{total})…',
    doneDesktop: 'Imported {added} photo(s)',
    doneDesktopSkipped: 'Skipped {skipped} photo(s)',
    doneDesktopFailed: 'Failed {failed} photo(s)',
    doneServer: 'Uploaded {done} photo(s)',
    doneServerDup: 'Skipped {dup} existing',
    doneServerFailed: '{failed} failed',
    bottomBar: IMPORT_BOTTOM_BAR_COPY.en,
  },
  ja: {
    desktopHeroTitle: '写真をドロップまたは選択',
    serverHeroTitle: '写真をドロップまたは選択',
    pickPhotosBtn: '写真を選択',
    pickFolderBtn: 'フォルダーを選択',
    appendPhotosBtn: '写真を追加',
    reselectBtn: '選び直す',
    selectAllBtn: 'すべて選択',
    deselectAllBtn: 'すべて解除',
    filterAria: '取り込み状態で絞り込む',
    filterAll: 'すべて',
    filterUnimported: '未取り込み',
    filterImported: '取り込み済み',
    filterEmpty: 'この条件に一致する写真がありません',
    statTotal: '合計',
    statSelected: '選択',
    statUnimported: '未取り込み',
    statImported: '取り込み済み',
    selectedSummary: '選択中',
    photoUnitSuffix: '枚',
    readySummary: '待機中',
    dupSummary: '既存スキップ',
    importedSummary: '登録済み',
    failedSummary: '失敗',
    skippedScanNote: '未対応または破損したファイル {count} 件をスキップしました',
    skippedNonImageSummary: '画像以外のファイル {count} 件をスキップしました',
    noPhotosFound: 'このフォルダーに取り込める写真がありません',
    rawHint: 'カメラ RAW',
    heicHint: 'HEIC',
    exifOnImportHint: '',
    serverQuotaLeft: 'JPG / PNG / WebP / TIFF / HEIC・カメラ RAW に対応',
    serverQuotaRight: '1 ファイル最大 100 MB',
    specFormats: 'JPG · PNG · WebP · TIFF · HEIC · RAW',
    specOriginals: '原版ファイルは変更せずコピー登録',
    specPrivacy: '書き出し時に GPS 座標を自動除去',
    serverSourcePrefix: 'ローカル写真 ({count} 枚)',
    multiFolderError: '1 回につき同じフォルダー内の写真を選択してください',
    recursiveLabel: 'サブフォルダーを含む',
    dropEmptyError: '有効なファイルまたはフォルダーがありません',
    dropNotFoundError: 'ドロップしたファイルまたはフォルダーが見つかりません',
    dropSymlinkError: '安全のためシンボリックリンクは取り込めません',
    dropUnsupportedError: '対応している写真ファイルが見つかりませんでした',
    emptyFileError: 'ファイルサイズが 0 のためアップロードできません',
    invalidFileNameError: 'ファイル名にコロンは使えず、255 文字以内である必要があります',
    leaveActiveImportConfirm:
      '写真の取り込みが進行中です。ページを離れると残りの処理が中断されます。移動しますか？',
    viewInLibrary: 'ライブラリーで見る',
    duplicateNote: '同じ原版がすでにライブラリーにあります',
    chunkProgress: '{done}/{total}',
    removeItem: '削除',
    tagImported: '登録済み',
    tagDuplicate: '既存',
    tagCorrupt: 'スキップ',
    tagFailed: '失敗',
    zoomAria: '拡大表示 {name}',
    zoomTitle: '拡大表示',
    lightboxDialogAria: '拡大プレビュー',
    lightboxCloseAria: '拡大プレビューを閉じる (Esc)',
    lightboxPrevAria: '前の写真',
    lightboxNextAria: '次の写真',
    lightboxNoPreview: 'プレビューは取り込み後に生成されます。',
    scanningFolder: 'フォルダーをスキャン中…',
    importingProgress: '取り込み中（{count} 枚）…',
    uploadingProgress: 'アップロード中（{done}/{total}）…',
    doneDesktop: '{added} 枚の写真を取り込みました',
    doneDesktopSkipped: 'スキップ {skipped} 枚',
    doneDesktopFailed: 'エラー {failed} 件',
    doneServer: '{done} 枚をライブラリーに登録しました',
    doneServerDup: '既存スキップ {dup} 枚',
    doneServerFailed: '失敗 {failed} 件',
    bottomBar: IMPORT_BOTTOM_BAR_COPY.ja,
  },
};

function importUiCopy(lang: Locale = uiLanguage()): ImportUiCopy {
  return pickText(IMPORT_UI_COPY, lang);
}

export function ImportPage(props: ImportPageProps): ReactElement {
  const { runtimeMode } = useRuntimeContext();
  if (runtimeMode === 'server') {
    return (
      <ServerUploadPage
        client={props.client}
        onImported={props.onImported}
        {...(props.readOnly === undefined ? {} : { readOnly: props.readOnly })}
      />
    );
  }
  return (
    <DesktopImportPage
      client={props.client}
      onImported={props.onImported}
      {...(props.readOnly === undefined ? {} : { readOnly: props.readOnly })}
    />
  );
}

type ExtendedImportPathsResult =
  | {
      readonly ok: true;
      readonly directory: string;
      readonly directories?: readonly string[];
      readonly explicitDirectories?: readonly string[];
      readonly looseFiles?: readonly string[];
      readonly files?: readonly string[];
      readonly hasDirectories?: boolean;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'no-project'
        | 'outside-root'
        | 'expect-one-directory'
        | 'empty'
        | 'not-found'
        | 'symlink'
        | 'unsupported';
    };

function dropFailureText(
  reason:
    | 'no-project'
    | 'outside-root'
    | 'expect-one-directory'
    | 'empty'
    | 'not-found'
    | 'symlink'
    | 'unsupported'
    | 'bridge',
  lang: Locale = uiLanguage(),
): string {
  switch (reason) {
    case 'no-project':
      return messages.import.drop.failures.noProject;
    case 'outside-root':
      return messages.import.drop.failures.outsideRoot;
    case 'expect-one-directory':
      return messages.import.drop.failures.expectOneDirectory;
    case 'empty':
      return importUiCopy(lang).dropEmptyError;
    case 'not-found':
      return importUiCopy(lang).dropNotFoundError;
    case 'symlink':
      return importUiCopy(lang).dropSymlinkError;
    case 'unsupported':
      return importUiCopy(lang).dropUnsupportedError;
    case 'bridge':
      return messages.import.drop.failures.bridge;
  }
}

function useActiveImportLeaveGuard(active: boolean, confirmMessage: string): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined') {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onBeforeRouteChange = (event: Event): void => {
      if (!window.confirm(confirmMessage)) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    };
  }, [active, confirmMessage]);
}

function useWindowDragNavGuard(): void {
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const preventNav = (event: globalThis.DragEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('dragover', preventNav);
    window.addEventListener('drop', preventNav);
    return () => {
      window.removeEventListener('dragover', preventNav);
      window.removeEventListener('drop', preventNav);
    };
  }, []);
}

function ServerUploadPage(props: ImportPageProps): ReactElement {
  const lang = useUiLanguage();
  const ui = importUiCopy(lang);
  const { locked: lockReadOnly } = useReadOnlyLock(props.client, props.readOnly === true);
  const readOnly = props.readOnly === true || lockReadOnly;
  const [queue, setQueue] = useState<readonly UploadQueueItemState[]>([]);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [dimensionsById, setDimensionsById] = useState<
    Readonly<Record<string, Readonly<{ width: number; height: number }>>>
  >({});
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [skippedNonImageCount, setSkippedNonImageCount] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [postMode, setPostMode] = useState<PostImportMode>('library-only');
  const [postSeriesTitle, setPostSeriesTitle] = useState('');
  const [creatingWorks, setCreatingWorks] = useState(false);
  const [postSummary, setPostSummary] = useState<PostImportSummary | null>(null);
  const queueRef = useRef<readonly UploadQueueItemState[]>([]);
  const selectedIdsRef = useRef<readonly string[]>([]);
  const postModeRef = useRef<PostImportMode>('library-only');
  const postSeriesTitleRef = useRef('');
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const fileCounterRef = useRef(0);
  const aliveRef = useRef(true);
  const runningRef = useRef(false);
  const removedIdsRef = useRef<Set<string>>(new Set());
  const abortControllerRef = useRef<AbortController | null>(null);
  const dimProberRef = useRef<BatchedDimensionProber | null>(null);
  const lazyDimBufferRef = useRef<Record<string, Readonly<{ width: number; height: number }>>>({});
  const lazyDimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useActiveImportLeaveGuard(uploading || creatingWorks, ui.leaveActiveImportConfirm);
  useWindowDragNavGuard();

  const ensureDimProber = useCallback((): BatchedDimensionProber => {
    if (dimProberRef.current === null) {
      dimProberRef.current = createBatchedDimensionProber({
        concurrency: MAX_DIM_PROBE_CONCURRENCY,
        isValidUrl: (url) => aliveRef.current && objectUrlsRef.current.has(url),
        onFlush: (batch) => {
          if (!aliveRef.current) {
            return;
          }
          setDimensionsById((prev) => ({ ...prev, ...batch }));
        },
      });
    }
    return dimProberRef.current;
  }, []);

  const reportImageDimensions = useCallback((id: string, width: number, height: number): void => {
    if (!aliveRef.current || width <= 0 || height <= 0) {
      return;
    }
    lazyDimBufferRef.current[id] = { width, height };
    if (lazyDimTimerRef.current === null) {
      lazyDimTimerRef.current = setTimeout(() => {
        lazyDimTimerRef.current = null;
        if (!aliveRef.current) {
          lazyDimBufferRef.current = {};
          return;
        }
        const batch = lazyDimBufferRef.current;
        lazyDimBufferRef.current = {};
        if (Object.keys(batch).length > 0) {
          setDimensionsById((prev) => ({ ...prev, ...batch }));
        }
      }, 40);
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    const urls = objectUrlsRef.current;
    return () => {
      aliveRef.current = false;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      dimProberRef.current?.cancel();
      dimProberRef.current = null;
      if (lazyDimTimerRef.current !== null) {
        clearTimeout(lazyDimTimerRef.current);
        lazyDimTimerRef.current = null;
      }
      lazyDimBufferRef.current = {};
      for (const url of urls) {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }
      urls.clear();
    };
  }, []);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);

  useEffect(() => {
    postModeRef.current = postMode;
  }, [postMode]);

  useEffect(() => {
    postSeriesTitleRef.current = postSeriesTitle;
  }, [postSeriesTitle]);

  const addFiles = useCallback(
    (
      files: FileList | readonly File[],
      options?: string | { readonly labelOverride?: string; readonly fromDirectory?: boolean },
    ): void => {
      if (!aliveRef.current) {
        return;
      }
      const incoming = Array.from(files);
      if (incoming.length === 0) {
        return;
      }
      const labelOverride = typeof options === 'string' ? options : options?.labelOverride;
      const fromDirectory =
        (typeof options === 'object' && options?.fromDirectory === true) ||
        incoming.some((file) => {
          const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
          return typeof rel === 'string' && rel.includes('/');
        });
      const copy = importUiCopy(lang);
      const newlyQueuedIds: string[] = [];
      const probeTasks: DimensionProbeTask[] = [];
      const items: UploadQueueItemState[] = [];
      let skippedInBatch = 0;

      for (const file of incoming) {
        const validation = validateUploadFile(file);
        if (!validation.ok) {
          if (fromDirectory && validation.reason === 'format') {
            skippedInBatch += 1;
            continue;
          }
          fileCounterRef.current += 1;
          const id = `upload-item-${String(fileCounterRef.current)}`;
          const error =
            validation.reason === 'format'
              ? messages.import.uploadSupportedFormats
              : validation.reason === 'size-limit'
                ? messages.import.uploadSizeLimit
                : validation.reason === 'invalid-name'
                  ? copy.invalidFileNameError
                  : copy.emptyFileError;
          items.push({
            id,
            file,
            fileName: file.name,
            bytes: file.size,
            mime: file.type,
            previewUrl: null,
            status: 'failed',
            uploadedChunks: 0,
            totalChunks: 1,
            retryable: false,
            error,
          });
          continue;
        }

        fileCounterRef.current += 1;
        const id = `upload-item-${String(fileCounterRef.current)}`;
        let previewUrl: string | null = null;
        if (
          BROWSER_PREVIEWABLE_MIMES.has(validation.mime) &&
          typeof URL !== 'undefined' &&
          typeof URL.createObjectURL === 'function'
        ) {
          previewUrl = URL.createObjectURL(file);
          objectUrlsRef.current.add(previewUrl);
          if (probeTasks.length < MAX_EAGER_DIM_PROBES) {
            probeTasks.push({ id, url: previewUrl });
          }
        }
        newlyQueuedIds.push(id);
        items.push({
          id,
          file,
          fileName: file.name,
          bytes: file.size,
          mime: validation.mime,
          previewUrl,
          status: 'queued',
          uploadedChunks: 0,
          totalChunks: Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_SIZE)),
          retryable: true,
        });
      }

      if (skippedInBatch > 0) {
        setSkippedNonImageCount((prev) => prev + skippedInBatch);
      }

      if (items.length === 0) {
        return;
      }

      if (labelOverride !== undefined) {
        setSourceLabel(labelOverride);
      } else if (queueRef.current.length === 0) {
        const firstRel = (incoming[0] as (File & { webkitRelativePath?: string }) | undefined)
          ?.webkitRelativePath;
        const folder =
          firstRel !== undefined && firstRel.includes('/') ? firstRel.split('/')[0] : undefined;
        setSourceLabel(folder !== undefined && folder.length > 0 ? folder : null);
      }

      setQueue((current) => [...current, ...items]);
      if (newlyQueuedIds.length > 0) {
        setSelectedIds((current) => [...current, ...newlyQueuedIds]);
      }
      setPostSummary(null);
      if (probeTasks.length > 0) {
        ensureDimProber().enqueue(probeTasks);
      }
    },
    [ensureDimProber, lang],
  );

  const updateItem = useCallback((id: string, patch: Partial<UploadQueueItemState>): void => {
    setQueue((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    );
  }, []);

  const cancelUpload = useCallback((): void => {
    const controller = abortControllerRef.current;
    if (controller === null || controller.signal.aborted) {
      return;
    }
    setCanceling(true);
    controller.abort();
  }, []);

  const runQueue = useCallback(
    async (itemsToRun: readonly UploadQueueItemState[]): Promise<void> => {
      if (readOnly || runningRef.current || itemsToRun.length === 0) {
        return;
      }
      runningRef.current = true;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setUploading(true);
      setCanceling(false);
      setPostSummary(null);
      let importedAny = false;
      let duplicateCountInRun = 0;
      let wasCancelled = false;
      const importedAssetIds: string[] = [];
      try {
        for (const item of itemsToRun) {
          if (!aliveRef.current || controller.signal.aborted) {
            wasCancelled = controller.signal.aborted;
            break;
          }
          if (removedIdsRef.current.has(item.id)) {
            continue;
          }
          let outcome: Awaited<ReturnType<typeof uploadSingleFile>>;
          try {
            outcome = await uploadSingleFile({
              client: props.client,
              file: item.file,
              mime: item.mime,
              signal: controller.signal,
              onStage: (stage) => {
                if (!aliveRef.current || removedIdsRef.current.has(item.id)) return;
                updateItem(item.id, { status: stage });
              },
              onChunkProgress: (uploadedChunks, totalChunks) => {
                if (!aliveRef.current || removedIdsRef.current.has(item.id)) return;
                updateItem(item.id, { uploadedChunks, totalChunks });
              },
            });
          } catch {
            outcome = { status: 'failed', error: 'env' };
          }
          if (outcome.status === 'done') {
            importedAny = true;
            importedAssetIds.push(outcome.assetId);
            if (aliveRef.current && !removedIdsRef.current.has(item.id)) {
              setSelectedIds((current) => current.filter((id) => id !== item.id));
              updateItem(item.id, {
                status: 'done',
                uploadedChunks: outcome.totalChunks,
                totalChunks: outcome.totalChunks,
                assetId: outcome.assetId,
              });
            }
          } else if (outcome.status === 'duplicate') {
            duplicateCountInRun += 1;
            if (aliveRef.current && !removedIdsRef.current.has(item.id)) {
              setSelectedIds((current) => current.filter((id) => id !== item.id));
              updateItem(item.id, {
                status: 'duplicate',
                uploadedChunks: outcome.totalChunks,
                totalChunks: outcome.totalChunks,
                assetId: outcome.assetId,
              });
            }
          } else if (outcome.status === 'cancelled') {
            wasCancelled = true;
            if (aliveRef.current && !removedIdsRef.current.has(item.id)) {
              updateItem(item.id, {
                status: 'queued',
                uploadedChunks: 0,
              });
            }
            break;
          } else if (aliveRef.current && !removedIdsRef.current.has(item.id)) {
            setSelectedIds((current) => current.filter((id) => id !== item.id));
            updateItem(item.id, {
              status: 'failed',
              error: outcome.error,
              retryable: true,
            });
          }
        }

        if (!aliveRef.current || wasCancelled || controller.signal.aborted) {
          return;
        }
        const chosenMode = postModeRef.current;
        if (chosenMode !== 'library-only') {
          if (importedAssetIds.length > 0) {
            setCreatingWorks(true);
            try {
              const summary = await runPostImportWorks(
                props.client,
                importedAssetIds,
                chosenMode,
                postSeriesTitleRef.current,
                {
                  signal: controller.signal,
                  skippedDuplicates: duplicateCountInRun,
                },
              );
              if (aliveRef.current) {
                setPostSummary(summary);
              }
            } catch {
              if (aliveRef.current) {
                setPostSummary({
                  mode: chosenMode,
                  createdSingles: 0,
                  createdSeriesId: null,
                  seriesTitle: postSeriesTitleRef.current.trim(),
                  memberCount: 0,
                  failedCount: importedAssetIds.length,
                  skippedDuplicates: duplicateCountInRun,
                });
              }
            } finally {
              if (aliveRef.current) {
                setCreatingWorks(false);
              }
            }
          } else if (duplicateCountInRun > 0) {
            setPostSummary({
              mode: chosenMode,
              createdSingles: 0,
              createdSeriesId: null,
              seriesTitle: postSeriesTitleRef.current.trim(),
              memberCount: 0,
              failedCount: 0,
              skippedDuplicates: duplicateCountInRun,
            });
          }
        }
      } finally {
        runningRef.current = false;
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (aliveRef.current) {
          setUploading(false);
          setCanceling(false);
        }
        // 即使用户在部分照片入库后强制切页或取消，也要刷新全局快照避免图库陈旧。
        if (importedAny) {
          props.onImported();
        }
      }
    },
    [props, readOnly, updateItem],
  );

  const startUpload = useCallback((): void => {
    if (uploading || runningRef.current) {
      return;
    }
    const selectedSet = new Set(selectedIdsRef.current);
    const pending = queueRef.current.filter(
      (item) => item.status === 'queued' && selectedSet.has(item.id),
    );
    void runQueue(pending);
  }, [runQueue, uploading]);

  const retryFailed = useCallback((): void => {
    if (uploading || runningRef.current) {
      return;
    }
    const retryItems = queueRef.current.filter(
      (item) => item.status === 'failed' && item.retryable,
    );
    if (retryItems.length === 0) {
      return;
    }
    const retryIds = new Set(retryItems.map((item) => item.id));
    setQueue((current) =>
      current.map((entry) => {
        if (!retryIds.has(entry.id)) {
          return entry;
        }
        const { error: _cleared, ...rest } = entry;
        return {
          ...rest,
          status: 'queued',
          uploadedChunks: 0,
        };
      }),
    );
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of retryIds) {
        next.add(id);
      }
      return [...next];
    });
    void runQueue(retryItems);
  }, [runQueue, uploading]);

  const clearDone = useCallback((): void => {
    const remainingCount = queueRef.current.filter(
      (entry) => entry.status !== 'done' && entry.status !== 'duplicate',
    ).length;
    setQueue((current) => {
      const next: UploadQueueItemState[] = [];
      for (const entry of current) {
        if (entry.status === 'done' || entry.status === 'duplicate') {
          if (
            entry.previewUrl !== null &&
            typeof URL !== 'undefined' &&
            typeof URL.revokeObjectURL === 'function'
          ) {
            URL.revokeObjectURL(entry.previewUrl);
            objectUrlsRef.current.delete(entry.previewUrl);
          }
          continue;
        }
        next.push(entry);
      }
      return next;
    });
    if (remainingCount === 0) {
      setSourceLabel(null);
      setSkippedNonImageCount(0);
    }
  }, []);

  const removeItem = useCallback((id: string): void => {
    removedIdsRef.current.add(id);
    const remainingCount = queueRef.current.filter((entry) => entry.id !== id).length;
    setSelectedIds((current) => current.filter((entry) => entry !== id));
    setQueue((current) => {
      const target = current.find((entry) => entry.id === id);
      if (
        target?.previewUrl !== null &&
        target?.previewUrl !== undefined &&
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function'
      ) {
        URL.revokeObjectURL(target.previewUrl);
        objectUrlsRef.current.delete(target.previewUrl);
      }
      return current.filter((entry) => entry.id !== id);
    });
    if (remainingCount === 0) {
      setSourceLabel(null);
      setSkippedNonImageCount(0);
    }
  }, []);

  const toggleSelect = useCallback((id: string): void => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  }, []);

  const toggleAllSelect = useCallback((): void => {
    const selectableIds = queueRef.current
      .filter((item) => item.status === 'queued')
      .map((item) => item.id);
    if (selectableIds.length === 0) {
      return;
    }
    const allSelected = selectableIds.every((id) => selectedIdsRef.current.includes(id));
    setSelectedIds(allSelected ? [] : selectableIds);
  }, []);

  const resetQueue = useCallback((): void => {
    if (uploading || runningRef.current) {
      return;
    }
    dimProberRef.current?.cancel();
    dimProberRef.current = null;
    for (const url of objectUrlsRef.current) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
    objectUrlsRef.current.clear();
    removedIdsRef.current.clear();
    setQueue([]);
    setSelectedIds([]);
    setDimensionsById({});
    setSourceLabel(null);
    setSkippedNonImageCount(0);
    setPostSummary(null);
  }, [uploading]);

  return (
    <ServerUploadView
      canceling={canceling}
      creatingWorks={creatingWorks}
      dimensionsById={dimensionsById}
      dragging={dragging}
      onAddFiles={addFiles}
      onCancelUpload={cancelUpload}
      onClearDone={clearDone}
      onDragOverChange={setDragging}
      onImageDimensions={reportImageDimensions}
      onPostImportModeChange={setPostMode}
      onPostSeriesTitleChange={setPostSeriesTitle}
      onRemoveItem={removeItem}
      onReset={resetQueue}
      onRetryFailed={retryFailed}
      onStartUpload={startUpload}
      onToggleAll={toggleAllSelect}
      onToggleSelect={toggleSelect}
      postImportMode={postMode}
      postSeriesTitle={postSeriesTitle}
      postSummary={postSummary}
      queue={queue}
      readOnly={readOnly}
      selectedIds={selectedIds}
      skippedNonImageCount={skippedNonImageCount}
      sourceLabel={queue.length === 0 ? null : sourceLabel}
      uploading={uploading}
    />
  );
}

export interface ServerUploadViewProps {
  readonly queue: readonly UploadQueueItemState[];
  readonly dragging: boolean;
  readonly uploading: boolean;
  readonly canceling?: boolean;
  readonly readOnly?: boolean;
  readonly postImportMode?: PostImportMode;
  readonly onPostImportModeChange?: (mode: PostImportMode) => void;
  readonly postSeriesTitle?: string;
  readonly onPostSeriesTitleChange?: (title: string) => void;
  readonly creatingWorks?: boolean;
  readonly postSummary?: PostImportSummary | null;
  readonly selectedIds?: readonly string[];
  readonly onToggleSelect?: (id: string) => void;
  readonly onToggleAll?: () => void;
  readonly onReset?: () => void;
  readonly sourceLabel?: string | null;
  readonly skippedNonImageCount?: number;
  readonly dimensionsById?: Readonly<Record<string, Readonly<{ width: number; height: number }>>>;
  readonly onImageDimensions?: (id: string, width: number, height: number) => void;
  readonly onDragOverChange: (dragging: boolean) => void;
  readonly onAddFiles: (
    files: FileList | readonly File[],
    options?: { readonly labelOverride?: string; readonly fromDirectory?: boolean },
  ) => void;
  readonly onStartUpload: () => void;
  readonly onCancelUpload?: () => void;
  readonly onRetryFailed: () => void;
  readonly onClearDone: () => void;
  readonly onRemoveItem: (id: string) => void;
}

export function ServerUploadView(props: ServerUploadViewProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.import;
  const copy = u3Copy(lang);
  const ui = importUiCopy(lang);
  const readOnly = props.readOnly === true;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const viewAliveRef = useRef(true);
  const [filter, setFilter] = useState<ImportFilter>('all');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    viewAliveRef.current = true;
    return () => {
      viewAliveRef.current = false;
    };
  }, []);

  const isImportedItem = (item: UploadQueueItemState): boolean =>
    item.status === 'done' || item.status === 'duplicate';

  const queuedItems = props.queue.filter((item) => item.status === 'queued');
  const importedItems = props.queue.filter(isImportedItem);
  const unimportedItems = props.queue.filter((item) => !isImportedItem(item));
  const doneCount = props.queue.filter((item) => item.status === 'done').length;
  const duplicateCount = props.queue.filter((item) => item.status === 'duplicate').length;
  const retryableFailedCount = props.queue.filter(
    (item) => item.status === 'failed' && item.retryable,
  ).length;
  const failedCount = props.queue.filter((item) => item.status === 'failed').length;
  const completedCount = doneCount + duplicateCount;
  const skippedNonImageCount = props.skippedNonImageCount ?? 0;

  const selectedSet = useMemo(() => {
    if (props.selectedIds !== undefined) {
      return new Set(props.selectedIds);
    }
    return new Set(queuedItems.map((item) => item.id));
  }, [props.selectedIds, queuedItems]);

  const selectedQueuedItems = queuedItems.filter((item) => selectedSet.has(item.id));
  const selectedBytes = selectedQueuedItems.reduce((sum, item) => sum + item.bytes, 0);
  const allQueuedSelected =
    queuedItems.length > 0 && selectedQueuedItems.length === queuedItems.length;

  const visibleItems = props.queue.filter((item) => {
    if (filter === 'unimported') {
      return !isImportedItem(item);
    }
    if (filter === 'imported') {
      return isImportedItem(item);
    }
    return true;
  });

  const lightboxItems: ImportLightboxItem[] = useMemo(
    () =>
      visibleItems
        .filter((item) => !(item.status === 'failed' && !item.retryable))
        .map((item) => {
          const dim = props.dimensionsById?.[item.id];
          return {
            id: item.id,
            name: item.fileName,
            dimLabel:
              dim !== undefined
                ? formatDimensions(dim.width, dim.height) || formatBytes(item.bytes)
                : formatBytes(item.bytes),
            formatLabel: formatBadgeLabel(item.mime, item.fileName),
            previewUrl: BROWSER_PREVIEWABLE_MIMES.has(item.mime) ? item.previewUrl : null,
            assetId: item.assetId ?? null,
          };
        }),
    [props.dimensionsById, visibleItems],
  );

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    props.onDragOverChange(false);
    if (readOnly || props.uploading || props.creatingWorks === true) {
      return;
    }
    void extractDroppedFiles(event.dataTransfer)
      .then((extracted) => {
        if (!viewAliveRef.current) {
          return;
        }
        if (extracted.files.length > 0) {
          props.onAddFiles(extracted.files, { fromDirectory: extracted.fromDirectory });
        }
      })
      .catch(() => undefined);
  };

  const handleFileChange =
    (fromDirectory: boolean) =>
    (event: ChangeEvent<HTMLInputElement>): void => {
      if (event.target.files !== null && event.target.files.length > 0) {
        props.onAddFiles(event.target.files, { fromDirectory });
        event.target.value = '';
      }
    };

  const isRunning = props.uploading || props.creatingWorks === true;
  const bottomPhase: 'pick' | 'running' | 'done' = isRunning
    ? 'running'
    : completedCount > 0 && selectedQueuedItems.length === 0 && !props.uploading
      ? 'done'
      : 'pick';

  const activeItems = props.queue.filter(
    (item) =>
      item.status === 'hashing' || item.status === 'uploading' || item.status === 'committing',
  );
  const uploadableQueue = props.queue.filter(
    (item) => !(item.status === 'failed' && !item.retryable),
  );
  const retryableFailedInRun = uploadableQueue.filter((item) => item.status === 'failed').length;
  const finishedOrActive = doneCount + duplicateCount + retryableFailedInRun;
  const totalInRun = finishedOrActive + activeItems.length + selectedQueuedItems.length;
  const uploadProgressPct = (() => {
    if (props.creatingWorks === true) {
      return undefined;
    }
    if (uploadableQueue.length === 0) {
      return 0;
    }
    let chunkUnits = 0;
    let totalUnits = 0;
    for (const item of uploadableQueue) {
      if (item.status === 'queued' && !selectedSet.has(item.id)) {
        continue;
      }
      const chunks = Math.max(1, item.totalChunks);
      totalUnits += chunks;
      if (item.status === 'done' || item.status === 'duplicate' || item.status === 'failed') {
        chunkUnits += chunks;
      } else {
        chunkUnits += Math.min(chunks, item.uploadedChunks);
      }
    }
    if (totalUnits === 0) {
      return 0;
    }
    return Math.max(0, Math.min(100, Math.round((chunkUnits / totalUnits) * 100)));
  })();

  const activeChunkRows: ServerChunkProgressItem[] = activeItems.map((item) => ({
    id: item.id,
    fileName: item.fileName,
    statusLabel:
      item.status === 'uploading'
        ? interpolate(ui.chunkProgress, { done: item.uploadedChunks, total: item.totalChunks })
        : text.uploadStatusLabels[item.status],
  }));

  const topMetaLabel =
    props.queue.length === 0
      ? null
      : (props.sourceLabel ?? interpolate(ui.serverSourcePrefix, { count: props.queue.length }));

  return (
    <div className="main-pane" data-psb="server-upload-page" id="view-import">
      <div className="sub-toolbar">
        <div className="tb-cluster">
          <h1 className="imp-top-title">{copy.importFlow.heading}</h1>
          {topMetaLabel === null ? null : (
            <span className="imp-top-meta" id="imp-top-meta" title={topMetaLabel}>
              <FolderIcon size={14} />
              <span>{topMetaLabel}</span>
            </span>
          )}
        </div>
        <div className="tb-cluster" id="imp-top-actions">
          {props.queue.length > 0 ? (
            <>
              <button
                className="btn btn-sm btn-with-icon"
                disabled={readOnly || isRunning}
                onClick={() => {
                  fileInputRef.current?.click();
                }}
                type="button"
              >
                <PlusIcon size={14} />
                <span>{ui.appendPhotosBtn}</span>
              </button>
              {props.onReset === undefined ? null : (
                <button
                  className="btn btn-sm btn-with-icon"
                  disabled={isRunning}
                  onClick={() => {
                    setFilter('all');
                    props.onReset?.();
                  }}
                  type="button"
                >
                  <HistoryRestoreIcon size={14} />
                  <span>{ui.reselectBtn}</span>
                </button>
              )}
            </>
          ) : null}
        </div>
      </div>

      <div
        className="import-flow-body"
        data-drag-over={props.dragging ? 'true' : undefined}
        data-psb="import-page"
        id="import-flow-body"
        onDragLeave={(event) => {
          if (
            event.relatedTarget === null ||
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            props.onDragOverChange(false);
          }
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (readOnly || isRunning) {
            return;
          }
          props.onDragOverChange(true);
        }}
        onDrop={handleDrop}
      >
        {readOnly ? (
          <div
            className="readonly-banner imp-readonly-banner"
            data-psb="import-readonly"
            role="status"
          >
            <span className="readonly-banner-sub">{copy.common.readonlyBanner}</span>
          </div>
        ) : null}

        <input
          accept={IMPORT_ACCEPT_ATTR}
          className="imp-hidden-input"
          data-psb="upload-file-input"
          disabled={readOnly}
          multiple
          onChange={handleFileChange(false)}
          ref={fileInputRef}
          tabIndex={-1}
          type="file"
        />
        <input
          accept={IMPORT_ACCEPT_ATTR}
          className="imp-hidden-input"
          data-psb="upload-folder-input"
          disabled={readOnly}
          multiple
          onChange={handleFileChange(true)}
          ref={folderInputRef}
          tabIndex={-1}
          type="file"
          {...WEBKIT_DIRECTORY_ATTR}
        />

        {props.queue.length === 0 ? (
          <div className="imp-empty-stage imp-drop-stage">
            <div className="server-quota-bar" id="imp-server-quota">
              <span>{ui.serverQuotaLeft}</span>
              <span>{ui.serverQuotaRight}</span>
            </div>
            <div
              className="imp-drop-box"
              data-drag={props.dragging ? 'true' : undefined}
              data-psb="upload-dropzone"
            >
              <span aria-hidden="true" className="imp-corner imp-corner-tl" />
              <span aria-hidden="true" className="imp-corner imp-corner-tr" />
              <span aria-hidden="true" className="imp-corner imp-corner-bl" />
              <span aria-hidden="true" className="imp-corner imp-corner-br" />
              <div aria-hidden="true" className="imp-drop-emblem">
                <ImportPhotoIcon size={20} />
              </div>
              <h2 className="imp-drop-heading">{ui.serverHeroTitle}</h2>
              {skippedNonImageCount > 0 ? (
                <p className="imp-skipped-note" data-psb="upload-skipped-non-image" role="status">
                  {interpolate(ui.skippedNonImageSummary, { count: skippedNonImageCount })}
                </p>
              ) : null}
              <div className="imp-hero-actions">
                <button
                  className="btn btn-primary btn-with-icon imp-hero-btn"
                  data-psb="upload-select-files"
                  disabled={readOnly || isRunning}
                  onClick={() => {
                    fileInputRef.current?.click();
                  }}
                  type="button"
                >
                  <PhotoIcon size={14} />
                  <span>{ui.pickPhotosBtn}</span>
                </button>
                <button
                  className="btn btn-with-icon imp-hero-btn"
                  data-psb="upload-select-folder"
                  disabled={readOnly || isRunning}
                  onClick={() => {
                    folderInputRef.current?.click();
                  }}
                  type="button"
                >
                  <FolderIcon size={14} />
                  <span>{ui.pickFolderBtn}</span>
                </button>
              </div>
              <div className="imp-spec-strip">
                <span>{ui.specOriginals}</span>
                <span>{ui.specPrivacy}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="imp-queue-workspace">
            <div className="imp-filter-bar">
              <div aria-label={ui.filterAria} className="imp-filter-pills" role="group">
                <button
                  aria-pressed={filter === 'all'}
                  className="btn btn-sm"
                  data-ifilt="all"
                  onClick={() => {
                    setFilter('all');
                  }}
                  type="button"
                >
                  {ui.filterAll} <span className="num">({props.queue.length})</span>
                </button>
                <button
                  aria-pressed={filter === 'unimported'}
                  className="btn btn-sm"
                  data-ifilt="unimported"
                  onClick={() => {
                    setFilter('unimported');
                  }}
                  type="button"
                >
                  {ui.filterUnimported} <span className="num">({unimportedItems.length})</span>
                </button>
                <button
                  aria-pressed={filter === 'imported'}
                  className="btn btn-sm"
                  data-ifilt="imported"
                  onClick={() => {
                    setFilter('imported');
                  }}
                  type="button"
                >
                  {ui.filterImported} <span className="num">({importedItems.length})</span>
                </button>
              </div>

              <div className="tb-cluster">
                {props.onToggleAll === undefined ? null : (
                  <button
                    className="btn btn-sm btn-with-icon"
                    disabled={readOnly || isRunning || queuedItems.length === 0}
                    onClick={props.onToggleAll}
                    type="button"
                  >
                    <span>{allQueuedSelected ? ui.deselectAllBtn : ui.selectAllBtn}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="imp-contact-scroll">
              <div className="imp-contact-grid imp-grid" data-psb="upload-queue">
                {visibleItems.length === 0 ? (
                  <div className="imp-filter-empty">{ui.filterEmpty}</div>
                ) : (
                  visibleItems.map((item) => {
                    const isActive =
                      item.status === 'hashing' ||
                      item.status === 'uploading' ||
                      item.status === 'committing';
                    const isInvalid = item.status === 'failed' && !item.retryable;
                    const isSelectable = item.status === 'queued' && !isRunning && !readOnly;
                    const isChecked = item.status === 'queued' && selectedSet.has(item.id);
                    const stateKind =
                      item.status === 'done'
                        ? 'imported'
                        : item.status === 'duplicate'
                          ? 'dup'
                          : item.status === 'failed'
                            ? 'corrupt'
                            : 'fresh';
                    const formatLabel = formatBadgeLabel(item.mime, item.fileName);
                    const dim = props.dimensionsById?.[item.id];
                    const dimText =
                      dim !== undefined
                        ? formatDimensions(dim.width, dim.height) || formatBytes(item.bytes)
                        : formatBytes(item.bytes);
                    const ratio =
                      item.totalChunks > 0
                        ? Math.min(1, item.uploadedChunks / item.totalChunks)
                        : 0;
                    const lbIdx = lightboxItems.findIndex((x) => x.id === item.id);

                    const toggleCard = (): void => {
                      if (!isSelectable || props.onToggleSelect === undefined) {
                        return;
                      }
                      props.onToggleSelect(item.id);
                    };

                    return (
                      <div
                        className="imp-card"
                        data-checked={String(isChecked)}
                        data-psb="upload-queue-row"
                        data-selectable={String(isSelectable)}
                        data-state={stateKind}
                        data-status={item.status}
                        key={item.id}
                        onClick={(event) => {
                          if (
                            event.target instanceof HTMLElement &&
                            event.target.closest('button, input, a') !== null
                          ) {
                            return;
                          }
                          toggleCard();
                        }}
                      >
                        <div className="imp-photo-stage">
                          {isInvalid ? (
                            <div className="imp-card-corrupt">
                              <AlertTriangleIcon size={24} />
                              <span>{item.error ?? ui.tagFailed}</span>
                            </div>
                          ) : item.previewUrl !== null &&
                            BROWSER_PREVIEWABLE_MIMES.has(item.mime) ? (
                            <img
                              alt=""
                              decoding="async"
                              loading="lazy"
                              onLoad={(event) => {
                                const img = event.currentTarget;
                                if (
                                  dim === undefined &&
                                  img.naturalWidth > 0 &&
                                  img.naturalHeight > 0
                                ) {
                                  props.onImageDimensions?.(
                                    item.id,
                                    img.naturalWidth,
                                    img.naturalHeight,
                                  );
                                }
                              }}
                              src={item.previewUrl}
                            />
                          ) : (
                            <div className="imp-card-format-stage">
                              <span
                                className="imp-format-badge"
                                data-psb="upload-thumb-format-badge"
                                data-tone="neutral"
                              >
                                {formatLabel}
                              </span>
                              {item.mime === 'image/heic' ? (
                                <span className="imp-format-note">{ui.heicHint}</span>
                              ) : RAW_MIMES.has(item.mime) ? (
                                <span className="imp-format-note">{ui.rawHint}</span>
                              ) : null}
                            </div>
                          )}

                          {item.status === 'queued' ? (
                            <>
                              <input
                                aria-label={item.fileName}
                                checked={isChecked}
                                className="imp-card-checkbox-input"
                                disabled={!isSelectable || props.onToggleSelect === undefined}
                                onChange={toggleCard}
                                type="checkbox"
                              />
                              <span aria-hidden="true" className="imp-card-check">
                                {isChecked ? <CheckIcon size={12} /> : null}
                              </span>
                            </>
                          ) : null}

                          {item.status === 'done' ? (
                            <div className="imp-card-status">
                              <span className="imp-tag imp-tag-ok">{ui.tagImported}</span>
                            </div>
                          ) : item.status === 'duplicate' ? (
                            <div className="imp-card-status">
                              <span className="imp-tag imp-tag-dup">{ui.tagDuplicate}</span>
                            </div>
                          ) : item.status === 'failed' ? (
                            <div className="imp-card-status">
                              <span className="imp-tag imp-tag-bad">{ui.tagFailed}</span>
                            </div>
                          ) : isActive ? (
                            <div className="imp-card-status">
                              <span className="imp-tag imp-tag-active">
                                {text.uploadStatusLabels[item.status]}
                              </span>
                            </div>
                          ) : null}

                          {!isInvalid && lbIdx >= 0 ? (
                            <button
                              aria-label={interpolate(ui.zoomAria, { name: item.fileName })}
                              className="icon-btn icon-btn-sm imp-card-zoom"
                              onClick={(event) => {
                                event.stopPropagation();
                                setLightboxIndex(lbIdx);
                              }}
                              title={ui.zoomTitle}
                              type="button"
                            >
                              <ZoomInIcon size={14} />
                            </button>
                          ) : null}
                        </div>

                        {isActive ? (
                          <progress className="imp-card-progress" max={1} value={ratio} />
                        ) : null}

                        <div className="imp-card-foot">
                          <span className="imp-card-fname" title={item.fileName}>
                            {item.fileName}
                          </span>
                          <span className="imp-card-dim num">{dimText}</span>
                        </div>

                        <div className="imp-card-exif">
                          <span className="imp-card-meta num">
                            {`${formatLabel} · ${formatBytes(item.bytes)}`}
                          </span>
                          {item.error !== undefined ? (
                            <span className="imp-exif-chip is-error" role="alert">
                              {item.error}
                            </span>
                          ) : item.status === 'duplicate' ? (
                            <>
                              <span className="imp-exif-chip" title={ui.duplicateNote}>
                                {ui.duplicateNote}
                              </span>
                              <a
                                className="imp-dup-link"
                                data-psb="import-duplicate-link"
                                href="#/media"
                              >
                                {ui.viewInLibrary}
                              </a>
                            </>
                          ) : isActive ? (
                            <span className="imp-card-meta num">
                              {interpolate(ui.chunkProgress, {
                                done: item.uploadedChunks,
                                total: item.totalChunks,
                              })}
                            </span>
                          ) : null}
                          {!isActive ? (
                            <button
                              aria-label={`${ui.removeItem} ${item.fileName}`}
                              className="imp-card-remove"
                              onClick={(event) => {
                                event.stopPropagation();
                                props.onRemoveItem(item.id);
                              }}
                              type="button"
                            >
                              {ui.removeItem}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <ImportBottomBar
              {...(props.canceling === undefined ? {} : { canceling: props.canceling })}
              chunkRows={activeChunkRows}
              clearDoneVisible={completedCount > 0}
              copy={ui.bottomBar}
              ctaDataPsb="upload-start"
              ctaDisabled={readOnly || isRunning || selectedQueuedItems.length === 0}
              doneContent={
                <span>
                  {interpolate(ui.doneServer, { done: doneCount })}
                  {duplicateCount > 0
                    ? ` · ${interpolate(ui.doneServerDup, { dup: duplicateCount })}`
                    : ''}
                  {failedCount > 0
                    ? ` · ${interpolate(ui.doneServerFailed, { failed: failedCount })}`
                    : ''}
                </span>
              }
              {...(props.onCancelUpload === undefined ? {} : { onCancel: props.onCancelUpload })}
              onClearDone={props.onClearDone}
              {...(props.onPostImportModeChange === undefined
                ? {}
                : { onPostImportModeChange: props.onPostImportModeChange })}
              {...(props.onPostSeriesTitleChange === undefined
                ? {}
                : { onPostSeriesTitleChange: props.onPostSeriesTitleChange })}
              {...(props.onReset === undefined
                ? {}
                : {
                    onReset: () => {
                      setFilter('all');
                      props.onReset?.();
                    },
                  })}
              onRetryFailed={props.onRetryFailed}
              onStart={props.onStartUpload}
              phase={bottomPhase}
              postDisabled={readOnly || isRunning}
              postImportMode={props.postImportMode ?? 'library-only'}
              postSeriesTitle={props.postSeriesTitle ?? ''}
              postSummary={props.postSummary ?? null}
              progressLabel={
                props.creatingWorks === true
                  ? copy.importFlow.creatingWorksProgress
                  : interpolate(ui.uploadingProgress, {
                      done: Math.min(
                        totalInRun,
                        finishedOrActive + (activeItems.length > 0 ? 1 : 0),
                      ),
                      total: Math.max(1, totalInRun),
                    })
              }
              progressPercent={uploadProgressPct}
              retryCount={retryableFailedCount}
              summaryContent={
                <>
                  <span>
                    {ui.selectedSummary}{' '}
                    <strong className="imp-gold-num num">{selectedQueuedItems.length}</strong>{' '}
                    {ui.photoUnitSuffix}
                  </span>
                  {selectedQueuedItems.length > 0 ? (
                    <>
                      <span>·</span>
                      <span className="num">{formatBytes(selectedBytes)}</span>
                    </>
                  ) : null}
                  {duplicateCount > 0 ? (
                    <>
                      <span>·</span>
                      <span>
                        {ui.dupSummary} <span className="num">{duplicateCount}</span>
                      </span>
                    </>
                  ) : null}
                  {skippedNonImageCount > 0 ? (
                    <>
                      <span>·</span>
                      <span className="imp-skipped-note" data-psb="upload-skipped-non-image">
                        {interpolate(ui.skippedNonImageSummary, { count: skippedNonImageCount })}
                      </span>
                    </>
                  ) : null}
                  {failedCount > 0 ? (
                    <>
                      <span>·</span>
                      <span className="imp-bad-inline">
                        {ui.failedSummary} <span className="num">{failedCount}</span>
                      </span>
                    </>
                  ) : null}
                </>
              }
            />
          </div>
        )}
      </div>

      <ImportLightbox
        index={lightboxIndex}
        items={lightboxItems}
        labels={{
          dialogAria: ui.lightboxDialogAria,
          closeAria: ui.lightboxCloseAria,
          prevAria: ui.lightboxPrevAria,
          nextAria: ui.lightboxNextAria,
          noPreviewHint: ui.lightboxNoPreview,
        }}
        onClose={() => {
          setLightboxIndex(null);
        }}
        onIndexChange={setLightboxIndex}
      />
    </div>
  );
}

function DesktopImportPage(props: ImportPageProps): ReactElement {
  const lang = useUiLanguage();
  const ui = importUiCopy(lang);
  const client = props.client;
  const { locked: lockReadOnly } = useReadOnlyLock(client, props.readOnly === true);
  const readOnly = props.readOnly === true || lockReadOnly;
  const [directory, setDirectory] = useState('');
  const [scannedDirs, setScannedDirs] = useState<readonly string[]>([]);
  const [recursive, setRecursive] = useState(false);
  const [scan, setScan] = useState<ScanState>({ phase: 'idle' });
  const [apply, setApply] = useState<ApplyState>({ phase: 'idle' });
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [postMode, setPostMode] = useState<PostImportMode>('library-only');
  const [postSeriesTitle, setPostSeriesTitle] = useState('');
  const [creatingWorks, setCreatingWorks] = useState(false);
  const [workProgressPct, setWorkProgressPct] = useState<number | undefined>(undefined);
  const [canceling, setCanceling] = useState(false);
  const [postSummary, setPostSummary] = useState<PostImportSummary | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const desktopAliveRef = useRef(true);
  const applyingRef = useRef(false);
  const pickingRef = useRef(false);
  const scanSeqRef = useRef(0);
  const recursiveRef = useRef(false);
  const applyAbortRef = useRef<AbortController | null>(null);
  const scanFilterRef = useRef<ScanCandidateFilter | null>(null);

  const isDesktopBusy = apply.phase === 'applying' || creatingWorks;
  useActiveImportLeaveGuard(isDesktopBusy, ui.leaveActiveImportConfirm);
  useWindowDragNavGuard();

  useEffect(() => {
    recursiveRef.current = recursive;
  }, [recursive]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    window.psbDesktop?.setImportBusy?.(isDesktopBusy);
  }, [isDesktopBusy]);

  useEffect(() => {
    desktopAliveRef.current = true;
    return () => {
      desktopAliveRef.current = false;
      applyAbortRef.current?.abort();
      applyAbortRef.current = null;
      if (typeof window !== 'undefined') {
        window.psbDesktop?.setImportBusy?.(false);
      }
    };
  }, []);

  const canPickDirectory = typeof window !== 'undefined' && window.psbDesktop !== undefined;

  const scanMultipleDirectories = useCallback(
    async (
      dirs: readonly string[],
      useRecursive: boolean,
    ): Promise<
      | { readonly ok: true; readonly value: ImportScanPayload }
      | { readonly ok: false; readonly errorKind: ErrorKind }
    > => {
      const uniqueDirs: string[] = [];
      const seenKeys = new Set<string>();
      for (const d of dirs) {
        const trimmed = d.trim();
        if (trimmed.length === 0) continue;
        const key = normalizePathKey(trimmed);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          uniqueDirs.push(trimmed);
        }
      }
      if (uniqueDirs.length === 0) {
        return { ok: false, errorKind: 'usage' };
      }
      const doSingleScan = (target: string, append: boolean) =>
        client.importScan({
          directory: target,
          ...(useRecursive ? { recursive: true } : {}),
          ...(append ? { append: true } : {}),
        });

      const pruneNestedDirs = (rawList: readonly string[]): string[] => {
        if (!useRecursive) {
          return [...rawList];
        }
        const sorted = [...rawList].sort((a, b) => a.length - b.length);
        const roots: string[] = [];
        for (const item of sorted) {
          const norm = normalizePathKey(item).replace(/[\\/]+$/u, '');
          const isChild = roots.some((parent) => {
            const prefix = normalizeDirPrefix(parent);
            return `${norm}/`.startsWith(prefix) && `${norm}/` !== prefix;
          });
          if (!isChild) {
            roots.push(item);
          }
        }
        return roots;
      };

      const dirsToScan = pruneNestedDirs(uniqueDirs);
      if (dirsToScan.length === 1) {
        return doSingleScan(dirsToScan[0]!, false);
      }

      const candidateMap = new Map<string, ImportCandidateView>();
      let total = 0;
      for (let idx = 0; idx < dirsToScan.length; idx += 1) {
        const dirItem = dirsToScan[idx]!;
        const res = await doSingleScan(dirItem, idx > 0);
        if (!res.ok) {
          return { ok: false, errorKind: res.errorKind };
        }
        total += res.value.total;
        for (const c of res.value.candidates) {
          candidateMap.set(normalizePathKey(c.path), c);
        }
      }
      return {
        ok: true,
        value: {
          directory: dirsToScan[0]!,
          candidates: [...candidateMap.values()],
          total: Math.max(total, candidateMap.size),
        },
      };
    },
    [client],
  );

  const runScanDirectories = useCallback(
    (
      dirs: readonly string[],
      options?: {
        readonly restrictToPaths?: readonly string[];
        readonly explicitDirectories?: readonly string[];
        readonly recursiveOverride?: boolean;
        /** 仅当用户主动勾选“包含子文件夹”开关时为 true，此时保留既有路径过滤器。 */
        readonly recursiveToggle?: boolean;
      },
    ) => {
      const cleanDirs = dirs.map((d) => d.trim()).filter((d) => d.length > 0);
      if (cleanDirs.length === 0) {
        return;
      }
      const isRecursiveToggle = options?.recursiveToggle === true;
      const useRecursive = options?.recursiveOverride ?? recursiveRef.current;
      if (
        options?.recursiveOverride !== undefined &&
        options.recursiveOverride !== recursiveRef.current
      ) {
        recursiveRef.current = options.recursiveOverride;
        setRecursive(options.recursiveOverride);
      }
      const effectiveFilter: ScanCandidateFilter | null = isRecursiveToggle
        ? scanFilterRef.current
        : options?.restrictToPaths !== undefined || options?.explicitDirectories !== undefined
          ? {
              ...(options.restrictToPaths !== undefined
                ? { restrictToPaths: options.restrictToPaths }
                : {}),
              ...(options.explicitDirectories !== undefined
                ? { explicitDirectories: options.explicitDirectories }
                : {}),
            }
          : null;
      if (!isRecursiveToggle) {
        scanFilterRef.current = effectiveFilter;
      }
      const seq = ++scanSeqRef.current;
      setDropError(null);
      setScannedDirs(cleanDirs);
      setScan({ phase: 'scanning', directory: cleanDirs[0]! });
      setApply({ phase: 'idle' });
      setPostSummary(null);
      setSelected([]);
      void scanMultipleDirectories(cleanDirs, useRecursive)
        .then((result) => {
          if (!desktopAliveRef.current || scanSeqRef.current !== seq) {
            return;
          }
          if (!result.ok) {
            setScan({ phase: 'failed', errorKind: result.errorKind });
            return;
          }
          const visiblePayload = applyScanCandidateFilter(result.value, effectiveFilter);
          setScan({ phase: 'ready', payload: visiblePayload });
          setSelected(defaultSelection(visiblePayload.candidates));
        })
        .catch(() => {
          if (desktopAliveRef.current && scanSeqRef.current === seq) {
            setScan({ phase: 'failed', errorKind: 'env' });
          }
        });
    },
    [scanMultipleDirectories],
  );

  const runScanDirectory = useCallback(
    (dir: string, restrictToPaths?: readonly string[]) => {
      runScanDirectories([dir], restrictToPaths === undefined ? undefined : { restrictToPaths });
    },
    [runScanDirectories],
  );

  const handleRecursiveChange = useCallback(
    (next: boolean) => {
      recursiveRef.current = next;
      setRecursive(next);
      const activeDirs =
        scannedDirs.length > 0
          ? scannedDirs
          : directory.trim().length > 0
            ? [directory.trim()]
            : [];
      if (activeDirs.length > 0 && scan.phase === 'ready') {
        runScanDirectories(activeDirs, { recursiveOverride: next, recursiveToggle: true });
      }
    },
    [directory, runScanDirectories, scan.phase, scannedDirs],
  );

  const runScan = useCallback(() => {
    runScanDirectory(directory);
  }, [directory, runScanDirectory]);

  const pickDirectory = useCallback(() => {
    if (typeof window === 'undefined' || window.psbDesktop === undefined || pickingRef.current) {
      return;
    }
    pickingRef.current = true;
    setPicking(true);
    setDropError(null);
    void window.psbDesktop
      .pickDirectory()
      .then((picked) => {
        pickingRef.current = false;
        if (!desktopAliveRef.current) {
          return;
        }
        setPicking(false);
        if (picked === null) {
          return;
        }
        setDirectory(picked);
        runScanDirectory(picked);
      })
      .catch(() => {
        pickingRef.current = false;
        if (!desktopAliveRef.current) {
          return;
        }
        setPicking(false);
      });
  }, [runScanDirectory]);

  const handlePickFiles = useCallback(
    (files: FileList) => {
      if (typeof window === 'undefined' || window.psbDesktop === undefined) {
        return;
      }
      const bridge = window.psbDesktop;
      const list = Array.from(files);
      if (list.length === 0) {
        return;
      }
      let paths: string[];
      try {
        paths = list.map((file) => bridge.getPathForFile(file));
      } catch {
        setDropError(dropFailureText('bridge', lang));
        return;
      }
      const dirKeys = new Map<string, string>();
      for (const p of paths) {
        const dir = parentDirectoryOf(p);
        if (dir.length > 0) {
          dirKeys.set(normalizePathKey(dir), dir);
        }
      }
      const dirList = [...dirKeys.values()];
      if (dirList.length === 0) {
        setDropError(dropFailureText('empty', lang));
        return;
      }
      setDirectory(dirList[0]!);
      runScanDirectories(dirList, { restrictToPaths: paths });
    },
    [lang, runScanDirectories],
  );

  const handleDropDirectory = useCallback(
    (dir: string) => {
      setDropError(null);
      setDirectory(dir);
      runScanDirectory(dir);
    },
    [runScanDirectory],
  );

  const handleDropResolved = useCallback(
    (resolved: {
      readonly directory: string;
      readonly directories?: readonly string[];
      readonly explicitDirectories?: readonly string[];
      readonly looseFiles?: readonly string[];
      readonly files?: readonly string[];
      readonly hasDirectories?: boolean;
    }) => {
      setDropError(null);
      const dirs =
        resolved.directories !== undefined && resolved.directories.length > 0
          ? resolved.directories
          : [resolved.directory];
      setDirectory(dirs[0] ?? resolved.directory);
      const explicitDirs = resolved.explicitDirectories;
      const looseFiles = resolved.looseFiles;
      if (
        explicitDirs !== undefined &&
        explicitDirs.length > 0 &&
        looseFiles !== undefined &&
        looseFiles.length > 0
      ) {
        const explicitPrefixes = explicitDirs.map(normalizeDirPrefix);
        const dirsWithLoose = new Set(
          looseFiles.map((f) => parentDirectoryOf(f) || resolved.directory),
        );
        const looseDirs = [...dirsWithLoose].filter((ld) => {
          const lPrefix = normalizeDirPrefix(ld);
          return !explicitPrefixes.some(
            (ePrefix) => lPrefix === ePrefix || lPrefix.startsWith(ePrefix),
          );
        });
        const allDirs = [...explicitDirs, ...looseDirs];
        runScanDirectories(allDirs, {
          restrictToPaths: looseFiles,
          explicitDirectories: explicitDirs,
          recursiveOverride: true,
        });
        return;
      }
      const restrictToPaths =
        resolved.hasDirectories === false &&
        resolved.files !== undefined &&
        resolved.files.length > 0
          ? resolved.files
          : undefined;
      runScanDirectories(dirs, restrictToPaths === undefined ? undefined : { restrictToPaths });
    },
    [runScanDirectories],
  );

  const toggle = useCallback((path: string) => {
    setSelected((current) =>
      current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path],
    );
  }, []);

  const toggleAll = useCallback(() => {
    if (scan.phase !== 'ready') {
      return;
    }
    const freshPaths = scan.payload.candidates
      .filter((candidate) => candidate.duplicateOf === null)
      .map((candidate) => candidate.path);
    if (freshPaths.length === 0) {
      return;
    }
    setSelected((current) => {
      const currentSet = new Set(current);
      const allSelected = freshPaths.every((path) => currentSet.has(path));
      return allSelected ? [] : freshPaths;
    });
  }, [scan]);

  const resetSource = useCallback(() => {
    if (applyingRef.current) {
      return;
    }
    scanSeqRef.current += 1;
    scanFilterRef.current = null;
    setDirectory('');
    setScannedDirs([]);
    setScan({ phase: 'idle' });
    setApply({ phase: 'idle' });
    setSelected([]);
    setPostSummary(null);
    setDropError(null);
  }, []);

  const cancelApply = useCallback((): void => {
    const controller = applyAbortRef.current;
    if (controller === null || controller.signal.aborted) {
      return;
    }
    setCanceling(true);
    controller.abort();
  }, []);

  const runApply = useCallback(() => {
    if (
      readOnly ||
      scan.phase !== 'ready' ||
      selected.length === 0 ||
      apply.phase === 'applying' ||
      creatingWorks ||
      applyingRef.current
    ) {
      return;
    }
    applyingRef.current = true;
    const controller = new AbortController();
    applyAbortRef.current = controller;
    const requested = selected.length;
    const paths = [...selected];
    setApply({ phase: 'applying', requested, paths });
    setCanceling(false);
    setWorkProgressPct(undefined);
    setPostSummary(null);
    const scannedDirectory = scan.payload.directory;
    const activePostMode = postMode;
    const activeSeriesTitle = postSeriesTitle;
    const activeFilter = scanFilterRef.current;
    const activeRecursive = recursiveRef.current;
    const rescanTargets = scannedDirs.length > 0 ? scannedDirs : [scannedDirectory];
    void client
      .importApply(
        { directory: scannedDirectory, files: paths, createWorks: false },
        { signal: controller.signal },
      )
      .then(async (result) => {
        if (!result.ok) {
          if (controller.signal.aborted || result.reason === 'aborted') {
            if (desktopAliveRef.current) {
              setApply({ phase: 'idle' });
            }
            // 用户中止时仍通知容器刷新一次状态，防止服务端已落盘部分照片导致界面陈旧。
            props.onImported();
            return;
          }
          if (desktopAliveRef.current) {
            setApply({ phase: 'failed', errorKind: result.errorKind, requested, paths });
          }
          return;
        }

        // 先立即切入完成态并清空 selected，绝不等待后台重扫（防止“开始导入”按钮短暂恢复可点）。
        if (desktopAliveRef.current) {
          setApply({ phase: 'done', payload: result.value, requested, paths });
          setSelected([]);
        }

        const importedIds = result.value.imported.map((item) => item.assetId);
        const duplicateSkippedCount = result.value.skipped.filter(
          (entry) => entry.reason === 'duplicate',
        ).length;

        if (!controller.signal.aborted && activePostMode !== 'library-only') {
          if (importedIds.length > 0) {
            if (desktopAliveRef.current) {
              setCreatingWorks(true);
            }
            try {
              const summary = await runPostImportWorks(
                client,
                importedIds,
                activePostMode,
                activeSeriesTitle,
                {
                  signal: controller.signal,
                  skippedDuplicates: duplicateSkippedCount,
                  onProgress: (done, total) => {
                    if (!desktopAliveRef.current || total <= 0) {
                      return;
                    }
                    setWorkProgressPct(
                      activePostMode === 'create-singles'
                        ? Math.round((done / total) * 100)
                        : undefined,
                    );
                  },
                },
              );
              if (desktopAliveRef.current) {
                setPostSummary(summary);
              }
            } catch {
              if (desktopAliveRef.current) {
                setPostSummary({
                  mode: activePostMode,
                  createdSingles: 0,
                  createdSeriesId: null,
                  seriesTitle: activeSeriesTitle.trim(),
                  memberCount: 0,
                  failedCount: importedIds.length,
                  skippedDuplicates: duplicateSkippedCount,
                });
              }
            } finally {
              if (desktopAliveRef.current) {
                setCreatingWorks(false);
                setWorkProgressPct(undefined);
              }
            }
          } else if (duplicateSkippedCount > 0 && desktopAliveRef.current) {
            setPostSummary({
              mode: activePostMode,
              createdSingles: 0,
              createdSeriesId: null,
              seriesTitle: activeSeriesTitle.trim(),
              memberCount: 0,
              failedCount: 0,
              skippedDuplicates: duplicateSkippedCount,
            });
          }
        }

        // 无论是否已卸载，导入成功后必须通知容器刷新全局快照。
        props.onImported();

        if (!desktopAliveRef.current || controller.signal.aborted) {
          return;
        }
        const rescanSeq = ++scanSeqRef.current;
        void scanMultipleDirectories(rescanTargets, activeRecursive)
          .then((next) => {
            if (!desktopAliveRef.current || scanSeqRef.current !== rescanSeq) {
              return;
            }
            if (next.ok) {
              const filteredNext = applyScanCandidateFilter(next.value, activeFilter);
              setScan({ phase: 'ready', payload: filteredNext });
              setSelected([]);
            }
          })
          .catch(() => undefined);
      })
      .catch(() => {
        if (desktopAliveRef.current) {
          setApply({ phase: 'failed', errorKind: 'env', requested, paths });
        }
      })
      .finally(() => {
        applyingRef.current = false;
        if (applyAbortRef.current === controller) {
          applyAbortRef.current = null;
        }
        if (desktopAliveRef.current) {
          setCanceling(false);
        }
      });
  }, [
    apply.phase,
    client,
    creatingWorks,
    postMode,
    postSeriesTitle,
    props,
    readOnly,
    scan,
    scanMultipleDirectories,
    scannedDirs,
    selected,
  ]);

  return (
    <ImportView
      appliedPaths={apply.phase === 'idle' ? [] : apply.paths}
      applyError={apply.phase === 'failed' ? apply.errorKind : null}
      applyRequested={apply.phase === 'idle' ? null : apply.requested}
      applyResult={apply.phase === 'done' ? apply.payload : null}
      applying={apply.phase === 'applying'}
      canceling={canceling}
      creatingWorks={creatingWorks}
      directory={directory}
      dropError={dropError}
      onApply={runApply}
      onCancelApply={cancelApply}
      onDirectoryChange={setDirectory}
      onDropDirectory={handleDropDirectory}
      onDropError={setDropError}
      onDropResolved={handleDropResolved}
      onPickFiles={handlePickFiles}
      onPostImportModeChange={setPostMode}
      onPostSeriesTitleChange={setPostSeriesTitle}
      onRecursiveChange={handleRecursiveChange}
      onReset={resetSource}
      onScan={runScan}
      onToggle={toggle}
      onToggleAll={toggleAll}
      payload={scan.phase === 'ready' ? scan.payload : null}
      postImportMode={postMode}
      postSeriesTitle={postSeriesTitle}
      postSummary={postSummary}
      readOnly={readOnly}
      recursive={recursive}
      scanError={scan.phase === 'failed' ? scan.errorKind : null}
      scanning={scan.phase === 'scanning'}
      selected={selected}
      workProgressPct={workProgressPct}
      {...(canPickDirectory ? { onPickDirectory: pickDirectory, picking } : {})}
    />
  );
}

export interface ImportViewProps {
  readonly directory: string;
  readonly onDirectoryChange: (value: string) => void;
  readonly scanning: boolean;
  readonly onScan: () => void;
  readonly payload: ImportScanPayload | null;
  readonly scanError: ErrorKind | null;
  readonly selected: readonly string[];
  readonly onToggle: (path: string) => void;
  readonly applying: boolean;
  readonly canceling?: boolean;
  readonly onApply: () => void;
  readonly onCancelApply?: () => void;
  readonly applyResult: ImportApplyPayload | null;
  /** 点击导入时的张数（摘要的「本次处理 / 异常」按它算，不读重扫后的队列）。 */
  readonly applyRequested: number | null;
  /** 本次请求实际提交的来源路径（判断哪些行已导入）。 */
  readonly appliedPaths: readonly string[];
  readonly applyError: ErrorKind | null;
  /** 拖拽导入（仅壳路径；可选——renderToStaticMarkup 测试不用传）。 */
  readonly onDropDirectory?: (directory: string) => void;
  readonly onDropResolved?: (resolved: {
    readonly directory: string;
    readonly directories?: readonly string[];
    readonly explicitDirectories?: readonly string[];
    readonly looseFiles?: readonly string[];
    readonly files?: readonly string[];
    readonly hasDirectories?: boolean;
  }) => void;
  readonly onDropError?: (message: string | null) => void;
  readonly recursive?: boolean;
  readonly onRecursiveChange?: (recursive: boolean) => void;
  readonly onPickFiles?: (files: FileList) => void;
  readonly onToggleAll?: () => void;
  readonly onReset?: () => void;
  readonly dropError?: string | null;
  /** 原生目录选择器（仅桌面壳；浏览器渲染不出这个按钮）。 */
  readonly onPickDirectory?: () => void;
  /** 选择器打开中（按钮禁用并换文案）。 */
  readonly picking?: boolean;
  readonly readOnly?: boolean;
  readonly postImportMode?: PostImportMode;
  readonly onPostImportModeChange?: (mode: PostImportMode) => void;
  readonly postSeriesTitle?: string;
  readonly onPostSeriesTitleChange?: (title: string) => void;
  readonly creatingWorks?: boolean;
  readonly workProgressPct?: number | undefined;
  readonly postSummary?: PostImportSummary | null;
}

export function ImportView(props: ImportViewProps): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const ui = importUiCopy(lang);
  const readOnly = props.readOnly === true;
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState<ImportFilter>('all');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const candidates = props.payload?.candidates ?? [];
  const skippedByScan =
    props.payload !== null ? Math.max(0, props.payload.total - candidates.length) : 0;

  const skippedResultMap = useMemo(() => {
    const map = new Map<string, ImportApplyPayload['skipped'][number]['reason']>();
    for (const entry of props.applyResult?.skipped ?? []) {
      map.set(entry.path, entry.reason);
    }
    return map;
  }, [props.applyResult]);

  const importedAssetBySha = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of props.applyResult?.imported ?? []) {
      map.set(entry.sha256, entry.assetId);
    }
    return map;
  }, [props.applyResult]);

  const appliedPathSet = useMemo(() => new Set(props.appliedPaths), [props.appliedPaths]);

  const isJustImported = (candidate: ImportCandidateView): boolean =>
    props.applyResult !== null &&
    appliedPathSet.has(candidate.path) &&
    !skippedResultMap.has(candidate.path);

  const isImportedCandidate = (candidate: ImportCandidateView): boolean =>
    isJustImported(candidate) || candidate.duplicateOf !== null;

  const unimportedCandidates = candidates.filter((candidate) => !isImportedCandidate(candidate));
  const importedCandidates = candidates.filter(isImportedCandidate);
  const justImportedCount = candidates.filter(isJustImported).length;
  const existingDupCount = candidates.filter(
    (candidate) => candidate.duplicateOf !== null && !isJustImported(candidate),
  ).length;
  const freshCandidates = candidates.filter(
    (candidate) => candidate.duplicateOf === null && !isJustImported(candidate),
  );
  const selectedSet = useMemo(() => new Set(props.selected), [props.selected]);
  const selectedBytes = candidates
    .filter((candidate) => selectedSet.has(candidate.path))
    .reduce((sum, candidate) => sum + candidate.bytes, 0);
  const allFreshSelected =
    freshCandidates.length > 0 && freshCandidates.every((c) => selectedSet.has(c.path));

  const visibleCandidates = candidates.filter((candidate) => {
    if (filter === 'unimported') {
      return !isImportedCandidate(candidate);
    }
    if (filter === 'imported') {
      return isImportedCandidate(candidate);
    }
    return true;
  });

  const lightboxItems: ImportLightboxItem[] = useMemo(
    () =>
      visibleCandidates.map((candidate) => ({
        id: candidate.path,
        name: candidate.fileName,
        dimLabel:
          formatDimensions(candidate.width, candidate.height) || formatBytes(candidate.bytes),
        formatLabel: formatBadgeLabel(candidate.mime, candidate.fileName),
        assetId: candidate.duplicateOf ?? importedAssetBySha.get(candidate.sha256) ?? null,
        thumbSha256: candidate.sha256,
      })),
    [importedAssetBySha, visibleCandidates],
  );

  const isRunning = props.applying || props.creatingWorks === true;
  const bottomPhase: 'pick' | 'running' | 'done' = isRunning
    ? 'running'
    : props.applyResult !== null && props.selected.length === 0
      ? 'done'
      : 'pick';

  const handleDesktopDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(false);
    if (readOnly || props.scanning || isRunning) {
      return;
    }
    const bridge = typeof window === 'undefined' ? undefined : window.psbDesktop;
    if (bridge === undefined) {
      return;
    }
    let paths: string[];
    try {
      paths = Array.from(event.dataTransfer.files, (file) => bridge.getPathForFile(file));
    } catch {
      props.onDropError?.(dropFailureText('bridge', lang));
      return;
    }
    void (bridge.importPaths(paths) as Promise<ExtendedImportPathsResult>)
      .then((result) => {
        if (result.ok) {
          props.onDropError?.(null);
          if (props.onDropResolved !== undefined) {
            props.onDropResolved(result);
          } else {
            props.onDropDirectory?.(result.directory);
          }
        } else {
          props.onDropError?.(dropFailureText(result.reason, lang));
        }
      })
      .catch(() => {
        props.onDropError?.(dropFailureText('bridge', lang));
      });
  };

  const handleFilesInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (event.target.files !== null && event.target.files.length > 0) {
      props.onPickFiles?.(event.target.files);
      event.target.value = '';
    }
  };

  const topMetaLabel = props.payload !== null ? props.payload.directory : null;
  const applyAdded = props.applyResult?.imported.length ?? 0;
  const applySkipped = props.applyResult?.skipped.length ?? 0;
  const applyFailed =
    props.applyResult !== null
      ? Math.max(0, (props.applyRequested ?? 0) - applyAdded - applySkipped)
      : 0;

  return (
    <div className="main-pane" data-psb="desktop-import-page" id="view-import">
      <div className="sub-toolbar">
        <div className="tb-cluster">
          <h1 className="imp-top-title">{copy.importFlow.heading}</h1>
          {topMetaLabel === null ? null : (
            <span className="imp-top-meta" id="imp-top-meta" title={topMetaLabel}>
              <FolderIcon size={14} />
              <span>{topMetaLabel}</span>
            </span>
          )}
        </div>
        <div className="tb-cluster" id="imp-top-actions">
          {props.onRecursiveChange !== undefined ? (
            <div className="psb-imp-recursive-toggle" data-psb="import-recursive-toggle">
              <Switch
                checked={props.recursive === true}
                dataPsb="import-recursive-switch"
                disabled={readOnly || props.scanning || isRunning}
                label={ui.recursiveLabel}
                onCheckedChange={(checked) => props.onRecursiveChange?.(checked)}
              />
            </div>
          ) : null}
          {props.payload !== null && props.onReset !== undefined ? (
            <button
              className="btn btn-sm btn-with-icon"
              disabled={props.scanning || isRunning}
              onClick={() => {
                setFilter('all');
                props.onReset?.();
              }}
              type="button"
            >
              <HistoryRestoreIcon size={14} />
              <span>{ui.reselectBtn}</span>
            </button>
          ) : null}
        </div>
      </div>

      <div
        className="import-flow-body"
        data-drag-over={dragging ? 'true' : undefined}
        data-psb="import-page"
        id="import-flow-body"
        onDragLeave={(event) => {
          if (
            event.relatedTarget === null ||
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            setDragging(false);
          }
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (readOnly || props.scanning || isRunning) {
            return;
          }
          setDragging(true);
        }}
        onDrop={handleDesktopDrop}
      >
        {readOnly ? (
          <div
            className="readonly-banner imp-readonly-banner"
            data-psb="import-readonly"
            role="status"
          >
            <span className="readonly-banner-sub">{copy.common.readonlyBanner}</span>
          </div>
        ) : null}

        <input
          accept={IMPORT_ACCEPT_ATTR}
          className="imp-hidden-input"
          disabled={readOnly}
          multiple
          onChange={handleFilesInputChange}
          ref={filesInputRef}
          tabIndex={-1}
          type="file"
        />

        {props.payload === null ? (
          <div className="imp-empty-stage imp-drop-stage">
            <div className="imp-drop-box" data-psb="import-dropzone">
              <span aria-hidden="true" className="imp-corner imp-corner-tl" />
              <span aria-hidden="true" className="imp-corner imp-corner-tr" />
              <span aria-hidden="true" className="imp-corner imp-corner-bl" />
              <span aria-hidden="true" className="imp-corner imp-corner-br" />
              <div aria-hidden="true" className="imp-drop-emblem">
                <ImportPhotoIcon size={20} />
              </div>
              <h2 className="imp-drop-heading">{ui.desktopHeroTitle}</h2>
              {props.scanning ? <p className="imp-drop-sub">{ui.scanningFolder}</p> : null}

              {props.onPickDirectory !== undefined ? (
                <div className="imp-hero-actions">
                  <button
                    className="btn btn-primary btn-with-icon imp-hero-btn"
                    data-psb="import-pick-files"
                    disabled={readOnly || props.scanning || props.picking === true}
                    onClick={() => {
                      filesInputRef.current?.click();
                    }}
                    type="button"
                  >
                    <PhotoIcon size={14} />
                    <span>{ui.pickPhotosBtn}</span>
                  </button>
                  <button
                    className="btn btn-with-icon imp-hero-btn"
                    data-psb="import-pick-directory"
                    disabled={readOnly || props.scanning || props.picking === true}
                    onClick={props.onPickDirectory}
                    type="button"
                  >
                    <FolderIcon size={14} />
                    <span>
                      {props.picking === true ? messages.import.picking : ui.pickFolderBtn}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="imp-dir-form">
                  <input
                    aria-label={messages.import.directoryLabel}
                    className="field-input imp-dir-input"
                    disabled={readOnly || props.scanning}
                    onChange={(event) => {
                      props.onDirectoryChange(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Enter' &&
                        !readOnly &&
                        !props.scanning &&
                        props.directory.trim().length > 0
                      ) {
                        event.preventDefault();
                        props.onScan();
                      }
                    }}
                    placeholder={messages.import.directoryPlaceholder}
                    type="text"
                    value={props.directory}
                  />
                  <button
                    className="btn btn-primary btn-with-icon imp-hero-btn"
                    disabled={readOnly || props.scanning || props.directory.trim().length === 0}
                    onClick={props.onScan}
                    type="button"
                  >
                    <FolderIcon size={14} />
                    <span>{props.scanning ? messages.import.scanning : messages.import.scan}</span>
                  </button>
                </div>
              )}

              {props.dropError !== undefined && props.dropError !== null ? (
                <p className="imp-drop-error" role="alert">
                  {props.dropError}
                </p>
              ) : null}

              {props.scanError !== null ? (
                <p className="imp-drop-error" role="alert">
                  {messages.import.scanFailed}
                  {messages.app.colon}
                  {errorKindLabels[props.scanError]}
                </p>
              ) : null}

              {props.applyError !== null ? (
                <p className="imp-drop-error" role="alert">
                  {messages.import.applyFailed}
                  {messages.app.colon}
                  {errorKindLabels[props.applyError]}
                </p>
              ) : null}

              <div className="imp-spec-strip">
                <span className="num">{ui.specFormats}</span>
                <span>{ui.specOriginals}</span>
                <span>{ui.specPrivacy}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="imp-queue-workspace">
            <div className="imp-filter-bar">
              <div aria-label={ui.filterAria} className="imp-filter-pills" role="group">
                <button
                  aria-pressed={filter === 'all'}
                  className="btn btn-sm"
                  data-ifilt="all"
                  onClick={() => {
                    setFilter('all');
                  }}
                  type="button"
                >
                  {ui.filterAll} <span className="num">({candidates.length})</span>
                </button>
                <button
                  aria-pressed={filter === 'unimported'}
                  className="btn btn-sm"
                  data-ifilt="unimported"
                  onClick={() => {
                    setFilter('unimported');
                  }}
                  type="button"
                >
                  {ui.filterUnimported} <span className="num">({unimportedCandidates.length})</span>
                </button>
                <button
                  aria-pressed={filter === 'imported'}
                  className="btn btn-sm"
                  data-ifilt="imported"
                  onClick={() => {
                    setFilter('imported');
                  }}
                  type="button"
                >
                  {ui.filterImported} <span className="num">({importedCandidates.length})</span>
                </button>
              </div>

              <div className="tb-cluster">
                {props.onToggleAll === undefined ? null : (
                  <button
                    className="btn btn-sm btn-with-icon"
                    disabled={readOnly || isRunning || freshCandidates.length === 0}
                    onClick={props.onToggleAll}
                    type="button"
                  >
                    <span>{allFreshSelected ? ui.deselectAllBtn : ui.selectAllBtn}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="imp-contact-scroll">
              <div className="imp-contact-grid imp-grid">
                {candidates.length === 0 ? (
                  <div className="imp-filter-empty">
                    <p>{messages.import.emptyTitle}</p>
                    <p className="imp-empty-sub">{messages.import.emptyDescription}</p>
                  </div>
                ) : visibleCandidates.length === 0 ? (
                  <div className="imp-filter-empty">{ui.filterEmpty}</div>
                ) : (
                  visibleCandidates.map((candidate) => {
                    const skippedReason = skippedResultMap.get(candidate.path);
                    const justImported = isJustImported(candidate);
                    const isDup = candidate.duplicateOf !== null && !justImported;
                    const selectable =
                      !justImported &&
                      !isDup &&
                      skippedReason === undefined &&
                      !isRunning &&
                      !readOnly;
                    const isChecked = selectedSet.has(candidate.path);
                    const stateKind = justImported
                      ? 'imported'
                      : skippedReason !== undefined
                        ? 'corrupt'
                        : isDup
                          ? 'dup'
                          : 'fresh';
                    const dataStatus =
                      skippedReason !== undefined || isDup
                        ? 'skipped'
                        : justImported
                          ? 'done'
                          : isRunning && isChecked
                            ? 'running'
                            : 'pending';
                    const lbIdx = lightboxItems.findIndex((item) => item.id === candidate.path);

                    return (
                      <DesktopCandidateCard
                        candidate={candidate}
                        checked={isChecked}
                        dataStatus={dataStatus}
                        isDup={isDup}
                        justImported={justImported}
                        key={candidate.path}
                        onToggle={() => {
                          props.onToggle(candidate.path);
                        }}
                        onZoom={() => {
                          if (lbIdx >= 0) {
                            setLightboxIndex(lbIdx);
                          }
                        }}
                        selectable={selectable}
                        skippedReason={skippedReason}
                        stateKind={stateKind}
                        ui={ui}
                      />
                    );
                  })
                )}
              </div>
            </div>

            <ImportBottomBar
              {...(props.canceling === undefined ? {} : { canceling: props.canceling })}
              copy={ui.bottomBar}
              ctaDisabled={readOnly || isRunning || props.selected.length === 0}
              doneContent={
                <span>
                  {interpolate(ui.doneDesktop, { added: applyAdded })}
                  {applySkipped > 0
                    ? ` · ${interpolate(ui.doneDesktopSkipped, { skipped: applySkipped })}`
                    : ''}
                  {applyFailed > 0
                    ? ` · ${interpolate(ui.doneDesktopFailed, { failed: applyFailed })}`
                    : ''}
                </span>
              }
              {...(props.onCancelApply === undefined ? {} : { onCancel: props.onCancelApply })}
              {...(props.onPostImportModeChange === undefined
                ? {}
                : { onPostImportModeChange: props.onPostImportModeChange })}
              {...(props.onPostSeriesTitleChange === undefined
                ? {}
                : { onPostSeriesTitleChange: props.onPostSeriesTitleChange })}
              {...(props.onReset === undefined
                ? {}
                : {
                    onReset: () => {
                      setFilter('all');
                      props.onReset?.();
                    },
                  })}
              onStart={props.onApply}
              phase={bottomPhase}
              postDisabled={readOnly || isRunning}
              postImportMode={props.postImportMode ?? 'library-only'}
              postSeriesTitle={props.postSeriesTitle ?? ''}
              postSummary={props.postSummary ?? null}
              progressLabel={
                props.creatingWorks === true
                  ? copy.importFlow.creatingWorksProgress
                  : interpolate(ui.importingProgress, {
                      count: props.applyRequested ?? props.selected.length,
                    })
              }
              progressPercent={props.creatingWorks === true ? props.workProgressPct : undefined}
              summaryContent={
                props.applyError !== null ? (
                  <span className="imp-bad-inline" role="alert">
                    {messages.import.applyFailed}
                    {messages.app.colon}
                    {errorKindLabels[props.applyError]}
                  </span>
                ) : candidates.length === 0 ? (
                  <span>{ui.noPhotosFound}</span>
                ) : (
                  <>
                    <span>
                      {ui.selectedSummary}{' '}
                      <strong className="imp-gold-num num">{props.selected.length}</strong>{' '}
                      {ui.photoUnitSuffix}
                    </span>
                    {props.selected.length > 0 ? (
                      <>
                        <span>·</span>
                        <span className="num">{formatBytes(selectedBytes)}</span>
                      </>
                    ) : null}
                    {justImportedCount > 0 ? (
                      <>
                        <span>·</span>
                        <span data-psb="import-just-imported-summary">
                          {ui.importedSummary} <span className="num">{justImportedCount}</span>
                        </span>
                      </>
                    ) : null}
                    {existingDupCount > 0 ? (
                      <>
                        <span>·</span>
                        <span data-psb="import-dup-summary">
                          {ui.dupSummary} <span className="num">{existingDupCount}</span>
                        </span>
                      </>
                    ) : null}
                    {skippedByScan > 0 ? (
                      <>
                        <span>·</span>
                        <span className="imp-bad-inline">
                          {interpolate(ui.skippedScanNote, { count: skippedByScan })}
                        </span>
                      </>
                    ) : null}
                  </>
                )
              }
            />
          </div>
        )}
      </div>

      <ImportLightbox
        index={lightboxIndex}
        items={lightboxItems}
        labels={{
          dialogAria: ui.lightboxDialogAria,
          closeAria: ui.lightboxCloseAria,
          prevAria: ui.lightboxPrevAria,
          nextAria: ui.lightboxNextAria,
          noPreviewHint: ui.lightboxNoPreview,
        }}
        onClose={() => {
          setLightboxIndex(null);
        }}
        onIndexChange={setLightboxIndex}
      />
    </div>
  );
}

function DesktopCandidateCard(props: {
  readonly candidate: ImportCandidateView;
  readonly checked: boolean;
  readonly selectable: boolean;
  readonly justImported: boolean;
  readonly isDup: boolean;
  readonly skippedReason: ImportApplyPayload['skipped'][number]['reason'] | undefined;
  readonly stateKind: 'fresh' | 'dup' | 'corrupt' | 'imported';
  readonly dataStatus: 'pending' | 'running' | 'done' | 'skipped';
  readonly onToggle: () => void;
  readonly onZoom: () => void;
  readonly ui: ReturnType<typeof importUiCopy>;
}): ReactElement {
  const {
    candidate,
    checked,
    selectable,
    justImported,
    isDup,
    skippedReason,
    stateKind,
    dataStatus,
    ui,
  } = props;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState<boolean>(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (inView || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const el = cardRef.current;
    if (el === null) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px 0px' },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [inView]);

  const thumbnailUrl = useSafeImportThumbUrl(inView ? candidate.sha256 : null);
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const imgFailed = thumbnailUrl !== null && failedThumbUrl === thumbnailUrl;

  const formatLabel = formatBadgeLabel(candidate.mime, candidate.fileName);
  const dimLabel =
    formatDimensions(candidate.width, candidate.height) || formatBytes(candidate.bytes);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!selectable) {
      return;
    }
    if (event.key === ' ' || event.key === 'Enter') {
      if (event.target instanceof HTMLElement && event.target.closest('button, input') !== null) {
        return;
      }
      event.preventDefault();
      props.onToggle();
    }
  };

  return (
    <div
      className="imp-card"
      data-checked={String(checked)}
      data-psb="import-queue-row"
      data-selectable={String(selectable)}
      data-state={stateKind}
      data-status={dataStatus}
      onClick={(event) => {
        if (
          !selectable ||
          (event.target instanceof HTMLElement && event.target.closest('button, input, a') !== null)
        ) {
          return;
        }
        props.onToggle();
      }}
      onKeyDown={handleKeyDown}
      ref={cardRef}
    >
      <div className="imp-photo-stage">
        {skippedReason !== undefined ? (
          <div className="imp-card-corrupt">
            <AlertTriangleIcon size={24} />
            <span>{messages.import.skipReasons[skippedReason]}</span>
          </div>
        ) : thumbnailUrl !== null && !imgFailed ? (
          <img
            alt={candidate.fileName}
            data-psb="import-queue-thumb"
            decoding="async"
            loading="lazy"
            onError={() => {
              setFailedThumbUrl(thumbnailUrl);
            }}
            src={thumbnailUrl}
          />
        ) : (
          <div className="imp-card-format-stage">
            <span className="imp-format-badge">{formatLabel}</span>
            {candidate.mime === 'image/heic' ? (
              <span className="imp-format-note">{ui.heicHint}</span>
            ) : RAW_MIMES.has(candidate.mime) ? (
              <span className="imp-format-note">{ui.rawHint}</span>
            ) : null}
          </div>
        )}

        <input
          aria-label={candidate.fileName}
          checked={checked}
          className="imp-card-checkbox-input"
          disabled={!selectable}
          onChange={props.onToggle}
          type="checkbox"
        />
        {selectable ? (
          <span aria-hidden="true" className="imp-card-check">
            {checked ? <CheckIcon size={12} /> : null}
          </span>
        ) : null}

        {justImported ? (
          <div className="imp-card-status">
            <span className="imp-tag imp-tag-ok">{ui.tagImported}</span>
          </div>
        ) : skippedReason !== undefined ? (
          <div className="imp-card-status">
            <span className="imp-tag imp-tag-bad">{ui.tagCorrupt}</span>
          </div>
        ) : isDup ? (
          <div className="imp-card-status">
            <span className="imp-tag imp-tag-dup">{ui.tagDuplicate}</span>
          </div>
        ) : null}

        {skippedReason === undefined ? (
          <button
            aria-label={interpolate(ui.zoomAria, { name: candidate.fileName })}
            className="icon-btn icon-btn-sm imp-card-zoom"
            onClick={(event) => {
              event.stopPropagation();
              props.onZoom();
            }}
            title={ui.zoomTitle}
            type="button"
          >
            <ZoomInIcon size={14} />
          </button>
        ) : null}
      </div>

      <div className="imp-card-foot">
        <span className="imp-card-fname" title={candidate.fileName}>
          {candidate.fileName}
        </span>
        <span className="imp-card-dim num">{dimLabel}</span>
      </div>

      <div className="imp-card-exif">
        <span className="imp-card-meta num">{`${formatLabel} · ${formatBytes(candidate.bytes)}`}</span>
        {isDup ? (
          <>
            <span className="imp-exif-chip" title={ui.duplicateNote}>
              {ui.duplicateNote}
            </span>
            <a className="imp-dup-link" data-psb="import-duplicate-link" href="#/media">
              {ui.viewInLibrary}
            </a>
          </>
        ) : null}
      </div>
    </div>
  );
}
