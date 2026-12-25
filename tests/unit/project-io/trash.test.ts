/**
 * 删除 = 移入回收区（ADR-0038、ADR-0037 §2.3 ④⑥）与页面撤下/取回状态层的单测。
 *
 * 断言口径（testing.md §11 反例 7）：文件名、路径形状都从包里取（`trashContentEntityPath`
 * 等），期望值用字面量写死——「牵连清单一字不差」就是逐字段比，不重算。
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  canonicalJson,
  collectionsFilePath,
  ensureTrashGitignoreLine,
  moveCollectionToTrash,
  movePageToTrash,
  moveWorkToTrash,
  readProject,
  readTrashManifest,
  setPageWithdrawn,
  trashContentEntityPath,
  writeFrontMatter,
  readFrontMatter,
} from '../../../packages/project-io/src/index.js';
import { ULID, ULID_ALT, makeTempDir, removeTempDir, writeSampleProject } from './helpers.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeTempDir(dir);
  }
});

const DELETED_AT = '2026-10-21T00:00:00.000Z';
/** 合集 id（合法 Crockford ULID，无 I/L/O/U）。 */
const COLLECTION_ID = '01J9Z6Q8V3XK2M4N5P7R9T1W4Z';
/** 子合集 id。 */
const CHILD_COLLECTION_ID = '01J9Z6Q8V3XK2M4N5P7R9T1W5Z';
/** 组照作品 id。 */
const SERIES_ID = '01J9Z6Q8V3XK2M4N5P7R9T1W3Y';
/** 素材 id：单图作品的 `assetId` 与组照 `members` 共用（data-model.md §5）。 */
const ASSET_ID = '01J9Z6Q8V3XK2M4N5P7R9T1W6Z';

async function makeRoot(name: string): Promise<string> {
  const root = await makeTempDir(`trash-${name}`, dirs);
  await writeSampleProject(root);
  return root;
}

async function seedWork(root: string, front: Record<string, unknown>): Promise<void> {
  await mkdir(join(root, 'content', 'works'), { recursive: true });
  await writeFile(
    join(root, 'content', 'works', `${String(front['id'])}.md`),
    writeFrontMatter(front, ''),
    'utf8',
  );
}

async function seedPage(root: string, front: Record<string, unknown>): Promise<void> {
  await mkdir(join(root, 'content', 'pages'), { recursive: true });
  await writeFile(
    join(root, 'content', 'pages', `${String(front['id'])}.md`),
    writeFrontMatter(front, '\n正文。\n'),
    'utf8',
  );
}

async function seedCollections(root: string, entries: readonly unknown[]): Promise<void> {
  await mkdir(join(root, 'content'), { recursive: true });
  await writeFile(collectionsFilePath(root), canonicalJson([...entries]), 'utf8');
}

function singleWorkFront(id: string): Record<string, unknown> {
  return {
    id,
    kind: 'single',
    title: '晨光',
    text: {},
    customFields: [],
    createdAt: '2026-10-20T00:00:00.000Z',
    assetId: ASSET_ID,
  };
}

function pageFront(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    kind: 'custom',
    parentId: null,
    title: '关于',
    intro: {},
    modules: [],
    inNavigation: false,
    order: 0,
    withdrawn: false,
    ...overrides,
  };
}

