/**
 * 自托管 `.tar.gz` 完整项目备份 3 步分片上传与安全原子恢复管理器（第 1 批）。
 *
 * 与 `backup-archive.ts` 严格配对：
 * 1. `POST /api/backup/restore/init`：校验 `.tar.gz`/`.tgz` 扩展名、归档体积上限（默认 512 MiB）、
 *    磁盘安全余量与覆盖确认（已有站点未传 `confirmReplace: true` 一律拒绝）；
 * 2. `PUT /api/backup/restore/:restoreId/chunk/:index`：复用四重 CSRF 守卫与 `chunk-store` 流式写盘；
 * 3. `POST /api/backup/restore/:restoreId/commit`：拼接核验 `sha256` → 受限流式 `gunzip` + POSIX ustar/PAX/GNU
 *    tar 解包进隔离 `staged/`（防解压炸弹、禁软硬链/设备节点、严查 `..` 穿越，白名单与 `backup-archive.ts`
 *    共用 `backup-manifest.ts`，仅放行 `project.json`/`.gitignore`/`.gitattributes`/`AGENTS.md`/`content/`/
 *    `assets/originals/`/`.git/`/`blocks/`/`compositions/`/`migrations/`/`.agents/`，
 *    绝不覆盖 `.studio/` 口令与 `.lock`）→ `v2` 结构校验 → 写锁内 `prev/` 备份互换 + 失败自动回退 →
 *    缺 `.git` 时用 `APP_GIT_IDENTITY` 自动建史，并后台触发公开派生图重建。
 */

import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createGunzip } from 'node:zlib';

import { AssetSchema } from '@psb/core-schema';
import {
  APP_GIT_IDENTITY,
  formatCommitMessage,
  gitCommit,
  gitInit,
  runGit,
} from '@psb/git-service';
import {
  ensureProjectLayout,
  isPathWithinRoot,
  isProjectRoot,
  readLockInfo,
  readProjectDocument,
  renameWithRetry,
  rmWithRetry,
  unlinkWithRetry,
  withProjectLock,
} from '@psb/project-io';
import { toLockSnapshot } from '@psb/skill-cli';

import {
  BACKUP_ALLOWED_DIR_PREFIXES,
  BACKUP_ALLOWED_EXACT_FILES,
  BACKUP_ALLOWED_TOP_DIRS,
  BACKUP_GIT_TRACK_PATHS,
} from './backup-manifest.js';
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
  waitForStreamClose,
  writeJsonAtomic,
  type ChunkWriteOutcome,
} from './chunk-store.js';
import {
  scheduleVariantCompletion,
  type ImportedAsset,
  type VariantCompletionManager,
} from './import.js';
import {
  DEFAULT_PROJECT_GITATTRIBUTES,
  DEFAULT_PROJECT_GITIGNORE,
  type ServerLifecycleMutex,
} from './server-init.js';
import {
  failureOf,
  ioFailure,
  usageFailureOf,
  type ServiceResult,
  type StudioService,
} from './state.js';
import type { EventHub, TaskKind } from './tasks.js';
import type {
  BackupRestoreCommitPayload,
  BackupRestoreInitPayload,
  TransportFailure,
} from './types.js';

export const RESTORE_CHUNK_SIZE = 4_194_304; // 4 MiB（稳居 Nginx 16m 单片限额之内）
export const RESTORE_MAX_CONCURRENCY = 2;
export const DEFAULT_MAX_RESTORE_ARCHIVE_BYTES = 512 * 1024 * 1024; // 512 MiB
export const DEFAULT_MAX_RESTORE_EXTRACTED_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const MAX_RESTORE_ENTRIES = 50_000;
export const MAX_ACTIVE_RESTORE_SESSIONS = 10;
const MIN_RESTORE_RESERVE_DISK_BYTES = 256 * 1024 * 1024; // 256 MiB 兜底余量
const MAX_TAR_METADATA_BLOCK_BYTES = 64 * 1024;
const TAR_BLOCK_SIZE = 512;

interface RestoreSessionMeta {
  readonly version: 1;
  readonly status: 'uploading';
  readonly restoreId: string;
  readonly fileName: string;
  readonly bytes: number;
  readonly chunkSize: number;
  readonly totalChunks: number;
  readonly sha256?: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface BackupRestoreManagerOptions {
  readonly now: () => Date;
  readonly maxRestoreArchiveBytes?: number;
  readonly maxRestoreExtractedBytes?: number;
  readonly getAvailableDiskBytes?: (dir: string) => Promise<number>;
  readonly orphanMaxAgeMs?: number;
  readonly onBeforeSwap?: () => void | Promise<void>;
  readonly onAfterSwap?: (root: string, restored: boolean) => void | Promise<void>;
}

class RestoreValidationError extends Error {
  constructor(
    readonly reason: 'invalid-archive' | 'invalid-archive-entry' | 'archive-too-large',
    detail: string,
  ) {
    super(detail);
    this.name = 'RestoreValidationError';
  }
}

function restoreUploadsDirPath(root: string): string {
  return join(root, '.studio', 'restore-uploads');
}

function isRestoreSessionMeta(value: unknown): value is RestoreSessionMeta {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return (
    rec['version'] === 1 &&
    rec['status'] === 'uploading' &&
    typeof rec['restoreId'] === 'string' &&
    typeof rec['fileName'] === 'string' &&
    typeof rec['bytes'] === 'number' &&
    typeof rec['chunkSize'] === 'number' &&
    typeof rec['totalChunks'] === 'number' &&
    typeof rec['createdAtMs'] === 'number' &&
    typeof rec['updatedAtMs'] === 'number'
  );
}

function restoreNotFoundFailure(): TransportFailure {
  return {
    status: 404,
    body: {
      ok: false,
      errorKind: 'precondition',
      reason: 'restore-not-found',
      precondition: { reason: 'restore-not-found' },
    },
  };
}

function isAllowedBackupFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.tar.gz') || lower.endsWith('.tgz');
}

