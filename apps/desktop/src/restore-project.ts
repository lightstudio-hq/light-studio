import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, realpathSync } from 'node:fs';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createGunzip } from 'node:zlib';
import {
  inspectNewSiteTarget,
  resolveDesktopGit,
  sanitizedSpawnEnv,
  type NewSiteTargetState,
} from './create-project.js';
import { DEFAULT_DESKTOP_LOCALE, getDesktopMessages, type DesktopLocale } from './i18n.js';

/**
 * 桌面侧 `.tar.gz` 备份安全恢复模块（U2 / D-144）。
 *
 * 严格遵守 D-144 边界：不 import `packages/*` 与 `apps/studio/*`，仅用 Node 内置模块与
 * `./create-project.js`。所有归档校验逻辑与服务侧 `backup-restore.ts` 对齐：
 * 1. 上限：归档 <= 512 MiB、解压总字节 <= 2 GiB、条目 <= 50,000；
 * 2. 路径与类型白名单：拒绝软链/硬链/设备节点/`..`/反斜杠/盘符/NUL，只放行
 *    `project.json`/`.gitignore`/`.gitattributes`/`AGENTS.md`/`content/`/`assets/originals/`/`.git/`/
 *    `blocks/`/`compositions/`/`migrations/`/`.agents/`，
 *    严禁写 `.studio/` 或 `.lock`；
 * 3. 解压先落临时目录，验过 `project.json`（v2）与 `content/` 再移入空/不存在的目标目录，
 *    失败全量清退；无 `.git/` 时按随包 Git 自动初始化并完成首笔恢复提交。
 */

export const DEFAULT_MAX_RESTORE_ARCHIVE_BYTES = 512 * 1024 * 1024;
export const DEFAULT_MAX_RESTORE_EXTRACTED_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_RESTORE_ENTRIES = 50_000;
const TAR_BLOCK_SIZE = 512;
const MAX_TAR_METADATA_BLOCK_BYTES = 64 * 1024;

const RESTORE_GIT_NAME = 'Light Studio';
const RESTORE_GIT_EMAIL = 'psb@localhost';

const DEFAULT_PROJECT_GITIGNORE = [
  '# 由 psb init 生成（project-layout.md §10）',
  '.lock',
  '.txn/',
  '.drafts/',
  '.studio/',
  '.trash/',
  'dist/',
  'exports/',
  'checks/',
  'assets/originals/',
  'assets/public/',
  '',
].join('\n');

const DEFAULT_PROJECT_GITATTRIBUTES = [
  '# 由 psb init 生成（project-layout.md §10）',
  '* text=auto eol=lf',
  '*.jpg binary',
  '*.jpeg binary',
  '*.png binary',
  '*.webp binary',
  '*.tif binary',
  '*.tiff binary',
  '*.heic binary',
  '*.heif binary',
  '*.dng binary',
  '*.cr2 binary',
  '*.cr3 binary',
  '*.nef binary',
  '*.arw binary',
  '*.raf binary',
  '*.orf binary',
  '*.rw2 binary',
  '',
].join('\n');

export const DESKTOP_RESTORE_ALLOWED_DIR_PREFIXES = [
  'content/',
  'assets/originals/',
  'blocks/',
  'compositions/',
  'migrations/',
  '.agents/',
  '.git/',
] as const;
export const DESKTOP_RESTORE_ALLOWED_TOP_DIRS: ReadonlySet<string> = new Set([
  'assets',
  'content',
  'assets/originals',
  'blocks',
  'compositions',
  'migrations',
  '.agents',
  '.git',
]);
export const DESKTOP_RESTORE_ALLOWED_EXACT_FILES: ReadonlySet<string> = new Set([
  'project.json',
  '.gitignore',
  '.gitattributes',
  'AGENTS.md',
]);
const ALLOWED_DIR_PREFIXES = DESKTOP_RESTORE_ALLOWED_DIR_PREFIXES;
const ALLOWED_TOP_DIRS = DESKTOP_RESTORE_ALLOWED_TOP_DIRS;
const ALLOWED_EXACT_FILES = DESKTOP_RESTORE_ALLOWED_EXACT_FILES;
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

