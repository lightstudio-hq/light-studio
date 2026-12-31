/**
 * 页面编辑页的纯展示层（Wave 4 S5；Wave 9 S3 起模块字段可编辑；Wave 12 S3 改为
 * 三栏搭建器 + 编辑/预览双模式）：全部状态由 props 给出，无数据请求、无副作用。
 *
 * 与 WorkEditorView 同款分工：单测用 renderToStaticMarkup 逐态断言；容器
 * （PageEditorPage）负责取数与落库；输入与点击的交互归 e2e（D-112）。
 * 文案走 `messages.pages` 的双语表（语言由启动时的 `?lang=` 定，见 ADR-0024）。
 *
 * S3 的搭建器外壳（任务书 §2.1 / §2.5）：结构栏 240px（站点页面切换器 + 本页
 * 模块有序列表）｜画布（模块卡片竖流，选中展开编辑态摘要，行菜单 = 上移/下移/
 * 复制/删除，HTML5 原生拖拽排序）｜检查器 320px（选中模块的字段，未选中 =
 * 页面设置）。顶栏「编辑 / 预览」分段切换：预览模式整页换成既有 PreviewPane
 * 行为（本片不动它的逻辑，只挪位置，深化在 S5）。模块顺序随上移/下移/拖拽变，
 * 删除仍走两段式确认（`Delete` 键不直接删模块）；`detail-preset` 页模块区只读。
 * S3-R1 微修：Esc 取消选中挂 document 级 keydown（添加面板 / 删除确认开着时
 * 不抢）；添加 / 复制后的焦点链等 SideDialog 焦点还原落地（双 rAF）再落检查器；
 * 卡片摘要的 section 简介按 sourceLocale 取值。
 *
 * 窄屏降抽屉（Wave 13 S1，12-A §3-1 销项）：视口宽 <1200px 时结构栏与检查器
 * 降为 SideDialog（取材器同款基元），画布常驻占满；≥1200px 三栏并排，DOM 与
 * 既有基线逐字节不动。判定在搭建器层用视口宽 matchMedia（不改 ui-kit 断点
 * 策略）：初始值惰性求值（jsdom / SSR 无 matchMedia 按宽屏渲染），后续变化走
 * change 监听，单测可注入 `viewportNarrow` 绕开环境依赖。
 */
import './builder-narrow.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, MouseEvent, ReactElement } from 'react';
import {
  AddressInput,
  Badge,
  Checkbox,
  ChevronDownIcon,
  ConfirmDialog,
  GripIcon,
  Menu,
  MoreHorizontalIcon,
  PageHeader,
  PreviewFrame,
  SaveDock,
  SegmentedControl,
  Select,
  SideDialog,
  Switch,
  Toast,
  formatDateTime,
} from '@psb/ui-kit';
import type { PageHeaderBreadcrumb, SaveDockState } from '@psb/ui-kit';

import { neighborIndexAfterDelete } from '../../app/focus-after-delete.js';
import { formatLocaleList, interpolate, messages, useUiLanguage } from '../../app/messages.js';
import { TopbarPortal } from './TopbarPortal.js';
import { pageEditorHash, pagesBoardHash, routeToHash } from '../../app/router.js';
import { useAssetImageUrl } from '../../data/image-context.js';
import type {
  AppDiagnostic,
  AssetSummaryView,
  CollectionSummaryView,
  ErrorKind,
  PageSummaryView,
  PreviewProbe,
  WorkSummaryView,
} from '../../data/types.js';
import {
  collectionPreviewCounts,
  duplicateTitleModules,
  expandCollectionWorkIds,
  pagePendingItems,
  hasInvalidSectionTarget,
  isPageDirty,
  isPreviewShortcut,
  issueAnchorSelector,
  issueModuleIndex,
  pageSubtreeIds,
  sectionTargetOptions,
  isSectionTargetValid,
  siblingSwapOrder,
  usedImageAssetIds,
} from './page-editor-model.js';
import type {
  CatalogEntryDraft,
  CatalogTargetDraft,
  GallerySourceDraft,
  ModuleGroupKind,
  NewModuleKind,
  PageDraft,
  PageModuleDraft,
  PageModuleContent,
  PagePendingItem,
} from './page-editor-model.js';

/** 保存失败时信封 schema 载荷的一条 issue（path / expected / received）。 */
export interface PageSaveIssue {
  readonly path: string;
  readonly expected?: string;
  readonly received?: string;
}

/**
 * 页面设置区两条直发路由（结构 / 地址，12-B S7）回传的结果摘要：视图只渲染，
 * 不碰信封原形。`reason` / `arg` / `children` 来自失败信封的机器字段（界面翻译
 * 成文案），成功只回 `{ ok: true }`。
 */
export type PageSettingsWriteResult =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      errorKind: ErrorKind;
      reason?: string;
      arg?: string;
      children?: readonly string[];
    }>;

/** 一次保存的结局；失败保留信封的 errorKind、可选文件路径与 schema 定位。 */
export type PageSaveOutcome =
  | Readonly<{ kind: 'saved' }>
  | Readonly<{
      kind: 'failed';
      errorKind: ErrorKind;
      path?: string;
      issues?: readonly PageSaveIssue[];
      diagnostics?: readonly AppDiagnostic[];
    }>;

/** 编辑页的三种局面：读取中 / 读取失败 / 就绪（含编辑与保存的进行态）。 */
export type PageEditorViewState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'loadFailed'; errorKind: ErrorKind; path?: string }>
  | Readonly<{
      status: 'ready';
      draft: PageDraft;
      /** 上次保存落盘的值：脏标记 = 当前草稿 ≠ 落盘值。 */
      saved: PageDraft;
      saving: boolean;
      outcome: PageSaveOutcome | null;
    }>;

/**
 * 预览面板的输入（容器探测 `/api/preview/<locale>/` 与 site-manifest）：
 * `stale` 表示保存成功后预览尚未重建；`buildId` 用于 iframe 缓存失效。
 */
export interface PagePreviewState {
  readonly probe: PreviewProbe;
  readonly buildId: string | null;
  readonly builtAt: string | null;
  readonly stale: boolean;
}

/** 模块字段编辑需要的候选项（来自 `/api/state`，与页面内容同一次快照）。 */
export interface PageEditorOptions {
  readonly pages: readonly PageSummaryView[];
  readonly collections: readonly CollectionSummaryView[];
  readonly works: readonly WorkSummaryView[];
  readonly assets: readonly AssetSummaryView[];
}

export interface PageEditorViewProps extends PageEditorOptions {
  readonly state: PageEditorViewState;
  /** 当前页面 id：导航状态从 props.pages 的派生投影按 id 查（ADR-0057 / D-196）。 */
  readonly pageId: string;
  /** 简介编辑的是源语言那一条；标题旁标注语言键。 */
  readonly sourceLocale: string;
  /** 编辑 / 预览双模式（任务书 §2.1）；预览模式整页换成既有预览栏。 */
  readonly mode: 'edit' | 'preview';
  readonly onModeChange: (mode: 'edit' | 'preview') => void;
  readonly onTitleChange: (title: string) => void;
  readonly onIntroChange: (intro: string) => void;
  /** 非源语言的 intro 键逐语言改（S9 多语言填充；源语言走 onIntroChange）。 */
  readonly onIntroLocaleChange: (locale: string, text: string) => void;
  readonly onWithdrawnChange: (withdrawn: boolean) => void;
  /** 画布 / 结构栏共用的模块选中态（number | null；null = 未选中，检查器回页面设置）。 */
  readonly selectedModule: number | null;
  readonly onModuleSelect: (index: number | null) => void;
  /** 模块编排（Wave 5 S5 + Wave 12 S3）：上移/下移走相邻换位，拖拽落点走任意位移；
   * 删除要经确认（onRemoveConfirm），新建 / 复制由容器调 insert / duplicate。 */
  readonly onModuleMove: (index: number, delta: -1 | 1) => void;
  readonly onModuleMoveTo: (from: number, to: number) => void;
  readonly onModuleInsert: (afterIndex: number | null, kind: NewModuleKind) => void;
  /** 「加一组」组合块（S8）：一次插两个空模块（章节+展列 / 章节+章节）。 */
  readonly onModuleInsertGroup: (afterIndex: number | null, kind: ModuleGroupKind) => void;
  readonly onModuleDuplicate: (index: number) => void;
  readonly onRemoveConfirm: (index: number) => void;
  /** 模块字段（Wave 9 S3）。 */
  readonly onModuleTitleChange: (index: number, title: string) => void;
  readonly onSectionIntroChange: (index: number, locale: string, text: string) => void;
  readonly onSourceModeChange: (index: number, mode: 'follow' | 'fixed') => void;
  readonly onFollowSourceChange: (
    index: number,
    patch: Readonly<{ collectionId?: string; includeDescendants?: boolean }>,
  ) => void;
  readonly onFixedWorkAdd: (index: number, workId: string) => void;
  /** 取材器 Drawer 确认后的批量追加（模型层逐个去重，S4）。 */
  readonly onFixedWorksAdd: (index: number, workIds: readonly string[]) => void;
  readonly onFixedWorkRemove: (index: number, position: number) => void;
  readonly onFixedWorkMove: (index: number, position: number, delta: -1 | 1) => void;
  /** fixed 条目拖拽落点（S4）：from 挪到 to。 */
  readonly onFixedWorkMoveTo: (index: number, from: number, to: number) => void;
  readonly onCatalogEntryChange: (
    moduleIndex: number,
    entryIndex: number,
    patch: Partial<CatalogEntryDraft>,
  ) => void;
  readonly onCatalogEntryAdd: (moduleIndex: number) => void;
  readonly onCatalogEntryRemove: (moduleIndex: number, entryIndex: number) => void;
  readonly onCatalogEntryMove: (moduleIndex: number, entryIndex: number, delta: -1 | 1) => void;
  /** catalog 条目拖拽落点（S4）：from 挪到 to。 */
  readonly onCatalogEntryMoveTo: (moduleIndex: number, from: number, to: number) => void;
  readonly onSave: () => void;
  /** 预览状态（S4）：缺省时面板显示「还没有可看的预览」。 */
  readonly preview?: PagePreviewState;
  /** 重新探测预览；不传时刷新按钮禁用。 */
  readonly onRefreshPreview?: () => void;
  /** 站点语言集（S5 预览语言切换；`site.locales` 投影）。 */
  readonly locales: readonly string[];
  /** 预览语言（S5）：只影响预览地址，不改编辑对象。 */
  readonly previewLocale: string;
  readonly onPreviewLocaleChange: (locale: string) => void;
  /** 当前页在预览语言下的地址段（S5 iframe 指向本页；空串 = 首页根）。 */
  readonly previewAddress: string;
  /** 保存后自动构建进行中（S5）：预览面板显示「正在生成预览…」。 */
  readonly building?: boolean;
  /** 自动构建失败（S5）：不阻塞编辑，给一句可手动重试的提示。 */
  readonly buildFailed?: boolean;
  /** 「在新窗口打开」（S5）：容器拿同一预览地址开新窗口。 */
  readonly onOpenPreviewWindow?: (url: string) => void;
  /** 当前页在各语言的地址（`project.addresses` 的本页切片，S7 页面设置）。 */
  readonly pageAddresses: Readonly<Record<string, string>>;
  /**
   * 页面设置区直发结构路由（S7：`POST /api/content/page/:id/structure`）：改父级
   * 或同级换位立即写服务端（不走草稿 / 保存循环），容器回传结果摘要供行内报错。
   */
  readonly onPageStructureChange: (
    input: Readonly<{ parentId?: string | null; order?: number }>,
  ) => Promise<PageSettingsWriteResult>;
  /** 页面设置区直发地址路由（S7：`POST /api/content/page/:id/address`）：按语言保存。 */
  readonly onPageAddressSave: (locale: string, address: string) => Promise<PageSettingsWriteResult>;
  /**
   * 窄屏判定注入（Wave 13 S1）：单测无 matchMedia 环境下的覆盖口；缺省时组件
   * 自行按视口宽 <1200px 判定（SSR / jsdom 按宽屏渲染）。
   */
  readonly viewportNarrow?: boolean;
}

