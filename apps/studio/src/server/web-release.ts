/**
 * 自托管外置公开站挂载层 `PSB_WEB_ROOT`（ADR-0097 / D-292，`build-output.md` §15）。
 *
 * 三段式原子更新流水线：
 * 1. Build to Staging：复制 `<project>/dist/<locale>/` 至 `<webRoot>/releases/.staging-<publishId>/`；
 * 2. Verify：逐语言核验 `index.html`、`site-manifest.json` 及清单声明的文件完整且摘要一致，
 *    通过后原子重命名为 `<webRoot>/releases/<publishId>/`；
 * 3. Atomic Swap：通过 POSIX 同卷 `symlink` + `rename` 原子替换 `<webRoot>/current`，
 *    维护 `<webRoot>/releases.json` 历史并清理超出 `keepReleases`（默认 K=3）的更早版本。
 */

import { createHash, randomBytes } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  open as openDirHandle,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import { buildMultiLocaleGatewayHtml } from '@psb/skill-cli';
import { readProjectDocument } from '@psb/project-io';

import { failureOf, ioFailure, usageFailureOf, type ServiceResult } from './state.js';
import type {
  PublishReleasesPayload,
  PublishRollbackPayload,
  ReleaseLinkAdapter,
} from './types.js';

export const DEFAULT_KEEP_RELEASES = 3;
const RELEASES_DIR = 'releases';
const RELEASES_INDEX_FILE = 'releases.json';
const CURRENT_LINK_NAME = 'current';
const PUBLISH_ID_PATTERN = /^[0-9A-Za-z_-]{1,64}$/u;

export interface ReleaseLinkFsOps {
  symlink(target: string, path: string, type?: 'dir' | 'file' | 'junction'): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  unlink(path: string): Promise<void>;
  readlink(path: string): Promise<string>;
}

export interface WebReleaseEntry {
  readonly publishId: string;
  readonly publishedAt: string;
  readonly locales: readonly string[];
  readonly primaryLocale: string;
}

export interface WebReleasesIndex {
  readonly version: 1;
  readonly currentPublishId: string | null;
  readonly releases: readonly WebReleaseEntry[];
}

function defaultLinkFsOps(): ReleaseLinkFsOps {
  return {
    symlink: (target, path, type) => symlink(target, path, type),
    rename: (oldPath, newPath) => rename(oldPath, newPath),
    unlink: (path) => unlink(path),
    readlink: (path) => readlink(path),
  };
}

function isSafeRelativeLinkTarget(targetRelative: string): boolean {
  if (
    targetRelative.length === 0 ||
    targetRelative.includes('\0') ||
    targetRelative.includes('\\') ||
    isAbsolute(targetRelative)
  ) {
    return false;
  }
  return !targetRelative.split('/').some((seg) => seg === '' || seg === '.' || seg === '..');
}

/**
 * 构造 POSIX 原生 `symlink` + `rename` 原子替换适配器。
 *
 * - POSIX（或测试注入 `customOps`）：严格执行 `symlink(targetRelative, tmp)` 后直接
 *   `rename(tmp, current)`，不预先删除 `current`，失败时仅清理 `tmp`。
 * - Windows 本机实盘：NTFS 在未开启开发者模式时不支持免提权目录 symlink 或覆盖现有目录联接，
 *   回落为 NTFS `junction` 并按需先让位既有联接再 `rename`（仅限 `win32` 真实 FS）。
 */
