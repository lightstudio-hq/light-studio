import {
  memo,
  startTransition,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { pickLocalizedText } from '@psb/i18n';
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  ConfirmDialog,
  EyeIcon,
  FilterIcon,
  FluidTabIndicator,
  HeartIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
  Tooltip,
  useFluidTabIndicator,
  useScrollEdgeFade,
} from '@psb/ui-kit';

import type { BlocksPayload, CompositionsPayload, StudioClient } from '../../data/client.js';
import type {
  AssetSummaryView,
  BlockPreviewTone,
  CollectionSummaryView,
  PageSummaryView,
  ProjectView,
  SiteTemplatesPayload,
  SiteTemplateSummaryView,
  StyleSwapModeView,
  StyleSwapSnapshotPayload,
  WorkSummaryView,
} from '../../data/types.js';
import type { TemplateLibraryTab } from '../../app/router.js';
import { errorKindLabels, useUiLanguage } from '../../app/messages.js';
import {
  buildFineCategoryOptions,
  countMajorBlockCategories,
  fineCategoryDisplayLabel,
  MAJOR_BLOCK_CATEGORIES,
  normalizeBlockFineCategory,
  resolveBlockFamilyId,
  resolveSitePreviewTone,
  type MajorBlockCategory,
} from '../page-editor/block-catalog-filter.js';
import type { BlockManifestView, CompositionView } from '../page-editor/block-editor-model.js';
import { BlockThumbImage } from '../page-editor/BlockThumbImage.js';
import { localizedName } from '../page-editor/block-editor-messages.js';
import { CreatePageFromTemplateModal } from './CreatePageFromTemplateModal.js';
import {
  DevicePreviewModal,
  type DevicePreviewAction,
  type DevicePreviewActionContext,
  type DevicePreviewTarget,
} from './DevicePreviewModal.js';
import {
  computeCardVisualHeight,
  computeCompositionStackMetrics,
  distributeShortestColumn,
  resolveMasonryColumns,
  type MasonryColumnCount,
} from './masonry-layout.js';
import { StyleSwapDialog } from './StyleSwapDialog.js';
import { TargetPagePickerModal } from './TargetPagePickerModal.js';
import {
  blockHasInteractiveScript,
  buildBlockLookupMap,
  collectAvailableFamilyIds,
  filterBlocksByFamily,
  filterTemplateBlocks,
  filterTemplateCompositions,
  flattenBlocksPayload,
  flattenCompositionsPayload,
  getBlockThumbDimensions,
  getCompositionStackSizes,
  isOfficialComposition,
  PHOTO_TRAITS,
  resolveBlockItemKey,
  resolveCompositionItemKey,
} from './template-filters.js';
import { getTemplateLibraryCopy, type PhotoTrait } from './template-library-messages.js';
import {
  loadTemplatePrefs,
  recordRecentId,
  saveTemplatePrefs,
  toggleFavoriteId,
  type TemplateLibraryPrefs,
} from './template-prefs.js';

export interface TemplateLibraryInitialData {
  readonly blocks: BlocksPayload;
  readonly compositions: CompositionsPayload;
  readonly siteTemplates: SiteTemplatesPayload;
  readonly snapshot: StyleSwapSnapshotPayload;
}

export interface TemplateLibraryPageProps {
  readonly client: StudioClient;
  readonly project: ProjectView;
  readonly works: readonly WorkSummaryView[];
  readonly pages: readonly PageSummaryView[];
  readonly assets: readonly AssetSummaryView[];
  readonly collections: readonly CollectionSummaryView[];
  readonly readOnly: boolean;
  readonly activeTab: TemplateLibraryTab;
  readonly onTabChange: (tab: TemplateLibraryTab) => void;
  readonly onRefreshState: () => void;
  readonly onOpenPage: (pageId: string) => void;
  readonly initialData?: TemplateLibraryInitialData;
}

const INITIAL_BATCH_SIZE = 24;
const BATCH_STEP_SIZE = 6;
const MASONRY_GAP_PX = 24;
const BLOCK_CHROME_ESTIMATE_PX = 128;
const COMP_CHROME_ESTIMATE_PX = 136;

interface TemplateBlockCardProps {
  readonly block: BlockManifestView;
  readonly itemKey: string;
  readonly columnWidth: number;
  readonly tone: BlockPreviewTone;
  readonly uiLang: string;
  readonly isFav: boolean;
  readonly isEffectiveReadOnly: boolean;
  readonly client: StudioClient;
  readonly copy: ReturnType<typeof getTemplateLibraryCopy>;
  readonly onPreview: (block: BlockManifestView) => void;
  readonly onToggleFavorite: (itemKey: string) => void;
  readonly onAddBlock: (
    block: BlockManifestView,
    itemKey: string,
    title: string,
    variantId: string,
  ) => void;
}

/**
 * 单个板块卡片（React.memo 隔离，避免滚动分批挂载或返回顶部按钮切换时重渲染已挂载卡片；A-08）。
 *
 * 注（B-10 预烘焙缩略图边界）：官方 `apps/site-runtime/style-families/<family>/blocks/<id>/<ver>/thumb-{dark,light}.webp`
 * 为单语预烘焙静态样张，`/api/blocks/thumb/...` 无多语位图；点开「预览」后 DevicePreviewModal 会走
 * `/api/blocks/preview/...?locale=<uiLang>` 实时渲染当前界面语言的完整页面。
 */
const TemplateBlockCard = memo(function TemplateBlockCard(
  props: TemplateBlockCardProps,
): ReactElement {
  const {
    block,
    itemKey,
    columnWidth,
    tone,
    uiLang,
    isFav,
    isEffectiveReadOnly,
    client,
    copy,
    onPreview,
    onToggleFavorite,
    onAddBlock,
  } = props;
  const defaultVariant = block.manifest.variants[0]?.id;
  const title = localizedName(block.manifest.name, uiLang) || block.blockId;
  const fam = resolveBlockFamilyId(block);
  const famLabel =
    block.origin === 'project' ? copy.blocksTab.customFamily : formatFamilyDisplayName(fam, copy);
  const fineLabel = fineCategoryDisplayLabel(normalizeBlockFineCategory(block), copy.fines);
  const dims = getBlockThumbDimensions(block, defaultVariant, tone);
  const metrics = computeCardVisualHeight(dims.width, dims.height, columnWidth, 1.3);
  const interactive = blockHasInteractiveScript(block);
  const isNonZhThumb = uiLang === 'en' || uiLang === 'ja';
  const fallback = useMemo(() => <div className="tl-thumb-fallback">{title}</div>, [title]);

  return (
    <article className="tl-card tl-block-card" data-psb={`tpl-block-card-${block.blockId}`}>
      <div
        className={`tl-thumb-stage is-${tone}`}
        data-locale={uiLang}
        data-thumb-source={isNonZhThumb ? 'prebaked-static' : undefined}
        style={{
          height: `${metrics.displayHeight}px`,
          maxHeight: `${Math.round(columnWidth * 1.3)}px`,
        }}
      >
        <button
          type="button"
          className="tl-stage-trigger"
          aria-label={`${copy.blocksTab.previewButton} ${title}`}
          onClick={() => onPreview(block)}
        >
          <BlockThumbImage
            block={block}
            {...(defaultVariant === undefined ? {} : { variantId: defaultVariant })}
            tone={tone}
            client={client}
            fallback={fallback}
          />
          {metrics.clamped ? (
            <div className="tl-clamp-fade">
              <span className="tl-clamp-pill">{copy.blocksTab.clampedHint}</span>
            </div>
          ) : null}
        </button>
        <Tooltip content={isFav ? copy.blocksTab.favoriteRemove : copy.blocksTab.favoriteAdd}>
          <button
            type="button"
            className={`tl-fav-float ${isFav ? 'is-favorited' : ''}`}
            aria-label={isFav ? copy.blocksTab.favoriteRemove : copy.blocksTab.favoriteAdd}
            aria-pressed={isFav}
            data-psb={`tpl-block-fav-${block.blockId}`}
            onClick={() => onToggleFavorite(itemKey)}
          >
            <HeartIcon filled={isFav} size={16} />
          </button>
        </Tooltip>
      </div>

      <div className="tl-card-body">
        <div className="tl-card-title-row">
          <h3 className="tl-card-title">{title}</h3>
        </div>
        <div className="tl-card-meta-row">
          <span className="tl-card-meta">{`${famLabel} · ${fineLabel}`}</span>
          {interactive ? (
            <span className="tl-badge-accent">{copy.blocksTab.interactiveBadge}</span>
          ) : null}
        </div>
        <div className="tl-card-actions">
          <button
            type="button"
            className="tl-btn tl-btn-ghost tl-btn-icon"
            aria-label={`${copy.blocksTab.previewButton} ${title}`}
            data-psb={`tpl-block-preview-${block.blockId}`}
            onClick={() => onPreview(block)}
          >
            <EyeIcon size={16} />
            <span>{copy.blocksTab.previewButton}</span>
          </button>
          <button
            type="button"
            className="tl-btn tl-btn-secondary tl-btn-card-action"
            disabled={isEffectiveReadOnly}
            data-psb={`tpl-block-add-${block.blockId}`}
            onClick={() => onAddBlock(block, itemKey, title, defaultVariant ?? 'default')}
          >
            {copy.blocksTab.addToPage}
          </button>
        </div>
      </div>
    </article>
  );
});

interface TemplateBlocksMasonryProps {
  readonly filteredBlocks: readonly BlockManifestView[];
  readonly resetKey: string;
  readonly tone: BlockPreviewTone;
  readonly uiLang: string;
  readonly favoriteSet: ReadonlySet<string>;
  readonly isEffectiveReadOnly: boolean;
  readonly client: StudioClient;
  readonly copy: ReturnType<typeof getTemplateLibraryCopy>;
  readonly onPreview: (block: BlockManifestView) => void;
  readonly onToggleFavorite: (itemKey: string) => void;
  readonly onAddBlock: (
    block: BlockManifestView,
    itemKey: string,
    title: string,
    variantId: string,
  ) => void;
}

