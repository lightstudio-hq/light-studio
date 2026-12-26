import { describe, expect, it } from 'vitest';

import {
  collectBlockReferences,
  createBlockSourceSnapshot,
  resolvePageBlocks,
} from '../../../packages/compose/src/index.js';
import { checkBlockDeletion } from '../../../packages/checks/src/index.js';
import type {
  Asset,
  Binding,
  BlockEntityReference,
  BlockInstance,
  BlockSourceSnapshot,
  Diagnostic,
  PageV2,
  Work,
} from '../../../packages/core-schema/src/index.js';
import { isKnownCode } from '../../../packages/validation/src/index.js';
import { instance, page, resource, review, snapshot } from '../compose/block-helpers.js';

type SystemInstance = Extract<BlockInstance, { source: 'system' }>;

const NOW = '2026-11-04T00:00:00.000Z';

// legacyPayload 走 ModuleSchema，实体 id 必须满足 26 位 ULID；设计绑定不经过 schema，
// 继续沿用 block-helpers 的短 id，两边在同一个 snapshot 里对照。
const TARGET_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E7P';
const CATALOG_ASSET_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E7Q';
const WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E7W';
const SECTION_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E7C';

function expectFourFields(diagnostics: readonly Diagnostic[]): void {
  for (const diagnostic of diagnostics) {
    expect(Object.keys(diagnostic).sort()).toEqual(['code', 'params', 'severity', 'target']);
    expect(isKnownCode(diagnostic.code)).toBe(true);
  }
}

function systemModule(instanceId: string, legacyPayload: Record<string, unknown>): SystemInstance {
  return {
    source: 'system',
    instanceId,
    blockId: 'system.legacy-module',
    blockVersion: '1.0.0',
    variantId: 'default',
    params: {},
    bindings: {},
    legacyPayload,
  };
}

function navEntries(withAnchor: boolean): Extract<Binding, { type: 'links' }>['entries'] {
  const entries: Extract<Binding, { type: 'links' }>['entries'] = [
    { label: { zh: '页面', en: 'page' }, target: { type: 'page', pageId: 'P2' } },
    { label: { zh: '作品', en: 'work' }, target: { type: 'work', workId: WORK_ID } },
  ];
  if (withAnchor)
    entries.push({
      label: { zh: '锚点', en: 'anchor' },
      target: { type: 'block-anchor', pageId: 'P2', instanceId: 'I9' },
    });
  return entries;
}

/**
 * 多页场景：
 * - P1 设计块同时绑定 follow 合集（含后代）、显式素材、作品/素材实体字段、跨页链接与锚点；
 * - P2 有 legacyBody 锚点、legacy catalog（图片 + 目标页 + section 锚点）、fixed gallery、follow 区块；
 * - P3 只作为 catalog 目标页存在，没有自己的实例。
 */
