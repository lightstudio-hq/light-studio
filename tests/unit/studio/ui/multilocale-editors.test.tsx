import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import { SiteLocalesEditor } from '../../../../apps/studio/src/ui/components/SiteLocalesEditor.js';
import { StudioClientContext } from '../../../../apps/studio/src/ui/data/context.js';
import { BlockInspector } from '../../../../apps/studio/src/ui/features/page-editor/BlockInspector.js';
import {
  buildPatch,
  draftFromFrontmatter,
  isDirty,
  setSeriesSceneNoteLocalized,
  setSeriesTitleLocalized,
} from '../../../../apps/studio/src/ui/features/series-editor/series-editor-model.js';
import { SeriesEditorView } from '../../../../apps/studio/src/ui/features/series-editor/SeriesEditorView.js';
import { WorkEditorView } from '../../../../apps/studio/src/ui/features/work-editor/WorkEditorView.js';
import { CollectionsView } from '../../../../apps/studio/src/ui/features/collections/CollectionsView.js';
import { treeRows } from '../../../../apps/studio/src/ui/features/collections/collections-model.js';
import { SettingsPage } from '../../../../apps/studio/src/ui/routes/SettingsPage.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';
import { withImageStore } from './image-store-fixture.js';

const ROOT = process.cwd();

afterEach(() => {
  setUiLanguage('zh-CN');
});

