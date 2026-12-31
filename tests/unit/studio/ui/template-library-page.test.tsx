import { afterEach, describe, expect, it, vi } from 'vitest';

import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';

import { CreatePageFromTemplateModal } from '../../../../apps/studio/src/ui/features/template-library/CreatePageFromTemplateModal.js';
import { DevicePreviewModal } from '../../../../apps/studio/src/ui/features/template-library/DevicePreviewModal.js';
import { StyleSwapDialog } from '../../../../apps/studio/src/ui/features/template-library/StyleSwapDialog.js';
import { TargetPagePickerModal } from '../../../../apps/studio/src/ui/features/template-library/TargetPagePickerModal.js';
import {
  TemplateLibraryPage,
  type TemplateLibraryInitialData,
} from '../../../../apps/studio/src/ui/features/template-library/TemplateLibraryPage.js';
import { TEMPLATE_LIBRARY_TABLES } from '../../../../apps/studio/src/ui/features/template-library/template-library-messages.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';
import type {
  BlockManifestView,
  CompositionView,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import type {
  PageSummaryView,
  ProjectView,
  SiteTemplateSummaryView,
} from '../../../../apps/studio/src/ui/data/types.js';

const SAMPLE_BLOCK: BlockManifestView = {
  origin: 'official',
  family: { id: 'swiss-editorial', version: '1.0.0', digest: 'd1' },
  blockId: 'hero-veil',
  version: '1.0.0',
  digest: 'bd-hero',
  thumbSizes: {
    default: { dark: { width: 640, height: 360 }, light: { width: 640, height: 360 } },
    tall: { dark: { width: 640, height: 1100 }, light: { width: 640, height: 1100 } },
  },
  manifest: {
    id: 'hero-veil',
    version: '1.0.0',
    styleFamilyId: 'swiss-editorial',
    pageKinds: ['home', 'gallery'],
    name: { 'zh-CN': '薄雾开场大屏', en: 'Veil Hero' },
    category: 'hero',
    inputs: [],
    variants: [
      { id: 'default', name: { 'zh-CN': '标准', en: 'Standard' } },
      { id: 'tall', name: { 'zh-CN': '竖屏长幕', en: 'Tall' } },
    ],
  },
};

const CUSTOM_BLOCK: BlockManifestView = {
  origin: 'project',
  blockId: 'my-custom-strip',
  version: '1.0.0',
  digest: 'bd-custom',
  manifest: {
    id: 'my-custom-strip',
    version: '1.0.0',
    styleFamilyId: 'project',
    pageKinds: ['custom'],
    name: { 'zh-CN': '自定义胶片条', en: 'Custom Film Strip' },
    category: 'gallery',
    inputs: [],
    variants: [{ id: 'default', name: { 'zh-CN': '默认', en: 'Default' } }],
  },
};

const SAMPLE_COMPOSITION: CompositionView = {
  family: { id: 'swiss-editorial', version: '1.0.0', digest: 'd1' },
  compositionId: '01JH8SE0000000000000000A03',
  version: '1.0.0',
  digest: 'c1',
  recipe: {
    schemaVersion: 1,
    id: '01JH8SE0000000000000000A03',
    version: '1.0.0',
    styleFamilyId: 'swiss-editorial',
    preview: '',
    pageKinds: ['home'],
    name: { 'zh-CN': '杂志首页版式', en: 'Magazine Home' },
    chrome: { navigation: 'auto', footer: 'auto' },
    entries: [
      {
        key: '0',
        blockId: 'hero-veil',
        blockVersion: '1.0.0',
        variantId: 'default',
        params: {},
        bindingSlots: {},
      },
    ],
  },
};

const SAMPLE_STARTER: SiteTemplateSummaryView = {
  id: 'editorial-minimal',
  category: 'editorial',
  name: { 'zh-CN': '极简画廊整站', en: 'Minimal Gallery' },
  description: {
    'zh-CN': '适合建筑与纪实摄影师',
    en: 'For architectural & documentary portfolios',
  },
  styleFamilyId: 'swiss-editorial',
  defaultTheme: {
    palette: 'paper',
    fontPair: 'sans-modern',
    radiusTier: 'sharp',
    buttonKit: 'minimal-rail',
    scalePreset: 'standard',
  },
  pageCount: 4,
  pages: [{ kind: 'home', title: '首页', blockIds: ['hero-veil'] }],
};

const SAMPLE_PROJECT: ProjectView = {
  schemaVersion: 2,
  site: {
    name: 'Test Studio',
    author: 'Tester',
    sourceLocale: 'zh-CN',
    locales: ['zh-CN'],
    styleFamily: { id: 'swiss-editorial', version: '1.0.0', digest: 'd1' },
    favicon: null,
    footer: { 'zh-CN': '© 2026' },
    basePath: '/',
    theme: {
      palette: 'darkroom',
      fontPair: 'sans-modern',
      radiusTier: 'sharp',
      buttonKit: 'minimal-rail',
      scalePreset: 'standard',
    },
  },
  settings: { params: { enabled: true } },
  navigation: [{ pageId: 'home-1', label: { 'zh-CN': '首页' }, order: 1 }],
  addresses: { 'zh-CN': { 'home-1': 'index', 'about-1': 'about' } },
};

const SAMPLE_PAGES: readonly PageSummaryView[] = [
  {
    id: 'home-1',
    kind: 'home',
    title: '首页',
    intro: {},
    parentId: null,
    order: 1,
    inNavigation: true,
    withdrawn: false,
  },
  {
    id: 'about-1',
    kind: 'about',
    title: '关于',
    intro: {},
    parentId: null,
    order: 2,
    inNavigation: false,
    withdrawn: false,
  },
];

const INITIAL_DATA: TemplateLibraryInitialData = {
  blocks: {
    families: [
      { id: 'swiss-editorial', version: '1.0.0', digest: 'd1', blocks: [SAMPLE_BLOCK] },
      { id: 'soft-minimal', version: '1.0.0', digest: 'd2', blocks: [] },
    ],
    projectBlocks: [CUSTOM_BLOCK],
  },
  compositions: {
    families: [
      { id: 'swiss-editorial', version: '1.0.0', digest: 'd1', compositions: [SAMPLE_COMPOSITION] },
    ],
  },
  siteTemplates: { templates: [SAMPLE_STARTER] },
  snapshot: {
    available: true,
    snapshotId: 'snap-1',
    createdAt: '2026-12-17T00:00:00Z',
    mode: 'remap-blocks',
    fromFamilyId: 'swiss-editorial',
    toFamilyId: 'soft-minimal',
    starterTemplateId: null,
  },
};

describe('TemplateLibraryPage SSR rendering', () => {
  it('renders restore banner, 4 tabs, expanded facet panel, and blocks masonry', () => {
    const html = renderToStaticMarkup(
      createElement(TemplateLibraryPage, {
        client: createClientFixture(),
        project: SAMPLE_PROJECT,
        works: [],
        pages: SAMPLE_PAGES,
        assets: [],
        collections: [],
        readOnly: false,
        activeTab: 'blocks',
        onTabChange: vi.fn(),
        onRefreshState: vi.fn(),
        onOpenPage: vi.fn(),
        initialData: INITIAL_DATA,
      }),
    );

    expect(html).toContain('data-psb="tpl-lib-page"');
    expect(html).toContain('data-psb="tpl-restore-banner"');
    expect(html).toContain('data-psb="tpl-restore-btn"');
    expect(html).toContain('data-psb="tpl-lib-tab-sites"');
    expect(html).toContain('data-psb="tpl-lib-tab-pages"');
    expect(html).toContain('data-psb="tpl-lib-tab-blocks"');
    expect(html).toContain('data-psb="tpl-lib-tab-custom"');
    expect(html).toContain('data-psb="tpl-facet-panel"');
    expect(html).toContain('data-psb="tpl-fine-row"');
    expect(html).toContain('data-psb="tpl-trait-row"');
    expect(html).toContain('data-psb="tpl-blocks-masonry"');
    expect(html).toMatch(/data-psb="tpl-tone-toggle"[\s\S]*?data-icon="sun"/u);
    expect(html).toContain('薄雾开场大屏');
    expect(html).toContain('添加到页面');
    expect(html).not.toContain('展厅');
    expect(html).not.toContain('纯净预览');

    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      expect(TEMPLATE_LIBRARY_TABLES[locale].blocksTab.expandRow.length).toBeGreaterThan(0);
      expect(TEMPLATE_LIBRARY_TABLES[locale].blocksTab.collapseRow.length).toBeGreaterThan(0);
    }
  });

  it('renders sites, pages, and custom tabs cleanly and guards readOnly mode', () => {
    const sitesHtml = renderToStaticMarkup(
      createElement(TemplateLibraryPage, {
        client: createClientFixture(),
        project: SAMPLE_PROJECT,
        works: [],
        pages: SAMPLE_PAGES,
        assets: [],
        collections: [],
        readOnly: true,
        activeTab: 'sites',
        onTabChange: vi.fn(),
        onRefreshState: vi.fn(),
        onOpenPage: vi.fn(),
        initialData: INITIAL_DATA,
      }),
    );
    expect(sitesHtml).toContain('data-psb="tpl-readonly-notice"');
    expect(sitesHtml).toContain('data-psb="tpl-starters-grid"');
    expect(sitesHtml).toContain('极简画廊整站');
    expect(sitesHtml).toMatch(/disabled[^>]*data-psb="tpl-starter-apply-editorial-minimal"/u);

    const pagesHtml = renderToStaticMarkup(
      createElement(TemplateLibraryPage, {
        client: createClientFixture(),
        project: SAMPLE_PROJECT,
        works: [],
        pages: SAMPLE_PAGES,
        assets: [],
        collections: [],
        readOnly: false,
        activeTab: 'pages',
        onTabChange: vi.fn(),
        onRefreshState: vi.fn(),
        onOpenPage: vi.fn(),
        initialData: INITIAL_DATA,
      }),
    );
    expect(pagesHtml).toContain('data-psb="tpl-compositions-masonry"');
    expect(pagesHtml).toContain('杂志首页版式');
    expect(pagesHtml).toContain('替换已有页面');
    expect(pagesHtml).toContain('新建页面');

    const customHtml = renderToStaticMarkup(
      createElement(TemplateLibraryPage, {
        client: createClientFixture(),
        project: SAMPLE_PROJECT,
        works: [],
        pages: SAMPLE_PAGES,
        assets: [],
        collections: [],
        readOnly: false,
        activeTab: 'custom',
        onTabChange: vi.fn(),
        onRefreshState: vi.fn(),
        onOpenPage: vi.fn(),
        initialData: INITIAL_DATA,
      }),
    );
    expect(customHtml).toContain('data-psb="tpl-custom-panel"');
    expect(customHtml).toContain('自定义胶片条');
  });

  afterEach(() => {
    setUiLanguage('zh-CN');
  });

  it('renders hidden scroll sentinel and load-more wrap for multi-batch block catalogs (A-08)', () => {
    const manyBlocks: BlockManifestView[] = Array.from({ length: 30 }, (_, idx) => ({
      ...SAMPLE_BLOCK,
      blockId: `hero-veil-${idx + 1}`,
      digest: `bd-hero-${idx + 1}`,
      manifest: {
        ...SAMPLE_BLOCK.manifest,
        id: `hero-veil-${idx + 1}`,
        name: { 'zh-CN': `板块 ${idx + 1}`, en: `Block ${idx + 1}` },
      },
    }));
    const html = renderToStaticMarkup(
      createElement(TemplateLibraryPage, {
        client: createClientFixture(),
        project: SAMPLE_PROJECT,
        works: [],
        pages: SAMPLE_PAGES,
        assets: [],
        collections: [],
        readOnly: false,
        activeTab: 'blocks',
        onTabChange: vi.fn(),
        onRefreshState: vi.fn(),
        onOpenPage: vi.fn(),
        initialData: {
          ...INITIAL_DATA,
          blocks: {
            families: [
              { id: 'swiss-editorial', version: '1.0.0', digest: 'd1', blocks: manyBlocks },
            ],
          },
        },
      }),
    );
    expect(html).toContain('class="tl-load-sentinel"');
    expect(html).toContain('class="tl-load-more-wrap"');
    expect(html).toContain('(24/30)');
    expect(html).not.toContain('data-psb="tpl-block-card-hero-veil-25"');
  });

  it('shows subtle static-thumbnail notice in EN and JA while keeping ZH clean (B-10)', () => {
    setUiLanguage('zh-CN');
    const zhHtml = renderToStaticMarkup(
      createElement(TemplateLibraryPage, {
        client: createClientFixture(),
        project: SAMPLE_PROJECT,
        works: [],
        pages: SAMPLE_PAGES,
        assets: [],
        collections: [],
        readOnly: false,
        activeTab: 'blocks',
        onTabChange: vi.fn(),
        onRefreshState: vi.fn(),
        onOpenPage: vi.fn(),
        initialData: INITIAL_DATA,
      }),
    );
    expect(zhHtml).not.toContain('data-psb="tpl-thumb-locale-note"');
    expect(zhHtml).not.toContain('data-thumb-source="prebaked-static"');

    for (const locale of ['en', 'ja'] as const) {
      setUiLanguage(locale);
      const html = renderToStaticMarkup(
        createElement(TemplateLibraryPage, {
          client: createClientFixture(),
          project: SAMPLE_PROJECT,
          works: [],
          pages: SAMPLE_PAGES,
          assets: [],
          collections: [],
          readOnly: false,
          activeTab: 'blocks',
          onTabChange: vi.fn(),
          onRefreshState: vi.fn(),
          onOpenPage: vi.fn(),
          initialData: INITIAL_DATA,
        }),
      );
      expect(html).toContain('data-psb="tpl-thumb-locale-note"');
      expect(html).toContain(TEMPLATE_LIBRARY_TABLES[locale].staticThumbNotice);
      expect(html).toContain('data-thumb-source="prebaked-static"');
    }
  });
});