function readNullTerminatedUtf8(buf: Buffer): string {
  const zero = buf.indexOf(0);
  return buf.subarray(0, zero >= 0 ? zero : buf.length).toString('utf8');
}

function parseTarNumber(field: Buffer): number {
  if ((field[0] ?? 0) & 0x80) {
    // GNU base-256 大整型支持（仅非负值）
    if ((field[0] ?? 0) & 0x40) {
      return -1;
    }
    let val = BigInt((field[0] ?? 0) & 0x3f);
    for (let i = 1; i < field.length; i += 1) {
      val = (val << 8n) + BigInt(field[i] ?? 0);
    }
    if (val > BigInt(Number.MAX_SAFE_INTEGER)) {
      return -1;
    }
    return Number(val);
  }
  const raw = readNullTerminatedUtf8(field).trim();
  if (raw === '') {
    return 0;
  }
  if (!/^[0-7]+$/u.test(raw)) {
    return -1;
  }
  const parsed = Number.parseInt(raw, 8);
  return Number.isSafeInteger(parsed) ? parsed : -1;
}

function verifyTarChecksum(header: Buffer): boolean {
  const expected = parseTarNumber(header.subarray(148, 156));
  if (expected < 0) {
    return false;
  }
  let unsignedSum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    const byte = i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0);
    unsignedSum += byte;
  }
  return expected === unsignedSum;
}

function parsePaxRecords(data: Buffer): { path?: string; size?: number } {
  const result: { path?: string; size?: number } = {};
  // 严格按 UTF-8 字节偏移解析 PAX 记录
  let bytePos = 0;
  while (bytePos < data.length) {
    const sp = data.indexOf(0x20, bytePos);
    if (sp <= bytePos) {
      throw new RestoreValidationError('invalid-archive', 'PAX 记录缺少长度分隔');
    }
    const lenStr = data.subarray(bytePos, sp).toString('ascii');
    const recBytes = Number.parseInt(lenStr, 10);
    if (!Number.isInteger(recBytes) || recBytes <= 0 || bytePos + recBytes > data.length) {
      throw new RestoreValidationError('invalid-archive', 'PAX 记录长度越界');
    }
    const rec = data.subarray(sp + 1, bytePos + recBytes);
    const nlRemoved =
      rec.length > 0 && rec[rec.length - 1] === 0x0a ? rec.subarray(0, rec.length - 1) : rec;
    const eq = nlRemoved.indexOf(0x3d);
    if (eq > 0) {
      const key = nlRemoved.subarray(0, eq).toString('utf8');
      const val = nlRemoved.subarray(eq + 1).toString('utf8');
      if (key === 'path') {
        result.path = val;
      } else if (key === 'size') {
        const parsedSize = Number(val);
        if (!Number.isInteger(parsedSize) || parsedSize < 0) {
          throw new RestoreValidationError('invalid-archive', 'PAX size 非法');
        }
        result.size = parsedSize;
      }
    }
    bytePos += recBytes;
  }
  return result;
}

const ALLOWED_DIR_PREFIXES = BACKUP_ALLOWED_DIR_PREFIXES;
const ALLOWED_TOP_DIRS = BACKUP_ALLOWED_TOP_DIRS;
const ALLOWED_EXACT_FILES = BACKUP_ALLOWED_EXACT_FILES;
const CLEAN_GIT_CONFIG =
  '[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = false\n\tlogallrefupdates = true\n';

function normalizeGitPathForCheck(rel: string): string {
  return rel
    .split('/')
    .map((segment) => segment.replace(/[. ]+$/u, '').toLowerCase())
    .join('/');
}

function isExactSafeSampleHook(rel: string): boolean {
  return (
    rel.startsWith('.git/hooks/') &&
    rel.endsWith('.sample') &&
    !rel.slice('.git/hooks/'.length).includes('/')
  );
}

function isSkippedGitArchiveEntry(rel: string, isDir: boolean): boolean {
  if (isDir) {
    return rel === '.git/hooks';
  }
  return rel === '.git/config' || isExactSafeSampleHook(rel);
}

function isForbiddenGitPath(norm: string, isDir: boolean): boolean {
  if (norm === '.git/config' && isDir) {
    return true;
  }
  return (
    norm === '.git/config.worktree' ||
    norm.startsWith('.git/config.worktree/') ||
    norm === '.git/modules' ||
    norm.startsWith('.git/modules/') ||
    norm === '.git/info/grafts' ||
    norm.startsWith('.git/info/grafts/') ||
    norm === '.git/info/attributes' ||
    norm.startsWith('.git/info/attributes/') ||
    norm === '.git/commondir' ||
    norm.startsWith('.git/commondir/') ||
    norm === '.git/gitdir' ||
    norm.startsWith('.git/gitdir/') ||
    norm === '.git/objects/info/alternates' ||
    norm.startsWith('.git/objects/info/alternates/')
  );
}

function assertSafeGitArchiveEntry(rel: string, isDir: boolean): void {
  if (!rel.toLowerCase().startsWith('.git/')) {
    return;
  }
  const norm = normalizeGitPathForCheck(rel);
  if (isForbiddenGitPath(norm, isDir)) {
    throw new RestoreValidationError('invalid-archive-entry', `禁止的 Git 内部路径：${rel}`);
  }
  // 拦截大小写或尾随点/空格伪造的 .git/config、.git/hooks（Windows 文件系统不区分大小写且裁剪尾随点/空格）。
  if (norm === '.git/config' && rel !== '.git/config') {
    throw new RestoreValidationError('invalid-archive-entry', `禁止的 Git 内部路径：${rel}`);
  }
  if (norm === '.git/hooks' && (!isDir || rel !== '.git/hooks')) {
    throw new RestoreValidationError('invalid-archive-entry', `禁止的 Git 钩子路径：${rel}`);
  }
  if (norm.startsWith('.git/hooks/')) {
    if (isDir || !isExactSafeSampleHook(rel)) {
      throw new RestoreValidationError('invalid-archive-entry', `禁止的 Git 钩子文件：${rel}`);
    }
  }
}

