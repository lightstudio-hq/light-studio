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
  errorKindLabels,
  interpolate,
  messages,
  pickText,
  uiLanguage,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import { computeFileSha256 } from '../../data/client.js';
import type { StudioClient } from '../../data/client.js';
import { createSafetyClient } from '../../data/safety-client.js';
import { useRuntimeContext } from '../../data/runtime-context.js';
import type {
  ApiFailure,
  ErrorKind,
  ImportApplyPayload,
  ImportCandidateView,
  ImportScanPayload,
} from '../../data/types.js';
import { u3Copy } from '../library/u3-copy.js';
import { IconFolder, IconPlus } from '../library/u3-icons.js';
import { useReadOnlyLock } from '../library/use-readonly-lock.js';
import { useSafeImportThumbUrl } from '../library/use-safe-image.js';
import { ImportBottomBar } from './ImportBottomBar.js';
import type { ImportBottomBarCopy, ServerChunkProgressItem } from './ImportBottomBar.js';
import { ImportLightbox } from './ImportLightbox.js';
import type { ImportLightboxItem } from './ImportLightbox.js';

export const UPLOAD_CHUNK_SIZE = 4_194_304; // 4 MiB
export const MAX_UPLOAD_FILE_BYTES = 104_857_600; // 100 MiB
export const MAX_UPLOAD_CONCURRENCY = 3;
export const MAX_CHUNK_RETRIES = 2;

const IMPORT_ACCEPT_ATTR =
  '.jpg,.jpeg,.png,.webp,.tiff,.tif,.heic,.heif,.dng,.cr2,.cr3,.nef,.arw,.raf,.orf,.rw2,image/jpeg,image/png,image/webp,image/tiff,image/heic,image/heif';

const WEBKIT_DIRECTORY_ATTR = { webkitdirectory: '' } as InputHTMLAttributes<HTMLInputElement>;

const EXT_TO_MIME: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
  '.heic': 'image/heic',
  '.heif': 'image/heic',
  '.dng': 'image/x-adobe-dng',
  '.cr2': 'image/x-canon-cr2',
  '.cr3': 'image/x-canon-cr3',
  '.nef': 'image/x-nikon-nef',
  '.arw': 'image/x-sony-arw',
  '.raf': 'image/x-fuji-raf',
  '.orf': 'image/x-olympus-orf',
  '.rw2': 'image/x-panasonic-rw2',
};

const BROWSER_PREVIEWABLE_MIMES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const RAW_MIMES: ReadonlySet<string> = new Set([
  'image/x-adobe-dng',
  'image/x-canon-cr2',
  'image/x-canon-cr3',
  'image/x-nikon-nef',
  'image/x-sony-arw',
  'image/x-fuji-raf',
  'image/x-olympus-orf',
  'image/x-panasonic-rw2',
]);

const UPLOAD_THUMB_FORMAT_LABELS: Readonly<Record<string, string>> = {
  'image/jpeg': 'JPG',
  'image/png': 'PNG',
  'image/webp': 'WEBP',
  'image/tiff': 'TIFF',
  'image/heic': 'HEIC',
  'image/x-adobe-dng': 'DNG',
  'image/x-canon-cr2': 'CR2',
  'image/x-canon-cr3': 'CR3',
  'image/x-nikon-nef': 'NEF',
  'image/x-sony-arw': 'ARW',
  'image/x-fuji-raf': 'RAF',
  'image/x-olympus-orf': 'ORF',
  'image/x-panasonic-rw2': 'RW2',
};

type ImportFilter = 'all' | 'unimported' | 'imported';

function formatBadgeLabel(mime: string, fileName: string): string {
  const mapped = UPLOAD_THUMB_FORMAT_LABELS[mime];
  if (mapped !== undefined) {
    return mapped;
  }
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 && dot < fileName.length - 1 ? fileName.slice(dot + 1).toUpperCase() : 'IMG';
}

export type UploadValidationResult =
  | Readonly<{ ok: true; mime: string }>
  | Readonly<{ ok: false; reason: 'format' | 'size-limit' | 'empty' }>;

export function validateUploadFile(
  file: Pick<File, 'name' | 'size' | 'type'>,
): UploadValidationResult {
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  const mime = EXT_TO_MIME[ext];
  if (mime === undefined) {
    return { ok: false, reason: 'format' };
  }
  if (file.size <= 0) {
    return { ok: false, reason: 'empty' };
  }
  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    return { ok: false, reason: 'size-limit' };
  }
  return { ok: true, mime };
}

export type UploadItemStatus =
  'queued' | 'hashing' | 'uploading' | 'committing' | 'done' | 'duplicate' | 'failed';

export interface UploadQueueItemState {
  readonly id: string;
  readonly file: File;
  readonly fileName: string;
  readonly bytes: number;
  readonly mime: string;
  readonly previewUrl: string | null;
  readonly status: UploadItemStatus;
  readonly uploadedChunks: number;
  readonly totalChunks: number;
  readonly retryable: boolean;
  readonly error?: string;
  readonly assetId?: string;
}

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
  readonly failedSummary: string;
  readonly skippedScanNote: string;
  readonly noPhotosFound: string;
  readonly rawHint: string;
  readonly heicHint: string;
  readonly exifOnImportHint: string;
  readonly serverQuotaLeft: string;
  readonly serverQuotaRight: string;
  readonly serverSourcePrefix: string;
  readonly multiFolderError: string;
  readonly recursiveLabel: string;
  readonly dropEmptyError: string;
  readonly dropNotFoundError: string;
  readonly emptyFileError: string;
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
    continueNextLabel: '继续导入下一批',
    goMediaLabel: '前往照片与作品',
    goPreviewLabel: '去预览',
    retryFailedLabel: '重试失败项',
    clearDoneLabel: '清空已完成',
    openSeriesEditorLabel: '打开组照编排',
  },
  'zh-TW': {
    modeLibraryOnly: '不建作品',
    modeCreateSingles: '每張建單作',
    modeCreateSeries: '合併建組照',
    modeGroupAria: '匯入後處理方式',
    startLabel: '開始匯入',
    runningLabel: '正在匯入…',
    continueNextLabel: '繼續匯入下一批',
    goMediaLabel: '前往照片與作品',
    goPreviewLabel: '前往預覽',
    retryFailedLabel: '重試失敗項',
    clearDoneLabel: '清空已完成',
    openSeriesEditorLabel: '開啟組照編排',
  },
  en: {
    modeLibraryOnly: 'Library only',
    modeCreateSingles: 'As single works',
    modeCreateSeries: 'As one series',
    modeGroupAria: 'After import',
    startLabel: 'Start import',
    runningLabel: 'Importing…',
    continueNextLabel: 'Import another batch',
    goMediaLabel: 'Open Photos & Works',
    goPreviewLabel: 'Preview',
    retryFailedLabel: 'Retry failed',
    clearDoneLabel: 'Clear completed',
    openSeriesEditorLabel: 'Open series editor',
  },
  ja: {
    modeLibraryOnly: '作品を作成しない',
    modeCreateSingles: '1枚ずつ単写真に',
    modeCreateSeries: 'まとめて組写真に',
    modeGroupAria: 'インポート後の処理',
    startLabel: 'インポート開始',
    runningLabel: 'インポート中…',
    continueNextLabel: '続けて次のバッチを取り込む',
    goMediaLabel: '写真と作品を開く',
    goPreviewLabel: 'プレビューへ',
    retryFailedLabel: '失敗分を再試行',
    clearDoneLabel: '完了済みをクリア',
    openSeriesEditorLabel: '組写真エディターを開く',
  },
};

