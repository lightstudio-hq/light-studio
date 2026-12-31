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
import {
  ArrowLeftIcon,
  CloseIcon,
  ConfirmDialog,
  EditViewIcon,
  FitViewIcon,
  FlowBoardIcon,
  GridIcon,
  HomeIcon,
  InlineAlert,
  PanelBottomIcon,
  PlusIcon,
  Tooltip,
  ZoomInIcon,
  ZoomOutIcon,
  useFluidTabIndicator,
  useScrollEdgeFade,
} from '@psb/ui-kit';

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
  resolveBoardDropTargetCardId,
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
  readonly projectRoot?: string;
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
  readonly hideModeTabsInCenterPortal?: boolean;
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
    exitEditorTitle: '退出编辑并返回概览',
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
    exitEditorTitle: '結束編輯並返回概覽',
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
    exitEditorTitle: 'Exit editor and return to Overview',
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
    exitEditorTitle: '編集を終了して概要へ戻る',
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

const EMPTY_OUTGOING_LINKS: readonly PageOutgoingLink[] = [];

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100));
}

function safeZoomDivisor(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/**
 * 计算顶部导航 Hub 到各导航页卡片的非穿透路径：
 * - 无遮挡卡片（第一排）：由 Hub 底边垂直柔顺直达卡片顶边中点；
 * - 被上方卡片遮挡的二排/任意位置卡片：寻找距离目标最近的无遮挡纵向走廊（卡片间隙或画布左右外廊），
 *   经正交圆角折线沿行间空白走廊绕行，彻底杜绝虚线穿刺首页或其他卡片。
 */
function computeHubConnectorPath(
  targetId: string,
  targetRect: BoardCardRect,
  allRects: Readonly<Record<string, BoardCardRect>>,
  canvasWidth: number,
  hubIndex: number,
): string {
  const y1 = 72;
  const x2 = Math.round(targetRect.x + targetRect.width * 0.5);
  const y2 = Math.round(targetRect.y);
  const clampHubX = (x: number): number =>
    Math.round(Math.min(Math.max(x, 40), Math.max(80, canvasWidth - 40)));

  const otherRects = Object.entries(allRects)
    .filter(([id]) => id !== targetId)
    .map(([, rect]) => rect);

  const isVerticalBlocked = (x: number, topY: number, bottomY: number): boolean => {
    const minY = Math.min(topY, bottomY);
    const maxY = Math.max(topY, bottomY);
    return otherRects.some(
      (r) =>
        r.y < maxY - 4 && r.y + r.height > minY + 4 && x >= r.x - 14 && x <= r.x + r.width + 14,
    );
  };

  const isHorizontalBlocked = (y: number, leftX: number, rightX: number): boolean => {
    const minX = Math.min(leftX, rightX);
    const maxX = Math.max(leftX, rightX);
    return otherRects.some(
      (r) =>
        r.x < maxX + 8 && r.x + r.width > minX - 8 && y >= r.y - 10 && y <= r.y + r.height + 10,
    );
  };

  const isPointInsideOther = (px: number, py: number): boolean =>
    otherRects.some(
      (r) => px >= r.x - 4 && px <= r.x + r.width + 4 && py >= r.y - 4 && py <= r.y + r.height + 4,
    );

  // 1) 直达快路径：无遮挡第一排卡片由 Hub 底边垂直柔顺落至卡片顶边中点
  if (!isVerticalBlocked(x2, y1, y2) && !isPointInsideOther(x2, y2)) {
    const x1 = clampHubX(x2);
    if (Math.abs(x1 - x2) <= 2) {
      return `M ${x1} ${y1} L ${x2} ${y2}`;
    }
    const midY = Math.round(y1 + (y2 - y1) * 0.5);
    return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
  }

  // 2) 合并上方阻塞卡片的水平区间，精准提取卡间居中纵向走廊与画布左右外廊
  const sortedUpper = [...otherRects]
    .filter((r) => r.y < y2 + targetRect.height && r.y + r.height > y1 + 6)
    .sort((a, b) => a.x - b.x);
  const mergedXIntervals: Array<{ readonly left: number; right: number }> = [];
  for (const rect of sortedUpper) {
    const last = mergedXIntervals.at(-1);
    if (last === undefined || rect.x > last.right + 12) {
      mergedXIntervals.push({ left: rect.x, right: rect.x + rect.width });
    } else {
      last.right = Math.max(last.right, rect.x + rect.width);
    }
  }

  const laneShift = ((hubIndex % 3) - 1) * 6;
  const candidates: number[] = [12, Math.max(80, canvasWidth - 16)];
  for (let i = 0; i < mergedXIntervals.length; i += 1) {
    const cur = mergedXIntervals[i]!;
    const next = mergedXIntervals[i + 1];
    if (i === 0 && cur.left >= 20) {
      candidates.push(Math.max(10, Math.round(cur.left * 0.5)));
    }
    if (next !== undefined && next.left - cur.right >= 24) {
      candidates.push(Math.round((cur.right + next.left) * 0.5) + laneShift);
    }
    if (next === undefined) {
      candidates.push(Math.min(canvasWidth - 12, Math.round(cur.right + 22)));
    }
  }
  const uniqueCandidates = [...new Set(candidates.map((c) => Math.round(c)))];

  // 辅助：在目标顶边上方寻找既不穿卡又远离上下卡片边缘的水平走廊
  const findClearCorridorAbove = (laneX: number, destX: number, destY: number): number | null => {
    const minX = Math.min(laneX, destX);
    const maxX = Math.max(laneX, destX);
    const spanRects = otherRects.filter(
      (r) => r.x < maxX + 8 && r.x + r.width > minX - 8 && r.y < destY && r.y + r.height > y1 + 6,
    );
    // 若水平跨度内仍有卡片底部伸入或紧贴目标顶边（如手动拖拽过近/局部重叠），顶边上方无安全走廊
    if (spanRects.some((r) => r.y + r.height > destY - 8)) {
      return null;
    }
    const blockingBottom = spanRects.reduce((maxB, r) => Math.max(maxB, r.y + r.height), y1 + 24);
    if (destY - blockingBottom < 20) {
      return null;
    }
    const preferred =
      destY - blockingBottom >= 28
        ? Math.round((blockingBottom + destY) * 0.5) + ((hubIndex % 2) * 8 - 4)
        : Math.round((blockingBottom + destY) * 0.5);
    const corridorY = Math.min(destY - 12, Math.max(blockingBottom + 10, preferred));
    if (
      !isVerticalBlocked(laneX, y1, corridorY) &&
      !isHorizontalBlocked(corridorY, laneX, destX) &&
      !isVerticalBlocked(destX, corridorY, destY)
    ) {
      return corridorY;
    }
    return null;
  };

  // 3) 优先走顶边进入（先中点、次偏置顶边锚点），并优先直落 Hub 下方的居中卡间走廊
  const topAnchors = [
    x2,
    Math.round(targetRect.x + Math.min(36, targetRect.width * 0.25)),
    Math.round(targetRect.x + Math.max(targetRect.width - 36, targetRect.width * 0.75)),
  ].filter((ax) => !isPointInsideOther(ax, y2));

  let chosenTopRoute: {
    readonly laneX: number;
    readonly corridorY: number;
    readonly destX: number;
  } | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const destX of topAnchors) {
    for (const laneX of uniqueCandidates) {
      const corridorY = findClearCorridorAbove(laneX, destX, y2);
      if (corridorY === null) continue;
      const outerHubPenalty = Math.abs(clampHubX(laneX) - laneX) > 2 ? 120 : 0;
      const score = Math.abs(laneX - destX) + Math.abs(destX - x2) * 2 + outerHubPenalty;
      if (score < bestScore) {
        bestScore = score;
        chosenTopRoute = { laneX, corridorY, destX };
      }
    }
  }

  if (chosenTopRoute !== null) {
    const { laneX, corridorY, destX } = chosenTopRoute;
    const x1 = clampHubX(laneX);
    const r = 10;
    const dirToTarget = destX >= laneX ? 1 : -1;
    const horizDist = Math.abs(destX - laneX);
    const cornerR = Math.min(r, Math.floor(horizDist / 2), Math.floor((y2 - corridorY) / 2));

    if (Math.abs(x1 - laneX) <= 2) {
      if (cornerR < 3) {
        return `M ${laneX} ${y1} L ${laneX} ${corridorY} L ${destX} ${corridorY} L ${destX} ${y2}`;
      }
      return [
        `M ${laneX} ${y1}`,
        `L ${laneX} ${corridorY - cornerR}`,
        `Q ${laneX} ${corridorY}, ${laneX + dirToTarget * cornerR} ${corridorY}`,
        `L ${destX - dirToTarget * cornerR} ${corridorY}`,
        `Q ${destX} ${corridorY}, ${destX} ${corridorY + cornerR}`,
        `L ${destX} ${y2}`,
      ].join(' ');
    }

    // 若走廊在 Hub 左/右外侧（如 x=12），先从 Hub 下方短折至外侧走廊再向下绕行
    const topDropY = y1 + 14;
    const dirToLane = laneX >= x1 ? 1 : -1;
    const topR = Math.min(8, Math.floor(Math.abs(laneX - x1) / 2));
    return [
      `M ${x1} ${y1}`,
      `L ${x1} ${topDropY - topR}`,
      `Q ${x1} ${topDropY}, ${x1 + dirToLane * topR} ${topDropY}`,
      `L ${laneX - dirToLane * topR} ${topDropY}`,
      `Q ${laneX} ${topDropY}, ${laneX} ${topDropY + topR}`,
      `L ${laneX} ${corridorY - cornerR}`,
      `Q ${laneX} ${corridorY}, ${laneX + dirToTarget * cornerR} ${corridorY}`,
      `L ${destX - dirToTarget * cornerR} ${corridorY}`,
      `Q ${destX} ${corridorY}, ${destX} ${corridorY + cornerR}`,
      `L ${destX} ${y2}`,
    ].join(' ');
  }

  // 4) 兜底（手动拖拽贴近/重叠导致顶边被遮挡）：绕至未遮挡侧边进入，绝不把箭头落在他卡内部
  const overlappingCards = otherRects.filter(
    (r) =>
      r.x < targetRect.x + targetRect.width &&
      r.x + r.width > targetRect.x &&
      r.y < targetRect.y + targetRect.height &&
      r.y + r.height > targetRect.y - 8,
  );
  const lowestBlockerBottom = overlappingCards.reduce(
    (maxB, r) => Math.max(maxB, r.y + r.height),
    targetRect.y,
  );
  const candidateSideYs = [
    Math.round(
      Math.min(
        targetRect.y + targetRect.height - 20,
        Math.max(targetRect.y + 24, lowestBlockerBottom + 18),
      ),
    ),
    Math.round(targetRect.y + targetRect.height - 20),
    Math.round(targetRect.y + 24),
  ];

  const sideEntries: Array<{
    readonly destX: number;
    readonly destY: number;
    readonly side: 'left' | 'right';
  }> = [];
  for (const sy of candidateSideYs) {
    const leftEdgeX = Math.round(targetRect.x);
    const rightEdgeX = Math.round(targetRect.x + targetRect.width);
    if (!isPointInsideOther(leftEdgeX, sy)) {
      sideEntries.push({ destX: leftEdgeX, destY: sy, side: 'left' });
    }
    if (!isPointInsideOther(rightEdgeX, sy)) {
      sideEntries.push({ destX: rightEdgeX, destY: sy, side: 'right' });
    }
  }

  let bestSideRoute: {
    readonly laneX: number;
    readonly destX: number;
    readonly destY: number;
  } | null = null;
  let bestSideScore = Number.POSITIVE_INFINITY;
  for (const entry of sideEntries) {
    for (const laneX of uniqueCandidates) {
      if (entry.side === 'left' && laneX > entry.destX - 14) continue;
      if (entry.side === 'right' && laneX < entry.destX + 14) continue;
      if (isVerticalBlocked(laneX, y1, entry.destY)) continue;
      if (isHorizontalBlocked(entry.destY, laneX, entry.destX)) continue;
      const outerHubPenalty = Math.abs(clampHubX(laneX) - laneX) > 2 ? 120 : 0;
      const score = Math.abs(laneX - entry.destX) + outerHubPenalty;
      if (score < bestSideScore) {
        bestSideScore = score;
        bestSideRoute = { laneX, destX: entry.destX, destY: entry.destY };
      }
    }
  }

  if (bestSideRoute !== null) {
    const { laneX, destX, destY } = bestSideRoute;
    const x1 = clampHubX(laneX);
    const dirToTarget = destX >= laneX ? 1 : -1;
    const cornerR = Math.min(
      10,
      Math.floor(Math.abs(destX - laneX) / 2),
      Math.floor(Math.max(0, destY - y1) / 2),
    );
    if (Math.abs(x1 - laneX) <= 2) {
      if (cornerR < 3) {
        return `M ${laneX} ${y1} L ${laneX} ${destY} L ${destX} ${destY}`;
      }
      return [
        `M ${laneX} ${y1}`,
        `L ${laneX} ${destY - cornerR}`,
        `Q ${laneX} ${destY}, ${laneX + dirToTarget * cornerR} ${destY}`,
        `L ${destX} ${destY}`,
      ].join(' ');
    }
    const topDropY = y1 + 14;
    const dirToLane = laneX >= x1 ? 1 : -1;
    const topR = Math.min(8, Math.floor(Math.abs(laneX - x1) / 2));
    return [
      `M ${x1} ${y1}`,
      `L ${x1} ${topDropY - topR}`,
      `Q ${x1} ${topDropY}, ${x1 + dirToLane * topR} ${topDropY}`,
      `L ${laneX - dirToLane * topR} ${topDropY}`,
      `Q ${laneX} ${topDropY}, ${laneX} ${topDropY + topR}`,
      `L ${laneX} ${destY - cornerR}`,
      `Q ${laneX} ${destY}, ${laneX + dirToTarget * cornerR} ${destY}`,
      `L ${destX} ${destY}`,
    ].join(' ');
  }

  // 5) 极端全重叠保底：沿画布外廊绕至卡片下方安全点接入
  const outerLane = 12;
  const x1 = clampHubX(outerLane);
  const topDropY = y1 + 14;
  const fallbackY = Math.max(y2 + 20, lowestBlockerBottom + 20);
  return `M ${x1} ${y1} L ${x1} ${topDropY} L ${outerLane} ${topDropY} L ${outerLane} ${fallbackY} L ${Math.round(targetRect.x)} ${fallbackY}`;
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
  const siteStorageKey = useMemo(() => {
    if (props.projectRoot !== undefined && props.projectRoot !== '') {
      return `root:${props.projectRoot}`;
    }
    const homeId = props.pages.find((p) => p.kind === 'home')?.id;
    if (homeId !== undefined && homeId !== '') {
      return `home:${homeId}`;
    }
    const firstSortedId = [...props.pages].map((p) => p.id).sort()[0];
    return `page:${firstSortedId ?? 'default'}`;
  }, [props.projectRoot, props.pages]);

  const [frontmatterByPageId, setFrontmatterByPageId] = useState<
    Readonly<Record<string, Readonly<Record<string, unknown>>>>
  >({});
  const [blockNamesById, setBlockNamesById] = useState<Readonly<Record<string, string>>>({});
  const [cardSizes, setCardSizes] = useState<
    Readonly<Record<string, { readonly width: number; readonly height: number }>>
  >({});
  const [boardPositionsState, setBoardPositionsState] = useState<{
    readonly key: string;
    readonly value: Readonly<Record<string, BoardNodePosition>> | null;
  }>(() => ({ key: siteStorageKey, value: readBoardPositions(siteStorageKey) }));
  const boardPositions =
    boardPositionsState.key === siteStorageKey
      ? boardPositionsState.value
      : readBoardPositions(siteStorageKey);
  const setBoardPositions = useCallback(
    (
      next:
        | Readonly<Record<string, BoardNodePosition>>
        | null
        | ((
            prev: Readonly<Record<string, BoardNodePosition>> | null,
          ) => Readonly<Record<string, BoardNodePosition>> | null),
    ) => {
      setBoardPositionsState((curr) => {
        const prev = curr.key === siteStorageKey ? curr.value : readBoardPositions(siteStorageKey);
        const resolved = typeof next === 'function' ? next(prev) : next;
        return { key: siteStorageKey, value: resolved };
      });
    },
    [siteStorageKey],
  );
  const [activePointerMode, setActivePointerMode] = useState<'none' | 'card' | 'dot'>('none');
  const [connecting, setConnecting] = useState<ConnectingState | null>(null);
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);
  const [selectedEdgeKey, setSelectedEdgeKey] = useState<string | null>(null);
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
  const cardDragRef = useRef<CardDragPending | null>(null);
  const dotPointerStartRef = useRef<{
    readonly clientX: number;
    readonly clientY: number;
    dragged: boolean;
  } | null>(null);
  const connectingRef = useRef<ConnectingState | null>(connecting);
  const capturedElRef = useRef<HTMLElement | null>(null);
  const capturedPointerIdRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingCardPosRef = useRef<{
    readonly pageId: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const pendingWirePosRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const zoomRef = useRef<number>(zoom);
  const busyRef = useRef<boolean>(busy);
  const aliveRef = useRef<boolean>(true);
  const refreshSeqRef = useRef<number>(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    boardPositionsRef.current = boardPositions;
  }, [boardPositions]);
  useEffect(() => {
    connectingRef.current = connecting;
  }, [connecting]);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  const refreshAllContent = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const blocksPromise =
      typeof props.client.blocks === 'function'
        ? props.client.blocks().catch(() => ({ ok: false as const }))
        : Promise.resolve({ ok: false as const });
    const [stateRes, blocksRes, ...contentResults] = await Promise.all([
      props.client.state().catch(() => ({ ok: false as const })),
      blocksPromise,
      ...props.pages
        .filter((p) => p.kind !== 'detail-preset')
        .map(async (page) => ({
          id: page.id,
          res: await props.client.getPageContent(page.id).catch(() => ({ ok: false as const })),
        })),
    ]);
    if (!aliveRef.current || refreshSeqRef.current !== seq) return;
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
    void props.client
      .state()
      .catch(() => ({ ok: false as const }))
      .then((stateRes) => {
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
        res: await props.client.getPageContent(page.id).catch(() => ({ ok: false as const })),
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

  // ResizeObserver 监听白板卡片实际高度，确保连线与自动排布始终锚定卡片真实边缘
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const measureAll = (): void => {
      setCardSizes((prev) => {
        const next: Record<string, { readonly width: number; readonly height: number }> = {};
        let changed = Object.keys(prev).length !== cardElMap.current.size;
        for (const [id, el] of cardElMap.current.entries()) {
          const w = el.offsetWidth || DEFAULT_CARD_WIDTH;
          const h = el.offsetHeight || DEFAULT_CARD_HEIGHT;
          next[id] = { width: w, height: h };
          if (prev[id]?.width !== w || prev[id]?.height !== h) {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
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
  }, [boardCards.length, outgoingByPageId]);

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

  const cardLinksByPageId = useMemo(() => {
    const out: Record<
      string,
      {
        readonly outgoing: readonly PageOutgoingLink[];
        readonly pageEdges: readonly PageOutgoingLink[];
        readonly nonPageLinks: readonly PageOutgoingLink[];
      }
    > = {};
    for (const page of boardCards) {
      const outgoing = outgoingByPageId[page.id] ?? EMPTY_OUTGOING_LINKS;
      const pageEdges = outgoing.filter((link) =>
        isEdgeBetweenBoardCards(page.id, link, boardCards),
      );
      const nonPageLinks = outgoing.filter(
        (link) =>
          link.targetType === 'work' ||
          link.targetType === 'external' ||
          (link.targetType === 'block-anchor' && link.targetId === page.id),
      );
      out[page.id] = { outgoing, pageEdges, nonPageLinks };
    }
    return out;
  }, [boardCards, outgoingByPageId]);

  const activeConnecting = useMemo(() => {
    if (connecting === null || readOnly) return null;
    const sourceExists = boardCards.some(
      (page) => page.id === connecting.fromPageId && !page.withdrawn,
    );
    return sourceExists ? connecting : null;
  }, [connecting, readOnly, boardCards]);
  if (connecting !== null && activeConnecting === null) {
    setConnecting(null);
  }

  // 保存页面前端跳转变更
  const commitPageLayout = useCallback(
    async (
      fromPageId: string,
      nextLayout: Record<string, unknown>,
      successMsg: string,
    ): Promise<void> => {
      if (readOnly || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setStatusNotice(null);
      try {
        const res = await props.client.savePage(fromPageId, { layout: nextLayout });
        if (!aliveRef.current) return;
        if (!res.ok) {
          setStatusNotice({
            tone: 'danger',
            message:
              bt.boardSaveFailAlert + ` (${errorKindLabels[res.errorKind] ?? res.errorKind})`,
          });
          return;
        }
        setStatusNotice({ tone: 'info', message: successMsg });
        await refreshAllContent();
        if (aliveRef.current) {
          props.onSaved?.();
        }
      } catch {
        if (aliveRef.current) {
          setStatusNotice({ tone: 'danger', message: bt.boardSaveFailAlert });
        }
      } finally {
        busyRef.current = false;
        if (aliveRef.current) {
          setBusy(false);
        }
      }
    },
    [readOnly, props, bt.boardSaveFailAlert, refreshAllContent],
  );

  const completeConnectionTo = useCallback(
    async (targetPageId: string) => {
      const current = connectingRef.current;
      if (!current || readOnly || busyRef.current) {
        connectingRef.current = null;
        setConnecting(null);
        return;
      }
      if (current.fromPageId === targetPageId) {
        setStatusNotice({ tone: 'danger', message: bt.boardSameTargetAlert });
        connectingRef.current = null;
        setConnecting(null);
        return;
      }
      const fromPage = props.pages.find((p) => p.id === current.fromPageId);
      const targetPage = props.pages.find((p) => p.id === targetPageId);
      connectingRef.current = null;
      setConnecting(null);
      if (
        fromPage === undefined ||
        fromPage.withdrawn ||
        targetPage === undefined ||
        targetPage.withdrawn
      ) {
        return;
      }
      let fm = frontmatterByPageId[current.fromPageId];
      if (fm === undefined) {
        try {
          const res = await props.client.getPageContent(current.fromPageId);
          if (res.ok) {
            fm = res.value.frontmatter;
          }
        } catch {
          fm = undefined;
        }
      }
      if (!aliveRef.current) return;
      if (fm === undefined) {
        setStatusNotice({ tone: 'danger', message: bt.boardSaveFailAlert });
        return;
      }
      const mutated = linkPageFrontmatterTarget(
        fm,
        current.fromPageId,
        targetPageId,
        targetPage.title,
        props.sourceLocale,
        current.sourceSlot,
      );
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
        current.fromPageId,
        mutated.layout,
        formatBoardMsg(bt.boardLinkCreatedNote, {
          from: fromPage.title,
          to: targetPage.title,
        }),
      );
    },
    [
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
      if (readOnly || busyRef.current) return;
      const fromPage = props.pages.find((p) => p.id === fromPageId);
      let fm = frontmatterByPageId[fromPageId];
      if (fm === undefined) {
        try {
          const res = await props.client.getPageContent(fromPageId);
          if (res.ok) {
            fm = res.value.frontmatter;
          }
        } catch {
          fm = undefined;
        }
      }
      if (!aliveRef.current || fm === undefined) return;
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
      props.pages,
      props.client,
      frontmatterByPageId,
      bt.boardLinkRemovedNote,
      commitPageLayout,
    ],
  );

  const handlePutInNav = useCallback(
    async (page: PageSummaryView, putIn: boolean) => {
      if (readOnly || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setStatusNotice(null);
      try {
        const nextNav = buildToggledNavigation(effectiveNav, page, putIn, props.sourceLocale);
        const res = await props.client.save({
          kind: 'project',
          id: 'project.json',
          patch: { navigation: nextNav },
        });
        if (!aliveRef.current) return;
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
        if (aliveRef.current) {
          props.onSaved?.();
        }
      } catch {
        if (aliveRef.current) {
          setStatusNotice({ tone: 'danger', message: bt.boardSaveFailAlert });
        }
      } finally {
        busyRef.current = false;
        if (aliveRef.current) {
          setBusy(false);
        }
      }
    },
    [
      readOnly,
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
      if (readOnly || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setStatusNotice(null);
      try {
        const res = await props.client.duplicatePage(page.id);
        if (!aliveRef.current) return;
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
        if (aliveRef.current) {
          props.onSaved?.();
        }
      } catch {
        if (aliveRef.current) {
          setStatusNotice({ tone: 'danger', message: text.duplicateFailed });
        }
      } finally {
        busyRef.current = false;
        if (aliveRef.current) {
          setBusy(false);
        }
      }
    },
    [readOnly, props, text.duplicateFailed, ft.duplicatedPage, refreshAllContent],
  );

  const handleConfirmSetHome = useCallback(async () => {
    const target = confirmHomeTarget;
    if (target === null || readOnly || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setStatusNotice(null);
    try {
      const res = await props.client.setHomePage(target.id);
      if (!aliveRef.current) return;
      setConfirmHomeTarget(null);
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
      if (aliveRef.current) {
        props.onSaved?.();
      }
    } catch {
      if (aliveRef.current) {
        setConfirmHomeTarget(null);
        setStatusNotice({ tone: 'danger', message: text.setHomeFailed });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  }, [
    confirmHomeTarget,
    readOnly,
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
    if (target === null || readOnly || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setStatusNotice(null);
    try {
      const res = await props.client.deletePage(target.id);
      if (!aliveRef.current) return;
      setConfirmDeleteTarget(null);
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
      if (connectingRef.current?.fromPageId === target.id) {
        connectingRef.current = null;
        setConnecting(null);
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
      if (aliveRef.current) {
        props.onSaved?.();
      }
    } catch {
      if (aliveRef.current) {
        setConfirmDeleteTarget(null);
        setStatusNotice({ tone: 'danger', message: text.deleteFailed });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  }, [
    confirmDeleteTarget,
    readOnly,
    props,
    text,
    siteStorageKey,
    lang,
    ft.deletedPage,
    refreshAllContent,
    setBoardPositions,
  ]);

  const handleTidyBoard = useCallback(() => {
    clearBoardPositions(siteStorageKey);
    setBoardPositions(null);
    setStatusNotice({
      tone: 'info',
      message: ft.boardTidied,
    });
  }, [siteStorageKey, ft.boardTidied, setBoardPositions]);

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

  const defaultPositionsRef = useRef<Readonly<Record<string, BoardNodePosition>>>(defaultPositions);
  const completeConnectionToRef =
    useRef<(targetPageId: string) => Promise<void>>(completeConnectionTo);
  useEffect(() => {
    defaultPositionsRef.current = defaultPositions;
  }, [defaultPositions]);
  useEffect(() => {
    completeConnectionToRef.current = completeConnectionTo;
  }, [completeConnectionTo]);

  const releasePointerCaptureSafely = useCallback(() => {
    const el = capturedElRef.current;
    const pid = capturedPointerIdRef.current;
    if (el !== null && pid !== null && typeof el.releasePointerCapture === 'function') {
      try {
        if (typeof el.hasPointerCapture !== 'function' || el.hasPointerCapture(pid)) {
          el.releasePointerCapture(pid);
        }
      } catch {
        // Ignore if capture has already been released by the browser.
      }
    }
    capturedElRef.current = null;
    capturedPointerIdRef.current = null;
  }, []);

  const cancelActivePointer = useCallback(() => {
    if (dragRafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    if (cardDragRef.current?.moved === true && boardPositionsRef.current !== null) {
      writeBoardPositions(siteStorageKey, boardPositionsRef.current);
    }
    const hadActiveDot = dotPointerStartRef.current !== null;
    pendingCardPosRef.current = null;
    pendingWirePosRef.current = null;
    cardDragRef.current = null;
    dotPointerStartRef.current = null;
    if (hadActiveDot || connectingRef.current?.dragPointer !== undefined) {
      connectingRef.current = null;
      setConnecting(null);
    }
    releasePointerCaptureSafely();
    setActivePointerMode('none');
  }, [releasePointerCaptureSafely, siteStorageKey]);

  // 全局指针移动 / 抬起（A-05）：ref + 60fps rAF 节流 + pointer capture + blur/lostpointercapture/cancel 完整清理
  useEffect(() => {
    if (activePointerMode === 'none') {
      return;
    }

    const flushDragFrame = (): void => {
      dragRafRef.current = null;
      const pendingPos = pendingCardPosRef.current;
      if (pendingPos !== null) {
        pendingCardPosRef.current = null;
        setBoardPositions((prev) => {
          const next = {
            ...(prev ?? defaultPositionsRef.current),
            [pendingPos.pageId]: { x: pendingPos.x, y: pendingPos.y },
          };
          boardPositionsRef.current = next;
          return next;
        });
      }
      const pendingWire = pendingWirePosRef.current;
      if (pendingWire !== null) {
        pendingWirePosRef.current = null;
        setConnecting((prev) => (prev === null ? null : { ...prev, dragPointer: pendingWire }));
      }
    };

    const scheduleFrame = (): void => {
      if (dragRafRef.current !== null || typeof window === 'undefined') return;
      dragRafRef.current = window.requestAnimationFrame(flushDragFrame);
    };

    const onPointerMove = (event: PointerEvent): void => {
      // 鼠标在窗口或 iframe 外释放后再次移入时 buttons===0，立即终止悬空拖拽
      if (event.buttons === 0 && event.pointerType !== 'touch') {
        cancelActivePointer();
        return;
      }
      const drag = cardDragRef.current;
      if (drag !== null) {
        const rawDx = event.clientX - drag.startClientX;
        const rawDy = event.clientY - drag.startClientY;
        if (!drag.moved && Math.hypot(rawDx, rawDy) < CARD_DRAG_DEADZONE_PX) {
          return;
        }
        if (!drag.moved) {
          cardDragRef.current = { ...drag, moved: true };
        }
        const curZoom = safeZoomDivisor(zoomRef.current);
        const nextX = Math.max(16, Math.round(drag.origX + rawDx / curZoom));
        const nextY = Math.max(96, Math.round(drag.origY + rawDy / curZoom));
        pendingCardPosRef.current = { pageId: drag.pageId, x: nextX, y: nextY };
        scheduleFrame();
        return;
      }

      const dotStart = dotPointerStartRef.current;
      const curConnecting = connectingRef.current;
      if (dotStart !== null && curConnecting !== null && canvasRef.current !== null) {
        const dist = Math.hypot(event.clientX - dotStart.clientX, event.clientY - dotStart.clientY);
        if (!dotStart.dragged && dist >= DOT_DRAG_THRESHOLD_PX) {
          dotStart.dragged = true;
        }
        if (dotStart.dragged) {
          const rect = canvasRef.current.getBoundingClientRect();
          const curZoom = safeZoomDivisor(zoomRef.current);
          pendingWirePosRef.current = {
            x: (event.clientX - rect.left) / curZoom,
            y: (event.clientY - rect.top) / curZoom,
          };
          scheduleFrame();
        }
      }
    };

    const onPointerUp = (event: PointerEvent): void => {
      if (dragRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      const pendingPos = pendingCardPosRef.current;
      pendingCardPosRef.current = null;
      pendingWirePosRef.current = null;

      const drag = cardDragRef.current;
      cardDragRef.current = null;
      if (drag !== null) {
        if (pendingPos !== null) {
          const finalMap = {
            ...(boardPositionsRef.current ?? defaultPositionsRef.current),
            [pendingPos.pageId]: { x: pendingPos.x, y: pendingPos.y },
          };
          boardPositionsRef.current = finalMap;
          setBoardPositions(finalMap);
          writeBoardPositions(siteStorageKey, finalMap);
        } else if (drag.moved && boardPositionsRef.current !== null) {
          writeBoardPositions(siteStorageKey, boardPositionsRef.current);
        }
      }

      const dotStart = dotPointerStartRef.current;
      dotPointerStartRef.current = null;
      const curConnecting = connectingRef.current;
      if (dotStart !== null) {
        const wasDragged = dotStart.dragged;
        if (wasDragged && curConnecting !== null) {
          const targetId = resolveBoardDropTargetCardId({
            clientX: event.clientX,
            clientY: event.clientY,
            rawTarget: event.target as HTMLElement | null,
            doc: typeof document === 'undefined' ? null : document,
          });
          if (targetId && targetId !== curConnecting.fromPageId) {
            void completeConnectionToRef.current(targetId);
          } else {
            const cleared = { ...curConnecting, dragPointer: undefined };
            connectingRef.current = cleared;
            setConnecting((prev) => (prev === null ? null : { ...prev, dragPointer: undefined }));
          }
        }
      }

      releasePointerCaptureSafely();
      setActivePointerMode('none');
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', cancelActivePointer);
    window.addEventListener('blur', cancelActivePointer);
    return () => {
      if (dragRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', cancelActivePointer);
      window.removeEventListener('blur', cancelActivePointer);
    };
  }, [
    activePointerMode,
    cancelActivePointer,
    releasePointerCaptureSafely,
    setBoardPositions,
    siteStorageKey,
  ]);

  // 卸载时强制清理 rAF、指针捕获与连线状态
  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      connectingRef.current = null;
      releasePointerCaptureSafely();
    };
  }, [releasePointerCaptureSafely]);

  // 源卡片被删除/撤回或进入只读态时，立即清理外部指针捕获与悬空引用（展示层已由 activeConnecting 同步归零）
  useEffect(() => {
    if (activeConnecting === null) {
      connectingRef.current = null;
      dotPointerStartRef.current = null;
      pendingWirePosRef.current = null;
      releasePointerCaptureSafely();
    } else {
      connectingRef.current = activeConnecting;
    }
  }, [activeConnecting, releasePointerCaptureSafely]);

  const isConnecting = activeConnecting !== null;
  useEffect(() => {
    if ((!isConnecting && selectedEdgeKey === null) || typeof window === 'undefined') return;
    const clearConnectingState = (): void => {
      connectingRef.current = null;
      setConnecting(null);
      setSelectedEdgeKey(null);
      cancelActivePointer();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        clearConnectingState();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    if (isConnecting) {
      window.addEventListener('blur', clearConnectingState);
    }
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (isConnecting) {
        window.removeEventListener('blur', clearConnectingState);
      }
    };
  }, [isConnecting, selectedEdgeKey, cancelActivePointer]);

  const startDotInteraction = useCallback(
    (
      page: PageSummaryView,
      event: ReactPointerEvent<HTMLButtonElement>,
      slotKey: string,
      sourceSlot?: BoardSourceSlotSpec,
    ): void => {
      event.stopPropagation();
      event.preventDefault();
      if (readOnly || busyRef.current || page.withdrawn) return;
      // 再次点击同一个起点圆点则退出连线状态
      const curConnecting = connectingRef.current;
      if (
        curConnecting !== null &&
        curConnecting.slotKey === slotKey &&
        curConnecting.dragPointer === undefined
      ) {
        connectingRef.current = null;
        setConnecting(null);
        cancelActivePointer();
        return;
      }
      const rect = canvasRef.current?.getBoundingClientRect();
      const dotRect = event.currentTarget.getBoundingClientRect();
      const curZoom = safeZoomDivisor(zoomRef.current);
      const dotOffsetX =
        rect === undefined ? 0 : (dotRect.left - rect.left + dotRect.width / 2) / curZoom;
      const dotOffsetY =
        rect === undefined ? 0 : (dotRect.top - rect.top + dotRect.height / 2) / curZoom;
      const nextConnecting: ConnectingState = {
        fromPageId: page.id,
        fromTitle: page.title,
        slotKey,
        ...(sourceSlot === undefined ? {} : { sourceSlot }),
        dotOffsetX,
        dotOffsetY,
      };
      connectingRef.current = nextConnecting;
      setConnecting(nextConnecting);
      dotPointerStartRef.current = {
        clientX: event.clientX,
        clientY: event.clientY,
        dragged: false,
      };
      if (typeof event.currentTarget.setPointerCapture === 'function') {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
          capturedElRef.current = event.currentTarget;
          capturedPointerIdRef.current = event.pointerId;
        } catch {
          // Ignore synthetic pointer events in unit tests.
        }
      }
      setActivePointerMode('dot');
    },
    [readOnly, cancelActivePointer],
  );

  const handleCardCompleteConnect = useCallback((targetId: string) => {
    void completeConnectionToRef.current(targetId);
  }, []);

  const handleCardDuplicate = useCallback(
    (targetPage: PageSummaryView) => {
      void handleDuplicatePage(targetPage);
    },
    [handleDuplicatePage],
  );

  const handleCardPutInNav = useCallback(
    (targetPage: PageSummaryView, putIn: boolean) => {
      void handlePutInNav(targetPage, putIn);
    },
    [handlePutInNav],
  );

  const handleCardSelfLinkAttempt = useCallback(() => {
    setStatusNotice({ tone: 'danger', message: bt.boardSameTargetAlert });
  }, [bt.boardSameTargetAlert]);

  const handleCardStartDrag = useCallback(
    (pageId: string, origX: number, origY: number, event: ReactPointerEvent<HTMLElement>) => {
      cardDragRef.current = {
        pageId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        origX,
        origY,
        moved: false,
      };
      if (typeof event.currentTarget.setPointerCapture === 'function') {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
          capturedElRef.current = event.currentTarget;
          capturedPointerIdRef.current = event.pointerId;
        } catch {
          // Ignore synthetic pointer events in unit tests.
        }
      }
      setActivePointerMode('card');
    },
    [],
  );

  const handleRegisterCardEl = useCallback((pageId: string, el: HTMLElement | null) => {
    if (el !== null) cardElMap.current.set(pageId, el);
    else cardElMap.current.delete(pageId);
  }, []);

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
        <ArrowLeftIcon size={14} />
        <span>{ft.exitEditor}</span>
      </a>
      <span className="psb-board-top-identity" data-psb="board-topbar-identity">
        {effectiveSite?.name?.trim()
          ? `${effectiveSite.name.trim()} · ${pageCountLabel}`
          : `${ft.boardFallbackTitle} · ${pageCountLabel}`}
      </span>
    </div>
  );

  const modeTabsFluid = useFluidTabIndicator({
    mode: 'stretchy-pill',
    activeKey: props.currentView === 'tree' ? 'tree' : 'board',
    layoutKey: lang,
  });
  const navPillsRef = useRef<HTMLDivElement | null>(null);
  useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: navPillsRef,
    layoutKey: `${hubPages.length}:${lang}`,
  });

  // 顶部 Portal 中区：原型 .ed-mode-tabs 分段切换（编辑视图 | 动线白板）
  const portalCenter = props.hideModeTabsInCenterPortal ? null : (
    <div
      {...modeTabsFluid.railProps}
      aria-label={ft.viewModeAria}
      className="ed-mode-tabs"
      data-psb="board-mode-tabs"
      id="ed-mode-tabs"
      role="tablist"
    >
      {modeTabsFluid.indicator}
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
        <EditViewIcon size={14} />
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
        <FlowBoardIcon size={14} />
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

  // 预计算页面间出边曲线几何（C-04：传入全量卡片矩形自动绕行中间卡片走廊）
  const renderedEdges = useMemo(() => {
    const allCardRects = Object.values(cardRects);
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
          geometry: computeBoardCurvePath(fromRect, toRect, idx, validLinks.length, allCardRects),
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
          {activeConnecting !== null ? (
            <span className="board-mode-badge is-linking" data-psb="board-mode-badge">
              {formatBoardMsg(bt.boardConnectingFrom, { title: activeConnecting.fromTitle })}
            </span>
          ) : null}
          {activeConnecting !== null ? (
            <button
              className="btn btn-sm"
              data-psb="board-cancel-link"
              onClick={() => {
                connectingRef.current = null;
                setConnecting(null);
                cancelActivePointer();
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
            <Tooltip content={ft.zoomOut}>
              <button
                aria-label={ft.zoomOutAria}
                className="icon-btn icon-btn-sm"
                data-psb="board-zoom-out"
                disabled={zoom <= MIN_ZOOM}
                onClick={() => setZoom((cur) => clampZoom(cur - ZOOM_STEP))}
                title={ft.zoomOut}
                type="button"
              >
                <ZoomOutIcon size={14} />
              </button>
            </Tooltip>
            <Tooltip content={ft.zoomReset}>
              <button
                className="board-zoom-readout"
                data-psb="board-zoom-reset"
                onClick={() => setZoom(1)}
                title={ft.zoomReset}
                type="button"
              >
                {Math.round(zoom * 100)}%
              </button>
            </Tooltip>
            <Tooltip content={ft.zoomIn}>
              <button
                aria-label={ft.zoomInAria}
                className="icon-btn icon-btn-sm"
                data-psb="board-zoom-in"
                disabled={zoom >= MAX_ZOOM}
                onClick={() => setZoom((cur) => clampZoom(cur + ZOOM_STEP))}
                title={ft.zoomIn}
                type="button"
              >
                <ZoomInIcon size={14} />
              </button>
            </Tooltip>
          </div>
          <button
            className="btn btn-sm btn-with-icon"
            data-psb="board-fit-view"
            onClick={handleFitViewport}
            title={ft.fitViewTitle}
            type="button"
          >
            <FitViewIcon size={14} />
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
            <PanelBottomIcon size={14} />
            <span>{bt.topbarSiteFooter}</span>
          </button>
          <button
            className="btn btn-sm btn-with-icon"
            data-psb="board-tidy"
            onClick={handleTidyBoard}
            type="button"
          >
            <GridIcon size={14} />
            <span>{bt.topbarTidyBoard}</span>
          </button>
          <button
            className={
              boardCards.length === 0
                ? 'btn btn-sm btn-with-icon'
                : 'btn btn-primary btn-sm btn-with-icon'
            }
            data-psb="board-create-page"
            disabled={readOnly}
            onClick={() => setCreateOpen(true)}
            type="button"
          >
            <PlusIcon size={14} />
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
          <Tooltip content={ft.dismissNotice}>
            <button
              aria-label={ft.dismissNotice}
              className="icon-btn icon-btn-sm board-alert-dismiss"
              onClick={() => setStatusNotice(null)}
              type="button"
            >
              <CloseIcon size={12} />
            </button>
          </Tooltip>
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
                const target = event.target as HTMLElement;
                if (!target.closest('[data-board-card-id], button, a, .psb-board-edge-hit')) {
                  if (connectingRef.current !== null || connecting !== null) {
                    connectingRef.current = null;
                    setConnecting(null);
                    cancelActivePointer();
                  }
                  if (selectedEdgeKey !== null) {
                    setSelectedEdgeKey(null);
                  }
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

                {hubPages.map((page, hubIdx) => {
                  const rect = cardRects[page.id];
                  if (rect === undefined) return null;
                  const d = computeHubConnectorPath(
                    page.id,
                    rect,
                    cardRects,
                    canvasBounds.width,
                    hubIdx,
                  );
                  return (
                    <path
                      className="psb-board-hub-edge"
                      d={d}
                      fill="none"
                      key={`hub-${page.id}`}
                      markerEnd="url(#psb-board-arrow-muted)"
                      stroke="var(--psb-line-strong)"
                      strokeDasharray="4 4"
                      strokeWidth="1.4"
                    />
                  );
                })}

                {renderedEdges.map((item) => {
                  const isEdgeActive = hoveredEdgeKey === item.key || selectedEdgeKey === item.key;
                  return (
                    <g key={item.key}>
                      <path
                        className={`psb-board-edge-path${item.geometry.isLeftward ? ' is-loopback' : ''}${isEdgeActive ? ' is-active' : ''}`}
                        d={item.geometry.path}
                        fill="none"
                        markerEnd="url(#psb-board-arrow)"
                        stroke="var(--psb-accent)"
                        strokeWidth={isEdgeActive ? '2.4' : '1.9'}
                      />
                      {readOnly ? null : (
                        <path
                          className="psb-board-edge-hit"
                          d={item.geometry.path}
                          fill="none"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedEdgeKey((cur) => (cur === item.key ? null : item.key));
                          }}
                          onMouseEnter={() => setHoveredEdgeKey(item.key)}
                          onMouseLeave={() =>
                            setHoveredEdgeKey((cur) => (cur === item.key ? null : cur))
                          }
                          stroke="transparent"
                          strokeWidth="16"
                        />
                      )}
                      <circle
                        className="psb-board-edge-origin"
                        cx={Math.round(item.geometry.x1)}
                        cy={Math.round(item.geometry.y1)}
                        fill="var(--psb-accent)"
                        r="3.5"
                      />
                    </g>
                  );
                })}

                {activeConnecting?.dragPointer !== undefined ? (
                  <g>
                    <circle
                      cx={Math.round(activeConnecting.dotOffsetX)}
                      cy={Math.round(activeConnecting.dotOffsetY)}
                      fill="var(--psb-accent)"
                      r="4"
                    />
                    <path
                      className="psb-board-edge-preview"
                      d={(() => {
                        const x1 = Math.round(activeConnecting.dotOffsetX);
                        const y1 = Math.round(activeConnecting.dotOffsetY);
                        const x2 = Math.round(activeConnecting.dragPointer.x);
                        const y2 = Math.round(activeConnecting.dragPointer.y);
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
                  <div className="board-nav-pills psb-scroll-fade-x" ref={navPillsRef}>
                    {hubPages.map((page) => (
                      <a className="board-nav-chip" href={pageEditorHash(page.id)} key={page.id}>
                        {page.kind === 'home' ? (
                          <span aria-hidden="true" className="board-home-glyph">
                            <HomeIcon size={12} />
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
                  const cardLinks = cardLinksByPageId[page.id];
                  const outgoing = cardLinks?.outgoing ?? EMPTY_OUTGOING_LINKS;
                  const pageEdges = cardLinks?.pageEdges ?? EMPTY_OUTGOING_LINKS;
                  const nonPageLinks = cardLinks?.nonPageLinks ?? EMPTY_OUTGOING_LINKS;
                  const incomingCount = (linkGraph.incomingByPageId[page.id] ?? []).length;

                  return (
                    <BoardCard
                      activeSlotKey={
                        activeConnecting?.fromPageId === page.id ? activeConnecting.slotKey : null
                      }
                      address={effectiveAddresses[props.sourceLocale]?.[page.id] ?? ''}
                      allPages={props.pages}
                      busy={busy}
                      inNav={navSet.has(page.id)}
                      incomingCount={incomingCount}
                      isConnectCandidate={
                        activeConnecting !== null &&
                        activeConnecting.fromPageId !== page.id &&
                        !page.withdrawn
                      }
                      isConnectSource={activeConnecting?.fromPageId === page.id}
                      isHome={page.kind === 'home'}
                      isOrphan={orphanSet.has(page.id)}
                      isOrphanFocused={focusedOrphanId === page.id}
                      key={page.id}
                      nonPageLinks={nonPageLinks}
                      onCompleteConnect={handleCardCompleteConnect}
                      onDuplicate={handleCardDuplicate}
                      onLostPointerCapture={cancelActivePointer}
                      onPutInNav={handleCardPutInNav}
                      onRequestDelete={setConfirmDeleteTarget}
                      onRequestSetHome={setConfirmHomeTarget}
                      onSelfLinkAttempt={handleCardSelfLinkAttempt}
                      onStartCardDrag={handleCardStartDrag}
                      onStartDot={startDotInteraction}
                      outgoing={outgoing}
                      page={page}
                      pageEdges={pageEdges}
                      posX={rect.x}
                      posY={rect.y}
                      readOnly={readOnly}
                      registerCardEl={handleRegisterCardEl}
                    />
                  );
                })}
              </div>

              {/* 曲线中点 `×` 取消连线浮层 (z-index: 5，仅悬停/选中/键盘聚焦时显影) */}
              {readOnly ? null : (
                <div className="psb-board-unlink-layer">
                  {renderedEdges.map((item) => {
                    const visible = hoveredEdgeKey === item.key || selectedEdgeKey === item.key;
                    return (
                      <Tooltip content={bt.boardUnlinkLabel} key={`unlink-${item.key}`}>
                        <button
                          aria-label={bt.boardUnlinkLabel}
                          className={`psb-board-edge-unlink${visible ? ' is-visible' : ''}`}
                          data-psb="board-edge-unlink"
                          disabled={busy}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedEdgeKey(null);
                            setHoveredEdgeKey(null);
                            void handleUnlinkEdge(item.fromPageId, item.link);
                          }}
                          onMouseEnter={() => setHoveredEdgeKey(item.key)}
                          onMouseLeave={() =>
                            setHoveredEdgeKey((cur) => (cur === item.key ? null : cur))
                          }
                          style={{
                            left: `${Math.round(item.geometry.midX)}px`,
                            top: `${Math.round(item.geometry.midY)}px`,
                          }}
                          title={bt.boardUnlinkLabel}
                          type="button"
                        >
                          <CloseIcon size={12} />
                        </button>
                      </Tooltip>
                    );
                  })}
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
        onCancel={() => {
          if (!busy) setConfirmHomeTarget(null);
        }}
        onConfirm={() => void handleConfirmSetHome()}
        open={confirmHomeTarget !== null}
        pending={busy}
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
        onCancel={() => {
          if (!busy) setConfirmDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
        open={confirmDeleteTarget !== null}
        pending={busy}
        title={bt.deletePageConfirmTitle}
        tone="danger"
      />
    </section>
  );
}