describe('Standalone F2 Modals SSR rendering', () => {
  const copy = TEMPLATE_LIBRARY_TABLES['zh-CN'];

  it('DevicePreviewModal renders icon-only device/tone buttons, source pills, variant select, and top-right close button', () => {
    const html = renderToStaticMarkup(
      createElement(DevicePreviewModal, {
        open: true,
        target: {
          kind: 'block',
          block: SAMPLE_BLOCK,
          initialVariantId: 'default',
          itemKey: 'block:swiss-editorial:hero-veil',
          title: '薄雾开场大屏',
          subtitle: '瑞士杂志风',
        },
        tone: 'dark',
        locale: 'zh-CN',
        copy,
        onClose: vi.fn(),
        primaryActions: [
          {
            id: 'add',
            label: '添加到页面',
            primary: true,
            dataPsb: 'preview-action-add-block',
            onClick: vi.fn(),
          },
        ],
      }),
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('data-psb="preview-modal-close"');
    expect(html).toContain('data-psb="preview-device-desktop"');
    expect(html).toContain('data-psb="preview-device-tablet"');
    expect(html).toContain('data-psb="preview-device-mobile"');
    expect(html).toContain('data-psb="preview-tone-dark"');
    expect(html).toContain('data-psb="preview-tone-light"');
    expect(html).toContain('data-psb="preview-source-sample"');
    expect(html).toContain('data-psb="preview-source-site"');
    expect(html).toContain('data-psb="preview-variant-select"');
    expect(html).toContain('/api/blocks/preview/swiss-editorial/hero-veil/1.0.0');
  });

  it('TargetPagePickerModal renders active pages with role badges and new-page trigger', () => {
    const universalBlock: BlockManifestView = {
      ...SAMPLE_BLOCK,
      manifest: { ...SAMPLE_BLOCK.manifest, pageKinds: ['home', 'gallery', 'about'] },
    };
    const html = renderToStaticMarkup(
      createElement(TargetPagePickerModal, {
        open: true,
        mode: 'add-block',
        targetName: '薄雾开场大屏',
        targetBlock: universalBlock,
        allBlocks: [universalBlock],
        pages: SAMPLE_PAGES,
        sourceLocale: 'zh-CN',
        client: createClientFixture(),
        copy,
        onClose: vi.fn(),
        onApplied: vi.fn(),
        onRequestCreatePage: vi.fn(),
        onOpenPage: vi.fn(),
      }),
    );

    expect(html).toContain('data-psb="target-page-picker"');
    expect(html).toContain('data-psb="picker-page-home-1"');
    expect(html).toContain('data-psb="picker-page-about-1"');
    expect(html).toContain('首页');
    expect(html).toContain('独立页');
    expect(html).toContain('data-psb="picker-create-page-btn"');
  });

  it('CreatePageFromTemplateModal renders title, slug, kind, and nav vs standalone placement', () => {
    const creatableComposition: CompositionView = {
      ...SAMPLE_COMPOSITION,
      recipe: { ...SAMPLE_COMPOSITION.recipe, pageKinds: ['home', 'gallery'] },
    };
    const html = renderToStaticMarkup(
      createElement(CreatePageFromTemplateModal, {
        open: true,
        targetName: '杂志首页版式',
        targetComposition: creatableComposition,
        allBlocks: [SAMPLE_BLOCK],
        pages: SAMPLE_PAGES,
        addresses: SAMPLE_PROJECT.addresses,
        sourceLocale: 'zh-CN',
        client: createClientFixture(),
        copy,
        onClose: vi.fn(),
        onCreated: vi.fn(),
      }),
    );

    expect(html).toContain('data-psb="create-page-from-template"');
    expect(html).toContain('data-psb="create-page-title-input"');
    expect(html).toContain('data-psb="create-page-slug-input"');
    expect(html).toContain('data-psb="create-page-kind-select"');
    expect(html).toContain('data-psb="create-page-placement-nav"');
    expect(html).toContain('data-psb="create-page-placement-standalone"');
    expect(html).toContain('显示在网站顶部菜单');
    expect(html).toContain('不加入顶部菜单（独立页）');
  });

  it('StyleSwapDialog renders 3 tiers cleanly', () => {
    const html = renderToStaticMarkup(
      createElement(StyleSwapDialog, {
        open: true,
        initialTier: 'remap-blocks',
        currentFamilyId: 'swiss-editorial',
        currentTheme: SAMPLE_PROJECT.site.theme,
        availableFamilies: ['swiss-editorial', 'soft-minimal'],
        starters: [SAMPLE_STARTER],
        uiLang: 'zh-CN',
        client: createClientFixture(),
        copy,
        onClose: vi.fn(),
        onSwapped: vi.fn(),
      }),
    );

    expect(html).toContain('data-psb="style-swap-dialog"');
    expect(html).toContain('data-psb="swap-tier-1"');
    expect(html).toContain('data-psb="swap-tier-2"');
    expect(html).toContain('data-psb="swap-tier-3"');
    expect(html).toContain('data-psb="swap-family-swiss-editorial"');
    expect(html).toContain('data-psb="swap-family-soft-minimal"');

    // Tier 3 with empty starters disables confirm; when starters load without initialStarterId,
    // first starter is auto-selected and confirm button becomes enabled.
    const emptyStarterHtml = renderToStaticMarkup(
      createElement(StyleSwapDialog, {
        open: true,
        initialTier: 'rebuild-starter',
        currentFamilyId: 'swiss-editorial',
        currentTheme: SAMPLE_PROJECT.site.theme,
        availableFamilies: ['swiss-editorial', 'soft-minimal'],
        starters: [],
        uiLang: 'zh-CN',
        client: createClientFixture(),
        copy,
        onClose: vi.fn(),
        onSwapped: vi.fn(),
      }),
    );
    expect(emptyStarterHtml).toMatch(/data-psb="swap-confirm-btn"[^>]*disabled=""/u);

    const loadedStarterHtml = renderToStaticMarkup(
      createElement(StyleSwapDialog, {
        open: true,
        initialTier: 'rebuild-starter',
        currentFamilyId: 'swiss-editorial',
        currentTheme: SAMPLE_PROJECT.site.theme,
        availableFamilies: ['swiss-editorial', 'soft-minimal'],
        starters: [SAMPLE_STARTER],
        uiLang: 'zh-CN',
        client: createClientFixture(),
        copy,
        onClose: vi.fn(),
        onSwapped: vi.fn(),
      }),
    );
    expect(loadedStarterHtml).toContain('checked=""');
    expect(loadedStarterHtml).not.toMatch(/data-psb="swap-confirm-btn"[^>]*disabled=""/u);

    const readOnlyRemapHtml = renderToStaticMarkup(
      createElement(StyleSwapDialog, {
        open: true,
        initialTier: 'remap-blocks',
        currentFamilyId: 'swiss-editorial',
        currentTheme: SAMPLE_PROJECT.site.theme,
        availableFamilies: ['swiss-editorial', 'soft-minimal'],
        starters: [SAMPLE_STARTER],
        uiLang: 'zh-CN',
        client: createClientFixture(),
        copy,
        readOnly: true,
        onClose: vi.fn(),
        onSwapped: vi.fn(),
      }),
    );
    const familyRadios =
      readOnlyRemapHtml.match(/<input[^>]*name="tl-target-family"[^>]*>/gu) ?? [];
    expect(familyRadios).toHaveLength(2);
    expect(familyRadios.every((tag) => tag.includes('disabled=""'))).toBe(true);
    const toneButtons = readOnlyRemapHtml.match(/<button[^>]*class="tl-facet-pill[^>]*>/gu) ?? [];
    expect(toneButtons).toHaveLength(3);
    expect(toneButtons.every((tag) => tag.includes('disabled=""'))).toBe(true);
  });
});
