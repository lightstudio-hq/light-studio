/**
 * 页面编辑页的容器（Wave 4 S5；Wave 9 S3 模块字段编辑；Wave 12 S2 正文与导航
 * 退场）：取数（`getPageContent`）→ 交给纯展示层（PageEditorView）→ 保存
 * （`savePage`，服务端走 `.lock`）→ 成功后通知外层重拉全局状态（列表的标题/
 * 撤下标记跟着变）。
 *
 * 可编辑的 frontmatter 键：title / intro（源语言那条，其它语言键保留）/
 * withdrawn + `modules`（只编辑已有模块的字段与顺序，不新增模块类型；
 * ADR-0031 / D-164）。order、parentId 不进补丁；`body` 与 `inNavigation`
 * 自 Wave 12 S2 起不发（ADR-0057 / D-196、ADR-0058 / D-197）——正文退出界面
 * 编辑，导航状态从 `/api/state` 的派生投影只读展示。
 * 界面层不碰 fs / git（ARCHITECTURE.md §11.1）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { useStudioClient } from '../../data/context.js';
import {
  errorKindLabels,
  formatLocaleList,
  interpolate,
  messages,
  useUiLanguage,
} from '../../app/messages.js';
import { markPreviewStale, previewStaleSince } from '../../app/preview-staleness.js';
import { initialBuildView } from '../../data/build-events.js';
import { LatestBuildQueue } from '../../data/latest-build.js';
import type { BlocksPayload, CompositionsPayload } from '../../data/client.js';
import type { BuildViewState } from '../../data/build-events.js';
import type {
  AssetSummaryView,
  CollectionSummaryView,
  ErrorKind,
  AppDiagnostic,
  Localized,
  LockSnapshotView,
  PageSummaryView,
  ProjectView,
  SiteThemeView,
  SiteView,
  WorkSummaryView,
} from '../../data/types.js';
import { buildToggledNavigation } from '../../routes/pages-page-model.js';
import { PageEditorView } from './PageEditorView.js';
import { LegacyPageSummary } from './LegacyPageSummary.js';
import { BlockEditorView } from './BlockEditorView.js';
import { filterBlockCatalog } from './block-editor-model.js';
import {
  getCachedEditorCatalog,
  invalidateEditorCatalog,
  loadEditorCatalog,
  updateCachedEditorCompositions,
} from './editor-catalog-cache.js';
import type {
  PageEditorViewState,
  PagePreviewState,
  PageSettingsWriteResult,
} from './PageEditorView.js';
import {
  addCatalogEntry,
  addFixedWork,
  addFixedWorks,
  advancePageSession,
  beginPageSaveAttempt,
  buildPagePatch,
  duplicateModule,
  extractPageAddresses,
  finishPageSaveAttempt,
  insertModule,
  insertModuleGroup,
  isPageDirty,
  moveCatalogEntry,
  moveCatalogEntryTo,
  moveFixedWork,
  moveFixedWorkTo,
  moveModule,
  moveModuleTo,
  readPageDraft,
  removeCatalogEntry,
  removeFixedWork,
  removeModule,
  switchSourceMode,
  updateCatalogEntry,
  updateFollowSource,
  updateModuleTitle,
  updateSectionIntro,
} from './page-editor-model.js';
import type {
  CatalogEntryDraft,
  ModuleGroupKind,
  NewModuleKind,
  PageDraft,
  PageModuleDraft,
  PageSaveSessionState,
} from './page-editor-model.js';

export interface PageEditorPageProps {
  /** 当前已打开项目的根目录，用于按站点隔离编辑器目录缓存。 */
  readonly projectRoot?: string;
  readonly styleFamily?: Readonly<{ id: string; version: string; digest: string }>;
  readonly siteTheme?: SiteThemeView;
  /** 页面 id（路由 `#/pages/<id>` 的第二段）。 */
  readonly pageId: string;
  /** 站点源语言（project.site.sourceLocale）：简介编辑与保存都按它取/放。 */
  readonly sourceLocale: string;
  /** 站点语言集（`site.locales`，S5 预览语言切换）。 */
  readonly locales?: readonly string[];
  /** 地址表（`project.addresses`，S5 iframe 指向当前页）。 */
  readonly addresses?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /**
   * 模块字段编辑的候选项（`/api/state` 的同一次快照）：目标页面、合集、
   * 作品与素材。缺省空数组——SSR / 旧调用方仍可渲染只读摘要。
   */
  readonly pages?: readonly PageSummaryView[];
  readonly collections?: readonly CollectionSummaryView[];
  readonly works?: readonly WorkSummaryView[];
  readonly assets?: readonly AssetSummaryView[];
  /** 保存成功后通知外层（StudioApp 重拉 /api/state，列表投影跟着变）。 */
  readonly onSaved?: () => void;
  /** 外层协作锁态（SSE session.locked / session.released 实时透传）。 */
  readonly readOnly?: boolean;
  /** 切页保留预览模式与跳转轨迹（可选受控）。 */
  readonly previewMode?: boolean;
  readonly onPreviewModeChange?: (next: boolean) => void;
  readonly routeHistory?: readonly Readonly<{ pageId: string; title: string }>[];
  readonly onRouteHistoryChange?: (
    next: readonly Readonly<{ pageId: string; title: string }>[],
  ) => void;
  /** 由外层已加载的 `/api/state` 透传，避免进入编辑器时再次请求。 */
  readonly site?: SiteView;
  readonly navigation?: ProjectView['navigation'];
  readonly schemaVersion?: number;
  readonly lock?: LockSnapshotView | null;
  /** Wave 2B 常驻顶栏集成口：外层 StudioApp 托管统一 Edit↔Board 页签时隐藏内嵌副本。 */
  readonly hideModeTabsInCenterPortal?: boolean;
}

type ReadyState = Extract<PageEditorViewState, { status: 'ready' }>;