function assertSafeGitArchiveEntry(rel: string, isDir: boolean, locale: DesktopLocale): void {
  if (!rel.toLowerCase().startsWith('.git/')) {
    return;
  }
  const m = getDesktopMessages(locale).restoreProject;
  const norm = normalizeGitPathForCheck(rel);
  if (
    (norm === '.git/config' && (isDir || rel !== '.git/config')) ||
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
    throw new RestoreArchiveError('invalid-archive-entry', m.illegalPath(rel));
  }
  if (norm === '.git/hooks' && (!isDir || rel !== '.git/hooks')) {
    throw new RestoreArchiveError('invalid-archive-entry', m.illegalPath(rel));
  }
  if (norm.startsWith('.git/hooks/') && (isDir || !isExactSafeSampleHook(rel))) {
    throw new RestoreArchiveError('invalid-archive-entry', m.nonWhitelistedFile(rel));
  }
}

export interface RestoreProjectInput {
  readonly archivePath: string;
  readonly targetRoot: string;
  readonly packaged: boolean;
  readonly resourcesPath: string;
  readonly locale?: DesktopLocale;
  readonly maxArchiveBytes?: number;
  readonly maxExtractedBytes?: number;
}

export type RestoreProjectResult =
  | {
      readonly ok: true;
      readonly root: string;
      readonly siteName: string;
      readonly restoredFiles: number;
      readonly gitRestored: boolean;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
    };

class RestoreArchiveError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RestoreArchiveError';
  }
}

export function isAllowedBackupFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return lower.endsWith('.tar.gz') || lower.endsWith('.tgz');
}

function readNullTerminatedUtf8(buf: Buffer): string {
  const zero = buf.indexOf(0);
  return buf.subarray(0, zero >= 0 ? zero : buf.length).toString('utf8');
}

function parseTarNumber(field: Buffer): number {
  if ((field[0] ?? 0) & 0x80) {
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

function parsePaxRecords(data: Buffer, locale: DesktopLocale): { path?: string; size?: number } {
  const m = getDesktopMessages(locale).restoreProject;
  const result: { path?: string; size?: number } = {};
  let bytePos = 0;
  while (bytePos < data.length) {
    const sp = data.indexOf(0x20, bytePos);
    if (sp <= bytePos) {
      throw new RestoreArchiveError('invalid-archive', m.paxMissingDelimiter);
    }
    const lenStr = data.subarray(bytePos, sp).toString('ascii');
    const recBytes = Number.parseInt(lenStr, 10);
    if (!Number.isInteger(recBytes) || recBytes <= 0 || bytePos + recBytes > data.length) {
      throw new RestoreArchiveError('invalid-archive', m.paxOutOfBounds);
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
          throw new RestoreArchiveError('invalid-archive', m.paxInvalidSize);
        }
        result.size = parsedSize;
      }
    }
    bytePos += recBytes;
  }
  return result;
}

function normalizeAndWhitelistEntryPath(
  rawPath: string,
  isDir: boolean,
  locale: DesktopLocale,
): string {
  const m = getDesktopMessages(locale).restoreProject;
  if (rawPath.includes('\0') || rawPath.includes('\\') || rawPath.startsWith('/')) {
    throw new RestoreArchiveError('invalid-archive-entry', m.illegalPath(rawPath));
  }
  if (/^[A-Za-z]:/u.test(rawPath)) {
    throw new RestoreArchiveError('invalid-archive-entry', m.illegalDrivePath(rawPath));
  }

  let normalized = rawPath.replace(/^(?:\.\/)+/u, '');
  if (isDir) {
    normalized = normalized.replace(/\/+$/u, '');
  }
  if (normalized === '' || normalized === '.') {
    if (!isDir) {
      throw new RestoreArchiveError('invalid-archive-entry', m.invalidFilePath(rawPath));
    }
    return '';
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new RestoreArchiveError('invalid-archive-entry', m.outOfBoundsSegment(rawPath));
    }
  }
  const joined = segments.join('/');
  if (isDir) {
    if (
      ALLOWED_TOP_DIRS.has(joined) ||
      ALLOWED_DIR_PREFIXES.some((prefix) => joined.startsWith(prefix))
    ) {
      assertSafeGitArchiveEntry(joined, true, locale);
      return joined;
    }
    throw new RestoreArchiveError('invalid-archive-entry', m.forbiddenDir(joined));
  }

  if (
    ALLOWED_EXACT_FILES.has(joined) ||
    ALLOWED_DIR_PREFIXES.some((prefix) => joined.startsWith(prefix))
  ) {
    assertSafeGitArchiveEntry(joined, false, locale);
    return joined;
  }
  throw new RestoreArchiveError('invalid-archive-entry', m.nonWhitelistedFile(joined));
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function waitForStreamClose(stream: {
  readonly closed?: boolean;
  once(event: 'close', listener: () => void): unknown;
}): Promise<void> {
  if (stream.closed === true) {
    return;
  }
  await new Promise<void>((resolveClose) => {
    stream.once('close', resolveClose);
  });
}

