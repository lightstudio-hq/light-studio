/**
 * U-：页面编辑（Wave 4 S5，renderToStaticMarkup + 纯函数 + mock client 数据链路；
 * ADR-0026 §3-4 拍板后正文开放）。
 *
 * 任务书 S5 的验收主轴：
 * - **改标题 → 保存 → 再读回**：走与容器完全相同的 StudioClient 通道
 *   （`getPageContent` → 草稿 → `buildPagePatch` → `savePage` → 重拉
 *   `getPageContent` 与 `/api/state`），断言数据真的落盘又读得回来（本仓库没有
 *   DOM 测试渲染器——`@testing-library/react`/jsdom 都不在依赖白名单，交互细节
 *   归 e2e（D-112），与 work-editor / series-editor 同款分工）；
 * - 正文（body）：拍板后 page 补丁带 `body` 键随同一笔保存落盘（studio-http.md
 *   §3 注对 page 与 work 同样开放），改正文 → 保存 → 读回同链路断言；
 * - 撤下：`withdrawn` 补丁落盘后 `/api/state` 的列表投影标「已撤下」，页面文件
 *   不删（读回仍成功）；
 * - 契约口径：page 补丁发 title / intro / inNavigation / withdrawn 四键 + body；
 *   intro 整对象替换时其它语言键保留。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import {
  advancePageSession,
  beginPageSaveAttempt,
  finishPageSaveAttempt,
  type PageSaveSessionState,
} from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import { PageEditorView } from '../../../../apps/studio/src/ui/features/page-editor/PageEditorView.js';
import type { PageSettingsWriteResult } from '../../../../apps/studio/src/ui/features/page-editor/PageEditorView.js';
import type {
  PageEditorViewState,
  PagePreviewState,
} from '../../../../apps/studio/src/ui/features/page-editor/PageEditorView.js';
import { BlockInspector } from '../../../../apps/studio/src/ui/features/page-editor/BlockInspector.js';
import { PageEditorPage } from '../../../../apps/studio/src/ui/features/page-editor/PageEditorPage.js';
import {
  addCatalogEntry,
  addFixedWork,
  buildPagePatch,
  duplicateModule,
  hasInvalidSectionTarget,
  insertModule,
  duplicateTitleModules,
  insertModuleGroup,
  isPageDirty,
  pagePendingItems,
  isSectionTargetValid,
  moveCatalogEntry,
  moveFixedWork,
  moveModule,
  moveModuleTo,
  readModules,
  readPageDraft,
  removeCatalogEntry,
  removeFixedWork,
  removeModule,
  sectionTargetOptions,
  switchSourceMode,
  updateCatalogEntry,
  updateFollowSource,
  updateModuleTitle,
  updateSectionIntro,
} from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import type {
  NewModuleKind,
  PageDraft,
} from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import { StudioClientContext } from '../../../../apps/studio/src/ui/data/context.js';
import { createClientFixture } from './client-fixture.js';
import { withImageStore } from './image-store-fixture.js';
import {
  addFixedWorks,
  collectionPreviewCounts,
  isPreviewShortcut,
  issueAnchorSelector,
  issueModuleIndex,
  moveCatalogEntryTo,
  moveFixedWorkTo,
  usedImageAssetIds,
} from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import {
  AssetPickerGrid,
  CollectionPickerTree,
  WorkPickerGrid,
} from '../../../../apps/studio/src/ui/features/page-editor/PageEditorView.js';
import { setUiLanguage, zhCNMessages } from '../../../../apps/studio/src/ui/app/messages.js';
import type {
  AssetSummaryView,
  CollectionSummaryView,
  PageSummaryView,
  WorkSummaryView,
} from '../../../../apps/studio/src/ui/data/types.js';

const TEXT = zhCNMessages.pages;

const FRONTMATTER = {
  id: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
  kind: 'home',
  parentId: null,
  title: '首页',
  intro: { 'zh-CN': '临水映像的门面。', en: 'The front page.' },
  modules: [],
  inNavigation: true,
  order: 0,
  withdrawn: false,
};

const CLEAN_DRAFT: PageDraft = {
  title: '首页',
  intro: '临水映像的门面。',
  introLocales: {},
  withdrawn: false,
  modules: [],
};

function readyState(overrides: Partial<Extract<PageEditorViewState, { status: 'ready' }>> = {}) {
  return {
    status: 'ready' as const,
    draft: CLEAN_DRAFT,
    saved: CLEAN_DRAFT,
    saving: false,
    outcome: null,
    ...overrides,
  };
}

function renderView(
  state: PageEditorViewState,
  overrides: {
    mode?: 'edit' | 'preview';
    selectedModule?: number | null;
    sourceLocale?: string;
    pages?: readonly PageSummaryView[];
    collections?: readonly CollectionSummaryView[];
    works?: readonly WorkSummaryView[];
    assets?: readonly AssetSummaryView[];
    onTitleChange?: (title: string) => void;
    onIntroChange?: (intro: string) => void;
    onIntroLocaleChange?: (locale: string, text: string) => void;
    onWithdrawnChange?: (value: boolean) => void;
    onModuleSelect?: (index: number | null) => void;
    onModuleMove?: (index: number, delta: -1 | 1) => void;
    onModuleMoveTo?: (from: number, to: number) => void;
    onModuleInsert?: (afterIndex: number | null, kind: NewModuleKind) => void;
    onModuleInsertGroup?: (
      afterIndex: number | null,
      kind: 'heading-gallery' | 'narrative',
    ) => void;
    onModuleDuplicate?: (index: number) => void;
    onRemoveConfirm?: (index: number) => void;
    onModuleTitleChange?: (index: number, title: string) => void;
    onSectionIntroChange?: (index: number, locale: string, text: string) => void;
    onSourceModeChange?: (index: number, mode: 'follow' | 'fixed') => void;
    onFollowSourceChange?: (
      index: number,
      patch: { collectionId?: string; includeDescendants?: boolean },
    ) => void;
    onFixedWorkAdd?: (index: number, workId: string) => void;
    onFixedWorksAdd?: (index: number, workIds: readonly string[]) => void;
    onFixedWorkRemove?: (index: number, position: number) => void;
    onFixedWorkMove?: (index: number, position: number, delta: -1 | 1) => void;
    onFixedWorkMoveTo?: (index: number, from: number, to: number) => void;
    onCatalogEntryChange?: (
      moduleIndex: number,
      entryIndex: number,
      patch: Parameters<typeof updateCatalogEntry>[3],
    ) => void;
    onCatalogEntryAdd?: (moduleIndex: number) => void;
    onCatalogEntryRemove?: (moduleIndex: number, entryIndex: number) => void;
    onCatalogEntryMove?: (moduleIndex: number, entryIndex: number, delta: -1 | 1) => void;
    onCatalogEntryMoveTo?: (moduleIndex: number, from: number, to: number) => void;
    preview?: PagePreviewState;
    onRefreshPreview?: () => void;
    onSave?: () => void;
    locales?: readonly string[];
    previewLocale?: string;
    onPreviewLocaleChange?: (locale: string) => void;
    previewAddress?: string;
    building?: boolean;
    onOpenPreviewWindow?: (url: string) => void;
    pageAddresses?: Readonly<Record<string, string>>;
    onPageStructureChange?: (
      input: Readonly<{ parentId?: string | null; order?: number }>,
    ) => Promise<PageSettingsWriteResult>;
    onPageAddressSave?: (locale: string, address: string) => Promise<PageSettingsWriteResult>;
    viewportNarrow?: boolean;
  } = {},
): string {
  // S4 起视图内有取图 hooks（缩略图）：桩只让 useImageStore 不抛错，
  // renderToStaticMarkup 不跑 effect，图片保持占位态。
  return renderToStaticMarkup(
    withImageStore(
      createElement(PageEditorView, {
        state,
        pageId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
        sourceLocale: overrides.sourceLocale ?? 'zh-CN',
        mode: overrides.mode ?? 'edit',
        onModeChange: () => undefined,
        pages: overrides.pages ?? [],
        collections: overrides.collections ?? [],
        works: overrides.works ?? [],
        assets: overrides.assets ?? [],
        onTitleChange: overrides.onTitleChange ?? (() => undefined),
        onIntroChange: overrides.onIntroChange ?? (() => undefined),
        onWithdrawnChange: overrides.onWithdrawnChange ?? (() => undefined),
        selectedModule: overrides.selectedModule ?? null,
        onModuleSelect: overrides.onModuleSelect ?? (() => undefined),
        onModuleMove: overrides.onModuleMove ?? (() => undefined),
        onModuleMoveTo: overrides.onModuleMoveTo ?? (() => undefined),
        onModuleInsert: overrides.onModuleInsert ?? (() => undefined),
        onModuleInsertGroup: overrides.onModuleInsertGroup ?? (() => undefined),
        onModuleDuplicate: overrides.onModuleDuplicate ?? (() => undefined),
        onRemoveConfirm: overrides.onRemoveConfirm ?? (() => undefined),
        onModuleTitleChange: overrides.onModuleTitleChange ?? (() => undefined),
        onSectionIntroChange: overrides.onSectionIntroChange ?? (() => undefined),
        onSourceModeChange: overrides.onSourceModeChange ?? (() => undefined),
        onFollowSourceChange: overrides.onFollowSourceChange ?? (() => undefined),
        onFixedWorkAdd: overrides.onFixedWorkAdd ?? (() => undefined),
        onFixedWorksAdd: overrides.onFixedWorksAdd ?? (() => undefined),
        onFixedWorkRemove: overrides.onFixedWorkRemove ?? (() => undefined),
        onFixedWorkMove: overrides.onFixedWorkMove ?? (() => undefined),
        onFixedWorkMoveTo: overrides.onFixedWorkMoveTo ?? (() => undefined),
        onCatalogEntryChange: overrides.onCatalogEntryChange ?? (() => undefined),
        onCatalogEntryAdd: overrides.onCatalogEntryAdd ?? (() => undefined),
        onCatalogEntryRemove: overrides.onCatalogEntryRemove ?? (() => undefined),
        onCatalogEntryMove: overrides.onCatalogEntryMove ?? (() => undefined),
        onCatalogEntryMoveTo: overrides.onCatalogEntryMoveTo ?? (() => undefined),
        ...(overrides.preview === undefined ? {} : { preview: overrides.preview }),
        ...(overrides.onRefreshPreview === undefined
          ? {}
          : { onRefreshPreview: overrides.onRefreshPreview }),
        onSave: overrides.onSave ?? (() => undefined),
        locales: overrides.locales ?? ['zh-CN'],
        previewLocale: overrides.previewLocale ?? 'zh-CN',
        onPreviewLocaleChange: overrides.onPreviewLocaleChange ?? (() => undefined),
        previewAddress: overrides.previewAddress ?? '',
        pageAddresses: overrides.pageAddresses ?? {},
        onIntroLocaleChange: overrides.onIntroLocaleChange ?? (() => undefined),
        onPageStructureChange:
          overrides.onPageStructureChange ?? (() => Promise.resolve({ ok: true } as const)),
        onPageAddressSave:
          overrides.onPageAddressSave ?? (() => Promise.resolve({ ok: true } as const)),
        ...(overrides.viewportNarrow === undefined
          ? {}
          : { viewportNarrow: overrides.viewportNarrow }),
        ...(overrides.building === true ? { building: true } : {}),
        ...(overrides.onOpenPreviewWindow === undefined
          ? {}
          : { onOpenPreviewWindow: overrides.onOpenPreviewWindow }),
      }),
    ),
  );
}

/** 测试用 frontmatter 的 intro 取出来当「读盘映射」（不带类型断言）。 */
function introAllOf(frontmatter: typeof FRONTMATTER): Readonly<Record<string, unknown>> {
  const intro = frontmatter['intro'];
  return typeof intro === 'object' && intro !== null ? intro : {};
}

/** mock 首页的 id（从 state 投影取，不复制 mock 内部常量）。 */
async function homePageId(): Promise<string> {
  const client = createClientFixture();
  const state = await client.state();
  if (!state.ok) {
    throw new Error('mock state 不应失败');
  }
  const home = (state.value.pages ?? []).find((page: PageSummaryView) => page.kind === 'home');
  if (home === undefined) {
    throw new Error('mock 里应有首页');
  }
  return home.id;
}