interface CachedPageEntry {
  readonly saved: PageDraft;
  readonly introAll: Readonly<Record<string, unknown>>;
  readonly fallbackDigests: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

// A-03：客户端按 StudioClient 实例与 pageId 热缓存最近打开的页面内容，跨路由再进入编辑器瞬时就绪，
// 并在后台静默重校验；SSR 下严禁读缓存以维持首渲 loading 契约。
const warmPageDraftCache = new WeakMap<object, Map<string, CachedPageEntry>>();

function warmPageCacheKey(
  projectRoot: string | undefined,
  pageId: string,
  sourceLocale: string,
): string {
  return `${projectRoot ?? ''}::${pageId}::${sourceLocale}`;
}

function readWarmPageDraft(
  client: object,
  projectRoot: string | undefined,
  pageId: string,
  sourceLocale: string,
): CachedPageEntry | null {
  if (typeof window === 'undefined') return null;
  return (
    warmPageDraftCache.get(client)?.get(warmPageCacheKey(projectRoot, pageId, sourceLocale)) ?? null
  );
}

function writeWarmPageDraft(
  client: object,
  projectRoot: string | undefined,
  pageId: string,
  sourceLocale: string,
  entry: CachedPageEntry,
): void {
  if (typeof window === 'undefined') return;
  let bucket = warmPageDraftCache.get(client);
  if (bucket === undefined) {
    bucket = new Map<string, CachedPageEntry>();
    warmPageDraftCache.set(client, bucket);
  }
  bucket.set(warmPageCacheKey(projectRoot, pageId, sourceLocale), entry);
}

function deleteWarmPageDraft(
  client: object,
  projectRoot: string | undefined,
  pageId: string,
  sourceLocale: string,
): void {
  if (typeof window === 'undefined') return;
  warmPageDraftCache.get(client)?.delete(warmPageCacheKey(projectRoot, pageId, sourceLocale));
}

function clearWarmPageDrafts(client: object): void {
  warmPageDraftCache.delete(client);
}

const NO_COLLECTIONS: readonly CollectionSummaryView[] = [];
const MAX_UNDO_STEPS = 50;
const TEXT_COALESCE_MS = 450;

function sameSiteTheme(a: SiteThemeView | undefined, b: SiteThemeView | undefined): boolean {
  if (a === b) return true;
  return (
    a?.palette === b?.palette &&
    a?.fontPair === b?.fontPair &&
    a?.radiusTier === b?.radiusTier &&
    a?.buttonKit === b?.buttonKit &&
    a?.scalePreset === b?.scalePreset
  );
}

function pruneSavedFooterOverrides(
  current: Record<string, string>,
  submitted: Readonly<Record<string, string>>,
): Record<string, string> {
  let changed = false;
  const next: Record<string, string> = { ...current };
  for (const [loc, value] of Object.entries(submitted)) {
    if (loc in next && next[loc] === value) {
      delete next[loc];
      changed = true;
    }
  }
  return changed ? next : current;
}

export function PageEditorPage(props: PageEditorPageProps): ReactElement {
  const uiLang = useUiLanguage();
  const client = useStudioClient();
  const initialWarmEntry = useMemo(
    () => readWarmPageDraft(client, props.projectRoot, props.pageId, props.sourceLocale),
    // 仅在首次挂载读取一次热缓存；换 pageId 由外层 key 重挂载。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const currentPageKey = warmPageCacheKey(props.projectRoot, props.pageId, props.sourceLocale);
  const [trackedPageKey, setTrackedPageKey] = useState(currentPageKey);
  const [state, setState] = useState<PageEditorViewState>(() =>
    initialWarmEntry !== null
      ? {
          status: 'ready',
          draft: initialWarmEntry.saved,
          saved: initialWarmEntry.saved,
          saving: false,
          outcome: null,
        }
      : { status: 'loading' },
  );
  const [history, setHistory] = useState<{
    readonly past: readonly PageDraft[];
    readonly future: readonly PageDraft[];
  }>({ past: [], future: [] });
  const stateRef = useRef<PageEditorViewState>(state);
  const historyRef = useRef(history);
  const loadedPageKeyRef = useRef(currentPageKey);
  const saveSessionRef = useRef<PageSaveSessionState>({
    session: 0,
    activeSaveToken: 0,
    saving: false,
  });
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    historyRef.current = history;
  }, [history]);
  const lastTextEditAtRef = useRef(0);
  const projectMetaSeqRef = useRef(0);
  const prevPropSiteThemeRef = useRef<SiteThemeView | undefined>(props.siteTheme);
  const [trackedPropSiteTheme, setTrackedPropSiteTheme] = useState<SiteThemeView | undefined>(
    props.siteTheme,
  );
  const [siteThemeOverride, setSiteThemeOverride] = useState<
    Readonly<{ theme: SiteThemeView | undefined }> | undefined
  >(undefined);
  const [siteThemeDraftState, setSiteThemeDraftState] = useState<SiteThemeView | undefined>(
    undefined,
  );
  const [siteFooterOverrides, setSiteFooterOverrides] = useState<Record<string, string>>({});
  const propSiteThemeChanged = !sameSiteTheme(trackedPropSiteTheme, props.siteTheme);
  const prevSiteThemeSaved =
    siteThemeOverride !== undefined ? siteThemeOverride.theme : trackedPropSiteTheme;
  const shouldClearDraftOnPropThemeChange =
    propSiteThemeChanged &&
    siteThemeDraftState !== undefined &&
    (sameSiteTheme(siteThemeDraftState, prevSiteThemeSaved) ||
      sameSiteTheme(siteThemeDraftState, props.siteTheme));
  if (propSiteThemeChanged) {
    setTrackedPropSiteTheme(props.siteTheme);
    setSiteThemeOverride(undefined);
    if (shouldClearDraftOnPropThemeChange) {
      setSiteThemeDraftState(undefined);
    }
  }
  const effectiveSiteThemeOverride = propSiteThemeChanged ? undefined : siteThemeOverride;
  const siteThemeSaved =
    effectiveSiteThemeOverride !== undefined ? effectiveSiteThemeOverride.theme : props.siteTheme;
  const effectiveSiteThemeDraftState = shouldClearDraftOnPropThemeChange
    ? undefined
    : siteThemeDraftState;
  const siteThemeDraft = effectiveSiteThemeDraftState ?? siteThemeSaved;
  const siteThemeSavedRef = useRef<SiteThemeView | undefined>(siteThemeSaved);
  useEffect(() => {
    siteThemeSavedRef.current = siteThemeSaved;
  }, [siteThemeSaved]);
  useEffect(() => {
    if (!sameSiteTheme(prevPropSiteThemeRef.current, props.siteTheme)) {
      prevPropSiteThemeRef.current = props.siteTheme;
      projectMetaSeqRef.current += 1;
    }
  }, [props.siteTheme]);
  const handleSiteThemeChange = useCallback(
    (next: SiteThemeView): void => {
      setSiteThemeDraftState(sameSiteTheme(next, siteThemeSaved) ? undefined : next);
    },
    [siteThemeSaved],
  );
  // 读盘时的 intro 完整映射：保存补丁要整对象替换，其它语言键从这里带回。
  const [introAll, setIntroAll] = useState<Readonly<Record<string, unknown>>>(
    () => initialWarmEntry?.introAll ?? {},
  );
  // 预览是旁路信息：探测失败/没有构建不影响编辑；undefined = 还没探过。
  const [preview, setPreview] = useState<PagePreviewState | undefined>(undefined);
  // S5 预览深化：预览语言（只影响预览地址）与自动构建的进行态。
  const [previewLocale, setPreviewLocale] = useState(props.sourceLocale);
  const availableLocales = props.locales ?? [props.sourceLocale];
  const effectivePreviewLocale = availableLocales.includes(previewLocale)
    ? previewLocale
    : props.sourceLocale;
  // R2-B：页面与板块编辑语言（默认源语言，切换时同步影响标题、简介、板块文字、覆盖与页脚）。
  const [editLocale, setEditLocale] = useState(props.sourceLocale);
  const [blockDiagnostics, setBlockDiagnostics] = useState<readonly AppDiagnostic[]>([]);
  const [fallbackDigests, setFallbackDigests] = useState<
    Readonly<Record<string, Readonly<Record<string, string>>>>
  >(() => initialWarmEntry?.fallbackDigests ?? {});
  const initialLoadedLayoutRef = useRef<unknown>(undefined);
  const initialDigestsLoadedRef = useRef(false);
  const fallbackDigestSeqRef = useRef(0);
  const pageAliveRef = useRef(true);
  useEffect(() => {
    pageAliveRef.current = true;
    return () => {
      pageAliveRef.current = false;
    };
  }, []);
  const [building, setBuilding] = useState<BuildViewState>(initialBuildView);
  // 自动构建任务的认领 id：发布任务走同一条事件流，只认领自己发起的构建。
  const previewRequest = useRef(0);
  const localeRef = useRef(effectivePreviewLocale);
  useEffect(() => {
    localeRef.current = effectivePreviewLocale;
  }, [effectivePreviewLocale]);
  // 当前页在预览语言下的地址（W16 F1-B M2 首败修正）：站点无首页时语言根探测恒
  // 404，预览面板要以「当前页地址」探测；detail-preset 页缺页级地址时回退到第一件作品地址。
  const currentPageKind = props.pages?.find((page) => page.id === props.pageId)?.kind ?? 'custom';
  const rawPreviewAddress = props.addresses?.[effectivePreviewLocale]?.[props.pageId] ?? '';
  const fallbackDetailWorkAddress =
    currentPageKind === 'detail-preset' && rawPreviewAddress === ''
      ? (props.works
          ?.map((w) => props.addresses?.[effectivePreviewLocale]?.[w.id])
          .find((addr) => typeof addr === 'string' && addr.trim() !== '') ?? '')
      : '';
  const previewAddress = rawPreviewAddress !== '' ? rawPreviewAddress : fallbackDetailWorkAddress;
  const previewAddressRef = useRef(previewAddress);
  useEffect(() => {
    previewAddressRef.current = previewAddress;
  }, [previewAddress]);
  const projectRoot = props.projectRoot;
  const [catalog, setCatalog] = useState<{
    status: 'loading' | 'ready' | 'failed';
    blocks: BlocksPayload;
    compositions: CompositionsPayload;
  }>(() => {
    const cached = getCachedEditorCatalog(client, projectRoot);
    if (cached !== null) {
      return {
        status: 'ready',
        blocks: cached.blocks,
        compositions: cached.compositions,
      };
    }
    return { status: 'loading', blocks: { families: [] }, compositions: { families: [] } };
  });
  const catalogSourceRef = useRef<{
    client: typeof client;
    projectRoot: string | undefined;
    hydrated: boolean;
  }>({
    client,
    projectRoot,
    hydrated: catalog.status === 'ready',
  });
  const [projectMeta, setProjectMeta] = useState<{
    readonly fetched: boolean;
    readonly lock: LockSnapshotView | null;
    readonly site?: SiteView;
    readonly navigation?: ProjectView['navigation'];
    readonly schemaVersion?: number;
    readonly addresses?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  }>(() => ({
    fetched: false,
    lock: props.lock ?? null,
    ...(props.site === undefined ? {} : { site: props.site }),
    ...(props.navigation === undefined ? {} : { navigation: props.navigation }),
    ...(props.schemaVersion === undefined ? {} : { schemaVersion: props.schemaVersion }),
    ...(props.addresses === undefined ? {} : { addresses: props.addresses }),
  }));
  const hasInitialSite = props.site !== undefined;
  const projectMetaLoaded = projectMeta.fetched || hasInitialSite;
  const effectiveLock = projectMeta.fetched ? projectMeta.lock : (props.lock ?? null);
  const effectiveSite = projectMeta.site ?? props.site;
  const effectiveNavigation = projectMeta.navigation ?? props.navigation;
  const effectiveSchemaVersion = projectMeta.schemaVersion ?? props.schemaVersion;
  const effectiveAddresses = projectMeta.addresses ?? props.addresses;

