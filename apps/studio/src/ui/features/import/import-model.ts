import { formatBytes as formatUiBytes } from '@psb/ui-kit';

import {
  errorKindLabels,
  messages,
  pickText,
  uiLanguage,
  type Locale,
} from '../../app/messages.js';
import { computeFileSha256 } from '../../data/client.js';
import type { StudioClient } from '../../data/client.js';
import type { ApiFailure, ImportCandidateView, ImportScanPayload } from '../../data/types.js';
import { explainStudioFailure } from '../library/use-readonly-lock.js';

export const UPLOAD_CHUNK_SIZE = 4_194_304; // 4 MiB
export const MAX_UPLOAD_FILE_BYTES = 104_857_600; // 100 MiB
export const MAX_UPLOAD_CONCURRENCY = 3;
export const MAX_CHUNK_RETRIES = 2;
export const MAX_UPLOAD_FILENAME_LENGTH = 255;
export const DEFAULT_CHUNK_RETRY_DELAYS_MS: readonly number[] = [250, 750];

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
  | Readonly<{ ok: false; reason: 'format' | 'size-limit' | 'empty' | 'invalid-name' }>;

export function validateUploadFile(
  file: Pick<File, 'name' | 'size' | 'type'>,
): UploadValidationResult {
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  const mime = EXT_TO_MIME[ext];
  if (mime === undefined) {
    return { ok: false, reason: 'format' };
  }
  if (file.name.includes(':') || file.name.length > MAX_UPLOAD_FILENAME_LENGTH) {
    return { ok: false, reason: 'invalid-name' };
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
  | 'upload-not-found'
  | 'payload-too-large'
  | 'invalid-state'
  | 'csrf-origin'
  | 'csrf-sec-fetch-site'
  | 'origin'
  | 'locked'
  | 'unauthorized'
  | 'forbidden'
  | 'session'
  | 'rate-limited'
  | 'desktop-only';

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
  'payload-too-large': {
    'zh-CN': '单个上传分片超过了服务器或反向代理的大小上限，请调大代理请求体限制后重试。',
    'zh-TW': '單一上傳分片超過伺服器或反向代理的大小上限，請調大代理請求體限制後重試。',
    en: 'Upload chunk exceeded the server or reverse-proxy body size limit.',
    ja: 'アップロードチャンクがサーバーまたはリバースプロキシのサイズ上限を超えました。',
  },
  'invalid-state': {
    'zh-CN': '站点当前处于未就绪或工作区改动未落盘状态，请先核对站点状态或刷新后再上传。',
    'zh-TW': '網站目前處於未就緒或工作區改動未落盤狀態，請先核對網站狀態或重新整理後再上傳。',
    en: 'The site workspace is not in a clean state for import; check site status and retry.',
    ja: 'サイトの状態が取り込み可能な状態ではありません。状態を確認して再読み込みしてください。',
  },
  'csrf-origin': {
    'zh-CN': '请求来源校验未通过，请刷新当前页面并在同一站点地址下重试。',
    'zh-TW': '請求來源校驗未通過，請重新整理目前頁面並在同一網站位址下重試。',
    en: 'Request origin check failed; refresh the page and retry from the same origin.',
    ja: 'リクエスト送信元の検証に失敗しました。ページを再読み込みして再試行してください。',
  },
  'csrf-sec-fetch-site': {
    'zh-CN': '跨站请求校验未通过，请直接在站点页面内刷新后重试。',
    'zh-TW': '跨站請求校驗未通過，請直接在網站頁面內重新整理後重試。',
    en: 'Cross-site request check failed; reload this page and try again.',
    ja: 'クロスサイト検証に失敗しました。このページを再読み込みして再試行してください。',
  },
  origin: {
    'zh-CN': '请求来源不被允许，请确认当前访问地址配置正确后重试。',
    'zh-TW': '請求來源不被允許，請確認目前存取位址設定正確後重試。',
    en: 'Request origin is not allowed; verify the access URL and retry.',
    ja: 'リクエスト送信元が許可されていません。アクセス先 URL を確認して再試行してください。',
  },
  locked: {
    'zh-CN': '当前有另一处正在读写站点，已暂时锁定，请稍后再试。',
    'zh-TW': '目前有另一處正在讀寫網站，已暫時鎖定，請稍後再試。',
    en: 'The site is currently locked by another write operation; retry shortly.',
    ja: '別の書き込み処理が進行中のため一時的にロックされています。しばらくしてから再試行してください。',
  },
  unauthorized: {
    'zh-CN': '登录状态已失效，请重新登录后再上传。',
    'zh-TW': '登入狀態已失效，請重新登入後再上傳。',
    en: 'Session expired or unauthorized; sign in again before uploading.',
    ja: 'ログイン状態が期限切れです。再ログインしてからアップロードしてください。',
  },
  session: {
    'zh-CN': '登录会话已过期，请重新登录后再试。',
    'zh-TW': '登入工作階段已過期，請重新登入後再試。',
    en: 'Login session expired; please sign in again.',
    ja: 'ログインセッションの有効期限が切れました。再度ログインしてください。',
  },
  forbidden: {
    'zh-CN': '当前请求被拒绝（权限或来源校验未通过），请刷新后重试。',
    'zh-TW': '目前請求被拒絕（權限或來源校驗未通過），請重新整理後重試。',
    en: 'Request was denied by server policy; refresh and try again.',
    ja: 'サーバーポリシーによりリクエストが拒否されました。再読み込みして再試行してください。',
  },
  'rate-limited': {
    'zh-CN': '请求过于频繁，请稍等片刻再重试。',
    'zh-TW': '請求過於頻繁，請稍等片刻再重試。',
    en: 'Too many requests; please wait a moment and retry.',
    ja: 'リクエストが多すぎます。少し待ってから再試行してください。',
  },
  'desktop-only': {
    'zh-CN': '该操作仅在桌面应用中可用。',
    'zh-TW': '該操作僅在桌面應用中可用。',
    en: 'This action is only available in the desktop app.',
    ja: 'この操作はデスクトップアプリでのみ利用できます。',
  },
};

const NON_RETRYABLE_UPLOAD_REASONS = new Set<string>([
  'aborted',
  'upload-not-found',
  'payload-too-large',
  'file-too-large',
  'storage-quota-exceeded',
  'insufficient-disk-space',
  'invalid-image',
  'invalid-state',
  'csrf-origin',
  'csrf-sec-fetch-site',
  'origin',
  'locked',
  'unauthorized',
  'forbidden',
  'session',
  'desktop-only',
  'token',
]);

export function isNonRetryableUploadFailure(failure: ApiFailure): boolean {
  const reason = failure.precondition?.reason ?? failure.reason;
  if (reason !== undefined && NON_RETRYABLE_UPLOAD_REASONS.has(reason)) {
    return true;
  }
  if (
    failure.errorKind === 'usage' ||
    failure.errorKind === 'precondition' ||
    failure.errorKind === 'locked' ||
    failure.errorKind === 'readonly' ||
    failure.errorKind === 'schema' ||
    failure.errorKind === 'version'
  ) {
    return reason !== 'rate-limited';
  }
  return false;
}

export function uploadFailureMessage(failure: ApiFailure, lang: Locale = uiLanguage()): string {
  const reason = failure.precondition?.reason ?? failure.reason;
  if (reason !== undefined) {
    if (reason === 'file-too-large') {
      return messages.import.uploadSizeLimit;
    }
    if (reason in UPLOAD_FAILURE_MESSAGES) {
      return pickText(UPLOAD_FAILURE_MESSAGES[reason as UploadFailureReason], lang);
    }
  }
  if (failure.errorKind === 'locked' || failure.errorKind === 'readonly') {
    return pickText(UPLOAD_FAILURE_MESSAGES.locked, lang);
  }
  return explainStudioFailure(failure) || errorKindLabels[failure.errorKind];
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) {
    return Promise.resolve(signal?.aborted !== true);
  }
  return new Promise<boolean>((resolveSleep) => {
    if (signal?.aborted === true) {
      resolveSleep(false);
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      resolveSleep(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolveSleep(signal?.aborted !== true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function uploadSingleFile(options: {
  readonly client: StudioClient;
  readonly file: Blob & { readonly name: string };
  readonly mime: string;
  readonly signal?: AbortSignal;
  readonly retryDelaysMs?: readonly number[];
  readonly onStage?: (stage: 'hashing' | 'uploading' | 'committing') => void;
  readonly onChunkProgress?: (uploadedChunks: number, totalChunks: number) => void;
  readonly hashFn?: (file: Blob) => Promise<string | undefined>;
}): Promise<
  | Readonly<{ status: 'done'; assetId: string; totalChunks: number }>
  | Readonly<{ status: 'duplicate'; assetId: string; totalChunks: number }>
  | Readonly<{ status: 'cancelled' }>
  | Readonly<{ status: 'failed'; error: string }>
> {
  const { client, file, mime, signal } = options;
  const retryDelays = options.retryDelaysMs ?? DEFAULT_CHUNK_RETRY_DELAYS_MS;
  const isAborted = (): boolean => signal?.aborted === true;

  if (isAborted()) {
    return { status: 'cancelled' };
  }

  const initialTotalChunks = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_SIZE));
  options.onStage?.('hashing');
  const sha256 =
    options.hashFn !== undefined
      ? await options.hashFn(file)
      : await computeFileSha256(file, signal === undefined ? undefined : { signal });

  if (isAborted()) {
    return { status: 'cancelled' };
  }

  const initResult = await client.uploadInit(
    {
      fileName: file.name,
      bytes: file.size,
      mime,
      totalChunks: initialTotalChunks,
      chunkSize: UPLOAD_CHUNK_SIZE,
      ...(sha256 === undefined ? {} : { sha256 }),
    },
    signal === undefined ? undefined : { signal },
  );

  if (isAborted()) {
    if (initResult.ok && initResult.value.status !== 'duplicate') {
      void client.cancelUpload?.(initResult.value.uploadId).catch(() => undefined);
    }
    return { status: 'cancelled' };
  }

  if (!initResult.ok) {
    if (initResult.reason === 'aborted') {
      return { status: 'cancelled' };
    }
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

  const cancelSessionBestEffort = (): void => {
    void client.cancelUpload?.(uploadId).catch(() => undefined);
  };

  options.onStage?.('uploading');
  options.onChunkProgress?.(0, totalChunks);

  let nextChunkIndex = 0;
  let completedChunks = 0;
  let chunkFailureError: string | null = null;
  let cancelledDuringUpload = false;

  const uploadChunkWithRetry = async (index: number): Promise<boolean> => {
    const start = index * effectiveChunkSize;
    const end = Math.min(file.size, start + effectiveChunkSize);
    const slice = file.slice(start, end);
    let lastError = errorKindLabels.internal;

    for (let attempt = 0; attempt <= MAX_CHUNK_RETRIES; attempt += 1) {
      if (isAborted()) {
        cancelledDuringUpload = true;
        return false;
      }
      const res = await client.uploadChunk(
        uploadId,
        index,
        slice,
        signal === undefined ? undefined : { signal },
      );
      if (res.ok) {
        return true;
      }
      if (isAborted() || res.reason === 'aborted') {
        cancelledDuringUpload = true;
        return false;
      }
      lastError = uploadFailureMessage(res);
      if (isNonRetryableUploadFailure(res)) {
        break;
      }
      if (attempt < MAX_CHUNK_RETRIES) {
        const delayMs = retryDelays[attempt] ?? retryDelays[retryDelays.length - 1] ?? 250;
        const okToContinue = await sleepAbortable(delayMs, signal);
        if (!okToContinue) {
          cancelledDuringUpload = true;
          return false;
        }
      }
    }
    chunkFailureError = lastError;
    return false;
  };

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (chunkFailureError === null && !cancelledDuringUpload && !isAborted()) {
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

  if (cancelledDuringUpload || isAborted()) {
    cancelSessionBestEffort();
    return { status: 'cancelled' };
  }

  if (chunkFailureError !== null) {
    cancelSessionBestEffort();
    return { status: 'failed', error: chunkFailureError };
  }

  options.onStage?.('committing');
  // 契约要求：commit 绝不传 createWorks: true（服务端会以 usage 拒绝）。
  const commitResult = await client.uploadCommit(
    uploadId,
    {},
    signal === undefined ? undefined : { signal },
  );
  if (isAborted()) {
    if (!commitResult.ok) {
      cancelSessionBestEffort();
      return { status: 'cancelled' };
    }
  }
  if (!commitResult.ok) {
    if (commitResult.reason === 'aborted') {
      cancelSessionBestEffort();
      return { status: 'cancelled' };
    }
    const commitReason = commitResult.precondition?.reason ?? commitResult.reason;
    if (commitReason !== 'upload-commit-in-progress') {
      cancelSessionBestEffort();
    }
    return { status: 'failed', error: uploadFailureMessage(commitResult) };
  }

  if (commitResult.value.duplicate === true) {
    return {
      status: 'duplicate',
      assetId: commitResult.value.assetId,
      totalChunks,
    };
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
  readonly titleSaveFailed?: boolean;
  readonly skippedDuplicates?: number;
}

/**
 * 导入完成后由前端顺序调用既有 `createWork`（绝不向后端传 `createWorks: true`）。
 */
export async function runPostImportWorks(
  client: StudioClient,
  importedAssetIds: readonly string[],
  mode: PostImportMode,
  seriesTitle: string,
  options?: {
    readonly signal?: AbortSignal;
    readonly onProgress?: (done: number, total: number) => void;
    readonly skippedDuplicates?: number;
  },
): Promise<PostImportSummary> {
  const cleanIds = importedAssetIds.filter((id) => id.trim().length > 0);
  const resolvedSeriesTitle = seriesTitle.trim();
  const skippedDuplicates = options?.skippedDuplicates ?? 0;
  const dupPatch = skippedDuplicates > 0 ? { skippedDuplicates } : {};
  if (mode === 'library-only' || cleanIds.length === 0) {
    return {
      mode,
      createdSingles: 0,
      createdSeriesId: null,
      seriesTitle: resolvedSeriesTitle,
      memberCount: 0,
      failedCount: 0,
      ...dupPatch,
    };
  }
  if (mode === 'create-singles') {
    let createdSingles = 0;
    let failedCount = 0;
    options?.onProgress?.(0, cleanIds.length);
    for (let i = 0; i < cleanIds.length; i += 1) {
      if (options?.signal?.aborted === true) {
        break;
      }
      const assetId = cleanIds[i]!;
      const res = await client.createWork({ kind: 'single', assetId });
      if (res.ok) {
        createdSingles += 1;
      } else {
        failedCount += 1;
      }
      options?.onProgress?.(i + 1, cleanIds.length);
    }
    return {
      mode,
      createdSingles,
      createdSeriesId: null,
      seriesTitle: '',
      memberCount: cleanIds.length,
      failedCount,
      ...dupPatch,
    };
  }
  if (options?.signal?.aborted === true) {
    return {
      mode,
      createdSingles: 0,
      createdSeriesId: null,
      seriesTitle: resolvedSeriesTitle,
      memberCount: 0,
      failedCount: 0,
      ...dupPatch,
    };
  }
  options?.onProgress?.(0, 1);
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
      ...dupPatch,
    };
  }
  let titleSaveFailed = false;
  if (resolvedSeriesTitle.length > 0) {
    const saveRes = await client.saveWork(created.value.id, { title: resolvedSeriesTitle });
    if (!saveRes.ok) {
      titleSaveFailed = true;
    }
  }
  options?.onProgress?.(1, 1);
  return {
    mode,
    createdSingles: 0,
    createdSeriesId: created.value.id,
    seriesTitle: resolvedSeriesTitle,
    memberCount: cleanIds.length,
    failedCount: titleSaveFailed ? 1 : 0,
    ...(titleSaveFailed ? { titleSaveFailed: true } : {}),
    ...dupPatch,
  };
}

/** 新图默认全选，重复项默认不选（按来源路径返回勾选集合）。 */
export function defaultSelection(candidates: readonly ImportCandidateView[]): readonly string[] {
  return candidates
    .filter((candidate) => candidate.duplicateOf === null)
    .map((candidate) => candidate.path);
}

/** 字节数 → 统一委派 `@psb/ui-kit` `formatBytes`（`512 B` / `2.0 KB` / `2.3 MB`）。 */
export function formatBytes(bytes: number): string {
  return formatUiBytes(bytes);
}

/** 取文件路径的父目录：兼容 Windows 盘符根（`D:\photo.jpg` -> `D:\`）与 POSIX 根（`/photo.jpg` -> `/`）。 */
export function parentDirectoryOf(filePath: string): string {
  const trimmed = filePath.replace(/[\\/]+$/u, '');
  if (trimmed.length === 0) {
    return filePath.startsWith('/') ? '/' : '';
  }
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (idx < 0) {
    return '';
  }
  if (idx === 0) {
    return trimmed[0] ?? '/';
  }
  const parent = trimmed.slice(0, idx);
  if (/^[A-Za-z]:$/u.test(parent)) {
    return `${parent}${trimmed[idx] ?? '\\'}`;
  }
  return parent;
}

export function normalizePathKey(filePath: string): string {
  const normalized = filePath.replace(/\\/gu, '/');
  return /^[A-Za-z]:\//u.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function normalizeDirPrefix(dirPath: string): string {
  const norm = normalizePathKey(dirPath);
  if (norm === '/' || /^[a-z]:\/$/u.test(norm)) {
    return norm;
  }
  return `${norm.replace(/\/+$/u, '')}/`;
}

export interface ScanCandidateFilter {
  readonly restrictToPaths?: readonly string[];
  readonly explicitDirectories?: readonly string[];
}

/** 按单选文件或“文件夹 + 散落单图”混合拖入条件过滤桌面扫描候选，避免无关同级照片涌入队列。 */
export function applyScanCandidateFilter(
  payload: ImportScanPayload,
  filter: ScanCandidateFilter | null,
): ImportScanPayload {
  if (filter === null) {
    return payload;
  }
  const restrictToPaths = filter.restrictToPaths;
  const explicitDirs = filter.explicitDirectories;
  const hasRestrict = restrictToPaths !== undefined && restrictToPaths.length > 0;
  const hasExplicitDirs = explicitDirs !== undefined && explicitDirs.length > 0;

  if (!hasRestrict) {
    return payload;
  }

  const wantedLoose = new Set(restrictToPaths.map(normalizePathKey));

  if (hasExplicitDirs) {
    const explicitPrefixes = explicitDirs.map(normalizeDirPrefix);
    const filteredCandidates = payload.candidates.filter((candidate) => {
      const cKey = normalizePathKey(candidate.path);
      if (wantedLoose.has(cKey)) {
        return true;
      }
      return explicitPrefixes.some((prefix) => cKey.startsWith(prefix));
    });
    return {
      ...payload,
      candidates: filteredCandidates,
      total: Math.max(filteredCandidates.length, 0),
    };
  }

  const filteredCandidates = payload.candidates.filter((candidate) =>
    wantedLoose.has(normalizePathKey(candidate.path)),
  );
  return {
    ...payload,
    candidates: filteredCandidates,
    total: Math.max(filteredCandidates.length, wantedLoose.size),
  };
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

export interface ExtractedDropResult {
  readonly files: File[];
  readonly fromDirectory: boolean;
}

/** 同步快照 `dataTransfer.files` 后再异步递归展开目录条目，避免浏览器在 await 后清空 DataTransfer。 */
export async function extractDroppedFiles(
  dataTransfer: DataTransfer,
): Promise<ExtractedDropResult> {
  const fallbackFiles = Array.from(dataTransfer.files);
  const items = dataTransfer.items;
  if (items !== undefined && items.length > 0) {
    const entries: FileSystemEntry[] = [];
    let fromDirectory = false;
    for (const item of Array.from(items)) {
      const entryItem = item as DataTransferItem & {
        webkitGetAsEntry?: () => FileSystemEntry | null;
      };
      const entry = entryItem.webkitGetAsEntry?.() ?? null;
      if (entry !== null) {
        if (entry.isDirectory) {
          fromDirectory = true;
        }
        entries.push(entry);
      }
    }
    if (entries.length > 0) {
      const nested = await Promise.all(entries.map((entry) => readAllEntryFiles(entry)));
      const flat = nested.flat();
      if (flat.length > 0 || fromDirectory) {
        return { files: flat, fromDirectory };
      }
    }
  }
  return { files: fallbackFiles, fromDirectory: false };
}

export const MAX_DIM_PROBE_CONCURRENCY = 4;
export const MAX_EAGER_DIM_PROBES = 24;

export interface DimensionProbeTask {
  readonly id: string;
  readonly url: string;
}

export interface BatchedDimensionProber {
  enqueue(tasks: readonly DimensionProbeTask[]): void;
  cancel(): void;
}

/** 限流 + 批量刷新的尺寸探测器：最多 4 路并发解码，并以单次批量合并写入 React 状态，避免大批量 O(N^2) 拷贝。 */
export function createBatchedDimensionProber(options: {
  readonly concurrency?: number;
  readonly onFlush: (
    batch: Readonly<Record<string, Readonly<{ width: number; height: number }>>>,
  ) => void;
  readonly isValidUrl?: (url: string) => boolean;
  readonly probeUrl?: (url: string) => Promise<Readonly<{ width: number; height: number }> | null>;
  readonly flushDelayMs?: number;
}): BatchedDimensionProber {
  const concurrency = Math.max(1, options.concurrency ?? MAX_DIM_PROBE_CONCURRENCY);
  const flushDelayMs = options.flushDelayMs ?? 32;
  const defaultProbeUrl = (
    url: string,
  ): Promise<Readonly<{ width: number; height: number }> | null> => {
    if (typeof Image === 'undefined') {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve({ width: img.naturalWidth, height: img.naturalHeight });
        } else {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  };
  const probeUrl = options.probeUrl ?? defaultProbeUrl;

  let cancelled = false;
  let active = 0;
  const pending: DimensionProbeTask[] = [];
  let staged: Record<string, Readonly<{ width: number; height: number }>> = {};
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const flushNow = (): void => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (cancelled) {
      staged = {};
      return;
    }
    const keys = Object.keys(staged);
    if (keys.length === 0) {
      return;
    }
    const batch = staged;
    staged = {};
    options.onFlush(batch);
  };

  const scheduleFlush = (): void => {
    if (flushTimer !== null || cancelled) {
      return;
    }
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushNow();
    }, flushDelayMs);
  };

  const pump = (): void => {
    while (!cancelled && active < concurrency && pending.length > 0) {
      const task = pending.shift()!;
      if (options.isValidUrl !== undefined && !options.isValidUrl(task.url)) {
        continue;
      }
      active += 1;
      void probeUrl(task.url)
        .then((dim) => {
          if (cancelled || dim === null) {
            return;
          }
          if (options.isValidUrl !== undefined && !options.isValidUrl(task.url)) {
            return;
          }
          staged[task.id] = dim;
          if (pending.length === 0 && active <= 1) {
            flushNow();
          } else {
            scheduleFlush();
          }
        })
        .catch(() => undefined)
        .finally(() => {
          active -= 1;
          if (cancelled) {
            return;
          }
          if (pending.length > 0) {
            pump();
          } else if (active === 0) {
            flushNow();
          }
        });
    }
  };

  return {
    enqueue(tasks) {
      if (cancelled || tasks.length === 0) {
        return;
      }
      pending.push(...tasks);
      pump();
    },
    cancel() {
      cancelled = true;
      pending.length = 0;
      staged = {};
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
    },
  };
}
