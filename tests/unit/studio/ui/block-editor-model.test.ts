import { describe, expect, it } from 'vitest';

import { BlockInstanceSchema, PageV2Schema } from '../../../../packages/core-schema/src/index.js';
import {
  buildPagePatch,
  readPageDraft,
  isPageDirty,
} from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import {
  createBlockInstance,
  installComposition,
  moveBlock,
  replaceBlock,
  replaceBlockParams,
  updateBlockParams,
  newBlockId,
  filterBlockCatalog,
  switchBindingToWorksFromCollection,
  resolveCollectionWorkIds,
  updateBlockSurface,
  updateBlockClickAction,
  updateBlockFallback,
  computeFallbackAckDigest,
  inspectBlockHeadingAdvisories,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import type {
  BlockManifestView,
  CompositionView,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';

const BLOCK_ID = '01JD8Q2W3X4Y5Z6A7B8C9DV301';
const OTHER_BLOCK_ID = '01JD8Q2W3X4Y5Z6A7B8C9DV302';

function block(id = 'hero'): BlockManifestView {
  return {
    blockId: id,
    version: '1.0.0',
    digest: 'a'.repeat(64),
    manifest: {
      id,
      version: '1.0.0',
      styleFamilyId: 'black-gold',
      pageKinds: ['home'],
      name: { 'zh-CN': id },
      inputs: [
        { name: 'copy', type: 'text', required: true, role: 'content', localizable: true },
        { name: 'items', type: 'works', required: false, role: 'content', localizable: false },
      ],
      variants: [
        {
          id: 'default',
          name: { 'zh-CN': '默认' },
          paramsSchema: {
            type: 'object',
            properties: {
              density: { type: 'enum', values: ['compact', 'roomy'], default: 'compact' },
              showTitle: { type: 'boolean', default: true },
            },
            required: ['density'],
            additionalProperties: false,
          },
        },
      ],
    },
  };
}

function recipe(): CompositionView {
  return {
    compositionId: OTHER_BLOCK_ID,
    version: '1.0.0',
    digest: 'b'.repeat(64),
    recipe: {
      schemaVersion: 1,
      id: OTHER_BLOCK_ID,
      version: '1.0.0',
      styleFamilyId: 'black-gold',
      name: { 'zh-CN': '首页组合' },
      preview: 'previews/home.svg',
      pageKinds: ['home'],
      entries: [
        {
          key: 'hero',
          blockId: 'hero',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: { density: 'roomy' },
          bindingSlots: {
            copy: { type: 'text', required: true },
          },
        },
      ],
      chrome: { navigation: 'neutral', footer: 'neutral' },
    },
  };
}

describe('block page draft model', () => {
  it('generates valid unique instance IDs and filters the exact family and page kind', () => {
    expect(new Set(Array.from({ length: 100 }, () => newBlockId())).size).toBe(100);
    expect(newBlockId()).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    const family = { id: 'black-gold', version: '1.0.0', digest: 'c'.repeat(64) };
    const catalog = [{ ...family, blocks: [block()] }];
    expect(filterBlockCatalog(catalog, family, 'home')).toHaveLength(1);
    expect(filterBlockCatalog(catalog, family, 'custom')).toHaveLength(0);
    expect(filterBlockCatalog(catalog, { ...family, digest: 'd'.repeat(64) }, 'home')).toHaveLength(
      0,
    );
  });
  it('preserves v2 layout on read/save and never reintroduces legacy modules', () => {
    const layout = {
      mode: 'blocks' as const,
      blocks: [],
      chrome: { navigation: 'neutral' as const, footer: 'neutral' as const },
    };
    const saved = readPageDraft({ title: '首页', layout }, 'zh-CN');
    expect(saved.layout).toEqual(layout);
    expect(buildPagePatch(saved, {}, 'zh-CN')).toHaveProperty('layout', layout);
    expect(buildPagePatch(saved, {}, 'zh-CN')).not.toHaveProperty('modules');
    expect(
      isPageDirty(
        {
          ...saved,
          layout: { ...layout, blocks: [createBlockInstance(block(), 'default', BLOCK_ID)] },
        },
        saved,
      ),
    ).toBe(true);
  });
  it('creates schema-defaulted instances with new IDs and no recipe dependency', () => {
    const layout = installComposition(
      { mode: 'blocks', blocks: [], chrome: { navigation: 'neutral', footer: 'neutral' } },
      recipe(),
      [block()],
      () => BLOCK_ID,
    );

    expect(layout.blocks).toEqual([
      {
        source: 'design',
        instanceId: BLOCK_ID,
        blockId: 'hero',
        blockVersion: '1.0.0',
        variantId: 'default',
        params: { density: 'roomy' },
        bindings: {},
      },
    ]);
    expect(layout).not.toHaveProperty('originComposition');
  });

  it('replacement retains the instance ID and only compatible named bindings', () => {
    const original = createBlockInstance(block(), 'default', BLOCK_ID);
    const updated = {
      ...original,
      bindings: {
        copy: { type: 'text' as const, value: { 'zh-CN': '标题' } },
        items: { type: 'works' as const, workIds: [] },
      },
    };
    const replaced = replaceBlock(updated, block('replacement'), 'default');
    expect(replaced.instanceId).toBe(BLOCK_ID);
    expect(replaced.blockId).toBe('replacement');
    expect(replaced.bindings).toEqual(updated.bindings);
  });

  it('moves blocks without changing instance identity and yields a schema-valid v2 layout', () => {
    const first = createBlockInstance(block(), 'default', BLOCK_ID);
    const second = createBlockInstance(block('second'), 'default', OTHER_BLOCK_ID);
    const layout = {
      mode: 'blocks' as const,
      blocks: moveBlock([first, second], 0, 1),
      chrome: { navigation: 'neutral' as const, footer: 'neutral' as const },
    };
    expect(layout.blocks.map((item) => item.instanceId)).toEqual([OTHER_BLOCK_ID, BLOCK_ID]);
    expect(
      PageV2Schema.safeParse({
        id: BLOCK_ID,
        kind: 'home',
        parentId: null,
        title: '首页',
        intro: { 'zh-CN': '' },
        inNavigation: false,
        order: 0,
        withdrawn: false,
        layout,
      }).success,
    ).toBe(true);
  });

  it('switchBindingToWorksFromCollection preserves resolved descendant, sorted, deduplicated, limited workIds', () => {
    const W1 = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
    const W2 = '01JD8Q2W3X4Y5Z6A7B8C9DW002';
    const W3 = '01JD8Q2W3X4Y5Z6A7B8C9DW003';
    const C_ROOT = '01JD8Q2W3X4Y5Z6A7B8C9DC001';
    const C_CHILD_A = '01JD8Q2W3X4Y5Z6A7B8C9DC002';
    const C_CHILD_B = '01JD8Q2W3X4Y5Z6A7B8C9DC003';
    const collections = [
      { id: C_ROOT, parentId: null, name: '全部', order: 0, memberCount: 1, workIds: [W1] },
      { id: C_CHILD_B, parentId: C_ROOT, name: 'B', order: 2, memberCount: 2, workIds: [W3, W1] },
      { id: C_CHILD_A, parentId: C_ROOT, name: 'A', order: 1, memberCount: 1, workIds: [W2] },
    ];
    expect(resolveCollectionWorkIds(collections, C_ROOT, true)).toEqual([W1, W2, W3]);
    expect(resolveCollectionWorkIds(collections, C_ROOT, false)).toEqual([W1]);

    const converted = switchBindingToWorksFromCollection(
      {
        type: 'collection',
        collectionId: C_ROOT,
        includeDescendants: true,
        selection: 'all',
        expand: 'members',
        limit: 2,
        itemOverrides: { [W1]: { title: { 'zh-CN': '局部标题' } } },
      },
      collections,
    );
    expect(converted).toEqual({
      type: 'works',
      workIds: [W1, W2],
      expand: 'members',
      itemOverrides: { [W1]: { title: { 'zh-CN': '局部标题' } } },
    });
  });

  it('updates surface, clickAction, blockLink, and fallbacks with strict schema validity and preserves them on replaceBlock', () => {
    const base = createBlockInstance(block(), 'default', BLOCK_ID);
    const surfaced = updateBlockSurface(base, {
      tone: 'darkroom',
      spacing: 'generous',
      width: 'wide',
      seam: 'soft-arc',
      scrollTransition: 'curtain-reveal',
    });
    const linked = updateBlockClickAction(surfaced, 'link', {
      type: 'external',
      url: 'https://example.com',
    });
    const digest = computeFallbackAckDigest({
      block: linked,
      manifest: block(),
      inputName: 'items',
      binding: { type: 'works', workIds: [OTHER_BLOCK_ID] },
      locale: 'zh-CN',
    });
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    const withFallback = updateBlockFallback(linked, 'items', {
      mode: 'neutral-insufficient',
      acknowledgedDigest: digest,
    });
    expect(BlockInstanceSchema.safeParse(withFallback).success).toBe(true);

    const replaced = replaceBlock(withFallback, block('replacement'), 'default');
    expect(replaced.surface).toEqual(withFallback.surface);
    expect(replaced.clickAction).toBe('link');
    expect(replaced.blockLink).toEqual({ type: 'external', url: 'https://example.com' });

    const clearedLink = updateBlockClickAction(withFallback, 'lightbox');
    expect(clearedLink.clickAction).toBe('lightbox');
    expect(clearedLink.blockLink).toBeUndefined();
    const clearedFallback = updateBlockFallback(clearedLink, 'items', null);
    expect(clearedFallback.fallbacks).toBeUndefined();
  });

  it('detects D1/D9 heading advisories for suppressed page heading and consecutive headings', () => {
    const heroBlockManifest: BlockManifestView = {
      ...block('hero-suppress'),
      manifest: {
        ...block('hero-suppress').manifest,
        variants: [
          {
            id: 'default',
            name: { 'zh-CN': '默认' },
            header: {
              suppressesPageHeading: true,
              hasHeadingSlot: true,
              defaultPreset: 'lockup-editorial',
            },
          },
        ],
      },
    };
    const first = {
      ...createBlockInstance(heroBlockManifest, 'default', BLOCK_ID),
      params: { headerTitle: '一' },
    };
    const second = {
      ...createBlockInstance(heroBlockManifest, 'default', OTHER_BLOCK_ID),
      params: { headerTitle: '二' },
    };
    const advisories = inspectBlockHeadingAdvisories([first, second], 'show', [heroBlockManifest]);
    expect(advisories.map((item) => item.kind)).toEqual([
      'suppresses-conflict',
      'consecutive-headings',
    ]);
  });

  it('D-1: replaceBlockParams removes omitted keys while preserving sibling keys and updateBlockParams keeps partial-merge semantics', () => {
    const base = Object.freeze({
      ...createBlockInstance(block(), 'default', BLOCK_ID),
      params: Object.freeze({
        density: 'compact',
        limit: 12,
        headerTitle: '序章',
      }),
    });
    const replaced = replaceBlockParams(base, {
      density: 'compact',
      headerTitle: '序章',
    });
    expect(replaced).not.toBe(base);
    expect('limit' in replaced.params).toBe(false);
    expect(replaced.params).toEqual({
      density: 'compact',
      headerTitle: '序章',
    });
    expect(base.params).toEqual({
      density: 'compact',
      limit: 12,
      headerTitle: '序章',
    });

    // Partial-merge contract remains intact for callers like HeaderPresetPicker.
    const merged = updateBlockParams(base, { headerPreset: 'editorial-1' });
    expect(merged.params).toEqual({
      density: 'compact',
      limit: 12,
      headerTitle: '序章',
      headerPreset: 'editorial-1',
    });
  });
});
