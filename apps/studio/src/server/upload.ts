/**
 * 自托管 3 步断点分片上传管理器（ADR-0097 / D-292）。
 *
 * 1. `POST /api/upload/init`：校验扩展名/MIME 白名单、单文件上限（默认 100 MiB）、活跃会话数、
 *    项目配额、磁盘至少 2 GiB 安全余量、按 sha256 秒传去重；建 `.studio/uploads/<uploadId>/meta.json`。
 * 2. `PUT /api/upload/:uploadId/chunk/:index`：流式写盘 `.part.tmp` 并校验字节后原子 `rename`
 *    为 `<index>.part`（严禁把分片或整图缓存在 Node 内存数组）。
 * 3. `POST /api/upload/:uploadId/commit`：校验分片齐全与 `sha256`、`@psb/media` 真解码拦截伪造图片、
 *    走 `withWriteLock` 标准 `applyImport` 入库并触发后台派生补全，无论成败立即清理临时目录。
 * 4. 启动时与每小时自动清理超过 24 小时的孤儿上传会话目录。
 */

import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, stat } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

import {
  MEDIA_ERROR_CODES,
  MediaError,
  RAW_IMAGE_FORMATS,
  VARIANT_ENCODER_VERSION,
  readImageMeta,
  renderVariants,
  type ImageMeta,
  type VariantPlan,
} from '@psb/media';
import { isPathWithinRoot, rmWithRetry, unlinkWithRetry } from '@psb/project-io';

import {
  DEFAULT_ORPHAN_MAX_AGE_MS,
  MAX_TOTAL_CHUNKS,
  SHA256_PATTERN,
  UPLOAD_ID_PATTERN,
  assembleChunksAndHash,
  cleanupExpiredSessionDirs,
  defaultAvailableDiskBytes,
  describeUnknownValue,
  inspectActiveSessionDirs,
  isSafeSingleFileName,
  readJsonObject,
  streamChunkToPartFile,
  verifyChunkPartsComplete,
  writeJsonAtomic,
  type ChunkWriteOutcome,
  type InspectedSessionDirs,
} from './chunk-store.js';
import {
  DERIVE_POOL,
  applyImport,
  findVerifiedIndexedAssetBySha,
  getFailureMediaErrorCode,
  scheduleVariantCompletion,
  titleFromFileName,
  type ImportApplyValue,
  type ImportDeps,
  type ImportResult,
  type VariantCompletionManager,
} from './import.js';
import { failureOf, ioFailure, preconditionFailure, usageFailureOf } from './state.js';
import type { TransportFailure, UploadCommitPayload, UploadInitPayload } from './types.js';

export const DEFAULT_MAX_UPLOAD_FILE_BYTES = 104_857_600; // 100 MiB
export const UPLOAD_CHUNK_SIZE = 4_194_304; // 4 MiB
export const UPLOAD_MAX_CONCURRENCY = 3;
export const MIN_FREE_DISK_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const MAX_ACTIVE_UPLOAD_SESSIONS = 100;
const DEFAULT_COMMIT_LOCK_WAIT_SECONDS = 3;
export { DEFAULT_ORPHAN_MAX_AGE_MS };

const ALLOWED_EXT_MIME = new Map<string, string>([
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.tiff', 'image/tiff'],
  ['.tif', 'image/tiff'],
  ['.heic', 'image/heic'],
  ['.heif', 'image/heic'],
  ['.dng', 'image/x-adobe-dng'],
  ['.cr2', 'image/x-canon-cr2'],
  ['.cr3', 'image/x-canon-cr3'],
  ['.nef', 'image/x-nikon-nef'],
  ['.arw', 'image/x-sony-arw'],
  ['.raf', 'image/x-fuji-raf'],
  ['.orf', 'image/x-olympus-orf'],
  ['.rw2', 'image/x-panasonic-rw2'],
]);

const ALLOWED_DECODED_FORMATS = new Set<ImageMeta['format']>([
  'jpeg',
  'png',
  'webp',
  'tiff',
  'heic',
  ...RAW_IMAGE_FORMATS,
]);

