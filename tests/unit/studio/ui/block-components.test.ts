import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { afterEach, describe, expect, it } from 'vitest';
import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import { BlockLibrary } from '../../../../apps/studio/src/ui/features/page-editor/BlockLibrary.js';
import { BlockList } from '../../../../apps/studio/src/ui/features/page-editor/BlockList.js';
import {
  BlockInspector,
  ParamsFields,
} from '../../../../apps/studio/src/ui/features/page-editor/BlockInspector.js';
import {
  resolveEnumControlState,
  syncStageSectionsInDocument,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import {
  friendlyEnumLabel,
  friendlyFieldLabel,
  friendlyGroupLabel,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-messages.js';
import { BlockEditorView } from '../../../../apps/studio/src/ui/features/page-editor/BlockEditorView.js';
import { DevicePreviewCanvas } from '../../../../apps/studio/src/ui/features/page-editor/DevicePreviewCanvas.js';
import { mountPreviewTextBridge } from '../../../../apps/studio/src/ui/features/page-editor/preview-edit-bridge.js';
import { HeaderPresetPicker } from '../../../../apps/studio/src/ui/features/page-editor/header-presets.js';
import {
  HEADING_GROUPS,
  HEADING_PRESETS,
  renderHeadingThumbnailSvg,
} from '../../../../apps/studio/src/ui/features/page-editor/header-presets-catalog.js';
import { HEADING_PRESET_IDS } from '../../../../packages/core-schema/src/index.js';

describe('block builder accessible states', () => {
  it('locates a cover binding when its work exists but has no image', () => {
    const html = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'design',
          instanceId: 'instance',
          blockId: 'hero',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { content: { type: 'works', workIds: ['work'] } },
        },
        manifest: {
          blockId: 'hero',
          version: '1.0.0',
          digest: 'digest',
          manifest: {
            id: 'hero',
            version: '1.0.0',
            name: { 'zh-CN': 'Hero' },
            styleFamilyId: 'family',
            pageKinds: ['home'],
            category: 'hero',
            variants: [
              {
                id: 'default',
                name: {},
                paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
              },
            ],
            inputs: [
              {
                name: 'content',
                type: 'works',
                required: true,
                role: 'content',
                localizable: false,
                expand: 'cover',
              },
            ],
          },
        },
        manifests: [],
        options: {
          pageId: 'page',
          locale: 'zh-CN',
          pages: [],
          works: [
            {
              id: 'work',
              title: 'missing image',
              kind: 'single',
              badge: 'saved',
              coverAssetId: null,
            },
          ],
          assets: [],
          collections: [],
          blocks: [],
        },
        onChange: () => {},
      }),
    );
    expect(html).toContain('block-input-instance-content-error');
    expect(html).toContain('aria-invalid="true"');
  });
  it('uses one page draft for both empty entry points and keeps the save action accessible', () => {
    const draft = {
      title: '首页',
      intro: '',
      introLocales: {},
      withdrawn: false,
      modules: [],
      layout: {
        mode: 'blocks' as const,
        blocks: [],
        chrome: { navigation: 'neutral' as const, footer: 'neutral' as const },
      },
    };
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        options: {
          pageId: 'page',
          locale: 'zh-CN',
          pages: [],
          works: [],
          collections: [],
          assets: [],
        },
        blocks: [],
        compositions: [],
        catalogStatus: 'ready',
        onDraftChange: () => {},
        onSave: () => {},
        preview: createElement('div'),
        onBuild: () => {},
      }),
    );
    expect(html).toContain('尚无可用板块');
    expect(html).toContain('尚无可用组合');
    expect(html).toContain('page-editor-title');
    expect(html).toContain('data-psb="save-page"');
    expect(html).not.toContain('data-tone="ok"');
    expect(html).toContain('psb-editor-save-check');
    expect(html).not.toContain('viewBox="0 0 18 14"');
    expect(html).toContain('data-psb="builder-chrome-nav"');
    expect(html).toContain('data-psb="builder-chrome-footer"');
    expect(html).toContain('data-psb="device-mockup"');
    expect(html).toContain('data-preview="false"');
    expect(html).toContain('data-preview-only="false"');
    expect(html).toMatch(/aria-pressed="false"[^>]*data-psb="editor-preview-toggle"/u);
    expect(html).not.toContain('class="tpl-card"');
    expect(html).not.toMatch(/quarantined|full-frame/u);
  });
  it('shows a truthful empty library without review assets or another family', () => {
    const html = renderToStaticMarkup(
      createElement(BlockLibrary, { blocks: [], onInsert: () => {}, locale: 'zh-CN' }),
    );
    expect(html).toContain('尚无可用板块');
    expect(html).not.toMatch(/review|quarantined|full-frame/);
  });
  it('exposes an ordered list and keyboard instructions without a fake render', () => {
    const html = renderToStaticMarkup(
      createElement(BlockList, {
        blocks: [],
        manifests: [],
        locale: 'zh-CN',
        selectedId: null,
        onSelect: () => {},
        onMove: () => {},
        onRemove: () => {},
      }),
    );
    expect(html).toContain('aria-label="页面板块"');
    expect(html).not.toContain('<iframe');
  });
  it('renders recursive controls directly from the parameter schema', () => {
    const html = renderToStaticMarkup(
      createElement(ParamsFields, {
        id: 'instance',
        schema: {
          type: 'object',
          properties: {
            size: { type: 'integer', minimum: 2, maximum: 8 },
            label: { type: 'string', maxLength: 20 },
            visible: { type: 'boolean' },
          },
          additionalProperties: false,
        },
        value: { size: 3, label: 'name', visible: true },
        onChange: () => {},
      }),
    );
    expect(html).toContain('type="number"');
    expect(html).toContain('min="2"');
    expect(html).toContain('max="8"');
    expect(html).toContain('maxLength="20"');
    expect(html).toContain('type="checkbox"');
  });

  it('hides empty paramsSchema fieldset and renders neutral optional empty slot', () => {
    const html = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'design',
          instanceId: 'inst1',
          blockId: 'hero',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: {},
        },
        manifest: {
          blockId: 'hero',
          version: '1.0.0',
          digest: 'a'.repeat(64),
          manifest: {
            id: 'hero',
            version: '1.0.0',
            name: { 'zh-CN': 'Hero' },
            styleFamilyId: 'family',
            pageKinds: ['home'],
            variants: [
              {
                id: 'default',
                name: { 'zh-CN': '默认' },
                paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
              },
            ],
            inputs: [
              {
                name: 'works',
                type: 'works',
                required: false,
                role: 'content',
                localizable: false,
              },
            ],
          },
        },
        manifests: [],
        options: {
          pageId: 'page',
          locale: 'zh-CN',
          pages: [],
          works: [],
          assets: [],
          collections: [],
          blocks: [],
        },
        onChange: () => {},
      }),
    );
    expect(html).not.toContain('block-param-inst1');
    expect(html).toContain('展示作品');
    expect(html).toContain('未设置');
    expect(html).not.toContain('未设置（可选）');
    expect(html).not.toContain('aria-invalid="true"');
  });

  it('renders grouped Stage 4 params widgets, Chinese labels, rich-text toolbar, advisories, and fallback toggle', () => {
    const html = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'design',
          instanceId: 'inst2',
          blockId: 'split-compare',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: { splitMode: 'overlay-sweep', showLabels: true, columns: 3 },
          bindings: {
            preface: { type: 'text', value: { 'zh-CN': '**说明**' }, format: 'rich' },
            photos: { type: 'works', workIds: ['w1'] },
            links: {
              type: 'links',
              entries: [
                {
                  label: { 'zh-CN': '更多' },
                  target: { type: 'page', pageId: 'page' },
                  role: 'secondary',
                },
              ],
            },
          },
        },
        manifest: {
          blockId: 'split-compare',
          version: '1.0.0',
          digest: 'b'.repeat(64),
          manifest: {
            id: 'split-compare',
            version: '1.0.0',
            name: { 'zh-CN': '双帧对比' },
            styleFamilyId: 'swiss-editorial',
            pageKinds: ['home'],
            variants: [
              {
                id: 'default',
                name: { 'zh-CN': '默认' },
                paramsSchema: {
                  type: 'object',
                  properties: {
                    splitMode: {
                      type: 'enum',
                      values: ['overlay-sweep', 'side-by-side'],
                      default: 'overlay-sweep',
                      title: { 'zh-CN': '双帧对照方式' },
                      uiGroup: 'layout',
                      widget: 'segmented',
                    },
                    showLabels: {
                      type: 'boolean',
                      default: true,
                      title: { 'zh-CN': '显示时刻标签' },
                      uiGroup: 'display',
                      widget: 'toggle',
                    },
                    columns: {
                      type: 'integer',
                      minimum: 1,
                      maximum: 6,
                      step: 1,
                      unit: '列',
                      uiGroup: 'layout',
                      widget: 'slider',
                    },
                  },
                  additionalProperties: false,
                },
                contentRequirements: {
                  photos: {
                    minItems: 2,
                    maxItems: 2,
                    recommendedRange: [2, 2],
                    preferredAspect: 'landscape',
                    requiresExifDate: true,
                    requiresPairedCompare: true,
                    insufficient: 'neutral-insufficient',
                  },
                },
              },
            ],
            inputs: [
              {
                name: 'preface',
                type: 'text',
                required: false,
                role: 'content',
                localizable: true,
                richText: true,
              },
              {
                name: 'photos',
                type: 'works',
                required: true,
                role: 'content',
                localizable: false,
              },
              {
                name: 'links',
                type: 'links',
                required: false,
                role: 'content',
                localizable: true,
              },
            ],
          },
        },
        manifests: [],
        options: {
          pageId: 'page',
          locale: 'zh-CN',
          pages: [
            {
              id: 'page',
              kind: 'home',
              title: '首页',
              intro: {},
              parentId: null,
              order: 0,
              inNavigation: true,
              withdrawn: false,
            },
          ],
          works: [
            { id: 'w1', kind: 'single', title: '作品一', badge: 'saved', coverAssetId: 'a1' },
          ],
          assets: [
            {
              id: 'a1',
              path: 'a1.jpg',
              mime: 'image/jpeg',
              width: 1200,
              height: 800,
              sha256: 'c'.repeat(64),
              title: '图一',
              exif: {
                capturedAt: null,
                camera: null,
                lens: null,
                focalLength: null,
                aperture: null,
                shutter: null,
                iso: null,
                location: null,
                readOk: false,
              },
            },
          ],
          collections: [],
          blocks: [],
        },
        onChange: () => {},
      }),
    );
    expect(html).toContain('双帧对照方式');
    expect(html).toContain('显示时刻标签');
    expect(html).toContain('3 列');
    expect(html).toContain('role="switch"');
    expect(html).toContain('type="range"');
    expect(html).toContain('data-psb="richtext-bold"');
    expect(html).toContain('data-psb="richtext-link"');
    expect(html).toContain('data-psb="open-picker-photos"');
    expect(html).toContain('data-psb="advisory-missing-exif"');
    expect(html).toContain('data-psb="advisory-paired-compare"');
    expect(html).toContain('data-psb="advisory-insufficient"');
    expect(html).toContain('data-psb="fallback-confirm-photos"');
    expect(html).toContain('aria-label="按钮外观"');
  });

  it('provides all 32 header presets in 4 groups with 104x44 inline SVG thumbnails and renders appearance tab controls', () => {
    expect(HEADING_PRESETS).toHaveLength(32);
    expect(HEADING_PRESETS.map((preset) => preset.id)).toEqual([...HEADING_PRESET_IDS]);
    expect(HEADING_GROUPS.map((group) => [group.id, group.count])).toEqual([
      ['minimal', 6],
      ['editorial', 11],
      ['poster', 12],
      ['catalog', 3],
    ]);
    for (const preset of HEADING_PRESETS) {
      const svg = renderToStaticMarkup(renderHeadingThumbnailSvg(preset.id));
      expect(svg).toContain('viewBox="0 0 104 44"');
      expect(svg).toContain('<svg');
    }
    const pickerHtml = renderToStaticMarkup(
      createElement(HeaderPresetPicker, {
        value: 'lockup-kunsthalle-poster',
        locale: 'zh-CN',
        onChange: () => {},
      }),
    );
    expect(pickerHtml).toContain('美术馆海报');
    expect(pickerHtml).toContain('强张力海报');

    const appearanceHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        initialTab: 'appearance',
        block: {
          source: 'design',
          instanceId: 'inst3',
          blockId: 'hero',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: { headerPreset: 'lockup-editorial', headerTitle: '标题' },
          bindings: {},
          surface: { tone: 'darkroom', scrollTransition: 'curtain-reveal' },
          clickAction: 'link',
          blockLink: { type: 'external', url: 'javascript:alert(1)' },
        },
        manifest: {
          blockId: 'hero',
          version: '1.0.0',
          digest: 'a'.repeat(64),
          manifest: {
            id: 'hero',
            version: '1.0.0',
            name: { 'zh-CN': '开场' },
            styleFamilyId: 'swiss-editorial',
            pageKinds: ['home'],
            variants: [
              {
                id: 'default',
                name: { 'zh-CN': '默认' },
                header: {
                  suppressesPageHeading: true,
                  hasHeadingSlot: true,
                  defaultPreset: 'lockup-editorial',
                },
                paramsSchema: {
                  type: 'object',
                  properties: {
                    headerPreset: { type: 'string', uiGroup: 'header', widget: 'header-preset' },
                    headerTitle: { type: 'string', uiGroup: 'header', widget: 'text' },
                  },
                  additionalProperties: false,
                },
              },
            ],
            inputs: [],
          },
        },
        manifests: [],
        options: {
          pageId: 'page',
          locale: 'zh-CN',
          pages: [],
          works: [],
          assets: [],
          collections: [],
          blocks: [],
        },
        pageHeading: 'show',
        onPageHeadingChange: () => {},
        onChange: () => {},
      }),
    );
    expect(appearanceHtml).toContain('data-psb="header-preset-picker"');
    expect(appearanceHtml).toContain('data-psb="block-surface-section"');
    expect(appearanceHtml).toContain('已自定义');
    expect(appearanceHtml).toContain('data-psb="block-click-action"');
    expect(appearanceHtml).toContain('role="alert"');
  });

  it('omits empty collection placeholder option when a collection is selected and collections exist', () => {
    const manifest = {
      blockId: 'gallery',
      version: '1.0.0',
      digest: 'd'.repeat(64),
      manifest: {
        id: 'gallery',
        version: '1.0.0',
        name: { 'zh-CN': '画廊' },
        styleFamilyId: 'swiss-editorial',
        pageKinds: ['home' as const],
        variants: [{ id: 'default', name: { 'zh-CN': '默认' } }],
        inputs: [
          {
            name: 'items',
            type: 'works' as const,
            required: true,
            role: 'content' as const,
            localizable: false,
          },
        ],
      },
    };
    const collections = [
      { id: 'col1', parentId: null, name: '风景', order: 0, memberCount: 1, workIds: ['w1'] },
    ];
    const selectedHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        focusRequestNonce: 1,
        block: {
          source: 'design',
          instanceId: 'inst4',
          blockId: 'gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: {
            items: {
              type: 'collection',
              collectionId: 'col1',
              includeDescendants: false,
              selection: 'all',
            },
          },
        },
        manifest,
        manifests: [],
        options: {
          pageId: 'page',
          locale: 'zh-CN',
          pages: [],
          works: [],
          assets: [],
          collections,
          blocks: [],
        },
        onChange: () => {},
      }),
    );
    const selectedTriggerMatch = selectedHtml.match(
      /<button[^>]*role="combobox"[^>]*aria-label="合集"[^>]*>([\s\S]*?)<\/button>/u,
    );
    expect(selectedTriggerMatch?.[1]).toBeDefined();
    expect(selectedTriggerMatch?.[1]).toContain('风景');
    expect(selectedTriggerMatch?.[1]).not.toContain('data-placeholder');
    expect(selectedHtml).not.toContain('<select');

    const emptyHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'design',
          instanceId: 'inst5',
          blockId: 'gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: {
            items: {
              type: 'collection',
              collectionId: '',
              includeDescendants: false,
              selection: 'all',
            },
          },
        },
        manifest,
        manifests: [],
        options: {
          pageId: 'page',
          locale: 'zh-CN',
          pages: [],
          works: [],
          assets: [],
          collections,
          blocks: [],
        },
        onChange: () => {},
      }),
    );
    const emptyTriggerMatch = emptyHtml.match(
      /<button[^>]*role="combobox"[^>]*aria-label="合集"[^>]*>([\s\S]*?)<\/button>/u,
    );
    expect(emptyTriggerMatch?.[1]).toBeDefined();
    expect(emptyTriggerMatch?.[1]).toContain('data-placeholder');
    expect(emptyHtml).toContain('role="switch"');
    expect(emptyHtml).toContain('data-psb="binding-expand-items"');
  });

  it('prefers server fallbackDigests match state and marks mismatched acknowledgedDigest unchecked', () => {
    const serverDigest = 'f'.repeat(64);
    const staleDigest = 'a'.repeat(64);
    const baseManifest = {
      blockId: 'gallery',
      version: '1.0.0',
      digest: 'b'.repeat(64),
      manifest: {
        id: 'gallery',
        version: '1.0.0',
        name: { 'zh-CN': '画廊' },
        styleFamilyId: 'swiss-editorial',
        pageKinds: ['home' as const],
        variants: [
          {
            id: 'default',
            name: { 'zh-CN': '默认' },
            contentRequirements: {
              photos: { minItems: 2, insufficient: 'neutral-insufficient' as const },
            },
          },
        ],
        inputs: [
          {
            name: 'photos',
            type: 'works' as const,
            required: true,
            role: 'content' as const,
            localizable: false,
          },
        ],
      },
    };
    const options = {
      pageId: 'page',
      locale: 'zh-CN',
      pages: [],
      works: [
        {
          id: 'w1',
          kind: 'single' as const,
          title: '作品一',
          badge: 'saved' as const,
          coverAssetId: 'a1',
        },
      ],
      assets: [],
      collections: [],
      blocks: [],
    };
    const mismatchedHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'design',
          instanceId: 'inst-fallback-1',
          blockId: 'gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { photos: { type: 'works', workIds: ['w1'] } },
          fallbacks: {
            photos: { mode: 'neutral-insufficient', acknowledgedDigest: staleDigest },
          },
        },
        manifest: baseManifest,
        manifests: [],
        fallbackDigests: { photos: serverDigest },
        options,
        onChange: () => {},
      }),
    );
    expect(mismatchedHtml).toContain('data-psb="fallback-confirm-photos"');
    expect(mismatchedHtml).toMatch(/aria-checked="false"[^>]*data-psb="fallback-confirm-photos"/);

    const matchedHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'design',
          instanceId: 'inst-fallback-2',
          blockId: 'gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { photos: { type: 'works', workIds: ['w1'] } },
          fallbacks: {
            photos: { mode: 'neutral-insufficient', acknowledgedDigest: serverDigest },
          },
        },
        manifest: baseManifest,
        manifests: [],
        fallbackDigests: { photos: serverDigest },
        options,
        onChange: () => {},
      }),
    );
    expect(matchedHtml).toMatch(/aria-checked="true"[^>]*data-psb="fallback-confirm-photos"/);
  });

  it('Stage U4: BlockLibrary 分批懒加载、BlockEditorView 四页签与只读锁保护、BlockInspector 13 转场全覆盖', () => {
    // 60 个板块只先渲染首批 24 个并提供加载更多
    const manyBlocks = Array.from({ length: 60 }, (_, idx) => ({
      origin: 'official' as const,
      family: {
        id: idx % 2 === 0 ? 'swiss-editorial' : 'soft-minimal',
        version: '1.0.0',
        digest: 'a'.repeat(64),
      },
      blockId: `blk-${idx}`,
      version: '1.0.0',
      digest: 'a'.repeat(64),
      manifest: {
        id: `blk-${idx}`,
        version: '1.0.0',
        name: { 'zh-CN': `板块 ${idx + 1}` },
        styleFamilyId: idx % 2 === 0 ? 'swiss-editorial' : 'soft-minimal',
        pageKinds: ['home' as const],
        variants: [{ id: 'default', name: { 'zh-CN': '默认' } }],
        inputs: [],
      },
    }));
    const libHtml = renderToStaticMarkup(
      createElement(BlockLibrary, { blocks: manyBlocks, locale: 'zh-CN', onInsert: () => {} }),
    );
    expect(libHtml).toContain('共匹配 60 套');
    expect(libHtml).toContain('data-psb="block-library-load-more"');
    expect(libHtml).toContain('加载更多（剩余 36 套）');
    expect(libHtml).toContain('板块 24');
    expect(libHtml).not.toContain('板块 25');

    // BlockEditorView 四页签 + 只读锁禁用
    const draft = {
      title: '首页',
      intro: '',
      introLocales: {},
      withdrawn: false,
      modules: [],
      layout: {
        mode: 'blocks' as const,
        blocks: [],
        chrome: { navigation: 'auto' as const, footer: 'auto' as const },
      },
    };
    const roEditorHtml = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        options: {
          pageId: 'p1',
          locale: 'zh-CN',
          pages: [],
          works: [],
          collections: [],
          assets: [],
        },
        blocks: [],
        compositions: [],
        catalogStatus: 'ready',
        readOnly: true,
        onDraftChange: () => {},
        onSave: () => {},
        onBuild: () => {},
        preview: createElement('div'),
      }),
    );
    expect(roEditorHtml).toContain('data-psb="editor-left-tabs"');
    expect(roEditorHtml).toContain('data-psb="editor-left-tab-pages"');
    expect(roEditorHtml).toContain('data-psb="editor-left-tab-outline"');
    expect(roEditorHtml).toContain('data-psb="editor-left-tab-blocks"');
    expect(roEditorHtml).toContain('data-psb="editor-left-tab-collections"');
    expect(roEditorHtml).toContain('class="device-mockup"');
    expect(roEditorHtml).toContain('data-readonly="true"');
    expect(roEditorHtml).toContain('当前只读');
    expect(roEditorHtml).toMatch(/data-psb="save-page"[^>]*disabled=""/u);
    expect(roEditorHtml).toMatch(/disabled=""[^>]*id="page-editor-title"/u);

    // BlockInspector 电影感滚动转场（focus-dissolve / prism-diamond）包含对应 filter 与 polygon
    const renderTrans = (scrollTransition: 'focus-dissolve' | 'prism-diamond') =>
      renderToStaticMarkup(
        createElement(BlockInspector, {
          initialTab: 'appearance',
          block: {
            source: 'design',
            instanceId: 'inst-trans',
            blockId: 'hero',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: {},
            surface: { scrollTransition },
          },
          manifest: {
            blockId: 'hero',
            version: '1.0.0',
            digest: 'a'.repeat(64),
            manifest: {
              id: 'hero',
              version: '1.0.0',
              name: { 'zh-CN': '开场' },
              styleFamilyId: 'swiss-editorial',
              pageKinds: ['home'],
              variants: [{ id: 'default', name: { 'zh-CN': '默认' } }],
              inputs: [],
            },
          },
          manifests: [],
          options: {
            pageId: 'p1',
            locale: 'zh-CN',
            pages: [],
            works: [],
            collections: [],
            assets: [],
            blocks: [],
          },
          onChange: () => {},
        }),
      );
    expect(renderTrans('focus-dissolve')).toContain('blur(');
    expect(renderTrans('prism-diamond')).toContain('polygon(');
  });

  afterEach(() => {
    setUiLanguage('zh-CN');
  });

  it('BlockInspector 对板块名与字段标签按 BCP-47 同源回退（en-US / ja-JP / zh-Hant）', () => {
    const renderForLocale = (
      locale: 'en' | 'ja' | 'zh-TW',
      titleMap: Readonly<Record<string, string>>,
    ) => {
      setUiLanguage(locale);
      const manifest = {
        blockId: 'hero',
        version: '1.0.0',
        digest: 'a'.repeat(64),
        manifest: {
          id: 'hero',
          version: '1.0.0',
          name: { 'en-US': 'Hero Block US', 'ja-JP': 'ヒーローJP', 'zh-Hant': '主視覺繁體' },
          styleFamilyId: 'swiss-editorial',
          pageKinds: ['home' as const],
          variants: [
            {
              id: 'default',
              name: { 'zh-CN': '默认' },
              paramsSchema: {
                type: 'object' as const,
                additionalProperties: false as const,
                properties: {
                  cols: { type: 'integer' as const, title: titleMap },
                },
              },
            },
          ],
          inputs: [],
        },
      };
      return renderToStaticMarkup(
        createElement(BlockInspector, {
          block: {
            source: 'design',
            instanceId: 'inst-bcp',
            blockId: 'hero',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: { cols: 2 },
            bindings: {},
          },
          manifest,
          manifests: [manifest],
          options: {
            pageId: 'p1',
            locale: 'zh-CN',
            pages: [],
            works: [],
            collections: [],
            assets: [],
            blocks: [],
          },
          onChange: () => {},
        }),
      );
    };

    expect(renderForLocale('en', { 'en-US': 'Grid Columns' })).toContain('Grid Columns');
    expect(renderForLocale('en', { 'en-US': 'Grid Columns' })).toContain('Hero Block US');
    expect(renderForLocale('ja', { 'ja-JP': '列数設定' })).toContain('列数設定');
    expect(renderForLocale('ja', { 'ja-JP': '列数設定' })).toContain('ヒーローJP');
    expect(renderForLocale('zh-TW', { 'zh-Hant': '欄數設定' })).toContain('欄數設定');
    expect(renderForLocale('zh-TW', { 'zh-Hant': '欄數設定' })).toContain('主視覺繁體');
  });

  it('B-04: localizes internal param group keys, enum values, and input slot names without leaking raw English tokens', () => {
    setUiLanguage('zh-CN');
    expect(friendlyGroupLabel('framing', 'zh-CN')).toBe('画幅与留白');
    expect(friendlyEnumLabel('safelight', 'zh-CN')).toBe('暗房红光');
    expect(friendlyEnumLabel('deep', 'zh-CN')).toBe('深邃');
    expect(friendlyFieldLabel('kicker', undefined, 'zh-CN')).toBe('眉题标签');
    // Preserves optical/numeric tokens unchanged
    expect(friendlyEnumLabel('35mm', 'zh-CN')).toBe('35mm');
    expect(friendlyEnumLabel('f/2.8', 'zh-CN')).toBe('f/2.8');

    const html = renderToStaticMarkup(
      createElement(ParamsFields, {
        id: 'b04-params',
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            tone: {
              type: 'enum',
              uiGroup: 'framing',
              values: ['safelight', 'deep'],
              default: 'safelight',
            },
          },
        },
        value: { tone: 'safelight' },
        onChange: () => {},
      }),
    );
    expect(html).toContain('画幅与留白');
    expect(html).toContain('暗房红光');
    expect(html).toContain('深邃');
    expect(html).not.toContain('>framing<');
    expect(html).not.toContain('>safelight<');
  });

  it('resolveEnumControlState preserves unknown/custom/empty enum values without coercing to index 0', () => {
    const customState = resolveEnumControlState(
      ['left', 'center', 'right', 'wide'],
      'custom-legacy-align',
      (raw) => raw,
    );
    expect(customState.selectValue).toBe('__custom__');
    expect(customState.selectOptions[0]).toEqual({
      value: '__custom__',
      label: 'custom-legacy-align',
      disabled: true,
    });
    expect(customState.segmentedValue).toBe('');

    const emptyValueState = resolveEnumControlState(['left', 'right'], undefined, (raw) => raw);
    expect(emptyValueState.selectValue).toBeNull();
    expect(emptyValueState.segmentedValue).toBe('');

    const emptySchemaState = resolveEnumControlState([], undefined, (raw) => raw);
    expect(emptySchemaState.selectOptions).toEqual([]);
    expect(emptySchemaState.selectValue).toBeNull();
    expect(emptySchemaState.segmentedValue).toBe('');

    // Rendered Select shows custom label instead of silently displaying option 0 ("left")
    const customSelectHtml = renderToStaticMarkup(
      createElement(ParamsFields, {
        id: 'custom-enum',
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            align: {
              type: 'enum',
              widget: 'select',
              values: ['left', 'center', 'right', 'wide'],
            },
          },
        },
        value: { align: 'custom-legacy-align' },
        onChange: () => {},
      }),
    );
    expect(customSelectHtml).toContain('custom-legacy-align');
  });

  it('syncStageSectionsInDocument updates attributes on any [data-block-instance] root and triggers style sync callbacks', () => {
    const makeEl = (instanceId: string) => {
      const attrs = new Map<string, string>([['data-block-instance', instanceId]]);
      return {
        attrs,
        getAttribute: (name: string) => attrs.get(name) ?? null,
        setAttribute: (name: string, val: string) => {
          attrs.set(name, val);
        },
        removeAttribute: (name: string) => {
          attrs.delete(name);
        },
      };
    };
    const secA = makeEl('blk-a');
    const divB = makeEl('blk-b');
    const synced: string[] = [];
    const syncers = new Map<string, () => void>([
      ['blk-a', () => synced.push(`a:${secA.attrs.get('data-psb-stage-selected') ?? 'none'}`)],
      ['blk-b', () => synced.push(`b:${divB.attrs.get('data-psb-stage-hidden') ?? 'none'}`)],
    ]);

    syncStageSectionsInDocument(
      { querySelectorAll: () => [secA, divB] },
      {
        blocks: [
          {
            source: 'design',
            instanceId: 'blk-a',
            blockId: 'hero',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: {},
            surface: { scrollTransition: 'curtain-reveal' },
          },
          {
            source: 'design',
            instanceId: 'blk-b',
            blockId: 'grid',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: {},
          },
        ],
        selectedInstanceId: 'blk-a',
        hiddenInstanceIds: new Set(['blk-b']),
        styleSyncers: syncers,
      },
    );

    expect(secA.attrs.get('data-psb-stage-selected')).toBe('true');
    expect(secA.attrs.get('data-scroll-transition')).toBe('curtain-reveal');
    expect(divB.attrs.get('data-psb-stage-hidden')).toBe('true');
    expect(synced).toEqual(['a:true', 'b:true']);
  });

  it('disables drag-reordering and media picker controls in BlockInspector and BlockList when disabled/readOnly', () => {
    const html = renderToStaticMarkup(
      createElement(BlockInspector, {
        disabled: true,
        block: {
          source: 'design',
          instanceId: 'inst-ro',
          blockId: 'gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { photos: { type: 'works', workIds: ['w1', 'w2'] } },
        },
        manifest: {
          blockId: 'gallery',
          version: '1.0.0',
          digest: 'd'.repeat(64),
          manifest: {
            id: 'gallery',
            version: '1.0.0',
            name: { 'zh-CN': '画廊' },
            styleFamilyId: 'swiss-editorial',
            pageKinds: ['home'],
            variants: [{ id: 'default', name: { 'zh-CN': '默认' } }],
            inputs: [
              {
                name: 'photos',
                type: 'works',
                required: true,
                role: 'content',
                localizable: false,
              },
            ],
          },
        },
        manifests: [],
        options: {
          pageId: 'p1',
          locale: 'zh-CN',
          pages: [],
          works: [
            { id: 'w1', kind: 'single', title: '作品1', badge: 'saved', coverAssetId: 'a1' },
            { id: 'w2', kind: 'single', title: '作品2', badge: 'saved', coverAssetId: 'a2' },
          ],
          assets: [],
          collections: [],
          blocks: [],
        },
        onChange: () => {},
      }),
    );
    expect(html).toContain('class="psb-bi-selected-item" draggable="false"');
    expect(html).toMatch(/data-psb="open-picker-photos"[^>]*disabled=""/u);

    const listHtml = renderToStaticMarkup(
      createElement(BlockList, {
        blocks: [
          {
            source: 'design',
            instanceId: 'b1',
            blockId: 'gallery',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: {},
          },
        ],
        manifests: [],
        locale: 'zh-CN',
        selectedId: 'b1',
        disabled: true,
        onSelect: () => {},
        onMove: () => {},
        onRemove: () => {},
      }),
    );
    expect(listHtml).toContain('draggable="false"');
  });

  it('disables fallback-confirm Checkbox in read-only BlockInspector and reflects detailWorkAddress in DevicePreviewCanvas bezel', () => {
    const serverDigest = 'f'.repeat(64);
    const html = renderToStaticMarkup(
      createElement(BlockInspector, {
        disabled: true,
        block: {
          source: 'design',
          instanceId: 'inst-ro-fallback',
          blockId: 'gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { photos: { type: 'works', workIds: ['w1'] } },
        },
        manifest: {
          blockId: 'gallery',
          version: '1.0.0',
          digest: 'b'.repeat(64),
          manifest: {
            id: 'gallery',
            version: '1.0.0',
            name: { 'zh-CN': '画廊' },
            styleFamilyId: 'swiss-editorial',
            pageKinds: ['home'],
            variants: [
              {
                id: 'default',
                name: { 'zh-CN': '默认' },
                contentRequirements: {
                  photos: { minItems: 2, insufficient: 'neutral-insufficient' },
                },
              },
            ],
            inputs: [
              {
                name: 'photos',
                type: 'works',
                required: true,
                role: 'content',
                localizable: false,
              },
            ],
          },
        },
        manifests: [],
        fallbackDigests: { photos: serverDigest },
        options: {
          pageId: 'p1',
          locale: 'zh-CN',
          pages: [],
          works: [{ id: 'w1', kind: 'single', title: '作品1', badge: 'saved', coverAssetId: 'a1' }],
          assets: [],
          collections: [],
          blocks: [],
        },
        onChange: () => {},
      }),
    );
    const checkboxTag = /<[^>]*data-psb="fallback-confirm-photos"[^>]*>/u.exec(html)?.[0] ?? '';
    expect(checkboxTag).toContain('aria-disabled="true"');

    const canvasHtml = renderToStaticMarkup(
      createElement(DevicePreviewCanvas, {
        device: 'desktop',
        previewMode: false,
        preview: { probe: { state: 'ready' }, buildId: 'b1', builtAt: null, stale: false },
        locales: ['zh-CN'],
        previewLocale: 'zh-CN',
        previewAddress: '',
        sourceLocale: 'zh-CN',
        pageId: 'detail-1',
        pageTitle: '详情预设',
        pageKind: 'detail-preset',
        works: [{ id: 'w1', kind: 'single', title: '作品一', badge: 'saved', coverAssetId: null }],
        workAddresses: { w1: 'works/first-work' },
        siteName: 'gallery.example',
      }),
    );
    const pillMatch = /class="dev-url-pill"><span>([^<]+)<\/span>/u.exec(canvasHtml);
    expect(pillMatch?.[1]).toBe('gallery.example/works/first-work');
  });

  it('mountPreviewTextBridge gracefully handles cross-origin contentDocument SecurityError and matches special instanceIds without selector injection', () => {
    const crossOriginFrame = {
      get contentDocument(): Document | null {
        throw new Error('Blocked a frame with origin');
      },
    } as unknown as HTMLIFrameElement;

    const cleanup = mountPreviewTextBridge(crossOriginFrame, {
      blocks: [],
      manifests: [],
      locale: 'zh-CN',
      sourceLocale: 'zh-CN',
      options: { pageId: 'p1', pages: [], works: [], assets: [] },
      labels: {
        editableHint: 'edit',
        emptySlot: 'empty {name}',
        sourcePrefix: 'src:',
        sharedWarning: 'shared',
      },
      onPick: () => undefined,
    });
    expect(() => cleanup()).not.toThrow();

    // Special characters inside instanceId must not invoke unescaped CSS attribute interpolation
    let queriedSelector = '';
    const listeners = new Map<string, Set<EventListener>>();
    const mockRoot = {
      getAttribute: (name: string) => (name === 'data-block-instance' ? 'blk"quoted\\id' : null),
      querySelectorAll: () => [],
      appendChild: () => undefined,
    };
    const mockDoc = {
      head: {},
      body: {},
      querySelector: (selector: string) => {
        queriedSelector = selector;
        throw new Error(`unexpected querySelector: ${selector}`);
      },
      querySelectorAll: (selector: string) =>
        selector === '[data-block-instance]' ? [mockRoot] : [],
      createElement: () => ({
        type: '',
        className: '',
        dataset: {} as Record<string, string>,
        textContent: '',
        setAttribute: () => undefined,
        appendChild: () => undefined,
        style: {
          getPropertyValue: () => '',
          getPropertyPriority: () => '',
          setProperty: () => undefined,
          removeProperty: () => undefined,
        },
      }),
      addEventListener: (ev: string, fn: EventListener) => {
        const set = listeners.get(ev) ?? new Set<EventListener>();
        set.add(fn);
        listeners.set(ev, set);
      },
      removeEventListener: (ev: string, fn: EventListener) => {
        listeners.get(ev)?.delete(fn);
      },
    };
    const safeFrame = { contentDocument: mockDoc } as unknown as HTMLIFrameElement;
    const dispose = mountPreviewTextBridge(safeFrame, {
      blocks: [
        {
          source: 'design',
          instanceId: 'blk"quoted\\id',
          blockId: 'hero',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: {},
        },
      ],
      manifests: [
        {
          blockId: 'hero',
          version: '1.0.0',
          digest: 'a'.repeat(64),
          manifest: {
            id: 'hero',
            version: '1.0.0',
            name: { 'zh-CN': '开场' },
            styleFamilyId: 'swiss-editorial',
            pageKinds: ['home'],
            variants: [{ id: 'default', name: { 'zh-CN': '默认' } }],
            inputs: [
              {
                name: 'headline',
                type: 'text',
                required: false,
                role: 'content',
                localizable: true,
              },
            ],
          },
        },
      ],
      locale: 'zh-CN',
      sourceLocale: 'zh-CN',
      options: { pageId: 'p1', pages: [], works: [], assets: [] },
      labels: {
        editableHint: 'edit',
        emptySlot: 'empty {name}',
        sourcePrefix: 'src:',
        sharedWarning: 'shared',
      },
      onPick: () => undefined,
    });
    expect(queriedSelector).toBe('');
    expect(listeners.get('click')?.size).toBe(1);
    expect(listeners.get('keydown')?.size).toBe(1);
    dispose();
    expect(listeners.get('click')?.size).toBe(0);
    expect(listeners.get('keydown')?.size).toBe(0);
  });
});
