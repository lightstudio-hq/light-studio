import {
  errorKindLabels,
  messages,
  pickText,
  uiLanguage,
  type Locale,
} from '../../app/messages.js';
import { computeFileSha256 } from '../../data/client.js';
import type { StudioClient } from '../../data/client.js';
import type { ApiFailure, ImportCandidateView } from '../../data/types.js';

export const UPLOAD_CHUNK_SIZE = 4_194_304; // 4 MiB
export const MAX_UPLOAD_FILE_BYTES = 104_857_600; // 100 MiB
export const MAX_UPLOAD_CONCURRENCY = 3;
export const MAX_CHUNK_RETRIES = 2;

export const EXT_TO_MIME: Readonly<Record<string, string>> = {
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

export const BROWSER_PREVIEWABLE_MIMES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const RAW_MIMES: ReadonlySet<string> = new Set([
  'image/x-adobe-dng',
  'image/x-canon-cr2',
  'image/x-canon-cr3',
  'image/x-nikon-nef',
  'image/x-sony-arw',
  'image/x-fuji-raf',
  'image/x-olympus-orf',
  'image/x-panasonic-rw2',
]);

export const UPLOAD_THUMB_FORMAT_LABELS: Readonly<Record<string, string>> = {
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

export function formatBadgeLabel(mime: string, fileName: string): string {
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