const FORMAT_MIME: Readonly<Record<ImageMeta['format'], string>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  tiff: 'image/tiff',
  heic: 'image/heic',
  dng: 'image/x-adobe-dng',
  cr2: 'image/x-canon-cr2',
  cr3: 'image/x-canon-cr3',
  nef: 'image/x-nikon-nef',
  arw: 'image/x-sony-arw',
  raf: 'image/x-fuji-raf',
  orf: 'image/x-olympus-orf',
  rw2: 'image/x-panasonic-rw2',
};

const VERIFY_DECODE_WIDTH = 128;

const INPUT_LOADER_CAUSE_RE =
  /pngload|libpng|idat|crc|jpegload|webpload|tiffload|heifload|bad seek|premature end|corrupt|truncated|decompression/iu;

function isMediaDecodeErrorCode(code: unknown): boolean {
  return code === MEDIA_ERROR_CODES.decodeFailed || code === MEDIA_ERROR_CODES.unsupportedFormat;
}

function isCorruptImageMediaError(error: MediaError): boolean {
  if (isMediaDecodeErrorCode(error.code)) {
    return true;
  }
  if (error.code !== MEDIA_ERROR_CODES.encodeFailed) {
    return false;
  }
  const cause = (error as { readonly cause?: unknown }).cause;
  if (
    typeof cause === 'object' &&
    cause !== null &&
    typeof (cause as { code?: unknown }).code === 'string'
  ) {
    return false;
  }
  const causeMsg = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  return INPUT_LOADER_CAUSE_RE.test(causeMsg);
}

function isMediaDecodeFailure(failure: ImportResult<unknown>): boolean {
  if (failure.ok || failure.errorKind !== 'env') {
    return false;
  }
  const structuredCode = getFailureMediaErrorCode(failure);
  if (structuredCode !== undefined) {
    return isMediaDecodeErrorCode(structuredCode);
  }
  const detail = failure.params?.['stderrTail'];
  if (typeof detail !== 'string') {
    return false;
  }
  // 兜底兼容非结构化解码文案，但绝不把编码/磁盘 I/O 的“派生图失败”误判成 invalid-image（V-10）。
  return /无法解码图片|不支持的图片格式|unsupported image format/iu.test(detail);
}

interface UploadSessionMeta {
  readonly version: 1;
  readonly status: 'uploading';
  readonly uploadId: string;
  readonly fileName: string;
  readonly ext: string;
  readonly mime: string;
  readonly bytes: number;
  readonly chunkSize: number;
  readonly totalChunks: number;
  readonly sha256?: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface UploadManagerOptions {
  readonly now: () => Date;
  readonly maxUploadFileBytes?: number;
  readonly maxStorageBytes?: number;
  readonly getAvailableDiskBytes?: (dir: string) => Promise<number>;
  readonly orphanMaxAgeMs?: number;
  readonly commitLockWaitSeconds?: number;
}

export type { ChunkWriteOutcome };

function uploadsDirPath(root: string): string {
  return join(root, '.studio', 'uploads');
}

function restoreUploadsDirPath(root: string): string {
  return join(root, '.studio', 'restore-uploads');
}

async function inspectPeerRestoreReservations(
  root: string,
  orphanMaxAgeMs: number,
  nowMs: number,
): Promise<InspectedSessionDirs> {
  return inspectActiveSessionDirs(
    restoreUploadsDirPath(root),
    async (sessionDir) => {
      const raw = await readJsonObject(join(sessionDir, 'meta.json'));
      if (
        raw === null ||
        typeof raw['bytes'] !== 'number' ||
        typeof raw['chunkSize'] !== 'number' ||
        typeof raw['totalChunks'] !== 'number' ||
        typeof raw['updatedAtMs'] !== 'number'
      ) {
        return null;
      }
      return {
        bytes: raw['bytes'],
        chunkSize: raw['chunkSize'],
        totalChunks: raw['totalChunks'],
        updatedAtMs: raw['updatedAtMs'],
      };
    },
    orphanMaxAgeMs,
    nowMs,
  );
}

async function computeProjectUsedBytes(root: string): Promise<number> {
  let total = 0;
  async function walk(dir: string, relPrefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = relPrefix === '' ? entry.name : `${relPrefix}/${entry.name}`;
      if (rel === '.studio/uploads' || rel === '.studio/restore-uploads') {
        continue; // 临时上传与恢复会话由 reservedBytes + orphanDiskBytes 统一计算，不重复计入。
      }
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        continue;
      }
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile()) {
        const info = await stat(full).catch(() => null);
        if (info !== null) {
          total += info.size;
        }
      }
    }
  }
  await walk(root, '');
  return total;
}