describe('moveWorkToTrash（ADR-0037 §2.3 ④ / ADR-0038）', () => {
  it('删 → 文件在回收区、原位消失、合集 workIds 同步移除、manifest 一条不差', async () => {
    const root = await makeRoot('work-ok');
    await seedWork(root, singleWorkFront(ULID));
    await seedCollections(root, [
      { id: COLLECTION_ID, parentId: null, name: '精选', order: 0, workIds: [ULID] },
    ]);

    const outcome = await moveWorkToTrash(root, { id: ULID, deletedAt: DELETED_AT });
    if (!outcome.ok) throw new Error(`应删除成功：${outcome.reason}`);
    const { record } = outcome;

    // 回收区里有、原位没有。
    const trashFile = join(trashContentEntityPath(root, 'works'), `${ULID}.md`);
    expect(existsSync(trashFile), '回收区应有原文件').toBe(true);
    expect(existsSync(join(root, 'content', 'works', `${ULID}.md`)), '原位应消失').toBe(false);

    // 记录一字不差（ADR-0037 §2.3 ④：标题由程序读出）。
    expect(record.kind).toBe('work');
    expect(record.id).toBe(ULID);
    expect(record.title).toBe('晨光');
    expect(record.deletedAt).toBe(DELETED_AT);
    expect(record.originalPath).toBe(`content/works/${ULID}.md`);
    expect(record.trashPath).toBe(`.trash/content/works/${ULID}.md`);
    expect(record.command).toBe('content work delete');
    expect(record.subject).toBe('psb content work delete: 晨光');
    expect(record.detached).toEqual([COLLECTION_ID]);
    expect(record.references).toEqual({
      collectionIds: [COLLECTION_ID],
      pageIds: [],
      workIds: [],
      childCollectionIds: [],
      childPageIds: [],
      navigationSlots: [],
    });

    // 合集条目的 workIds 已移除（成员关系解除），其它字段不动。
    const collections = JSON.parse(await readFile(collectionsFilePath(root), 'utf8')) as Array<{
      id: string;
      workIds: string[];
    }>;
    expect(collections).toHaveLength(1);
    expect(collections[0]?.workIds).toEqual([]);

    // manifest 逐次追加：一条、字段与 record 同源、commit 留空（命令层提交后才有值）。
    const manifest = await readTrashManifest(root);
    expect(manifest).toHaveLength(1);
    expect(manifest?.[0]).toEqual({
      deletedAt: DELETED_AT,
      command: 'content work delete',
      commit: '',
      kind: 'work',
      id: ULID,
      title: '晨光',
      originalPath: `content/works/${ULID}.md`,
      trashPath: `.trash/content/works/${ULID}.md`,
      detached: [COLLECTION_ID],
      references: record.references,
    });

    // 回收区不进 Git：.gitignore 被幂等补行；stage 清单里没有 .trash/ 下的路径。
    expect(
      await readFile(join(root, '.gitignore'), 'utf8').then((t) => t.split(/\r?\n/u)),
    ).toContain('.trash/');
    expect(record.changedPaths).toEqual([
      '.gitignore',
      `content/works/${ULID}.md`,
      'content/collections.json',
    ]);

    // 落点：无组照、有合集 → 回所属合集（ADR-0038 §2.4）。
    expect(record.landing).toEqual({ kind: 'origin', targetId: COLLECTION_ID });
  });

  it('仍被页面 fixed 引用 → 拒绝（referenced-by-page），文件与 manifest 都不动', async () => {
    const root = await makeRoot('work-referenced');
    await seedWork(root, singleWorkFront(ULID));
    await seedPage(
      root,
      pageFront(ULID_ALT, {
        modules: [{ type: 'gallery', title: '展列', source: { mode: 'fixed', workIds: [ULID] } }],
      }),
    );

    const outcome = await moveWorkToTrash(root, { id: ULID, deletedAt: DELETED_AT });
    // ADR-0037 §2.4.2：删除被拦时的 diagnostics[] 就是牵连清单，失败分支带回引用页。
    expect(outcome).toEqual({
      ok: false,
      reason: 'referenced-by-page',
      path: `content/works/${ULID}.md`,
      references: {
        collectionIds: [],
        pageIds: [ULID_ALT],
        workIds: [],
        childCollectionIds: [],
        childPageIds: [],
        navigationSlots: [],
      },
    });
    expect(existsSync(join(root, 'content', 'works', `${ULID}.md`)), '文件应留在原位').toBe(true);
    expect(existsSync(join(root, '.trash', 'manifest.json')), '不应写 manifest').toBe(false);
  });

  it('落点：单图的照片是组照成员 → 回组照（ADR-0038 §2.4）', async () => {
    const root = await makeRoot('work-series-landing');
    await seedWork(root, singleWorkFront(ULID));
    await seedCollections(root, [
      { id: COLLECTION_ID, parentId: null, name: '精选', order: 0, workIds: [ULID] },
    ]);
    await seedWork(root, {
      id: SERIES_ID,
      kind: 'series',
      title: '城市漫步',
      text: {},
      customFields: [],
      createdAt: '2026-10-20T00:00:00.000Z',
      members: [ASSET_ID],
      coverAssetId: null,
      sceneNotes: {},
    });

    const outcome = await moveWorkToTrash(root, { id: ULID, deletedAt: DELETED_AT });
    if (!outcome.ok) throw new Error(`应删除成功：${outcome.reason}`);
    expect(outcome.record.landing).toEqual({ kind: 'origin', targetId: SERIES_ID });
  });

  it('不存在的 id → not-found；manifest 损坏 → 拒绝并抛出（不清空取回依据）', async () => {
    const root = await makeRoot('work-miss');
    const missing = await moveWorkToTrash(root, { id: ULID, deletedAt: DELETED_AT });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe('not-found');
    }

    await seedWork(root, singleWorkFront(ULID));
    // 既有 manifest 损坏：没有记录的回收区等于丢了的取回依据，写路径拒绝继续。
    await mkdir(join(root, '.trash'), { recursive: true });
    await writeFile(join(root, '.trash', 'manifest.json'), '{broken', 'utf8');
    await expect(moveWorkToTrash(root, { id: ULID, deletedAt: DELETED_AT })).rejects.toThrow(
      /corrupt/u,
    );
    // 损坏 manifest 在任何移文件动作前就被拦截拒绝：原位文件完好、回收区无脏文件。
    expect(existsSync(join(root, '.trash', 'content', 'works', `${ULID}.md`))).toBe(false);
    expect(existsSync(join(root, 'content', 'works', `${ULID}.md`))).toBe(true);
  });
});