describe('R2-B 多语言编辑器组件与未保存守卫', () => {
  it('SiteLocalesEditor 四语覆盖、零括号，展示默认语言徽标并禁用移除默认语言', () => {
    for (const lang of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      setUiLanguage(lang);
      const html = renderToStaticMarkup(
        createElement(SiteLocalesEditor, {
          locales: ['zh-CN', 'en'],
          sourceLocale: 'zh-CN',
          onChange: () => undefined,
        }),
      );
      expect(html).toContain('data-psb="site-locales-editor"');
      expect(html).toContain('data-psb="site-locale-source-zh-CN"');
      expect(html).toContain('data-psb="site-locale-set-source-en"');
      expect(html).toContain('data-psb="site-locale-add-select"');
      expect(html).toContain('data-psb="site-locale-add-btn"');
      expect(html).toMatch(/data-psb="site-locale-remove-zh-CN"[^>]*disabled/);
      expect(html).not.toMatch(/data-psb="site-locale-remove-en"[^>]*disabled/);
      expect(html.replace(/<[^>]*>/gu, '')).not.toMatch(/[()（）]/u);
    }
  });

  it('SettingsPage（v2）挂载 SiteLocalesEditor 与统一多语言页脚编辑器', () => {
    setUiLanguage('zh-CN');
    const html = renderToStaticMarkup(
      createElement(
        StudioClientContext.Provider,
        { value: createClientFixture() },
        createElement(SettingsPage, {
          site: {
            name: '测试影展',
            author: '林',
            sourceLocale: 'zh-CN',
            locales: ['zh-CN', 'en'],
            styleFamily: { id: 'folio-paper', version: '1.0.0', digest: 'a'.repeat(64) },
            favicon: null,
            footer: { 'zh-CN': '© 林' },
            basePath: '',
          },
          schemaVersion: 2,
          onSave: () =>
            Promise.resolve({
              ok: true as const,
              value: { savedAt: '2026-12-19T00:00:00.000Z', revision: 1 },
            }),
        }),
      ),
    );
    expect(html).toContain('data-psb="site-locales-editor"');
    expect(html).toContain('psb-footer-editor');
    expect(html).toContain('1/2');
  });

  it('BlockInspector 在次要语言下显示翻译进度与源语言占位回退', () => {
    const manifest = {
      blockId: 'folio-hero',
      version: '1.0.0',
      digest: 'a'.repeat(64),
      origin: 'official' as const,
      manifest: {
        id: 'folio-hero',
        version: '1.0.0',
        styleFamilyId: 'folio-paper',
        pageKinds: ['home' as const],
        name: { 'zh-CN': '主视觉' },
        inputs: [
          {
            name: 'headline',
            type: 'text' as const,
            required: false,
            role: 'content' as const,
            localizable: true,
          },
        ],
        variants: [{ id: 'editorial', name: { 'zh-CN': '默认' } }],
      },
    };
    const html = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'design',
          instanceId: '01ARZ3NDEKTSV4RRFFQ69G5B01',
          blockId: 'folio-hero',
          blockVersion: '1.0.0',
          variantId: 'editorial',
          params: {},
          bindings: {
            headline: { type: 'text', value: { 'zh-CN': '山雾之间' } },
          },
        },
        manifest,
        manifests: [manifest],
        options: {
          pageId: '01ARZ3NDEKTSV4RRFFQ69G5P01',
          locale: 'en',
          works: [],
          collections: [],
          pages: [],
          assets: [],
          blocks: [],
        },
        locales: ['zh-CN', 'en', 'ja'],
        sourceLocale: 'zh-CN',
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('1/3');
    expect(html).toContain('placeholder="山雾之间"');
  });

  it('WorkEditorView / SeriesEditorView / series-editor-model 支持多语言标题、场景说明与进度提示', () => {
    const workHtml = renderToStaticMarkup(
      withImageStore(
        createElement(WorkEditorView, {
          lang: 'zh-CN',
          sourceLocale: 'zh-CN',
          locales: ['zh-CN', 'en'],
          activeLocale: 'en',
          onLocaleChange: () => undefined,
          titleLocalized: { en: 'Morning Ridge' },
          state: {
            status: 'ready',
            title: '晨雾山脊',
            body: '故事',
            textValue: 'English caption',
            savedTitle: '晨雾山脊',
            savedBody: '故事',
            savedTextValue: 'English caption',
            saving: false,
            outcome: null,
          },
          onTitleChange: () => undefined,
          onBodyChange: () => undefined,
          onSave: () => undefined,
        }),
      ),
    );
    expect(workHtml).toContain('data-psb="work-locale-bar"');
    expect(workHtml).toContain('value="Morning Ridge"');
    expect(workHtml).toContain('placeholder="晨雾山脊"');
    expect(workHtml).toContain('2/2');

    const baseDraft = draftFromFrontmatter({
      kind: 'series',
      title: '海雾组照',
      members: ['01ARZ3NDEKTSV4RRFFQ69G5A01'],
      coverAssetId: null,
      sceneNotes: { '01ARZ3NDEKTSV4RRFFQ69G5A01': '清晨第一帧' },
    })!;
    const edited = setSeriesSceneNoteLocalized(
      setSeriesTitleLocalized(baseDraft, 'en', 'Sea Fog Series'),
      '01ARZ3NDEKTSV4RRFFQ69G5A01',
      'en',
      'First frame at dawn',
    );
    expect(isDirty(edited, baseDraft)).toBe(true);
    expect(buildPatch(edited, baseDraft, 'zh-CN')).toEqual({
      titleLocalized: { 'zh-CN': '海雾组照', en: 'Sea Fog Series' },
      sceneNotesLocalized: {
        '01ARZ3NDEKTSV4RRFFQ69G5A01': { en: 'First frame at dawn' },
      },
    });

    const seriesHtml = renderToStaticMarkup(
      withImageStore(
        createElement(SeriesEditorView, {
          sourceLocale: 'zh-CN',
          locales: ['zh-CN', 'en'],
          activeLocale: 'en',
          onLocaleChange: () => undefined,
          assets: [{ id: '01ARZ3NDEKTSV4RRFFQ69G5A01', title: '照片一' }],
          state: {
            status: 'ready',
            draft: edited,
            saved: baseDraft,
            saving: false,
            outcome: null,
            dissolve: { phase: 'idle' },
          },
          onTitleChange: () => undefined,
          onSceneNoteChange: () => undefined,
          onMoveMember: () => undefined,
          onSetCover: () => undefined,
          onCoverFollowsFirst: () => undefined,
          onRemoveMember: () => undefined,
          onSave: () => undefined,
          onArmDissolve: () => undefined,
          onCancelDissolve: () => undefined,
          onDissolve: () => undefined,
        }),
      ),
    );
    expect(seriesHtml).toContain('data-psb="series-locale-bar"');
    expect(seriesHtml).toContain('value="Sea Fog Series"');
    expect(seriesHtml).toContain('value="First frame at dawn"');
    expect(seriesHtml).toContain('placeholder="清晨第一帧"');
  });

  it('CollectionsView 接受多语言重命名草稿且保持基础视图完整渲染', () => {
    const colHtml = renderToStaticMarkup(
      createElement(CollectionsView, {
        rows: treeRows([
          {
            id: '01ARZ3NDEKTSV4RRFFQ69G5C01',
            parentId: null,
            name: '山野合集',
            nameLocalized: { 'zh-CN': '山野合集', en: 'Wild Trails' },
            order: 0,
            memberCount: 0,
            workIds: [],
          },
        ]),
        works: [],
        selectedId: '01ARZ3NDEKTSV4RRFFQ69G5C01',
        selected: {
          id: '01ARZ3NDEKTSV4RRFFQ69G5C01',
          name: '山野合集',
          nameLocalized: { 'zh-CN': '山野合集', en: 'Wild Trails' },
          parentId: null,
          parentName: null,
          workIds: [],
        },
        locales: ['zh-CN', 'en'],
        sourceLocale: 'zh-CN',
        onSelect: () => undefined,
        createName: '',
        onCreateNameChange: () => undefined,
        createParentId: '',
        onCreateParentChange: () => undefined,
        createParentOptions: [],
        onCreate: () => undefined,
        creating: false,
        createError: null,
        renameDraft: '山野合集',
        renameLocalizedDraft: { 'zh-CN': '山野合集', en: 'Wild Trails' },
        onRenameDraftChange: () => undefined,
        onRenameLocalizedDraftChange: () => undefined,
        onRename: () => undefined,
        reparentDraft: '',
        onReparentDraftChange: () => undefined,
        reparentOptions: [],
        onReparent: () => undefined,
        onMove: () => undefined,
        opSaving: false,
        outcome: null,
        deleteState: { phase: 'idle' },
        onArmDelete: () => undefined,
        onCancelDelete: () => undefined,
        onDelete: () => undefined,
      }),
    );
    expect(colHtml).toContain('山野合集');
  });

  it('SettingsPage / WorkEditorPage / SeriesEditorPage / MediaInspectorPane 均监听 BEFORE_ROUTE_CHANGE 未保存守卫', () => {
    const files = [
      'apps/studio/src/ui/routes/SettingsPage.tsx',
      'apps/studio/src/ui/features/work-editor/WorkEditorPage.tsx',
      'apps/studio/src/ui/features/series-editor/SeriesEditorPage.tsx',
      'apps/studio/src/ui/features/media/MediaInspectorPane.tsx',
    ];
    for (const rel of files) {
      const content = readFileSync(join(ROOT, rel), 'utf8');
      expect(content).toContain('BEFORE_ROUTE_CHANGE');
      expect(content).toContain('addEventListener(BEFORE_ROUTE_CHANGE');
      expect(content).toContain('removeEventListener(BEFORE_ROUTE_CHANGE');
    }
  });
});