function richSnapshot(): BlockSourceSnapshot {
  const base = snapshot();
  const bindings: Record<string, Binding> = {
    content: { type: 'collection', collectionId: 'C1', includeDescendants: true, selection: 'all' },
    fixed: { type: 'works', workIds: ['W1'] },
    extra: { type: 'assets', assetIds: ['A4'] },
    meta: { type: 'entity-field', entity: 'work', id: 'W2', field: 'title' },
    shot: { type: 'entity-field', entity: 'asset', id: 'A5', field: 'text' },
    nav: { type: 'links', entries: navEntries(true) },
  };
  const first = page(
    [instance({ type: 'works', workIds: [] }, { instanceId: 'I1', bindings })],
    'P1',
  );
  const anchor: SystemInstance = {
    source: 'system',
    instanceId: 'I9',
    blockId: 'system.legacy-body',
    blockVersion: '1.0.0',
    variantId: 'default',
    params: {},
    bindings: {},
    legacyPayload: 'anchored body',
  };
  const catalog = systemModule('I10', {
    type: 'catalog',
    entries: [
      {
        title: 'page entry',
        intro: '',
        imageAssetId: CATALOG_ASSET_ID,
        target: { kind: 'page', pageId: TARGET_PAGE_ID },
        showCount: false,
      },
      {
        title: 'section entry',
        intro: '',
        imageAssetId: null,
        target: { kind: 'section', index: 2 },
        showCount: false,
      },
    ],
  });
  const gallery = systemModule('I11', {
    type: 'gallery',
    title: 'gallery',
    source: { mode: 'fixed', workIds: [WORK_ID] },
  });
  const section = systemModule('I12', {
    type: 'section',
    title: 'section',
    intro: {},
    source: {
      mode: 'follow',
      collectionId: SECTION_COLLECTION_ID,
      includeDescendants: true,
    },
  });
  const second = page([anchor, catalog, gallery, section], 'P2');
  const third = page([], TARGET_PAGE_ID);
  const extraWork: Work = {
    id: WORK_ID,
    kind: 'single',
    title: 'three',
    text: { zh: '三', en: 'three' },
    customFields: [],
    createdAt: NOW,
    withdrawn: false,
    assetId: 'A6',
  };
  const extraAssets: Asset[] = ['A5', 'A6', CATALOG_ASSET_ID].map((id, index) => ({
    id,
    sha256: String(index + 5).repeat(64),
    bytes: 100,
    width: 100,
    height: 200,
    title: id,
    text: { zh: `文字${id}`, en: `text ${id}` },
    mime: 'image/jpeg',
    originalPath: `assets/originals/private-${id}.jpg`,
    importedAt: NOW,
    exif: null,
    params: [],
  }));
  const sectionCollection: BlockSourceSnapshot['collections'][number] = {
    id: SECTION_COLLECTION_ID,
    parentId: null,
    name: 'section',
    order: 1,
    workIds: ['W2'],
    withdrawn: false,
  };
  const addresses = {
    zh: {
      ...base.project.addresses['zh'],
      [TARGET_PAGE_ID]: 'third',
      [WORK_ID]: 'three',
    },
    en: {
      ...base.project.addresses['en'],
      [TARGET_PAGE_ID]: 'third',
      [WORK_ID]: 'three',
    },
  };
  return {
    ...base,
    pages: [first, second, third],
    works: [...base.works, extraWork],
    assets: [...base.assets, ...extraAssets],
    collections: [...base.collections, sectionCollection],
    resources: [
      resource({
        inputs: [
          {
            name: 'content',
            type: 'works',
            required: true,
            role: 'content',
            localizable: false,
            expand: 'cover',
          },
          {
            name: 'fixed',
            type: 'works',
            required: false,
            role: 'decoration',
            localizable: false,
            expand: 'cover',
          },
          {
            name: 'extra',
            type: 'assets',
            required: false,
            role: 'decoration',
            localizable: false,
          },
          {
            name: 'meta',
            type: 'text',
            required: false,
            role: 'content',
            localizable: false,
            fields: ['title', 'text'],
          },
          {
            name: 'shot',
            type: 'text',
            required: false,
            role: 'content',
            localizable: false,
            fields: ['text', 'title'],
          },
          {
            name: 'nav',
            type: 'links',
            required: true,
            role: 'decoration',
            localizable: false,
          },
        ],
      }),
    ],
    project: { ...base.project, addresses },
  };
}

function referencesOf(
  references: readonly BlockEntityReference[],
  pageId: string,
): BlockEntityReference[] {
  return references.filter((reference) => reference.pageId === pageId);
}

function p1WithoutAnchor(): { source: BlockSourceSnapshot; pages: PageV2[] } {
  const source = richSnapshot();
  const first = source.pages[0];
  if (first === undefined) throw new Error('fixture shape');
  const stripped: PageV2 = {
    ...first,
    layout: {
      ...first.layout,
      blocks: first.layout.blocks.map((block) =>
        block.source === 'design'
          ? {
              ...block,
              bindings: {
                ...block.bindings,
                nav: { type: 'links', entries: navEntries(false) },
              },
            }
          : block,
      ),
    },
  };
  return { source, pages: [stripped, ...source.pages.slice(1)] };
}

