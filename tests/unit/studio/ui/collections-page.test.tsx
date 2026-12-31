/**
 * 合集管理单测（1:1 原型重构版 `#view-collections` + 纯函数模型）。
 *
 * 验收主轴：
 * - 树模型与防成环：`treeRows`、`filterVisibleTreeRows`、`reparentOptions`、`canReparentTo`、
 *   `descendantIds`、`swapSiblings`、`workLabel`、`defaultSelectedCollectionId`；
 * - 布局骨架：`.collections-wrap` 双栏（`.col-sidebar` `+ 新建` / 树 / `未归类作品` + `.col-main`
 *   `添加作品` / `管理 ▾` / `.col-works-grid` / `.col-unassigned-grid`）；
 * - 弹窗与菜单（新建 / 重命名 / 换父 / 多选作品 / 删除确认）在真实交互中走原生 `<dialog class="modal-dialog">`
 *   与 Base UI `Menu.Portal`，SSR 静态渲染不提前输出关闭态 `<dialog>`，这里同步校验树/主区按钮、
 *   禁用边界、失败提示条（`role="alert"`）、只读锁定（`readOnly`）以及 `TopicAssignmentPanel`。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import {
  CollectionsPage,
  TopicAssignmentPanel,
} from '../../../../apps/studio/src/ui/features/collections/CollectionsPage.js';
import { CollectionsView } from '../../../../apps/studio/src/ui/features/collections/CollectionsView.js';
import type { CollectionsViewProps } from '../../../../apps/studio/src/ui/features/collections/CollectionsView.js';
import {
  canReparentTo,
  defaultSelectedCollectionId,
  descendantIds,
  reorderWorkInList,
  reparentOptions,
  swapSiblings,
  treeRows,
  workLabel,
} from '../../../../apps/studio/src/ui/features/collections/collections-model.js';
import type {
  AssetSummaryView,
  CollectionSummaryView,
  WorkSummaryView,
} from '../../../../apps/studio/src/ui/data/types.js';
import { StudioClientContext } from '../../../../apps/studio/src/ui/data/context.js';
import { errorKindLabels, zhCNMessages } from '../../../../apps/studio/src/ui/app/messages.js';
import { createClientFixture } from './client-fixture.js';
import { withImageStore } from './image-store-fixture.js';

const TEXT = zhCNMessages.collections;

const ROOT_A = '01JCQK5M7N9P2R4T6V8W0X2ZA1';
const CHILD_B = '01JCQK5M7N9P2R4T6V8W0X2ZB2';
const CHILD_C = '01JCQK5M7N9P2R4T6V8W0X2ZC3';
const ROOT_D = '01JCQK5M7N9P2R4T6V8W0X2ZD4';
const WORK_1 = '01JCQK5M7N9P2R4T6V8W0X2ZW1';
const WORK_2 = '01JCQK5M7N9P2R4T6V8W0X2ZW2';
const WORK_3 = '01JCQK5M7N9P2R4T6V8W0X2ZW3';
const WORK_4 = '01JCQK5M7N9P2R4T6V8W0X2ZW4';

const COLLECTIONS: readonly CollectionSummaryView[] = [
  {
    id: ROOT_A,
    parentId: null,
    name: '山野合集',
    order: 0,
    memberCount: 2,
    workIds: [WORK_1, WORK_2],
  },
  { id: CHILD_B, parentId: ROOT_A, name: '河岸子集', order: 0, memberCount: 0, workIds: [] },
  { id: CHILD_C, parentId: ROOT_A, name: '溪流子集', order: 1, memberCount: 1, workIds: [WORK_3] },
  { id: ROOT_D, parentId: null, name: '街拍合集', order: 1, memberCount: 0, workIds: [] },
];

const WORKS = [
  { id: WORK_1, title: '山径八帧' },
  { id: WORK_2, title: '旷野独帧' },
  { id: WORK_3, title: '溪涧长曝' },
];

function baseProps(overrides: Partial<CollectionsViewProps> = {}): CollectionsViewProps {
  return {
    rows: treeRows(COLLECTIONS),
    works: WORKS,
    selectedId: null,
    onSelect: () => undefined,
    createName: '新合集',
    onCreateNameChange: () => undefined,
    createParentId: '',
    onCreateParentChange: () => undefined,
    createParentOptions: COLLECTIONS.map((collection) => ({
      id: collection.id,
      name: collection.name,
    })),
    onCreate: () => undefined,
    creating: false,
    createError: null,
    selected: null,
    renameDraft: '',
    onRenameDraftChange: () => undefined,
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
    ...overrides,
  };
}

function renderView(props: CollectionsViewProps): string {
  return renderToStaticMarkup(createElement(CollectionsView, props));
}

/** 选中「山野合集」的详情态。 */
function selectedOverrides(): Partial<CollectionsViewProps> {
  return {
    selectedId: ROOT_A,
    selected: {
      id: ROOT_A,
      name: '山野合集',
      parentId: null,
      parentName: null,
      workIds: [WORK_1, WORK_2],
    },
    renameDraft: '山野合集',
    reparentDraft: '',
    createParentOptions: [],
    onRemoveWork: () => undefined,
    onMoveWork: () => undefined,
  };
}