const IMPORT_UI_COPY: Readonly<Record<Locale, ImportUiCopy>> = {
  'zh-CN': {
    desktopHeroTitle: '选择或拖入要存入照片库的原片',
    serverHeroTitle: '拖拽照片到浏览器，或点选原图上传到站点',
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
    failedSummary: '失败',
    skippedScanNote: '另有 {count} 个不支持或损坏文件已跳过',
    noPhotosFound: '该文件夹内没有可导入的照片',
    rawHint: '相机 RAW · 导入后自动解析',
    heicHint: 'HEIC 原片 · 导入后自动转码',
    exifOnImportHint: '导入后自动读取参数',
    serverQuotaLeft: '支持 JPG / PNG / WebP / TIFF / HEIC 及相机 RAW',
    serverQuotaRight: '单张上限 100 MB · 4 MB 分片断点续传',
    serverSourcePrefix: '本机照片 ({count} 张)',
    multiFolderError: '请一次选择同一个文件夹里的照片。',
    recursiveLabel: '包含子文件夹',
    dropEmptyError: '未检测到有效文件或文件夹。',
    dropNotFoundError: '拖入的文件或文件夹不存在。',
    emptyFileError: '文件大小为 0，无法上传',
    chunkProgress: '{done}/{total} 分片',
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
    lightboxNoPreview: '该原片格式将在导入后由后台解码生成预览图。',
    scanningFolder: '正在扫描文件夹…',
    importingProgress: '正在导入项目（{count} 张）…',
    uploadingProgress: '正在分片上传（{done}/{total}）…',
    doneDesktop: '已导入 {added} 张照片',
    doneDesktopSkipped: '跳过 {skipped} 张',
    doneDesktopFailed: '异常 {failed} 个',
    doneServer: '已入库 {done} 张照片',
    doneServerDup: '秒传匹配 {dup} 张',
    doneServerFailed: '失败 {failed} 个',
    bottomBar: IMPORT_BOTTOM_BAR_COPY['zh-CN'],
  },
  'zh-TW': {
    desktopHeroTitle: '選擇或拖入要存入照片庫的原片',
    serverHeroTitle: '拖曳照片到瀏覽器，或點選原圖上傳到網站',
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
    failedSummary: '失敗',
    skippedScanNote: '另有 {count} 個不支援或損壞檔案已略過',
    noPhotosFound: '該資料夾內沒有可匯入的照片',
    rawHint: '相機 RAW · 匯入後自動解析',
    heicHint: 'HEIC 原片 · 匯入後自動轉碼',
    exifOnImportHint: '匯入後自動讀取參數',
    serverQuotaLeft: '支援 JPG / PNG / WebP / TIFF / HEIC 及相機 RAW',
    serverQuotaRight: '單張上限 100 MB · 4 MB 分片斷點續傳',
    serverSourcePrefix: '本機照片 ({count} 張)',
    multiFolderError: '請一次選擇同一個資料夾裡的照片。',
    recursiveLabel: '包含子資料夾',
    dropEmptyError: '未偵測到有效檔案或資料夾。',
    dropNotFoundError: '拖入的檔案或資料夾不存在。',
    emptyFileError: '檔案大小為 0，無法上傳',
    chunkProgress: '{done}/{total} 分片',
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
    lightboxNoPreview: '該原片格式將在匯入後由後台解碼產生預覽圖。',
    scanningFolder: '正在掃描資料夾…',
    importingProgress: '正在匯入專案（{count} 張）…',
    uploadingProgress: '正在分片上傳（{done}/{total}）…',
    doneDesktop: '已匯入 {added} 張照片',
    doneDesktopSkipped: '略過 {skipped} 張',
    doneDesktopFailed: '異常 {failed} 個',
    doneServer: '已入庫 {done} 張照片',
    doneServerDup: '秒傳比對 {dup} 張',
    doneServerFailed: '失敗 {failed} 個',
    bottomBar: IMPORT_BOTTOM_BAR_COPY['zh-TW'],
  },
  en: {
    desktopHeroTitle: 'Select or drop original photos to import',
    serverHeroTitle: 'Drop photos here or browse to upload to the library',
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
    failedSummary: 'Failed',
    skippedScanNote: 'Skipped {count} unsupported or unreadable file(s)',
    noPhotosFound: 'No importable photos found in this folder',
    rawHint: 'Camera RAW · decoded on import',
    heicHint: 'HEIC · transcoded on import',
    exifOnImportHint: 'EXIF read on import',
    serverQuotaLeft: 'Supports JPG / PNG / WebP / TIFF / HEIC & Camera RAW',
    serverQuotaRight: 'Max 100 MB per file · 4 MB chunked resume',
    serverSourcePrefix: 'Local photos ({count})',
    multiFolderError: 'Please choose photos from a single folder at a time.',
    recursiveLabel: 'Include subfolders',
    dropEmptyError: 'No valid files or folders detected.',
    dropNotFoundError: 'Dropped file or folder was not found.',
    emptyFileError: 'File is empty and cannot be uploaded',
    chunkProgress: '{done}/{total} chunks',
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
    lightboxNoPreview: 'Original format preview is generated after import.',
    scanningFolder: 'Scanning folder…',
    importingProgress: 'Importing into project ({count} photos)…',
    uploadingProgress: 'Uploading chunks ({done}/{total})…',
    doneDesktop: 'Imported {added} photo(s)',
    doneDesktopSkipped: 'Skipped {skipped} photo(s)',
    doneDesktopFailed: 'Failed {failed} photo(s)',
    doneServer: 'Uploaded {done} photo(s)',
    doneServerDup: 'Instant matched {dup} existing',
    doneServerFailed: '{failed} failed',
    bottomBar: IMPORT_BOTTOM_BAR_COPY.en,
  },
  ja: {
    desktopHeroTitle: 'ライブラリーに取り込む原版写真を選択またはドロップ',
    serverHeroTitle: 'ここへ写真をドロップ、またはファイルを選択してサイトへアップロード',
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
    failedSummary: '失敗',
    skippedScanNote: '未対応または破損したファイル {count} 件をスキップしました',
    noPhotosFound: 'このフォルダーに取り込める写真がありません',
    rawHint: 'カメラ RAW · 取り込み後に自動現像',
    heicHint: 'HEIC 原版 · 取り込み後に自動変換',
    exifOnImportHint: '取り込み時に撮影情報を読み取り',
    serverQuotaLeft: 'JPG / PNG / WebP / TIFF / HEIC・カメラ RAW に対応',
    serverQuotaRight: '1 ファイル最大 100 MB · 4 MB チャンク再開対応',
    serverSourcePrefix: 'ローカル写真 ({count} 枚)',
    multiFolderError: '1 回につき同じフォルダー内の写真を選択してください。',
    recursiveLabel: 'サブフォルダーを含む',
    dropEmptyError: '有効なファイルまたはフォルダーがありません。',
    dropNotFoundError: 'ドロップしたファイルまたはフォルダーが見つかりません。',
    emptyFileError: 'ファイルサイズが 0 のためアップロードできません',
    chunkProgress: '{done}/{total} チャンク',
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
    lightboxNoPreview: 'この原版形式のプレビューは取り込み後にバックグラウンドで生成されます。',
    scanningFolder: 'フォルダーをスキャン中…',
    importingProgress: 'プロジェクトへ取り込み中（{count} 枚）…',
    uploadingProgress: 'チャンクアップロード中（{done}/{total}）…',
    doneDesktop: '{added} 枚の写真を取り込みました',
    doneDesktopSkipped: 'スキップ {skipped} 枚',
    doneDesktopFailed: 'エラー {failed} 件',
    doneServer: '{done} 枚をライブラリーに登録しました',
    doneServerDup: '重複一致 {dup} 枚',
    doneServerFailed: '失敗 {failed} 件',
    bottomBar: IMPORT_BOTTOM_BAR_COPY.ja,
  },
};