function normalizeAndWhitelistEntryPath(rawPath: string, isDir: boolean): string {
  if (rawPath.includes('\0') || rawPath.includes('\\') || rawPath.startsWith('/')) {
    throw new RestoreValidationError('invalid-archive-entry', `非法路径：${rawPath}`);
  }
  if (/^[A-Za-z]:/u.test(rawPath)) {
    throw new RestoreValidationError('invalid-archive-entry', `非法盘符路径：${rawPath}`);
  }

  let normalized = rawPath.replace(/^(?:\.\/)+/u, '');
  if (isDir) {
    normalized = normalized.replace(/\/+$/u, '');
  }
  if (normalized === '' || normalized === '.') {
    if (!isDir) {
      throw new RestoreValidationError('invalid-archive-entry', `无效文件路径：${rawPath}`);
    }
    return '';
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new RestoreValidationError('invalid-archive-entry', `越界路径段：${rawPath}`);
    }
  }
  const joined = segments.join('/');
  if (isDir) {
    if (
      ALLOWED_TOP_DIRS.has(joined) ||
      ALLOWED_DIR_PREFIXES.some((prefix) => joined.startsWith(prefix))
    ) {
      assertSafeGitArchiveEntry(joined, true);
      return joined;
    }
    throw new RestoreValidationError('invalid-archive-entry', `禁止的目录：${joined}`);
  }

  if (
    ALLOWED_EXACT_FILES.has(joined) ||
    ALLOWED_DIR_PREFIXES.some((prefix) => joined.startsWith(prefix))
  ) {
    assertSafeGitArchiveEntry(joined, false);
    return joined;
  }
  throw new RestoreValidationError('invalid-archive-entry', `不在恢复白名单内的文件：${joined}`);
}

/**
 * 基于流式缓冲的 tar 块顺序读取器，强制限制最大解压字节数。
 */
class TarStreamReader {
  private readonly iterator: AsyncIterator<Buffer>;
  private chunks: Buffer[] = [];
  private bufferedLen = 0;
  private eof = false;
  private decompressedBytes = 0;

  constructor(
    source: AsyncIterable<Buffer>,
    private readonly maxExtractedBytes: number,
  ) {
    this.iterator = source[Symbol.asyncIterator]();
  }

  private async pullMore(): Promise<boolean> {
    if (this.eof) {
      return false;
    }
    const next = await this.iterator.next();
    if (next.done === true) {
      this.eof = true;
      return false;
    }
    const buf = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
    if (buf.length === 0) {
      return this.pullMore();
    }
    this.decompressedBytes += buf.length;
    if (this.decompressedBytes > this.maxExtractedBytes) {
      throw new RestoreValidationError('archive-too-large', '解压体积超出允许上限');
    }
    this.chunks.push(buf);
    this.bufferedLen += buf.length;
    return true;
  }

  private consumeFromQueue(maxBytes: number): Buffer {
    if (this.bufferedLen === 0 || maxBytes <= 0) {
      return Buffer.alloc(0);
    }
    const first = this.chunks[0]!;
    if (first.length <= maxBytes) {
      this.chunks.shift();
      this.bufferedLen -= first.length;
      return first;
    }
    const slice = first.subarray(0, maxBytes);
    this.chunks[0] = first.subarray(maxBytes);
    this.bufferedLen -= maxBytes;
    return slice;
  }

  async readExact(n: number, allowCleanZeroEof = false): Promise<Buffer | null> {
    while (this.bufferedLen < n) {
      const ok = await this.pullMore();
      if (!ok) {
        if (allowCleanZeroEof && this.bufferedLen === 0) {
          return null;
        }
        throw new RestoreValidationError('invalid-archive', 'tar 归档提前结束');
      }
    }
    const parts: Buffer[] = [];
    let need = n;
    while (need > 0) {
      const piece = this.consumeFromQueue(need);
      parts.push(piece);
      need -= piece.length;
    }
    return parts.length === 1 ? parts[0]! : Buffer.concat(parts, n);
  }

  async pipeExactToFile(n: number, outPath: string): Promise<void> {
    const out = createWriteStream(outPath);
    const errState: { outErr: Error | null; onOutErr: ((err: Error) => void) | null } = {
      outErr: null,
      onOutErr: null,
    };
    out.once('error', (err: unknown) => {
      const normalized = err instanceof Error ? err : new Error(String(err));
      errState.outErr = normalized;
      errState.onOutErr?.(normalized);
    });
    const waitDrain = (): Promise<void> =>
      new Promise<void>((resolveDrain, rejectDrain) => {
        if (errState.outErr !== null) {
          rejectDrain(errState.outErr);
          return;
        }
        const handleDrain = (): void => {
          errState.onOutErr = null;
          resolveDrain();
        };
        errState.onOutErr = (err: Error) => {
          out.off('drain', handleDrain);
          rejectDrain(err);
        };
        out.once('drain', handleDrain);
      });
    const throwIfOutError = (): void => {
      const err = errState.outErr;
      if (err !== null) {
        throw err;
      }
    };
    let remaining = n;
    try {
      while (remaining > 0) {
        throwIfOutError();
        if (this.bufferedLen === 0) {
          const ok = await this.pullMore();
          if (!ok) {
            throw new RestoreValidationError('invalid-archive', 'tar 文件内容被截断');
          }
        }
        const piece = this.consumeFromQueue(remaining);
        remaining -= piece.length;
        if (!out.write(piece)) {
          await waitDrain();
        }
      }
      throwIfOutError();
      await new Promise<void>((resolveEnd, rejectEnd) => {
        if (errState.outErr !== null) {
          rejectEnd(errState.outErr);
          return;
        }
        errState.onOutErr = rejectEnd;
        out.end(() => {
          errState.onOutErr = null;
          resolveEnd();
        });
      });
      await waitForStreamClose(out);
      throwIfOutError();
    } catch (error) {
      if (!out.closed) {
        out.destroy();
        await waitForStreamClose(out);
      }
      throw error;
    }
  }