/** 取带某个 data-psb 钩子的开标签（断言 disabled 等属性用，避免全局计数脆弱）。 */
function tagsWithHook(html: string, hook: string): readonly string[] {
  return [...html.matchAll(new RegExp(`<[^>]*data-psb="${hook}"[^>]*>`, 'g'))].map(
    (match) => match[0],
  );
}

function isDisabled(html: string, hook: string): boolean {
  return tagsWithHook(html, hook).some((tag) => tag.includes('disabled'));
}

describe('树（treeRows：同级按 order、子级缩进、上移下移按相邻可用）', () => {
  it('摊平顺序 = 父在前子在后、同级按 order 升序；深度 = 距根层数', () => {
    const rows = treeRows(COLLECTIONS);
    expect(rows.map((row) => row.collection.id)).toEqual([ROOT_A, CHILD_B, CHILD_C, ROOT_D]);
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 1, 0]);
  });

  it('上移/下移可用性来自同级内的位置：首行无上移、末行无下移', () => {
    const rows = treeRows(COLLECTIONS);
    // B、C 是 A 的两个孩子：B 无上移、C 无下移；A、D 各是所在同级的唯一+首行。
    expect(rows.map((row) => [row.canMoveUp, row.canMoveDown])).toEqual([
      [false, true],
      [false, true],
      [true, false],
      [true, false],
    ]);
  });

  it('孤儿（parentId 指向不存在的合集）按根级追加，树不断臂', () => {
    const orphan: CollectionSummaryView = {
      id: ROOT_D,
      parentId: '01JCQK5M7N9P2R4T6V8W0X2ZZZ',
      name: '街拍合集',
      order: 1,
      memberCount: 0,
      workIds: [],
    };
    const rows = treeRows([
      COLLECTIONS[0] as CollectionSummaryView,
      COLLECTIONS[1] as CollectionSummaryView,
      orphan,
    ]);
    expect(rows.map((row) => row.collection.id)).toEqual([ROOT_A, CHILD_B, ROOT_D]);
    expect(rows[2]?.depth).toBe(0);
  });

  it('父子成环时不死循环：环上的合集按根级各挂一次', () => {
    const x: CollectionSummaryView = {
      id: ROOT_A,
      parentId: CHILD_B,
      name: '山野合集',
      order: 0,
      memberCount: 2,
      workIds: [],
    };
    const y: CollectionSummaryView = {
      id: CHILD_B,
      parentId: ROOT_A,
      name: '河岸子集',
      order: 0,
      memberCount: 0,
      workIds: [],
    };
    const rows = treeRows([x, y]);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.depth === 0)).toBe(true);
  });
});

