import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as AtomicModule from '../../../packages/project-io/src/atomic.js';

const writeFault = vi.hoisted(() => ({
  failTargetSuffix: null as string | null,
}));

vi.mock('../../../packages/project-io/src/atomic.js', async (original) => {
  const actual = await original<typeof AtomicModule>();
  return {
    ...actual,
    writeTextAtomic: async (target: string, content: string) => {
      if (
        writeFault.failTargetSuffix !== null &&
        target.replace(/\\/gu, '/').endsWith(writeFault.failTargetSuffix)
      ) {
        const suffix = writeFault.failTargetSuffix;
        writeFault.failTargetSuffix = null;
        throw Object.assign(new Error(`injected writeTextAtomic failure for ${suffix}`), {
          code: 'EIO',
        });
      }
      return actual.writeTextAtomic(target, content);
    },
  };
});

import type { Asset } from '../../../packages/core-schema/src/index.js';
import {
  assetsIndexFilePath,
  canonicalJson,
  findAssetReferences,
  listTrashedAssets,
  moveAssetToTrash,
  moveWorkToTrash,
  originalsDirPath,
  purgeTrashedAsset,
  readTrashManifest,
  reconcileReimportedAssetTrash,
  restoreAssetFromTrash,
  trashAssetsDirPath,
  trashManifestPath,
  writeFrontMatter,
} from '../../../packages/project-io/src/index.js';
import { ULID, makeTempDir, removeTempDir, writeSampleProject } from './helpers.js';

const dirs: string[] = [];
afterEach(async () => {
  writeFault.failTargetSuffix = null;
  for (const dir of dirs.splice(0)) {
    await removeTempDir(dir);
  }
});

const ASSET_ID_1 = '01J9Z6Q8V3XK2M4N5P7R9T1W6A';
const ASSET_ID_2 = '01J9Z6Q8V3XK2M4N5P7R9T1W6B';
const WORK_SINGLE_ID = '01J9Z6Q8V3XK2M4N5P7R9T1W7A';
const WORK_SERIES_ID = '01J9Z6Q8V3XK2M4N5P7R9T1W7B';
const PAGE_ID = '01J9Z6Q8V3XK2M4N5P7R9T1W8A';
const INSTANCE_ID = '01J9Z6Q8V3XK2M4N5P7R9T1W9A';
const DELETED_AT = '2026-12-19T06:00:00.000Z';

function sampleAsset(id: string, originalPath: string, title = '海雾'): Asset {
  const fill = id.endsWith('B') ? 'c' : 'a';
  return {
    id,
    sha256: fill.repeat(64),
    bytes: 12,
    mime: 'image/jpeg',
    width: 1200,
    height: 800,
    originalPath,
    importedAt: '2026-12-01T00:00:00.000Z',
    title,
    text: { 'zh-CN': '海岸' },
    exif: null,
    params: [],
  };
}

async function seedProjectWithAssets(root: string, assets: readonly Asset[]): Promise<void> {
  await writeSampleProject(root);
  await mkdir(join(root, 'content'), { recursive: true });
  await writeFile(assetsIndexFilePath(root), canonicalJson([...assets]), 'utf8');
  for (const asset of assets) {
    const abs = join(root, ...asset.originalPath.split('/'));
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, Buffer.from(`bytes:${asset.id}`), 'utf8');
  }
}