  const footerDirty = useMemo(
    () =>
      Object.entries(siteFooterOverrides).some(
        ([loc, val]) => val !== (effectiveSite?.footer[loc] ?? ''),
      ),
    [effectiveSite?.footer, siteFooterOverrides],
  );

  const [selectedModule, setSelectedModule] = useState<number | null>(null);
  const [builderMode, setBuilderMode] = useState<'edit' | 'preview'>('edit');

  if (trackedPageKey !== currentPageKey) {
    setTrackedPageKey(currentPageKey);
    const nextWarm = readWarmPageDraft(client, props.projectRoot, props.pageId, props.sourceLocale);
    setState(
      nextWarm !== null
        ? {
            status: 'ready',
            draft: nextWarm.saved,
            saved: nextWarm.saved,
            saving: false,
            outcome: null,
          }
        : { status: 'loading' },
    );
    setHistory({ past: [], future: [] });
    setIntroAll(nextWarm?.introAll ?? {});
    setFallbackDigests(nextWarm?.fallbackDigests ?? {});
    setSiteFooterOverrides({});
    setBlockDiagnostics([]);
    setSelectedModule(null);
  }

  // 首屏优先：先发出页面内容请求（跳过耗时的 fallbackDigests 计算），让编辑器尽早进入就绪态。
  useEffect(() => {
    let alive = true;
    const switchedPage = loadedPageKeyRef.current !== currentPageKey;
    loadedPageKeyRef.current = currentPageKey;
    if (switchedPage) {
      advancePageSession(saveSessionRef.current);
      lastTextEditAtRef.current = 0;
      historyRef.current = { past: [], future: [] };
      initialLoadedLayoutRef.current = undefined;
      initialDigestsLoadedRef.current = false;
    }
    const warmForPage = readWarmPageDraft(client, projectRoot, props.pageId, props.sourceLocale);
    void client
      .getPageContent(props.pageId, { includeFallbackDigests: false })
      .then((result) => {
        if (!alive) {
          return; // 路由已切走 / 换了页面：过期响应不落地
        }
        if (!result.ok) {
          const failedState: PageEditorViewState = {
            status: 'loadFailed',
            errorKind: result.errorKind,
            ...(result.precondition?.path === undefined ? {} : { path: result.precondition.path }),
          };
          stateRef.current = failedState;
          setState(failedState);
          return;
        }
        let saved: PageDraft;
        try {
          saved = readPageDraft(result.value.frontmatter, props.sourceLocale);
        } catch {
          const schemaFailed: PageEditorViewState = { status: 'loadFailed', errorKind: 'schema' };
          stateRef.current = schemaFailed;
          setState(schemaFailed);
          return;
        }
        const nextIntroAll = readIntroAll(result.value.frontmatter);
        const nextDigests = result.value.fallbackDigests ?? {};
        writeWarmPageDraft(client, projectRoot, props.pageId, props.sourceLocale, {
          saved,
          introAll: nextIntroAll,
          fallbackDigests: nextDigests,
        });
        const currentState = stateRef.current;
        if (
          currentState.status === 'ready' &&
          isPageDirty(currentState.draft, currentState.saved)
        ) {
          return;
        }
        setIntroAll(nextIntroAll);
        initialLoadedLayoutRef.current = saved.layout;
        initialDigestsLoadedRef.current = result.value.fallbackDigests !== undefined;
        setFallbackDigests(nextDigests);
        lastTextEditAtRef.current = 0;
        const emptyHistory = { past: [], future: [] };
        const readyState: ReadyState = {
          status: 'ready',
          draft: saved,
          saved,
          saving: false,
          outcome: null,
        };
        historyRef.current = emptyHistory;
        stateRef.current = readyState;
        setHistory(emptyHistory);
        setState(readyState);
      })
      .catch(() => {
        if (alive && warmForPage === null) {
          const envFailed: PageEditorViewState = { status: 'loadFailed', errorKind: 'env' };
          stateRef.current = envFailed;
          setState(envFailed);
        }
      });
    return () => {
      alive = false;
    };
  }, [client, currentPageKey, projectRoot, props.pageId, props.sourceLocale]);

  const refreshProjectMeta = useCallback(() => {
    const seq = ++projectMetaSeqRef.current;
    return client
      .state()
      .then((result) => {
        if (!pageAliveRef.current || !result.ok || seq !== projectMetaSeqRef.current) return;
        if (!saveSessionRef.current.saving) {
          const freshTheme = result.value.project.site.theme;
          setSiteThemeOverride({ theme: freshTheme });
          setSiteThemeDraftState((curr) =>
            curr !== undefined &&
            (sameSiteTheme(curr, siteThemeSavedRef.current) || sameSiteTheme(curr, freshTheme))
              ? undefined
              : curr,
          );
        }
        setProjectMeta({
          fetched: true,
          lock: result.value.lock,
          site: result.value.project.site,
          navigation: result.value.project.navigation,
          schemaVersion: result.value.project.schemaVersion,
          addresses: result.value.project.addresses,
        });
      })
      .catch(() => undefined);
  }, [client]);