  async discardExact(n: number): Promise<void> {
    let remaining = n;
    while (remaining > 0) {
      if (this.bufferedLen === 0) {
        const ok = await this.pullMore();
        if (!ok) {
          throw new RestoreValidationError('invalid-archive', 'tar 填充块被截断');
        }
      }
      const piece = this.consumeFromQueue(remaining);
      remaining -= piece.length;
    }
  }
}

async function extractSafeTarGz(
  archivePath: string,
  stagedDir: string,
  maxExtractedBytes: number,
): Promise<{ readonly restoredFiles: number }> {
  await mkdir(stagedDir, { recursive: true });
  const fileStream = createReadStream(archivePath);
  const gunzip = createGunzip();
  fileStream.on('error', (err) => gunzip.destroy(err));
  fileStream.pipe(gunzip);

  const reader = new TarStreamReader(gunzip, maxExtractedBytes);
  let restoredFiles = 0;
  let entriesSeen = 0;
  let pendingPax: { path?: string; size?: number } = {};
  let pendingGnuLongName: string | null = null;

  try {
    for (;;) {
      const header = await reader.readExact(TAR_BLOCK_SIZE, true);
      if (header === null || header.every((byte) => byte === 0)) {
        break;
      }
      if (!verifyTarChecksum(header)) {
        throw new RestoreValidationError('invalid-archive', 'tar 头校验和失败');
      }

      const rawTypeByte = header[156] ?? 0;
      const typeFlag = rawTypeByte === 0 ? '0' : String.fromCharCode(rawTypeByte);
      const rawSize = parseTarNumber(header.subarray(124, 136));
      if (rawSize < 0) {
        throw new RestoreValidationError('invalid-archive', 'tar 条目长度字段无效');
      }
      entriesSeen += 1;
      if (entriesSeen > MAX_RESTORE_ENTRIES) {
        throw new RestoreValidationError('archive-too-large', '归档条目数过多');
      }
      const padBytes = (TAR_BLOCK_SIZE - (rawSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;

      if (typeFlag === 'x') {
        if (rawSize > MAX_TAR_METADATA_BLOCK_BYTES) {
          throw new RestoreValidationError('invalid-archive', 'PAX 元数据块过大');
        }
        const paxData = (await reader.readExact(rawSize)) ?? Buffer.alloc(0);
        await reader.discardExact(padBytes);
        pendingPax = { ...pendingPax, ...parsePaxRecords(paxData) };
        continue;
      }

      if (typeFlag === 'g') {
        if (rawSize > MAX_TAR_METADATA_BLOCK_BYTES) {
          throw new RestoreValidationError('invalid-archive', '全局 PAX 元数据块过大');
        }
        await reader.discardExact(rawSize + padBytes);
        continue;
      }

      if (typeFlag === 'L') {
        if (rawSize > MAX_TAR_METADATA_BLOCK_BYTES) {
          throw new RestoreValidationError('invalid-archive', 'GNU LongName 元数据块过大');
        }
        const nameData = (await reader.readExact(rawSize)) ?? Buffer.alloc(0);
        await reader.discardExact(padBytes);
        pendingGnuLongName = readNullTerminatedUtf8(nameData);
        continue;
      }

      if (typeFlag !== '0' && typeFlag !== '5') {
        throw new RestoreValidationError(
          'invalid-archive-entry',
          `不允许的 tar 条目类型：${typeFlag}`,
        );
      }

      const name = readNullTerminatedUtf8(header.subarray(0, 100));
      const prefix = readNullTerminatedUtf8(header.subarray(345, 500));
      const ustarPath = prefix !== '' ? `${prefix}/${name}` : name;
      const effectivePath = pendingPax.path ?? pendingGnuLongName ?? ustarPath;
      const effectiveSize = pendingPax.size ?? rawSize;
      pendingPax = {};
      pendingGnuLongName = null;

      const isDir = typeFlag === '5';
      const rel = normalizeAndWhitelistEntryPath(effectivePath, isDir);
      if (isSkippedGitArchiveEntry(rel, isDir)) {
        if (effectiveSize > 0) {
          await reader.discardExact(
            effectiveSize + ((TAR_BLOCK_SIZE - (effectiveSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE),
          );
        }
        continue;
      }
      if (isDir) {
        if (effectiveSize > 0) {
          await reader.discardExact(
            effectiveSize + ((TAR_BLOCK_SIZE - (effectiveSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE),
          );
        }
        if (rel !== '') {
          const targetDir = resolve(stagedDir, ...rel.split('/'));
          if (!isInside(stagedDir, targetDir)) {
            throw new RestoreValidationError('invalid-archive-entry', rel);
          }
          await mkdir(targetDir, { recursive: true });
        }
        continue;
      }

      const destPath = resolve(stagedDir, ...rel.split('/'));
      if (!isInside(stagedDir, destPath)) {
        throw new RestoreValidationError('invalid-archive-entry', rel);
      }
      const parentDir = resolve(destPath, '..');
      await mkdir(parentDir, { recursive: true });

      const existing = await lstat(destPath).catch(() => null);
      if (existing !== null && existing.isSymbolicLink()) {
        throw new RestoreValidationError('invalid-archive-entry', rel);
      }

      await reader.pipeExactToFile(effectiveSize, destPath);
      const effectivePad = (TAR_BLOCK_SIZE - (effectiveSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
      if (effectivePad > 0) {
        await reader.discardExact(effectivePad);
      }
      restoredFiles += 1;
    }
  } finally {
    fileStream.destroy();
    gunzip.destroy();
    await waitForStreamClose(fileStream);
  }

  return { restoredFiles };
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function isSafeOriginalRelativePath(root: string, relPath: string): boolean {
  if (
    relPath.length === 0 ||
    relPath.includes('\0') ||
    relPath.includes('\\') ||
    relPath.startsWith('/') ||
    isAbsolute(relPath)
  ) {
    return false;
  }
  const segments = relPath.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return false;
  }
  if (segments[0] !== 'assets' || segments[1] !== 'originals' || segments.length < 3) {
    return false;
  }
  const originalsRoot = resolve(root, 'assets', 'originals');
  const resolved = resolve(root, ...segments);
  const rel = relative(originalsRoot, resolved);
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel);
}

async function readImportedAssetsForDerivation(root: string): Promise<ImportedAsset[]> {
  try {
    const raw: unknown = JSON.parse(await readFile(join(root, 'content', 'assets.json'), 'utf8'));
    if (!Array.isArray(raw)) {
      return [];
    }
    const items: ImportedAsset[] = [];
    for (const entry of raw) {
      const parsed = AssetSchema.safeParse(entry);
      if (!parsed.success) {
        continue;
      }
      if (!isSafeOriginalRelativePath(root, parsed.data.originalPath)) {
        continue;
      }
      items.push({
        assetId: parsed.data.id,
        sha256: parsed.data.sha256,
        originalPath: parsed.data.originalPath,
        workId: null,
      });
    }
    return items;
  } catch {
    return [];
  }
}

async function isValidGitRepository(root: string): Promise<boolean> {
  const gitDir = join(root, '.git');
  const gitDirInfo = await stat(gitDir).catch(() => null);
  if (gitDirInfo === null || !gitDirInfo.isDirectory()) {
    return false;
  }
  const headPath = join(gitDir, 'HEAD');
  const headInfo = await stat(headPath).catch(() => null);
  if (headInfo === null || !headInfo.isFile() || headInfo.size <= 0) {
    return false;
  }
  const headText = (await readFile(headPath, 'utf8').catch(() => '')).trim();
  if (!/^(?:ref:\s*refs\/\S+|[0-9a-f]{40,64})$/iu.test(headText)) {
    return false;
  }
  const objectsInfo = await stat(join(gitDir, 'objects')).catch(() => null);
  const refsInfo = await stat(join(gitDir, 'refs')).catch(() => null);
  if (
    objectsInfo === null ||
    !objectsInfo.isDirectory() ||
    refsInfo === null ||
    !refsInfo.isDirectory()
  ) {
    return false;
  }
  await writeFile(join(gitDir, 'config'), CLEAN_GIT_CONFIG, 'utf8');
  const probe = await runGit(root, ['rev-parse', '--git-dir']).catch(() => null);
  if (probe === null || probe.exitCode !== 0) {
    return false;
  }
  return resolve(root, probe.stdout.trim()) === resolve(gitDir);
}

export class BackupRestoreManager {
  private readonly maxRestoreArchiveBytes: number;
  private readonly maxRestoreExtractedBytes: number;
  private readonly getAvailableDiskBytes: (dir: string) => Promise<number>;
  private readonly orphanMaxAgeMs: number;
  private readonly committing = new Set<string>();
  private readonly activeChunkWrites = new Map<string, number>();
  private initChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: BackupRestoreManagerOptions) {
    this.maxRestoreArchiveBytes =
      options.maxRestoreArchiveBytes ?? DEFAULT_MAX_RESTORE_ARCHIVE_BYTES;
    this.maxRestoreExtractedBytes =
      options.maxRestoreExtractedBytes ?? DEFAULT_MAX_RESTORE_EXTRACTED_BYTES;
    this.getAvailableDiskBytes = options.getAvailableDiskBytes ?? defaultAvailableDiskBytes;
    this.orphanMaxAgeMs = options.orphanMaxAgeMs ?? DEFAULT_ORPHAN_MAX_AGE_MS;
  }

  async initRestore(options: {
    readonly root: string;
    readonly hasProject: boolean;
    readonly runningTaskKind: TaskKind | null;
    readonly body: unknown;
  }): Promise<ServiceResult<BackupRestoreInitPayload>> {
    if (options.runningTaskKind !== null) {
      return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
    }
    if (typeof options.body !== 'object' || options.body === null || Array.isArray(options.body)) {
      return usageFailureOf('body', 'object', typeof options.body);
    }
    const rec = options.body as Record<string, unknown>;
    const fileName = rec['fileName'];
    const bytes = rec['bytes'];
    const totalChunks = rec['totalChunks'];
    const chunkSize = rec['chunkSize'];
    const sha256 = rec['sha256'];
    const confirmReplace = rec['confirmReplace'];

    if (typeof fileName !== 'string' || !isSafeSingleFileName(fileName)) {
      return usageFailureOf(
        'fileName',
        '安全的备份文件名（不含路径分隔符）',
        describeUnknownValue(fileName),
      );
    }
    if (!isAllowedBackupFileName(fileName)) {
      return usageFailureOf('fileName', '仅支持 .tar.gz / .tgz 备份归档', fileName);
    }
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1) {
      return usageFailureOf('bytes', '正整数字节数', describeUnknownValue(bytes));
    }
    if (bytes > this.maxRestoreArchiveBytes) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'file-too-large' },
      });
    }
    if (
      typeof chunkSize !== 'number' ||
      !Number.isInteger(chunkSize) ||
      chunkSize < 1 ||
      chunkSize > RESTORE_CHUNK_SIZE
    ) {
      return usageFailureOf(
        'chunkSize',
        `1..${String(RESTORE_CHUNK_SIZE)} 之间的整数`,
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
    }

    if (confirmReplace !== undefined && typeof confirmReplace !== 'boolean') {
      return usageFailureOf(
        'confirmReplace',
        'boolean | undefined',
        describeUnknownValue(confirmReplace),
      );
    }
    if (options.hasProject && confirmReplace !== true) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'confirm-replace-required' },
      });
    }

    return this.runInitSerialized(async () => {
      const nowMs = this.options.now().getTime();
      const baseDir = restoreUploadsDirPath(options.root);
      const active = await inspectActiveSessionDirs(
        baseDir,
        (dir) => this.readSessionMeta(dir),
        this.orphanMaxAgeMs,
        nowMs,
      );
      if (active.count >= MAX_ACTIVE_RESTORE_SESSIONS) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'upload-session-limit' },
        });
      }

      const peerUploads = await inspectActiveSessionDirs(
        join(options.root, '.studio', 'uploads'),
        async (dir) => {
          const raw = await readJsonObject(join(dir, 'meta.json'));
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
        this.orphanMaxAgeMs,
        nowMs,
      );

      let availableBytes: number;
      try {
        await mkdir(options.root, { recursive: true });
        availableBytes = await this.getAvailableDiskBytes(options.root);
      } catch (error) {
        return ioFailure(error);
      }
      const minRequired = bytes + this.maxRestoreExtractedBytes + MIN_RESTORE_RESERVE_DISK_BYTES;
      const reservedDisk =
        active.diskReservedBytes +
        active.orphanDiskBytes +
        peerUploads.diskReservedBytes +
        peerUploads.orphanDiskBytes;
      if (availableBytes - reservedDisk - bytes < minRequired) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'insufficient-disk-space' },
        });
      }

      const restoreId = randomBytes(16).toString('hex');
      const sessionDir = join(baseDir, restoreId);
      const meta: RestoreSessionMeta = {
        version: 1,
        status: 'uploading',
        restoreId,
        fileName,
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
          restoreId,
          chunkSize,
          maxConcurrency: RESTORE_MAX_CONCURRENCY,
        },
      };
    });
  }

  /** `DELETE /api/backup/restore/:restoreId`：取消未提交的恢复会话并立即释放分片配额。 */
  async cancelRestore(
    root: string,
    restoreId: string,
  ): Promise<ServiceResult<{ readonly restoreId: string; readonly cancelled: boolean }>> {
    if (!UPLOAD_ID_PATTERN.test(restoreId)) {
      return { ok: true, value: { restoreId, cancelled: false } };
    }
    if (this.committing.has(restoreId) || (this.activeChunkWrites.get(restoreId) ?? 0) > 0) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'restore-commit-in-progress' },
      });
    }
    const baseDir = restoreUploadsDirPath(root);
    const sessionDir = join(baseDir, restoreId);
    if (!isPathWithinRoot(baseDir, sessionDir)) {
      return { ok: true, value: { restoreId, cancelled: false } };
    }
    this.committing.add(restoreId);
    try {
      const info = await stat(sessionDir).catch(() => null);
      if (info === null || !info.isDirectory()) {
        return { ok: true, value: { restoreId, cancelled: false } };
      }
      try {
        await rmWithRetry(sessionDir, { recursive: true, force: true });
      } catch (error) {
        return ioFailure(error);
      }
      return { ok: true, value: { restoreId, cancelled: true } };
    } finally {
      this.committing.delete(restoreId);
    }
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
    restoreId: string,
    rawIndex: string,
    req: IncomingMessage,
  ): Promise<ChunkWriteOutcome> {
    const sessionDir = join(restoreUploadsDirPath(root), restoreId);
    return streamChunkToPartFile({
      sessionId: restoreId,
      rawIndex,
      sessionDir,
      readMeta: () => this.readSessionMeta(sessionDir),
      committing: this.committing,
      activeChunkWrites: this.activeChunkWrites,
      orphanMaxAgeMs: this.orphanMaxAgeMs,
      nowMs: this.options.now().getTime(),
      req,
      notFoundFailure: restoreNotFoundFailure,
    });
  }

  async commitRestore(options: {
    readonly root: string;
    readonly restoreId: string;
    readonly body: unknown;
    readonly service: StudioService;
    readonly hub: EventHub;
    readonly mutex: ServerLifecycleMutex;
    readonly variantCompletion?: VariantCompletionManager;
  }): Promise<ServiceResult<BackupRestoreCommitPayload>> {
    let confirmReplace = false;
    if (options.body !== undefined) {
      if (
        typeof options.body !== 'object' ||
        options.body === null ||
        Array.isArray(options.body)
      ) {
        return usageFailureOf('body', '{ confirmReplace?: boolean } 或省略', typeof options.body);
      }
      const rec = options.body as Record<string, unknown>;
      for (const key of Object.keys(rec)) {
        if (key !== 'confirmReplace') {
          return usageFailureOf('body', '{ confirmReplace?: boolean }', key);
        }
      }
      if (rec['confirmReplace'] !== undefined) {
        if (typeof rec['confirmReplace'] !== 'boolean') {
          return usageFailureOf(
            'confirmReplace',
            'boolean',
            describeUnknownValue(rec['confirmReplace']),
          );
        }
        confirmReplace = rec['confirmReplace'];
      }
    }

    if (!UPLOAD_ID_PATTERN.test(options.restoreId)) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'restore-not-found' },
      });
    }
    if (
      this.committing.has(options.restoreId) ||
      (this.activeChunkWrites.get(options.restoreId) ?? 0) > 0
    ) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'restore-commit-in-progress' },
      });
    }

    const sessionDir = join(restoreUploadsDirPath(options.root), options.restoreId);
    // 在首个 await 前同步占位，彻底消除并发 commitRestore TOCTOU 窗口（V-30）。
    this.committing.add(options.restoreId);
    let sessionExists = false;
    let preserveSessionForRetry = false;
    let archivePath: string | null = null;
    let stagedDir: string | null = null;
    try {
      let meta: RestoreSessionMeta | null;
      try {
        meta = await this.readSessionMeta(sessionDir);
      } catch (error) {
        return ioFailure(error);
      }
      if (meta === null) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'restore-not-found' },
        });
      }
      sessionExists = true;
      if (this.options.now().getTime() - meta.updatedAtMs > this.orphanMaxAgeMs) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'restore-not-found' },
        });
      }

      const verifiedParts = await verifyChunkPartsComplete(
        sessionDir,
        meta,
        `restore:${options.restoreId}`,
      );
      if (!verifiedParts.ok) {
        return verifiedParts;
      }

      archivePath = join(sessionDir, 'archive.tar.gz');
      stagedDir = join(sessionDir, 'staged');
      // 将解压与校验串行化在生命周期互斥锁内，防止并发恢复请求叠加占用磁盘空间。
      return await options.mutex.run(async () => {
        if (options.service.runningTaskKind !== null) {
          preserveSessionForRetry = true;
          return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
        }

        const hasExisting = (await isProjectRoot(options.root)) || options.service.root !== null;
        if (hasExisting && !confirmReplace) {
          preserveSessionForRetry = true;
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'confirm-replace-required' },
          });
        }

        let actualSha: string;
        try {
          actualSha = await assembleChunksAndHash(sessionDir, meta.totalChunks, archivePath!);
        } catch (error) {
          return ioFailure(error);
        }
        if (meta.sha256 !== undefined && actualSha !== meta.sha256) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'sha256-mismatch' },
          });
        }

        await rmWithRetry(stagedDir!, { recursive: true, force: true }).catch(() => undefined);
        let restoredFiles = 0;
        try {
          const extracted = await extractSafeTarGz(
            archivePath!,
            stagedDir!,
            this.maxRestoreExtractedBytes,
          );
          restoredFiles = extracted.restoredFiles;
        } catch (error) {
          if (error instanceof RestoreValidationError) {
            return failureOf({
              errorKind: 'precondition',
              precondition: { reason: error.reason },
            });
          }
          const errCode = (error as NodeJS.ErrnoException).code;
          if (errCode !== undefined) {
            return ioFailure(error);
          }
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'invalid-archive' },
          });
        }

        // 预校验 staged 是否为合法 v2 摄影项目
        const stagedProj = await readProjectDocument(stagedDir!).catch(() => null);
        if (stagedProj === null || !stagedProj.ok || stagedProj.value.kind !== 'v2') {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'invalid-archive' },
          });
        }
        const stagedContentInfo = await stat(join(stagedDir!, 'content')).catch(() => null);
        if (stagedContentInfo === null || !stagedContentInfo.isDirectory()) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'invalid-archive' },
          });
        }
        const siteName = stagedProj.value.value.site.name;
        // 将旧目录暂存区置于 sessionDir 之外，确保恢复失败且回退也受阻时不会在 finally 里误删旧站点。
        const prevDir = join(options.root, '.studio', `restore-prev-${options.restoreId}`);

        try {
          await mkdir(options.root, { recursive: true });
        } catch (error) {
          return ioFailure(error);
        }
        await this.options.onBeforeSwap?.();
        let restoreSucceeded = false;
        try {
          // 恢复时旧 project.json 可能已损坏，直接用原子 .lock 互斥（staged v2 已严格校验），避免被旧版本门死锁。
          const locked = await withProjectLock(
            options.root,
            { appVersion: options.service.appVersion, mode: 'process' },
            async (): Promise<ServiceResult<BackupRestoreCommitPayload>> => {
              await mkdir(prevDir, { recursive: true });
              const movedToPrev: string[] = [];
              const addedToRoot = new Set<string>();
              let swapSucceeded = false;

              const recordNewlyCreatedEntries = async (
                before: ReadonlySet<string>,
              ): Promise<void> => {
                const after = await readdir(options.root).catch(() => []);
                for (const name of after) {
                  if (name !== '.studio' && name !== '.lock' && !before.has(name)) {
                    addedToRoot.add(name);
                  }
                }
              };

              const rollbackSwap = async (): Promise<readonly string[]> => {
                for (const name of addedToRoot) {
                  if (name === '.studio' || name === '.lock') {
                    continue;
                  }
                  await rm(join(options.root, name), { recursive: true, force: true }).catch(
                    () => undefined,
                  );
                }
                const rollbackFailures: string[] = [];
                for (const prevName of movedToPrev) {
                  try {
                    await renameWithRetry(join(prevDir, prevName), join(options.root, prevName));
                  } catch (restoreError) {
                    const detail =
                      restoreError instanceof Error ? restoreError.message : String(restoreError);
                    rollbackFailures.push(`${prevName}: ${detail}`);
                  }
                }
                return rollbackFailures;
              };

              const finishRollback = async (
                originalError: ServiceResult<never>,
              ): Promise<ServiceResult<never>> => {
                const failures = await rollbackSwap();
                if (failures.length === 0) {
                  await rmWithRetry(prevDir, { recursive: true, force: true }).catch(
                    () => undefined,
                  );
                  return originalError;
                }
                return ioFailure(
                  new Error(
                    `备份恢复失败，且部分旧文件暂存于 ${prevDir} 未能自动迁回：${failures.join('；')}`,
                  ),
                );
              };

              try {
                const rootEntries = await readdir(options.root).catch(() => []);
                for (const entry of rootEntries) {
                  if (entry === '.studio' || entry === '.lock') {
                    continue;
                  }
                  await renameWithRetry(join(options.root, entry), join(prevDir, entry));
                  movedToPrev.push(entry);
                }

                const stagedEntries = (await readdir(stagedDir!)).filter(
                  (name) => name !== '.studio' && name !== '.lock',
                );
                stagedEntries.sort((a, b) =>
                  a === '.git' ? 1 : b === '.git' ? -1 : a.localeCompare(b, 'en'),
                );
                for (const entry of stagedEntries) {
                  await renameWithRetry(join(stagedDir!, entry), join(options.root, entry));
                  addedToRoot.add(entry);
                }

                const beforeLayout = new Set(await readdir(options.root).catch(() => []));
                await ensureProjectLayout(options.root);

                const gitignorePath = join(options.root, '.gitignore');
                if ((await stat(gitignorePath).catch(() => null)) === null) {
                  await writeFile(gitignorePath, DEFAULT_PROJECT_GITIGNORE, 'utf8');
                }
                const gitattributesPath = join(options.root, '.gitattributes');
                if ((await stat(gitattributesPath).catch(() => null)) === null) {
                  await writeFile(gitattributesPath, DEFAULT_PROJECT_GITATTRIBUTES, 'utf8');
                }
                await recordNewlyCreatedEntries(beforeLayout);

                const gitPath = join(options.root, '.git');
                const gitDirInfo = await lstat(gitPath).catch(() => null);
                let gitRestored = await isValidGitRepository(options.root);
                let initializedGit = false;

                if (!gitRestored) {
                  if (gitDirInfo !== null) {
                    // 归档带入的 `.git` 残缺或损坏时隔离至 prevDir（随事务结束清理），再干净初始化仓库。
                    await renameWithRetry(gitPath, join(prevDir, 'corrupt-git'));
                  }
                  const beforeGitInit = new Set(await readdir(options.root).catch(() => []));
                  const initRes = await gitInit(options.root);
                  await recordNewlyCreatedEntries(beforeGitInit);
                  if (!initRes.ok) {
                    throw new Error('git-init-failed');
                  }
                  const trackPaths: string[] = [];
                  for (const candidate of BACKUP_GIT_TRACK_PATHS) {
                    if ((await stat(join(options.root, candidate)).catch(() => null)) !== null) {
                      trackPaths.push(candidate);
                    }
                  }
                  if (trackPaths.length > 0) {
                    const sanitizedSiteName = siteName
                      .replace(/[\r\n\t]+/gu, ' ')
                      .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?/gu, '')
                      .replace(/\b\d{2}:\d{2}:\d{2}\b/gu, '')
                      .replace(
                        /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu,
                        '',
                      )
                      .trim();
                    let commitMsg: string;
                    try {
                      commitMsg = formatCommitMessage({
                        command: 'restore',
                        summary:
                          sanitizedSiteName.length > 0
                            ? `从备份归档重建历史（${sanitizedSiteName}）`
                            : '从备份归档重建历史',
                        details: { files: restoredFiles },
                      });
                    } catch {
                      commitMsg = formatCommitMessage({
                        command: 'restore',
                        summary: '从备份归档重建历史',
                        details: { files: restoredFiles },
                      });
                    }
                    const commitRes = await gitCommit(options.root, {
                      message: commitMsg,
                      paths: trackPaths,
                      identity: APP_GIT_IDENTITY,
                    });
                    if (!commitRes.ok) {
                      throw new Error('git-commit-failed');
                    }
                  }
                  initializedGit = true;
                  gitRestored = false;
                }

                const opened = await options.service.open(options.root, { preserveRevision: true });
                if (!opened.ok) {
                  return await finishRollback(opened);
                }

                swapSucceeded = true;
                await rmWithRetry(prevDir, { recursive: true, force: true }).catch(() => undefined);
                const restoredAt = options.service.kernelDeps.now().toISOString();
                return {
                  ok: true,
                  value: {
                    siteName,
                    restoredFiles,
                    gitRestored,
                    initializedGit,
                    restoredAt,
                  },
                };
              } catch (error) {
                if (swapSucceeded) {
                  return ioFailure(error);
                }
                return await finishRollback(ioFailure(error));
              }
            },
          );

          if (!locked.ok) {
            preserveSessionForRetry = true;
            const lockRead = await readLockInfo(options.root).catch(() => null);
            return failureOf({
              errorKind: 'locked',
              lock:
                lockRead !== null && lockRead.ok && lockRead.value !== null
                  ? toLockSnapshot(lockRead.value)
                  : null,
              lockReadable: lockRead !== null && lockRead.ok && lockRead.value !== null,
            });
          }
          const inner = locked.value;
          if (!inner.ok) {
            return inner;
          }

          if (options.service.backgroundDerivation) {
            const assets = await readImportedAssetsForDerivation(options.root);
            if (assets.length > 0) {
              scheduleVariantCompletion(options.root, assets, options.variantCompletion);
            }
          }
          options.service.bumpRevision();
          options.hub.broadcast({ type: 'file.changed', path: 'project.json' });
          restoreSucceeded = true;
          return inner;
        } finally {
          await this.options.onAfterSwap?.(options.root, restoreSucceeded);
        }
      });
    } finally {
      if (preserveSessionForRetry) {
        // 遇到 confirm-replace-required 或瞬时 locked 时保留 meta.json 与全部 .part 供直接重试 /commit（V-11）。
        if (stagedDir !== null) {
          await rmWithRetry(stagedDir, { recursive: true, force: true }).catch(() => undefined);
        }
        if (archivePath !== null) {
          await unlinkWithRetry(archivePath).catch(() => undefined);
        }
      } else if (sessionExists) {
        await rmWithRetry(sessionDir, { recursive: true, force: true }).catch(() => undefined);
      }
      this.committing.delete(options.restoreId);
    }
  }

  /** 清理超过 24 小时的孤儿备份恢复会话目录（跳过正在提交或正在写入分片的会话，P2-15）。 */
  async cleanupOrphans(root: string): Promise<number> {
    return cleanupExpiredSessionDirs(
      restoreUploadsDirPath(root),
      this.committing,
      (dir) => this.readSessionMeta(dir),
      this.orphanMaxAgeMs,
      this.options.now().getTime(),
      this.activeChunkWrites,
    );
  }

  private async readSessionMeta(sessionDir: string): Promise<RestoreSessionMeta | null> {
    const raw = await readJsonObject(join(sessionDir, 'meta.json'));
    return isRestoreSessionMeta(raw) ? raw : null;
  }
}
