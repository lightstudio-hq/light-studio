/**
 * Figma 式页面编辑器（1:1 对齐原型 `#view-editor`）：
 * - 顶栏 3 槽投影（`TopbarPortal`: left / center / rightSave），彻底拆除旧 subbar 与页内标题栏；
 * - 左栏 `.editor-left`（`页面` / `大纲` / `板块` / `合集` 4 页签 + 收起按钮）；
 * - 中央舞台 `.editor-stage`（委托 `DevicePreviewCanvas`，支持桌面/平板/手机切换与预览模式）；
 * - 右栏 `.editor-right`（`板块` / `页面` / `外观` 3 页签 + 收起按钮，承载阶段 4 完整能力）；
 * - 统一复用的 `DevicePreviewModal`、`StyleSwapDialog` 与 `#new-page-modal` 弹窗；
 * - 窄屏 `<1200px` 下左右栏降为滑出抽屉 + 遮罩，全工作区高度吃满 `.psb-workspace` 且零横向溢出；
 * - SSR 安全、`exactOptionalPropertyTypes: true`、`.lock` 只读保护。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { Binding, BlockInstance, PageLayout } from '@psb/core-schema';
import { pickLocalizedText } from '@psb/i18n';
import {
  AddressInput,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  BlocksIcon,
  ChevronDownIcon,
  CloseIcon,
  ConfirmDialog,
  DesktopIcon,
  EditViewIcon,
  ESCAPE_LAYER_PRIORITY,
  EyeIcon,
  EyeOffIcon,
  FlowBoardIcon,
  HeartIcon,
  HomeIcon,
  InlineAlert,
  LinkIcon,
  MobileIcon,
  NavAddIcon,
  NavRemoveIcon,
  PaletteIcon,
  PanelLeftIcon,
  PanelRightIcon,
  ReadOnlyBanner,
  RedoIcon,
  Select,
  Switch,
  TabletIcon,
  TrashIcon,
  UndoIcon,
  useEscapeLayer,
  useFluidTabIndicator,
} from '@psb/ui-kit';
import type {
  AppDiagnostic,
  CollectionSummaryView,
  ErrorKind,
  Localized,
  PageHeadingModeView,
  PageSummaryView,
  ProjectView,
  SiteTemplateSummaryView,
  SiteThemeView,
  SiteView,
} from '../../data/types.js';
import type { StudioClient } from '../../data/client.js';
import {
  BEFORE_ROUTE_CHANGE,
  pageEditorHash,
  pagesBoardHash,
  routeToHash,
  templateLibraryHash,
} from '../../app/router.js';
import {
  errorKindLabels,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
} from '../../app/messages.js';
import { diagnosticMessage } from '../../data/mapping.js';
import { SiteThemePanel } from '../../components/SiteThemePanel.js';
import { localeDisplayName } from '../../components/site-locales-model.js';
import {
  DevicePreviewModal,
  type DevicePreviewAction,
  type DevicePreviewTarget,
} from '../template-library/DevicePreviewModal.js';
import { StyleSwapDialog } from '../template-library/StyleSwapDialog.js';
import {
  getBlockThumbDimensions,
  resolveBlockItemKey,
  resolveCompositionItemKey,
} from '../template-library/template-filters.js';
import { getTemplateLibraryCopy } from '../template-library/template-library-messages.js';
import {
  loadTemplatePrefs,
  recordRecentId,
  saveTemplatePrefs,
  toggleFavoriteId,
  type TemplateLibraryPrefs,
} from '../template-library/template-prefs.js';
import {
  addressIssue,
  hasAddressPrefixIssue,
  isTitleValid,
  slugifyTitle,
} from '../page-create/page-create-model.js';
import type { AddressIssue, CreatePageKind } from '../page-create/page-create-model.js';
import {
  canOfferDeletePage,
  canOfferSetHome,
  orderPagesAsTree,
  partitionPages1Plus2,
} from '../../routes/pages-page-model.js';
import { BlockInspector } from './BlockInspector.js';
import type { BindingOptions } from './BlockInspector.js';
import { CompositionPicker } from './CompositionPicker.js';
import { DevicePreviewCanvas } from './DevicePreviewCanvas.js';
import type { PreviewDeviceMode } from './DevicePreviewCanvas.js';
import { TopbarPortal } from './TopbarPortal.js';
import {
  appendBlock,
  blockCatalogKey,
  catalogBlockForInstance,
  installComposition,
  moveBlock,
  newBlockId,
  replaceBlock,
  resolveCollectionWorkIds,
  updateBlockBinding,
} from './block-editor-model.js';
import type { BlockManifestView, CompositionView } from './block-editor-model.js';
import { blockText, friendlyFieldLabel, localizedName } from './block-editor-messages.js';
import { boardText, formatBoardMsg } from './board-messages.js';
import {
  MAJOR_BLOCK_CATEGORIES,
  blockMatchesSearchQuery,
  buildFineCategoryOptions,
  classifyBlockMajorCategory,
  countMajorBlockCategories,
  fineCategoryDisplayLabel,
  normalizeBlockFineCategory,
  resolveSitePreviewTone,
  type MajorBlockCategory,
} from './block-catalog-filter.js';
import { BlockThumbImage } from './BlockThumbImage.js';
import { isPageDirty, pageSubtreeIds, siblingSwapOrder } from './page-editor-model.js';
import type { PageDraft } from './page-editor-model.js';
import type {
  PageEditorViewState,
  PagePreviewState,
  PageSettingsWriteResult,
} from './PageEditorView.js';

export type BuilderDeviceWidth = PreviewDeviceMode;
export type LeftEditorTab = 'pages' | 'outline' | 'blocks' | 'collections';
export type InspectorTabId = 'block' | 'page' | 'theme';

type FamilyFilter = string;

const LIBRARY_BATCH_SIZE = 24;
const SEARCH_DEBOUNCE_MS = 160;

export interface DuplicatePageResult {
  readonly ok: boolean;
  readonly id?: string;
  readonly errorKind?: ErrorKind;
}

export interface BlockEditorViewProps {
  readonly state: Extract<PageEditorViewState, { status: 'ready' }>;
  readonly options: Omit<BindingOptions, 'blocks'>;
  readonly sourceLocale?: string;
  readonly editLocale?: string;
  readonly onEditLocaleChange?: (locale: string) => void;
  readonly blocks: readonly BlockManifestView[];
  readonly compositions: readonly CompositionView[];
  readonly diagnostics?: readonly AppDiagnostic[];
  readonly projectBlockDiagnostics?: readonly AppDiagnostic[];
  readonly catalogStatus: 'loading' | 'ready' | 'failed';
  readonly onDraftChange: (draft: PageDraft) => void;
  readonly onSave: () => void;
  readonly onBuild: () => void;
  readonly preview?: ReactElement;
  readonly previewState?: PagePreviewState;
  readonly previewLocale?: string;
  readonly onPreviewLocaleChange?: (locale: string) => void;
  readonly previewAddress?: string;
  readonly onOpenPreviewWindow?: (url: string) => void;
  readonly onExport?: (name: string) => Promise<boolean>;
  readonly styleFamily?: Readonly<{ id: string; version: string; digest: string }>;
  readonly siteTheme?: SiteThemeView;
  readonly siteThemeDirty?: boolean;
  readonly onSiteThemeChange?: (next: SiteThemeView) => void;
  readonly locales?: readonly string[];
  readonly onIntroLocaleChange?: (locale: string, text: string) => void;
  readonly pageAddresses?: Readonly<Record<string, string>>;
  readonly allAddresses?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly onPageStructureChange?: (
    input: Readonly<{ parentId?: string | null; order?: number }>,
  ) => Promise<PageSettingsWriteResult>;
  readonly onPageAddressSave?: (
    locale: string,
    address: string,
  ) => Promise<PageSettingsWriteResult>;
  readonly building?: boolean;
  readonly buildFailed?: boolean;
  readonly viewportNarrow?: boolean;
  readonly fallbackDigests?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly client?: StudioClient;
  readonly schemaVersion?: number;
  readonly navigation?: ProjectView['navigation'];
  readonly site?: SiteView;
  readonly readOnly?: boolean;
  readonly onDeletePage?: (pageId: string) => Promise<boolean | string>;
  readonly onDuplicatePage?: () => Promise<DuplicatePageResult>;
  readonly onSetHomePage?: (pageId: string) => Promise<boolean | string>;
  readonly onToggleNav?: (page: PageSummaryView, putInNav: boolean) => Promise<void | string>;
  readonly onSiteFooterSave?: (footer: Localized<string>) => Promise<boolean>;
  readonly onPagesUpdated?: () => void;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly initialLeftTab?: LeftEditorTab;
  readonly previewMode?: boolean;
  readonly onPreviewModeChange?: (next: boolean) => void;
  readonly routeHistory?: readonly Readonly<{ pageId: string; title: string }>[];
  readonly onRouteHistoryChange?: (
    next: readonly Readonly<{ pageId: string; title: string }>[],
  ) => void;
  readonly footerDraftOverrides?: Readonly<Record<string, string>>;
  readonly onFooterDraftOverridesChange?: (next: Record<string, string>) => void;
}

import { EDITOR_COPY } from './block-editor-copy.js';

function initialNarrowViewport(prop?: boolean): boolean {
  if (prop !== undefined) return prop;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(max-width: 1199px)').matches;
  }
  return false;
}

function blockFamilyGroup(block: BlockManifestView): string {
  if (block.origin === 'project') return 'project';
  const fam = block.family?.id ?? block.manifest.styleFamilyId;
  return fam && fam.trim() !== '' ? fam : 'other';
}

function bindingReferencesEntity(binding: Binding | undefined, entityId: string): boolean {
  if (binding === undefined || entityId === '') return false;
  if (binding.type === 'works') return binding.workIds.includes(entityId);
  if (binding.type === 'assets') return binding.assetIds.includes(entityId);
  if (binding.type === 'collection') return binding.collectionId === entityId;
  if (binding.type === 'links') {
    return binding.entries.some((entry) => {
      if (entry.target.type === 'page') return entry.target.pageId === entityId;
      if (entry.target.type === 'work') return entry.target.workId === entityId;
      if (entry.target.type === 'block-anchor') {
        return entry.target.pageId === entityId || entry.target.instanceId === entityId;
      }
      return false;
    });
  }
  return false;
}

function resolveDiagnosticInstanceId(
  diagnostic: AppDiagnostic,
  blocks: readonly BlockInstance[],
): string | undefined {
  const rawInstanceId = diagnostic.params['instanceId'];
  if (typeof rawInstanceId === 'string' && blocks.some((b) => b.instanceId === rawInstanceId)) {
    return rawInstanceId;
  }
  const rawBlockId = diagnostic.params['blockId'];
  if (typeof rawBlockId !== 'string') return undefined;
  const candidates = blocks.filter((b) => b.blockId === rawBlockId);
  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0]?.instanceId;
  const inputName = diagnostic.params['inputName'];
  if (diagnostic.code === 'block.binding_missing' && typeof inputName === 'string') {
    const kind = diagnostic.params['kind'];
    const entityId = diagnostic.params['entityId'];
    if (kind === 'binding') {
      const unbound = candidates.find(
        (b) => b.source !== 'system' && b.bindings[inputName] === undefined,
      );
      if (unbound !== undefined) return unbound.instanceId;
    } else if (typeof entityId === 'string' && entityId !== '') {
      const matched = candidates.find(
        (b) => b.source !== 'system' && bindingReferencesEntity(b.bindings[inputName], entityId),
      );
      if (matched !== undefined) return matched.instanceId;
    }
  }
  return candidates[0]?.instanceId;
}

function renderBlockSchematicSvg(block: BlockManifestView, compact = false): ReactElement {
  const bucket = classifyBlockMajorCategory(block);
  const accent = 'var(--gold, var(--psb-accent))';
  const ink = 'var(--text, var(--psb-text))';
  const muted = 'var(--line-strong, var(--psb-line-strong))';
  const fillSoft = 'var(--surface-highest, var(--psb-surface-raised))';
  const cls = compact ? 'psb-outline-schematic' : 'psb-block-schematic';

  if (bucket === 'opening') {
    return (
      <svg aria-hidden="true" className={cls} fill="none" viewBox="0 0 160 90">
        <rect fill={fillSoft} height="74" rx="4" stroke={muted} width="144" x="8" y="8" />
        <rect fill={ink} height="9" rx="2" width="64" x="18" y="24" />
        <rect fill={muted} height="4.5" rx="1.5" width="46" x="18" y="39" />
        <rect fill={accent} height="8" rx="3" width="30" x="18" y="52" />
        <rect height="54" rx="3" stroke={muted} strokeWidth="1.4" width="48" x="94" y="18" />
      </svg>
    );
  }
  if (bucket === 'gallery') {
    return (
      <svg aria-hidden="true" className={cls} fill="none" viewBox="0 0 160 90">
        <rect fill={fillSoft} height="54" rx="3" stroke={muted} width="42" x="10" y="14" />
        <rect fill={fillSoft} height="54" rx="3" stroke={muted} width="42" x="59" y="14" />
        <rect fill={fillSoft} height="54" rx="3" stroke={accent} width="42" x="108" y="14" />
        <rect fill={muted} height="3.5" rx="1.5" width="30" x="10" y="74" />
        <rect fill={muted} height="3.5" rx="1.5" width="30" x="59" y="74" />
      </svg>
    );
  }
  if (bucket === 'detail') {
    return (
      <svg aria-hidden="true" className={cls} fill="none" viewBox="0 0 160 90">
        <rect fill={ink} height="7" rx="1.5" width="58" x="12" y="18" />
        <rect fill={muted} height="4" rx="1.5" width="84" x="12" y="32" />
        <rect fill={accent} height="14" rx="3" width="40" x="12" y="48" />
        <rect height="14" rx="3" stroke={muted} width="40" x="58" y="48" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" className={cls} fill="none" viewBox="0 0 160 90">
      <rect fill={accent} height="6" rx="1.5" width="44" x="12" y="14" />
      <rect fill={fillSoft} height="24" rx="3" stroke={muted} width="136" x="12" y="26" />
      <rect fill={muted} height="4" rx="1.5" width="98" x="12" y="58" />
      <rect fill={muted} height="4" rx="1.5" width="72" x="12" y="68" />
    </svg>
  );
}

interface CollectionTreeItem {
  readonly collection: CollectionSummaryView;
  readonly depth: number;
}

function orderCollectionsAsTree(
  collections: readonly CollectionSummaryView[],
): readonly CollectionTreeItem[] {
  const byParent = new Map<string | null, CollectionSummaryView[]>();
  const validIds = new Set(collections.map((c) => c.id));
  for (const col of collections) {
    const p =
      col.parentId !== null && validIds.has(col.parentId) && col.parentId !== col.id
        ? col.parentId
        : null;
    const list = byParent.get(p) ?? [];
    list.push(col);
    byParent.set(p, list);
  }
  const rows: CollectionTreeItem[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null, depth: number): void => {
    for (const col of byParent.get(parentId) ?? []) {
      if (seen.has(col.id)) continue;
      seen.add(col.id);
      rows.push({ collection: col, depth: Math.min(depth, 4) });
      walk(col.id, depth + 1);
    }
  };
  walk(null, 0);
  for (const col of collections) {
    if (!seen.has(col.id)) {
      rows.push({ collection: col, depth: 0 });
    }
  }
  return rows;
}

export function BlockEditorView(props: BlockEditorViewProps): ReactElement {
  const lang = useUiLanguage();
  const text = blockText(lang);
  const bt = boardText(lang);
  const ui = pickText(EDITOR_COPY, lang);
  const tlCopy = getTemplateLibraryCopy(lang);
  const pageMsg = messages.pages;
  const pcMsg = messages.pageCreate;
  const { draft } = props.state;
  const { onDraftChange } = props;
  const layout = draft.layout;
  const readOnly = props.readOnly === true;

  const update = useCallback(
    (next: PageLayout): void => {
      if (readOnly) return;
      onDraftChange({ ...draft, layout: next });
    },
    [draft, onDraftChange, readOnly],
  );

  const pageDirty = isPageDirty(draft, props.state.saved);
  const [localFooterDraftOverrides, setLocalFooterDraftOverrides] = useState<
    Record<string, string>
  >({});
  const footerDraftOverrides = props.footerDraftOverrides ?? localFooterDraftOverrides;
  const setFooterDraftOverrides = useCallback(
    (
      updater: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>),
    ) => {
      const base = { ...(props.footerDraftOverrides ?? localFooterDraftOverrides) };
      const next = typeof updater === 'function' ? updater(base) : updater;
      if (props.onFooterDraftOverridesChange !== undefined) {
        props.onFooterDraftOverridesChange(next);
      } else {
        setLocalFooterDraftOverrides(next);
      }
    },
    [localFooterDraftOverrides, props],
  );
  const footerDirty = Object.entries(footerDraftOverrides).some(
    ([loc, val]) => val !== (props.site?.footer[loc] ?? ''),
  );
  const dirty = pageDirty || props.siteThemeDirty === true || footerDirty;

  // 核心工作台状态
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusRequestNonce, setFocusRequestNonce] = useState(0);
  const [device, setDevice] = useState<BuilderDeviceWidth>('desktop');
  const [localPreviewMode, setLocalPreviewMode] = useState<boolean>(false);
  const previewMode = props.previewMode ?? localPreviewMode;
  const setPreviewMode = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)): void => {
      const next = typeof updater === 'function' ? updater(previewMode) : updater;
      if (props.onPreviewModeChange !== undefined) {
        props.onPreviewModeChange(next);
      } else {
        setLocalPreviewMode(next);
      }
    },
    [previewMode, props],
  );
  const [leftTab, setLeftTab] = useState<LeftEditorTab>(props.initialLeftTab ?? 'blocks');
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(false);
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(false);
  const [rightTab, setRightTab] = useState<InspectorTabId>('page');

  const [narrowViewportState, setNarrowViewportState] = useState<boolean>(() =>
    initialNarrowViewport(props.viewportNarrow),
  );
  const narrowViewport = props.viewportNarrow ?? narrowViewportState;
  const [structureOpen, setStructureOpen] = useState<boolean>(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);

  // 左栏「板块」筛选状态（5 大类 + 细分品类下拉 + 收藏 + 全语种搜索）
  const [familyFilter, setFamilyFilter] = useState<FamilyFilter>('all');
  const [majorCategory, setMajorCategory] = useState<MajorBlockCategory>('all');
  const [fineCategory, setFineCategory] = useState<string>('all');
  const [onlyFavorites, setOnlyFavorites] = useState<boolean>(false);
  const [rawBlockQuery, setRawBlockQuery] = useState<string>('');
  const [debouncedBlockQuery, setDebouncedBlockQuery] = useState<string>('');
  const [blockLimit, setBlockLimit] = useState<number>(LIBRARY_BATCH_SIZE);
  const blockSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [blockSearchFocusNonce, setBlockSearchFocusNonce] = useState<number>(0);

  // 收藏与最近使用（与 #/templates 共用 localStorage）
  const [prefs, setPrefs] = useState<TemplateLibraryPrefs>(() => loadTemplatePrefs());
  const favoriteSet = useMemo(() => new Set(prefs.favoriteIds), [prefs.favoriteIds]);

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

  // 统一多设备实时预览弹窗 (DevicePreviewModal)
  const sitePreviewTone = resolveSitePreviewTone(props.siteTheme?.palette);
  const [previewTarget, setPreviewTarget] = useState<DevicePreviewTarget | null>(null);

  // 三档换风格弹窗懒加载整站模板列表
  const [starters, setStarters] = useState<readonly SiteTemplateSummaryView[]>([]);
  const [startersLoaded, setStartersLoaded] = useState<boolean>(false);

  // 新建页面弹窗 (#new-page-modal)
  const [createPageOpen, setCreatePageOpen] = useState<boolean>(false);
  const [newPageTitle, setNewPageTitle] = useState<string>('');
  const [newPageKind, setNewPageKind] = useState<CreatePageKind>('gallery');
  const [newPageAddress, setNewPageAddress] = useState<string>('');
  const [newPageAddressTouched, setNewPageAddressTouched] = useState<boolean>(false);
  const [newPageParentId, setNewPageParentId] = useState<string>('');
  const [newPageInNav, setNewPageInNav] = useState<boolean>(true);
  const [newPageBusy, setNewPageBusy] = useState<boolean>(false);
  const [newPageError, setNewPageError] = useState<string | null>(null);
  const newPageModalRef = useRef<HTMLDialogElement | null>(null);

  // 其它弹层与确认态
  const [switcherOpen, setSwitcherOpen] = useState<boolean>(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const [swapDialogOpen, setSwapDialogOpen] = useState<boolean>(false);
  const [confirmHomeTarget, setConfirmHomeTarget] = useState<PageSummaryView | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<PageSummaryView | null>(null);
  const [confirmRemoveBlock, setConfirmRemoveBlock] = useState<{
    readonly index: number;
    readonly label: string;
  } | null>(null);
  const [hiddenInstanceIds, setHiddenInstanceIds] = useState<ReadonlySet<string>>(() => new Set());

  const [pageTreeBusy, setPageTreeBusy] = useState<boolean>(false);
  const [pageTreeAlert, setPageTreeAlert] = useState<string | null>(null);
  const [footerNote, setFooterNote] = useState<string | null>(null);
  const [collectionBindNote, setCollectionBindNote] = useState<string | null>(null);

  const [removed, setRemoved] = useState<{
    readonly block: PageLayout['blocks'][number];
    readonly index: number;
  } | null>(null);
  const draggingOutlineIdx = useRef<number | null>(null);

  const [exportName, setExportName] = useState<string>('');
  const [exported, setExported] = useState<boolean | null>(null);
  const baseSourceLocale = props.sourceLocale ?? props.options.locale;
  const [localEditLocale, setLocalEditLocale] = useState<string>(props.options.locale);
  const [syncPreviewOnEditLocale, setSyncPreviewOnEditLocale] = useState<boolean>(true);
  const [activeIntroLocale, setActiveIntroLocale] = useState<string>(props.options.locale);
  const [addressDrafts, setAddressDrafts] = useState<Readonly<Record<string, string>>>({});
  const [settingsBusy, setSettingsBusy] = useState<boolean>(false);
  const [settingsNote, setSettingsNote] = useState<string | null>(null);
  const [duplicateNote, setDuplicateNote] = useState<string | null>(null);

  // 搜索防抖
  useEffect(() => {
    const trimmed = rawBlockQuery.trim().toLowerCase();
    const timer =
      typeof window === 'undefined'
        ? undefined
        : window.setTimeout(
            () => setDebouncedBlockQuery(trimmed),
            trimmed === '' ? 0 : SEARCH_DEBOUNCE_MS,
          );
    return () => {
      if (timer !== undefined && typeof window !== 'undefined') {
        window.clearTimeout(timer);
      }
    };
  }, [rawBlockQuery]);

  // 舞台「+ 插入板块」点击后确保左栏「板块」已展开并聚焦搜索框
  useEffect(() => {
    if (blockSearchFocusNonce === 0) return;
    blockSearchInputRef.current?.focus();
  }, [blockSearchFocusNonce]);

  // 窄屏响应监听
  const viewportNarrowProp = props.viewportNarrow;
  useEffect(() => {
    if (viewportNarrowProp !== undefined) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 1199px)');
    const syncNarrow = (): void => setNarrowViewportState(query.matches);
    const onChange = (event: MediaQueryListEvent): void => setNarrowViewportState(event.matches);
    syncNarrow();
    query.addEventListener('change', onChange);
    window.addEventListener('resize', syncNarrow);
    return () => {
      query.removeEventListener('change', onChange);
      window.removeEventListener('resize', syncNarrow);
    };
  }, [viewportNarrowProp]);

  // 点击外部或 Esc 关闭页面切换下拉菜单
  useEffect(() => {
    if (!switcherOpen || typeof document === 'undefined') return;
    const onPointerDown = (event: PointerEvent): void => {
      if (switcherRef.current !== null && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [switcherOpen]);

  useEscapeLayer(switcherOpen, ESCAPE_LAYER_PRIORITY.editorMenu, () => {
    setSwitcherOpen(false);
    return true;
  });

  // 窄屏抽屉统一走 Esc 优先级栈
  useEscapeLayer(
    narrowViewport && (structureOpen || inspectorOpen),
    ESCAPE_LAYER_PRIORITY.editorDrawer,
    () => {
      setStructureOpen(false);
      setInspectorOpen(false);
      return true;
    },
  );

  // 预览模式统一走 Esc 优先级栈
  useEscapeLayer(previewMode, ESCAPE_LAYER_PRIORITY.editorBase, () => {
    setPreviewMode(false);
    return true;
  });

  // 原生模态对话框同步 (#new-page-modal)
  useEffect(() => {
    const dlg = newPageModalRef.current;
    if (dlg === null) return;
    if (createPageOpen) {
      if (!dlg.open && typeof dlg.showModal === 'function') dlg.showModal();
    } else if (dlg.open && typeof dlg.close === 'function') {
      dlg.close();
    }
  }, [createPageOpen]);

  // 换风格弹窗打开时懒加载整站起步模板
  useEffect(() => {
    if (!swapDialogOpen || startersLoaded || props.client === undefined) return;
    let alive = true;
    void props.client
      .siteTemplates()
      .then((res) => {
        if (!alive) return;
        if (res.ok) {
          setStarters(res.value.templates);
          setStartersLoaded(true);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [swapDialogOpen, startersLoaded, props.client]);

  // 未保存离开守卫
  useEffect(() => {
    if (!dirty || typeof window === 'undefined') return;
    const unload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    const navigate = (event: Event): void => {
      if (!window.confirm(text.leave)) event.preventDefault();
    };
    window.addEventListener('beforeunload', unload);
    window.addEventListener(BEFORE_ROUTE_CHANGE, navigate);
    return () => {
      window.removeEventListener('beforeunload', unload);
      window.removeEventListener(BEFORE_ROUTE_CHANGE, navigate);
    };
  }, [dirty, text.leave]);

  // 快捷键：Ctrl/Cmd+S 保存，Ctrl/Cmd+Enter 预览切换，Ctrl/Cmd+Z/Y 撤销重做（非文本输入焦域）
  const { onSave, state: readyState, onUndo, onRedo, canUndo, canRedo } = props;
  const handleExternalUndo = useCallback((): void => {
    setRemoved(null);
    onUndo?.();
  }, [onUndo]);
  const handleExternalRedo = useCallback((): void => {
    setRemoved(null);
    onRedo?.();
  }, [onRedo]);
  const handlePrimarySave = useCallback((): void => {
    if (readOnly || !dirty || readyState.saving) return;
    if (
      props.onFooterDraftOverridesChange === undefined &&
      footerDirty &&
      !pageDirty &&
      props.siteThemeDirty !== true &&
      props.onSiteFooterSave !== undefined
    ) {
      const nextFooter = {
        ...(props.site?.footer ?? {}),
        ...footerDraftOverrides,
      };
      void props.onSiteFooterSave(nextFooter).then((ok) => {
        if (ok) setFooterDraftOverrides({});
      });
      return;
    }
    onSave();
  }, [
    dirty,
    footerDirty,
    footerDraftOverrides,
    onSave,
    pageDirty,
    props,
    readOnly,
    readyState.saving,
    setFooterDraftOverrides,
  ]);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        handlePrimarySave();
        return;
      }
      if (mod && event.key === 'Enter') {
        event.preventDefault();
        setPreviewMode((prev) => !prev);
        return;
      }
      if (readOnly || !mod || event.altKey) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey && canUndo === true && onUndo !== undefined) {
        event.preventDefault();
        handleExternalUndo();
      } else if (
        ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)) &&
        canRedo === true &&
        onRedo !== undefined
      ) {
        event.preventDefault();
        handleExternalRedo();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [
    handlePrimarySave,
    handleExternalUndo,
    handleExternalRedo,
    setPreviewMode,
    readOnly,
    canUndo,
    canRedo,
    onUndo,
    onRedo,
  ]);

  const selectBlock = useCallback((id: string | null): void => {
    setSelectedId(id);
    setRightTab(id !== null ? 'block' : 'page');
  }, []);

  const selectAndFocus = useCallback(
    (instanceId: string, inputName?: string): void => {
      setSelectedId(instanceId);
      setRightTab('block');
      setRightCollapsed(false);
      setFocusRequestNonce((n) => n + 1);
      if (narrowViewport) setInspectorOpen(true);
      const attemptFocus = (): boolean => {
        const fieldsetId =
          inputName === undefined
            ? 'block-param-' + instanceId
            : 'block-input-' + instanceId + '-' + inputName;
        const fieldset = document.getElementById(fieldsetId);
        const focusable =
          fieldset?.querySelector<HTMLElement>(
            'textarea, input:not([aria-hidden="true"]):not([tabindex="-1"]):not([type="hidden"])',
          ) ??
          fieldset ??
          document.getElementById('block-row-' + instanceId);
        if (focusable !== null && focusable !== undefined) {
          focusable.focus();
          return true;
        }
        return false;
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!attemptFocus()) {
            requestAnimationFrame(() => {
              attemptFocus();
            });
          }
        });
      }
    },
    [narrowViewport],
  );

  // D1/D9 页头冲突检查
  const headingAdvisories = useMemo(() => {
    if (layout === undefined) return [];
    const warnings: string[] = [];
    const pageHeadingMode: PageHeadingModeView = layout.pageHeading ?? 'auto';
    const variantHeaders = layout.blocks.map((block) => {
      const manifest = catalogBlockForInstance(props.blocks, block);
      const variant = manifest?.manifest.variants.find((v) => v.id === block.variantId) as
        | {
            readonly header?: {
              readonly suppressesPageHeading?: boolean;
              readonly hasHeadingSlot?: boolean;
            };
          }
        | undefined;
      return variant?.header;
    });
    if (pageHeadingMode === 'show' && variantHeaders[0]?.suppressesPageHeading === true) {
      warnings.push(ui.headingConflictShow);
    }
    for (let i = 0; i < variantHeaders.length - 1; i += 1) {
      const cur = variantHeaders[i];
      const next = variantHeaders[i + 1];
      if (
        (cur?.hasHeadingSlot === true || cur?.suppressesPageHeading === true) &&
        (next?.hasHeadingSlot === true || next?.suppressesPageHeading === true)
      ) {
        warnings.push(ui.headingConflictConsecutive);
        break;
      }
    }
    return warnings;
  }, [layout, props.blocks, ui.headingConflictShow, ui.headingConflictConsecutive]);

  const { navPages, innerPages, detailPresetPage } = useMemo(
    () => partitionPages1Plus2(props.options.pages, props.navigation),
    [props.options.pages, props.navigation],
  );
  const innerTreeRows = useMemo(() => orderPagesAsTree(innerPages), [innerPages]);
  const collectionRows = useMemo(
    () => orderCollectionsAsTree(props.options.collections),
    [props.options.collections],
  );

  const selected = layout?.blocks.find((block) => block.instanceId === selectedId);
  const selectedManifest =
    selected === undefined ? undefined : catalogBlockForInstance(props.blocks, selected);

  // 当前选中板块中可绑定合集/作品的槽位
  const collectionBindSlot = useMemo(() => {
    if (selected === undefined || selectedManifest === undefined) return null;
    const colInput = selectedManifest.manifest.inputs.find((inp) => inp.type === 'collection');
    if (colInput !== undefined) {
      return { kind: 'collection' as const, input: colInput };
    }
    const worksInput = selectedManifest.manifest.inputs.find((inp) => inp.type === 'works');
    if (worksInput !== undefined) {
      return { kind: 'works' as const, input: worksInput };
    }
    return null;
  }, [selected, selectedManifest]);

  // 当前页已经引用到的合集 id 集合
  const usedCollectionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const block of layout?.blocks ?? []) {
      if (block.source === 'system') continue;
      for (const binding of Object.values(block.bindings)) {
        if (binding.type === 'collection') {
          ids.add(binding.collectionId);
        }
      }
    }
    return ids;
  }, [layout]);

  // 左栏「板块」筛选统计
  const familyCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: props.blocks.length,
      'black-gold': 0,
      'swiss-editorial': 0,
      'soft-minimal': 0,
      project: 0,
    };
    for (const b of props.blocks) {
      const g = blockFamilyGroup(b);
      counts[g] = (counts[g] ?? 0) + 1;
    }
    return counts;
  }, [props.blocks]);

  const familyMatchedBlocks = useMemo(
    () =>
      familyFilter === 'all'
        ? props.blocks
        : props.blocks.filter((b) => blockFamilyGroup(b) === familyFilter),
    [props.blocks, familyFilter],
  );

  const pickerMsg = messages.blockPicker;
  const currentPageKind =
    props.options.pages.find((page) => page.id === props.options.pageId)?.kind ?? 'custom';

  const openBlockPreview = useCallback(
    (block: BlockManifestView): void => {
      const famId =
        block.origin === 'project' ? 'custom' : (block.family?.id ?? block.manifest.styleFamilyId);
      const famName =
        block.origin === 'project' ? ui.familyCustom : (tlCopy.families[famId]?.name ?? famId);
      const fineSlug = normalizeBlockFineCategory(block);
      const fineLabel = fineCategoryDisplayLabel(fineSlug, pickerMsg.fineCategories);
      setPreviewTarget({
        kind: 'block',
        block,
        initialVariantId: block.manifest.variants[0]?.id ?? 'default',
        itemKey: resolveBlockItemKey(block),
        title: localizedName(block.manifest.name, lang),
        subtitle: `${famName} · ${fineLabel}`,
      });
    },
    [lang, pickerMsg.fineCategories, tlCopy.families, ui.familyCustom],
  );

  const openCompositionPreview = useCallback(
    (composition: CompositionView): void => {
      const famId = composition.family?.id ?? 'swiss-editorial';
      const famName = tlCopy.families[famId]?.name ?? famId;
      setPreviewTarget({
        kind: 'composition',
        composition,
        itemKey: resolveCompositionItemKey(composition),
        title: localizedName(composition.recipe.name, lang),
        subtitle: `${famName} · ${tlCopy.pagesTab.blocksCount.replace('{count}', String(composition.recipe.entries.length))}`,
      });
    },
    [lang, tlCopy.families, tlCopy.pagesTab.blocksCount],
  );

  const availableFamilies = useMemo(() => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const preferred of ['swiss-editorial', 'soft-minimal']) {
      if (
        props.blocks.some(
          (b) => b.origin !== 'project' && (b.family?.id ?? b.manifest.styleFamilyId) === preferred,
        )
      ) {
        seen.add(preferred);
        ordered.push(preferred);
      }
    }
    for (const b of props.blocks) {
      if (b.origin === 'project') continue;
      const famId = b.family?.id ?? b.manifest.styleFamilyId;
      if (famId && (famId === 'swiss-editorial' || famId === 'soft-minimal') && !seen.has(famId)) {
        seen.add(famId);
        ordered.push(famId);
      }
    }
    return ordered.length > 0 ? ordered : ['swiss-editorial', 'soft-minimal'];
  }, [props.blocks]);

  const majorCounts = useMemo(
    () => countMajorBlockCategories(familyMatchedBlocks),
    [familyMatchedBlocks],
  );

  const majorMatchedBlocks = useMemo(
    () =>
      majorCategory === 'all'
        ? familyMatchedBlocks
        : familyMatchedBlocks.filter((b) => classifyBlockMajorCategory(b) === majorCategory),
    [familyMatchedBlocks, majorCategory],
  );

  const fineCategoryOptions = useMemo(
    () =>
      buildFineCategoryOptions(
        familyMatchedBlocks,
        majorCategory,
        currentPageKind,
        pickerMsg.fineCategories,
      ),
    [familyMatchedBlocks, majorCategory, currentPageKind, pickerMsg.fineCategories],
  );

  const effectiveFineCategory = useMemo(() => {
    if (fineCategory === 'all') return 'all';
    return fineCategoryOptions.some((opt) => opt.id === fineCategory) ? fineCategory : 'all';
  }, [fineCategory, fineCategoryOptions]);

  const filteredBlocks = useMemo(() => {
    return majorMatchedBlocks.filter((b) => {
      if (onlyFavorites && !favoriteSet.has(resolveBlockItemKey(b))) {
        return false;
      }
      if (
        effectiveFineCategory !== 'all' &&
        normalizeBlockFineCategory(b) !== effectiveFineCategory
      ) {
        return false;
      }
      return blockMatchesSearchQuery(
        b,
        debouncedBlockQuery,
        pickerMsg.fineCategories,
        pickerMsg.majorCategories,
      );
    });
  }, [
    majorMatchedBlocks,
    onlyFavorites,
    favoriteSet,
    effectiveFineCategory,
    debouncedBlockQuery,
    pickerMsg.fineCategories,
    pickerMsg.majorCategories,
  ]);

  const visibleBlocks = useMemo(
    () => filteredBlocks.slice(0, blockLimit),
    [filteredBlocks, blockLimit],
  );

  const siteButtonKit = props.siteTheme?.buttonKit;

  // 新建页面校验状态
  const sourceLocale = baseSourceLocale;
  const localeCandidates = useMemo(
    () =>
      props.locales !== undefined && props.locales.length > 0 ? props.locales : [baseSourceLocale],
    [baseSourceLocale, props.locales],
  );
  const requestedEditLocale = props.editLocale ?? localEditLocale;
  const editLocale = localeCandidates.includes(requestedEditLocale)
    ? requestedEditLocale
    : baseSourceLocale;
  const introLocale = localeCandidates.includes(editLocale)
    ? editLocale
    : localeCandidates.includes(activeIntroLocale)
      ? activeIntroLocale
      : baseSourceLocale;
  const leftRailLayoutKey = `${lang}:${leftCollapsed ? '1' : '0'}:${previewMode ? '1' : '0'}:${narrowViewport && structureOpen ? '1' : '0'}`;
  const rightRailLayoutKey = `${lang}:${rightCollapsed ? '1' : '0'}:${previewMode ? '1' : '0'}:${narrowViewport && inspectorOpen ? '1' : '0'}`;
  const modeTabsFluid = useFluidTabIndicator({
    mode: 'stretchy-pill',
    activeKey: 'edit',
    layoutKey: lang,
  });
  const deviceFluid = useFluidTabIndicator({
    mode: 'ink-drop',
    activeKey: device,
    layoutKey: lang,
  });
  const leftTabsFluid = useFluidTabIndicator({
    mode: 'stretchy-bar',
    activeKey: leftTab,
    layoutKey: `${leftRailLayoutKey}:${layout?.blocks.length ?? 0}`,
  });
  const rightTabsFluid = useFluidTabIndicator({
    mode: 'stretchy-bar',
    activeKey: rightTab,
    layoutKey: rightRailLayoutKey,
  });
  const familyTabsFluid = useFluidTabIndicator({
    mode: 'stretchy-pill',
    activeKey: familyFilter,
    layoutKey: `${leftRailLayoutKey}:${leftTab}:${props.blocks.length}`,
  });
  const majorCatFluid = useFluidTabIndicator({
    mode: 'stretchy-pill',
    activeKey: majorCategory,
    layoutKey: `${leftRailLayoutKey}:${leftTab}:${familyFilter}`,
  });
  const editLocaleFluid = useFluidTabIndicator({
    mode: 'ink-drop',
    activeKey: editLocale,
    layoutKey: `${rightRailLayoutKey}:${rightTab}:${localeCandidates.join(',')}`,
  });
  const introLocaleFluid = useFluidTabIndicator({
    mode: 'ink-drop',
    activeKey: introLocale,
    layoutKey: `${rightRailLayoutKey}:${rightTab}:${localeCandidates.join(',')}`,
  });
  const pageHeadingFluid = useFluidTabIndicator({
    mode: 'ink-drop',
    activeKey: layout?.pageHeading ?? 'auto',
    layoutKey: `${rightRailLayoutKey}:${rightTab}`,
  });
  const handleEditLocaleChange = (nextLocale: string): void => {
    setLocalEditLocale(nextLocale);
    setActiveIntroLocale(nextLocale);
    props.onEditLocaleChange?.(nextLocale);
    if (syncPreviewOnEditLocale) {
      props.onPreviewLocaleChange?.(nextLocale);
    }
  };
  const footerDraft = footerDraftOverrides[editLocale] ?? props.site?.footer[editLocale] ?? '';
  const footerFilledCount = localeCandidates.filter(
    (loc) => (footerDraftOverrides[loc] ?? props.site?.footer[loc] ?? '').trim().length > 0,
  ).length;
  const takenSourceAddresses = useMemo(() => {
    const map = props.allAddresses?.[sourceLocale] ?? {};
    return Object.values(map);
  }, [props.allAddresses, sourceLocale]);
  const newPageParentAddress =
    newPageParentId === '' ? undefined : props.allAddresses?.[sourceLocale]?.[newPageParentId];
  const newPageAddressIssue: AddressIssue | 'empty' | null =
    newPageAddress === '' ? 'empty' : addressIssue(newPageAddress, takenSourceAddresses);
  const newPagePrefixIssue = hasAddressPrefixIssue(newPageAddress, newPageParentAddress);
  const canCreateNewPage =
    !readOnly &&
    !newPageBusy &&
    isTitleValid(newPageTitle) &&
    newPageAddressIssue === null &&
    !newPagePrefixIssue;

  if (layout === undefined) {
    return <p role="alert">{text.unavailable}</p>;
  }

  const selfPage = props.options.pages.find((p) => p.id === props.options.pageId);
  const isDetailPreset = selfPage?.kind === 'detail-preset';
  const isHomePage = selfPage?.kind === 'home';
  const selfInNav = navPages.some((p) => p.id === props.options.pageId);

  const diagnostics =
    props.state.outcome?.kind === 'failed'
      ? (props.state.outcome.diagnostics ?? [])
      : (props.diagnostics ?? []);

  const locales = localeCandidates;
  const activeIntroText =
    introLocale === baseSourceLocale ? draft.intro : (draft.introLocales[introLocale] ?? '');
  const activeTitleText =
    editLocale === baseSourceLocale ? draft.title : (draft.titleLocalized?.[editLocale] ?? '');
  const titleFilledCount = locales.filter((loc) =>
    loc === baseSourceLocale
      ? draft.title.trim().length > 0
      : (draft.titleLocalized?.[loc] ?? '').trim().length > 0,
  ).length;
  const introFilledCount = locales.filter((loc) =>
    loc === baseSourceLocale
      ? draft.intro.trim().length > 0
      : (draft.introLocales[loc] ?? '').trim().length > 0,
  ).length;

  const parentExcluded = pageSubtreeIds(props.options.pages, props.options.pageId);
  const parentOptions = props.options.pages.filter(
    (p) => p.kind !== 'detail-preset' && !parentExcluded.has(p.id),
  );
  const siblingUpOrder = siblingSwapOrder(props.options.pages, props.options.pageId, -1);
  const siblingDownOrder = siblingSwapOrder(props.options.pages, props.options.pageId, 1);

  const navigateHash = (hash: string): void => {
    if (typeof window !== 'undefined') {
      window.location.hash = hash;
    }
  };

  const insertBlockIntoPage = (block: BlockManifestView, variantId?: string): void => {
    if (readOnly) return;
    const chosenVariant = variantId ?? block.manifest.variants[0]?.id;
    if (!chosenVariant) return;
    const next = appendBlock(layout, block, chosenVariant, newBlockId);
    update(next);
    selectBlock(next.blocks.at(-1)?.instanceId ?? null);
    handleRecordRecent(resolveBlockItemKey(block));
  };

  const replaceCurrentBlock = (block: BlockManifestView, variantId?: string): void => {
    if (readOnly || selected === undefined || selected.source === 'system') return;
    const chosenVariant = variantId ?? block.manifest.variants[0]?.id;
    if (!chosenVariant) return;
    const replaced = replaceBlock(selected, block, chosenVariant);
    update({
      ...layout,
      blocks: layout.blocks.map((entry) =>
        entry.instanceId === replaced.instanceId ? replaced : entry,
      ),
    });
    selectBlock(replaced.instanceId);
    handleRecordRecent(resolveBlockItemKey(block));
  };

  const installCompositionToPage = (composition: CompositionView, replace: boolean): void => {
    if (readOnly) return;
    const next = installComposition(
      replace ? { ...layout, blocks: [] } : layout,
      composition,
      props.blocks,
      newBlockId,
    );
    update(next);
    setRemoved(null);
    selectBlock(next.blocks[0]?.instanceId ?? null);
    handleRecordRecent(resolveCompositionItemKey(composition));
  };

  const handleStageInsertClick = (): void => {
    setLeftTab('blocks');
    setLeftCollapsed(false);
    if (narrowViewport) {
      setStructureOpen(true);
    }
    setBlockSearchFocusNonce((n) => n + 1);
  };

  const previewPrimaryActions: readonly DevicePreviewAction[] = (() => {
    if (previewTarget === null) return [];
    if (previewTarget.kind === 'block') {
      const actions: DevicePreviewAction[] = [];
      if (selected !== undefined && selected.source !== 'system') {
        actions.push({
          id: 'replace',
          label: ui.tplPreviewReplace,
          dataPsb: 'preview-action-replace-block',
          disabled: readOnly,
          onClick: (ctx) => {
            replaceCurrentBlock(
              previewTarget.block,
              ctx.variantId ?? previewTarget.block.manifest.variants[0]?.id,
            );
            setPreviewTarget(null);
          },
        });
      }
      actions.push({
        id: 'insert',
        label: ui.tplPreviewInsert,
        primary: true,
        dataPsb: 'preview-action-insert-block',
        disabled: readOnly,
        onClick: (ctx) => {
          insertBlockIntoPage(
            previewTarget.block,
            ctx.variantId ?? previewTarget.block.manifest.variants[0]?.id,
          );
          setPreviewTarget(null);
        },
      });
      return actions;
    }
    if (previewTarget.kind === 'composition') {
      const actions: DevicePreviewAction[] = [
        {
          id: 'install',
          label: text.install,
          primary: true,
          dataPsb: 'preview-action-install-composition',
          disabled: readOnly,
          onClick: () => {
            installCompositionToPage(previewTarget.composition, false);
            setPreviewTarget(null);
          },
        },
      ];
      if (layout.blocks.length > 0) {
        actions.push({
          id: 'replace',
          label: tlCopy.pagesTab.replacePageButton,
          dataPsb: 'preview-action-replace-composition',
          disabled: readOnly,
          onClick: () => {
            installCompositionToPage(previewTarget.composition, true);
            setPreviewTarget(null);
          },
        });
      }
      return actions;
    }
    return [];
  })();

  const handleBindCollection = (col: CollectionSummaryView): void => {
    if (
      readOnly ||
      selected === undefined ||
      selected.source === 'system' ||
      collectionBindSlot === null
    ) {
      return;
    }
    const nextBinding =
      collectionBindSlot.kind === 'collection'
        ? ({
            type: 'collection',
            collectionId: col.id,
            includeDescendants: true,
            selection: 'all',
          } as const)
        : ({
            type: 'works',
            workIds: resolveCollectionWorkIds(props.options.collections, col.id, true, {
              works: props.options.works,
              assets: props.options.assets,
              locale: props.options.locale,
            }),
          } as const);
    const nextBlock = updateBlockBinding(selected, collectionBindSlot.input.name, nextBinding);
    update({
      ...layout,
      blocks: layout.blocks.map((b) => (b.instanceId === nextBlock.instanceId ? nextBlock : b)),
    });
    setCollectionBindNote(
      interpolate(ui.collectionBoundNote, {
        name: col.name,
        slot: collectionBindSlot.input.name,
      }),
    );
  };

  const openNewPageModal = (): void => {
    if (readOnly) return;
    setNewPageTitle('');
    setNewPageKind('gallery');
    setNewPageAddress('');
    setNewPageAddressTouched(false);
    setNewPageParentId('');
    setNewPageInNav(true);
    setNewPageError(null);
    setCreatePageOpen(true);
  };

  const submitNewPage = async (): Promise<void> => {
    if (!canCreateNewPage || props.client === undefined) return;
    setNewPageBusy(true);
    setNewPageError(null);
    const res = await props.client.createPage({
      kind: newPageKind,
      title: newPageTitle.trim(),
      address: newPageAddress.trim(),
      parentId: newPageParentId === '' ? null : newPageParentId,
      inNavigation: newPageInNav,
    });
    setNewPageBusy(false);
    if (!res.ok) {
      setNewPageError(
        res.precondition?.reason === 'duplicate-address'
          ? pcMsg.addressTaken
          : `${pageMsg.pageSettings.writeFailed} (${errorKindLabels[res.errorKind] ?? res.errorKind})`,
      );
      return;
    }
    setCreatePageOpen(false);
    props.onPagesUpdated?.();
    navigateHash(pageEditorHash(res.value.id));
  };

  const effectiveCanUndo = props.canUndo === true && props.onUndo !== undefined;
  const effectiveCanRedo = props.canRedo === true && props.onRedo !== undefined;

  // ------------------------------------------------------------------ 顶栏 3 槽投影
  const portalLeftControls = (
    <div className="psb-editor-top-left" data-psb="editor-top-left">
      <button
        aria-label={ui.exitEditLabel}
        className="btn btn-sm btn-with-icon"
        data-psb="editor-back"
        onClick={() => navigateHash(routeToHash('project'))}
        title={ui.exitEditLabel}
        type="button"
      >
        <ArrowLeftIcon size={14} />
        <span>{ui.exitEdit}</span>
      </button>

      <div className="ed-page-switcher psb-builder-switcher-wrap" ref={switcherRef}>
        <button
          aria-expanded={switcherOpen}
          aria-haspopup="menu"
          className="dropdown-trigger"
          data-psb="builder-page-switcher"
          onClick={() => setSwitcherOpen((open) => !open)}
          title={bt.topbarSwitcherLabel}
          type="button"
        >
          <span className="psb-editor-switcher-title">{draft.title || pageMsg.untitled}</span>
          <ChevronDownIcon size={12} />
        </button>

        {switcherOpen ? (
          <div className="psb-builder-switcher-popover dropdown-popover" role="menu">
            {props.options.pages.map((p) => {
              const current = p.id === props.options.pageId;
              return (
                <button
                  className="popover-item"
                  data-current={current ? 'true' : undefined}
                  key={p.id}
                  onClick={() => {
                    setSwitcherOpen(false);
                    if (!current) navigateHash(pageEditorHash(p.id));
                  }}
                  role="menuitem"
                  type="button"
                >
                  <span className="popover-item-main">
                    {p.kind === 'home' ? <HomeIcon size={14} /> : null}
                    <span>{p.title || pageMsg.untitled}</span>
                  </span>
                  {current ? (
                    <span className="ed-tree-badge is-home">{bt.editCurrentTag}</span>
                  ) : null}
                </button>
              );
            })}
            <div className="popover-sep" role="separator" />
            <button
              className="popover-item"
              data-psb="switcher-goto-board"
              onClick={() => {
                setSwitcherOpen(false);
                navigateHash(pagesBoardHash());
              }}
              role="menuitem"
              type="button"
            >
              <span className="popover-item-main">
                <span>{ui.modeBoard}…</span>
              </span>
            </button>
            {props.client !== undefined ? (
              <button
                className="popover-item"
                data-psb="switcher-new-page"
                disabled={readOnly}
                onClick={() => {
                  setSwitcherOpen(false);
                  openNewPageModal();
                }}
                role="menuitem"
                type="button"
              >
                <span className="popover-item-main">
                  <span>+ {bt.topbarCreatePage}…</span>
                </span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <button
        aria-label={ui.foldLeft}
        aria-pressed={narrowViewport ? structureOpen : leftCollapsed}
        className="pane-fold-btn"
        data-psb="editor-toggle-left"
        onClick={() => {
          if (narrowViewport) {
            setInspectorOpen(false);
            setStructureOpen((open) => !open);
          } else {
            setLeftCollapsed((prev) => !prev);
          }
        }}
        title={ui.foldLeft}
        type="button"
      >
        <PanelLeftIcon size={14} />
      </button>

      <button
        aria-label={ui.foldRight}
        aria-pressed={narrowViewport ? inspectorOpen : rightCollapsed}
        className="pane-fold-btn"
        data-psb="editor-toggle-right"
        onClick={() => {
          if (narrowViewport) {
            setStructureOpen(false);
            setInspectorOpen((open) => !open);
          } else {
            setRightCollapsed((prev) => !prev);
          }
        }}
        title={ui.foldRight}
        type="button"
      >
        <PanelRightIcon size={14} />
      </button>
    </div>
  );

  const portalCenterControls = (
    <div className="psb-editor-top-center" data-psb="editor-center-controls">
      <div
        {...modeTabsFluid.railProps}
        aria-label={pageMsg.builder.modeLabel}
        className="ed-mode-tabs"
        role="tablist"
      >
        {modeTabsFluid.indicator}
        <button
          aria-selected="true"
          className="ed-mode-btn"
          data-psb="editor-mode-edit"
          onClick={() => setPreviewMode(false)}
          role="tab"
          type="button"
        >
          <EditViewIcon size={14} />
          <span>{ui.modeEdit}</span>
        </button>
        <button
          aria-selected="false"
          className="ed-mode-btn"
          data-psb="editor-mode-board"
          onClick={() => navigateHash(pagesBoardHash())}
          role="tab"
          type="button"
        >
          <FlowBoardIcon size={14} />
          <span>{ui.modeBoard}</span>
        </button>
      </div>

      <div aria-orientation="vertical" className="tb-sep" role="separator" />

      <div
        {...deviceFluid.railProps}
        aria-label={ui.previewViewportLabel}
        className="icon-group"
        role="group"
      >
        {deviceFluid.indicator}
        <button
          aria-label={ui.deviceDesktop}
          aria-pressed={device === 'desktop'}
          className="icon-btn"
          data-device="desktop"
          data-psb="device-toggle-desktop"
          onClick={() => setDevice('desktop')}
          title={ui.deviceDesktop}
          type="button"
        >
          <DesktopIcon size={16} />
        </button>
        <button
          aria-label={ui.deviceTablet}
          aria-pressed={device === 'tablet'}
          className="icon-btn"
          data-device="tablet"
          data-psb="device-toggle-tablet"
          onClick={() => setDevice('tablet')}
          title={ui.deviceTablet}
          type="button"
        >
          <TabletIcon size={16} />
        </button>
        <button
          aria-label={ui.deviceMobile}
          aria-pressed={device === 'mobile'}
          className="icon-btn"
          data-device="mobile"
          data-psb="device-toggle-mobile"
          onClick={() => setDevice('mobile')}
          title={ui.deviceMobile}
          type="button"
        >
          <MobileIcon size={16} />
        </button>
      </div>

      <div aria-orientation="vertical" className="tb-sep" role="separator" />

      <button
        aria-label={ui.previewToggle}
        aria-pressed={previewMode}
        className="icon-btn"
        data-psb="editor-preview-toggle"
        onClick={() =>
          setPreviewMode((prev) => {
            const next = !prev;
            if (next) {
              setStructureOpen(false);
              setInspectorOpen(false);
            }
            return next;
          })
        }
        title={ui.previewToggle}
        type="button"
      >
        <EyeIcon size={14} />
      </button>

      <div aria-label={ui.undoRedoGroup} className="icon-group" role="group">
        <button
          aria-label={ui.undoLabel}
          className="icon-btn"
          data-psb="editor-undo"
          disabled={readOnly || !effectiveCanUndo}
          onClick={handleExternalUndo}
          title={ui.undoLabel}
          type="button"
        >
          <UndoIcon size={14} />
        </button>
        <button
          aria-label={ui.redoLabel}
          className="icon-btn"
          data-psb="editor-redo"
          disabled={readOnly || !effectiveCanRedo}
          onClick={handleExternalRedo}
          title={ui.redoLabel}
          type="button"
        >
          <RedoIcon size={14} />
        </button>
      </div>

      <button
        aria-pressed={!previewMode && !rightCollapsed && rightTab === 'theme'}
        className="btn btn-sm btn-with-icon"
        data-psb="editor-theme-shortcut"
        onClick={() => {
          setPreviewMode(false);
          setRightTab('theme');
          setRightCollapsed(false);
          if (narrowViewport) setInspectorOpen(true);
        }}
        title={bt.topbarThemeShortcut}
        type="button"
      >
        <PaletteIcon size={14} />
        <span>{bt.topbarThemeShortcut}</span>
      </button>
    </div>
  );

  const saveTone = props.state.saving
    ? 'gold'
    : props.state.outcome?.kind === 'failed'
      ? 'danger'
      : dirty
        ? 'warn'
        : 'ok';

  const portalRightSave = (
    <div className="psb-editor-top-save" data-psb="editor-save-cluster">
      <span className="psb-editor-save-indicator" role="status">
        <span aria-hidden="true" className="status-dot" data-tone={saveTone} />
        <span>{props.state.saving ? text.saving : dirty ? text.dirty : text.saved}</span>
      </span>
      <button
        className="btn btn-primary btn-sm"
        data-psb="save-page"
        disabled={readOnly || !dirty || props.state.saving}
        onClick={handlePrimarySave}
        type="button"
      >
        {props.state.saving ? text.saving : text.save}
      </button>
    </div>
  );

  // ------------------------------------------------------------------ 左栏 4 页签内容
  const leftPagesTabContent = (
    <div className="ed-pages-pane" data-psb="editor-left-pages">
      <div className="ed-pages-head">
        {props.client !== undefined ? (
          <button
            className="btn btn-primary btn-sm btn-with-icon"
            data-psb="builder-create-page"
            disabled={readOnly}
            onClick={openNewPageModal}
            type="button"
          >
            + {bt.topbarCreatePage}
          </button>
        ) : null}
      </div>

      {pageTreeAlert === null ? null : <InlineAlert title={pageTreeAlert} tone="danger" />}

      <div className="ed-tree-scroll">
        <div className="ed-tree-sec">
          <div className="ed-tree-sec-head">
            <span>{bt.sectionNavPages}</span>
            <span className="num">{navPages.length}</span>
          </div>
          {navPages.length === 0 ? (
            <p className="psb-builder-hint">{bt.emptyNavTree}</p>
          ) : (
            navPages.map((p) => {
              const current = p.id === props.options.pageId;
              const isHome = p.kind === 'home';
              return (
                <div className={`ed-tree-row${current ? ' is-selected' : ''}`} key={p.id}>
                  <button
                    className="ed-tree-main"
                    onClick={() => {
                      if (!current) navigateHash(pageEditorHash(p.id));
                    }}
                    type="button"
                  >
                    <span className="ed-tree-name">{p.title || pageMsg.untitled}</span>
                    <span className="psb-ed-tree-badges">
                      {isHome ? <span className="ed-tree-badge is-home">{bt.homeTag}</span> : null}
                      {p.withdrawn ? (
                        <span className="ed-tree-badge is-orphan">{ui.draftBadge}</span>
                      ) : null}
                      {current && dirty ? (
                        <span className="ed-tree-badge is-home">· {ui.unsavedBadge}</span>
                      ) : null}
                    </span>
                  </button>
                  <div className="ed-tree-ops">
                    {!isHome &&
                    canOfferSetHome(p, props.options.pages) &&
                    props.onSetHomePage !== undefined ? (
                      <button
                        className="icon-btn icon-btn-sm"
                        disabled={readOnly || pageTreeBusy}
                        onClick={() => setConfirmHomeTarget(p)}
                        title={bt.setHomeAction}
                        type="button"
                      >
                        <HomeIcon size={14} />
                      </button>
                    ) : null}
                    {!isHome && props.onToggleNav !== undefined ? (
                      <button
                        className="icon-btn icon-btn-sm"
                        disabled={readOnly || pageTreeBusy}
                        onClick={() => {
                          setPageTreeBusy(true);
                          void props
                            .onToggleNav?.(p, false)
                            .then((res) => {
                              if (typeof res === 'string') setPageTreeAlert(res);
                            })
                            .finally(() => setPageTreeBusy(false));
                        }}
                        title={bt.removeFromNav}
                        type="button"
                      >
                        <NavRemoveIcon size={14} />
                      </button>
                    ) : null}
                    {canOfferDeletePage(p) && props.onDeletePage !== undefined ? (
                      <button
                        aria-label={`${bt.deletePageAction} ${p.title}`}
                        className="icon-btn icon-btn-sm icon-btn-danger"
                        disabled={readOnly || pageTreeBusy}
                        onClick={() => setConfirmDeleteTarget(p)}
                        title={bt.deletePageAction}
                        type="button"
                      >
                        <TrashIcon size={14} />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="ed-tree-sec">
          <div className="ed-tree-sec-head">
            <span>{bt.sectionInnerPages}</span>
            <span className="num">{innerPages.length}</span>
          </div>
          {innerTreeRows.length === 0 ? (
            <p className="psb-builder-hint">{bt.emptyInnerTree}</p>
          ) : (
            innerTreeRows.map(({ page: p, depth }) => {
              const current = p.id === props.options.pageId;
              return (
                <div
                  className={`ed-tree-row${current ? ' is-selected' : ''}`}
                  data-depth={depth}
                  key={p.id}
                  style={depth > 0 ? { paddingLeft: `${depth * 14}px` } : undefined}
                >
                  <button
                    className="ed-tree-main"
                    onClick={() => {
                      if (!current) navigateHash(pageEditorHash(p.id));
                    }}
                    type="button"
                  >
                    <span className="ed-tree-name">
                      {depth > 0 ? '└ ' : ''}
                      {p.title || pageMsg.untitled}
                    </span>
                    <span className="psb-ed-tree-badges">
                      {p.withdrawn ? (
                        <span className="ed-tree-badge is-orphan">{ui.draftBadge}</span>
                      ) : null}
                      {current && dirty ? (
                        <span className="ed-tree-badge is-home">· {ui.unsavedBadge}</span>
                      ) : null}
                    </span>
                  </button>
                  <div className="ed-tree-ops">
                    {canOfferSetHome(p, props.options.pages) &&
                    props.onSetHomePage !== undefined ? (
                      <button
                        className="icon-btn icon-btn-sm"
                        disabled={readOnly || pageTreeBusy}
                        onClick={() => setConfirmHomeTarget(p)}
                        title={bt.setHomeAction}
                        type="button"
                      >
                        <HomeIcon size={14} />
                      </button>
                    ) : null}
                    {props.onToggleNav !== undefined ? (
                      <button
                        className="icon-btn icon-btn-sm"
                        disabled={readOnly || pageTreeBusy}
                        onClick={() => {
                          setPageTreeBusy(true);
                          void props
                            .onToggleNav?.(p, true)
                            .then((res) => {
                              if (typeof res === 'string') setPageTreeAlert(res);
                            })
                            .finally(() => setPageTreeBusy(false));
                        }}
                        title={bt.addToNav}
                        type="button"
                      >
                        <NavAddIcon size={14} />
                      </button>
                    ) : null}
                    {canOfferDeletePage(p) && props.onDeletePage !== undefined ? (
                      <button
                        aria-label={`${bt.deletePageAction} ${p.title}`}
                        className="icon-btn icon-btn-sm icon-btn-danger"
                        disabled={readOnly || pageTreeBusy}
                        onClick={() => setConfirmDeleteTarget(p)}
                        title={bt.deletePageAction}
                        type="button"
                      >
                        <TrashIcon size={14} />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="ed-pages-foot">
        {detailPresetPage === null ? null : (
          <button
            className={`ed-detail-style-btn${detailPresetPage.id === props.options.pageId ? ' is-active' : ''}`}
            onClick={() => navigateHash(pageEditorHash(detailPresetPage.id))}
            type="button"
          >
            <span>{bt.sectionDetailPreset}</span>
            <span className="ed-detail-style-tag">{detailPresetPage.title}</span>
          </button>
        )}

        {props.onSiteFooterSave !== undefined ? (
          <details className="ed-footer-details">
            <summary>{bt.topbarSiteFooter}</summary>
            <div className="ed-footer-body">
              <div className="insp-row">
                {locales.length > 1 ? (
                  <div className="psb-locale-bar" data-psb="builder-footer-locale-bar">
                    <span className="psb-locales-name">{localeDisplayName(editLocale)}</span>
                    <span className="psb-locale-progress num">
                      {`${footerFilledCount}/${locales.length}`}
                    </span>
                  </div>
                ) : null}
                <label className="insp-label" htmlFor="builder-site-footer-input">
                  {bt.footerSummaryLabel}
                </label>
                <input
                  className="field-input"
                  disabled={readOnly || pageTreeBusy}
                  id="builder-site-footer-input"
                  onChange={(event) =>
                    setFooterDraftOverrides((prev) => ({
                      ...prev,
                      [editLocale]: event.target.value,
                    }))
                  }
                  placeholder={
                    editLocale !== baseSourceLocale
                      ? props.site?.footer[baseSourceLocale] || bt.footerPlaceholder
                      : bt.footerPlaceholder
                  }
                  value={footerDraft}
                />
              </div>
              <div className="psb-inline-row">
                <button
                  className="btn btn-sm"
                  disabled={readOnly || pageTreeBusy}
                  onClick={() => {
                    setPageTreeBusy(true);
                    setFooterNote(null);
                    const nextFooter = {
                      ...(props.site?.footer ?? {}),
                      ...footerDraftOverrides,
                      [editLocale]: footerDraft,
                    };
                    void props.onSiteFooterSave?.(nextFooter).then((ok) => {
                      setPageTreeBusy(false);
                      if (ok) setFooterDraftOverrides({});
                      setFooterNote(ok ? bt.footerSaved : pageMsg.pageSettings.writeFailed);
                    });
                  }}
                  type="button"
                >
                  {bt.footerSave}
                </button>
                <a className="btn btn-sm" data-psb="builder-footer-manage-links" href="#/settings">
                  {bt.footerLinksManage.replace(
                    '{count}',
                    String(props.site?.footerLinks?.length ?? 0),
                  )}
                </a>
              </div>
              {footerNote === null ? null : (
                <span className="psb-builder-hint" role="status">
                  {footerNote}
                </span>
              )}
            </div>
          </details>
        ) : null}
      </div>
    </div>
  );

  const leftOutlineTabContent = (
    <div className="psb-ed-outline-pane" data-psb="editor-left-outline">
      {isDetailPreset ? (
        <div className="detail-preset-list">
          <p className="psb-builder-hint">{ui.detailOutlineHint}</p>
        </div>
      ) : null}

      <div className="outline-list" role="list" aria-label={text.list}>
        {layout.blocks.length === 0 ? (
          <div className="psb-ed-empty-pane">
            <p className="psb-builder-hint">{ui.outlineEmpty}</p>
          </div>
        ) : (
          layout.blocks.map((block, index) => {
            const manifest = catalogBlockForInstance(props.blocks, block);
            const label =
              manifest === undefined ? block.blockId : localizedName(manifest.manifest.name, lang);
            const activeVariant =
              block.source !== 'system'
                ? manifest?.manifest.variants.find((v) => v.id === block.variantId)
                : undefined;
            const variantLabel =
              activeVariant !== undefined
                ? localizedName(activeVariant.name, lang)
                : block.variantId;
            const variantCount = manifest?.manifest.variants.length ?? 0;
            const isSel = selectedId === block.instanceId;
            const isHidden = hiddenInstanceIds.has(block.instanceId);
            return (
              <div
                className={`outline-row${isSel ? ' active' : ''}${isHidden ? ' is-hidden' : ''}`}
                data-selected={isSel}
                draggable={!readOnly}
                id={`block-row-${block.instanceId}`}
                key={block.instanceId}
                onClick={() => selectBlock(block.instanceId)}
                onDragOver={(event) => {
                  if (!readOnly) event.preventDefault();
                }}
                onDragStart={() => {
                  if (!readOnly) draggingOutlineIdx.current = index;
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!readOnly && draggingOutlineIdx.current !== null) {
                    update({
                      ...layout,
                      blocks: moveBlock(layout.blocks, draggingOutlineIdx.current, index),
                    });
                  }
                  draggingOutlineIdx.current = null;
                }}
                onKeyDown={(event) => {
                  if (readOnly) return;
                  if (event.ctrlKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                    event.preventDefault();
                    update({
                      ...layout,
                      blocks: moveBlock(
                        layout.blocks,
                        index,
                        index + (event.key === 'ArrowUp' ? -1 : 1),
                      ),
                    });
                  } else if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    selectBlock(block.instanceId);
                  }
                }}
                role="listitem"
                tabIndex={0}
              >
                <span className="outline-idx num">{String(index + 1).padStart(2, '0')}</span>
                <div className="outline-thumb">
                  {manifest !== undefined ? (
                    renderBlockSchematicSvg(manifest, true)
                  ) : (
                    <div className="outline-thumb-fallback">{block.blockId.slice(0, 4)}</div>
                  )}
                </div>
                <div className="outline-meta">
                  <div className="outline-title">{label}</div>
                  <div className="outline-jump-hint" data-psb="outline-variant-label">
                    {isHidden
                      ? ui.outlineHiddenTag
                      : block.source === 'project'
                        ? variantCount > 1
                          ? `${text.originProject} · ${variantLabel}`
                          : text.originProject
                        : variantLabel}
                  </div>
                </div>
                <div className="outline-actions">
                  <button
                    aria-label={`${text.up} ${label}`}
                    className="mini-icon-btn"
                    disabled={readOnly || index === 0}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!readOnly) {
                        update({ ...layout, blocks: moveBlock(layout.blocks, index, index - 1) });
                      }
                    }}
                    title={text.up}
                    type="button"
                  >
                    <ArrowUpIcon size={14} />
                  </button>
                  <button
                    aria-label={`${text.down} ${label}`}
                    className="mini-icon-btn"
                    disabled={readOnly || index === layout.blocks.length - 1}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!readOnly) {
                        update({ ...layout, blocks: moveBlock(layout.blocks, index, index + 1) });
                      }
                    }}
                    title={text.down}
                    type="button"
                  >
                    <ArrowDownIcon size={14} />
                  </button>
                  <button
                    aria-label={isHidden ? ui.outlineShow : ui.outlineHide}
                    aria-pressed={isHidden}
                    className="mini-icon-btn"
                    onClick={(event) => {
                      event.stopPropagation();
                      setHiddenInstanceIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(block.instanceId)) next.delete(block.instanceId);
                        else next.add(block.instanceId);
                        return next;
                      });
                    }}
                    title={isHidden ? ui.outlineShow : ui.outlineHide}
                    type="button"
                  >
                    {isHidden ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
                  </button>
                  <button
                    aria-label={`${text.remove} ${label}`}
                    className="mini-icon-btn danger"
                    disabled={readOnly}
                    onClick={(event) => {
                      event.stopPropagation();
                      setConfirmRemoveBlock({ index, label });
                    }}
                    title={text.remove}
                    type="button"
                  >
                    <TrashIcon size={14} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {removed === null ||
      layout.blocks.some((item) => item.instanceId === removed.block.instanceId) ? null : (
        <div className="psb-ed-undo-strip">
          <button
            className="btn btn-primary btn-sm"
            disabled={readOnly}
            id="block-undo-delete"
            onClick={() => {
              if (readOnly) return;
              if (layout.blocks.some((item) => item.instanceId === removed.block.instanceId)) {
                setRemoved(null);
                return;
              }
              const blocks = [...layout.blocks];
              blocks.splice(Math.min(removed.index, blocks.length), 0, removed.block);
              update({ ...layout, blocks });
              selectBlock(removed.block.instanceId);
              setRemoved(null);
            }}
            type="button"
          >
            {text.undo}
          </button>
        </div>
      )}

      {!isDetailPreset ? (
        <div className="outline-add-foot">
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setLeftTab('blocks')}
            type="button"
          >
            {ui.outlineGoAdd}
          </button>
        </div>
      ) : null}
    </div>
  );

  const knownFamilyTabIds = new Set([
    'all',
    'black-gold',
    'swiss-editorial',
    'soft-minimal',
    'project',
  ]);
  const extraFamilyTabs = Object.keys(familyCounts)
    .filter((id) => !knownFamilyTabIds.has(id) && (familyCounts[id] ?? 0) > 0)
    .map((id) => ({ id, label: id }));
  const familyTabs: readonly { readonly id: FamilyFilter; readonly label: string }[] = [
    { id: 'all', label: ui.familyAll },
    { id: 'black-gold', label: ui.familyBlackGold },
    { id: 'swiss-editorial', label: ui.familySwiss },
    { id: 'soft-minimal', label: ui.familySoft },
    ...extraFamilyTabs,
    { id: 'project', label: ui.familyCustom },
  ].filter((item) => item.id === 'all' || (familyCounts[item.id] ?? 0) > 0);

  const leftBlocksTabContent = (
    <div className="psb-ed-blocks-pane" data-psb="editor-left-blocks">
      <div className="psb-ed-blocks-bridge">
        <button
          className="btn btn-sm psb-ed-bridge-btn"
          data-psb="editor-open-template-library"
          onClick={() => navigateHash(templateLibraryHash('blocks'))}
          type="button"
        >
          <span>{ui.openTemplateLibrary}</span>
          <ArrowUpRightIcon size={14} />
        </button>
      </div>

      {props.catalogStatus === 'ready' ? null : (
        <p
          className="psb-builder-catalog-status"
          role={props.catalogStatus === 'failed' ? 'alert' : 'status'}
        >
          {props.catalogStatus === 'failed' ? text.failed : text.loading}
        </p>
      )}

      {(props.projectBlockDiagnostics ?? []).length > 0 ? (
        <div className="psb-project-block-errors" data-testid="project-block-errors">
          <InlineAlert title={text.projectBlockErrorsTitle} tone="warning">
            <ul>
              {(props.projectBlockDiagnostics ?? []).map((item, idx) => (
                <li key={idx}>{diagnosticMessage(item)}</li>
              ))}
            </ul>
          </InlineAlert>
        </div>
      ) : null}

      {props.catalogStatus !== 'loading' && props.blocks.length === 0 ? (
        <div className="psb-ed-empty-pane">
          <p role="status">{text.emptyLibrary}</p>
        </div>
      ) : props.blocks.length === 0 ? null : (
        <>
          {familyTabs.length > 2 ? (
            <div
              {...familyTabsFluid.railProps}
              className="tpl-family-bar"
              role="tablist"
              aria-label={bt.blockMetaFamily}
            >
              {familyTabsFluid.indicator}
              {familyTabs.map((fam) => (
                <button
                  aria-selected={familyFilter === fam.id}
                  className="tpl-family-btn"
                  key={fam.id}
                  onClick={() => {
                    setFamilyFilter(fam.id);
                    setBlockLimit(LIBRARY_BATCH_SIZE);
                  }}
                  role="tab"
                  type="button"
                >
                  <span>{fam.label}</span>
                  <span className="num">{familyCounts[fam.id]}</span>
                </button>
              ))}
            </div>
          ) : null}

          <div className="tpl-filter-bar">
            <input
              aria-label={pickerMsg.searchPlaceholder}
              className="field-input"
              data-psb="block-search-input"
              onChange={(event) => {
                setRawBlockQuery(event.target.value);
                setBlockLimit(LIBRARY_BATCH_SIZE);
              }}
              placeholder={pickerMsg.searchPlaceholder}
              ref={blockSearchInputRef}
              type="search"
              value={rawBlockQuery}
            />
            <div
              {...majorCatFluid.railProps}
              aria-label={text.category}
              className="tpl-cat-row"
              data-psb="block-major-categories"
              role="group"
            >
              {majorCatFluid.indicator}
              {MAJOR_BLOCK_CATEGORIES.filter((cat) => cat === 'all' || majorCounts[cat] > 0).map(
                (cat) => (
                  <button
                    aria-pressed={majorCategory === cat}
                    className="tpl-cat-btn"
                    data-psb={`block-major-${cat}`}
                    key={cat}
                    onClick={() => {
                      setMajorCategory(cat);
                      setFineCategory('all');
                      setBlockLimit(LIBRARY_BATCH_SIZE);
                    }}
                    type="button"
                  >
                    {pickerMsg.majorCategories[cat]} ({majorCounts[cat]})
                  </button>
                ),
              )}
            </div>
            <div className="tpl-subcat-row">
              {fineCategoryOptions.length > 0 ? (
                <Select
                  className="tpl-subcat-select"
                  dataPsb="block-fine-category"
                  groups={
                    fineCategoryOptions.some((opt) => opt.recommended) &&
                    fineCategoryOptions.some((opt) => !opt.recommended)
                      ? [
                          {
                            label: pickerMsg.fineCategoryRecommended,
                            options: fineCategoryOptions
                              .filter((opt) => opt.recommended)
                              .map((opt) => ({
                                value: opt.id,
                                label: `${opt.label} (${opt.count})`,
                              })),
                          },
                          {
                            label: pickerMsg.fineCategoryLabel,
                            options: fineCategoryOptions
                              .filter((opt) => !opt.recommended)
                              .map((opt) => ({
                                value: opt.id,
                                label: `${opt.label} (${opt.count})`,
                              })),
                          },
                        ]
                      : []
                  }
                  label={pickerMsg.fineCategoryLabel}
                  onValueChange={(nextValue) => {
                    setFineCategory(nextValue);
                    setBlockLimit(LIBRARY_BATCH_SIZE);
                  }}
                  options={[
                    {
                      value: 'all',
                      label: `${pickerMsg.fineCategoryAll} (${majorMatchedBlocks.length})`,
                    },
                    ...(fineCategoryOptions.some((opt) => opt.recommended) &&
                    fineCategoryOptions.some((opt) => !opt.recommended)
                      ? []
                      : fineCategoryOptions.map((opt) => ({
                          value: opt.id,
                          label: `${opt.label} (${opt.count})`,
                        }))),
                  ]}
                  size="sm"
                  value={effectiveFineCategory}
                  variant="ghost"
                />
              ) : null}
              <button
                aria-pressed={onlyFavorites}
                className={`tpl-cat-btn psb-ed-fav-filter-btn${onlyFavorites ? ' is-active' : ''}`}
                data-psb="editor-blocks-favorites-toggle"
                onClick={() => {
                  setOnlyFavorites((prev) => !prev);
                  setBlockLimit(LIBRARY_BATCH_SIZE);
                }}
                type="button"
              >
                <HeartIcon filled={onlyFavorites} size={14} />
                <span>{ui.favoritesOnly}</span>
              </button>
            </div>
          </div>

          <div className="tpl-grid">
            {visibleBlocks.map((block) => {
              const name = localizedName(block.manifest.name, lang);
              const fineSlug = normalizeBlockFineCategory(block);
              const fineLabel = fineCategoryDisplayLabel(fineSlug, pickerMsg.fineCategories);
              const variantCount = block.manifest.variants.length;
              const isCustom = block.origin === 'project';
              const activeForSelected =
                selected !== undefined &&
                selected.source !== 'system' &&
                selected.blockId === block.blockId;
              const itemKey = resolveBlockItemKey(block);
              const isFav = favoriteSet.has(itemKey);
              const firstVariantId = block.manifest.variants[0]?.id ?? 'default';
              const dims = getBlockThumbDimensions(block, firstVariantId, sitePreviewTone);
              const rawRatio = dims.width > 0 ? dims.height / dims.width : 420 / 640;
              const clampedRatio = Math.min(1.15, Math.max(0.34, rawRatio));
              const thumbAspectRatio = `${dims.width} / ${Math.round(dims.width * clampedRatio)}`;
              return (
                <div
                  className={`tpl-card${activeForSelected ? ' active' : ''}`}
                  data-origin={isCustom ? 'project' : 'official'}
                  key={blockCatalogKey(block)}
                >
                  {isCustom ? (
                    <span className="tpl-custom-badge">
                      <BlocksIcon size={12} style={{ marginRight: 4 }} />
                      <span>{text.originProject}</span>
                    </span>
                  ) : null}
                  <button
                    aria-label={`${ui.previewBlock} ${name}`}
                    className="tpl-thumb-frame psb-tpl-thumb-btn"
                    onClick={() => openBlockPreview(block)}
                    style={{ aspectRatio: thumbAspectRatio }}
                    title={bt.previewBlock}
                    type="button"
                  >
                    <BlockThumbImage
                      block={block}
                      client={props.client}
                      fallback={renderBlockSchematicSvg(block)}
                      tone={sitePreviewTone}
                      variantId={block.manifest.variants[0]?.id}
                    />
                  </button>
                  <div className="tpl-card-head">
                    <div className="psb-tpl-name-col">
                      <span className="tpl-card-name" title={name}>
                        {name}
                      </span>
                      <div className="psb-tpl-sub-row">
                        <span className="tpl-sub-tag">{fineLabel}</span>
                        {variantCount > 1 ? (
                          <span className="psb-tpl-variant-badge" data-psb="block-variant-count">
                            {interpolate(ui.variantCountBadge, { count: variantCount })}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="tpl-card-actions">
                      <button
                        aria-label={isFav ? ui.favoriteRemove : ui.favoriteAdd}
                        aria-pressed={isFav}
                        className={`tpl-act-btn tpl-act-icon${isFav ? ' is-favorited' : ''}`}
                        data-psb={`editor-block-fav-${block.blockId}`}
                        onClick={() => handleToggleFavorite(itemKey)}
                        title={isFav ? ui.favoriteRemove : ui.favoriteAdd}
                        type="button"
                      >
                        <HeartIcon filled={isFav} size={14} />
                      </button>
                      <button
                        aria-label={`${ui.previewBlock} ${name}`}
                        className="tpl-act-btn tpl-act-icon"
                        onClick={() => openBlockPreview(block)}
                        title={ui.previewBlock}
                        type="button"
                      >
                        <EyeIcon size={14} />
                      </button>
                      {selected !== undefined && selected.source !== 'system' ? (
                        <button
                          className="tpl-act-btn"
                          disabled={readOnly}
                          onClick={() => replaceCurrentBlock(block)}
                          title={bt.replaceCurrentBlock}
                          type="button"
                        >
                          {ui.replaceBlock}
                        </button>
                      ) : null}
                      <button
                        aria-label={name}
                        className="tpl-act-btn primary"
                        disabled={readOnly}
                        onClick={() => insertBlockIntoPage(block)}
                        type="button"
                      >
                        + {ui.insertBlock}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredBlocks.length > visibleBlocks.length ? (
            <div className="psb-tpl-more-wrap">
              <button
                className="btn btn-sm"
                data-psb="block-library-load-more"
                onClick={() => setBlockLimit((prev) => prev + LIBRARY_BATCH_SIZE)}
                type="button"
              >
                {formatBoardMsg(bt.loadMoreBlocks, {
                  count: filteredBlocks.length - visibleBlocks.length,
                })}
              </button>
            </div>
          ) : null}
        </>
      )}

      <div className="psb-ed-compositions-box">
        <CompositionPicker
          blockCount={layout.blocks.length}
          compositions={props.compositions}
          currentBlocks={layout.blocks.map((block) => block.blockId + ' / ' + block.variantId)}
          disabled={readOnly}
          locale={props.options.locale}
          onInstall={installCompositionToPage}
          onPreview={openCompositionPreview}
        />
      </div>
    </div>
  );

  const leftCollectionsTabContent = (
    <div className="ed-collections-pane" data-psb="editor-left-collections">
      <div className="ed-pages-head">
        <strong className="psb-ed-pane-heading">{ui.collectionsTitle}</strong>
        <a className="psb-builder-hint-link" href={routeToHash('collections')}>
          {ui.collectionsManage}
        </a>
      </div>

      <div className="ed-tree-scroll">
        <p className="psb-builder-hint">
          {collectionBindSlot !== null
            ? interpolate(ui.collectionsTargetHint, {
                slot: friendlyFieldLabel(
                  collectionBindSlot.input.name,
                  undefined,
                  lang,
                  collectionBindSlot.input.name,
                ),
              })
            : ui.collectionsNoTargetHint}
        </p>

        {collectionBindNote === null ? null : (
          <p className="psb-builder-hint" role="status">
            {collectionBindNote}
          </p>
        )}

        {collectionRows.length === 0 ? (
          <p className="psb-builder-hint">{ui.collectionsEmpty}</p>
        ) : (
          <div className="ed-tree-sec">
            {collectionRows.map(({ collection: col, depth }) => {
              const workIds = resolveCollectionWorkIds(props.options.collections, col.id, false, {
                works: props.options.works,
                assets: props.options.assets,
                locale: props.options.locale,
              });
              const usedOnPage = usedCollectionIds.has(col.id);
              return (
                <div
                  className={`ed-tree-row${usedOnPage ? ' is-selected' : ''}`}
                  key={col.id}
                  style={depth > 0 ? { paddingLeft: `${depth * 14}px` } : undefined}
                >
                  <div className="ed-tree-main psb-ed-collection-row">
                    <span className="ed-tree-name">
                      {depth > 0 ? '└ ' : ''}
                      {col.name}
                    </span>
                    <span className="ed-tree-badge num">
                      {formatBoardMsg(messages.collections.memberCount, { count: workIds.length })}
                    </span>
                  </div>
                  <div className="ed-tree-ops">
                    {usedOnPage ? (
                      <span className="ed-tree-badge is-home">{ui.collectionsBoundBadge}</span>
                    ) : null}
                    {collectionBindSlot !== null ? (
                      <button
                        className="btn btn-sm"
                        disabled={readOnly}
                        onClick={() => handleBindCollection(col)}
                        title={ui.collectionsBindCurrent}
                        type="button"
                      >
                        {ui.collectionsBindCurrent}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  // ------------------------------------------------------------------ 右栏 3 页签内容
  const pageSettingsPanel = (
    <div className="psb-ed-inspector-scroll" data-psb="builder-page-settings">
      <div className="insp-group">
        <div className="insp-sec-head">
          <span>{ui.pageBasicsHeading}</span>
        </div>

        <div className="insp-row">
          <div className="psb-locale-bar">
            <label className="insp-label" htmlFor="page-editor-title">
              {text.title}
            </label>
            {locales.length > 1 ? (
              <span className="psb-locale-progress num" data-psb="page-title-locale-progress">
                {`${titleFilledCount}/${locales.length}`}
              </span>
            ) : null}
          </div>
          <input
            className="field-input"
            data-psb="page-editor-title-input"
            disabled={readOnly}
            id="page-editor-title"
            placeholder={editLocale !== baseSourceLocale ? draft.title : undefined}
            onChange={(event) => {
              if (readOnly) return;
              const val = event.target.value;
              if (editLocale === baseSourceLocale) {
                const nextLocalized =
                  draft.titleLocalized === undefined
                    ? undefined
                    : { ...draft.titleLocalized, [baseSourceLocale]: val };
                onDraftChange({
                  ...draft,
                  title: val,
                  ...(nextLocalized === undefined ? {} : { titleLocalized: nextLocalized }),
                });
              } else {
                const nextLocalized = {
                  ...(draft.titleLocalized ?? {}),
                  [editLocale]: val,
                };
                if (draft.title.trim() !== '' && nextLocalized[baseSourceLocale] === undefined) {
                  nextLocalized[baseSourceLocale] = draft.title;
                }
                onDraftChange({ ...draft, titleLocalized: nextLocalized });
              }
            }}
            value={activeTitleText}
          />
        </div>

        <div className="insp-row">
          <div className="psb-locale-bar">
            <label className="insp-label" htmlFor="page-editor-intro">
              {text.intro}
            </label>
            {locales.length > 1 ? (
              <span className="psb-locale-progress num" data-psb="page-intro-locale-progress">
                {`${introFilledCount}/${locales.length}`}
              </span>
            ) : null}
          </div>
          {locales.length > 1 ? (
            <div {...introLocaleFluid.railProps} className="psb-builder-locale-pills">
              {introLocaleFluid.indicator}
              {locales.map((loc) => (
                <button
                  aria-pressed={introLocale === loc}
                  className={`psb-locale-pill${introLocale === loc ? ' is-active' : ''}`}
                  key={loc}
                  onClick={() => handleEditLocaleChange(loc)}
                  type="button"
                >
                  <span
                    aria-hidden="true"
                    className={`psb-locale-dot${
                      (loc === baseSourceLocale
                        ? draft.intro
                        : (draft.introLocales[loc] ?? '')
                      ).trim().length > 0
                        ? ' is-filled'
                        : ''
                    }`}
                  />
                  <span>{loc}</span>
                </button>
              ))}
            </div>
          ) : null}
          <textarea
            className="field-textarea"
            disabled={readOnly}
            id="page-editor-intro"
            placeholder={introLocale !== baseSourceLocale ? draft.intro : undefined}
            onChange={(event) => {
              if (readOnly) return;
              const val = event.target.value;
              if (introLocale === baseSourceLocale) {
                onDraftChange({ ...draft, intro: val });
              } else if (props.onIntroLocaleChange !== undefined) {
                props.onIntroLocaleChange(introLocale, val);
              } else {
                onDraftChange({
                  ...draft,
                  introLocales: { ...draft.introLocales, [introLocale]: val },
                });
              }
            }}
            value={activeIntroText}
          />
        </div>

        {props.onToggleNav !== undefined && selfPage !== undefined ? (
          <div className="insp-row">
            <Switch
              checked={selfInNav}
              disabled={readOnly || pageTreeBusy || isHomePage || isDetailPreset}
              label={ui.pageInNavLabel}
              onCheckedChange={(checked) => {
                if (readOnly || isHomePage || isDetailPreset) return;
                setPageTreeBusy(true);
                void props
                  .onToggleNav?.(selfPage, checked)
                  .then((res) => {
                    if (typeof res === 'string') setPageTreeAlert(res);
                  })
                  .finally(() => setPageTreeBusy(false));
              }}
            />
            {isHomePage || isDetailPreset ? (
              <p className="psb-builder-hint">{ui.pageInNavLocked}</p>
            ) : null}
          </div>
        ) : null}

        <div className="insp-row">
          <Switch
            checked={draft.withdrawn}
            disabled={readOnly}
            label={text.withdrawn}
            onCheckedChange={(checked) => {
              if (!readOnly) onDraftChange({ ...draft, withdrawn: checked });
            }}
          />
        </div>
      </div>

      <div className="insp-group">
        <div className="insp-sec-head">
          <span>{ui.pageChromeHeading}</span>
        </div>

        <div className="insp-row">
          <span className="insp-label">{ui.pageHeadingLabel}</span>
          <div
            {...pageHeadingFluid.railProps}
            aria-label={ui.pageHeadingLabel}
            className="param-seg"
            role="group"
          >
            {pageHeadingFluid.indicator}
            {(
              [
                { value: 'auto', label: ui.pageHeadingAuto },
                { value: 'show', label: ui.pageHeadingShow },
                { value: 'hide', label: ui.pageHeadingHide },
              ] as const
            ).map((opt) => {
              const active = (layout.pageHeading ?? 'auto') === opt.value;
              return (
                <button
                  aria-pressed={active}
                  className="btn btn-sm seg-btn"
                  disabled={readOnly}
                  key={opt.value}
                  onClick={() => {
                    if (!readOnly) update({ ...layout, pageHeading: opt.value });
                  }}
                  type="button"
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          {headingAdvisories.map((msg, idx) => (
            <InlineAlert key={idx} tone="warning">
              {msg}
            </InlineAlert>
          ))}
        </div>

        <div className="insp-row">
          <label className="insp-label" htmlFor="builder-chrome-nav">
            {ui.chromeNavLabel}
          </label>
          <Select
            disabled={readOnly}
            id="builder-chrome-nav"
            onValueChange={(nextValue) =>
              update({
                ...layout,
                chrome: {
                  ...layout.chrome,
                  navigation: nextValue as 'auto' | 'neutral',
                },
              })
            }
            options={[
              { value: 'auto', label: ui.chromeAuto },
              { value: 'neutral', label: ui.chromeNeutral },
            ]}
            size="sm"
            value={layout.chrome.navigation}
          />
        </div>

        <div className="insp-row">
          <label className="insp-label" htmlFor="builder-chrome-footer">
            {ui.chromeFooterLabel}
          </label>
          <Select
            disabled={readOnly}
            id="builder-chrome-footer"
            onValueChange={(nextValue) =>
              update({
                ...layout,
                chrome: {
                  ...layout.chrome,
                  footer: nextValue as 'auto' | 'neutral',
                },
              })
            }
            options={[
              { value: 'auto', label: ui.chromeAuto },
              { value: 'neutral', label: ui.chromeNeutral },
            ]}
            size="sm"
            value={layout.chrome.footer}
          />
        </div>
      </div>

      {props.onPageStructureChange !== undefined ||
      (props.onPageAddressSave !== undefined && props.pageAddresses !== undefined) ? (
        <div className="insp-group">
          <div className="insp-sec-head">
            <span>{ui.pageAddressHeading}</span>
          </div>

          {props.onPageAddressSave !== undefined && props.pageAddresses !== undefined ? (
            <div className="insp-row">
              <span className="insp-label">{pageMsg.pageSettings.addressSection}</span>
              {locales.map((loc) => {
                const savedAddr = props.pageAddresses?.[loc] ?? '';
                const currentAddr = addressDrafts[loc] ?? savedAddr;
                const changed = currentAddr !== savedAddr;
                return (
                  <div className="psb-builder-address-inline" key={loc}>
                    <AddressInput
                      disabled={readOnly || settingsBusy}
                      onChange={(val) => setAddressDrafts((prev) => ({ ...prev, [loc]: val }))}
                      value={currentAddr}
                    />
                    <button
                      className="btn btn-sm"
                      disabled={readOnly || settingsBusy || !changed}
                      onClick={() => {
                        setSettingsBusy(true);
                        void props.onPageAddressSave?.(loc, currentAddr).then((res) => {
                          setSettingsBusy(false);
                          if (res.ok) {
                            setAddressDrafts((prev) => {
                              const next = { ...prev };
                              delete next[loc];
                              return next;
                            });
                            setSettingsNote(pageMsg.pageSettings.addressSaved);
                          } else {
                            setSettingsNote(pageMsg.pageSettings.writeFailed);
                          }
                        });
                      }}
                      type="button"
                    >
                      {pageMsg.pageSettings.addressSave}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}

          {props.onPageStructureChange !== undefined && !isDetailPreset ? (
            <>
              <div className="insp-row">
                <label className="insp-label" htmlFor="builder-page-parent">
                  {pageMsg.pageSettings.parentLabel}
                </label>
                <Select
                  disabled={readOnly || settingsBusy}
                  id="builder-page-parent"
                  onValueChange={(val) => {
                    setSettingsBusy(true);
                    setSettingsNote(null);
                    void props
                      .onPageStructureChange?.({ parentId: val === '' ? null : val })
                      .then((res) => {
                        setSettingsBusy(false);
                        setSettingsNote(
                          res.ok
                            ? pageMsg.pageSettings.structureSaved
                            : pageMsg.pageSettings.writeFailed,
                        );
                      });
                  }}
                  options={[
                    { value: '', label: pageMsg.pageSettings.parentRoot },
                    ...parentOptions.map((p) => ({
                      value: p.id,
                      label: p.title,
                    })),
                  ]}
                  size="sm"
                  value={selfPage?.parentId ?? ''}
                />
              </div>
              <div className="insp-row">
                <div className="psb-inline-row">
                  <button
                    className="btn btn-sm"
                    disabled={readOnly || settingsBusy || siblingUpOrder === null}
                    onClick={() => {
                      if (siblingUpOrder === null) return;
                      setSettingsBusy(true);
                      void props.onPageStructureChange?.({ order: siblingUpOrder }).then((res) => {
                        setSettingsBusy(false);
                        setSettingsNote(
                          res.ok
                            ? pageMsg.pageSettings.structureSaved
                            : pageMsg.pageSettings.writeFailed,
                        );
                      });
                    }}
                    type="button"
                  >
                    {pageMsg.pageSettings.siblingMoveUp}
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={readOnly || settingsBusy || siblingDownOrder === null}
                    onClick={() => {
                      if (siblingDownOrder === null) return;
                      setSettingsBusy(true);
                      void props
                        .onPageStructureChange?.({ order: siblingDownOrder })
                        .then((res) => {
                          setSettingsBusy(false);
                          setSettingsNote(
                            res.ok
                              ? pageMsg.pageSettings.structureSaved
                              : pageMsg.pageSettings.writeFailed,
                          );
                        });
                    }}
                    type="button"
                  >
                    {pageMsg.pageSettings.siblingMoveDown}
                  </button>
                </div>
              </div>
            </>
          ) : null}

          {settingsNote === null ? null : (
            <p className="psb-builder-hint" role="status">
              {settingsNote}
            </p>
          )}
        </div>
      ) : null}

      <div className="insp-group">
        <div className="insp-sec-head">
          <span>{ui.pageActionsHeading}</span>
        </div>
        <div className="psb-ed-action-stack">
          {selfPage !== undefined &&
          canOfferSetHome(selfPage, props.options.pages) &&
          props.onSetHomePage !== undefined ? (
            <button
              className="btn btn-sm"
              data-psb="page-set-home"
              disabled={readOnly || pageTreeBusy}
              onClick={() => setConfirmHomeTarget(selfPage)}
              type="button"
            >
              {bt.setHomeAction}
            </button>
          ) : null}

          {!isHomePage && !isDetailPreset && props.onDuplicatePage !== undefined ? (
            <button
              className="btn btn-sm"
              data-psb="page-duplicate"
              disabled={readOnly || pageTreeBusy}
              onClick={() => {
                setPageTreeBusy(true);
                setDuplicateNote(null);
                void props.onDuplicatePage?.().then((res) => {
                  setPageTreeBusy(false);
                  if (res.ok && res.id !== undefined) {
                    setDuplicateNote(ui.duplicatePageDone);
                    navigateHash(pageEditorHash(res.id));
                  } else {
                    setDuplicateNote(ui.duplicatePageFailed);
                  }
                });
              }}
              type="button"
            >
              {ui.duplicatePageBtn}
            </button>
          ) : null}

          {selfPage !== undefined &&
          canOfferDeletePage(selfPage) &&
          props.onDeletePage !== undefined ? (
            <button
              className="btn btn-danger btn-sm"
              data-psb="page-delete"
              disabled={readOnly || pageTreeBusy}
              onClick={() => setConfirmDeleteTarget(selfPage)}
              type="button"
            >
              {bt.deletePageAction}
            </button>
          ) : isHomePage || isDetailPreset ? (
            <p className="psb-builder-hint">{ui.deletePageProtected}</p>
          ) : null}

          {duplicateNote === null ? null : (
            <p className="psb-builder-hint" role="status">
              {duplicateNote}
            </p>
          )}
        </div>

        {props.onExport !== undefined ? (
          <details className="more-details psb-ed-export-details">
            <summary>{text.export}</summary>
            <form
              className="more-details-body"
              onSubmit={(event) => {
                event.preventDefault();
                if (!readOnly) void props.onExport?.(exportName).then(setExported);
              }}
            >
              <div className="insp-row">
                <label className="insp-label" htmlFor="psb-export-comp-name">
                  {text.exportName}
                </label>
                <input
                  className="field-input"
                  disabled={readOnly}
                  id="psb-export-comp-name"
                  onChange={(event) => setExportName(event.target.value)}
                  required
                  value={exportName}
                />
              </div>
              <button
                className="btn btn-sm"
                disabled={readOnly || layout.blocks.length === 0}
                type="submit"
              >
                {text.export}
              </button>
              {exported === null ? null : (
                <p className="psb-builder-hint" role="status">
                  {exported ? text.exported : text.failed}
                </p>
              )}
            </form>
          </details>
        ) : null}
      </div>
    </div>
  );

  const blockInspectorPanel =
    selected?.source === 'design' || selected?.source === 'project' ? (
      <div className="psb-ed-inspector-scroll">
        <div className="insp-group">
          <BlockInspector
            block={selected}
            {...(props.client === undefined ? {} : { client: props.client })}
            disabled={readOnly}
            {...(props.fallbackDigests?.[selected.instanceId] === undefined
              ? {}
              : { fallbackDigests: props.fallbackDigests[selected.instanceId] })}
            focusRequestNonce={focusRequestNonce}
            key={selected.instanceId}
            manifest={selectedManifest}
            manifests={props.blocks}
            onChange={(block) =>
              update({
                ...layout,
                blocks: layout.blocks.map((entry) =>
                  entry.instanceId === block.instanceId ? block : entry,
                ),
              })
            }
            onPageHeadingChange={(nextHeading) => update({ ...layout, pageHeading: nextHeading })}
            options={{ ...props.options, locale: editLocale, blocks: layout.blocks }}
            locales={locales}
            sourceLocale={baseSourceLocale}
            pageHeading={layout.pageHeading ?? 'auto'}
            previewTone={sitePreviewTone}
          />
        </div>
      </div>
    ) : (
      <div className="psb-ed-inspector-scroll">
        <div className="psb-inspector-empty">
          <p>{selected === undefined ? ui.selectBlockHint : text.legacy}</p>
          <div className="psb-inline-row">
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                setLeftTab('blocks');
                setLeftCollapsed(false);
                if (narrowViewport) setStructureOpen(true);
              }}
              type="button"
            >
              {ui.goBlocksTab}
            </button>
            <button className="btn btn-sm" onClick={() => setRightTab('page')} type="button">
              {ui.goPageTab}
            </button>
          </div>
        </div>
      </div>
    );

  const themeInspectorPanel = (
    <div className="psb-ed-inspector-scroll">
      {props.styleFamily !== undefined || props.client !== undefined ? (
        <div className="insp-group">
          <div className="insp-sec-head">
            <span>{ui.themeFamilyLabel}</span>
          </div>
          {props.styleFamily !== undefined ? (
            <p className="psb-ed-family-tag num">
              {props.styleFamily.id} · v{props.styleFamily.version}
            </p>
          ) : null}
          {props.client !== undefined ? (
            <button
              className="btn btn-sm"
              data-psb="builder-open-template-swap"
              disabled={readOnly}
              onClick={() => setSwapDialogOpen(true)}
              type="button"
            >
              {ui.themeSwapBtn}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="insp-group">
        {props.onSiteThemeChange === undefined ? (
          <p className="psb-builder-hint">{ui.themeUnavailable}</p>
        ) : (
          <SiteThemePanel
            compact
            disabled={readOnly}
            onChange={(nextTheme) => {
              if (!readOnly) props.onSiteThemeChange?.(nextTheme);
            }}
            value={props.siteTheme}
          />
        )}
      </div>
    </div>
  );

  // ------------------------------------------------------------------ 左右栏壳体
  const leftPanelEl = (
    <aside
      aria-label={ui.leftPanelAria}
      className="editor-left"
      data-open={String(narrowViewport && structureOpen)}
      data-psb="builder-left-panel"
      hidden={previewMode}
      id="editor-left"
    >
      <div className="narrow-drawer-head">
        <strong className="psb-ed-drawer-title">{ui.leftDrawerTitle}</strong>
        <button
          aria-label={pageMsg.builder.narrowClose}
          className="icon-btn icon-btn-sm"
          onClick={() => setStructureOpen(false)}
          title={pageMsg.builder.narrowClose}
          type="button"
        >
          <CloseIcon size={14} />
        </button>
      </div>

      <div className="ed-pane-tabs-head">
        <div
          {...leftTabsFluid.railProps}
          aria-label={bt.leftTabNavLabel}
          className="panel-tabs ed-left-tabs"
          data-psb="editor-left-tabs"
          role="tablist"
        >
          {leftTabsFluid.indicator}
          {(
            [
              { id: 'pages', label: ui.tabPages },
              { id: 'outline', label: `${ui.tabOutline} (${layout.blocks.length})` },
              { id: 'blocks', label: ui.tabBlocks },
              { id: 'collections', label: ui.tabCollections },
            ] as const
          ).map((tab) => (
            <button
              aria-selected={leftTab === tab.id}
              className="panel-tab"
              data-psb={`editor-left-tab-${tab.id}`}
              key={tab.id}
              onClick={() => setLeftTab(tab.id)}
              role="tab"
              type="button"
            >
              {tab.label}
            </button>
          ))}
        </div>
        {narrowViewport ? null : (
          <button
            aria-label={ui.foldLeft}
            aria-pressed={leftCollapsed}
            className="pane-fold-btn psb-ed-inline-fold"
            onClick={() => setLeftCollapsed(true)}
            title={ui.foldLeft}
            type="button"
          >
            <PanelLeftIcon size={14} />
          </button>
        )}
      </div>

      <div className="panel-scroll psb-ed-panel-scroll">
        {leftTab === 'pages'
          ? leftPagesTabContent
          : leftTab === 'outline'
            ? leftOutlineTabContent
            : leftTab === 'blocks'
              ? leftBlocksTabContent
              : leftCollectionsTabContent}
      </div>
    </aside>
  );

  const rightPanelEl = (
    <aside
      aria-label={text.inspector}
      className="editor-right"
      data-open={String(narrowViewport && inspectorOpen)}
      data-psb="builder-inspector"
      hidden={previewMode}
      id="editor-right"
    >
      <div className="narrow-drawer-head">
        <strong className="psb-ed-drawer-title">{text.inspector}</strong>
        <button
          aria-label={pageMsg.builder.narrowClose}
          className="icon-btn icon-btn-sm"
          onClick={() => setInspectorOpen(false)}
          title={pageMsg.builder.narrowClose}
          type="button"
        >
          <CloseIcon size={14} />
        </button>
      </div>

      <div className="ed-pane-tabs-head">
        <div
          {...rightTabsFluid.railProps}
          aria-label={text.inspector}
          className="panel-tabs ed-right-tabs"
          data-psb="editor-right-tabs"
          role="tablist"
        >
          {rightTabsFluid.indicator}
          {(
            [
              { id: 'block', label: ui.tabBlock },
              { id: 'page', label: ui.tabPage },
              { id: 'theme', label: ui.tabTheme },
            ] as const
          ).map((tab) => (
            <button
              aria-selected={rightTab === tab.id}
              className="panel-tab"
              data-psb={`editor-right-tab-${tab.id}`}
              key={tab.id}
              onClick={() => setRightTab(tab.id)}
              role="tab"
              type="button"
            >
              {tab.label}
            </button>
          ))}
        </div>
        {narrowViewport ? null : (
          <button
            aria-label={ui.foldRight}
            aria-pressed={rightCollapsed}
            className="pane-fold-btn psb-ed-inline-fold"
            onClick={() => setRightCollapsed(true)}
            title={ui.foldRight}
            type="button"
          >
            <PanelRightIcon size={14} />
          </button>
        )}
      </div>

      <div className="panel-scroll psb-ed-panel-scroll">
        {locales.length > 1 && (rightTab === 'block' || rightTab === 'page') ? (
          <div className="psb-locale-bar" data-psb="editor-edit-locale-bar">
            <div
              {...editLocaleFluid.railProps}
              className="psb-locale-pills"
              role="group"
              aria-label={
                lang === 'en'
                  ? 'Editing language'
                  : lang === 'ja'
                    ? '編集言語'
                    : lang === 'zh-TW'
                      ? '編輯語言'
                      : '编辑语言'
              }
            >
              {editLocaleFluid.indicator}
              {locales.map((loc) => (
                <button
                  aria-pressed={editLocale === loc}
                  className={`psb-locale-pill${editLocale === loc ? ' is-active' : ''}`}
                  data-psb={`editor-edit-locale-${loc}`}
                  key={loc}
                  onClick={() => handleEditLocaleChange(loc)}
                  type="button"
                >
                  <span>{localeDisplayName(loc)}</span>
                </button>
              ))}
            </div>
            {props.onPreviewLocaleChange !== undefined ? (
              <button
                aria-pressed={syncPreviewOnEditLocale}
                className="psb-icon-action-btn"
                data-psb="editor-sync-preview-locale"
                onClick={() => setSyncPreviewOnEditLocale((prev) => !prev)}
                type="button"
              >
                <LinkIcon size={12} />
                <span>
                  {lang === 'en'
                    ? 'Sync preview'
                    : lang === 'ja'
                      ? 'プレビュー連動'
                      : lang === 'zh-TW'
                        ? '同步預覽'
                        : '同步预览'}
                </span>
              </button>
            ) : null}
          </div>
        ) : null}
        {rightTab === 'block'
          ? blockInspectorPanel
          : rightTab === 'page'
            ? pageSettingsPanel
            : themeInspectorPanel}
      </div>
    </aside>
  );

  return (
    <section
      className="psb-block-editor"
      data-psb="block-editor"
      data-readonly={readOnly ? 'true' : undefined}
      data-testid="block-editor"
    >
      <TopbarPortal
        center={portalCenterControls}
        fallback={
          <div className="psb-editor-fallback-bar" data-psb="editor-fallback-bar">
            {portalLeftControls}
            {portalCenterControls}
            {portalRightSave}
          </div>
        }
        left={portalLeftControls}
        rightSave={portalRightSave}
      />

      {readOnly ? (
        <div className="psb-builder-lock-wrap">
          <ReadOnlyBanner
            reason={`${bt.readOnlyBannerTitle}${messages.app.colon}${bt.readOnlyBannerDetail}`}
          />
        </div>
      ) : null}

      {props.state.outcome?.kind === 'failed' || diagnostics.length > 0 ? (
        <div className="psb-builder-diagnostics-alert" role="alert">
          <InlineAlert
            title={
              text.failed +
              (props.state.outcome?.kind === 'failed'
                ? ' (' +
                  (errorKindLabels[props.state.outcome.errorKind] ??
                    props.state.outcome.errorKind) +
                  ')'
                : '')
            }
            tone="danger"
          >
            <div className="psb-builder-diagnostics-list">
              {diagnostics.map((diagnostic, index) => {
                const targetInstanceId = resolveDiagnosticInstanceId(diagnostic, layout.blocks);
                const inputName = diagnostic.params['inputName'];
                if (targetInstanceId === undefined) {
                  return <p key={index}>{diagnosticMessage(diagnostic)}</p>;
                }
                return (
                  <button
                    className="btn btn-sm"
                    data-testid="block-diagnostic"
                    key={index}
                    onClick={() => {
                      selectAndFocus(
                        targetInstanceId,
                        typeof inputName === 'string' ? inputName : undefined,
                      );
                    }}
                    type="button"
                  >
                    {diagnosticMessage(diagnostic)}
                  </button>
                );
              })}
            </div>
          </InlineAlert>
        </div>
      ) : null}

      <div
        className="editor-wrap"
        data-left-collapsed={String(!narrowViewport && (leftCollapsed || previewMode))}
        data-right-collapsed={String(!narrowViewport && (rightCollapsed || previewMode))}
        id="view-editor"
      >
        {leftPanelEl}

        <DevicePreviewCanvas
          blocks={layout.blocks}
          {...(props.buildFailed === true ? { buildFailed: true } : {})}
          {...(props.building === true ? { building: true } : {})}
          device={device}
          dirty={dirty}
          {...(props.preview !== undefined ? { fallbackPreview: props.preview } : {})}
          hiddenInstanceIds={hiddenInstanceIds}
          locales={locales}
          manifests={props.blocks}
          {...(props.onOpenPreviewWindow !== undefined
            ? { onOpenPreviewWindow: props.onOpenPreviewWindow }
            : {})}
          onPickText={(target) => {
            if (readOnly) return;
            if (target.ensureText === true) {
              const block = layout.blocks.find((entry) => entry.instanceId === target.instanceId);
              if (block !== undefined && block.bindings[target.inputName] === undefined) {
                update({
                  ...layout,
                  blocks: layout.blocks.map((entry) =>
                    entry.instanceId === target.instanceId
                      ? ({
                          ...entry,
                          bindings: {
                            ...entry.bindings,
                            [target.inputName]: {
                              type: 'text',
                              value: { [editLocale]: '' },
                            },
                          },
                        } as PageLayout['blocks'][number])
                      : entry,
                  ),
                });
              }
            }
            selectAndFocus(target.instanceId, target.inputName);
          }}
          {...(props.onPreviewLocaleChange !== undefined
            ? { onPreviewLocaleChange: props.onPreviewLocaleChange }
            : {})}
          onRefresh={props.onBuild}
          onSelectBlock={(instanceId) => {
            selectBlock(instanceId);
            setRightCollapsed(false);
            if (narrowViewport) setInspectorOpen(true);
          }}
          options={props.options}
          {...(props.allAddresses?.[props.previewLocale ?? props.options.locale] !== undefined
            ? {
                workAddresses: props.allAddresses[props.previewLocale ?? props.options.locale],
              }
            : {})}
          {...(props.routeHistory !== undefined ? { routeHistory: props.routeHistory } : {})}
          {...(props.onRouteHistoryChange !== undefined
            ? { onRouteHistoryChange: props.onRouteHistoryChange }
            : {})}
          pageId={props.options.pageId}
          {...(selfPage?.kind !== undefined ? { pageKind: selfPage.kind } : {})}
          pages={props.options.pages}
          pageTitle={draft.title || pageMsg.untitled}
          preview={props.previewState}
          previewAddress={
            props.previewAddress ??
            props.pageAddresses?.[props.previewLocale ?? props.options.locale] ??
            ''
          }
          previewLocale={props.previewLocale ?? props.options.locale}
          previewMode={previewMode}
          readOnly={readOnly}
          {...(props.site?.name !== undefined ? { siteName: props.site.name } : {})}
          selectedInstanceId={selectedId}
          sourceLocale={baseSourceLocale}
          {...(!previewMode && !isDetailPreset && !readOnly
            ? {
                stageFooter: (
                  <div className="psb-stage-insert-bar">
                    <button
                      className="btn btn-sm psb-stage-insert-btn"
                      data-psb="editor-stage-insert-block"
                      onClick={handleStageInsertClick}
                      type="button"
                    >
                      {ui.stageInsertBlock}
                    </button>
                  </div>
                ),
              }
            : {})}
          works={props.options.works}
        />

        {rightPanelEl}
      </div>

      {narrowViewport && !previewMode && (structureOpen || inspectorOpen) ? (
        <div
          aria-hidden="true"
          className="narrow-backdrop"
          onClick={() => {
            setStructureOpen(false);
            setInspectorOpen(false);
          }}
        />
      ) : null}

      {/* 新建页面弹窗 (#new-page-modal) */}
      {!createPageOpen ? null : (
        <dialog
          aria-label={ui.newPageTitle}
          className="modal-dialog psb-new-page-dialog"
          data-psb="new-page-modal"
          id="new-page-modal"
          onCancel={(event) => {
            event.preventDefault();
            setCreatePageOpen(false);
          }}
          onClick={(event) => {
            if (event.target === newPageModalRef.current) setCreatePageOpen(false);
          }}
          ref={newPageModalRef}
        >
          <div className="psb-ed-modal-head">
            <strong>{ui.newPageTitle}</strong>
            <button
              aria-label={text.cancel}
              className="icon-btn icon-btn-sm"
              onClick={() => setCreatePageOpen(false)}
              type="button"
            >
              <CloseIcon size={14} />
            </button>
          </div>
          <div className="psb-ed-modal-body">
            <div className="insp-row">
              <label className="insp-label" htmlFor="np-title">
                {ui.newPageNameLabel}
              </label>
              <input
                className="field-input"
                id="np-title"
                onChange={(event) => {
                  const val = event.target.value;
                  setNewPageTitle(val);
                  if (!newPageAddressTouched) {
                    setNewPageAddress(slugifyTitle(val));
                  }
                }}
                placeholder={ui.newPageNamePlaceholder}
                type="text"
                value={newPageTitle}
              />
            </div>

            <div className="insp-row">
              <label className="insp-label" htmlFor="np-kind">
                {ui.newPageKindLabel}
              </label>
              <Select
                id="np-kind"
                onValueChange={(nextValue) => setNewPageKind(nextValue as CreatePageKind)}
                options={[
                  { value: 'gallery', label: ui.newPageKindGallery },
                  { value: 'about', label: ui.newPageKindAbout },
                  { value: 'custom', label: ui.newPageKindCustom },
                ]}
                value={newPageKind}
              />
            </div>

            <div className="insp-row">
              <label className="insp-label">
                {ui.newPageAddressLabel}
                <AddressInput
                  invalid={newPageAddressIssue !== null && newPageAddress !== ''}
                  onChange={(val) => {
                    setNewPageAddressTouched(true);
                    setNewPageAddress(val);
                  }}
                  value={newPageAddress}
                />
              </label>
              {newPageAddressIssue !== null && newPageAddress !== '' ? (
                <p className="psb-builder-save-blocked" role="alert">
                  {newPageAddressIssue === 'reserved'
                    ? pcMsg.addressReserved
                    : newPageAddressIssue === 'taken'
                      ? pcMsg.addressTaken
                      : pcMsg.addressInvalid}
                </p>
              ) : null}
              {newPagePrefixIssue ? (
                <p className="psb-builder-save-blocked" role="alert">
                  {interpolate(pcMsg.addressPrefixInvalid, {
                    prefix: newPageParentAddress ?? '',
                  })}
                </p>
              ) : null}
            </div>

            <div className="insp-row">
              <label className="insp-label" htmlFor="np-parent">
                {ui.newPageParentLabel}
              </label>
              <Select
                id="np-parent"
                onValueChange={setNewPageParentId}
                options={[
                  { value: '', label: ui.newPageParentRoot },
                  ...props.options.pages
                    .filter((p) => p.kind !== 'detail-preset')
                    .map((p) => ({
                      value: p.id,
                      label: p.title,
                    })),
                ]}
                value={newPageParentId}
              />
            </div>

            <label className="psb-ed-check-row">
              <input
                checked={newPageInNav}
                onChange={(event) => setNewPageInNav(event.target.checked)}
                type="checkbox"
              />
              <span>{ui.newPageInNavLabel}</span>
            </label>

            {newPageError === null ? null : <InlineAlert title={newPageError} tone="danger" />}
          </div>
          <div className="picker-foot psb-ed-modal-foot">
            <button className="btn btn-sm" onClick={() => setCreatePageOpen(false)} type="button">
              {text.cancel}
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={!canCreateNewPage}
              onClick={() => void submitNewPage()}
              type="button"
            >
              {newPageBusy ? ui.newPageCreating : ui.newPageSubmit}
            </button>
          </div>
        </dialog>
      )}

      {/* 三档全站风格切换弹窗 */}
      {props.client !== undefined ? (
        <StyleSwapDialog
          open={swapDialogOpen}
          currentFamilyId={props.styleFamily?.id ?? 'swiss-editorial'}
          currentTheme={props.siteTheme}
          availableFamilies={availableFamilies}
          starters={starters}
          uiLang={lang}
          client={props.client}
          copy={tlCopy}
          readOnly={readOnly}
          onClose={() => setSwapDialogOpen(false)}
          onPreviewStarter={(starter) =>
            setPreviewTarget({
              kind: 'starter',
              starter,
              title: pickLocalizedText(starter.name, lang, { sourceLocale: 'zh-CN' }) || starter.id,
              subtitle: tlCopy.families[starter.styleFamilyId]?.name ?? starter.styleFamilyId,
            })
          }
          onSwapped={() => {
            void Promise.resolve(props.onPagesUpdated?.()).finally(() => {
              props.onBuild();
            });
          }}
        />
      ) : null}

      {/* 统一多设备实时预览弹窗 */}
      <DevicePreviewModal
        open={previewTarget !== null}
        target={previewTarget}
        tone={sitePreviewTone}
        locale={props.previewLocale ?? props.options.locale}
        {...(siteButtonKit !== undefined ? { buttonKit: siteButtonKit } : {})}
        isFavorite={
          previewTarget !== null && previewTarget.kind !== 'starter'
            ? favoriteSet.has(previewTarget.itemKey)
            : false
        }
        onToggleFavorite={handleToggleFavorite}
        copy={tlCopy}
        onClose={() => setPreviewTarget(null)}
        primaryActions={previewPrimaryActions}
      />

      {/* 删除板块确认 */}
      <ConfirmDialog
        cancelLabel={text.cancel}
        confirmLabel={bt.deleteBlockConfirmOk}
        message={
          confirmRemoveBlock === null
            ? ''
            : formatBoardMsg(bt.deleteBlockConfirmBody, { title: confirmRemoveBlock.label })
        }
        onCancel={() => setConfirmRemoveBlock(null)}
        onConfirm={() => {
          const target = confirmRemoveBlock;
          setConfirmRemoveBlock(null);
          if (target === null || readOnly) return;
          const block = layout.blocks[target.index];
          if (block === undefined) return;
          setRemoved({ block, index: target.index });
          update({
            ...layout,
            blocks: layout.blocks.filter((_, pos) => pos !== target.index),
          });
          selectBlock(
            layout.blocks[target.index + 1]?.instanceId ??
              layout.blocks[target.index - 1]?.instanceId ??
              null,
          );
        }}
        open={confirmRemoveBlock !== null}
        title={bt.deleteBlockConfirmTitle}
        tone="danger"
      />

      {/* 设为首页确认 */}
      <ConfirmDialog
        cancelLabel={text.cancel}
        confirmLabel={bt.setHomeConfirmOk}
        message={
          confirmHomeTarget === null
            ? ''
            : formatBoardMsg(bt.setHomeConfirmBody, { title: confirmHomeTarget.title })
        }
        onCancel={() => {
          if (!pageTreeBusy) setConfirmHomeTarget(null);
        }}
        onConfirm={() => {
          const target = confirmHomeTarget;
          if (target === null || pageTreeBusy || props.onSetHomePage === undefined) return;
          setPageTreeBusy(true);
          setPageTreeAlert(null);
          void props
            .onSetHomePage(target.id)
            .then((res) => {
              if (typeof res === 'string') setPageTreeAlert(res);
              else if (!res) setPageTreeAlert(pageMsg.setHomeFailed);
            })
            .finally(() => {
              setPageTreeBusy(false);
              setConfirmHomeTarget(null);
            });
        }}
        open={confirmHomeTarget !== null}
        pending={pageTreeBusy}
        title={bt.setHomeConfirmTitle}
      />

      {/* 删除页面确认 */}
      <ConfirmDialog
        cancelLabel={text.cancel}
        confirmLabel={bt.deletePageConfirmOk}
        message={
          confirmDeleteTarget === null
            ? ''
            : formatBoardMsg(bt.deletePageConfirmBody, { title: confirmDeleteTarget.title })
        }
        onCancel={() => {
          if (!pageTreeBusy) setConfirmDeleteTarget(null);
        }}
        onConfirm={() => {
          const target = confirmDeleteTarget;
          if (target === null || pageTreeBusy || props.onDeletePage === undefined) return;
          setPageTreeBusy(true);
          setPageTreeAlert(null);
          void props
            .onDeletePage(target.id)
            .then((res) => {
              if (typeof res === 'string') {
                setPageTreeAlert(res);
                return;
              }
              if (!res) {
                setPageTreeAlert(bt.deletePageFailed);
                return;
              }
              if (target.id === props.options.pageId) {
                navigateHash(routeToHash('project'));
              }
            })
            .finally(() => {
              setPageTreeBusy(false);
              setConfirmDeleteTarget(null);
            });
        }}
        open={confirmDeleteTarget !== null}
        pending={pageTreeBusy}
        title={bt.deletePageConfirmTitle}
        tone="danger"
      />
    </section>
  );
}
