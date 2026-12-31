/**
 * 页面列表与 1+2 页面编排工作台（Stage 6 M2）：
 * - 严格按 `order` 升序排列，首页（`kind === 'home'`）置顶并高亮标注；
 * - 每行提供高辨识度「编辑页面」主 CTA（`#/pages/<id>`）及 Base UI Menu 行操作；
 * - 「编辑视图（1+2 两段树 + 本页出口/入口与结构/地址快捷编辑 + 兼容页面表）」与
 *   「动线白板（可视化页面卡片 + SVG 连线图与孤岛页检查）」无缝切换。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  AddressInput,
  ArrowDownIcon,
  ArrowUpIcon,
  Badge,
  ConfirmDialog,
  EditViewIcon,
  EmptyState,
  FileTextIcon,
  FlowBoardIcon,
  InlineAlert,
  Menu,
  PageHeader,
  ReadOnlyBanner,
  SegmentedControl,
  Select,
  SurfaceCard,
  Tooltip,
  WorkbenchTable,
  useFluidTabIndicator,
} from '@psb/ui-kit';
import type { WorkbenchTableColumn } from '@psb/ui-kit';

import { neighborIdAfterDelete } from '../app/focus-after-delete.js';
import {
  errorKindLabels,
  formatLocaleList,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from '../app/messages.js';
import { pageCreateTargetHash, pageEditorHash } from '../app/router.js';
import {
  localizedIntroText,
  pageSubtreeIds,
  siblingSwapOrder,
} from '../features/page-editor/page-editor-model.js';
import { TopbarPortal } from '../features/page-editor/TopbarPortal.js';
import { boardText } from '../features/page-editor/board-messages.js';
import { FlowWhiteboard } from '../features/navigation/FlowWhiteboard.js';
import { PageCreateWizard } from '../features/page-create/PageCreateWizard.js';
import type { StudioClient } from '../data/client.js';
import { setCollabFocus } from '../data/collab-client.js';
import type {
  ErrorKind,
  LockSnapshotView,
  PageSummaryView,
  ProjectView,
  SiteView,
  WorkSummaryView,
} from '../data/types.js';
import {
  buildMovedNavigation,
  buildToggledNavigation,
  canOfferSetHome,
  computePageLinkGraph,
  extractBlockNamesFromCatalog,
  extractOutgoingLinksFromFrontmatter,
  orderPagesAsTree,
  partitionPages1Plus2,
  sortPagesForWorkbench,
} from './pages-page-model.js';
import type { PageOutgoingLink } from './pages-page-model.js';

interface DeleteFailure {
  readonly errorKind: ErrorKind;
  readonly reason?: string;
  readonly children?: readonly string[];
}

interface ActionFailure {
  readonly kind: 'duplicate' | 'withdraw' | 'set-home' | 'navigation' | 'structure' | 'address';
  readonly errorKind: ErrorKind;
  readonly reason?: string;
  readonly children?: readonly string[];
  readonly incompatible?: readonly Readonly<{ pageId: string; blocks: readonly string[] }>[];
}

export interface PagesPageProps {
  readonly schemaVersion?: number;
  readonly client: StudioClient;
  readonly pages: readonly PageSummaryView[];
  readonly sourceLocale: string;
  readonly addresses?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly previewLocale?: string;
  readonly navigation?: ProjectView['navigation'];
  readonly works?: readonly WorkSummaryView[];
  readonly initialView?: 'tree' | 'board';
  readonly hideModeTabsInCenterPortal?: boolean;
  readonly readOnly?: boolean;
  readonly isAiTakeoverLocked?: boolean;
  readonly onSaved?: () => void;
}

interface WorkbenchText {
  readonly viewSwitchLabel: string;
  readonly viewTree: string;
  readonly viewBoard: string;
  readonly editPageCta: string;
  readonly homeHighlight: string;
  readonly healthOk: string;
  readonly healthOrphan: string;
  readonly navSectionTitle: string;
  readonly innerSectionTitle: string;
  readonly detailPresetTitle: string;
  readonly detailPresetSub: string;
  readonly detailPresetAction: string;
  readonly pageCountUnit: string;
  readonly putInNav: string;
  readonly removeFromNav: string;
  readonly moveUpNav: string;
  readonly moveDownNav: string;
  readonly orphanBadge: string;
  readonly linkedFrom: string;
  readonly outgoingHeading: string;
  readonly outgoingEmpty: string;
  readonly incomingHeading: string;
  readonly incomingEmpty: string;
  readonly quickStructureHeading: string;
  readonly tidyBoard: string;
  readonly boardHubTitle: string;
  readonly boardOrphanHint: string;
  readonly targetTypeLabels: {
    readonly page: string;
    readonly work: string;
    readonly 'block-anchor': string;
    readonly external: string;
  };
  readonly navigationFailed: string;
  readonly structureFailed: string;
  readonly addressFailed: string;
  readonly structureSaved: string;
  readonly addressSaved: string;
  readonly allPagesTableHeading: string;
  readonly incompatibleEntry: string;
  readonly semicolon: string;
  readonly setFocus: string;
  readonly focusUpdated: string;
}

const WORKBENCH_TEXT: Readonly<Record<Locale, WorkbenchText>> = {
  'zh-CN': {
    viewSwitchLabel: '页面编排视图',
    viewTree: '编辑视图',
    viewBoard: '动线白板',
    editPageCta: '编辑页面',
    homeHighlight: '首页置顶',
    healthOk: '全站入口通畅',
    healthOrphan: '{count} 页暂无入口',
    navSectionTitle: '顶部导航',
    innerSectionTitle: '独立内页（靠卡片或按钮进入）',
    detailPresetTitle: '作品详情页样式',
    detailPresetSub: '全站画廊共用 · 不占顶部导航',
    detailPresetAction: '编辑版式',
    pageCountUnit: '{count} 页',
    putInNav: '放入顶部导航',
    removeFromNav: '移出顶部导航',
    moveUpNav: '上移',
    moveDownNav: '下移',
    orphanBadge: '暂无入口',
    linkedFrom: '来自 {title}',
    outgoingHeading: '本页出口跳转',
    outgoingEmpty: '本页暂无向外跳转的按钮或卡片链接。',
    incomingHeading: '本页入口来源',
    incomingEmpty: '暂无其他页面或顶部导航指向此页，访客可能无法直接进入。',
    quickStructureHeading: '层级与网址快编',
    tidyBoard: '自动整理排布',
    boardHubTitle: '网站顶部导航（总入口）',
    boardOrphanHint: '暂无入口 · 可放入顶部导航或由其他页连入',
    targetTypeLabels: {
      page: '页面',
      work: '作品',
      'block-anchor': '锚点',
      external: '外链',
    },
    navigationFailed: '调整顶部导航失败',
    structureFailed: '调整页面位置失败',
    addressFailed: '保存页面地址失败',
    structureSaved: '页面位置已更新',
    addressSaved: '地址已保存',
    allPagesTableHeading: '全部页面清单',
    incompatibleEntry: '「{title}」：{blocks}',
    semicolon: '；',
    setFocus: '设为焦点',
    focusUpdated: '已设为 AI 关注焦点',
  },
  'zh-TW': {
    viewSwitchLabel: '頁面編排檢視',
    viewTree: '編輯檢視',
    viewBoard: '動線白板',
    editPageCta: '編輯頁面',
    homeHighlight: '首頁置頂',
    healthOk: '全站入口暢通',
    healthOrphan: '{count} 頁暫無入口',
    navSectionTitle: '頂部選單（決定網站頂欄）',
    innerSectionTitle: '獨立內頁（靠卡片或按鈕進入）',
    detailPresetTitle: '作品詳情頁樣式',
    detailPresetSub: '全站畫廊共用 · 不佔頂部選單',
    detailPresetAction: '編輯版式',
    pageCountUnit: '{count} 頁',
    putInNav: '放入頂部選單',
    removeFromNav: '移出頂部選單',
    moveUpNav: '上移',
    moveDownNav: '下移',
    orphanBadge: '暫無入口',
    linkedFrom: '來自 {title}',
    outgoingHeading: '本頁出口跳轉',
    outgoingEmpty: '本頁暫無向外跳轉的按鈕或卡片連結。',
    incomingHeading: '本頁入口來源',
    incomingEmpty: '暫無其他頁面或頂部選單指向此頁，訪客可能無法直接進入。',
    quickStructureHeading: '層級與網址快編',
    tidyBoard: '自動整理排布',
    boardHubTitle: '網站頂部導覽欄（總入口）',
    boardOrphanHint: '暫無入口 · 可放入頂欄或由其他頁連入',
    targetTypeLabels: {
      page: '頁面',
      work: '作品',
      'block-anchor': '錨點',
      external: '外連',
    },
    navigationFailed: '調整頂部選單失敗',
    structureFailed: '調整頁面位置失敗',
    addressFailed: '儲存頁面網址失敗',
    structureSaved: '頁面位置已更新',
    addressSaved: '網址已儲存',
    allPagesTableHeading: '全部頁面清單',
    incompatibleEntry: '「{title}」：{blocks}',
    semicolon: '；',
    setFocus: '設為焦點',
    focusUpdated: '已設為 AI 關注焦點',
  },
  en: {
    viewSwitchLabel: 'Pages arrangement view',
    viewTree: 'Edit view',
    viewBoard: 'Flow whiteboard',
    editPageCta: 'Edit page',
    homeHighlight: 'Home',
    healthOk: 'All pages reachable',
    healthOrphan: '{count} page(s) unreachable',
    navSectionTitle: 'Top navigation (controls site header)',
    innerSectionTitle: 'Inner pages (reached via cards or links)',
    detailPresetTitle: 'Work detail layout',
    detailPresetSub: 'Shared across all galleries · Not in top menu',
    detailPresetAction: 'Edit layout',
    pageCountUnit: '{count} page(s)',
    putInNav: 'Add to top menu',
    removeFromNav: 'Move to inner pages',
    moveUpNav: 'Move up in menu',
    moveDownNav: 'Move down in menu',
    orphanBadge: 'No entry',
    linkedFrom: 'From {title}',
    outgoingHeading: 'Outgoing links from this page',
    outgoingEmpty: 'No outgoing page or work links yet.',
    incomingHeading: 'Incoming entry sources',
    incomingEmpty: 'No incoming link yet — add an entry or put in top menu.',
    quickStructureHeading: 'Quick structure & address',
    tidyBoard: 'Tidy layout',
    boardHubTitle: 'Site Top Navigation (Main Entry)',
    boardOrphanHint: 'No entry yet — add to top menu or link from another page',
    targetTypeLabels: {
      page: 'Page',
      work: 'Work',
      'block-anchor': 'Section',
      external: 'External',
    },
    navigationFailed: 'Failed to update navigation',
    structureFailed: 'Failed to update page structure',
    addressFailed: 'Failed to update page address',
    structureSaved: 'Page position updated',
    addressSaved: 'Address saved',
    allPagesTableHeading: 'All pages',
    incompatibleEntry: '"{title}": {blocks}',
    semicolon: '; ',
    setFocus: 'Focus',
    focusUpdated: 'AI focus updated',
  },
  ja: {
    viewSwitchLabel: 'ページ構成ビュー',
    viewTree: '編集ビュー',
    viewBoard: 'フローボード',
    editPageCta: 'ページを編集',
    homeHighlight: 'ホーム',
    healthOk: '全ページ到達可能',
    healthOrphan: '{count} ページに入口なし',
    navSectionTitle: 'トップメニュー（サイトヘッダーに表示）',
    innerSectionTitle: '独立ページ（カードやリンクから遷移）',
    detailPresetTitle: '作品詳細レイアウト',
    detailPresetSub: '全ギャラリー共通 · トップメニュー非表示',
    detailPresetAction: 'レイアウトを編集',
    pageCountUnit: '{count} ページ',
    putInNav: 'トップメニューに追加',
    removeFromNav: 'トップメニューから外す',
    moveUpNav: '上へ移動',
    moveDownNav: '下へ移動',
    orphanBadge: '入口なし',
    linkedFrom: '{title} より',
    outgoingHeading: 'このページからのリンク先',
    outgoingEmpty: '他ページや作品へのリンクはまだありません。',
    incomingHeading: 'このページへの入口',
    incomingEmpty: '他ページやトップメニューからのリンクがまだありません。',
    quickStructureHeading: '階層と URL のクイック編集',
    tidyBoard: '整列',
    boardHubTitle: 'サイトトップナビゲーション（メイン入口）',
    boardOrphanHint: '入口なし · トップナビに追加するか他ページからリンクしてください',
    targetTypeLabels: {
      page: 'ページ',
      work: '作品',
      'block-anchor': 'アンカー',
      external: '外部リンク',
    },
    navigationFailed: 'トップメニューの更新に失敗しました',
    structureFailed: 'ページ配置の更新に失敗しました',
    addressFailed: 'ページ URL の保存に失敗しました',
    structureSaved: 'ページ配置を更新しました',
    addressSaved: 'URL を保存しました',
    allPagesTableHeading: '全ページ一覧',
    incompatibleEntry: '「{title}」：{blocks}',
    semicolon: '；',
    setFocus: '焦点設定',
    focusUpdated: 'AI 焦点を設定しました',
  },
};

function columns(): readonly WorkbenchTableColumn[] {
  return [
    { key: 'title', label: messages.pages.columns.title },
    { key: 'kind', label: messages.pages.columns.kind },
    { key: 'order', label: messages.pages.columns.order },
    { key: 'navigation', label: messages.pages.columns.navigation },
    { key: 'life', label: messages.pages.columns.life },
    { key: 'intro', label: messages.pages.columns.intro },
    { key: 'actions', label: messages.pages.columns.actions },
  ];
}

export function PagesPage(props: PagesPageProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.pages;
  const wb = pickText(WORKBENCH_TEXT, lang);
  const bt = boardText(lang);
  const sortedPages = useMemo(() => sortPagesForWorkbench(props.pages), [props.pages]);

  const [viewMode, setViewMode] = useState<'tree' | 'board'>(props.initialView ?? 'tree');
  const viewModeFluid = useFluidTabIndicator({
    mode: 'stretchy-pill',
    activeKey: viewMode,
    layoutKey: lang,
  });
  const [selectedPageId, setSelectedPageId] = useState<string | null>(
    () => sortedPages[0]?.id ?? null,
  );
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState<DeleteFailure | null>(null);
  const [setHomeId, setSetHomeId] = useState<string | null>(null);
  const [settingHome, setSettingHome] = useState(false);
  const [actionFailure, setActionFailure] = useState<ActionFailure | null>(null);
  const [duplicatedId, setDuplicatedId] = useState<string | null>(null);
  const [quickStatus, setQuickStatus] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // 客户端异步补充：navigation、works、site、lock、各页 frontmatter 出口链接（绝不在 SSR 执行）
  const [loadedNav, setLoadedNav] = useState<ProjectView['navigation'] | undefined>(
    props.navigation,
  );
  const [loadedAddresses, setLoadedAddresses] = useState<
    Readonly<Record<string, Readonly<Record<string, string>>>> | undefined
  >(props.addresses);
  const [loadedWorks, setLoadedWorks] = useState<readonly WorkSummaryView[] | undefined>(
    props.works,
  );
  const [loadedSite, setLoadedSite] = useState<SiteView | undefined>(undefined);
  const [loadedLock, setLoadedLock] = useState<LockSnapshotView | null>(null);
  const [loadedLocales, setLoadedLocales] = useState<readonly string[]>([props.sourceLocale]);
  const [outgoingByPageId, setOutgoingByPageId] = useState<
    Readonly<Record<string, readonly PageOutgoingLink[]>>
  >({});
  const [navBusy, setNavBusy] = useState(false);
  const [focusBusy, setFocusBusy] = useState(false);
  const [addressDrafts, setAddressDrafts] = useState<Readonly<Record<string, string>>>({});

  const focusRequestRef = useRef<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const activeNav = props.navigation ?? loadedNav;
  const activeAddresses = props.addresses ?? loadedAddresses ?? {};
  const activeWorks = props.works ?? loadedWorks ?? [];
  const pagesReadOnly =
    props.readOnly === true || props.isAiTakeoverLocked === true || loadedLock !== null;

  useEffect(() => {
    let alive = true;
    let loadSeq = 0;
    const loadGraph = async (): Promise<void> => {
      const seq = ++loadSeq;
      const stateResult = await props.client.state().catch(() => null);
      if (!alive || loadSeq !== seq) return;
      let currentWorks = props.works ?? [];
      if (stateResult !== null && stateResult.ok) {
        setLoadedLock(stateResult.value.lock);
        setLoadedSite(stateResult.value.project.site);
        if (props.navigation === undefined) {
          setLoadedNav(stateResult.value.project.navigation);
        }
        if (props.works === undefined) {
          currentWorks = stateResult.value.works ?? [];
          setLoadedWorks(currentWorks);
        }
        if (props.addresses === undefined) {
          setLoadedAddresses(stateResult.value.project.addresses);
        }
        setLoadedLocales(
          stateResult.value.project.site.locales.length > 0
            ? stateResult.value.project.site.locales
            : [props.sourceLocale],
        );
      }

      if (props.pages.length === 0) {
        setOutgoingByPageId({});
        return;
      }

      const blocksPromise =
        typeof props.client.blocks === 'function'
          ? props.client.blocks().catch(() => ({ ok: false as const }))
          : Promise.resolve({ ok: false as const });
      const [blocksRes, contents] = await Promise.all([
        blocksPromise,
        Promise.all(
          props.pages.map(async (page) => {
            const res = await props.client.getPageContent(page.id).catch(() => null);
            return [page.id, res] as const;
          }),
        ),
      ]);
      if (!alive || loadSeq !== seq) return;
      const blockNames = blocksRes.ok
        ? extractBlockNamesFromCatalog(blocksRes.value, props.sourceLocale)
        : {};
      const nextOutgoing: Record<string, readonly PageOutgoingLink[]> = {};
      for (const [id, res] of contents) {
        if (res !== null && res.ok) {
          nextOutgoing[id] = extractOutgoingLinksFromFrontmatter(
            res.value.frontmatter,
            props.pages,
            currentWorks,
            props.sourceLocale,
            blockNames,
          );
        } else {
          nextOutgoing[id] = [];
        }
      }
      setOutgoingByPageId(nextOutgoing);
    };
    void loadGraph();
    const onStateChanged = (): void => {
      void loadGraph();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('psb:state-changed', onStateChanged);
    }
    return () => {
      alive = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('psb:state-changed', onStateChanged);
      }
    };
  }, [
    props.client,
    props.pages,
    props.navigation,
    props.works,
    props.addresses,
    props.sourceLocale,
  ]);

  useEffect(() => {
    const request = focusRequestRef.current;
    if (request === null) return;
    const root = rootRef.current;
    if (root === null) return;
    if (request === 'empty-anchor') {
      if (props.pages.length === 0) {
        focusRequestRef.current = null;
        root.focus();
      }
      return;
    }
    const target = root.querySelector(`a[data-psb-id="${request}"]`);
    if (target instanceof HTMLElement) {
      focusRequestRef.current = null;
      target.focus();
    }
  }, [props.pages]);

  const { navPages, innerPages, detailPresetPage } = useMemo(
    () => partitionPages1Plus2(sortedPages, activeNav),
    [sortedPages, activeNav],
  );
  const innerTreeRows = useMemo(() => orderPagesAsTree(innerPages), [innerPages]);

  const linkGraph = useMemo(
    () => computePageLinkGraph(sortedPages, activeNav, outgoingByPageId),
    [sortedPages, activeNav, outgoingByPageId],
  );

  const isHomeProtected = (id: string): boolean =>
    sortedPages.find((page) => page.id === id)?.kind === 'home';

  const armDelete = (id: string): void => {
    if (isHomeProtected(id)) {
      setFailure({ errorKind: 'precondition', reason: 'home-protected' });
      return;
    }
    setFailure(null);
    setDeleteId(id);
  };
  const cancelDelete = (): void => {
    if (!deletingRef.current) setDeleteId(null);
  };

  const aliveRef = useRef(true);
  const deletingRef = useRef(false);
  const settingHomeRef = useRef(false);
  const rowMutatingRef = useRef(false);
  const navBusyRef = useRef(false);
  const focusBusyRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const confirmDelete = (id: string): void => {
    if (pagesReadOnly || deletingRef.current || deleting || isHomeProtected(id)) return;
    deletingRef.current = true;
    setDeleting(true);
    setFailure(null);
    void props.client
      .deletePage(id)
      .then((result) => {
        deletingRef.current = false;
        if (!aliveRef.current) return;
        setDeleting(false);
        setDeleteId(null);
        if (result.ok) {
          focusRequestRef.current =
            neighborIdAfterDelete(
              sortedPages.map((page) => page.id),
              id,
            ) ?? 'empty-anchor';
          props.onSaved?.();
          return;
        }
        setFailure({
          errorKind: result.errorKind,
          ...(result.precondition?.reason === undefined
            ? {}
            : { reason: result.precondition.reason }),
          ...(result.children === undefined ? {} : { children: result.children }),
        });
      })
      .catch(() => {
        deletingRef.current = false;
        if (!aliveRef.current) return;
        setDeleting(false);
        setDeleteId(null);
        setFailure({ errorKind: 'internal' });
      });
  };

  const duplicatePage = (id: string): void => {
    if (pagesReadOnly || rowMutatingRef.current) return;
    rowMutatingRef.current = true;
    setDuplicatedId(null);
    void props.client
      .duplicatePage(id)
      .then((result) => {
        rowMutatingRef.current = false;
        if (!aliveRef.current) return;
        if (result.ok) {
          setDuplicatedId(result.value.id);
          setActionFailure(null);
          props.onSaved?.();
          return;
        }
        setActionFailure({ kind: 'duplicate', errorKind: result.errorKind });
      })
      .catch(() => {
        rowMutatingRef.current = false;
        if (!aliveRef.current) return;
        setActionFailure({ kind: 'duplicate', errorKind: 'internal' });
      });
  };

  const currentHome = sortedPages.find((page) => page.kind === 'home');
  const canSetHome = (page: PageSummaryView): boolean => canOfferSetHome(page, sortedPages);

  const armSetHome = (id: string): void => {
    setDuplicatedId(null);
    setSetHomeId(id);
  };
  const cancelSetHome = (): void => {
    if (!settingHomeRef.current) setSetHomeId(null);
  };

  const confirmSetHome = (id: string): void => {
    if (pagesReadOnly || settingHomeRef.current || settingHome) return;
    settingHomeRef.current = true;
    setSettingHome(true);
    setActionFailure(null);
    void props.client
      .setHomePage(id)
      .then((result) => {
        settingHomeRef.current = false;
        if (!aliveRef.current) return;
        setSettingHome(false);
        setSetHomeId(null);
        if (result.ok) {
          setActionFailure(null);
          props.onSaved?.();
          return;
        }
        setActionFailure({
          kind: 'set-home',
          errorKind: result.errorKind,
          ...(result.children === undefined ? {} : { children: result.children }),
          ...(result.incompatible === undefined ? {} : { incompatible: result.incompatible }),
        });
      })
      .catch(() => {
        settingHomeRef.current = false;
        if (!aliveRef.current) return;
        setSettingHome(false);
        setSetHomeId(null);
        setActionFailure({ kind: 'set-home', errorKind: 'internal' });
      });
  };

  const toggleWithdrawn = (page: PageSummaryView): void => {
    if (pagesReadOnly || rowMutatingRef.current) return;
    rowMutatingRef.current = true;
    setDuplicatedId(null);
    void props.client
      .savePage(page.id, { withdrawn: !page.withdrawn })
      .then((result) => {
        rowMutatingRef.current = false;
        if (!aliveRef.current) return;
        if (result.ok) {
          setActionFailure(null);
          props.onSaved?.();
          return;
        }
        setActionFailure({ kind: 'withdraw', errorKind: result.errorKind });
      })
      .catch(() => {
        rowMutatingRef.current = false;
        if (!aliveRef.current) return;
        setActionFailure({ kind: 'withdraw', errorKind: 'internal' });
      });
  };

  const saveNavigationList = (nextNav: ProjectView['navigation']): void => {
    if (navBusyRef.current || navBusy || pagesReadOnly) return;
    navBusyRef.current = true;
    setNavBusy(true);
    setActionFailure(null);
    void props.client
      .save({ kind: 'project', id: 'project.json', patch: { navigation: nextNav } })
      .then((result) => {
        navBusyRef.current = false;
        if (!aliveRef.current) return;
        setNavBusy(false);
        if (result.ok) {
          setLoadedNav(nextNav);
          props.onSaved?.();
        } else {
          setActionFailure({ kind: 'navigation', errorKind: result.errorKind });
        }
      })
      .catch(() => {
        navBusyRef.current = false;
        if (!aliveRef.current) return;
        setNavBusy(false);
        setActionFailure({ kind: 'navigation', errorKind: 'internal' });
      });
  };

  const togglePageInNav = (page: PageSummaryView, putInNav: boolean): void => {
    const baseNav: ProjectView['navigation'] =
      activeNav ??
      navPages.map((p, index) => ({
        pageId: p.id,
        label: { [props.sourceLocale]: p.title },
        order: index,
      }));
    const nextNav = buildToggledNavigation(baseNav, page, putInNav, props.sourceLocale);
    saveNavigationList(nextNav);
  };

  const moveNavEntry = (pageId: string, delta: -1 | 1): void => {
    const baseNav: ProjectView['navigation'] =
      activeNav ??
      navPages.map((p, index) => ({
        pageId: p.id,
        label: { [props.sourceLocale]: p.title },
        order: index,
      }));
    const nextNav = buildMovedNavigation(baseNav, pageId, delta, sortedPages);
    if (nextNav !== null) {
      saveNavigationList(nextNav);
    }
  };

  const handleQuickStructure = (
    pageId: string,
    input: Readonly<{ parentId?: string | null; order?: number }>,
  ): void => {
    if (navBusyRef.current || navBusy || pagesReadOnly) return;
    navBusyRef.current = true;
    setNavBusy(true);
    setActionFailure(null);
    setQuickStatus(null);
    void props.client
      .updatePageStructure(pageId, input)
      .then((result) => {
        navBusyRef.current = false;
        if (!aliveRef.current) return;
        setNavBusy(false);
        if (result.ok) {
          setQuickStatus(wb.structureSaved);
          props.onSaved?.();
        } else {
          setActionFailure({
            kind: 'structure',
            errorKind: result.errorKind,
            ...(result.precondition?.reason === undefined
              ? {}
              : { reason: result.precondition.reason }),
            ...(result.children === undefined ? {} : { children: result.children }),
          });
        }
      })
      .catch(() => {
        navBusyRef.current = false;
        if (!aliveRef.current) return;
        setNavBusy(false);
        setActionFailure({ kind: 'structure', errorKind: 'internal' });
      });
  };

  const handleQuickAddress = (pageId: string, locale: string, address: string): void => {
    if (navBusyRef.current || navBusy || pagesReadOnly) return;
    navBusyRef.current = true;
    setNavBusy(true);
    setActionFailure(null);
    setQuickStatus(null);
    void props.client
      .updatePageAddress(pageId, { locale, address })
      .then((result) => {
        navBusyRef.current = false;
        if (!aliveRef.current) return;
        setNavBusy(false);
        if (result.ok) {
          setAddressDrafts((prev) => {
            const next = { ...prev };
            delete next[`${pageId}:${locale}`];
            return next;
          });
          setQuickStatus(wb.addressSaved);
          props.onSaved?.();
        } else {
          setActionFailure({
            kind: 'address',
            errorKind: result.errorKind,
            ...(result.precondition?.reason === undefined
              ? {}
              : { reason: result.precondition.reason }),
            ...(result.children === undefined ? {} : { children: result.children }),
          });
        }
      })
      .catch(() => {
        navBusyRef.current = false;
        if (!aliveRef.current) return;
        setNavBusy(false);
        setActionFailure({ kind: 'address', errorKind: 'internal' });
      });
  };

  const addressLocale = props.previewLocale ?? props.sourceLocale;

  const rowMenu = (page: PageSummaryView): ReactElement => {
    const canDuplicate = page.kind !== 'home' && page.kind !== 'detail-preset';
    return (
      <Menu.Root>
        <Menu.Trigger
          aria-label={interpolate(text.menuAria, { title: page.title })}
          className="psb-row-menu-trigger"
          data-psb="page-menu"
        >
          {text.menuSummary}
        </Menu.Trigger>
        <Menu.Portal className="psb-dialog-portal">
          <Menu.Positioner
            align="end"
            className="psb-row-menu-positioner"
            side="bottom"
            sideOffset={4}
          >
            <Menu.Popup className="psb-row-menu-list">
              <Menu.LinkItem className="psb-row-menu-item" href={pageEditorHash(page.id)}>
                {text.menuOpen}
              </Menu.LinkItem>
              {canDuplicate ? (
                <Menu.Item
                  className="psb-row-menu-item"
                  data-psb="page-duplicate"
                  disabled={pagesReadOnly}
                  onClick={() => duplicatePage(page.id)}
                >
                  {text.duplicate}
                </Menu.Item>
              ) : null}
              {canSetHome(page) ? (
                <Menu.Item
                  className="psb-row-menu-item"
                  data-psb="page-set-home"
                  disabled={pagesReadOnly}
                  onClick={() => armSetHome(page.id)}
                >
                  {text.setHome}
                </Menu.Item>
              ) : null}
              <Menu.Item
                className="psb-row-menu-item"
                data-psb="page-withdraw"
                disabled={pagesReadOnly}
                onClick={() => toggleWithdrawn(page)}
              >
                {page.withdrawn ? text.restore : text.withdraw}
              </Menu.Item>
              {page.kind === 'home' ? null : (
                <Menu.Item
                  className="psb-row-menu-item psb-row-menu-item--danger"
                  data-psb="page-delete"
                  disabled={pagesReadOnly}
                  onClick={() => armDelete(page.id)}
                >
                  {text.delete}
                </Menu.Item>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    );
  };

  const lifeBadge = (page: PageSummaryView): ReactElement => {
    if (page.withdrawn) {
      return <Badge tone="warning">{text.withdrawn}</Badge>;
    }
    if (props.addresses === undefined && loadedAddresses === undefined) {
      return <span className="psb-pages-state-plain">{text.active}</span>;
    }
    const published = (activeAddresses[addressLocale] ?? {})[page.id] !== undefined;
    return published ? (
      <span className="psb-pages-state-plain">{text.active}</span>
    ) : (
      <Badge tone="neutral">{text.unpublished}</Badge>
    );
  };

  const treeTopbarCenter = props.hideModeTabsInCenterPortal ? null : (
    <div
      {...viewModeFluid.railProps}
      className="psb-board-topbar-switch"
      role="tablist"
      aria-label={wb.viewSwitchLabel}
    >
      {viewModeFluid.indicator}
      <button
        role="tab"
        aria-selected={viewMode === 'tree'}
        className={`psb-board-mode-btn${viewMode === 'tree' ? ' is-active' : ''}`}
        type="button"
        onClick={() => setViewMode('tree')}
      >
        <EditViewIcon size={14} />
        <span>{bt.topbarPagesList}</span>
      </button>
      <button
        role="tab"
        aria-selected={viewMode === 'board'}
        className={`psb-board-mode-btn${viewMode === 'board' ? ' is-active' : ''}`}
        type="button"
        onClick={() => setViewMode('board')}
      >
        <FlowBoardIcon size={14} />
        <span>{bt.topbarFlowBoard}</span>
      </button>
    </div>
  );

  const isEmptyPages = sortedPages.length === 0;
  const topbarCreateClass = isEmptyPages
    ? 'psb-button psb-button--secondary psb-button--sm'
    : 'psb-button psb-button--primary psb-button--sm';

  const treeTopbarLeft = (
    <div className="psb-board-topbar-actions">
      <button
        className={topbarCreateClass}
        data-psb="page-create-open"
        disabled={pagesReadOnly}
        onClick={() => setCreateOpen(true)}
        type="button"
      >
        {text.createOpen}
      </button>
    </div>
  );

  const header = (
    <TopbarPortal
      center={treeTopbarCenter}
      left={treeTopbarLeft}
      fallback={
        <PageHeader
          breadcrumbLabel={messages.app.breadcrumbLabel}
          title={messages.nav.pages}
          description={interpolate(text.total, { count: sortedPages.length })}
          actions={
            <div className="psb-pages-header-actions">
              <SegmentedControl<'tree' | 'board'>
                label={wb.viewSwitchLabel}
                value={viewMode}
                options={[
                  { value: 'tree', label: wb.viewTree },
                  { value: 'board', label: wb.viewBoard },
                ]}
                onChange={setViewMode}
              />
              <button
                className={
                  isEmptyPages
                    ? 'psb-button psb-button--secondary'
                    : 'psb-button psb-button--primary'
                }
                data-psb="page-create-open"
                disabled={pagesReadOnly}
                onClick={() => setCreateOpen(true)}
                type="button"
              >
                {text.createOpen}
              </button>
            </div>
          }
        />
      }
    />
  );

  const rows = sortedPages.map((page) => {
    const intro = localizedIntroText(page.intro, props.sourceLocale);
    const isHome = page.kind === 'home';
    return {
      id: page.id,
      cells: {
        title: (
          <div className="psb-pages-title-cell">
            <a
              className={`psb-pages-title-link${isHome ? ' is-home' : ''}`}
              data-psb-id={page.id}
              href={pageEditorHash(page.id)}
            >
              {page.title}
            </a>
            {isHome ? (
              <Badge tone="gold">{wb.homeHighlight}</Badge>
            ) : linkGraph.orphanPageIds.includes(page.id) ? (
              <Badge tone="warning">{wb.orphanBadge}</Badge>
            ) : null}
          </div>
        ),
        kind: <span className="psb-editor-muted">{text.kindLabels[page.kind]}</span>,
        order: <span className="psb-pages-order">{page.order}</span>,
        navigation: (
          <span className="psb-pages-state-plain">
            {page.inNavigation ? text.inNavigation : text.notInNavigation}
          </span>
        ),
        life: lifeBadge(page),
        intro:
          intro.length === 0 ? (
            <span className="psb-editor-muted">—</span>
          ) : (
            <span className="psb-pages-intro" title={intro}>
              {intro}
            </span>
          ),
        actions: (
          <div className="psb-pages-row-actions">
            <a
              className="psb-button psb-button--secondary psb-button--sm psb-pages-edit-cta"
              data-psb="page-edit-cta"
              href={pageEditorHash(page.id)}
            >
              {wb.editPageCta}
            </a>
            {rowMenu(page)}
          </div>
        ),
      },
    };
  });

  const armed = deleteId === null ? null : sortedPages.find((page) => page.id === deleteId);
  const armedSetHome =
    setHomeId === null ? null : sortedPages.find((page) => page.id === setHomeId);

  const childTitles = (f: { readonly children?: readonly string[] }): string =>
    formatLocaleList(
      (f.children ?? []).map((id) => sortedPages.find((page) => page.id === id)?.title ?? id),
      lang,
    );

  const incompatibleDetails = (f: ActionFailure): string =>
    (f.incompatible ?? [])
      .map((entry) => {
        const title = sortedPages.find((page) => page.id === entry.pageId)?.title ?? entry.pageId;
        return interpolate(wb.incompatibleEntry, {
          title,
          blocks: formatLocaleList(entry.blocks, lang),
        });
      })
      .join(wb.semicolon);

  const deleteFailureText = (f: DeleteFailure): string => {
    if (f.reason === 'home-protected') return text.deleteBlockedHome;
    if (f.reason === 'has-children') {
      return interpolate(text.deleteBlockedChildren, { titles: childTitles(f) });
    }
    return errorKindLabels[f.errorKind];
  };

  const setHomeMessage = (target: PageSummaryView): string => {
    const table = activeAddresses;
    const locales = Object.keys(table);
    const homeIndexLocales =
      currentHome === undefined
        ? []
        : locales.filter((locale) => (table[locale] ?? {})[currentHome.id] === 'index');
    const targetHeldLocales = locales.filter(
      (locale) => (table[locale] ?? {})[target.id] !== undefined,
    );
    const entryLocales =
      homeIndexLocales.length > 0
        ? homeIndexLocales
        : targetHeldLocales.length > 0
          ? targetHeldLocales
          : [addressLocale];
    const newPublishedLocales = entryLocales.filter(
      (locale) => (table[locale] ?? {})[target.id] === undefined,
    );
    const oldHomeGiveLocales = entryLocales.filter((locale) => homeIndexLocales.includes(locale));
    let message = interpolate(text.setHomeConfirmTarget, {
      title: target.title,
      locales: formatLocaleList(entryLocales, lang),
    });
    if (newPublishedLocales.length > 0) {
      message += ` ${interpolate(text.setHomeConfirmNew, { locales: formatLocaleList(newPublishedLocales, lang) })}`;
    }
    if (currentHome !== undefined) {
      message += ` ${interpolate(text.setHomeConfirmOld, {
        homeTitle: currentHome.title,
        locales: formatLocaleList(oldHomeGiveLocales, lang),
      })}`;
    }
    return message;
  };

  const selectedPage =
    sortedPages.find((page) => page.id === selectedPageId) ?? sortedPages[0] ?? null;
  const selectedOutgoing = selectedPage ? (outgoingByPageId[selectedPage.id] ?? []) : [];
  const selectedIncoming = selectedPage ? (linkGraph.incomingByPageId[selectedPage.id] ?? []) : [];

  const parentExcluded = selectedPage
    ? pageSubtreeIds(sortedPages, selectedPage.id)
    : new Set<string>();
  const parentCandidates = sortedPages.filter((page) => !parentExcluded.has(page.id));
  const siblingUpOrder = selectedPage ? siblingSwapOrder(sortedPages, selectedPage.id, -1) : null;
  const siblingDownOrder = selectedPage ? siblingSwapOrder(sortedPages, selectedPage.id, 1) : null;

  if (viewMode === 'board') {
    return (
      <div className="psb-navigation-page" data-psb="pages-page" ref={rootRef} tabIndex={-1}>
        <FlowWhiteboard
          addresses={activeAddresses}
          client={props.client}
          currentView="board"
          {...(props.hideModeTabsInCenterPortal === undefined
            ? {}
            : { hideModeTabsInCenterPortal: props.hideModeTabsInCenterPortal })}
          locales={loadedLocales}
          lock={loadedLock}
          navigation={activeNav ?? []}
          {...(props.onSaved === undefined ? {} : { onSaved: props.onSaved })}
          onSwitchToTree={() => setViewMode('tree')}
          pages={sortedPages}
          preloadedOutgoingByPageId={outgoingByPageId}
          readOnly={pagesReadOnly}
          {...(props.schemaVersion === undefined ? {} : { schemaVersion: props.schemaVersion })}
          {...(loadedSite === undefined ? {} : { site: loadedSite })}
          sourceLocale={props.sourceLocale}
          works={activeWorks}
        />
      </div>
    );
  }

  return (
    <div className="psb-editor-page" data-psb="pages-page" ref={rootRef} tabIndex={-1}>
      {header}
      {pagesReadOnly ? (
        <ReadOnlyBanner
          reason={`${bt.readOnlyBannerTitle}${messages.app.colon}${bt.readOnlyBannerDetail}`}
        />
      ) : null}
      {sortedPages.length === 0 ? (
        <EmptyState
          icon={<FileTextIcon size={36} weight="duotone" />}
          action={
            <button
              className="psb-button psb-button--primary"
              data-psb="page-create-open"
              disabled={pagesReadOnly}
              onClick={() => setCreateOpen(true)}
              type="button"
            >
              {text.createOpen}
            </button>
          }
          title={text.emptyTitle}
          description={text.emptyDescription}
        />
      ) : (
        <>
          <div className="psb-pages-fusion" data-psb="pages-fusion-tree">
            <div className="psb-pages-fusion-top">
              <SurfaceCard>
                <div className="psb-pages-tree-card">
                  <section className="psb-pages-tree-section">
                    <div className="psb-pages-tree-sec-head">
                      <span>{wb.navSectionTitle}</span>
                      <span>{interpolate(wb.pageCountUnit, { count: navPages.length })}</span>
                    </div>
                    <ul className="psb-pages-tree-list">
                      {navPages.map((page, index) => {
                        const isSelected = selectedPage?.id === page.id;
                        const isHome = page.kind === 'home';
                        return (
                          <li
                            className={`psb-pages-tree-row${isSelected ? ' is-selected' : ''}`}
                            key={page.id}
                          >
                            <button
                              className="psb-pages-tree-select"
                              onClick={() => setSelectedPageId(page.id)}
                              type="button"
                            >
                              <span className="psb-pages-tree-name">{page.title}</span>
                              {isHome ? <Badge tone="gold">{text.kindLabels.home}</Badge> : null}
                            </button>
                            {isHome ? null : (
                              <div className="psb-pages-tree-ops">
                                <Tooltip content={wb.moveUpNav}>
                                  <button
                                    aria-label={`${wb.moveUpNav} ${page.title}`}
                                    className="psb-button psb-button--subtle psb-button--sm"
                                    disabled={
                                      pagesReadOnly ||
                                      navBusy ||
                                      index === 0 ||
                                      (index === 1 && navPages[0]?.kind === 'home')
                                    }
                                    onClick={() => moveNavEntry(page.id, -1)}
                                    type="button"
                                  >
                                    <ArrowUpIcon size={14} />
                                  </button>
                                </Tooltip>
                                <Tooltip content={wb.moveDownNav}>
                                  <button
                                    aria-label={`${wb.moveDownNav} ${page.title}`}
                                    className="psb-button psb-button--subtle psb-button--sm"
                                    disabled={
                                      pagesReadOnly || navBusy || index >= navPages.length - 1
                                    }
                                    onClick={() => moveNavEntry(page.id, 1)}
                                    type="button"
                                  >
                                    <ArrowDownIcon size={14} />
                                  </button>
                                </Tooltip>
                                <button
                                  aria-label={`${wb.removeFromNav} ${page.title}`}
                                  className="psb-button psb-button--subtle psb-button--sm"
                                  disabled={pagesReadOnly || navBusy}
                                  onClick={() => togglePageInNav(page, false)}
                                  type="button"
                                >
                                  {wb.removeFromNav}
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>

                  <section className="psb-pages-tree-section">
                    <div className="psb-pages-tree-sec-head">
                      <span>{wb.innerSectionTitle}</span>
                      <span>{interpolate(wb.pageCountUnit, { count: innerPages.length })}</span>
                    </div>
                    <ul className="psb-pages-tree-list">
                      {innerTreeRows.map(({ page, depth }) => {
                        const isSelected = selectedPage?.id === page.id;
                        const incoming = linkGraph.incomingByPageId[page.id] ?? [];
                        const isOrphan = linkGraph.orphanPageIds.includes(page.id);
                        return (
                          <li
                            className={`psb-pages-tree-row${isSelected ? ' is-selected' : ''}`}
                            data-depth={depth}
                            key={page.id}
                            style={depth > 0 ? { paddingLeft: `${10 + depth * 16}px` } : undefined}
                          >
                            <button
                              className="psb-pages-tree-select"
                              onClick={() => setSelectedPageId(page.id)}
                              type="button"
                            >
                              <span className="psb-pages-tree-name">
                                {depth > 0 ? '└ ' : ''}
                                {page.title}
                              </span>
                              {incoming.length > 0 ? (
                                <span className="psb-pages-state-plain">
                                  {interpolate(wb.linkedFrom, {
                                    title: incoming[0]?.fromPageTitle ?? '',
                                  })}
                                </span>
                              ) : isOrphan ? (
                                <Badge tone="warning">{wb.orphanBadge}</Badge>
                              ) : null}
                            </button>
                            <div className="psb-pages-tree-ops">
                              <button
                                aria-label={`${wb.putInNav} ${page.title}`}
                                className="psb-button psb-button--secondary psb-button--sm"
                                data-psb="page-put-in-nav"
                                disabled={pagesReadOnly || navBusy}
                                onClick={() => togglePageInNav(page, true)}
                                type="button"
                              >
                                {wb.putInNav}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>

                  {detailPresetPage === null ? null : (
                    <div className="psb-pages-detail-anchor" data-psb="pages-detail-preset-anchor">
                      <div className="psb-pages-detail-anchor-info">
                        <strong>{wb.detailPresetTitle}</strong>
                        <span>{wb.detailPresetSub}</span>
                      </div>
                      <a
                        className="psb-button psb-button--secondary psb-button--sm"
                        href={pageEditorHash(detailPresetPage.id)}
                      >
                        {wb.detailPresetAction}
                      </a>
                    </div>
                  )}
                </div>
              </SurfaceCard>

              {selectedPage === null ? null : (
                <SurfaceCard>
                  <div className="psb-pages-inspector-card" data-psb="pages-link-summary">
                    <div className="psb-pages-inspector-head">
                      <div>
                        <h3 className="psb-pages-inspector-title">{selectedPage.title}</h3>
                        <span className="psb-editor-muted">
                          {text.kindLabels[selectedPage.kind]} ·{' '}
                          {activeAddresses[addressLocale]?.[selectedPage.id] ?? '—'}
                        </span>
                      </div>
                      <div className="psb-board-topbar-actions">
                        <button
                          className="psb-button psb-button--secondary psb-button--sm"
                          data-psb="set-ai-focus"
                          disabled={pagesReadOnly || focusBusy}
                          onClick={() => {
                            if (pagesReadOnly || focusBusyRef.current || focusBusy) return;
                            focusBusyRef.current = true;
                            setFocusBusy(true);
                            setQuickStatus(null);
                            void setCollabFocus({
                              targetKind: 'page',
                              pageId: selectedPage.id,
                              label: selectedPage.title,
                            })
                              .then((res) => {
                                if (aliveRef.current && res.ok) {
                                  setQuickStatus(wb.focusUpdated);
                                }
                              })
                              .catch(() => undefined)
                              .finally(() => {
                                focusBusyRef.current = false;
                                if (aliveRef.current) {
                                  setFocusBusy(false);
                                }
                              });
                          }}
                          type="button"
                        >
                          {wb.setFocus}
                        </button>
                        <a
                          className="psb-button psb-button--secondary psb-button--sm"
                          href={pageEditorHash(selectedPage.id)}
                        >
                          {wb.editPageCta}
                        </a>
                      </div>
                    </div>

                    <div className="psb-pages-inspector-block">
                      <h4>{wb.incomingHeading}</h4>
                      {navPages.some((p) => p.id === selectedPage.id) ? (
                        <p className="psb-editor-muted">{wb.navSectionTitle}</p>
                      ) : selectedIncoming.length === 0 ? (
                        <InlineAlert tone="warning">{wb.incomingEmpty}</InlineAlert>
                      ) : (
                        <ul className="psb-pages-link-list">
                          {selectedIncoming.map((item, idx) => (
                            <li key={idx}>
                              <span>{item.fromPageTitle}</span>
                              <span className="psb-editor-muted">({item.sourceLabel})</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="psb-pages-inspector-block">
                      <h4>{wb.outgoingHeading}</h4>
                      {selectedOutgoing.length === 0 ? (
                        <p className="psb-editor-muted">{wb.outgoingEmpty}</p>
                      ) : (
                        <ul className="psb-pages-link-list">
                          {selectedOutgoing.map((link, idx) => (
                            <li key={idx}>
                              <span className="psb-pages-link-type">
                                {wb.targetTypeLabels[link.targetType]}
                              </span>
                              <span>{link.label}</span>
                              <span className="psb-editor-muted">({link.sourceLabel})</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="psb-pages-inspector-block">
                      <h4>{wb.quickStructureHeading}</h4>
                      <div className="psb-pages-quick-grid">
                        <div className="psb-pages-quick-field">
                          <span>{text.pageSettings.parentLabel}</span>
                          <Select
                            ariaLabel={text.pageSettings.parentLabel}
                            dataPsb="pages-quick-parent"
                            disabled={pagesReadOnly || navBusy}
                            onValueChange={(value) => {
                              handleQuickStructure(selectedPage.id, {
                                parentId: value === '__root__' ? null : value,
                              });
                            }}
                            options={[
                              { value: '__root__', label: text.pageSettings.parentRoot },
                              ...parentCandidates.map((candidate) => ({
                                value: candidate.id,
                                label: candidate.title,
                              })),
                            ]}
                            size="sm"
                            value={selectedPage.parentId ?? '__root__'}
                          />
                        </div>
                        <div className="psb-pages-quick-order">
                          <button
                            className="psb-button psb-button--secondary psb-button--sm"
                            disabled={pagesReadOnly || navBusy || siblingUpOrder === null}
                            onClick={() => {
                              if (siblingUpOrder !== null) {
                                handleQuickStructure(selectedPage.id, { order: siblingUpOrder });
                              }
                            }}
                            type="button"
                          >
                            {text.pageSettings.siblingMoveUp}
                          </button>
                          <button
                            className="psb-button psb-button--secondary psb-button--sm"
                            disabled={pagesReadOnly || navBusy || siblingDownOrder === null}
                            onClick={() => {
                              if (siblingDownOrder !== null) {
                                handleQuickStructure(selectedPage.id, {
                                  order: siblingDownOrder,
                                });
                              }
                            }}
                            type="button"
                          >
                            {text.pageSettings.siblingMoveDown}
                          </button>
                        </div>
                      </div>
                      {loadedLocales.map((locale) => {
                        const key = `${selectedPage.id}:${locale}`;
                        const savedAddr = activeAddresses[locale]?.[selectedPage.id] ?? '';
                        const draftAddr = addressDrafts[key] ?? savedAddr;
                        const changed = draftAddr !== savedAddr;
                        return (
                          <div className="psb-pages-quick-addr" key={locale}>
                            <label>
                              <span>{interpolate(text.pageSettings.addressLabel, { locale })}</span>
                              <AddressInput
                                disabled={pagesReadOnly || navBusy}
                                onChange={(val) =>
                                  setAddressDrafts((prev) => ({ ...prev, [key]: val }))
                                }
                                value={draftAddr}
                              />
                            </label>
                            <button
                              className="psb-button psb-button--secondary psb-button--sm"
                              disabled={pagesReadOnly || navBusy || !changed}
                              onClick={() => handleQuickAddress(selectedPage.id, locale, draftAddr)}
                              type="button"
                            >
                              {text.pageSettings.addressSave}
                            </button>
                          </div>
                        );
                      })}
                      {quickStatus === null ? null : (
                        <p className="psb-editor-note" role="status">
                          {quickStatus}
                        </p>
                      )}
                    </div>
                  </div>
                </SurfaceCard>
              )}
            </div>

            <SurfaceCard flush>
              <WorkbenchTable columns={columns()} label={messages.nav.pages} rows={rows} />
            </SurfaceCard>
          </div>
        </>
      )}
      {duplicatedId === null ? null : (
        <p className="psb-editor-note" data-psb="page-duplicated" role="status">
          {text.duplicated}
        </p>
      )}
      {actionFailure === null ? null : (
        <InlineAlert
          title={
            actionFailure.kind === 'duplicate'
              ? text.duplicateFailed
              : actionFailure.kind === 'withdraw'
                ? text.withdrawFailed
                : actionFailure.kind === 'set-home'
                  ? text.setHomeFailed
                  : actionFailure.kind === 'navigation'
                    ? wb.navigationFailed
                    : actionFailure.kind === 'structure'
                      ? wb.structureFailed
                      : wb.addressFailed
          }
          tone="danger"
        >
          {actionFailure.incompatible !== undefined && actionFailure.incompatible.length > 0
            ? interpolate(text.setHomeBlockedBlocks, {
                details: incompatibleDetails(actionFailure),
              })
            : actionFailure.children === undefined
              ? errorKindLabels[actionFailure.errorKind]
              : interpolate(text.setHomeBlockedChildren, { titles: childTitles(actionFailure) })}
        </InlineAlert>
      )}
      {failure === null ? null : (
        <InlineAlert title={text.deleteFailed} tone="danger">
          {deleteFailureText(failure)}
        </InlineAlert>
      )}
      <ConfirmDialog
        cancelLabel={text.deleteCancel}
        confirmLabel={text.deleteConfirmYes}
        message={text.deleteConfirm}
        onCancel={cancelDelete}
        onConfirm={() => {
          if (deleteId !== null) confirmDelete(deleteId);
        }}
        open={armed !== undefined && armed !== null}
        pending={deleting}
        pendingLabel={text.deleting}
        title={text.deleteHeading}
        tone="danger"
      />
      <ConfirmDialog
        cancelLabel={text.setHomeCancel}
        confirmLabel={text.setHomeConfirmYes}
        message={
          armedSetHome === undefined || armedSetHome === null ? '' : setHomeMessage(armedSetHome)
        }
        onCancel={cancelSetHome}
        onConfirm={() => {
          if (setHomeId !== null) confirmSetHome(setHomeId);
        }}
        open={armedSetHome !== undefined && armedSetHome !== null}
        pending={settingHome}
        pendingLabel={text.setHomePending}
        title={text.setHomeHeading}
      />
      <PageCreateWizard
        schemaVersion={props.schemaVersion ?? 1}
        addresses={activeAddresses}
        client={props.client}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          props.onSaved?.();
          if (typeof window !== 'undefined') {
            window.location.hash = pageCreateTargetHash(id);
          }
        }}
        open={createOpen}
        pages={sortedPages}
        sourceLocale={props.sourceLocale}
      />
    </div>
  );
}
