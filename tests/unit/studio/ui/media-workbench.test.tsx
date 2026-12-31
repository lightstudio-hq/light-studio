/**
 * U3 照片与作品统一策展工作台 + 精编页扩展单测：
 * - 双档分段栏（作品 / 素材库 + 数量）、双下拉筛选（引用状态 / 类型）与搜索
 * - 作品列表新建组照按钮、素材库补扫相机参数 / 批量模式与按需弹出的右侧细节栏
 * - 单图/组照精编页新增公开显示切换、整组文案、追加成员模型与只读保护
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { MediaHostPage } from '../../../../apps/studio/src/ui/routes/MediaHostPage.js';
import {
  buildUnifiedMediaItems,
  filterUnifiedMediaItems,
} from '../../../../apps/studio/src/ui/features/media/media-unified-model.js';
import {
  appendMembers,
  buildPatch,
  draftFromFrontmatter,
  isDirty,
  setSeriesText,
} from '../../../../apps/studio/src/ui/features/series-editor/series-editor-model.js';
import { SeriesEditorView } from '../../../../apps/studio/src/ui/features/series-editor/SeriesEditorView.js';
import { WorkEditorView } from '../../../../apps/studio/src/ui/features/work-editor/WorkEditorView.js';
import { ImageStoreContext } from '../../../../apps/studio/src/ui/data/image-context.js';
import { createImageStore } from '../../../../apps/studio/src/ui/data/images.js';
import type {
  AssetSummaryView,
  WorkSummaryView,
} from '../../../../apps/studio/src/ui/data/types.js';
import { createClientFixture } from './client-fixture.js';

const ASSETS: readonly AssetSummaryView[] = [
  {
    id: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
    path: 'assets/originals/a1.jpg',
    mime: 'image/jpeg',
    width: 1600,
    height: 1000,
    sha256: 'a'.repeat(64),
    title: '港湾晨光',
  },
  {
    id: '01JD8Q2W3X4Y5Z6A7B8C9DA002',
    path: 'assets/originals/a2.jpg',
    mime: 'image/jpeg',
    width: 1000,
    height: 1500,
    sha256: 'b'.repeat(64),
    title: '雪夜街灯',
  },
  {
    id: '01JD8Q2W3X4Y5Z6A7B8C9DA003',
    path: 'assets/originals/a3.jpg',
    mime: 'image/jpeg',
    width: 1200,
    height: 1200,
    sha256: 'c'.repeat(64),
    title: '未入作品的原图',
  },
];

const WORKS: readonly WorkSummaryView[] = [
  {
    id: '01JD8Q2W3X4Y5Z6A7B8C9DW001',
    kind: 'single',
    title: '港湾晨光',
    badge: 'idle',
    coverAssetId: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
  },
  {
    id: '01JD8Q2W3X4Y5Z6A7B8C9DW002',
    kind: 'series',
    title: '冬日组曲',
    badge: 'idle',
    coverAssetId: '01JD8Q2W3X4Y5Z6A7B8C9DA002',
  },
];

function renderWithImages(node: React.ReactElement): string {
  const store = createImageStore({
    assetImage: () => Promise.resolve(null),
    importThumb: () => Promise.resolve(null),
  });
  return renderToStaticMarkup(createElement(ImageStoreContext.Provider, { value: store }, node));
}

describe('MediaHostPage 四切页统一工作台（1:1 原型）', () => {
  it('展示四切页分段栏、两行筛选项、网格与常驻右侧快速编辑栏且不渲染位置坐标', () => {
    const client = createClientFixture();
    const allHtml = renderWithImages(
      createElement(MediaHostPage, {
        activeTab: 'all',
        assets: ASSETS,
        client,
        onImported: () => undefined,
        onOpenWork: () => undefined,
        onTabChange: () => undefined,
        totalWorks: WORKS.length,
        works: WORKS,
      }),
    );
    expect(allHtml).toContain('data-psb="media-tab-all"');
    expect(allHtml).toContain('data-psb="media-tab-single"');
    expect(allHtml).toContain('data-psb="media-tab-series"');
    expect(allHtml).toContain('data-psb="media-tab-raw"');
    expect(allHtml).toContain('data-psb="media-filter-status"');
    expect(allHtml).toContain('data-psb="media-filter-aspect"');
    expect(allHtml).toContain('data-psb="media-search"');
    expect(allHtml).toContain('data-psb="media-view-grid"');
    expect(allHtml).toContain('data-psb="media-view-list"');
    expect(allHtml).toContain('data-psb="new-series-btn"');
    expect(allHtml).not.toContain('>+ +<');
    expect(allHtml).toContain('data-psb="media-grid"');
    expect(allHtml).toContain('港湾晨光');
    expect(allHtml).toContain('冬日组曲');
    expect(allHtml).toContain('未入作品的原图');
    expect(allHtml).toContain('data-psb="media-inspector"');
    expect(allHtml).toContain('data-psb="mi-withdrawn-switch"');
    expect(allHtml).toContain('role="switch"');
    expect(allHtml).not.toContain('ui-switch-track');
    expect(allHtml).toContain('1600 × 1000');
    expect(allHtml).not.toContain('exif.location');

    const rawHtml = renderWithImages(
      createElement(MediaHostPage, {
        activeTab: 'raw',
        assets: ASSETS,
        client,
        onImported: () => undefined,
        onOpenWork: () => undefined,
        onTabChange: () => undefined,
        totalWorks: WORKS.length,
        works: WORKS,
      }),
    );
    expect(rawHtml).toContain('data-psb="library-rescan-exif"');
    expect(rawHtml).toContain('data-psb="media-import-link"');
    expect(rawHtml).toMatch(/aria-selected="true"[^>]*data-psb="media-tab-raw"/u);
    expect(rawHtml).toMatch(
      /<[^>]*disabled=""[^>]*data-psb="media-filter-status"|<[^>]*data-psb="media-filter-status"[^>]*disabled=""/u,
    );
    expect(rawHtml).toContain('data-psb="media-grid"');
    expect(rawHtml).toContain('未入作品的原图');
    expect(rawHtml).not.toContain('aria-label="港湾晨光"');
    expect(rawHtml).not.toContain('aria-label="冬日组曲"');
    expect(rawHtml).toContain('data-psb="media-inspector"');
    expect(rawHtml).not.toContain('exif.location');

    const emptyHtml = renderWithImages(
      createElement(MediaHostPage, {
        activeTab: 'all',
        assets: [],
        client,
        onImported: () => undefined,
        onOpenWork: () => undefined,
        onTabChange: () => undefined,
        totalWorks: 0,
        works: [],
      }),
    );
    expect(emptyHtml).toContain('data-empty="true"');
    expect(emptyHtml).not.toContain('data-psb="media-search"');
    expect(emptyHtml).not.toContain('data-psb="media-inspector"');
  });

  it('buildUnifiedMediaItems 与 filterUnifiedMediaItems 按分类/状态/画幅/搜索精准过滤', () => {
    const assetById = new Map(ASSETS.map((a) => [a.id, a]));
    const items = buildUnifiedMediaItems({
      works: WORKS,
      assets: ASSETS,
      assetById,
      usageByAssetId: {
        [ASSETS[0]!.id]: { singleWorkId: WORKS[0]!.id, seriesWorkIds: [] },
        [ASSETS[1]!.id]: { singleWorkId: null, seriesWorkIds: [WORKS[1]!.id] },
      },
      collectionsByWork: new Map(),
      seriesCounts: { [WORKS[1]!.id]: 2 },
      pageRefCounts: {},
      workMetaById: {
        [WORKS[1]!.id]: {
          id: WORKS[1]!.id,
          kind: 'series',
          title: '冬日组曲',
          body: '',
          text: {},
          customFields: [],
          withdrawn: true,
          assetId: null,
          members: [ASSETS[1]!.id],
          coverAssetId: ASSETS[1]!.id,
          sceneNotes: {},
          createdAt: '2026-10-01',
        },
      },
      sourceLocale: 'zh-CN',
      isEn: false,
    });
    expect(items).toHaveLength(3);
    expect(
      filterUnifiedMediaItems(items, { kind: 'single', status: 'all', aspect: 'all', query: '' }),
    ).toHaveLength(1);
    expect(
      filterUnifiedMediaItems(items, {
        kind: 'all',
        status: 'withdrawn',
        aspect: 'all',
        query: '',
      }).map((i) => i.title),
    ).toEqual(['冬日组曲']);
    expect(
      filterUnifiedMediaItems(items, {
        kind: 'all',
        status: 'all',
        aspect: 'square',
        query: '',
      }).map((i) => i.title),
    ).toEqual(['未入作品的原图']);
    expect(
      filterUnifiedMediaItems(items, {
        kind: 'raw',
        status: 'public',
        aspect: 'all',
        query: '原图',
      }),
    ).toHaveLength(1);
  });
});

describe('WorkEditor & SeriesEditor U3 增强与只读保护', () => {
  it('series-editor-model 支持 appendMembers、整组文字、正文与 withdrawn 增量补丁', () => {
    const base = draftFromFrontmatter(
      {
        kind: 'series',
        title: '海岸线',
        members: ['A1', 'A2'],
        coverAssetId: null,
        text: { 'zh-CN': '旧说明' },
        withdrawn: false,
      },
      '旧长文',
    );
    if (base === null) {
      throw new Error('应能解析组照草稿');
    }
    const appended = appendMembers(base, ['A2', 'A3']);
    expect(appended.members).toEqual(['A1', 'A2', 'A3']);

    const edited = {
      ...setSeriesText(appended, 'zh-CN', '新说明'),
      body: '新长文',
      withdrawn: true,
    };
    expect(isDirty(edited, base)).toBe(true);
    expect(buildPatch(edited, base)).toEqual({
      members: ['A1', 'A2', 'A3'],
      text: { 'zh-CN': '新说明' },
      body: '新长文',
      withdrawn: true,
    });
  });

  it('WorkEditorView 与 SeriesEditorView 在 readOnly 时显示保护横幅并渲染公开状态开关', () => {
    const workHtml = renderWithImages(
      createElement(WorkEditorView, {
        lang: 'zh-CN',
        readOnly: true,
        state: {
          status: 'ready',
          title: '巷口',
          body: '',
          withdrawn: false,
          savedTitle: '巷口',
          savedBody: '',
          savedWithdrawn: false,
          saving: false,
          outcome: null,
        },
        onTitleChange: () => undefined,
        onBodyChange: () => undefined,
        onWithdrawnChange: () => undefined,
        onSave: () => undefined,
      }),
    );
    expect(workHtml).toContain('data-psb="work-readonly-banner"');
    expect(workHtml).toContain('网站公开状态');

    const seriesHtml = renderWithImages(
      createElement(SeriesEditorView, {
        assets: [{ id: 'A1', title: '图一' }],
        readOnly: true,
        state: {
          status: 'ready',
          draft: { title: '冬夜', members: ['A1'], coverAssetId: null, withdrawn: true },
          saved: { title: '冬夜', members: ['A1'], coverAssetId: null, withdrawn: true },
          saving: false,
          outcome: null,
          dissolve: { phase: 'idle' },
        },
        onTitleChange: () => undefined,
        onMoveMember: () => undefined,
        onSetCover: () => undefined,
        onCoverFollowsFirst: () => undefined,
        onRemoveMember: () => undefined,
        onWithdrawnChange: () => undefined,
        onSave: () => undefined,
        onArmDissolve: () => undefined,
        onCancelDissolve: () => undefined,
        onDissolve: () => undefined,
      }),
    );
    expect(seriesHtml).toContain('data-psb="series-readonly-banner"');
    expect(seriesHtml).toContain('网站公开状态');
    expect(seriesHtml).toContain('<h1 class="ed-tb-title">冬夜</h1>');
  });

  it('MediaHostPage 右栏 EXIF 去重：不重复打印标准 7 项，同时保留扩展 EXIF 与手动补充参数', () => {
    const client = createClientFixture();
    const assetWithExtraParams: AssetSummaryView = {
      ...ASSETS[0]!,
      exif: {
        capturedAt: '2026-05-01T08:15:00Z',
        camera: 'Sony A7C II',
        lens: null,
        focalLength: '40mm',
        aperture: 'f/2.5',
        shutter: '1/250s',
        iso: 200,
        location: null,
        readOk: true,
      },
      params: [
        { key: 'camera', label: '相机', value: 'Sony A7C II', source: 'exif' },
        { key: 'meteringMode', label: '测光模式', value: '多重测光', source: 'exif' },
        { key: 'lens', label: '镜头', value: 'FE 40mm F2.5 G', source: 'manual' },
      ],
    };
    const html = renderWithImages(
      createElement(MediaHostPage, {
        activeTab: 'all',
        assets: [assetWithExtraParams],
        client,
        onImported: () => undefined,
        onOpenWork: () => undefined,
        onTabChange: () => undefined,
        totalWorks: 1,
        works: [WORKS[0]!],
      }),
    );
    expect(html.match(/Sony A7C II/gu)).toHaveLength(1);
    expect(html).toContain('测光模式');
    expect(html).toContain('多重测光');
    expect(html).toContain('FE 40mm F2.5 G');
  });
});