describe('moveCollectionToTrash（ADR-0037 §2.3 ⑥）', () => {
  it('删 → 条目移除、单实体快照落回收区、detached=原成员、落点回父合集', async () => {
    const root = await makeRoot('collection-ok');
    await seedCollections(root, [
      { id: COLLECTION_ID, parentId: null, name: '精选', order: 0, workIds: [] },
      {
        id: CHILD_COLLECTION_ID,
        parentId: COLLECTION_ID,
        name: '街头',
        order: 0,
        workIds: [ULID],
      },
    ]);

    const outcome = await moveCollectionToTrash(root, {
      id: CHILD_COLLECTION_ID,
      deletedAt: DELETED_AT,
    });
    if (!outcome.ok) throw new Error(`应删除成功：${outcome.reason}`);
    const { record } = outcome;

    const snapshot = join(
      trashContentEntityPath(root, 'collections'),
      `${CHILD_COLLECTION_ID}.json`,
    );
    expect(existsSync(snapshot), '快照应在回收区').toBe(true);
    expect(await readFile(snapshot, 'utf8')).toBe(
      canonicalJson({
        id: CHILD_COLLECTION_ID,
        parentId: COLLECTION_ID,
        name: '街头',
        order: 0,
        workIds: [ULID],
      }),
    );

    const collections = JSON.parse(await readFile(collectionsFilePath(root), 'utf8')) as unknown[];
    expect(collections).toHaveLength(1);
    expect(collections[0]).toEqual({
      id: COLLECTION_ID,
      parentId: null,
      name: '精选',
      order: 0,
      workIds: [],
    });

    expect(record.kind).toBe('collection');
    expect(record.title).toBe('街头');
    expect(record.command).toBe('content collection delete');
    expect(record.subject).toBe('psb content collection delete: 街头');
    // 成员原地保留（脱管），detached 列出原 workIds（ADR-0037 §2.3 ⑥）。
    expect(record.detached).toEqual([ULID]);
    expect(record.references.workIds).toEqual([ULID]);
    expect(record.landing).toEqual({ kind: 'origin', targetId: COLLECTION_ID });
    expect(record.changedPaths).toContain('content/collections.json');
  });

  it('有子合集 → 拒绝（has-children）；被 follow 引用 → 拒绝（referenced-by-page）', async () => {
    const root = await makeRoot('collection-blocked');
    await seedCollections(root, [
      { id: COLLECTION_ID, parentId: null, name: '精选', order: 0, workIds: [] },
      {
        id: CHILD_COLLECTION_ID,
        parentId: COLLECTION_ID,
        name: '街头',
        order: 0,
        workIds: [],
      },
    ]);
    const withChildren = await moveCollectionToTrash(root, {
      id: COLLECTION_ID,
      deletedAt: DELETED_AT,
    });
    // ADR-0037 §2.4.2：`collection.has_children` 的 params.ids 即牵连清单，失败分支带回子合集。
    expect(withChildren).toEqual({
      ok: false,
      reason: 'has-children',
      path: 'content/collections.json',
      references: {
        collectionIds: [],
        pageIds: [],
        workIds: [],
        childCollectionIds: [CHILD_COLLECTION_ID],
        childPageIds: [],
        navigationSlots: [],
      },
    });

    await seedPage(
      root,
      pageFront(ULID_ALT, {
        modules: [
          {
            type: 'gallery',
            title: '展列',
            source: { mode: 'follow', collectionId: CHILD_COLLECTION_ID, includeDescendants: true },
          },
        ],
      }),
    );
    const referenced = await moveCollectionToTrash(root, {
      id: CHILD_COLLECTION_ID,
      deletedAt: DELETED_AT,
    });
    // ADR-0037 §2.4.2：follow 引用的页面清单随失败带回（delete_blocked_by_page 的 ids）。
    expect(referenced).toEqual({
      ok: false,
      reason: 'referenced-by-page',
      path: 'content/collections.json',
      references: {
        collectionIds: [],
        pageIds: [ULID_ALT],
        workIds: [],
        childCollectionIds: [],
        childPageIds: [],
        navigationSlots: [],
      },
    });
    // 两次拒绝都没有动 collections.json。
    const collections = JSON.parse(await readFile(collectionsFilePath(root), 'utf8')) as unknown[];
    expect(collections).toHaveLength(2);
  });
});