class TarStreamReader {
  private readonly iterator: AsyncIterator<Buffer>;
  private chunks: Buffer[] = [];
  private bufferedLen = 0;
  private eof = false;
  private decompressedBytes = 0;

  constructor(
    source: AsyncIterable<Buffer>,
    private readonly maxExtractedBytes: number,
    private readonly locale: DesktopLocale,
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
      throw new RestoreArchiveError(
        'archive-too-large',
        getDesktopMessages(this.locale).restoreProject.extractedTooLarge,
      );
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
        throw new RestoreArchiveError(
          'invalid-archive',
          getDesktopMessages(this.locale).restoreProject.archiveIncomplete,
        );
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
            throw new RestoreArchiveError(
              'invalid-archive',
              getDesktopMessages(this.locale).restoreProject.archiveFileTruncated,
            );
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
          throw new RestoreArchiveError(
            'invalid-archive',
            getDesktopMessages(this.locale).restoreProject.archivePaddingTruncated,
          );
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
  locale: DesktopLocale,
): Promise<{ readonly restoredFiles: number }> {
  const m = getDesktopMessages(locale).restoreProject;
  await mkdir(stagedDir, { recursive: true });
  const fileStream = createReadStream(archivePath);
  const gunzip = createGunzip();
  fileStream.on('error', (err) => gunzip.destroy(err));
  fileStream.pipe(gunzip);

  const reader = new TarStreamReader(gunzip, maxExtractedBytes, locale);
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
        throw new RestoreArchiveError('invalid-archive', m.invalidTarChecksum);
      }