/**
 * 板块瀑布流独立分批挂载容器（A-08）：
 * - 将 `visibleCount` 局域化在此 memo 子树内，滚动追加每批 6 张卡片时不重渲染顶栏、筛选条与弹窗；
 * - 隐藏哨兵提前 1200px 触发，并在 rAF + idle/宏任务切分后于 `startTransition` 内递增 6 张，控制单帧 LoAF < 50ms；
 * - 自动追加时递增 `autoEpoch` 重建 `.tl-load-more-wrap` 节点 + `overflow-anchor: none`，杜绝视口内底部按钮下移引发的 CLS。
 */
const TemplateBlocksMasonry = memo(function TemplateBlocksMasonry(
  props: TemplateBlocksMasonryProps,
): ReactElement {
  const {
    filteredBlocks,
    resetKey,
    tone,
    uiLang,
    favoriteSet,
    isEffectiveReadOnly,
    client,
    copy,
    onPreview,
    onToggleFavorite,
    onAddBlock,
  } = props;

  const blocksMasonryRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const sentinelInViewRef = useRef<boolean>(false);
  const [batchState, setBatchState] = useState<{
    readonly resetKey: string;
    readonly count: number;
    readonly autoEpoch: number;
  }>({ resetKey, count: INITIAL_BATCH_SIZE, autoEpoch: 0 });

  const visibleCount = batchState.resetKey === resetKey ? batchState.count : INITIAL_BATCH_SIZE;
  const autoBatchEpoch = batchState.resetKey === resetKey ? batchState.autoEpoch : 0;
  const hasMore = visibleCount < filteredBlocks.length;

  const visibleCountRef = useRef(visibleCount);
  const totalCountRef = useRef(filteredBlocks.length);
  const resetKeyRef = useRef(resetKey);
  useEffect(() => {
    visibleCountRef.current = visibleCount;
    totalCountRef.current = filteredBlocks.length;
    resetKeyRef.current = resetKey;
  }, [visibleCount, filteredBlocks.length, resetKey]);

  const blockGeometry = useContainerMasonryGeometry(blocksMasonryRef, true);

  const visibleBlocks = useMemo(
    () => filteredBlocks.slice(0, visibleCount),
    [filteredBlocks, visibleCount],
  );

  const blockColumns = useMemo(
    () =>
      distributeShortestColumn(visibleBlocks, blockGeometry.columns, (block) => {
        const defaultVariant = block.manifest.variants[0]?.id;
        const dims = getBlockThumbDimensions(block, defaultVariant, tone);
        const metrics = computeCardVisualHeight(
          dims.width,
          dims.height,
          blockGeometry.columnWidth,
          1.3,
        );
        return metrics.displayHeight + BLOCK_CHROME_ESTIMATE_PX;
      }),
    [visibleBlocks, blockGeometry.columns, blockGeometry.columnWidth, tone],
  );

  const scheduledRef = useRef<boolean>(false);
  const rafHandleRef = useRef<number | null>(null);
  const idleHandleRef = useRef<number | null>(null);
  const timerHandleRef = useRef<number | null>(null);

  const cancelPendingBatch = useCallback((): void => {
    scheduledRef.current = false;
    if (typeof window === 'undefined') return;
    if (rafHandleRef.current !== null) {
      window.cancelAnimationFrame(rafHandleRef.current);
      rafHandleRef.current = null;
    }
    if (idleHandleRef.current !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleHandleRef.current);
      idleHandleRef.current = null;
    }
    if (timerHandleRef.current !== null) {
      window.clearTimeout(timerHandleRef.current);
      timerHandleRef.current = null;
    }
  }, []);

  const scheduleNextBatch = useCallback((): void => {
    if (scheduledRef.current || visibleCountRef.current >= totalCountRef.current) {
      return;
    }
    scheduledRef.current = true;
    const commitStep = (): void => {
      scheduledRef.current = false;
      rafHandleRef.current = null;
      idleHandleRef.current = null;
      timerHandleRef.current = null;
      if (!sentinelInViewRef.current || visibleCountRef.current >= totalCountRef.current) {
        return;
      }
      const activeResetKey = resetKeyRef.current;
      const total = totalCountRef.current;
      startTransition(() => {
        setBatchState((prev) => {
          if (resetKeyRef.current !== activeResetKey) {
            return prev;
          }
          const baseCount = prev.resetKey === activeResetKey ? prev.count : INITIAL_BATCH_SIZE;
          const baseEpoch = prev.resetKey === activeResetKey ? prev.autoEpoch : 0;
          const nextCount = Math.min(total, baseCount + BATCH_STEP_SIZE);
          if (nextCount === baseCount && prev.resetKey === activeResetKey) {
            return prev;
          }
          return {
            resetKey: activeResetKey,
            count: nextCount,
            autoEpoch: baseEpoch + 1,
          };
        });
      });
    };

    if (typeof window === 'undefined') {
      commitStep();
      return;
    }
    if (typeof window.requestAnimationFrame === 'function') {
      rafHandleRef.current = window.requestAnimationFrame(() => {
        rafHandleRef.current = null;
        if (typeof window.requestIdleCallback === 'function') {
          idleHandleRef.current = window.requestIdleCallback(commitStep, { timeout: 48 });
        } else {
          timerHandleRef.current = window.setTimeout(commitStep, 0);
        }
      });
    } else {
      timerHandleRef.current = window.setTimeout(commitStep, 16);
    }
  }, []);

  useEffect(() => {
    if (!hasMore || typeof IntersectionObserver === 'undefined') {
      sentinelInViewRef.current = false;
      cancelPendingBatch();
      return;
    }
    const sentinel = loadMoreSentinelRef.current;
    if (sentinel === null) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const intersecting = entries.some((entry) => entry.isIntersecting);
        sentinelInViewRef.current = intersecting;
        if (intersecting) {
          scheduleNextBatch();
        }
      },
      { rootMargin: '1200px 0px' },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
      sentinelInViewRef.current = false;
      cancelPendingBatch();
    };
  }, [hasMore, resetKey, scheduleNextBatch, cancelPendingBatch]);

  // 上一批 6 张提交后若哨兵仍在视口预载区内，让出一帧后继续下一批 6 张
  useEffect(() => {
    if (hasMore && sentinelInViewRef.current) {
      scheduleNextBatch();
    }
  }, [hasMore, visibleCount, scheduleNextBatch]);

  const handleManualLoadMore = useCallback((): void => {
    const activeResetKey = resetKey;
    const total = filteredBlocks.length;
    startTransition(() => {
      setBatchState((prev) => {
        if (resetKeyRef.current !== activeResetKey) {
          return prev;
        }
        const baseCount = prev.resetKey === activeResetKey ? prev.count : INITIAL_BATCH_SIZE;
        const baseEpoch = prev.resetKey === activeResetKey ? prev.autoEpoch : 0;
        return {
          resetKey: activeResetKey,
          count: Math.min(total, baseCount + BATCH_STEP_SIZE),
          autoEpoch: baseEpoch,
        };
      });
    });
  }, [filteredBlocks.length, resetKey]);

  return (
    <>
      <div
        ref={blocksMasonryRef}
        className="tl-masonry"
        data-psb="tpl-blocks-masonry"
        data-cols={blockGeometry.columns}
      >
        {blockColumns.map((col, colIdx) => (
          <div key={colIdx} className="tl-masonry-col">
            {col.map((block) => {
              const itemKey = resolveBlockItemKey(block);
              return (
                <TemplateBlockCard
                  key={itemKey}
                  block={block}
                  itemKey={itemKey}
                  columnWidth={blockGeometry.columnWidth}
                  tone={tone}
                  uiLang={uiLang}
                  isFav={favoriteSet.has(itemKey)}
                  isEffectiveReadOnly={isEffectiveReadOnly}
                  client={client}
                  copy={copy}
                  onPreview={onPreview}
                  onToggleFavorite={onToggleFavorite}
                  onAddBlock={onAddBlock}
                />
              );
            })}
          </div>
        ))}
      </div>
      {hasMore ? (
        <>
          <div ref={loadMoreSentinelRef} className="tl-load-sentinel" aria-hidden="true" />
          <div key={`load-more-${autoBatchEpoch}`} className="tl-load-more-wrap">
            <button
              type="button"
              className="tl-btn tl-btn-secondary"
              data-psb="tpl-load-more"
              onClick={handleManualLoadMore}
            >
              {copy.blocksTab.loadMore} ({visibleCount}/{filteredBlocks.length})
            </button>
          </div>
        </>
      ) : null}
    </>
  );
});