describe('movePageToTrash（ADR-0038 §2.1/§2.4）', () => {
  it('删 → 文件在回收区、导航槽同步移除、addresses 保留、落点是撤下说明页', async () => {
    const root = await makeRoot('page-ok');
    await writeSampleProject(root, {
      navigation: [{ pageId: ULID_ALT, label: { zh: '关于' }, order: 0 }],
      addresses: { zh: { [ULID_ALT]: 'about' }, en: { [ULID_ALT]: 'about' } },
    });
    await seedPage(root, pageFront(ULID_ALT));

    const outcome = await movePageToTrash(root, { id: ULID_ALT, deletedAt: DELETED_AT });
    if (!outcome.ok) throw new Error(`应删除成功：${outcome.reason}`);
    const { record } = outcome;

    const trashFile = join(trashContentEntityPath(root, 'pages'), `${ULID_ALT}.md`);
    expect(existsSync(trashFile), '回收区应有原文件').toBe(true);
    expect(existsSync(join(root, 'content', 'pages', `${ULID_ALT}.md`)), '原位应消失').toBe(false);

    // I-10：导航不允许悬空 pageId——被删页的槽位同步移除，下标记录在牵连清单里。
    expect(record.references.navigationSlots).toEqual([0]);
    const project = await readProject(root);
    if (!project.ok) throw new Error('project.json 应可读');
    expect(project.value.navigation).toEqual([]);

    // ADR-0038 §2.4：地址条目保留。
    expect(project.value.addresses.zh?.[ULID_ALT]).toBe('about');
    expect(project.value.addresses.en?.[ULID_ALT]).toBe('about');

    // 落点写死：页面 → 「此页已撤下」说明页（复用 withdrawn 语义，无去向）。
    expect(record.landing).toEqual({ kind: 'withdrawn-page' });
    expect(record.subject).toBe('psb content page delete: 关于');
    expect(record.originalPath).toBe(`content/pages/${ULID_ALT}.md`);
    expect(record.trashPath).toBe(`.trash/content/pages/${ULID_ALT}.md`);
  });
});

