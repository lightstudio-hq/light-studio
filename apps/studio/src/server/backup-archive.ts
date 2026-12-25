/**
 * 完整项目流式归档打包下载（`POST /api/backup/archive`，ADR-0097 / D-292）。
 *
 * 与仅打包 `dist/` 的 `POST /api/export` 严格区分：
 * - 严格白名单（与 `backup-restore.ts` 共用 `backup-manifest.ts`）：`project.json`、`.gitignore`、
 *   `.gitattributes`、`AGENTS.md`、`content/`、`assets/originals/`、`blocks/`、`compositions/`、
 *   `migrations/`、`.agents/`、`.git/`（受 `includeGit` 控制）；
 * - 显式排除：`.studio/`、`.lock`、`dist/`、`exports/`、`.drafts/`、`.trash/`、`assets/public/`；
 * - 纯 Node POSIX ustar（长路径/非 ASCII 自动附 PAX 扩展头）+ `node:zlib.createGzip()` 流式输出，
 *   零第三方依赖、不写多余的服务器磁盘临时归档副本。
 */

import { createReadStream, type ReadStream } from 'node:fs';
import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { isAbsolute, join, relative } from 'node:path';
import { createGzip } from 'node:zlib';

import { readProjectDocument } from '@psb/project-io';
import { withWriteLock } from '@psb/skill-cli';

import {
  BACKUP_FORMAL_DIRS,
  BACKUP_FORMAL_FILES,
  BACKUP_OPTIONAL_GIT_DIR,
} from './backup-manifest.js';
import { sendEnvelope, usageFailure } from './http.js';
import { failureOf, ioFailure, preconditionFailure } from './state.js';

const TAR_BLOCK_SIZE = 512;

interface ArchiveEntry {
  readonly archivePath: string;
  readonly absPath: string;
  readonly type: 'file' | 'dir';
  readonly size: number;
  readonly mtimeSec: number;
}