function isUploadSessionMeta(value: unknown): value is UploadSessionMeta {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return (
    rec['version'] === 1 &&
    rec['status'] === 'uploading' &&
    typeof rec['uploadId'] === 'string' &&
    typeof rec['fileName'] === 'string' &&
    typeof rec['ext'] === 'string' &&
    typeof rec['mime'] === 'string' &&
    typeof rec['bytes'] === 'number' &&
    typeof rec['chunkSize'] === 'number' &&
    typeof rec['totalChunks'] === 'number' &&
    typeof rec['createdAtMs'] === 'number' &&
    typeof rec['updatedAtMs'] === 'number'
  );
}

export class UploadManager {
  private readonly maxUploadFileBytes: number;
  private readonly maxStorageBytes: number | undefined;
  private readonly getAvailableDiskBytes: (dir: string) => Promise<number>;
  private readonly orphanMaxAgeMs: number;
  private readonly commitLockWaitSeconds: number;
  private readonly committing = new Set<string>();
  private initChain: Promise<void> = Promise.resolve();
  private commitChain: Promise<void> = Promise.resolve();
  private readonly activeChunkWrites = new Map<string, number>();

  constructor(private readonly options: UploadManagerOptions) {
    this.maxUploadFileBytes = options.maxUploadFileBytes ?? DEFAULT_MAX_UPLOAD_FILE_BYTES;
    this.maxStorageBytes = options.maxStorageBytes;
    this.getAvailableDiskBytes = options.getAvailableDiskBytes ?? defaultAvailableDiskBytes;
    this.orphanMaxAgeMs = options.orphanMaxAgeMs ?? DEFAULT_ORPHAN_MAX_AGE_MS;
    this.commitLockWaitSeconds = options.commitLockWaitSeconds ?? DEFAULT_COMMIT_LOCK_WAIT_SECONDS;
  }

  async initUpload(root: string, body: unknown): Promise<ImportResult<UploadInitPayload>> {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return usageFailureOf('body', 'object', typeof body);
    }
    const rec = body as Record<string, unknown>;
    const fileName = rec['fileName'];
    const bytes = rec['bytes'];
    const mime = rec['mime'];
    const totalChunks = rec['totalChunks'];
    const chunkSize = rec['chunkSize'];
    const sha256 = rec['sha256'];

