/**
 * 导航编辑器（Wave 12 S2，ADR-0057 / D-196）：纯函数模型 + 页面 SSR。
 *
 * 模型覆盖：读入排序、跨多位移动、增删、label 更新与空键省略、补丁序号归一、
 * 脏标记与源语言 label 必填。SSR 覆盖：条目行（槽位 / 标题 / 地址 / S9 同口径
 * 语言页签）、未填标记与回退提示、从源语言复制、撤下条目提示、添加区置灰、
 * 空态文案与保存条。
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { NavigationPage } from '../../../../apps/studio/src/ui/routes/NavigationPage.js';
import {
  extractBlockNamesFromCatalog,
  extractOutgoingLinksFromFrontmatter,
  friendlyBlockFallbackLabel,
} from '../../../../apps/studio/src/ui/routes/pages-page-model.js';
import { createClientFixture } from './client-fixture.js';
import {
  addEntry,
  buildNavigationPatch,
  hasMissingSourceLabel,
  isNavigationDirty,
  moveEntryTo,
  readNavigationDraft,
  removeEntryAt,
  updateEntryLabel,
} from '../../../../apps/studio/src/ui/features/navigation/navigation-model.js';

const P1 = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const P2 = '01JD8Q2W3X4Y5Z6A7B8C9DP002';
const P3 = '01JD8Q2W3X4Y5Z6A7B8C9DP003';

const SOURCE = [
  { pageId: P2, label: { 'zh-CN': '展列' }, order: 2 },
  { pageId: P1, label: { 'zh-CN': '首页' }, order: 0 },
  { pageId: P3, label: { 'zh-CN': '关于' }, order: 1 },
];

describe('navigation-model：读入与排序', () => {
  it('按 order 升序读入；同 order 按出现顺序', () => {
    expect(readNavigationDraft(SOURCE).map((entry) => entry.pageId)).toEqual([P1, P3, P2]);
    const tied = readNavigationDraft([
      { pageId: P1, label: {}, order: 1 },
      { pageId: P2, label: {}, order: 1 },
    ]);
    expect(tied.map((entry) => entry.pageId)).toEqual([P1, P2]);
  });
});

describe('navigation-model：增删与移动', () => {
  it('moveEntryTo 跨多位移动（先摘再插）；越界与原位返回原数组', () => {
    const draft = readNavigationDraft(SOURCE);
    expect(moveEntryTo(draft, 2, 0).map((entry) => entry.pageId)).toEqual([P2, P1, P3]);
    expect(moveEntryTo(draft, 0, 2).map((entry) => entry.pageId)).toEqual([P3, P2, P1]);
    expect(moveEntryTo(draft, 1, 1)).toBe(draft);
    expect(moveEntryTo(draft, -1, 0)).toBe(draft);
    expect(moveEntryTo(draft, 0, 3)).toBe(draft);
  });

  it('addEntry 追加末尾，label 只种源语言 = 页面标题（不代写其它语言）', () => {
    const draft = readNavigationDraft(SOURCE);
    const next = addEntry(draft, P3, 'zh-CN', '关于');
    expect(next).toHaveLength(4);
    expect(next[3]).toEqual({ pageId: P3, label: { 'zh-CN': '关于' } });
  });

  it('removeEntryAt 删除指定条；越界原样返回', () => {
    const draft = readNavigationDraft(SOURCE);
    expect(removeEntryAt(draft, 1).map((entry) => entry.pageId)).toEqual([P1, P2]);
    expect(removeEntryAt(draft, 9)).toBe(draft);
  });
});

describe('navigation-model：label 与补丁', () => {
  it('updateEntryLabel 写一条语言键、其它键保留；同值返回原数组', () => {
    const draft = readNavigationDraft(SOURCE);
    const next = updateEntryLabel(draft, 0, 'en', 'Home');
    expect(next[0]?.label).toEqual({ 'zh-CN': '首页', en: 'Home' });
    expect(updateEntryLabel(draft, 0, 'zh-CN', '首页')).toBe(draft);
  });

  it('buildNavigationPatch：order 按下标归一，label 省略空串语言键', () => {
    const draft = updateEntryLabel(readNavigationDraft(SOURCE), 1, 'en', '');
    expect(buildNavigationPatch(draft)).toEqual([
      { pageId: P1, label: { 'zh-CN': '首页' }, order: 0 },
      { pageId: P3, label: { 'zh-CN': '关于' }, order: 1 },
      { pageId: P2, label: { 'zh-CN': '展列' }, order: 2 },
    ]);
    // 源语言留空且传入原标题回退表时，保存补丁自动回退到页面原标题
    const cleared = updateEntryLabel(draft, 0, 'zh-CN', '');
    expect(
      buildNavigationPatch(cleared, {
        sourceLocale: 'zh-CN',
        fallbackTitles: { [P1]: '首页原标题', [P2]: '展列', [P3]: '关于' },
      }),
    ).toEqual([
      { pageId: P1, label: { 'zh-CN': '首页原标题' }, order: 0 },
      { pageId: P3, label: { 'zh-CN': '关于' }, order: 1 },
      { pageId: P2, label: { 'zh-CN': '展列' }, order: 2 },
    ]);
  });

  it('hasMissingSourceLabel：源语言 label 为空串或缺失时为 true', () => {
    expect(hasMissingSourceLabel(readNavigationDraft(SOURCE), 'zh-CN')).toBe(false);
    expect(
      hasMissingSourceLabel(
        [
          { pageId: P1, label: { 'zh-CN': '' } },
          { pageId: P2, label: { en: 'x' } },
        ],
        'zh-CN',
      ),
    ).toBe(true);
  });

  it('isNavigationDirty：条目数 / 顺序 / label 任一变化即脏', () => {
    const draft = readNavigationDraft(SOURCE);
    expect(isNavigationDirty(draft, readNavigationDraft(SOURCE))).toBe(false);
    expect(isNavigationDirty(moveEntryTo(draft, 0, 1), draft)).toBe(true);
    expect(isNavigationDirty(updateEntryLabel(draft, 0, 'en', 'Home'), draft)).toBe(true);
    expect(isNavigationDirty(removeEntryAt(draft, 0), draft)).toBe(true);
    // 空串键与省略键在补丁形状下等价（保存归一后不再脏）
    const emptied = updateEntryLabel(
      [{ pageId: P1, label: { 'zh-CN': '首页', en: 'Home' } }],
      0,
      'en',
      '',
    );
    expect(isNavigationDirty(emptied, [{ pageId: P1, label: { 'zh-CN': '首页' } }])).toBe(true); // 草稿层面仍算不同（空串键存在）
  });
});

describe('NavigationPage 动线白板（Stage U4 renderToStaticMarkup）', () => {
  const PAGES = [
    {
      id: P1,
      kind: 'home',
      title: '首页',
      intro: {},
      parentId: null,
      order: 0,
      inNavigation: true,
      withdrawn: false,
    },
    {
      id: P2,
      kind: 'gallery',
      title: '展列',
      intro: {},
      parentId: null,
      order: 1,
      inNavigation: true,
      withdrawn: true,
    },
    {
      id: P3,
      kind: 'about',
      title: '关于',
      intro: {},
      parentId: null,
      order: 2,
      inNavigation: false,
      withdrawn: false,
    },
  ] as const;

  function render(props: Partial<Parameters<typeof NavigationPage>[0]> = {}): string {
    return renderToStaticMarkup(
      createElement(NavigationPage, {
        client: createClientFixture(),
        navigation: [
          { pageId: P1, label: { 'zh-CN': '首页' }, order: 0 },
          { pageId: P2, label: { 'zh-CN': '展列' }, order: 1 },
        ],
        pages: PAGES,
        addresses: { 'zh-CN': { [P1]: 'index', [P2]: 'portfolio' } },
        locales: ['zh-CN', 'en'],
        sourceLocale: 'zh-CN',
        locale: 'zh-CN',
        ...props,
      }),
    );
  }

  it('白板骨架：顶部导航 Hub + 虚线箭头 + 卡片标题区无彩色状态胶囊，彻底移除「全站入口通畅」胶囊', () => {
    const html = render();
    expect(html).toContain('data-psb="navigation-page"');
    expect(html).toContain('data-psb="flow-whiteboard"');
    expect(html).toContain('data-psb="board-nav-hub"');
    expect(html).toContain('psb-board-hub-edge');
    expect(html.match(/data-psb="board-card"/gu)).toHaveLength(3);
    expect(html).not.toContain('全站入口通畅');
    expect(html).not.toContain('psb-pages-health-pill');
    expect(html).not.toContain('psb-badge');
  });

  it('出边圆点与非页面标记：多链接出口渲染多个 anchor-dot，作品/外链/页内锚点渲染清晰文本标记', () => {
    const html = render({
      preloadedOutgoingByPageId: {
        [P1]: [
          {
            targetType: 'page',
            targetId: P3,
            label: '关于我',
            sourceLabel: '主视觉按钮',
            linkOrigin: 'links',
            blockInstanceId: 'B1',
            slotName: 'actions',
            entryIndex: 0,
          },
          {
            targetType: 'block-anchor',
            targetId: P3,
            anchorInstanceId: 'B9',
            label: '联系段',
            sourceLabel: '次按钮',
            linkOrigin: 'links',
            blockInstanceId: 'B1',
            slotName: 'actions',
            entryIndex: 1,
          },
          {
            targetType: 'work',
            targetId: 'W1',
            label: '山野单图',
            sourceLabel: '画廊',
            linkOrigin: 'works',
          },
          {
            targetType: 'external',
            url: 'https://example.com',
            label: '摄影笔记',
            sourceLabel: '导航按钮',
            linkOrigin: 'links',
          },
        ],
      },
    });
    expect(html.match(/data-psb="board-anchor-dot"/gu)).toHaveLength(2);
    expect(html).toContain('data-non-page-type="work"');
    expect(html).toContain('作品详情');
    expect(html).toContain('data-non-page-type="external"');
    expect(html).toContain('外部链接');
    expect(html).toContain('data-psb="board-edge-unlink"');
  });

  it('孤岛卡片标记与底栏入口：显示「暂无入口」与左下「放入顶栏」按钮，提供全站页脚与新建页面按钮', () => {
    const html = render();
    expect(html).toContain('is-orphan');
    expect(html).toContain('暂无入口');
    expect(html).toContain('data-psb="board-put-in-nav"');
    expect(html).toContain('data-psb="board-footer-open"');
    expect(html).toContain('data-psb="board-create-page"');
    expect(html).toContain('data-psb="board-tidy"');
  });

  it('只读锁保护：readOnly 为 true 时呈现只读提示横幅、禁用写按钮并移除连线改动入口', () => {
    const html = render({ readOnly: true });
    expect(html).toContain('data-readonly="true"');
    expect(html).toContain('当前只读');
    expect(html).toMatch(/data-psb="board-create-page"[^>]*disabled/u);
    expect(html).toMatch(/data-psb="board-footer-open"[^>]*disabled/u);
    expect(html).toMatch(/data-psb="board-put-in-nav"[^>]*disabled/u);
    expect(html).not.toContain('data-psb="board-edge-unlink"');
    expect(html).not.toContain('data-psb="board-anchor-dot-add"');
  });

  it('未命名板块链接出口：优先用目录人类名称，缺失时映射友好中文名而不裸露英文 blockId', () => {
    const names = extractBlockNamesFromCatalog(
      {
        families: [
          {
            blocks: [
              {
                blockId: 'fp/hero-banner',
                manifest: { name: { 'zh-CN': '大幅开场视觉', en: 'Opening Hero' } },
              },
            ],
          },
        ],
      },
      'zh-CN',
    );
    const links = extractOutgoingLinksFromFrontmatter(
      {
        layout: {
          mode: 'blocks',
          chrome: { navigation: 'auto', footer: 'auto' },
          blocks: [
            {
              source: 'design',
              instanceId: 'B1',
              blockId: 'fp/hero-banner',
              blockVersion: '1.0.0',
              variantId: 'default',
              params: {},
              bindings: {
                actions: {
                  type: 'links',
                  entries: [{ label: { 'zh-CN': '看作品' }, target: { type: 'page', pageId: P2 } }],
                },
              },
            },
            {
              source: 'design',
              instanceId: 'B2',
              blockId: 'custom/unknown-xyz',
              blockVersion: '1.0.0',
              variantId: 'default',
              params: {},
              bindings: {
                cta: {
                  type: 'links',
                  entries: [{ label: { 'zh-CN': '关于我' }, target: { type: 'page', pageId: P3 } }],
                },
              },
            },
          ],
        },
      },
      [
        {
          id: P1,
          kind: 'home',
          title: '首页',
          intro: {},
          withdrawn: false,
          inNavigation: true,
          parentId: null,
          order: 0,
        },
        {
          id: P2,
          kind: 'gallery',
          title: '展列',
          intro: {},
          withdrawn: false,
          inNavigation: true,
          parentId: null,
          order: 1,
        },
        {
          id: P3,
          kind: 'about',
          title: '关于',
          intro: {},
          withdrawn: false,
          inNavigation: false,
          parentId: null,
          order: 2,
        },
      ],
      [],
      'zh-CN',
      names,
    );
    expect(links.map((l) => l.sourceLabel)).toEqual(['大幅开场视觉', '页面区块']);
    expect(friendlyBlockFallbackLabel('fg/gallery-grid', 'zh-CN')).toBe('作品画廊');
    expect(friendlyBlockFallbackLabel('fg/gallery-grid', 'en')).toBe('Gallery section');
  });
});
