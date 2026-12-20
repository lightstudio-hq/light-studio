/**
 * 动线白板（1:1 原型 `#ed-board-view` 重构版）：
 * - 通过 `<TopbarPortal>` 共享全屏 `editorMode={true}` 顶栏骨架：
 *   - `left`：`← 退出编辑`（跳 `#/project`）+ 画布身份与页面数提示；
 *   - `center`：原型 `.ed-mode-tabs` 分段切换（`编辑视图` ↔ `动线白板`）；
 *   - `rightSave`：仅在异步保存或抽屉有未保存改动时投影状态，平时保持克制；
 * - 画布工具（连线提示、孤岛排查、缩放 `- 100% +` 与适应视口、全站页脚、一键整齐排布、新建页面）
 *   全部收纳进 `.ed-board-view` 内部的 `.board-toolbar`；
 * - 真实异步读取 `client.getPageContent(pageId)` 与 `project.navigation[]` 构建出入边，
 *   全图 BFS 排查孤岛与脱离主循环环路，支持多链接圆点 `.anchor-dot` 拖放/点击连线、
 *   SVG 贝塞尔曲线与起点圆点、曲线中点 `×` 取消连线、6px 拖拽死区与本地坐标缓存、
 *   卡片真实操作（进入编辑 / 导航开关 / 复制 / 设为首页 / 删除）、只读 `.lock` 保护与错误回显。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactElement } from 'react';
import { ConfirmDialog, InlineAlert } from '@psb/ui-kit';

import {
  errorKindLabels,
  formatLocaleList,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import { pageEditorHash, routeToHash } from '../../app/router.js';
import type { StudioClient } from '../../data/client.js';
import type {
  LockSnapshotView,
  PageSummaryView,
  ProjectView,
  SiteView,
  WorkSummaryView,
} from '../../data/types.js';
import { PageCreateWizard } from '../page-create/PageCreateWizard.js';
import { TopbarPortal } from '../page-editor/TopbarPortal.js';
import { boardText, formatBoardMsg } from '../page-editor/board-messages.js';
import {
  buildToggledNavigation,
  clearBoardPositions,
  computeBoardCanvasBounds,
  computeBoardCurvePath,
  computeDefaultBoardPositions,
  computePageLinkGraph,
  extractBlockNamesFromCatalog,
  extractOutgoingLinksFromFrontmatter,
  linkPageFrontmatterTarget,
  partitionPages1Plus2,
  readBoardPositions,
  unlinkPageFrontmatterTarget,
  writeBoardPositions,
} from '../../routes/pages-page-model.js';
import type {
  BoardCardRect,
  BoardNodePosition,
  BoardSourceSlotSpec,
  PageOutgoingLink,
} from '../../routes/pages-page-model.js';
import { BoardCard } from './BoardCard.js';
import { NavOrderDrawer, SiteFooterDialog } from './BoardDialogs.js';

export { SiteFooterDialog } from './BoardDialogs.js';

export interface FlowWhiteboardProps {
  readonly schemaVersion?: number;
  readonly client: StudioClient;
  readonly pages: readonly PageSummaryView[];
  readonly navigation: ProjectView['navigation'];
  readonly works: readonly WorkSummaryView[];
  readonly addresses: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly sourceLocale: string;
  readonly locales?: readonly string[];
  readonly site?: SiteView;
  readonly lock?: LockSnapshotView | null;
  readonly readOnly?: boolean;
  readonly preloadedOutgoingByPageId?: Readonly<Record<string, readonly PageOutgoingLink[]>>;
  readonly currentView?: 'board' | 'tree';
  readonly onSwitchToTree?: () => void;
  readonly onSaved?: () => void;
}

interface ConnectingState {
  readonly fromPageId: string;
  readonly fromTitle: string;
  readonly slotKey: string;
  readonly sourceSlot?: BoardSourceSlotSpec;
  readonly dotOffsetX: number;
  readonly dotOffsetY: number;
  readonly dragPointer?: { readonly x: number; readonly y: number } | undefined;
}

interface CardDragPending {
  readonly pageId: string;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly origX: number;
  readonly origY: number;
  readonly moved: boolean;
}

interface FlowBoardLocaleCopy {
  readonly nonPageSlotProtected: string;
  readonly noAvailableLinkSlot: string;
  readonly addedToTopNav: string;
  readonly removedFromTopNav: string;
  readonly duplicatedPage: string;
  readonly incompatibleEntry: string;
  readonly semicolon: string;
  readonly setHomeDone: string;
  readonly deletedPage: string;
  readonly boardTidied: string;
  readonly exitEditorTitle: string;
  readonly exitEditor: string;
  readonly pageCount: string;
  readonly boardFallbackTitle: string;
  readonly viewModeAria: string;
  readonly editViewTab: string;
  readonly saving: string;
  readonly unsavedDraft: string;
  readonly whiteboardAria: string;
  readonly boardLinkHint: string;
  readonly orphanCheckTitle: string;
  readonly orphanSummary: string;
  readonly allPagesLinked: string;
  readonly canvasZoomAria: string;
  readonly zoomOutAria: string;
  readonly zoomOut: string;
  readonly zoomReset: string;
  readonly zoomInAria: string;
  readonly zoomIn: string;
  readonly fitViewTitle: string;
  readonly fitView: string;
  readonly dismissNotice: string;
  readonly menuOrderBtn: string;
}

const FLOW_BOARD_TEXT: Readonly<Record<Locale, FlowBoardLocaleCopy>> = {
  'zh-CN': {
    nonPageSlotProtected: '该按钮已指向其他内容，请先在页面编辑中新增按钮后再连线。',
    noAvailableLinkSlot: '该页面暂无可连线的按钮，请先双击进入页面添加按钮或开场板块。',
    addedToTopNav: '已将「{title}」放入顶部导航。',
    removedFromTopNav: '已将「{title}」移出顶部导航。',
    duplicatedPage: '已复制页面「{title}」。',
    incompatibleEntry: '「{title}」：{blocks}',
    semicolon: '；',
    setHomeDone: '已将「{title}」设为网站首页。',
    deletedPage: '已删除页面「{title}」。',
    boardTidied: '已整齐排布动线白板。',
    exitEditorTitle: '退出编辑并返回项目概览',
    exitEditor: '退出编辑',
    pageCount: '{count} 页',
    boardFallbackTitle: '全站动线',
    viewModeAria: '页面编排视图',
    editViewTab: '编辑视图',
    saving: '正在保存…',
    unsavedDraft: '有待保存修改',
    whiteboardAria: '全站动线白板',
    boardLinkHint: '拖拽圆点或先点圆点再点卡片即可连线',
    orphanCheckTitle: '点击定位当前没有访问入口的页面',
    orphanSummary: '{count} 页暂无入口',
    allPagesLinked: '各页均有访问入口',
    canvasZoomAria: '画布缩放',
    zoomOutAria: '缩小画布',
    zoomOut: '缩小',
    zoomReset: '重置为 100%',
    zoomInAria: '放大画布',
    zoomIn: '放大',
    fitViewTitle: '适应视口',
    fitView: '适应视口',
    dismissNotice: '关闭提示',
    menuOrderBtn: '菜单顺序与名称',
  },
  'zh-TW': {
    nonPageSlotProtected: '該按鈕已指向其他內容，請先在頁面編輯中新增按鈕後再連線。',
    noAvailableLinkSlot: '該頁面尚無可連線的按鈕，請先雙擊進入頁面新增按鈕或開場板塊。',
    addedToTopNav: '已將「{title}」放入頂部導覽。',
    removedFromTopNav: '已將「{title}」移出頂部導覽。',
    duplicatedPage: '已複製頁面「{title}」。',
    incompatibleEntry: '「{title}」：{blocks}',
    semicolon: '；',
    setHomeDone: '已將「{title}」設為網站首頁。',
    deletedPage: '已刪除頁面「{title}」。',
    boardTidied: '已整齊排布動線白板。',
    exitEditorTitle: '結束編輯並返回專案概覽',
    exitEditor: '結束編輯',
    pageCount: '{count} 頁',
    boardFallbackTitle: '全站動線',
    viewModeAria: '頁面編排檢視',
    editViewTab: '編輯檢視',
    saving: '正在儲存…',
    unsavedDraft: '有待儲存修改',
    whiteboardAria: '全站動線白板',
    boardLinkHint: '拖曳圓點或先點圓點再點卡片即可連線',
    orphanCheckTitle: '點擊定位目前沒有造訪入口的頁面',
    orphanSummary: '{count} 頁暫無入口',
    allPagesLinked: '各頁均有造訪入口',
    canvasZoomAria: '畫布縮放',
    zoomOutAria: '縮小畫布',
    zoomOut: '縮小',
    zoomReset: '重設為 100%',
    zoomInAria: '放大畫布',
    zoomIn: '放大',
    fitViewTitle: '適應視口',
    fitView: '適應視口',
    dismissNotice: '關閉提示',
    menuOrderBtn: '選單順序與名稱',
  },
  en: {
    nonPageSlotProtected:
      'This button already points elsewhere. Add a new button in the page editor first.',
    noAvailableLinkSlot:
      'No button available on this page yet. Double-click to open it and add a button or hero block.',
    addedToTopNav: 'Added "{title}" to top navigation.',
    removedFromTopNav: 'Removed "{title}" from top navigation.',
    duplicatedPage: 'Duplicated "{title}".',
    incompatibleEntry: '"{title}": {blocks}',
    semicolon: '; ',
    setHomeDone: 'Set "{title}" as home page.',
    deletedPage: 'Deleted "{title}".',
    boardTidied: 'Board cards tidied.',
    exitEditorTitle: 'Exit editor and return to overview',
    exitEditor: 'Exit editor',
    pageCount: '{count} pages',
    boardFallbackTitle: 'Flow Board',
    viewModeAria: 'Pages view mode',
    editViewTab: 'Edit view',
    saving: 'Saving…',
    unsavedDraft: 'Unsaved draft',
    whiteboardAria: 'Site flow whiteboard',
    boardLinkHint: 'Drag an anchor dot or click a dot then a card to link',
    orphanCheckTitle: 'Click to locate unreachable pages',
    orphanSummary: '{count} unreachable',
    allPagesLinked: 'All pages linked',
    canvasZoomAria: 'Canvas zoom',
    zoomOutAria: 'Zoom out',
    zoomOut: 'Zoom out',
    zoomReset: 'Reset to 100%',
    zoomInAria: 'Zoom in',
    zoomIn: 'Zoom in',
    fitViewTitle: 'Fit all cards into view',
    fitView: 'Fit view',
    dismissNotice: 'Dismiss notice',
    menuOrderBtn: 'Menu order',
  },
  ja: {
    nonPageSlotProtected:
      'このボタンは別のリンク先に設定済みです。ページエディターで新しいボタンを追加してください。',
    noAvailableLinkSlot:
      'このページにはリンク可能なボタンがまだありません。ページを開いて追加してください。',
    addedToTopNav: '「{title}」をトップナビに追加しました。',
    removedFromTopNav: '「{title}」をトップナビから外しました。',
    duplicatedPage: 'ページ「{title}」を複製しました。',
    incompatibleEntry: '「{title}」：{blocks}',
    semicolon: '；',
    setHomeDone: '「{title}」をホームページに設定しました。',
    deletedPage: 'ページ「{title}」を削除しました。',
    boardTidied: 'ボードの配置を整えました。',
    exitEditorTitle: '編集を終了してプロジェクト概要へ戻る',
    exitEditor: '編集を終了',
    pageCount: '{count} ページ',
    boardFallbackTitle: 'フローボード',
    viewModeAria: 'ページ構成ビュー',
    editViewTab: '編集ビュー',
    saving: '保存中…',
    unsavedDraft: '未保存の変更あり',
    whiteboardAria: 'サイト導線ホワイトボード',
    boardLinkHint: 'ドットをドラッグ、またはドットとカードを順にクリックしてリンク',
    orphanCheckTitle: 'クリックして未接続ページへ移動',
    orphanSummary: '未接続 {count} ページ',
    allPagesLinked: 'すべてのページに接続あり',
    canvasZoomAria: 'キャンバス倍率',
    zoomOutAria: 'キャンバスを縮小',
    zoomOut: '縮小',
    zoomReset: '100% にリセット',
    zoomInAria: 'キャンバスを拡大',
    zoomIn: '拡大',
    fitViewTitle: '全体を表示範囲に合わせる',
    fitView: '全体表示',
    dismissNotice: '通知を閉じる',
    menuOrderBtn: 'メニュー順序と名称',
  },
};

const DEFAULT_CARD_WIDTH = 248;
const DEFAULT_CARD_HEIGHT = 184;
const CARD_DRAG_DEADZONE_PX = 6;
const DOT_DRAG_THRESHOLD_PX = 8;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.6;
const ZOOM_STEP = 0.15;

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100));
}

function isEdgeBetweenBoardCards(
  fromPageId: string,
  link: PageOutgoingLink,
  boardCards: readonly PageSummaryView[],
): boolean {
  return (
    (link.targetType === 'page' || link.targetType === 'block-anchor') &&
    link.targetId !== undefined &&
    link.targetId !== fromPageId &&
    boardCards.some((card) => card.id === link.targetId)
  );
}

export function FlowWhiteboard(props: FlowWhiteboardProps): ReactElement {
  const lang = useUiLanguage();
  const bt = boardText(lang);
  const ft = pickText(FLOW_BOARD_TEXT, lang);
  const text = messages.pages;

  const [liveState, setLiveState] = useState<{
    readonly lock?: LockSnapshotView | null;
    readonly site?: SiteView;
    readonly navigation?: ProjectView['navigation'];
    readonly addresses?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    readonly works?: readonly WorkSummaryView[];
  }>({});

  const effectiveLock = liveState.lock !== undefined ? liveState.lock : (props.lock ?? null);
  const readOnly = props.readOnly === true || effectiveLock !== null;
  const effectiveNav = liveState.navigation ?? props.navigation;
  const effectiveAddresses = liveState.addresses ?? props.addresses;
  const effectiveWorks = liveState.works ?? props.works;
  const effectiveSite = liveState.site ?? props.site;
  const locales = effectiveSite?.locales ?? props.locales ?? [props.sourceLocale];
  const siteStorageKey = useMemo(
    () => (effectiveSite?.name ?? '') + ':' + (props.pages[0]?.id ?? 'default'),
    [effectiveSite?.name, props.pages],
  );

  const [frontmatterByPageId, setFrontmatterByPageId] = useState<
    Readonly<Record<string, Readonly<Record<string, unknown>>>>
  >({});
  const [blockNamesById, setBlockNamesById] = useState<Readonly<Record<string, string>>>({});
  const [cardSizes, setCardSizes] = useState<
    Readonly<Record<string, { readonly width: number; readonly height: number }>>
  >({});
  const [boardPositions, setBoardPositions] = useState<Readonly<
    Record<string, BoardNodePosition>
  > | null>(() => readBoardPositions(siteStorageKey));
  const [cardDrag, setCardDrag] = useState<CardDragPending | null>(null);
  const [connecting, setConnecting] = useState<ConnectingState | null>(null);
  const [dotPointerStart, setDotPointerStart] = useState<{
    readonly clientX: number;
    readonly clientY: number;
    readonly dragged: boolean;
  } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [focusedOrphanId, setFocusedOrphanId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogDirty, setDialogDirty] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    readonly tone: 'info' | 'danger';
    readonly message: string;
  } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [footerOpen, setFooterOpen] = useState(false);
  const [navDrawerOpen, setNavDrawerOpen] = useState(false);
  const [confirmHomeTarget, setConfirmHomeTarget] = useState<PageSummaryView | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<PageSummaryView | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const cardElMap = useRef<Map<string, HTMLElement>>(new Map());
  const boardPositionsRef = useRef<Readonly<Record<string, BoardNodePosition>> | null>(
    boardPositions,
  );
  useEffect(() => {
    boardPositionsRef.current = boardPositions;
  }, [boardPositions]);

  const refreshAllContent = useCallback(async () => {
    const blocksPromise =
      typeof props.client.blocks === 'function'
        ? props.client.blocks().catch(() => ({ ok: false as const }))
        : Promise.resolve({ ok: false as const });
    const [stateRes, blocksRes, ...contentResults] = await Promise.all([
      props.client.state(),
      blocksPromise,
      ...props.pages
        .filter((p) => p.kind !== 'detail-preset')
        .map(async (page) => ({
          id: page.id,
          res: await props.client.getPageContent(page.id),
        })),
    ]);
    if (stateRes.ok) {
      setLiveState({
        lock: stateRes.value.lock,
        site: stateRes.value.project.site,
        navigation: stateRes.value.project.navigation,
        addresses: stateRes.value.project.addresses,
        works: stateRes.value.works ?? [],
      });
    }
    if (blocksRes.ok) {
      setBlockNamesById(extractBlockNamesFromCatalog(blocksRes.value, props.sourceLocale));
    }
    const fmMap: Record<string, Readonly<Record<string, unknown>>> = {};
    for (const item of contentResults) {
      if (item.res.ok) {
        fmMap[item.id] = item.res.value.frontmatter;
      }
    }
    setFrontmatterByPageId(fmMap);
  }, [props.client, props.pages, props.sourceLocale]);

  useEffect(() => {
    let active = true;
    void props.client.state().then((stateRes) => {
      if (!active || !stateRes.ok) return;
      setLiveState({
        lock: stateRes.value.lock,
        site: stateRes.value.project.site,
        navigation: stateRes.value.project.navigation,
        addresses: stateRes.value.project.addresses,
        works: stateRes.value.works ?? [],
      });
    });

    if (typeof props.client.blocks === 'function') {
      void props.client
        .blocks()
        .catch(() => ({ ok: false as const }))
        .then((blocksRes) => {
          if (!active || !blocksRes.ok) return;
          setBlockNamesById(extractBlockNamesFromCatalog(blocksRes.value, props.sourceLocale));
        });
    }

    const boardPages = props.pages.filter((p) => p.kind !== 'detail-preset');
    void Promise.all(
      boardPages.map(async (page) => ({
        id: page.id,
        res: await props.client.getPageContent(page.id),
      })),
    ).then((items) => {
      if (!active) return;
      const fmMap: Record<string, Readonly<Record<string, unknown>>> = {};
      for (const item of items) {
        if (item.res.ok) {
          fmMap[item.id] = item.res.value.frontmatter;
        }
      }
      setFrontmatterByPageId(fmMap);
    });
    return () => {
      active = false;
    };
  }, [props.client, props.pages, props.sourceLocale]);

  const { navPages, innerPages } = useMemo(
    () => partitionPages1Plus2(props.pages, effectiveNav),
    [props.pages, effectiveNav],
  );
  const boardCards = useMemo(() => [...navPages, ...innerPages], [navPages, innerPages]);

  const outgoingByPageId = useMemo<Readonly<Record<string, readonly PageOutgoingLink[]>>>(() => {
    if (props.preloadedOutgoingByPageId !== undefined) {
      return props.preloadedOutgoingByPageId;
    }
    const map: Record<string, readonly PageOutgoingLink[]> = {};
    for (const page of boardCards) {
      const fm = frontmatterByPageId[page.id];
      map[page.id] =
        fm === undefined
          ? []
          : extractOutgoingLinksFromFrontmatter(
              fm,
              props.pages,
              effectiveWorks,
              props.sourceLocale,
              blockNamesById,
            );
    }
    return map;
  }, [
    props.preloadedOutgoingByPageId,
    boardCards,
    frontmatterByPageId,
    props.pages,
    effectiveWorks,
    props.sourceLocale,
    blockNamesById,
  ]);

  const linkGraph = useMemo(
    () => computePageLinkGraph(props.pages, effectiveNav, outgoingByPageId),
    [props.pages, effectiveNav, outgoingByPageId],
  );
  const orphanSet = useMemo(() => new Set(linkGraph.orphanPageIds), [linkGraph.orphanPageIds]);
  const navSet = useMemo(() => new Set(navPages.map((p) => p.id)), [navPages]);

  const defaultPositions = useMemo(
    () => computeDefaultBoardPositions(navPages, innerPages, cardSizes),
    [navPages, innerPages, cardSizes],
  );
  const hubPages = useMemo(() => {
    const home = boardCards.find((page) => page.kind === 'home');
    if (home === undefined || navPages.some((page) => page.id === home.id)) {
      return navPages;
    }
    return [home, ...navPages];
  }, [boardCards, navPages]);

  const resolvedPositions = useMemo<Readonly<Record<string, BoardNodePosition>>>(() => {
    const out: Record<string, BoardNodePosition> = {};
    for (const page of boardCards) {
      out[page.id] = boardPositions?.[page.id] ?? defaultPositions[page.id] ?? { x: 40, y: 120 };
    }
    return out;
  }, [boardCards, boardPositions, defaultPositions]);

  // ResizeObserver 监听白板卡片实际高度，确保连线始终锚定卡片真实边缘
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const measureAll = (): void => {
      const next: Record<string, { readonly width: number; readonly height: number }> = {};
      let changed = false;
      for (const [id, el] of cardElMap.current.entries()) {
        const w = el.offsetWidth || DEFAULT_CARD_WIDTH;
        const h = el.offsetHeight || DEFAULT_CARD_HEIGHT;
        next[id] = { width: w, height: h };
        if (cardSizes[id]?.width !== w || cardSizes[id]?.height !== h) {
          changed = true;
        }
      }
      if (changed) {
        setCardSizes(next);
      }
    };
    const observer = new ResizeObserver(() => {
      measureAll();
    });
    for (const el of cardElMap.current.values()) {
      observer.observe(el);
    }
    if (canvasRef.current !== null) {
      observer.observe(canvasRef.current);
    }
    measureAll();
    return () => {
      observer.disconnect();
    };
  }, [boardCards.length, outgoingByPageId, cardSizes]);

  const cardRects = useMemo<Readonly<Record<string, BoardCardRect>>>(() => {
    const out: Record<string, BoardCardRect> = {};
    for (const page of boardCards) {
      const pos = resolvedPositions[page.id] ?? { x: 40, y: 120 };
      const size = cardSizes[page.id];
      out[page.id] = {
        x: pos.x,
        y: pos.y,
        width: size?.width ?? DEFAULT_CARD_WIDTH,
        height: size?.height ?? DEFAULT_CARD_HEIGHT,
      };
    }
    return out;
  }, [boardCards, resolvedPositions, cardSizes]);

  const canvasBounds = useMemo(
    () => computeBoardCanvasBounds(resolvedPositions, cardSizes, 1180, 680),
    [resolvedPositions, cardSizes],
  );

  // 保存页面前端跳转变更
  const commitPageLayout = useCallback(
    async (
      fromPageId: string,
      nextLayout: Record<string, unknown>,
      successMsg: string,
    ): Promise<void> => {
      if (readOnly || busy) return;
      setBusy(true);
      setStatusNotice(null);
      const res = await props.client.savePage(fromPageId, { layout: nextLayout });
      setBusy(false);
      if (!res.ok) {
        setStatusNotice({
          tone: 'danger',
          message: bt.boardSaveFailAlert + ` (${errorKindLabels[res.errorKind] ?? res.errorKind})`,
        });
        return;
      }
      setStatusNotice({ tone: 'info', message: successMsg });
      await refreshAllContent();
      props.onSaved?.();
    },
    [readOnly, busy, props, bt.boardSaveFailAlert, refreshAllContent],
  );

  const completeConnectionTo = useCallback(
    async (targetPageId: string) => {
      if (!connecting || readOnly) {
        setConnecting(null);
        return;
      }
      if (connecting.fromPageId === targetPageId) {
        setStatusNotice({ tone: 'danger', message: bt.boardSameTargetAlert });
        setConnecting(null);
        return;
      }
      const fromPage = props.pages.find((p) => p.id === connecting.fromPageId);
      const targetPage = props.pages.find((p) => p.id === targetPageId);
      if (targetPage === undefined || targetPage.withdrawn) {
        setConnecting(null);
        return;
      }
      let fm = frontmatterByPageId[connecting.fromPageId];
      if (fm === undefined) {
        const res = await props.client.getPageContent(connecting.fromPageId);
        if (res.ok) {
          fm = res.value.frontmatter;
        }
      }
      if (fm === undefined) {
        setStatusNotice({ tone: 'danger', message: bt.boardSaveFailAlert });
        setConnecting(null);
        return;
      }
      const mutated = linkPageFrontmatterTarget(
        fm,
        connecting.fromPageId,
        targetPageId,
        targetPage.title,
        props.sourceLocale,
        connecting.sourceSlot,
      );
      setConnecting(null);
      if (!mutated.ok) {
        setStatusNotice({
          tone: 'danger',
          message:
            mutated.reason === 'non-page-occupied'
              ? ft.nonPageSlotProtected
              : ft.noAvailableLinkSlot,
        });
        return;
      }
      await commitPageLayout(
        connecting.fromPageId,
        mutated.layout,
        formatBoardMsg(bt.boardLinkCreatedNote, {
          from: fromPage?.title ?? '',
          to: targetPage.title,
        }),
      );
    },
    [
      connecting,
      readOnly,
      props.pages,
      props.client,
      props.sourceLocale,
      frontmatterByPageId,
      bt.boardSameTargetAlert,
      bt.boardSaveFailAlert,
      bt.boardLinkCreatedNote,
      ft.nonPageSlotProtected,
      ft.noAvailableLinkSlot,
      commitPageLayout,
    ],
  );

  const handleUnlinkEdge = useCallback(
    async (fromPageId: string, link: PageOutgoingLink) => {
      if (readOnly || busy) return;
      const fromPage = props.pages.find((p) => p.id === fromPageId);
      let fm = frontmatterByPageId[fromPageId];
      if (fm === undefined) {
        const res = await props.client.getPageContent(fromPageId);
        if (res.ok) {
          fm = res.value.frontmatter;
        }
      }
      if (fm === undefined) return;
      const mutated = unlinkPageFrontmatterTarget(fm, link);
      if (!mutated.ok) return;
      await commitPageLayout(
        fromPageId,
        mutated.layout,
        formatBoardMsg(bt.boardLinkRemovedNote, { from: fromPage?.title ?? '' }),
      );
    },
    [
      readOnly,
      busy,
      props.pages,
      props.client,
      frontmatterByPageId,
      bt.boardLinkRemovedNote,
      commitPageLayout,
    ],
  );

  const handlePutInNav = useCallback(
    async (page: PageSummaryView, putIn: boolean) => {
      if (readOnly || busy) return;
      setBusy(true);
      setStatusNotice(null);
      const nextNav = buildToggledNavigation(effectiveNav, page, putIn, props.sourceLocale);
      const res = await props.client.save({
        kind: 'project',
        id: 'project.json',
        patch: { navigation: nextNav },
      });
      setBusy(false);
      if (!res.ok) {
        setStatusNotice({
          tone: 'danger',
          message: `${bt.boardSaveFailAlert} (${errorKindLabels[res.errorKind] ?? res.errorKind})`,
        });
        return;
      }
      setStatusNotice({
        tone: 'info',
        message: interpolate(putIn ? ft.addedToTopNav : ft.removedFromTopNav, {
          title: page.title,
        }),
      });
      await refreshAllContent();
      props.onSaved?.();
    },
    [
      readOnly,
      busy,
      effectiveNav,
      props,
      bt.boardSaveFailAlert,
      ft.addedToTopNav,
      ft.removedFromTopNav,
      refreshAllContent,
    ],
  );

  const handleDuplicatePage = useCallback(
    async (page: PageSummaryView) => {
      if (readOnly || busy) return;
      setBusy(true);
      setStatusNotice(null);
      const res = await props.client.duplicatePage(page.id);
      setBusy(false);
      if (!res.ok) {
        setStatusNotice({
          tone: 'danger',
          message: `${text.duplicateFailed} (${errorKindLabels[res.errorKind] ?? res.errorKind})`,
        });
        return;
      }
      setStatusNotice({
        tone: 'info',
        message: interpolate(ft.duplicatedPage, { title: page.title }),
      });
      await refreshAllContent();
      props.onSaved?.();
    },
    [readOnly, busy, props, text.duplicateFailed, ft.duplicatedPage, refreshAllContent],
  );

  const handleConfirmSetHome = useCallback(async () => {
    const target = confirmHomeTarget;
    setConfirmHomeTarget(null);
    if (target === null || readOnly || busy) return;
    setBusy(true);
    setStatusNotice(null);
    const res = await props.client.setHomePage(target.id);
    setBusy(false);
    if (!res.ok) {
      const pageMap = new Map(props.pages.map((p) => [p.id, p.title] as const));
      let detail = `${text.setHomeFailed} (${errorKindLabels[res.errorKind] ?? res.errorKind})`;
      if (res.children !== undefined && res.children.length > 0) {
        detail = interpolate(text.setHomeBlockedChildren, {
          titles: formatLocaleList(
            res.children.map((id) => pageMap.get(id) ?? id),
            lang,
          ),
        });
      } else if (res.incompatible !== undefined && res.incompatible.length > 0) {
        detail = interpolate(text.setHomeBlockedBlocks, {
          details: res.incompatible
            .map((entry) =>
              interpolate(ft.incompatibleEntry, {
                title: pageMap.get(entry.pageId) ?? entry.pageId,
                blocks: formatLocaleList(entry.blocks, lang),
              }),
            )
            .join(ft.semicolon),
        });
      }
      setStatusNotice({ tone: 'danger', message: detail });
      return;
    }
    setStatusNotice({
      tone: 'info',
      message: interpolate(ft.setHomeDone, { title: target.title }),
    });
    await refreshAllContent();
    props.onSaved?.();
  }, [
    confirmHomeTarget,
    readOnly,
    busy,
    props,
    text,
    lang,
    ft.incompatibleEntry,
    ft.semicolon,
    ft.setHomeDone,
    refreshAllContent,
  ]);

  const handleConfirmDelete = useCallback(async () => {
    const target = confirmDeleteTarget;
    setConfirmDeleteTarget(null);
    if (target === null || readOnly || busy) return;
    setBusy(true);
    setStatusNotice(null);
    const res = await props.client.deletePage(target.id);
    setBusy(false);
    if (!res.ok) {
      const pageMap = new Map(props.pages.map((p) => [p.id, p.title] as const));
      let detail = `${text.deleteFailed} (${errorKindLabels[res.errorKind] ?? res.errorKind})`;
      if (res.precondition?.reason === 'home-protected') {
        detail = text.deleteBlockedHome;
      } else if (
        res.precondition?.reason === 'has-children' ||
        (res.children !== undefined && res.children.length > 0)
      ) {
        detail = interpolate(text.deleteBlockedChildren, {
          titles: formatLocaleList(
            (res.children ?? []).map((id) => pageMap.get(id) ?? id),
            lang,
          ),
        });
      }
      setStatusNotice({ tone: 'danger', message: detail });
      return;
    }
    setBoardPositions((prev) => {
      if (prev === null || prev[target.id] === undefined) return prev;
      const next = { ...prev };
      delete next[target.id];
      writeBoardPositions(siteStorageKey, next);
      return next;
    });
    setStatusNotice({
      tone: 'info',
      message: interpolate(ft.deletedPage, { title: target.title }),
    });
    await refreshAllContent();
    props.onSaved?.();
  }, [
    confirmDeleteTarget,
    readOnly,
    busy,
    props,
    text,
    siteStorageKey,
    lang,
    ft.deletedPage,
    refreshAllContent,
  ]);

  const handleTidyBoard = useCallback(() => {
    clearBoardPositions(siteStorageKey);
    const tidy = computeDefaultBoardPositions(navPages, innerPages, cardSizes);
    setBoardPositions(tidy);
    writeBoardPositions(siteStorageKey, tidy);
    setStatusNotice({
      tone: 'info',
      message: ft.boardTidied,
    });
  }, [siteStorageKey, navPages, innerPages, cardSizes, ft.boardTidied]);

  const handleFitViewport = useCallback(() => {
    const vp = viewportRef.current;
    if (vp === null || vp.clientWidth <= 0 || vp.clientHeight <= 0) {
      setZoom(1);
      return;
    }
    const availW = Math.max(240, vp.clientWidth - 32);
    const availH = Math.max(200, vp.clientHeight - 32);
    let maxX = 1150;
    let maxY = 120;
    for (const page of boardCards) {
      const rect = cardRects[page.id];
      if (rect === undefined) continue;
      maxX = Math.max(maxX, rect.x + rect.width + 48);
      maxY = Math.max(maxY, rect.y + rect.height + 48);
    }
    const rawFit = Math.min(availW / maxX, availH / maxY);
    const nextZoom = Math.max(MIN_ZOOM, Math.min(1.25, Math.floor(rawFit * 20) / 20));
    setZoom(nextZoom);
    if (typeof vp.scrollTo === 'function') {
      vp.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
    }
  }, [boardCards, cardRects]);

  const handleFocusNextOrphan = useCallback(() => {
    const orphans = linkGraph.orphanPageIds;
    if (orphans.length === 0) return;
    const currentIndex = focusedOrphanId === null ? -1 : orphans.indexOf(focusedOrphanId);
    const nextId = orphans[(currentIndex + 1) % orphans.length] ?? orphans[0];
    if (nextId === undefined) return;
    setFocusedOrphanId(nextId);
    const vp = viewportRef.current;
    const rect = cardRects[nextId];
    if (vp !== null && rect !== undefined && typeof vp.scrollTo === 'function') {
      const left = Math.max(0, Math.round((rect.x + rect.width / 2) * zoom - vp.clientWidth / 2));
      const top = Math.max(0, Math.round((rect.y + rect.height / 2) * zoom - vp.clientHeight / 2));
      vp.scrollTo({ left, top, behavior: 'smooth' });
    }
  }, [linkGraph.orphanPageIds, focusedOrphanId, cardRects, zoom]);

  // 全局指针移动 / 抬起：处理卡片拖动（6px 死区）与圆点连线拖放（含 elementFromPoint 兜底）
  useEffect(() => {
    if (cardDrag === null && dotPointerStart === null) {
      return;
    }

    const onPointerMove = (event: PointerEvent): void => {
      if (cardDrag !== null) {
        const rawDx = event.clientX - cardDrag.startClientX;
        const rawDy = event.clientY - cardDrag.startClientY;
        if (!cardDrag.moved && Math.hypot(rawDx, rawDy) < CARD_DRAG_DEADZONE_PX) {
          return;
        }
        if (!cardDrag.moved) {
          setCardDrag((cur) => (cur === null ? null : { ...cur, moved: true }));
        }
        const nextX = Math.max(16, Math.round(cardDrag.origX + rawDx / zoom));
        const nextY = Math.max(96, Math.round(cardDrag.origY + rawDy / zoom));
        setBoardPositions((prev) => ({
          ...(prev ?? defaultPositions),
          [cardDrag.pageId]: { x: nextX, y: nextY },
        }));
      } else if (dotPointerStart !== null && connecting !== null && canvasRef.current !== null) {
        const dist = Math.hypot(
          event.clientX - dotPointerStart.clientX,
          event.clientY - dotPointerStart.clientY,
        );
        if (!dotPointerStart.dragged && dist >= DOT_DRAG_THRESHOLD_PX) {
          setDotPointerStart((prev) => (prev === null ? null : { ...prev, dragged: true }));
        }
        if (dist >= DOT_DRAG_THRESHOLD_PX || dotPointerStart.dragged) {
          const rect = canvasRef.current.getBoundingClientRect();
          setConnecting((prev) =>
            prev === null
              ? null
              : {
                  ...prev,
                  dragPointer: {
                    x: (event.clientX - rect.left) / zoom,
                    y: (event.clientY - rect.top) / zoom,
                  },
                },
          );
        }
      }
    };

    const onPointerUp = (event: PointerEvent): void => {
      if (cardDrag !== null) {
        if (cardDrag.moved && boardPositionsRef.current !== null) {
          writeBoardPositions(siteStorageKey, boardPositionsRef.current);
        }
        setCardDrag(null);
      }
      if (dotPointerStart !== null) {
        const wasDragged = dotPointerStart.dragged;
        setDotPointerStart(null);
        if (wasDragged && connecting !== null) {
          // 优先 event.target，失败则用 document.elementFromPoint 兜底识别终点卡片
          const rawTarget = event.target as HTMLElement | null;
          let targetCardEl = rawTarget?.closest?.('[data-board-card-id]') as HTMLElement | null;
          if (targetCardEl === null && typeof document !== 'undefined') {
            const under = document.elementFromPoint(event.clientX, event.clientY);
            targetCardEl = under?.closest?.('[data-board-card-id]') as HTMLElement | null;
          }
          const targetId = targetCardEl?.getAttribute('data-board-card-id');
          if (targetId && targetId !== connecting.fromPageId) {
            void completeConnectionTo(targetId);
          } else {
            setConnecting((prev) => (prev === null ? null : { ...prev, dragPointer: undefined }));
          }
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [
    cardDrag,
    dotPointerStart,
    connecting,
    defaultPositions,
    siteStorageKey,
    zoom,
    completeConnectionTo,
  ]);

  useEffect(() => {
    if (connecting === null || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setConnecting(null);
        setDotPointerStart(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [connecting]);

  const startDotInteraction = (
    event: ReactPointerEvent<HTMLButtonElement>,
    page: PageSummaryView,
    slotKey: string,
    sourceSlot?: BoardSourceSlotSpec,
  ): void => {
    event.stopPropagation();
    event.preventDefault();
    if (readOnly || busy || page.withdrawn) return;
    // 再次点击同一个起点圆点则退出连线状态
    if (
      connecting !== null &&
      connecting.slotKey === slotKey &&
      connecting.dragPointer === undefined
    ) {
      setConnecting(null);
      setDotPointerStart(null);
      return;
    }
    const rect = canvasRef.current?.getBoundingClientRect();
    const dotRect = event.currentTarget.getBoundingClientRect();
    const dotOffsetX =
      rect === undefined ? 0 : (dotRect.left - rect.left + dotRect.width / 2) / zoom;
    const dotOffsetY =
      rect === undefined ? 0 : (dotRect.top - rect.top + dotRect.height / 2) / zoom;
    setConnecting({
      fromPageId: page.id,
      fromTitle: page.title,
      slotKey,
      ...(sourceSlot === undefined ? {} : { sourceSlot }),
      dotOffsetX,
      dotOffsetY,
    });
    setDotPointerStart({
      clientX: event.clientX,
      clientY: event.clientY,
      dragged: false,
    });
  };

  // 顶部 Portal 左区：← 退出编辑 + 画布身份/页面数提示（与页面编辑器统一顶栏）
  const pageCountLabel = interpolate(ft.pageCount, { count: boardCards.length });
  const portalLeft = (
    <div className="psb-board-top-left" data-psb="board-topbar-left">
      <a
        className="btn btn-sm btn-with-icon psb-board-exit-link"
        data-psb="board-exit-editor"
        href={routeToHash('project')}
        title={ft.exitEditorTitle}
      >
        <svg
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          viewBox="0 0 16 16"
        >
          <path d="M10 3 5 8l5 5" />
        </svg>
        <span>{ft.exitEditor}</span>
      </a>
      <span className="psb-board-top-identity" data-psb="board-topbar-identity">
        {effectiveSite?.name?.trim()
          ? `${effectiveSite.name.trim()} · ${pageCountLabel}`
          : `${ft.boardFallbackTitle} · ${pageCountLabel}`}
      </span>
    </div>
  );

  // 顶部 Portal 中区：原型 .ed-mode-tabs 分段切换（编辑视图 | 动线白板）
  const portalCenter = (
    <div
      aria-label={ft.viewModeAria}
      className="ed-mode-tabs"
      data-psb="board-mode-tabs"
      id="ed-mode-tabs"
      role="tablist"
    >
      <button
        aria-selected={props.currentView === 'tree'}
        className="ed-mode-btn"
        data-ed-workspace="tree"
        data-psb="board-switch-tree"
        onClick={() => {
          if (props.onSwitchToTree !== undefined) {
            props.onSwitchToTree();
          } else if (typeof window !== 'undefined') {
            window.location.hash = routeToHash('pages');
          }
        }}
        role="tab"
        type="button"
      >
        <svg
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          viewBox="0 0 16 16"
        >
          <rect height="11" rx="1.4" width="12" x="2" y="2.5" />
          <path d="M6 2.5v11M6 7h8" />
        </svg>
        <span>{ft.editViewTab}</span>
      </button>
      <button
        aria-selected={props.currentView !== 'tree'}
        className="ed-mode-btn"
        data-ed-workspace="board"
        data-psb="board-switch-board"
        role="tab"
        type="button"
      >
        <svg
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          viewBox="0 0 16 16"
        >
          <rect height="4" rx="1" width="4.4" x="1.8" y="3" />
          <rect height="4" rx="1" width="4.4" x="9.8" y="2.2" />
          <rect height="4" rx="1" width="4.4" x="9.8" y="9.8" />
          <path d="M6.2 5h1.5c.8 0 1.2-.8 2.1-.8M6.2 5h1.5c.8 0 1.2 6.8 2.1 6.8" />
        </svg>
        <span>{bt.topbarFlowBoard}</span>
      </button>
    </div>
  );

  // 顶部 Portal 右区保存状态：平时保持克制（null），仅在正在保存或抽屉存在未保存变动时呈现
  const portalRightSave =
    busy || dialogDirty ? (
      <span
        className="psb-board-topbar-save-state"
        data-psb="board-topbar-save-state"
        role="status"
      >
        {busy ? ft.saving : ft.unsavedDraft}
      </span>
    ) : null;

  // 预计算页面间出边曲线几何
  const renderedEdges = useMemo(() => {
    const items: Array<{
      readonly key: string;
      readonly fromPageId: string;
      readonly link: PageOutgoingLink;
      readonly geometry: ReturnType<typeof computeBoardCurvePath>;
    }> = [];
    for (const fromPage of boardCards) {
      const fromRect = cardRects[fromPage.id];
      if (fromRect === undefined) continue;
      const validLinks = (outgoingByPageId[fromPage.id] ?? []).filter((link) =>
        isEdgeBetweenBoardCards(fromPage.id, link, boardCards),
      );
      validLinks.forEach((link, idx) => {
        const toRect = link.targetId === undefined ? undefined : cardRects[link.targetId];
        if (toRect === undefined) return;
        items.push({
          key: `edge-${fromPage.id}-${link.targetId}-${idx}-${link.slotName ?? 'b'}`,
          fromPageId: fromPage.id,
          link,
          geometry: computeBoardCurvePath(fromRect, toRect, idx, validLinks.length),
        });
      });
    }
    return items;
  }, [boardCards, cardRects, outgoingByPageId]);

  const orphanCount = linkGraph.orphanPageIds.length;
  const navHubWidth = Math.max(760, canvasBounds.width - 60);

  return (
    <section
      aria-label={ft.whiteboardAria}
      className="ed-board-view"
      data-psb="flow-whiteboard"
      data-readonly={readOnly ? 'true' : undefined}
    >
      <TopbarPortal
        center={portalCenter}
        fallback={
          <div className="psb-board-fallback-bar">
            {portalLeft}
            <div className="psb-board-fallback-center">{portalCenter}</div>
            {portalRightSave}
          </div>
        }
        left={portalLeft}
        rightSave={portalRightSave}
      />

      {/* 原型 .board-toolbar：将全部画布工具、孤岛排查、缩放与建页操作收归白板内部 */}
      <div className="board-toolbar" data-psb="board-toolbar">
        <div className="board-toolbar-left">
          {connecting !== null ? (
            <span className="board-mode-badge is-linking" data-psb="board-mode-badge">
              {formatBoardMsg(bt.boardConnectingFrom, { title: connecting.fromTitle })}
            </span>
          ) : null}
          {connecting !== null ? (
            <button
              className="btn btn-sm"
              data-psb="board-cancel-link"
              onClick={() => {
                setConnecting(null);
                setDotPointerStart(null);
              }}
              type="button"
            >
              {bt.boardCancelConnect}
            </button>
          ) : null}
          {orphanCount > 0 ? (
            <button
              className="board-orphan-summary is-warn"
              data-psb="board-orphan-summary"
              onClick={handleFocusNextOrphan}
              title={ft.orphanCheckTitle}
              type="button"
            >
              <span aria-hidden="true" className="board-status-dot is-orphan" />
              <span>{interpolate(ft.orphanSummary, { count: orphanCount })}</span>
            </button>
          ) : null}
        </div>

        <div className="board-toolbar-right">
          <div aria-label={ft.canvasZoomAria} className="board-zoom-group" role="group">
            <button
              aria-label={ft.zoomOutAria}
              className="icon-btn icon-btn-sm"
              data-psb="board-zoom-out"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom((cur) => clampZoom(cur - ZOOM_STEP))}
              title={ft.zoomOut}
              type="button"
            >
              <svg
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                viewBox="0 0 16 16"
              >
                <path d="M3.5 8h9" />
              </svg>
            </button>
            <button
              className="board-zoom-readout"
              data-psb="board-zoom-reset"
              onClick={() => setZoom(1)}
              title={ft.zoomReset}
              type="button"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              aria-label={ft.zoomInAria}
              className="icon-btn icon-btn-sm"
              data-psb="board-zoom-in"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom((cur) => clampZoom(cur + ZOOM_STEP))}
              title={ft.zoomIn}
              type="button"
            >
              <svg
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                viewBox="0 0 16 16"
              >
                <path d="M8 3.5v9M3.5 8h9" />
              </svg>
            </button>
          </div>
          <button
            className="btn btn-sm btn-with-icon"
            data-psb="board-fit-view"
            onClick={handleFitViewport}
            title={ft.fitViewTitle}
            type="button"
          >
            <svg
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              viewBox="0 0 16 16"
            >
              <path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
            </svg>
            <span>{ft.fitView}</span>
          </button>

          <div aria-orientation="vertical" className="tb-sep" role="separator" />

          <button
            className="btn btn-sm btn-with-icon"
            data-psb="board-footer-open"
            disabled={readOnly}
            onClick={() => setFooterOpen(true)}
            type="button"
          >
            <svg
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              viewBox="0 0 16 16"
            >
              <rect height="11" rx="1.5" width="12" x="2" y="2.5" />
              <path d="M2 10h12" />
            </svg>
            <span>{bt.topbarSiteFooter}</span>
          </button>
          <button
            className="btn btn-sm btn-with-icon"
            data-psb="board-tidy"
            onClick={handleTidyBoard}
            type="button"
          >
            <svg
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              viewBox="0 0 16 16"
            >
              <rect height="4.5" rx="0.8" width="5" x="2" y="2.5" />
              <rect height="4.5" rx="0.8" width="5" x="9" y="2.5" />
              <rect height="4.5" rx="0.8" width="5" x="2" y="9" />
              <rect height="4.5" rx="0.8" width="5" x="9" y="9" />
            </svg>
            <span>{bt.topbarTidyBoard}</span>
          </button>
          <button
            className="btn btn-primary btn-sm btn-with-icon"
            data-psb="board-create-page"
            disabled={readOnly}
            onClick={() => setCreateOpen(true)}
            type="button"
          >
            <svg
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              viewBox="0 0 16 16"
            >
              <path d="M8 3v10M3 8h10" />
            </svg>
            <span>{bt.topbarCreatePage}</span>
          </button>
        </div>
      </div>

      {readOnly ? (
        <div className="readonly-banner board-readonly-banner" role="status">
          <div className="readonly-banner-info">
            <span className="readonly-banner-sub">{bt.readOnlyBannerDetail}</span>
          </div>
        </div>
      ) : null}

      {statusNotice !== null ? (
        <div className="board-alert-strip">
          <InlineAlert
            title={statusNotice.message}
            tone={statusNotice.tone === 'danger' ? 'danger' : 'info'}
          />
          <button
            aria-label={ft.dismissNotice}
            className="icon-btn icon-btn-sm board-alert-dismiss"
            onClick={() => setStatusNotice(null)}
            type="button"
          >
            ×
          </button>
        </div>
      ) : null}

      {boardCards.length === 0 ? (
        <div className="psb-board-empty">
          <p>{bt.boardEmptyPageHint}</p>
          <button
            className="btn btn-primary btn-sm"
            disabled={readOnly}
            onClick={() => setCreateOpen(true)}
            type="button"
          >
            {bt.topbarCreatePage}
          </button>
        </div>
      ) : (
        <div className="board-viewport" ref={viewportRef}>
          <div
            className="board-zoom-sizer"
            style={{
              width: `${Math.round(canvasBounds.width * zoom)}px`,
              height: `${Math.round(canvasBounds.height * zoom)}px`,
            }}
          >
            <div
              ref={canvasRef}
              className="board-canvas"
              data-psb="board-canvas"
              onClick={(event) => {
                if (connecting === null) return;
                const target = event.target as HTMLElement;
                if (!target.closest('[data-board-card-id], button, a')) {
                  setConnecting(null);
                  setDotPointerStart(null);
                }
              }}
              style={{
                width: `${canvasBounds.width}px`,
                height: `${canvasBounds.height}px`,
                ...(zoom === 1
                  ? {}
                  : {
                      transform: `scale(${zoom})`,
                      transformOrigin: 'top left',
                    }),
              }}
            >
              {/* SVG 连线层：顶部菜单虚线 + 页面出边贝塞尔曲线 + 起点圆点 + 实时拖线预览 */}
              <svg
                aria-hidden="true"
                className="board-svg psb-board-svg"
                height={canvasBounds.height}
                viewBox={`0 0 ${canvasBounds.width} ${canvasBounds.height}`}
                width={canvasBounds.width}
              >
                <defs>
                  <marker
                    id="psb-board-arrow"
                    markerHeight="7"
                    markerWidth="8"
                    orient="auto-start-reverse"
                    refX="6"
                    refY="3.5"
                  >
                    <path d="M0 0.5 L7 3.5 L0 6.5 z" fill="var(--psb-accent)" />
                  </marker>
                  <marker
                    id="psb-board-arrow-muted"
                    markerHeight="6"
                    markerWidth="7"
                    orient="auto-start-reverse"
                    refX="5"
                    refY="3"
                  >
                    <path d="M0 0.5 L6 3 L0 5.5 z" fill="var(--psb-text-subtle)" />
                  </marker>
                </defs>

                {hubPages.map((page) => {
                  const rect = cardRects[page.id];
                  if (rect === undefined) return null;
                  const x1 = Math.min(
                    Math.max(rect.x + rect.width * 0.5, 80),
                    canvasBounds.width - 80,
                  );
                  const y1 = 72;
                  const x2 = rect.x + rect.width * 0.5;
                  const y2 = rect.y;
                  const midY = y1 + (y2 - y1) * 0.5;
                  return (
                    <path
                      className="psb-board-hub-edge"
                      d={`M ${Math.round(x1)} ${y1} C ${Math.round(x1)} ${Math.round(midY)}, ${Math.round(x2)} ${Math.round(midY)}, ${Math.round(x2)} ${Math.round(y2)}`}
                      fill="none"
                      key={`hub-${page.id}`}
                      markerEnd="url(#psb-board-arrow-muted)"
                      stroke="var(--psb-line-strong)"
                      strokeDasharray="4 4"
                      strokeWidth="1.4"
                    />
                  );
                })}

                {renderedEdges.map((item) => (
                  <g key={item.key}>
                    <path
                      className={`psb-board-edge-path${item.geometry.isLeftward ? ' is-loopback' : ''}`}
                      d={item.geometry.path}
                      fill="none"
                      markerEnd="url(#psb-board-arrow)"
                      stroke="var(--psb-accent)"
                      strokeWidth="1.9"
                    />
                    <circle
                      className="psb-board-edge-origin"
                      cx={Math.round(item.geometry.x1)}
                      cy={Math.round(item.geometry.y1)}
                      fill="var(--psb-accent)"
                      r="3.5"
                    />
                  </g>
                ))}

                {connecting?.dragPointer !== undefined ? (
                  <g>
                    <circle
                      cx={Math.round(connecting.dotOffsetX)}
                      cy={Math.round(connecting.dotOffsetY)}
                      fill="var(--psb-accent)"
                      r="4"
                    />
                    <path
                      className="psb-board-edge-preview"
                      d={(() => {
                        const x1 = Math.round(connecting.dotOffsetX);
                        const y1 = Math.round(connecting.dotOffsetY);
                        const x2 = Math.round(connecting.dragPointer.x);
                        const y2 = Math.round(connecting.dragPointer.y);
                        const dx = Math.max(40, Math.round(Math.abs(x2 - x1) * 0.45));
                        return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                      })()}
                      fill="none"
                      stroke="var(--psb-accent)"
                      strokeDasharray="5 4"
                      strokeWidth="2"
                    />
                  </g>
                ) : null}
              </svg>

              {/* 节点层 (z-index: 3)：顶部导航 Hub + 页面卡片 */}
              <div className="board-nodes">
                <div
                  className="board-nav-hub"
                  data-psb="board-nav-hub"
                  style={{ width: `${navHubWidth}px` }}
                >
                  <strong className="board-nav-hub-title">{bt.boardNavHubTitle}</strong>
                  <div className="board-nav-pills">
                    {hubPages.map((page) => (
                      <a className="board-nav-chip" href={pageEditorHash(page.id)} key={page.id}>
                        {page.kind === 'home' ? (
                          <span aria-hidden="true" className="board-home-glyph">
                            ⌂
                          </span>
                        ) : null}
                        <span>{page.title}</span>
                      </a>
                    ))}
                  </div>
                  <button
                    className="btn btn-sm"
                    data-psb="board-nav-drawer-open"
                    onClick={() => setNavDrawerOpen(true)}
                    type="button"
                  >
                    {ft.menuOrderBtn}
                  </button>
                </div>

                {boardCards.map((page) => {
                  const rect = cardRects[page.id] ?? {
                    x: 40,
                    y: 120,
                    width: DEFAULT_CARD_WIDTH,
                    height: DEFAULT_CARD_HEIGHT,
                  };
                  const outgoing = outgoingByPageId[page.id] ?? [];
                  const pageEdges = outgoing.filter((link) =>
                    isEdgeBetweenBoardCards(page.id, link, boardCards),
                  );
                  const nonPageLinks = outgoing.filter(
                    (link) =>
                      link.targetType === 'work' ||
                      link.targetType === 'external' ||
                      (link.targetType === 'block-anchor' && link.targetId === page.id),
                  );
                  const incomingCount = (linkGraph.incomingByPageId[page.id] ?? []).length;

                  return (
                    <BoardCard
                      activeSlotKey={connecting?.fromPageId === page.id ? connecting.slotKey : null}
                      address={effectiveAddresses[props.sourceLocale]?.[page.id] ?? ''}
                      allPages={props.pages}
                      busy={busy}
                      inNav={navSet.has(page.id)}
                      incomingCount={incomingCount}
                      isConnectCandidate={
                        connecting !== null && connecting.fromPageId !== page.id && !page.withdrawn
                      }
                      isConnectSource={connecting?.fromPageId === page.id}
                      isHome={page.kind === 'home'}
                      isOrphan={orphanSet.has(page.id)}
                      isOrphanFocused={focusedOrphanId === page.id}
                      key={page.id}
                      nonPageLinks={nonPageLinks}
                      onCompleteConnect={(targetId) => void completeConnectionTo(targetId)}
                      onDuplicate={(targetPage) => void handleDuplicatePage(targetPage)}
                      onPutInNav={(targetPage, putIn) => void handlePutInNav(targetPage, putIn)}
                      onRequestDelete={(targetPage) => setConfirmDeleteTarget(targetPage)}
                      onRequestSetHome={(targetPage) => setConfirmHomeTarget(targetPage)}
                      onSelfLinkAttempt={() =>
                        setStatusNotice({ tone: 'danger', message: bt.boardSameTargetAlert })
                      }
                      onStartCardDrag={(event) => {
                        setCardDrag({
                          pageId: page.id,
                          startClientX: event.clientX,
                          startClientY: event.clientY,
                          origX: rect.x,
                          origY: rect.y,
                          moved: false,
                        });
                      }}
                      onStartDot={(event, slotKey, sourceSlot) =>
                        startDotInteraction(event, page, slotKey, sourceSlot)
                      }
                      outgoing={outgoing}
                      page={page}
                      pageEdges={pageEdges}
                      readOnly={readOnly}
                      rect={rect}
                      registerCardEl={(el) => {
                        if (el !== null) cardElMap.current.set(page.id, el);
                        else cardElMap.current.delete(page.id);
                      }}
                    />
                  );
                })}
              </div>

              {/* 曲线中点 `×` 取消连线浮层 (z-index: 5) */}
              {readOnly ? null : (
                <div className="psb-board-unlink-layer">
                  {renderedEdges.map((item) => (
                    <button
                      aria-label={bt.boardUnlinkLabel}
                      className="psb-board-edge-unlink"
                      data-psb="board-edge-unlink"
                      disabled={busy}
                      key={`unlink-${item.key}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleUnlinkEdge(item.fromPageId, item.link);
                      }}
                      style={{
                        left: `${Math.round(item.geometry.midX)}px`,
                        top: `${Math.round(item.geometry.midY)}px`,
                      }}
                      title={bt.boardUnlinkLabel}
                      type="button"
                    >
                      ×
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 新建页面向导 */}
      <PageCreateWizard
        addresses={effectiveAddresses}
        client={props.client}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          void refreshAllContent();
          props.onSaved?.();
          if (typeof window !== 'undefined') {
            window.location.hash = pageEditorHash(id);
          }
        }}
        open={createOpen}
        pages={props.pages}
        {...(props.schemaVersion === undefined ? {} : { schemaVersion: props.schemaVersion })}
        sourceLocale={props.sourceLocale}
      />

      {/* 全站页脚快速设置弹窗 */}
      {footerOpen ? (
        <SiteFooterDialog
          client={props.client}
          locales={locales}
          onClose={() => setFooterOpen(false)}
          onDirtyChange={setDialogDirty}
          onSaved={async () => {
            await refreshAllContent();
            props.onSaved?.();
          }}
          open={footerOpen}
          readOnly={readOnly}
          site={effectiveSite}
          sourceLocale={props.sourceLocale}
        />
      ) : null}

      {/* 顶部导航顺序与多语言标题抽屉 */}
      {navDrawerOpen ? (
        <NavOrderDrawer
          client={props.client}
          locales={locales}
          navigation={effectiveNav}
          onClose={() => setNavDrawerOpen(false)}
          onDirtyChange={setDialogDirty}
          onSaved={async () => {
            await refreshAllContent();
            props.onSaved?.();
          }}
          open={navDrawerOpen}
          pages={props.pages}
          readOnly={readOnly}
          sourceLocale={props.sourceLocale}
        />
      ) : null}

      {/* 设为首页确认弹窗 */}
      <ConfirmDialog
        cancelLabel={text.setHomeCancel}
        confirmLabel={bt.setHomeConfirmOk}
        message={
          confirmHomeTarget === null
            ? ''
            : formatBoardMsg(bt.setHomeConfirmBody, { title: confirmHomeTarget.title })
        }
        onCancel={() => setConfirmHomeTarget(null)}
        onConfirm={() => void handleConfirmSetHome()}
        open={confirmHomeTarget !== null}
        title={bt.setHomeConfirmTitle}
      />

      {/* 删除页面确认弹窗 */}
      <ConfirmDialog
        cancelLabel={text.deleteCancel}
        confirmLabel={bt.deletePageConfirmOk}
        message={
          confirmDeleteTarget === null
            ? ''
            : formatBoardMsg(bt.deletePageConfirmBody, { title: confirmDeleteTarget.title })
        }
        onCancel={() => setConfirmDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        open={confirmDeleteTarget !== null}
        title={bt.deletePageConfirmTitle}
        tone="danger"
      />
    </section>
  );
}