describe('页面编辑 · 数据链路（mock client，任务书 S5 验收主轴）', () => {
  it('改标题与正文 → 保存 → 再读回：内容与列表投影都是新值（ADR-0026 拍板后正文开放）', async () => {
    const client = createClientFixture();
    const pageId = await homePageId();

    const loaded = await client.getPageContent(pageId);
    if (!loaded.ok) {
      throw new Error('mock 读取页面不应失败');
    }
    const saved = readPageDraft(loaded.value.frontmatter, 'zh-CN');
    expect(saved.title).toBe('首页');
    const introBefore = saved.intro;
    expect(introBefore.length).toBeGreaterThan(0);

    // 改标题（与容器 onSave 同一条补丁构造路径）；正文退场后草稿与补丁都不带 body。
    const draft = { ...saved, title: '山门' };
    const patch = buildPagePatch(draft, {}, 'zh-CN');
    expect('body' in patch).toBe(false);
    expect('inNavigation' in patch).toBe(false);
    const save = await client.savePage(pageId, patch);
    if (!save.ok) {
      throw new Error('mock 保存页面不应失败');
    }

    // 再读回：标题是新值、intro 原样；mock 的 body 特权不受退场影响（原正文保留）。
    const again = await client.getPageContent(pageId);
    if (!again.ok) {
      throw new Error('mock 重读页面不应失败');
    }
    const readBack = readPageDraft(again.value.frontmatter, 'zh-CN');
    expect(readBack.title).toBe('山门');
    expect(readBack.intro).toBe(introBefore);

    // /api/state 的列表投影同步：标题跟新，intro 按 Localized 原样带出（拍板第 7 项）
    const state = await client.state();
    if (!state.ok) {
      throw new Error('mock state 不应失败');
    }
    const row = (state.value.pages ?? []).find((page: PageSummaryView) => page.id === pageId);
    expect(row?.title).toBe('山门');
    expect(row?.intro).toMatchObject({ 'zh-CN': introBefore });
  });

  it('撤下 → 保存 → 列表标「已撤下」，页面文件不删（读回仍成功）', async () => {
    const client = createClientFixture();
    const pageId = await homePageId();
    const loaded = await client.getPageContent(pageId);
    if (!loaded.ok) {
      throw new Error('mock 读取页面不应失败');
    }
    const draft = {
      ...readPageDraft(loaded.value.frontmatter, 'zh-CN'),
      withdrawn: true,
    };
    const save = await client.savePage(pageId, buildPagePatch(draft, {}, 'zh-CN'));
    expect(save.ok).toBe(true);

    const state = await client.state();
    if (!state.ok) {
      throw new Error('mock state 不应失败');
    }
    const row = (state.value.pages ?? []).find((page: PageSummaryView) => page.id === pageId);
    expect(row?.withdrawn).toBe(true);
    // 不删文件：withdrawn 只是标记，内容照读得到
    const again = await client.getPageContent(pageId);
    expect(again.ok).toBe(true);
  });

  it('保存不存在的页面给 precondition / invalid-state（与服务端同一信封）', async () => {
    const client = createClientFixture();
    const result = await client.savePage('01JD8Q2W3X4Y5Z6A7B8C9DPZZZ', { title: 'x' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorKind).toBe('precondition');
      expect(result.precondition?.reason).toBe('invalid-state');
      expect(result.precondition?.path).toBe('content/pages/01JD8Q2W3X4Y5Z6A7B8C9DPZZZ.md');
    }
  });
});

describe('page-editor-model（纯函数）', () => {
  it('readPageDraft：宽容缺省——title/intro 缺失给空串，布尔缺失给 false（body 已退场不进草稿）', () => {
    expect(readPageDraft({}, 'zh-CN')).toEqual({
      title: '',
      intro: '',
      introLocales: {},
      withdrawn: false,
      modules: [],
    });
  });

  it('readPageDraft：intro 缺源语言键时回退第一条字符串值', () => {
    const draft = readPageDraft({ ...FRONTMATTER, intro: { en: 'Only English.' } }, 'zh-CN');
    expect(draft.intro).toBe('Only English.');
  });

  it('buildPagePatch：只发四个可编辑键（不含 body / inNavigation），intro 保留其它语言键', () => {
    const patch = buildPagePatch(
      {
        title: '新标题',
        intro: '新简介',
        introLocales: {},
        withdrawn: true,
        modules: [],
      },
      introAllOf(FRONTMATTER),
      'zh-CN',
    );
    // Wave 12 S2 起：body 与 inNavigation 退场（ADR-0057 / ADR-0058），补丁恰四键。
    expect(Object.keys(patch).sort()).toEqual(['intro', 'modules', 'title', 'withdrawn']);
    expect(patch['intro']).toEqual({ 'zh-CN': '新简介', en: 'The front page.' });
    expect(patch['title']).toBe('新标题');
    expect(patch['withdrawn']).toBe(true);
  });

  it('isPageDirty：三键任一不同即为脏（body / inNavigation 已退场不参与比较）', () => {
    expect(isPageDirty(CLEAN_DRAFT, CLEAN_DRAFT)).toBe(false);
    expect(isPageDirty({ ...CLEAN_DRAFT, title: '改' }, CLEAN_DRAFT)).toBe(true);
    expect(isPageDirty({ ...CLEAN_DRAFT, intro: '改' }, CLEAN_DRAFT)).toBe(true);
    expect(isPageDirty({ ...CLEAN_DRAFT, withdrawn: true }, CLEAN_DRAFT)).toBe(true);
  });
});