export function PageEditorView(props: PageEditorViewProps): ReactElement {
  useUiLanguage();
  const text = messages.pages;
  // 添加模块面板（SideDialog 是传送门内容，SSR 不输出）；选中的类型在本地。
  const [addOpen, setAddOpen] = useState(false);
  const [addKind, setAddKind] = useState<NewModuleKind | null>(null);
  // 窄屏降抽屉（S1）：结构栏 / 检查器各一个开合态；open 与窄屏态求与，宽屏
  // 渲染分支里抽屉不出现，宽窄切换时自然收起。初始值惰性求值，见头注。
  const [structureOpen, setStructureOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [narrowViewport, setNarrowViewport] = useState(() => {
    if (props.viewportNarrow !== undefined) {
      return props.viewportNarrow;
    }
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 1199px)').matches
    );
  });
  const viewportNarrowProp = props.viewportNarrow;
  useEffect(() => {
    if (viewportNarrowProp !== undefined) {
      return;
    }
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia('(max-width: 1199px)');
    const onChange = (event: MediaQueryListEvent): void => {
      setNarrowViewport(event.matches);
    };
    query.addEventListener('change', onChange);
    return () => {
      query.removeEventListener('change', onChange);
    };
  }, [viewportNarrowProp]);
  // 「加一组」面板（S8）：组合在本地选，确认后一次插两个空模块。
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupKind, setGroupKind] = useState<ModuleGroupKind | null>(null);
  // 删除确认（两段式，Delete 键不直接删）；确认后的焦点迁移见 focusIndexRef。
  const [pendingRemove, setPendingRemove] = useState<number | null>(null);
  // 复制后的瞬时提示（Toast 是纯展示，自动消失的定时器由本组件管；SSR 不点
  // 菜单，不会出现）。
  const [duplicateNote, setDuplicateNote] = useState<string | null>(null);
  // S4 目标选择器联动：在检查器里选定本页板块目标时，画布对应卡片高亮并滚动
  // 到可视区（事件回调里直接滚，选中态变化时清除由渲染按 selectedIndex 推导）。
  const [highlightModule, setHighlightModule] = useState<number | null>(null);
  const highlightSection = useCallback((index: number): void => {
    setHighlightModule(index);
    if (typeof document === 'undefined') {
      return;
    }
    document
      .querySelector(`[data-testid="builder-card-${String(index)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, []);
  // 删除 / 新建后的焦点迁移（visual-restoration-plan.md:354 相邻项规则）。
  // 用 ref 不用 state：效果里只改 ref（react-hooks/set-state-in-effect）；落点
  // 用 document 查询（效果只在客户端跑）。
  const focusIndexRef = useRef<number | null | undefined>(undefined);
  const focusModuleRef = useRef<number | null | undefined>(undefined);
  // 面包屑只在就绪后出现（页面 → 标题）；读取中 / 读取失败只渲染一级会被
  // 标成「当前页」，语义不对，留给返回链接承担导航。
  const breadcrumb: readonly PageHeaderBreadcrumb[] | undefined =
    props.state.status === 'ready'
      ? [
          { label: messages.nav.pages, href: pagesBoardHash() },
          { label: props.state.draft.title.trim() || text.untitled },
        ]
      : undefined;
  // 焦点迁移效果依赖的模块数组：非就绪态给空数组（effect 内查不到落点即等待）。
  const readyModules: PageDraft['modules'] = useMemo(
    () => (props.state.status === 'ready' ? props.state.draft.modules : []),
    [props.state],
  );

  // 删除后的焦点迁移：等结构栏的相邻行落地再聚焦。
  useEffect(() => {
    const targetIndex = focusIndexRef.current;
    if (targetIndex === undefined || typeof document === 'undefined') {
      return;
    }
    if (targetIndex === null) {
      if (readyModules.length === 0) {
        focusIndexRef.current = undefined;
        document.getElementById('page-modules-empty')?.focus();
      }
      return;
    }
    const target = document.querySelector<HTMLElement>(
      `button[data-module-index="${String(targetIndex)}"]`,
    );
    if (target === null) {
      return; // 草稿更新未落地：等下一次 modules 变化
    }
    focusIndexRef.current = undefined;
    target.focus();
  }, [readyModules]);

  // 新建 / 复制后聚焦检查器的标题输入框（catalog 没有标题 → 第一个可聚焦字段）。
  // S3-R1：添加面板（SideDialog）关闭时 Base UI 会把焦点还原到触发器，且还原排在
  // 微任务里——立即聚焦会被还原盖掉；双 rAF 等还原落地后再把焦点交给字段。
  useEffect(() => {
    const targetIndex = focusModuleRef.current;
    if (targetIndex === undefined || typeof document === 'undefined') {
      return;
    }
    const field =
      document.querySelector<HTMLElement>(`[data-testid="module-${String(targetIndex)}-title"]`) ??
      document.querySelector<HTMLElement>(
        `[data-testid="module-${String(targetIndex)}-entry-add"]`,
      );
    if (field === null) {
      return;
    }
    focusModuleRef.current = undefined;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        field.focus();
      });
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [readyModules]);

  // 复制提示自动消失（纯客户端；卸载时清定时器）。
  useEffect(() => {
    if (duplicateNote === null || typeof window === 'undefined') {
      return;
    }
    const timer = window.setTimeout(() => {
      setDuplicateNote(null);
    }, 4000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [duplicateNote]);

  // S3-R1：选中态下 Esc 取消选中——挂 document 级 keydown（画布内 onKeyDown 只在
  // 焦点恰好落进画布时才收得到，检查器里按 Esc 之前不生效）。添加面板与删除
  // 确认开着时不挂（对话框自管 Esc）；Base UI 关菜单等场景会 preventDefault，
  // 已处理过的按键不抢。
  const escArmed =
    props.mode === 'edit' &&
    props.state.status === 'ready' &&
    props.selectedModule !== null &&
    props.selectedModule >= 0 &&
    props.selectedModule < readyModules.length;
  const onModuleSelect = props.onModuleSelect;
  useEffect(() => {
    if (!escArmed || addOpen || pendingRemove !== null || typeof document === 'undefined') {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        onModuleSelect(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [escArmed, addOpen, pendingRemove, onModuleSelect]);

  // S5：预览模式下 Esc 退出回编辑、Ctrl/Cmd+Enter 切模式——都在 document 级
  //（焦点常在 iframe 外的按钮上）。Esc 与「取消选中」按 mode 互斥不抢。
  const onModeChange = props.onModeChange;
  const mode = props.mode;
  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) {
        return;
      }
      if (event.key === 'Escape' && mode === 'preview') {
        onModeChange('edit');
        return;
      }
      if (isPreviewShortcut(event) && props.state.status === 'ready') {
        onModeChange(mode === 'edit' ? 'preview' : 'edit');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mode, onModeChange, props.state.status]);

  // S5 issue 定位：保存失败的 schema issues 映射到输入框——首个可定位的错误标红
  // 并滚动到可视区；目标模块没在检查器里时先选中它（字段落地后本效果重跑）。
  const failureIssues: readonly PageSaveIssue[] = useMemo(
    () =>
      props.state.status === 'ready' && props.state.outcome?.kind === 'failed'
        ? [...(props.state.outcome.issues ?? [])]
        : [],
    [props.state],
  );
  const firstIssueAnchor = useMemo(() => {
    for (const issue of failureIssues) {
      const selector = issueAnchorSelector(issue.path);
      if (selector !== null) {
        return selector;
      }
    }
    return null;
    // issues 数组随 outcome 引用走，内容不变不会重算。
  }, [failureIssues]);
  const firstIssueModule = useMemo(() => {
    for (const issue of failureIssues) {
      const index = issueModuleIndex(issue.path);
      if (index !== null) {
        return index;
      }
    }
    return null;
  }, [failureIssues]);
  useEffect(() => {
    if (firstIssueAnchor === null || typeof document === 'undefined') {
      return;
    }
    const target = document.querySelector<HTMLElement>(firstIssueAnchor);
    if (target === null) {
      // 模块字段不在 DOM（检查器没开着）：选中 issue 指向的模块，字段落地后重跑。
      if (firstIssueModule !== null) {
        onModuleSelect(firstIssueModule);
      }
      return;
    }
    target.classList.add('psb-input-error');
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return () => {
      target.classList.remove('psb-input-error');
    };
  }, [firstIssueAnchor, firstIssueModule, readyModules, onModuleSelect]);

  const exitPortal = (
    <TopbarPortal
      center={
        props.state.status === 'loading' ? (
          <div
            aria-hidden="true"
            className="psb-editor-top-center psb-editor-top-placeholder"
            data-psb="editor-loading-center-placeholder"
          />
        ) : undefined
      }
      left={
        <a className="btn btn-sm" data-psb="editor-exit" href={routeToHash('project')}>
          {messages.app.exitEdit}
        </a>
      }
      rightSave={
        props.state.status === 'loading' ? (
          <div
            aria-hidden="true"
            className="psb-editor-top-save psb-editor-top-placeholder"
            data-psb="editor-loading-save-placeholder"
          />
        ) : undefined
      }
    />
  );

  if (props.state.status === 'loading') {
    return (
      <div className="psb-editor-page psb-editor-page--loading" data-psb="page-editor">
        {exitPortal}
        <h1 className="psb-sr-only">{text.editorHeading}</h1>
        <div
          className="psb-editor-loading"
          data-psb="editor-loading"
          role="status"
          aria-live="polite"
        >
          <progress className="psb-editor-loading-spinner" aria-label={text.loading} />
          <p className="psb-editor-loading-text">{text.loading}</p>
        </div>
      </div>
    );
  }
  if (props.state.status === 'loadFailed') {
    return (
      <div className="psb-editor-page psb-editor-page--status" data-psb="page-editor">
        {exitPortal}
        <h1 className="psb-sr-only">{text.editorHeading}</h1>
        <div className="psb-editor-loading">
          <p className="psb-editor-loading-text" role="alert">
            {text.loadFailed}
            {messages.app.colon}
            {text.errorKinds[props.state.errorKind]}
            {props.state.path === undefined
              ? null
              : ' ' + interpolate(text.fileMissing, { path: props.state.path })}
          </p>
          <BackLink label={text.backToList} />
        </div>
      </div>
    );
  }

  const current = props.state;
  const dirty = isPageDirty(current.draft, current.saved);
  // D-164：section 目标必须落在本页章节上；失效值不能带进保存补丁。
  const sectionTargetInvalid = hasInvalidSectionTarget(current.draft.modules);
  const failure = current.outcome?.kind === 'failed' ? current.outcome : null;
  const modules = current.draft.modules;
  // 选中态按当前数组夹紧：模块被删后越界下标视同未选中（检查器回页面设置）。
  const selectedIndex =
    props.selectedModule === null ||
    props.selectedModule < 0 ||
    props.selectedModule >= modules.length
      ? null
      : props.selectedModule;
  // detail-preset 由模板渲染（任务书 §2.1）：模块区只读，只开放标题/简介/撤下。
  const detailPreset =
    props.pages.find((page) => page.id === props.pageId)?.kind === 'detail-preset';
  const dockState: SaveDockState = current.saving
    ? 'saving'
    : failure !== null
      ? 'failed'
      : dirty
        ? 'dirty'
        : 'saved';
  const dockMessage = current.saving
    ? text.saving
    : failure !== null
      ? text.saveFailed
      : dirty
        ? text.dirty
        : current.outcome?.kind === 'saved'
          ? text.saved
          : text.noChanges;

  const confirmRemove = (): void => {
    if (pendingRemove === null) {
      return;
    }
    const neighbor = neighborIndexAfterDelete(modules.length, pendingRemove);
    focusIndexRef.current = neighbor;
    props.onRemoveConfirm(pendingRemove);
    // 焦点与选中同迁：相邻模块进检查器；删空回到页面设置。
    props.onModuleSelect(neighbor);
    setPendingRemove(null);
  };

  const confirmAdd = (): void => {
    if (addKind === null) {
      return;
    }
    // 插到当前选中之后（无选中则末尾），随后自动选中新模块并把焦点交给检查器。
    const after = selectedIndex;
    props.onModuleInsert(after, addKind);
    focusModuleRef.current = after === null ? modules.length : after + 1;
    props.onModuleSelect(after === null ? modules.length : after + 1);
    setAddOpen(false);
  };

  // 组合块确认（S8）：插入位置与焦点链同单模块——选中组合的第一个模块并聚焦其标题。
  const confirmAddGroup = (): void => {
    if (groupKind === null) {
      return;
    }
    const after = selectedIndex;
    props.onModuleInsertGroup(after, groupKind);
    focusModuleRef.current = after === null ? modules.length : after + 1;
    props.onModuleSelect(after === null ? modules.length : after + 1);
    setGroupOpen(false);
  };

  const duplicateAt = (index: number): void => {
    props.onModuleDuplicate(index);
    focusModuleRef.current = index + 1;
    props.onModuleSelect(index + 1);
    setDuplicateNote(text.builder.duplicateNote);
  };

  // 结构栏 / 检查器的面板内容（S1）：宽屏放进三栏 aside，窄屏放进 SideDialog，
  // 两处同构，抽一个 JSX 复用保证窄宽切换内容一致。
  const structurePanel = (
    <>
      <div className="psb-builder-panel-head">
        <h2 className="psb-builder-panel-title">{text.builder.pagesHeading}</h2>
      </div>
      <PageSwitcher pages={props.pages} pageId={props.pageId} />
      <div className="psb-builder-panel-head psb-builder-rail-head">
        <h2 className="psb-builder-panel-title">{text.builder.modulesHeading}</h2>
      </div>
      <ModuleRail
        draft={current.draft}
        selectedIndex={selectedIndex}
        {...(detailPreset ? { detailPreset: true } : {})}
        onSelect={props.onModuleSelect}
        onMove={props.onModuleMove}
      />
    </>
  );
  const inspectorPanel =
    selectedIndex === null ? (
      <PageFields
        draft={current.draft}
        pageId={props.pageId}
        pages={props.pages}
        sourceLocale={props.sourceLocale}
        locales={props.locales}
        pageAddresses={props.pageAddresses}
        handlers={props}
      />
    ) : (
      <ModuleInspector
        draft={current.draft}
        index={selectedIndex}
        sourceLocale={props.sourceLocale}
        locales={props.locales}
        options={props}
        handlers={props}
        onHighlightSection={highlightSection}
      />
    );

  return (
    <div className="psb-editor-page" data-psb="page-editor">
      {exitPortal}
      <PageHeader
        breadcrumb={breadcrumb}
        breadcrumbLabel={messages.app.breadcrumbLabel}
        title={text.editorHeading}
        actions={<BackLink label={text.backToList} />}
      />
      <div className="psb-builder-modebar" data-psb="builder-modebar">
        <SegmentedControl
          label={text.builder.modeLabel}
          value={props.mode}
          options={[
            { value: 'edit', label: text.builder.modeEdit },
            { value: 'preview', label: text.builder.modePreview },
          ]}
          onChange={props.onModeChange}
        />
        {narrowViewport && props.mode === 'edit' ? (
          <div className="psb-builder-narrow-actions">
            <button
              type="button"
              className="psb-button psb-button--ghost"
              data-testid="builder-open-structure"
              onClick={() => {
                setStructureOpen(true);
              }}
            >
              {text.builder.structureEntry}
            </button>
            <button
              type="button"
              className="psb-button psb-button--ghost"
              data-testid="builder-open-inspector"
              onClick={() => {
                setInspectorOpen(true);
              }}
            >
              {text.builder.inspectorEntry}
            </button>
          </div>
        ) : null}
      </div>
      {props.mode === 'preview' ? (
        <section className="psb-builder-preview" data-psb="builder-preview">
          <PreviewPane
            preview={props.preview}
            locales={props.locales}
            previewLocale={props.previewLocale}
            onPreviewLocaleChange={props.onPreviewLocaleChange}
            previewAddress={props.previewAddress}
            sourceLocale={props.sourceLocale}
            dirty={dirty}
            building={props.building === true}
            {...(props.buildFailed === true ? { buildFailed: true } : {})}
            onRefresh={props.onRefreshPreview}
            {...(props.onOpenPreviewWindow === undefined
              ? {}
              : { onOpenPreviewWindow: props.onOpenPreviewWindow })}
          />
        </section>
      ) : (
        <div
          className="psb-builder-grid"
          data-psb="builder-grid"
          data-narrow={narrowViewport ? 'true' : undefined}
        >
          {narrowViewport ? null : (
            <aside className="psb-builder-modules" data-psb="builder-structure">
              {structurePanel}
            </aside>
          )}
          <section
            className="psb-builder-canvas"
            data-psb="builder-canvas"
            onClick={() => {
              props.onModuleSelect(null);
            }}
          >
            {detailPreset ? (
              <p className="psb-builder-detail-note" data-testid="builder-detail-preset-note">
                {text.builder.detailPresetNote}
              </p>
            ) : (
              <>
                <PagePendingBar
                  items={pagePendingItems(current.draft, props.collections)}
                  onSelectModule={(index) => {
                    props.onModuleSelect(index);
                    if (typeof document !== 'undefined') {
                      document
                        .querySelector(`[data-testid="builder-card-${String(index)}"]`)
                        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                    }
                  }}
                  onFocusTitle={() => {
                    if (typeof document !== 'undefined') {
                      const title = document.getElementById('page-editor-title');
                      title?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                      title?.focus();
                    }
                  }}
                />
                {modules.length === 0 ? (
                  <p className="psb-builder-empty" data-testid="page-modules-empty" tabIndex={-1}>
                    {text.modulesSection.empty}
                  </p>
                ) : (
                  <ModuleCanvas
                    draft={current.draft}
                    selectedIndex={selectedIndex}
                    sourceLocale={props.sourceLocale}
                    highlightModule={selectedIndex === null ? highlightModule : null}
                    options={props}
                    onSelect={props.onModuleSelect}
                    onMove={props.onModuleMove}
                    onMoveTo={props.onModuleMoveTo}
                    onDuplicate={duplicateAt}
                    onRemove={setPendingRemove}
                  />
                )}
                {duplicateTitleModules(modules).map((group) => (
                  <p
                    className="psb-builder-hint"
                    data-testid={`builder-duplicate-title-${String(group.indexes[0] ?? 0)}`}
                    key={group.title}
                  >
                    {interpolate(text.builder.duplicateTitleHint, {
                      count: group.indexes.length,
                      title: group.title,
                    })}
                  </p>
                ))}
                <div className="psb-inline-row">
                  <button
                    type="button"
                    className="psb-button psb-button--ghost psb-builder-add-module"
                    data-testid="builder-add-module"
                    onClick={(event: MouseEvent) => {
                      event.stopPropagation();
                      setAddKind(null);
                      setAddOpen(true);
                    }}
                  >
                    {text.builder.addModule}
                  </button>
                  <button
                    type="button"
                    className="psb-button psb-button--ghost psb-builder-add-module"
                    data-testid="builder-add-group"
                    onClick={(event: MouseEvent) => {
                      event.stopPropagation();
                      setGroupKind(null);
                      setGroupOpen(true);
                    }}
                  >
                    {text.builder.addGroup}
                  </button>
                </div>
                {duplicateNote === null ? null : <Toast message={duplicateNote} tone="info" />}
              </>
            )}
          </section>
          {narrowViewport ? null : (
            <aside className="psb-builder-settings" data-psb="builder-settings">
              {inspectorPanel}
            </aside>
          )}
        </div>
      )}
      <SaveDock
        state={dockState}
        message={dockMessage}
        saveLabel={current.saving ? text.saving : text.save}
        onSave={props.onSave}
        saveDisabled={!dirty || sectionTargetInvalid}
        saveTestId="page-save"
        shortcutLabel="Ctrl / Cmd + S"
        {...(failure === null ? {} : { error: <SaveError failure={failure} /> })}
        {...(sectionTargetInvalid
          ? {
              actions: (
                <p
                  className="psb-builder-save-blocked"
                  data-testid="page-save-blocked"
                  role="alert"
                >
                  {text.modulesSection.fields.sectionWarning}
                </p>
              ),
            }
          : {})}
      />
      <ConfirmDialog
        open={pendingRemove !== null}
        title={text.modulesSection.removeConfirmTitle}
        message={interpolate(text.modulesSection.removeConfirmMessage, {
          label: pendingRemove === null ? '' : (moduleLabel(modules[pendingRemove] ?? null) ?? ''),
        })}
        confirmLabel={text.modulesSection.remove}
        cancelLabel={text.deleteCancel}
        onConfirm={confirmRemove}
        onCancel={() => {
          setPendingRemove(null);
        }}
      />
      <SideDialog
        open={addOpen}
        onClose={() => {
          setAddOpen(false);
        }}
        title={text.builder.addDialogTitle}
        closeLabel={text.builder.addCancel}
        footer={
          <>
            <button
              type="button"
              className="psb-button psb-button--ghost"
              data-testid="builder-add-cancel"
              onClick={() => {
                setAddOpen(false);
              }}
            >
              {text.builder.addCancel}
            </button>
            <button
              type="button"
              className="psb-button psb-button--primary"
              data-testid="builder-add-confirm"
              disabled={addKind === null}
              onClick={confirmAdd}
            >
              {text.builder.addConfirm}
            </button>
          </>
        }
      >
        <div className="psb-builder-kind-options">
          {MODULE_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              className="psb-builder-kind-option"
              aria-pressed={addKind === kind}
              data-testid={`builder-add-kind-${kind}`}
              onClick={() => {
                setAddKind(kind);
              }}
            >
              <strong>{text.modulesSection.typeLabels[kind]}</strong>
              <span>{text.builder.kindHints[kind]}</span>
            </button>
          ))}
        </div>
      </SideDialog>
      <SideDialog
        open={groupOpen}
        onClose={() => {
          setGroupOpen(false);
        }}
        title={text.builder.groupDialogTitle}
        closeLabel={text.builder.groupCancel}
        footer={
          <>
            <button
              type="button"
              className="psb-button psb-button--ghost"
              data-testid="builder-group-cancel"
              onClick={() => {
                setGroupOpen(false);
              }}
            >
              {text.builder.groupCancel}
            </button>
            <button
              type="button"
              className="psb-button psb-button--primary"
              data-testid="builder-group-confirm"
              disabled={groupKind === null}
              onClick={confirmAddGroup}
            >
              {text.builder.groupConfirm}
            </button>
          </>
        }
      >
        <div className="psb-builder-kind-options">
          {MODULE_GROUP_KEYS.map((kind) => {
            const hints = moduleGroupHints()[kind];
            return (
              <button
                key={kind}
                type="button"
                className="psb-builder-kind-option"
                aria-pressed={groupKind === kind}
                data-testid={`builder-group-kind-${kind}`}
                onClick={() => {
                  setGroupKind(kind);
                }}
              >
                <strong>{hints.label}</strong>
                <span>{hints.hint}</span>
              </button>
            );
          })}
        </div>
      </SideDialog>
      {narrowViewport ? (
        <>
          <SideDialog
            open={structureOpen}
            onClose={() => {
              setStructureOpen(false);
            }}
            title={text.builder.structureDrawerTitle}
            closeLabel={text.builder.narrowClose}
            dataPsb="builder-structure-drawer"
          >
            {structurePanel}
          </SideDialog>
          <SideDialog
            open={inspectorOpen}
            onClose={() => {
              setInspectorOpen(false);
            }}
            title={selectedIndex === null ? text.builder.pageSection : text.builder.moduleSection}
            closeLabel={text.builder.narrowClose}
            dataPsb="builder-inspector-drawer"
          >
            {inspectorPanel}
          </SideDialog>
        </>
      ) : null}
    </div>
  );
}

/**
 * 「加一组」组合选项的文案键（S8；只在组合弹层用）。文案在组件渲染时按当前
 * 语言表取（moduleGroupHints()）——模块级常量持有 messages 的**字符串值**会锁死
 * 加载时的语言（Wave 13 S4：键集在 en 表里的快照是 zh 字样）。
 */
const MODULE_GROUP_KEYS: readonly ModuleGroupKind[] = ['heading-gallery', 'narrative'];

function moduleGroupHints(): Readonly<
  Record<ModuleGroupKind, Readonly<{ label: string; hint: string }>>
> {
  const text = messages.pages.builder;
  return {
    'heading-gallery': {
      label: text.groupHeadingGallery,
      hint: text.groupHeadingGalleryHint,
    },
    narrative: {
      label: text.groupNarrative,
      hint: text.groupNarrativeHint,
    },
  };
}

/** 模块编辑需要的候选项与回调（PageEditorView 的 props 子集）。 */
type ModuleEditHandlers = Pick<
  PageEditorViewProps,
  | 'onModuleMove'
  | 'onRemoveConfirm'
  | 'onModuleTitleChange'
  | 'onSectionIntroChange'
  | 'onSourceModeChange'
  | 'onFollowSourceChange'
  | 'onFixedWorkAdd'
  | 'onFixedWorksAdd'
  | 'onFixedWorkRemove'
  | 'onFixedWorkMove'
  | 'onFixedWorkMoveTo'
  | 'onCatalogEntryChange'
  | 'onCatalogEntryAdd'
  | 'onCatalogEntryRemove'
  | 'onCatalogEntryMove'
  | 'onCatalogEntryMoveTo'
>;

/** 添加面板的三选一（三类闭集，data-model.md §6.3；顺序即面板顺序）。 */
const MODULE_KINDS: readonly NewModuleKind[] = ['catalog', 'section', 'gallery'];

/**
 * 结构栏上段：站点页面切换器（与 #/pages 同一份数据；当前页高亮，点击换页——
 * 换页就是换 hash，容器按 key 重挂载）。
 */
function PageSwitcher(props: { pages: readonly PageSummaryView[]; pageId: string }): ReactElement {
  return (
    <ul className="psb-builder-page-list" data-testid="builder-page-list">
      {props.pages.map((page) => (
        <li key={page.id}>
          <a
            className="psb-builder-page-link"
            href={pageEditorHash(page.id)}
            aria-current={page.id === props.pageId ? 'page' : undefined}
            data-current={page.id === props.pageId ? 'true' : undefined}
            data-testid={`builder-page-link-${page.id}`}
          >
            {page.title === '' ? messages.pages.untitled : page.title}
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * 结构栏下段：本页模块有序列表（序号 / 类型 / 标题摘要），点选与画布选中态
 * 双向同步；上移/下移按钮保留在这里，作为拖拽之外的纯键盘路径（任务书 §2.11）。
 * detail-preset 只读：行退化为纯文本，无点选与编排。
 */
function ModuleRail(props: {
  draft: PageDraft;
  selectedIndex: number | null;
  detailPreset?: boolean;
  onSelect: (index: number | null) => void;
  onMove: (index: number, delta: -1 | 1) => void;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const modules = props.draft.modules;
  if (modules.length === 0) {
    return (
      <p className="psb-builder-panel-note" id="page-modules-empty" tabIndex={-1}>
        {text.empty}
      </p>
    );
  }
  return (
    <ol className="psb-builder-module-list" data-testid="page-modules-list">
      {modules.map((module, index) => (
        <li key={index} className="psb-builder-module-item">
          {props.detailPreset === true ? (
            <span className="psb-builder-module-select" data-testid={`module-${index}-summary`}>
              <span className="psb-builder-module-index">
                {interpolate(messages.pages.builder.index, { index: index + 1 })}
              </span>
              <span className="psb-builder-module-type">
                {text.typeLabels[module.display.type]}
              </span>
              <span className="psb-builder-module-title">{moduleTitle(module)}</span>
              <span className="psb-builder-module-meta">{moduleMeta(module)}</span>
            </span>
          ) : (
            <>
              <button
                type="button"
                className="psb-builder-module-select"
                data-module-index={index}
                data-testid={`module-${index}-select`}
                data-selected={index === props.selectedIndex ? 'true' : undefined}
                aria-pressed={index === props.selectedIndex}
                onClick={() => {
                  props.onSelect(index);
                }}
              >
                <span className="psb-builder-module-index">
                  {interpolate(messages.pages.builder.index, { index: index + 1 })}
                </span>
                <span className="psb-builder-module-type">
                  {text.typeLabels[module.display.type]}
                </span>
                <span className="psb-builder-module-title">{moduleTitle(module)}</span>
                <span className="psb-builder-module-meta">{moduleMeta(module)}</span>
              </button>
              <div className="psb-builder-module-actions">
                <button
                  type="button"
                  className="psb-button psb-button--ghost"
                  disabled={index === 0}
                  aria-label={interpolate(text.moveUp, { index })}
                  onClick={() => {
                    props.onMove(index, -1);
                  }}
                >
                  {text.moveUp}
                </button>
                <button
                  type="button"
                  className="psb-button psb-button--ghost"
                  disabled={index === modules.length - 1}
                  aria-label={interpolate(text.moveDown, { index })}
                  onClick={() => {
                    props.onMove(index, 1);
                  }}
                >
                  {text.moveDown}
                </button>
              </div>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

/**
 * 页内校验汇总条（S11，任务书 §2.10）：「本页 N 处待处理」+ 逐项跳转按钮——
 * 页面级（标题）聚焦标题输入框，模块级选中对应模块并把画布卡片滚进可视区。
 * 纯提示不阻断保存；条目口径见 pagePendingItems（零新增诊断 code）。
 */
function PagePendingBar(props: {
  items: readonly PagePendingItem[];
  onSelectModule: (index: number) => void;
  onFocusTitle: () => void;
}): ReactElement | null {
  const text = messages.pages.builder;
  if (props.items.length === 0) {
    return null;
  }
  return (
    <div className="psb-builder-pending-bar" data-testid="builder-pending-bar">
      <span className="psb-builder-pending-heading">
        {interpolate(text.pendingHeading, { count: props.items.length })}
      </span>
      <span className="psb-builder-pending-jumps">
        {props.items.map((item, index) => (
          <button
            key={`${item.kind}:${String(item.moduleIndex)}:${String(index)}`}
            type="button"
            className="psb-button psb-button--ghost"
            data-testid={`builder-pending-jump-${String(index)}`}
            onClick={(event: MouseEvent) => {
              event.stopPropagation();
              if (item.moduleIndex === null) {
                props.onFocusTitle();
              } else {
                props.onSelectModule(item.moduleIndex);
              }
            }}
          >
            {item.moduleIndex === null
              ? text.pendingPageTitle
              : interpolate(text.pendingModule, { index: item.moduleIndex + 1 })}
          </button>
        ))}
      </span>
    </div>
  );
}

/**
 * 画布：模块卡片竖流（role=list / listitem / 选中卡 aria-current）。卡片头 =
 * 拖拽手柄 + 类型名 + 标题（空标题给「待填写」徽章，不阻断保存）+ 折叠箭头 +
 * 行菜单（上移/下移/复制/删除，aria-label 带模块标题）；选中卡展开编辑态摘要
 * （字段摘要，不是渲染后的样子——完整字段编辑在检查器）。拖拽是 HTML5 原生
 * 通道（落点高亮、松手走 moveModuleTo），只做单测（Windows e2e 不稳）。
 */
function ModuleCanvas(props: {
  draft: PageDraft;
  selectedIndex: number | null;
  sourceLocale: string;
  /** 目标选择器联动高亮（S4）：检查器选定板块目标时对应卡片点亮。 */
  highlightModule: number | null;
  options: PageEditorOptions;
  onSelect: (index: number | null) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onMoveTo: (from: number, to: number) => void;
  onDuplicate: (index: number) => void;
  onRemove: (index: number) => void;
}): ReactElement {
  const text = messages.pages;
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const modules = props.draft.modules;
  return (
    <ul
      className="psb-builder-cards"
      role="list"
      aria-label={text.builder.canvasLabel}
      data-testid="builder-cards"
    >
      {modules.map((module, index) => {
        const selected = index === props.selectedIndex;
        const label = moduleLabel(module);
        const title = cardTitle(module);
        return (
          <li
            key={index}
            role="listitem"
            className="psb-builder-card"
            data-testid={`builder-card-${index}`}
            data-selected={selected ? 'true' : undefined}
            data-highlight={
              props.highlightModule !== null && index === props.highlightModule ? 'true' : undefined
            }
            data-drop={dragOver === index && dragFrom !== null ? 'true' : undefined}
            aria-current={selected ? 'true' : undefined}
            onClick={stopCardClick(props.onSelect, index)}
            onDragOver={(event) => {
              if (dragFrom === null) {
                return;
              }
              event.preventDefault();
              setDragOver((current) => (current === index ? current : index));
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragFrom !== null && dragFrom !== index) {
                props.onMoveTo(dragFrom, index);
              }
              setDragFrom(null);
              setDragOver(null);
            }}
            onDragEnd={() => {
              setDragFrom(null);
              setDragOver(null);
            }}
          >
            <div className="psb-builder-card-head">
              <span
                className="psb-builder-card-handle"
                aria-hidden="true"
                draggable
                title={messages.pages.builder.dragHandle}
                data-testid={`builder-card-${index}-handle`}
                onDragStart={() => {
                  setDragFrom(index);
                }}
              >
                <GripIcon size={14} />
              </span>
              <span className="psb-builder-card-type">
                {text.modulesSection.typeLabels[module.display.type]}
              </span>
              <span className="psb-builder-card-title">
                {title ?? <Badge tone="warning">{text.builder.untitledBadge}</Badge>}
              </span>
              <button
                type="button"
                className="psb-button psb-button--ghost psb-builder-card-toggle"
                aria-expanded={selected}
                aria-label={interpolate(
                  selected ? text.builder.collapseCard : text.builder.expandCard,
                  { title: label },
                )}
                data-testid={`builder-card-${index}-toggle`}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onSelect(selected ? null : index);
                }}
              >
                <ChevronDownIcon size={14} />
              </button>
              <Menu.Root>
                <Menu.Trigger
                  aria-label={interpolate(text.builder.menuAria, { title: label })}
                  className="psb-row-menu-trigger psb-builder-card-menu"
                  data-testid={`builder-card-${index}-menu`}
                >
                  <MoreHorizontalIcon size={14} />
                </Menu.Trigger>
                <Menu.Portal className="psb-dialog-portal">
                  <Menu.Positioner
                    align="end"
                    className="psb-row-menu-positioner"
                    side="bottom"
                    sideOffset={4}
                  >
                    <Menu.Popup className="psb-row-menu-list">
                      {/* 菜单挂在卡片自己的 React 子树里：激活点击会沿传送门冒泡回
                      卡片 onClick（重新选中旧下标），把操作后的选中/焦点迁移覆盖
                      掉，所以每项先 stopPropagation（S3-R1）。 */}
                      <Menu.Item
                        className="psb-row-menu-item"
                        disabled={index === 0}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onMove(index, -1);
                        }}
                      >
                        {text.modulesSection.moveUp}
                      </Menu.Item>
                      <Menu.Item
                        className="psb-row-menu-item"
                        disabled={index === modules.length - 1}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onMove(index, 1);
                        }}
                      >
                        {text.modulesSection.moveDown}
                      </Menu.Item>
                      <Menu.Item
                        className="psb-row-menu-item"
                        data-psb={`module-${index}-duplicate`}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onDuplicate(index);
                        }}
                      >
                        {text.builder.duplicate}
                      </Menu.Item>
                      <Menu.Item
                        className="psb-row-menu-item psb-row-menu-item--danger"
                        data-psb={`module-${index}-remove`}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onRemove(index);
                        }}
                      >
                        {text.modulesSection.remove}
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            </div>
            {selected ? (
              <div className="psb-builder-card-body" data-testid={`module-${index}-summary`}>
                <ModuleCardBody
                  module={module}
                  sourceLocale={props.sourceLocale}
                  options={props.options}
                />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** 卡片点击选中（stopPropagation：别让冒泡到画布空白的「取消选中」盖掉）。 */
function stopCardClick(
  onSelect: (index: number | null) => void,
  index: number,
): (event: MouseEvent) => void {
  return (event) => {
    event.stopPropagation();
    onSelect(index);
  };
}

/** 选中模块在检查器里的字段编辑（原 ModuleSettings 的单模块形态）。 */
function ModuleInspector(props: {
  draft: PageDraft;
  index: number;
  sourceLocale: string;
  /** 站点语言集（S9）：章节 intro 的语言 tab 按它渲染。 */
  locales: readonly string[];
  options: PageEditorOptions;
  handlers: ModuleEditHandlers;
  onHighlightSection: (index: number) => void;
}): ReactElement | null {
  const module = props.draft.modules[props.index];
  if (module === undefined) {
    return null;
  }
  return (
    <section className="psb-builder-section" data-psb="builder-module-settings">
      <h2 className="psb-builder-panel-title">{messages.pages.builder.moduleSection}</h2>
      <ModuleEditor
        module={module}
        index={props.index}
        sourceLocale={props.sourceLocale}
        locales={props.locales}
        options={props.options}
        handlers={props.handlers}
        allModules={props.draft.modules}
        sections={sectionTargetOptions(props.draft.modules)}
        onHighlightSection={props.onHighlightSection}
      />
    </section>
  );
}

/** 卡片体的编辑态摘要：字段摘要 + fixed 取材的缩略图行（80px），不是渲染结果。 */
function ModuleCardBody(props: {
  module: PageModuleDraft;
  sourceLocale: string;
  options: PageEditorOptions;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const content = props.module.content;
  if (content.type === 'unknown') {
    return <p className="psb-builder-hint">{text.fields.unknownModule}</p>;
  }
  if (content.type === 'catalog') {
    return (
      <ul className="psb-builder-card-list">
        {content.entries.length === 0 ? (
          <li className="psb-builder-hint">{text.fields.noEntries}</li>
        ) : null}
        {content.entries.map((entry, entryIndex) => (
          <li key={entryIndex}>{entry.title === '' ? text.fields.untitledSection : entry.title}</li>
        ))}
      </ul>
    );
  }
  const source = content.source;
  const workById = new Map(props.options.works.map((work) => [work.id, work] as const));
  return (
    <div className="psb-builder-card-fields">
      {content.type === 'section' && (content.intro[props.sourceLocale] ?? '') !== '' ? (
        <p className="psb-builder-hint">{content.intro[props.sourceLocale]}</p>
      ) : null}
      <p className="psb-builder-hint">
        {source?.mode === 'follow'
          ? `${text.sourceLabels.follow} · ${
              props.options.collections.find((collection) => collection.id === source.collectionId)
                ?.name ?? source.collectionId
            }`
          : source?.mode === 'fixed'
            ? `${text.sourceLabels.fixed} · ${interpolate(text.entryCount, {
                count: source.workIds.length,
              })}`
            : text.fields.chooseSource}
      </p>
      {source?.mode === 'fixed' && source.workIds.length > 0 ? (
        <ul className="psb-builder-card-thumbs" data-testid={`card-${content.type}-thumbs`}>
          {source.workIds.map((workId) => (
            <li key={workId} title={workLabel(props.options.works, workId)}>
              <WorkThumb assetId={workById.get(workId)?.coverAssetId ?? null} size="entry" />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** 预览设备的四档宽度（任务书 §2.1：390 / 767 / 1120 / 1600，顺序即面板顺序）。 */
const DEVICE_WIDTHS: readonly { readonly width: string; readonly px: number }[] = [
  { width: '390', px: 390 },
  { width: '767', px: 767 },
  { width: '1120', px: 1120 },
  { width: '1600', px: 1600 },
];

/**
 * 中栏（S5 深化）：预览语言按 site.locales 切换、设备宽度四档、iframe 指向当前页
 * 地址、「在新窗口打开」同一 URL、构建中提示与未保存横幅；Esc 退出归视图层。
 */
export function PreviewPane(props: {
  preview: PagePreviewState | undefined;
  locales: readonly string[];
  previewLocale: string;
  onPreviewLocaleChange: (locale: string) => void;
  previewAddress: string;
  /** 站点源语言（S9）：该页在预览语言没有地址时给「未发布此页」说明而非 404。 */
  sourceLocale: string;
  dirty: boolean;
  building: boolean;
  buildFailed?: boolean;
  onRefresh: (() => void) | undefined;
  onOpenPreviewWindow?: (url: string) => void;
}): ReactElement {
  const text = messages.pages.preview;
  const [deviceWidth, setDeviceWidth] = useState('1120');
  const ready = props.preview !== undefined && props.preview.probe.state === 'ready';
  const buildId = props.preview?.buildId ?? null;
  // S9：该页在预览语言没有地址 = 构建不生成该语言版本；说明页替代 404 的 iframe
  //（源语言无地址是既有数据形态，保持原行为不拦截）。
  const unpublished = props.previewLocale !== props.sourceLocale && props.previewAddress === '';
  const localePath = encodeURIComponent(props.previewLocale);
  const addressPath =
    props.previewAddress === '' || props.previewAddress === 'index'
      ? '/'
      : '/' + props.previewAddress.split('/').map(encodeURIComponent).join('/') + '/';
  const src =
    `/api/preview/${localePath}${addressPath}` +
    (buildId === null ? '' : `?v=${encodeURIComponent(buildId)}`);
  const locales = props.locales.length === 0 ? [props.previewLocale] : props.locales;
  return (
    <>
      <div className="psb-builder-preview-bar" data-psb="builder-preview-bar">
        <SegmentedControl
          label={text.previewLocale}
          value={props.previewLocale}
          options={locales.map((locale) => ({ value: locale, label: locale }))}
          onChange={props.onPreviewLocaleChange}
        />
        <SegmentedControl
          label={text.deviceWidth}
          value={deviceWidth}
          options={DEVICE_WIDTHS.map((entry) => ({
            value: entry.width,
            label: entry.width,
          }))}
          onChange={setDeviceWidth}
        />
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid="preview-refresh"
          disabled={props.onRefresh === undefined}
          onClick={() => {
            props.onRefresh?.();
          }}
        >
          {text.refresh}
        </button>
        {props.onOpenPreviewWindow === undefined ? null : (
          <button
            type="button"
            className="psb-button psb-button--ghost"
            data-testid="preview-open-window"
            onClick={() => {
              props.onOpenPreviewWindow?.(src);
            }}
          >
            {text.openWindow}
          </button>
        )}
      </div>
      {props.building ? (
        <p
          className="psb-builder-preview-note"
          data-testid="builder-preview-building"
          role="status"
        >
          {text.building}
        </p>
      ) : null}
      {props.buildFailed === true && !props.building ? (
        <p
          className="psb-builder-preview-note"
          data-testid="builder-preview-build-failed"
          role="alert"
        >
          {text.buildFailed}
        </p>
      ) : null}
      {props.dirty ? (
        <p className="psb-builder-preview-note" data-testid="builder-preview-dirty" role="status">
          {text.staleBanner}
        </p>
      ) : null}
      {props.preview === undefined || !ready ? null : (
        <div className="psb-builder-preview-meta" data-testid="builder-preview-meta">
          <span>{text.builtAtPrefix + formatBuiltAt(props.preview.builtAt)}</span>
          <Badge tone={props.preview.stale ? 'warning' : 'success'}>
            {props.preview.stale ? text.stale : text.fresh}
          </Badge>
        </div>
      )}
      {unpublished ? (
        <div className="psb-builder-pending" data-testid="builder-preview-unpublished">
          <p className="psb-builder-pending-title">{text.previewUnpublished}</p>
          <p className="psb-builder-pending-description">
            {interpolate(text.previewUnpublishedHint, { locale: props.previewLocale })}
          </p>
        </div>
      ) : ready ? (
        <PreviewFrame
          src={src}
          kind="preview"
          device="desktop"
          maxWidth={DEVICE_WIDTHS.find((entry) => entry.width === deviceWidth)?.px ?? 1120}
          title={text.heading}
        />
      ) : (
        <div className="psb-builder-pending" data-testid="builder-preview-pending">
          <p className="psb-builder-pending-title">{text.pendingTitle}</p>
          <p className="psb-builder-pending-description">{text.pendingDescription}</p>
          <a className="psb-button psb-button--secondary" href={routeToHash('preview')}>
            {text.goBuild}
          </a>
        </div>
      )}
    </>
  );
}

/**
 * 右栏上半：页面信息（标题 / 简介 / 结构 / 导航状态 / 撤下 / 地址；正文已退场，
 * ADR-0058）。
 *
 * S7 页面结构与地址（ADR-0056 / D-195）：父级选择（选项排除自身与后代）与同级
 * 上移/下移直发结构路由，地址按语言一行（ui-kit AddressInput）逐行保存直发地址
 * 路由——都不走草稿 / 保存循环；行内报错 + 成功提示由本组件自持。地址草稿只存
 * 「与已保存值不同的键」，保存成功清掉对应键即回落到刷新后的已保存值。
 */
function PageFields(props: {
  draft: PageDraft;
  pageId: string;
  pages: readonly PageSummaryView[];
  sourceLocale: string;
  locales: readonly string[];
  pageAddresses: Readonly<Record<string, string>>;
  handlers: Pick<
    PageEditorViewProps,
    | 'onTitleChange'
    | 'onIntroChange'
    | 'onIntroLocaleChange'
    | 'onWithdrawnChange'
    | 'onPageStructureChange'
    | 'onPageAddressSave'
  >;
}): ReactElement {
  const lang = useUiLanguage();
  const text = messages.pages;
  const settings = text.pageSettings;
  // S9 多语言填充：intro 按语言 tab 切换；源语言那条是必填主字段，其余语言
  // 未填给「回退源语言」提示与「从源语言复制」（用户主动动作，不自动填充）。
  const locales = props.locales.length === 0 ? [props.sourceLocale] : props.locales;
  const [activeIntroLocale, setActiveIntroLocale] = useState(props.sourceLocale);
  const introLocale = locales.includes(activeIntroLocale) ? activeIntroLocale : props.sourceLocale;
  const activeIntroText =
    introLocale === props.sourceLocale
      ? props.draft.intro
      : (props.draft.introLocales[introLocale] ?? '');
  const introUnfilled = introLocale !== props.sourceLocale && activeIntroText === '';
  // 导航状态只读展示（ADR-0057 / D-196）：inNavigation 是 /api/state 的派生投影，
  // 勾选框已退场，编辑入口是「管理导航」链接（#/navigation）。
  const inNavigation = props.pages.find((page) => page.id === props.pageId)?.inNavigation ?? false;

  // —— S7 结构：父级 + 同级换位（直发路由）——
  const [settingsBusy, setSettingsBusy] = useState(false);
  const settingsBusyRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const [structureError, setStructureError] = useState<PageSettingsWriteResult | null>(null);
  const [addressErrors, setAddressErrors] = useState<
    Readonly<Record<string, PageSettingsWriteResult>>
  >({});
  const [addressDrafts, setAddressDrafts] = useState<Readonly<Record<string, string>>>({});
  const [savedNote, setSavedNote] = useState<string | null>(null);

  // 复制提示同款：成功提示 4 秒自清（纯客户端）。
  useEffect(() => {
    if (savedNote === null || typeof window === 'undefined') {
      return;
    }
    const timer = window.setTimeout(() => {
      setSavedNote(null);
    }, 4000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [savedNote]);

  const self = props.pages.find((page) => page.id === props.pageId);
  const currentParentId = self?.parentId ?? null;
  const siblingUpOrder = self === undefined ? null : siblingSwapOrder(props.pages, self.id, -1);
  const siblingDownOrder = self === undefined ? null : siblingSwapOrder(props.pages, self.id, 1);
  // 父级选项 = 全部页面去掉自身与后代（S7）；顺序沿用列表给定序（与页面切换器一致）。
  const parentOptions = useMemo(() => {
    const excluded = pageSubtreeIds(props.pages, props.pageId);
    return props.pages.filter((page) => !excluded.has(page.id));
  }, [props.pages, props.pageId]);

  const runStructure = async (
    input: Readonly<{ parentId?: string | null; order?: number }>,
  ): Promise<void> => {
    if (settingsBusyRef.current || settingsBusy) {
      return;
    }
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setStructureError(null);
    try {
      const result = await props.handlers.onPageStructureChange(input);
      if (!aliveRef.current) return;
      if (result.ok) {
        setSavedNote(settings.structureSaved);
      } else {
        setStructureError(result);
      }
    } catch {
      if (aliveRef.current) {
        setStructureError({ ok: false, errorKind: 'internal' });
      }
    } finally {
      settingsBusyRef.current = false;
      if (aliveRef.current) {
        setSettingsBusy(false);
      }
    }
  };

  const runAddressSave = async (locale: string): Promise<void> => {
    const value = addressValueOf(locale);
    if (settingsBusyRef.current || settingsBusy) {
      return;
    }
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setAddressErrors((current) => {
      const next = { ...current };
      delete next[locale];
      return next;
    });
    try {
      const result = await props.handlers.onPageAddressSave(locale, value);
      if (!aliveRef.current) return;
      if (result.ok) {
        setAddressDrafts((current) => {
          const next = { ...current };
          delete next[locale];
          return next;
        });
        setSavedNote(settings.addressSaved);
      } else {
        setAddressErrors((current) => ({ ...current, [locale]: result }));
      }
    } catch {
      if (aliveRef.current) {
        setAddressErrors((current) => ({
          ...current,
          [locale]: { ok: false, errorKind: 'internal' },
        }));
      }
    } finally {
      settingsBusyRef.current = false;
      if (aliveRef.current) {
        setSettingsBusy(false);
      }
    }
  };

  function addressValueOf(locale: string): string {
    return addressDrafts[locale] ?? props.pageAddresses[locale] ?? '';
  }

  /** 子页 id → 标题（children 回显用）；查不到标题回退「未命名页面」。 */
  const titlesOf = (ids: readonly string[]): string =>
    formatLocaleList(
      ids.map((id) => props.pages.find((page) => page.id === id)?.title.trim() || text.untitled),
      lang,
    );

  const structureErrorText = (result: PageSettingsWriteResult): string => {
    if (result.ok) {
      return '';
    }
    if (result.reason === 'invalid-parent') {
      return settings.structureInvalidParent;
    }
    if (result.reason === 'parent-cycle') {
      return settings.structureParentCycle;
    }
    if (result.reason === 'invalid-state') {
      return interpolate(settings.structureChildrenInvalid, {
        titles: titlesOf(result.children ?? []),
      });
    }
    if (result.reason === 'not-found') {
      return settings.pageNotFound;
    }
    return `${settings.writeFailed}${messages.app.colon}${text.errorKinds[result.errorKind]}`;
  };

  const addressErrorText = (result: PageSettingsWriteResult): string => {
    if (result.ok) {
      return '';
    }
    if (result.errorKind === 'usage') {
      return result.arg === 'locale' ? settings.addressLocaleInvalid : settings.addressInvalid;
    }
    if (result.reason === 'duplicate-address') {
      return settings.addressDuplicate;
    }
    if (result.reason === 'entry-address-protected') {
      // 站点入口地址守卫（ADR-0087 / D-244）：当前首页的语言根不能在改址里改走。
      return settings.addressEntryProtected;
    }
    if (result.reason === 'invalid-state') {
      return interpolate(settings.addressChildrenInvalid, {
        titles: titlesOf(result.children ?? []),
      });
    }
    if (result.reason === 'not-found') {
      return settings.pageNotFound;
    }
    return `${settings.writeFailed}${messages.app.colon}${text.errorKinds[result.errorKind]}`;
  };

  return (
    <section className="psb-builder-section" data-psb="builder-page-settings">
      <h2 className="psb-builder-panel-title">{messages.pages.builder.pageSection}</h2>
      <div className="psb-builder-field">
        <label htmlFor="page-editor-title">{text.titleLabel}</label>
        <input
          id="page-editor-title"
          className="psb-input"
          value={props.draft.title}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            props.handlers.onTitleChange(event.currentTarget.value);
          }}
        />
      </div>
      <div className="psb-builder-field" data-testid="page-settings-intro">
        <span className="psb-builder-field-label">{text.introLabel}</span>
        <div className="psb-inline-row" data-testid="page-intro-locale-tabs">
          {locales.map((locale) => {
            const value =
              locale === props.sourceLocale
                ? props.draft.intro
                : (props.draft.introLocales[locale] ?? '');
            const unfilled = locale !== props.sourceLocale && value === '';
            return (
              <button
                key={locale}
                type="button"
                className="psb-button psb-button--ghost"
                data-testid={`page-intro-locale-${locale}`}
                aria-pressed={introLocale === locale}
                onClick={() => {
                  setActiveIntroLocale(locale);
                }}
              >
                {locale + (unfilled ? ' ·' + text.pageSettings.tabUnfilled : '')}
              </button>
            );
          })}
        </div>
        {introLocale === props.sourceLocale ? (
          <textarea
            id="page-editor-intro"
            className="psb-input psb-editor-intro"
            value={props.draft.intro}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
              props.handlers.onIntroChange(event.currentTarget.value);
            }}
            spellCheck={false}
          />
        ) : (
          <>
            <textarea
              id={`page-editor-intro-${introLocale}`}
              data-testid={`page-editor-intro-${introLocale}`}
              className="psb-input psb-editor-intro"
              value={activeIntroText}
              onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
                props.handlers.onIntroLocaleChange(introLocale, event.currentTarget.value);
              }}
              spellCheck={false}
            />
            {introUnfilled ? (
              <p className="psb-builder-hint" data-testid="page-intro-unfilled-hint">
                {text.pageSettings.introUnfilled}
              </p>
            ) : null}
            <button
              type="button"
              className="psb-button psb-button--ghost"
              data-testid="page-intro-copy-from-source"
              disabled={props.draft.intro === '' || activeIntroText === props.draft.intro}
              onClick={() => {
                props.handlers.onIntroLocaleChange(introLocale, props.draft.intro);
              }}
            >
              {text.pageSettings.copyFromSource}
            </button>
          </>
        )}
      </div>
      <div className="psb-builder-field" data-testid="page-settings-structure">
        <label htmlFor="page-settings-parent">{settings.parentLabel}</label>
        <Select
          ariaLabel={settings.parentLabel}
          dataPsb="page-settings-parent"
          disabled={settingsBusy}
          id="page-settings-parent"
          onValueChange={(value) => {
            void runStructure({ parentId: value === '__root__' ? null : value });
          }}
          options={[
            { value: '__root__', label: settings.parentRoot },
            ...parentOptions.map((page) => ({
              value: page.id,
              label: page.title.trim() || text.untitled,
            })),
          ]}
          testId="page-settings-parent"
          value={currentParentId === null ? '__root__' : currentParentId}
        />
        <div className="psb-inline-row">
          <button
            type="button"
            className="psb-button psb-button--ghost"
            data-testid="page-settings-sibling-up"
            disabled={settingsBusy || siblingUpOrder === null}
            onClick={() => {
              if (siblingUpOrder !== null) {
                void runStructure({ order: siblingUpOrder });
              }
            }}
          >
            {settings.siblingMoveUp}
          </button>
          <button
            type="button"
            className="psb-button psb-button--ghost"
            data-testid="page-settings-sibling-down"
            disabled={settingsBusy || siblingDownOrder === null}
            onClick={() => {
              if (siblingDownOrder !== null) {
                void runStructure({ order: siblingDownOrder });
              }
            }}
          >
            {settings.siblingMoveDown}
          </button>
        </div>
        {structureError === null ? null : (
          <p
            className="psb-builder-save-blocked"
            data-testid="page-settings-structure-error"
            role="alert"
          >
            {structureErrorText(structureError)}
          </p>
        )}
      </div>
      <div className="psb-builder-field psb-builder-nav-status">
        <span className="psb-builder-nav-status-label">{text.navigationStatus}</span>
        <span className="psb-builder-nav-status-value">
          {inNavigation ? text.inNavigation : text.notInNavigation}
          <a className="psb-builder-nav-manage" data-psb="manage-navigation" href="#/navigation">
            {text.manageNavigation}
          </a>
        </span>
      </div>
      <div className="psb-builder-check">
        <Switch
          checked={props.draft.withdrawn}
          dataPsb="page-settings-withdrawn"
          label={text.withdrawnLabel}
          onCheckedChange={props.handlers.onWithdrawnChange}
        />
      </div>
      <p className="psb-builder-hint">{text.withdrawnHint}</p>
      <div className="psb-builder-field" data-testid="page-settings-addresses">
        <span className="psb-builder-field-label">{settings.addressSection}</span>
        {props.locales.map((locale) => {
          const saved = props.pageAddresses[locale];
          const draft = addressDrafts[locale];
          const changed = draft !== undefined && draft !== (saved ?? '');
          const error = addressErrors[locale];
          return (
            <div
              className="psb-builder-address-row"
              data-testid={`page-settings-address-row-${locale}`}
              key={locale}
            >
              <label>
                <span className="psb-builder-field-label">
                  {interpolate(settings.addressLabel, { locale })}
                </span>
                <AddressInput
                  value={addressValueOf(locale)}
                  disabled={settingsBusy}
                  onChange={(next: string) => {
                    setAddressDrafts((current) => ({ ...current, [locale]: next }));
                  }}
                />
              </label>
              <button
                type="button"
                className="psb-button psb-button--ghost"
                data-testid={`page-settings-address-save-${locale}`}
                disabled={settingsBusy || !changed}
                onClick={() => {
                  void runAddressSave(locale);
                }}
              >
                {settings.addressSave}
              </button>
              {error === undefined ? null : (
                <p
                  className="psb-builder-save-blocked"
                  data-testid={`page-settings-address-error-${locale}`}
                  role="alert"
                >
                  {addressErrorText(error)}
                </p>
              )}
            </div>
          );
        })}
        <p className="psb-builder-hint" data-testid="page-settings-address-hint">
          {settings.addressHint}
        </p>
      </div>
      {savedNote === null ? null : <Toast message={savedNote} tone="info" />}
    </section>
  );
}

function ModuleEditor(props: {
  module: PageModuleDraft;
  index: number;
  sourceLocale: string;
  /** 站点语言集（S9）：章节 intro 的语言 tab 按它渲染。 */
  locales: readonly string[];
  options: PageEditorOptions;
  handlers: ModuleEditHandlers;
  allModules: PageDraft['modules'];
  sections: ReturnType<typeof sectionTargetOptions>;
  onHighlightSection: (index: number) => void;
}): ReactElement {
  const content = props.module.content;
  if (content.type === 'unknown') {
    return (
      <p className="psb-builder-hint" data-testid={`module-${props.index}-unknown`}>
        {messages.pages.modulesSection.fields.unknownModule}
      </p>
    );
  }
  if (content.type === 'catalog') {
    return (
      <CatalogEditor
        moduleIndex={props.index}
        entries={content.entries}
        allModules={props.allModules}
        options={props.options}
        handlers={props.handlers}
        sections={props.sections}
        onHighlightSection={props.onHighlightSection}
      />
    );
  }
  return (
    <GalleryEditor
      index={props.index}
      content={content}
      sourceLocale={props.sourceLocale}
      locales={props.locales}
      options={props.options}
      handlers={props.handlers}
    />
  );
}

/** section / gallery 的字段编辑：标题（+ section 的本地化 intro）与取材。 */
function GalleryEditor(props: {
  index: number;
  content: Extract<PageModuleContent, { type: 'section' | 'gallery' }>;
  sourceLocale: string;
  /** 站点语言集（S9）：章节 intro 的语言 tab 按它渲染。 */
  locales: readonly string[];
  options: PageEditorOptions;
  handlers: ModuleEditHandlers;
}): ReactElement {
  const text = messages.pages.modulesSection.fields;
  const settings = messages.pages.pageSettings;
  const content = props.content;
  const introLocales =
    content.type === 'section'
      ? props.locales.length === 0
        ? [props.sourceLocale]
        : props.locales
      : [];
  const intro = content.type === 'section' ? content.intro : {};
  const [activeIntroLocale, setActiveIntroLocale] = useState(props.sourceLocale);
  const introLocale = introLocales.includes(activeIntroLocale)
    ? activeIntroLocale
    : (introLocales[0] ?? props.sourceLocale);
  const activeIntroText = intro[introLocale] ?? '';
  const introUnfilled = introLocale !== props.sourceLocale && activeIntroText === '';
  return (
    <div className="psb-module-editor" data-testid={`module-${props.index}-editor`}>
      <div className="psb-builder-field">
        <label htmlFor={`module-${props.index}-title`}>{text.title}</label>
        <input
          id={`module-${props.index}-title`}
          data-testid={`module-${props.index}-title`}
          className="psb-input"
          value={content.title}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            props.handlers.onModuleTitleChange(props.index, event.currentTarget.value);
          }}
        />
      </div>
      {content.type === 'section' ? (
        <div className="psb-builder-field" data-testid={`module-${props.index}-intro-tabs`}>
          <span className="psb-builder-field-label">{text.intro}</span>
          <div className="psb-inline-row">
            {introLocales.map((locale) => {
              const value = intro[locale] ?? '';
              const unfilled = locale !== props.sourceLocale && value === '';
              return (
                <button
                  key={locale}
                  type="button"
                  className="psb-button psb-button--ghost"
                  data-testid={`module-${props.index}-intro-tab-${locale}`}
                  aria-pressed={introLocale === locale}
                  onClick={() => {
                    setActiveIntroLocale(locale);
                  }}
                >
                  {locale + (unfilled ? ' · ' + settings.tabUnfilled : '')}
                </button>
              );
            })}
          </div>
          <textarea
            id={`module-${props.index}-intro-${introLocale}`}
            data-testid={`module-${props.index}-intro-${introLocale}`}
            className="psb-input psb-editor-intro"
            value={activeIntroText}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
              props.handlers.onSectionIntroChange(
                props.index,
                introLocale,
                event.currentTarget.value,
              );
            }}
            spellCheck={false}
          />
          {introUnfilled ? (
            <p className="psb-builder-hint" data-testid={`module-${props.index}-intro-unfilled`}>
              {settings.introUnfilled}
            </p>
          ) : null}
          {introLocale !== props.sourceLocale ? (
            <button
              type="button"
              className="psb-button psb-button--ghost"
              data-testid={`module-${props.index}-intro-copy`}
              disabled={
                (intro[props.sourceLocale] ?? '') === '' ||
                activeIntroText === (intro[props.sourceLocale] ?? '')
              }
              onClick={() => {
                props.handlers.onSectionIntroChange(
                  props.index,
                  introLocale,
                  intro[props.sourceLocale] ?? '',
                );
              }}
            >
              {settings.copyFromSource}
            </button>
          ) : null}
        </div>
      ) : null}
      <SourceEditor
        index={props.index}
        source={content.source}
        options={props.options}
        handlers={props.handlers}
      />
    </div>
  );
}

/** 取材方式：follow（合集 + 含后代）/ fixed（有序作品多选）。 */
function SourceEditor(props: {
  index: number;
  source: GallerySourceDraft | null;
  options: PageEditorOptions;
  handlers: ModuleEditHandlers;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const fields = text.fields;
  return (
    <>
      <div className="psb-builder-field">
        <label htmlFor={`module-${props.index}-source-mode`}>{fields.source}</label>
        <Select
          ariaLabel={fields.source}
          dataPsb={`module-${props.index}-source-mode`}
          id={`module-${props.index}-source-mode`}
          onValueChange={(mode) => {
            if (mode === 'follow' || mode === 'fixed') {
              props.handlers.onSourceModeChange(props.index, mode);
            }
          }}
          options={[
            {
              value: 'follow',
              label: text.sourceLabels.follow,
              disabled: props.options.collections.length === 0,
            },
            { value: 'fixed', label: text.sourceLabels.fixed },
          ]}
          placeholder={fields.chooseSource}
          testId={`module-${props.index}-source-mode`}
          value={props.source?.mode ?? null}
        />
      </div>
      {props.source?.mode === 'follow' ? (
        <FollowSourceEditor
          index={props.index}
          source={props.source}
          options={props.options}
          handlers={props.handlers}
        />
      ) : null}
      {props.source?.mode === 'fixed' ? (
        <FixedSourceEditor
          index={props.index}
          source={props.source}
          options={props.options}
          handlers={props.handlers}
        />
      ) : null}
    </>
  );
}

function FollowSourceEditor(props: {
  index: number;
  source: Extract<GallerySourceDraft, { mode: 'follow' }>;
  options: PageEditorOptions;
  handlers: ModuleEditHandlers;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const fields = text.fields;
  const pickers = text.pickers;
  const [pickerOpen, setPickerOpen] = useState(false);
  const known = props.options.collections.some(
    (collection) => collection.id === props.source.collectionId,
  );
  // 预览计数（S4 合集选择器口径）：选后回显「含 N 个合集 / M 个作品」。
  const preview = collectionPreviewCounts(
    props.options.collections,
    props.source.collectionId,
    props.source.includeDescendants,
  );
  const knownCollection = props.options.collections.find(
    (collection) => collection.id === props.source.collectionId,
  );
  return (
    <>
      <div className="psb-builder-field">
        <span className="psb-builder-field-label" id={`module-${props.index}-follow-label`}>
          {fields.collection}
        </span>
        <div className="psb-inline-row">
          <span
            className="psb-builder-current-value"
            data-testid={`module-${props.index}-follow-collection`}
          >
            {knownCollection?.name ??
              (known
                ? ''
                : interpolate(fields.unknownCollection, { id: props.source.collectionId }))}
          </span>
          <button
            type="button"
            className="psb-button psb-button--ghost"
            data-testid={`module-${props.index}-follow-pick`}
            aria-labelledby={`module-${props.index}-follow-label`}
            onClick={() => {
              setPickerOpen(true);
            }}
          >
            {pickers.changeCollection}
          </button>
        </div>
        {preview.workCount > 0 ? (
          <p className="psb-builder-hint" data-testid={`module-${props.index}-follow-preview`}>
            {interpolate(
              props.source.includeDescendants
                ? pickers.collectionPreview
                : pickers.collectionPreviewNoDescendants,
              { collections: preview.collectionCount, works: preview.workCount },
            )}
          </p>
        ) : null}
      </div>
      <div className="psb-builder-check">
        <Switch
          checked={props.source.includeDescendants}
          label={fields.includeDescendants}
          onCheckedChange={(checked) => {
            props.handlers.onFollowSourceChange(props.index, {
              includeDescendants: checked,
            });
          }}
          testId={`module-${props.index}-follow-descendants`}
        />
      </div>
      <CollectionPickerDrawer
        open={pickerOpen}
        moduleIndex={props.index}
        collections={props.options.collections}
        currentCollectionId={props.source.collectionId}
        includeDescendants={props.source.includeDescendants}
        works={props.options.works}
        onCancel={() => {
          setPickerOpen(false);
        }}
        onConfirm={(collectionId) => {
          props.handlers.onFollowSourceChange(props.index, { collectionId });
          setPickerOpen(false);
        }}
      />
    </>
  );
}

function FixedSourceEditor(props: {
  index: number;
  source: Extract<GallerySourceDraft, { mode: 'fixed' }>;
  options: PageEditorOptions;
  handlers: ModuleEditHandlers;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const [pickerOpen, setPickerOpen] = useState(false);
  // HTML5 原生拖拽排序（S4）：拖拽状态留在列表层；落点走 onFixedWorkMoveTo。
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const workIds = props.source.workIds;
  return (
    <>
      <ul className="psb-module-list-plain" data-testid={`module-${props.index}-fixed-list`}>
        {workIds.map((workId, position) => (
          <li
            key={workId}
            className="psb-builder-entry-row"
            data-drop={dragOver === position && dragFrom !== null ? 'true' : undefined}
            onDragOver={(event) => {
              if (dragFrom === null) {
                return;
              }
              event.preventDefault();
              setDragOver((current) => (current === position ? current : position));
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragFrom !== null && dragFrom !== position) {
                props.handlers.onFixedWorkMoveTo(props.index, dragFrom, position);
              }
              setDragFrom(null);
              setDragOver(null);
            }}
            onDragEnd={() => {
              setDragFrom(null);
              setDragOver(null);
            }}
          >
            <WorkEntryRow
              testIdPrefix={`module-${props.index}-fixed-${position}`}
              workId={workId}
              works={props.options.works}
              onDragStart={() => {
                setDragFrom(position);
              }}
              onMoveUp={() => {
                props.handlers.onFixedWorkMove(props.index, position, -1);
              }}
              onMoveDown={() => {
                props.handlers.onFixedWorkMove(props.index, position, 1);
              }}
              onRemove={() => {
                props.handlers.onFixedWorkRemove(props.index, position);
              }}
            />
          </li>
        ))}
      </ul>
      <div>
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid={`module-${props.index}-fixed-add`}
          onClick={() => {
            setPickerOpen(true);
          }}
        >
          {text.pickers.pickWork}
        </button>
      </div>
      <WorkPickerDrawer
        open={pickerOpen}
        moduleIndex={props.index}
        works={props.options.works}
        existingWorkIds={workIds}
        collections={props.options.collections}
        onCancel={() => {
          setPickerOpen(false);
        }}
        onConfirm={(workIds) => {
          props.handlers.onFixedWorksAdd(props.index, workIds);
          setPickerOpen(false);
        }}
      />
    </>
  );
}

/**
 * 一行作品条目（S4）：80px 缩略图 + 标题 + 拖拽手柄 + 上移/下移/移除。拖拽是
 * HTML5 原生通道（任意位移走 moveFixedWorkTo 的模型层）；上移/下移保留作键盘
 * 与 e2e 路径（Windows 拖拽 e2e 不稳）。
 */
function WorkEntryRow(props: {
  testIdPrefix: string;
  workId: string;
  works: readonly WorkSummaryView[];
  onDragStart: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const pickers = text.pickers;
  const work = props.works.find((candidate) => candidate.id === props.workId);
  const title = work === undefined ? props.workId : work.title === '' ? props.workId : work.title;
  return (
    <div className="psb-builder-entry-row-body">
      <WorkThumb assetId={work?.coverAssetId ?? null} size="entry" />
      <span className="psb-builder-entry-title" data-testid={`${props.testIdPrefix}-title`}>
        {title}
      </span>
      {work?.kind === 'series' ? <Badge tone="info">{pickers.kindSeries}</Badge> : null}
      <span
        className="psb-builder-entry-handle"
        aria-hidden="true"
        draggable
        title={messages.pages.builder.dragHandle}
        data-testid={`${props.testIdPrefix}-handle`}
        onDragStart={(event) => {
          event.dataTransfer.setData('text/plain', props.workId);
          event.dataTransfer.effectAllowed = 'move';
          props.onDragStart();
        }}
      >
        <GripIcon size={14} />
      </span>
      <button
        type="button"
        className="psb-button psb-button--ghost"
        data-testid={`${props.testIdPrefix}-up`}
        aria-label={text.moveUp}
        onClick={props.onMoveUp}
      >
        {text.moveUp}
      </button>
      <button
        type="button"
        className="psb-button psb-button--ghost"
        data-testid={`${props.testIdPrefix}-down`}
        aria-label={text.moveDown}
        onClick={props.onMoveDown}
      >
        {text.moveDown}
      </button>
      <button
        type="button"
        className="psb-button psb-button--ghost"
        data-testid={`${props.testIdPrefix}-remove`}
        aria-label={text.remove}
        onClick={props.onRemove}
      >
        {text.remove}
      </button>
    </div>
  );
}

/** 作品/素材缩略图：coverAssetId / assetId → 480 档派生图；取不到给占位块。 */
function WorkThumb(props: { assetId: string | null; size: 'entry' | 'grid' }): ReactElement {
  const url = useAssetImageUrl(props.assetId, 480);
  return (
    <span
      className={props.size === 'entry' ? 'psb-builder-entry-thumb' : 'psb-builder-picker-thumb'}
    >
      {url === null ? null : <img alt="" src={url} />}
    </span>
  );
}

function CatalogEditor(props: {
  moduleIndex: number;
  entries: readonly CatalogEntryDraft[];
  allModules: PageDraft['modules'];
  options: PageEditorOptions;
  handlers: ModuleEditHandlers;
  sections: ReturnType<typeof sectionTargetOptions>;
  onHighlightSection: (index: number) => void;
}): ReactElement {
  const fields = messages.pages.modulesSection.fields;
  // HTML5 原生拖拽排序（S4）：拖拽状态留在目录层；落点走 onCatalogEntryMoveTo。
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const resetDrag = (): void => {
    setDragFrom(null);
    setDragOver(null);
  };
  return (
    <div className="psb-module-editor" data-testid={`module-${props.moduleIndex}-catalog`}>
      {props.entries.length === 0 ? <p className="psb-builder-hint">{fields.noEntries}</p> : null}
      {props.entries.map((entry, entryIndex) => (
        <div
          key={entryIndex}
          data-drop={dragOver === entryIndex && dragFrom !== null ? 'true' : undefined}
          onDragOver={(event) => {
            if (dragFrom === null) {
              return;
            }
            event.preventDefault();
            setDragOver((current) => (current === entryIndex ? current : entryIndex));
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (dragFrom !== null && dragFrom !== entryIndex) {
              props.handlers.onCatalogEntryMoveTo(props.moduleIndex, dragFrom, entryIndex);
            }
            resetDrag();
          }}
          onDragEnd={resetDrag}
        >
          <CatalogEntryEditor
            moduleIndex={props.moduleIndex}
            entryIndex={entryIndex}
            entryCount={props.entries.length}
            entry={entry}
            allModules={props.allModules}
            options={props.options}
            handlers={props.handlers}
            sections={props.sections}
            onHighlightSection={props.onHighlightSection}
            onEntryDragStart={setDragFrom}
          />
        </div>
      ))}
      <div>
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid={`module-${props.moduleIndex}-entry-add`}
          onClick={() => {
            props.handlers.onCatalogEntryAdd(props.moduleIndex);
          }}
        >
          {fields.addEntry}
        </button>
      </div>
    </div>
  );
}

function CatalogEntryEditor(props: {
  moduleIndex: number;
  entryIndex: number;
  entryCount: number;
  entry: CatalogEntryDraft;
  allModules: PageDraft['modules'];
  options: PageEditorOptions;
  handlers: ModuleEditHandlers;
  sections: ReturnType<typeof sectionTargetOptions>;
  onHighlightSection: (index: number) => void;
  onEntryDragStart: (entryIndex: number) => void;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const fields = text.fields;
  const pickers = text.pickers;
  const moduleIndex = props.moduleIndex;
  const entryIndex = props.entryIndex;
  const testPrefix = `module-${moduleIndex}-entry-${entryIndex}`;
  const entry = props.entry;
  const [assetPickerOpen, setAssetPickerOpen] = useState(false);
  const patch = (value: Partial<CatalogEntryDraft>): void => {
    props.handlers.onCatalogEntryChange(moduleIndex, entryIndex, value);
  };
  // 「已用于其他条目」：排除本条目自己的占用（换素材不算冲突）。
  const usedElsewhere = usedImageAssetIds(props.allModules, { moduleIndex, entryIndex });
  const currentAsset =
    entry.imageAssetId === null
      ? undefined
      : props.options.assets.find((asset) => asset.id === entry.imageAssetId);
  return (
    <section
      className="psb-module-entry"
      data-testid={testPrefix}
      onFocusCapture={() => {
        // 选中条目时高亮目标模块（S8 画布联动强化）：焦点落进条目任意字段即按
        // 当前目标点亮画布对应章节卡片；目标不是章节或已失效则不动。
        if (
          entry.target.kind === 'section' &&
          isSectionTargetValid(props.allModules, entry.target.index)
        ) {
          props.onHighlightSection(entry.target.index);
        }
      }}
    >
      <div className="psb-inline-row">
        <strong>{interpolate(fields.entryHeading, { index: entryIndex + 1 })}</strong>
        <span
          className="psb-builder-entry-handle"
          aria-hidden="true"
          draggable
          title={messages.pages.builder.dragHandle}
          data-testid={`${testPrefix}-handle`}
          onDragStart={(event) => {
            event.dataTransfer.setData('text/plain', String(entryIndex));
            event.dataTransfer.effectAllowed = 'move';
            props.onEntryDragStart(entryIndex);
          }}
        >
          <GripIcon size={14} />
        </span>
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid={`${testPrefix}-up`}
          disabled={entryIndex === 0}
          aria-label={`${text.moveUp} ${entryIndex + 1}`}
          onClick={() => {
            props.handlers.onCatalogEntryMove(moduleIndex, entryIndex, -1);
          }}
        >
          {text.moveUp}
        </button>
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid={`${testPrefix}-down`}
          disabled={entryIndex === props.entryCount - 1}
          aria-label={`${text.moveDown} ${entryIndex + 1}`}
          onClick={() => {
            props.handlers.onCatalogEntryMove(moduleIndex, entryIndex, 1);
          }}
        >
          {text.moveDown}
        </button>
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid={`${testPrefix}-remove`}
          aria-label={`${fields.removeEntry} ${entryIndex + 1}`}
          onClick={() => {
            props.handlers.onCatalogEntryRemove(moduleIndex, entryIndex);
          }}
        >
          {fields.removeEntry}
        </button>
      </div>
      <div className="psb-builder-field">
        <label htmlFor={`${testPrefix}-title`}>{fields.entryTitle}</label>
        <input
          id={`${testPrefix}-title`}
          data-testid={`${testPrefix}-title`}
          className="psb-input"
          value={entry.title}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            patch({ title: event.currentTarget.value });
          }}
        />
      </div>
      <div className="psb-builder-field">
        <label htmlFor={`${testPrefix}-intro`}>{fields.entryIntro}</label>
        <textarea
          id={`${testPrefix}-intro`}
          data-testid={`${testPrefix}-intro`}
          className="psb-input psb-editor-intro"
          value={entry.intro}
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
            patch({ intro: event.currentTarget.value });
          }}
          spellCheck={false}
        />
      </div>
      <div className="psb-builder-field">
        <span className="psb-builder-field-label" id={`${testPrefix}-image-label`}>
          {fields.image}
        </span>
        <div className="psb-inline-row">
          {currentAsset === undefined ? null : <WorkThumb assetId={currentAsset.id} size="entry" />}
          <span className="psb-builder-current-value" data-testid={`${testPrefix}-image-name`}>
            {currentAsset === undefined
              ? entry.imageAssetId === null
                ? fields.noImage
                : interpolate(fields.unknownAsset, { id: entry.imageAssetId })
              : currentAsset.title === ''
                ? currentAsset.path
                : currentAsset.title}
          </span>
          <button
            type="button"
            className="psb-button psb-button--ghost"
            data-testid={`${testPrefix}-image-pick`}
            aria-labelledby={`${testPrefix}-image-label`}
            onClick={() => {
              setAssetPickerOpen(true);
            }}
          >
            {pickers.pickAsset}
          </button>
          {entry.imageAssetId === null ? null : (
            <button
              type="button"
              className="psb-button psb-button--ghost"
              data-testid={`${testPrefix}-image-clear`}
              onClick={() => {
                patch({ imageAssetId: null });
              }}
            >
              {fields.noImage}
            </button>
          )}
        </div>
      </div>
      <div className="psb-builder-field">
        <label htmlFor={`${testPrefix}-target-kind`}>{fields.target}</label>
        <Select
          ariaLabel={fields.target}
          dataPsb={`${testPrefix}-target-kind`}
          id={`${testPrefix}-target-kind`}
          onValueChange={(kind) => {
            patch({
              target: targetOfKind(kind, props.options.pages, props.sections),
            });
          }}
          options={[
            {
              value: 'page',
              label: fields.targetKinds.page,
              disabled: props.options.pages.length === 0,
            },
            {
              value: 'section',
              label: fields.targetKinds.section,
              disabled: props.sections.length === 0,
            },
            { value: 'missing', label: fields.targetKinds.missing },
          ]}
          testId={`${testPrefix}-target-kind`}
          value={entry.target.kind}
        />
      </div>
      {entry.target.kind === 'page' ? (
        <PageTargetSelect
          testPrefix={testPrefix}
          target={entry.target}
          pages={props.options.pages}
          onChange={(pageId) => {
            patch({ target: { kind: 'page', pageId } });
          }}
        />
      ) : null}
      {entry.target.kind === 'section' ? (
        <SectionTargetSelect
          testPrefix={testPrefix}
          target={entry.target}
          sections={props.sections}
          onChange={(index) => {
            patch({ target: { kind: 'section', index } });
            props.onHighlightSection(index);
          }}
        />
      ) : null}
      <div className="psb-builder-check">
        <Switch
          checked={entry.showCount}
          label={fields.showCount}
          onCheckedChange={(checked) => {
            patch({ showCount: checked });
          }}
          testId={`${testPrefix}-show-count`}
        />
      </div>
      <AssetPickerDrawer
        open={assetPickerOpen}
        testPrefix={testPrefix}
        assets={props.options.assets}
        usedElsewhere={usedElsewhere}
        currentAssetId={entry.imageAssetId}
        onCancel={() => {
          setAssetPickerOpen(false);
        }}
        onConfirm={(assetId) => {
          patch({ imageAssetId: assetId });
          setAssetPickerOpen(false);
        }}
      />
    </section>
  );
}

function PageTargetSelect(props: {
  testPrefix: string;
  target: Extract<CatalogTargetDraft, { kind: 'page' }>;
  pages: readonly PageSummaryView[];
  onChange: (pageId: string) => void;
}): ReactElement {
  const fields = messages.pages.modulesSection.fields;
  const known = props.pages.some((page) => page.id === props.target.pageId);
  return (
    <div className="psb-builder-field">
      <label htmlFor={`${props.testPrefix}-target-page`}>{fields.targetPage}</label>
      <Select
        ariaLabel={fields.targetPage}
        dataPsb={`${props.testPrefix}-target-page`}
        id={`${props.testPrefix}-target-page`}
        invalid={!known}
        onValueChange={(pageId) => {
          props.onChange(pageId);
        }}
        options={[
          ...(known
            ? []
            : [
                {
                  value: props.target.pageId,
                  label: interpolate(fields.unknownPage, { id: props.target.pageId }),
                  disabled: true,
                },
              ]),
          ...props.pages.map((page) => ({
            value: page.id,
            label: page.title === '' ? page.id : page.title,
          })),
        ]}
        testId={`${props.testPrefix}-target-page`}
        value={props.target.pageId}
      />
    </div>
  );
}

function SectionTargetSelect(props: {
  testPrefix: string;
  target: Extract<CatalogTargetDraft, { kind: 'section' }>;
  sections: ReturnType<typeof sectionTargetOptions>;
  onChange: (index: number) => void;
}): ReactElement {
  const fields = messages.pages.modulesSection.fields;
  const known = props.sections.some((section) => section.index === props.target.index);
  return (
    <div className="psb-builder-field">
      <label htmlFor={`${props.testPrefix}-target-section`}>{fields.targetSection}</label>
      <Select
        ariaLabel={fields.targetSection}
        dataPsb={`${props.testPrefix}-target-section`}
        id={`${props.testPrefix}-target-section`}
        invalid={!known}
        onValueChange={(next) => {
          props.onChange(Number(next));
        }}
        options={[
          ...(known
            ? []
            : [
                {
                  value: String(props.target.index),
                  label: interpolate(fields.sectionInvalid, { index: props.target.index }),
                  disabled: true,
                },
              ]),
          ...props.sections.map((section) => ({
            value: String(section.index),
            label: interpolate(fields.sectionOption, {
              title: section.title === '' ? fields.untitledSection : section.title,
            }),
          })),
        ]}
        testId={`${props.testPrefix}-target-section`}
        value={String(props.target.index)}
      />
      {known ? null : (
        <p className="psb-builder-hint" data-testid={`${props.testPrefix}-section-warning`}>
          {fields.sectionWarning}
        </p>
      )}
    </div>
  );
}

/**
 * 作品选择器（S4）：右侧 Drawer 网格多选 + 搜索 + 筛选（全部/单图/组照）；
 * 已在模块列表里的作品置灰不可选。确认后批量追加（模型层去重）。SSR 单测直接
 * 渲染本网格（Drawer 壳是传送门内容）。
 */
export function WorkPickerGrid(props: {
  works: readonly WorkSummaryView[];
  existingWorkIds: readonly string[];
  /** 合集清单（S8「按合集导入」）；不传则不显示该区。 */
  collections?: readonly CollectionSummaryView[];
  onConfirm: (workIds: readonly string[]) => void;
  onCancel: () => void;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const pickers = text.pickers;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'single' | 'series'>('all');
  const [picked, setPicked] = useState<readonly string[]>([]);
  // 按合集导入（S8）：选中的合集与「含子合集」，添加时并入已选（去重、跳过在列）。
  const [collectionId, setCollectionId] = useState('');
  const [includeDescendants, setIncludeDescendants] = useState(true);
  const keyword = query.trim().toLowerCase();
  const visible = props.works.filter((work) => {
    if (filter === 'single' && work.kind !== 'single') {
      return false;
    }
    if (filter === 'series' && work.kind !== 'series') {
      return false;
    }
    if (keyword === '') {
      return true;
    }
    return work.title.toLowerCase().includes(keyword) || work.id.toLowerCase().includes(keyword);
  });
  const toggle = (workId: string): void => {
    setPicked((current) =>
      current.includes(workId) ? current.filter((id) => id !== workId) : [...current, workId],
    );
  };
  return (
    <div className="psb-picker" data-psb="work-picker">
      <input
        type="search"
        className="psb-input"
        aria-label={pickers.searchWork}
        placeholder={pickers.searchWork}
        data-testid="picker-work-search"
        value={query}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          setQuery(event.currentTarget.value);
        }}
      />
      <SegmentedControl<'all' | 'single' | 'series'>
        label={pickers.filterLabel}
        value={filter}
        options={[
          { value: 'all', label: pickers.filterAll },
          { value: 'single', label: pickers.filterSingle },
          { value: 'series', label: pickers.filterSeries },
        ]}
        onChange={setFilter}
      />
      {props.works.length === 0 ? (
        <div className="psb-picker-empty">
          <p>{pickers.workEmpty}</p>
          <a className="psb-button psb-button--ghost" href={routeToHash('library')}>
            {pickers.goLibrary}
          </a>
          <a className="psb-button psb-button--ghost" href={routeToHash('works')}>
            {pickers.goSeries}
          </a>
        </div>
      ) : visible.length === 0 ? (
        <p className="psb-builder-hint">{pickers.noMatch}</p>
      ) : (
        <ul className="psb-picker-grid" data-testid="picker-work-grid">
          {visible.map((work) => {
            const inList = props.existingWorkIds.includes(work.id);
            const title = work.title === '' ? pickers.untitledWork : work.title;
            return (
              <li key={work.id}>
                <label
                  className="psb-picker-item"
                  data-testid={`picker-work-${work.id}`}
                  data-in-list={inList ? 'true' : undefined}
                  aria-pressed={picked.includes(work.id)}
                >
                  <Checkbox
                    ariaLabel={title}
                    checked={inList || picked.includes(work.id)}
                    disabled={inList}
                    onCheckedChange={() => {
                      toggle(work.id);
                    }}
                  />
                  <WorkThumb assetId={work.coverAssetId} size="grid" />
                  <span className="psb-picker-item-title">{title}</span>
                  {work.kind === 'series' ? <Badge tone="info">{pickers.kindSeries}</Badge> : null}
                  {inList ? (
                    <span className="psb-picker-item-flag">{pickers.workInList}</span>
                  ) : null}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="psb-inline-row">
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid="picker-work-select-all"
          disabled={visible.length === 0}
          onClick={() => {
            setPicked(
              visible
                .filter((work) => !props.existingWorkIds.includes(work.id))
                .map((work) => work.id),
            );
          }}
        >
          {pickers.selectAllFiltered}
        </button>
      </div>
      {props.collections === undefined || props.collections.length === 0 ? null : (
        <div className="psb-builder-field" data-testid="picker-work-by-collection">
          <span className="psb-builder-field-label">{pickers.byCollection}</span>
          <Select
            ariaLabel={pickers.byCollection}
            dataPsb="picker-work-collection"
            onValueChange={(next) => {
              setCollectionId(next === '__none__' ? '' : next);
            }}
            options={[
              { value: '__none__', label: '—' },
              ...props.collections.map((collection) => ({
                value: collection.id,
                label: collection.name,
              })),
            ]}
            testId="picker-work-collection"
            value={collectionId === '' ? '__none__' : collectionId}
          />
          <div className="psb-builder-check">
            <Switch
              checked={includeDescendants}
              label={text.fields.includeDescendants}
              onCheckedChange={setIncludeDescendants}
              testId="picker-work-collection-descendants"
            />
          </div>
          <button
            type="button"
            className="psb-button psb-button--ghost"
            data-testid="picker-work-collection-add"
            disabled={collectionId === ''}
            onClick={() => {
              if (collectionId === '') {
                return;
              }
              const extra = expandCollectionWorkIds(
                props.collections ?? [],
                collectionId,
                includeDescendants,
              ).filter(
                (workId) => !props.existingWorkIds.includes(workId) && !picked.includes(workId),
              );
              setPicked((current) => [...current, ...extra]);
            }}
          >
            {pickers.byCollectionAdd}
          </button>
        </div>
      )}
      <div className="psb-inline-row psb-picker-actions">
        <span data-testid="picker-work-count">
          {interpolate(pickers.selectedCount, { count: picked.length })}
        </span>
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid="picker-cancel"
          onClick={props.onCancel}
        >
          {pickers.cancel}
        </button>
        <button
          type="button"
          className="psb-button psb-button--primary"
          data-testid="picker-confirm"
          disabled={picked.length === 0}
          onClick={() => {
            props.onConfirm(picked);
          }}
        >
          {pickers.workApply}
        </button>
      </div>
    </div>
  );
}

/**
 * 合集选择器（S4）：树单选（缩进表达层级）+「含 N 个合集 / M 个作品」预览。
 * S8 补成员预览：给 `works` 时列出选中合集（按当前含/不含后代口径）展开后的
 * 成员作品标题（最多 6 个，余量计数），映射不到标题的 id 原样回显。
 */
export function CollectionPickerTree(props: {
  collections: readonly CollectionSummaryView[];
  currentCollectionId: string;
  includeDescendants: boolean;
  /** 作品清单（S8 成员预览）；不传则不显示成员列表。 */
  works?: readonly WorkSummaryView[];
  onConfirm: (collectionId: string) => void;
  onCancel: () => void;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const fields = text.fields;
  const pickers = text.pickers;
  const [pickedId, setPickedId] = useState(props.currentCollectionId);
  const known = props.collections.some((collection) => collection.id === pickedId);
  const roots = props.collections.filter((collection) => collection.parentId === null);
  const childrenOf = (id: string): readonly CollectionSummaryView[] =>
    props.collections.filter((collection) => collection.parentId === id);
  const preview = collectionPreviewCounts(props.collections, pickedId, props.includeDescendants);
  return (
    <div className="psb-picker" data-psb="collection-picker">
      {props.collections.length === 0 ? (
        <div className="psb-picker-empty">
          <p>{pickers.collectionEmpty}</p>
          <a className="psb-button psb-button--ghost" href={routeToHash('collections')}>
            {pickers.goCollections}
          </a>
        </div>
      ) : (
        <ul className="psb-picker-tree" data-testid="picker-collection-tree">
          {roots.map((collection) => (
            <CollectionTreeItem
              key={collection.id}
              collection={collection}
              childrenOf={childrenOf}
              pickedId={pickedId}
              onPick={setPickedId}
              depth={0}
            />
          ))}
        </ul>
      )}
      {known && preview.workCount > 0 ? (
        <p className="psb-builder-hint" data-testid="picker-collection-preview">
          {interpolate(
            props.includeDescendants
              ? pickers.collectionPreview
              : pickers.collectionPreviewNoDescendants,
            { collections: preview.collectionCount, works: preview.workCount },
          )}
        </p>
      ) : null}
      {known && props.works !== undefined && preview.workCount > 0 ? (
        <CollectionMembersPreview
          works={props.works}
          workIds={expandCollectionWorkIds(props.collections, pickedId, props.includeDescendants)}
        />
      ) : null}
      <div className="psb-inline-row psb-picker-actions">
        <span />
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid="picker-cancel"
          onClick={props.onCancel}
        >
          {pickers.cancel}
        </button>
        <button
          type="button"
          className="psb-button psb-button--primary"
          data-testid="picker-confirm"
          disabled={!known}
          onClick={() => {
            props.onConfirm(pickedId);
          }}
        >
          {pickers.collectionApply}
        </button>
      </div>
      {known ? null : (
        <p className="psb-builder-hint">
          {interpolate(fields.unknownCollection, { id: pickedId })}
        </p>
      )}
    </div>
  );
}

/** 成员作品预览（S8）：最多列 6 个标题，余量并入计数行；id 查不到标题原样显示。 */
function CollectionMembersPreview(props: {
  works: readonly WorkSummaryView[];
  workIds: readonly string[];
}): ReactElement {
  const lang = useUiLanguage();
  const pickers = messages.pages.modulesSection.pickers;
  const shown = props.workIds.slice(0, 6);
  const titles = shown.map((workId) => {
    const work = props.works.find((entry) => entry.id === workId);
    return work === undefined ? workId : work.title.trim() || pickers.untitledWork;
  });
  return (
    <p className="psb-builder-hint" data-testid="picker-collection-members">
      {interpolate(pickers.collectionMembers, { titles: formatLocaleList(titles, lang) })}
      {props.workIds.length > shown.length
        ? ' ' + interpolate(pickers.collectionMembersMore, { count: props.workIds.length })
        : ''}
    </p>
  );
}

function CollectionTreeItem(props: {
  collection: CollectionSummaryView;
  childrenOf: (id: string) => readonly CollectionSummaryView[];
  pickedId: string;
  onPick: (id: string) => void;
  depth: number;
}): ReactElement {
  const children = props.childrenOf(props.collection.id);
  return (
    <li className="psb-picker-tree-item">
      <label
        className="psb-picker-item"
        data-testid={`picker-collection-${props.collection.id}`}
        data-depth={props.depth}
        aria-pressed={props.pickedId === props.collection.id}
      >
        <input
          type="radio"
          name="picker-collection"
          checked={props.pickedId === props.collection.id}
          onChange={() => {
            props.onPick(props.collection.id);
          }}
          aria-label={props.collection.name}
        />
        <span className="psb-picker-item-title">{props.collection.name}</span>
        <span className="psb-picker-item-meta">{props.collection.memberCount}</span>
      </label>
      {children.length === 0 ? null : (
        <ul className="psb-picker-tree-children">
          {children.map((child) => (
            <CollectionTreeItem
              key={child.id}
              collection={child}
              childrenOf={props.childrenOf}
              pickedId={props.pickedId}
              onPick={props.onPick}
              depth={props.depth + 1}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** 素材选择器（S4）：网格单选 + 搜索；已用于其他条目的素材给标记。 */
export function AssetPickerGrid(props: {
  assets: readonly AssetSummaryView[];
  usedElsewhere: ReadonlySet<string>;
  currentAssetId: string | null;
  onConfirm: (assetId: string) => void;
  onCancel: () => void;
}): ReactElement {
  const text = messages.pages.modulesSection;
  const pickers = text.pickers;
  const [query, setQuery] = useState('');
  const [pickedId, setPickedId] = useState(props.currentAssetId ?? '');
  const keyword = query.trim().toLowerCase();
  const visible = props.assets.filter((asset) => {
    if (keyword === '') {
      return true;
    }
    const title = asset.title === '' ? asset.path : asset.title;
    return title.toLowerCase().includes(keyword) || asset.id.toLowerCase().includes(keyword);
  });
  const known = props.assets.some((asset) => asset.id === pickedId);
  return (
    <div className="psb-picker" data-psb="asset-picker">
      <input
        type="search"
        className="psb-input"
        aria-label={pickers.searchAsset}
        placeholder={pickers.searchAsset}
        data-testid="picker-asset-search"
        value={query}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          setQuery(event.currentTarget.value);
        }}
      />
      {props.assets.length === 0 ? (
        <div className="psb-picker-empty">
          <p>{pickers.assetEmpty}</p>
          <a className="psb-button psb-button--ghost" href={routeToHash('library')}>
            {pickers.goLibrary}
          </a>
        </div>
      ) : visible.length === 0 ? (
        <p className="psb-builder-hint">{pickers.noMatch}</p>
      ) : (
        <ul className="psb-picker-grid" data-testid="picker-asset-grid">
          {visible.map((asset) => {
            const used = props.usedElsewhere.has(asset.id);
            const title = asset.title === '' ? asset.path : asset.title;
            return (
              <li key={asset.id}>
                <label
                  className="psb-picker-item"
                  data-testid={`picker-asset-${asset.id}`}
                  aria-pressed={pickedId === asset.id}
                >
                  <input
                    type="radio"
                    name="picker-asset"
                    checked={pickedId === asset.id}
                    onChange={() => {
                      setPickedId(asset.id);
                    }}
                    aria-label={title}
                  />
                  <WorkThumb assetId={asset.id} size="grid" />
                  <span className="psb-picker-item-title">{title}</span>
                  {used ? (
                    <span className="psb-picker-item-flag">{pickers.assetUsedElsewhere}</span>
                  ) : null}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="psb-inline-row psb-picker-actions">
        <span />
        <button
          type="button"
          className="psb-button psb-button--ghost"
          data-testid="picker-cancel"
          onClick={props.onCancel}
        >
          {pickers.cancel}
        </button>
        <button
          type="button"
          className="psb-button psb-button--primary"
          data-testid="picker-confirm"
          disabled={!known}
          onClick={() => {
            props.onConfirm(pickedId);
          }}
        >
          {pickers.assetApply}
        </button>
      </div>
    </div>
  );
}

/** 三个取材器的 Drawer 壳（传送门内容，SSR 不输出；网格/树本体可 SSR 单测）。 */
function PickerDrawer(props: {
  open: boolean;
  title: string;
  children: ReactElement;
  onCancel: () => void;
}): ReactElement | null {
  if (!props.open) {
    return null;
  }
  return (
    <SideDialog
      closeLabel={messages.pages.builder.narrowClose}
      open
      onClose={props.onCancel}
      title={props.title}
    >
      {props.children}
    </SideDialog>
  );
}

function WorkPickerDrawer(props: {
  open: boolean;
  moduleIndex: number;
  works: readonly WorkSummaryView[];
  existingWorkIds: readonly string[];
  /** 合集清单（S8 按合集导入）；不传则抽屉里不显示该区。 */
  collections?: readonly CollectionSummaryView[];
  onCancel: () => void;
  onConfirm: (workIds: readonly string[]) => void;
}): ReactElement | null {
  const text = messages.pages.modulesSection;
  return (
    <PickerDrawer open={props.open} title={text.pickers.workTitle} onCancel={props.onCancel}>
      <WorkPickerGrid
        works={props.works}
        existingWorkIds={props.existingWorkIds}
        {...(props.collections === undefined ? {} : { collections: props.collections })}
        onConfirm={props.onConfirm}
        onCancel={props.onCancel}
      />
    </PickerDrawer>
  );
}

function CollectionPickerDrawer(props: {
  open: boolean;
  moduleIndex: number;
  collections: readonly CollectionSummaryView[];
  currentCollectionId: string;
  includeDescendants: boolean;
  /** 作品清单（S8 成员预览）；不传则不显示成员列表。 */
  works?: readonly WorkSummaryView[];
  onCancel: () => void;
  onConfirm: (collectionId: string) => void;
}): ReactElement | null {
  const text = messages.pages.modulesSection;
  return (
    <PickerDrawer open={props.open} title={text.pickers.collectionTitle} onCancel={props.onCancel}>
      <CollectionPickerTree
        collections={props.collections}
        currentCollectionId={props.currentCollectionId}
        includeDescendants={props.includeDescendants}
        {...(props.works === undefined ? {} : { works: props.works })}
        onConfirm={props.onConfirm}
        onCancel={props.onCancel}
      />
    </PickerDrawer>
  );
}

function AssetPickerDrawer(props: {
  open: boolean;
  testPrefix: string;
  assets: readonly AssetSummaryView[];
  usedElsewhere: ReadonlySet<string>;
  currentAssetId: string | null;
  onCancel: () => void;
  onConfirm: (assetId: string) => void;
}): ReactElement | null {
  const text = messages.pages.modulesSection;
  return (
    <PickerDrawer open={props.open} title={text.pickers.assetTitle} onCancel={props.onCancel}>
      <AssetPickerGrid
        assets={props.assets}
        usedElsewhere={props.usedElsewhere}
        currentAssetId={props.currentAssetId}
        onConfirm={props.onConfirm}
        onCancel={props.onCancel}
      />
    </PickerDrawer>
  );
}

/** 保存失败摘要：信封 errorKind + 文件路径 + schema issues（供 SaveDock 的 alert 槽）。 */
function SaveError(props: { failure: Extract<PageSaveOutcome, { kind: 'failed' }> }): ReactElement {
  const text = messages.pages;
  return (
    <>
      <p>
        {text.errorKinds[props.failure.errorKind]}
        {props.failure.path === undefined
          ? null
          : ' ' + interpolate(text.fileMissing, { path: props.failure.path })}
      </p>
      {props.failure.issues === undefined || props.failure.issues.length === 0 ? null : (
        <ul data-testid="page-save-issues" className="psb-issue-list">
          {props.failure.issues.map((issue, index) => (
            <li key={index}>
              {issue.path}
              {issue.expected === undefined ? null : messages.app.colon + issue.expected}
              {issue.received === undefined
                ? null
                : ' ' + interpolate(text.receivedValue, { value: issue.received })}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** 目标类型切换时的默认值：页面取第一个、章节取本页第一个章节、其余 missing。 */
function targetOfKind(
  kind: string,
  pages: readonly PageSummaryView[],
  sections: ReturnType<typeof sectionTargetOptions>,
): CatalogTargetDraft {
  if (kind === 'page') {
    return { kind: 'page', pageId: pages[0]?.id ?? '' };
  }
  if (kind === 'section') {
    return { kind: 'section', index: sections[0]?.index ?? 0 };
  }
  return { kind: 'missing' };
}

function workLabel(works: readonly WorkSummaryView[], workId: string): string {
  const work = works.find((candidate) => candidate.id === workId);
  return work === undefined ? workId : work.title === '' ? work.id : work.title;
}

/** 一个模块的列表标签：类型 + 标题/条目数/取材方式（关键字段，不拼句子）。 */
function moduleLabel(module: PageDraft['modules'][number] | null): string {
  if (module === null) {
    return '';
  }
  const text = messages.pages.modulesSection;
  const parts = [text.typeLabels[module.display.type]];
  if (module.display.title !== null && module.display.title !== '') {
    parts.push(module.display.title);
  }
  if (module.display.entryCount !== null) {
    parts.push(interpolate(text.entryCount, { count: module.display.entryCount }));
  }
  if (module.display.sourceKind !== null) {
    parts.push(text.sourceLabels[module.display.sourceKind]);
  }
  return parts.join(' · ');
}

/** 列表里的一行标题：有标题用标题；目录取第一条目标名，其余退回类型占位。 */
function moduleTitle(module: PageModuleDraft): string {
  const text = messages.pages.modulesSection;
  if (module.display.title !== null && module.display.title !== '') {
    return module.display.title;
  }
  const content = module.content;
  if (content.type === 'catalog') {
    const first = content.entries[0];
    return first !== undefined && first.title !== '' ? first.title : text.typeLabels.catalog;
  }
  return content.type === 'unknown' ? text.typeLabels.unknown : text.fields.untitledSection;
}

/**
 * 画布卡片头的标题：section / gallery 空标题返回 null（渲染「待填写」徽章，
 * 不代写文字）；目录没有标题字段，退回第一条目标名或类型名，永不显示徽章。
 */
function cardTitle(module: PageModuleDraft): string | null {
  const text = messages.pages.modulesSection;
  if (module.display.title !== null) {
    return module.display.title === '' ? null : module.display.title;
  }
  const content = module.content;
  if (content.type === 'catalog') {
    const first = content.entries[0];
    return first !== undefined && first.title !== '' ? first.title : text.typeLabels.catalog;
  }
  return null;
}

/** 列表里的一行副标题：条目数 / 取材方式（没有就不占位）。 */
function moduleMeta(module: PageModuleDraft): string {
  const text = messages.pages.modulesSection;
  const parts: string[] = [];
  if (module.display.entryCount !== null) {
    parts.push(interpolate(text.entryCount, { count: module.display.entryCount }));
  }
  if (module.display.sourceKind !== null) {
    parts.push(text.sourceLabels[module.display.sourceKind]);
  }
  return parts.join(' · ');
}

/** 构建时间的本地展示（统一走 `@psb/ui-kit` `formatDateTime`，`YYYY-MM-DD HH:mm`）；解析不了就明说未知。 */
function formatBuiltAt(value: string | null): string {
  const formatted = formatDateTime(value);
  return formatted === '' ? messages.pages.preview.builtAtUnknown : formatted;
}

function BackLink(props: { label: string }): ReactElement {
  return (
    <a className="psb-button psb-button--ghost" href={pagesBoardHash()}>
      {props.label}
    </a>
  );
}
