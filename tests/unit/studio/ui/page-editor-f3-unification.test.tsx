import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  enMessages,
  jaMessages,
  LOCALES,
  setUiLanguage,
  zhCNMessages,
  zhTWMessages,
} from '../../../../apps/studio/src/ui/app/messages.js';
import { templateLibraryHash } from '../../../../apps/studio/src/ui/app/router.js';
import { BlockEditorView } from '../../../../apps/studio/src/ui/features/page-editor/BlockEditorView.js';
import { EDITOR_COPY } from '../../../../apps/studio/src/ui/features/page-editor/block-editor-copy.js';
import { BlockLibrary } from '../../../../apps/studio/src/ui/features/page-editor/BlockLibrary.js';
import { CompositionPicker } from '../../../../apps/studio/src/ui/features/page-editor/CompositionPicker.js';
import { BLOCK_EDITOR_TABLES } from '../../../../apps/studio/src/ui/features/page-editor/block-editor-messages.js';
import type {
  BlockManifestView,
  CompositionView,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import { TEMPLATE_LIBRARY_TABLES } from '../../../../apps/studio/src/ui/features/template-library/template-library-messages.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';

const CJK_OR_KANA = /[\u4e00-\u9fff\u3040-\u30ff]/u;
const FORBIDDEN_JARGON = ['展厅', '纯净预览', '展开大展厅', '套用到当前页'] as const;

function makeBlock(opts: {
  readonly blockId: string;
  readonly name: string;
  readonly width?: number;
  readonly height?: number;
}): BlockManifestView {
  return {
    origin: 'official',
    family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
    blockId: opts.blockId,
    version: '1.0.0',
    digest: 'b'.repeat(64),
    ...(opts.width !== undefined && opts.height !== undefined
      ? {
          thumbSizes: {
            default: {
              dark: { width: opts.width, height: opts.height },
              light: { width: opts.width, height: opts.height },
            },
          },
        }
      : {}),
    manifest: {
      id: opts.blockId,
      version: '1.0.0',
      styleFamilyId: 'swiss-editorial',
      pageKinds: ['home', 'gallery', 'custom'],
      category: 'hero',
      name: { 'zh-CN': opts.name, en: opts.blockId },
      inputs: [],
      variants: [{ id: 'default', name: { 'zh-CN': '默认', en: 'Default' } }],
    },
  };
}

const SAMPLE_COMP: CompositionView = {
  family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
  compositionId: 'comp-home-01',
  version: '1.0.0',
  digest: 'c'.repeat(64),
  recipe: {
    schemaVersion: 1,
    id: 'comp-home-01',
    version: '1.0.0',
    styleFamilyId: 'swiss-editorial',
    preview: '',
    pageKinds: ['home'],
    name: { 'zh-CN': '杂志首页版式', en: 'Editorial Home' },
    chrome: { navigation: 'auto', footer: 'auto' },
    entries: [
      {
        key: 'slot-1',
        blockId: 'se-hero-wide',
        blockVersion: '1.0.0',
        variantId: 'default',
        params: {},
        bindingSlots: {},
      },
    ],
  },
};

function makeDraft() {
  return {
    title: '首页',
    intro: '',
    introLocales: { 'zh-CN': '' },
    withdrawn: false,
    modules: [],
    layout: {
      mode: 'blocks' as const,
      pageHeading: 'auto' as const,
      chrome: { navigation: 'auto' as const, footer: 'auto' as const },
      blocks: [],
    },
  };
}

afterEach(() => {
  setUiLanguage('zh-CN');
});

describe('Stage F3 page editor unification', () => {
  it('renders bridge link, favorites toggle, stage insert CTA, natural aspect-ratio thumbs, composition preview & theme shortcut SVG', () => {
    const blocks = [
      makeBlock({ blockId: 'se-hero-wide', name: '宽屏序幕', width: 640, height: 360 }),
      makeBlock({ blockId: 'se-tall-card', name: '长竖图画廊', width: 640, height: 1100 }),
      makeBlock({ blockId: 'se-thin-banner', name: '窄横幅', width: 640, height: 100 }),
    ];
    const draft = makeDraft();
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        client: createClientFixture(),
        options: {
          pageId: 'P_HOME',
          locale: 'zh-CN',
          pages: [
            {
              id: 'P_HOME',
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
        blocks,
        compositions: [SAMPLE_COMP],
        catalogStatus: 'ready',
        siteTheme: { palette: 'darkroom' },
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );

    expect(html).toContain('data-psb="editor-open-template-library"');
    expect(html).toContain('全部模板');
    expect(html).toContain('data-psb="editor-blocks-favorites-toggle"');
    expect(html).toContain('已收藏');
    expect(html).toContain('data-psb="editor-stage-insert-block"');
    expect(html).toMatch(
      /data-psb="editor-stage-insert-block"[^>]*><svg[^>]*>[\s\S]*?<\/svg><span>插入板块<\/span><\/button>/u,
    );
    expect(html).not.toContain('+ 插入板块');
    expect(html).toContain('data-psb="editor-block-fav-se-hero-wide"');
    expect(html).toContain('data-psb="composition-preview-comp-home-01"');

    // Clamped natural aspect ratios: 640/360 (0.5625), 640/736 (clamped 1.15), 640/218 (clamped 0.34)
    expect(html).toContain('aspect-ratio:640 / 360');
    expect(html).toContain('aspect-ratio:640 / 736');
    expect(html).toContain('aspect-ratio:640 / 218');

    // Topbar theme shortcut keeps text + includes SVG icon
    expect(html).toMatch(
      /data-psb="editor-theme-shortcut"[^>]*><svg[^>]*>[\s\S]*?<\/svg><span>全站外观<\/span><\/button>/u,
    );

    // Stage CTA hidden in readOnly mode
    const roHtml = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        client: createClientFixture(),
        options: {
          pageId: 'P_HOME',
          locale: 'zh-CN',
          pages: [],
          works: [],
          collections: [],
          assets: [],
        },
        blocks,
        compositions: [],
        catalogStatus: 'ready',
        readOnly: true,
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );
    expect(roHtml).not.toContain('data-psb="editor-stage-insert-block"');
  });

  it('CompositionPicker renders optional preview trigger while preserving install & replace buttons', () => {
    const withPreview = renderToStaticMarkup(
      createElement(CompositionPicker, {
        compositions: [SAMPLE_COMP],
        locale: 'zh-CN',
        blockCount: 2,
        onInstall: vi.fn(),
        onPreview: vi.fn(),
      }),
    );
    expect(withPreview).toContain('data-psb="composition-preview-comp-home-01"');
    expect(withPreview).toContain('添加组合');
    expect(withPreview).toContain('替换整页组合');

    const withoutPreview = renderToStaticMarkup(
      createElement(CompositionPicker, {
        compositions: [SAMPLE_COMP],
        locale: 'zh-CN',
        blockCount: 0,
        onInstall: vi.fn(),
      }),
    );
    expect(withoutPreview).not.toContain('composition-preview-');
    expect(withoutPreview).toContain('添加组合');
  });

  it('BlockLibrary keeps accessible labels and uses DevicePreviewModal cleanly in SSR', () => {
    const blocks = [
      makeBlock({ blockId: 'se-hero-wide', name: '宽屏序幕', width: 640, height: 360 }),
    ];
    const html = renderToStaticMarkup(
      createElement(BlockLibrary, {
        blocks,
        locale: 'zh-CN',
        tone: 'dark',
        onInsert: vi.fn(),
      }),
    );
    expect(html).toContain('共匹配 1 套');
    expect(html).toContain('aria-label="宽屏序幕"');
    expect(html).not.toContain('block-preview-modal');
  });

  it('templateLibraryHash("blocks") returns #/templates?tab=blocks while parameterless returns #/templates', () => {
    expect(templateLibraryHash()).toBe('#/templates');
    expect(templateLibraryHash('blocks')).toBe('#/templates?tab=blocks');
  });

  it('enforces 4-locale key parity on EDITOR_COPY, zero CJK in en, and zero forbidden jargon', () => {
    const baseKeys = Object.keys(EDITOR_COPY['zh-CN']).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(EDITOR_COPY[locale]).sort()).toEqual(baseKeys);
      expect(
        EDITOR_COPY[locale].collectionBoundNote,
        `EDITOR_COPY.${locale}.collectionBoundNote 缺少 {name} 或 {slot}`,
      ).toContain('{name}');
      expect(
        EDITOR_COPY[locale].collectionBoundNote,
        `EDITOR_COPY.${locale}.collectionBoundNote 缺少 {slot}`,
      ).toContain('{slot}');
    }
    for (const [key, val] of Object.entries(EDITOR_COPY.en)) {
      expect(val, `EDITOR_COPY.en.${key} leaked CJK`).not.toMatch(CJK_OR_KANA);
    }

    // Check copy tables across all locales
    const allCopyPayloads = [
      JSON.stringify(EDITOR_COPY),
      JSON.stringify(TEMPLATE_LIBRARY_TABLES),
      JSON.stringify(BLOCK_EDITOR_TABLES),
      JSON.stringify({ zhCNMessages, zhTWMessages, enMessages, jaMessages }),
    ];
    for (const payload of allCopyPayloads) {
      for (const bad of FORBIDDEN_JARGON) {
        expect(payload).not.toContain(bad);
      }
    }

    // Check component source files directly for forbidden legacy jargon
    const rootDir = path.resolve(import.meta.dirname, '../../../../');
    const sourceFiles = [
      'apps/studio/src/ui/features/page-editor/BlockEditorView.tsx',
      'apps/studio/src/ui/features/page-editor/block-editor-copy.ts',
      'apps/studio/src/ui/features/page-editor/BlockLibrary.tsx',
      'apps/studio/src/ui/features/page-editor/CompositionPicker.tsx',
      'apps/studio/src/ui/features/template-library/template-library-messages.ts',
    ];
    for (const rel of sourceFiles) {
      const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      for (const bad of FORBIDDEN_JARGON) {
        expect(content, `${rel} contains forbidden term ${bad}`).not.toContain(bad);
      }
    }
  });
});