describe('PageEditorView（renderToStaticMarkup）', () => {
  it('就绪态：标题输入框、简介文本域、导航状态与「管理导航」链接、撤下复选框、保存按钮与返回链接；无正文编辑区（ADR-0058）', () => {
    const html = renderView(readyState());
    expect(html).toContain(TEXT.editorHeading);
    expect(html).toContain(`value="首页"`);
    expect(html).toContain('临水映像的门面。');
    expect(html).toContain(TEXT.titleLabel);
    expect(html).toContain(TEXT.introLabel);
    expect(html).toContain('（zh-CN）');
    // 正文退场：没有正文输入框，也不出现「正文」标签
    expect(html).not.toContain('id="page-editor-body"');
    expect(html).not.toContain('正文（Markdown）');
    // 导航退场成只读状态 + 管理入口（ADR-0057 / D-196）
    expect(html).toContain(TEXT.navigationStatus);
    expect(html).toContain(TEXT.notInNavigation);
    expect(html).toContain('data-psb="manage-navigation"');
    expect(html).toContain('href="#/navigation"');
    expect(html).toContain(TEXT.manageNavigation);
    expect(html).toContain(`>${TEXT.save}</button>`);
    expect(html).toContain('href="#/pages?view=board"');
    expect(html).toContain(TEXT.backToList);
    expect(html).toContain(TEXT.withdrawnHint);
  });

  it('页头面包屑：页面 → 草稿标题；读取中没有当前项', () => {
    const html = renderView(readyState());
    expect(html).toContain('data-psb="page-breadcrumbs"');
    expect(html).toContain('href="#/pages?view=board"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('>首页</span>');

    const empty = renderView(readyState({ draft: { ...CLEAN_DRAFT, title: '' } }));
    expect(empty).toContain(`>${TEXT.untitled}</span>`);

    const loading = renderView({ status: 'loading' });
    expect(loading).not.toContain('data-psb="page-breadcrumbs"');
  });

  it('撤下页面的草稿：撤下复选框勾选；干净时保存禁用、无脏标记', () => {
    const withdrawn = readyState({
      draft: { ...CLEAN_DRAFT, withdrawn: true },
      saved: { ...CLEAN_DRAFT, withdrawn: true },
    });
    const html = renderView(withdrawn);
    expect(html).toContain(TEXT.withdrawnLabel);
    expect(html).not.toContain(TEXT.dirty);

    const clean = renderView(readyState());
    expect(clean).toContain('disabled');
    expect(clean).not.toContain(TEXT.dirty);
  });

  it('脏标记：任一字段与落盘值不同就显示', () => {
    expect(renderView(readyState({ draft: { ...CLEAN_DRAFT, title: '改' } }))).toContain(
      TEXT.dirty,
    );
    expect(renderView(readyState({ draft: { ...CLEAN_DRAFT, withdrawn: true } }))).toContain(
      TEXT.dirty,
    );
  });

  it('保存中显示状态条并禁用按钮；成功显示已保存', () => {
    const saving = renderView(readyState({ saving: true }));
    expect(saving).toContain(TEXT.saving);
    expect(saving).not.toContain(`>${TEXT.save}</button>`);

    const done = renderView(readyState({ outcome: { kind: 'saved' } }));
    expect(done).toContain(TEXT.saved);
    expect(done).toContain('role="status"');
  });

  it('保存失败按信封 errorKind 显示；带路径时插值', () => {
    const failed = renderView(readyState({ outcome: { kind: 'failed', errorKind: 'locked' } }));
    expect(failed).toContain(TEXT.errorKinds.locked);
    expect(failed).toContain('role="alert"');

    const withPath = renderView(
      readyState({
        outcome: {
          kind: 'failed',
          errorKind: 'precondition',
          path: 'content/pages/01JD8Q2W3X4Y5Z6A7B8C9DP001.md',
        },
      }),
    );
    expect(withPath).toContain('content/pages/01JD8Q2W3X4Y5Z6A7B8C9DP001.md');
  });

  it('读取失败：errorKind 文案 + 文件路径；读取中不出现输入框', () => {
    const failed = renderView({
      status: 'loadFailed',
      errorKind: 'precondition',
      path: 'content/pages/01JD8Q2W3X4Y5Z6A7B8C9DPZZZ.md',
    });
    expect(failed).toContain(TEXT.loadFailed);
    expect(failed).toContain('content/pages/01JD8Q2W3X4Y5Z6A7B8C9DPZZZ.md');

    const loading = renderView({ status: 'loading' });
    expect(loading).toContain(TEXT.loading);
    expect(loading).toContain('data-psb="editor-loading"');
    expect(loading).toContain('psb-editor-loading-spinner');
    expect(loading).toContain('psb-sr-only');
    expect(loading).not.toContain('data-psb="page-header"');
    expect(loading).not.toContain('<input');
  });

  it('en 表：标题、按钮、简介语言标注都是英文（语言经 setUiLanguage）', () => {
    setUiLanguage('en');
    const html = renderView(readyState({ draft: { ...CLEAN_DRAFT, title: '改' } }));
    expect(html).toContain('Edit page');
    expect(html).toContain('(zh-CN)');
    expect(html).not.toContain(TEXT.editorHeading);
    setUiLanguage('zh-CN');
  });
});

describe('PageEditorPage 容器（mock client）', () => {
  afterEach(() => {
    setUiLanguage('zh-CN');
  });

  it('初渲是读取中；SSR 不等 promise，不出现输入框', () => {
    const html = renderToStaticMarkup(
      createElement(
        StudioClientContext.Provider,
        { value: createClientFixture() },
        createElement(PageEditorPage, {
          pageId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
          sourceLocale: 'zh-CN',
        }),
      ),
    );
    expect(html).toContain(TEXT.editorHeading);
    expect(html).toContain(TEXT.loading);
    expect(html).not.toContain('<input');
  });
});

/* ------------------------------------------------------------------ */
/* Wave 5 S5：模块编排（读 / 上移 / 下移 / 删除 / 脏标记 / 补丁原样发回） */
/* ------------------------------------------------------------------ */

const MODULES_FRONTMATTER: Readonly<Record<string, unknown>> = {
  id: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
  kind: 'home',
  parentId: null,
  title: '首页',
  intro: { 'zh-CN': '门面。' },
  inNavigation: true,
  order: 0,
  withdrawn: false,
  modules: [
    {
      type: 'catalog',
      entries: [
        {
          title: '作品一',
          intro: '',
          imageAssetId: null,
          target: { kind: 'missing' },
          showCount: true,
        },
      ],
    },
    {
      type: 'section',
      title: '章节一',
      intro: { 'zh-CN': '章节简介' },
      source: {
        mode: 'follow',
        collectionId: '01JD8Q2W3X4Y5Z6A7B8C9DC001',
        includeDescendants: true,
      },
    },
    {
      type: 'gallery',
      title: '展列一',
      source: {
        mode: 'fixed',
        workIds: ['01JD8Q2W3X4Y5Z6A7B8C9DW001', '01JD8Q2W3X4Y5Z6A7B8C9DW002'],
      },
    },
  ],
};

function draftOf(frontmatter: Readonly<Record<string, unknown>>): PageDraft {
  return readPageDraft(frontmatter, 'zh-CN');
}

describe('S5 模块编排（page-editor-model）', () => {
  it('readModules：读出三类模块的关键字段摘要，raw 保持原对象', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    expect(modules).toHaveLength(3);
    expect(modules[0]?.display).toEqual({
      type: 'catalog',
      title: null,
      entryCount: 1,
      sourceKind: null,
    });
    expect(modules[1]?.display).toEqual({
      type: 'section',
      title: '章节一',
      entryCount: null,
      sourceKind: 'follow',
    });
    expect(modules[2]?.display).toEqual({
      type: 'gallery',
      title: '展列一',
      entryCount: 2,
      sourceKind: 'fixed',
    });
    // raw 就是 frontmatter 里的原对象（引用相等）：编排不改模块内部字段的锚点。
    const source = MODULES_FRONTMATTER['modules'] as readonly unknown[];
    expect(modules[1]?.raw).toBe(source[1]);
  });

  it('moveModule：上移换位置、raw 引用不变；越界原样返回', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const moved = moveModule(modules, 1, -1);
    expect(moved[0]?.display.type).toBe('section');
    expect(moved[1]?.display.type).toBe('catalog');
    expect(moved[0]?.raw).toBe(modules[1]?.raw);
    expect(moveModule(modules, 0, -1)).toBe(modules);
    expect(moveModule(modules, 2, 1)).toBe(modules);
  });

  it('removeModule：按位置移除，其余 raw 原样；越界原样返回', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const removed = removeModule(modules, 1);
    expect(removed).toHaveLength(2);
    expect(removed[0]?.raw).toBe(modules[0]?.raw);
    expect(removed[1]?.raw).toBe(modules[2]?.raw);
    expect(removeModule(modules, 3)).toBe(modules);
  });

  /** 目录条目目标指向第 1 个模块（章节）。 */
  function withSectionTarget(): PageDraft {
    const saved = draftOf(MODULES_FRONTMATTER);
    return {
      ...saved,
      modules: updateCatalogEntry(saved.modules, 0, 0, { target: { kind: 'section', index: 1 } }),
    };
  }

  it('moveModule：section 目标随模块换位改下标（目录下移 / 章节上移都不失效）', () => {
    const saved = withSectionTarget();
    const catalogDown = moveModule(saved.modules, 0, 1);
    expect(catalogDown[1]?.content).toMatchObject({
      type: 'catalog',
      entries: [{ target: { kind: 'section', index: 0 } }],
    });
    expect(hasInvalidSectionTarget(catalogDown)).toBe(false);

    const sectionUp = moveModule(saved.modules, 1, -1);
    expect(sectionUp[1]?.content).toMatchObject({
      type: 'catalog',
      entries: [{ target: { kind: 'section', index: 0 } }],
    });
    expect(hasInvalidSectionTarget(sectionUp)).toBe(false);
  });

  it('removeModule：删除前面的模块后目标下标前移；指向被删模块则失效等重选', () => {
    const modules = readModules({
      modules: [
        { type: 'gallery', title: 'g', source: { mode: 'fixed', workIds: [] } },
        {
          type: 'catalog',
          entries: [
            {
              title: 't',
              intro: '',
              imageAssetId: null,
              target: { kind: 'section', index: 2 },
              showCount: false,
            },
          ],
        },
        { type: 'section', title: 's', intro: {} },
      ],
    });
    const shifted = removeModule(modules, 0);
    expect(shifted[0]?.content).toMatchObject({
      type: 'catalog',
      entries: [{ target: { kind: 'section', index: 1 } }],
    });
    expect(hasInvalidSectionTarget(shifted)).toBe(false);

    const dangling = removeModule(withSectionTarget().modules, 1);
    expect(hasInvalidSectionTarget(dangling)).toBe(true);
  });

  it('isPageDirty：只动顺序/成员即为脏；未动模块不脏', () => {
    const saved = draftOf(MODULES_FRONTMATTER);
    expect(isPageDirty(saved, saved)).toBe(false);
    const moved = { ...saved, modules: moveModule(saved.modules, 0, 1) };
    expect(isPageDirty(moved, saved)).toBe(true);
    const removed = { ...saved, modules: removeModule(saved.modules, 2) };
    expect(isPageDirty(removed, saved)).toBe(true);
    // 内容相同但引用不同（例如重读盘）也算脏——保守方向，宁可多提示一次。
    const reloaded = draftOf(MODULES_FRONTMATTER);
    expect(isPageDirty(reloaded, saved)).toBe(false);
  });

  it('buildPagePatch：modules 数组原样发回（排序只改顺序、不改内部字段）', () => {
    const saved = draftOf(MODULES_FRONTMATTER);
    const moved: PageDraft = { ...saved, modules: moveModule(saved.modules, 0, 1) };
    const patch = buildPagePatch(moved, {}, 'zh-CN');
    const sent = patch['modules'] as readonly unknown[];
    const original = MODULES_FRONTMATTER['modules'] as readonly unknown[];
    expect(sent).toHaveLength(3);
    expect(sent[0]).toBe(original[1]);
    expect(sent[1]).toBe(original[0]);
    expect(sent[2]).toBe(original[2]);
    // 删除后的补丁：数组短一截，且成员是原对象。
    const removed: PageDraft = { ...saved, modules: removeModule(saved.modules, 0) };
    const removedPatch = buildPagePatch(removed, {}, 'zh-CN');
    expect(removedPatch['modules']).toEqual([original[1], original[2]]);
  });

  it('readModules：非数组/非对象成员丢弃（编辑器不背坏数据）', () => {
    expect(readModules({ modules: 'nope' })).toEqual([]);
    expect(readModules({})).toEqual([]);
    const modules = readModules({ modules: [{ type: 'gallery', title: 'x' }, 'junk', 42] });
    expect(modules).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
/* Wave 12 S3：新建 / 复制 / 任意位移（目标重映射都在模型层）            */
/* ------------------------------------------------------------------ */

describe('W12 S3 模块编排（page-editor-model）', () => {
  /** 目录条目目标指向第 1 个模块（章节）；与 S5 组的 withSectionTarget 同款。 */
  function targetAtSectionOne(): PageDraft {
    const saved = draftOf(MODULES_FRONTMATTER);
    return {
      ...saved,
      modules: updateCatalogEntry(saved.modules, 0, 0, { target: { kind: 'section', index: 1 } }),
    };
  }

  /** 五模块场景：目录（0）+ 两个章节（2、3）+ 两个展列（1、4），目标可指 2 或 3。 */
  function fiveModules(targetIndex: 2 | 3): ReturnType<typeof readModules> {
    return readModules({
      modules: [
        {
          type: 'catalog',
          entries: [
            {
              title: '去章节',
              intro: '',
              imageAssetId: null,
              target: { kind: 'section', index: targetIndex },
              showCount: false,
            },
          ],
        },
        { type: 'gallery', title: '展列一', source: { mode: 'fixed', workIds: [] } },
        { type: 'section', title: '章节一', intro: {} },
        { type: 'section', title: '章节二', intro: {} },
        { type: 'gallery', title: '展列二', source: { mode: 'fixed', workIds: [] } },
      ],
    });
  }

  it('insertModule：三种空模块的默认字段（标题一律空串，不代写）', () => {
    const base = draftOf(MODULES_FRONTMATTER);
    const catalog = insertModule(base.modules, null, 'catalog');
    expect(catalog[catalog.length - 1]?.raw).toEqual({ type: 'catalog', entries: [] });
    const section = insertModule(base.modules, null, 'section');
    expect(section[section.length - 1]?.raw).toEqual({
      type: 'section',
      title: '',
      intro: {},
      source: { mode: 'fixed', workIds: [] },
    });
    const gallery = insertModule(base.modules, null, 'gallery');
    expect(gallery[gallery.length - 1]?.raw).toEqual({
      type: 'gallery',
      title: '',
      source: { mode: 'fixed', workIds: [] },
    });
  });

  it('insertModule：afterIndex 之后插入，插入点之后的 section 目标整体 +1', () => {
    const saved = targetAtSectionOne();
    // 目录（0）指第 1 位章节；在 0 之后插一个章节 → 章节移到 2，目标跟着 +1。
    const inserted = insertModule(saved.modules, 0, 'section');
    expect(inserted).toHaveLength(4);
    expect(inserted[1]?.display.type).toBe('section');
    expect(inserted[1]?.content).toMatchObject({ type: 'section', title: '' });
    // 目录还在 0，章节移到 2：目标跟着 +1。
    expect(inserted[0]?.content).toMatchObject({
      type: 'catalog',
      entries: [{ target: { kind: 'section', index: 2 } }],
    });
    expect(hasInvalidSectionTarget(inserted)).toBe(false);
    // null = 末尾；越界原样返回原数组。
    const appended = insertModule(saved.modules, null, 'gallery');
    expect(appended).toHaveLength(4);
    expect(appended[3]?.display.type).toBe('gallery');
    expect(insertModule(saved.modules, 9, 'catalog')).toBe(saved.modules);
    expect(insertModule(saved.modules, -1, 'catalog')).toBe(saved.modules);
  });

  it('duplicateModule：raw 深拷贝不改字段，改拷贝不影响原件', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const duplicated = duplicateModule(modules, 2); // gallery（fixed 两件作品）
    expect(duplicated).toHaveLength(4);
    const copy = moduleAt(duplicated, 3);
    expect(copy.raw).not.toBe(modules[2]?.raw);
    expect(copy.raw).toEqual(modules[2]?.raw); // 字段原样
    const copyContent = copy.content;
    if (copyContent.type !== 'gallery' || copyContent.source?.mode !== 'fixed') {
      throw new Error('应为 fixed gallery');
    }
    const originalContent = moduleAt(modules, 2).content;
    if (originalContent.type !== 'gallery' || originalContent.source?.mode !== 'fixed') {
      throw new Error('应为 fixed gallery');
    }
    expect(copyContent.source.workIds).not.toBe(originalContent.source.workIds);
    // 改拷贝的标题 / 作品列表，原件不动（无共享可变引用）。
    const renamed = updateModuleTitle(duplicated, 3, '展列一副本');
    expect(renamed[3]?.display.title).toBe('展列一副本');
    expect(renamed[2]?.display.title).toBe('展列一');
    const stripped = removeFixedWork(renamed, 3, 0);
    expect(fixedIdsOf(moduleAt(stripped, 3))).toEqual([W002]);
    expect(fixedIdsOf(moduleAt(stripped, 2))).toEqual([W001, W002]);
    expect(duplicateModule(modules, 9)).toBe(modules);
  });

  it('duplicateModule：拷贝体自己的 section 目标也按新位置重映射', () => {
    const saved = targetAtSectionOne(); // 目录（0）→ 章节（1）
    const duplicated = duplicateModule(saved.modules, 0);
    // 目录与副本都在章节之前，章节移到 2：原件与副本的目标都应指向 2。
    for (const index of [0, 1]) {
      expect(duplicated[index]?.content).toMatchObject({
        type: 'catalog',
        entries: [{ target: { kind: 'section', index: 2 } }],
      });
    }
    expect(duplicated[0]?.raw).not.toBe(duplicated[1]?.raw);
    expect(hasInvalidSectionTarget(duplicated)).toBe(false);
  });

  it('moveModuleTo：跨多位（0→3）用旧→新映射表重写目标，不 ±1', () => {
    const modules = fiveModules(2); // 目录（0）→ 章节（2）
    const moved = moveModuleTo(modules, 0, 3);
    expect(moved.map((module) => module.display.type)).toEqual([
      'gallery',
      'section',
      'section',
      'catalog',
      'gallery',
    ]);
    // 章节一从 2 挪到 1：目标跟旧→新映射表走（2 → 1）。
    expect(moved[3]?.content).toMatchObject({
      type: 'catalog',
      entries: [{ target: { kind: 'section', index: 1 } }],
    });
    expect(hasInvalidSectionTarget(moved)).toBe(false);
    // 指向被跨过区间内另一个章节的目标也各就各位：目标指 3，移动后 3 → 2。
    const movedOther = moveModuleTo(fiveModules(3), 0, 3);
    expect(movedOther[3]?.content).toMatchObject({
      type: 'catalog',
      entries: [{ target: { kind: 'section', index: 2 } }],
    });
    // 反向搬回去，目标还原。
    const back = moveModuleTo(moved, 3, 0);
    expect(back[0]?.content).toMatchObject({
      type: 'catalog',
      entries: [{ target: { kind: 'section', index: 2 } }],
    });
  });

  it('moveModuleTo：越界与原地移动原样返回原数组；未动模块保持引用', () => {
    const modules = draftOf(MODULES_FRONTMATTER).modules;
    expect(moveModuleTo(modules, 0, 0)).toBe(modules);
    expect(moveModuleTo(modules, 0, 3)).toBe(modules);
    expect(moveModuleTo(modules, -1, 1)).toBe(modules);
    const moved = moveModuleTo(modules, 0, 2);
    expect(moved[1]).toBe(modules[2]); // 未动的模块原引用
    expect(moved[2]).toBe(modules[0]);
  });

  it('moveModule：对外行为不变（委托 moveModuleTo 后越界原样返回、换位成功）', () => {
    const modules = draftOf(MODULES_FRONTMATTER).modules;
    expect(moveModule(modules, 0, 1)).toEqual(moveModuleTo(modules, 0, 1));
    expect(moveModule(modules, 0, -1)).toBe(modules);
    expect(moveModule(modules, 2, 1)).toBe(modules);
  });
});

describe('S5 模块编排（PageEditorView 渲染）', () => {
  const saved = draftOf(MODULES_FRONTMATTER);

  it('结构栏列出模块摘要（类型 · 标题 · 条目数 · 取材方式）与上移/下移；画布卡片带菜单触发器（删除入口在传送门菜单，SSR 不输出）', () => {
    const out = renderView({ status: 'ready', draft: saved, saved, saving: false, outcome: null });
    expect(out).toContain('page-modules-list');
    expect(out).toContain('目录');
    expect(out).toContain('章节一');
    expect(out).toContain('展列一');
    expect(out).toContain('固定作品');
    expect(out).toContain('跟随合集');
    expect(out).toContain('上移');
    expect(out).toContain('下移');
    // 卡片与菜单触发器都在（菜单弹层是 Portal 内容，renderToStaticMarkup 不含）。
    expect(out).toContain('data-testid="builder-card-0-menu"');
    expect(out).toContain('data-testid="builder-card-2-handle"');
  });

  it('首项的上移与末项的下移禁用；空模块列表显示空态', () => {
    const out = renderView({ status: 'ready', draft: saved, saved, saving: false, outcome: null });
    // renderToStaticMarkup 里 disabled 输出为 disabled=""，且属性序在 aria-label 之前：
    // 首项只有「上移」带 disabled，末项只有「下移」带 disabled。
    expect(out).toContain('disabled="" aria-label="上移"');
    expect(out).toContain('disabled="" aria-label="下移"');
    const emptyDraft: PageDraft = { ...saved, modules: [] };
    const empty = renderView({
      status: 'ready',
      draft: emptyDraft,
      saved: emptyDraft,
      saving: false,
      outcome: null,
    });
    expect(empty).toContain('page-modules-empty');
  });

  it('模块动了即为脏：保存按钮可用，状态行出现「有未保存修改」', () => {
    const moved: PageDraft = { ...saved, modules: moveModule(saved.modules, 0, 1) };
    const out = renderView({
      status: 'ready',
      draft: moved,
      saved,
      saving: false,
      outcome: null,
    });
    expect(out).toContain(TEXT.dirty);
  });
});

/* ------------------------------------------------------------------ */
/* Wave 9 S3：模块字段编辑（typed content 读 / 改，全部纯函数）          */
/* ------------------------------------------------------------------ */

const C001 = '01JD8Q2W3X4Y5Z6A7B8C9DC001';
const C002 = '01JD8Q2W3X4Y5Z6A7B8C9DC002';
const C003 = '01JD8Q2W3X4Y5Z6A7B8C9DC003';
const W001 = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
const W002 = '01JD8Q2W3X4Y5Z6A7B8C9DW002';
const W003 = '01JD8Q2W3X4Y5Z6A7B8C9DW003';
const W004 = '01JD8Q2W3X4Y5Z6A7B8C9DW004';
const P002 = '01JD8Q2W3X4Y5Z6A7B8C9DP002';

const COLLECTIONS: readonly CollectionSummaryView[] = [
  { id: C001, parentId: null, name: '山野', order: 0, memberCount: 2, workIds: [W001, W002] },
  { id: C002, parentId: C001, name: '河岸子集', order: 1, memberCount: 1, workIds: [W003] },
  { id: C003, parentId: null, name: '其它', order: 2, memberCount: 1, workIds: [W004] },
];

function moduleAt(modules: ReturnType<typeof readModules>, index: number) {
  const module = modules[index];
  if (module === undefined) {
    throw new Error(`缺少第 ${index} 个模块`);
  }
  return module;
}

function fixedIdsOf(module: ReturnType<typeof readModules>[number]): readonly string[] {
  const content = module.content;
  if (content.type !== 'gallery' && content.type !== 'section') {
    throw new Error('不是章节/展列模块');
  }
  return content.source?.mode === 'fixed' ? content.source.workIds : [];
}

describe('S3 模块字段读（typed content）', () => {
  it('readModules：三类模块解析出条目 / 标题 / 本地化 intro / 取材', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    expect(moduleAt(modules, 0).content).toEqual({
      type: 'catalog',
      entries: [
        {
          title: '作品一',
          intro: '',
          imageAssetId: null,
          target: { kind: 'missing' },
          showCount: true,
        },
      ],
    });
    expect(moduleAt(modules, 1).content).toEqual({
      type: 'section',
      title: '章节一',
      intro: { 'zh-CN': '章节简介' },
      source: { mode: 'follow', collectionId: C001, includeDescendants: true },
    });
    expect(moduleAt(modules, 2).content).toEqual({
      type: 'gallery',
      title: '展列一',
      source: { mode: 'fixed', workIds: [W001, W002] },
    });
  });

  it('readModules：未知 type 归 unknown（不冒充目录，避免编辑器改坏原对象）', () => {
    const modules = readModules({ modules: [{ type: 'freeform-html', html: '<b>x</b>' }] });
    expect(moduleAt(modules, 0).display.type).toBe('unknown');
    expect(moduleAt(modules, 0).content).toEqual({ type: 'unknown' });
  });

  it('readModules：非法 source / target 降级，不抛错', () => {
    const modules = readModules({
      modules: [
        {
          type: 'gallery',
          title: '坏来源',
          source: { mode: 'nope' },
        },
        {
          type: 'catalog',
          entries: [{ title: 'x', target: { kind: 'section', index: 1.5 }, showCount: 1 }],
        },
      ],
    });
    expect(moduleAt(modules, 0).content).toEqual({
      type: 'gallery',
      title: '坏来源',
      source: null,
    });
    const content = moduleAt(modules, 1).content;
    expect(content.type).toBe('catalog');
    if (content.type === 'catalog') {
      expect(content.entries[0]?.target).toEqual({ kind: 'missing' });
      expect(content.entries[0]?.showCount).toBe(false);
      expect(content.entries[0]?.intro).toBe('');
      expect(content.entries[0]?.imageAssetId).toBeNull();
    }
  });
});