  const hasLocalMetaLock = effectiveLock !== null && props.readOnly !== true;
  useEffect(() => {
    if (!hasLocalMetaLock || typeof window === 'undefined') {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshProjectMeta();
    }, 1500);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasLocalMetaLock, refreshProjectMeta]);

  useEffect(() => {
    let alive = true;
    if (!hasInitialSite) {
      void refreshProjectMeta();
    }
    if (typeof window === 'undefined') {
      return () => {
        alive = false;
      };
    }
    const handleStateChanged = (): void => {
      if (!alive) return;
      clearWarmPageDrafts(client);
      invalidateEditorCatalog(client, projectRoot);
      queueMicrotask(() => {
        if (!alive) return;
        void loadEditorCatalog(client, { projectRoot }).then((result) => {
          if (!alive) return;
          if (result.ok) {
            setCatalog({
              status: 'ready',
              blocks: result.value.blocks,
              compositions: result.value.compositions,
            });
          }
        });
      });
      void refreshProjectMeta();
      const beforeLoad = stateRef.current;
      if (
        saveSessionRef.current.saving ||
        (beforeLoad.status === 'ready' && isPageDirty(beforeLoad.draft, beforeLoad.saved))
      ) {
        return;
      }
      void client
        .getPageContent(props.pageId, { includeFallbackDigests: false })
        .then((result) => {
          const afterLoad = stateRef.current;
          if (
            !alive ||
            !result.ok ||
            saveSessionRef.current.saving ||
            (afterLoad.status === 'ready' && isPageDirty(afterLoad.draft, afterLoad.saved))
          ) {
            return;
          }
          let saved: PageDraft;
          try {
            saved = readPageDraft(result.value.frontmatter, props.sourceLocale);
          } catch {
            return;
          }
          setIntroAll(readIntroAll(result.value.frontmatter));
          initialLoadedLayoutRef.current = saved.layout;
          initialDigestsLoadedRef.current = result.value.fallbackDigests !== undefined;
          if (result.value.fallbackDigests !== undefined) {
            setFallbackDigests(result.value.fallbackDigests);
          }
          lastTextEditAtRef.current = 0;
          const emptyHistory = { past: [], future: [] };
          const readyState: ReadyState = {
            status: 'ready',
            draft: saved,
            saved,
            saving: false,
            outcome: null,
          };
          historyRef.current = emptyHistory;
          stateRef.current = readyState;
          setHistory(emptyHistory);
          setState(readyState);
        })
        .catch(() => undefined);
    };
    window.addEventListener('psb:state-changed', handleStateChanged);
    return () => {
      alive = false;
      window.removeEventListener('psb:state-changed', handleStateChanged);
    };
  }, [client, hasInitialSite, projectRoot, props.pageId, props.sourceLocale, refreshProjectMeta]);

  useEffect(() => {
    const prev = catalogSourceRef.current;
    const sameSource = prev.client === client && prev.projectRoot === projectRoot;
    if (prev.client === client && prev.projectRoot !== projectRoot) {
      invalidateEditorCatalog(client, prev.projectRoot);
    }
    if (sameSource && prev.hydrated && getCachedEditorCatalog(client, projectRoot) !== null) {
      return;
    }
    catalogSourceRef.current = { client, projectRoot, hydrated: false };
    let alive = true;
    void loadEditorCatalog(client, { projectRoot }).then((result) => {
      if (!alive) return;
      if (!result.ok) {
        setCatalog({
          status: 'failed',
          blocks: { families: [] },
          compositions: { families: [] },
        });
      } else {
        catalogSourceRef.current = { client, projectRoot, hydrated: true };
        setCatalog({
          status: 'ready',
          blocks: result.value.blocks,
          compositions: result.value.compositions,
        });
      }
    });
    return () => {
      alive = false;
    };
  }, [client, projectRoot]);

  const refreshPreview = useCallback(
    (locale: string, expectedBuildId?: string): void => {
      const request = ++previewRequest.current;
      void Promise.all([
        client.probePreview(locale, previewAddressRef.current),
        client.previewBuild(locale),
      ])
        .then(([probe, build]) => {
          if (
            !pageAliveRef.current ||
            request !== previewRequest.current ||
            (expectedBuildId !== undefined && build?.buildId !== expectedBuildId)
          )
            return;
          const buildId = build?.buildId ?? null;
          const builtAt = build?.builtAt ?? null;
          setPreview({
            probe,
            buildId,
            builtAt,
            // 保存 / 换版留下的时间戳跨页面共享；构建比它新时自然恢复最新。
            stale: build === null ? false : previewStaleSince(builtAt),
          });
        })
        .catch(() => undefined);
    },
    [client],
  );

  useEffect(() => {
    refreshPreview(effectivePreviewLocale);
    return () => {
      previewRequest.current += 1;
    };
  }, [effectivePreviewLocale, previewAddress, refreshPreview]);

  // S5 自动构建：进度走既有 SSE（/api/events 三帧事件）；preview.ready 落地后
  // 重新探测（buildId 变化 → iframe src 变 → 自动刷新）。失败只停状态，不回滚
  // 保存、不阻塞编辑。
  const buildQueue = useRef<LatestBuildQueue | null>(null);
  useEffect(() => {
    let alive = true;
    let diagnosticRequest = 0;
    const queue = new LatestBuildQueue({
      start: () => client.buildPreview(),
      running: () => {
        diagnosticRequest += 1;
        setBuilding({ status: 'running', phase: 'queued', done: 0, total: 1 });
      },
      failed: (errorKind) => {
        setBuilding({ status: 'failed', errorKind });
        const request = ++diagnosticRequest;
        void client
          .runCheck('publish')
          .then((result) => {
            if (!alive || request !== diagnosticRequest) return;
            setBlockDiagnostics(
              result.ok ? (result.value.report.diagnostics ?? []) : (result.diagnostics ?? []),
            );
          })
          .catch(() => undefined);
      },
      ready: (buildId) => {
        setBlockDiagnostics([]);
        setBuilding({ status: 'done', buildId });
        refreshPreview(localeRef.current, buildId);
      },
    });
    buildQueue.current = queue;
    const unsubscribe = client.subscribe((event) => queue.event(event));
    return () => {
      alive = false;
      diagnosticRequest += 1;
      unsubscribe();
      queue.dispose();
      buildQueue.current = null;
    };
  }, [client, refreshPreview]);
  const startAutoBuild = useCallback((): void => {
    buildQueue.current?.request();
  }, []);

  const readyLayout = state.status === 'ready' ? state.draft.layout : undefined;
  useEffect(() => {
    if (readyLayout === undefined) {
      return;
    }
    if (initialDigestsLoadedRef.current && readyLayout === initialLoadedLayoutRef.current) {
      initialDigestsLoadedRef.current = false;
      return;
    }
    let alive = true;
    const seq = ++fallbackDigestSeqRef.current;
    void client
      .pageFallbackDigests(props.pageId, {
        layout: readyLayout,
        locale: props.sourceLocale,
      })
      .then((res) => {
        if (alive && fallbackDigestSeqRef.current === seq && res.ok) {
          setFallbackDigests(res.value.digests);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, props.pageId, props.sourceLocale, readyLayout]);

  // 新建向导跳转带 ?focus=title（pageCreateTargetHash）：装载完成后焦点落标题
  // 输入框，用户直接开写（只动 DOM 不动 state；hash 里的 query 不参与路由解析）。
  useEffect(() => {
    if (state.status !== 'ready' || typeof window === 'undefined') {
      return;
    }
    if (!window.location.hash.includes('focus=title')) {
      return;
    }
    document.getElementById('page-editor-title')?.focus();
  }, [state.status]);

  const patchReady = useCallback((patch: (current: ReadyState) => ReadyState): void => {
    setState((current) => (current.status === 'ready' ? patch(current) : current));
  }, []);

  const patchModules = useCallback(
    (update: (modules: readonly PageModuleDraft[]) => readonly PageModuleDraft[]): void =>
      patchReady((current) => ({
        ...current,
        draft: { ...current.draft, modules: update(current.draft.modules) },
      })),
    [patchReady],
  );

  const onTitleChange = useCallback(
    (title: string): void =>
      patchReady((current) => ({ ...current, draft: { ...current.draft, title } })),
    [patchReady],
  );
  const onIntroChange = useCallback(
    (intro: string): void =>
      patchReady((current) => ({ ...current, draft: { ...current.draft, intro } })),
    [patchReady],
  );
  const applyDraftWithHistory = useCallback((nextDraft: PageDraft): void => {
    const currentState = stateRef.current;
    if (currentState.status !== 'ready' || nextDraft === currentState.draft) {
      return;
    }
    const prevDraft = currentState.draft;
    const currentHistory = historyRef.current;
    const isTextOnlyChange =
      prevDraft.layout === nextDraft.layout &&
      prevDraft.withdrawn === nextDraft.withdrawn &&
      prevDraft.modules === nextDraft.modules &&
      (prevDraft.title !== nextDraft.title ||
        prevDraft.intro !== nextDraft.intro ||
        prevDraft.introLocales !== nextDraft.introLocales);
    const now = Date.now();
    const coalesce =
      isTextOnlyChange &&
      currentHistory.past.length > 0 &&
      now - lastTextEditAtRef.current < TEXT_COALESCE_MS;
    lastTextEditAtRef.current = isTextOnlyChange ? now : 0;
    const nextHistory = !coalesce
      ? {
          past: [...currentHistory.past.slice(-(MAX_UNDO_STEPS - 1)), prevDraft],
          future: [],
        }
      : currentHistory.future.length === 0
        ? currentHistory
        : { ...currentHistory, future: [] };
    const nextState: ReadyState = { ...currentState, draft: nextDraft };
    historyRef.current = nextHistory;
    stateRef.current = nextState;
    setHistory(nextHistory);
    setState((current) =>
      current.status === 'ready' ? { ...current, draft: nextDraft } : current,
    );
  }, []);

  const canUndo = state.status === 'ready' && history.past.length > 0;
  const canRedo = state.status === 'ready' && history.future.length > 0;

  const undoDraft = useCallback((): void => {
    const currentState = stateRef.current;
    const currentHistory = historyRef.current;
    if (currentState.status !== 'ready' || currentHistory.past.length === 0) {
      return;
    }
    const previous = currentHistory.past[currentHistory.past.length - 1];
    if (previous === undefined) {
      return;
    }
    const currentDraft = currentState.draft;
    lastTextEditAtRef.current = 0;
    const nextHistory = {
      past: currentHistory.past.slice(0, -1),
      future: [currentDraft, ...currentHistory.future.slice(0, MAX_UNDO_STEPS - 1)],
    };
    const nextState: ReadyState = { ...currentState, draft: previous };
    historyRef.current = nextHistory;
    stateRef.current = nextState;
    setHistory(nextHistory);
    setState((current) => (current.status === 'ready' ? { ...current, draft: previous } : current));
  }, []);

  const redoDraft = useCallback((): void => {
    const currentState = stateRef.current;
    const currentHistory = historyRef.current;
    if (currentState.status !== 'ready' || currentHistory.future.length === 0) {
      return;
    }
    const next = currentHistory.future[0];
    if (next === undefined) {
      return;
    }
    const currentDraft = currentState.draft;
    lastTextEditAtRef.current = 0;
    const nextHistory = {
      past: [...currentHistory.past.slice(-(MAX_UNDO_STEPS - 1)), currentDraft],
      future: currentHistory.future.slice(1),
    };
    const nextState: ReadyState = { ...currentState, draft: next };
    historyRef.current = nextHistory;
    stateRef.current = nextState;
    setHistory(nextHistory);
    setState((current) => (current.status === 'ready' ? { ...current, draft: next } : current));
  }, []);

  // S9 多语言填充：非源语言的 intro 键逐语言改（源语言那条走 onIntroChange）。
  const onIntroLocaleChange = useCallback(
    (locale: string, text: string): void => {
      const currentState = stateRef.current;
      if (currentState.status !== 'ready') {
        return;
      }
      applyDraftWithHistory({
        ...currentState.draft,
        introLocales: { ...currentState.draft.introLocales, [locale]: text },
      });
    },
    [applyDraftWithHistory],
  );
  const onWithdrawnChange = useCallback(
    (withdrawn: boolean): void =>
      patchReady((current) => ({ ...current, draft: { ...current.draft, withdrawn } })),
    [patchReady],
  );

  // 模块编排（Wave 5 S5）：上移/下移/删除只动数组的顺序与成员，raw 原样保留。
  const onModuleMove = useCallback(
    (index: number, delta: -1 | 1): void =>
      patchModules((modules) => moveModule(modules, index, delta)),
    [patchModules],
  );
  const onRemoveConfirm = useCallback(
    (index: number): void => patchModules((modules) => removeModule(modules, index)),
    [patchModules],
  );
  const onModuleSelect = useCallback((index: number | null): void => setSelectedModule(index), []);
  const onModuleMoveTo = useCallback(
    (from: number, to: number): void => patchModules((modules) => moveModuleTo(modules, from, to)),
    [patchModules],
  );
  const onModuleInsert = useCallback(
    (afterIndex: number | null, kind: NewModuleKind): void =>
      patchModules((modules) => insertModule(modules, afterIndex, kind)),
    [patchModules],
  );
  // 「加一组」组合块（S8）：一次插两个空模块，section 目标重映射在模型层。
  const onModuleInsertGroup = useCallback(
    (afterIndex: number | null, kind: ModuleGroupKind): void =>
      patchModules((modules) => insertModuleGroup(modules, afterIndex, kind)),
    [patchModules],
  );
  const onModuleDuplicate = useCallback(
    (index: number): void => patchModules((modules) => duplicateModule(modules, index)),
    [patchModules],
  );

  // 模块字段（Wave 9 S3）：模型函数保证「未改动的模块保持引用、无操作返回原数组」，
  // 脏标记仍按引用比对；未知模块类型由模型层忽略。
  const collections = useMemo(() => props.collections ?? NO_COLLECTIONS, [props.collections]);
  const onModuleTitleChange = useCallback(
    (index: number, title: string): void =>
      patchModules((modules) => updateModuleTitle(modules, index, title)),
    [patchModules],
  );
  const onSectionIntroChange = useCallback(
    (index: number, locale: string, text: string): void =>
      patchModules((modules) => updateSectionIntro(modules, index, locale, text)),
    [patchModules],
  );
  const onSourceModeChange = useCallback(
    (index: number, mode: 'follow' | 'fixed'): void =>
      patchModules((modules) => switchSourceMode(modules, index, mode, collections)),
    [collections, patchModules],
  );
  const onFollowSourceChange = useCallback(
    (
      index: number,
      patch: Readonly<{ collectionId?: string; includeDescendants?: boolean }>,
    ): void => patchModules((modules) => updateFollowSource(modules, index, patch)),
    [patchModules],
  );
  const onFixedWorkAdd = useCallback(
    (index: number, workId: string): void =>
      patchModules((modules) => addFixedWork(modules, index, workId)),
    [patchModules],
  );
  // S4 取材器：Drawer 批量追加与条目拖拽落点。
  const onFixedWorksAdd = useCallback(
    (index: number, workIds: readonly string[]): void =>
      patchModules((modules) => addFixedWorks(modules, index, workIds)),
    [patchModules],
  );
  const onFixedWorkMoveTo = useCallback(
    (index: number, from: number, to: number): void =>
      patchModules((modules) => moveFixedWorkTo(modules, index, from, to)),
    [patchModules],
  );
  const onFixedWorkRemove = useCallback(
    (index: number, position: number): void =>
      patchModules((modules) => removeFixedWork(modules, index, position)),
    [patchModules],
  );
  const onFixedWorkMove = useCallback(
    (index: number, position: number, delta: -1 | 1): void =>
      patchModules((modules) => moveFixedWork(modules, index, position, delta)),
    [patchModules],
  );
  const onCatalogEntryChange = useCallback(
    (moduleIndex: number, entryIndex: number, patch: Partial<CatalogEntryDraft>): void =>
      patchModules((modules) => updateCatalogEntry(modules, moduleIndex, entryIndex, patch)),
    [patchModules],
  );
  const onCatalogEntryAdd = useCallback(
    (moduleIndex: number): void => patchModules((modules) => addCatalogEntry(modules, moduleIndex)),
    [patchModules],
  );
  const onCatalogEntryRemove = useCallback(
    (moduleIndex: number, entryIndex: number): void =>
      patchModules((modules) => removeCatalogEntry(modules, moduleIndex, entryIndex)),
    [patchModules],
  );
  const onCatalogEntryMove = useCallback(
    (moduleIndex: number, entryIndex: number, delta: -1 | 1): void =>
      patchModules((modules) => moveCatalogEntry(modules, moduleIndex, entryIndex, delta)),
    [patchModules],
  );
  const onCatalogEntryMoveTo = useCallback(
    (moduleIndex: number, from: number, to: number): void =>
      patchModules((modules) => moveCatalogEntryTo(modules, moduleIndex, from, to)),
    [patchModules],
  );

  // S7 页面设置：从全站地址表 Record<locale, Record<pageId, slug>> 提取当前页按语言索引的地址切片。
  const pageAddresses = useMemo(
    () => extractPageAddresses(props.addresses, props.pageId),
    [props.addresses, props.pageId],
  );
  // S7 页面设置直发路由（结构 / 地址，ADR-0056 / D-195）：立即写服务端，不走
  // 草稿 / 保存循环；成功后重拉全局 state（列表 / 地址投影跟着变）并标预览过期。
  const onSaved = props.onSaved;
  const onPageStructureChange = useCallback(
    async (
      input: Readonly<{ parentId?: string | null; order?: number }>,
    ): Promise<PageSettingsWriteResult> => {
      try {
        const result = await client.updatePageStructure(props.pageId, input);
        if (result.ok) {
          markPreviewStale();
          if (pageAliveRef.current) {
            setPreview((current) =>
              current === undefined ? current : { ...current, stale: true },
            );
            onSaved?.();
          }
          return { ok: true };
        }
        return settingsFailureOf(result);
      } catch {
        return { ok: false, errorKind: 'internal' };
      }
    },
    [client, onSaved, props.pageId],
  );
  const onPageAddressSave = useCallback(
    async (locale: string, address: string): Promise<PageSettingsWriteResult> => {
      try {
        const result = await client.updatePageAddress(props.pageId, { locale, address });
        if (result.ok) {
          markPreviewStale();
          if (pageAliveRef.current) {
            setPreview((current) =>
              current === undefined ? current : { ...current, stale: true },
            );
            onSaved?.();
          }
          return { ok: true };
        }
        return settingsFailureOf(result);
      } catch {
        return { ok: false, errorKind: 'internal' };
      }
    },
    [client, onSaved, props.pageId],
  );

  const onDuplicatePage = useCallback(async (): Promise<{
    readonly ok: boolean;
    readonly id?: string;
    readonly errorKind?: ErrorKind;
  }> => {
    try {
      const res = await client.duplicatePage(props.pageId);
      if (res.ok) {
        await refreshProjectMeta();
        if (pageAliveRef.current) {
          onSaved?.();
        }
        return { ok: true, id: res.value.id };
      }
      return { ok: false, errorKind: res.errorKind };
    } catch {
      return { ok: false, errorKind: 'internal' };
    }
  }, [client, onSaved, props.pageId, refreshProjectMeta]);

  const pageReadOnly = props.readOnly === true || effectiveLock !== null;

  const onSave = useCallback((): void => {
    const currentState = stateRef.current;
    if (
      pageReadOnly ||
      saveSessionRef.current.saving ||
      currentState.status !== 'ready' ||
      currentState.saving
    ) {
      return;
    }
    const pageDirty = isPageDirty(currentState.draft, currentState.saved);
    const themeDirty = !sameSiteTheme(siteThemeDraft, siteThemeSaved);
    if (!pageDirty && !themeDirty && !footerDirty) {
      return; // 与视图的禁用同口径：不脏不发请求
    }
    const attempt = beginPageSaveAttempt(saveSessionRef.current);
    if (attempt === null) {
      return;
    }
    const draft: PageDraft = currentState.draft;
    const submittedTheme = siteThemeDraft;
    const submittedFooterOverrides = { ...siteFooterOverrides };
    const savePageId = props.pageId;
    const saveSourceLocale = props.sourceLocale;
    const isSaveSessionCurrent = (): boolean =>
      pageAliveRef.current && saveSessionRef.current.session === attempt.saveSession;
    patchReady((current) => ({ ...current, saving: true }));
    void (async () => {
      let pageSaved = false;
      try {
        if (pageDirty) {
          const result = await client.savePage(
            savePageId,
            buildPagePatch(draft, introAll, saveSourceLocale),
          );
          if (!isSaveSessionCurrent()) {
            if (result.ok) {
              deleteWarmPageDraft(client, projectRoot, savePageId, saveSourceLocale);
            }
            return;
          }
          if (!result.ok) {
            patchReady((current) => ({
              ...current,
              saving: false,
              outcome: {
                kind: 'failed',
                errorKind: result.errorKind,
                ...(result.precondition?.path === undefined
                  ? {}
                  : { path: result.precondition.path }),
                ...(result.issues === undefined ? {} : { issues: result.issues }),
                ...(result.diagnostics === undefined ? {} : { diagnostics: result.diagnostics }),
              },
            }));
            return;
          }
          pageSaved = true;
        }
        if (themeDirty || footerDirty) {
          const sitePatch: Record<string, unknown> = {};
          if (themeDirty && submittedTheme !== undefined) {
            sitePatch['theme'] = submittedTheme;
          }
          if (footerDirty) {
            const mergedFooter = {
              ...(effectiveSite?.footer ?? {}),
              ...submittedFooterOverrides,
            };
            const cleanedFooter: Record<string, string> = {};
            for (const [loc, val] of Object.entries(mergedFooter)) {
              if (typeof val === 'string' && val.trim() !== '') {
                cleanedFooter[loc] = val;
              }
            }
            sitePatch['footer'] = cleanedFooter;
          }
          const siteResult = await client.save({
            kind: 'project',
            id: 'project.json',
            patch: { site: sitePatch },
          });
          if (!isSaveSessionCurrent()) {
            if (pageSaved) {
              deleteWarmPageDraft(client, projectRoot, savePageId, saveSourceLocale);
            }
            return;
          }
          if (!siteResult.ok) {
            patchReady((current) => ({
              ...current,
              saving: false,
              ...(pageDirty && pageSaved ? { saved: draft } : {}),
              outcome: {
                kind: 'failed',
                errorKind: siteResult.errorKind,
                ...(siteResult.precondition?.path === undefined
                  ? {}
                  : { path: siteResult.precondition.path }),
                ...(siteResult.issues === undefined ? {} : { issues: siteResult.issues }),
                ...(siteResult.diagnostics === undefined
                  ? {}
                  : { diagnostics: siteResult.diagnostics }),
              },
            }));
            return;
          }
          if (themeDirty && submittedTheme !== undefined) {
            projectMetaSeqRef.current += 1;
            setSiteThemeOverride({ theme: submittedTheme });
            setSiteThemeDraftState((curr) =>
              curr === undefined || sameSiteTheme(curr, submittedTheme) ? undefined : curr,
            );
          }
          if (footerDirty) {
            setSiteFooterOverrides((curr) =>
              pruneSavedFooterOverrides(curr, submittedFooterOverrides),
            );
            await refreshProjectMeta();
            if (!isSaveSessionCurrent()) {
              if (pageSaved) {
                deleteWarmPageDraft(client, projectRoot, savePageId, saveSourceLocale);
              }
              return;
            }
          }
        }
        writeWarmPageDraft(client, projectRoot, savePageId, saveSourceLocale, {
          saved: draft,
          introAll,
          fallbackDigests,
        });
        patchReady((current) => ({
          ...current,
          saving: false,
          saved: draft,
          outcome: { kind: 'saved' },
        }));
        // 落盘了但 .preview/ 还是旧的：标过期，构建完成后再探测会清掉。
        markPreviewStale();
        setPreview((current) => (current === undefined ? current : { ...current, stale: true }));
        if (draft.layout !== undefined) {
          const seq = ++fallbackDigestSeqRef.current;
          void client
            .pageFallbackDigests(savePageId, { locale: saveSourceLocale })
            .then((digestResult) => {
              if (
                isSaveSessionCurrent() &&
                fallbackDigestSeqRef.current === seq &&
                digestResult.ok
              ) {
                setFallbackDigests(digestResult.value.digests);
              }
            })
            .catch(() => undefined);
        }
        props.onSaved?.();
        // S5 保存后自动构建：只要当前有可看的预览产物就补一次——保存必然使
        // 产物过期（上面的 markPreviewStale）；probe missing（从未构建）保持
        // 「去构建」引导。进度走 SSE；失败不回滚保存。
        if (draft.layout !== undefined || preview?.probe.state === 'ready') {
          startAutoBuild();
        }
      } catch {
        if (isSaveSessionCurrent()) {
          patchReady((current) => ({
            ...current,
            saving: false,
            ...(pageDirty && pageSaved ? { saved: draft } : {}),
            outcome: { kind: 'failed', errorKind: 'internal' },
          }));
        } else if (pageSaved) {
          deleteWarmPageDraft(client, projectRoot, savePageId, saveSourceLocale);
        }
      } finally {
        finishPageSaveAttempt(saveSessionRef.current, attempt.saveToken);
      }
    })();
  }, [
    client,
    fallbackDigests,
    footerDirty,
    introAll,
    pageReadOnly,
    patchReady,
    preview,
    projectRoot,
    effectiveSite,
    props,
    refreshProjectMeta,
    siteFooterOverrides,
    siteThemeDraft,
    siteThemeSaved,
    startAutoBuild,
  ]);

  const memoBlocks = useMemo(
    () =>
      filterBlockCatalog(
        catalog.blocks.families,
        props.styleFamily,
        currentPageKind,
        true,
        catalog.blocks.projectBlocks ?? [],
      ),
    [catalog.blocks.families, catalog.blocks.projectBlocks, props.styleFamily, currentPageKind],
  );
  const memoCompositions = useMemo(
    () =>
      catalog.compositions.families.flatMap(({ id, version, digest, compositions }) =>
        compositions
          .filter((entry) => entry.recipe.pageKinds.some((kind) => kind === currentPageKind))
          .map((entry) => ({ ...entry, family: { id, version, digest } })),
      ),
    [catalog.compositions.families, currentPageKind],
  );
  const memoAvailableLocales = useMemo(
    () => props.locales ?? [props.sourceLocale],
    [props.locales, props.sourceLocale],
  );
  const memoAllAddresses = useMemo(() => effectiveAddresses ?? {}, [effectiveAddresses]);
  const memoEditorOptions = useMemo(
    () => ({
      pageId: props.pageId,
      locale: props.sourceLocale,
      pages: props.pages ?? [],
      works: props.works ?? [],
      collections,
      assets: props.assets ?? [],
    }),
    [props.pageId, props.sourceLocale, props.pages, props.works, collections, props.assets],
  );
  const handleSaveAndFlush = useCallback((): void => {
    lastTextEditAtRef.current = 0;
    onSave();
  }, [onSave]);
  const handleOpenPreviewWindow = useCallback((url: string): void => {
    if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener');
    }
  }, []);
  const handlePagesUpdated = useCallback((): void => {
    void refreshProjectMeta();
    onSaved?.();
  }, [onSaved, refreshProjectMeta]);
  const formatPageTitles = useCallback(
    (ids: readonly string[]): string =>
      formatLocaleList(
        ids.map(
          (id) =>
            props.pages?.find((page) => page.id === id)?.title.trim() || messages.pages.untitled,
        ),
        uiLang,
      ),
    [props.pages, uiLang],
  );
  const handleDeletePage = useCallback(
    async (targetId: string) => {
      const res = await client.deletePage(targetId);
      if (res.ok) {
        await refreshProjectMeta();
        if (pageAliveRef.current) {
          onSaved?.();
        }
        return true;
      }
      if (res.precondition?.reason === 'home-protected') {
        return messages.pages.deleteBlockedHome;
      }
      if (res.precondition?.reason === 'has-children' && res.children !== undefined) {
        return interpolate(messages.pages.deleteBlockedChildren, {
          titles: formatPageTitles(res.children),
        });
      }
      if (res.precondition?.reason === 'not-found') {
        return messages.pages.pageSettings.pageNotFound;
      }
      return `${messages.pages.deleteFailed}${messages.app.colon}${errorKindLabels[res.errorKind] ?? res.errorKind}`;
    },
    [client, formatPageTitles, onSaved, refreshProjectMeta],
  );
  const handleSetHomePage = useCallback(
    async (targetId: string) => {
      const res = await client.setHomePage(targetId);
      if (res.ok) {
        markPreviewStale();
        await refreshProjectMeta();
        if (pageAliveRef.current) {
          onSaved?.();
        }
        return true;
      }
      if (res.precondition?.reason === 'not-found') {
        return messages.pages.pageSettings.pageNotFound;
      }
      if (res.children !== undefined && res.children.length > 0) {
        return interpolate(messages.pages.setHomeBlockedChildren, {
          titles: formatPageTitles(res.children),
        });
      }
      if (res.incompatible !== undefined && res.incompatible.length > 0) {
        const details = res.incompatible
          .map((entry) => `${formatPageTitles([entry.pageId])}: ${entry.blocks.join(', ')}`)
          .join('; ');
        return interpolate(messages.pages.setHomeBlockedBlocks, { details });
      }
      return `${messages.pages.setHomeFailed}${messages.app.colon}${errorKindLabels[res.errorKind] ?? res.errorKind}`;
    },
    [client, formatPageTitles, onSaved, refreshProjectMeta],
  );
  const handleToggleNav = useCallback(
    async (targetPage: PageSummaryView, putIn: boolean) => {
      if (!projectMetaLoaded) {
        return messages.pages.pageSettings.projectLoading;
      }
      const nextNav = buildToggledNavigation(
        effectiveNavigation ?? [],
        targetPage,
        putIn,
        props.sourceLocale,
      );
      const res = await client.save({
        kind: 'project',
        id: 'project.json',
        patch: { navigation: nextNav },
      });
      if (res.ok) {
        markPreviewStale();
        await refreshProjectMeta();
        if (pageAliveRef.current) {
          onSaved?.();
        }
        return undefined;
      }
      if (res.precondition?.reason === 'not-found') {
        return messages.pages.pageSettings.pageNotFound;
      }
      return `${messages.pages.pageSettings.writeFailed}${messages.app.colon}${errorKindLabels[res.errorKind] ?? res.errorKind}`;
    },
    [
      client,
      effectiveNavigation,
      onSaved,
      projectMetaLoaded,
      props.sourceLocale,
      refreshProjectMeta,
    ],
  );
  const handleSiteFooterSave = useCallback(
    async (nextFooter: Localized<string>) => {
      if (effectiveSite === undefined) return false;
      const submittedFooter: Record<string, string> = {};
      const cleaned: Record<string, string> = {};
      for (const [loc, val] of Object.entries(nextFooter)) {
        if (typeof val === 'string') {
          submittedFooter[loc] = val;
          if (val.trim() !== '') cleaned[loc] = val;
        }
      }
      const res = await client.save({
        kind: 'project',
        id: 'project.json',
        patch: { site: { footer: cleaned } },
      });
      if (res.ok) {
        markPreviewStale();
        if (pageAliveRef.current) {
          setSiteFooterOverrides((curr) => pruneSavedFooterOverrides(curr, submittedFooter));
        }
        await refreshProjectMeta();
        if (pageAliveRef.current) {
          onSaved?.();
        }
      }
      return res.ok;
    },
    [client, effectiveSite, onSaved, refreshProjectMeta],
  );
  const handleExportComposition = useCallback(
    async (name: string) => {
      const currentState = stateRef.current;
      if (currentState.status !== 'ready' || currentState.draft.layout === undefined) return false;
      try {
        const result = await client.saveComposition({
          pageId: props.pageId,
          name,
          layout: currentState.draft.layout,
        });
        if (!result.ok) return false;
        const recipes = await client.compositions();
        if (recipes.ok) {
          updateCachedEditorCompositions(client, recipes.value, projectRoot);
          if (pageAliveRef.current) {
            setCatalog((current) => ({ ...current, compositions: recipes.value }));
          }
        }
        return true;
      } catch {
        return false;
      }
    },
    [client, projectRoot, props.pageId],
  );

  if (state.status === 'ready' && state.draft.layout === undefined)
    return <LegacyPageSummary draft={state.draft} />;
  if (state.status === 'ready' && state.draft.layout !== undefined) {
    const projectBlockDiagnostics = catalog.blocks.projectBlockDiagnostics;
    return (
      <BlockEditorView
        state={state}
        client={client}
        readOnly={pageReadOnly}
        {...(effectiveSchemaVersion === undefined ? {} : { schemaVersion: effectiveSchemaVersion })}
        {...(effectiveSite === undefined ? {} : { site: effectiveSite })}
        {...(effectiveNavigation === undefined ? {} : { navigation: effectiveNavigation })}
        allAddresses={memoAllAddresses}
        sourceLocale={props.sourceLocale}
        editLocale={memoAvailableLocales.includes(editLocale) ? editLocale : props.sourceLocale}
        onEditLocaleChange={setEditLocale}
        options={memoEditorOptions}
        blocks={memoBlocks}
        compositions={memoCompositions}
        catalogStatus={catalog.status}
        diagnostics={blockDiagnostics}
        fallbackDigests={fallbackDigests}
        {...(projectBlockDiagnostics === undefined ? {} : { projectBlockDiagnostics })}
        {...(siteThemeDraft === undefined ? {} : { siteTheme: siteThemeDraft })}
        siteThemeDirty={!sameSiteTheme(siteThemeDraft, siteThemeSaved)}
        onSiteThemeChange={handleSiteThemeChange}
        footerDraftOverrides={siteFooterOverrides}
        onFooterDraftOverridesChange={setSiteFooterOverrides}
        locales={memoAvailableLocales}
        onIntroLocaleChange={onIntroLocaleChange}
        pageAddresses={pageAddresses}
        onPageStructureChange={onPageStructureChange}
        onPageAddressSave={onPageAddressSave}
        building={building.status === 'running'}
        {...(building.status === 'failed' ? { buildFailed: true } : {})}
        onDraftChange={applyDraftWithHistory}
        onSave={handleSaveAndFlush}
        onBuild={startAutoBuild}
        {...(preview === undefined ? {} : { previewState: preview })}
        previewLocale={effectivePreviewLocale}
        onPreviewLocaleChange={setPreviewLocale}
        previewAddress={previewAddress}
        {...(props.previewMode === undefined ? {} : { previewMode: props.previewMode })}
        {...(props.onPreviewModeChange === undefined
          ? {}
          : { onPreviewModeChange: props.onPreviewModeChange })}
        {...(props.routeHistory === undefined ? {} : { routeHistory: props.routeHistory })}
        {...(props.onRouteHistoryChange === undefined
          ? {}
          : { onRouteHistoryChange: props.onRouteHistoryChange })}
        onOpenPreviewWindow={handleOpenPreviewWindow}
        {...(props.styleFamily === undefined ? {} : { styleFamily: props.styleFamily })}
        onDuplicatePage={onDuplicatePage}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undoDraft}
        onRedo={redoDraft}
        onPagesUpdated={handlePagesUpdated}
        onDeletePage={handleDeletePage}
        onSetHomePage={handleSetHomePage}
        onToggleNav={handleToggleNav}
        onSiteFooterSave={handleSiteFooterSave}
        onExport={handleExportComposition}
        {...(props.hideModeTabsInCenterPortal === true ? { hideModeTabsInCenterPortal: true } : {})}
      />
    );
  }
  return (
    <PageEditorView
      state={state}
      pageId={props.pageId}
      sourceLocale={props.sourceLocale}
      mode={builderMode}
      onModeChange={setBuilderMode}
      pages={props.pages ?? []}
      collections={collections}
      works={props.works ?? []}
      assets={props.assets ?? []}
      onTitleChange={onTitleChange}
      onIntroChange={onIntroChange}
      onIntroLocaleChange={onIntroLocaleChange}
      onWithdrawnChange={onWithdrawnChange}
      selectedModule={selectedModule}
      onModuleSelect={onModuleSelect}
      onModuleMove={onModuleMove}
      onModuleMoveTo={onModuleMoveTo}
      onModuleInsert={onModuleInsert}
      onModuleInsertGroup={onModuleInsertGroup}
      onModuleDuplicate={onModuleDuplicate}
      onRemoveConfirm={onRemoveConfirm}
      onModuleTitleChange={onModuleTitleChange}
      onSectionIntroChange={onSectionIntroChange}
      onSourceModeChange={onSourceModeChange}
      onFollowSourceChange={onFollowSourceChange}
      onFixedWorkAdd={onFixedWorkAdd}
      onFixedWorksAdd={onFixedWorksAdd}
      onFixedWorkRemove={onFixedWorkRemove}
      onFixedWorkMove={onFixedWorkMove}
      onFixedWorkMoveTo={onFixedWorkMoveTo}
      onCatalogEntryChange={onCatalogEntryChange}
      onCatalogEntryAdd={onCatalogEntryAdd}
      onCatalogEntryRemove={onCatalogEntryRemove}
      onCatalogEntryMove={onCatalogEntryMove}
      onCatalogEntryMoveTo={onCatalogEntryMoveTo}
      onSave={onSave}
      locales={props.locales ?? [props.sourceLocale]}
      previewLocale={effectivePreviewLocale}
      onPreviewLocaleChange={setPreviewLocale}
      previewAddress={props.addresses?.[effectivePreviewLocale]?.[props.pageId] ?? ''}
      pageAddresses={pageAddresses}
      onPageStructureChange={onPageStructureChange}
      onPageAddressSave={onPageAddressSave}
      building={building.status === 'running'}
      {...(building.status === 'failed' ? { buildFailed: true } : {})}
      onOpenPreviewWindow={(url) => {
        if (typeof window !== 'undefined') {
          window.open(url, '_blank', 'noopener');
        }
      }}
      {...(preview === undefined ? {} : { preview })}
      onRefreshPreview={() => {
        refreshPreview(effectivePreviewLocale);
      }}
    />
  );
}

/** 只留字符串值的 intro 映射（非映射/非字符串值原样丢弃，编辑器不背坏数据）。 */
function readIntroAll(frontmatter: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const intro = frontmatter['intro'];
  if (typeof intro !== 'object' || intro === null) {
    return {};
  }
  return { ...(intro as Record<string, unknown>) };
}

/** 失败信封 → 页面设置区的结果摘要（视图只渲染，不碰信封原形）。 */
function settingsFailureOf(result: {
  readonly errorKind: ErrorKind;
  readonly precondition?: Readonly<{ reason: string; path?: string }>;
  readonly usage?: Readonly<{ arg: string }>;
  readonly children?: readonly string[];
}): PageSettingsWriteResult {
  return {
    ok: false,
    errorKind: result.errorKind,
    ...(result.precondition?.reason === undefined ? {} : { reason: result.precondition.reason }),
    ...(result.usage?.arg === undefined ? {} : { arg: result.usage.arg }),
    ...(result.children === undefined ? {} : { children: result.children }),
  };
}