      const rawTypeByte = header[156] ?? 0;
      const typeFlag = rawTypeByte === 0 ? '0' : String.fromCharCode(rawTypeByte);
      const rawSize = parseTarNumber(header.subarray(124, 136));
      if (rawSize < 0) {
        throw new RestoreArchiveError('invalid-archive', m.invalidEntrySize);
      }
      const padBytes = (TAR_BLOCK_SIZE - (rawSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;

      entriesSeen += 1;
      if (entriesSeen > MAX_RESTORE_ENTRIES) {
        throw new RestoreArchiveError('archive-too-large', m.tooManyEntries);
      }

      if (typeFlag === 'x') {
        if (rawSize > MAX_TAR_METADATA_BLOCK_BYTES) {
          throw new RestoreArchiveError('invalid-archive', m.paxMetadataTooLarge);
        }
        const paxData = (await reader.readExact(rawSize)) ?? Buffer.alloc(0);
        await reader.discardExact(padBytes);
        pendingPax = { ...pendingPax, ...parsePaxRecords(paxData, locale) };
        continue;
      }

      if (typeFlag === 'g') {
        if (rawSize > MAX_TAR_METADATA_BLOCK_BYTES) {
          throw new RestoreArchiveError('invalid-archive', m.globalPaxMetadataTooLarge);
        }
        await reader.discardExact(rawSize + padBytes);
        continue;
      }

      if (typeFlag === 'L') {
        if (rawSize > MAX_TAR_METADATA_BLOCK_BYTES) {
          throw new RestoreArchiveError('invalid-archive', m.gnuLongNameTooLarge);
        }
        const nameData = (await reader.readExact(rawSize)) ?? Buffer.alloc(0);
        await reader.discardExact(padBytes);
        pendingGnuLongName = readNullTerminatedUtf8(nameData);
        continue;
      }

      if (typeFlag !== '0' && typeFlag !== '5') {
        throw new RestoreArchiveError('invalid-archive-entry', m.forbiddenEntryType(typeFlag));
      }

      const name = readNullTerminatedUtf8(header.subarray(0, 100));
      const prefix = readNullTerminatedUtf8(header.subarray(345, 500));
      const ustarPath = prefix !== '' ? `${prefix}/${name}` : name;
      const effectivePath = pendingPax.path ?? pendingGnuLongName ?? ustarPath;
      const effectiveSize = pendingPax.size ?? rawSize;
      pendingPax = {};
      pendingGnuLongName = null;

      const isDir = typeFlag === '5';
      const rel = normalizeAndWhitelistEntryPath(effectivePath, isDir, locale);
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
            throw new RestoreArchiveError('invalid-archive-entry', rel);
          }
          await mkdir(targetDir, { recursive: true });
        }
        continue;
      }

      const destPath = resolve(stagedDir, ...rel.split('/'));
      if (!isInside(stagedDir, destPath)) {
        throw new RestoreArchiveError('invalid-archive-entry', rel);
      }
      await mkdir(resolve(destPath, '..'), { recursive: true });

      const existing = await lstat(destPath).catch(() => null);
      if (existing !== null && existing.isSymbolicLink()) {
        throw new RestoreArchiveError('invalid-archive-entry', rel);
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

function describeRestoreTargetBlock(
  state: NewSiteTargetState,
  locale: DesktopLocale,
): { code: string; message: string } {
  const m = getDesktopMessages(locale).restoreProject;
  switch (state) {
    case 'existing-project':
      return {
        code: 'already-project',
        message: m.blockExistingProject,
      };
    case 'non-empty':
      return {
        code: 'target-not-empty',
        message: m.blockNonEmpty,
      };
    case 'not-directory':
      return {
        code: 'target-not-directory',
        message: m.blockNotDirectory,
      };
    default:
      return {
        code: 'target-invalid',
        message: m.blockInvalidTarget,
      };
  }
}

async function moveStagedEntry(sourcePath: string, destPath: string): Promise<void> {
  try {
    await rename(sourcePath, destPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EXDEV' || code === 'EPERM' || code === 'EACCES') {
      await cp(sourcePath, destPath, { recursive: true, force: false, errorOnExist: true });
      await rm(sourcePath, { recursive: true, force: true });
      return;
    }
    throw error;
  }
}

async function runDesktopGitCommand(
  args: readonly string[],
  cwd: string,
  gitCommand: string,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolveRun) => {
    const env = sanitizedSpawnEnv();
    env['GIT_AUTHOR_NAME'] = RESTORE_GIT_NAME;
    env['GIT_AUTHOR_EMAIL'] = RESTORE_GIT_EMAIL;
    env['GIT_COMMITTER_NAME'] = RESTORE_GIT_NAME;
    env['GIT_COMMITTER_EMAIL'] = RESTORE_GIT_EMAIL;
    let resolvedCwd: string;
    try {
      resolvedCwd = realpathSync(cwd);
    } catch {
      resolvedCwd = resolve(cwd);
    }
    const ceiling = dirname(resolvedCwd);
    if (ceiling !== resolvedCwd) {
      env['GIT_CEILING_DIRECTORIES'] = ceiling;
    }

    const child = spawn(
      gitCommand,
      [
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.sshCommand=false',
        '-c',
        'core.hooksPath=',
        '-c',
        'init.templateDir=',
        '-c',
        'diff.external=',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'tag.gpgsign=false',
        ...args,
      ],
      {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', (error) => {
      resolveRun({ code: null, stdout, stderr: error.message });
    });
    child.once('close', (code) => {
      resolveRun({ code, stdout, stderr });
    });
  });
}

async function isValidDesktopGitRepository(
  targetRoot: string,
  gitCommand: string,
): Promise<boolean> {
  const gitDir = join(targetRoot, '.git');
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
  const probe = await runDesktopGitCommand(['rev-parse', '--git-dir'], targetRoot, gitCommand);
  if (probe.code !== 0) {
    return false;
  }
  const resolvedProbe = resolve(targetRoot, probe.stdout.trim());
  const resolvedGitDir = resolve(gitDir);
  return process.platform === 'win32'
    ? resolvedProbe.toLowerCase() === resolvedGitDir.toLowerCase()
    : resolvedProbe === resolvedGitDir;
}