describe('换父的环拦截（reparentOptions / canReparentTo）', () => {
  it('候选 = 除自己与自己后代之外的全部合集（按树行顺序）', () => {
    expect(reparentOptions(COLLECTIONS, ROOT_A)).toEqual([{ id: ROOT_D, name: '街拍合集' }]);
    // B 的后代为空（C 是兄弟不是孩子）：候选含 A、C、D。
    expect(reparentOptions(COLLECTIONS, CHILD_B)).toEqual([
      { id: ROOT_A, name: '山野合集' },
      { id: CHILD_C, name: '溪流子集' },
      { id: ROOT_D, name: '街拍合集' },
    ]);
  });

  it('canReparentTo：自己与自己的后代为 false，根级与旁支为 true', () => {
    expect(canReparentTo(COLLECTIONS, ROOT_A, null)).toBe(true);
    expect(canReparentTo(COLLECTIONS, ROOT_A, ROOT_A)).toBe(false);
    expect(canReparentTo(COLLECTIONS, ROOT_A, CHILD_C)).toBe(false);
    expect(canReparentTo(COLLECTIONS, CHILD_B, ROOT_A)).toBe(true);
    expect(canReparentTo(COLLECTIONS, CHILD_B, ROOT_D)).toBe(true);
    // 候选里没有的 id（不存在/非 ULID）也拦住：容器不会发出这种补丁。
    expect(canReparentTo(COLLECTIONS, CHILD_B, '01JCQK5M7N9P2R4T6V8W0XZZZ')).toBe(false);
  });

  it('descendantIds：不含自己，含全部直接与间接下级', () => {
    expect(descendantIds(COLLECTIONS, ROOT_A)).toEqual(new Set([CHILD_B, CHILD_C]));
    expect(descendantIds(COLLECTIONS, CHILD_C)).toEqual(new Set([]));
  });

  it('选中合集渲染「管理」入口，关闭态换父 <dialog> Portal 不进 SSR（由 reparentOptions 守住候选）', () => {
    const html = renderView(
      baseProps({
        ...selectedOverrides(),
        reparentOptions: reparentOptions(COLLECTIONS, ROOT_A),
      }),
    );
    expect(html).toContain('data-psb="collection-manage-btn"');
    expect(isDisabled(html, 'collection-manage-btn')).toBe(false);
    expect(html).not.toContain('data-psb="collection-reparent-dialog"');
  });
});

describe('顺序（swapSiblings：只与相邻同级交换）', () => {
  it('相邻交换返回两条 order 补丁；边界返回空数组', () => {
    expect(swapSiblings(COLLECTIONS, CHILD_B, 'down')).toEqual([
      { id: CHILD_B, order: 1 },
      { id: CHILD_C, order: 0 },
    ]);
    expect(swapSiblings(COLLECTIONS, CHILD_C, 'up')).toEqual([
      { id: CHILD_C, order: 0 },
      { id: CHILD_B, order: 1 },
    ]);
    expect(swapSiblings(COLLECTIONS, CHILD_B, 'up')).toEqual([]);
    expect(swapSiblings(COLLECTIONS, CHILD_C, 'down')).toEqual([]);
    expect(swapSiblings(COLLECTIONS, ROOT_D, 'down')).toEqual([]);
    expect(swapSiblings(COLLECTIONS, ROOT_A, 'up')).toEqual([]);
    expect(swapSiblings(COLLECTIONS, '01JCQK5M7N9P2R4T6V8W0XZZZ', 'up')).toEqual([]);
  });
});