function findVerticalScrollContainer(node: HTMLElement | null): HTMLElement | null {
  if (node === null || typeof window === 'undefined') return null;
  let cur: HTMLElement | null = node.parentElement;
  while (cur !== null && cur !== document.body && cur !== document.documentElement) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

function formatFamilyDisplayName(
  familyId: string,
  copy: ReturnType<typeof getTemplateLibraryCopy>,
): string {
  const known = copy.families[familyId]?.name;
  if (known !== undefined && known.trim() !== '') return known;
  if (familyId === 'custom' || familyId === 'project') return copy.blocksTab.customFamily;
  return familyId
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function renderStyleFamilyPreviewSvg(familyId: string, tone: BlockPreviewTone): ReactElement {
  const isLight = tone === 'light';
  const bg = isLight ? '#f4f2ec' : '#121316';
  const plate = isLight ? '#e4e0d8' : '#20242c';
  const plateStrong = isLight ? '#d5cfc4' : '#2b303b';
  const ink = isLight ? '#1a1d24' : '#e6ebf2';
  const muted = isLight ? '#8a919e' : '#636c7a';
  const rule = isLight ? 'rgba(26,29,36,0.14)' : 'rgba(230,235,242,0.14)';

  if (familyId === 'soft-minimal') {
    return (
      <svg aria-hidden="true" className="tl-family-preview-svg" fill="none" viewBox="0 0 132 82">
        <rect fill={bg} height="82" rx="6" width="132" x="0" y="0" />
        <rect fill={ink} height="4" opacity="0.82" rx="2" width="38" x="47" y="12" />
        <rect fill={muted} height="2.5" opacity="0.6" rx="1.25" width="54" x="39" y="19" />
        <rect fill={plateStrong} height="42" rx="6" width="52" x="14" y="29" />
        <rect fill={plate} height="28" rx="6" width="46" x="72" y="29" />
        <rect fill={muted} height="2.5" opacity="0.55" rx="1.25" width="32" x="72" y="62" />
        <rect fill={muted} height="2.5" opacity="0.38" rx="1.25" width="22" x="72" y="67" />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" className="tl-family-preview-svg" fill="none" viewBox="0 0 132 82">
      <rect fill={bg} height="82" rx="6" width="132" x="0" y="0" />
      <line stroke={rule} strokeWidth="1" x1="10" x2="122" y1="18" y2="18" />
      <rect fill={ink} height="4.5" width="46" x="10" y="9" />
      <rect fill={muted} height="3" opacity="0.65" width="18" x="104" y="10" />
      <rect fill={plateStrong} height="48" width="66" x="10" y="24" />
      <rect fill={plate} height="24" width="40" x="82" y="24" />
      <line stroke={rule} strokeWidth="1" x1="82" x2="122" y1="54" y2="54" />
      <rect fill={ink} height="3.5" opacity="0.82" width="34" x="82" y="59" />
      <rect fill={muted} height="2.5" opacity="0.55" width="28" x="82" y="66" />
    </svg>
  );
}

type PickerModalState =
  | { readonly open: false }
  | {
      readonly open: true;
      readonly mode: 'add-block';
      readonly itemKey: string;
      readonly targetName: string;
      readonly block: BlockManifestView;
      readonly variantId: string;
    }
  | {
      readonly open: true;
      readonly mode: 'replace-composition';
      readonly itemKey: string;
      readonly targetName: string;
      readonly composition: CompositionView;
    };

type CreatePageModalState =
  | { readonly open: false }
  | {
      readonly open: true;
      readonly itemKey: string;
      readonly targetName: string;
      readonly block?: BlockManifestView;
      readonly variantId?: string;
      readonly composition?: CompositionView;
    };

type SwapModalState =
  | { readonly open: false }
  | {
      readonly open: true;
      readonly initialTier: StyleSwapModeView;
      readonly initialFamilyId?: string;
      readonly initialStarterId?: string;
    };

function useContainerMasonryGeometry(
  ref: { readonly current: HTMLDivElement | null },
  enabled: boolean,
): { readonly columns: MasonryColumnCount; readonly columnWidth: number } {
  const [containerWidth, setContainerWidth] = useState<number>(0);

  useEffect(() => {
    if (!enabled || typeof ResizeObserver === 'undefined') return;
    const node = ref.current;
    if (node === null) return;

    const update = (): void => {
      const next = Math.round(node.getBoundingClientRect().width);
      if (next > 0) {
        setContainerWidth(next);
      }
    };
    update();

    const observer = new ResizeObserver(() => {
      update();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [ref, enabled]);

  if (containerWidth <= 0) {
    return { columns: 2, columnWidth: 460 };
  }
  const columns = resolveMasonryColumns(containerWidth);
  const columnWidth = Math.max(
    240,
    Math.floor((containerWidth - MASONRY_GAP_PX * (columns - 1)) / columns),
  );
  return { columns, columnWidth };
}

interface ExpandableFacetRowProps {
  readonly label: string;
  readonly expandLabel: string;
  readonly collapseLabel: string;
  readonly rowDataPsb: string;
  readonly toggleDataPsb: string;
  readonly measureKey: string;
  readonly activeKey: string;
  readonly fluidActiveKey?: string;
  readonly activeSelector?: string;
  readonly children: ReactNode;
}

function ExpandableFacetRow(props: ExpandableFacetRowProps): ReactElement {
  const {
    label,
    expandLabel,
    collapseLabel,
    rowDataPsb,
    toggleDataPsb,
    measureKey,
    activeKey,
    fluidActiveKey,
    activeSelector,
    children,
  } = props;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [hasOverflow, setHasOverflow] = useState<boolean>(false);
  const resolvedActiveSelector = activeSelector ?? '.tl-facet-pill.is-active';

  const measureOverflow = useCallback((): void => {
    const wrap = wrapRef.current;
    const row = rowRef.current;
    if (wrap === null || row === null || typeof window === 'undefined') return;
    const wrapWidth = wrap.clientWidth;
    if (wrapWidth <= 0) return;

    const items = Array.from(row.children).filter(
      (child) => !child.hasAttribute('data-fluid-indicator'),
    );
    if (items.length <= 1) {
      setHasOverflow(false);
      return;
    }

    const style = window.getComputedStyle(row);
    const colGap = Number.parseFloat(style.columnGap || style.gap || '14') || 14;
    let totalWidth = 0;
    for (const child of items) {
      totalWidth += child.getBoundingClientRect().width;
    }
    totalWidth += colGap * (items.length - 1);
    setHasOverflow(totalWidth > wrapWidth + 2);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const wrap = wrapRef.current;
    if (wrap === null) return;

    const rafId = window.requestAnimationFrame(() => {
      measureOverflow();
    });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        measureOverflow();
      });
      observer.observe(wrap);
    }

    let cancelled = false;
    const fontSet = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fontSet !== undefined && typeof fontSet.ready?.then === 'function') {
      void fontSet.ready.then(() => {
        if (!cancelled) {
          measureOverflow();
        }
      });
    }

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [measureOverflow, measureKey]);

  useEffect(() => {
    if (expanded || !hasOverflow) return;
    const row = rowRef.current;
    if (row === null) return;
    const activeEl = row.querySelector<HTMLElement>(resolvedActiveSelector);
    if (activeEl === null) return;
    const rowRect = row.getBoundingClientRect();
    const elRect = activeEl.getBoundingClientRect();
    if (elRect.left < rowRect.left || elRect.right > rowRect.right - 28) {
      const targetLeft = Math.max(
        0,
        activeEl.offsetLeft - Math.round((row.clientWidth - activeEl.offsetWidth) / 2),
      );
      if (typeof row.scrollTo === 'function') {
        row.scrollTo({ left: targetLeft, behavior: 'smooth' });
      }
    }
  }, [expanded, hasOverflow, activeKey, resolvedActiveSelector]);

  const showExpanded = expanded && hasOverflow;
  const rowFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: rowRef,
    disabled: showExpanded,
    layoutKey: `${measureKey}:${showExpanded ? '1' : '0'}`,
  });
  const rowClassName = [
    'tl-facet-row',
    'tl-facet-row--expandable',
    showExpanded ? 'is-expanded' : '',
    hasOverflow ? 'is-overflowing' : '',
  ]
    .filter((token) => token !== '')
    .join(' ');

  return (
    <div className={rowClassName} data-psb={rowDataPsb}>
      <span className="tl-facet-label">{label}</span>
      <div ref={wrapRef} className="tl-facet-track-wrap">
        <div
          ref={rowRef}
          className={`tl-pill-row ${rowFade.className}`}
          data-fluid-mode="stretchy-pill"
        >
          <FluidTabIndicator
            containerRef={rowRef}
            mode="stretchy-pill"
            activeKey={fluidActiveKey ?? activeKey}
            activeSelector={resolvedActiveSelector}
            layoutKey={`${measureKey}:${showExpanded ? '1' : '0'}`}
          />
          {children}
        </div>
        {hasOverflow ? (
          <button
            type="button"
            className="tl-row-expand-btn"
            data-psb={toggleDataPsb}
            aria-expanded={showExpanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span>{showExpanded ? collapseLabel : expandLabel}</span>
            <ChevronDownIcon size={14} className="tl-row-expand-chevron" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function TemplateLibraryPage(props: TemplateLibraryPageProps): ReactElement {
  const {
    client,
    project,
    pages,
    readOnly,
    activeTab,
    onTabChange,
    onRefreshState,
    onOpenPage,
    initialData,
  } = props;

  const uiLang = useUiLanguage();
  const copy = getTemplateLibraryCopy(uiLang);
  const copyRef = useRef(copy);
  useEffect(() => {
    copyRef.current = copy;
  }, [copy]);
  const isEffectiveReadOnly = readOnly || project.schemaVersion === 1;
  const currentFamilyId = project.site.styleFamily?.id ?? null;
  const sitePreviewTone = resolveSitePreviewTone(project.site.theme?.palette);
  const siteButtonKit = project.site.theme?.buttonKit;

  const [toneOverride, setToneOverride] = useState<BlockPreviewTone | null>(null);
  const tone: BlockPreviewTone = toneOverride ?? sitePreviewTone;

  const [loading, setLoading] = useState<boolean>(initialData === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [blocksPayload, setBlocksPayload] = useState<BlocksPayload>(
    initialData?.blocks ?? { families: [] },
  );
  const [compositionsPayload, setCompositionsPayload] = useState<CompositionsPayload>(
    initialData?.compositions ?? { families: [] },
  );
  const [startersPayload, setStartersPayload] = useState<SiteTemplatesPayload>(
    initialData?.siteTemplates ?? { templates: [] },
  );
  const [snapshot, setSnapshot] = useState<StyleSwapSnapshotPayload>(
    initialData?.snapshot ?? { available: false },
  );

  // Restore flow state
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState<boolean>(false);
  const [restoring, setRestoring] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // Favorites & recents
  const [prefs, setPrefs] = useState<TemplateLibraryPrefs>(() => loadTemplatePrefs());

  const handleToggleFavorite = useCallback((itemKey: string): void => {
    setPrefs((prev) => {
      const next = toggleFavoriteId(prev, itemKey);
      saveTemplatePrefs(next);
      return next;
    });
  }, []);

  const handleRecordRecent = useCallback((itemKey: string): void => {
    setPrefs((prev) => {
      const next = recordRecentId(prev, itemKey);
      saveTemplatePrefs(next);
      return next;
    });
  }, []);

  // Catalog filters (Blocks tab)
  const [facetsExpanded, setFacetsExpanded] = useState<boolean>(true);
  const [familyFilter, setFamilyFilter] = useState<string>('all');
  const [majorCategory, setMajorCategory] = useState<MajorBlockCategory>('all');
  const [fineCategory, setFineCategory] = useState<string>('all');
  const [photoTrait, setPhotoTrait] = useState<PhotoTrait>('any');
  const [blockQuery, setBlockQuery] = useState<string>('');
  const [onlyFavorites, setOnlyFavorites] = useState<boolean>(false);
  const [onlyRecent, setOnlyRecent] = useState<boolean>(false);

  // Filters (Pages / Compositions tab)
  const [compFamilyFilter, setCompFamilyFilter] = useState<string>('all');
  const [compQuery, setCompQuery] = useState<string>('');

  // Modal states
  const [previewTarget, setPreviewTarget] = useState<DevicePreviewTarget | null>(null);
  const [pickerState, setPickerState] = useState<PickerModalState>({ open: false });
  const [createPageState, setCreatePageState] = useState<CreatePageModalState>({ open: false });
  const [swapState, setSwapState] = useState<SwapModalState>({ open: false });

  // Scroll-to-top tracking
  const pageRootRef = useRef<HTMLElement | null>(null);
  const [showBackToTop, setShowBackToTop] = useState<boolean>(false);
  const aliveRef = useRef<boolean>(true);
  const restoringRef = useRef<boolean>(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Masonry container ref (Pages / Compositions tab)
  const compsMasonryRef = useRef<HTMLDivElement | null>(null);

  const loadCatalog = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    const [blocksSettled, compsSettled, startersSettled, snapSettled] = await Promise.allSettled([
      client.blocks(),
      client.compositions(),
      client.siteTemplates(),
      client.styleSwapSnapshot(),
    ]);
    if (!aliveRef.current) return;
    if (blocksSettled.status === 'rejected') {
      const reason: unknown = blocksSettled.reason;
      setLoadError(reason instanceof Error ? reason.message : copyRef.current.loadError);
      setLoading(false);
      return;
    }
    const blocksRes = blocksSettled.value;
    if (!blocksRes.ok) {
      setLoadError(errorKindLabels[blocksRes.errorKind] ?? blocksRes.errorKind);
      setLoading(false);
      return;
    }
    setBlocksPayload(blocksRes.value);
    setCompositionsPayload(
      compsSettled.status === 'fulfilled' && compsSettled.value.ok
        ? compsSettled.value.value
        : { families: [] },
    );
    setStartersPayload(
      startersSettled.status === 'fulfilled' && startersSettled.value.ok
        ? startersSettled.value.value
        : { templates: [] },
    );
    setSnapshot(
      snapSettled.status === 'fulfilled' && snapSettled.value.ok
        ? snapSettled.value.value
        : { available: false },
    );
    setLoading(false);
  }, [client]);

  useEffect(() => {
    if (initialData !== undefined) return;
    let alive = true;
    void Promise.allSettled([
      client.blocks(),
      client.compositions(),
      client.siteTemplates(),
      client.styleSwapSnapshot(),
    ]).then(([blocksSettled, compsSettled, startersSettled, snapSettled]) => {
      if (!alive) return;
      if (blocksSettled.status === 'rejected') {
        const reason: unknown = blocksSettled.reason;
        setLoadError(reason instanceof Error ? reason.message : copyRef.current.loadError);
        setLoading(false);
        return;
      }
      const blocksRes = blocksSettled.value;
      if (!blocksRes.ok) {
        setLoadError(errorKindLabels[blocksRes.errorKind] ?? blocksRes.errorKind);
        setLoading(false);
        return;
      }
      setBlocksPayload(blocksRes.value);
      setCompositionsPayload(
        compsSettled.status === 'fulfilled' && compsSettled.value.ok
          ? compsSettled.value.value
          : { families: [] },
      );
      setStartersPayload(
        startersSettled.status === 'fulfilled' && startersSettled.value.ok
          ? startersSettled.value.value
          : { templates: [] },
      );
      setSnapshot(
        snapSettled.status === 'fulfilled' && snapSettled.value.ok
          ? snapSettled.value.value
          : { available: false },
      );
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [initialData, client]);

  const refreshSnapshotAndState = useCallback((): void => {
    onRefreshState();
    void client
      .styleSwapSnapshot()
      .then((res) => {
        if (aliveRef.current && res.ok) setSnapshot(res.value);
      })
      .catch(() => undefined);
  }, [client, onRefreshState]);

  // Derived catalog collections
  const availableFamilies = useMemo(
    () => collectAvailableFamilyIds(blocksPayload),
    [blocksPayload],
  );
  const allBlocks = useMemo(
    () => flattenBlocksPayload(blocksPayload, currentFamilyId),
    [blocksPayload, currentFamilyId],
  );
  const projectBlocks = useMemo(
    () => allBlocks.filter((block) => block.origin === 'project'),
    [allBlocks],
  );
  const blockLookup = useMemo(() => buildBlockLookupMap(allBlocks), [allBlocks]);

  const allCompositions = useMemo(
    () => flattenCompositionsPayload(compositionsPayload),
    [compositionsPayload],
  );
  const officialCompositions = useMemo(
    () => allCompositions.filter((comp) => isOfficialComposition(comp)),
    [allCompositions],
  );
  const userCompositions = useMemo(
    () => allCompositions.filter((comp) => !isOfficialComposition(comp)),
    [allCompositions],
  );

  const favoriteSet = useMemo(() => new Set(prefs.favoriteIds), [prefs.favoriteIds]);
  const recentSet = useMemo(() => new Set(prefs.recentIds), [prefs.recentIds]);

  const familyScopedBlocks = useMemo(
    () => filterBlocksByFamily(allBlocks, familyFilter),
    [allBlocks, familyFilter],
  );
  const majorCounts = useMemo(
    () => countMajorBlockCategories(familyScopedBlocks),
    [familyScopedBlocks],
  );
  const fineOptions = useMemo(
    () => buildFineCategoryOptions(familyScopedBlocks, majorCategory, 'custom', copy.fines),
    [familyScopedBlocks, majorCategory, copy.fines],
  );

  const filteredBlocks = useMemo(
    () =>
      filterTemplateBlocks(allBlocks, {
        familyFilter,
        majorCategory,
        fineCategory,
        photoTrait,
        query: blockQuery,
        onlyFavorites,
        onlyRecent,
        favoriteIds: favoriteSet,
        recentIds: recentSet,
        fineLabels: copy.fines,
        majorLabels: copy.majorLabels,
      }),
    [
      allBlocks,
      familyFilter,
      majorCategory,
      fineCategory,
      photoTrait,
      blockQuery,
      onlyFavorites,
      onlyRecent,
      favoriteSet,
      recentSet,
      copy.fines,
      copy.majorLabels,
    ],
  );

  const blocksResetKey = `${familyFilter}|${majorCategory}|${fineCategory}|${photoTrait}|${blockQuery}|${onlyFavorites ? '1' : '0'}|${onlyRecent ? '1' : '0'}`;

  const filteredCompositions = useMemo(
    () => filterTemplateCompositions(officialCompositions, compFamilyFilter, compQuery),
    [officialCompositions, compFamilyFilter, compQuery],
  );

  const customCount = projectBlocks.length + userCompositions.length;

  const topTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: activeTab,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${uiLang}:${startersPayload.templates.length}:${officialCompositions.length}:${allBlocks.length}:${customCount}`,
  });
  const topTabsFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: topTabsFluid.containerRef,
    layoutKey: `${uiLang}:${startersPayload.templates.length}:${officialCompositions.length}:${allBlocks.length}:${customCount}`,
  });

  const pagesFamilyFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: compFamilyFilter,
    activeSelector: '.tl-facet-pill.is-active',
    layoutKey: `${uiLang}:${availableFamilies.length}`,
    disabled: loading || loadError !== null || activeTab !== 'pages',
  });

  const blocksFamilyFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: familyFilter,
    activeSelector: '.tl-facet-pill.is-active',
    layoutKey: `${uiLang}:${availableFamilies.length}:${projectBlocks.length}`,
    disabled: loading || loadError !== null || activeTab !== 'blocks' || !facetsExpanded,
  });

  const blocksMajorFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: majorCategory,
    activeSelector: '.tl-facet-pill.is-active',
    layoutKey: `${uiLang}:${familyFilter}:${allBlocks.length}`,
    disabled: loading || loadError !== null || activeTab !== 'blocks' || !facetsExpanded,
  });

  const handleSelectTab = useCallback(
    (nextTab: TemplateLibraryTab): void => {
      startTransition(() => {
        onTabChange(nextTab);
      });
    },
    [onTabChange],
  );

  const compGeometry = useContainerMasonryGeometry(
    compsMasonryRef,
    !loading && activeTab === 'pages',
  );

  const compColumns = useMemo(
    () =>
      distributeShortestColumn(filteredCompositions, compGeometry.columns, (comp) => {
        const sizes = getCompositionStackSizes(comp, blockLookup, tone);
        const metrics = computeCompositionStackMetrics(sizes, compGeometry.columnWidth, 1.3);
        return metrics.displayHeight + COMP_CHROME_ESTIMATE_PX;
      }),
    [filteredCompositions, compGeometry.columns, compGeometry.columnWidth, blockLookup, tone],
  );

  // Back-to-top scroll tracking scoped strictly to the template scroll container with rAF throttle (A-16)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const scrollContainer = findVerticalScrollContainer(pageRootRef.current);
    let rafId: number | null = null;

    const readScroll = (): void => {
      rafId = null;
      const containerTop = scrollContainer !== null ? scrollContainer.scrollTop : 0;
      const winTop = window.scrollY || document.documentElement.scrollTop || 0;
      const nextVisible = Math.max(containerTop, winTop) > 260;
      setShowBackToTop((prev) => (prev === nextVisible ? prev : nextVisible));
    };

    const handleScroll = (): void => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(readScroll);
    };

    readScroll();
    if (scrollContainer !== null) {
      scrollContainer.addEventListener('scroll', handleScroll, { passive: true });
    }
    window.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      if (scrollContainer !== null) {
        scrollContainer.removeEventListener('scroll', handleScroll);
      }
      window.removeEventListener('scroll', handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  const scrollToTop = (): void => {
    const scrollContainer = findVerticalScrollContainer(pageRootRef.current);
    if (
      scrollContainer !== null &&
      scrollContainer.scrollTop > 0 &&
      typeof scrollContainer.scrollTo === 'function'
    ) {
      scrollContainer.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const resetBlockFilters = (): void => {
    startTransition(() => {
      setFamilyFilter('all');
      setMajorCategory('all');
      setFineCategory('all');
      setPhotoTrait('any');
      setBlockQuery('');
      setOnlyFavorites(false);
      setOnlyRecent(false);
    });
  };

  const executeRestore = async (): Promise<void> => {
    if (restoringRef.current || restoring || isEffectiveReadOnly) return;
    restoringRef.current = true;
    setRestoring(true);
    setRestoreError(null);
    try {
      const res = await client.styleSwapRestore();
      if (!aliveRef.current) return;
      if (!res.ok) {
        setRestoreError(errorKindLabels[res.errorKind] ?? res.errorKind);
        setConfirmRestoreOpen(false);
        return;
      }
      setConfirmRestoreOpen(false);
      setStatusNotice(copy.restoreBanner.restoredNotice);
      await loadCatalog();
      if (aliveRef.current) {
        onRefreshState();
      }
    } catch (err) {
      if (aliveRef.current) {
        setRestoreError(err instanceof Error ? err.message : copy.loadError);
        setConfirmRestoreOpen(false);
      }
    } finally {
      restoringRef.current = false;
      if (aliveRef.current) {
        setRestoring(false);
      }
    }
  };

  // Preview Modal primary actions
  const previewPrimaryActions: readonly DevicePreviewAction[] = useMemo(() => {
    if (previewTarget === null) return [];
    if (previewTarget.kind === 'block') {
      const block = previewTarget.block;
      const itemKey = previewTarget.itemKey;
      const title = previewTarget.title;
      return [
        {
          id: 'create-page',
          label: copy.previewModal.createPage,
          primary: false,
          disabled: isEffectiveReadOnly,
          dataPsb: 'preview-action-create-page',
          onClick: ({ variantId }: DevicePreviewActionContext) => {
            setPreviewTarget(null);
            setCreatePageState({
              open: true,
              itemKey,
              targetName: title,
              block,
              ...(variantId === undefined ? {} : { variantId }),
            });
          },
        },
        {
          id: 'add-to-page',
          label: copy.previewModal.addToPage,
          primary: true,
          disabled: isEffectiveReadOnly,
          dataPsb: 'preview-action-add-block',
          onClick: ({ variantId }: DevicePreviewActionContext) => {
            setPreviewTarget(null);
            setPickerState({
              open: true,
              mode: 'add-block',
              itemKey,
              targetName: title,
              block,
              variantId: variantId ?? block.manifest.variants[0]?.id ?? 'default',
            });
          },
        },
      ];
    }
    if (previewTarget.kind === 'composition') {
      const comp = previewTarget.composition;
      const itemKey = previewTarget.itemKey;
      const title = previewTarget.title;
      return [
        {
          id: 'replace-page',
          label: copy.previewModal.replacePage,
          disabled: isEffectiveReadOnly,
          dataPsb: 'preview-action-replace-page',
          onClick: () => {
            setPreviewTarget(null);
            setPickerState({
              open: true,
              mode: 'replace-composition',
              itemKey,
              targetName: title,
              composition: comp,
            });
          },
        },
        {
          id: 'create-page',
          label: copy.previewModal.createPage,
          primary: true,
          disabled: isEffectiveReadOnly,
          dataPsb: 'preview-action-create-page',
          onClick: () => {
            setPreviewTarget(null);
            setCreatePageState({
              open: true,
              itemKey,
              targetName: title,
              composition: comp,
            });
          },
        },
      ];
    }
    const starter = previewTarget.starter;
    return [
      {
        id: 'apply-starter',
        label: copy.previewModal.applyStarter,
        primary: true,
        disabled: isEffectiveReadOnly,
        dataPsb: 'preview-action-apply-starter',
        onClick: () => {
          setPreviewTarget(null);
          setSwapState({
            open: true,
            initialTier: 'rebuild-starter',
            initialStarterId: starter.id,
          });
        },
      },
    ];
  }, [previewTarget, copy.previewModal, isEffectiveReadOnly]);

  const openBlockPreview = useCallback(
    (block: BlockManifestView): void => {
      const currentCopy = copyRef.current;
      const title = localizedName(block.manifest.name, uiLang) || block.blockId;
      const fam = resolveBlockFamilyId(block);
      const famLabel =
        block.origin === 'project'
          ? currentCopy.blocksTab.customFamily
          : formatFamilyDisplayName(fam, currentCopy);
      const fineLabel = fineCategoryDisplayLabel(
        normalizeBlockFineCategory(block),
        currentCopy.fines,
      );
      setPreviewTarget({
        kind: 'block',
        block,
        ...(block.manifest.variants[0]?.id === undefined
          ? {}
          : { initialVariantId: block.manifest.variants[0].id }),
        itemKey: resolveBlockItemKey(block),
        title,
        subtitle: `${famLabel} · ${fineLabel}`,
      });
    },
    [uiLang],
  );

  const handleAddBlockToPage = useCallback(
    (block: BlockManifestView, itemKey: string, title: string, variantId: string): void => {
      setPickerState({
        open: true,
        mode: 'add-block',
        itemKey,
        targetName: title,
        block,
        variantId,
      });
    },
    [],
  );

  const openCompositionPreview = (comp: CompositionView): void => {
    const title = localizedName(comp.recipe.name, uiLang) || comp.compositionId;
    const fam = comp.family?.id ?? 'swiss-editorial';
    const famLabel = formatFamilyDisplayName(fam, copy);
    setPreviewTarget({
      kind: 'composition',
      composition: comp,
      itemKey: resolveCompositionItemKey(comp),
      title,
      subtitle: `${famLabel} · ${copy.pagesTab.blocksCount.replace(
        '{count}',
        String(comp.recipe.entries.length),
      )}`,
    });
  };

  const openStarterPreview = (starter: SiteTemplateSummaryView): void => {
    const title = pickLocalizedText(starter.name, uiLang, { sourceLocale: 'zh-CN' }) || starter.id;
    const famLabel = formatFamilyDisplayName(starter.styleFamilyId, copy);
    setPreviewTarget({
      kind: 'starter',
      starter,
      title,
      subtitle: `${famLabel} · ${copy.sitesTab.pagesCount.replace(
        '{count}',
        String(starter.pageCount),
      )}`,
    });
  };

  const renderBlockCard = (block: BlockManifestView, colWidth = 420): ReactElement => {
    const itemKey = resolveBlockItemKey(block);
    return (
      <TemplateBlockCard
        key={itemKey}
        block={block}
        itemKey={itemKey}
        columnWidth={colWidth}
        tone={tone}
        uiLang={uiLang}
        isFav={favoriteSet.has(itemKey)}
        isEffectiveReadOnly={isEffectiveReadOnly}
        client={client}
        copy={copy}
        onPreview={openBlockPreview}
        onToggleFavorite={handleToggleFavorite}
        onAddBlock={handleAddBlockToPage}
      />
    );
  };

  const renderCompositionCard = (comp: CompositionView, colWidth: number): ReactElement => {
    const itemKey = resolveCompositionItemKey(comp);
    const title = localizedName(comp.recipe.name, uiLang) || comp.compositionId;
    const fam = comp.family?.id ?? 'swiss-editorial';
    const famLabel = formatFamilyDisplayName(fam, copy);
    const sizes = getCompositionStackSizes(comp, blockLookup, tone);
    const metrics = computeCompositionStackMetrics(sizes, colWidth, 1.3);
    const isFav = favoriteSet.has(itemKey);
    const isNonZhThumb = uiLang === 'en' || uiLang === 'ja';

    return (
      <article
        key={itemKey}
        className="tl-card tl-comp-card"
        data-psb={`tpl-comp-card-${comp.compositionId}`}
      >
        <div
          className={`tl-comp-stage is-${tone}`}
          data-locale={uiLang}
          data-thumb-source={isNonZhThumb ? 'prebaked-static' : undefined}
          style={{
            height: `${metrics.displayHeight}px`,
            maxHeight: `${Math.round(colWidth * 1.3)}px`,
          }}
        >
          <button
            type="button"
            className="tl-stage-trigger"
            aria-label={`${copy.pagesTab.previewButton} ${title}`}
            onClick={() => openCompositionPreview(comp)}
          >
            <div className="tl-comp-stack">
              {comp.recipe.entries.map((entry, idx) => {
                const block =
                  blockLookup.get(`${fam}:${entry.blockId}`) ?? blockLookup.get(entry.blockId);
                if (block === undefined) return null;
                const entryLabel = localizedName(block.manifest.name, uiLang) || entry.blockId;
                return (
                  <div key={`${entry.blockId}-${idx}`} className="tl-comp-slice">
                    <BlockThumbImage
                      block={block}
                      variantId={entry.variantId}
                      tone={tone}
                      client={client}
                      fallback={<div className="tl-thumb-fallback">{entryLabel}</div>}
                    />
                  </div>
                );
              })}
            </div>
            {metrics.clamped ? (
              <div className="tl-clamp-fade">
                <span className="tl-clamp-pill">{copy.pagesTab.clampedHint}</span>
              </div>
            ) : null}
          </button>
          <Tooltip content={isFav ? copy.blocksTab.favoriteRemove : copy.blocksTab.favoriteAdd}>
            <button
              type="button"
              className={`tl-fav-float ${isFav ? 'is-favorited' : ''}`}
              aria-label={isFav ? copy.blocksTab.favoriteRemove : copy.blocksTab.favoriteAdd}
              aria-pressed={isFav}
              data-psb={`tpl-comp-fav-${comp.compositionId}`}
              onClick={() => handleToggleFavorite(itemKey)}
            >
              <HeartIcon filled={isFav} size={16} />
            </button>
          </Tooltip>
        </div>

        <div className="tl-card-body">
          <div className="tl-card-title-row">
            <h3 className="tl-card-title">{title}</h3>
          </div>
          <div className="tl-card-meta-row">
            <span className="tl-card-meta">
              {`${famLabel} · ${copy.pagesTab.blocksCount.replace('{count}', String(comp.recipe.entries.length))}`}
            </span>
          </div>
          <div className="tl-card-actions">
            <button
              type="button"
              className="tl-btn tl-btn-ghost tl-btn-icon"
              aria-label={`${copy.pagesTab.previewButton} ${title}`}
              data-psb={`tpl-comp-preview-${comp.compositionId}`}
              onClick={() => openCompositionPreview(comp)}
            >
              <EyeIcon size={16} />
              <span>{copy.pagesTab.previewButton}</span>
            </button>
            <button
              type="button"
              className="tl-btn tl-btn-secondary"
              disabled={isEffectiveReadOnly}
              data-psb={`tpl-comp-replace-${comp.compositionId}`}
              onClick={() =>
                setPickerState({
                  open: true,
                  mode: 'replace-composition',
                  itemKey,
                  targetName: title,
                  composition: comp,
                })
              }
            >
              {copy.pagesTab.replacePageButton}
            </button>
            <button
              type="button"
              className="tl-btn tl-btn-secondary tl-btn-card-action"
              disabled={isEffectiveReadOnly}
              data-psb={`tpl-comp-create-${comp.compositionId}`}
              onClick={() =>
                setCreatePageState({
                  open: true,
                  itemKey,
                  targetName: title,
                  composition: comp,
                })
              }
            >
              {copy.pagesTab.newPageButton}
            </button>
          </div>
        </div>
      </article>
    );
  };

  // Resolve favorites & recents for Custom tab
  const favoriteItems = useMemo(() => {
    const blocks: BlockManifestView[] = [];
    const comps: CompositionView[] = [];
    for (const id of prefs.favoriteIds) {
      if (id.startsWith('block:')) {
        const match = allBlocks.find((b) => resolveBlockItemKey(b) === id);
        if (match !== undefined) blocks.push(match);
      } else if (id.startsWith('comp:')) {
        const match = allCompositions.find((c) => resolveCompositionItemKey(c) === id);
        if (match !== undefined) comps.push(match);
      }
    }
    return { blocks, comps };
  }, [prefs.favoriteIds, allBlocks, allCompositions]);

  const recentItems = useMemo(() => {
    const blocks: BlockManifestView[] = [];
    const comps: CompositionView[] = [];
    for (const id of prefs.recentIds) {
      if (id.startsWith('block:')) {
        const match = allBlocks.find((b) => resolveBlockItemKey(b) === id);
        if (match !== undefined) blocks.push(match);
      } else if (id.startsWith('comp:')) {
        const match = allCompositions.find((c) => resolveCompositionItemKey(c) === id);
        if (match !== undefined) comps.push(match);
      }
    }
    return { blocks, comps };
  }, [prefs.recentIds, allBlocks, allCompositions]);

  const activeFiltersCount =
    (familyFilter !== 'all' ? 1 : 0) +
    (majorCategory !== 'all' ? 1 : 0) +
    (fineCategory !== 'all' ? 1 : 0) +
    (photoTrait !== 'any' ? 1 : 0) +
    (blockQuery.trim() !== '' ? 1 : 0) +
    (onlyFavorites ? 1 : 0) +
    (onlyRecent ? 1 : 0);

  return (
    <section ref={pageRootRef} className="tl-page" data-psb="tpl-lib-page">
      <header className="tl-page-header">
        <div>
          <h1 className="tl-page-title">{copy.pageTitle}</h1>
        </div>
      </header>

      {isEffectiveReadOnly ? (
        <div className="tl-notice tl-notice-warn" data-psb="tpl-readonly-notice" role="status">
          {copy.readOnlyNotice}
        </div>
      ) : null}

      {statusNotice !== null ? (
        <div className="tl-notice tl-notice-success" data-psb="tpl-status-notice" role="status">
          <span>{statusNotice}</span>
          <Tooltip content={copy.pagePicker.close}>
            <button
              type="button"
              className="tl-btn tl-btn-ghost"
              aria-label={copy.pagePicker.close}
              onClick={() => setStatusNotice(null)}
            >
              <CloseIcon size={14} />
            </button>
          </Tooltip>
        </div>
      ) : null}

      {restoreError !== null ? (
        <div className="tl-notice tl-notice-error" role="alert">
          {restoreError}
        </div>
      ) : null}

      {snapshot.available ? (
        <div
          className="tl-restore-banner"
          data-psb="tpl-restore-banner"
          role="region"
          aria-label={copy.restoreBanner.title}
        >
          <div className="tl-restore-copy">
            <strong>{copy.restoreBanner.title}</strong>
            <span>
              {snapshot.mode === 'theme-only'
                ? copy.restoreBanner.modeThemeOnly
                : snapshot.mode === 'remap-blocks'
                  ? copy.restoreBanner.modeRemapBlocks
                  : copy.restoreBanner.modeRebuildStarter}
            </span>
          </div>
          <button
            type="button"
            className="tl-btn tl-btn-secondary"
            data-psb="tpl-restore-btn"
            disabled={isEffectiveReadOnly || restoring}
            onClick={() => setConfirmRestoreOpen(true)}
          >
            {restoring ? copy.restoreBanner.restoring : copy.restoreBanner.action}
          </button>
        </div>
      ) : null}

      <div className="tl-tabbar-row">
        <div
          {...topTabsFluid.railProps}
          className={`tl-tabs ${topTabsFade.className}`}
          role="tablist"
          data-psb="tpl-lib-tabs"
        >
          {topTabsFluid.indicator}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sites'}
            data-psb="tpl-lib-tab-sites"
            className={`tl-tab-btn ${activeTab === 'sites' ? 'is-active' : ''}`}
            onClick={() => handleSelectTab('sites')}
          >
            <span>{copy.tabs.sites}</span>
            <span className="tl-tab-count">{startersPayload.templates.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pages'}
            data-psb="tpl-lib-tab-pages"
            className={`tl-tab-btn ${activeTab === 'pages' ? 'is-active' : ''}`}
            onClick={() => handleSelectTab('pages')}
          >
            <span>{copy.tabs.pages}</span>
            <span className="tl-tab-count">{officialCompositions.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'blocks'}
            data-psb="tpl-lib-tab-blocks"
            className={`tl-tab-btn ${activeTab === 'blocks' ? 'is-active' : ''}`}
            onClick={() => handleSelectTab('blocks')}
          >
            <span>{copy.tabs.blocks}</span>
            <span className="tl-tab-count">{allBlocks.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'custom'}
            data-psb="tpl-lib-tab-custom"
            className={`tl-tab-btn ${activeTab === 'custom' ? 'is-active' : ''}`}
            onClick={() => handleSelectTab('custom')}
          >
            <span>{copy.tabs.custom}</span>
            <span className="tl-tab-count">{customCount}</span>
          </button>
        </div>

        <Tooltip content={tone === 'dark' ? copy.toneToggleLight : copy.toneToggleDark}>
          <button
            type="button"
            className="tl-icon-btn tl-icon-btn--framed tl-tone-toggle-btn"
            data-psb="tpl-tone-toggle"
            aria-label={tone === 'dark' ? copy.toneToggleLight : copy.toneToggleDark}
            aria-pressed={tone === 'dark'}
            onClick={() =>
              startTransition(() => {
                setToneOverride(tone === 'dark' ? 'light' : 'dark');
              })
            }
          >
            {tone === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
          </button>
        </Tooltip>
      </div>

      {copy.staticThumbNotice !== '' && activeTab !== 'custom' ? (
        <p className="tl-thumb-locale-note" data-psb="tpl-thumb-locale-note">
          {copy.staticThumbNotice}
        </p>
      ) : null}

      {loading ? (
        <div className="tl-loading" data-psb="tpl-loading" role="status">
          {copy.loading}
        </div>
      ) : loadError !== null ? (
        <div className="tl-notice tl-notice-error" data-psb="tpl-load-error" role="alert">
          <span>
            {copy.loadError}: {loadError}
          </span>
          <button
            type="button"
            className="tl-btn tl-btn-secondary"
            onClick={() => void loadCatalog()}
          >
            {copy.retry}
          </button>
        </div>
      ) : (
        <>
          {activeTab === 'sites' ? (
            <div className="tl-sites-view" data-psb="tpl-sites-panel">
              <section className="tl-section">
                <h2 className="tl-section-heading">{copy.sitesTab.stylesHeading}</h2>
                <div className="tl-families-grid">
                  {availableFamilies.map((familyId) => {
                    const famCopy = copy.families[familyId];
                    const isCurrent = familyId === currentFamilyId;
                    return (
                      <article
                        key={familyId}
                        className={`tl-family-card ${isCurrent ? 'is-current' : ''}`}
                        data-psb={`tpl-family-card-${familyId}`}
                      >
                        <div className="tl-family-preview-frame" aria-hidden="true">
                          {renderStyleFamilyPreviewSvg(familyId, tone)}
                        </div>
                        <div className="tl-family-content">
                          <div className="tl-family-card-top">
                            <h3>{formatFamilyDisplayName(familyId, copy)}</h3>
                          </div>
                          {famCopy?.summary ? (
                            <p className="tl-family-summary">{famCopy.summary}</p>
                          ) : null}
                          <div className="tl-card-actions tl-family-actions">
                            {isCurrent ? (
                              <span
                                className="tl-applied-state"
                                data-psb={`tpl-swap-family-${familyId}`}
                                aria-current="true"
                              >
                                <CheckIcon size={14} />
                                <span>{copy.sitesTab.currentStyleBadge}</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="tl-btn tl-btn-secondary tl-btn-card-action"
                                disabled={isEffectiveReadOnly}
                                data-psb={`tpl-swap-family-${familyId}`}
                                onClick={() =>
                                  setSwapState({
                                    open: true,
                                    initialTier: 'remap-blocks',
                                    initialFamilyId: familyId,
                                  })
                                }
                              >
                                {copy.sitesTab.swapStyleButton}
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>

              <section className="tl-section">
                <h2 className="tl-section-heading">{copy.sitesTab.startersHeading}</h2>
                {startersPayload.templates.length === 0 ? (
                  <div className="tl-empty-state">{copy.sitesTab.emptyStarters}</div>
                ) : (
                  <div className="tl-starters-grid" data-psb="tpl-starters-grid">
                    {startersPayload.templates.map((starter) => {
                      const starterName =
                        pickLocalizedText(starter.name, uiLang, { sourceLocale: 'zh-CN' }) ||
                        starter.id;
                      const starterDesc = pickLocalizedText(starter.description, uiLang, {
                        sourceLocale: 'zh-CN',
                      });
                      const famName = formatFamilyDisplayName(starter.styleFamilyId, copy);
                      const homePage =
                        starter.pages.find((p) => p.kind === 'home') ?? starter.pages[0];
                      const previewIds = (homePage?.blockIds ?? []).slice(0, 3);
                      const starterTone = resolveSitePreviewTone(starter.defaultTheme.palette);

                      return (
                        <article
                          key={starter.id}
                          className="tl-card tl-starter-card"
                          data-psb={`tpl-starter-card-${starter.id}`}
                        >
                          <button
                            type="button"
                            className={`tl-starter-collage is-${starterTone}`}
                            aria-label={`${copy.sitesTab.previewButton} ${starterName}`}
                            onClick={() => openStarterPreview(starter)}
                          >
                            <div className="tl-comp-stack">
                              {previewIds.map((blockId, idx) => {
                                const block =
                                  blockLookup.get(`${starter.styleFamilyId}:${blockId}`) ??
                                  blockLookup.get(blockId);
                                if (block === undefined) return null;
                                const entryLabel =
                                  localizedName(block.manifest.name, uiLang) || blockId;
                                return (
                                  <div key={`${blockId}-${idx}`} className="tl-comp-slice">
                                    <BlockThumbImage
                                      block={block}
                                      tone={starterTone}
                                      client={client}
                                      fallback={
                                        <div className="tl-thumb-fallback">{entryLabel}</div>
                                      }
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          </button>

                          <div className="tl-card-body">
                            <h3 className="tl-card-title">{starterName}</h3>
                            {starterDesc !== '' ? (
                              <p className="tl-card-desc">{starterDesc}</p>
                            ) : null}
                            <div className="tl-card-meta-row">
                              <span className="tl-card-meta">
                                {`${famName} · ${copy.sitesTab.pagesCount.replace(
                                  '{count}',
                                  String(starter.pageCount),
                                )}`}
                              </span>
                            </div>
                            <div className="tl-card-actions">
                              <button
                                type="button"
                                className="tl-btn tl-btn-ghost tl-btn-icon"
                                data-psb={`tpl-starter-preview-${starter.id}`}
                                onClick={() => openStarterPreview(starter)}
                              >
                                <EyeIcon size={16} />
                                <span>{copy.sitesTab.previewButton}</span>
                              </button>
                              <button
                                type="button"
                                className="tl-btn tl-btn-secondary tl-btn-card-action"
                                disabled={isEffectiveReadOnly}
                                data-psb={`tpl-starter-apply-${starter.id}`}
                                onClick={() =>
                                  setSwapState({
                                    open: true,
                                    initialTier: 'rebuild-starter',
                                    initialStarterId: starter.id,
                                  })
                                }
                              >
                                {copy.sitesTab.applyStarterButton}
                              </button>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {activeTab === 'pages' ? (
            <div className="tl-pages-view" data-psb="tpl-pages-panel">
              <div className="tl-facet-panel">
                <div className="tl-facet-row">
                  <span className="tl-facet-label">{copy.pagesTab.familyLabel}</span>
                  <div {...pagesFamilyFluid.railProps} className="tl-pill-row">
                    {pagesFamilyFluid.indicator}
                    <button
                      type="button"
                      className={`tl-facet-pill ${compFamilyFilter === 'all' ? 'is-active' : ''}`}
                      onClick={() => startTransition(() => setCompFamilyFilter('all'))}
                    >
                      {copy.blocksTab.allFamilies}
                    </button>
                    {availableFamilies.map((famId) => (
                      <button
                        key={famId}
                        type="button"
                        className={`tl-facet-pill ${compFamilyFilter === famId ? 'is-active' : ''}`}
                        onClick={() => startTransition(() => setCompFamilyFilter(famId))}
                      >
                        {formatFamilyDisplayName(famId, copy)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="tl-facet-row">
                  <span className="tl-facet-label">{copy.blocksTab.searchRowLabel}</span>
                  <div className="tl-search-inline">
                    <SearchIcon className="tl-search-icon" size={14} />
                    <input
                      type="search"
                      className="tl-search-input"
                      data-psb="tpl-pages-search"
                      placeholder={copy.pagesTab.searchPlaceholder}
                      value={compQuery}
                      onChange={(event) => setCompQuery(event.target.value)}
                    />
                    {compFamilyFilter !== 'all' || compQuery !== '' ? (
                      <button
                        type="button"
                        className="tl-btn tl-btn-secondary"
                        onClick={() => {
                          setCompFamilyFilter('all');
                          setCompQuery('');
                        }}
                      >
                        {copy.pagesTab.clearFilters}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              {filteredCompositions.length === 0 ? (
                <div className="tl-empty-state">
                  <p>{copy.pagesTab.empty}</p>
                  <button
                    type="button"
                    className="tl-btn tl-btn-secondary"
                    onClick={() => {
                      setCompFamilyFilter('all');
                      setCompQuery('');
                    }}
                  >
                    {copy.pagesTab.clearFilters}
                  </button>
                </div>
              ) : (
                <div
                  ref={compsMasonryRef}
                  className="tl-masonry"
                  data-psb="tpl-compositions-masonry"
                  data-cols={compGeometry.columns}
                >
                  {compColumns.map((col, colIdx) => (
                    <div key={colIdx} className="tl-masonry-col">
                      {col.map((comp) => renderCompositionCard(comp, compGeometry.columnWidth))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {activeTab === 'blocks' ? (
            <div className="tl-blocks-view" data-psb="tpl-blocks-panel">
              <div className="tl-facet-shell" data-psb="tpl-facet-panel">
                <div className="tl-facet-top-bar">
                  <div className="tl-search-inline tl-search-inline-grow">
                    <SearchIcon className="tl-search-icon" size={14} />
                    <input
                      type="search"
                      className="tl-search-input"
                      data-psb="tpl-search-input"
                      aria-label={copy.blocksTab.searchRowLabel}
                      placeholder={copy.blocksTab.searchPlaceholder}
                      value={blockQuery}
                      onChange={(event) => {
                        setBlockQuery(event.target.value);
                      }}
                    />
                    <div className="tl-hot-terms">
                      <span className="tl-hot-label">{copy.blocksTab.hotLabel}</span>
                      {copy.blocksTab.hotTerms.map((term) => (
                        <button
                          key={term}
                          type="button"
                          className={`tl-facet-pill ${blockQuery === term ? 'is-active' : ''}`}
                          onClick={() => {
                            startTransition(() => {
                              setBlockQuery(blockQuery === term ? '' : term);
                            });
                          }}
                        >
                          {term}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="tl-facet-summary-actions">
                    <span className="tl-result-count" data-psb="tpl-result-count">
                      {copy.blocksTab.resultCount.replace('{count}', String(filteredBlocks.length))}
                    </span>
                    {activeFiltersCount > 0 ? (
                      <button
                        type="button"
                        className="tl-btn tl-btn-secondary"
                        data-psb="tpl-clear-filters"
                        onClick={resetBlockFilters}
                      >
                        {copy.blocksTab.clearFilters}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="tl-btn tl-btn-secondary"
                      data-psb="tpl-facet-toggle"
                      aria-expanded={facetsExpanded}
                      onClick={() => setFacetsExpanded((prev) => !prev)}
                    >
                      <FilterIcon size={14} />
                      <span>
                        {facetsExpanded
                          ? copy.blocksTab.collapseFilters
                          : copy.blocksTab.expandFilters}
                      </span>
                    </button>
                  </div>
                </div>

                {facetsExpanded ? (
                  <div className="tl-facet-matrix">
                    <div className="tl-facet-row">
                      <span className="tl-facet-label">{copy.blocksTab.familyRowLabel}</span>
                      <div {...blocksFamilyFluid.railProps} className="tl-pill-row">
                        {blocksFamilyFluid.indicator}
                        <button
                          type="button"
                          className={`tl-facet-pill ${familyFilter === 'all' ? 'is-active' : ''}`}
                          data-psb="tpl-family-all"
                          onClick={() => {
                            startTransition(() => {
                              setFamilyFilter('all');
                              setFineCategory('all');
                            });
                          }}
                        >
                          {copy.blocksTab.allFamilies}
                        </button>
                        {availableFamilies.map((famId) => (
                          <button
                            key={famId}
                            type="button"
                            className={`tl-facet-pill ${familyFilter === famId ? 'is-active' : ''}`}
                            data-psb={`tpl-family-${famId}`}
                            onClick={() => {
                              startTransition(() => {
                                setFamilyFilter(famId);
                                setFineCategory('all');
                              });
                            }}
                          >
                            {formatFamilyDisplayName(famId, copy)}
                          </button>
                        ))}
                        {projectBlocks.length > 0 ? (
                          <button
                            type="button"
                            className={`tl-facet-pill ${familyFilter === 'custom' ? 'is-active' : ''}`}
                            data-psb="tpl-family-custom"
                            onClick={() => {
                              startTransition(() => {
                                setFamilyFilter('custom');
                                setFineCategory('all');
                              });
                            }}
                          >
                            {copy.blocksTab.customFamily} ({projectBlocks.length})
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <div className="tl-facet-row">
                      <span className="tl-facet-label">{copy.blocksTab.majorRowLabel}</span>
                      <div {...blocksMajorFluid.railProps} className="tl-pill-row">
                        {blocksMajorFluid.indicator}
                        {MAJOR_BLOCK_CATEGORIES.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            className={`tl-facet-pill ${majorCategory === cat ? 'is-active' : ''}`}
                            data-psb={`tpl-major-${cat}`}
                            onClick={() => {
                              startTransition(() => {
                                setMajorCategory(cat);
                                setFineCategory('all');
                              });
                            }}
                          >
                            <span>{copy.majors[cat]}</span>
                            <span className="tl-pill-count">{majorCounts[cat]}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <ExpandableFacetRow
                      label={copy.blocksTab.fineRowLabel}
                      expandLabel={copy.blocksTab.expandRow}
                      collapseLabel={copy.blocksTab.collapseRow}
                      rowDataPsb="tpl-fine-row"
                      toggleDataPsb="tpl-fine-expand-toggle"
                      measureKey={`${uiLang}:${familyFilter}:${majorCategory}:${fineOptions.length}`}
                      activeKey={fineCategory}
                    >
                      <button
                        type="button"
                        className={`tl-facet-pill ${fineCategory === 'all' ? 'is-active' : ''}`}
                        data-psb="tpl-fine-all"
                        onClick={() => {
                          startTransition(() => {
                            setFineCategory('all');
                          });
                        }}
                      >
                        {copy.majors.all}
                      </button>
                      {fineOptions.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`tl-facet-pill ${fineCategory === opt.id ? 'is-active' : ''}`}
                          data-psb={`tpl-fine-${opt.id}`}
                          onClick={() => {
                            startTransition(() => {
                              setFineCategory(opt.id);
                            });
                          }}
                        >
                          <span>{opt.label}</span>
                          <span className="tl-pill-count">{opt.count}</span>
                        </button>
                      ))}
                    </ExpandableFacetRow>

                    <ExpandableFacetRow
                      label={copy.blocksTab.traitRowLabel}
                      expandLabel={copy.blocksTab.expandRow}
                      collapseLabel={copy.blocksTab.collapseRow}
                      rowDataPsb="tpl-trait-row"
                      toggleDataPsb="tpl-trait-expand-toggle"
                      measureKey={`${uiLang}:${prefs.favoriteIds.length}:${prefs.recentIds.length}`}
                      activeKey={`${photoTrait}:${onlyFavorites ? '1' : '0'}:${onlyRecent ? '1' : '0'}`}
                      fluidActiveKey={photoTrait}
                      activeSelector='[data-psb^="tpl-trait-"].is-active'
                    >
                      {PHOTO_TRAITS.map((trait) => (
                        <button
                          key={trait}
                          type="button"
                          className={`tl-facet-pill ${photoTrait === trait ? 'is-active' : ''}`}
                          data-psb={`tpl-trait-${trait}`}
                          onClick={() => {
                            startTransition(() => {
                              setPhotoTrait(trait);
                            });
                          }}
                        >
                          {copy.traits[trait]}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={`tl-facet-pill ${onlyFavorites ? 'is-active' : ''}`}
                        data-psb="tpl-filter-favorites"
                        onClick={() => {
                          startTransition(() => {
                            setOnlyFavorites((prev) => !prev);
                          });
                        }}
                      >
                        {copy.blocksTab.favoritesChip} ({prefs.favoriteIds.length})
                      </button>
                      <button
                        type="button"
                        className={`tl-facet-pill ${onlyRecent ? 'is-active' : ''}`}
                        data-psb="tpl-filter-recent"
                        onClick={() => {
                          startTransition(() => {
                            setOnlyRecent((prev) => !prev);
                          });
                        }}
                      >
                        {copy.blocksTab.recentChip} ({prefs.recentIds.length})
                      </button>
                    </ExpandableFacetRow>
                  </div>
                ) : null}
              </div>

              {filteredBlocks.length === 0 ? (
                <div className="tl-empty-state" data-psb="tpl-blocks-empty">
                  <p>{copy.blocksTab.empty}</p>
                  <button
                    type="button"
                    className="tl-btn tl-btn-secondary"
                    onClick={resetBlockFilters}
                  >
                    {copy.blocksTab.clearFilters}
                  </button>
                </div>
              ) : (
                <TemplateBlocksMasonry
                  filteredBlocks={filteredBlocks}
                  resetKey={blocksResetKey}
                  tone={tone}
                  uiLang={uiLang}
                  favoriteSet={favoriteSet}
                  isEffectiveReadOnly={isEffectiveReadOnly}
                  client={client}
                  copy={copy}
                  onPreview={openBlockPreview}
                  onToggleFavorite={handleToggleFavorite}
                  onAddBlock={handleAddBlockToPage}
                />
              )}
            </div>
          ) : null}

          {activeTab === 'custom' ? (
            <div className="tl-custom-view" data-psb="tpl-custom-panel">
              <section className="tl-section">
                <h2 className="tl-section-heading">{copy.customTab.customBlocksHeading}</h2>
                {projectBlocks.length === 0 ? (
                  <div className="tl-empty-state">{copy.customTab.customBlocksEmpty}</div>
                ) : (
                  <div className="tl-custom-grid">
                    {projectBlocks.map((block) => renderBlockCard(block))}
                  </div>
                )}
              </section>

              <section className="tl-section">
                <h2 className="tl-section-heading">{copy.customTab.savedCompositionsHeading}</h2>
                {userCompositions.length === 0 ? (
                  <div className="tl-empty-state">{copy.customTab.savedCompositionsEmpty}</div>
                ) : (
                  <div className="tl-custom-grid">
                    {userCompositions.map((comp) => renderCompositionCard(comp, 420))}
                  </div>
                )}
              </section>

              <section className="tl-section">
                <h2 className="tl-section-heading">{copy.customTab.favoritesHeading}</h2>
                {favoriteItems.blocks.length === 0 && favoriteItems.comps.length === 0 ? (
                  <div className="tl-empty-state">{copy.customTab.favoritesEmpty}</div>
                ) : (
                  <div className="tl-custom-grid">
                    {favoriteItems.comps.map((comp) => renderCompositionCard(comp, 420))}
                    {favoriteItems.blocks.map((block) => renderBlockCard(block))}
                  </div>
                )}
              </section>

              <section className="tl-section">
                <h2 className="tl-section-heading">{copy.customTab.recentHeading}</h2>
                {recentItems.blocks.length === 0 && recentItems.comps.length === 0 ? (
                  <div className="tl-empty-state">{copy.customTab.recentEmpty}</div>
                ) : (
                  <div className="tl-custom-grid">
                    {recentItems.comps.map((comp) => renderCompositionCard(comp, 420))}
                    {recentItems.blocks.map((block) => renderBlockCard(block))}
                  </div>
                )}
              </section>
            </div>
          ) : null}
        </>
      )}

      {showBackToTop ? (
        <button
          type="button"
          className="tl-back-to-top"
          data-psb="tpl-back-to-top"
          aria-label={copy.backToTop}
          onClick={scrollToTop}
        >
          <ArrowUpIcon size={14} /> {copy.backToTop}
        </button>
      ) : null}

      <DevicePreviewModal
        open={previewTarget !== null}
        target={previewTarget}
        tone={tone}
        locale={project.site.sourceLocale}
        {...(siteButtonKit !== undefined ? { buttonKit: siteButtonKit } : {})}
        isFavorite={
          previewTarget !== null && previewTarget.kind !== 'starter'
            ? favoriteSet.has(previewTarget.itemKey)
            : false
        }
        onToggleFavorite={handleToggleFavorite}
        copy={copy}
        onClose={() => setPreviewTarget(null)}
        primaryActions={previewPrimaryActions}
      />

      <TargetPagePickerModal
        open={pickerState.open}
        mode={pickerState.open ? pickerState.mode : 'add-block'}
        targetName={pickerState.open ? pickerState.targetName : ''}
        {...(pickerState.open && pickerState.mode === 'add-block'
          ? { targetBlock: pickerState.block, variantId: pickerState.variantId }
          : {})}
        {...(pickerState.open && pickerState.mode === 'replace-composition'
          ? { targetComposition: pickerState.composition }
          : {})}
        allBlocks={allBlocks}
        pages={pages}
        sourceLocale={project.site.sourceLocale}
        client={client}
        copy={copy}
        onClose={() => setPickerState({ open: false })}
        onApplied={() => {
          if (pickerState.open) {
            handleRecordRecent(pickerState.itemKey);
          }
          onRefreshState();
        }}
        onRequestCreatePage={() => {
          if (!pickerState.open) return;
          if (pickerState.mode === 'add-block') {
            setCreatePageState({
              open: true,
              itemKey: pickerState.itemKey,
              targetName: pickerState.targetName,
              block: pickerState.block,
              variantId: pickerState.variantId,
            });
          } else {
            setCreatePageState({
              open: true,
              itemKey: pickerState.itemKey,
              targetName: pickerState.targetName,
              composition: pickerState.composition,
            });
          }
        }}
        onOpenPage={onOpenPage}
      />

      <CreatePageFromTemplateModal
        open={createPageState.open}
        targetName={createPageState.open ? createPageState.targetName : ''}
        {...(createPageState.open && createPageState.block !== undefined
          ? { targetBlock: createPageState.block }
          : {})}
        {...(createPageState.open && createPageState.variantId !== undefined
          ? { variantId: createPageState.variantId }
          : {})}
        {...(createPageState.open && createPageState.composition !== undefined
          ? { targetComposition: createPageState.composition }
          : {})}
        allBlocks={allBlocks}
        pages={pages}
        addresses={project.addresses}
        sourceLocale={project.site.sourceLocale}
        client={client}
        copy={copy}
        onClose={() => setCreatePageState({ open: false })}
        onCreated={(newPageId) => {
          if (createPageState.open) {
            handleRecordRecent(createPageState.itemKey);
          }
          setCreatePageState({ open: false });
          onRefreshState();
          onOpenPage(newPageId);
        }}
      />

      <StyleSwapDialog
        open={swapState.open}
        initialTier={swapState.open ? swapState.initialTier : 'theme-only'}
        {...(swapState.open && swapState.initialFamilyId !== undefined
          ? { initialFamilyId: swapState.initialFamilyId }
          : {})}
        {...(swapState.open && swapState.initialStarterId !== undefined
          ? { initialStarterId: swapState.initialStarterId }
          : {})}
        currentFamilyId={currentFamilyId}
        currentTheme={project.site.theme}
        availableFamilies={availableFamilies}
        starters={startersPayload.templates}
        uiLang={uiLang}
        client={client}
        copy={copy}
        readOnly={isEffectiveReadOnly}
        onClose={() => setSwapState({ open: false })}
        onPreviewStarter={(starter) => openStarterPreview(starter)}
        onSwapped={refreshSnapshotAndState}
      />

      <ConfirmDialog
        open={confirmRestoreOpen}
        title={copy.restoreBanner.confirmTitle}
        message={copy.restoreBanner.confirmMessage}
        confirmLabel={copy.restoreBanner.confirmOk}
        cancelLabel={copy.restoreBanner.confirmCancel}
        pending={restoring}
        pendingLabel={copy.restoreBanner.restoring}
        onConfirm={() => void executeRestore()}
        onCancel={() => setConfirmRestoreOpen(false)}
      />
    </section>
  );
}