async function validateStagedBackup(
  stagedDir: string,
  fallbackSiteName: string,
  locale: DesktopLocale,
): Promise<{ readonly siteName: string }> {
  const m = getDesktopMessages(locale).restoreProject;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(join(stagedDir, 'project.json'), 'utf8')) as unknown;
  } catch {
    throw new RestoreArchiveError('missing-project-json', m.missingProjectJson);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RestoreArchiveError('invalid-project-json', m.invalidProjectJson);
  }
  const record = parsed as Record<string, unknown>;
  if (record['schemaVersion'] !== 2) {
    throw new RestoreArchiveError(
      'unsupported-schema-version',
      m.unsupportedSchemaVersion(record['schemaVersion']),
    );
  }
  const contentStat = await stat(join(stagedDir, 'content')).catch(() => null);
  if (contentStat === null || !contentStat.isDirectory()) {
    throw new RestoreArchiveError('missing-content-dir', m.missingContentDir);
  }

  let siteName = fallbackSiteName;
  const site = record['site'];
  if (typeof site === 'object' && site !== null && !Array.isArray(site)) {
    const rawName = (site as Record<string, unknown>)['name'];
    if (typeof rawName === 'string' && rawName.trim().length > 0) {
      siteName = rawName.trim();
    }
  }
  return { siteName };
}

/**
 * 从 `.tar.gz` / `.tgz` 备份包恢复摄影站点到空的（或尚未创建的）目标文件夹。
 */
