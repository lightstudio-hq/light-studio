/**
 * 自托管分片上传与备份恢复共用的流式落盘、字节校验、SHA-256 拼接与孤儿清理工具。
 */

import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { basename, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { ioFailure, preconditionFailure, usageFailureOf, type ServiceResult } from './state.js';
import type { TransportFailure } from './types.js';

export const UPLOAD_ID_PATTERN = /^[0-9a-f]{32}$/u;
export const SHA256_PATTERN = /^[0-9a-f]{64}$/iu;
export const MAX_TOTAL_CHUNKS = 10_000;
export const DEFAULT_ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface ChunkSessionMetaBase {
  readonly bytes: number;
  readonly chunkSize: number;
  readonly totalChunks: number;
  readonly updatedAtMs: number;
}

export type ChunkWriteOutcome =
  | { readonly kind: 'ok'; readonly value: { readonly index: number; readonly bytes: number } }
  | { readonly kind: 'envelope'; readonly envelope: ServiceResult<never> }
  | { readonly kind: 'transport'; readonly failure: TransportFailure };

export function isSafeSingleFileName(raw: string): boolean {
  if (raw.length === 0 || raw.length > 255) {
    return false;
  }
  if (raw.includes('\0') || raw.includes('/') || raw.includes('\\') || raw.includes(':')) {
    return false;
  }
  if (raw === '.' || raw === '..') {
    return false;
  }
  return basename(raw) === raw;
}

export function describeUnknownValue(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}

export async function defaultAvailableDiskBytes(dir: string): Promise<number> {
  const stats = await statfs(dir);
  return Number(stats.bavail) * Number(stats.bsize);
}

export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmpPath, JSON.stringify(data), 'utf8');
  try {
    await rename(tmpPath, filePath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function readJsonObject(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const raw: unknown = JSON.parse(await readFile(filePath, 'utf8'));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return null;
    }
    return raw as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function streamChunkToPartFile<TMeta extends ChunkSessionMetaBase>(options: {
  readonly sessionId: string;
  readonly rawIndex: string;
  readonly sessionDir: string;
  readonly readMeta: () => Promise<TMeta | null>;
  readonly committing: ReadonlySet<string>;
  readonly activeChunkWrites?: Map<string, number>;
  readonly orphanMaxAgeMs: number;
  readonly nowMs: number;
  readonly req: IncomingMessage;
  readonly notFoundFailure: () => TransportFailure;
}): Promise<ChunkWriteOutcome> {
  if (!UPLOAD_ID_PATTERN.test(options.sessionId) || options.committing.has(options.sessionId)) {
    return { kind: 'transport', failure: options.notFoundFailure() };
  }
  if (!/^(0|[1-9][0-9]*)$/u.test(options.rawIndex)) {
    return {
      kind: 'envelope',
      envelope: usageFailureOf('index', '非负整数分片索引', options.rawIndex),
    };
  }
  const index = Number(options.rawIndex);
  const writes = options.activeChunkWrites;
  if (writes !== undefined) {
    writes.set(options.sessionId, (writes.get(options.sessionId) ?? 0) + 1);
  }
  try {
    const meta = await options.readMeta();
    if (
      meta === null ||
      options.committing.has(options.sessionId) ||
      options.nowMs - meta.updatedAtMs > options.orphanMaxAgeMs
    ) {
      return { kind: 'transport', failure: options.notFoundFailure() };
    }
    if (!Number.isInteger(index) || index < 0 || index >= meta.totalChunks) {
      return {
        kind: 'envelope',
        envelope: usageFailureOf('index', `0..${String(meta.totalChunks - 1)}`, options.rawIndex),
      };
    }

    const expectedBytes =
      index === meta.totalChunks - 1 ? meta.bytes - index * meta.chunkSize : meta.chunkSize;
    const rawContentLength = options.req.headers['content-length'];
    if (typeof rawContentLength === 'string') {
      const declared = Number(rawContentLength);
      if (!Number.isInteger(declared) || declared < 0 || declared > expectedBytes) {
        options.req.resume();
        return {
          kind: 'envelope',
          envelope: usageFailureOf('content-length', String(expectedBytes), rawContentLength),
        };
      }
    }

    if (options.committing.has(options.sessionId)) {
      options.req.resume();
      return { kind: 'transport', failure: options.notFoundFailure() };
    }
    await mkdir(options.sessionDir, { recursive: true });
    const partTmpPath = join(
      options.sessionDir,
      `${String(index)}.part.tmp.${process.pid}.${randomBytes(4).toString('hex')}`,
    );
    const partPath = join(options.sessionDir, `${String(index)}.part`);

    let writtenBytes = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        writtenBytes += chunk.length;
        if (writtenBytes > expectedBytes) {
          callback(new Error('CHUNK_SIZE_EXCEEDED'));
          return;
        }
        callback(null, chunk);
      },
    });

    try {
      await pipeline(options.req, limiter, createWriteStream(partTmpPath));
    } catch (error) {
      await rm(partTmpPath, { force: true }).catch(() => undefined);
      if (error instanceof Error && error.message === 'CHUNK_SIZE_EXCEEDED') {
        return {
          kind: 'envelope',
          envelope: usageFailureOf(
            'chunk',
            `${String(expectedBytes)} bytes`,
            `>${String(expectedBytes)}`,
          ),
        };
      }
      return { kind: 'envelope', envelope: ioFailure(error) };
    }

    if (writtenBytes !== expectedBytes) {
      await rm(partTmpPath, { force: true }).catch(() => undefined);
      return {
        kind: 'envelope',
        envelope: usageFailureOf(
          'chunk',
          `${String(expectedBytes)} bytes`,
          `${String(writtenBytes)} bytes`,
        ),
      };
    }

    if (options.committing.has(options.sessionId)) {
      await rm(partTmpPath, { force: true }).catch(() => undefined);
      return { kind: 'transport', failure: options.notFoundFailure() };
    }

    try {
      await rename(partTmpPath, partPath);
    } catch (error) {
      await rm(partTmpPath, { force: true }).catch(() => undefined);
      return { kind: 'envelope', envelope: ioFailure(error) };
    }

    if (!options.committing.has(options.sessionId)) {
      try {
        const latest = await options.readMeta();
        if (latest !== null && !options.committing.has(options.sessionId)) {
          await writeJsonAtomic(join(options.sessionDir, 'meta.json'), {
            ...latest,
            updatedAtMs: options.nowMs,
          });
        }
      } catch {
        // 并发多路分片写盘时由同批其他分片刷新时间即可。
      }
    }

    return { kind: 'ok', value: { index, bytes: writtenBytes } };
  } finally {
    if (writes !== undefined) {
      const next = (writes.get(options.sessionId) ?? 1) - 1;
      if (next <= 0) {
        writes.delete(options.sessionId);
      } else {
        writes.set(options.sessionId, next);
      }
    }
  }
}