function importUiCopy(lang: Locale = uiLanguage()): ImportUiCopy {
  return pickText(IMPORT_UI_COPY, lang);
}

type UploadFailureReason =
  | 'upload-session-limit'
  | 'storage-quota-exceeded'
  | 'insufficient-disk-space'
  | 'sha256-mismatch'
  | 'invalid-image'
  | 'upload-commit-in-progress'
  | 'upload-not-found';

const UPLOAD_FAILURE_MESSAGES: Readonly<
  Record<UploadFailureReason, Readonly<Record<Locale, string>>>
> = {
  'upload-session-limit': {
    'zh-CN': '服务端同时上传任务过多，请稍后重试。',
    'zh-TW': '伺服器同時上傳任務過多，請稍後重試。',
    en: 'Too many active upload sessions on server; retry shortly.',
    ja: 'サーバーの同時アップロード数が上限に達しています。しばらくしてから再試行してください。',
  },
  'storage-quota-exceeded': {
    'zh-CN': '已超出项目存储空间配额。',
    'zh-TW': '已超出專案儲存空間配額。',
    en: 'Project storage quota exceeded.',
    ja: 'プロジェクトのストレージ容量上限を超えています。',
  },
  'insufficient-disk-space': {
    'zh-CN': '服务器磁盘剩余空间不足，已暂停接收新文件。',
    'zh-TW': '伺服器磁碟剩餘空間不足，已暫停接收新檔案。',
    en: 'Insufficient free disk space on server.',
    ja: 'サーバーの空きディスク容量が不足しているため、新規受け入れを一時停止しています。',
  },
  'sha256-mismatch': {
    'zh-CN': '上传文件校验不一致，请重试。',
    'zh-TW': '上傳檔案校驗不一致，請重試。',
    en: 'Uploaded file checksum mismatch; please retry.',
    ja: 'アップロードされたファイルのチェックサムが一致しません。再試行してください。',
  },
  'invalid-image': {
    'zh-CN': '文件未通过图片解码校验，请确认不是损坏文件或改名文件。',
    'zh-TW': '檔案未通過圖片解碼校驗，請確認不是損壞檔案或改名檔案。',
    en: 'File failed image decoding check; verify it is a valid photo.',
    ja: '画像のデコード検証に失敗しました。破損や拡張子変更されたファイルでないか確認してください。',
  },
  'upload-commit-in-progress': {
    'zh-CN': '该文件正在入库收尾中，请稍候。',
    'zh-TW': '該檔案正在入庫收尾中，請稍候。',
    en: 'Upload commit is already in progress.',
    ja: 'このファイルの登録処理が進行中です。少々お待ちください。',
  },
  'upload-not-found': {
    'zh-CN': '上传会话已失效，请点击重试重新上传。',
    'zh-TW': '上傳工作階段已失效，請點擊重試重新上傳。',
    en: 'Upload session expired; retry to re-upload.',
    ja: 'アップロードセッションが期限切れです。再試行からやり直してください。',
  },
};

function uploadFailureMessage(failure: ApiFailure, lang: Locale = uiLanguage()): string {
  const reason = failure.precondition?.reason ?? failure.reason;
  if (reason !== undefined) {
    if (reason === 'file-too-large') {
      return messages.import.uploadSizeLimit;
    }
    if (reason in UPLOAD_FAILURE_MESSAGES) {
      return pickText(UPLOAD_FAILURE_MESSAGES[reason as UploadFailureReason], lang);
    }
  }
  return errorKindLabels[failure.errorKind];
}

export async function uploadSingleFile(options: {
  readonly client: StudioClient;
  readonly file: Blob & { readonly name: string };
  readonly mime: string;
  readonly onStage?: (stage: 'hashing' | 'uploading' | 'committing') => void;
  readonly onChunkProgress?: (uploadedChunks: number, totalChunks: number) => void;
  readonly hashFn?: (file: Blob) => Promise<string | undefined>;
}): Promise<
  | Readonly<{ status: 'done'; assetId: string; totalChunks: number }>
  | Readonly<{ status: 'duplicate'; assetId: string; totalChunks: number }>
  | Readonly<{ status: 'failed'; error: string }>
