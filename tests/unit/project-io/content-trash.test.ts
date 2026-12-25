import { existsSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import type { Asset, Collection, ProjectV2 } from '../../../packages/core-schema/src/index.js';
import {
  PROJECT_FILE_NAME,
  assetsIndexFilePath,
  canonicalJson,
  collectionsFilePath,
  listTrashedItems,
  moveAssetToTrash,
  moveCollectionToTrash,
  movePageToTrash,
  moveWorkToTrash,
  pagesDirPath,
  purgeTrashedContent,
  readFrontMatter,
  readFrontMatterBody,
  readProjectDocument,
  readTrashManifest,
  restoreCollectionFromTrash,
  restorePageFromTrash,
  restoreWorkFromTrash,
  trashContentEntityPath,
  trashManifestPath,
  worksDirPath,
  writeFrontMatter,
} from '../../../packages/project-io/src/index.js';
import { makeTempDir, removeTempDir } from './helpers.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeTempDir(dir);
  }
});

const ASSET_1 = '01J9Z6Q8V3XK2M4N5P7R9T1W1A';
const ASSET_2 = '01J9Z6Q8V3XK2M4N5P7R9T1W1B';
const ASSET_RAW = '01J9Z6Q8V3XK2M4N5P7R9T1W1C';
const WORK_1 = '01J9Z6Q8V3XK2M4N5P7R9T1W2A';
const WORK_2 = '01J9Z6Q8V3XK2M4N5P7R9T1W2B';
const WORK_SERIES = '01J9Z6Q8V3XK2M4N5P7R9T1W2C';
const COL_PARENT = '01J9Z6Q8V3XK2M4N5P7R9T1W3A';
const COL_CHILD = '01J9Z6Q8V3XK2M4N5P7R9T1W3B';
const PAGE_HOME = '01J9Z6Q8V3XK2M4N5P7R9T1W4A';
const PAGE_PARENT = '01J9Z6Q8V3XK2M4N5P7R9T1W4B';
const PAGE_CHILD = '01J9Z6Q8V3XK2M4N5P7R9T1W4C';
const PAGE_DETAIL = '01J9Z6Q8V3XK2M4N5P7R9T1W4D';
const PAGE_DETAIL_2 = '01J9Z6Q8V3XK2M4N5P7R9T1W4E';
const PAGE_HOME_2 = '01J9Z6Q8V3XK2M4N5P7R9T1W4F';

