/**
 * 原片回收站双保险原语（ADR-0118 / D-319）。
 *
 * 边界与安全约束：
 * 1. **调用方必须先持有项目 `.lock`**（AGENTS.md 红线 7）——本文件不读写、不改动 `lock.ts`；
 * 2. 引用检查覆盖单图作品 `assetId`、组照 `members` / `coverAssetId` / `sceneNotes` / `sceneNotesLocalized`、
 *    页面 v1 `catalog.entries[].imageAssetId`、页面 v2 板块绑定（`assets` / `entity-field(asset)` /
 *    `itemOverrides` / `system.legacy-module`）以及 `project.settings.mediaProtection.watermark.logoAssetId`；
 * 3. 原片移入 `<root>/.trash/assets/<id>/<basename>`，严格路径围栏校验（禁止 `..`、绝对路径与符号链接逃逸）；
 * 4. 彻底清理对单个合法 ULID 子目录 `<root>/.trash/assets/<id>` 仅逐文件 `unlinkWithRetry` + 空目录 `rmdirWithRetry`，
 *    绝不触碰 `assets/originals/` 或父目录；仅在确认孤儿派生缓存目录 `assets/public/<64-hex-sha256>/` 严格通过
 *    `lstat`/`realpath` 围栏且无活体/回收站引用后，以有界重试清理派生缓存。
 */

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { AssetSchema, type Asset } from '@psb/core-schema';

import {
  errorMessage,
  renameWithRetry,
  rmWithRetry,
  rmdirWithRetry,
  unlinkWithRetry,
  writeTextAtomic,
} from './atomic.js';
import { canonicalJson } from './canonical.js';
import { readFrontMatter } from './frontmatter.js';
import { normalizeOriginalRelativePath, resolveSafeOriginalPath } from './original-path.js';
import {
  GITIGNORE_FILE_NAME,
  assetsIndexFilePath,
  originalsDirPath,
  pagesDirPath,
  projectFilePath,
  publicDirPath,
  trashAssetsDirPath,
  trashDirPath,
  trashManifestPath,
  worksDirPath,
} from './paths.js';
import { ID_PATTERN } from './project.js';
import { isPathWithinRoot } from './project-blocks.js';
import {
  ensureTrashGitignoreLine,
  readTrashManifest,
  type TrashManifestEntry,
  type TrashRecord,
  type TrashReferences,
} from './trash.js';

export type AssetReferenceKind =
  | 'single-work'
  | 'series-member'
  | 'series-cover'
  | 'series-scene-note'
  | 'page-catalog'
  | 'page-block-binding'
  | 'watermark-logo';

export interface AssetReference {
  readonly kind: AssetReferenceKind;
  readonly id: string;
}

export interface MoveAssetToTrashOptions {
  readonly deletedAt: string;
}

export interface AssetTrashRecord extends TrashRecord {
  readonly kind: 'asset';
  readonly assetSnapshot: Asset;
  readonly fileMissing?: boolean;
}

export type MoveAssetToTrashFailureReason =
  'invalid-id' | 'not-found' | 'referenced' | 'path-escape' | 'unreadable';

export type MoveAssetToTrashOutcome =
  | { readonly ok: true; readonly record: AssetTrashRecord }
  | {
      readonly ok: false;
      readonly reason: MoveAssetToTrashFailureReason;
      readonly references?: readonly AssetReference[];
      readonly detail?: string;
    };

export interface TrashedAssetEntry extends TrashManifestEntry {
  readonly kind: 'asset';
  readonly assetSnapshot: Asset;
}

export interface RestoreAssetOptions {
  readonly restoredAt?: string;
}

export type RestoreAssetFailureReason =
  | 'invalid-id'
  | 'not-found'
  | 'already-exists'
  | 'file-missing'
  | 'target-exists'
  | 'path-escape'
  | 'unreadable';

export type RestoreAssetOutcome =
  | { readonly ok: true; readonly asset: Asset; readonly changedPaths: readonly string[] }
  | { readonly ok: false; readonly reason: RestoreAssetFailureReason; readonly detail?: string };

export type PurgeAssetFailureReason = 'invalid-id' | 'not-found' | 'path-escape' | 'unreadable';

export type PurgeAssetOutcome =
  | { readonly ok: true; readonly id: string; readonly removedFile: boolean }
  | { readonly ok: false; readonly reason: PurgeAssetFailureReason; readonly detail?: string };

export type ReconcileAssetTrashFailureReason = 'invalid-sha256' | 'path-escape' | 'unreadable';

export type ReconcileAssetTrashOutcome =
  | {
      readonly ok: true;
      readonly removedIds: readonly string[];
      readonly removedFiles: number;
    }
  | {
      readonly ok: false;
      readonly reason: ReconcileAssetTrashFailureReason;
      readonly detail?: string;
    };

const ASSET_TRASH_COMMAND = 'content asset delete';