export interface BackupArchiveOptions {
  readonly includeGit?: boolean;
  readonly appVersion?: string;
  readonly now: () => Date;
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function stampOf(now: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return (
    `${String(now.getFullYear()).padStart(4, '0')}${two(now.getMonth() + 1)}${two(now.getDate())}` +
    `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
  );
}

async function collectBackupEntries(root: string, includeGit: boolean): Promise<ArchiveEntry[]> {
  const realRoot = await realpath(root);
  const entries: ArchiveEntry[] = [];

  async function addFile(archivePath: string, absPath: string): Promise<void> {
    const linfo = await lstat(absPath).catch(() => null);
    if (linfo === null || linfo.isSymbolicLink() || !linfo.isFile()) {
      return;
    }
    const real = await realpath(absPath).catch(() => null);
    if (real === null || !isInside(realRoot, real)) {
      return;
    }
    const info = await stat(real);
    entries.push({
      archivePath,
      absPath: real,
      type: 'file',
      size: info.size,
      mtimeSec: Math.max(0, Math.floor(info.mtimeMs / 1000)),
    });
  }

  async function walkDir(archivePrefix: string, absDir: string): Promise<void> {
    const linfo = await lstat(absDir).catch(() => null);
    if (linfo === null || linfo.isSymbolicLink() || !linfo.isDirectory()) {
      return;
    }
    const realDir = await realpath(absDir).catch(() => null);
    if (realDir === null || !isInside(realRoot, realDir)) {
      return;
    }
    const dirInfo = await stat(realDir);
    entries.push({
      archivePath: `${archivePrefix}/`,
      absPath: realDir,
      type: 'dir',
      size: 0,
      mtimeSec: Math.max(0, Math.floor(dirInfo.mtimeMs / 1000)),
    });

    const children = (await readdir(realDir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name, 'en'),
    );
    for (const child of children) {
      if (child.isSymbolicLink()) {
        continue;
      }
      const childAbs = join(realDir, child.name);
      const childRel = `${archivePrefix}/${child.name}`;
      if (childRel.toLowerCase().startsWith('.git/')) {
        const norm = childRel
          .split('/')
          .map((seg) => seg.replace(/[. ]+$/u, '').toLowerCase())
          .join('/');
        if (
          norm === '.git/hooks' ||
          norm.startsWith('.git/hooks/') ||
          norm === '.git/config' ||
          norm.startsWith('.git/config/') ||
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
        ) {
          continue;
        }
      }
      if (child.isDirectory()) {
        await walkDir(childRel, childAbs);
      } else if (child.isFile()) {
        await addFile(childRel, childAbs);
      }
    }
  }

  for (const fileName of BACKUP_FORMAL_FILES) {
    await addFile(fileName, join(root, fileName));
  }
  for (const dirRel of BACKUP_FORMAL_DIRS) {
    await walkDir(dirRel, join(root, ...dirRel.split('/')));
  }
  if (includeGit) {
    await walkDir(BACKUP_OPTIONAL_GIT_DIR, join(root, BACKUP_OPTIONAL_GIT_DIR));
  }

  return entries;
}

export const MAX_USTAR_OCTAL_SIZE = 0o77777777777;

function writeOctalField(buf: Buffer, offset: number, length: number, value: number): void {
  const digits = length - 1;
  const text = Math.max(0, Math.floor(value)).toString(8).padStart(digits, '0');
  if (text.length > digits) {
    throw new Error(`Tar 八进制字段溢出：${String(value)}`);
  }
  buf.write(`${text}\0`, offset, length, 'ascii');
}

function makeUstarHeader(options: {
  readonly name: string;
  readonly mode: number;
  readonly size: number;
  readonly mtimeSec: number;
  readonly typeflag: '0' | '5' | 'x';
}): Buffer {
  const header = Buffer.alloc(TAR_BLOCK_SIZE, 0);
  const nameBytes = Buffer.from(options.name, 'utf8');
  nameBytes.subarray(0, 100).copy(header, 0);
  writeOctalField(header, 100, 8, options.mode);
  writeOctalField(header, 108, 8, 0);
  writeOctalField(header, 116, 8, 0);
  writeOctalField(header, 124, 12, options.size);
  writeOctalField(header, 136, 12, options.mtimeSec);
  header.write('        ', 148, 8, 'ascii');
  header.write(options.typeflag, 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  header.write('psb', 265, 3, 'ascii');
  header.write('psb', 297, 3, 'ascii');
  writeOctalField(header, 329, 8, 0);
  writeOctalField(header, 337, 8, 0);

  let sum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    sum += header[i] ?? 0;
  }
  const checksumText = `${sum.toString(8).padStart(6, '0')}\0 `;
  header.write(checksumText, 148, 8, 'ascii');
  return header;
}

function formatPaxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  const bodyBytes = Buffer.byteLength(body, 'utf8');
  let totalLen = bodyBytes + 1;
  for (;;) {
    const digits = String(totalLen).length;
    const nextTotal = digits + bodyBytes;
    if (nextTotal === totalLen) {
      return Buffer.from(`${String(totalLen)}${body}`, 'utf8');
    }
    totalLen = nextTotal;
  }
}

function needsPaxHeader(archivePath: string): boolean {
  const bytes = Buffer.from(archivePath, 'utf8');
  if (bytes.length > 99) {
    return true;
  }
  for (const byte of bytes) {
    if (byte >= 0x80) {
      return true;
    }
  }
  return false;
}

function safeAsciiFallbackName(archivePath: string, index: number): string {
  const ascii = archivePath.replace(/[^\x20-\x7e]/gu, '_');
  if (ascii.length <= 99) {
    return ascii;
  }
  const suffix = ascii.slice(-60);
  return `pax_${String(index)}/${suffix}`.slice(0, 99);
}

/** 构造单条 tar 条目所需的头部字节（超长/非 ASCII 路径或 ≥ 8 GiB 文件自动前置 PAX 扩展头）。 */
export function buildTarEntryHeaders(
  entry: {
    readonly archivePath: string;
    readonly type: 'file' | 'dir';
    readonly size: number;
    readonly mtimeSec: number;
  },
  entryIndex: number,
): Buffer {
  const needsPathPax = needsPaxHeader(entry.archivePath);
  const needsSizePax = entry.type === 'file' && entry.size > MAX_USTAR_OCTAL_SIZE;
  const safeMtimeSec = Math.min(Math.max(0, Math.floor(entry.mtimeSec)), MAX_USTAR_OCTAL_SIZE);
  const chunks: Buffer[] = [];
  let headerName = entry.archivePath;

  if (needsPathPax || needsSizePax) {
    const paxRecords: Buffer[] = [];
    if (needsPathPax) {
      paxRecords.push(formatPaxRecord('path', entry.archivePath));
      headerName = safeAsciiFallbackName(entry.archivePath, entryIndex);
    }
    if (needsSizePax) {
      paxRecords.push(formatPaxRecord('size', String(Math.floor(entry.size))));
    }
    const paxData = Buffer.concat(paxRecords);
    chunks.push(
      makeUstarHeader({
        name: `PaxHeaders.0/${String(entryIndex)}`,
        mode: 0o644,
        size: paxData.length,
        mtimeSec: safeMtimeSec,
        typeflag: 'x',
      }),
    );
    chunks.push(paxData);
    const paxPad = paddingBufferFor(paxData.length);
    if (paxPad !== null) {
      chunks.push(paxPad);
    }
  }

  chunks.push(
    makeUstarHeader({
      name: headerName,
      mode: entry.type === 'dir' ? 0o755 : 0o644,
      size: needsSizePax ? 0 : entry.size,
      mtimeSec: safeMtimeSec,
      typeflag: entry.type === 'dir' ? '5' : '0',
    }),
  );
  return Buffer.concat(chunks);
}

function paddingBufferFor(size: number): Buffer | null {
  const rem = size % TAR_BLOCK_SIZE;
  if (rem === 0) {
    return null;
  }
  return Buffer.alloc(TAR_BLOCK_SIZE - rem, 0);
}

async function writeChunkToStream(stream: NodeJS.WritableStream, chunk: Buffer): Promise<void> {
  const state = stream as { readonly destroyed?: boolean; readonly writableEnded?: boolean };
  if (state.destroyed === true || state.writableEnded === true) {
    throw new Error('Stream closed before write');
  }
  if (stream.write(chunk)) {
    return;
  }
  await new Promise<void>((resolveWrite, rejectWrite) => {
    const onDrain = (): void => {
      cleanup();
      resolveWrite();
    };
    const onError = (error: Error): void => {
      cleanup();
      rejectWrite(error);
    };
    const onClose = (): void => {
      cleanup();
      rejectWrite(new Error('Stream closed before drain'));
    };
    const cleanup = (): void => {
      stream.off('drain', onDrain);
      stream.off('error', onError);
      stream.off('close', onClose);
    };
    stream.once('drain', onDrain);
    stream.once('error', onError);
    stream.once('close', onClose);
  });
}

/**
 * 校验项目状态与锁后，直接将 `.tar.gz` 完整项目归档流式写入 HTTP 响应。
 */
export async function streamProjectBackupArchive(
  res: ServerResponse,
  root: string | null,
  body: unknown,
  options: BackupArchiveOptions,
): Promise<void> {
  if (root === null) {
    sendEnvelope(res, preconditionFailure('not-a-project'));
    return;
  }
  let includeGit = true;
  if (body !== undefined) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      sendEnvelope(res, usageFailure('body', '{ includeGit?: boolean } 或省略', typeof body));
      return;
    }
    const rec = body as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (key !== 'includeGit') {
        sendEnvelope(res, usageFailure('body', '{ includeGit?: boolean }', key));
        return;
      }
    }
    if (rec['includeGit'] !== undefined) {
      if (typeof rec['includeGit'] !== 'boolean') {
        sendEnvelope(res, usageFailure('includeGit', 'boolean', typeof rec['includeGit']));
        return;
      }
      includeGit = rec['includeGit'];
    }
  }

  const projectDoc = await readProjectDocument(root).catch(() => null);
  if (projectDoc === null || !projectDoc.ok) {
    sendEnvelope(res, preconditionFailure('not-a-project', 'project.json'));
    return;
  }

  // 一致性保护：在写锁内完成条目扫描与流式归档，避免并发写造成半写中间态或文件截断；
  // gzip pipe 使用 { end: false }，确保锁先释放再向客户端发送 HTTP EOF，消除释放竞态。
  let shouldEndResponse = false;
  const lockOptions =
    projectDoc.value.kind === 'v2'
      ? ({ waitSeconds: 0, purpose: 'block-project' } as const)
      : ({ waitSeconds: 0 } as const);
  const locked = await withWriteLock(
    root,
    { appVersion: options.appVersion ?? '0.0.0' },
    lockOptions,
    async () => {
      let entries: ArchiveEntry[];
      try {
        entries = await collectBackupEntries(root, includeGit);
      } catch (error) {
        sendEnvelope(res, ioFailure(error));
        return;
      }

      const nowDate = options.now();
      const fileName = `psb-project-backup-${stampOf(nowDate)}.tar.gz`;
      res.writeHead(200, {
        'content-type': 'application/gzip',
        'content-disposition': `attachment; filename="${fileName}"`,
        'cache-control': 'no-store',
        'x-psb-backup-filename': fileName,
        'x-psb-backup-created-at': nowDate.toISOString(),
      });

      const gzip = createGzip();
      gzip.pipe(res, { end: false });

      let activeReadStream: ReadStream | null = null;
      let aborted = false;
      const onResClose = (): void => {
        if (!res.writableFinished) {
          aborted = true;
          activeReadStream?.destroy();
          gzip.destroy(new Error('Client disconnected'));
        }
      };
      res.once('close', onResClose);

      let onGzipError: ((err: Error) => void) | undefined;
      let onResError: ((err: Error) => void) | undefined;
      let onGzipEnd: (() => void) | undefined;
      let onResCloseDone: (() => void) | undefined;
      const gzipEnded = new Promise<void>((resolveDone, rejectDone) => {
        onGzipError = rejectDone;
        onResError = rejectDone;
        onGzipEnd = resolveDone;
        onResCloseDone = resolveDone;
        gzip.once('error', onGzipError);
        res.once('error', onResError);
        gzip.once('end', onGzipEnd);
        res.once('close', onResCloseDone);
      });
      // 防止写入循环提前抛错时触发未处理的 Promise rejection
      void gzipEnded.catch(() => undefined);

      try {
        let entryIndex = 0;
        for (const entry of entries) {
          if (aborted) {
            throw new Error('Client disconnected');
          }
          entryIndex += 1;
          const headerBundle = buildTarEntryHeaders(entry, entryIndex);
          await writeChunkToStream(gzip, headerBundle);

          if (entry.type === 'file' && entry.size > 0) {
            let remaining = entry.size;
            const fileStream = createReadStream(entry.absPath);
            activeReadStream = fileStream;
            try {
              for await (const rawChunk of fileStream) {
                if (aborted) {
                  throw new Error('Client disconnected');
                }
                const buf =
                  typeof rawChunk === 'string'
                    ? Buffer.from(rawChunk, 'utf8')
                    : Buffer.from(rawChunk as Uint8Array);
                if (remaining <= 0) {
                  break;
                }
                const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
                await writeChunkToStream(gzip, slice);
                remaining -= slice.length;
              }
            } finally {
              activeReadStream = null;
              if (!fileStream.destroyed) {
                fileStream.destroy();
              }
            }
            if (remaining > 0) {
              throw new Error(
                `Backup source file truncated during archiving: ${entry.archivePath}`,
              );
            }
            const pad = paddingBufferFor(entry.size);
            if (pad !== null) {
              await writeChunkToStream(gzip, pad);
            }
          }
        }

        if (aborted) {
          throw new Error('Client disconnected');
        }
        await writeChunkToStream(gzip, Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));
        gzip.end();
        await gzipEnded;
        if (!aborted && !res.destroyed) {
          shouldEndResponse = true;
        }
      } catch {
        gzip.destroy();
        res.destroy();
      } finally {
        if (onGzipError !== undefined) gzip.off('error', onGzipError);
        if (onResError !== undefined) res.off('error', onResError);
        if (onGzipEnd !== undefined) gzip.off('end', onGzipEnd);
        if (onResCloseDone !== undefined) res.off('close', onResCloseDone);
        res.off('close', onResClose);
      }
    },
  );
  if (!locked.ok) {
    sendEnvelope(res, failureOf(locked.failure));
    return;
  }
  if (shouldEndResponse && !res.writableEnded && !res.destroyed) {
    await new Promise<void>((resolveDone) => {
      const done = (): void => {
        res.off('finish', done);
        res.off('close', done);
        res.off('error', done);
        resolveDone();
      };
      res.once('finish', done);
      res.once('close', done);
      res.once('error', done);
      res.end();
    });
  }
}

export interface ParsedTarEntry {
  readonly path: string;
  readonly type: 'file' | 'dir';
  readonly data: Buffer;
}

/** 解析 ustar/PAX 解压后的原始 tar 字节（主要供服务端归档契约验证）。 */
export function parseTarArchive(tarBytes: Buffer): ParsedTarEntry[] {
  const result: ParsedTarEntry[] = [];
  let offset = 0;
  let nextPaxPath: string | null = null;
  let nextPaxSize: number | null = null;

  while (offset + TAR_BLOCK_SIZE <= tarBytes.length) {
    const header = tarBytes.subarray(offset, offset + TAR_BLOCK_SIZE);
    offset += TAR_BLOCK_SIZE;
    if (header.every((b) => b === 0)) {
      break;
    }
    const rawName = header.subarray(0, 100);
    const nullIdx = rawName.indexOf(0);
    const name = rawName.subarray(0, nullIdx >= 0 ? nullIdx : 100).toString('utf8');
    const sizeRaw = header.subarray(124, 136);
    const sizeNull = sizeRaw.indexOf(0);
    const sizeStr = sizeRaw
      .subarray(0, sizeNull >= 0 ? sizeNull : 12)
      .toString('ascii')
      .trim();
    const rawSize = sizeStr.length === 0 ? 0 : Number.parseInt(sizeStr, 8);
    const typeChar = String.fromCharCode(header[156] ?? 0x30);
    const size = typeChar === 'x' ? rawSize : (nextPaxSize ?? rawSize);

    const data = tarBytes.subarray(offset, offset + size);
    const blocks = Math.ceil(size / TAR_BLOCK_SIZE);
    offset += blocks * TAR_BLOCK_SIZE;

    if (typeChar === 'x') {
      const text = data.toString('utf8');
      for (const line of text.split('\n')) {
        const space = line.indexOf(' ');
        if (space <= 0) continue;
        const kv = line.slice(space + 1);
        if (kv.startsWith('path=')) {
          nextPaxPath = kv.slice('path='.length);
        } else if (kv.startsWith('size=')) {
          const parsedSize = Number(kv.slice('size='.length));
          if (Number.isSafeInteger(parsedSize) && parsedSize >= 0) {
            nextPaxSize = parsedSize;
          }
        }
      }
      continue;
    }

    const prefixRaw = header.subarray(345, 500);
    const prefixNull = prefixRaw.indexOf(0);
    const prefix = prefixRaw.subarray(0, prefixNull >= 0 ? prefixNull : 155).toString('utf8');
    const fullName = nextPaxPath ?? (prefix.length > 0 ? `${prefix}/${name}` : name);
    nextPaxPath = null;
    nextPaxSize = null;

    result.push({
      path: fullName,
      type: typeChar === '5' ? 'dir' : 'file',
      data: Buffer.from(data),
    });
  }

  return result;
}
