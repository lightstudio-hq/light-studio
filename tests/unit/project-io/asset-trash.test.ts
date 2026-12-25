import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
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
  restoreAssetFromTrash,
  trashAssetsDirPath,
  trashManifestPath,
  writeFrontMatter,
} from '../../../packages/project-io/src/index.js';
import { ULID, makeTempDir, removeTempDir, writeSampleProject } from './helpers.js';

const dirs: string[] = [];
afterEach(async () => {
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
});