export function createPosixReleaseLinkAdapter(customOps?: ReleaseLinkFsOps): ReleaseLinkAdapter {
  const ops = customOps ?? defaultLinkFsOps();
  const useStrictPosix = customOps !== undefined || process.platform !== 'win32';

  return {
    async swapCurrent(webRoot: string, targetRelative: string): Promise<void> {
      if (!isSafeRelativeLinkTarget(targetRelative)) {
        throw new Error(`非法的发布链接目标：${targetRelative}`);
      }
      const tmpLink = join(
        webRoot,
        `.${CURRENT_LINK_NAME}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`,
      );
      const currentLink = join(webRoot, CURRENT_LINK_NAME);

      if (useStrictPosix) {
        await ops.symlink(targetRelative, tmpLink, 'dir');
        try {
          await ops.rename(tmpLink, currentLink);
        } catch (error) {
          await ops.unlink(tmpLink).catch(() => undefined);
          throw error;
        }
        return;
      }

      // Windows 实盘联接回落：不改变 POSIX 路径语义，仅使本地 Windows 开发测试无需管理员权限。
      const absoluteTarget = resolve(webRoot, ...targetRelative.split('/'));
      await ops.symlink(absoluteTarget, tmpLink, 'junction');
      try {
        await ops.rename(tmpLink, currentLink);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'EPERM' && code !== 'EEXIST' && code !== 'EISDIR') {
          await rm(tmpLink, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        }
        const existing = await lstat(currentLink).catch(() => null);
        if (existing !== null && !existing.isSymbolicLink()) {
          await rm(tmpLink, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        }
        await rm(currentLink, { recursive: true, force: true });
        try {
          await ops.rename(tmpLink, currentLink);
        } catch (retryError) {
          await rm(tmpLink, { recursive: true, force: true }).catch(() => undefined);
          throw retryError;
        }
      }
    },

    async readCurrent(webRoot: string): Promise<string | null> {
      const currentLink = join(webRoot, CURRENT_LINK_NAME);
      let raw: string;
      try {
        raw = await ops.readlink(currentLink);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return null;
        }
        throw error;
      }
      if (isAbsolute(raw)) {
        const rel = relative(resolve(webRoot), resolve(raw))
          .split(sep)
          .join('/')
          .replace(/\/+$/u, '');
        return rel;
      }
      return raw.split(sep).join('/').replace(/\/+$/u, '');
    },
  };
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function sha256OfFile(filePath: string): Promise<string> {
  const bytes = await readFile(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

async function fsyncDirBestEffort(dirPath: string): Promise<void> {
  if (process.platform === 'win32') {
    return;
  }
  try {
    const handle = await openDirHandle(dirPath, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // 某些容器文件系统不支持目录 fsync，忽略。
  }
}

async function writeReleasesIndexAtomic(webRoot: string, index: WebReleasesIndex): Promise<void> {
  const target = join(webRoot, RELEASES_INDEX_FILE);
  const tmp = join(
    webRoot,
    `.${RELEASES_INDEX_FILE}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`,
  );
  await writeFile(tmp, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  try {
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readReleasesIndex(webRoot: string): Promise<WebReleasesIndex> {
  const filePath = join(webRoot, RELEASES_INDEX_FILE);
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 1, currentPublishId: null, releases: [] };
    }
    throw error;
  }
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Corrupt releases.json: root value must be an object');
  }
  const rec = raw as Record<string, unknown>;
  if (rec['version'] !== 1 || !Array.isArray(rec['releases'])) {
    throw new Error('Corrupt releases.json: invalid version or releases array');
  }
  const currentPublishId =
    typeof rec['currentPublishId'] === 'string' && rec['currentPublishId'].length > 0
      ? rec['currentPublishId']
      : null;
  const releases: WebReleaseEntry[] = [];
  for (const item of rec['releases']) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error('Corrupt releases.json: invalid release entry');
    }
    const entry = item as Record<string, unknown>;
    const publishId = entry['publishId'];
    const publishedAt = entry['publishedAt'];
    const primaryLocale = entry['primaryLocale'];
    const locales = entry['locales'];
    if (
      typeof publishId !== 'string' ||
      !PUBLISH_ID_PATTERN.test(publishId) ||
      typeof publishedAt !== 'string' ||
      typeof primaryLocale !== 'string' ||
      !Array.isArray(locales) ||
      !locales.every((loc) => typeof loc === 'string')
    ) {
      throw new Error('Corrupt releases.json: malformed release entry fields');
    }
    releases.push({
      publishId,
      publishedAt,
      primaryLocale,
      locales: [...locales],
    });
  }
  return { version: 1, currentPublishId, releases };
}

type PreviousLinkState =
  { readonly known: true; readonly target: string | null } | { readonly known: false };

async function readPreviousLinkState(
  linkAdapter: ReleaseLinkAdapter,
  webRoot: string,
): Promise<PreviousLinkState> {
  try {
    return { known: true, target: await linkAdapter.readCurrent(webRoot) };
  } catch {
    return { known: false };
  }
}

async function restorePreviousLink(
  linkAdapter: ReleaseLinkAdapter,
  webRoot: string,
  previous: PreviousLinkState,
): Promise<void> {
  if (!previous.known) {
    // 读取旧 current 状态失败时严禁贸然 unlink，避免把未知线上指向误删。
    return;
  }
  if (previous.target !== null) {
    await linkAdapter.swapCurrent(webRoot, previous.target).catch(() => undefined);
    return;
  }
  await rm(join(webRoot, CURRENT_LINK_NAME), { recursive: true, force: true }).catch(
    () => undefined,
  );
}

async function verifyNonEmptyFile(
  root: string,
  relPath: string,
  expectedSha?: string,
): Promise<boolean> {
  if (
    relPath.length === 0 ||
    relPath.startsWith('/') ||
    relPath.includes('\\') ||
    relPath.split('/').some((seg) => seg === '..')
  ) {
    return false;
  }
  const resolved = resolve(root, ...relPath.split('/'));
  if (!isInside(root, resolved)) {
    return false;
  }
  const info = await stat(resolved).catch(() => null);
  if (info === null || !info.isFile() || info.size <= 0) {
    return false;
  }
  if (expectedSha !== undefined && expectedSha.length > 0) {
    const actualSha = await sha256OfFile(resolved).catch(() => null);
    if (actualSha !== expectedSha) {
      return false;
    }
  }
  return true;
}

async function verifyLocaleSnapshot(localeDir: string): Promise<boolean> {
  if (!(await verifyNonEmptyFile(localeDir, 'index.html'))) {
    return false;
  }
  const manifestPath = join(localeDir, 'site-manifest.json');
  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    return false;
  }
  if (typeof manifestRaw !== 'object' || manifestRaw === null || Array.isArray(manifestRaw)) {
    return false;
  }
  const manifest = manifestRaw as Record<string, unknown>;
  const pages = manifest['pages'];
  if (!Array.isArray(pages)) {
    return false;
  }
  for (const page of pages) {
    if (typeof page !== 'object' || page === null || Array.isArray(page)) {
      return false;
    }
    const p = page as Record<string, unknown>;
    const pagePath = p['path'];
    const pageSha = typeof p['sha256'] === 'string' ? p['sha256'] : undefined;
    if (typeof pagePath !== 'string' || !(await verifyNonEmptyFile(localeDir, pagePath, pageSha))) {
      return false;
    }
    if (Array.isArray(p['resources'])) {
      for (const resPath of p['resources']) {
        if (typeof resPath !== 'string' || !(await verifyNonEmptyFile(localeDir, resPath))) {
          return false;
        }
      }
    }
  }

  const assets = manifest['assets'];
  if (Array.isArray(assets)) {
    for (const asset of assets) {
      if (typeof asset !== 'object' || asset === null || Array.isArray(asset)) {
        return false;
      }
      const files = (asset as Record<string, unknown>)['files'];
      if (!Array.isArray(files)) {
        continue;
      }
      for (const file of files) {
        if (typeof file !== 'object' || file === null || Array.isArray(file)) {
          return false;
        }
        const f = file as Record<string, unknown>;
        const filePath = f['path'];
        const fileSha = typeof f['sha256'] === 'string' ? f['sha256'] : undefined;
        if (
          typeof filePath !== 'string' ||
          !(await verifyNonEmptyFile(localeDir, filePath, fileSha))
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * 校验发布目录完整性。
 * - 单语言平铺布局（未传 `primaryLocale` 或无次语言）：校验根目录快照；
 * - 多语言嵌套布局（传 `primaryLocale` 且存在次语言）：校验根网关 `index.html` 与全部语言子目录快照；
 *   当 `allowLegacyFlat` 为真且 `<primaryLocale>/site-manifest.json` 不存在时，兼容回退校验旧版平铺主语言目录。
 */
export async function verifyReleaseDir(
  releaseDir: string,
  secondaryLocales: readonly string[],
  primaryLocale?: string,
  allowLegacyFlat = true,
): Promise<boolean> {
  if (primaryLocale !== undefined && secondaryLocales.length > 0) {
    if (!(await verifyNonEmptyFile(releaseDir, 'index.html'))) {
      return false;
    }
    const nestedManifest = await stat(join(releaseDir, primaryLocale, 'site-manifest.json')).catch(
      () => null,
    );
    if (nestedManifest !== null && nestedManifest.isFile()) {
      if (!(await verifyLocaleSnapshot(join(releaseDir, primaryLocale)))) {
        return false;
      }
      for (const locale of secondaryLocales) {
        if (!(await verifyLocaleSnapshot(join(releaseDir, locale)))) {
          return false;
        }
      }
      return true;
    }
    if (!allowLegacyFlat) {
      return false;
    }
  }

  if (!(await verifyLocaleSnapshot(releaseDir))) {
    return false;
  }
  for (const locale of secondaryLocales) {
    if (!(await verifyLocaleSnapshot(join(releaseDir, locale)))) {
      return false;
    }
  }
  return true;
}

export interface SyncReleaseInput {
  readonly projectRoot: string;
  readonly webRoot: string;
  readonly publishId: string;
  readonly locales: readonly string[];
  readonly keepReleases: number;
  readonly now: () => Date;
  readonly linkAdapter: ReleaseLinkAdapter;
}

export async function syncReleaseToWebRoot(
  input: SyncReleaseInput,
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly errorKind: 'env' | 'precondition' }
> {
  const { projectRoot, webRoot, publishId, locales, keepReleases, now, linkAdapter } = input;
  if (!PUBLISH_ID_PATTERN.test(publishId) || locales.length === 0) {
    return { ok: false, errorKind: 'precondition' };
  }

  const projectDoc = await readProjectDocument(projectRoot).catch(() => null);
  const sourceLocale =
    projectDoc !== null && projectDoc.ok ? projectDoc.value.value.site.sourceLocale : locales[0]!;
  const primaryLocale = locales.includes(sourceLocale) ? sourceLocale : locales[0]!;
  const secondaryLocales = locales.filter((loc) => loc !== primaryLocale);
  const isMultiLocale = locales.length > 1;
  const siteName =
    projectDoc !== null && projectDoc.ok ? projectDoc.value.value.site.name : primaryLocale;
  const palette =
    projectDoc !== null && projectDoc.ok && projectDoc.value.kind === 'v2'
      ? projectDoc.value.value.site.theme?.palette
      : undefined;

  if (isMultiLocale) {
    const seenLower = new Set<string>();
    for (const locale of locales) {
      const lower = locale.toLowerCase();
      if (!/^[A-Za-z0-9-]+$/u.test(locale) || seenLower.has(lower)) {
        return { ok: false, errorKind: 'precondition' };
      }
      seenLower.add(lower);
    }
  }

  const releasesRoot = join(webRoot, RELEASES_DIR);
  const stagingDir = join(releasesRoot, `.staging-${publishId}`);
  const finalDir = join(releasesRoot, publishId);
  let backupDir: string | null = null;
  let swappedFinalDir = false;

  try {
    await mkdir(releasesRoot, { recursive: true });
    await rm(stagingDir, { recursive: true, force: true });
    await mkdir(stagingDir, { recursive: true });

    if (isMultiLocale) {
      // 多语言与静态导出保持一致：每个语言均落盘至 `<locale>/`，根目录写入网关 `index.html`。
      for (const locale of locales) {
        const localeDist = join(projectRoot, 'dist', locale);
        const targetLocaleDir = join(stagingDir, locale);
        await mkdir(targetLocaleDir, { recursive: true });
        for (const entry of await readdir(localeDist)) {
          await cp(join(localeDist, entry), join(targetLocaleDir, entry), { recursive: true });
        }
      }
      const gatewayHtml = buildMultiLocaleGatewayHtml({
        siteName,
        defaultLocale: primaryLocale,
        locales,
        ...(palette === undefined ? {} : { palette }),
      });
      await writeFile(join(stagingDir, 'index.html'), gatewayHtml, 'utf8');
    } else {
      // 单语言保持平铺布局：复制 `dist/<primaryLocale>/*` 至发布槽位根。
      const primaryDist = join(projectRoot, 'dist', primaryLocale);
      for (const entry of await readdir(primaryDist)) {
        await cp(join(primaryDist, entry), join(stagingDir, entry), { recursive: true });
      }
    }

    await fsyncDirBestEffort(stagingDir);

    // 阶段 2：切换前完整校验（新发布严禁回退到旧平铺布局）
    const valid = await verifyReleaseDir(stagingDir, secondaryLocales, primaryLocale, false);
    if (!valid) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      return { ok: false, errorKind: 'env' };
    }

    // 先读取releases.json与current状态，若索引损坏或I/O失败则直接中止，绝不破坏现有发布目录。
    const existingIndex = await readReleasesIndex(webRoot);
    const previousLink = await readPreviousLinkState(linkAdapter, webRoot);

    // 原子落位为 releases/<publishId>：若同 publishId 已存在，先移至备份目录以便失败恢复。
    const existingFinal = await lstat(finalDir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    });
    if (existingFinal !== null) {
      const candidateBackup = join(
        releasesRoot,
        `.backup-${publishId}-${randomBytes(4).toString('hex')}`,
      );
      await rename(finalDir, candidateBackup);
      backupDir = candidateBackup;
    }
    try {
      await rename(stagingDir, finalDir);
      swappedFinalDir = true;
    } catch (renameError) {
      if (backupDir !== null) {
        await rename(backupDir, finalDir).catch(() => undefined);
        backupDir = null;
      }
      throw renameError;
    }
    await fsyncDirBestEffort(releasesRoot);

    // 阶段 3：原子切换 current 符号链接（写入 releases.json 失败时恢复旧链接与旧目录，防止状态分叉）
    const deduped = existingIndex.releases.filter((item) => item.publishId !== publishId);
    const updated: WebReleaseEntry[] = [
      ...deduped,
      {
        publishId,
        publishedAt: now().toISOString(),
        locales: [...locales],
        primaryLocale,
      },
    ];

    const keepCount = Math.max(1, keepReleases);
    const prunedCount = Math.max(0, updated.length - keepCount);
    const pruned = updated.slice(0, prunedCount);
    const retained = updated.slice(prunedCount);

    let currentSwapped = false;
    try {
      await linkAdapter.swapCurrent(webRoot, `${RELEASES_DIR}/${publishId}`);
      currentSwapped = true;
      await writeReleasesIndexAtomic(webRoot, {
        version: 1,
        currentPublishId: publishId,
        releases: retained,
      });
    } catch (swapOrIndexError) {
      if (currentSwapped) {
        await restorePreviousLink(linkAdapter, webRoot, previousLink);
      }
      if (swappedFinalDir) {
        if (backupDir !== null) {
          await rm(finalDir, { recursive: true, force: true }).catch(() => undefined);
          await rename(backupDir, finalDir).catch(() => undefined);
          backupDir = null;
        } else {
          await rm(finalDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }
      throw swapOrIndexError;
    }

    if (backupDir !== null) {
      await rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
      backupDir = null;
    }

    for (const oldEntry of pruned) {
      await rm(join(releasesRoot, oldEntry.publishId), { recursive: true, force: true }).catch(
        () => undefined,
      );
    }

    return { ok: true };
  } catch {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    if (backupDir !== null && !swappedFinalDir) {
      await rename(backupDir, finalDir).catch(() => undefined);
    }
    return { ok: false, errorKind: 'env' };
  }
}

export async function readWebReleases(
  webRoot: string | undefined,
): Promise<ServiceResult<PublishReleasesPayload>> {
  if (webRoot === undefined || webRoot.trim() === '') {
    return {
      ok: true,
      value: { configured: false, currentPublishId: null, releases: [] },
    };
  }
  let index: WebReleasesIndex;
  try {
    index = await readReleasesIndex(webRoot);
  } catch (error) {
    return ioFailure(error);
  }
  return {
    ok: true,
    value: {
      configured: true,
      currentPublishId: index.currentPublishId,
      releases: index.releases,
    },
  };
}

export interface RollbackWebReleaseInput {
  readonly webRoot: string | undefined;
  readonly targetPublishId?: string;
  readonly now: () => Date;
  readonly linkAdapter: ReleaseLinkAdapter;
}

export async function rollbackWebRelease(
  input: RollbackWebReleaseInput,
): Promise<ServiceResult<PublishRollbackPayload>> {
  const { webRoot, targetPublishId, now, linkAdapter } = input;
  if (webRoot === undefined || webRoot.trim() === '') {
    return failureOf({
      errorKind: 'precondition',
      precondition: { reason: 'web-root-not-configured' },
    });
  }
  if (targetPublishId !== undefined && !PUBLISH_ID_PATTERN.test(targetPublishId)) {
    return usageFailureOf('targetPublishId', '合法的 publishId 字符串', targetPublishId);
  }

  let index: WebReleasesIndex;
  try {
    index = await readReleasesIndex(webRoot);
  } catch (error) {
    return ioFailure(error);
  }

  if (index.releases.length === 0) {
    return failureOf({
      errorKind: 'precondition',
      precondition: { reason: 'not-found' },
    });
  }

  const previousPublishId = index.currentPublishId;
  let targetEntry: WebReleaseEntry | undefined;

  if (targetPublishId !== undefined) {
    targetEntry = index.releases.find((item) => item.publishId === targetPublishId);
    if (targetEntry === undefined) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'release-not-found' },
      });
    }
  } else {
    const currentIndex =
      previousPublishId === null
        ? index.releases.length - 1
        : index.releases.findIndex((item) => item.publishId === previousPublishId);
    if (currentIndex <= 0) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'no-previous-release' },
      });
    }
    targetEntry = index.releases[currentIndex - 1];
  }

  if (targetEntry === undefined) {
    return failureOf({
      errorKind: 'precondition',
      precondition: { reason: 'release-not-found' },
    });
  }

  const targetDir = join(webRoot, RELEASES_DIR, targetEntry.publishId);
  const secondaryLocales = targetEntry.locales.filter(
    (locale) => locale !== targetEntry.primaryLocale,
  );
  const intact = await verifyReleaseDir(
    targetDir,
    secondaryLocales,
    targetEntry.primaryLocale,
    true,
  );
  if (!intact) {
    return failureOf({
      errorKind: 'precondition',
      precondition: { reason: 'release-corrupt' },
    });
  }

  const previousLink = await readPreviousLinkState(linkAdapter, webRoot);
  try {
    await linkAdapter.swapCurrent(webRoot, `${RELEASES_DIR}/${targetEntry.publishId}`);
    try {
      await writeReleasesIndexAtomic(webRoot, {
        version: 1,
        currentPublishId: targetEntry.publishId,
        releases: index.releases,
      });
    } catch (indexError) {
      await restorePreviousLink(linkAdapter, webRoot, previousLink);
      throw indexError;
    }
  } catch (error) {
    return ioFailure(error);
  }

  return {
    ok: true,
    value: {
      publishId: targetEntry.publishId,
      previousPublishId,
      rolledBackAt: now().toISOString(),
      retainedReleases: index.releases.map((item) => item.publishId),
    },
  };
}
