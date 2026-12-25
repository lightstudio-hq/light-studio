/**
 * 作品、合集与页面统一回收站恢复与永久清理原语（ADR-0121 / D-323）。
 *
 * 延续 ADR-0038 与 ADR-0118 既有布局：
 * - `.trash/manifest.json`：四类实体统一清单（`asset | work | collection | page`）；
 * - `.trash/assets/<ULID>/<basename>`：原片（由 `asset-trash.ts` 负责）；
 * - `.trash/content/works/<ULID>.md`：软删除作品；
 * - `.trash/content/collections/<ULID>.json`：软删除合集单实体快照；
 * - `.trash/content/pages/<ULID>.md`：软删除页面。
 *
 * 所有写原语（`restore*FromTrash`、`purgeTrashedContent`）均要求调用方已持有项目 `.lock`
 * （与 `trash.ts`、`asset-trash.ts` 一致，不改动 `lock.ts`）；路径校验严格执行 ULID +
 * `lstat`/`realpath` 双向围栏，永久清理只对单一文件执行 `unlink`，严禁递归删除。
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, unlink } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';

import {
  ADDRESS_MAX_LENGTH,
  CollectionSchema,
  PageSchema,
  PageV2Schema,
  RESERVED_ADDRESSES,
  WorkSchema,
  checkAddressFormat,
  type Asset,
  type Collection,
  type PageKind,
  type Work,
} from '@psb/core-schema';

import { errorMessage, renameWithRetry, writeTextAtomic } from './atomic.js';
import { canonicalJson } from './canonical.js';
import { readFrontMatter, readFrontMatterBody, writeFrontMatter } from './frontmatter.js';
import {
  PROJECT_FILE_NAME,
  assetsIndexFilePath,
  collectionsFilePath,
  pagesDirPath,
  trashAssetsDirPath,
  trashContentEntityPath,
  trashDirPath,
  trashManifestPath,
  worksDirPath,
} from './paths.js';
import { ID_PATTERN } from './project.js';
import { isPathWithinRoot } from './project-blocks.js';
import { resolveSafeOriginalPath } from './original-path.js';
import { readProjectDocument, writeProject, writeProjectV2 } from './project-file.js';
import {
  isActiveTrashEntry,
  readTrashManifest,
  type TrashKind,
  type TrashManifestEntry,
  type TrashReferences,
} from './trash.js';

export type ContentTrashKind = 'work' | 'collection' | 'page';

export interface TrashedItemEntry {
  readonly kind: TrashKind;
  readonly id: string;
  readonly title: string;
  readonly deletedAt: string;
  readonly command: string;
  readonly commit: string;
  readonly originalPath: string;
  readonly trashPath: string;
  readonly detached: readonly string[];
  readonly references: TrashReferences;
  readonly fileMissing: boolean;
  readonly assetSnapshot?: Asset;
}

export interface TrashCategoryCounts {
  readonly all: number;
  readonly asset: number;
  readonly work: number;
  readonly collection: number;
  readonly page: number;
}

export interface ListTrashedItemsOptions {
  readonly kind?: TrashKind;
}

export interface ListTrashedItemsResult {
  readonly items: readonly TrashedItemEntry[];
  readonly counts: TrashCategoryCounts;
}

export interface RestoreContentOptions {
  readonly restoredAt?: string;
}

export type RestoreWorkFailureReason =
  | 'invalid-id'
  | 'not-found'
  | 'already-exists'
  | 'file-missing'
  | 'missing-asset'
  | 'single-asset-conflict'
  | 'path-escape'
  | 'unreadable';

export type RestoreWorkOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly title: string;
      readonly work: Work;
      readonly changedPaths: readonly string[];
      readonly reattachedCollectionIds: readonly string[];
      readonly skippedCollectionIds: readonly string[];
      readonly adjustedAddresses: Readonly<Record<string, string>>;
    }
  | {
      readonly ok: false;
      readonly reason: RestoreWorkFailureReason;
      readonly missingAssetIds?: readonly string[];
      readonly conflictingWorkId?: string;
      readonly detail?: string;
    };

export type RestoreCollectionFailureReason =
  'invalid-id' | 'not-found' | 'already-exists' | 'file-missing' | 'path-escape' | 'unreadable';

export type RestoreCollectionOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly title: string;
      readonly collection: Collection;
      readonly changedPaths: readonly string[];
      readonly parentPromotedToRoot: boolean;
      readonly reattachedWorkIds: readonly string[];
      readonly skippedWorkIds: readonly string[];
    }
  | {
      readonly ok: false;
      readonly reason: RestoreCollectionFailureReason;
      readonly detail?: string;
    };

export type RestorePageFailureReason =
  | 'invalid-id'
  | 'not-found'
  | 'already-exists'
  | 'file-missing'
  | 'home-protected'
  | 'detail-preset-exists'
  | 'path-escape'
  | 'unreadable';

export type RestorePageOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly title: string;
      readonly pageKind: PageKind;
      readonly changedPaths: readonly string[];
      readonly parentPromotedToRoot: boolean;
      readonly hadNavigationSlots: boolean;
      readonly adjustedAddresses: Readonly<Record<string, string>>;
      readonly checkRecommended: true;
    }
  | {
      readonly ok: false;
      readonly reason: RestorePageFailureReason;
      readonly detail?: string;
    };

export type PurgeContentFailureReason = 'invalid-id' | 'not-found' | 'path-escape' | 'unreadable';

export type PurgeContentOutcome =
  | {
      readonly ok: true;
      readonly kind: ContentTrashKind;
      readonly id: string;
      readonly removedFile: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: PurgeContentFailureReason;
      readonly detail?: string;
    };

const RESERVED_LOWER = new Set<string>(RESERVED_ADDRESSES.map((word) => word.toLowerCase()));

const CONTENT_DIR_BY_KIND: Readonly<Record<ContentTrashKind, 'works' | 'collections' | 'pages'>> = {
  work: 'works',
  collection: 'collections',
  page: 'pages',
};

const CONTENT_EXT_BY_KIND: Readonly<Record<ContentTrashKind, '.md' | '.json'>> = {
  work: '.md',
  collection: '.json',
  page: '.md',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAbsentError(error: unknown): boolean {
  if (!isRecord(error)) {
    return false;
  }
  const code = error['code'];
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}

function samePath(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isStrictlyWithin(parent: string, candidate: string): boolean {
  return isPathWithinRoot(parent, candidate) && !samePath(parent, candidate);
}

function isKnownTrashKind(kind: unknown): kind is TrashKind {
  return kind === 'asset' || kind === 'work' || kind === 'collection' || kind === 'page';
}

function expectedContentTrashRelative(kind: ContentTrashKind, id: string): string {
  return `.trash/content/${CONTENT_DIR_BY_KIND[kind]}/${id}${CONTENT_EXT_BY_KIND[kind]}`;
}

async function assertNoSymlinkChain(root: string, segments: readonly string[]): Promise<boolean> {
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        return false;
      }
    } catch (error) {
      if (isAbsentError(error)) {
        return true;
      }
      throw error;
    }
  }
  return true;
}

type VerifiedTrashFileResult =
  | {
      readonly ok: true;
      readonly trashFileAbs: string;
      readonly trashFileReal: string;
      readonly projectReal: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'file-missing' | 'path-escape' | 'unreadable';
      readonly detail?: string;
    };

async function verifyTrashContentFile(
  root: string,
  kind: ContentTrashKind,
  id: string,
  manifestTrashPath: string,
): Promise<VerifiedTrashFileResult> {
  const expectedRel = expectedContentTrashRelative(kind, id);
  const normalizedManifestPath = manifestTrashPath.replace(/\\/gu, '/');
  if (normalizedManifestPath !== expectedRel) {
    return {
      ok: false,
      reason: 'path-escape',
      detail: `trashPath mismatch: expected ${expectedRel}`,
    };
  }

  const dirName = CONTENT_DIR_BY_KIND[kind];
  const fileName = `${id}${CONTENT_EXT_BY_KIND[kind]}`;
  if (!(await assertNoSymlinkChain(root, ['.trash', 'content', dirName, fileName]))) {
    return { ok: false, reason: 'path-escape', detail: 'symlink in trash content path chain' };
  }

  let projectReal: string;
  try {
    projectReal = await realpath(root);
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const trashRoot = trashDirPath(root);
  const trashContentDir = trashContentEntityPath(root, dirName);
  const trashFileAbs = join(trashContentDir, fileName);

  try {
    const info = await lstat(trashFileAbs);
    if (info.isSymbolicLink()) {
      return { ok: false, reason: 'path-escape', detail: 'trashed content file is a symlink' };
    }
    if (!info.isFile()) {
      return {
        ok: false,
        reason: 'path-escape',
        detail: 'trashed content path is not a regular file',
      };
    }
    const trashRootReal = await realpath(trashRoot);
    const trashContentDirReal = await realpath(trashContentDir);
    const trashFileReal = await realpath(trashFileAbs);
    if (
      !isStrictlyWithin(projectReal, trashRootReal) ||
      !isStrictlyWithin(trashRootReal, trashContentDirReal) ||
      !isStrictlyWithin(trashContentDirReal, trashFileReal) ||
      basename(trashFileReal) !== fileName
    ) {
      return {
        ok: false,
        reason: 'path-escape',
        detail: 'trashed content file escapes .trash/content fence',
      };
    }
    return { ok: true, trashFileAbs, trashFileReal, projectReal };
  } catch (error) {
    if (isAbsentError(error)) {
      return { ok: false, reason: 'file-missing' };
    }
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }
}

function sha256FileStream(absPath: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash('sha256');
    const stream = createReadStream(absPath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
    stream.on('error', rejectPromise);
  });
}

async function probeEntryFileMissing(root: string, entry: TrashManifestEntry): Promise<boolean> {
  if (entry.fileMissing === true) {
    return true;
  }
  if (entry.kind === 'asset' && entry.trashPath.trim() === '') {
    const expectedSha = entry.assetSnapshot?.sha256;
    if (typeof expectedSha !== 'string' || !/^[0-9a-f]{64}$/u.test(expectedSha)) {
      return true;
    }
    const resolvedLive = await resolveSafeOriginalPath(root, entry.originalPath);
    if (!resolvedLive.ok) {
      return true;
    }
    try {
      return (await sha256FileStream(resolvedLive.realPath)) !== expectedSha;
    } catch {
      return true;
    }
  }
  if (entry.trashPath.trim() === '') {
    return true;
  }
  const normalized = entry.trashPath.replace(/\\/gu, '/');
  if (entry.kind === 'asset') {
    const segments = normalized.split('/');
    if (
      segments.length !== 4 ||
      segments[0] !== '.trash' ||
      segments[1] !== 'assets' ||
      segments[2] !== entry.id ||
      segments.some((seg) => seg === '' || seg === '.' || seg === '..')
    ) {
      return true;
    }
    try {
      if (!(await assertNoSymlinkChain(root, segments))) {
        return true;
      }
      const abs = join(trashAssetsDirPath(root), entry.id, segments[3]!);
      const info = await lstat(abs);
      return info.isSymbolicLink() || !info.isFile();
    } catch {
      return true;
    }
  }
  const checked = await verifyTrashContentFile(root, entry.kind, entry.id, normalized);
  return !checked.ok;
}

function findLatestActiveEntryIndex(
  manifest: readonly TrashManifestEntry[],
  kind: ContentTrashKind,
  id: string,
): number {
  for (let index = manifest.length - 1; index >= 0; index -= 1) {
    const entry = manifest[index];
    if (
      entry !== undefined &&
      entry.kind === kind &&
      entry.id === id &&
      isActiveTrashEntry(entry)
    ) {
      return index;
    }
  }
  return -1;
}

async function readRawJsonArray(
  filePath: string,
): Promise<
  { readonly ok: true; readonly items: unknown[] } | { readonly ok: false; readonly detail: string }
> {
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isAbsentError(error)) {
      return { ok: true, items: [] };
    }
    return { ok: false, detail: errorMessage(error) };
  }
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/u, ''));
    if (!Array.isArray(parsed)) {
      return { ok: false, detail: `${basename(filePath)} is not an array` };
    }
    return { ok: true, items: parsed };
  } catch (error) {
    return { ok: false, detail: errorMessage(error) };
  }
}

async function listMarkdownFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => name.endsWith('.md')).sort();
  } catch {
    return [];
  }
}

function sanitizeSlugSegment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return cleaned;
}

function allocateSafeAddress(
  baseStem: string,
  takenLower: ReadonlySet<string>,
  parentPrefix: string | null,
): string {
  const prefix = parentPrefix === null ? '' : `${parentPrefix}/`;
  const remaining = ADDRESS_MAX_LENGTH - prefix.length;
  const isFreeCandidate = (candidate: string): boolean =>
    candidate.length > 0 &&
    candidate.length <= ADDRESS_MAX_LENGTH &&
    checkAddressFormat(candidate) &&
    !RESERVED_LOWER.has(candidate.toLowerCase()) &&
    !takenLower.has(candidate.toLowerCase());

  if (remaining >= 1) {
    const rawBase = sanitizeSlugSegment(baseStem) || 'item';
    const baseAtLimit = rawBase.slice(0, remaining).replace(/-+$/u, '');
    if (baseAtLimit !== '') {
      const first = `${prefix}${baseAtLimit}`;
      if (isFreeCandidate(first)) {
        return first;
      }
    }
    for (let suffix = 2; suffix < 10_002; suffix += 1) {
      const suffixText = `-${String(suffix)}`;
      const roomForBase = remaining - suffixText.length;
      if (roomForBase >= 1) {
        const trimmedBase = rawBase.slice(0, roomForBase).replace(/-+$/u, '');
        if (trimmedBase !== '') {
          const candidate = `${prefix}${trimmedBase}${suffixText}`;
          if (isFreeCandidate(candidate)) {
            return candidate;
          }
        }
      }
      const compactSeg = suffix.toString(36);
      if (compactSeg.length <= remaining) {
        const compactCandidate = `${prefix}${compactSeg}`;
        if (isFreeCandidate(compactCandidate)) {
          return compactCandidate;
        }
      }
    }
  }

  // 父前缀几乎占满 60 字符时无法再挂子段，回落到根级且保证 ≤ 60 字符。
  const rootStem = `r-${Date.now().toString(36)}`;
  for (let suffix = 0; suffix < 10_000; suffix += 1) {
    const seg = suffix === 0 ? rootStem : `${rootStem}-${String(suffix + 1)}`;
    const candidate = seg.slice(0, ADDRESS_MAX_LENGTH).replace(/-+$/u, '');
    if (isFreeCandidate(candidate)) {
      return candidate;
    }
  }
  return `r-${Math.floor(Date.now() / 1000).toString(36)}`.slice(0, ADDRESS_MAX_LENGTH);
}

function ensureEntityAddresses(params: {
  readonly locales: readonly string[];
  readonly currentAddresses: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly entityId: string;
  readonly fallbackPrefix: 'work' | 'page';
  readonly parentId: string | null;
  readonly isHome: boolean;
}): {
  readonly nextAddresses: Record<string, Record<string, string>>;
  readonly changed: boolean;
  readonly adjustedAddresses: Record<string, string>;
  readonly homeIndexConflict: boolean;
} {
  const nextAddresses: Record<string, Record<string, string>> = {};
  for (const [locale, table] of Object.entries(params.currentAddresses)) {
    nextAddresses[locale] = { ...table };
  }
  const adjustedAddresses: Record<string, string> = {};
  let changed = false;

  for (const locale of params.locales) {
    const table = (nextAddresses[locale] ??= {});
    const takenByOthers = new Set<string>();
    for (const [otherId, addr] of Object.entries(table)) {
      if (otherId !== params.entityId) {
        takenByOthers.add(addr.toLowerCase());
      }
    }
    const existing = table[params.entityId];

    if (params.isHome) {
      if (existing === 'index' && !takenByOthers.has('index')) {
        continue;
      }
      if (!takenByOthers.has('index')) {
        table[params.entityId] = 'index';
        adjustedAddresses[locale] = 'index';
        changed = true;
        continue;
      }
      return {
        nextAddresses,
        changed: false,
        adjustedAddresses: {},
        homeIndexConflict: true,
      };
    }

    const parentAddr = params.parentId === null ? undefined : table[params.parentId];
    const parentPrefix =
      typeof parentAddr === 'string' && parentAddr.trim() !== '' && parentAddr !== 'index'
        ? parentAddr
        : null;

    const existingValid =
      typeof existing === 'string' &&
      existing.trim() !== '' &&
      checkAddressFormat(existing) &&
      !RESERVED_LOWER.has(existing.toLowerCase()) &&
      !takenByOthers.has(existing.toLowerCase()) &&
      (parentPrefix === null || existing.startsWith(`${parentPrefix}/`));

    if (existingValid) {
      continue;
    }

    const shortId = params.entityId.toLowerCase().slice(-8);
    let stem = `${params.fallbackPrefix}-${shortId}`;
    if (typeof existing === 'string' && existing.trim() !== '') {
      const lastSeg = existing.split('/').at(-1) ?? '';
      const cleanedLast = sanitizeSlugSegment(lastSeg);
      if (cleanedLast !== '' && !RESERVED_LOWER.has(cleanedLast)) {
        stem = `${cleanedLast}-restored`;
      }
    }

    const allocated = allocateSafeAddress(stem, takenByOthers, parentPrefix);
    table[params.entityId] = allocated;
    adjustedAddresses[locale] = allocated;
    changed = true;
  }

  return { nextAddresses, changed, adjustedAddresses, homeIndexConflict: false };
}

/**
 * 列出回收区中全部（或指定分类）尚未恢复、未被清理的活动条目（ADR-0121 / D-323）。
 *
 * - 按 `(kind, id)` 去重保留最新一条未恢复记录；
 * - 按 `deletedAt` 倒序返回，并实时探测每条记录对应文件是否存在（`fileMissing`）；
 * - `.trash/manifest.json` 缺失或损坏时按既有退化语义返回空列表。
 */