const EMPTY_REFERENCES: TrashReferences = {
  collectionIds: [],
  pageIds: [],
  workIds: [],
  childCollectionIds: [],
  childPageIds: [],
  navigationSlots: [],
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

async function listMarkdownFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => name.endsWith('.md')).sort();
  } catch {
    return [];
  }
}

function samePath(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isStrictlyWithin(parent: string, candidate: string): boolean {
  return isPathWithinRoot(parent, candidate) && !samePath(parent, candidate);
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

async function readRawAssets(
  root: string,
): Promise<
  | { readonly ok: true; readonly items: unknown[] }
  | { readonly ok: false; readonly detail?: string }
> {
  let text: string;
  try {
    text = await readFile(assetsIndexFilePath(root), 'utf8');
  } catch (error) {
    if (isAbsentError(error)) {
      return { ok: true, items: [] };
    }
    return { ok: false, detail: errorMessage(error) };
  }
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/u, ''));
    if (!Array.isArray(parsed)) {
      return { ok: false, detail: 'assets.json is not an array' };
    }
    return { ok: true, items: parsed };
  } catch (error) {
    return { ok: false, detail: errorMessage(error) };
  }
}

function scanBindingForAsset(binding: unknown, assetId: string): boolean {
  if (!isRecord(binding)) {
    return false;
  }
  const type = binding['type'];
  if (type === 'assets' && Array.isArray(binding['assetIds'])) {
    if (binding['assetIds'].includes(assetId)) {
      return true;
    }
  }
  if (type === 'entity-field' && binding['entity'] === 'asset' && binding['id'] === assetId) {
    return true;
  }
  const overrides = binding['itemOverrides'];
  if (isRecord(overrides) && Object.prototype.hasOwnProperty.call(overrides, assetId)) {
    return true;
  }
  return false;
}

function scanCatalogEntriesForAsset(moduleValue: unknown, assetId: string): boolean {
  if (!isRecord(moduleValue) || moduleValue['type'] !== 'catalog') {
    return false;
  }
  const entries = moduleValue['entries'];
  if (!Array.isArray(entries)) {
    return false;
  }
  return entries.some((entry) => isRecord(entry) && entry['imageAssetId'] === assetId);
}

/**
 * 扫描全项目对某个原片 ID 的引用（只读；不要求原片仍存在于 `assets.json`）。
 *
 * 覆盖：单图 `assetId`、组照 `members` / `coverAssetId` / `sceneNotes` / `sceneNotesLocalized`、
 * 页面 v1 `catalog.entries[].imageAssetId`、页面 v2 板块 `bindings`
 * （`assets` / `entity-field(asset)` / `itemOverrides` / `system.legacy-module`）
 * 以及 `project.settings.mediaProtection.watermark.logoAssetId`。
 */
export async function findAssetReferences(
  root: string,
  assetId: string,
): Promise<AssetReference[]> {
  if (!ID_PATTERN.test(assetId)) {
    return [];
  }
  const found = new Map<string, AssetReference>();
  const addRef = (kind: AssetReferenceKind, id: string): void => {
    const key = `${kind}:${id}`;
    if (!found.has(key)) {
      found.set(key, { kind, id });
    }
  };

  // 1. 作品引用（单图 + 组照成员 + 组照封面 + 组照场景说明）
  const worksDir = worksDirPath(root);
  for (const file of await listMarkdownFiles(worksDir)) {
    let text: string;
    try {
      text = await readFile(join(worksDir, file), 'utf8');
    } catch {
      continue;
    }
    const front = readFrontMatter(text);
    if (!isRecord(front)) {
      continue;
    }
    const workId = typeof front['id'] === 'string' ? front['id'] : file.slice(0, -'.md'.length);
    if (front['kind'] === 'single' && front['assetId'] === assetId) {
      addRef('single-work', workId);
    } else if (front['kind'] === 'series') {
      if (Array.isArray(front['members']) && front['members'].includes(assetId)) {
        addRef('series-member', workId);
      }
      if (front['coverAssetId'] === assetId) {
        addRef('series-cover', workId);
      }
      const citedBySceneNotes =
        (isRecord(front['sceneNotes']) &&
          Object.prototype.hasOwnProperty.call(front['sceneNotes'], assetId)) ||
        (isRecord(front['sceneNotesLocalized']) &&
          Object.prototype.hasOwnProperty.call(front['sceneNotesLocalized'], assetId));
      if (citedBySceneNotes) {
        addRef('series-scene-note', workId);
      }
    }
  }

  // 2. 页面引用（v1 目录配图 + v2 板块绑定与遗留目录块）
  const pagesDir = pagesDirPath(root);
  for (const file of await listMarkdownFiles(pagesDir)) {
    let text: string;
    try {
      text = await readFile(join(pagesDir, file), 'utf8');
    } catch {
      continue;
    }
    const front = readFrontMatter(text);
    if (!isRecord(front)) {
      continue;
    }
    const pageId = typeof front['id'] === 'string' ? front['id'] : file.slice(0, -'.md'.length);

    if (Array.isArray(front['modules'])) {
      for (const moduleItem of front['modules']) {
        if (scanCatalogEntriesForAsset(moduleItem, assetId)) {
          addRef('page-catalog', pageId);
        }
      }
    }

    const layout = front['layout'];
    if (isRecord(layout) && Array.isArray(layout['blocks'])) {
      for (const block of layout['blocks']) {
        if (!isRecord(block)) {
          continue;
        }
        if (
          block['source'] === 'system' &&
          block['blockId'] === 'system.legacy-module' &&
          scanCatalogEntriesForAsset(block['legacyPayload'], assetId)
        ) {
          addRef('page-catalog', pageId);
        }
        const bindings = block['bindings'];
        if (isRecord(bindings)) {
          for (const binding of Object.values(bindings)) {
            if (scanBindingForAsset(binding, assetId)) {
              addRef('page-block-binding', pageId);
            }
          }
        }
      }
    }
  }

  // 3. 项目水印徽标引用（容错直读 project.json，兼容 v1/v2 与编辑态文件）
  try {
    const projectText = await readFile(projectFilePath(root), 'utf8');
    const projectParsed: unknown = JSON.parse(projectText.replace(/^\uFEFF/u, ''));
    if (
      isRecord(projectParsed) &&
      isRecord(projectParsed['settings']) &&
      isRecord(projectParsed['settings']['mediaProtection']) &&
      isRecord(projectParsed['settings']['mediaProtection']['watermark']) &&
      projectParsed['settings']['mediaProtection']['watermark']['logoAssetId'] === assetId
    ) {
      addRef('watermark-logo', 'project');
    }
  } catch {
    // project.json 缺失或损坏时跳过水印徽标引用扫描，不阻断只读查询。
  }

  return [...found.values()].sort((left, right) =>
    left.kind < right.kind
      ? -1
      : left.kind > right.kind
        ? 1
        : left.id < right.id
          ? -1
          : left.id > right.id
            ? 1
            : 0,
  );
}