describe('视图骨架（.collections-wrap / .col-sidebar / .col-main）', () => {
  it('双栏布局：.collections-wrap 含 .col-sidebar（+ 新建 / 树）与 .col-main，不含旧 PageHeader/SurfaceCard', () => {
    const html = renderView(baseProps());
    expect(html).toContain('class="collections-wrap"');
    expect(html).toContain('data-psb="collections-page"');
    expect(html).toContain('class="col-sidebar"');
    expect(html).toContain('data-psb="collection-new-open"');
    expect(html).toContain('<span>新建</span>');
    expect(html).toContain('data-psb="collection-tree"');
    expect(html).toContain('class="col-main"');
    expect(html).toContain('data-psb="collection-detail"');
    expect(html).toContain(TEXT.heading);
    expect(html).toContain(TEXT.detailEmpty);
    expect(html.indexOf('col-sidebar')).toBeLessThan(html.indexOf('col-main'));
    expect(html).not.toContain('data-psb="page-header"');
    expect(html).not.toContain('data-psb="surface-card"');

    // 有未归类作品时侧栏底部展示「未归类作品」入口与计数
    const withUnassigned = renderView(
      baseProps({ works: [...WORKS, { id: WORK_4, title: '未归类作品一' }] }),
    );
    expect(withUnassigned).toContain('data-psb="collection-unassigned-entry"');
    expect(withUnassigned).toContain('未归类作品');
  });

  it('树按摊平顺序渲染；深度落在 data-depth；选中行金边与 aria-current 标记唯一', () => {
    const html = renderView(baseProps({ selectedId: CHILD_B }));
    const order = ['山野合集', '河岸子集', '溪流子集', '街拍合集'].map((name) =>
      html.indexOf(name),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    const rows = tagsWithHook(html, 'collection-row');
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => /data-depth="(\d+)"/.exec(row)?.[1])).toEqual(['0', '1', '1', '0']);
    expect(rows.filter((row) => row.includes('data-selected="true"'))).toHaveLength(1);
    expect(html.split('aria-pressed="true"').length - 1).toBe(1);
    expect(html.split('aria-current="true"').length - 1).toBe(1);

    const unselected = renderView(baseProps());
    expect(unselected).not.toContain('data-selected="true"');
    expect(unselected).not.toContain('aria-current="true"');
  });

  it('分支折叠隐藏下级节点（aria-expanded="false"），且作品网格首尾调序按钮按边界禁用', () => {
    const collapsed = renderView(
      baseProps({
        ...selectedOverrides(),
        collapsedIds: new Set([ROOT_A]),
      }),
    );
    expect(collapsed).toContain('data-psb="collection-fold"');
    expect(collapsed).toContain('aria-expanded="false"');
    // 河岸子集在树上被折叠隐藏（主区子合集筛选条仍在，树行只剩根级 2 行）
    expect(tagsWithHook(collapsed, 'collection-row')).toHaveLength(2);

    const html = renderView(baseProps(selectedOverrides()));
    const prevMatches = [...html.matchAll(/<button[^>]*aria-label="向前移 [^"]*"[^>]*>/g)].map(
      (m) => m[0],
    );
    const nextMatches = [...html.matchAll(/<button[^>]*aria-label="向后移 [^"]*"[^>]*>/g)].map(
      (m) => m[0],
    );
    expect(prevMatches.map((tag) => tag.includes('disabled'))).toEqual([true, false]);
    expect(nextMatches.map((tag) => tag.includes('disabled'))).toEqual([false, true]);
  });

  it('空合集列表给空态；+ 新建按钮可用，readOnly 时禁用新建并隐藏空态创建入口', () => {
    const empty = renderView(baseProps({ rows: [], createName: '' }));
    expect(empty).toContain('data-psb="collection-tree-empty"');
    expect(empty).toContain(TEXT.emptyTitle);
    expect(empty).toContain(TEXT.emptyDescription);
    expect(empty).toContain('data-psb="collection-new-open"');
    expect(isDisabled(empty, 'collection-new-open')).toBe(false);
    // 有未归类作品时仍展示侧栏入口
    expect(empty).toContain('data-psb="collection-unassigned-entry"');

    const emptyReadOnly = renderView(baseProps({ rows: [], readOnly: true }));
    expect(emptyReadOnly).toContain('data-psb="collections-readonly"');
    expect(isDisabled(emptyReadOnly, 'collection-new-open')).toBe(true);
    expect(emptyReadOnly).not.toContain('<span>新建合集</span>');
  });

  it('关闭态的新建 / 重命名 / 换父原生 <dialog> Portal 不提前输出到 SSR', () => {
    const html = renderView(baseProps(selectedOverrides()));
    expect(html).not.toContain('data-psb="collection-create-dialog"');
    expect(html).not.toContain('data-psb="collection-rename-dialog"');
    expect(html).not.toContain('data-psb="collection-reparent-dialog"');
  });
});