describe('setPageWithdrawn（ADR-0037 §2.3 ⑪⑫：hide/restore 的状态层）', () => {
  it('撤下 → withdrawn=true、文件保留；取回 → 置回 false（地址在 project.json，不动）', async () => {
    const root = await makeRoot('withdrawn');
    await seedPage(root, pageFront(ULID_ALT));
    const file = join(root, 'content', 'pages', `${ULID_ALT}.md`);

    const hidden = await setPageWithdrawn(root, ULID_ALT, true);
    expect(hidden).toEqual({ ok: true, withdrawn: true });
    expect(existsSync(file), '撤下后文件必须保留').toBe(true);
    const front = readFrontMatter(await readFile(file, 'utf8'));
    expect((front as Record<string, unknown>)['withdrawn']).toBe(true);
    expect((front as Record<string, unknown>)['title']).toBe('关于');

    const restored = await setPageWithdrawn(root, ULID_ALT, false);
    expect(restored).toEqual({ ok: true, withdrawn: false });
    const frontAfter = readFrontMatter(await readFile(file, 'utf8'));
    expect((frontAfter as Record<string, unknown>)['withdrawn']).toBe(false);
  });

  it('不存在的页面 → not-found；frontmatter 损坏 → 拒绝翻转', async () => {
    const root = await makeRoot('withdrawn-blocked');
    const missing = await setPageWithdrawn(root, ULID_ALT, true);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe('not-found');
    }

    await seedPage(root, pageFront(ULID_ALT));
    await writeFile(
      join(root, 'content', 'pages', `${ULID_ALT}.md`),
      '没有 frontmatter 的正文',
      'utf8',
    );
    const broken = await setPageWithdrawn(root, ULID_ALT, true);
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.reason).toBe('unreadable');
    }
  });
});

describe('ensureTrashGitignoreLine（ADR-0038 §2.2 幂等补行）', () => {
  it('缺行则补、已有一行不重复、文件不存在则新建', async () => {
    const root = await makeRoot('gitignore');

    // 文件不存在：新建只含该行。
    expect(await ensureTrashGitignoreLine(root)).toBe(true);
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('.trash/\n');

    // 已有该行：不动（幂等）。
    expect(await ensureTrashGitignoreLine(root)).toBe(false);
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('.trash/\n');

    // 有其它内容但缺该行：末尾追加，且不把行接在上一行尾巴上。
    await writeFile(join(root, '.gitignore'), '.lock\ndist/', 'utf8');
    expect(await ensureTrashGitignoreLine(root)).toBe(true);
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('.lock\ndist/\n.trash/\n');
  });

  it('v2 页面存在无关坏字段时，仍容错识别 bindings 引用并拦截删除作品', async () => {
    const root = await makeRoot('tolerant-v2-scan');
    await seedWork(root, singleWorkFront(ULID));
    const pagePath = join(root, 'content', 'pages', `${ULID_ALT}.md`);
    await mkdir(join(root, 'content', 'pages'), { recursive: true });
    await writeFile(
      pagePath,
      [
        '---',
        `id: ${ULID_ALT}`,
        'kind: custom',
        'title: 混合坏字段页',
        'unknownBrokenField: [1, 2, 3]',
        'layout:',
        '  blocks:',
        '    - source: design',
        '      bindings:',
        '        featured:',
        '          type: works',
        `          workIds: [${ULID}]`,
        '---',
        '',
      ].join('\n'),
      'utf8',
    );
    const outcome = await moveWorkToTrash(root, { id: ULID, deletedAt: DELETED_AT });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe('referenced-by-page');
      expect(outcome.references?.pageIds).toEqual([ULID_ALT]);
    }
  });
});