/**
 * 将未被引用的一张原片移入 `<root>/.trash/assets/<id>/<basename>` 并从 `content/assets.json` 移除。
 *
 * 调用方必须已持有项目 `.lock`。
 */
export async function moveAssetToTrash(
  root: string,
  assetId: string,
  options: MoveAssetToTrashOptions,
): Promise<MoveAssetToTrashOutcome> {
  if (!ID_PATTERN.test(assetId)) {
    return { ok: false, reason: 'invalid-id' };
  }

  const rawAssetsResult = await readRawAssets(root);
  if (!rawAssetsResult.ok) {
    return {
      ok: false,
      reason: 'unreadable',
      ...(rawAssetsResult.detail === undefined ? {} : { detail: rawAssetsResult.detail }),
    };
  }
  const index = rawAssetsResult.items.findIndex((item) => isRecord(item) && item['id'] === assetId);
  if (index < 0) {
    return { ok: false, reason: 'not-found' };
  }
  const parsedAsset = AssetSchema.safeParse(rawAssetsResult.items[index]);
  if (!parsedAsset.success) {
    return { ok: false, reason: 'unreadable', detail: 'asset record failed schema validation' };
  }
  const asset = parsedAsset.data;

  const references = await findAssetReferences(root, assetId);
  if (references.length > 0) {
    return { ok: false, reason: 'referenced', references };
  }

  const resolvedOriginal = await resolveSafeOriginalPath(root, asset.originalPath);
  let normalizedOriginal: string;
  let sourceAbs: string;
  let sourceReal: string | null = null;
  let fileMissing = false;
  if (!resolvedOriginal.ok) {
    if (resolvedOriginal.reason === 'missing') {
      const checked = normalizeOriginalRelativePath(asset.originalPath);
      if (checked === null) {
        return { ok: false, reason: 'path-escape', detail: 'invalid originalPath' };
      }
      normalizedOriginal = checked;
      sourceAbs = join(root, ...normalizedOriginal.split('/'));
      fileMissing = true;
    } else if (
      resolvedOriginal.reason === 'invalid-path' ||
      resolvedOriginal.reason === 'path-escape'
    ) {
      return {
        ok: false,
        reason: 'path-escape',
        detail: resolvedOriginal.detail ?? 'invalid originalPath',
      };
    } else {
      return {
        ok: false,
        reason: 'unreadable',
        detail: resolvedOriginal.detail ?? 'original path is unreadable',
      };
    }
  } else {
    normalizedOriginal = resolvedOriginal.normalized;
    sourceAbs = resolvedOriginal.absPath;
    sourceReal = resolvedOriginal.realPath;
  }

  const fileName = basename(normalizedOriginal);
  if (fileName === '' || fileName === '.' || fileName === '..') {
    return { ok: false, reason: 'path-escape', detail: 'invalid original file name' };
  }

  let projectReal: string;
  try {
    projectReal = await realpath(root);
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const existingManifest = await readTrashManifest(root);
  if (existingManifest === null) {
    return {
      ok: false,
      reason: 'unreadable',
      detail: `trash manifest is corrupt: ${trashManifestPath(root)}`,
    };
  }

  if (!(await assertNoSymlinkChain(root, ['.trash', 'assets', assetId]))) {
    return { ok: false, reason: 'path-escape', detail: 'symlink in trash path chain' };
  }

  let gitignoreChanged: boolean;
  try {
    gitignoreChanged = await ensureTrashGitignoreLine(root);
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }
  const changedPaths: string[] = [];
  if (gitignoreChanged) {
    changedPaths.push(GITIGNORE_FILE_NAME);
  }

  const sameOriginalRel = (left: string, right: string): boolean =>
    process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
  const remaining = rawAssetsResult.items.filter((_, itemIndex) => itemIndex !== index);
  const sharedOriginal = remaining.some((item) => {
    if (!isRecord(item)) {
      return false;
    }
    const otherOriginal =
      typeof item['originalPath'] === 'string'
        ? normalizeOriginalRelativePath(item['originalPath'])
        : null;
    return otherOriginal !== null && sameOriginalRel(otherOriginal, normalizedOriginal);
  });

  const trashAssetDir = join(trashAssetsDirPath(root), assetId);
  const trashFileAbs = join(trashAssetDir, fileName);
  const shouldCopyFile = !fileMissing && sharedOriginal;
  const shouldMoveFile = !fileMissing && !sharedOriginal;
  const trashRelative =
    shouldCopyFile || shouldMoveFile ? toPosix(relative(root, trashFileAbs)) : '';

  const undoTrashFile = async (): Promise<void> => {
    if (shouldCopyFile) {
      await unlinkWithRetry(trashFileAbs).catch(() => undefined);
      await rmdirWithRetry(trashAssetDir).catch(() => undefined);
    } else if (shouldMoveFile) {
      await renameWithRetry(trashFileAbs, sourceAbs).catch(() => undefined);
      await rmdirWithRetry(trashAssetDir).catch(() => undefined);
    }
  };

  if (shouldCopyFile || shouldMoveFile) {
    try {
      await mkdir(trashAssetDir, { recursive: true });
      const trashAssetsReal = await realpath(trashAssetsDirPath(root));
      const trashDirReal = await realpath(trashAssetDir);
      if (
        !isStrictlyWithin(projectReal, trashAssetsReal) ||
        !isStrictlyWithin(trashAssetsReal, trashDirReal)
      ) {
        return { ok: false, reason: 'path-escape', detail: 'trash directory escapes project root' };
      }
      if (shouldCopyFile) {
        await copyFile(sourceReal ?? sourceAbs, trashFileAbs);
      } else {
        await renameWithRetry(sourceAbs, trashFileAbs);
      }
    } catch (error) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  const assetsRel = toPosix(relative(root, assetsIndexFilePath(root)));
  try {
    await writeTextAtomic(assetsIndexFilePath(root), canonicalJson(remaining));
  } catch (error) {
    await undoTrashFile();
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }
  changedPaths.push(assetsRel);

  const manifestEntry: TrashManifestEntry = {
    deletedAt: options.deletedAt,
    command: ASSET_TRASH_COMMAND,
    commit: '',
    kind: 'asset',
    id: asset.id,
    title: asset.title,
    originalPath: normalizedOriginal,
    trashPath: trashRelative,
    detached: [],
    references: EMPTY_REFERENCES,
    assetSnapshot: asset,
    ...(fileMissing ? { fileMissing: true } : {}),
  };

  try {
    await writeTextAtomic(
      trashManifestPath(root),
      canonicalJson([...existingManifest, manifestEntry]),
    );
  } catch (error) {
    await writeTextAtomic(assetsIndexFilePath(root), canonicalJson(rawAssetsResult.items)).catch(
      () => undefined,
    );
    await undoTrashFile();
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const subject = `psb ${ASSET_TRASH_COMMAND}: ${asset.title.trim() === '' ? asset.id : asset.title.trim()}`;
  return {
    ok: true,
    record: {
      kind: 'asset',
      id: asset.id,
      title: asset.title,
      deletedAt: options.deletedAt,
      originalPath: normalizedOriginal,
      trashPath: trashRelative,
      command: ASSET_TRASH_COMMAND,
      subject,
      detached: [],
      references: EMPTY_REFERENCES,
      landing: { kind: 'origin', targetId: null },
      changedPaths,
      assetSnapshot: asset,
      ...(fileMissing ? { fileMissing: true } : {}),
    },
  };
}

/**
 * 列出回收区中尚未恢复、未被彻底清理的原片条目。
 *
 * 缺失或损坏的 `.trash/manifest.json` 退化返回 `[]`。
 */
export async function listTrashedAssets(root: string): Promise<TrashedAssetEntry[]> {
  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return [];
  }
  return manifest.filter(
    (entry): entry is TrashedAssetEntry =>
      entry.kind === 'asset' && entry.restored !== true && entry.assetSnapshot !== undefined,
  );
}

function findLatestActiveAssetEntryIndex(
  manifest: readonly TrashManifestEntry[],
  assetId: string,
): number {
  for (let index = manifest.length - 1; index >= 0; index -= 1) {
    const entry = manifest[index];
    if (
      entry !== undefined &&
      entry.kind === 'asset' &&
      entry.id === assetId &&
      entry.restored !== true
    ) {
      return index;
    }
  }
  return -1;
}

/**
 * 从 `.trash/assets/<id>/` 将原片恢复回 `originalPath` 并重新写入 `content/assets.json`。
 *
 * 调用方必须已持有项目 `.lock`。
 */
export async function restoreAssetFromTrash(
  root: string,
  assetId: string,
  options: RestoreAssetOptions = {},
): Promise<RestoreAssetOutcome> {
  if (!ID_PATTERN.test(assetId)) {
    return { ok: false, reason: 'invalid-id' };
  }

  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return { ok: false, reason: 'unreadable', detail: 'trash manifest is corrupt' };
  }
  const entryIndex = findLatestActiveAssetEntryIndex(manifest, assetId);
  if (entryIndex < 0) {
    return { ok: false, reason: 'not-found' };
  }
  const entry = manifest[entryIndex]!;
  if (entry.assetSnapshot === undefined) {
    return { ok: false, reason: 'unreadable', detail: 'missing assetSnapshot in trash manifest' };
  }
  const parsedAsset = AssetSchema.safeParse(entry.assetSnapshot);
  if (!parsedAsset.success) {
    return { ok: false, reason: 'unreadable', detail: 'invalid assetSnapshot in trash manifest' };
  }
  const asset = parsedAsset.data;

  const rawAssetsResult = await readRawAssets(root);
  if (!rawAssetsResult.ok) {
    return {
      ok: false,
      reason: 'unreadable',
      ...(rawAssetsResult.detail === undefined ? {} : { detail: rawAssetsResult.detail }),
    };
  }
  if (
    rawAssetsResult.items.some(
      (item) => isRecord(item) && (item['id'] === assetId || item['sha256'] === asset.sha256),
    )
  ) {
    return { ok: false, reason: 'already-exists' };
  }

  const normalizedOriginal = normalizeOriginalRelativePath(entry.originalPath);
  if (normalizedOriginal === null) {
    return { ok: false, reason: 'path-escape', detail: 'invalid originalPath in manifest' };
  }

  if (entry.fileMissing === true) {
    return { ok: false, reason: 'file-missing' };
  }

  // 兼容旧版共享原片移入回收站留下的空 trashPath 条目：仅当活原片仍在安全位置且 SHA-256 匹配时恢复索引。
  if (entry.trashPath.trim() === '') {
    const resolvedLive = await resolveSafeOriginalPath(root, normalizedOriginal);
    if (!resolvedLive.ok) {
      if (resolvedLive.reason === 'missing') {
        return { ok: false, reason: 'file-missing' };
      }
      if (resolvedLive.reason === 'invalid-path' || resolvedLive.reason === 'path-escape') {
        return {
          ok: false,
          reason: 'path-escape',
          detail: resolvedLive.detail ?? 'invalid originalPath',
        };
      }
      return {
        ok: false,
        reason: 'unreadable',
        detail: resolvedLive.detail ?? 'original file unreadable',
      };
    }
    let liveSha: string;
    try {
      liveSha = await sha256FileStream(resolvedLive.realPath);
    } catch (error) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
    if (liveSha !== asset.sha256) {
      return { ok: false, reason: 'file-missing' };
    }
    const assetsRel = toPosix(relative(root, assetsIndexFilePath(root)));
    try {
      await writeTextAtomic(
        assetsIndexFilePath(root),
        canonicalJson([...rawAssetsResult.items, asset]),
      );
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
      await writeTextAtomic(assetsIndexFilePath(root), canonicalJson(rawAssetsResult.items)).catch(
        () => undefined,
      );
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
    return { ok: true, asset, changedPaths: [assetsRel] };
  }

  const trashSegments = entry.trashPath.replace(/\\/gu, '/').split('/');
  if (
    trashSegments.length !== 4 ||
    trashSegments[0] !== '.trash' ||
    trashSegments[1] !== 'assets' ||
    trashSegments[2] !== assetId ||
    trashSegments.some((seg) => seg === '' || seg === '.' || seg === '..')
  ) {
    return { ok: false, reason: 'path-escape', detail: 'invalid trashPath in manifest' };
  }

  if (!(await assertNoSymlinkChain(root, trashSegments))) {
    return { ok: false, reason: 'path-escape', detail: 'symlink in trashPath chain' };
  }

  const trashAssetDir = join(trashAssetsDirPath(root), assetId);
  const trashFileAbs = join(root, ...trashSegments);

  let projectReal: string;
  try {
    projectReal = await realpath(root);
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  try {
    const info = await lstat(trashFileAbs);
    if (info.isSymbolicLink()) {
      return { ok: false, reason: 'path-escape', detail: 'trashed file is a symlink' };
    }
    if (!info.isFile()) {
      return { ok: false, reason: 'file-missing' };
    }
    const trashAssetsReal = await realpath(trashAssetsDirPath(root));
    const trashDirReal = await realpath(trashAssetDir);
    const trashFileReal = await realpath(trashFileAbs);
    if (
      !isStrictlyWithin(projectReal, trashAssetsReal) ||
      !isStrictlyWithin(trashAssetsReal, trashDirReal) ||
      !isStrictlyWithin(trashDirReal, trashFileReal)
    ) {
      return { ok: false, reason: 'path-escape', detail: 'trashed file escapes trash directory' };
    }
  } catch (error) {
    if (isAbsentError(error)) {
      return { ok: false, reason: 'file-missing' };
    }
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const originalSegments = normalizedOriginal.split('/');
  if (!(await assertNoSymlinkChain(root, originalSegments))) {
    return { ok: false, reason: 'path-escape', detail: 'symlink in destination path chain' };
  }

  const originalAbs = join(root, ...originalSegments);
  if (!isStrictlyWithin(originalsDirPath(root), originalAbs)) {
    return { ok: false, reason: 'path-escape', detail: 'destination escapes assets/originals' };
  }

  let targetAlreadyMatches = false;
  try {
    const targetInfo = await lstat(originalAbs);
    if (targetInfo.isSymbolicLink()) {
      return { ok: false, reason: 'path-escape', detail: 'destination is a symlink' };
    }
    if (!targetInfo.isFile()) {
      return { ok: false, reason: 'target-exists' };
    }
    const originalsReal = await realpath(originalsDirPath(root));
    const targetReal = await realpath(originalAbs);
    if (
      !isStrictlyWithin(projectReal, originalsReal) ||
      !isStrictlyWithin(originalsReal, targetReal)
    ) {
      return {
        ok: false,
        reason: 'path-escape',
        detail: 'destination escapes assets/originals',
      };
    }
    const existingSha = await sha256FileStream(targetReal);
    if (existingSha !== asset.sha256) {
      return { ok: false, reason: 'target-exists' };
    }
    // 目标路径已存在字节完全一致的原片（如孤儿原片或历史共享副本文档），直接复用并清理回收站副本（P2-03）。
    targetAlreadyMatches = true;
  } catch (error) {
    if (!isAbsentError(error)) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  if (!targetAlreadyMatches) {
    try {
      await mkdir(dirname(originalAbs), { recursive: true });
      const originalsReal = await realpath(originalsDirPath(root));
      const targetParentReal = await realpath(dirname(originalAbs));
      if (
        !isStrictlyWithin(projectReal, originalsReal) ||
        !isPathWithinRoot(originalsReal, targetParentReal)
      ) {
        return {
          ok: false,
          reason: 'path-escape',
          detail: 'destination parent escapes originals dir',
        };
      }
      await renameWithRetry(trashFileAbs, originalAbs);
    } catch (error) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  const assetsRel = toPosix(relative(root, assetsIndexFilePath(root)));
  try {
    await writeTextAtomic(
      assetsIndexFilePath(root),
      canonicalJson([...rawAssetsResult.items, asset]),
    );
  } catch (error) {
    if (!targetAlreadyMatches) {
      await renameWithRetry(originalAbs, trashFileAbs).catch(() => undefined);
    }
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
    await writeTextAtomic(assetsIndexFilePath(root), canonicalJson(rawAssetsResult.items)).catch(
      () => undefined,
    );
    if (!targetAlreadyMatches) {
      await renameWithRetry(originalAbs, trashFileAbs).catch(() => undefined);
    }
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  if (targetAlreadyMatches) {
    await unlinkWithRetry(trashFileAbs).catch(() => undefined);
  }
  await rmdirWithRetry(trashAssetDir).catch(() => undefined);

  return { ok: true, asset, changedPaths: [assetsRel] };
}

/**
 * 显式彻底清理回收区中**单张**原片（仅限 `<root>/.trash/assets/<ULID>` 内部）。
 *
 * 调用方必须已持有项目 `.lock`。严禁触碰 `assets/originals/` 或父目录，也绝不使用递归删除。
 */
export async function purgeTrashedAsset(root: string, assetId: string): Promise<PurgeAssetOutcome> {
  if (!ID_PATTERN.test(assetId)) {
    return { ok: false, reason: 'invalid-id' };
  }

  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return { ok: false, reason: 'unreadable', detail: 'trash manifest is corrupt' };
  }
  const entryIndex = findLatestActiveAssetEntryIndex(manifest, assetId);
  if (entryIndex < 0) {
    return { ok: false, reason: 'not-found' };
  }

  let projectReal: string;
  try {
    projectReal = await realpath(root);
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  if (!(await assertNoSymlinkChain(root, ['.trash', 'assets', assetId]))) {
    return { ok: false, reason: 'path-escape', detail: 'symlink in trash directory chain' };
  }

  const trashRoot = trashDirPath(root);
  const trashAssetsRoot = trashAssetsDirPath(root);
  const targetDir = join(trashAssetsRoot, assetId);

  let removedFile = false;
  let dirExists = false;
  try {
    const dirInfo = await lstat(targetDir);
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      return { ok: false, reason: 'path-escape', detail: 'trash target is not a plain directory' };
    }
    dirExists = true;
  } catch (error) {
    if (!isAbsentError(error)) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  // 阶段 1：删除任何文件或修改清单前，先完成目录围栏校验并全量预扫子项，拒绝嵌套目录与符号链接。
  let targetReal: string | null = null;
  let trashAssetsReal: string | null = null;
  const stagedFileNames: string[] = [];
  if (dirExists) {
    try {
      const trashRootReal = await realpath(trashRoot);
      trashAssetsReal = await realpath(trashAssetsRoot);
      targetReal = await realpath(targetDir);
      if (
        !isStrictlyWithin(projectReal, trashRootReal) ||
        !isStrictlyWithin(trashRootReal, trashAssetsReal) ||
        !isStrictlyWithin(trashAssetsReal, targetReal) ||
        basename(targetReal) !== assetId
      ) {
        return {
          ok: false,
          reason: 'path-escape',
          detail: 'purge target escapes .trash/assets/<id>',
        };
      }

      const entries = await readdir(targetReal);
      for (const name of entries) {
        const childPath = join(targetReal, name);
        const childInfo = await lstat(childPath);
        if (childInfo.isSymbolicLink() || childInfo.isDirectory()) {
          return {
            ok: false,
            reason: 'path-escape',
            detail: 'unexpected nested directory or symlink inside asset trash folder',
          };
        }
        stagedFileNames.push(name);
      }
    } catch (error) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  // 阶段 2：先将目标目录改名至同级暂存目录，再原子提交 manifest.json；清单提交失败时立即回滚改名。
  let stagingDir: string | null = null;
  if (dirExists && targetReal !== null && trashAssetsReal !== null) {
    stagingDir = join(
      trashAssetsReal,
      `.purge-staging-${assetId}-${randomBytes(4).toString('hex')}`,
    );
    try {
      await renameWithRetry(targetReal, stagingDir);
    } catch (error) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  const purgedShas = new Set<string>();
  const nextManifest = manifest.filter((item) => {
    const isTargetActive = item.kind === 'asset' && item.id === assetId && item.restored !== true;
    if (isTargetActive) {
      const sha = item.assetSnapshot?.sha256;
      if (typeof sha === 'string' && /^[0-9a-f]{64}$/u.test(sha)) {
        purgedShas.add(sha);
      }
      return false;
    }
    return true;
  });
  try {
    await writeTextAtomic(trashManifestPath(root), canonicalJson(nextManifest));
  } catch (error) {
    if (stagingDir !== null && targetReal !== null) {
      await renameWithRetry(stagingDir, targetReal).catch(() => undefined);
    }
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  // 清单已原子提交后再销毁暂存目录中的原片与空目录。
  if (stagingDir !== null) {
    try {
      for (const name of stagedFileNames) {
        await unlinkWithRetry(join(stagingDir, name));
        removedFile = true;
      }
      await rmdirWithRetry(stagingDir);
    } catch (error) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  // 安全清理孤儿派生图目录 assets/public/<sha256>/（仅在无其他活体或回收站条目引用同一 sha256 时执行）
  if (purgedShas.size > 0) {
    const liveAssets = await readRawAssets(root);
    for (const purgedSha of purgedShas) {
      const referencedByLive =
        !liveAssets.ok ||
        liveAssets.items.some((item) => isRecord(item) && item['sha256'] === purgedSha);
      const referencedByTrash = nextManifest.some(
        (item) =>
          item.kind === 'asset' &&
          item.restored !== true &&
          item.assetSnapshot?.sha256 === purgedSha,
      );
      if (!referencedByLive && !referencedByTrash) {
        const publicRoot = publicDirPath(root);
        const derivedDir = join(publicRoot, purgedSha);
        if (isStrictlyWithin(publicRoot, derivedDir)) {
          try {
            if (await assertNoSymlinkChain(root, ['assets', 'public', purgedSha])) {
              const publicReal = await realpath(publicRoot);
              const derivedInfo = await lstat(derivedDir);
              if (!derivedInfo.isSymbolicLink() && derivedInfo.isDirectory()) {
                const derivedReal = await realpath(derivedDir);
                if (
                  isStrictlyWithin(projectReal, publicReal) &&
                  isStrictlyWithin(publicReal, derivedReal) &&
                  basename(derivedReal) === purgedSha
                ) {
                  await rmWithRetry(derivedReal, { recursive: true, force: true });
                }
              }
            }
          } catch {
            // 派生目录不存在或清理失败时不阻断已完成的回收站清理。
          }
        }
      }
    }
  }

  return { ok: true, id: assetId, removedFile };
}

/**
 * 重新导入同一张原片（同 `sha256`）后，清理回收区中对应的活动僵尸条目与 `.trash/assets/<id>/` 冗余副本（P2-03）。
 *
 * 调用方必须已持有项目 `.lock`。严禁触碰 `assets/originals/` 或 `assets/public/<sha256>/`（均为刚重新入库的活体文件）。
 */
export async function reconcileReimportedAssetTrash(
  root: string,
  sha256: string,
): Promise<ReconcileAssetTrashOutcome> {
  if (!/^[0-9a-f]{64}$/u.test(sha256)) {
    return { ok: false, reason: 'invalid-sha256', detail: 'sha256 must be 64 lowercase hex chars' };
  }

  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return { ok: false, reason: 'unreadable', detail: 'trash manifest is corrupt' };
  }

  const matchedIndices = new Set<number>();
  const matchedIds: string[] = [];
  const seenIds = new Set<string>();
  for (let idx = 0; idx < manifest.length; idx += 1) {
    const entry = manifest[idx];
    if (
      entry !== undefined &&
      entry.kind === 'asset' &&
      entry.restored !== true &&
      entry.assetSnapshot?.sha256 === sha256
    ) {
      matchedIndices.add(idx);
      if (!seenIds.has(entry.id)) {
        seenIds.add(entry.id);
        matchedIds.push(entry.id);
      }
    }
  }

  if (matchedIndices.size === 0) {
    return { ok: true, removedIds: [], removedFiles: 0 };
  }

  let projectReal: string;
  try {
    projectReal = await realpath(root);
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const trashRoot = trashDirPath(root);
  const trashAssetsRoot = trashAssetsDirPath(root);

  // 阶段 1：删除任何文件前先对全部命中条目完成围栏校验，避免部分清理后中断。
  const cleanupTargets: Array<{ readonly dirReal: string; readonly files: readonly string[] }> = [];
  for (const id of matchedIds) {
    if (!ID_PATTERN.test(id)) {
      return {
        ok: false,
        reason: 'path-escape',
        detail: `invalid asset id in trash manifest: ${id}`,
      };
    }
    if (!(await assertNoSymlinkChain(root, ['.trash', 'assets', id]))) {
      return { ok: false, reason: 'path-escape', detail: 'symlink in trash directory chain' };
    }
    const targetDir = join(trashAssetsRoot, id);
    let dirExists = false;
    try {
      const dirInfo = await lstat(targetDir);
      if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
        return {
          ok: false,
          reason: 'path-escape',
          detail: 'trash target is not a plain directory',
        };
      }
      dirExists = true;
    } catch (error) {
      if (!isAbsentError(error)) {
        return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
      }
    }
    if (!dirExists) {
      continue;
    }

    try {
      const trashRootReal = await realpath(trashRoot);
      const trashAssetsReal = await realpath(trashAssetsRoot);
      const targetReal = await realpath(targetDir);
      if (
        !isStrictlyWithin(projectReal, trashRootReal) ||
        !isStrictlyWithin(trashRootReal, trashAssetsReal) ||
        !isStrictlyWithin(trashAssetsReal, targetReal) ||
        basename(targetReal) !== id
      ) {
        return {
          ok: false,
          reason: 'path-escape',
          detail: 'reconcile target escapes .trash/assets/<id>',
        };
      }
      const names = await readdir(targetReal);
      const files: string[] = [];
      for (const name of names) {
        const childPath = join(targetReal, name);
        const childInfo = await lstat(childPath);
        if (childInfo.isSymbolicLink() || childInfo.isDirectory()) {
          return {
            ok: false,
            reason: 'path-escape',
            detail: 'unexpected nested directory or symlink inside asset trash folder',
          };
        }
        files.push(childPath);
      }
      cleanupTargets.push({ dirReal: targetReal, files });
    } catch (error) {
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  // 阶段 2：清理已校验的回收区冗余副本并原子更新 manifest。
  let removedFiles = 0;
  try {
    for (const target of cleanupTargets) {
      for (const filePath of target.files) {
        await unlinkWithRetry(filePath);
        removedFiles += 1;
      }
      await rmdirWithRetry(target.dirReal);
    }
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  const nextManifest = manifest.filter((_, idx) => !matchedIndices.has(idx));
  try {
    await writeTextAtomic(trashManifestPath(root), canonicalJson(nextManifest));
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  return { ok: true, removedIds: matchedIds, removedFiles };
}