> {
  const { client, file, mime } = options;
  const initialTotalChunks = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_SIZE));
  options.onStage?.('hashing');
  const sha256 = await (options.hashFn ?? computeFileSha256)(file);

  const initResult = await client.uploadInit({
    fileName: file.name,
    bytes: file.size,
    mime,
    totalChunks: initialTotalChunks,
    chunkSize: UPLOAD_CHUNK_SIZE,
    ...(sha256 === undefined ? {} : { sha256 }),
  });

  if (!initResult.ok) {
    return { status: 'failed', error: uploadFailureMessage(initResult) };
  }

  if (initResult.value.status === 'duplicate') {
    options.onChunkProgress?.(initialTotalChunks, initialTotalChunks);
    return {
      status: 'duplicate',
      assetId: initResult.value.existingAssetId,
      totalChunks: initialTotalChunks,
    };
  }

  const { uploadId, chunkSize, maxConcurrency } = initResult.value;
  const effectiveChunkSize = Math.max(1, Math.min(UPLOAD_CHUNK_SIZE, chunkSize));
  const totalChunks = Math.max(1, Math.ceil(file.size / effectiveChunkSize));
  const workerCount = Math.min(
    totalChunks,
    Math.max(1, Math.min(MAX_UPLOAD_CONCURRENCY, maxConcurrency || MAX_UPLOAD_CONCURRENCY)),
  );

  options.onStage?.('uploading');
  options.onChunkProgress?.(0, totalChunks);

  let nextChunkIndex = 0;
  let completedChunks = 0;
  let chunkFailureError: string | null = null;

  const uploadChunkWithRetry = async (index: number): Promise<boolean> => {
    const start = index * effectiveChunkSize;
    const end = Math.min(file.size, start + effectiveChunkSize);
    const slice = file.slice(start, end);
    let lastError = errorKindLabels.internal;

    for (let attempt = 0; attempt <= MAX_CHUNK_RETRIES; attempt += 1) {
      const res = await client.uploadChunk(uploadId, index, slice);
      if (res.ok) {
        return true;
      }
      lastError = uploadFailureMessage(res);
      if (res.errorKind === 'precondition' && res.precondition?.reason === 'upload-not-found') {
        break;
      }
    }
    chunkFailureError = lastError;
    return false;
  };

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (chunkFailureError === null) {
        const index = nextChunkIndex;
        nextChunkIndex += 1;
        if (index >= totalChunks) {
          return;
        }
        const ok = await uploadChunkWithRetry(index);
        if (!ok) {
          return;
        }
        completedChunks += 1;
        options.onChunkProgress?.(completedChunks, totalChunks);
      }
    }),
  );

  if (chunkFailureError !== null) {
    return { status: 'failed', error: chunkFailureError };
  }

  options.onStage?.('committing');
  // 契约要求：commit 绝不传 createWorks: true（服务端会以 usage 拒绝）。
  const commitResult = await client.uploadCommit(uploadId, {});
  if (!commitResult.ok) {
    return { status: 'failed', error: uploadFailureMessage(commitResult) };
  }

  return {
    status: 'done',
    assetId: commitResult.value.assetId,
    totalChunks,
  };
}

export function ImportPage(props: ImportPageProps): ReactElement {
  const { runtimeMode } = useRuntimeContext();
  if (runtimeMode === 'server') {
    return <ServerUploadPage client={props.client} onImported={props.onImported} />;
  }
  return <DesktopImportPage client={props.client} onImported={props.onImported} />;
}

export type PostImportMode = 'library-only' | 'create-singles' | 'create-series';

export interface PostImportSummary {
  readonly mode: PostImportMode;
  readonly createdSingles: number;
  readonly createdSeriesId: string | null;
  readonly seriesTitle: string;
  readonly memberCount: number;
  readonly failedCount: number;
}

/**
 * 导入完成后由前端顺序调用既有 `createWork`（绝不向后端传 `createWorks: true`）。
 */
export async function runPostImportWorks(
  client: StudioClient,
  importedAssetIds: readonly string[],
  mode: PostImportMode,
  seriesTitle: string,
): Promise<PostImportSummary> {
  const cleanIds = importedAssetIds.filter((id) => id.trim().length > 0);
  const resolvedSeriesTitle = seriesTitle.trim();
  if (mode === 'library-only' || cleanIds.length === 0) {
    return {
      mode,
      createdSingles: 0,
      createdSeriesId: null,
      seriesTitle: resolvedSeriesTitle,
      memberCount: 0,
      failedCount: 0,
    };
  }
  if (mode === 'create-singles') {
    let createdSingles = 0;
    let failedCount = 0;
    for (const assetId of cleanIds) {
      const res = await client.createWork({ kind: 'single', assetId });
      if (res.ok) {
        createdSingles += 1;
      } else {
        failedCount += 1;
      }
    }
    return {
      mode,
      createdSingles,
      createdSeriesId: null,
      seriesTitle: '',
      memberCount: cleanIds.length,
      failedCount,
    };
  }
  const created = await client.createWork({
    kind: 'series',
    members: cleanIds,
    coverAssetId: null,
  });
  if (!created.ok) {
    return {
      mode,
      createdSingles: 0,
      createdSeriesId: null,
      seriesTitle: resolvedSeriesTitle,
      memberCount: cleanIds.length,
      failedCount: 1,
    };
  }
  if (resolvedSeriesTitle.length > 0) {
    await client.saveWork(created.value.id, { title: resolvedSeriesTitle });
  }
  return {
    mode,
    createdSingles: 0,
    createdSeriesId: created.value.id,
    seriesTitle: resolvedSeriesTitle,
    memberCount: cleanIds.length,
    failedCount: 0,
  };
}

type ExtendedImportPathsResult =
  | {
      readonly ok: true;
      readonly directory: string;
      readonly directories?: readonly string[];
      readonly files?: readonly string[];
      readonly hasDirectories?: boolean;
    }
  | {
      readonly ok: false;
      readonly reason:
        'no-project' | 'outside-root' | 'expect-one-directory' | 'empty' | 'not-found';
    };

function dropFailureText(
  reason: 'no-project' | 'outside-root' | 'expect-one-directory' | 'empty' | 'not-found' | 'bridge',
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
    case 'bridge':
      return messages.import.drop.failures.bridge;
  }
}

function parentDirectoryOf(filePath: string): string {
  const trimmed = filePath.replace(/[\\/]+$/u, '');
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return idx > 0 ? trimmed.slice(0, idx) : trimmed;
}

function normalizePathKey(filePath: string): string {
  const normalized = filePath.replace(/\\/gu, '/');
  return /^[A-Za-z]:\//u.test(normalized) ? normalized.toLowerCase() : normalized;
}

async function readAllEntryFiles(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    return new Promise((resolve) => {
      (entry as FileSystemFileEntry).file(
        (file) => resolve([file]),
        () => resolve([]),
      );
    });
  }
  if (!entry.isDirectory) {
    return [];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const collected: File[] = [];
  const readBatch = (): Promise<FileSystemEntry[]> =>
    new Promise((resolve) => {
      reader.readEntries(
        (entries) => resolve(entries),
        () => resolve([]),
      );
    });
  while (true) {
    const entries = await readBatch();
    if (entries.length === 0) {
      break;
    }
    for (const child of entries) {
      const nested = await readAllEntryFiles(child);
      collected.push(...nested);
    }
  }
  return collected;
}