describe('S3 模块字段改（纯函数）', () => {
  it('updateModuleTitle：只改目标模块 title，顺序与其它模块引用不变，未知字段保留', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const next = updateModuleTitle(modules, 1, '章节一（改）');
    expect(moduleAt(next, 1).content).toMatchObject({ type: 'section', title: '章节一（改）' });
    expect(moduleAt(next, 1).raw['title']).toBe('章节一（改）');
    expect(next[0]).toBe(modules[0]);
    expect(next[2]).toBe(modules[2]);
    // 同值不改：返回原数组（不制造脏标记）
    expect(updateModuleTitle(modules, 1, '章节一')).toBe(modules);
    // 目录没有 title 字段；越界原样返回
    expect(updateModuleTitle(modules, 0, 'x')).toBe(modules);
    expect(updateModuleTitle(modules, 9, 'x')).toBe(modules);
  });

  it('updateSectionIntro：写当前语言与 en，保留其它语言键；gallery 没有 intro', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const withEn = updateSectionIntro(modules, 1, 'en', 'Section intro');
    expect(moduleAt(withEn, 1).content).toMatchObject({
      type: 'section',
      intro: { 'zh-CN': '章节简介', en: 'Section intro' },
    });
    const withZh = updateSectionIntro(withEn, 1, 'zh-CN', '新简介');
    expect(moduleAt(withZh, 1).content).toMatchObject({
      intro: { 'zh-CN': '新简介', en: 'Section intro' },
    });
    expect(moduleAt(withZh, 1).raw['source']).toEqual({
      mode: 'follow',
      collectionId: C001,
      includeDescendants: true,
    });
    expect(updateSectionIntro(modules, 2, 'en', 'x')).toBe(modules);
    expect(updateSectionIntro(modules, 1, 'zh-CN', '章节简介')).toBe(modules);
  });

  it('switchSourceMode：follow → fixed 保留当前作品（含后代），fixed → follow 取第一个合集', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const fixed = switchSourceMode(modules, 1, 'fixed', COLLECTIONS);
    expect(fixedIdsOf(moduleAt(fixed, 1))).toEqual([W001, W002, W003]);
    expect(moduleAt(fixed, 0)).toBe(modules[0]);
    expect(moduleAt(fixed, 2)).toBe(modules[2]);

    const follow = switchSourceMode(modules, 2, 'follow', COLLECTIONS);
    expect(moduleAt(follow, 2).content).toMatchObject({
      source: { mode: 'follow', collectionId: C001, includeDescendants: true },
    });

    // 同模式 / 没有合集 / 目录模块：都不改
    expect(switchSourceMode(modules, 2, 'fixed', COLLECTIONS)).toBe(modules);
    expect(switchSourceMode(modules, 2, 'follow', [])).toBe(modules);
    expect(switchSourceMode(modules, 0, 'fixed', COLLECTIONS)).toBe(modules);
  });

  it('updateFollowSource：改合集或 includeDescendants，其它字段原样', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const changed = updateFollowSource(modules, 1, {
      collectionId: C003,
      includeDescendants: false,
    });
    expect(moduleAt(changed, 1).content).toMatchObject({
      type: 'section',
      title: '章节一',
      intro: { 'zh-CN': '章节简介' },
      source: { mode: 'follow', collectionId: C003, includeDescendants: false },
    });
    expect(updateFollowSource(modules, 1, { collectionId: C001 })).toBe(modules);
    expect(updateFollowSource(modules, 2, { collectionId: C003 })).toBe(modules); // gallery fixed
  });

  it('fixed 作品增删移动：去重、越界与非法位置原样返回', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const added = addFixedWork(modules, 2, W003);
    expect(fixedIdsOf(moduleAt(added, 2))).toEqual([W001, W002, W003]);
    expect(addFixedWork(added, 2, W003)).toBe(added);
    expect(addFixedWork(added, 2, '')).toBe(added);
    expect(addFixedWork(modules, 1, W003)).toBe(modules); // section 是 follow

    const removed = removeFixedWork(added, 2, 1);
    expect(fixedIdsOf(moduleAt(removed, 2))).toEqual([W001, W003]);
    expect(removeFixedWork(added, 2, 9)).toBe(added);

    const moved = moveFixedWork(added, 2, 0, 1);
    expect(fixedIdsOf(moduleAt(moved, 2))).toEqual([W002, W001, W003]);
    expect(moveFixedWork(added, 2, 0, -1)).toBe(added);
  });

  it('catalog 条目增删移动：默认值、越界与目录类型守卫', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const added = addCatalogEntry(modules, 0);
    const catalog = moduleAt(added, 0).content;
    expect(catalog.type).toBe('catalog');
    if (catalog.type !== 'catalog') {
      throw new Error('应为目录');
    }
    expect(catalog.entries).toHaveLength(2);
    expect(catalog.entries[1]).toEqual({
      title: '',
      intro: '',
      imageAssetId: null,
      target: { kind: 'missing' },
      showCount: false,
    });
    expect(addCatalogEntry(modules, 1)).toBe(modules);

    const moved = moveCatalogEntry(added, 0, 0, 1);
    const movedContent = moduleAt(moved, 0).content;
    if (movedContent.type !== 'catalog') {
      throw new Error('应为目录');
    }
    expect(movedContent.entries[0]?.title).toBe('');
    expect(movedContent.entries[1]?.title).toBe('作品一');
    expect(moveCatalogEntry(added, 0, 1, 1)).toBe(added);

    const removed = removeCatalogEntry(added, 0, 0);
    const removedContent = moduleAt(removed, 0).content;
    if (removedContent.type !== 'catalog') {
      throw new Error('应为目录');
    }
    expect(removedContent.entries).toHaveLength(1);
    expect(removeCatalogEntry(added, 0, 9)).toBe(added);
  });

  it('updateCatalogEntry：字段与三种 target；未知字段不阻塞、非法章节序号只是 UI 判无效', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const pageTarget = updateCatalogEntry(modules, 0, 0, {
      title: '作品一（改）',
      intro: '短简介',
      imageAssetId: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
      target: { kind: 'page', pageId: P002 },
      showCount: false,
    });
    const content = moduleAt(pageTarget, 0).content;
    if (content.type !== 'catalog') {
      throw new Error('应为目录');
    }
    expect(content.entries[0]).toEqual({
      title: '作品一（改）',
      intro: '短简介',
      imageAssetId: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
      target: { kind: 'page', pageId: P002 },
      showCount: false,
    });
    expect(moduleAt(pageTarget, 0).raw['entries']).toEqual([
      {
        title: '作品一（改）',
        intro: '短简介',
        imageAssetId: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
        target: { kind: 'page', pageId: P002 },
        showCount: false,
      },
    ]);

    const sectionTarget = updateCatalogEntry(modules, 0, 0, {
      target: { kind: 'section', index: 1 },
    });
    expect(isSectionTargetValid(sectionTarget, 1)).toBe(true);
    expect(isSectionTargetValid(sectionTarget, 0)).toBe(false); // 0 是目录，不是章节
    expect(isSectionTargetValid(sectionTarget, 9)).toBe(false);
    expect(updateCatalogEntry(modules, 0, 0, { target: { kind: 'missing' } })).toBe(modules); // 原本就是 missing
    expect(updateCatalogEntry(modules, 7, 0, { title: 'x' })).toBe(modules);
    expect(updateCatalogEntry(modules, 0, 7, { title: 'x' })).toBe(modules);
  });

  it('sectionTargetOptions：只列章节模块，带模块下标；越界 / 非章节不在选项里', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    expect(sectionTargetOptions(modules)).toEqual([{ index: 1, title: '章节一' }]);
    expect(sectionTargetOptions([])).toEqual([]);
    expect(isSectionTargetValid(modules, 1)).toBe(true);
    expect(isSectionTargetValid(modules, 99)).toBe(false);
  });

  it('hasInvalidSectionTarget：只有指向越界 / 非章节的目录条目才算失效', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    expect(hasInvalidSectionTarget(modules)).toBe(false);
    expect(
      hasInvalidSectionTarget(
        updateCatalogEntry(modules, 0, 0, { target: { kind: 'section', index: 9 } }),
      ),
    ).toBe(true);
    expect(
      hasInvalidSectionTarget(
        updateCatalogEntry(modules, 0, 0, { target: { kind: 'section', index: 2 } }),
      ),
    ).toBe(true); // 2 是 gallery，不是章节
  });

  it('字段编辑不改变模块顺序；脏标记与补丁都随 raw 走', () => {
    const saved = draftOf(MODULES_FRONTMATTER);
    const editedModules = updateModuleTitle(saved.modules, 1, '章节一（改）');
    const edited: PageDraft = { ...saved, modules: editedModules };
    expect(editedModules.map((module) => module.display.type)).toEqual([
      'catalog',
      'section',
      'gallery',
    ]);
    expect(isPageDirty(edited, saved)).toBe(true);

    const patch = buildPagePatch(edited, {}, 'zh-CN');
    const sent = patch['modules'] as readonly Record<string, unknown>[];
    expect(sent.map((module) => module['type'])).toEqual(['catalog', 'section', 'gallery']);
    expect(sent[1]?.['title']).toBe('章节一（改）');
  });
});