describe('视图（选中详情 / 作品网格 / 未归类 / 只读与失败提示 / 删除）', () => {
  it('选中合集：渲染 .col-works-grid、移出按钮与下级子合集汇总；空子合集给空态提示', () => {
    const mountain = renderView(baseProps(selectedOverrides()));
    expect(mountain).toContain('<h1 class="col-title">山野合集</h1>');
    expect(mountain).toContain('3 件');
    expect(mountain).toContain('包含 2 个子合集');
    expect(mountain).toContain('data-psb="collection-add-works"');
    expect(mountain).toContain('<span>添加作品</span>');
    expect(mountain).toContain('data-psb="collection-manage-btn"');
    expect(mountain).toContain('col-subchips-bar');
    expect(mountain).toContain('全部汇总');
    expect(mountain).toContain('data-psb="collection-works-grid"');
    expect(mountain).toContain('data-psb="collection-work-item"');
    expect(mountain).toContain('data-psb="collection-work-remove"');
    expect(mountain).toContain('山径八帧');
    expect(mountain).toContain('旷野独帧');
    expect(mountain).toContain('溪涧长曝');
    expect(mountain).not.toContain(TEXT.worksEmpty);

    const riverside = renderView(
      baseProps({
        selectedId: CHILD_B,
        selected: {
          id: CHILD_B,
          name: '河岸子集',
          parentId: ROOT_A,
          parentName: '山野合集',
          workIds: [],
        },
        createParentOptions: [],
      }),
    );
    expect(riverside).toContain('data-psb="collection-crumb-parent"');
    expect(riverside).not.toContain('隶属「山野合集」');
    expect(riverside).toContain('data-psb="collection-works-empty"');
    expect(riverside).toContain(TEXT.worksEmpty);
    expect(riverside).toContain('data-psb="collection-empty-add"');
  });

  it('workLabel：works 列表有标题给标题，没有回落显示 id 原样', () => {
    expect(workLabel(WORKS, WORK_1)).toBe('山径八帧');
    expect(workLabel(WORKS, '01JCQK5M7N9P2R4T6V8W0XZZZ')).toBe('01JCQK5M7N9P2R4T6V8W0XZZZ');
  });

  it('未归类作品视图：展示 .col-unassigned-grid 与快速归入下拉，readOnly / opSaving 时禁用', () => {
    const props = baseProps({
      selectedId: '__unassigned__',
      works: [...WORKS, { id: WORK_4, title: '未归类作品一' }],
      onQuickAssignWork: () => Promise.resolve(true),
    });
    const html = renderView(props);
    expect(html).toContain('data-psb="collection-unassigned-entry"');
    expect(
      tagsWithHook(html, 'collection-unassigned-entry').some((tag) =>
        tag.includes('aria-current="true"'),
      ),
    ).toBe(true);
    expect(html).toContain('data-psb="collection-unassigned-grid"');
    expect(html).toContain('data-psb="collection-unassigned-card"');
    expect(html).toContain('未归类作品一');
    expect(html).toContain('data-psb="collection-quick-assign"');
    expect(tagsWithHook(html, 'collection-quick-assign')[0]).toContain('role="combobox"');
    expect(html).toContain('归入合集…');
    expect(isDisabled(html, 'collection-quick-assign')).toBe(false);

    const roHtml = renderView({ ...props, readOnly: true });
    expect(roHtml).toContain('data-psb="collections-readonly"');
    expect(isDisabled(roHtml, 'collection-quick-assign')).toBe(true);

    const savingHtml = renderView({ ...props, opSaving: true });
    expect(isDisabled(savingHtml, 'collection-quick-assign')).toBe(true);
  });

  it('readOnly 与 opSaving 正确禁用主区写入按钮，失败结局条以 role="alert" 展示', () => {
    const readOnlyHtml = renderView(
      baseProps({
        ...selectedOverrides(),
        readOnly: true,
      }),
    );
    expect(readOnlyHtml).toContain('data-psb="collections-readonly"');
    expect(readOnlyHtml).toContain('role="status"');
    expect(isDisabled(readOnlyHtml, 'collection-new-open')).toBe(true);
    expect(isDisabled(readOnlyHtml, 'collection-add-works')).toBe(true);
    expect(isDisabled(readOnlyHtml, 'collection-manage-btn')).toBe(true);
    expect(readOnlyHtml).not.toContain('data-psb="collection-work-remove"');

    const savingHtml = renderView(baseProps({ ...selectedOverrides(), opSaving: true }));
    expect(isDisabled(savingHtml, 'collection-add-works')).toBe(true);
    expect(savingHtml).not.toContain('data-psb="collection-work-remove"');

    const emptySavingHtml = renderView(
      baseProps({
        selectedId: CHILD_B,
        selected: {
          id: CHILD_B,
          name: '河岸子集',
          parentId: ROOT_A,
          parentName: '山野合集',
          workIds: [],
        },
        opSaving: true,
      }),
    );
    expect(isDisabled(emptySavingHtml, 'collection-empty-add')).toBe(true);

    const failed = renderView(
      baseProps({
        ...selectedOverrides(),
        outcome: { kind: 'failed', errorKind: 'precondition' },
      }),
    );
    expect(failed).toContain(TEXT.saveFailed);
    expect(failed).toContain(errorKindLabels.precondition);
    expect(failed).toContain('role="alert"');
  });

  it('删除：idle 下「管理」可点且确认框 Portal 不进 SSR；readOnly 时禁用「管理」', () => {
    const idle = renderView(baseProps(selectedOverrides()));
    expect(isDisabled(idle, 'collection-manage-btn')).toBe(false);
    expect(idle).not.toContain(TEXT.deleteConfirm);
    expect(idle).not.toContain('data-psb="collection-delete-dialog"');

    const readOnlyArmed = renderView(
      baseProps({ ...selectedOverrides(), readOnly: true, deleteState: { phase: 'armed' } }),
    );
    expect(isDisabled(readOnlyArmed, 'collection-manage-btn')).toBe(true);
    expect(readOnlyArmed).not.toContain('data-psb="collection-delete-dialog"');
  });

  it('删除被拦：仍有下级时 children 翻成名称回显，给取消入口', () => {
    const blocked = renderView(
      baseProps({
        ...selectedOverrides(),
        deleteState: {
          phase: 'failed',
          errorKind: 'precondition',
          children: [CHILD_B, CHILD_C],
        },
      }),
    );
    expect(blocked).toContain(TEXT.deleteBlocked);
    expect(blocked).toContain(TEXT.deleteChildren.replace('{names}', '河岸子集、溪流子集'));
    expect(blocked).toContain('data-psb="collection-delete-cancel"');
    expect(blocked).toContain('role="alert"');
  });

  it('删除被页面 follow 引用：换 referenced 文案并回显引用文件', () => {
    const blockedByPage = renderView(
      baseProps({
        ...selectedOverrides(),
        deleteState: {
          phase: 'failed',
          errorKind: 'precondition',
          paths: ['content/pages/p2.md'],
        },
      }),
    );
    expect(blockedByPage).toContain(TEXT.deleteBlockedReferenced);
    expect(blockedByPage).toContain(
      TEXT.deleteReferencedPaths.replace('{paths}', 'content/pages/p2.md'),
    );
    expect(blockedByPage).not.toContain(TEXT.deleteBlocked);
  });
});

