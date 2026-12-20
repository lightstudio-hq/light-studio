import { afterEach, describe, expect, it } from 'vitest';

import type { PageLayout } from '../../../../packages/core-schema/src/index.js';
import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import { createHttpClient } from '../../../../apps/studio/src/ui/data/client.js';
import { BlockEditorView } from '../../../../apps/studio/src/ui/features/page-editor/BlockEditorView.js';
import { BlockInspector } from '../../../../apps/studio/src/ui/features/page-editor/BlockInspector.js';
import { BlockLibrary } from '../../../../apps/studio/src/ui/features/page-editor/BlockLibrary.js';
import { BlockList } from '../../../../apps/studio/src/ui/features/page-editor/BlockList.js';
import { CompositionPicker } from '../../../../apps/studio/src/ui/features/page-editor/CompositionPicker.js';
import {
  replaceBlock,
  type BlockManifestView,
  type EditableBlockInstance,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import {
  blockThumbCacheKey,
  blockThumbRequestFor,
  buildBlockThumbPath,
} from '../../../../apps/studio/src/ui/features/page-editor/block-thumb-cache.js';
import type { PageDraft } from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';

function makeMultiVariantBlock(origin: 'official' | 'project' = 'official'): BlockManifestView {
  return {
    origin,
    ...(origin === 'official'
      ? { family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) } }
      : {}),
    blockId: origin === 'project' ? 'custom-hero' : 'hero-scroll-aperture',
    version: '1.0.0',
    digest: 'b'.repeat(64),
    manifest: {
      id: origin === 'project' ? 'custom-hero' : 'hero-scroll-aperture',
      version: '1.0.0',
      styleFamilyId: origin === 'project' ? 'project' : 'swiss-editorial',
      pageKinds: ['home', 'custom'],
      category: 'hero',
      name: {
        'zh-CN': '滚动扩张巨幕开场',
        'zh-TW': '捲動擴張巨幕開場',
        en: 'Scroll Aperture Hero',
        ja: 'スクロール開口ヒーロー',
      },
      inputs: [
        { name: 'featured', type: 'works', required: true, role: 'content', localizable: false },
      ],
      variants: [
        {
          id: 'default',
          name: {
            'zh-CN': '默认中窗',
            'zh-TW': '預設中窗',
            'en-US': 'Default Aperture',
            ja: '標準アパーチャ',
          },
          description: {
            'zh-CN': '滚动驱动中央画窗扩张。',
            'zh-TW': '捲動驅動中央畫窗擴張。',
            'en-US': 'Scroll-driven expanding centerpiece.',
            ja: 'スクロール連動の拡大ステージ。',
          },
          preview: {
            thumbnailDark: 'thumb-dark.webp',
            thumbnailLight: 'thumb-light.webp',
          },
          paramsSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              apertureWidth: {
                type: 'enum',
                values: ['narrow', 'balanced', 'wide'],
                default: 'balanced',
              },
              showCaptions: { type: 'boolean', default: true },
            },
          },
        },
        {
          id: 'split-masthead',
          name: {
            'zh-CN': '左右双栏导览开场',
            'zh-TW': '左右雙欄導覽開場',
            en: 'Split Masthead & Index Deck',
            ja: '左右分割マストヘッド',
          },
          description: {
            'zh-CN': '左栏固定标题与目录，右栏实时切换代表作。',
            'zh-TW': '左欄固定標題與目錄，右欄即時切換代表作。',
            en: 'Fixed editorial masthead on the left with a live stage on the right.',
            ja: '左に大型見出しと目次を固定し、右で代表作を即時切替。',
          },
          preview: {
            thumbnailDark: 'variants/split-masthead/thumb-dark.webp',
            thumbnailLight: 'variants/split-masthead/thumb-light.webp',
          },
          paramsSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['railPosition'],
            properties: {
              railPosition: {
                type: 'enum',
                values: ['left', 'right'],
                default: 'left',
              },
              showCaptions: { type: 'boolean', default: true },
            },
          },
        },
      ],
    },
  };
}