function sampleAsset(id: string, originalPath: string, title = '海雾'): Asset {
  const fill =
    id.slice(-1).toLowerCase() === 'b' ? 'b' : id.slice(-1).toLowerCase() === 'c' ? 'c' : 'a';
  return {
    id,
    sha256: fill.repeat(64),
    bytes: 24,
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

function sampleV2Project(overrides: Partial<ProjectV2> = {}): ProjectV2 {
  return {
    schemaVersion: 2,
    site: {
      name: '光影样站',
      author: '摄影师',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN', 'en'],
      styleFamily: {
        id: 'swiss-editorial',
        version: '1.0.0',
        digest: 'a'.repeat(64),
      },
      theme: {
        palette: 'darkroom',
        fontPair: 'serif-editorial',
        radiusTier: 'sharp',
        buttonKit: 'minimal-rail',
        scalePreset: 'standard',
      },
      favicon: null,
      footer: { 'zh-CN': '© 2026 光影样站' },
      basePath: '',
    },
    settings: { params: { enabled: true } },
    navigation: [
      { pageId: PAGE_HOME, label: { 'zh-CN': '首页', en: 'Home' }, order: 0 },
      { pageId: PAGE_PARENT, label: { 'zh-CN': '关于', en: 'About' }, order: 1 },
    ],
    addresses: {
      'zh-CN': {
        [PAGE_HOME]: 'index',
        [PAGE_PARENT]: 'about-studio',
        [PAGE_CHILD]: 'about-studio/pricing',
        [WORK_1]: 'morning-mist',
        [WORK_2]: 'dusk-harbor',
        [WORK_SERIES]: 'rain-series',
      },
      en: {
        [PAGE_HOME]: 'index',
        [PAGE_PARENT]: 'about-studio',
        [PAGE_CHILD]: 'about-studio/pricing',
        [WORK_1]: 'morning-mist',
        [WORK_2]: 'dusk-harbor',
        [WORK_SERIES]: 'rain-series',
      },
    },
    ...overrides,
  };
}

function samplePageV2Front(
  id: string,
  kind: 'home' | 'custom' | 'detail-preset',
  parentId: string | null,
  title: string,
): Record<string, unknown> {
  return {
    id,
    kind,
    parentId,
    title,
    intro: {},
    inNavigation: kind !== 'detail-preset',
    order: 0,
    withdrawn: false,
    layout: {
      mode: 'blocks',
      pageHeading: 'show',
      blocks: [],
      chrome: { navigation: 'neutral', footer: 'neutral' },
    },
  };
}

async function seedV2Site(root: string): Promise<void> {
  await writeFile(
    join(root, PROJECT_FILE_NAME),
    `${JSON.stringify(sampleV2Project(), null, 2)}\n`,
    'utf8',
  );
  await mkdir(worksDirPath(root), { recursive: true });
  await mkdir(pagesDirPath(root), { recursive: true });

  const assets = [
    sampleAsset(ASSET_1, 'assets/originals/a1.jpg', '晨雾'),
    sampleAsset(ASSET_2, 'assets/originals/a2.jpg', '暮港'),
    sampleAsset(ASSET_RAW, 'assets/originals/raw.jpg', '闲置样片'),
  ];
  await writeFile(assetsIndexFilePath(root), canonicalJson(assets), 'utf8');
  for (const asset of assets) {
    const abs = join(root, ...asset.originalPath.split('/'));
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, Buffer.from(`img:${asset.id}`), 'utf8');
  }

  await writeFile(
    join(worksDirPath(root), `${WORK_1}.md`),
    writeFrontMatter(
      {
        id: WORK_1,
        kind: 'single',
        title: '晨雾单图',
        text: {},
        customFields: [],
        createdAt: '2026-12-01T00:00:00.000Z',
        assetId: ASSET_1,
      },
      '晨雾正文',
    ),
    'utf8',
  );
  await writeFile(
    join(worksDirPath(root), `${WORK_2}.md`),
    writeFrontMatter(
      {
        id: WORK_2,
        kind: 'single',
        title: '暮港单图',
        text: {},
        customFields: [],
        createdAt: '2026-12-01T00:00:00.000Z',
        assetId: ASSET_2,
      },
      '',
    ),
    'utf8',
  );
  await writeFile(
    join(worksDirPath(root), `${WORK_SERIES}.md`),
    writeFrontMatter(
      {
        id: WORK_SERIES,
        kind: 'series',
        title: '雨夜组照',
        text: {},
        customFields: [],
        createdAt: '2026-12-01T00:00:00.000Z',
        members: [ASSET_1, ASSET_2],
        coverAssetId: ASSET_1,
        sceneNotes: {},
      },
      '',
    ),
    'utf8',
  );

  const collections: Collection[] = [
    {
      id: COL_PARENT,
      parentId: null,
      name: '年度精选',
      order: 0,
      workIds: [WORK_1],
      withdrawn: false,
    },
    {
      id: COL_CHILD,
      parentId: COL_PARENT,
      name: '海边系列',
      order: 0,
      workIds: [WORK_1, WORK_2],
      withdrawn: false,
    },
  ];
  await writeFile(collectionsFilePath(root), canonicalJson(collections), 'utf8');

  await writeFile(
    join(pagesDirPath(root), `${PAGE_HOME}.md`),
    writeFrontMatter(samplePageV2Front(PAGE_HOME, 'home', null, '首页'), ''),
    'utf8',
  );
  await writeFile(
    join(pagesDirPath(root), `${PAGE_PARENT}.md`),
    writeFrontMatter(samplePageV2Front(PAGE_PARENT, 'custom', null, '关于工作室'), '关于页正文'),
    'utf8',
  );
  await writeFile(
    join(pagesDirPath(root), `${PAGE_CHILD}.md`),
    writeFrontMatter(
      samplePageV2Front(PAGE_CHILD, 'custom', PAGE_PARENT, '约拍报价'),
      '报价说明正文',
    ),
    'utf8',
  );
  await writeFile(
    join(pagesDirPath(root), `${PAGE_DETAIL}.md`),
    writeFrontMatter(samplePageV2Front(PAGE_DETAIL, 'detail-preset', null, '作品详情样板'), ''),
    'utf8',
  );
}

describe('unified content trash primitives (ADR-0121)', () => {
  it('lists all 4 trash kinds sorted newest-first with accurate counts and category filter', async () => {
    const root = await makeTempDir('content-trash-list', dirs);
    await seedV2Site(root);

    expect(
      (await moveAssetToTrash(root, ASSET_RAW, { deletedAt: '2026-12-21T01:00:00.000Z' })).ok,
    ).toBe(true);
    expect(
      (await moveWorkToTrash(root, { id: WORK_2, deletedAt: '2026-12-21T02:00:00.000Z' })).ok,
    ).toBe(true);
    expect(
      (await moveCollectionToTrash(root, { id: COL_CHILD, deletedAt: '2026-12-21T03:00:00.000Z' }))
        .ok,
    ).toBe(true);
    expect(
      (await movePageToTrash(root, { id: PAGE_CHILD, deletedAt: '2026-12-21T04:00:00.000Z' })).ok,
    ).toBe(true);

    const all = await listTrashedItems(root);
    expect(all.counts).toEqual({ all: 4, asset: 1, work: 1, collection: 1, page: 1 });
    expect(all.items.map((item) => item.id)).toEqual([PAGE_CHILD, COL_CHILD, WORK_2, ASSET_RAW]);
    expect(all.items.every((item) => item.fileMissing === false)).toBe(true);

    const onlyWorks = await listTrashedItems(root, { kind: 'work' });
    expect(onlyWorks.counts.all).toBe(4);
    expect(onlyWorks.items).toHaveLength(1);
    expect(onlyWorks.items[0]?.id).toBe(WORK_2);
  });

  it('restores a work, reattaches to surviving collections, skips deleted ones, and blocks when asset is missing', async () => {
    const root = await makeTempDir('content-trash-work', dirs);
    await seedV2Site(root);

    // 删除作品 WORK_1（同时在 COL_PARENT 与 COL_CHILD 中），再删掉 COL_CHILD
    expect(
      (await moveWorkToTrash(root, { id: WORK_1, deletedAt: '2026-12-21T05:00:00.000Z' })).ok,
    ).toBe(true);
    expect(
      (await moveCollectionToTrash(root, { id: COL_CHILD, deletedAt: '2026-12-21T05:01:00.000Z' }))
        .ok,
    ).toBe(true);

    // 临时从 assets.json 移走 ASSET_1，验证 CHK-06 守卫拦截
    const origAssetsText = await readFile(assetsIndexFilePath(root), 'utf8');
    const withoutAsset1 = (JSON.parse(origAssetsText) as Asset[]).filter((a) => a.id !== ASSET_1);
    await writeFile(assetsIndexFilePath(root), canonicalJson(withoutAsset1), 'utf8');

    const blocked = await restoreWorkFromTrash(root, WORK_1, {
      restoredAt: '2026-12-21T05:02:00.000Z',
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.reason).toBe('missing-asset');
      expect(blocked.missingAssetIds).toEqual([ASSET_1]);
    }

    // 恢复原片后再次恢复作品：应自动回挂至 COL_PARENT 并跳过已删的 COL_CHILD
    await writeFile(assetsIndexFilePath(root), origAssetsText, 'utf8');
    const restored = await restoreWorkFromTrash(root, WORK_1, {
      restoredAt: '2026-12-21T05:03:00.000Z',
    });
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.reattachedCollectionIds).toEqual([COL_PARENT]);
      expect(restored.skippedCollectionIds).toEqual([COL_CHILD]);
      expect(restored.changedPaths).toContain(`content/works/${WORK_1}.md`);
      expect(restored.changedPaths).toContain('content/collections.json');
    }
    expect(existsSync(join(worksDirPath(root), `${WORK_1}.md`))).toBe(true);
    expect(existsSync(join(trashContentEntityPath(root, 'works'), `${WORK_1}.md`))).toBe(false);

    const cols = JSON.parse(await readFile(collectionsFilePath(root), 'utf8')) as Collection[];
    expect(cols.find((c) => c.id === COL_PARENT)?.workIds).toContain(WORK_1);

    // 同一作品再次删除后再列出：只显示 1 条活动记录
    expect(
      (await moveWorkToTrash(root, { id: WORK_1, deletedAt: '2026-12-21T05:05:00.000Z' })).ok,
    ).toBe(true);
    const listed = await listTrashedItems(root, { kind: 'work' });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.deletedAt).toBe('2026-12-21T05:05:00.000Z');
  });

  it('restores a collection, promotes to root when parent is gone, and filters deleted member works', async () => {
    const root = await makeTempDir('content-trash-col', dirs);
    await seedV2Site(root);

    // 先删子合集 COL_CHILD（含 WORK_1, WORK_2），再删父合集 COL_PARENT，再删作品 WORK_2
    expect(
      (await moveCollectionToTrash(root, { id: COL_CHILD, deletedAt: '2026-12-21T06:00:00.000Z' }))
        .ok,
    ).toBe(true);
    expect(
      (await moveCollectionToTrash(root, { id: COL_PARENT, deletedAt: '2026-12-21T06:01:00.000Z' }))
        .ok,
    ).toBe(true);
    expect(
      (await moveWorkToTrash(root, { id: WORK_2, deletedAt: '2026-12-21T06:02:00.000Z' })).ok,
    ).toBe(true);

    const restored = await restoreCollectionFromTrash(root, COL_CHILD, {
      restoredAt: '2026-12-21T06:03:00.000Z',
    });
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.parentPromotedToRoot).toBe(true);
      expect(restored.collection.parentId).toBeNull();
      expect(restored.collection.order).toBe(0);
      expect(restored.reattachedWorkIds).toEqual([WORK_1]);
      expect(restored.skippedWorkIds).toEqual([WORK_2]);
    }
    // 消费后的单实体快照应从回收区移除
    expect(existsSync(join(trashContentEntityPath(root, 'collections'), `${COL_CHILD}.json`))).toBe(
      false,
    );
  });

  it('restores a page with parent promotion, address conflict repair, and navigation untouched (Q1=1, Q2=1)', async () => {
    const root = await makeTempDir('content-trash-page', dirs);
    await seedV2Site(root);

    // 删子页再删父页（父页曾挂在 navigation[1]）
    expect(
      (await movePageToTrash(root, { id: PAGE_CHILD, deletedAt: '2026-12-21T07:00:00.000Z' })).ok,
    ).toBe(true);
    expect(
      (await movePageToTrash(root, { id: PAGE_PARENT, deletedAt: '2026-12-21T07:01:00.000Z' })).ok,
    ).toBe(true);

    // 故意制造地址冲突：让 WORK_1 占掉 'about-studio'
    const doc = await readProjectDocument(root);
    expect(doc.ok).toBe(true);
    if (doc.ok && doc.value.kind === 'v2') {
      const next = structuredClone(doc.value.value);
      next.addresses['zh-CN']![WORK_1] = 'about-studio';
      await writeFile(join(root, PROJECT_FILE_NAME), `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    }

    // 恢复子页（此时父页不在活动目录）→ 应自动升顶并保留正文
    const childRes = await restorePageFromTrash(root, PAGE_CHILD, {
      restoredAt: '2026-12-21T07:02:00.000Z',
    });
    expect(childRes.ok).toBe(true);
    if (childRes.ok) {
      expect(childRes.parentPromotedToRoot).toBe(true);
      expect(childRes.hadNavigationSlots).toBe(false);
      expect(childRes.checkRecommended).toBe(true);
    }
    const childDisk = await readFile(join(pagesDirPath(root), `${PAGE_CHILD}.md`), 'utf8');
    expect((readFrontMatter(childDisk) as Record<string, unknown>)['parentId']).toBeNull();
    expect(readFrontMatterBody(childDisk).trim()).toBe('报价说明正文');
    expect(existsSync(join(trashContentEntityPath(root, 'pages'), `${PAGE_CHILD}.md`))).toBe(false);

    // 恢复父页（曾挂在顶部导航且地址冲突）→ 不自动回填 navigation，地址自动修复
    const parentRes = await restorePageFromTrash(root, PAGE_PARENT, {
      restoredAt: '2026-12-21T07:03:00.000Z',
    });
    expect(parentRes.ok).toBe(true);
    if (parentRes.ok) {
      expect(parentRes.hadNavigationSlots).toBe(true);
      expect(parentRes.adjustedAddresses['zh-CN']).toBeDefined();
      expect(parentRes.adjustedAddresses['zh-CN']).not.toBe('about-studio');
    }
    const afterDoc = await readProjectDocument(root);
    expect(afterDoc.ok).toBe(true);
    if (afterDoc.ok) {
      expect(afterDoc.value.value.navigation.some((n) => n.pageId === PAGE_PARENT)).toBe(false);
    }
    const parentDisk = await readFile(join(pagesDirPath(root), `${PAGE_PARENT}.md`), 'utf8');
    expect((readFrontMatter(parentDisk) as Record<string, unknown>)['inNavigation']).toBe(false);
  });

  it('guards home and detail-preset singletons on page restore', async () => {
    const root = await makeTempDir('content-trash-singleton', dirs);
    await seedV2Site(root);

    // 构造回收区中的第二个首页和第二个详情样板页
    await mkdir(trashContentEntityPath(root, 'pages'), { recursive: true });
    await writeFile(
      join(trashContentEntityPath(root, 'pages'), `${PAGE_HOME_2}.md`),
      writeFrontMatter(samplePageV2Front(PAGE_HOME_2, 'home', null, '旧首页'), ''),
      'utf8',
    );
    await writeFile(
      join(trashContentEntityPath(root, 'pages'), `${PAGE_DETAIL_2}.md`),
      writeFrontMatter(samplePageV2Front(PAGE_DETAIL_2, 'detail-preset', null, '旧详情样板'), ''),
      'utf8',
    );
    await writeFile(
      trashManifestPath(root),
      canonicalJson([
        {
          deletedAt: '2026-12-21T08:00:00.000Z',
          command: 'content page delete',
          commit: '',
          kind: 'page',
          id: PAGE_HOME_2,
          title: '旧首页',
          originalPath: `content/pages/${PAGE_HOME_2}.md`,
          trashPath: `.trash/content/pages/${PAGE_HOME_2}.md`,
          detached: [],
          references: {
            collectionIds: [],
            pageIds: [],
            workIds: [],
            childCollectionIds: [],
            childPageIds: [],
            navigationSlots: [],
          },
        },
        {
          deletedAt: '2026-12-21T08:01:00.000Z',
          command: 'content page delete',
          commit: '',
          kind: 'page',
          id: PAGE_DETAIL_2,
          title: '旧详情样板',
          originalPath: `content/pages/${PAGE_DETAIL_2}.md`,
          trashPath: `.trash/content/pages/${PAGE_DETAIL_2}.md`,
          detached: [],
          references: {
            collectionIds: [],
            pageIds: [],
            workIds: [],
            childCollectionIds: [],
            childPageIds: [],
            navigationSlots: [],
          },
        },
      ]),
      'utf8',
    );

    const homeRes = await restorePageFromTrash(root, PAGE_HOME_2);
    expect(homeRes.ok).toBe(false);
    if (!homeRes.ok) expect(homeRes.reason).toBe('home-protected');

    const detailRes = await restorePageFromTrash(root, PAGE_DETAIL_2);
    expect(detailRes.ok).toBe(false);
    if (!detailRes.ok) expect(detailRes.reason).toBe('detail-preset-exists');
  });

  it('purges single content items cleanly, handles missing files, and blocks path traversal', async () => {
    const root = await makeTempDir('content-trash-purge', dirs);
    await seedV2Site(root);

    expect(
      (await moveWorkToTrash(root, { id: WORK_2, deletedAt: '2026-12-21T09:00:00.000Z' })).ok,
    ).toBe(true);
    expect(
      (await moveCollectionToTrash(root, { id: COL_CHILD, deletedAt: '2026-12-21T09:01:00.000Z' }))
        .ok,
    ).toBe(true);

    // 正常单条清理作品
    const purgedWork = await purgeTrashedContent(root, 'work', WORK_2);
    expect(purgedWork).toEqual({ ok: true, kind: 'work', id: WORK_2, removedFile: true });
    expect(existsSync(join(trashContentEntityPath(root, 'works'), `${WORK_2}.md`))).toBe(false);
    // 活动作品库不受影响
    expect(existsSync(join(worksDirPath(root), `${WORK_1}.md`))).toBe(true);

    // 模拟回收区快照被人工删掉，fileMissing=true 时仍可清理清单
    await unlink(join(trashContentEntityPath(root, 'collections'), `${COL_CHILD}.json`));
    const beforePurgeList = await listTrashedItems(root, { kind: 'collection' });
    expect(beforePurgeList.items[0]?.fileMissing).toBe(true);
    const purgedMissing = await purgeTrashedContent(root, 'collection', COL_CHILD);
    expect(purgedMissing).toEqual({
      ok: true,
      kind: 'collection',
      id: COL_CHILD,
      removedFile: false,
    });
    expect((await readTrashManifest(root)) ?? []).toHaveLength(0);

    // 非法 ID / 路径穿越直接拦截
    expect(await purgeTrashedContent(root, 'work', '../outside')).toEqual({
      ok: false,
      reason: 'invalid-id',
    });
    expect(await restoreWorkFromTrash(root, '../outside')).toEqual({
      ok: false,
      reason: 'invalid-id',
    });
  });

  it('blocks restoring a single work when another live (even withdrawn) single work already uses the same assetId', async () => {
    const root = await makeTempDir('content-trash-single-conflict', dirs);
    await seedV2Site(root);

    // 软删除 WORK_1（使用 ASSET_1）
    expect(
      (await moveWorkToTrash(root, { id: WORK_1, deletedAt: '2026-12-21T10:00:00.000Z' })).ok,
    ).toBe(true);

    // 新建一个 withdrawn: true 且同样引用 ASSET_1 的单图作品
    const conflictId = '01J9Z6Q8V3XK2M4N5P7R9T1W2Z';
    await writeFile(
      join(worksDirPath(root), `${conflictId}.md`),
      writeFrontMatter(
        {
          id: conflictId,
          kind: 'single',
          assetId: ASSET_1,
          title: '同原片撤回稿',
          withdrawn: true,
        },
        '',
      ),
      'utf8',
    );

    const outcome = await restoreWorkFromTrash(root, WORK_1);
    expect(outcome).toEqual({
      ok: false,
      reason: 'single-asset-conflict',
      conflictingWorkId: conflictId,
    });
  });

  it('rejects home restore when index is occupied by another entity (AUD-177) and keeps long parent child address <= 60 chars (AUD-178)', async () => {
    // 1. AUD-177: 无活动 home 文件，但另一实体占用了 addresses.zh-CN.index
    const homeRoot = await makeTempDir('content-trash-home-idx', dirs);
    await seedV2Site(homeRoot);
    await unlink(join(pagesDirPath(homeRoot), `${PAGE_HOME}.md`));
    const projectPath = join(homeRoot, PROJECT_FILE_NAME);
    const homeProj = JSON.parse(await readFile(projectPath, 'utf8')) as {
      addresses: Record<string, Record<string, string>>;
    };
    homeProj.addresses['zh-CN'] = {
      ...homeProj.addresses['zh-CN'],
      [PAGE_PARENT]: 'index',
    };
    await writeFile(projectPath, canonicalJson(homeProj), 'utf8');

    const trashPagesDir = trashContentEntityPath(homeRoot, 'pages');
    await mkdir(trashPagesDir, { recursive: true });
    await writeFile(
      join(trashPagesDir, `${PAGE_HOME_2}.md`),
      writeFrontMatter(samplePageV2Front(PAGE_HOME_2, 'home', null, '旧首页'), ''),
      'utf8',
    );
    await writeFile(
      trashManifestPath(homeRoot),
      canonicalJson([
        {
          deletedAt: '2026-12-21T11:00:00.000Z',
          command: 'content page delete',
          commit: '',
          kind: 'page',
          id: PAGE_HOME_2,
          title: '旧首页',
          originalPath: `content/pages/${PAGE_HOME_2}.md`,
          trashPath: `.trash/content/pages/${PAGE_HOME_2}.md`,
          detached: [],
          references: {
            collectionIds: [],
            pageIds: [],
            workIds: [],
            childCollectionIds: [],
            childPageIds: [],
            navigationSlots: [],
          },
        },
      ]),
      'utf8',
    );
    const homeConflict = await restorePageFromTrash(homeRoot, PAGE_HOME_2);
    expect(homeConflict.ok).toBe(false);
    if (!homeConflict.ok) {
      expect(homeConflict.reason).toBe('home-protected');
    }

    // 2. AUD-178: 父页面地址长 58 字符时，恢复子页面分配的新地址长度必须 <= 60
    const longRoot = await makeTempDir('content-trash-long-parent', dirs);
    await seedV2Site(longRoot);
    const longParentAddr = 'a'.repeat(58);
    const longProjectPath = join(longRoot, PROJECT_FILE_NAME);
    const longProj = JSON.parse(await readFile(longProjectPath, 'utf8')) as {
      addresses: Record<string, Record<string, string>>;
    };
    longProj.addresses['zh-CN'] = {
      ...longProj.addresses['zh-CN'],
      [PAGE_PARENT]: longParentAddr,
    };
    delete longProj.addresses['zh-CN'][PAGE_CHILD];
    await writeFile(longProjectPath, canonicalJson(longProj), 'utf8');

    expect(
      (await movePageToTrash(longRoot, { id: PAGE_CHILD, deletedAt: '2026-12-21T11:05:00.000Z' }))
        .ok,
    ).toBe(true);
    const restoredLong = await restorePageFromTrash(longRoot, PAGE_CHILD);
    expect(restoredLong.ok).toBe(true);
    const afterDoc = await readProjectDocument(longRoot);
    expect(afterDoc.ok && afterDoc.value.kind === 'v2').toBe(true);
    if (afterDoc.ok && afterDoc.value.kind === 'v2') {
      const assigned = afterDoc.value.value.addresses['zh-CN']?.[PAGE_CHILD];
      expect(typeof assigned).toBe('string');
      expect((assigned ?? '').length).toBeLessThanOrEqual(60);
    }
  });
});