export async function restoreProjectArchive(
  input: RestoreProjectInput,
): Promise<RestoreProjectResult> {
  const locale = input.locale ?? DEFAULT_DESKTOP_LOCALE;
  const m = getDesktopMessages(locale).restoreProject;
  const archivePath = resolve(input.archivePath);
  const targetRoot = resolve(input.targetRoot);
  const maxArchiveBytes = input.maxArchiveBytes ?? DEFAULT_MAX_RESTORE_ARCHIVE_BYTES;
  const maxExtractedBytes = input.maxExtractedBytes ?? DEFAULT_MAX_RESTORE_EXTRACTED_BYTES;

  if (!isAllowedBackupFileName(basename(archivePath))) {
    return {
      ok: false,
      code: 'invalid-archive-extension',
      message: m.invalidArchiveExtension,
    };
  }

  const archiveStat = await stat(archivePath).catch(() => null);
  if (archiveStat === null || !archiveStat.isFile()) {
    return {
      ok: false,
      code: 'archive-not-found',
      message: m.archiveNotFound,
    };
  }
  if (archiveStat.size <= 0) {
    return {
      ok: false,
      code: 'invalid-archive',
      message: m.archiveEmpty,
    };
  }
  if (archiveStat.size > maxArchiveBytes) {
    return {
      ok: false,
      code: 'archive-too-large',
      message: m.archiveTooLarge,
    };
  }

  const initialTargetState = await inspectNewSiteTarget(targetRoot);
  if (initialTargetState !== 'missing' && initialTargetState !== 'empty') {
    return { ok: false, ...describeRestoreTargetBlock(initialTargetState, locale) };
  }

  const git = resolveDesktopGit({
    packaged: input.packaged,
    resourcesPath: input.resourcesPath,
  });
  if (!git.available) {
    return {
      ok: false,
      code: 'git-unavailable',
      message: m.gitUnavailable(git.command),
    };
  }

  const stagingRoot = await mkdtemp(join(tmpdir(), 'psb-desktop-restore-'));
  const stagedDir = join(stagingRoot, 'extracted');
  const createdEntries: string[] = [];
  let createdTargetDir = false;

  const rollbackTarget = async (): Promise<void> => {
    if (createdTargetDir) {
      await rm(targetRoot, { recursive: true, force: true }).catch(() => undefined);
      return;
    }
    for (const entry of createdEntries) {
      await rm(join(targetRoot, entry), { recursive: true, force: true }).catch(() => undefined);
    }
  };

  try {
    const { restoredFiles } = await extractSafeTarGz(
      archivePath,
      stagedDir,
      maxExtractedBytes,
      locale,
    );
    const { siteName } = await validateStagedBackup(
      stagedDir,
      basename(targetRoot) || m.fallbackSiteName,
      locale,
    );

    const preCommitTargetState = await inspectNewSiteTarget(targetRoot);
    if (preCommitTargetState !== 'missing' && preCommitTargetState !== 'empty') {
      return { ok: false, ...describeRestoreTargetBlock(preCommitTargetState, locale) };
    }

    if (preCommitTargetState === 'missing') {
      await mkdir(targetRoot, { recursive: true });
      createdTargetDir = true;
    }

    const stagedEntries = (await readdir(stagedDir)).filter(
      (name) => name !== '.studio' && name !== '.lock',
    );
    stagedEntries.sort((a, b) => (a === '.git' ? 1 : b === '.git' ? -1 : a.localeCompare(b, 'en')));

    for (const entry of stagedEntries) {
      createdEntries.push(entry);
      await moveStagedEntry(join(stagedDir, entry), join(targetRoot, entry));
    }

    await mkdir(join(targetRoot, 'assets', 'originals'), { recursive: true });
    if (!createdEntries.includes('assets')) {
      createdEntries.push('assets');
    }

    const gitignorePath = join(targetRoot, '.gitignore');
    if ((await stat(gitignorePath).catch(() => null)) === null) {
      if (!createdEntries.includes('.gitignore')) {
        createdEntries.push('.gitignore');
      }
      await writeFile(gitignorePath, DEFAULT_PROJECT_GITIGNORE, 'utf8');
    }
    const gitattributesPath = join(targetRoot, '.gitattributes');
    if ((await stat(gitattributesPath).catch(() => null)) === null) {
      if (!createdEntries.includes('.gitattributes')) {
        createdEntries.push('.gitattributes');
      }
      await writeFile(gitattributesPath, DEFAULT_PROJECT_GITATTRIBUTES, 'utf8');
    }

    const gitDirInfo = await stat(join(targetRoot, '.git')).catch(() => null);
    const hasExistingGit = gitDirInfo !== null && gitDirInfo.isDirectory();

    if (hasExistingGit) {
      const validRepo = await isValidDesktopGitRepository(targetRoot, git.command);
      if (!validRepo) {
        await rollbackTarget();
        return {
          ok: false,
          code: 'invalid-git-history',
          message: m.invalidGitHistory,
        };
      }
      const check = await runDesktopGitCommand(
        ['rev-list', '--count', 'HEAD'],
        targetRoot,
        git.command,
      );
      const count = Number.parseInt(check.stdout.trim(), 10);
      if (check.code !== 0 || !Number.isInteger(count) || count < 1) {
        await rollbackTarget();
        return {
          ok: false,
          code: 'invalid-git-history',
          message: m.invalidGitHistory,
        };
      }
      return {
        ok: true,
        root: targetRoot,
        siteName,
        restoredFiles,
        gitRestored: true,
      };
    }

    if (!createdEntries.includes('.git')) {
      createdEntries.push('.git');
    }
    const initRes = await runDesktopGitCommand(['init', '-b', 'main'], targetRoot, git.command);
    if (initRes.code !== 0) {
      const fallbackInit = await runDesktopGitCommand(['init'], targetRoot, git.command);
      if (fallbackInit.code !== 0) {
        await rollbackTarget();
        return {
          ok: false,
          code: 'git-init-failed',
          message: m.gitInitFailed,
        };
      }
    }

    const trackPaths: string[] = [];
    for (const candidate of [
      'project.json',
      '.gitignore',
      '.gitattributes',
      'AGENTS.md',
      'content',
      'blocks',
      'compositions',
      'migrations',
      '.agents',
    ]) {
      if ((await stat(join(targetRoot, candidate)).catch(() => null)) !== null) {
        trackPaths.push(candidate);
      }
    }

    if (trackPaths.length > 0) {
      const addRes = await runDesktopGitCommand(
        ['add', '--', ...trackPaths],
        targetRoot,
        git.command,
      );
      if (addRes.code !== 0) {
        await rollbackTarget();
        return {
          ok: false,
          code: 'git-add-failed',
          message: m.gitAddFailed,
        };
      }
      const commitRes = await runDesktopGitCommand(
        [
          '-c',
          `user.name=${RESTORE_GIT_NAME}`,
          '-c',
          `user.email=${RESTORE_GIT_EMAIL}`,
          'commit',
          '-m',
          m.gitCommitMessage(siteName),
        ],
        targetRoot,
        git.command,
      );
      if (commitRes.code !== 0) {
        await rollbackTarget();
        return {
          ok: false,
          code: 'git-commit-failed',
          message: m.gitCommitFailed,
        };
      }
    }

    return {
      ok: true,
      root: targetRoot,
      siteName,
      restoredFiles,
      gitRestored: false,
    };
  } catch (error) {
    await rollbackTarget();
    if (error instanceof RestoreArchiveError) {
      return { ok: false, code: error.code, message: error.message };
    }
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      code: 'restore-failed',
      message:
        detail.includes('incorrect header check') || detail.includes('unexpected end of file')
          ? m.invalidTarGzHeader
          : m.restoreFailed(detail),
    };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}