export async function listTrashedItems(
  root: string,
  options: ListTrashedItemsOptions = {},
): Promise<ListTrashedItemsResult> {
  const emptyCounts: TrashCategoryCounts = { all: 0, asset: 0, work: 0, collection: 0, page: 0 };
  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return { items: [], counts: emptyCounts };
  }

  const latestByKey = new Map<string, TrashManifestEntry>();
  for (let index = manifest.length - 1; index >= 0; index -= 1) {
    const entry = manifest[index];
    if (entry === undefined || !isActiveTrashEntry(entry)) {
      continue;
    }
    if (!isKnownTrashKind(entry.kind) || !ID_PATTERN.test(entry.id)) {
      continue;
    }
    if (entry.kind === 'asset' && entry.assetSnapshot === undefined) {
      continue;
    }
    const key = `${entry.kind}:${entry.id}`;
    if (!latestByKey.has(key)) {
      latestByKey.set(key, entry);
    }
  }

  const activeEntries = [...latestByKey.values()].sort((left, right) => {
    if (left.deletedAt > right.deletedAt) return -1;
    if (left.deletedAt < right.deletedAt) return 1;
    if (left.id < right.id) return -1;
    if (left.id > right.id) return 1;
    return 0;
  });

  let assetCount = 0;
  let workCount = 0;
  let collectionCount = 0;
  let pageCount = 0;
  for (const entry of activeEntries) {
    if (entry.kind === 'asset') assetCount += 1;
    else if (entry.kind === 'work') workCount += 1;
    else if (entry.kind === 'collection') collectionCount += 1;
    else pageCount += 1;
  }

  const filtered =
    options.kind === undefined
      ? activeEntries
      : activeEntries.filter((entry) => entry.kind === options.kind);

  const items: TrashedItemEntry[] = [];
  for (const entry of filtered) {
    const fileMissing = await probeEntryFileMissing(root, entry);
    items.push({
      kind: entry.kind,
      id: entry.id,
      title: entry.title,
      deletedAt: entry.deletedAt,
      command: entry.command,
      commit: entry.commit,
      originalPath: entry.originalPath,
      trashPath: entry.trashPath,
      detached: entry.detached,
      references: entry.references,
      fileMissing,
      ...(entry.assetSnapshot === undefined ? {} : { assetSnapshot: entry.assetSnapshot }),
    });
  }

  return {
    items,
    counts: {
      all: activeEntries.length,
      asset: assetCount,
      work: workCount,
      collection: collectionCount,
      page: pageCount,
    },
  };
}