    if (typeof fileName !== 'string' || !isSafeSingleFileName(fileName)) {
      return usageFailureOf(
        'fileName',
        '安全的文件名（不含路径分隔符）',
        describeUnknownValue(fileName),
      );
    }
    const ext = extname(fileName).toLowerCase();
    const expectedMime = ALLOWED_EXT_MIME.get(ext);
    if (expectedMime === undefined) {
      return usageFailureOf(
        'fileName',
        '支持扩展名 .jpg / .jpeg / .png / .webp / .tiff / .tif / .heic / .heif / .dng / .cr2 / .cr3 / .nef / .arw / .raf / .orf / .rw2',
        fileName,
      );
    }
    if (typeof mime !== 'string' || mime.trim().toLowerCase() !== expectedMime) {
      return usageFailureOf('mime', expectedMime, describeUnknownValue(mime));
    }
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1) {
      return usageFailureOf('bytes', '正整数字节数', describeUnknownValue(bytes));
    }
    if (bytes > this.maxUploadFileBytes) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'file-too-large' },
      });
    }
    if (
      typeof chunkSize !== 'number' ||
      !Number.isInteger(chunkSize) ||
      chunkSize < 1 ||
      chunkSize > UPLOAD_CHUNK_SIZE
    ) {
      return usageFailureOf(
        'chunkSize',
        `1..${String(UPLOAD_CHUNK_SIZE)} 之间的整数`,
        describeUnknownValue(chunkSize),
      );
    }
    const expectedTotalChunks = Math.ceil(bytes / chunkSize);
    if (
      typeof totalChunks !== 'number' ||
      !Number.isInteger(totalChunks) ||
      totalChunks !== expectedTotalChunks ||
      totalChunks > MAX_TOTAL_CHUNKS
    ) {
      return usageFailureOf(
        'totalChunks',
        `${String(expectedTotalChunks)}（且不超过 ${String(MAX_TOTAL_CHUNKS)}）`,
        describeUnknownValue(totalChunks),
      );
    }

    let normalizedSha: string | undefined;
    if (sha256 !== undefined) {
      if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) {
        return usageFailureOf('sha256', '64 位十六进制 SHA-256', describeUnknownValue(sha256));
      }
      normalizedSha = sha256.toLowerCase();
      const dedup = await findVerifiedIndexedAssetBySha(root, normalizedSha);
      if (!dedup.ok) {
        return dedup;
      }
      if (dedup.value !== null) {
        return {
          ok: true,
          value: { status: 'duplicate', existingAssetId: dedup.value.id },
        };
      }
    }

    return this.runInitSerialized(async () => {
      const nowMs = this.options.now().getTime();
      const active = await this.inspectActiveSessions(root, nowMs);
      if (active.count >= MAX_ACTIVE_UPLOAD_SESSIONS) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'upload-session-limit' },
        });
      }

      const peerRestores = await inspectPeerRestoreReservations(root, this.orphanMaxAgeMs, nowMs);

      if (this.maxStorageBytes !== undefined) {
        const usedBytes = await computeProjectUsedBytes(root);
        const totalPendingStorage =
          usedBytes +
          active.reservedBytes +
          active.orphanDiskBytes +
          peerRestores.reservedBytes +
          peerRestores.orphanDiskBytes;
        if (totalPendingStorage + bytes > this.maxStorageBytes) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'storage-quota-exceeded' },
          });
        }
      }

      let availableBytes: number;
      try {
        availableBytes = await this.getAvailableDiskBytes(root);
      } catch (error) {
        return ioFailure(error);
      }
      // 合并峰值占 3× 体积（分片 1× + 拼接临时文件 1× + 落盘原件 1×），并纳入过期未清理目录与恢复会话占用（P2-15）。
      const totalDiskReserved =
        active.diskReservedBytes +
        active.orphanDiskBytes +
        peerRestores.diskReservedBytes +
        peerRestores.orphanDiskBytes +
        bytes * 3;
      if (availableBytes - totalDiskReserved < MIN_FREE_DISK_BYTES) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'insufficient-disk-space' },
        });
      }

      const uploadId = randomBytes(16).toString('hex');
      const sessionDir = join(uploadsDirPath(root), uploadId);
      const meta: UploadSessionMeta = {
        version: 1,
        status: 'uploading',
        uploadId,
        fileName,
        ext,
        mime: expectedMime,
        bytes,
        chunkSize,
        totalChunks,
        ...(normalizedSha === undefined ? {} : { sha256: normalizedSha }),
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      try {
        await mkdir(sessionDir, { recursive: true });
        await writeJsonAtomic(join(sessionDir, 'meta.json'), meta);
      } catch (error) {
        await rmWithRetry(sessionDir, { recursive: true, force: true }).catch(() => undefined);
        return ioFailure(error);
      }

      return {
        ok: true,
        value: {
          status: 'ready',
          uploadId,
          chunkSize,
          maxConcurrency: UPLOAD_MAX_CONCURRENCY,
        },
      };
    });
  }

  private runInitSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.initChain.then(task, task);
    this.initChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private runCommitSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.commitChain.then(task, task);
    this.commitChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** `DELETE /api/upload/:uploadId`：取消未提交的分片会话并安全清理临时目录（V-24）。 */
  async cancelUpload(
    root: string,
    uploadId: string,
  ): Promise<ImportResult<{ readonly uploadId: string; readonly cancelled: boolean }>> {
    if (!UPLOAD_ID_PATTERN.test(uploadId)) {
      return { ok: true, value: { uploadId, cancelled: false } };
    }
    if (this.committing.has(uploadId) || (this.activeChunkWrites.get(uploadId) ?? 0) > 0) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'upload-commit-in-progress' },
      });
    }
    const baseDir = uploadsDirPath(root);
    const sessionDir = join(baseDir, uploadId);
    if (!isPathWithinRoot(baseDir, sessionDir)) {
      return { ok: true, value: { uploadId, cancelled: false } };
    }
    this.committing.add(uploadId);
    try {
      const info = await stat(sessionDir).catch(() => null);
      if (info === null || !info.isDirectory()) {
        return { ok: true, value: { uploadId, cancelled: false } };
      }
      try {
        await rmWithRetry(sessionDir, { recursive: true, force: true });
      } catch (error) {
        return ioFailure(error);
      }
      return { ok: true, value: { uploadId, cancelled: true } };
    } finally {
      this.committing.delete(uploadId);
    }
  }

  async writeChunk(
    root: string,
    uploadId: string,
    rawIndex: string,
    req: IncomingMessage,
  ): Promise<ChunkWriteOutcome> {
    const sessionDir = join(uploadsDirPath(root), uploadId);
    return streamChunkToPartFile({
      sessionId: uploadId,
      rawIndex,
      sessionDir,
      readMeta: () => this.readSessionMeta(sessionDir),
      committing: this.committing,
      activeChunkWrites: this.activeChunkWrites,
      orphanMaxAgeMs: this.orphanMaxAgeMs,
      nowMs: this.options.now().getTime(),
      req,
      notFoundFailure: uploadNotFoundFailure,
    });
  }

  async commitUpload(
    root: string,
    uploadId: string,
    body: unknown,
    importDeps: ImportDeps,
    backgroundDerivation: boolean,
    variantCompletion?: VariantCompletionManager,
  ): Promise<ImportResult<UploadCommitPayload>> {
    if (body !== undefined) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return usageFailureOf('body', '{ createWorks?: false } 或省略', typeof body);
      }
      const createWorks = (body as Record<string, unknown>)['createWorks'];
      if (createWorks !== undefined && createWorks !== false) {
        return usageFailureOf(
          'createWorks',
          'false | undefined',
          describeUnknownValue(createWorks),
        );
      }
    }

    if (!UPLOAD_ID_PATTERN.test(uploadId)) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'upload-not-found' },
      });
    }
    if (this.committing.has(uploadId) || (this.activeChunkWrites.get(uploadId) ?? 0) > 0) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'upload-commit-in-progress' },
      });
    }

    const sessionDir = join(uploadsDirPath(root), uploadId);
    // 在首个 await 前占坑，避免并发同 uploadId commit 重复入库；不同 uploadId 通过 commitChain 串行排队（V-11）。
    this.committing.add(uploadId);
    let sessionExists = false;
    let preserveSessionForRetry = false;
    let assembledPath: string | null = null;
    try {
      return await this.runCommitSerialized(
        async (): Promise<ImportResult<UploadCommitPayload>> => {
          let meta: UploadSessionMeta | null;
          try {
            meta = await this.readSessionMeta(sessionDir);
          } catch (error) {
            return ioFailure(error);
          }
          if (meta === null) {
            return failureOf({
              errorKind: 'precondition',
              precondition: { reason: 'upload-not-found' },
            });
          }
          sessionExists = true;
          if (this.options.now().getTime() - meta.updatedAtMs > this.orphanMaxAgeMs) {
            return failureOf({
              errorKind: 'precondition',
              precondition: { reason: 'upload-not-found' },
            });
          }

          // 1. 核验分片齐全且总字节数一致
          const verifiedParts = await verifyChunkPartsComplete(
            sessionDir,
            meta,
            `upload:${uploadId}`,
          );
          if (!verifiedParts.ok) {
            return verifiedParts;
          }

          // 2. 流式拼接并计算最终 SHA-256（禁止整图入内存）
          const assembledFileName = `assembled${meta.ext}`;
          assembledPath = join(sessionDir, assembledFileName);
          let actualSha256: string;
          try {
            actualSha256 = await assembleChunksAndHash(sessionDir, meta.totalChunks, assembledPath);
          } catch (error) {
            return ioFailure(error);
          }

          if (meta.sha256 !== undefined && actualSha256 !== meta.sha256) {
            return failureOf({
              errorKind: 'precondition',
              precondition: { reason: 'sha256-mismatch' },
            });
          }

          // 3. 真解码校验：不持有整图常驻缓冲，走 readImageMeta 流式/头探测 + DERIVE_POOL 校验解码（V-15）。
          let decodedMeta: ImageMeta;
          try {
            decodedMeta = await readImageMeta(assembledPath);
          } catch (error) {
            if (error instanceof MediaError && !isMediaDecodeErrorCode(error.code)) {
              return ioFailure(error);
            }
            return failureOf({
              errorKind: 'precondition',
              precondition: { reason: 'invalid-image' },
            });
          }
          if (
            !ALLOWED_DECODED_FORMATS.has(decodedMeta.format) ||
            FORMAT_MIME[decodedMeta.format] !== meta.mime
          ) {
            return failureOf({
              errorKind: 'precondition',
              precondition: { reason: 'invalid-image' },
            });
          }

          // 3.5. 全格式实测可解码出缩略像素（经共享 DERIVE_POOL，严格区分解码失败与磁盘/编码 I/O 失败，V-10 / V-15）
          if (ALLOWED_DECODED_FORMATS.has(decodedMeta.format)) {
            let verifyDir: string | null = null;
            try {
              if (decodedMeta.width <= 0 || decodedMeta.height <= 0) {
                return failureOf({
                  errorKind: 'precondition',
                  precondition: { reason: 'invalid-image' },
                });
              }
              const verifyWidth = Math.max(
                1,
                Math.min(Math.floor(decodedMeta.width), VERIFY_DECODE_WIDTH),
              );
              const verifyPlan: VariantPlan = {
                sourceWidth: decodedMeta.width,
                sourceHeight: decodedMeta.height,
                widths: [verifyWidth],
                formats: ['webp'],
                maxWidth: verifyWidth,
                encoderVersion: VARIANT_ENCODER_VERSION,
              };
              verifyDir = await mkdtemp(join(tmpdir(), 'psb-upload-verify-'));
              await renderVariants(
                {
                  absPath: assembledPath,
                  sha256: actualSha256,
                  outDir: verifyDir,
                  naming: 'public',
                },
                verifyPlan,
                DERIVE_POOL,
              );
            } catch (error) {
              if (error instanceof MediaError && !isCorruptImageMediaError(error)) {
                return ioFailure(error);
              }
              if (!(error instanceof MediaError)) {
                const errCode = (error as NodeJS.ErrnoException).code;
                if (errCode !== undefined) {
                  return ioFailure(error);
                }
              }
              return failureOf({
                errorKind: 'precondition',
                precondition: { reason: 'invalid-image' },
              });
            } finally {
              if (verifyDir !== null) {
                await rmWithRetry(verifyDir, { recursive: true, force: true }).catch(
                  () => undefined,
                );
              }
            }
          }

          // 4. 在 `.lock` 内走标准 `applyImport`（带有限等待，避免瞬时保存/提交撞锁直接失败，V-11）
          const runApply = async (): Promise<ImportResult<ImportApplyValue>> => {
            try {
              return await applyImport(
                root,
                {
                  directory: sessionDir,
                  files: [assembledFileName],
                  titleOverrides: new Map([[assembledPath!, titleFromFileName(meta.fileName)]]),
                  waitSeconds: this.commitLockWaitSeconds,
                },
                importDeps,
              );
            } catch (error) {
              if (error instanceof MediaError && isMediaDecodeErrorCode(error.code)) {
                return failureOf({
                  errorKind: 'precondition',
                  precondition: { reason: 'invalid-image' },
                });
              }
              return ioFailure(error);
            }
          };

          let applied = await runApply();
          if (!applied.ok) {
            if (applied.errorKind === 'locked') {
              preserveSessionForRetry = true;
              return applied;
            }
            if (isMediaDecodeFailure(applied)) {
              return failureOf({
                errorKind: 'precondition',
                precondition: { reason: 'invalid-image' },
              });
            }
            return applied;
          }
          const imported = applied.value.imported[0];
          if (imported !== undefined) {
            if (backgroundDerivation) {
              scheduleVariantCompletion(root, applied.value.imported, variantCompletion);
            }
            return {
              ok: true,
              value: {
                assetId: imported.assetId,
                sha256: imported.sha256,
                originalPath: imported.originalPath,
                workId: imported.workId,
                duplicate: false,
              },
            };
          }

          const skipped = applied.value.skipped[0];
          if (skipped?.reason === 'duplicate') {
            const existing = await findVerifiedIndexedAssetBySha(root, actualSha256);
            if (!existing.ok) {
              return existing;
            }
            if (existing.value !== null) {
              return {
                ok: true,
                value: {
                  assetId: existing.value.id,
                  sha256: existing.value.sha256,
                  originalPath: existing.value.originalPath,
                  workId: null,
                  duplicate: true,
                },
              };
            }
            // 锁释放与回查间重复素材被并发移除：尝试补导一次，避免误报 invalid-image（V-10）。
            applied = await runApply();
            if (!applied.ok) {
              if (applied.errorKind === 'locked') {
                preserveSessionForRetry = true;
              }
              return applied;
            }
            const retryImported = applied.value.imported[0];
            if (retryImported !== undefined) {
              if (backgroundDerivation) {
                scheduleVariantCompletion(root, applied.value.imported, variantCompletion);
              }
              return {
                ok: true,
                value: {
                  assetId: retryImported.assetId,
                  sha256: retryImported.sha256,
                  originalPath: retryImported.originalPath,
                  workId: retryImported.workId,
                  duplicate: false,
                },
              };
            }
            return preconditionFailure('invalid-state', 'content/assets.json');
          }

          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'invalid-image' },
          });
        },
      );
    } finally {
      if (preserveSessionForRetry) {
        // 瞬时 locked 保留 meta.json 与全部 .part 供客户端直接重试 /commit，只清理临时拼接文件（V-11）。
        if (assembledPath !== null) {
          await unlinkWithRetry(assembledPath).catch(() => undefined);
        }
      } else if (sessionExists) {
        await rmWithRetry(sessionDir, { recursive: true, force: true }).catch(() => undefined);
      }
      this.committing.delete(uploadId);
    }
  }

  /** 清理超过 24 小时未更新的孤儿上传目录（跳过正在提交或正在写入分片的会话，P2-15）。 */
  async cleanupOrphans(root: string): Promise<number> {
    return cleanupExpiredSessionDirs(
      uploadsDirPath(root),
      this.committing,
      (dir) => this.readSessionMeta(dir),
      this.orphanMaxAgeMs,
      this.options.now().getTime(),
      this.activeChunkWrites,
    );
  }

  private async inspectActiveSessions(root: string, nowMs: number): Promise<InspectedSessionDirs> {
    return inspectActiveSessionDirs(
      uploadsDirPath(root),
      (dir) => this.readSessionMeta(dir),
      this.orphanMaxAgeMs,
      nowMs,
    );
  }

  private async readSessionMeta(sessionDir: string): Promise<UploadSessionMeta | null> {
    const raw = await readJsonObject(join(sessionDir, 'meta.json'));
    return isUploadSessionMeta(raw) ? raw : null;
  }
}

function uploadNotFoundFailure(): TransportFailure {
  return {
    status: 404,
    body: {
      ok: false,
      errorKind: 'precondition',
      reason: 'upload-not-found',
      precondition: { reason: 'upload-not-found' },
    },
  };
}