function makeSingleVariantBlock(): BlockManifestView {
  return {
    origin: 'official',
    family: { id: 'soft-minimal', version: '1.0.0', digest: 'c'.repeat(64) },
    blockId: 'sm-footer',
    version: '1.0.0',
    digest: 'd'.repeat(64),
    manifest: {
      id: 'sm-footer',
      version: '1.0.0',
      styleFamilyId: 'soft-minimal',
      pageKinds: ['home'],
      category: 'about',
      name: { 'zh-CN': '单变体页脚', en: 'Single Footer' },
      inputs: [],
      variants: [{ id: 'default', name: { 'zh-CN': '默认', en: 'Default' } }],
    },
  };
}

function makeDraft(blocks: PageLayout['blocks'], title = '首页'): PageDraft {
  return {
    title,
    intro: '',
    introLocales: { 'zh-CN': '' },
    withdrawn: false,
    modules: [],
    layout: {
      mode: 'blocks',
      pageHeading: 'auto',
      chrome: { navigation: 'auto', footer: 'auto' },
      blocks,
    },
  };
}

afterEach(() => {
  setUiLanguage('zh-CN');
});

describe('multi-variant Studio UI switching, thumb cache & localized rendering', () => {
  it('switches variants via replaceBlock while updating variantId and preserving compatible params & bindings', () => {
    const manifest = makeMultiVariantBlock('official');
    const initial: EditableBlockInstance = {
      source: 'design',
      instanceId: 'INST_1',
      blockId: 'hero-scroll-aperture',
      blockVersion: '1.0.0',
      variantId: 'default',
      family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
      params: { apertureWidth: 'wide', showCaptions: false },
      bindings: { featured: { type: 'works', workIds: ['W1'] } },
      fallbacks: {
        featured: { mode: 'neutral-insufficient', acknowledgedDigest: 'f'.repeat(64) },
      },
    };

    const switched = replaceBlock(initial, manifest, 'split-masthead');
    expect(switched.variantId).toBe('split-masthead');
    expect(switched.params).toEqual({
      railPosition: 'left',
      showCaptions: false,
    });
    expect(switched.params['apertureWidth']).toBeUndefined();
    expect(switched.bindings).toEqual({ featured: { type: 'works', workIds: ['W1'] } });
    expect((switched as { fallbacks?: unknown }).fallbacks).toBeUndefined();
  });

  it('produces distinct cache keys and ?variant= query paths per variant while keeping single-variant URLs unchanged', async () => {
    const multi = makeMultiVariantBlock('official');
    const single = makeSingleVariantBlock();

    const defaultReq = blockThumbRequestFor(multi, 'dark', 'default');
    const splitReq = blockThumbRequestFor(multi, 'dark', 'split-masthead');
    const singleReq = blockThumbRequestFor(single, 'light');

    expect(blockThumbCacheKey(defaultReq)).not.toBe(blockThumbCacheKey(splitReq));
    expect(buildBlockThumbPath(defaultReq)).toBe(
      '/api/blocks/thumb/swiss-editorial/hero-scroll-aperture/1.0.0?variant=default&tone=dark&origin=official',
    );
    expect(buildBlockThumbPath(splitReq)).toBe(
      '/api/blocks/thumb/swiss-editorial/hero-scroll-aperture/1.0.0?variant=split-masthead&tone=dark&origin=official',
    );
    expect(buildBlockThumbPath(singleReq)).toBe(
      '/api/blocks/thumb/soft-minimal/sm-footer/1.0.0?tone=light&origin=official',
    );

    const requestedUrls: string[] = [];
    const client = createHttpClient({
      fetchImpl: (input) => {
        requestedUrls.push(
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
        );
        return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
      },
      token: 'tok',
    });
    await client.blockThumb?.(splitReq);
    expect(requestedUrls[0]).toBe(
      '/api/blocks/thumb/swiss-editorial/hero-scroll-aperture/1.0.0?variant=split-masthead&tone=dark&origin=official',
    );
  });

  it('renders localized variant.description (with BCP-47 fallback) and variant thumbnail in BlockInspector', () => {
    const manifest = makeMultiVariantBlock('official');
    const baseBlock: EditableBlockInstance = {
      source: 'design',
      instanceId: 'INST_INSPECT',
      blockId: 'hero-scroll-aperture',
      blockVersion: '1.0.0',
      variantId: 'default',
      params: { apertureWidth: 'balanced', showCaptions: true },
      bindings: {},
    };

    setUiLanguage('en');
    const enDefaultHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: baseBlock,
        manifest,
        manifests: [manifest],
        options: {
          pageId: 'P1',
          locale: 'zh-CN',
          pages: [],
          works: [],
          assets: [],
          collections: [],
          blocks: [],
        },
        previewTone: 'light',
        onChange: () => undefined,
      }),
    );
    // 'en' uiLang resolves 'en-US' via pickLocalizedText BCP-47 fallback even when site sourceLocale is 'zh-CN'
    expect(enDefaultHtml).toContain('Default Aperture');
    expect(enDefaultHtml).toContain('Scroll Aperture Hero');
    expect(enDefaultHtml).not.toContain('Scroll Aperture Hero (Official block)');
    expect(enDefaultHtml).toContain('data-psb="inspector-variant-description"');
    expect(enDefaultHtml).toContain('Scroll-driven expanding centerpiece.');
    expect(enDefaultHtml).toContain('data-psb="inspector-variant-thumb"');
    expect(enDefaultHtml).toContain('data-variant="default"');
    expect(enDefaultHtml).toContain('data-tone="light"');

    setUiLanguage('zh-CN');
    const switchedBlock = replaceBlock(baseBlock, manifest, 'split-masthead');
    const zhSplitHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: switchedBlock,
        manifest,
        manifests: [manifest],
        options: {
          pageId: 'P1',
          locale: 'zh-CN',
          pages: [],
          works: [],
          assets: [],
          collections: [],
          blocks: [],
        },
        previewTone: 'dark',
        onChange: () => undefined,
      }),
    );
    expect(zhSplitHtml).toContain('左栏固定标题与目录，右栏实时切换代表作。');
    expect(zhSplitHtml).toContain('data-variant="split-masthead"');
    expect(zhSplitHtml).toContain('data-tone="dark"');
  });

  it('renders localized variant names in Outline, multi-variant badges on library cards, and variant BlockThumbImage in BlockLibrary', () => {
    const officialMulti = makeMultiVariantBlock('official');
    const projectMulti = makeMultiVariantBlock('project');
    const single = makeSingleVariantBlock();

    const draft = makeDraft([
      {
        source: 'design',
        instanceId: 'INST_OFFICIAL',
        blockId: 'hero-scroll-aperture',
        blockVersion: '1.0.0',
        variantId: 'split-masthead',
        family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
        params: { railPosition: 'left', showCaptions: true },
        bindings: {},
      },
      {
        source: 'project',
        instanceId: 'INST_PROJECT',
        blockId: 'custom-hero',
        blockVersion: '1.0.0',
        variantId: 'split-masthead',
        params: { railPosition: 'left', showCaptions: true },
        bindings: {},
      },
    ]);

    const enDraft = makeDraft(draft.layout?.blocks ?? [], 'Home');
    setUiLanguage('en');
    const editorEnOutlineHtml = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft: enDraft, saved: enDraft, saving: false, outcome: null },
        client: createClientFixture(),
        initialLeftTab: 'outline',
        options: {
          pageId: 'P1',
          locale: 'zh-CN',
          pages: [
            {
              id: 'P1',
              kind: 'home',
              title: 'Home',
              intro: {},
              parentId: null,
              order: 0,
              inNavigation: true,
              withdrawn: false,
            },
          ],
          works: [],
          collections: [],
          assets: [],
        },
        blocks: [officialMulti, projectMulti, single],
        compositions: [],
        catalogStatus: 'ready',
        siteTheme: { palette: 'paper' },
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );

    // Outline maps variantId 'split-masthead' -> localized variant.name (not raw slug)
    expect(editorEnOutlineHtml).toContain('Split Masthead &amp; Index Deck');
    expect(editorEnOutlineHtml).not.toContain('>split-masthead<');
    expect(editorEnOutlineHtml).not.toMatch(/[\u4e00-\u9fff\u3040-\u30ff]/u);

    const editorEnBlocksHtml = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft: enDraft, saved: enDraft, saving: false, outcome: null },
        client: createClientFixture(),
        options: {
          pageId: 'P1',
          locale: 'en',
          pages: [
            {
              id: 'P1',
              kind: 'home',
              title: 'Home',
              intro: {},
              parentId: null,
              order: 0,
              inNavigation: true,
              withdrawn: false,
            },
          ],
          works: [],
          collections: [],
          assets: [],
        },
        blocks: [officialMulti, single],
        compositions: [],
        catalogStatus: 'ready',
        siteTheme: { palette: 'paper' },
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );

    // Subtle multi-variant count badge rendered only for multi-variant cards
    expect(editorEnBlocksHtml).toContain('data-psb="block-variant-count"');
    expect(editorEnBlocksHtml).toContain('2 variants');
    expect(editorEnBlocksHtml.match(/data-psb="block-variant-count"/gu)).toHaveLength(1);
    // Clean English output with zero CJK leaks on English block set
    expect(editorEnBlocksHtml).not.toMatch(/[\u4e00-\u9fff\u3040-\u30ff]/u);

    setUiLanguage('zh-CN');
    const editorZhOutlineHtml = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        client: createClientFixture(),
        initialLeftTab: 'outline',
        options: {
          pageId: 'P1',
          locale: 'zh-CN',
          pages: [
            {
              id: 'P1',
              kind: 'home',
              title: '首页',
              intro: {},
              parentId: null,
              order: 0,
              inNavigation: true,
              withdrawn: false,
            },
          ],
          works: [],
          collections: [],
          assets: [],
        },
        blocks: [officialMulti, single],
        compositions: [],
        catalogStatus: 'ready',
        siteTheme: { palette: 'darkroom' },
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );
    expect(editorZhOutlineHtml).toContain('左右双栏导览开场');

    const editorZhBlocksHtml = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        client: createClientFixture(),
        options: {
          pageId: 'P1',
          locale: 'zh-CN',
          pages: [
            {
              id: 'P1',
              kind: 'home',
              title: '首页',
              intro: {},
              parentId: null,
              order: 0,
              inNavigation: true,
              withdrawn: false,
            },
          ],
          works: [],
          collections: [],
          assets: [],
        },
        blocks: [officialMulti, single],
        compositions: [],
        catalogStatus: 'ready',
        siteTheme: { palette: 'darkroom' },
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );
    expect(editorZhBlocksHtml).toContain('2 个变体');
    expect(editorZhBlocksHtml.match(/data-psb="block-variant-count"/gu)).toHaveLength(1);

    const libraryHtml = renderToStaticMarkup(
      createElement(BlockLibrary, {
        blocks: [officialMulti, single],
        locale: 'zh-CN',
        tone: 'light',
        onInsert: () => undefined,
      }),
    );
    expect(libraryHtml).toContain('psb-tpl-thumb-media');
    expect(libraryHtml).toContain('data-variant="default"');
    expect(libraryHtml).toContain('data-tone="light"');

    // Verify BlockList & CompositionPicker track useUiLanguage() even when site locale is 'zh-CN'
    setUiLanguage('en');
    const enListHtml = renderToStaticMarkup(
      createElement(BlockList, {
        blocks: draft.layout?.blocks ?? [],
        manifests: [officialMulti, projectMulti, single],
        locale: 'zh-CN',
        selectedId: null,
        onSelect: () => undefined,
        onMove: () => undefined,
        onRemove: () => undefined,
      }),
    );
    expect(enListHtml).toContain('Scroll Aperture');
    expect(enListHtml).not.toContain('左右双栏导览开场');

    const enCompositionHtml = renderToStaticMarkup(
      createElement(CompositionPicker, {
        compositions: [
          {
            compositionId: 'comp-1',
            version: '1.0.0',
            digest: 'a'.repeat(64),
            recipe: {
              schemaVersion: 1,
              id: 'comp-1',
              version: '1.0.0',
              styleFamilyId: 'swiss-editorial',
              name: { 'zh-CN': '瑞士首页组合', en: 'Swiss Home Folio' },
              preview: 'comp-1.webp',
              pageKinds: ['home'],
              entries: [
                {
                  key: 'slot-1',
                  blockId: 'hero-scroll-aperture',
                  blockVersion: '1.0.0',
                  variantId: 'default',
                  params: {},
                  bindingSlots: {},
                },
              ],
              chrome: { navigation: 'auto', footer: 'auto' },
            },
          },
        ],
        locale: 'zh-CN',
        blockCount: 0,
        onInstall: () => undefined,
      }),
    );
    expect(enCompositionHtml).toContain('Swiss Home Folio');
    expect(enCompositionHtml).not.toContain('瑞士首页组合');
  });
});