/**
 * 从 `.trash/content/works/<id>.md` 恢复单件作品（ADR-0121 / D-323）。
 *
 * 调用方必须已持有项目 `.lock`。
 */
export async function restoreWorkFromTrash(
  root: string,
  workId: string,
  options: RestoreContentOptions = {},
): Promise<RestoreWorkOutcome> {
  if (!ID_PATTERN.test(workId)) {
    return { ok: false, reason: 'invalid-id' };
  }

  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return { ok: false, reason: 'unreadable', detail: 'trash manifest is corrupt' };
  }
  const entryIndex = findLatestActiveEntryIndex(manifest, 'work', workId);
  if (entryIndex < 0) {
    return { ok: false, reason: 'not-found' };
  }
  const entry = manifest[entryIndex]!;

  const verified = await verifyTrashContentFile(root, 'work', workId, entry.trashPath);
  if (!verified.ok) {
    return {
      ok: false,
      reason: verified.reason,
      ...(verified.detail === undefined ? {} : { detail: verified.detail }),
    };
  }

  const workFileName = `${workId}.md`;
  if (!(await assertNoSymlinkChain(root, ['content', 'works', workFileName]))) {
    return { ok: false, reason: 'path-escape', detail: 'symlink in content/works target chain' };
  }
  const targetAbs = join(worksDirPath(root), workFileName);
  try {
    await lstat(targetAbs);
    return { ok: false, reason: 'already-exists' };
  } catch (error) {
    if (!isAbsentError(error)) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  let markdownText: string;
  try {
    markdownText = await readFile(verified.trashFileReal, 'utf8');
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }
  const front = readFrontMatter(markdownText);
  const parsedWork = WorkSchema.safeParse(front);
  if (!parsedWork.success || parsedWork.data.id !== workId) {
    return {
      ok: false,
      reason: 'unreadable',
      detail: 'trashed work frontmatter failed validation',
    };
  }
  const work = parsedWork.data;

  // 引用完整性守卫（CHK-06）：作品引用的全部原片必须现存于 content/assets.json。
  const rawAssets = await readRawJsonArray(assetsIndexFilePath(root));
  if (!rawAssets.ok) {
    return { ok: false, reason: 'unreadable', detail: rawAssets.detail };
  }
  const liveAssetIds = new Set<string>();
  for (const item of rawAssets.items) {
    if (isRecord(item) && typeof item['id'] === 'string') {
      liveAssetIds.add(item['id']);
    }
  }
  const requiredAssetIds =
    work.kind === 'single'
      ? [work.assetId]
      : [
          ...new Set([
            ...work.members,
            ...(work.coverAssetId !== undefined && work.coverAssetId !== null
              ? [work.coverAssetId]
              : []),
          ]),
        ];
  const missingAssetIds = requiredAssetIds.filter((assetId) => !liveAssetIds.has(assetId));
  if (missingAssetIds.length > 0) {
    return { ok: false, reason: 'missing-asset', missingAssetIds };
  }

  // 单图作品唯一性守卫（含 withdrawn: true 现存作品）：防止恢复后同一原片出现两件单图作品。
  if (work.kind === 'single') {
    const worksDir = worksDirPath(root);
    for (const file of await listMarkdownFiles(worksDir)) {
      let otherText: string;
      try {
        otherText = await readFile(join(worksDir, file), 'utf8');
      } catch {
        continue;
      }
      const otherFront = readFrontMatter(otherText);
      if (!isRecord(otherFront)) {
        continue;
      }
      const otherId =
        typeof otherFront['id'] === 'string' ? otherFront['id'] : file.slice(0, -'.md'.length);
      if (
        otherId !== workId &&
        otherFront['kind'] === 'single' &&
        otherFront['assetId'] === work.assetId
      ) {
        return { ok: false, reason: 'single-asset-conflict', conflictingWorkId: otherId };
      }
    }
  }

  // 读取 project.json 核验地址池。
  let projectDoc;
  try {
    const readResult = await readProjectDocument(root);
    if (!readResult.ok) {
      return { ok: false, reason: 'unreadable', detail: 'project.json schemaVersion unsupported' };
    }
    projectDoc = readResult.value;
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }
  const addressCheck = ensureEntityAddresses({
    locales: projectDoc.value.site.locales,
    currentAddresses: projectDoc.value.addresses,
    entityId: workId,
    fallbackPrefix: 'work',
    parentId: null,
    isHome: false,
  });

  // 读取 content/collections.json，准备回挂仍存活的原属合集。
  const rawCollections = await readRawJsonArray(collectionsFilePath(root));
  if (!rawCollections.ok) {
    return { ok: false, reason: 'unreadable', detail: rawCollections.detail };
  }
  const candidateCollectionIds = [
    ...new Set([...entry.detached, ...entry.references.collectionIds]),
  ];
  const existingCollectionIdSet = new Set<string>();
  for (const item of rawCollections.items) {
    if (isRecord(item) && typeof item['id'] === 'string') {
      existingCollectionIdSet.add(item['id']);
    }
  }
  const reattachedCollectionIds: string[] = [];
  const skippedCollectionIds: string[] = [];
  for (const colId of candidateCollectionIds) {
    if (existingCollectionIdSet.has(colId)) {
      reattachedCollectionIds.push(colId);
    } else {
      skippedCollectionIds.push(colId);
    }
  }
  const reattachSet = new Set(reattachedCollectionIds);
  let collectionsChanged = false;
  const nextCollections = rawCollections.items.map((item) => {
    if (!isRecord(item) || typeof item['id'] !== 'string' || !reattachSet.has(item['id'])) {
      return item;
    }
    const existingWorkIds = Array.isArray(item['workIds'])
      ? item['workIds'].filter((value): value is string => typeof value === 'string')
      : [];
    if (existingWorkIds.includes(workId)) {
      return item;
    }
    collectionsChanged = true;
    return { ...item, workIds: [...existingWorkIds, workId] };
  });

  // 动盘 + 失败回退现场
  const worksDir = worksDirPath(root);
  try {
    await mkdir(worksDir, { recursive: true });
    const worksDirReal = await realpath(worksDir);
    if (!isStrictlyWithin(verified.projectReal, worksDirReal)) {
      return { ok: false, reason: 'path-escape', detail: 'content/works escapes project root' };
    }
    await renameWithRetry(verified.trashFileAbs, targetAbs);
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const changedPaths: string[] = [toPosix(relative(root, targetAbs))];
  const collectionsFile = collectionsFilePath(root);

  if (collectionsChanged) {
    try {
      await writeTextAtomic(collectionsFile, canonicalJson(nextCollections));
      changedPaths.push(toPosix(relative(root, collectionsFile)));
    } catch (error) {
      await renameWithRetry(targetAbs, verified.trashFileAbs).catch(() => undefined);
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  if (addressCheck.changed) {
    try {
      if (projectDoc.kind === 'v2') {
        await writeProjectV2(root, { ...projectDoc.value, addresses: addressCheck.nextAddresses });
      } else {
        await writeProject(root, { ...projectDoc.value, addresses: addressCheck.nextAddresses });
      }
      changedPaths.push(PROJECT_FILE_NAME);
    } catch (error) {
      if (collectionsChanged) {
        await writeTextAtomic(collectionsFile, canonicalJson(rawCollections.items)).catch(
          () => undefined,
        );
      }
      await renameWithRetry(targetAbs, verified.trashFileAbs).catch(() => undefined);
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  const nextManifest = manifest.map((item, idx) =>
    idx === entryIndex
      ? {
          ...item,
          restored: true,
          ...(options.restoredAt === undefined ? {} : { restoredAt: options.restoredAt }),
        }
      : item,
  );
  try {
    await writeTextAtomic(trashManifestPath(root), canonicalJson(nextManifest));
  } catch (error) {
    if (addressCheck.changed) {
      if (projectDoc.kind === 'v2') {
        await writeProjectV2(root, projectDoc.value).catch(() => undefined);
      } else {
        await writeProject(root, projectDoc.value).catch(() => undefined);
      }
    }
    if (collectionsChanged) {
      await writeTextAtomic(collectionsFile, canonicalJson(rawCollections.items)).catch(
        () => undefined,
      );
    }
    await renameWithRetry(targetAbs, verified.trashFileAbs).catch(() => undefined);
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  return {
    ok: true,
    id: workId,
    title: work.title,
    work,
    changedPaths,
    reattachedCollectionIds,
    skippedCollectionIds,
    adjustedAddresses: addressCheck.adjustedAddresses,
  };
}

/**
 * 从 `.trash/content/collections/<id>.json` 恢复单个合集（ADR-0121 / D-323）。
 *
 * - 父合集不存在时按 Owner Q1=1 自动提升至顶层（`parentId: null`，`order = maxRootOrder + 1`）；
 * - 自动过滤掉已不存在的作品 ID，避免破坏 CHK-06。
 *
 * 调用方必须已持有项目 `.lock`。
 */
export async function restoreCollectionFromTrash(
  root: string,
  collectionId: string,
  options: RestoreContentOptions = {},
): Promise<RestoreCollectionOutcome> {
  if (!ID_PATTERN.test(collectionId)) {
    return { ok: false, reason: 'invalid-id' };
  }

  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return { ok: false, reason: 'unreadable', detail: 'trash manifest is corrupt' };
  }
  const entryIndex = findLatestActiveEntryIndex(manifest, 'collection', collectionId);
  if (entryIndex < 0) {
    return { ok: false, reason: 'not-found' };
  }
  const entry = manifest[entryIndex]!;

  const verified = await verifyTrashContentFile(root, 'collection', collectionId, entry.trashPath);
  if (!verified.ok) {
    return {
      ok: false,
      reason: verified.reason,
      ...(verified.detail === undefined ? {} : { detail: verified.detail }),
    };
  }

  if (!(await assertNoSymlinkChain(root, ['content', 'collections.json']))) {
    return {
      ok: false,
      reason: 'path-escape',
      detail: 'symlink in content/collections.json chain',
    };
  }

  const collectionsFile = collectionsFilePath(root);
  const rawCollections = await readRawJsonArray(collectionsFile);
  if (!rawCollections.ok) {
    return { ok: false, reason: 'unreadable', detail: rawCollections.detail };
  }

  const existingIds = new Set<string>();
  let maxRootOrder = -1;
  for (const item of rawCollections.items) {
    if (!isRecord(item) || typeof item['id'] !== 'string') {
      continue;
    }
    existingIds.add(item['id']);
    if (item['parentId'] === null || item['parentId'] === undefined) {
      const orderVal = item['order'];
      if (typeof orderVal === 'number' && Number.isInteger(orderVal) && orderVal > maxRootOrder) {
        maxRootOrder = orderVal;
      }
    }
  }
  if (existingIds.has(collectionId)) {
    return { ok: false, reason: 'already-exists' };
  }

  let rawSnapshot: unknown;
  try {
    const text = await readFile(verified.trashFileReal, 'utf8');
    rawSnapshot = JSON.parse(text.replace(/^\uFEFF/u, ''));
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }
  const parsedCollection = CollectionSchema.safeParse(rawSnapshot);
  if (
    !parsedCollection.success ||
    parsedCollection.data.id !== collectionId ||
    !isRecord(rawSnapshot)
  ) {
    return {
      ok: false,
      reason: 'unreadable',
      detail: 'trashed collection snapshot failed validation',
    };
  }

  // 父合集不存在时自动升顶（Owner Q1=1）。
  let parentPromotedToRoot = false;
  let nextParentId = parsedCollection.data.parentId;
  let nextOrder = parsedCollection.data.order;
  if (nextParentId !== null && !existingIds.has(nextParentId)) {
    nextParentId = null;
    nextOrder = maxRootOrder + 1;
    parentPromotedToRoot = true;
  }

  // 过滤已不存在的作品 ID，确保不引入悬空 workIds。
  const liveWorkIds = new Set(
    (await listMarkdownFiles(worksDirPath(root))).map((file) => file.slice(0, -'.md'.length)),
  );
  const reattachedWorkIds: string[] = [];
  const skippedWorkIds: string[] = [];
  for (const wid of parsedCollection.data.workIds) {
    if (liveWorkIds.has(wid)) {
      reattachedWorkIds.push(wid);
    } else {
      skippedWorkIds.push(wid);
    }
  }

  const restoredRaw: Record<string, unknown> = {
    ...rawSnapshot,
    parentId: nextParentId,
    order: nextOrder,
    workIds: reattachedWorkIds,
  };
  const revalidated = CollectionSchema.safeParse(restoredRaw);
  if (!revalidated.success) {
    return {
      ok: false,
      reason: 'unreadable',
      detail: 'restored collection failed schema validation',
    };
  }

  try {
    await writeTextAtomic(collectionsFile, canonicalJson([...rawCollections.items, restoredRaw]));
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const nextManifest = manifest.map((item, idx) =>
    idx === entryIndex
      ? {
          ...item,
          restored: true,
          ...(options.restoredAt === undefined ? {} : { restoredAt: options.restoredAt }),
        }
      : item,
  );
  try {
    await writeTextAtomic(trashManifestPath(root), canonicalJson(nextManifest));
  } catch (error) {
    await writeTextAtomic(collectionsFile, canonicalJson(rawCollections.items)).catch(
      () => undefined,
    );
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  // 快照文件在恢复与清单更新均落盘后再移除单文件，不影响已成功恢复。
  await unlink(verified.trashFileReal).catch(() => undefined);

  return {
    ok: true,
    id: collectionId,
    title: revalidated.data.name,
    collection: revalidated.data,
    changedPaths: [toPosix(relative(root, collectionsFile))],
    parentPromotedToRoot,
    reattachedWorkIds,
    skippedWorkIds,
  };
}

/**
 * 从 `.trash/content/pages/<id>.md` 恢复单个页面（ADR-0121 / D-323）。
 *
 * - 守卫 `home` 与 `detail-preset` 单例约束；
 * - 父页面不存在时按 Owner Q1=1 自动升顶（`parentId: null`，保留正文）；
 * - 按 Owner Q2=1 默认不自动回填 `project.navigation`，返回 `hadNavigationSlots` 供界面提示；
 * - 校验并按需修复 `project.addresses`（含 I-07 父前缀与重名防冲突）。
 *
 * 调用方必须已持有项目 `.lock`。
 */
export async function restorePageFromTrash(
  root: string,
  pageId: string,
  options: RestoreContentOptions = {},
): Promise<RestorePageOutcome> {
  if (!ID_PATTERN.test(pageId)) {
    return { ok: false, reason: 'invalid-id' };
  }

  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return { ok: false, reason: 'unreadable', detail: 'trash manifest is corrupt' };
  }
  const entryIndex = findLatestActiveEntryIndex(manifest, 'page', pageId);
  if (entryIndex < 0) {
    return { ok: false, reason: 'not-found' };
  }
  const entry = manifest[entryIndex]!;

  const verified = await verifyTrashContentFile(root, 'page', pageId, entry.trashPath);
  if (!verified.ok) {
    return {
      ok: false,
      reason: verified.reason,
      ...(verified.detail === undefined ? {} : { detail: verified.detail }),
    };
  }

  const pageFileName = `${pageId}.md`;
  if (!(await assertNoSymlinkChain(root, ['content', 'pages', pageFileName]))) {
    return { ok: false, reason: 'path-escape', detail: 'symlink in content/pages target chain' };
  }
  const targetAbs = join(pagesDirPath(root), pageFileName);
  try {
    await lstat(targetAbs);
    return { ok: false, reason: 'already-exists' };
  } catch (error) {
    if (!isAbsentError(error)) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  let projectDoc;
  try {
    const readResult = await readProjectDocument(root);
    if (!readResult.ok) {
      return { ok: false, reason: 'unreadable', detail: 'project.json schemaVersion unsupported' };
    }
    projectDoc = readResult.value;
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  let markdownText: string;
  try {
    markdownText = await readFile(verified.trashFileReal, 'utf8');
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }
  const front = readFrontMatter(markdownText);
  const body = readFrontMatterBody(markdownText);
  const parsedPage =
    projectDoc.kind === 'v2' ? PageV2Schema.safeParse(front) : PageSchema.safeParse(front);
  if (!parsedPage.success || parsedPage.data.id !== pageId || !isRecord(front)) {
    return {
      ok: false,
      reason: 'unreadable',
      detail: 'trashed page frontmatter failed validation',
    };
  }
  const page = parsedPage.data;

  // 扫描现存页面以校验 home / detail-preset 单例约束与父页面存活状态。
  const pagesDir = pagesDirPath(root);
  const activePageIds = new Set<string>();
  let hasActiveHome = false;
  let hasActiveDetailPreset = false;
  for (const file of await listMarkdownFiles(pagesDir)) {
    let otherText: string;
    try {
      otherText = await readFile(join(pagesDir, file), 'utf8');
    } catch {
      continue;
    }
    const otherFront = readFrontMatter(otherText);
    const otherId =
      isRecord(otherFront) && typeof otherFront['id'] === 'string'
        ? otherFront['id']
        : file.slice(0, -'.md'.length);
    activePageIds.add(otherId);
    if (isRecord(otherFront)) {
      if (otherFront['kind'] === 'home') hasActiveHome = true;
      if (otherFront['kind'] === 'detail-preset') hasActiveDetailPreset = true;
    }
  }

  if (page.kind === 'home' && hasActiveHome) {
    return { ok: false, reason: 'home-protected' };
  }
  if (page.kind === 'detail-preset' && hasActiveDetailPreset) {
    return { ok: false, reason: 'detail-preset-exists' };
  }

  // 父页面不存在时按 Owner Q1=1 自动升顶；按 Owner Q2=1 默认不挂回顶部导航，
  // 若 frontmatter 的 inNavigation 为 true 但 project.navigation 无该页，需同步置 false（ADR-0057 §2.2）。
  const parentPromotedToRoot = page.parentId !== null && !activePageIds.has(page.parentId);
  const effectiveParentId = parentPromotedToRoot ? null : page.parentId;
  const inProjectNav = projectDoc.value.navigation.some((item) => item.pageId === pageId);
  const needsResetInNavigation = page.inNavigation === true && !inProjectNav;

  let rewrittenMarkdown: string | null = null;
  if (parentPromotedToRoot || needsResetInNavigation) {
    const nextFront = {
      ...front,
      ...(parentPromotedToRoot ? { parentId: null } : {}),
      ...(needsResetInNavigation ? { inNavigation: false } : {}),
    };
    const rechecked =
      projectDoc.kind === 'v2'
        ? PageV2Schema.safeParse(nextFront)
        : PageSchema.safeParse(nextFront);
    if (!rechecked.success) {
      return { ok: false, reason: 'unreadable', detail: 'updated page failed schema validation' };
    }
    rewrittenMarkdown = writeFrontMatter(nextFront, body);
  }

  const addressCheck =
    page.kind === 'detail-preset'
      ? {
          nextAddresses: projectDoc.value.addresses,
          changed: false,
          adjustedAddresses: {},
          homeIndexConflict: false,
        }
      : ensureEntityAddresses({
          locales: projectDoc.value.site.locales,
          currentAddresses: projectDoc.value.addresses,
          entityId: pageId,
          fallbackPrefix: 'page',
          parentId: effectiveParentId,
          isHome: page.kind === 'home',
        });

  if (addressCheck.homeIndexConflict) {
    return {
      ok: false,
      reason: 'home-protected',
      detail: 'index address is already occupied by another entity',
    };
  }

  try {
    await mkdir(pagesDir, { recursive: true });
    const pagesDirReal = await realpath(pagesDir);
    if (!isStrictlyWithin(verified.projectReal, pagesDirReal)) {
      return { ok: false, reason: 'path-escape', detail: 'content/pages escapes project root' };
    }
    if (rewrittenMarkdown !== null) {
      await writeTextAtomic(targetAbs, rewrittenMarkdown);
    } else {
      await renameWithRetry(verified.trashFileAbs, targetAbs);
    }
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const rollbackPageFile = async (): Promise<void> => {
    if (rewrittenMarkdown !== null) {
      await unlink(targetAbs).catch(() => undefined);
    } else {
      await renameWithRetry(targetAbs, verified.trashFileAbs).catch(() => undefined);
    }
  };

  const changedPaths: string[] = [toPosix(relative(root, targetAbs))];

  if (addressCheck.changed) {
    try {
      if (projectDoc.kind === 'v2') {
        await writeProjectV2(root, { ...projectDoc.value, addresses: addressCheck.nextAddresses });
      } else {
        await writeProject(root, { ...projectDoc.value, addresses: addressCheck.nextAddresses });
      }
      changedPaths.push(PROJECT_FILE_NAME);
    } catch (error) {
      await rollbackPageFile();
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  const nextManifest = manifest.map((item, idx) =>
    idx === entryIndex
      ? {
          ...item,
          restored: true,
          ...(options.restoredAt === undefined ? {} : { restoredAt: options.restoredAt }),
        }
      : item,
  );
  try {
    await writeTextAtomic(trashManifestPath(root), canonicalJson(nextManifest));
  } catch (error) {
    if (addressCheck.changed) {
      if (projectDoc.kind === 'v2') {
        await writeProjectV2(root, projectDoc.value).catch(() => undefined);
      } else {
        await writeProject(root, projectDoc.value).catch(() => undefined);
      }
    }
    await rollbackPageFile();
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  // 升顶重写分支：在目标页与清单均落盘后移除原回收区单文件。
  if (rewrittenMarkdown !== null) {
    await unlink(verified.trashFileReal).catch(() => undefined);
  }

  return {
    ok: true,
    id: pageId,
    title: page.title,
    pageKind: page.kind,
    changedPaths,
    parentPromotedToRoot,
    hadNavigationSlots: entry.references.navigationSlots.length > 0,
    adjustedAddresses: addressCheck.adjustedAddresses,
    checkRecommended: true,
  };
}

/**
 * 显式彻底清理回收区中**单条**作品、合集或页面记录（ADR-0121 / D-323）。
 *
 * 调用方必须已持有项目 `.lock`。仅允许对 `.trash/content/<dir>/<ULID>.<ext>` 执行单文件
 * `unlink`，严禁递归删目录或触碰活动 `content/**`、`assets/**` 与 `.git/**`。
 */
export async function purgeTrashedContent(
  root: string,
  kind: ContentTrashKind,
  id: string,
): Promise<PurgeContentOutcome> {
  if (!ID_PATTERN.test(id)) {
    return { ok: false, reason: 'invalid-id' };
  }

  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return { ok: false, reason: 'unreadable', detail: 'trash manifest is corrupt' };
  }
  const entryIndex = findLatestActiveEntryIndex(manifest, kind, id);
  if (entryIndex < 0) {
    return { ok: false, reason: 'not-found' };
  }

  const dirName = CONTENT_DIR_BY_KIND[kind];
  const fileName = `${id}${CONTENT_EXT_BY_KIND[kind]}`;

  let projectReal: string;
  try {
    projectReal = await realpath(root);
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  if (!(await assertNoSymlinkChain(root, ['.trash', 'content', dirName, fileName]))) {
    return { ok: false, reason: 'path-escape', detail: 'symlink in trash content purge chain' };
  }

  const trashRoot = trashDirPath(root);
  const trashContentDir = trashContentEntityPath(root, dirName);
  const targetFile = join(trashContentDir, fileName);

  let removedFile = false;
  let fileExists = false;
  try {
    const info = await lstat(targetFile);
    if (info.isSymbolicLink() || !info.isFile()) {
      return {
        ok: false,
        reason: 'path-escape',
        detail: 'purge target is not a regular file',
      };
    }
    fileExists = true;
  } catch (error) {
    if (!isAbsentError(error)) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  if (fileExists) {
    try {
      const trashRootReal = await realpath(trashRoot);
      const trashContentDirReal = await realpath(trashContentDir);
      const targetReal = await realpath(targetFile);
      if (
        !isStrictlyWithin(projectReal, trashRootReal) ||
        !isStrictlyWithin(trashRootReal, trashContentDirReal) ||
        !isStrictlyWithin(trashContentDirReal, targetReal) ||
        basename(targetReal) !== fileName
      ) {
        return {
          ok: false,
          reason: 'path-escape',
          detail: 'purge target escapes .trash/content/<dir>/<file>',
        };
      }
      await unlink(targetReal);
      removedFile = true;
    } catch (error) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  // 移除该 (kind, id) 全部未恢复活动条目，避免手改重复记录幽灵回显。
  const nextManifest = manifest.filter(
    (item) => !(item.kind === kind && item.id === id && isActiveTrashEntry(item)),
  );
  try {
    await writeTextAtomic(trashManifestPath(root), canonicalJson(nextManifest));
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  return { ok: true, kind, id, removedFile };
}