describe('CollectionsPage 默认首项选中与缩略图网格加入合集', () => {
  it('defaultSelectedCollectionId：有合集时自动选中树首项，空集合返回 null', () => {
    expect(defaultSelectedCollectionId(COLLECTIONS)).toBe(ROOT_A);
    expect(defaultSelectedCollectionId([])).toBeNull();
  });

  it('CollectionsPage 容器初渲即默认选中首个合集并展示 .col-works-grid；无合集但有作品时默认展示未归类作品', () => {
    const fullWorks: readonly WorkSummaryView[] = [
      { id: WORK_1, kind: 'series', title: '山径八帧', badge: 'idle', coverAssetId: null },
      { id: WORK_2, kind: 'single', title: '旷野独帧', badge: 'idle', coverAssetId: null },
      { id: WORK_3, kind: 'single', title: '溪涧长曝', badge: 'idle', coverAssetId: null },
    ];
    const assets: readonly AssetSummaryView[] = [
      {
        id: '01JCQK5M7N9P2R4T6V8W0X2ZA9',
        path: 'assets/originals/a9.jpg',
        mime: 'image/jpeg',
        width: 1200,
        height: 800,
        sha256: 'a'.repeat(64),
        title: '山径 09',
      },
    ];
    const html = renderToStaticMarkup(
      withImageStore(
        createElement(
          StudioClientContext.Provider,
          { value: createClientFixture() },
          createElement(CollectionsPage, {
            collections: COLLECTIONS,
            works: fullWorks,
            assets,
          }),
        ),
      ),
    );
    expect(html).toContain('class="collections-wrap"');
    expect(html).toContain('data-psb="collection-detail"');
    expect(html).not.toContain(TEXT.detailEmpty);
    expect(html).toContain('data-selected="true"');
    expect(html).toContain('<h1 class="col-title">山野合集</h1>');
    expect(html).toContain('data-psb="collection-add-works"');
    expect(html).toContain('data-psb="collection-manage-btn"');
    expect(html).toContain('data-psb="collection-works-grid"');
    expect(html).toContain('山径八帧');
    expect(html).toContain('旷野独帧');
    expect(html).toContain('溪涧长曝');
    expect(html).toContain('data-psb="collection-work-remove"');

    // 空合集列表但有作品时，自动落入「未归类作品」视图
    const emptyColHtml = renderToStaticMarkup(
      withImageStore(
        createElement(
          StudioClientContext.Provider,
          { value: createClientFixture() },
          createElement(CollectionsPage, {
            collections: [],
            works: fullWorks,
            assets,
          }),
        ),
      ),
    );
    expect(emptyColHtml).toContain('data-psb="collection-unassigned-entry"');
    expect(
      tagsWithHook(emptyColHtml, 'collection-unassigned-entry').some((tag) =>
        tag.includes('aria-current="true"'),
      ),
    ).toBe(true);
    expect(emptyColHtml).toContain('data-psb="collection-unassigned-grid"');
  });

  it('TopicAssignmentPanel：缩略图网格展示「已归类」标记，readOnly 时禁用卡片与提交按钮', () => {
    const assetId = '01JCQK5M7N9P2R4T6V8W0X2ZA9';
    const fullWorks: readonly WorkSummaryView[] = [
      { id: WORK_1, kind: 'single', title: '山径八帧', badge: 'idle', coverAssetId: assetId },
      { id: WORK_2, kind: 'single', title: '旷野独帧', badge: 'idle', coverAssetId: null },
    ];
    const assets: readonly AssetSummaryView[] = [
      {
        id: assetId,
        path: 'assets/originals/a9.jpg',
        mime: 'image/jpeg',
        width: 1200,
        height: 800,
        sha256: 'a'.repeat(64),
        title: '山径 09',
      },
    ];
    const html = renderToStaticMarkup(
      withImageStore(
        createElement(
          StudioClientContext.Provider,
          { value: createClientFixture() },
          createElement(TopicAssignmentPanel, {
            collectionId: ROOT_A,
            assignedWorkIds: [WORK_1],
            assets,
            works: fullWorks,
          }),
        ),
      ),
    );
    expect(html).toContain('data-psb="collection-assignment-grid"');
    expect(html).toContain('data-psb="collection-assignment-card"');
    expect(html).toContain('data-psb="collection-assigned-badge"');
    expect(html).toContain('已归类');
    expect(isDisabled(html, 'collection-assign-submit')).toBe(true);

    const roHtml = renderToStaticMarkup(
      withImageStore(
        createElement(
          StudioClientContext.Provider,
          { value: createClientFixture() },
          createElement(TopicAssignmentPanel, {
            collectionId: ROOT_A,
            assignedWorkIds: [WORK_1],
            assets,
            works: fullWorks,
            readOnly: true,
          }),
        ),
      ),
    );
    expect(
      tagsWithHook(roHtml, 'collection-assignment-card').every((tag) => tag.includes('disabled')),
    ).toBe(true);
    expect(isDisabled(roHtml, 'collection-assign-submit')).toBe(true);
  });

  it('reorderWorkInList：正确处理前插/后插，并拦截越界与无变化放置', () => {
    const base = [WORK_1, WORK_2, WORK_3] as const;
    expect(reorderWorkInList(base, WORK_3, WORK_1, 'before')).toEqual([WORK_3, WORK_1, WORK_2]);
    expect(reorderWorkInList(base, WORK_1, WORK_2, 'after')).toEqual([WORK_2, WORK_1, WORK_3]);
    expect(reorderWorkInList(base, WORK_1, WORK_2, 'before')).toBeNull();
    expect(reorderWorkInList(base, WORK_2, WORK_1, 'after')).toBeNull();
    expect(reorderWorkInList(base, WORK_1, WORK_1, 'before')).toBeNull();
    expect(reorderWorkInList(base, 'missing', WORK_1, 'before')).toBeNull();
    expect(reorderWorkInList([], WORK_1, WORK_2, 'before')).toBeNull();
  });

  it('CollectionsView 全页仅输出单个 h1 主标题，不出现重复弹窗 h1', () => {
    const html = renderView(baseProps(selectedOverrides()));
    expect(html.match(/<h1\b/gu)).toHaveLength(1);
    expect(html).toContain('<h1 class="col-title">山野合集</h1>');
  });

  it('NativeModalDialog 使用 useDialogFocus 闭环 Tab 焦点且保留不透明弹窗与 LightningCSS 兼容顺序', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../../../../');
    const viewSrc = fs.readFileSync(
      path.join(repoRoot, 'apps/studio/src/ui/features/collections/CollectionsView.tsx'),
      'utf8',
    );
    expect(viewSrc).toContain('useDialogFocus(dialogRef, props.open)');
    expect(viewSrc).toContain('useEscapeLayer(props.open, ESCAPE_LAYER_PRIORITY.modal');

    const pr3CssFiles = [
      'apps/studio/src/ui/styles/collections.css',
      'apps/studio/src/ui/styles/culling-protection.css',
      'apps/studio/src/ui/styles/import.css',
      'apps/studio/src/ui/styles/library.css',
      'apps/studio/src/ui/styles/overview.css',
      'apps/studio/src/ui/styles/works.css',
    ];
    for (const rel of pr3CssFiles) {
      const css = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(css, `${rel} must declare -webkit-backdrop-filter before backdrop-filter`).not.toMatch(
        /(?<![a-z-])backdrop-filter\s*:[^;{}]+;\s*-webkit-backdrop-filter\s*:/u,
      );
    }

    const cssSrc = fs.readFileSync(
      path.join(repoRoot, 'apps/studio/src/ui/styles/collections.css'),
      'utf8',
    );
    expect(cssSrc).toContain('dialog.modal-dialog.col-modal-dialog');
    expect(cssSrc).toContain('backdrop-filter: none');
    expect(cssSrc).toContain('var(--psb-surface-popover,');
  });
});