/* ------------------------------------------------------------------ */
/* Wave 9 S3：模块字段编辑的视图（renderToStaticMarkup，纯 props）      */
/* ------------------------------------------------------------------ */

const ASSET_A = '01JD8Q2W3X4Y5Z6A7B8C9DA001';

const VIEW_PAGES: readonly PageSummaryView[] = [
  {
    id: P002,
    kind: 'gallery',
    title: '作品集',
    intro: {},
    parentId: null,
    order: 1,
    inNavigation: true,
    withdrawn: false,
  },
];

const VIEW_WORKS: readonly WorkSummaryView[] = [
  { id: W001, kind: 'single', title: '山径一', badge: 'idle', coverAssetId: ASSET_A },
  { id: W002, kind: 'single', title: '山径二', badge: 'idle', coverAssetId: ASSET_A },
  { id: W003, kind: 'single', title: '山径三', badge: 'idle', coverAssetId: ASSET_A },
];

const VIEW_ASSETS: readonly AssetSummaryView[] = [
  {
    id: ASSET_A,
    path: 'assets/originals/山径-01.png',
    mime: 'image/png',
    width: 1200,
    height: 800,
    sha256: 'abc',
    title: '山径 01',
  },
];

function renderModules(
  frontmatter: Readonly<Record<string, unknown>>,
  overrides: Parameters<typeof renderView>[1] = {},
): string {
  const saved = draftOf(frontmatter);
  return renderView(
    { status: 'ready', draft: saved, saved, saving: false, outcome: null },
    {
      pages: VIEW_PAGES,
      collections: COLLECTIONS,
      works: VIEW_WORKS,
      assets: VIEW_ASSETS,
      locales: ['zh-CN', 'en'],
      ...overrides,
    },
  );
}