async function extractDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = dataTransfer.items;
  if (items !== undefined && items.length > 0) {
    const entries: FileSystemEntry[] = [];
    for (const item of Array.from(items)) {
      const entryItem = item as DataTransferItem & {
        webkitGetAsEntry?: () => FileSystemEntry | null;
      };
      const entry = entryItem.webkitGetAsEntry?.() ?? null;
      if (entry !== null) {
        entries.push(entry);
      }
    }
    if (entries.length > 0) {
      const nested = await Promise.all(entries.map((entry) => readAllEntryFiles(entry)));
      const flat = nested.flat();
      if (flat.length > 0) {
        return flat;
      }
    }
  }
  return Array.from(dataTransfer.files);
}

function ServerUploadPage(props: ImportPageProps): ReactElement {
  const lang = useUiLanguage();
  const { locked: readOnly } = useReadOnlyLock(props.client);
  const [queue, setQueue] = useState<readonly UploadQueueItemState[]>([]);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [dimensionsById, setDimensionsById] = useState<
    Readonly<Record<string, Readonly<{ width: number; height: number }>>>
  >({});
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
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

  useEffect(() => {
    aliveRef.current = true;
    const urls = objectUrlsRef.current;
    return () => {
      aliveRef.current = false;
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
    (files: FileList | readonly File[], labelOverride?: string): void => {
      const incoming = Array.from(files);
      if (incoming.length === 0) {
        return;
      }
      const newlyQueuedIds: string[] = [];
      const items: UploadQueueItemState[] = incoming.map((file) => {
        fileCounterRef.current += 1;
        const id = `upload-item-${String(fileCounterRef.current)}`;
        const validation = validateUploadFile(file);
        let previewUrl: string | null = null;
        if (
          validation.ok &&
          BROWSER_PREVIEWABLE_MIMES.has(validation.mime) &&
          typeof URL !== 'undefined' &&
          typeof URL.createObjectURL === 'function'
        ) {
          previewUrl = URL.createObjectURL(file);
          objectUrlsRef.current.add(previewUrl);
          if (typeof Image !== 'undefined') {
            const urlSnapshot = previewUrl;
            const probe = new Image();
            probe.onload = () => {
              if (!aliveRef.current || !objectUrlsRef.current.has(urlSnapshot)) {
                return;
              }
              if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
                setDimensionsById((prev) => ({
                  ...prev,
                  [id]: { width: probe.naturalWidth, height: probe.naturalHeight },
                }));
              }
            };
            probe.src = urlSnapshot;
          }
        }
        if (!validation.ok) {
          const copy = importUiCopy(lang);
          const error =
            validation.reason === 'format'
              ? messages.import.uploadSupportedFormats
              : validation.reason === 'size-limit'
                ? messages.import.uploadSizeLimit
                : copy.emptyFileError;
          return {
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
          };
        }
        newlyQueuedIds.push(id);
        return {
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
        };
      });
      setQueue((current) => {
        const next = [...current, ...items];
        if (labelOverride !== undefined) {
          setSourceLabel(labelOverride);
        } else if (current.length === 0) {
          const firstRel = (incoming[0] as (File & { webkitRelativePath?: string }) | undefined)
            ?.webkitRelativePath;
          const folder =
            firstRel !== undefined && firstRel.includes('/') ? firstRel.split('/')[0] : undefined;
          if (folder !== undefined && folder.length > 0) {
            setSourceLabel(folder);
          } else {
            setSourceLabel(null);
          }
        }
        return next;
      });
      if (newlyQueuedIds.length > 0) {
        setSelectedIds((current) => [...current, ...newlyQueuedIds]);
      }
      setPostSummary(null);
    },
    [lang],
  );

  const updateItem = useCallback((id: string, patch: Partial<UploadQueueItemState>): void => {
    setQueue((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    );
  }, []);

  const runQueue = useCallback(
    async (itemsToRun: readonly UploadQueueItemState[]): Promise<void> => {
      if (readOnly || itemsToRun.length === 0) {
        return;
      }
      setUploading(true);
      setPostSummary(null);
      let importedAny = false;
      const importedAssetIds: string[] = [];
      try {
        for (const item of itemsToRun) {
          const outcome = await uploadSingleFile({
            client: props.client,
            file: item.file,
            mime: item.mime,
            onStage: (stage) => {
              updateItem(item.id, { status: stage });
            },
            onChunkProgress: (uploadedChunks, totalChunks) => {
              updateItem(item.id, { uploadedChunks, totalChunks });
            },
          });
          if (outcome.status === 'done') {
            importedAny = true;
            importedAssetIds.push(outcome.assetId);
            setSelectedIds((current) => current.filter((id) => id !== item.id));
            updateItem(item.id, {
              status: 'done',
              uploadedChunks: outcome.totalChunks,
              totalChunks: outcome.totalChunks,
              assetId: outcome.assetId,
            });
          } else if (outcome.status === 'duplicate') {
            setSelectedIds((current) => current.filter((id) => id !== item.id));
            updateItem(item.id, {
              status: 'duplicate',
              uploadedChunks: outcome.totalChunks,
              totalChunks: outcome.totalChunks,
              assetId: outcome.assetId,
            });
          } else {
            setSelectedIds((current) => current.filter((id) => id !== item.id));
            updateItem(item.id, {
              status: 'failed',
              error: outcome.error,
              retryable: true,
            });
          }
        }
        const chosenMode = postModeRef.current;
        if (importedAssetIds.length > 0 && chosenMode !== 'library-only') {
          setCreatingWorks(true);
          try {
            const summary = await runPostImportWorks(
              props.client,
              importedAssetIds,
              chosenMode,
              postSeriesTitleRef.current,
            );
            setPostSummary(summary);
          } finally {
            setCreatingWorks(false);
          }
        }
      } finally {
        setUploading(false);
        if (importedAny) {
          props.onImported();
        }
      }
    },
    [props, readOnly, updateItem],
  );

  const startUpload = useCallback((): void => {
    if (uploading) {
      return;
    }
    const selectedSet = new Set(selectedIdsRef.current);
    const pending = queueRef.current.filter(
      (item) => item.status === 'queued' && selectedSet.has(item.id),
    );
    void runQueue(pending);
  }, [runQueue, uploading]);

  const retryFailed = useCallback((): void => {
    if (uploading) {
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
      if (next.length === 0) {
        setSourceLabel(null);
      }
      return next;
    });
  }, []);

  const removeItem = useCallback((id: string): void => {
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
      const next = current.filter((entry) => entry.id !== id);
      if (next.length === 0) {
        setSourceLabel(null);
      }
      return next;
    });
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
    if (uploading) {
      return;
    }
    for (const url of objectUrlsRef.current) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
    objectUrlsRef.current.clear();
    setQueue([]);
    setSelectedIds([]);
    setDimensionsById({});
    setSourceLabel(null);
    setPostSummary(null);
  }, [uploading]);

  return (
    <ServerUploadView
      creatingWorks={creatingWorks}
      dimensionsById={dimensionsById}
      dragging={dragging}
      onAddFiles={addFiles}
      onClearDone={clearDone}
      onDragOverChange={setDragging}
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
      sourceLabel={sourceLabel}
      uploading={uploading}
    />
  );
}

