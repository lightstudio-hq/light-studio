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
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

import {
  MediaError,
  RAW_IMAGE_FORMATS,
  VARIANT_ENCODER_VERSION,
  readImageMeta,
  renderVariants,
  type ImageMeta,
  type VariantPlan,
} from '@psb/media';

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
} from './chunk-store.js';
import {
  applyImport,
  findVerifiedIndexedAssetBySha,
  scheduleVariantCompletion,
  titleFromFileName,
  type ImportApplyValue,
  type ImportDeps,
  type ImportResult,
} from './import.js';
import { failureOf, ioFailure, usageFailureOf } from './state.js';
import type { TransportFailure, UploadCommitPayload, UploadInitPayload } from './types.js';

export const DEFAULT_MAX_UPLOAD_FILE_BYTES = 104_857_600; // 100 MiB
export const UPLOAD_CHUNK_SIZE = 4_194_304; // 4 MiB
export const UPLOAD_MAX_CONCURRENCY = 3;
export const MIN_FREE_DISK_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const MAX_ACTIVE_UPLOAD_SESSIONS = 100;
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

function isMediaDecodeFailure(failure: ImportResult<unknown>): boolean {
  if (failure.ok || failure.errorKind !== 'env') {
    return false;
  }
  const detail = failure.params?.['stderrTail'];
  if (typeof detail !== 'string') {
    return false;
  }
  return /无法解码图片|不支持的图片格式|派生图失败|unsupported image format|corrupt|hevc|libheif|libde255/iu.test(
    detail,
  );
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
}

export type { ChunkWriteOutcome };

function uploadsDirPath(root: string): string {
  return join(root, '.studio', 'uploads');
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
      if (rel === '.studio/uploads') {
        continue; // 临时上传会话由 reservedBytes 单独计算，不重复计入。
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
  private readonly committing = new Set<string>();
  private initChain: Promise<void> = Promise.resolve();
  private readonly activeChunkWrites = new Map<string, number>();

  constructor(private readonly options: UploadManagerOptions) {
    this.maxUploadFileBytes = options.maxUploadFileBytes ?? DEFAULT_MAX_UPLOAD_FILE_BYTES;
    this.maxStorageBytes = options.maxStorageBytes;
    this.getAvailableDiskBytes = options.getAvailableDiskBytes ?? defaultAvailableDiskBytes;
    this.orphanMaxAgeMs = options.orphanMaxAgeMs ?? DEFAULT_ORPHAN_MAX_AGE_MS;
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
      const active = await this.inspectActiveSessions(root);
      if (active.count >= MAX_ACTIVE_UPLOAD_SESSIONS) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'upload-session-limit' },
        });
      }

      if (this.maxStorageBytes !== undefined) {
        const usedBytes = await computeProjectUsedBytes(root);
        if (usedBytes + active.reservedBytes + bytes > this.maxStorageBytes) {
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
      if (availableBytes - active.reservedBytes - bytes < MIN_FREE_DISK_BYTES) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'insufficient-disk-space' },
        });
      }

      const uploadId = randomBytes(16).toString('hex');
      const nowMs = this.options.now().getTime();
      const sessionDir = join(uploadsDirPath(root), uploadId);
      await mkdir(sessionDir, { recursive: true });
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
      await writeJsonAtomic(join(sessionDir, 'meta.json'), meta);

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
    // 在首个 await 前占坑，避免并发 commit 同时读到 meta 后重复入库与互相删目录。
    this.committing.add(uploadId);
    let sessionExists = false;
    try {
      const meta = await this.readSessionMeta(sessionDir);
      if (meta === null) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'upload-not-found' },
        });
      }
      sessionExists = true;
      // 1. 核验分片齐全且总字节数一致
      const verifiedParts = await verifyChunkPartsComplete(sessionDir, meta, `upload:${uploadId}`);
      if (!verifiedParts.ok) {
        return verifiedParts;
      }

      // 2. 流式拼接并计算最终 SHA-256（禁止整图入内存）
      const assembledFileName = `assembled${meta.ext}`;
      const assembledPath = join(sessionDir, assembledFileName);
      const actualSha256 = await assembleChunksAndHash(sessionDir, meta.totalChunks, assembledPath);

      if (meta.sha256 !== undefined && actualSha256 !== meta.sha256) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'sha256-mismatch' },
        });
      }

      // 3. 真解码校验：拦截改后缀伪造图片或损坏文件
      const assembledBytes = await readFile(assembledPath);
      let decodedMeta: ImageMeta;
      try {
        decodedMeta = await readImageMeta(assembledPath, { sourceBuffer: assembledBytes });
      } catch {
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

      // 3.5. 全格式实测可解码出缩略像素（含损坏 JPEG/PNG/WebP/HEVC/TIFF 及无预览 RAW）
      if (ALLOWED_DECODED_FORMATS.has(decodedMeta.format)) {
        let verifyDir: string | null = null;
        try {
          if (decodedMeta.width <= 0 || decodedMeta.height <= 0) {
            throw new Error('invalid image dimensions');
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
              sourceBuffer: assembledBytes,
            },
            verifyPlan,
          );
        } catch {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'invalid-image' },
          });
        } finally {
          if (verifyDir !== null) {
            await rm(verifyDir, { recursive: true, force: true }).catch(() => undefined);
          }
        }
      }

      // 4. 在 `.lock` 内走标准 `applyImport` 同款入库逻辑（含 EXIF 提取与隔离 Git 记录）
      let applied: ImportResult<ImportApplyValue>;
      try {
        applied = await applyImport(
          root,
          {
            directory: sessionDir,
            files: [assembledFileName],
            titleOverrides: new Map([[assembledPath, titleFromFileName(meta.fileName)]]),
          },
          importDeps,
        );
      } catch (error) {
        if (error instanceof MediaError) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'invalid-image' },
          });
        }
        return ioFailure(error);
      }
      if (!applied.ok) {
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
          scheduleVariantCompletion(root, applied.value.imported);
        }
        return {
          ok: true,
          value: {
            assetId: imported.assetId,
            sha256: imported.sha256,
            originalPath: imported.originalPath,
            workId: imported.workId,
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
            },
          };
        }
      }

      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'invalid-image' },
      });
    } finally {
      // 无论成功、解码失败还是写锁失败，仅在会话真实存在时清理临时分片目录。
      if (sessionExists) {
        await rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
      }
      this.committing.delete(uploadId);
    }
  }

  /** 清理超过 24 小时未更新的孤儿上传目录。 */
  async cleanupOrphans(root: string): Promise<number> {
    return cleanupExpiredSessionDirs(
      uploadsDirPath(root),
      this.committing,
      (dir) => this.readSessionMeta(dir),
      this.orphanMaxAgeMs,
      this.options.now().getTime(),
    );
  }

  private async inspectActiveSessions(
    root: string,
  ): Promise<{ readonly count: number; readonly reservedBytes: number }> {
    return inspectActiveSessionDirs(
      uploadsDirPath(root),
      (dir) => this.readSessionMeta(dir),
      this.orphanMaxAgeMs,
      this.options.now().getTime(),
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