describe('asset trash double-insurance primitives (ADR-0118)', () => {
  it('blocks deletion when referenced by single work, series member/cover, page catalog, v2 block binding, or watermark logo', async () => {
    const root = await makeTempDir('asset-trash-refs', dirs);
    const asset = sampleAsset(ASSET_ID_1, 'assets/originals/2026/a.jpg');
    await seedProjectWithAssets(root, [asset]);

    // single work
    await mkdir(join(root, 'content', 'works'), { recursive: true });
    await writeFile(
      join(root, 'content', 'works', `${WORK_SINGLE_ID}.md`),
      writeFrontMatter(
        {
          id: WORK_SINGLE_ID,
          kind: 'single',
          title: '单图',
          text: {},
          customFields: [],
          createdAt: '2026-12-01T00:00:00.000Z',
          assetId: ASSET_ID_1,
        },
        '',
      ),
      'utf8',
    );
    // series member + cover
    await writeFile(
      join(root, 'content', 'works', `${WORK_SERIES_ID}.md`),
      writeFrontMatter(
        {
          id: WORK_SERIES_ID,
          kind: 'series',
          title: '组照',
          text: {},
          customFields: [],
          createdAt: '2026-12-01T00:00:00.000Z',
          members: [ASSET_ID_1, ASSET_ID_2],
          coverAssetId: ASSET_ID_1,
          sceneNotes: {},
        },
        '',
      ),
      'utf8',
    );
    // v1 catalog page + v2 block bindings (assets + itemOverrides)
    await mkdir(join(root, 'content', 'pages'), { recursive: true });
    await writeFile(
      join(root, 'content', 'pages', `${PAGE_ID}.md`),
      writeFrontMatter(
        {
          id: PAGE_ID,
          kind: 'custom',
          parentId: null,
          title: '页面',
          intro: {},
          modules: [
            {
              type: 'catalog',
              entries: [
                {
                  title: '入口',
                  intro: '',
                  imageAssetId: ASSET_ID_1,
                  target: { kind: 'missing' },
                  showCount: false,
                },
              ],
            },
          ],
          layout: {
            mode: 'blocks',
            chrome: { navigation: 'auto', footer: 'auto' },
            blocks: [
              {
                source: 'design',
                instanceId: INSTANCE_ID,
                blockId: 'sample-hero',
                blockVersion: '1.0.0',
                variantId: 'default',
                params: {},
                bindings: {
                  hero: { type: 'assets', assetIds: [ASSET_ID_1] },
                  caption: {
                    type: 'entity-field',
                    entity: 'asset',
                    id: ASSET_ID_1,
                    field: 'title',
                  },
                  overrides: {
                    type: 'works',
                    workIds: [WORK_SINGLE_ID],
                    itemOverrides: { [ASSET_ID_1]: { title: { en: 'Override' } } },
                  },
                },
              },
            ],
          },
          inNavigation: false,
          order: 0,
          withdrawn: false,
        },
        '',
      ),
      'utf8',
    );
    // watermark logo in project.json
    const projectRaw = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    const settings = (projectRaw['settings'] as Record<string, unknown>) ?? {};
    projectRaw['settings'] = {
      ...settings,
      mediaProtection: {
        watermark: { enabled: true, logoAssetId: ASSET_ID_1 },
      },
    };
    await writeFile(join(root, 'project.json'), canonicalJson(projectRaw), 'utf8');

    const refs = await findAssetReferences(root, ASSET_ID_1);
    expect(refs).toEqual([
      { kind: 'page-block-binding', id: PAGE_ID },
      { kind: 'page-catalog', id: PAGE_ID },
      { kind: 'series-cover', id: WORK_SERIES_ID },
      { kind: 'series-member', id: WORK_SERIES_ID },
      { kind: 'single-work', id: WORK_SINGLE_ID },
      { kind: 'watermark-logo', id: 'project' },
    ]);

    const blocked = await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.reason).toBe('referenced');
      expect(blocked.references).toEqual(refs);
    }
    expect(existsSync(join(root, 'assets', 'originals', '2026', 'a.jpg'))).toBe(true);
  });

  it('supports move -> list -> restore -> move -> purge lifecycle preserving originals and sibling trash entries', async () => {
    const root = await makeTempDir('asset-trash-lifecycle', dirs);
    const asset1 = sampleAsset(ASSET_ID_1, 'assets/originals/2026/a.jpg', '海雾一');
    const asset2 = sampleAsset(ASSET_ID_2, 'assets/originals/b.jpg', '海雾二');
    await seedProjectWithAssets(root, [asset1, asset2]);

    expect(await listTrashedAssets(root)).toEqual([]);

    // Move asset1 to trash first so it initializes .gitignore with .trash/
    const moved1 = await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT });
    expect(moved1.ok).toBe(true);
    if (!moved1.ok) return;
    expect(moved1.record.trashPath).toBe(`.trash/assets/${ASSET_ID_1}/a.jpg`);
    expect(moved1.record.changedPaths).toContain('.gitignore');
    expect(moved1.record.changedPaths).toContain('content/assets.json');
    expect(existsSync(join(root, 'assets', 'originals', '2026', 'a.jpg'))).toBe(false);
    expect(existsSync(join(trashAssetsDirPath(root), ASSET_ID_1, 'a.jpg'))).toBe(true);
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toContain('.trash/');

    // Also add a trashed work to confirm manifest compatibility
    await mkdir(join(root, 'content', 'works'), { recursive: true });
    await writeFile(
      join(root, 'content', 'works', `${ULID}.md`),
      writeFrontMatter(
        {
          id: ULID,
          kind: 'single',
          title: '旧作品',
          text: {},
          customFields: [],
          createdAt: '2026-12-01T00:00:00.000Z',
          assetId: '01J9Z6Q8V3XK2M4N5P7R9T1W9Z',
        },
        '',
      ),
      'utf8',
    );
    const workTrash = await moveWorkToTrash(root, { id: ULID, deletedAt: DELETED_AT });
    expect(workTrash.ok).toBe(true);

    const listed1 = await listTrashedAssets(root);
    expect(listed1).toHaveLength(1);
    expect(listed1[0]?.id).toBe(ASSET_ID_1);

    // Restore asset1
    const restored = await restoreAssetFromTrash(root, ASSET_ID_1, {
      restoredAt: '2026-12-19T06:05:00.000Z',
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.asset).toEqual(asset1);
    expect(restored.changedPaths).toEqual(['content/assets.json']);
    expect(await readFile(join(root, 'assets', 'originals', '2026', 'a.jpg'), 'utf8')).toBe(
      `bytes:${ASSET_ID_1}`,
    );
    expect(existsSync(join(trashAssetsDirPath(root), ASSET_ID_1))).toBe(false);
    expect(await listTrashedAssets(root)).toEqual([]);

    // Duplicate restore is refused
    const restoreAgain = await restoreAssetFromTrash(root, ASSET_ID_1);
    expect(restoreAgain.ok).toBe(false);
    if (!restoreAgain.ok) expect(restoreAgain.reason).toBe('not-found');

    // Move both assets and purge only asset1
    expect((await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT })).ok).toBe(true);
    expect((await moveAssetToTrash(root, ASSET_ID_2, { deletedAt: DELETED_AT })).ok).toBe(true);

    const purged = await purgeTrashedAsset(root, ASSET_ID_1);
    expect(purged).toEqual({ ok: true, id: ASSET_ID_1, removedFile: true });
    expect(existsSync(join(trashAssetsDirPath(root), ASSET_ID_1))).toBe(false);
    expect(existsSync(join(trashAssetsDirPath(root), ASSET_ID_2, 'b.jpg'))).toBe(true);
    expect(existsSync(originalsDirPath(root))).toBe(true);

    const remaining = await listTrashedAssets(root);
    expect(remaining.map((entry) => entry.id)).toEqual([ASSET_ID_2]);

    // Existing work manifest entry remained untouched
    const fullManifest = await readTrashManifest(root);
    expect(fullManifest?.some((entry) => entry.kind === 'work' && entry.id === ULID)).toBe(true);
  });

  it('handles missing original file gracefully and rejects invalid ULIDs and path escapes', async () => {
    const root = await makeTempDir('asset-trash-guards', dirs);
    const asset = sampleAsset(ASSET_ID_1, 'assets/originals/missing.jpg');
    await seedProjectWithAssets(root, [asset]);
    // Remove original file before trashing
    const { unlink } = await import('node:fs/promises');
    await unlink(join(root, 'assets', 'originals', 'missing.jpg'));

    const moved = await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT });
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.record.fileMissing).toBe(true);
      expect(moved.record.trashPath).toBe('');
    }
    const restoreMissing = await restoreAssetFromTrash(root, ASSET_ID_1);
    expect(restoreMissing).toEqual({ ok: false, reason: 'file-missing' });

    // Invalid ULID guards
    for (const badId of [
      '',
      '../foo',
      '../../assets/originals',
      'lowercase00000000000000000',
      '.',
    ]) {
      expect(await findAssetReferences(root, badId)).toEqual([]);
      expect((await moveAssetToTrash(root, badId, { deletedAt: DELETED_AT })).ok).toBe(false);
      expect((await restoreAssetFromTrash(root, badId)).ok).toBe(false);
      expect(await purgeTrashedAsset(root, badId)).toEqual({ ok: false, reason: 'invalid-id' });
    }

    // Corrupt manifest refuses deletion before touching files
    const asset2 = sampleAsset(ASSET_ID_2, 'assets/originals/safe.jpg');
    await writeFile(assetsIndexFilePath(root), canonicalJson([asset2]), 'utf8');
    await mkdir(join(root, 'assets', 'originals'), { recursive: true });
    await writeFile(join(root, 'assets', 'originals', 'safe.jpg'), 'safe', 'utf8');
    await writeFile(trashManifestPath(root), '{not-json', 'utf8');
    const corruptOutcome = await moveAssetToTrash(root, ASSET_ID_2, { deletedAt: DELETED_AT });
    expect(corruptOutcome.ok).toBe(false);
    if (!corruptOutcome.ok) expect(corruptOutcome.reason).toBe('unreadable');
    expect(existsSync(join(root, 'assets', 'originals', 'safe.jpg'))).toBe(true);
  });

  it('keeps shared originals intact, blocks duplicate sha256 restore, and cleans orphaned derived files on purge', async () => {
    const root = await makeTempDir('asset-trash-shared-derived', dirs);
    const sharedSha = 'b'.repeat(64);
    const assetA = { ...sampleAsset(ASSET_ID_1, 'assets/originals/shared.jpg'), sha256: sharedSha };
    const assetB = { ...sampleAsset(ASSET_ID_2, 'assets/originals/shared.jpg'), sha256: sharedSha };
    await seedProjectWithAssets(root, [assetA, assetB]);
    const derivedDir = join(root, 'assets', 'public', sharedSha);
    await mkdir(derivedDir, { recursive: true });
    await writeFile(join(derivedDir, '960.webp'), 'derived-960', 'utf8');

    // Deleting assetA while assetB still shares the same originalPath/sha256 keeps the live file and derived dir
    const movedA = await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT });
    expect(movedA.ok).toBe(true);
    expect(existsSync(join(root, 'assets', 'originals', 'shared.jpg'))).toBe(true);
    expect(existsSync(join(derivedDir, '960.webp'))).toBe(true);

    // Restoring assetA while assetB with same sha256 is live must be rejected as already-exists
    const dupRestore = await restoreAssetFromTrash(root, ASSET_ID_1);
    expect(dupRestore).toEqual({ ok: false, reason: 'already-exists' });

    // Purging assetA must NOT clean derived dir while assetB is still live
    expect((await purgeTrashedAsset(root, ASSET_ID_1)).ok).toBe(true);
    expect(existsSync(join(derivedDir, '960.webp'))).toBe(true);

    // Deleting and purging the last live asset B cleans orphaned assets/public/<sha256>/
    expect((await moveAssetToTrash(root, ASSET_ID_2, { deletedAt: DELETED_AT })).ok).toBe(true);
    expect((await purgeTrashedAsset(root, ASSET_ID_2)).ok).toBe(true);
    expect(existsSync(derivedDir)).toBe(false);
  });

  it('copies shared originals into trash and supports legacy empty trashPath restore when SHA-256 matches', async () => {
    const { createHash } = await import('node:crypto');
    const root = await makeTempDir('asset-trash-shared-copy', dirs);
    const bytes = Buffer.from('shared-original-payload', 'utf8');
    const sharedSha = createHash('sha256').update(bytes).digest('hex');
    const assetA = { ...sampleAsset(ASSET_ID_1, 'assets/originals/shared.jpg'), sha256: sharedSha };
    const assetB = { ...sampleAsset(ASSET_ID_2, 'assets/originals/shared.jpg'), sha256: sharedSha };
    await seedProjectWithAssets(root, [assetA, assetB]);
    await writeFile(join(root, 'assets', 'originals', 'shared.jpg'), bytes);

    const movedA = await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT });
    expect(movedA.ok).toBe(true);
    if (movedA.ok) {
      expect(movedA.record.trashPath).toBe(`.trash/assets/${ASSET_ID_1}/shared.jpg`);
      expect(existsSync(join(root, movedA.record.trashPath))).toBe(true);
      expect(existsSync(join(root, 'assets', 'originals', 'shared.jpg'))).toBe(true);
    }

    // Legacy manifest entry with empty trashPath should still restore if live original SHA matches
    await writeFile(assetsIndexFilePath(root), canonicalJson([]), 'utf8');
    await writeFile(
      trashManifestPath(root),
      canonicalJson([
        {
          deletedAt: DELETED_AT,
          command: 'content asset delete',
          commit: '',
          kind: 'asset',
          id: ASSET_ID_1,
          title: assetA.title,
          originalPath: assetA.originalPath,
          trashPath: '',
          detached: [],
          references: {
            collectionIds: [],
            pageIds: [],
            workIds: [],
            childCollectionIds: [],
            childPageIds: [],
            navigationSlots: [],
          },
          assetSnapshot: assetA,
        },
      ]),
      'utf8',
    );
    const restoredLegacy = await restoreAssetFromTrash(root, ASSET_ID_1);
    expect(restoredLegacy.ok).toBe(true);
  });

  it('blocks trashing an asset referenced only in series sceneNotes or sceneNotesLocalized (V-20)', async () => {
    const root = await makeTempDir('asset-trash-scene-notes', dirs);
    const asset1 = sampleAsset(ASSET_ID_1, 'assets/originals/note-only.jpg');
    const asset2 = sampleAsset(ASSET_ID_2, 'assets/originals/loc-note-only.jpg');
    const memberAssetId = '01J9Z6Q8V3XK2M4N5P7R9T1W6C';
    const memberAsset = sampleAsset(memberAssetId, 'assets/originals/member.jpg');
    await seedProjectWithAssets(root, [asset1, asset2, memberAsset]);

    await mkdir(join(root, 'content', 'works'), { recursive: true });
    await writeFile(
      join(root, 'content', 'works', `${WORK_SERIES_ID}.md`),
      writeFrontMatter(
        {
          id: WORK_SERIES_ID,
          kind: 'series',
          title: '残留图注组照',
          text: {},
          customFields: [],
          createdAt: '2026-12-01T00:00:00.000Z',
          members: [memberAssetId],
          coverAssetId: null,
          sceneNotes: { [ASSET_ID_1]: '遗留主语场景说明' },
          sceneNotesLocalized: { [ASSET_ID_2]: { en: 'Lingering localized caption' } },
        },
        '',
      ),
      'utf8',
    );

    const refs1 = await findAssetReferences(root, ASSET_ID_1);
    expect(refs1).toEqual([{ kind: 'series-scene-note', id: WORK_SERIES_ID }]);
    const blocked1 = await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT });
    expect(blocked1).toEqual({ ok: false, reason: 'referenced', references: refs1 });
    expect(existsSync(join(root, 'assets', 'originals', 'note-only.jpg'))).toBe(true);

    const refs2 = await findAssetReferences(root, ASSET_ID_2);
    expect(refs2).toEqual([{ kind: 'series-scene-note', id: WORK_SERIES_ID }]);
    const blocked2 = await moveAssetToTrash(root, ASSET_ID_2, { deletedAt: DELETED_AT });
    expect(blocked2).toEqual({ ok: false, reason: 'referenced', references: refs2 });
    expect(existsSync(join(root, 'assets', 'originals', 'loc-note-only.jpg'))).toBe(true);
  });

  it('reconciles zombie trash entries on re-import, handles identical vs conflicting restore targets, and recursively purges nested derived dirs (P2-03)', async () => {
    const { createHash } = await import('node:crypto');
    const root = await makeTempDir('asset-trash-p2-03', dirs);
    const bytesA = Buffer.from('photo-A-exact-bytes', 'utf8');
    const shaA = createHash('sha256').update(bytesA).digest('hex');
    const bytesB = Buffer.from('photo-B-different-bytes', 'utf8');
    const shaB = createHash('sha256').update(bytesB).digest('hex');

    const assetA: Asset = {
      ...sampleAsset(ASSET_ID_1, 'assets/originals/photo-a.jpg', '海雾 A'),
      sha256: shaA,
      bytes: bytesA.byteLength,
    };
    const assetB: Asset = {
      ...sampleAsset(ASSET_ID_2, 'assets/originals/photo-b.jpg', '海雾 B'),
      sha256: shaB,
      bytes: bytesB.byteLength,
    };
    await seedProjectWithAssets(root, [assetA, assetB]);
    await writeFile(join(root, 'assets', 'originals', 'photo-a.jpg'), bytesA);
    await writeFile(join(root, 'assets', 'originals', 'photo-b.jpg'), bytesB);

    // 1. 移入回收站后，若原路径上出现字节完全一致的文件，恢复应直接成功并清理回收站冗余副本。
    expect((await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT })).ok).toBe(true);
    await writeFile(join(root, 'assets', 'originals', 'photo-a.jpg'), bytesA);
    const restoredSame = await restoreAssetFromTrash(root, ASSET_ID_1, {
      restoredAt: '2026-12-20T00:00:00.000Z',
    });
    expect(restoredSame.ok).toBe(true);
    expect(existsSync(join(trashAssetsDirPath(root), ASSET_ID_1))).toBe(false);
    expect(await readFile(join(root, 'assets', 'originals', 'photo-a.jpg'))).toEqual(bytesA);

    // 2. 若原路径上出现不同内容文件，恢复必须返回 target-exists 并保留双方文件。
    expect((await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT })).ok).toBe(true);
    await writeFile(join(root, 'assets', 'originals', 'photo-a.jpg'), Buffer.from('other-content'));
    const blockedConflict = await restoreAssetFromTrash(root, ASSET_ID_1);
    expect(blockedConflict).toEqual({ ok: false, reason: 'target-exists' });
    expect(existsSync(join(trashAssetsDirPath(root), ASSET_ID_1, 'photo-a.jpg'))).toBe(true);

    // 3. 模拟重导同 sha256 照片：reconcileReimportedAssetTrash 清理僵尸回收站条目但不触碰活体原图与派生图。
    await writeFile(join(root, 'assets', 'originals', 'photo-a.jpg'), bytesA);
    const derivedA = join(root, 'assets', 'public', shaA);
    await mkdir(derivedA, { recursive: true });
    await writeFile(join(derivedA, '960.webp'), 'live-derived', 'utf8');

    expect((await moveAssetToTrash(root, ASSET_ID_2, { deletedAt: DELETED_AT })).ok).toBe(true);
    const reconciled = await reconcileReimportedAssetTrash(root, shaA);
    expect(reconciled).toEqual({ ok: true, removedIds: [ASSET_ID_1], removedFiles: 1 });
    expect(existsSync(join(trashAssetsDirPath(root), ASSET_ID_1))).toBe(false);
    expect(existsSync(join(root, 'assets', 'originals', 'photo-a.jpg'))).toBe(true);
    expect(existsSync(join(derivedA, '960.webp'))).toBe(true);
    // 幂等二次调用为安全 no-op；不相关的回收站条目 ASSET_ID_2 保持原样。
    expect(await reconcileReimportedAssetTrash(root, shaA)).toEqual({
      ok: true,
      removedIds: [],
      removedFiles: 0,
    });
    expect((await listTrashedAssets(root)).map((item) => item.id)).toEqual([ASSET_ID_2]);
    expect(await reconcileReimportedAssetTrash(root, 'not-a-sha')).toMatchObject({
      ok: false,
      reason: 'invalid-sha256',
    });

    // 4. purgeTrashedAsset 递归清理包含嵌套子目录的孤儿 assets/public/<sha256>/ 目录。
    const derivedB = join(root, 'assets', 'public', shaB);
    await mkdir(join(derivedB, 'nested'), { recursive: true });
    await writeFile(join(derivedB, '.psb-digest'), 'digest', 'utf8');
    await writeFile(join(derivedB, 'nested', 'stale.webp'), 'nested-data', 'utf8');
    const purgedB = await purgeTrashedAsset(root, ASSET_ID_2);
    expect(purgedB).toEqual({ ok: true, id: ASSET_ID_2, removedFile: true });
    expect(existsSync(derivedB)).toBe(false);
  });

  it.skipIf(process.platform !== 'win32')(
    'treats sharedOriginal paths case-insensitively on Windows NTFS (P2-03)',
    async () => {
      const root = await makeTempDir('asset-trash-win-case', dirs);
      const sharedSha = 'd'.repeat(64);
      const assetUpper: Asset = {
        ...sampleAsset(ASSET_ID_1, 'assets/originals/Shared.JPG'),
        sha256: sharedSha,
      };
      const assetLower: Asset = {
        ...sampleAsset(ASSET_ID_2, 'assets/originals/shared.jpg'),
        sha256: sharedSha,
      };
      await seedProjectWithAssets(root, [assetUpper, assetLower]);

      const moved = await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT });
      expect(moved.ok).toBe(true);
      // 因为大小写不敏感命中共享原片，原位置文件必须保留给 sibling，同时回收站保留副本。
      expect(existsSync(join(root, 'assets', 'originals', 'shared.jpg'))).toBe(true);
      expect(existsSync(join(trashAssetsDirPath(root), ASSET_ID_1, 'Shared.JPG'))).toBe(true);
    },
  );

  it('A-6：purgeTrashedAsset 遇到嵌套目录或符号链接前绝不删除任何原片，且 manifest 写失败时完整回滚暂存目录', async () => {
    const root = await makeTempDir('asset-trash-a6', dirs);
    const asset1 = sampleAsset(ASSET_ID_1, 'assets/originals/a-photo.jpg', '原片一');
    const asset2 = sampleAsset(ASSET_ID_2, 'assets/originals/b-photo.jpg', '原片二');
    await seedProjectWithAssets(root, [asset1, asset2]);

    expect((await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT })).ok).toBe(true);
    expect((await moveAssetToTrash(root, ASSET_ID_2, { deletedAt: DELETED_AT })).ok).toBe(true);

    // 1. 嵌套目录排在原片字母序之后（z-nested > a-photo.jpg）：必须先预扫拒绝，原片丝毫无损。
    const trashDir1 = join(trashAssetsDirPath(root), ASSET_ID_1);
    const nestedDir = join(trashDir1, 'z-nested');
    await mkdir(nestedDir, { recursive: true });
    const nestedOutcome = await purgeTrashedAsset(root, ASSET_ID_1);
    expect(nestedOutcome).toMatchObject({ ok: false, reason: 'path-escape' });
    expect(await readFile(join(trashDir1, 'a-photo.jpg'), 'utf8')).toBe(`bytes:${ASSET_ID_1}`);
    expect((await listTrashedAssets(root)).map((item) => item.id)).toContain(ASSET_ID_1);

    // 2. 符号链接排在原片之后：同样先预扫拒绝且原片无损。
    const { rmdir } = await import('node:fs/promises');
    await rmdir(nestedDir);
    const linkPath = join(trashDir1, 'z-link');
    await symlink(
      originalsDirPath(root),
      linkPath,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const symlinkOutcome = await purgeTrashedAsset(root, ASSET_ID_1);
    expect(symlinkOutcome).toMatchObject({ ok: false, reason: 'path-escape' });
    expect(await readFile(join(trashDir1, 'a-photo.jpg'), 'utf8')).toBe(`bytes:${ASSET_ID_1}`);

    // 3. 模拟 manifest.json 写入失败：暂存目录必须回滚恢复，原片和 manifest 均完好无损。
    const trashDir2 = join(trashAssetsDirPath(root), ASSET_ID_2);
    writeFault.failTargetSuffix = '.trash/manifest.json';
    const manifestFail = await purgeTrashedAsset(root, ASSET_ID_2);
    expect(manifestFail).toMatchObject({ ok: false, reason: 'unreadable' });
    expect(await readFile(join(trashDir2, 'b-photo.jpg'), 'utf8')).toBe(`bytes:${ASSET_ID_2}`);
    expect((await listTrashedAssets(root)).map((item) => item.id)).toContain(ASSET_ID_2);
    const trashAssetEntries = await readdir(trashAssetsDirPath(root));
    expect(trashAssetEntries.some((name) => name.startsWith('.purge-staging-'))).toBe(false);

    // 4. manifest 中存在同一 assetId 的重复活动条目时，一次 purge 全部清空。
    const existingManifest = (await readTrashManifest(root)) ?? [];
    const activeAsset2 = existingManifest.find(
      (item) => item.kind === 'asset' && item.id === ASSET_ID_2 && item.restored !== true,
    )!;
    await writeFile(
      trashManifestPath(root),
      canonicalJson([...existingManifest, activeAsset2]),
      'utf8',
    );
    const purged2 = await purgeTrashedAsset(root, ASSET_ID_2);
    expect(purged2).toEqual({ ok: true, id: ASSET_ID_2, removedFile: true });
    expect(existsSync(trashDir2)).toBe(false);
    expect((await listTrashedAssets(root)).some((item) => item.id === ASSET_ID_2)).toBe(false);
  });

  it('A-6：moveAssetToTrash 在 .gitignore 写入失败时返回 unreadable 而非未捕获异常', async () => {
    const root = await makeTempDir('asset-trash-a6-gitignore', dirs);
    const asset = sampleAsset(ASSET_ID_1, 'assets/originals/guarded.jpg', '守卫图');
    await seedProjectWithAssets(root, [asset]);

    writeFault.failTargetSuffix = '/.gitignore';
    const outcome = await moveAssetToTrash(root, ASSET_ID_1, { deletedAt: DELETED_AT });
    expect(outcome).toMatchObject({ ok: false, reason: 'unreadable' });
    expect(existsSync(join(root, 'assets', 'originals', 'guarded.jpg'))).toBe(true);
  });
});