export interface ServerUploadViewProps {
  readonly queue: readonly UploadQueueItemState[];
  readonly dragging: boolean;
  readonly uploading: boolean;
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
  readonly dimensionsById?: Readonly<Record<string, Readonly<{ width: number; height: number }>>>;
  readonly onDragOverChange: (dragging: boolean) => void;
  readonly onAddFiles: (files: FileList | readonly File[]) => void;
  readonly onStartUpload: () => void;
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
  const [filter, setFilter] = useState<ImportFilter>('all');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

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
            dimLabel: dim !== undefined ? `${dim.width}×${dim.height}` : formatBytes(item.bytes),
            formatLabel: formatBadgeLabel(item.mime, item.fileName),
            previewUrl: BROWSER_PREVIEWABLE_MIMES.has(item.mime) ? item.previewUrl : null,
          };
        }),
    [props.dimensionsById, visibleItems],
  );

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    props.onDragOverChange(false);
    if (readOnly || props.uploading) {
      return;
    }
    void extractDroppedFiles(event.dataTransfer).then((files) => {
      if (files.length > 0) {
        props.onAddFiles(files);
      }
    });
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (event.target.files !== null && event.target.files.length > 0) {
      props.onAddFiles(event.target.files);
      event.target.value = '';
    }
  };

  const isRunning = props.uploading || props.creatingWorks === true;
  const bottomPhase: 'pick' | 'running' | 'done' = isRunning
    ? 'running'
    : completedCount > 0 && queuedItems.length === 0 && !props.uploading
      ? 'done'
      : 'pick';

  const activeItems = props.queue.filter(
    (item) =>
      item.status === 'hashing' || item.status === 'uploading' || item.status === 'committing',
  );
  const finishedOrActive = doneCount + duplicateCount + failedCount;
  const totalInRun = finishedOrActive + activeItems.length + selectedQueuedItems.length;
  const uploadProgressPct = (() => {
    if (props.creatingWorks === true) {
      return 92;
    }
    if (props.queue.length === 0) {
      return 0;
    }
    let chunkUnits = 0;
    let totalUnits = 0;
    for (const item of props.queue) {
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
      return 12;
    }
    return Math.max(6, Math.min(98, Math.round((chunkUnits / totalUnits) * 100)));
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
              <IconFolder size={13} />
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
                <IconPlus size={13} />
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
                  <IconReset />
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
          if (readOnly || isRunning) {
            return;
          }
          event.preventDefault();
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
          onChange={handleFileChange}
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
          onChange={handleFileChange}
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
                <IconDropEmblem />
              </div>
              <h2 className="imp-drop-heading">{ui.serverHeroTitle}</h2>
              <p className="imp-drop-sub">{text.uploadDropHint}</p>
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
                  <IconPhoto />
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
                  <IconFolder size={14} />
                  <span>{ui.pickFolderBtn}</span>
                </button>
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
                <span className="imp-bar-stats">
                  <span>
                    {ui.statTotal} {props.queue.length}
                  </span>
                  <span>·</span>
                  <span>
                    {ui.statSelected} {selectedQueuedItems.length}
                  </span>
                  <span>·</span>
                  <span>
                    {ui.statUnimported} {unimportedItems.length}
                  </span>
                  <span>·</span>
                  <span>
                    {ui.statImported} {importedItems.length}
                  </span>
                </span>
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
                    <span>{ui.reselectBtn}</span>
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
                      dim !== undefined ? `${dim.width}×${dim.height}` : formatBytes(item.bytes);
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
                              <IconWarn />
                              <span>{item.error ?? ui.tagFailed}</span>
                            </div>
                          ) : item.previewUrl !== null &&
                            BROWSER_PREVIEWABLE_MIMES.has(item.mime) ? (
                            <img alt="" src={item.previewUrl} />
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
                                {isChecked ? '✓' : ''}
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
                              <IconEye />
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
                          <span className="imp-exif-chip">{formatLabel}</span>
                          <span className="imp-exif-chip">{formatBytes(item.bytes)}</span>
                          {item.status === 'duplicate' ? (
                            <span className="imp-exif-chip is-empty">{text.uploadDuplicate}</span>
                          ) : item.error !== undefined ? (
                            <span className="imp-exif-chip is-error" role="alert">
                              {item.error}
                            </span>
                          ) : isActive || item.status === 'done' ? (
                            <span className="imp-exif-chip">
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
  const client = props.client;
  const safetyClient = useMemo(() => createSafetyClient(), []);
  const { locked: readOnly } = useReadOnlyLock(client);
  const [directory, setDirectory] = useState('');
  const [scannedDirs, setScannedDirs] = useState<readonly string[]>([]);
  const [recursive, setRecursive] = useState(false);
  const [scan, setScan] = useState<ScanState>({ phase: 'idle' });
  const [apply, setApply] = useState<ApplyState>({ phase: 'idle' });
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [postMode, setPostMode] = useState<PostImportMode>('library-only');
  const [postSeriesTitle, setPostSeriesTitle] = useState('');
  const [creatingWorks, setCreatingWorks] = useState(false);
  const [postSummary, setPostSummary] = useState<PostImportSummary | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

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
        useRecursive || append
          ? safetyClient.scanImport({
              directory: target,
              ...(useRecursive ? { recursive: true } : {}),
              ...(append ? { append: true } : {}),
            })
          : client.importScan({ directory: target });

      const pruneNestedDirs = (rawList: readonly string[]): string[] => {
        if (!useRecursive) {
          return [...rawList];
        }
        const sorted = [...rawList].sort((a, b) => a.length - b.length);
        const roots: string[] = [];
        for (const item of sorted) {
          const norm = normalizePathKey(item).replace(/[\\/]+$/u, '');
          const isChild = roots.some((parent) => {
            const pNorm = normalizePathKey(parent).replace(/[\\/]+$/u, '');
            return norm.startsWith(`${pNorm}/`) || norm.startsWith(`${pNorm}\\`);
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
    [client, safetyClient],
  );

  const runScanDirectories = useCallback(
    (
      dirs: readonly string[],
      options?: {
        readonly restrictToPaths?: readonly string[];
        readonly explicitDirectories?: readonly string[];
        readonly recursiveOverride?: boolean;
      },
    ) => {
      const cleanDirs = dirs.map((d) => d.trim()).filter((d) => d.length > 0);
      if (cleanDirs.length === 0) {
        return;
      }
      const useRecursive = options?.recursiveOverride ?? recursive;
      setDropError(null);
      setScannedDirs(cleanDirs);
      setScan({ phase: 'scanning', directory: cleanDirs[0]! });
      setApply({ phase: 'idle' });
      setPostSummary(null);
      setSelected([]);
      void scanMultipleDirectories(cleanDirs, useRecursive).then((result) => {
        if (!result.ok) {
          setScan({ phase: 'failed', errorKind: result.errorKind });
          return;
        }
        const restrictToPaths = options?.restrictToPaths;
        const explicitDirs = options?.explicitDirectories;
        let visiblePayload = result.value;
        if (
          explicitDirs !== undefined &&
          explicitDirs.length > 0 &&
          restrictToPaths !== undefined &&
          restrictToPaths.length > 0
        ) {
          const wantedLoose = new Set(restrictToPaths.map(normalizePathKey));
          const explicitNorms = explicitDirs.map((d) =>
            normalizePathKey(d).replace(/[\\/]+$/u, ''),
          );
          const filteredCandidates = result.value.candidates.filter((candidate) => {
            const cKey = normalizePathKey(candidate.path);
            if (wantedLoose.has(cKey)) {
              return true;
            }
            return explicitNorms.some(
              (eNorm) => cKey.startsWith(`${eNorm}/`) || cKey.startsWith(`${eNorm}\\`),
            );
          });
          visiblePayload = {
            ...result.value,
            candidates: filteredCandidates,
            total: Math.max(filteredCandidates.length, 0),
          };
          setScan({ phase: 'ready', payload: visiblePayload });
          setSelected(defaultSelection(filteredCandidates));
          return;
        }
        setScan({ phase: 'ready', payload: visiblePayload });
        if (restrictToPaths !== undefined && restrictToPaths.length > 0) {
          const wanted = new Set(restrictToPaths.map(normalizePathKey));
          setSelected(
            visiblePayload.candidates
              .filter(
                (candidate) =>
                  candidate.duplicateOf === null && wanted.has(normalizePathKey(candidate.path)),
              )
              .map((candidate) => candidate.path),
          );
        } else {
          setSelected(defaultSelection(visiblePayload.candidates));
        }
      });
    },
    [recursive, scanMultipleDirectories],
  );

  const runScanDirectory = useCallback(
    (dir: string, restrictToPaths?: readonly string[]) => {
      runScanDirectories([dir], restrictToPaths === undefined ? undefined : { restrictToPaths });
    },
    [runScanDirectories],
  );

  const handleRecursiveChange = useCallback(
    (next: boolean) => {
      setRecursive(next);
      const activeDirs =
        scannedDirs.length > 0
          ? scannedDirs
          : directory.trim().length > 0
            ? [directory.trim()]
            : [];
      if (activeDirs.length > 0 && scan.phase === 'ready') {
        runScanDirectories(activeDirs, { recursiveOverride: next });
      }
    },
    [directory, runScanDirectories, scan.phase, scannedDirs],
  );

  const runScan = useCallback(() => {
    runScanDirectory(directory);
  }, [directory, runScanDirectory]);

  const pickDirectory = useCallback(() => {
    if (typeof window === 'undefined' || window.psbDesktop === undefined) {
      return;
    }
    setPicking(true);
    setDropError(null);
    void window.psbDesktop
      .pickDirectory()
      .then((picked) => {
        setPicking(false);
        if (picked === null) {
          return;
        }
        setDirectory(picked);
        runScanDirectory(picked);
      })
      .catch(() => {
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
        dirKeys.set(normalizePathKey(dir), dir);
      }
      const dirList = [...dirKeys.values()].filter((d) => d.length > 0);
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
        const explicitNorms = explicitDirs.map((d) => normalizePathKey(d).replace(/[\\/]+$/u, ''));
        const dirsWithLoose = new Set(
          looseFiles.map((f) => {
            const sep = Math.max(f.lastIndexOf('/'), f.lastIndexOf('\\'));
            return sep > 0 ? f.slice(0, sep) : resolved.directory;
          }),
        );
        const looseDirs = [...dirsWithLoose].filter((ld) => {
          const lNorm = normalizePathKey(ld).replace(/[\\/]+$/u, '');
          return !explicitNorms.some(
            (eNorm) =>
              lNorm === eNorm || lNorm.startsWith(`${eNorm}/`) || lNorm.startsWith(`${eNorm}\\`),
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
    setDirectory('');
    setScannedDirs([]);
    setScan({ phase: 'idle' });
    setApply({ phase: 'idle' });
    setSelected([]);
    setPostSummary(null);
    setDropError(null);
  }, []);

  const runApply = useCallback(() => {
    if (readOnly || scan.phase !== 'ready' || selected.length === 0) {
      return;
    }
    const requested = selected.length;
    const paths = [...selected];
    setApply({ phase: 'applying', requested, paths });
    setPostSummary(null);
    const scannedDirectory = scan.payload.directory;
    const activePostMode = postMode;
    const activeSeriesTitle = postSeriesTitle;
    void client
      .importApply({ directory: scannedDirectory, files: paths, createWorks: false })
      .then(async (result) => {
        if (!result.ok) {
          setApply({ phase: 'failed', errorKind: result.errorKind, requested, paths });
          return;
        }
        setApply({ phase: 'done', payload: result.value, requested, paths });
        const importedIds = result.value.imported.map((item) => item.assetId);
        if (importedIds.length > 0 && activePostMode !== 'library-only') {
          setCreatingWorks(true);
          try {
            const summary = await runPostImportWorks(
              client,
              importedIds,
              activePostMode,
              activeSeriesTitle,
            );
            setPostSummary(summary);
          } finally {
            setCreatingWorks(false);
          }
        }
        props.onImported();
        const rescanTargets = scannedDirs.length > 0 ? scannedDirs : [scannedDirectory];
        void scanMultipleDirectories(rescanTargets, recursive).then((next) => {
          if (next.ok) {
            setScan({ phase: 'ready', payload: next.value });
            setSelected([]);
          }
        });
      });
  }, [
    client,
    postMode,
    postSeriesTitle,
    props,
    readOnly,
    recursive,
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
      creatingWorks={creatingWorks}
      directory={directory}
      dropError={dropError}
      onApply={runApply}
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
  readonly onApply: () => void;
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

  const appliedPathSet = useMemo(() => new Set(props.appliedPaths), [props.appliedPaths]);

  const isJustImported = (candidate: ImportCandidateView): boolean =>
    props.applyResult !== null &&
    appliedPathSet.has(candidate.path) &&
    !skippedResultMap.has(candidate.path);

  const isImportedCandidate = (candidate: ImportCandidateView): boolean =>
    isJustImported(candidate) || candidate.duplicateOf !== null;

  const unimportedCandidates = candidates.filter((candidate) => !isImportedCandidate(candidate));
  const importedCandidates = candidates.filter(isImportedCandidate);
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
          candidate.width > 0 && candidate.height > 0
            ? `${candidate.width}×${candidate.height}`
            : formatBytes(candidate.bytes),
        formatLabel: formatBadgeLabel(candidate.mime, candidate.fileName),
        thumbSha256: candidate.sha256,
      })),
    [visibleCandidates],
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
      props.onDropError?.(dropFailureText('bridge'));
      return;
    }
    void (bridge.importPaths(paths) as Promise<ExtendedImportPathsResult>).then((result) => {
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
              <IconFolder size={13} />
              <span>{topMetaLabel}</span>
            </span>
          )}
        </div>
        <div className="tb-cluster" id="imp-top-actions">
          {props.onRecursiveChange !== undefined ? (
            <label className="psb-imp-recursive-toggle" data-psb="import-recursive-toggle">
              <input
                checked={props.recursive === true}
                disabled={readOnly || props.scanning || isRunning}
                onChange={(event) => props.onRecursiveChange?.(event.target.checked)}
                type="checkbox"
              />
              <span>{ui.recursiveLabel}</span>
            </label>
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
              <IconReset />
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
          if (readOnly || props.scanning || isRunning) {
            return;
          }
          event.preventDefault();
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
                <IconDropEmblem />
              </div>
              <h2 className="imp-drop-heading">{ui.desktopHeroTitle}</h2>
              <p className="imp-drop-sub">
                {props.scanning ? ui.scanningFolder : messages.import.drop.hint}
              </p>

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
                    <IconPhoto />
                    <span>{ui.pickPhotosBtn}</span>
                  </button>
                  <button
                    className="btn btn-with-icon imp-hero-btn"
                    data-psb="import-pick-directory"
                    disabled={readOnly || props.scanning || props.picking === true}
                    onClick={props.onPickDirectory}
                    type="button"
                  >
                    <IconFolder size={14} />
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
                    <IconFolder size={14} />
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
                <span className="imp-bar-stats">
                  <span>
                    {ui.statTotal} {candidates.length}
                  </span>
                  <span>·</span>
                  <span>
                    {ui.statSelected} {props.selected.length}
                  </span>
                  <span>·</span>
                  <span>
                    {ui.statUnimported} {unimportedCandidates.length}
                  </span>
                  <span>·</span>
                  <span>
                    {ui.statImported} {importedCandidates.length}
                  </span>
                </span>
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
                {props.onReset === undefined ? null : (
                  <button
                    className="btn btn-sm btn-with-icon"
                    disabled={props.scanning || isRunning}
                    onClick={() => {
                      setFilter('all');
                      props.onReset?.();
                    }}
                    type="button"
                  >
                    <span>{ui.reselectBtn}</span>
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
              progressPercent={props.creatingWorks === true ? 88 : 56}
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
                    {candidates.length - freshCandidates.length > 0 ? (
                      <>
                        <span>·</span>
                        <span>
                          {ui.dupSummary}{' '}
                          <span className="num">{candidates.length - freshCandidates.length}</span>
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
  const thumbnailUrl = useSafeImportThumbUrl(candidate.sha256);
  const [imgFailed, setImgFailed] = useState(false);
  const formatLabel = formatBadgeLabel(candidate.mime, candidate.fileName);
  const dimLabel =
    candidate.width > 0 && candidate.height > 0
      ? `${candidate.width}×${candidate.height}`
      : formatBytes(candidate.bytes);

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
    >
      <div className="imp-photo-stage">
        {skippedReason !== undefined ? (
          <div className="imp-card-corrupt">
            <IconWarn />
            <span>{messages.import.skipReasons[skippedReason]}</span>
          </div>
        ) : thumbnailUrl !== null && !imgFailed ? (
          <img
            alt={candidate.fileName}
            data-psb="import-queue-thumb"
            onError={() => {
              setImgFailed(true);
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
            {checked ? '✓' : ''}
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
            <IconEye />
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
        <span className="imp-exif-chip">{formatLabel}</span>
        <span className="imp-exif-chip">{formatBytes(candidate.bytes)}</span>
        {isDup ? (
          <span className="imp-exif-chip is-empty">{messages.import.duplicateMark}</span>
        ) : candidate.mime === 'image/heic' ? (
          <span className="imp-exif-chip is-empty">{ui.heicHint}</span>
        ) : RAW_MIMES.has(candidate.mime) ? (
          <span className="imp-exif-chip is-empty">{ui.rawHint}</span>
        ) : (
          <span className="imp-exif-chip is-empty">{ui.exifOnImportHint}</span>
        )}
      </div>
    </div>
  );
}

/** 新图默认全选，重复项默认不选（按来源路径返回勾选集合）。 */
export function defaultSelection(candidates: readonly ImportCandidateView[]): readonly string[] {
  return candidates
    .filter((candidate) => candidate.duplicateOf === null)
    .map((candidate) => candidate.path);
}

/** 字节数 → `512 B` / `2.0 KB` / `2.3 MB`（一档一位小数）。 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${String(bytes)} B`;
  }
  const units = ['KB', 'MB', 'GB'] as const;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit] ?? 'GB'}`;
}

function IconDropEmblem(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.6}
      viewBox="0 0 16 16"
      width="20"
    >
      <path d="M8 2.5v7.5m0 0-3-3m3 3 3-3M2.5 11.5v1.5A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5v-1.5" />
    </svg>
  );
}

function IconPhoto(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.5}
      viewBox="0 0 16 16"
      width="14"
    >
      <rect height="11" rx="1.5" width="12" x="2" y="2.5" />
      <circle cx="5.5" cy="6.2" r="1" />
      <path d="m2.5 11.5 3.3-3.2 2.4 2.2 2.1-1.9 3.2 2.9" />
    </svg>
  );
}

function IconEye(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.5}
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8Z" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  );
}

function IconWarn(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="24"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.5}
      viewBox="0 0 16 16"
      width="24"
    >
      <path d="M8 2.2 14 13H2L8 2.2Z" />
      <path d="M8 6.4v3.4M8 11.6h.01" />
    </svg>
  );
}

function IconReset(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="13"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.5}
      viewBox="0 0 16 16"
      width="13"
    >
      <path d="M4 5.5H12.5M9.5 3l3 2.5-3 2.5M12 10.5H3.5M6.5 8l-3 2.5 3 2.5" />
    </svg>
  );
}