describe('S4 reference matrix', () => {
  it('collects explicit assets, fixed works, follow collections, entity fields and links with actual kinds and targets', () => {
    const source = richSnapshot();
    const references = collectBlockReferences(source.pages);

    expect(referencesOf(references, 'P1')).toEqual([
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'content',
        kind: 'collection',
        entityId: 'C1',
      },
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'fixed',
        kind: 'work',
        entityId: 'W1',
      },
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'extra',
        kind: 'asset',
        entityId: 'A4',
      },
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'meta',
        kind: 'work',
        entityId: 'W2',
      },
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'shot',
        kind: 'asset',
        entityId: 'A5',
      },
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'nav',
        kind: 'page',
        entityId: 'P2',
      },
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'nav',
        kind: 'work',
        entityId: WORK_ID,
      },
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'nav',
        kind: 'page',
        entityId: 'P2',
      },
      {
        pageId: 'P1',
        instanceId: 'I1',
        blockId: 'wall',
        inputName: 'nav',
        kind: 'instance',
        entityId: 'I9',
        targetPageId: 'P2',
      },
    ]);
    expect(referencesOf(references, 'P2')).toEqual([
      {
        pageId: 'P2',
        instanceId: 'I10',
        blockId: 'system.legacy-module',
        inputName: 'entry-0',
        kind: 'asset',
        entityId: CATALOG_ASSET_ID,
      },
      {
        pageId: 'P2',
        instanceId: 'I10',
        blockId: 'system.legacy-module',
        inputName: 'entry-0',
        kind: 'page',
        entityId: TARGET_PAGE_ID,
      },
      {
        pageId: 'P2',
        instanceId: 'I10',
        blockId: 'system.legacy-module',
        inputName: 'entry-1',
        kind: 'instance',
        entityId: 'I12',
        targetPageId: 'P2',
      },
      {
        pageId: 'P2',
        instanceId: 'I11',
        blockId: 'system.legacy-module',
        inputName: 'works',
        kind: 'work',
        entityId: WORK_ID,
      },
      {
        pageId: 'P2',
        instanceId: 'I12',
        blockId: 'system.legacy-module',
        inputName: 'works',
        kind: 'collection',
        entityId: SECTION_COLLECTION_ID,
      },
    ]);
    const catalogTarget = referencesOf(references, 'P2').find(
      (reference) => reference.kind === 'page',
    );
    expect(catalogTarget !== undefined && 'targetPageId' in catalogTarget).toBe(false);

    const first = resolvePageBlocks(source.pages[0]!, source, review);
    expect(first.contentReady).toBe(true);
    expect(first.dependencies.assetIds).toEqual(['A1', 'A2', 'A4']);
    expect(first.dependencies.workIds).toEqual(['W1', 'W2']);
    expect(first.dependencies.collectionIds).toEqual(['C1', 'C2']);
    expect(first.dependencies.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'collection', entityId: 'C2' }),
        expect.objectContaining({ kind: 'asset', entityId: 'A5' }),
        expect.objectContaining({ kind: 'work', entityId: WORK_ID }),
        expect.objectContaining({ kind: 'page', entityId: 'P2' }),
        expect.objectContaining({ kind: 'instance', entityId: 'I9', targetPageId: 'P2' }),
      ]),
    );
    expect(
      first.dependencies.references.filter(
        (reference) => reference.kind === 'page' && reference.entityId === 'P2',
      ),
    ).toHaveLength(1);

    const second = resolvePageBlocks(source.pages[1]!, source, review);
    expect(second.contentReady).toBe(true);
    expect(second.dependencies.assetIds).toEqual([CATALOG_ASSET_ID, 'A2', 'A3', 'A6']);
    expect(second.dependencies.workIds).toEqual([WORK_ID, 'W2']);
    expect(second.dependencies.collectionIds).toEqual([SECTION_COLLECTION_ID]);
    expect(second.dependencies.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'page', entityId: TARGET_PAGE_ID }),
        expect.objectContaining({ kind: 'instance', entityId: 'I12', targetPageId: 'P2' }),
      ]),
    );
    expectFourFields([...first.diagnostics, ...second.diagnostics]);
  });

  it('keeps guard-only references and unexpanded series members out of the page pixel closure', () => {
    const source = richSnapshot();
    const first = resolvePageBlocks(source.pages[0]!, source, review);
    const second = resolvePageBlocks(source.pages[1]!, source, review);

    // 实体字段（素材文字）与作品链接只进 references，不把原图带进本页闭包。
    expect(first.dependencies.assetIds).not.toContain('A5');
    expect(first.dependencies.assetIds).not.toContain('A6');
    expect(first.dependencies.workIds).not.toContain(WORK_ID);
    const references = collectBlockReferences(source.pages);
    expect(referencesOf(references, 'P1')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'work', entityId: WORK_ID }),
        expect.objectContaining({ kind: 'asset', entityId: 'A5' }),
      ]),
    );

    // W2 在 P1 以 cover 展开（只有 A2），在 P2 以 members 展开（A2 + A3）。
    expect(first.dependencies.assetIds).not.toContain('A3');
    expect(second.dependencies.assetIds).toContain('A3');
    // catalog 目标页与 anchor 目标实例只用于删除守卫，不是像素闭包。
    expect(second.dependencies.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'page', entityId: TARGET_PAGE_ID }),
        expect.objectContaining({ kind: 'instance', entityId: 'I12', targetPageId: 'P2' }),
      ]),
    );
    expect(second.dependencies.assetIds).not.toContain('A5');
    expectFourFields(second.diagnostics);
  });

  it('guards assets, fixed works, collections and externally anchored instances across pages', () => {
    const source = richSnapshot();
    const frozen = createBlockSourceSnapshot(source);
    const references = collectBlockReferences(frozen.pages);
    const before = JSON.stringify(frozen);
    const beforeReferences = JSON.stringify(references);

    const assetA4 = checkBlockDeletion(frozen, references, { kind: 'asset', id: 'A4' });
    expect(assetA4.map((item) => item.code)).toEqual(['media.delete_blocked_by_reference']);
    expect(assetA4[0]?.params).toMatchObject({ assetId: 'A4', count: 1, ids: 'P1' });

    const catalogAsset = checkBlockDeletion(frozen, references, {
      kind: 'asset',
      id: CATALOG_ASSET_ID,
    });
    expect(catalogAsset.map((item) => item.code)).toEqual(['media.delete_blocked_by_reference']);
    expect(catalogAsset[0]?.params).toMatchObject({
      assetId: CATALOG_ASSET_ID,
      count: 1,
      ids: 'P2',
    });

    const fieldOnlyAsset = checkBlockDeletion(frozen, references, { kind: 'asset', id: 'A5' });
    expect(fieldOnlyAsset.map((item) => item.code)).toEqual(['media.delete_blocked_by_reference']);
    expect(fieldOnlyAsset[0]?.params).toMatchObject({ assetId: 'A5', count: 1, ids: 'P1' });

    const workAsset = checkBlockDeletion(frozen, references, { kind: 'asset', id: 'A6' });
    expect(workAsset.map((item) => item.code)).toEqual(['media.delete_blocked_by_reference']);
    expect(workAsset[0]?.params).toMatchObject({ assetId: 'A6', count: 1, ids: WORK_ID });

    const fixedWork = checkBlockDeletion(frozen, references, { kind: 'work', id: WORK_ID });
    expect(fixedWork.map((item) => item.code)).toEqual([
      'block.binding_missing',
      'block.binding_missing',
    ]);
    expect(fixedWork.map((item) => item.target)).toEqual([
      { kind: 'page', id: 'P1' },
      { kind: 'page', id: 'P2' },
    ]);
    expect(fixedWork.map((item) => item.params['kind'])).toEqual(['work', 'work']);

    const singleWork = checkBlockDeletion(frozen, references, { kind: 'work', id: 'W1' });
    expect(singleWork.map((item) => item.code)).toEqual(['block.binding_missing']);
    expect(singleWork.map((item) => item.target)).toEqual([{ kind: 'page', id: 'P1' }]);
    expect(singleWork[0]?.params).toMatchObject({ inputName: 'fixed', kind: 'work' });

    const collection = checkBlockDeletion(frozen, references, { kind: 'collection', id: 'C1' });
    expect(collection.map((item) => item.code)).toEqual([
      'collection.delete_blocked_by_page',
      'collection.has_children',
    ]);
    expect(collection[0]?.params).toMatchObject({ collectionId: 'C1', ids: 'P1' });
    expect(collection[1]?.params).toMatchObject({ collectionId: 'C1', ids: 'C2' });

    const descendant = checkBlockDeletion(frozen, references, {
      kind: 'collection',
      id: SECTION_COLLECTION_ID,
    });
    expect(descendant.map((item) => item.code)).toEqual(['collection.delete_blocked_by_page']);
    expect(descendant[0]?.params).toMatchObject({
      collectionId: SECTION_COLLECTION_ID,
      ids: 'P2',
    });

    const anchored = checkBlockDeletion(frozen, references, {
      kind: 'instance',
      id: 'I9',
      pageId: 'P2',
    });
    expect(anchored.map((item) => item.code)).toEqual(['block.binding_missing']);
    expect(anchored[0]?.target).toEqual({ kind: 'page', id: 'P1' });
    expect(anchored[0]?.params).toMatchObject({
      blockId: 'wall',
      inputName: 'nav',
      entityId: 'I9',
      kind: 'instance',
    });

    const legacyAnchored = checkBlockDeletion(frozen, references, {
      kind: 'instance',
      id: 'I12',
      pageId: 'P2',
    });
    expect(legacyAnchored.map((item) => item.code)).toEqual(['block.binding_missing']);
    expect(legacyAnchored[0]?.target).toEqual({ kind: 'page', id: 'P2' });
    expect(legacyAnchored[0]?.params).toMatchObject({
      blockId: 'system.legacy-module',
      inputName: 'entry-1',
      entityId: 'I12',
      kind: 'instance',
    });

    const all = [
      ...assetA4,
      ...catalogAsset,
      ...fieldOnlyAsset,
      ...workAsset,
      ...fixedWork,
      ...singleWork,
      ...collection,
      ...descendant,
      ...anchored,
      ...legacyAnchored,
    ];
    expectFourFields(all);
    expect(JSON.stringify(frozen)).toBe(before);
    expect(JSON.stringify(references)).toBe(beforeReferences);
    expect(Object.isFrozen(frozen.works)).toBe(true);
  });

  it('releases instance deletion after external anchors are removed and never deletes entities or cascades', () => {
    const { source, pages } = p1WithoutAnchor();
    const released = collectBlockReferences(pages);
    expect(
      checkBlockDeletion(source, released, { kind: 'instance', id: 'I9', pageId: 'P2' }),
    ).toEqual([]);

    const frozen = createBlockSourceSnapshot(richSnapshot());
    const before = JSON.stringify(frozen);
    const references = collectBlockReferences(frozen.pages);
    for (const deletion of [
      { kind: 'instance' as const, id: 'I1', pageId: 'P1' },
      { kind: 'instance' as const, id: 'I10', pageId: 'P2' },
      { kind: 'instance' as const, id: 'I11', pageId: 'P2' },
      { kind: 'instance' as const, id: 'I9', pageId: 'P1' },
    ])
      expect(checkBlockDeletion(frozen, references, deletion)).toEqual([]);
    expect(JSON.stringify(frozen)).toBe(before);
    expect(frozen.works.map((work) => work.id)).toEqual(['W1', 'W2', WORK_ID]);
    expect(frozen.collections.map((collection) => collection.id)).toEqual([
      'C1',
      'C2',
      SECTION_COLLECTION_ID,
    ]);
    expect(frozen.assets).toHaveLength(7);
    expect(frozen.pages.map((candidate) => candidate.id)).toEqual(['P1', 'P2', TARGET_PAGE_ID]);
  });

  it('does not treat recipe slots or text values that look like ids as references', () => {
    const slots = page([
      instance(
        { type: 'works', workIds: [] },
        {
          instanceId: 'T1',
          bindings: {
            note: { type: 'text', value: { zh: 'W2', en: 'W3' } },
            empty: { type: 'works', workIds: [] },
          },
        },
      ),
      instance({ type: 'text', value: { zh: '' } }, { instanceId: 'T2', bindings: {} }),
      instance(
        { type: 'text', value: { zh: '' } },
        {
          instanceId: 'T3',
          bindings: { title: { type: 'entity-field', entity: 'site', field: 'name' } },
        },
      ),
      instance(
        { type: 'text', value: { zh: '' } },
        {
          instanceId: 'T4',
          bindings: { title: { type: 'entity-field', entity: 'work', field: 'title' } },
        },
      ),
      instance(
        { type: 'text', value: { zh: '' } },
        { instanceId: 'T5', bindings: { context: { type: 'current-work', fields: ['title'] } } },
      ),
    ]);
    const source = { ...snapshot([slots]), works: [], collections: [] };
    const references = collectBlockReferences(source.pages);
    expect(references).toEqual([]);
    for (const deletion of [
      { kind: 'work' as const, id: 'W2' },
      { kind: 'work' as const, id: 'W3' },
      { kind: 'asset' as const, id: 'A1' },
      { kind: 'collection' as const, id: 'C1' },
      { kind: 'instance' as const, id: 'T1', pageId: 'P1' },
    ])
      expect(checkBlockDeletion(source, references, deletion)).toEqual([]);
  });
});