export async function verifyChunkPartsComplete(
  sessionDir: string,
  meta: Pick<ChunkSessionMetaBase, 'bytes' | 'chunkSize' | 'totalChunks'>,
  targetLabel: string,
): Promise<ServiceResult<void>> {
  let totalSize = 0;
  for (let index = 0; index < meta.totalChunks; index += 1) {
    const partPath = join(sessionDir, `${String(index)}.part`);
    const expectedPartBytes =
      index === meta.totalChunks - 1 ? meta.bytes - index * meta.chunkSize : meta.chunkSize;
    let info;
    try {
      info = await stat(partPath);
    } catch {
      return preconditionFailure('invalid-state', targetLabel);
    }
    if (!info.isFile() || info.size !== expectedPartBytes) {
      return preconditionFailure('invalid-state', targetLabel);
    }
    totalSize += info.size;
  }
  if (totalSize !== meta.bytes) {
    return preconditionFailure('invalid-state', targetLabel);
  }
  return { ok: true, value: undefined };
}

export async function assembleChunksAndHash(
  sessionDir: string,
  totalChunks: number,
  assembledPath: string,
): Promise<string> {
  const hash = createHash('sha256');
  const out = createWriteStream(assembledPath);
  const outError = new Promise<never>((_resolve, reject) => {
    out.once('error', reject);
  });

  const writeAll = async (): Promise<string> => {
    for (let index = 0; index < totalChunks; index += 1) {
      const partPath = join(sessionDir, `${String(index)}.part`);
      for await (const chunk of createReadStream(partPath)) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        hash.update(buf);
        if (!out.write(buf)) {
          await Promise.race([once(out, 'drain'), outError]);
        }
      }
    }
    await new Promise<void>((resolveEnd, rejectEnd) => {
      out.once('error', rejectEnd);
      out.end(() => resolveEnd());
    });
    return hash.digest('hex');
  };

  try {
    return await Promise.race([writeAll(), outError]);
  } catch (error) {
    out.destroy();
    throw error;
  }
}

export async function inspectActiveSessionDirs<TMeta extends ChunkSessionMetaBase>(
  baseDir: string,
  readMeta: (sessionDir: string) => Promise<TMeta | null>,
  orphanMaxAgeMs: number,
  nowMs: number,
): Promise<{ readonly count: number; readonly reservedBytes: number }> {
  let entries;
  try {
    entries = await readdir(baseDir, { withFileTypes: true });
  } catch {
    return { count: 0, reservedBytes: 0 };
  }
  let count = 0;
  let reservedBytes = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const meta = await readMeta(join(baseDir, entry.name));
    if (meta !== null && nowMs - meta.updatedAtMs <= orphanMaxAgeMs) {
      count += 1;
      reservedBytes += meta.bytes;
    }
  }
  return { count, reservedBytes };
}

export async function cleanupExpiredSessionDirs<TMeta extends ChunkSessionMetaBase>(
  baseDir: string,
  committing: ReadonlySet<string>,
  readMeta: (sessionDir: string) => Promise<TMeta | null>,
  orphanMaxAgeMs: number,
  nowMs: number,
): Promise<number> {
  let entries;
  try {
    entries = await readdir(baseDir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let cleaned = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || committing.has(entry.name)) {
      continue;
    }
    const sessionDir = join(baseDir, entry.name);
    const meta = await readMeta(sessionDir);
    let updatedAtMs: number | null = meta?.updatedAtMs ?? null;
    if (updatedAtMs === null) {
      const dirInfo = await stat(sessionDir).catch(() => null);
      updatedAtMs = dirInfo?.mtimeMs ?? null;
    }
    if (updatedAtMs !== null && nowMs - updatedAtMs > orphanMaxAgeMs) {
      await rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
      cleaned += 1;
    }
  }
  return cleaned;
}
