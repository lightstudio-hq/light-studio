/**
 * Stage 6 M2 单元测试：
 * - PagesPage 1+2 编排与严格排序模型、出口/孤岛分析、动线白板 SVG 连线；
 * - BlockEditorView 4 区工作台、3 模式顶栏、全站外观页签、D1/D9 页头冲突提示、窄屏抽屉触发器；
 * - BlockLibrary 风格族来源区分与搜索。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import { PagesPage } from '../../../../apps/studio/src/ui/routes/PagesPage.js';
import {
  buildMovedNavigation,
  buildToggledNavigation,
  canOfferDeletePage,
  computeBoardCanvasBounds,
  computeBoardCurvePath,
  computeDefaultBoardPositions,
  computePageLinkGraph,
  extractBlockNamesFromCatalog,
  extractOutgoingLinksFromFrontmatter,
  filterBoardOutgoingEdges,
  linkPageFrontmatterTarget,
  orderPagesAsTree,
  partitionPages1Plus2,
  readBoardPositions,
  resolveBoardDropTargetCardId,
  sortPagesForWorkbench,
  unlinkPageFrontmatterTarget,
} from '../../../../apps/studio/src/ui/routes/pages-page-model.js';
import { BlockEditorView } from '../../../../apps/studio/src/ui/features/page-editor/BlockEditorView.js';
import { friendlyEnumLabel } from '../../../../apps/studio/src/ui/features/page-editor/block-editor-messages.js';
import { BlockLibrary } from '../../../../apps/studio/src/ui/features/page-editor/BlockLibrary.js';
import { extractPageAddresses } from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import type { BlockManifestView } from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import { createClientFixture } from './client-fixture.js';
import type {
  PageSummaryView,
  ProjectView,
  WorkSummaryView,
} from '../../../../apps/studio/src/ui/data/types.js';

const PAGES: readonly PageSummaryView[] = [
  {
    id: 'P_INNER',
    kind: 'custom',
    title: '专题内页',
    intro: {},
    parentId: null,
    order: 0,
    inNavigation: false,
    withdrawn: false,
  },
  {
    id: 'P_GALLERY',
    kind: 'gallery',
    title: '作品展列',
    intro: {},
    parentId: null,
    order: 2,
    inNavigation: true,
    withdrawn: false,
  },
  {
    id: 'P_HOME',
    kind: 'home',
    title: '首页',
    intro: {},
    parentId: null,
    order: 5,
    inNavigation: true,
    withdrawn: false,
  },
  {
    id: 'P_DETAIL',
    kind: 'detail-preset',
    title: '详情预设',
    intro: {},
    parentId: null,
    order: 3,
    inNavigation: false,
    withdrawn: false,
  },
];

const NAV: ProjectView['navigation'] = [
  { pageId: 'P_HOME', label: { 'zh-CN': '首页' }, order: 0 },
  { pageId: 'P_GALLERY', label: { 'zh-CN': '作品展列' }, order: 1 },
];

const WORKS: readonly WorkSummaryView[] = [
  { id: 'W1', kind: 'single', title: '寒冬红砖', badge: 'idle', coverAssetId: null },
];

describe('pages-page-model (Stage 6 M2)', () => {
  it('sortPagesForWorkbench 严格把首页置顶并按 order 升序', () => {
    const sorted = sortPagesForWorkbench(PAGES);
    expect(sorted.map((p) => p.id)).toEqual(['P_HOME', 'P_INNER', 'P_GALLERY', 'P_DETAIL']);
  });

  it('partitionPages1Plus2 分出顶部菜单页、独立内页与底部详情预设', () => {
    const part = partitionPages1Plus2(PAGES, NAV);
    expect(part.navPages.map((p) => p.id)).toEqual(['P_HOME', 'P_GALLERY']);
    expect(part.innerPages.map((p) => p.id)).toEqual(['P_INNER']);
    expect(part.detailPresetPage?.id).toBe('P_DETAIL');
  });

  it('extractOutgoingLinksFromFrontmatter 与 computePageLinkGraph 识别站内跳转与孤岛页', () => {
    const homeLinks = extractOutgoingLinksFromFrontmatter(
      {
        layout: {
          mode: 'blocks',
          chrome: { navigation: 'auto', footer: 'auto' },
          blocks: [
            {
              source: 'design',
              instanceId: 'B1',
              blockId: 'hero',
              blockVersion: '1.0.0',
              variantId: 'default',
              params: { headerTitle: '开场主图' },
              bindings: {
                actions: {
                  type: 'links',
                  entries: [
                    { label: { 'zh-CN': '看展列' }, target: { type: 'page', pageId: 'P_GALLERY' } },
                  ],
                },
                featured: { type: 'works', workIds: ['W1'] },
              },
              clickAction: 'link',
              blockLink: { type: 'page', pageId: 'P_INNER' },
            },
          ],
        },
      },
      PAGES,
      WORKS,
      'zh-CN',
    );
    expect(homeLinks).toHaveLength(3);
    expect(homeLinks.map((l) => l.targetType)).toEqual(['page', 'page', 'work']);

    const graphWithEntry = computePageLinkGraph(PAGES, NAV, { P_HOME: homeLinks });
    expect(graphWithEntry.orphanPageIds).toEqual([]);
    expect(graphWithEntry.incomingByPageId['P_INNER']?.[0]?.fromPageId).toBe('P_HOME');

    const graphWithOrphan = computePageLinkGraph(PAGES, NAV, { P_HOME: [] });
    expect(graphWithOrphan.orphanPageIds).toEqual(['P_INNER']);
  });

  it('buildToggledNavigation 与 buildMovedNavigation 维护导航增删与首页锁定', () => {
    const added = buildToggledNavigation(NAV, PAGES[0]!, true, 'zh-CN');
    expect(added.map((e) => e.pageId)).toEqual(['P_HOME', 'P_GALLERY', 'P_INNER']);

    const movedUp = buildMovedNavigation(added, 'P_INNER', -1, PAGES);
    expect(movedUp?.map((e) => e.pageId)).toEqual(['P_HOME', 'P_INNER', 'P_GALLERY']);

    // 首页不允许被下移
    expect(buildMovedNavigation(added, 'P_HOME', 1, PAGES)).toBeNull();

    const removed = buildToggledNavigation(added, PAGES[0]!, false, 'zh-CN');
    expect(removed.map((e) => e.pageId)).toEqual(['P_HOME', 'P_GALLERY']);
  });

  it('Stage U4: 全图 BFS 可识别脱离主循环的独立环路孤岛并支持多槽位保护与往左外绕曲线', () => {
    const loopPages: readonly PageSummaryView[] = [
      ...PAGES,
      {
        id: 'P_LOOP_A',
        kind: 'custom',
        title: '环路甲',
        intro: {},
        parentId: null,
        order: 3,
        inNavigation: false,
        withdrawn: false,
      },
      {
        id: 'P_LOOP_B',
        kind: 'custom',
        title: '环路乙',
        intro: {},
        parentId: 'P_LOOP_A',
        order: 4,
        inNavigation: false,
        withdrawn: false,
      },
      {
        id: 'P_WITHDRAWN',
        kind: 'custom',
        title: '已撤下',
        intro: {},
        parentId: null,
        order: 5,
        inNavigation: false,
        withdrawn: true,
      },
    ];
    // P_HOME -> P_INNER（主循环可达），P_LOOP_A ⇄ P_LOOP_B（互指入度=1，但脱离首页与导航树）
    const graph = computePageLinkGraph(loopPages, NAV, {
      P_HOME: [{ targetType: 'page', targetId: 'P_INNER', label: '内页', sourceLabel: 'Hero' }],
      P_LOOP_A: [{ targetType: 'page', targetId: 'P_LOOP_B', label: '乙', sourceLabel: 'CTA' }],
      P_LOOP_B: [{ targetType: 'page', targetId: 'P_LOOP_A', label: '甲', sourceLabel: 'CTA' }],
    });
    expect(graph.orphanPageIds).toEqual(['P_LOOP_A', 'P_LOOP_B']);
    expect(graph.orphanPageIds).not.toContain('P_WITHDRAWN');
    expect(graph.orphanPageIds).not.toContain('P_DETAIL');

    // 父子树缩进与删除权限判定
    const treeRows = orderPagesAsTree(loopPages);
    expect(treeRows.find((r) => r.page.id === 'P_LOOP_B')?.depth).toBe(1);
    expect(canOfferDeletePage(loopPages.find((p) => p.id === 'P_HOME')!)).toBe(false);
    expect(canOfferDeletePage(loopPages.find((p) => p.id === 'P_LOOP_A')!)).toBe(true);

    // 往左回连曲线向外绕弧，控制点纵坐标避开卡片内部
    const leftward = computeBoardCurvePath(
      { x: 640, y: 200, width: 252, height: 176 },
      { x: 120, y: 200, width: 252, height: 176 },
    );
    expect(leftward.isLeftward).toBe(true);
    expect(leftward.midY).toBeLessThan(200);

    // 跨行往左回连：中点落在上下两行之间的空白水平走廊，不穿切两张卡片
    const crossRowLeft = computeBoardCurvePath(
      { x: 320, y: 488, width: 244, height: 200 },
      { x: 24, y: 176, width: 244, height: 210 },
    );
    expect(crossRowLeft.isLeftward).toBe(true);
    expect(crossRowLeft.midY).toBeGreaterThan(176 + 210);
    expect(crossRowLeft.midY).toBeLessThan(488);

    // 同行跨卡跳跃（卡 0 -> 卡 2）：弧线向上避开中间卡片
    const sameRowHop = computeBoardCurvePath(
      { x: 24, y: 176, width: 244, height: 220 },
      { x: 616, y: 176, width: 244, height: 184 },
    );
    expect(sameRowHop.midY).toBeLessThan(176);

    // 首页未进 navigation[] 时白板依然将其置于第一行，并为高卡留足行距
    const { navPages: navOnly, innerPages: innerWithHome } = partitionPages1Plus2(loopPages, [
      { pageId: 'P_GALLERY', label: { 'zh-CN': '画廊' }, order: 0 },
    ]);
    const defaultPos = computeDefaultBoardPositions(navOnly, innerWithHome, {
      P_HOME: { width: 244, height: 290 },
    });
    expect(defaultPos['P_HOME']?.y).toBe(defaultPos['P_GALLERY']?.y);
    expect(defaultPos['P_INNER']!.y).toBeGreaterThanOrEqual(defaultPos['P_HOME']!.y + 290 + 80);

    // 超过 7 页动态扩边
    const manyPos: Record<string, { readonly x: number; readonly y: number }> = {};
    for (let i = 0; i < 9; i += 1) {
      manyPos[`P_${i}`] = { x: 40 + (i % 4) * 320, y: 120 + Math.floor(i / 4) * 260 };
    }
    const bounds = computeBoardCanvasBounds(manyPos);
    expect(bounds.width).toBeGreaterThan(1100);
    expect(bounds.height).toBeGreaterThan(640);

    // 多链接提取与保护非页面配置
    const fm: Record<string, unknown> = {
      layout: {
        mode: 'blocks',
        blocks: [
          {
            instanceId: 'B1',
            blockId: 'hero',
            params: { headerTitle: '顶部横幅' },
            bindings: {
              cta: {
                type: 'links',
                entries: [
                  {
                    label: { 'zh-CN': '外链' },
                    target: { type: 'external', url: 'https://a.example' },
                  },
                ],
              },
            },
            clickAction: 'link',
            blockLink: { type: 'work', workId: 'W1' },
          },
        ],
      },
    };
    const extracted = extractOutgoingLinksFromFrontmatter(fm, loopPages, WORKS, 'zh-CN');
    expect(extracted[0]?.linkOrigin).toBe('blockLink');
    expect(extracted[1]?.slotName).toBe('cta');
    expect(extracted[1]?.entryIndex).toBe(0);

    // 显式指向已占用非页面槽位时不覆写
    const refused = linkPageFrontmatterTarget(fm, 'P_HOME', 'P_INNER', '专题内页', 'zh-CN', {
      blockInstanceId: 'B1',
      linkOrigin: 'blockLink',
    });
    expect(refused).toEqual({ ok: false, reason: 'non-page-occupied' });

    // 追加到 links 槽位后再精确移除
    const appended = linkPageFrontmatterTarget(fm, 'P_HOME', 'P_INNER', '专题内页', 'zh-CN');
    expect(appended.ok).toBe(true);
    if (appended.ok) {
      const linksAfter = extractOutgoingLinksFromFrontmatter(
        { layout: appended.layout },
        loopPages,
        WORKS,
        'zh-CN',
      );
      const newPageLink = linksAfter.find(
        (l) => l.targetType === 'page' && l.targetId === 'P_INNER',
      );
      expect(newPageLink).toBeDefined();
      const unlinked = unlinkPageFrontmatterTarget({ layout: appended.layout }, newPageLink!);
      expect(unlinked.ok).toBe(true);
    }
  });
});

describe('PagesPage 1+2 与动线白板渲染 (Stage 6 M2)', () => {
  afterEach(() => {
    setUiLanguage('zh-CN');
  });

  it('编辑视图保留表格与页面菜单钩子，并呈现 1+2 结构树、首页高亮与编辑页面 CTA', () => {
    const html = renderToStaticMarkup(
      createElement(PagesPage, {
        client: createClientFixture(),
        pages: PAGES,
        navigation: NAV,
        works: WORKS,
        sourceLocale: 'zh-CN',
      }),
    );
    expect(html).toContain('data-psb="pages-fusion-tree"');
    expect(html).toContain('data-psb="pages-detail-preset-anchor"');
    expect(html).toContain('data-psb="pages-link-summary"');
    expect(html).toContain('data-psb="workbench-table"');
    expect(html).toContain('首页置顶');
    expect(html).toContain('暂无入口');
    expect(html.match(/data-psb="page-edit-cta"/gu)).toHaveLength(PAGES.length);
    expect(html.match(/data-psb="page-menu"/gu)).toHaveLength(PAGES.length);
  });

  it('动线白板视图渲染无彩色状态胶囊的节点卡片与 SVG 连线图层', () => {
    const html = renderToStaticMarkup(
      createElement(PagesPage, {
        client: createClientFixture(),
        pages: PAGES,
        navigation: NAV,
        works: WORKS,
        sourceLocale: 'zh-CN',
        initialView: 'board',
      }),
    );
    expect(html).toContain('data-psb="flow-whiteboard"');
    expect(html).toContain('psb-board-svg');
    // 已彻底移除「全站入口通畅」绿框胶囊
    expect(html).not.toContain('psb-pages-health-pill');
    expect(html).not.toContain('全站入口通畅');
    // 除 detail-preset 外的 3 个页面都以白板卡片展示
    expect(html.match(/data-psb="board-card"/gu)).toHaveLength(3);
  });
});

describe('BlockEditorView 4-Zone 工作台与 BlockLibrary (Stage 6 M2)', () => {
  const SWISS_BLOCK: BlockManifestView = {
    origin: 'official',
    family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
    blockId: 'se-hero',
    version: '1.0.0',
    digest: 'a'.repeat(64),
    manifest: {
      id: 'se-hero',
      version: '1.0.0',
      name: { 'zh-CN': '瑞士大幕开场' },
      styleFamilyId: 'swiss-editorial',
      pageKinds: ['home'],
      category: 'hero',
      variants: [
        {
          id: 'default',
          name: { 'zh-CN': '默认' },
          paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
          header: { suppressesPageHeading: true, hasHeadingSlot: true },
        },
      ],
      inputs: [],
    },
  };

  const SOFT_BLOCK: BlockManifestView = {
    origin: 'official',
    family: { id: 'soft-minimal', version: '1.0.0', digest: 'b'.repeat(64) },
    blockId: 'sm-gallery',
    version: '1.0.0',
    digest: 'b'.repeat(64),
    manifest: {
      id: 'sm-gallery',
      version: '1.0.0',
      name: { 'zh-CN': '柔弧极简画廊' },
      styleFamilyId: 'soft-minimal',
      pageKinds: ['home'],
      category: 'gallery',
      variants: [
        {
          id: 'default',
          name: { 'zh-CN': '默认' },
          paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
        },
      ],
      inputs: [],
    },
  };

  it('BlockLibrary 区分瑞士编辑风、柔弧极简与本站自定义并保留精确按钮可访问名', () => {
    const html = renderToStaticMarkup(
      createElement(BlockLibrary, {
        blocks: [SWISS_BLOCK, SOFT_BLOCK],
        locale: 'zh-CN',
        onInsert: () => undefined,
      }),
    );
    expect(html).toContain('瑞士编辑风');
    expect(html).toContain('柔弧极简');
    expect(html).toContain('aria-label="瑞士大幕开场"');
    expect(html).toContain('aria-label="柔弧极简画廊"');
  });

  it('BlockEditorView 渲染 4 区工作台、TopbarPortal 回退条、设备画布、全站外观与 D1 页头冲突提示', () => {
    const draft = {
      title: '首页',
      intro: '导语',
      introLocales: {},
      withdrawn: false,
      modules: [],
      layout: {
        mode: 'blocks' as const,
        pageHeading: 'show' as const,
        blocks: [
          {
            source: 'design' as const,
            instanceId: 'INST_1',
            blockId: 'se-hero',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
            params: {},
            bindings: {},
          },
        ],
        chrome: { navigation: 'auto' as const, footer: 'auto' as const },
      },
    };
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        options: {
          pageId: 'P_HOME',
          locale: 'zh-CN',
          pages: PAGES,
          works: WORKS,
          collections: [],
          assets: [],
        },
        blocks: [SWISS_BLOCK, SOFT_BLOCK],
        compositions: [],
        catalogStatus: 'ready',
        siteTheme: { palette: 'darkroom' },
        siteThemeDirty: true,
        onSiteThemeChange: () => undefined,
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
        preview: createElement('div', { className: 'stub-preview' }),
      }),
    );
    expect(html).toContain('class="editor-wrap"');
    expect(html).toContain('data-psb="editor-fallback-bar"');
    expect(html).toContain('data-psb="editor-top-left"');
    expect(html).toContain('data-psb="editor-center-controls"');
    expect(html).toContain('data-psb="editor-save-cluster"');
    expect(html).toContain('data-psb="editor-mode-edit"');
    expect(html).toContain('data-psb="editor-mode-board"');
    expect(html).toContain('data-psb="device-toggle-desktop"');
    expect(html).toContain('data-psb="device-toggle-tablet"');
    expect(html).toContain('data-psb="device-toggle-mobile"');
    expect(html).toContain('data-psb="editor-preview-toggle"');
    expect(html).toContain('data-psb="device-mockup"');
    expect(html).toContain('data-psb="editor-left-tabs"');
    expect(html).toContain('data-psb="editor-left-tab-pages"');
    expect(html).toContain('data-psb="editor-left-tab-outline"');
    expect(html).toContain('data-psb="editor-left-tab-blocks"');
    expect(html).toContain('data-psb="editor-left-tab-collections"');
    expect(html).toContain('data-psb="builder-left-panel"');
    expect(html).toContain('data-psb="builder-stage"');
    expect(html).toContain('data-psb="builder-inspector"');
    expect(html).toContain('data-psb="editor-right-tabs"');
    expect(html).toContain('page-editor-title');
    expect(html).toContain('data-psb="editor-theme-shortcut"');
    expect(html).toContain('全站外观');
    expect(html).toContain('双标题重叠');
    // siteThemeDirty === true 时保存状态点亮起警告色且保存按钮可用
    expect(html).toContain('data-tone="warn"');
    expect(html).toContain('有未保存的修改');
    expect(html).toContain('data-psb="save-page"');
    expect(html).not.toMatch(/<button[^>]*data-psb="save-page"[^>]*disabled/u);
  });

  it('窄屏模式折叠左右栏为闭态抽屉并呈现顶栏抽屉切换按钮', () => {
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
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        options: {
          pageId: 'P_HOME',
          locale: 'zh-CN',
          pages: PAGES,
          works: WORKS,
          collections: [],
          assets: [],
        },
        blocks: [],
        compositions: [],
        catalogStatus: 'ready',
        viewportNarrow: true,
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
        preview: createElement('div'),
      }),
    );
    expect(html).toContain('data-psb="editor-toggle-left"');
    expect(html).toContain('data-psb="editor-toggle-right"');
    expect(html).toMatch(/aria-pressed="false"[^>]*data-psb="editor-toggle-left"/u);
    expect(html).toMatch(/aria-pressed="false"[^>]*data-psb="editor-toggle-right"/u);
    expect(html).toMatch(
      /class="editor-left"[^>]*data-open="false"[^>]*data-psb="builder-left-panel"/u,
    );
    expect(html).toMatch(
      /class="editor-right"[^>]*data-open="false"[^>]*data-psb="builder-inspector"/u,
    );
    expect(html).toContain('narrow-drawer-head');
    expect(html).not.toContain('psb-ed-inline-fold');
    expect(html).not.toContain('narrow-backdrop');
  });
});

describe('Stage 6 M2 门禁回归修复', () => {
  afterEach(() => {
    setUiLanguage('zh-CN');
  });

  it('extractPageAddresses 从 Record<locale, Record<pageId, slug>> 提取按语言地址并在页面设置渲染', () => {
    const addresses = {
      'zh-CN': { P_HOME: '', P_GALLERY: 'gallery' },
      en: { P_GALLERY: 'works-en' },
      ja: {},
    };
    expect(extractPageAddresses(addresses, 'P_GALLERY')).toEqual({
      'zh-CN': 'gallery',
      en: 'works-en',
    });
    expect(extractPageAddresses(addresses, 'P_HOME')).toEqual({
      'zh-CN': '',
    });
    expect(extractPageAddresses(undefined, 'P_GALLERY')).toEqual({});

    const draft = {
      title: '作品展列',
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
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        options: {
          pageId: 'P_GALLERY',
          locale: 'zh-CN',
          pages: PAGES,
          works: WORKS,
          collections: [],
          assets: [],
        },
        blocks: [],
        compositions: [],
        catalogStatus: 'ready',
        locales: ['zh-CN', 'en'],
        pageAddresses: extractPageAddresses(addresses, 'P_GALLERY'),
        onPageAddressSave: () => Promise.resolve({ ok: true as const }),
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
        preview: createElement('div'),
      }),
    );
    expect(html).toContain('value="gallery"');
    expect(html).toContain('value="works-en"');
  });

  it('filterBoardOutgoingEdges 过滤指向缺失 pageId 或 detail-preset 的悬空连线', () => {
    const boardCards = PAGES.filter((p) => p.kind !== 'detail-preset');
    const edges = filterBoardOutgoingEdges(
      'P_HOME',
      [
        { targetType: 'page', targetId: 'P_GALLERY', label: '作品展列', sourceLabel: 'CTA' },
        {
          targetType: 'block-anchor',
          targetId: 'P_INNER',
          anchorInstanceId: 'B1',
          label: '内页锚点',
          sourceLabel: '锚点',
        },
        { targetType: 'page', targetId: 'P_DETAIL', label: '详情预设', sourceLabel: '预设' },
        { targetType: 'page', targetId: 'P_BROKEN', label: '不存在', sourceLabel: '坏链' },
        { targetType: 'page', targetId: 'P_HOME', label: '自己', sourceLabel: '自环' },
        { targetType: 'work', targetId: 'W1', label: '作品', sourceLabel: '展列' },
      ],
      boardCards,
    );
    expect(edges.map((e) => e.targetId)).toEqual(['P_GALLERY', 'P_INNER']);
  });

  it('PagesPage 白板卡片与详情检查器遵循 navPages 派生口径，且无首页时第 2 项允许上移', () => {
    // 构造 navigation 与 page.inNavigation 不一致的场景：
    // P_INNER 的 inNavigation=false，但在 navigation 数组中；P_GALLERY 的 inNavigation=true，但不在 navigation 数组中
    const overriddenNav: ProjectView['navigation'] = [
      { pageId: 'P_HOME', label: { 'zh-CN': '首页' }, order: 0 },
      { pageId: 'P_INNER', label: { 'zh-CN': '专题内页' }, order: 1 },
    ];
    const boardHtml = renderToStaticMarkup(
      createElement(PagesPage, {
        client: createClientFixture(),
        pages: PAGES,
        navigation: overriddenNav,
        works: WORKS,
        sourceLocale: 'zh-CN',
        initialView: 'board',
      }),
    );
    // 白板卡片：标题栏干净无彩色右上角胶囊，顶部菜单页在卡脚显示「在导航」，孤岛页显示「暂无入口」+「放入顶栏」
    expect(boardHtml).not.toContain('psb-pages-health-pill');
    expect(boardHtml).not.toMatch(/<strong[^>]*>专题内页<\/strong><span[^>]*class="psb-badge/u);
    expect(boardHtml).toContain('专题内页');
    expect(boardHtml).toContain('在导航');
    expect(boardHtml).toContain('作品展列');
    expect(boardHtml).toContain('暂无入口');
    expect(boardHtml).toContain('data-psb="board-put-in-nav"');

    // 编辑视图：selectedPage 默认是首页（在 navPages 中），如果把首页移出排序第一（无首页场景），
    // index === 1 的非首页导航条目上移按钮不应 disabled
    const noHomePages = PAGES.filter((p) => p.kind !== 'home');
    const noHomeNav: ProjectView['navigation'] = [
      { pageId: 'P_INNER', label: { 'zh-CN': '专题内页' }, order: 0 },
      { pageId: 'P_GALLERY', label: { 'zh-CN': '作品展列' }, order: 1 },
    ];
    const noHomeHtml = renderToStaticMarkup(
      createElement(PagesPage, {
        client: createClientFixture(),
        pages: noHomePages,
        navigation: noHomeNav,
        works: WORKS,
        sourceLocale: 'zh-CN',
      }),
    );
    // 第 1 项（P_INNER）上移按钮禁用，第 2 项（P_GALLERY）上移按钮可用（不带 disabled）
    expect(noHomeHtml).toMatch(/<button[^>]*aria-label="上移 专题内页"[^>]*disabled=""/u);
    expect(noHomeHtml).not.toMatch(/<button[^>]*aria-label="上移 作品展列"[^>]*disabled/u);
    // 检查器对选中页 P_INNER（inNavigation=false 但在 navPages 中）应按 navPages 判定为顶部菜单页，不误报无入口警告
    expect(noHomeHtml).not.toContain('暂无其他页面或顶部菜单指向此页');

    // 对比有首页场景：第 2 项（P_INNER）紧跟首页之后，上移按钮应禁用
    const withHomeHtml = renderToStaticMarkup(
      createElement(PagesPage, {
        client: createClientFixture(),
        pages: PAGES,
        navigation: overriddenNav,
        works: WORKS,
        sourceLocale: 'zh-CN',
      }),
    );
    expect(withHomeHtml).toMatch(/<button[^>]*aria-label="上移 专题内页"[^>]*disabled=""/u);
  });

  it('extractBlockNamesFromCatalog 与 extractOutgoingLinksFromFrontmatter 按 BCP-47 同源回退解析名称与链接标签', () => {
    const catalogPayload = {
      families: [
        {
          blocks: [
            {
              blockId: 'hero',
              manifest: {
                name: { 'en-US': 'Hero US', 'ja-JP': 'ヒーロー', 'zh-Hant': '主視覺繁體' },
              },
            },
          ],
        },
      ],
      projectBlocks: [
        {
          blockId: 'custom-card',
          manifest: {
            name: { 'zh-Hans': '自定义卡片' },
          },
        },
      ],
    };
    expect(extractBlockNamesFromCatalog(catalogPayload, 'en')).toEqual({
      hero: 'Hero US',
      'custom-card': '自定义卡片',
    });
    expect(extractBlockNamesFromCatalog(catalogPayload, 'ja')).toEqual({
      hero: 'ヒーロー',
      'custom-card': '自定义卡片',
    });
    expect(extractBlockNamesFromCatalog(catalogPayload, 'zh-TW')).toEqual({
      hero: '主視覺繁體',
      'custom-card': '自定义卡片',
    });
    expect(extractBlockNamesFromCatalog(catalogPayload, 'zh-CN')['custom-card']).toBe('自定义卡片');

    const linkFm: Record<string, unknown> = {
      layout: {
        mode: 'blocks',
        blocks: [
          {
            instanceId: 'B1',
            blockId: 'hero',
            params: {},
            bindings: {
              cta: {
                type: 'links',
                entries: [
                  {
                    label: { 'en-US': 'Open US', 'ja-JP': '開く', 'zh-Hant': '前往頁面' },
                    target: { type: 'page', pageId: 'P_GALLERY' },
                  },
                ],
              },
            },
          },
        ],
      },
    };
    expect(extractOutgoingLinksFromFrontmatter(linkFm, PAGES, WORKS, 'en')[0]?.label).toBe(
      'Open US',
    );
    expect(extractOutgoingLinksFromFrontmatter(linkFm, PAGES, WORKS, 'ja')[0]?.label).toBe('開く');
    expect(extractOutgoingLinksFromFrontmatter(linkFm, PAGES, WORKS, 'zh-TW')[0]?.label).toBe(
      '前往頁面',
    );
  });

  it('C-04: computeBoardCurvePath reroutes around intervening cards when allRects is provided', () => {
    const leftCard = { x: 40, y: 140, width: 260, height: 180 };
    const middleCard = { x: 380, y: 140, width: 260, height: 180 };
    const rightCard = { x: 720, y: 140, width: 260, height: 180 };
    const routed = computeBoardCurvePath(leftCard, rightCard, 0, 1, [
      leftCard,
      middleCard,
      rightCard,
    ]);
    // Obstacle-avoiding corridor must route either above (y < 140) or below (y > 320) middleCard
    expect(routed.midY < middleCard.y || routed.midY > middleCard.y + middleCard.height).toBe(true);
    expect(routed.path).toContain('Q ');
  });

  it('C-04: multi-row 5-card demo layout has 0/8 curves intersecting any card (default & tight 32px gaps)', () => {
    interface Rect {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    }

    const sampleSvgPathPoints = (
      d: string,
    ): readonly { readonly x: number; readonly y: number }[] => {
      const tokens = d.match(/[MLCQ]|-?\d+(?:\.\d+)?/gu) ?? [];
      const pts: Array<{ readonly x: number; readonly y: number }> = [];
      let i = 0;
      let cx = 0;
      let cy = 0;
      const readNum = (): number => Number(tokens[i++] ?? 0);
      while (i < tokens.length) {
        const cmd = tokens[i++];
        if (cmd === 'M') {
          cx = readNum();
          cy = readNum();
          pts.push({ x: cx, y: cy });
        } else if (cmd === 'L') {
          const nx = readNum();
          const ny = readNum();
          const dist = Math.hypot(nx - cx, ny - cy);
          const steps = Math.max(2, Math.ceil(dist / 2));
          for (let s = 1; s <= steps; s += 1) {
            const t = s / steps;
            pts.push({ x: cx + (nx - cx) * t, y: cy + (ny - cy) * t });
          }
          cx = nx;
          cy = ny;
        } else if (cmd === 'Q') {
          const qx = readNum();
          const qy = readNum();
          const nx = readNum();
          const ny = readNum();
          for (let s = 1; s <= 16; s += 1) {
            const t = s / 16;
            const u = 1 - t;
            pts.push({
              x: u * u * cx + 2 * u * t * qx + t * t * nx,
              y: u * u * cy + 2 * u * t * qy + t * t * ny,
            });
          }
          cx = nx;
          cy = ny;
        } else if (cmd === 'C') {
          const c1x = readNum();
          const c1y = readNum();
          const c2x = readNum();
          const c2y = readNum();
          const nx = readNum();
          const ny = readNum();
          for (let s = 1; s <= 40; s += 1) {
            const t = s / 40;
            const u = 1 - t;
            pts.push({
              x: u * u * u * cx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * nx,
              y: u * u * u * cy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ny,
            });
          }
          cx = nx;
          cy = ny;
        }
      }
      return pts;
    };

    const assertZeroPiercing = (colStep: number): void => {
      const home: Rect = { x: 24, y: 176, width: 264, height: 640 };
      const street: Rect = { x: 24 + colStep, y: 176, width: 264, height: 280 };
      const arch: Rect = { x: 24 + colStep * 2, y: 176, width: 264, height: 240 };
      const nature: Rect = { x: 24 + colStep * 3, y: 176, width: 264, height: 300 };
      const about: Rect = { x: 24, y: 176 + 640 + 84, width: 264, height: 220 };
      const allRects: readonly Rect[] = [home, street, arch, nature, about];
      const edges: readonly { readonly from: Rect; readonly to: Rect }[] = [
        { from: home, to: street },
        { from: home, to: about },
        { from: home, to: street },
        { from: home, to: arch },
        { from: home, to: nature },
        { from: home, to: about },
        { from: street, to: about },
        { from: arch, to: nature },
      ];

      edges.forEach((edge, idx) => {
        const geom = computeBoardCurvePath(edge.from, edge.to, idx, edges.length, allRects);
        const pts = sampleSvgPathPoints(geom.path);
        // Ignore the immediate 2px start/end attachment touchpoints on the card borders
        const interiorPts = pts.slice(2, Math.max(2, pts.length - 2));
        for (const p of interiorPts) {
          for (const card of allRects) {
            const inside =
              p.x > card.x + 1 &&
              p.x < card.x + card.width - 1 &&
              p.y > card.y + 1 &&
              p.y < card.y + card.height - 1;
            expect(
              inside,
              `colStep=${colStep} edge#${idx} point (${p.x.toFixed(1)},${p.y.toFixed(1)}) pierced card (${card.x},${card.y},${card.width}x${card.height}) path=${geom.path}`,
            ).toBe(false);
          }
        }
      });
    };

    assertZeroPiercing(316);
    assertZeroPiercing(296);
  });

  it('A-17 & B-08: 6 Editor toolbar <Tooltip> buttons omit duplicate native title= and JA enums omit raw arrows', () => {
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: {
          status: 'ready',
          draft: {
            title: '首页',
            intro: '',
            introLocales: {},
            withdrawn: false,
            modules: [],
            layout: {
              mode: 'blocks',
              chrome: { navigation: 'auto', footer: 'auto' },
              blocks: [],
            },
          },
          saved: {
            title: '首页',
            intro: '',
            introLocales: {},
            withdrawn: false,
            modules: [],
            layout: {
              mode: 'blocks',
              chrome: { navigation: 'auto', footer: 'auto' },
              blocks: [],
            },
          },
          saving: false,
          outcome: null,
        },
        options: {
          pageId: 'P_HOME',
          locale: 'zh-CN',
          pages: PAGES,
          works: WORKS,
          collections: [],
          assets: [],
        },
        blocks: [],
        compositions: [],
        catalogStatus: 'ready',
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );

    for (const id of [
      'device-toggle-desktop',
      'device-toggle-tablet',
      'device-toggle-mobile',
      'editor-preview-toggle',
      'editor-undo',
      'editor-redo',
    ]) {
      const btnMatch = html.match(new RegExp(`<button[^>]*data-psb="${id}"[^>]*>`, 'u'));
      expect(btnMatch, `missing button ${id}`).not.toBeNull();
      expect(btnMatch![0]).toContain('aria-label=');
      expect(btnMatch![0]).not.toContain(' title=');
    }

    for (const key of ['tl-br', 'tr-bl', 'warm-to-cool', 'cool-to-warm']) {
      const jaLabel = friendlyEnumLabel(key, 'ja');
      expect(jaLabel).not.toContain('→');
      expect(jaLabel).toContain('から');
    }
  });

  it('resolveBoardDropTargetCardId prefers geometric hit-testing under pointer capture over retargeted source dot', () => {
    const makeHitEl = (cardId: string | null) => ({
      closest: (selector: string) =>
        selector === '[data-board-card-id]' && cardId !== null
          ? { getAttribute: (name: string) => (name === 'data-board-card-id' ? cardId : null) }
          : null,
    });

    // Real browser pointer capture: event.target is retargeted to source card A's anchor dot,
    // while pointer is released over card B (possibly underneath an SVG overlay).
    const hitUnderOverlay = resolveBoardDropTargetCardId({
      clientX: 480,
      clientY: 220,
      rawTarget: makeHitEl('P_HOME'),
      doc: {
        elementsFromPoint: () => [makeHitEl(null), makeHitEl('P_GALLERY'), makeHitEl('P_HOME')],
      },
    });
    expect(hitUnderOverlay).toBe('P_GALLERY');

    // Fallback to elementFromPoint when elementsFromPoint is unavailable.
    const hitSingle = resolveBoardDropTargetCardId({
      clientX: 480,
      clientY: 220,
      rawTarget: makeHitEl('P_HOME'),
      doc: {
        elementFromPoint: () => makeHitEl('P_INNER'),
      },
    });
    expect(hitSingle).toBe('P_INNER');

    // Non-finite coordinates skip geometry lookup safely and fall back to rawTarget.
    const nonFinite = resolveBoardDropTargetCardId({
      clientX: Number.NaN,
      clientY: 220,
      rawTarget: makeHitEl('P_GALLERY'),
      doc: {
        elementsFromPoint: () => {
          throw new Error('should not be called for NaN coordinates');
        },
      },
    });
    expect(nonFinite).toBe('P_GALLERY');
  });

  it('readBoardPositions drops non-finite cached coordinates and clamps valid ones', () => {
    const prevWindow = globalThis.window;
    const store = new Map<string, string>();
    store.set(
      'psb.board.layout.v1.demo:site',
      JSON.stringify({
        P_VALID: { x: 240.6, y: 4 },
        P_BAD_STR: { x: '120', y: 180 },
        P_NULL: { x: null, y: 100 },
      }),
    );
    (globalThis as unknown as { window: { localStorage: Storage } }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
        clear: () => void store.clear(),
        key: () => null,
        length: 1,
      },
    };
    try {
      expect(readBoardPositions('demo:site')).toEqual({
        P_VALID: { x: 241, y: 12 },
      });
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        globalThis.window = prevWindow;
      }
    }
  });
});