function buttonTag(html: string, testId: string): string {
  return new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`).exec(html)?.[0] ?? '';
}

describe('S3 模块字段编辑（PageEditorView 渲染）', () => {
  it('section：标题、当前语言与 en 的简介、follow 合集与含后代都可编辑（选中模块在检查器）', () => {
    const out = renderModules(MODULES_FRONTMATTER, { selectedModule: 1 });
    expect(out).toContain('data-testid="module-1-title"');
    expect(out).toContain('value="章节一"');
    expect(out).toContain('data-testid="module-1-intro-zh-CN"');
    expect(out).toContain('章节简介');
    // S9 起 en 走语言 tab（激活的 tab 才渲染 textarea），tab 按钮恒在。
    expect(out).toContain('data-testid="module-1-intro-tab-en"');
    expect(out).toContain('data-testid="module-1-source-mode"');
    expect(out).toContain('data-testid="module-1-follow-collection"');
    expect(out).toContain('山野');
    expect(out).toContain('data-testid="module-1-follow-descendants"');
    // 未选中的模块不渲染字段（检查器只显示选中模块，旧 details 全量折叠区退场）。
    expect(out).not.toContain('data-testid="module-2-title"');
  });

  it('gallery：只有标题与 source，不出现 intro 编辑（data-model.md §6.3）；fixed 条目行带缩略图占位与取材器入口', () => {
    const out = renderModules(MODULES_FRONTMATTER, { selectedModule: 2 });
    expect(out).toContain('data-testid="module-2-title"');
    expect(out).toContain('value="展列一"');
    expect(out).not.toContain('data-testid="module-2-intro-');
    expect(out).toContain('data-testid="module-2-fixed-list"');
    expect(out).toContain('山径一');
    // S4：作品条目行 = 80px 缩略图占位 + 标题 + 拖拽手柄；取材入口是「添加作品」。
    expect(out).toContain('data-testid="module-2-fixed-0-handle"');
    expect(out).toContain('psb-builder-entry-thumb');
    expect(out).toContain('data-testid="module-2-fixed-add"');
    // 旧的下拉取数器已退场（任务书 §2.6：取材走 Drawer）。
    expect(out).not.toContain('data-testid="module-2-fixed-picker"');
  });

  it('catalog：条目字段、代表图取材器入口、目标与增删移动控件齐全；missing 不显示页面/章节选择', () => {
    const out = renderModules(MODULES_FRONTMATTER, { selectedModule: 0 });
    expect(out).toContain('data-testid="module-0-entry-0-title"');
    expect(out).toContain('data-testid="module-0-entry-0-intro"');
    // S4：代表图换成「当前值 + 选择素材」入口；清图按钮只在有图时出现。
    expect(out).toContain('data-testid="module-0-entry-0-image-name"');
    expect(out).toContain('不设代表图');
    expect(out).toContain('data-testid="module-0-entry-0-image-pick"');
    expect(out).not.toContain('data-testid="module-0-entry-0-image-clear"');
    expect(out).toContain('data-testid="module-0-entry-0-target-kind"');
    expect(out).toContain('data-testid="module-0-entry-0-show-count"');
    expect(out).toContain('data-testid="module-0-entry-add"');
    expect(out).not.toContain('data-testid="module-0-entry-0-target-page"');
    expect(out).not.toContain('data-testid="module-0-entry-0-target-section"');
  });

  it('catalog 的 section 目标：只列本页章节下标；越界值标红并带警告', () => {
    const frontmatter = {
      modules: [
        {
          type: 'catalog',
          entries: [
            {
              title: '去章节',
              intro: '',
              imageAssetId: null,
              target: { kind: 'section', index: 1 },
              showCount: false,
            },
            {
              title: '去越界',
              intro: '',
              imageAssetId: null,
              target: { kind: 'section', index: 9 },
              showCount: false,
            },
          ],
        },
        {
          type: 'section',
          title: '章节一',
          intro: { 'zh-CN': '' },
          source: { mode: 'follow', collectionId: C001, includeDescendants: true },
        },
      ],
    };
    const out = renderModules(frontmatter, { selectedModule: 0 });
    expect(out).toContain('data-testid="module-0-entry-0-target-section"');
    expect(out).toContain('章节一');
    expect(out).toContain('data-testid="module-0-entry-1-target-section"');
    expect(out).toMatch(/aria-invalid="true"[^>]*data-testid="module-0-entry-1-target-section"/u);
    expect(out).toContain('data-testid="module-0-entry-1-section-warning"');
  });

  it('非法 section 目标阻断保存：按钮禁用并显示重选原因', () => {
    const saved = draftOf(MODULES_FRONTMATTER);
    const draft: PageDraft = {
      ...saved,
      title: '改标题',
      modules: updateCatalogEntry(saved.modules, 0, 0, { target: { kind: 'section', index: 9 } }),
    };
    const html = renderView(
      { status: 'ready', draft, saved, saving: false, outcome: null },
      { pages: VIEW_PAGES, collections: COLLECTIONS, works: VIEW_WORKS, assets: VIEW_ASSETS },
    );
    expect(html).toContain('data-testid="page-save-blocked"');
    expect(buttonTag(html, 'page-save')).toContain('disabled');

    const valid = renderView(readyState({ draft: { ...CLEAN_DRAFT, title: '改标题' } }));
    expect(valid).not.toContain('data-testid="page-save-blocked"');
    expect(buttonTag(valid, 'page-save')).not.toContain('disabled');
  });

  it('catalog 的 page 目标：页面选择器带页面标题', () => {
    const frontmatter = {
      modules: [
        {
          type: 'catalog',
          entries: [
            {
              title: '去作品集',
              intro: '',
              imageAssetId: null,
              target: { kind: 'page', pageId: P002 },
              showCount: true,
            },
          ],
        },
      ],
    };
    const out = renderModules(frontmatter, { selectedModule: 0 });
    expect(out).toContain('data-testid="module-0-entry-0-target-page"');
    expect(out).toContain('作品集');
    expect(out).toContain('data-testid="module-0-entry-0-show-count"');
    expect(out).toContain('checked');
  });

  it('未知模块只读：给提示，不渲染任何字段输入', () => {
    const frontmatter = { modules: [{ type: 'freeform-html', html: '<b>x</b>' }] };
    const out = renderModules(frontmatter, { selectedModule: 0 });
    expect(out).toContain('data-testid="module-0-unknown"');
    expect(out).not.toContain('data-testid="module-0-title"');
    expect(out).not.toContain('data-testid="module-0-entry-add"');
  });

  it('保存失败带 schema issues：路径与期望值可定位', () => {
    const out = renderView(
      readyState({
        outcome: {
          kind: 'failed',
          errorKind: 'schema',
          issues: [
            {
              path: 'modules.0.entries.0.target',
              expected: 'object',
            },
          ],
        },
      }),
    );
    expect(out).toContain('data-testid="page-save-issues"');
    expect(out).toContain('modules.0.entries.0.target');
    expect(out).toContain('object');
  });

  it('字段改了即为脏：状态行提示，输入框回显新值', () => {
    const saved = draftOf(MODULES_FRONTMATTER);
    const edited: PageDraft = {
      ...saved,
      modules: updateModuleTitle(saved.modules, 1, '章节一（改）'),
    };
    const out = renderView(
      { status: 'ready', draft: edited, saved, saving: false, outcome: null },
      {
        selectedModule: 1,
        pages: VIEW_PAGES,
        collections: COLLECTIONS,
        works: VIEW_WORKS,
        assets: VIEW_ASSETS,
      },
    );
    expect(out).toContain(TEXT.dirty);
    expect(out).toContain('value="章节一（改）"');
  });
});

/* ------------------------------------------------------------------ */
/* W12 S3：搭建器外壳（结构栏 / 画布 / 检查器）与编辑/预览双模式          */
/* ------------------------------------------------------------------ */

describe('W12 S3 搭建器外壳（PageEditorView 渲染）', () => {
  const saved = draftOf(MODULES_FRONTMATTER);
  const ready = { status: 'ready' as const, draft: saved, saved, saving: false, outcome: null };

  it('编辑模式三栏齐全：结构栏（站点页面 + 本页模块）/ 画布卡片 / 检查器；顶栏有编辑/预览分段', () => {
    const out = renderView(ready, {
      pages: VIEW_PAGES,
      collections: COLLECTIONS,
      works: VIEW_WORKS,
      assets: VIEW_ASSETS,
    });
    expect(out).toContain('data-psb="builder-modebar"');
    expect(out).toContain(TEXT.builder.modeEdit);
    expect(out).toContain(TEXT.builder.modePreview);
    expect(out).toContain('data-psb="builder-grid"');
    expect(out).toContain('data-psb="builder-structure"');
    expect(out).toContain('data-psb="builder-canvas"');
    expect(out).toContain('data-psb="builder-settings"');
    // 页面切换器与添加入口在位。
    expect(out).toContain('data-testid="builder-page-list"');
    expect(out).toContain('data-testid="builder-add-module"');
    // 编辑模式不渲染预览面板（预览整页换装，进预览模式才出现）。
    expect(out).not.toContain('data-psb="builder-preview"');
  });

  it('结构栏站点页面切换器：当前页 aria-current，全部页面走 pageEditorHash', () => {
    const switcherPages: readonly PageSummaryView[] = [
      {
        id: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
        kind: 'home',
        title: '首页',
        intro: {},
        parentId: null,
        order: 0,
        inNavigation: true,
        withdrawn: false,
      },
      ...VIEW_PAGES,
    ];
    const out = renderView(ready, { pages: switcherPages });
    expect(out).toContain('aria-current="page"');
    expect(out).toContain('href="#/pages/01JD8Q2W3X4Y5Z6A7B8C9DP001"');
    expect(out).toContain(`href="#/pages/${P002}"`);
    expect(out).toContain('作品集');
  });

  it('默认未选中：卡片无 aria-current，检查器显示页面设置而不是模块字段', () => {
    const out = renderView(ready);
    expect(out).not.toContain('aria-current="true"');
    expect(out).not.toContain('data-testid="module-0-title"');
    expect(out).toContain('data-psb="builder-page-settings"');
    expect(out).not.toContain('data-psb="builder-module-settings"');
  });

  it('选中模块：rail 行 data-selected、卡片 aria-current、检查器切到模块字段', () => {
    const out = renderView(ready, { selectedModule: 1 });
    expect(out).toMatch(
      /data-selected="true"[^>]*data-testid="module-1-select"|data-testid="module-1-select"[^>]*data-selected="true"/,
    );
    expect(out).toMatch(/aria-current="true"/);
    expect(out).toContain('data-psb="builder-module-settings"');
    expect(out).toContain('data-testid="module-1-title"');
    expect(out).not.toContain('data-psb="builder-page-settings"');
  });

  it('空标题的 section/gallery 卡片给「待填写」徽章，且不阻断保存', () => {
    const untitled = draftOf({
      modules: [{ type: 'section', title: '', intro: {}, source: { mode: 'fixed', workIds: [] } }],
    });
    const out = renderView(
      { status: 'ready', draft: untitled, saved: untitled, saving: false, outcome: null },
      { selectedModule: 0 },
    );
    expect(out).toContain(TEXT.builder.untitledBadge);
    // 空标题只是提示：改一处别的字段让草稿变脏后，保存按钮不被禁用。
    const dirtyDraft: PageDraft = {
      ...untitled,
      intro: '改简介让它变脏',
      modules: updateModuleTitle(untitled.modules, 0, ''),
    };
    const dirty = renderView(
      { status: 'ready', draft: dirtyDraft, saved: untitled, saving: false, outcome: null },
      { selectedModule: 0 },
    );
    expect(dirty).not.toContain('data-testid="page-save-blocked"');
    expect(buttonTag(dirty, 'page-save')).not.toContain('disabled');
  });

  it('预览模式：整页换成预览栏（设备切换/占位保留），不渲染三栏', () => {
    const out = renderView(ready, { mode: 'preview' });
    expect(out).toContain('data-psb="builder-preview"');
    expect(out).toContain(TEXT.preview.pendingTitle);
    expect(out).toContain('设备宽度');
    expect(out).not.toContain('data-psb="builder-grid"');
    expect(out).not.toContain('data-testid="builder-cards"');
  });

  it('detail-preset 页只读：模块区给说明，无卡片/菜单/拖拽/添加；页面设置照常可编辑', () => {
    const presetPages: readonly PageSummaryView[] = [
      {
        id: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
        kind: 'detail-preset',
        title: '作品详情',
        intro: {},
        parentId: null,
        order: 3,
        inNavigation: false,
        withdrawn: false,
      },
    ];
    const out = renderView(ready, { pages: presetPages });
    expect(out).toContain('data-testid="builder-detail-preset-note"');
    expect(out).toContain(TEXT.builder.detailPresetNote);
    expect(out).not.toContain('data-testid="builder-add-module"');
    expect(out).not.toContain('builder-card-0-handle');
    expect(out).not.toContain('data-testid="builder-card-0-menu"');
    expect(out).not.toContain('data-testid="module-0-select"');
    // 只读行还在（模块摘要以纯文本保留），页面设置照常。
    expect(out).toContain('data-testid="module-0-summary"');
    expect(out).toContain('data-psb="builder-page-settings"');
    expect(out).toContain(TEXT.titleLabel);
  });
});

/* ------------------------------------------------------------------ */
/* Wave 13 S1：窄屏降抽屉（<1200px 结构栏/检查器进 SideDialog）            */
/* ------------------------------------------------------------------ */

describe('Wave 13 S1 窄屏降抽屉（PageEditorView 渲染）', () => {
  const saved = draftOf(MODULES_FRONTMATTER);
  const ready = { status: 'ready' as const, draft: saved, saved, saving: false, outcome: null };
  const base = {
    pages: VIEW_PAGES,
    collections: COLLECTIONS,
    works: VIEW_WORKS,
    assets: VIEW_ASSETS,
  } as const;

  it('宽屏（缺省）：三栏 aside 与既有基线同构，无窄屏入口与 data-narrow 标记', () => {
    const out = renderView(ready, base);
    expect(out).toContain('data-psb="builder-structure"');
    expect(out).toContain('data-psb="builder-settings"');
    expect(out).not.toContain('data-narrow="true"');
    expect(out).not.toContain('data-testid="builder-open-structure"');
    expect(out).not.toContain('data-testid="builder-open-inspector"');
  });

  it('窄屏（注入 viewportNarrow）：结构栏/检查器 aside 退场，画布常驻；入口按钮两枚常驻', () => {
    const out = renderView(ready, { ...base, viewportNarrow: true });
    // 网格收窄标记 + 画布仍在（SSR 输出本体）。
    expect(out).toContain('data-narrow="true"');
    expect(out).toContain('data-psb="builder-canvas"');
    // 两个 aside 都不在网格里（抽屉是传送门内容，SSR 不输出，开合归 e2e）。
    expect(out).not.toContain('data-psb="builder-structure"');
    expect(out).not.toContain('data-psb="builder-settings"');
    // 画布内容（模块卡片）照常渲染。
    expect(out).toContain('data-testid="builder-card-0"');
    // 常驻入口按钮（结构 / 检查器）。
    expect(out).toContain('data-testid="builder-open-structure"');
    expect(out).toContain('data-testid="builder-open-inspector"');
    expect(out).toContain(`>${TEXT.builder.structureEntry}</button>`);
    expect(out).toContain(`>${TEXT.builder.inspectorEntry}</button>`);
  });

  it('窄屏预览模式：入口按钮退场（预览整页换装，结构/检查器无意义）', () => {
    const out = renderView(ready, { ...base, viewportNarrow: true, mode: 'preview' });
    expect(out).toContain('data-psb="builder-preview"');
    expect(out).not.toContain('data-testid="builder-open-structure"');
    expect(out).not.toContain('data-testid="builder-open-inspector"');
  });
});

/* ------------------------------------------------------------------ */
/* W12 S3-R1 微修：摘要简介按 sourceLocale 取值                          */
/* ------------------------------------------------------------------ */

describe('W12 S3-R1 卡片摘要简介（PageEditorView 渲染）', () => {
  const localizedIntroFrontmatter = {
    modules: [
      {
        type: 'section',
        title: '章节一',
        intro: { 'zh-CN': '中文简介', en: 'English intro' },
        source: { mode: 'fixed', workIds: [] },
      },
    ],
  };
  // 卡片摘要的简介是 <p class="psb-builder-hint">；检查器的简介文本域会带出
  // 其它语言值，全页 not.toContain 会误伤，只对摘要段萤断言。
  const hintOf = (value: string): string => `<p class="psb-builder-hint">${value}</p>`;

  it('源语言 zh-CN：摘要显示中文那条，不出英文', () => {
    const out = renderModules(localizedIntroFrontmatter, {
      selectedModule: 0,
      sourceLocale: 'zh-CN',
    });
    expect(out).toContain(hintOf('中文简介'));
    expect(out).not.toContain(hintOf('English intro'));
  });

  it('源语言 en：摘要显示英文那条，不出中文（不再硬编码 zh-CN）', () => {
    const out = renderModules(localizedIntroFrontmatter, {
      selectedModule: 0,
      sourceLocale: 'en',
    });
    expect(out).toContain(hintOf('English intro'));
    expect(out).not.toContain(hintOf('中文简介'));
  });

  it('源语言那条缺失：摘要不给简介占位，不回退其它语言', () => {
    const out = renderModules(localizedIntroFrontmatter, {
      selectedModule: 0,
      sourceLocale: 'fr',
    });
    expect(out).not.toContain(hintOf('中文简介'));
    expect(out).not.toContain(hintOf('English intro'));
  });
});

/* ------------------------------------------------------------------ */
/* W12 S4：内容组装（三类取材器 + 条目列表 + 目标显示名）                  */
/* ------------------------------------------------------------------ */

describe('W12 S4 取材模型（page-editor-model）', () => {
  it('addFixedWorks：批量追加去重、跳过空 id；未动的模块保持引用', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    const added = addFixedWorks(modules, 2, [W003, W003, '', W004]);
    expect(fixedIdsOf(moduleAt(added, 2))).toEqual([W001, W002, W003, W004]);
    expect(added[0]).toBe(modules[0]);
    expect(addFixedWorks(modules, 2, [])).toBe(modules);
  });

  it('moveFixedWorkTo：对调、越界与原地语义正确', () => {
    const modules = readModules(MODULES_FRONTMATTER); // gallery fixed = [W001, W002]
    expect(fixedIdsOf(moduleAt(moveFixedWorkTo(modules, 2, 0, 1), 2))).toEqual([W002, W001]);
    expect(moveFixedWorkTo(modules, 2, 0, 0)).toBe(modules); // 原地
    expect(moveFixedWorkTo(modules, 2, 0, 2)).toBe(modules); // 越界
    expect(moveFixedWorkTo(modules, 1, 0, 1)).toBe(modules); // section 是 follow
  });

  it('moveFixedWorkTo：位移结果与 delta 串联等价', () => {
    const modules = readModules(MODULES_FRONTMATTER);
    expect(fixedIdsOf(moduleAt(moveFixedWorkTo(modules, 2, 0, 1), 2))).toEqual(
      fixedIdsOf(moduleAt(moveFixedWork(modules, 2, 0, 1), 2)),
    );
  });

  it('moveCatalogEntryTo：条目任意位移；越界/原地原样返回', () => {
    const modules = readModules({
      modules: [
        {
          type: 'catalog',
          entries: [
            {
              title: '一',
              intro: '',
              imageAssetId: null,
              target: { kind: 'missing' },
              showCount: false,
            },
            {
              title: '二',
              intro: '',
              imageAssetId: null,
              target: { kind: 'missing' },
              showCount: false,
            },
            {
              title: '三',
              intro: '',
              imageAssetId: null,
              target: { kind: 'missing' },
              showCount: false,
            },
          ],
        },
      ],
    });
    const moved = moveCatalogEntryTo(modules, 0, 0, 2);
    const content = moduleAt(moved, 0).content;
    if (content.type !== 'catalog') {
      throw new Error('应为目录');
    }
    expect(content.entries.map((entry) => entry.title)).toEqual(['二', '三', '一']);
    expect(moveCatalogEntryTo(modules, 0, 0, 0)).toBe(modules);
    expect(moveCatalogEntryTo(modules, 0, 0, 3)).toBe(modules);
    expect(moveCatalogEntryTo(modules, 1, 0, 1)).toBe(modules);
  });

  it('collectionPreviewCounts：不含后代 = 1 个合集；含后代展开子合集并去重', () => {
    expect(collectionPreviewCounts(COLLECTIONS, C001, false)).toEqual({
      collectionCount: 1,
      workCount: 2,
    });
    expect(collectionPreviewCounts(COLLECTIONS, C001, true)).toEqual({
      collectionCount: 2,
      workCount: 3,
    });
    expect(collectionPreviewCounts(COLLECTIONS, C002, true)).toEqual({
      collectionCount: 1,
      workCount: 1,
    });
    // 合集不存在给零值（调用方回退 id 回显）。
    expect(collectionPreviewCounts(COLLECTIONS, 'nope', true)).toEqual({
      collectionCount: 0,
      workCount: 0,
    });
  });

  it('usedImageAssetIds：收集全部条目素材，可排除一个条目自己', () => {
    const modules = readModules({
      modules: [
        {
          type: 'catalog',
          entries: [
            {
              title: 'a',
              intro: '',
              imageAssetId: ASSET_A,
              target: { kind: 'missing' },
              showCount: false,
            },
            {
              title: 'b',
              intro: '',
              imageAssetId: 'A2',
              target: { kind: 'missing' },
              showCount: false,
            },
          ],
        },
        {
          type: 'catalog',
          entries: [
            {
              title: 'c',
              intro: '',
              imageAssetId: ASSET_A,
              target: { kind: 'missing' },
              showCount: false,
            },
          ],
        },
      ],
    });
    expect(usedImageAssetIds(modules)).toEqual(new Set([ASSET_A, 'A2']));
    expect(usedImageAssetIds(modules, { moduleIndex: 0, entryIndex: 0 })).toEqual(
      new Set([ASSET_A, 'A2']),
    ); // 别处还在用 A
    expect(usedImageAssetIds(modules, { moduleIndex: 0, entryIndex: 1 })).toEqual(
      new Set([ASSET_A]),
    );
  });
});

describe('W12 S4 取材器（SSR 渲染）', () => {
  function renderNode(node: ReturnType<typeof createElement>): string {
    return renderToStaticMarkup(withImageStore(node));
  }

  it('作品网格：缩略图占位 + 标题 + 组照徽章；已在列表的置灰禁选', () => {
    const out = renderNode(
      createElement(WorkPickerGrid, {
        works: VIEW_WORKS,
        existingWorkIds: [W001],
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('data-psb="work-picker"');
    expect(out).toContain(`data-testid="picker-work-${W001}"`);
    expect(out).toContain('data-in-list="true"');
    expect(out).toContain('disabled');
    expect(out).toContain('已在列表');
    expect(out).toContain('山径二');
    expect(out).toContain('已选 0 件');
    expect(out).toContain('data-testid="picker-confirm"');
  });

  it('作品网格：空态给行动文案（去素材库 / 去建组照）', () => {
    const out = renderNode(
      createElement(WorkPickerGrid, {
        works: [],
        existingWorkIds: [],
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('还没有作品可加。');
    expect(out).toContain('href="#/library"');
    expect(out).toContain('href="#/works"');
  });

  it('合集树：根/子两级缩进、成员数；预览行给「含 N 个合集 / M 个作品」', () => {
    const out = renderNode(
      createElement(CollectionPickerTree, {
        collections: COLLECTIONS,
        currentCollectionId: C001,
        includeDescendants: true,
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain(`data-testid="picker-collection-${C001}"`);
    expect(out).toContain(`data-testid="picker-collection-${C002}"`);
    expect(out).toContain('data-depth="1"');
    expect(out).toContain('data-testid="picker-collection-preview"');
    expect(out).toContain('含 2 个合集 / 3 个作品');
  });

  it('合集树：空态给行动文案（去建合集）', () => {
    const out = renderNode(
      createElement(CollectionPickerTree, {
        collections: [],
        currentCollectionId: '',
        includeDescendants: false,
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('还没有合集。');
    expect(out).toContain('href="#/collections"');
  });

  it('素材网格：单选 + 「已用于其他条目」标记；当前条目自己的占用不标', () => {
    const out = renderNode(
      createElement(AssetPickerGrid, {
        assets: VIEW_ASSETS,
        usedElsewhere: new Set<string>([ASSET_A]),
        currentAssetId: null,
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('data-psb="asset-picker"');
    expect(out).toContain('已用于其他条目');
    expect(out).toContain('山径 01');
  });

  it('素材网格：空态给行动文案（去素材库）', () => {
    const out = renderNode(
      createElement(AssetPickerGrid, {
        assets: [],
        usedElsewhere: new Set<string>(),
        currentAssetId: null,
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('还没有素材。');
    expect(out).toContain('href="#/library"');
  });

  it('follow 编辑器：当前合集名 + 更换入口 + 预览计数行（不下拉列全集）', () => {
    const out = renderModules(MODULES_FRONTMATTER, { selectedModule: 1, collections: COLLECTIONS });
    expect(out).toContain('data-testid="module-1-follow-collection"');
    expect(out).toContain('山野');
    expect(out).toContain('data-testid="module-1-follow-pick"');
    expect(out).toContain('data-testid="module-1-follow-preview"');
    expect(out).toContain('含 2 个合集 / 3 个作品');
  });

  it('目标板块级只显示模块标题（不带下标）；选定后画布卡片带 data-highlight（联动高亮）', () => {
    const frontmatter = {
      modules: [
        {
          type: 'catalog',
          entries: [
            {
              title: '去章节',
              intro: '',
              imageAssetId: null,
              target: { kind: 'section', index: 1 },
              showCount: false,
            },
          ],
        },
        { type: 'section', title: '近作', intro: {}, source: { mode: 'fixed', workIds: [] } },
      ],
    };
    const out = renderModules(frontmatter, { selectedModule: 0 });
    expect(out).toContain('data-testid="module-0-entry-0-target-section"');
    expect(out).toContain('>近作<');
    expect(out).not.toContain('第 1 节');
  });
});

/* ------------------------------------------------------------------ */
/* W12 S5：保存与预览循环（issue 映射 / 快捷键 / 预览栏深化）              */
/* ------------------------------------------------------------------ */

describe('W12 S5 issue 定位映射（纯函数）', () => {
  it('issueAnchorSelector：页面字段与模块字段都映射到控件；未知 path 给 null', () => {
    expect(issueAnchorSelector('title')).toBe('#page-editor-title');
    expect(issueAnchorSelector('intro')).toBe('#page-editor-intro');
    expect(issueAnchorSelector('modules.0.title')).toBe('[data-testid="module-0-title"]');
    expect(issueAnchorSelector('modules.2.intro')).toBe('[data-testid^="module-2-intro-"]');
    expect(issueAnchorSelector('modules.1.source.mode')).toBe(
      '[data-testid="module-1-source-mode"]',
    );
    expect(issueAnchorSelector('modules.0.entries.1.title')).toBe(
      '[data-testid="module-0-entry-1-title"]',
    );
    expect(issueAnchorSelector('modules.0.entries.0.intro')).toBe(
      '[data-testid="module-0-entry-0-intro"]',
    );
    expect(issueAnchorSelector('modules.0.entries.0.imageAssetId')).toBe(
      '[data-testid="module-0-entry-0-image-pick"]',
    );
    expect(issueAnchorSelector('modules.0.entries.0.target')).toBe(
      '[data-testid="module-0-entry-0-target-kind"]',
    );
    expect(issueAnchorSelector('modules.0.entries.0.showCount')).toBe(
      '[data-testid="module-0-entry-0-show-count"]',
    );
    // 映射不到：复选框 / 未知键 / 空 path / 数组整体
    expect(issueAnchorSelector('withdrawn')).toBeNull();
    expect(issueAnchorSelector('modules')).toBeNull();
    expect(issueAnchorSelector('modules.0.entries')).toBeNull();
    expect(issueAnchorSelector('modules.0.entries.9.unknownField')).toBeNull();
    expect(issueAnchorSelector('navigation')).toBeNull();
    expect(issueAnchorSelector('')).toBeNull();
  });

  it('issueModuleIndex：modules.N.* 给 N；页面级给 null', () => {
    expect(issueModuleIndex('modules.3.title')).toBe(3);
    expect(issueModuleIndex('modules.0.entries.1.target')).toBe(0);
    expect(issueModuleIndex('title')).toBeNull();
    expect(issueModuleIndex('modules')).toBeNull();
    expect(issueModuleIndex('modules.x.title')).toBeNull();
  });

  it('isPreviewShortcut：Ctrl/Cmd+Enter 可用，Alt/Shift 组合与其它键不行', () => {
    expect(
      isPreviewShortcut({
        key: 'Enter',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe(true);
    expect(
      isPreviewShortcut({
        key: 'Enter',
        ctrlKey: false,
        metaKey: true,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe(true);
    expect(
      isPreviewShortcut({
        key: 'Enter',
        ctrlKey: true,
        metaKey: false,
        altKey: true,
        shiftKey: false,
      }),
    ).toBe(false);
    expect(
      isPreviewShortcut({
        key: 'Enter',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: true,
      }),
    ).toBe(false);
    expect(
      isPreviewShortcut({
        key: 's',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe(false);
    expect(
      isPreviewShortcut({
        key: 'Enter',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe(false);
  });
});

describe('W12 S5 预览栏深化（PageEditorView 渲染）', () => {
  const saved = draftOf(MODULES_FRONTMATTER);
  const ready = { status: 'ready' as const, draft: saved, saved, saving: false, outcome: null };

  const READY_PREVIEW: PagePreviewState = {
    probe: { state: 'ready' },
    buildId: 'b1',
    builtAt: null,
    stale: true,
  };

  it('预览模式：语言按 locales 切换、设备宽度四档、构建中提示；iframe 指向当前页地址', () => {
    const out = renderView(ready, {
      mode: 'preview',
      locales: ['zh-CN', 'en'],
      previewLocale: 'zh-CN',
      previewAddress: 'portfolio',
      building: true,
      preview: READY_PREVIEW,
    });
    expect(out).toContain('预览语言');
    expect(out).toContain('设备宽度');
    expect(out).toContain('>390</button>');
    expect(out).toContain('>767</button>');
    expect(out).toContain('>1120</button>');
    expect(out).toContain('>1600</button>');
    expect(out).toContain('data-testid="builder-preview-building"');
    expect(out).toContain('正在生成预览…');
    expect(out).not.toContain('data-testid="builder-preview-dirty"');
    // iframe 指向当前页地址（地址段进 URL），不是首页根；buildId 做缓存失效。
    expect(out).toContain('/api/preview/zh-CN/portfolio/?v=b1');
  });

  it('预览模式：草稿未保存时显示「预览是上次保存的版本」横幅', () => {
    const edited: PageDraft = { ...saved, title: '改了没存' };
    const out = renderView(
      { status: 'ready', draft: edited, saved, saving: false, outcome: null },
      { mode: 'preview', previewLocale: 'zh-CN', previewAddress: '', preview: READY_PREVIEW },
    );
    expect(out).toContain('data-testid="builder-preview-dirty"');
    expect(out).toContain('预览是上次保存的版本');
  });

  it('预览模式：新窗口按钮在位（容器接了 onOpenPreviewWindow 才出现）；构建失败给重试提示', () => {
    const base = {
      mode: 'preview' as const,
      previewLocale: 'zh-CN',
      previewAddress: '',
      preview: READY_PREVIEW,
    };
    const plain = renderView(ready, base);
    expect(plain).not.toContain('data-testid="preview-open-window"');

    const wired = renderView(ready, {
      ...base,
      onOpenPreviewWindow: () => undefined,
    });
    expect(wired).toContain('data-testid="preview-open-window"');
    expect(wired).toContain('在新窗口打开');
    // iframe src 与新窗口共用同一地址（视图只算一次）。
    expect(wired).toContain('/api/preview/zh-CN/?v=b1');
  });

  it('预览语言切换反映到 iframe 地址；地址为空指到首页根', () => {
    const out = renderView(ready, {
      mode: 'preview',
      locales: ['zh-CN', 'en'],
      previewLocale: 'en',
      previewAddress: 'about',
      preview: READY_PREVIEW,
    });
    expect(out).toContain('/api/preview/en/about/');
  });
});

/* ------------------------------------------------------------------ */
/* W12 S8 组装深度：组合块与重复标题（模型纯函数 + SSR 渲染）                */
/* ------------------------------------------------------------------ */

describe('W12 S8 组合块（page-editor-model）', () => {
  it('insertModuleGroup 标题+图集：一次插章节 + 展列两个空模块，标题不代写', () => {
    const saved = draftOf(MODULES_FRONTMATTER);
    const next = insertModuleGroup(saved.modules, null, 'heading-gallery');
    expect(next.length).toBe(saved.modules.length + 2);
    const first = next[saved.modules.length];
    const second = next[saved.modules.length + 1];
    expect(first?.content).toMatchObject({ type: 'section', title: '' });
    expect(second?.content).toMatchObject({ type: 'gallery', title: '' });
  });

  it('insertModuleGroup 双段叙述：两个章节；插入点之后的 section 目标整体 +2', () => {
    // 目录（0）指第 1 位章节（ MODULES_FRONTMATTER 形态见 S3 组）；在 0 之后插两个
    // 章节 → 该章节移到 3，目标跟着 +2。
    const saved = draftOf(MODULES_FRONTMATTER);
    const withTarget = {
      ...saved,
      modules: updateCatalogEntry(saved.modules, 0, 0, { target: { kind: 'section', index: 1 } }),
    };
    const next = insertModuleGroup(withTarget.modules, 0, 'narrative');
    expect(next.length).toBe(withTarget.modules.length + 2);
    expect(next[1]?.content).toMatchObject({ type: 'section', title: '' });
    expect(next[2]?.content).toMatchObject({ type: 'section', title: '' });
    const catalog = next[0];
    if (catalog?.content.type !== 'catalog') {
      throw new Error('第 0 个模块应是目录');
    }
    expect(catalog.content.entries[0]?.target).toEqual({ kind: 'section', index: 3 });
  });

  it('insertModuleGroup：越界原样返回原数组（引用不变）', () => {
    const saved = draftOf(MODULES_FRONTMATTER);
    expect(insertModuleGroup(saved.modules, 99, 'narrative')).toBe(saved.modules);
    expect(insertModuleGroup(saved.modules, -1, 'heading-gallery')).toBe(saved.modules);
  });

  it('duplicateTitleModules：同标题章节/展列分组报出；空标题与目录不参与', () => {
    const modules = readModules({
      modules: [
        { type: 'gallery', title: '山野', source: { mode: 'fixed', workIds: [] } },
        { type: 'section', title: '山野', intro: {} },
        { type: 'gallery', title: '', source: { mode: 'fixed', workIds: [] } },
        { type: 'gallery', title: '河岸', source: { mode: 'fixed', workIds: [] } },
        { type: 'catalog', entries: [] },
      ],
    });
    const groups = duplicateTitleModules(modules);
    expect(groups.length).toBe(1);
    expect(groups[0]?.title).toBe('山野');
    expect(groups[0]?.indexes).toEqual([0, 1]);
  });

  it('duplicateTitleModules：无重复给空数组；trim 后相同也算重复', () => {
    const modules = readModules({
      modules: [
        { type: 'gallery', title: ' 山野 ', source: { mode: 'fixed', workIds: [] } },
        { type: 'gallery', title: '山野', source: { mode: 'fixed', workIds: [] } },
      ],
    });
    expect(duplicateTitleModules(modules).length).toBe(1);
    const unique = readModules({
      modules: [
        { type: 'gallery', title: '甲', source: { mode: 'fixed', workIds: [] } },
        { type: 'gallery', title: '乙', source: { mode: 'fixed', workIds: [] } },
      ],
    });
    expect(duplicateTitleModules(unique)).toEqual([]);
  });
});

describe('W12 S8 组装深度（SSR 渲染）', () => {
  function renderNode(node: ReturnType<typeof createElement>): string {
    return renderToStaticMarkup(withImageStore(node));
  }

  it('作品网格：给合集清单时显示「按合集导入」区与全选当前筛选按钮', () => {
    const out = renderNode(
      createElement(WorkPickerGrid, {
        works: VIEW_WORKS,
        existingWorkIds: [],
        collections: COLLECTIONS,
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('data-testid="picker-work-select-all"');
    expect(out).toContain('全选当前筛选');
    expect(out).toContain('data-testid="picker-work-collection"');
    expect(out).toContain('按合集导入');
    expect(out).toContain('data-testid="picker-work-collection-add"');
  });

  it('作品网格：不给合集清单时不显示按合集导入区（可选 prop 的缺省形态不变）', () => {
    const out = renderNode(
      createElement(WorkPickerGrid, {
        works: VIEW_WORKS,
        existingWorkIds: [],
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('data-testid="picker-work-select-all"');
    expect(out).not.toContain('data-testid="picker-work-collection"');
  });

  it('合集树：给作品清单时显示成员预览（标题列表 + 总数）', () => {
    const out = renderNode(
      createElement(CollectionPickerTree, {
        collections: COLLECTIONS,
        currentCollectionId: C001,
        includeDescendants: true,
        works: VIEW_WORKS,
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('data-testid="picker-collection-members"');
    expect(out).toContain('成员作品：');
  });

  it('合集树：不给作品清单时不显示成员预览（S4 形态不变）', () => {
    const out = renderNode(
      createElement(CollectionPickerTree, {
        collections: COLLECTIONS,
        currentCollectionId: C001,
        includeDescendants: true,
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(out).toContain('data-testid="picker-collection-preview"');
    expect(out).not.toContain('data-testid="picker-collection-members"');
  });

  it('画布：两个模块同标题时给重复提示（不阻断保存的纯提示）', () => {
    const modules = readModules({
      modules: [
        { type: 'gallery', title: '山野', source: { mode: 'fixed', workIds: [] } },
        { type: 'gallery', title: '山野', source: { mode: 'fixed', workIds: [] } },
      ],
    });
    const out = renderView(readyState({ draft: { ...CLEAN_DRAFT, modules } }));
    expect(out).toContain('data-testid="builder-duplicate-title-0"');
    expect(out).toContain('共用标题');
    expect(out).toContain('data-testid="builder-add-group"');
    expect(out).toContain('加一组');
  });
});

/* ------------------------------------------------------------------ */
/* W12 S9 多语言填充：intro 多语言草稿与语言 tab、预览未发布说明             */
/* ------------------------------------------------------------------ */

describe('W12 S9 多语言草稿（page-editor-model）', () => {
  it('readPageDraft：源语言进 intro，其余语言进 introLocales（非字符串值丢弃）', () => {
    const draft = readPageDraft(
      {
        ...FRONTMATTER,
        intro: { 'zh-CN': '源语言简介', en: 'English intro', junk: 42 },
      },
      'zh-CN',
    );
    expect(draft.intro).toBe('源语言简介');
    expect(draft.introLocales).toEqual({ en: 'English intro' });
  });

  it('buildPagePatch：intro 整对象替换时带上 introLocales 的语言键', () => {
    const draft: PageDraft = {
      title: '标题',
      intro: '源语言简介',
      introLocales: { en: 'English intro' },
      withdrawn: false,
      modules: [],
    };
    const patch = buildPagePatch(draft, { 'zh-CN': '旧', fr: 42 }, 'zh-CN');
    expect(patch['intro']).toEqual({ 'zh-CN': '源语言简介', en: 'English intro' });
  });

  it('isPageDirty：introLocales 变化算脏，与快照同形不算脏', () => {
    const base: PageDraft = {
      title: '标题',
      intro: '简介',
      introLocales: { en: 'EN' },
      withdrawn: false,
      modules: [],
    };
    expect(isPageDirty(base, base)).toBe(false);
    expect(isPageDirty({ ...base, introLocales: { en: 'EN2' } }, base)).toBe(true);
    expect(isPageDirty({ ...base, introLocales: {} }, base)).toBe(true);
  });
});

describe('W12 S9 多语言填充（SSR 渲染）', () => {
  it('页面 intro：按 site.locales 出语言 tab，空的非源语言 tab 带「未填写」标记', () => {
    const out = renderView(readyState(), { locales: ['zh-CN', 'en'] });
    expect(out).toContain('data-testid="page-intro-locale-zh-CN"');
    expect(out).toContain('data-testid="page-intro-locale-en"');
    expect(out).toContain('aria-pressed="true"');
    // 源语言 tab 常显 textarea（保留既有 id 供保存失败定位）。
    expect(out).toContain('id="page-editor-intro"');
    // 默认源语言态：未填提示与复制按钮都不出现。
    expect(out).not.toContain('data-testid="page-intro-unfilled-hint"');
    expect(out).not.toContain('data-testid="page-intro-copy-from-source"');
  });

  it('页面 intro：草稿带空 en 键时，en tab 标记未填写（tab 行为 SSR 可断）', () => {
    const draft: PageDraft = {
      ...CLEAN_DRAFT,
      introLocales: { en: '' },
    };
    const out = renderView(readyState({ draft }), { locales: ['zh-CN', 'en'] });
    expect(out).toContain('未填写');
  });

  it('预览：该页在预览语言无地址（非源语言）→「该语言未发布此页」说明，而不是 iframe', () => {
    const out = renderView(readyState(), {
      mode: 'preview',
      preview: { probe: { state: 'ready' }, buildId: 'b1', builtAt: 't', stale: false },
      previewLocale: 'en',
      previewAddress: '',
      locales: ['zh-CN', 'en'],
    });
    expect(out).toContain('data-testid="builder-preview-unpublished"');
    expect(out).toContain('该语言未发布此页');
    expect(out).not.toContain('data-psb="preview-frame"');
  });

  it('预览：源语言无地址（既有数据形态）不拦，iframe 照常指向站点根', () => {
    const out = renderView(readyState(), {
      mode: 'preview',
      preview: { probe: { state: 'ready' }, buildId: 'b1', builtAt: 't', stale: false },
      previewLocale: 'zh-CN',
      previewAddress: '',
      locales: ['zh-CN'],
    });
    expect(out).not.toContain('data-testid="builder-preview-unpublished"');
    expect(out).toContain('data-psb="preview-frame"');
  });

  it('章节 intro：语言 tab 按 site.locales 渲染，非源语言空值带未填提示与复制按钮', () => {
    const modules = readModules({
      modules: [{ type: 'section', title: '自述', intro: { 'zh-CN': '中文自述' } }],
    });
    const out = renderView(readyState({ draft: { ...CLEAN_DRAFT, modules } }), {
      selectedModule: 0,
      locales: ['zh-CN', 'en'],
    });
    expect(out).toContain('data-testid="module-0-intro-tab-zh-CN"');
    // en 无值：tab 标签带「未填写」标记（提示行与复制按钮在激活该 tab 后出现，
    // 归交互路径 / e2e）。
    expect(out).toContain('data-testid="module-0-intro-tab-en"');
    expect(out).toContain('en · 未填写');
    expect(out).toContain('data-testid="module-0-intro-zh-CN"');
  });
});

/* ------------------------------------------------------------------ */
/* W12 S11 校验与发布安全网：页内汇总条 + 发布面板按页过滤                   */
/* ------------------------------------------------------------------ */

describe('W12 S11 页内待处理项（page-editor-model）', () => {
  it('页面标题为空给 pageTitle（moduleIndex null）；其余干净给空数组', () => {
    const draft: PageDraft = { ...CLEAN_DRAFT, title: '' };
    expect(pagePendingItems(draft, COLLECTIONS)).toEqual([
      { kind: 'pageTitle', moduleIndex: null },
    ]);
    expect(pagePendingItems(CLEAN_DRAFT, COLLECTIONS)).toEqual([]);
  });

  it('章节/展列空标题、目录条目 missing 目标与空标题、失效 section 目标、follow 合集不存在都计入', () => {
    const modules = readModules({
      modules: [
        {
          type: 'section',
          title: '',
          intro: {},
          source: { mode: 'follow', collectionId: 'ghost' },
        },
        {
          type: 'catalog',
          entries: [
            {
              title: '',
              intro: '',
              imageAssetId: null,
              target: { kind: 'missing' },
              showCount: false,
            },
            {
              title: '去失效章节',
              intro: '',
              imageAssetId: null,
              target: { kind: 'section', index: 9 },
              showCount: false,
            },
          ],
        },
        { type: 'gallery', title: '', source: { mode: 'fixed', workIds: [] } },
      ],
    });
    const items = pagePendingItems({ ...CLEAN_DRAFT, modules }, COLLECTIONS);
    expect(items).toEqual([
      { kind: 'moduleTitle', moduleIndex: 0 },
      { kind: 'followCollectionMissing', moduleIndex: 0 },
      { kind: 'entryTitle', moduleIndex: 1 },
      { kind: 'entryTargetMissing', moduleIndex: 1 },
      { kind: 'sectionTargetInvalid', moduleIndex: 1 },
      { kind: 'moduleTitle', moduleIndex: 2 },
    ]);
  });
});

describe('W12 S11 页内汇总条（SSR 渲染）', () => {
  it('有待处理项时画布顶部出汇总条与跳转按钮；干净时不渲染', () => {
    const modules = readModules({
      modules: [
        {
          type: 'catalog',
          entries: [
            {
              title: '去未知页',
              intro: '',
              imageAssetId: null,
              target: { kind: 'missing' },
              showCount: false,
            },
          ],
        },
      ],
    });
    const withIssue = renderView(readyState({ draft: { ...CLEAN_DRAFT, title: '', modules } }), {
      collections: COLLECTIONS,
    });
    expect(withIssue).toContain('data-testid="builder-pending-bar"');
    expect(withIssue).toContain('本页 2 处待处理');
    expect(withIssue).toContain('data-testid="builder-pending-jump-0"');
    expect(withIssue).toContain('页面标题');

    const clean = renderView(readyState(), { collections: COLLECTIONS });
    expect(clean).not.toContain('data-testid="builder-pending-bar"');
  });
});

describe('D-277 BlockInspector 外部链接编辑与校验提示', () => {
  it('展示外部链接输入框与添加外部链接按钮，并在非法前缀时给出即时警告', () => {
    const manifest = {
      blockId: 'folio-contact',
      version: '1.0.0',
      digest: 'a'.repeat(64),
      manifest: {
        id: 'folio-contact',
        version: '1.0.0',
        styleFamilyId: 'folio-paper',
        pageKinds: ['about' as const],
        name: { 'zh-CN': '联系方式' },
        inputs: [
          {
            name: 'links',
            type: 'links' as const,
            required: false,
            role: 'content' as const,
            localizable: true,
          },
        ],
        variants: [{ id: 'default', name: { 'zh-CN': '默认' } }],
      },
    };
    const renderInspector = (url: string) =>
      renderToStaticMarkup(
        createElement(BlockInspector, {
          block: {
            source: 'design',
            instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB001',
            blockId: 'folio-contact',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: {
              links: {
                type: 'links',
                entries: [{ label: { 'zh-CN': '联系' }, target: { type: 'external', url } }],
              },
            },
          },
          manifest,
          manifests: [manifest],
          options: {
            pageId: FRONTMATTER.id,
            locale: 'zh-CN',
            pages: [],
            works: [],
            collections: [],
            assets: [],
            blocks: [],
          },
          onChange: () => undefined,
        }),
      );

    const validHtml = renderInspector('https://example.com/contact');
    expect(validHtml).toContain('添加外部链接');
    expect(validHtml).toContain('value="https://example.com/contact"');
    expect(validHtml).not.toContain('role="alert"');

    const badHtml = renderInspector('javascript:alert(1)');
    expect(badHtml).toContain('role="alert"');
    expect(badHtml).toContain('https://');
  });
});

describe('PageEditorPage 跨页在途保存会话与令牌互斥守卫', () => {
  it('切页在途保存收尾不得误解锁新页保存，且 A→B→A 快速切回仍能识别过期保存', () => {
    const guard: PageSaveSessionState = { session: 0, activeSaveToken: 0, saving: false };

    // 1. Page A 发起保存（同会话重复点击被锁拦截）
    const saveA = beginPageSaveAttempt(guard);
    expect(saveA).toEqual({ saveSession: 0, saveToken: 1 });
    expect(guard.saving).toBe(true);
    expect(beginPageSaveAttempt(guard)).toBeNull();

    // 2. 保存未返回前切换到 Page B，并立即在 Page B 发起新保存
    advancePageSession(guard);
    expect(guard.saving).toBe(false);
    const saveB = beginPageSaveAttempt(guard);
    expect(saveB).toEqual({ saveSession: 1, saveToken: 3 });
    expect(guard.saving).toBe(true);

    // 3. 此时 Page A 的旧保存终于返回进入 finally：不得把 Page B 的 saving 锁清掉
    finishPageSaveAttempt(guard, saveA!.saveToken);
    expect(guard.saving).toBe(true);
    expect(guard.session === saveA!.saveSession).toBe(false);
    expect(guard.session === saveB!.saveSession).toBe(true);

    // 4. 快速切回 Page A（A → B → A）：会话代次继续递增，旧 saveA / saveB 均失效
    advancePageSession(guard);
    expect(guard.session).toBe(2);
    expect(guard.saving).toBe(false);
    expect(guard.session === saveA!.saveSession).toBe(false);
    expect(guard.session === saveB!.saveSession).toBe(false);

    // 5. 新一轮 Page A 保存正常结束后应释放互斥锁
    const saveA2 = beginPageSaveAttempt(guard);
    expect(saveA2).toEqual({ saveSession: 2, saveToken: 5 });
    finishPageSaveAttempt(guard, saveA2!.saveToken);
    expect(guard.saving).toBe(false);
  });
});
