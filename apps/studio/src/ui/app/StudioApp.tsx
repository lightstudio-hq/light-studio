/**
 * 工作台容器：42px 一体化 L 形外壳顶栏 + 可折叠侧栏 + 圆角内嵌主区 + 诊断抽屉 + 7 入口 hash 路由。
 *
 * - 启动期严格串行鉴权门卫：先 `await client.authStatus()`，再决定进入工作台或渲染 `AuthGate`；
 *   未通过 `server-session` 登录前绝不请求 `/api/open`、`/api/state`、`/api/timeline` 或 `/api/events`。
 * - Node/SSR 环境（单测）没有 window，`readCurrentRoute` 回默认入口；副作用都在 effect 里，
 *   初渲保持完整 `AppShell` + 加载态文案。
 */
import {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactElement } from 'react';
import {
  AlertCircleIcon,
  AppShell,
  ArrowLeftIcon,
  BrandMark,
  ChevronDownIcon,
  ConfirmDialog,
  EditViewIcon,
  ESCAPE_LAYER_PRIORITY,
  EyeIcon,
  FlowBoardIcon,
  hasActiveEscapeLayers,
  InboxIcon,
  LogOutIcon,
  Menu,
  MoonIcon,
  NavIcon,
  PanelLeftIcon,
  ReadOnlyBanner,
  RefreshIcon,
  SearchIcon,
  SunIcon,
  ThemeProvider,
  Tooltip,
  TooltipProvider,
  readStoredTheme,
  useEscapeLayer,
  useFluidTabIndicator,
} from '@psb/ui-kit';
import type { ThemeName } from '@psb/ui-kit';

import '../styles/index.js';

import { AuthGate } from './AuthGate.js';
import { DiagnosticsPanel, DiagnosticsTrigger } from './DiagnosticsPanel.js';
import { neighborIdAfterDelete } from './focus-after-delete.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { CommandPalette } from '../components/CommandPalette.js';
import {
  hasBlockingOverlayForCommandPalette,
  hasOpenNativeDialog,
} from '../components/command-palette-model.js';
import {
  errorKindLabels,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from './messages.js';
import { ServerOnboardingGate } from './ServerOnboardingGate.js';
import {
  DEFAULT_DRAWER_CLOSED,
  DEFAULT_DRAWER_OPEN,
  DIAGNOSTICS_DRAWER_ID,
  NAV_GROUPS,
} from './navigation.js';
import {
  BEFORE_ROUTE_CHANGE,
  mediaRouteHash,
  pageEditorHash,
  pagesBoardHash,
  readCurrentRoute,
  routeToHash,
  templateLibraryHash,
  workEditorHash,
} from './router.js';
import { markPreviewStale } from './preview-staleness.js';
import type { AppRoute, MediaTab, RouteId } from './router.js';
import {
  canStartBuild,
  initialBuildView,
  isEventForBuildTask,
  reduceBuildEvent,
} from '../data/build-events.js';
import type { BuildEvent, BuildViewState } from '../data/build-events.js';
import type { StudioClient } from '../data/client.js';
import {
  fetchCollabStatus,
  forceUnlockCollab,
  type CollabStatusPayload,
} from '../data/collab-client.js';
import { StudioClientContext } from '../data/context.js';
import { ImageStoreContext } from '../data/image-context.js';
import { createImageStore } from '../data/images.js';
import { resolveLocaleSwitcher, toDiagnosisViews, toProblemViews } from '../data/mapping.js';
import { RuntimeProvider } from '../data/runtime-context.js';
import type { RuntimeContextValue } from '../data/runtime-context.js';
import type {
  AppDiagnostic,
  AuthModeView,
  ErrorKind,
  PreviewProbe,
  RuntimeModeView,
  StatePayload,
} from '../data/types.js';
import { CollectionsPage } from '../features/collections/CollectionsPage.js';
import { AiHubPage } from '../features/ai-hub/AiHubPage.js';
import { getAiHubCopy } from '../features/ai-hub/ai-hub-copy.js';
import { ImportPage } from '../features/import/ImportPage.js';
import { PageEditorPage } from '../features/page-editor/PageEditorPage.js';
import { EDITOR_COPY } from '../features/page-editor/block-editor-copy.js';
import {
  attachEditorCatalogStateInvalidation,
  invalidateEditorCatalog,
  loadEditorCatalog,
} from '../features/page-editor/editor-catalog-cache.js';
import { ProposalsDrawer } from '../features/proposals/ProposalsDrawer.js';
import { PrototypeLabPage } from '../features/prototype-lab/PrototypeLabPage.js';
import { getPrototypeLabCopy } from '../features/prototype-lab/prototype-lab-copy.js';
import { TemplateLibraryPage } from '../features/template-library/TemplateLibraryPage.js';
import { TopbarPortal } from '../features/page-editor/TopbarPortal.js';
import { WorkRouteDispatcher } from '../features/work-editor/WorkRouteDispatcher.js';
import { createProposalsClient } from '../data/proposals-client.js';
import { isSessionExpiredBody } from '../data/session-expired.js';
import { MediaHostPage } from '../routes/MediaHostPage.js';
import { NavigationPage } from '../routes/NavigationPage.js';
import { PreviewPage } from '../routes/PreviewPage.js';
import { ProjectOverviewPage } from '../routes/ProjectOverviewPage.js';
import type { TimelineBlock } from '../routes/ProjectOverviewPage.js';
import { SettingsPage } from '../routes/SettingsPage.js';
import type { SaveOutcome } from '../routes/SettingsPage.js';

type SnapshotState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'ready'; data: StatePayload }>
  | Readonly<{ status: 'error'; errorKind: ErrorKind }>;

interface AuthBootState {
  readonly status: 'checking' | 'ready' | 'error';
  readonly errorKind?: ErrorKind;
  readonly runtimeMode: RuntimeModeView;
  readonly authMode: AuthModeView;
  readonly initialized: boolean;
  readonly projectInitialized: boolean;
  readonly projectCorrupt?: boolean;
  readonly authenticated: boolean;
  readonly setupCodeRequired: boolean;
  readonly lockRetryAfterSec?: number;
  readonly sessionExpired: boolean;
}

interface RecentProjectView {
  readonly root: string;
  readonly name: string;
  readonly openedAt: string;
}

/** 阶段 3-1 / 阶段 4 扩展桌面桥接（不修改 vite-env.d.ts，保持全局类型面兼容）。 */
type ExtendedDesktopBridge = NonNullable<Window['psbDesktop']> & {
  readonly getRecentProjects?: () => Promise<readonly RecentProjectView[]>;
  readonly switchProject?: (root: string) => Promise<Readonly<{ ok: boolean; message?: string }>>;
  readonly newSiteFromApp?: () => Promise<Readonly<{ ok: boolean }>>;
  readonly setWindowTheme?: (theme: ThemeName) => Promise<void>;
  readonly platform?: string;
};

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'psb.studio.sidebarCollapsed';

function readStoredSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredSidebarCollapsed(collapsed: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // 禁用存储或隐私模式下忽略。
  }
}

function desktopBridge(): ExtendedDesktopBridge | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  return window.psbDesktop;
}

const DEFAULT_PREVIEW_LOCALE = 'zh-CN';

const PROPOSALS_NAV_TEXT: Record<Locale, string> = {
  'zh-CN': '提案箱',
  'zh-TW': '提案箱',
  en: 'Inbox',
  ja: '提案箱',
};

const CMDK_TRIGGER_TEXT: Record<Locale, string> = {
  'zh-CN': '快捷跳转',
  'zh-TW': '快速跳轉',
  en: 'Quick jump',
  ja: 'クイック移動',
};

/** 推挤与覆盖的分界（visual-restoration-plan.md §3.4）。SSR 无 window 时按推挤式渲染。 */
function initialDrawerState(): Readonly<Record<RouteId, boolean>> {
  const push =
    typeof window === 'undefined' || typeof window.matchMedia !== 'function'
      ? true
      : window.matchMedia('(min-width: 1366px)').matches;
  return push ? DEFAULT_DRAWER_OPEN : DEFAULT_DRAWER_CLOSED;
}

function navigateHash(hash: string): void {
  if (typeof window !== 'undefined') {
    window.location.hash = hash;
  }
}

function isSessionExpiredFailure(result: unknown): boolean {
  return isSessionExpiredBody(result);
}

const AUTH_EXEMPT_METHODS = new Set<keyof StudioClient>([
  'authStatus',
  'authSetup',
  'authLogin',
  'authLogout',
  'assetImage',
  'importThumb',
  'cancelUpload',
  'probePreview',
  'previewBuild',
  'subscribe',
]);

function wrapClientWithSessionGuard(
  baseClient: StudioClient,
  onSessionExpired: () => void,
): StudioClient {
  return new Proxy(baseClient, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== 'function') {
        return value;
      }
      const fn = value as (...params: unknown[]) => unknown;
      if (typeof prop === 'string' && AUTH_EXEMPT_METHODS.has(prop as keyof StudioClient)) {
        return (...args: unknown[]): unknown => fn.apply(target, args);
      }
      return (...args: unknown[]): unknown => {
        const result: unknown = fn.apply(target, args);
        if (result instanceof Promise) {
          return result.then((resolved: unknown) => {
            if (isSessionExpiredFailure(resolved)) {
              onSessionExpired();
            }
            return resolved;
          });
        }
        return result;
      };
    },
  });
}

interface CollabCopy {
  readonly pillIdle: string;
  readonly pillLocked: string;
  readonly pillCrashed: string;
  readonly bannerLocked: string;
  readonly bannerLockedRemote: string;
  readonly bannerCrashed: string;
  readonly recoverBtn: string;
  readonly remoteUnlockBtn: string;
  readonly remoteUnlockTitle: string;
  readonly remoteUnlockBody: string;
  readonly remoteUnlockConfirm: string;
  readonly remoteUnlockCancel: string;
  readonly unlockErrorInFlight: string;
  readonly unlockErrorPidAlive: string;
  readonly sseReconnecting: string;
  readonly sseDisconnected: string;
  readonly networkOffline: string;
  readonly loadErrorFallback: string;
  readonly retryBtn: string;
  readonly retryNowBtn: string;
  readonly openNavMenu: string;
  readonly closeNavMenu: string;
}

const COLLAB_TEXT: Readonly<Record<Locale, CollabCopy>> = {
  'zh-CN': {
    pillIdle: '可编辑',
    pillLocked: 'AI 锁定中',
    pillCrashed: '异常中断',
    bannerLocked: 'AI 正在修改页面，已锁定手动编辑',
    bannerLockedRemote: '远程 AI 已锁定编辑，若连接已中断可手动解除',
    bannerCrashed: 'AI 意外中断，检测到未收尾草稿',
    recoverBtn: '恢复干净状态',
    remoteUnlockBtn: '解除远程锁定',
    remoteUnlockTitle: '确认解除远程锁定？',
    remoteUnlockBody:
      '如果远程 AI 仍在写入，强制解除可能打断它的当前操作。请确认对方已断开连接后再继续。',
    remoteUnlockConfirm: '确认解除',
    remoteUnlockCancel: '取消',
    unlockErrorInFlight: '当前仍有远程请求正在执行，暂不能解除锁定',
    unlockErrorPidAlive: '对应进程仍在运行，暂不能强制解除锁定',
    sseReconnecting: '实时连接已断开，正在重连…',
    sseDisconnected: '实时连接暂不可用',
    networkOffline: '网络连接已断开，恢复在线后将自动重新同步',
    loadErrorFallback: '服务暂时无响应或返回了异常状态，请检查服务后重试。',
    retryBtn: '重试',
    retryNowBtn: '立即重试',
    openNavMenu: '展开导航菜单',
    closeNavMenu: '收起导航菜单',
  },
  'zh-TW': {
    pillIdle: '可編輯',
    pillLocked: 'AI 鎖定中',
    pillCrashed: '異常中斷',
    bannerLocked: 'AI 正在修改頁面，已鎖定手動編輯',
    bannerLockedRemote: '遠端 AI 已鎖定編輯，若連線已中斷可手動解除',
    bannerCrashed: 'AI 意外中斷，偵測到未收尾草稿',
    recoverBtn: '恢復乾淨狀態',
    remoteUnlockBtn: '解除遠端鎖定',
    remoteUnlockTitle: '確認解除遠端鎖定？',
    remoteUnlockBody: '如果遠端 AI 仍在寫入，強制解除可能中斷目前操作。請確認對方已斷線後再繼續。',
    remoteUnlockConfirm: '確認解除',
    remoteUnlockCancel: '取消',
    unlockErrorInFlight: '目前仍有遠端請求執行中，暫時無法解除鎖定',
    unlockErrorPidAlive: '對應程序仍在執行，暫時無法強制解除鎖定',
    sseReconnecting: '即時連線已中斷，正在重新連線…',
    sseDisconnected: '即時連線暫時無法使用',
    networkOffline: '網路連線已中斷，恢復連線後將自動重新同步',
    loadErrorFallback: '服務暫時沒有回應或回傳異常狀態，請確認服務後重試。',
    retryBtn: '重試',
    retryNowBtn: '立即重試',
    openNavMenu: '展開導覽選單',
    closeNavMenu: '收合導覽選單',
  },
  en: {
    pillIdle: 'Editable',
    pillLocked: 'AI locked',
    pillCrashed: 'AI crashed',
    bannerLocked: 'AI is editing pages, manual editing is locked',
    bannerLockedRemote: 'Remote AI locked editing, unlock manually if disconnected',
    bannerCrashed: 'AI interrupted unexpectedly with unfinished drafts',
    recoverBtn: 'Recover',
    remoteUnlockBtn: 'Unlock',
    remoteUnlockTitle: 'Unlock remote session?',
    remoteUnlockBody:
      'If the remote AI is still writing, forcing an unlock may interrupt its operation. Continue only if it has disconnected.',
    remoteUnlockConfirm: 'Unlock',
    remoteUnlockCancel: 'Cancel',
    unlockErrorInFlight: 'A remote request is still in flight; cannot unlock yet.',
    unlockErrorPidAlive: 'The owning process is still running; cannot force unlock.',
    sseReconnecting: 'Live connection lost, reconnecting…',
    sseDisconnected: 'Live connection unavailable',
    networkOffline: 'Network connection is offline. Changes will sync once back online.',
    loadErrorFallback: 'The studio server returned an unexpected response. Please try again.',
    retryBtn: 'Retry',
    retryNowBtn: 'Retry now',
    openNavMenu: 'Open navigation menu',
    closeNavMenu: 'Close navigation menu',
  },
  ja: {
    pillIdle: '編集可能',
    pillLocked: 'AI ロック中',
    pillCrashed: '異常終了',
    bannerLocked: 'AI がページを編集中です、手動編集をロックしました',
    bannerLockedRemote: 'リモート AI が編集中です、切断時は手動で解除できます',
    bannerCrashed: 'AI が予期せず中断しました、未完了の下書きがあります',
    recoverBtn: '状態復元',
    remoteUnlockBtn: 'ロック解除',
    remoteUnlockTitle: 'リモートロックを解除しますか？',
    remoteUnlockBody:
      'リモート AI が書き込み中の場合、強制解除すると処理が中断される可能性があります。切断を確認してから続行してください。',
    remoteUnlockConfirm: '解除する',
    remoteUnlockCancel: 'キャンセル',
    unlockErrorInFlight: 'リモート要求がまだ実行中のため、ロックを解除できません',
    unlockErrorPidAlive: '対象プロセスがまだ実行中のため、強制解除できません',
    sseReconnecting: 'リアルタイム接続が切断されました。再接続中…',
    sseDisconnected: 'リアルタイム接続を利用できません',
    networkOffline: 'ネットワーク接続がオフラインです。再接続後に自動で同期されます',
    loadErrorFallback:
      'サーバーから応答がないか予期しないエラーが発生しました。再試行してください。',
    retryBtn: '再試行',
    retryNowBtn: '今すぐ再試行',
    openNavMenu: 'ナビゲーションメニューを開く',
    closeNavMenu: 'ナビゲーションメニューを閉じる',
  },
};

function resolveErrorReason(errorKind: ErrorKind | undefined, lang: Locale): string {
  if (errorKind !== undefined) {
    const mapped = (errorKindLabels as Readonly<Record<string, string | undefined>>)[errorKind];
    if (typeof mapped === 'string' && mapped.trim().length > 0) {
      return mapped;
    }
  }
  return pickText(COLLAB_TEXT, lang).loadErrorFallback;
}

const INITIAL_COLLAB_STATUS: CollabStatusView = {
  state: 'idle',
  clientName: null,
  sessionId: null,
  startedAt: null,
  safeToForceUnlock: false,
  isRemoteSession: false,
  focusBlockId: null,
};

interface EditorPreviewSessionState {
  readonly previewMode: boolean;
  readonly routeHistory: readonly Readonly<{ pageId: string; title: string }>[];
}

const INITIAL_EDITOR_PREVIEW_SESSION: EditorPreviewSessionState = {
  previewMode: false,
  routeHistory: [],
};

export type CollabLockState = 'idle' | 'locked' | 'crashed';

export interface CollabStatusView {
  readonly state: CollabLockState;
  readonly clientName: string | null;
  readonly sessionId: string | null;
  readonly startedAt: string | null;
  readonly safeToForceUnlock: boolean;
  readonly isRemoteSession: boolean;
  readonly focusBlockId: string | null;
}

function toCollabStatusView(payload: CollabStatusPayload): CollabStatusView {
  const desc = payload.description;
  const lock = desc.lock ?? payload.lock;
  const focusBlockId = payload.focus?.blockInstanceId ?? null;

  const state: CollabLockState =
    !desc.readable || desc.kind === 'unparsable'
      ? 'crashed'
      : desc.kind === 'none'
        ? 'idle'
        : (lock?.mode ?? 'process') === 'session'
          ? desc.pidAlive
            ? 'locked'
            : 'crashed'
          : 'locked';

  return {
    state,
    clientName: lock?.clientName ?? null,
    sessionId: lock?.sessionId ?? null,
    startedAt: lock?.startedAt ?? null,
    safeToForceUnlock: desc.safeToForceUnlock,
    isRemoteSession: (lock?.mode ?? 'process') === 'session' && lock?.transport === 'remote-http',
    focusBlockId,
  };
}

function readFocusBlockParam(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const searchVal = new URLSearchParams(window.location.search).get('focusBlock');
  if (searchVal !== null && searchVal.trim().length > 0) {
    return searchVal.trim();
  }
  const hash = window.location.hash;
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const hashVal = new URLSearchParams(hash.slice(qIdx + 1)).get('focusBlock');
    if (hashVal !== null && hashVal.trim().length > 0) {
      return hashVal.trim();
    }
  }
  return null;
}

export interface StudioAppProps {
  readonly client: StudioClient;
}

export function StudioApp(props: StudioAppProps): ReactElement {
  const uiLang = useUiLanguage();
  const rawClient = props.client;
  const [authBoot, setAuthBoot] = useState<AuthBootState>({
    status: 'checking',
    runtimeMode: 'desktop',
    authMode: 'desktop-token',
    initialized: true,
    projectInitialized: true,
    authenticated: false,
    setupCodeRequired: false,
    sessionExpired: false,
  });

  const [route, setRoute] = useState<AppRoute>(readCurrentRoute);
  const [theme, setTheme] = useState<ThemeName>(readStoredTheme);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readStoredSidebarCollapsed);
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 899.98px)').matches
      : false,
  );
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [siteMenuOpen, setSiteMenuOpen] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [snapshot, setSnapshot] = useState<SnapshotState>({ status: 'loading' });
  const [timeline, setTimeline] = useState<TimelineBlock>({ status: 'loading' });
  const [diagnosticsRaw, setDiagnosticsRaw] = useState<readonly AppDiagnostic[]>([]);
  const [hasChecked, setHasChecked] = useState(false);
  const [checkError, setCheckError] = useState<ErrorKind | null>(null);
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState<PreviewProbe>({ state: 'unknown' });
  const [build, setBuild] = useState<BuildViewState>(initialBuildView);
  // 本次构建任务的 id 与早到事件缓冲：发布任务走同一条事件流，先建队列再等 HTTP 返回 taskId。
  const buildTaskRef = useRef<{
    id: string | null;
    events: BuildEvent[];
  } | null>(null);
  const [drawerByRoute, setDrawerByRoute] =
    useState<Readonly<Record<RouteId, boolean>>>(initialDrawerState);
  const drawerOpen = drawerByRoute[route.page];
  const [recentProjects, setRecentProjects] = useState<readonly RecentProjectView[]>([]);
  const [siteMenuDesktopOnly, setSiteMenuDesktopOnly] = useState(false);
  const [collabStatus, setCollabStatus] = useState<CollabStatusView>(INITIAL_COLLAB_STATUS);
  const [collabRecovering, setCollabRecovering] = useState(false);
  const collabRecoveringRef = useRef(false);
  const buildStartingRef = useRef(false);
  const [collabRecoverError, setCollabRecoverError] = useState<string | null>(null);
  const [unlockConfirmOpen, setUnlockConfirmOpen] = useState(false);
  const [sseStatus, setSseStatus] = useState<'connected' | 'reconnecting' | 'disconnected'>(
    'connected',
  );
  const [authBootRetrySeq, setAuthBootRetrySeq] = useState(0);
  const [editorPreviewSession, setEditorPreviewSession] = useState<EditorPreviewSessionState>(
    INITIAL_EDITOR_PREVIEW_SESSION,
  );
  const collabRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aliveRef = useRef(true);
  const snapshotSeqRef = useRef(0);
  const collabSeqRef = useRef(0);
  const proposalSeqRef = useRef(0);
  const checkSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const prevSseStatusRef = useRef<'connected' | 'reconnecting' | 'disconnected'>('connected');
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const [proposalCount, setProposalCount] = useState<number>(0);
  const [proposalsDrawerOpen, setProposalsDrawerOpen] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [restoreRevision, setRestoreRevision] = useState<number>(0);
  const canOpenCommandPaletteRef = useRef<boolean>(false);
  const commandPaletteOpenRef = useRef<boolean>(false);
  const proposalsClient = useMemo(() => createProposalsClient(), []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = uiLang;
    }
  }, [uiLang]);

  useEffect(() => {
    commandPaletteOpenRef.current = commandPaletteOpen;
  }, [commandPaletteOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const onGlobalKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || !canOpenCommandPaletteRef.current) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        if (hasOpenNativeDialog()) {
          return;
        }
        if (
          !commandPaletteOpenRef.current &&
          (hasActiveEscapeLayers() || hasBlockingOverlayForCommandPalette())
        ) {
          return;
        }
        event.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', onGlobalKeyDown);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const query = window.matchMedia('(max-width: 899.98px)');
    const syncNarrow = (matches: boolean): void => {
      setIsNarrowViewport(matches);
      setMobileNavOpen(false);
    };
    syncNarrow(query.matches);
    const onChange = (event: MediaQueryListEvent): void => {
      syncNarrow(event.matches);
    };
    query.addEventListener('change', onChange);
    return () => {
      query.removeEventListener('change', onChange);
    };
  }, []);

  useEscapeLayer(
    isNarrowViewport && mobileNavOpen && route.page !== 'pages',
    ESCAPE_LAYER_PRIORITY.drawer,
    () => {
      setMobileNavOpen(false);
      return true;
    },
  );

  const imageStoreRef = useRef<ReturnType<typeof createImageStore> | null>(null);
  const clientRef = useRef<StudioClient | null>(null);

  // S11：记住最近编辑的页面（发布面板「本页待处理」的过滤范围）。
  const [lastPageId, setLastPageId] = useState<string | null>(() => {
    const initial = readCurrentRoute();
    return initial.page === 'pages' ? initial.pageId : null;
  });

  const resetWorkspaceSessionState = useCallback((): void => {
    imageStoreRef.current?.clear();
    if (clientRef.current !== null) {
      invalidateEditorCatalog(clientRef.current);
    }
    if (collabRefreshTimerRef.current !== null) {
      clearTimeout(collabRefreshTimerRef.current);
      collabRefreshTimerRef.current = null;
    }
    snapshotSeqRef.current += 1;
    collabSeqRef.current += 1;
    proposalSeqRef.current += 1;
    checkSeqRef.current += 1;
    previewSeqRef.current += 1;
    buildTaskRef.current = null;
    buildStartingRef.current = false;
    collabRecoveringRef.current = false;
    setSnapshot({ status: 'loading' });
    setTimeline({ status: 'loading' });
    setDiagnosticsRaw([]);
    setHasChecked(false);
    setCheckError(null);
    setChecking(false);
    setProposalCount(0);
    setProposalsDrawerOpen(false);
    setCommandPaletteOpen(false);
    setCollabStatus(INITIAL_COLLAB_STATUS);
    setCollabRecovering(false);
    setCollabRecoverError(null);
    setUnlockConfirmOpen(false);
    setBuild(initialBuildView);
    setPreview({ state: 'unknown' });
    setLastPageId(null);
    setRestoreRevision(0);
    setEditorPreviewSession(INITIAL_EDITOR_PREVIEW_SESSION);
    setSseStatus('connected');
  }, []);

  const handleSessionExpired = useCallback((): void => {
    setAuthBoot((previous) => {
      if (
        previous.authMode === 'server-session' &&
        !previous.authenticated &&
        previous.sessionExpired
      ) {
        return previous;
      }
      return {
        ...previous,
        status: 'ready',
        runtimeMode: 'server',
        authMode: 'server-session',
        initialized: true,
        projectInitialized: previous.projectInitialized,
        authenticated: false,
        sessionExpired: true,
      };
    });
    resetWorkspaceSessionState();
  }, [resetWorkspaceSessionState]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const onSessionExpired = (): void => {
      handleSessionExpired();
    };
    window.addEventListener('psb:session-expired', onSessionExpired);
    return () => {
      window.removeEventListener('psb:session-expired', onSessionExpired);
    };
  }, [handleSessionExpired]);

  const client = useMemo(
    () =>
      wrapClientWithSessionGuard(rawClient, () => {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('psb:session-expired'));
        }
      }),
    [rawClient],
  );

  const imageStore = useMemo(() => createImageStore(client), [client]);
  useEffect(() => {
    clientRef.current = client;
  }, [client]);
  useEffect(() => {
    imageStoreRef.current = imageStore;
  }, [imageStore]);

  useEffect(
    () => () => {
      imageStore.clear();
    },
    [imageStore],
  );

  useEffect(() => {
    const onHashChange = (event: HashChangeEvent): void => {
      if (
        !window.dispatchEvent(
          new CustomEvent(BEFORE_ROUTE_CHANGE, {
            cancelable: true,
            detail: { targetHash: window.location.hash },
          }),
        )
      ) {
        window.history.replaceState(window.history.state, '', event.oldURL);
        return;
      }
      setCommandPaletteOpen(false);
      setProposalsDrawerOpen(false);
      setSiteMenuOpen(false);
      setMobileNavOpen(false);
      const next = readCurrentRoute();
      if (next.page === 'media' && next.workId === null) {
        startTransition(() => {
          setRoute(next);
        });
      } else {
        setRoute(next);
      }
      if (next.page === 'pages' && next.pageId !== null) {
        setLastPageId(next.pageId);
      } else if (next.page !== 'pages') {
        setEditorPreviewSession(INITIAL_EDITOR_PREVIEW_SESSION);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  // 严格串行启动门卫：第一步永远先问 `/api/auth/status`
  useEffect(() => {
    let alive = true;
    const isDesktopEnv = desktopBridge() !== undefined;
    void rawClient
      .authStatus()
      .then((result) => {
        if (!alive) {
          return;
        }
        if (!result.ok) {
          const reason = result.precondition?.reason ?? result.reason;
          if (reason === 'session') {
            setAuthBoot((previous) => ({
              ...previous,
              status: 'ready',
              runtimeMode: 'server',
              authMode: 'server-session',
              initialized: true,
              projectInitialized: previous.projectInitialized,
              authenticated: false,
              setupCodeRequired: false,
              sessionExpired: true,
            }));
            return;
          }
          if (result.errorKind === 'usage' || reason === 'token' || isDesktopEnv) {
            setAuthBoot({
              status: 'ready',
              runtimeMode: 'desktop',
              authMode: 'desktop-token',
              initialized: true,
              projectInitialized: true,
              authenticated: true,
              setupCodeRequired: false,
              sessionExpired: false,
            });
            return;
          }
          setAuthBoot({
            status: 'error',
            errorKind: result.errorKind,
            runtimeMode: 'server',
            authMode: 'server-session',
            initialized: true,
            projectInitialized: true,
            authenticated: false,
            setupCodeRequired: false,
            sessionExpired: false,
          });
          return;
        }
        const status = result.value;
        setAuthBoot({
          status: 'ready',
          runtimeMode: status.runtimeMode,
          authMode: status.authMode,
          initialized: status.initialized,
          projectInitialized: status.projectInitialized !== false,
          ...(status.projectCorrupt === true ? { projectCorrupt: true } : {}),
          authenticated: status.authMode === 'server-session' ? status.authenticated : true,
          setupCodeRequired: status.setupCodeRequired,
          ...(status.lockRetryAfterSec === undefined
            ? {}
            : { lockRetryAfterSec: status.lockRetryAfterSec }),
          sessionExpired: false,
        });
      })
      .catch(() => {
        if (!alive) {
          return;
        }
        if (isDesktopEnv) {
          setAuthBoot({
            status: 'ready',
            runtimeMode: 'desktop',
            authMode: 'desktop-token',
            initialized: true,
            projectInitialized: true,
            authenticated: true,
            setupCodeRequired: false,
            sessionExpired: false,
          });
          return;
        }
        setAuthBoot({
          status: 'error',
          errorKind: 'env',
          runtimeMode: 'server',
          authMode: 'server-session',
          initialized: true,
          projectInitialized: true,
          authenticated: false,
          setupCodeRequired: false,
          sessionExpired: false,
        });
      });
    return () => {
      alive = false;
    };
  }, [authBootRetrySeq, rawClient]);

  const canAccessWorkspace =
    authBoot.status === 'ready' &&
    (authBoot.authMode !== 'server-session' ||
      (authBoot.authenticated && authBoot.projectInitialized));
  const canOpenCommandPalette = canAccessWorkspace && snapshot.status === 'ready';
  useEffect(() => {
    canOpenCommandPaletteRef.current = canOpenCommandPalette;
  }, [canOpenCommandPalette]);
  const isMacPlatform =
    typeof navigator !== 'undefined' &&
    /mac|iphone|ipad|ipod/iu.test(navigator.platform || navigator.userAgent);
  const cmdkShortcut = isMacPlatform ? '⌘K' : 'Ctrl+K';

  const refreshCollabStatus = useCallback((): void => {
    const seq = ++collabSeqRef.current;
    void fetchCollabStatus()
      .then((result) => {
        if (!aliveRef.current || seq !== collabSeqRef.current) {
          return;
        }
        if (result.ok) {
          const nextView = toCollabStatusView(result.value);
          setCollabStatus(nextView);
          if (nextView.state === 'idle') {
            setCollabRecoverError(null);
            setUnlockConfirmOpen(false);
          }
        }
      })
      .catch(() => undefined);
  }, []);

  const refreshProposalCount = useCallback((): void => {
    const seq = ++proposalSeqRef.current;
    void proposalsClient
      .listProposals()
      .then((result) => {
        if (!aliveRef.current || seq !== proposalSeqRef.current || !result.ok) {
          return;
        }
        const pendingCount = result.value.proposals.filter(
          (item) => item.status === 'pending' || item.status === 'partially-applied',
        ).length;
        setProposalCount(pendingCount);
      })
      .catch(() => undefined);
  }, [proposalsClient]);

  const fetchSnapshot = useCallback((): Promise<void> => {
    const seq = ++snapshotSeqRef.current;
    const statePromise = client
      .state()
      .then((result) => {
        if (!aliveRef.current || seq !== snapshotSeqRef.current) {
          return;
        }
        setSnapshot(
          result.ok
            ? { status: 'ready', data: result.value }
            : { status: 'error', errorKind: result.errorKind },
        );
      })
      .catch(() => {
        if (!aliveRef.current || seq !== snapshotSeqRef.current) {
          return;
        }
        setSnapshot({ status: 'error', errorKind: 'env' });
      });
    void client
      .timeline()
      .then((result) => {
        if (!aliveRef.current || seq !== snapshotSeqRef.current) {
          return;
        }
        setTimeline(
          result.ok ? { status: 'ready', commits: result.value.commits } : { status: 'error' },
        );
      })
      .catch(() => {
        if (!aliveRef.current || seq !== snapshotSeqRef.current) {
          return;
        }
        setTimeline({ status: 'error' });
      });
    refreshCollabStatus();
    refreshProposalCount();
    return statePromise;
  }, [client, refreshCollabStatus, refreshProposalCount]);

  const handleRetrySnapshot = useCallback((): void => {
    setSnapshot({ status: 'loading' });
    setTimeline({ status: 'loading' });
    void fetchSnapshot();
  }, [fetchSnapshot]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleOffline = (): void => {
      setIsOnline(false);
    };
    const handleOnline = (): void => {
      setIsOnline(true);
      if (canAccessWorkspace) {
        void fetchSnapshot();
      }
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [canAccessWorkspace, fetchSnapshot]);

  const scheduleHotRefresh = useCallback(
    (dispatchLockEvent: boolean): void => {
      if (dispatchLockEvent && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('psb:state-changed'));
      }
      if (collabRefreshTimerRef.current !== null) {
        clearTimeout(collabRefreshTimerRef.current);
      }
      collabRefreshTimerRef.current = setTimeout(() => {
        collabRefreshTimerRef.current = null;
        void fetchSnapshot();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('psb:state-changed'));
        }
      }, 250);
    },
    [fetchSnapshot],
  );

  useEffect(
    () => () => {
      if (collabRefreshTimerRef.current !== null) {
        clearTimeout(collabRefreshTimerRef.current);
        collabRefreshTimerRef.current = null;
      }
    },
    [],
  );

  const handleCollabSseEvent = useCallback(
    (event: {
      readonly type: string;
      readonly path?: string;
      readonly sessionId?: string;
      readonly clientName?: string;
      readonly startedAt?: string;
      readonly transport?: 'local' | 'remote-http';
    }): void => {
      if (event.type === 'session.locked') {
        const isRemoteSession = event.transport === 'remote-http';
        setCollabStatus((previous) => ({
          ...previous,
          state: 'locked',
          clientName: event.clientName || null,
          sessionId: event.sessionId || null,
          startedAt: event.startedAt || null,
          isRemoteSession,
          safeToForceUnlock: isRemoteSession,
        }));
        scheduleHotRefresh(true);
        return;
      }
      if (event.type === 'session.released') {
        setCollabStatus((previous) => ({
          ...previous,
          state: 'idle',
          clientName: null,
          sessionId: null,
          startedAt: null,
          safeToForceUnlock: false,
          isRemoteSession: false,
        }));
        refreshProposalCount();
        scheduleHotRefresh(true);
        return;
      }
      if (event.type === 'proposal.created') {
        refreshProposalCount();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('psb:proposals-changed'));
        }
        return;
      }
      if (event.type === 'proposal.resolved') {
        refreshProposalCount();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('psb:proposals-changed'));
        }
        scheduleHotRefresh(false);
        return;
      }
      if (event.type === 'file.changed' || event.type === 'state.changed') {
        scheduleHotRefresh(false);
      }
    },
    [refreshProposalCount, scheduleHotRefresh],
  );

  const executeRecoverCollab = useCallback((): void => {
    if (collabRecovering || collabRecoveringRef.current || !collabStatus.safeToForceUnlock) {
      return;
    }
    const copy = pickText(COLLAB_TEXT, uiLang);
    collabRecoveringRef.current = true;
    setCollabRecoverError(null);
    setCollabRecovering(true);
    void forceUnlockCollab()
      .then((result) => {
        if (!aliveRef.current) {
          return;
        }
        if (result.ok) {
          setUnlockConfirmOpen(false);
          setCollabRecoverError(null);
          setCollabStatus(INITIAL_COLLAB_STATUS);
          void fetchSnapshot();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('psb:state-changed'));
          }
        } else {
          const reason = result.precondition?.reason;
          const msg =
            reason === 'remote-request-in-flight'
              ? copy.unlockErrorInFlight
              : reason === 'pid-alive'
                ? copy.unlockErrorPidAlive
                : errorKindLabels[result.errorKind];
          setCollabRecoverError(msg);
          setUnlockConfirmOpen(false);
          refreshCollabStatus();
        }
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setCollabRecoverError(errorKindLabels['env']);
        setUnlockConfirmOpen(false);
        refreshCollabStatus();
      })
      .finally(() => {
        collabRecoveringRef.current = false;
        if (aliveRef.current) {
          setCollabRecovering(false);
        }
      });
  }, [
    collabRecovering,
    collabStatus.safeToForceUnlock,
    fetchSnapshot,
    refreshCollabStatus,
    uiLang,
  ]);

  const handleRecoverCollab = useCallback((): void => {
    if (collabRecovering || !collabStatus.safeToForceUnlock) {
      return;
    }
    if (collabStatus.isRemoteSession && collabStatus.state === 'locked') {
      setUnlockConfirmOpen(true);
      return;
    }
    executeRecoverCollab();
  }, [
    collabRecovering,
    collabStatus.isRemoteSession,
    collabStatus.safeToForceUnlock,
    collabStatus.state,
    executeRecoverCollab,
  ]);

  const previewLocale =
    snapshot.status === 'ready' ? snapshot.data.project.site.sourceLocale : DEFAULT_PREVIEW_LOCALE;

  const projectRoot = snapshot.status === 'ready' ? snapshot.data.root : null;
  const prevProjectRootRef = useRef<string | null>(null);

  // 常驻监听全局 psb:state-changed，离开页面编辑器后在原型工坊/模板库/外部会话
  // 改动自定义板块或组合配方时也能立即清掉目录缓存。
  useEffect(() => attachEditorCatalogStateInvalidation(client), [client]);

  // 项目切换或关闭时清空该客户端的全部目录缓存，防止跨站点私有板块串味。
  useEffect(() => {
    const previousRoot = prevProjectRootRef.current;
    prevProjectRootRef.current = projectRoot;
    if (previousRoot !== null && previousRoot !== projectRoot) {
      invalidateEditorCatalog(client);
    }
  }, [client, projectRoot]);

  const isV2ProjectReady =
    canAccessWorkspace && snapshot.status === 'ready' && snapshot.data.project.schemaVersion === 2;

  useEffect(() => {
    if (!isV2ProjectReady || projectRoot === null || typeof window === 'undefined') {
      return;
    }
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(
        () => {
          void loadEditorCatalog(client, { projectRoot });
        },
        { timeout: 1200 },
      );
      return () => {
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(() => {
      void loadEditorCatalog(client, { projectRoot });
    }, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }, [client, isV2ProjectReady, projectRoot]);

  const refreshPreview = useCallback((): void => {
    const seq = ++previewSeqRef.current;
    void client
      .probePreview(previewLocale)
      .then((result) => {
        if (!aliveRef.current || seq !== previewSeqRef.current) {
          return;
        }
        setPreview(result);
      })
      .catch(() => undefined);
  }, [client, previewLocale]);

  const hasTransientProcessLock =
    canAccessWorkspace &&
    snapshot.status === 'ready' &&
    snapshot.data.lock !== null &&
    collabStatus.state === 'idle';

  const prevTransientProcessLockRef = useRef(false);
  useEffect(() => {
    const wasLocked = prevTransientProcessLockRef.current;
    prevTransientProcessLockRef.current = hasTransientProcessLock;
    if (wasLocked && !hasTransientProcessLock && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('psb:state-changed'));
    }
  }, [hasTransientProcessLock]);

  useEffect(() => {
    if (!hasTransientProcessLock || typeof window === 'undefined') {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchSnapshot();
    }, 1500);
    return () => {
      window.clearInterval(timer);
    };
  }, [fetchSnapshot, hasTransientProcessLock]);

  useEffect(() => {
    if (!canAccessWorkspace) {
      return;
    }
    let effectAlive = true;
    if (authBoot.runtimeMode === 'desktop') {
      const autoOpenRoot: string = import.meta.env.VITE_STUDIO_PROJECT ?? '';
      if (autoOpenRoot.length > 0) {
        void client
          .open(autoOpenRoot)
          .then((result) => {
            if (!effectAlive || !aliveRef.current) {
              return;
            }
            if (result.ok) {
              void fetchSnapshot();
            } else {
              setSnapshot({ status: 'error', errorKind: result.errorKind });
            }
          })
          .catch(() => {
            if (!effectAlive || !aliveRef.current) {
              return;
            }
            setSnapshot({ status: 'error', errorKind: 'env' });
          });
      } else {
        void fetchSnapshot();
      }
    } else {
      void fetchSnapshot();
    }

    const unsubscribe = client.subscribe(
      (event) => {
        const sseEvent = event as {
          readonly type: string;
          readonly path?: string;
          readonly assetIds?: readonly string[];
          readonly assetId?: string;
        };
        if (sseEvent.type === 'assets.variants_ready') {
          const ids: string[] = [];
          if (Array.isArray(sseEvent.assetIds)) {
            for (const id of sseEvent.assetIds) {
              if (typeof id === 'string' && id.length > 0) {
                ids.push(id);
              }
            }
          }
          if (typeof sseEvent.assetId === 'string' && sseEvent.assetId.length > 0) {
            ids.push(sseEvent.assetId);
          }
          for (const id of ids) {
            imageStoreRef.current?.invalidateAsset?.(id);
          }
          return;
        }
        if (
          sseEvent.type === 'file.changed' ||
          sseEvent.type === 'state.changed' ||
          sseEvent.type === 'session.locked' ||
          sseEvent.type === 'session.released' ||
          sseEvent.type === 'proposal.created' ||
          sseEvent.type === 'proposal.resolved'
        ) {
          handleCollabSseEvent(sseEvent);
          return;
        }
        if (event.type === 'task.done' && event.ok) {
          void desktopBridge()
            ?.notifyBuildDone()
            .catch(() => undefined);
        }
        if (event.type === 'preview.ready') {
          refreshPreview();
        }
        const current = buildTaskRef.current;
        if (current !== null && current.id === null) {
          if (
            event.type === 'task.progress' ||
            event.type === 'task.done' ||
            event.type === 'preview.ready'
          ) {
            current.events.push(event);
          }
          return;
        }
        if (!isEventForBuildTask(event, current?.id ?? null)) {
          return;
        }
        if (event.type === 'task.done' || event.type === 'preview.ready') {
          buildTaskRef.current = null;
          buildStartingRef.current = false;
        }
        setBuild((previous) => reduceBuildEvent(previous, event));
      },
      {
        onStatusChange: (nextStatus) => {
          if (!aliveRef.current) {
            return;
          }
          const prevStatus = prevSseStatusRef.current;
          prevSseStatusRef.current = nextStatus;
          setSseStatus(nextStatus);
          if (
            (prevStatus === 'reconnecting' || prevStatus === 'disconnected') &&
            nextStatus === 'connected'
          ) {
            void fetchSnapshot();
            const activeBuildId = buildTaskRef.current?.id ?? null;
            if (activeBuildId !== null && typeof client.taskStatus === 'function') {
              void client
                .taskStatus(activeBuildId)
                .then((res) => {
                  if (!aliveRef.current || buildTaskRef.current?.id !== activeBuildId) {
                    return;
                  }
                  if (!res.ok) {
                    if (
                      res.errorKind === 'precondition' &&
                      (res.precondition?.reason === 'not-found' || res.reason === 'not-found')
                    ) {
                      buildTaskRef.current = null;
                      buildStartingRef.current = false;
                      setBuild(initialBuildView);
                    }
                    return;
                  }
                  const info = res.value;
                  if (info.status === 'done' && info.ok !== false) {
                    buildTaskRef.current = null;
                    buildStartingRef.current = false;
                    setBuild({ status: 'done', buildId: info.buildId ?? null });
                    refreshPreview();
                  } else if (info.status === 'failed' || info.ok === false) {
                    buildTaskRef.current = null;
                    buildStartingRef.current = false;
                    setBuild({ status: 'failed', errorKind: info.errorKind ?? 'internal' });
                  } else if (info.status === 'running' || info.status === 'queued') {
                    setBuild({
                      status: 'running',
                      phase: info.phase ?? 'write',
                      done: info.done ?? 0,
                      total: info.total ?? 1,
                    });
                  }
                })
                .catch(() => undefined);
            }
          }
        },
      },
    );

    return () => {
      effectAlive = false;
      unsubscribe();
    };
  }, [
    authBoot.runtimeMode,
    canAccessWorkspace,
    client,
    fetchSnapshot,
    handleCollabSseEvent,
    refreshPreview,
  ]);

  useEffect(() => {
    if (canAccessWorkspace && route.page === 'preview') {
      refreshPreview();
    }
  }, [canAccessWorkspace, route, refreshPreview]);

  useEffect(() => {
    if (!canAccessWorkspace || typeof document === 'undefined') {
      return undefined;
    }
    const targetId =
      readFocusBlockParam() ?? (route.page === 'pages' ? collabStatus.focusBlockId : null);
    if (targetId === null || targetId.length === 0) {
      return undefined;
    }
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(targetId)
        : targetId.replace(/"/g, '\\"');
    const selector = `[data-block-instance="${escaped}"]`;

    const findBlockElement = (): HTMLElement | null => {
      const direct = document.querySelector<HTMLElement>(selector);
      if (direct !== null) {
        return direct;
      }
      for (const frame of document.querySelectorAll('iframe')) {
        try {
          const inner = frame.contentDocument?.querySelector<HTMLElement>(selector) ?? null;
          if (inner !== null) {
            return inner;
          }
        } catch {
          // 跨域 frame 忽略
        }
      }
      return null;
    };

    const applyHighlight = (el: HTMLElement): (() => void) => {
      el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      const prevOutline = el.style.outline;
      const prevOutlineOffset = el.style.outlineOffset;
      el.setAttribute('data-psb-focus-highlight', 'true');
      el.style.outline = '2px solid var(--psb-accent, #5c9cff)';
      el.style.outlineOffset = '2px';

      let highlightRegistered = false;
      const cssAny =
        typeof CSS !== 'undefined'
          ? (CSS as unknown as { highlights?: Map<string, unknown> })
          : undefined;
      if (
        cssAny?.highlights !== undefined &&
        typeof Highlight === 'function' &&
        typeof Range === 'function'
      ) {
        try {
          const range = el.ownerDocument.createRange();
          range.selectNodeContents(el);
          const hl = new Highlight(range);
          cssAny.highlights.set('psb-focus-block', hl);
          highlightRegistered = true;
        } catch {
          // 回落内联 CSSOM outline 高亮
        }
      }

      const clearTimer = setTimeout(() => {
        el.removeAttribute('data-psb-focus-highlight');
        el.style.outline = prevOutline;
        el.style.outlineOffset = prevOutlineOffset;
        if (highlightRegistered) {
          cssAny?.highlights?.delete('psb-focus-block');
        }
      }, 2200);

      return () => {
        clearTimeout(clearTimer);
        el.removeAttribute('data-psb-focus-highlight');
        el.style.outline = prevOutline;
        el.style.outlineOffset = prevOutlineOffset;
        if (highlightRegistered) {
          cssAny?.highlights?.delete('psb-focus-block');
        }
      };
    };

    let disposed = false;
    let cleanupHighlight: (() => void) | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const attachedFrames = new Set<HTMLIFrameElement>();

    const stopSearching = (): void => {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      for (const frame of attachedFrames) {
        frame.removeEventListener('load', onFrameLoad);
      }
      attachedFrames.clear();
    };

    const tryFocus = (): boolean => {
      if (disposed) {
        return true;
      }
      const found = findBlockElement();
      if (found === null) {
        return false;
      }
      stopSearching();
      cleanupHighlight = applyHighlight(found);
      return true;
    };

    function onFrameLoad(): void {
      void tryFocus();
    }

    const bindFrameListeners = (): void => {
      for (const frame of document.querySelectorAll('iframe')) {
        if (!attachedFrames.has(frame)) {
          attachedFrames.add(frame);
          frame.addEventListener('load', onFrameLoad);
        }
      }
    };

    if (!tryFocus()) {
      bindFrameListeners();
      const deadline = Date.now() + 15_000;
      pollTimer = setInterval(() => {
        bindFrameListeners();
        if (tryFocus() || Date.now() >= deadline) {
          stopSearching();
        }
      }, 150);
    }

    return () => {
      disposed = true;
      stopSearching();
      cleanupHighlight?.();
    };
  }, [canAccessWorkspace, route, snapshot, collabStatus.focusBlockId]);

  // 切换主路由时将文档型页面的滚动画布复位到顶部，避免跨页残留滚距。
  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const pageEl = document.querySelector<HTMLElement>('.psb-page');
    if (pageEl !== null && pageEl.scrollTop > 0) {
      pageEl.scrollTop = 0;
    }
  }, [route.page]);

  // 最近编辑页的标题从快照投影派生（快照刷新自动跟新）。
  const lastPageView = useMemo(() => {
    if (lastPageId === null) {
      return null;
    }
    const title =
      snapshot.status === 'ready'
        ? ((snapshot.data.pages ?? []).find((page) => page.id === lastPageId)?.title ?? '')
        : '';
    return { id: lastPageId, title };
  }, [lastPageId, snapshot]);

  const buildPreview = useCallback(() => {
    if (!canStartBuild(build) || buildStartingRef.current) {
      return;
    }
    buildStartingRef.current = true;
    const started: NonNullable<typeof buildTaskRef.current> = { id: null, events: [] };
    buildTaskRef.current = started;
    const queued: BuildViewState = { status: 'running', phase: 'queued', done: 0, total: 1 };
    setBuild(queued);
    void client
      .buildPreview()
      .then((result) => {
        if (!aliveRef.current || buildTaskRef.current !== started) {
          buildStartingRef.current = false;
          return;
        }
        if (!result.ok) {
          buildTaskRef.current = null;
          buildStartingRef.current = false;
          setBuild({ status: 'failed', errorKind: result.errorKind });
          return;
        }
        const id = result.value.taskId;
        started.id = id;
        const buffered = started.events.splice(0);
        const resolved = buffered.reduce<BuildViewState>(
          (state, event) =>
            isEventForBuildTask(event, id) ? reduceBuildEvent(state, event) : state,
          queued,
        );
        if (
          buildTaskRef.current === started &&
          (resolved.status === 'done' ||
            resolved.status === 'failed' ||
            buffered.some((event) => event.type === 'task.done' && event.taskId === id))
        ) {
          buildTaskRef.current = null;
          buildStartingRef.current = false;
        }
        setBuild(resolved);
        refreshPreview();
      })
      .catch(() => {
        if (!aliveRef.current || buildTaskRef.current !== started) {
          buildStartingRef.current = false;
          return;
        }
        buildTaskRef.current = null;
        buildStartingRef.current = false;
        setBuild({ status: 'failed', errorKind: 'env' });
      });
  }, [build, client, refreshPreview]);

  const runCheck = useCallback(() => {
    const seq = ++checkSeqRef.current;
    setChecking(true);
    void client
      .runCheck('save')
      .then((result) => {
        if (!aliveRef.current || seq !== checkSeqRef.current) {
          return;
        }
        setChecking(false);
        if (result.ok) {
          setCheckError(null);
          setHasChecked(true);
          const diagnostics: readonly AppDiagnostic[] = result.value.report.diagnostics ?? [];
          setDiagnosticsRaw(diagnostics);
        } else {
          setCheckError(result.errorKind);
        }
      })
      .catch(() => {
        if (!aliveRef.current || seq !== checkSeqRef.current) {
          return;
        }
        setChecking(false);
        setCheckError('env');
      });
  }, [client]);

  const saveProject = useCallback(
    (patch: Readonly<Record<string, unknown>>): Promise<SaveOutcome> =>
      client.save({ kind: 'project', id: 'project.json', patch }).then((result) => {
        if (!result.ok) {
          return { ok: false, errorKind: result.errorKind };
        }
        void fetchSnapshot();
        return { ok: true, value: result.value };
      }),
    [client, fetchSnapshot],
  );

  const openWork = useCallback((workId: string): void => {
    navigateHash(workEditorHash(workId));
  }, []);
  const openWorksList = useCallback((): void => {
    navigateHash(routeToHash('media'));
  }, []);
  const handleMediaTabChange = useCallback((tab: MediaTab): void => {
    navigateHash(mediaRouteHash(tab));
  }, []);
  const handleWorkSaved = useCallback((): void => {
    void fetchSnapshot();
  }, [fetchSnapshot]);
  const handleOpenProposals = useCallback((): void => {
    setProposalsDrawerOpen(true);
  }, []);
  const deferredSidebarCollapsed = useDeferredValue(sidebarCollapsed);
  const mainAreaSidebarCollapsed = route.page === 'settings' ? deferredSidebarCollapsed : false;
  const toggleTheme = useCallback((): void => {
    setTheme((previous) => (previous === 'dark' ? 'light' : 'dark'));
  }, []);
  const toggleSidebar = useCallback((): void => {
    if (isNarrowViewport) {
      setMobileNavOpen((previous) => !previous);
      return;
    }
    setSidebarCollapsed((previous) => {
      const next = !previous;
      writeStoredSidebarCollapsed(next);
      return next;
    });
  }, [isNarrowViewport]);

  useEffect(() => {
    void desktopBridge()
      ?.setWindowTheme?.(theme)
      .catch(() => undefined);
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const query = window.matchMedia('(max-width: 1365.98px)');
    const onChange = (event: MediaQueryListEvent): void => {
      setDrawerByRoute(event.matches ? DEFAULT_DRAWER_CLOSED : DEFAULT_DRAWER_OPEN);
    };
    query.addEventListener('change', onChange);
    return () => {
      query.removeEventListener('change', onChange);
    };
  }, []);

  const [worksFocusId, setWorksFocusId] = useState<string | null | undefined>(undefined);
  const handleWorksFocused = useCallback((): void => {
    setWorksFocusId(undefined);
  }, []);
  const handleDissolved = useCallback(
    (workId: string): void => {
      const ids =
        snapshot.status === 'ready' ? (snapshot.data.works ?? []).map((work) => work.id) : [];
      setWorksFocusId(neighborIdAfterDelete(ids, workId) ?? '');
      void fetchSnapshot();
      openWorksList();
    },
    [fetchSnapshot, openWorksList, snapshot],
  );

  const toggleDrawer = useCallback((): void => {
    setDrawerByRoute((previous) => ({ ...previous, [route.page]: !previous[route.page] }));
  }, [route.page]);
  const closeDrawer = useCallback((): void => {
    setDrawerByRoute((previous) => ({ ...previous, [route.page]: false }));
  }, [route.page]);

  const loadRecentProjects = useCallback((): void => {
    setSiteMenuDesktopOnly(false);
    const bridge = desktopBridge();
    if (bridge?.getRecentProjects === undefined) {
      setRecentProjects([]);
      return;
    }
    void bridge
      .getRecentProjects()
      .then((entries) => {
        if (aliveRef.current) {
          setRecentProjects(entries);
        }
      })
      .catch(() => {
        if (aliveRef.current) {
          setRecentProjects([]);
        }
      });
  }, []);

  const handleSwitchProject = useCallback((targetRoot: string): void => {
    const bridge = desktopBridge();
    if (bridge === undefined) {
      setSiteMenuDesktopOnly(true);
      return;
    }
    const call =
      bridge.switchProject !== undefined
        ? bridge.switchProject(targetRoot)
        : bridge.openProject(targetRoot);
    void call
      .then((result) => {
        if (aliveRef.current && !result.ok) {
          setSiteMenuDesktopOnly(true);
        }
      })
      .catch(() => {
        if (aliveRef.current) {
          setSiteMenuDesktopOnly(true);
        }
      });
  }, []);

  const handleOpenOtherSite = useCallback((): void => {
    const bridge = desktopBridge();
    if (bridge === undefined) {
      setSiteMenuDesktopOnly(true);
      return;
    }
    void bridge.openProject().catch(() => undefined);
  }, []);

  const handleNewSite = useCallback((): void => {
    const bridge = desktopBridge();
    if (bridge?.newSiteFromApp === undefined) {
      setSiteMenuDesktopOnly(true);
      return;
    }
    void bridge.newSiteFromApp().catch(() => undefined);
  }, []);

  const handleRevealSiteDir = useCallback((): void => {
    const bridge = desktopBridge();
    if (bridge === undefined) {
      setSiteMenuDesktopOnly(true);
      return;
    }
    void bridge.revealInFolder('.').catch(() => undefined);
  }, []);

  const handleAuthenticated = useCallback(
    (outcome?: Readonly<{ projectInitialized?: boolean }>): void => {
      setTheme(readStoredTheme());
      setSnapshot({ status: 'loading' });
      setTimeline({ status: 'loading' });
      if (outcome?.projectInitialized === undefined && authBoot.authMode === 'server-session') {
        setAuthBoot(({ lockRetryAfterSec: _cleared, errorKind: _err, ...previous }) => ({
          ...previous,
          status: 'checking',
          initialized: true,
          authenticated: true,
          sessionExpired: false,
        }));
        setAuthBootRetrySeq((seq) => seq + 1);
        return;
      }
      setAuthBoot(({ lockRetryAfterSec: _cleared, errorKind: _err, ...previous }) => {
        const nextProjectInitialized =
          outcome?.projectInitialized === undefined
            ? previous.projectInitialized
            : outcome.projectInitialized;
        const { projectCorrupt, ...rest } = previous;
        return {
          ...rest,
          status: 'ready',
          initialized: true,
          authenticated: true,
          projectInitialized: nextProjectInitialized,
          ...(!nextProjectInitialized && projectCorrupt === true ? { projectCorrupt: true } : {}),
          sessionExpired: false,
        };
      });
    },
    [authBoot.authMode],
  );

  const handleProjectReady = useCallback((): void => {
    setTheme(readStoredTheme());
    imageStore.clear();
    invalidateEditorCatalog(client);
    setSnapshot({ status: 'loading' });
    setTimeline({ status: 'loading' });
    setDiagnosticsRaw([]);
    setHasChecked(false);
    setCheckError(null);
    setAuthBoot(({ projectCorrupt: _clearedCorrupt, ...previous }) => ({
      ...previous,
      status: 'ready',
      initialized: true,
      authenticated: true,
      projectInitialized: true,
      sessionExpired: false,
    }));
  }, [client, imageStore]);

  const handleProjectRestored = useCallback((): void => {
    imageStore.clear();
    invalidateEditorCatalog(client);
    markPreviewStale();
    checkSeqRef.current += 1;
    previewSeqRef.current += 1;
    buildTaskRef.current = null;
    buildStartingRef.current = false;
    setBuild(initialBuildView);
    setDiagnosticsRaw([]);
    setHasChecked(false);
    setCheckError(null);
    setChecking(false);
    setPreview({ state: 'unknown' });
    setRestoreRevision((prev) => prev + 1);
    void fetchSnapshot();
  }, [client, fetchSnapshot, imageStore]);

  const handleLogout = useCallback(async (): Promise<void> => {
    await rawClient.authLogout().catch(() => undefined);
    resetWorkspaceSessionState();
    setAuthBoot((previous) => ({
      ...previous,
      status: 'ready',
      initialized: true,
      authenticated: false,
      sessionExpired: false,
    }));
  }, [rawClient, resetWorkspaceSessionState]);

  const runtimeContextValue = useMemo<RuntimeContextValue>(
    () => ({
      runtimeMode: authBoot.runtimeMode,
      authMode: authBoot.authMode,
      authenticated:
        authBoot.status === 'ready'
          ? authBoot.authenticated
          : authBoot.authMode !== 'server-session',
      initialized: authBoot.initialized,
      onLogout: handleLogout,
    }),
    [authBoot, handleLogout],
  );

  const diagnosisItems = useMemo(
    () => [
      ...toProblemViews(snapshot.status === 'ready' ? (snapshot.data.problems ?? []) : []),
      ...toDiagnosisViews(diagnosticsRaw),
    ],
    // `uiLang` 变化后必须按当前语言重新格式化已有诊断与文件读取异常。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [diagnosticsRaw, snapshot, uiLang],
  );

  const siteMenuNote = siteMenuDesktopOnly ? messages.topbar.desktopOnlyHint : null;

  const siteTitle =
    snapshot.status === 'ready' && snapshot.data.project.site.name.trim().length > 0
      ? snapshot.data.project.site.name
      : messages.topbar.siteFallback;

  const secondaryContext = useMemo(() => {
    if (route.page === 'media' && route.workId !== null) {
      const workTitle =
        snapshot.status === 'ready'
          ? (snapshot.data.works ?? []).find((item) => item.id === route.workId)?.title
          : undefined;
      return {
        backLabel: messages.topbar.backToWorks,
        backHash: routeToHash('media'),
        title:
          workTitle !== undefined && workTitle.trim().length > 0
            ? workTitle
            : messages.topbar.untitledWork,
      };
    }
    return null;
    // `uiLang` 变化时需同步刷新未命名作品/返回文案。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, snapshot, uiLang]);

  const isServerMode = authBoot.runtimeMode === 'server';
  const isDesktop = !isServerMode && desktopBridge() !== undefined;
  const isEditorRoute = route.page === 'pages';
  const collabCopy = pickText(COLLAB_TEXT, uiLang);
  const effectiveSidebarCollapsed = isNarrowViewport ? mobileNavOpen : sidebarCollapsed;
  const sidebarToggleLabel = isNarrowViewport
    ? mobileNavOpen
      ? collabCopy.closeNavMenu
      : collabCopy.openNavMenu
    : sidebarCollapsed
      ? messages.topbar.expandSidebar
      : messages.topbar.collapseSidebar;
  const handleSelectEditMode = useCallback((): void => {
    if (route.page === 'pages' && route.pageView === 'board') {
      navigateHash(lastPageId !== null ? pageEditorHash(lastPageId) : routeToHash('pages'));
      return;
    }
    setEditorPreviewSession((previous) =>
      previous.previewMode ? { ...previous, previewMode: false } : previous,
    );
  }, [lastPageId, route]);
  const handleSelectBoardMode = useCallback((): void => {
    if (route.page !== 'pages' || route.pageView !== 'board') {
      navigateHash(pagesBoardHash());
    }
  }, [route]);
  const showAuthError = authBoot.status === 'error';
  const showAuthGate =
    authBoot.status === 'ready' &&
    authBoot.authMode === 'server-session' &&
    !authBoot.authenticated;
  const showOnboardingGate =
    authBoot.status === 'ready' &&
    authBoot.authMode === 'server-session' &&
    authBoot.authenticated &&
    !authBoot.projectInitialized;
  const collabPillTone =
    collabStatus.state === 'crashed'
      ? 'danger'
      : collabStatus.state === 'locked'
        ? 'warning'
        : 'neutral';
  const collabPillLabel =
    collabStatus.state === 'crashed'
      ? collabCopy.pillCrashed
      : collabStatus.state === 'locked'
        ? collabCopy.pillLocked
        : collabCopy.pillIdle;
  const topbarCollabSlot: ReactElement | null =
    collabStatus.state === 'idle' ? null : (
      <span
        className="psb-topbar-check-pill"
        data-psb="collab-pill"
        data-state={collabStatus.state}
        data-tone={collabPillTone}
      >
        <span aria-hidden="true" className="psb-topbar-check-dot" />
        <span>{collabPillLabel}</span>
      </span>
    );
  const proposalsLabel = pickText(PROPOSALS_NAV_TEXT, uiLang);
  const proposalsNavSlot: ReactElement = (
    <li className="psb-nav-group" data-psb="proposals-nav-slot">
      <ul className="psb-nav-group-list">
        <li>
          <button
            aria-expanded={proposalsDrawerOpen}
            className="psb-nav-item psb-proposals-nav-btn"
            data-psb="nav-proposals"
            onClick={() => {
              setProposalsDrawerOpen(true);
            }}
            title={proposalsLabel}
            type="button"
          >
            <InboxIcon className="psb-nav-icon" size={16} />
            <span className="psb-nav-label">{proposalsLabel}</span>
            {proposalCount > 0 ? (
              <span className="psb-proposals-nav-badge" data-psb="nav-proposals-badge">
                {proposalCount}
              </span>
            ) : null}
          </button>
        </li>
      </ul>
    </li>
  );
  const proposalsDrawerMount: ReactElement | null = proposalsDrawerOpen ? (
    <ProposalsDrawer
      client={proposalsClient}
      onClose={() => {
        setProposalsDrawerOpen(false);
      }}
      onResolved={(event) => {
        refreshProposalCount();
        if (event.status === 'applied' || event.status === 'partially-applied') {
          void fetchSnapshot();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('psb:state-changed'));
          }
        }
      }}
      open={proposalsDrawerOpen}
      variant="drawer"
    />
  ) : null;

  return (
    <RuntimeProvider value={runtimeContextValue}>
      <ImageStoreContext.Provider value={imageStore}>
        <StudioClientContext.Provider value={client}>
          <ThemeProvider theme={theme}>
            <TooltipProvider>
              {showAuthError ? (
                <div
                  className="psb-auth-error psb-state-error-shell"
                  data-psb="auth-boot-error"
                  role="alert"
                >
                  <div className="psb-state-error-card">
                    <span aria-hidden="true" className="psb-state-error-icon">
                      <AlertCircleIcon size={20} />
                    </span>
                    <h2 className="psb-state-error-title">{messages.app.loadFailed}</h2>
                    <p className="psb-state-error-desc">
                      {resolveErrorReason(authBoot.errorKind ?? 'env', uiLang)}
                    </p>
                    <button
                      className="btn btn-primary btn-with-icon"
                      data-psb="auth-boot-retry"
                      onClick={() => {
                        setAuthBoot((prev) => ({ ...prev, status: 'checking' }));
                        setAuthBootRetrySeq((seq) => seq + 1);
                      }}
                      type="button"
                    >
                      <RefreshIcon size={16} />
                      <span>{collabCopy.retryNowBtn}</span>
                    </button>
                  </div>
                </div>
              ) : showAuthGate ? (
                <AuthGate
                  client={rawClient}
                  initialized={authBoot.initialized}
                  {...(authBoot.lockRetryAfterSec === undefined
                    ? {}
                    : { initialLockRetryAfterSec: authBoot.lockRetryAfterSec })}
                  onAuthenticated={handleAuthenticated}
                  onThemeChange={setTheme}
                  projectInitialized={authBoot.projectInitialized}
                  sessionExpired={authBoot.sessionExpired}
                  setupCodeRequired={authBoot.setupCodeRequired}
                />
              ) : showOnboardingGate ? (
                <ServerOnboardingGate
                  client={client}
                  onLogout={handleLogout}
                  onProjectReady={handleProjectReady}
                  onThemeChange={setTheme}
                  {...(authBoot.projectCorrupt === true ? { projectCorrupt: true } : {})}
                />
              ) : (
                <AppShell
                  {...(desktopBridge()?.platform === undefined
                    ? {}
                    : { desktopPlatform: desktopBridge()!.platform })}
                  desktopShell={isDesktop}
                  editorMode={isEditorRoute}
                  flush
                  overlayDrawer
                  sidebarCollapsed={effectiveSidebarCollapsed}
                  skipLabel={messages.app.skipToMain}
                  topbar={
                    <>
                      <div className="psb-topbar-left">
                        <span aria-hidden="true" className="psb-topbar-logo" data-psb="topbar-logo">
                          <BrandMark size={22} />
                        </span>
                        {isEditorRoute ? null : (
                          <>
                            <Tooltip content={sidebarToggleLabel}>
                              <button
                                aria-label={sidebarToggleLabel}
                                aria-pressed={effectiveSidebarCollapsed}
                                className="psb-topbar-icon-btn icon-btn"
                                data-psb="sidebar-toggle"
                                onClick={toggleSidebar}
                                type="button"
                              >
                                <PanelLeftIcon size={16} />
                              </button>
                            </Tooltip>
                            {isServerMode ? (
                              <span
                                className="psb-topbar-site-label"
                                data-psb="topbar-site-label"
                                title={siteTitle}
                              >
                                <span className="psb-topbar-site-name">{siteTitle}</span>
                              </span>
                            ) : (
                              <Menu.Root
                                onOpenChange={(open) => {
                                  setSiteMenuOpen(open);
                                  if (open) {
                                    loadRecentProjects();
                                  }
                                }}
                                open={siteMenuOpen}
                              >
                                <Menu.Trigger
                                  aria-label={messages.topbar.siteMenuLabel}
                                  className="psb-topbar-site-trigger"
                                  data-psb="topbar-site-trigger"
                                  title={siteTitle}
                                >
                                  <span className="psb-topbar-site-name">{siteTitle}</span>
                                  <ChevronDownIcon size={14} />
                                </Menu.Trigger>
                                <Menu.Portal className="psb-dialog-portal">
                                  <Menu.Positioner
                                    align="start"
                                    className="psb-row-menu-positioner"
                                    sideOffset={6}
                                  >
                                    <Menu.Popup
                                      className="psb-row-menu-list psb-topbar-menu-popup"
                                      data-psb="topbar-site-menu"
                                    >
                                      <div className="psb-topbar-menu-heading">
                                        {messages.topbar.recentHeading}
                                      </div>
                                      {recentProjects.length === 0 ? (
                                        <div className="psb-topbar-menu-heading">
                                          {messages.topbar.recentEmpty}
                                        </div>
                                      ) : (
                                        recentProjects.map((item) => (
                                          <Menu.Item
                                            className="psb-row-menu-item psb-topbar-menu-recent"
                                            data-psb="topbar-recent-item"
                                            key={item.root}
                                            onClick={() => {
                                              handleSwitchProject(item.root);
                                            }}
                                          >
                                            <span className="psb-topbar-menu-recent-name">
                                              {item.name}
                                            </span>
                                            <span className="psb-topbar-menu-recent-path">
                                              {item.root}
                                            </span>
                                          </Menu.Item>
                                        ))
                                      )}
                                      <div className="psb-topbar-menu-sep" role="separator" />
                                      <Menu.Item
                                        className="psb-row-menu-item"
                                        data-psb="topbar-open-site"
                                        disabled={!isDesktop}
                                        onClick={handleOpenOtherSite}
                                      >
                                        {messages.topbar.openOtherSite}
                                      </Menu.Item>
                                      <Menu.Item
                                        className="psb-row-menu-item"
                                        data-psb="topbar-new-site"
                                        disabled={!isDesktop}
                                        onClick={handleNewSite}
                                      >
                                        {messages.topbar.newSite}
                                      </Menu.Item>
                                      <Menu.Item
                                        className="psb-row-menu-item"
                                        data-psb="topbar-reveal-site"
                                        disabled={!isDesktop}
                                        onClick={handleRevealSiteDir}
                                      >
                                        {messages.topbar.revealSiteDir}
                                      </Menu.Item>
                                      {siteMenuNote === null ? null : (
                                        <div className="psb-topbar-menu-heading" role="status">
                                          {siteMenuNote}
                                        </div>
                                      )}
                                    </Menu.Popup>
                                  </Menu.Positioner>
                                </Menu.Portal>
                              </Menu.Root>
                            )}
                          </>
                        )}

                        {secondaryContext === null ? null : (
                          <div className="psb-topbar-context" data-psb="topbar-context">
                            <button
                              className="psb-topbar-back"
                              data-href={secondaryContext.backHash}
                              data-psb="topbar-back"
                              onClick={() => {
                                navigateHash(secondaryContext.backHash);
                              }}
                              type="button"
                            >
                              <ArrowLeftIcon size={16} />
                              <span>{secondaryContext.backLabel}</span>
                            </button>
                            <span aria-hidden="true" className="psb-topbar-context-sep">
                              /
                            </span>
                            <span className="psb-topbar-context-title">
                              {secondaryContext.title}
                            </span>
                          </div>
                        )}
                        <div className="psb-topbar-slot" id="psb-topbar-left-slot" />
                      </div>

                      <div className="psb-topbar-center">
                        {isEditorRoute ? (
                          <EditorModeTabs
                            activeMode={route.pageView === 'board' ? 'board' : 'edit'}
                            onSelectBoard={handleSelectBoardMode}
                            onSelectEdit={handleSelectEditMode}
                          />
                        ) : null}
                        <div className="psb-topbar-slot" id="psb-topbar-center-slot" />
                      </div>

                      <div className="psb-topbar-right">
                        <div className="psb-topbar-slot" id="psb-topbar-right-save-slot" />
                        {topbarCollabSlot}
                        <Tooltip content={`${pickText(CMDK_TRIGGER_TEXT, uiLang)} ${cmdkShortcut}`}>
                          <button
                            aria-label={pickText(CMDK_TRIGGER_TEXT, uiLang)}
                            className="psb-topbar-cmdk-btn"
                            data-psb="topbar-cmdk-trigger"
                            disabled={!canOpenCommandPalette}
                            onClick={() => {
                              if (canOpenCommandPalette) {
                                setCommandPaletteOpen(true);
                              }
                            }}
                            type="button"
                          >
                            <SearchIcon size={16} />
                            <span className="num">{cmdkShortcut}</span>
                          </button>
                        </Tooltip>
                        <LanguageSwitcher variant="menu" />
                        <Tooltip
                          content={
                            theme === 'dark'
                              ? messages.topbar.themeToLight
                              : messages.topbar.themeToDark
                          }
                        >
                          <button
                            aria-label={
                              theme === 'dark'
                                ? messages.topbar.themeToLight
                                : messages.topbar.themeToDark
                            }
                            className="psb-topbar-icon-btn icon-btn"
                            data-psb="theme-toggle"
                            data-theme-mode={theme}
                            onClick={toggleTheme}
                            type="button"
                          >
                            {theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
                          </button>
                        </Tooltip>
                        <DiagnosticsTrigger
                          checkError={checkError !== null}
                          checking={checking}
                          hasChecked={hasChecked}
                          items={diagnosisItems}
                          onToggle={toggleDrawer}
                          open={drawerOpen}
                          variant="topbar"
                        />
                        <Tooltip content={messages.topbar.previewShortcut}>
                          <button
                            aria-label={messages.topbar.previewShortcut}
                            className="psb-topbar-icon-btn icon-btn"
                            data-psb="topbar-preview"
                            onClick={() => {
                              navigateHash(routeToHash('preview'));
                            }}
                            type="button"
                          >
                            <EyeIcon size={16} />
                            <span className="psb-sr-only">{messages.topbar.previewShortcut}</span>
                          </button>
                        </Tooltip>
                        {isServerMode && authBoot.authenticated ? (
                          <Tooltip content={messages.topbar.logout}>
                            <button
                              aria-label={messages.topbar.logout}
                              className="psb-topbar-icon-btn icon-btn"
                              data-psb="topbar-logout"
                              onClick={() => {
                                void handleLogout();
                              }}
                              type="button"
                            >
                              <LogOutIcon size={16} />
                              <span className="psb-sr-only">{messages.topbar.logout}</span>
                            </button>
                          </Tooltip>
                        ) : null}
                      </div>
                    </>
                  }
                  nav={
                    <NavList
                      onItemNavigate={() => {
                        if (isNarrowViewport) {
                          setMobileNavOpen(false);
                        }
                      }}
                      route={route.page}
                      sidebarCollapsed={!isNarrowViewport && sidebarCollapsed}
                      proposalCount={proposalCount}
                      proposalsNavSlot={proposalsNavSlot}
                    />
                  }
                  main={
                    <MainArea
                      route={route}
                      client={client}
                      snapshot={snapshot}
                      isOnline={isOnline}
                      onRetrySnapshot={handleRetrySnapshot}
                      collabStatus={collabStatus}
                      collabRecovering={collabRecovering}
                      collabRecoverError={collabRecoverError}
                      sseStatus={sseStatus}
                      onRecoverCollab={handleRecoverCollab}
                      editorPreviewSession={editorPreviewSession}
                      onEditorPreviewSessionChange={setEditorPreviewSession}
                      lastPageView={lastPageView}
                      timeline={timeline}
                      saveProject={saveProject}
                      onImported={fetchSnapshot}
                      onWorkSaved={handleWorkSaved}
                      onOpenWork={openWork}
                      onMediaTabChange={handleMediaTabChange}
                      onDissolved={handleDissolved}
                      worksFocusId={worksFocusId}
                      onWorksFocused={handleWorksFocused}
                      previewLocale={previewLocale}
                      preview={preview}
                      build={build}
                      onBuild={buildPreview}
                      onRefresh={refreshPreview}
                      onRestored={handleProjectRestored}
                      restoreRevision={restoreRevision}
                      theme={theme}
                      onThemeChange={setTheme}
                      sidebarCollapsed={mainAreaSidebarCollapsed}
                      onToggleSidebar={toggleSidebar}
                      onOpenProposals={handleOpenProposals}
                    />
                  }
                  drawerOpen={drawerOpen}
                  drawerTitle={messages.drawer.title}
                  drawerCloseLabel={messages.drawer.close}
                  drawerId={DIAGNOSTICS_DRAWER_ID}
                  onDrawerClose={closeDrawer}
                  aside={
                    <>
                      {checkError === null ? null : (
                        <p className="psb-drawer-error" role="alert">
                          {messages.app.loadFailed}
                          {messages.app.colon}
                          {resolveErrorReason(checkError, uiLang)}
                        </p>
                      )}
                      <DiagnosticsPanel
                        items={diagnosisItems}
                        checking={checking}
                        hasChecked={hasChecked}
                        onRunCheck={runCheck}
                      />
                    </>
                  }
                />
              )}
              {isNarrowViewport && mobileNavOpen && !isEditorRoute && canAccessWorkspace ? (
                <div
                  aria-hidden="true"
                  className="psb-mobile-nav-backdrop"
                  data-psb="mobile-nav-backdrop"
                  onClick={() => {
                    setMobileNavOpen(false);
                  }}
                />
              ) : null}
              {proposalsDrawerMount}
              <ConfirmDialog
                cancelLabel={collabCopy.remoteUnlockCancel}
                confirmLabel={collabCopy.remoteUnlockConfirm}
                message={collabCopy.remoteUnlockBody}
                onCancel={() => {
                  if (!collabRecovering) {
                    setUnlockConfirmOpen(false);
                  }
                }}
                onConfirm={executeRecoverCollab}
                open={unlockConfirmOpen}
                pending={collabRecovering}
                title={collabCopy.remoteUnlockTitle}
                tone="danger"
              />
              {canAccessWorkspace && snapshot.status === 'ready' ? (
                <CommandPalette
                  collections={snapshot.data.collections ?? []}
                  onClose={() => setCommandPaletteOpen(false)}
                  onNavigate={(hash) => {
                    if (typeof window !== 'undefined' && window.location.hash === hash) {
                      setProposalsDrawerOpen(false);
                      return;
                    }
                    navigateHash(hash);
                  }}
                  onOpenProposals={() => setProposalsDrawerOpen(true)}
                  open={commandPaletteOpen}
                  pages={snapshot.data.pages ?? []}
                  works={snapshot.data.works ?? []}
                />
              ) : null}
            </TooltipProvider>
          </ThemeProvider>
        </StudioClientContext.Provider>
      </ImageStoreContext.Provider>
    </RuntimeProvider>
  );
}

function EditorModeTabs(props: {
  readonly activeMode: 'edit' | 'board';
  readonly onSelectEdit: () => void;
  readonly onSelectBoard: () => void;
}): ReactElement {
  const uiLang = useUiLanguage();
  const ui = EDITOR_COPY[uiLang];
  const modeTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: props.activeMode,
    radius: 8,
    layoutKey: uiLang,
  });

  return (
    <div
      {...modeTabsFluid.railProps}
      aria-label={messages.pages.builder.modeLabel}
      className="ed-mode-tabs psb-persistent-mode-tabs"
      data-psb="board-mode-tabs"
      id="ed-mode-tabs"
      role="tablist"
    >
      {modeTabsFluid.indicator}
      <button
        aria-selected={props.activeMode === 'edit'}
        className="ed-mode-btn"
        data-psb="editor-mode-edit"
        onClick={props.onSelectEdit}
        role="tab"
        type="button"
      >
        <EditViewIcon size={14} />
        <span>{ui.modeEdit}</span>
      </button>
      <button
        aria-selected={props.activeMode === 'board'}
        className="ed-mode-btn"
        data-psb="editor-mode-board"
        onClick={props.onSelectBoard}
        role="tab"
        type="button"
      >
        <FlowBoardIcon size={14} />
        <span>{ui.modeBoard}</span>
      </button>
    </div>
  );
}

function NavList(props: {
  route: RouteId;
  sidebarCollapsed: boolean;
  proposalCount?: number;
  proposalsNavSlot?: ReactElement | null;
  onItemNavigate?: () => void;
}): ReactElement {
  const uiLang = useUiLanguage();
  const aiNavLabel = getAiHubCopy(uiLang).navLabel;
  const protoNavLabel = getPrototypeLabCopy(uiLang).navLabel;
  const showProposalSlot = (props.proposalCount ?? 0) > 0 || props.proposalsNavSlot != null;
  const navFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: props.route,
    orientation: 'vertical',
    radius: 8,
    maxStretchPx: 18,
    activeSelector: '.psb-nav-item[aria-current="page"]',
    layoutKey: `${props.sidebarCollapsed ? '1' : '0'}:${uiLang}:${showProposalSlot ? '1' : '0'}`,
  });
  return (
    <div className="psb-nav-rail" {...navFluid.railProps}>
      {navFluid.indicator}
      <ul aria-label={messages.app.navLabel} className="psb-nav">
        {NAV_GROUPS.map((group) => (
          <li
            className={
              group.footer === true ? 'psb-nav-group psb-nav-group--footer' : 'psb-nav-group'
            }
            key={group.id}
          >
            <span className="psb-nav-caption psb-sr-only">{messages.navGroups[group.id]}</span>
            <ul className="psb-nav-group-list">
              {group.items.map((item) => {
                const label =
                  item.id === 'ai'
                    ? aiNavLabel
                    : item.id === 'prototypes'
                      ? protoNavLabel
                      : messages.nav[item.id];
                return (
                  <li key={item.id}>
                    <Tooltip content={label} disabled={!props.sidebarCollapsed} side="right">
                      <a
                        aria-current={props.route === item.id ? 'page' : undefined}
                        className={
                          item.emphasis === 'publish'
                            ? 'psb-nav-item psb-nav-item--publish'
                            : 'psb-nav-item'
                        }
                        href={routeToHash(item.id)}
                        onClick={props.onItemNavigate}
                      >
                        <NavIcon active={props.route === item.id} name={item.icon} />
                        <span className="psb-nav-label">{label}</span>
                      </a>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
        {showProposalSlot ? (props.proposalsNavSlot ?? null) : null}
      </ul>
    </div>
  );
}

const MainArea = memo(function MainArea(props: {
  route: AppRoute;
  client: StudioClient;
  snapshot: SnapshotState;
  isOnline: boolean;
  onRetrySnapshot: () => void;
  collabStatus: CollabStatusView;
  collabRecovering: boolean;
  collabRecoverError: string | null;
  sseStatus: 'connected' | 'reconnecting' | 'disconnected';
  onRecoverCollab: () => void;
  editorPreviewSession: EditorPreviewSessionState;
  onEditorPreviewSessionChange: (next: EditorPreviewSessionState) => void;
  lastPageView: Readonly<{ id: string; title: string }> | null;
  timeline: TimelineBlock;
  saveProject: (patch: Readonly<Record<string, unknown>>) => Promise<SaveOutcome>;
  onImported: () => void | Promise<void>;
  onWorkSaved: () => void;
  onOpenWork: (workId: string) => void;
  onMediaTabChange: (tab: MediaTab) => void;
  onDissolved: (workId: string) => void;
  worksFocusId: string | null | undefined;
  onWorksFocused: () => void;
  previewLocale: string;
  preview: PreviewProbe;
  build: BuildViewState;
  onBuild: () => void;
  onRefresh: () => void;
  onRestored: () => void;
  restoreRevision: number;
  theme: ThemeName;
  onThemeChange: (next: ThemeName) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenProposals: () => void;
}): ReactElement {
  const uiLang = useUiLanguage();
  const [creatingStarterPage, setCreatingStarterPage] = useState(false);
  const [starterPageError, setStarterPageError] = useState<string | null>(null);
  const creatingStarterPageRef = useRef(false);
  const mainAliveRef = useRef(true);
  useEffect(() => {
    mainAliveRef.current = true;
    return () => {
      mainAliveRef.current = false;
    };
  }, []);
  if (props.snapshot.status === 'loading') {
    return (
      <div className="psb-editor-page psb-editor-page--loading">
        <div className="psb-editor-loading" role="status" aria-live="polite">
          <progress className="psb-editor-loading-spinner" aria-label={messages.app.loading} />
          <p className="psb-editor-loading-text">{messages.app.loading}</p>
        </div>
      </div>
    );
  }
  const collabCopy = pickText(COLLAB_TEXT, uiLang);
  if (props.snapshot.status === 'error') {
    return (
      <div className="psb-state-error-shell" data-psb="snapshot-load-error" role="alert">
        <div className="psb-state-error-card">
          <span aria-hidden="true" className="psb-state-error-icon">
            <AlertCircleIcon size={20} />
          </span>
          <h2 className="psb-state-error-title">{messages.app.loadFailed}</h2>
          <p className="psb-state-error-desc">
            {resolveErrorReason(props.snapshot.errorKind, uiLang)}
          </p>
          <button
            className="btn btn-primary btn-with-icon"
            data-psb="snapshot-retry-btn"
            onClick={props.onRetrySnapshot}
            type="button"
          >
            <RefreshIcon size={16} />
            <span>{collabCopy.retryNowBtn}</span>
          </button>
        </div>
      </div>
    );
  }
  const data = props.snapshot.data;
  const isAiTakeoverLocked =
    data.lock !== null ||
    data.lockUnreadable === true ||
    (data.problems ?? []).some((problem) => problem.path === '.lock') ||
    props.collabStatus.state !== 'idle';
  const effectiveNetState = !props.isOnline ? 'offline' : props.sseStatus;
  const sseBanner =
    effectiveNetState === 'connected' ? null : (
      <div
        className="psb-collab-banner psb-sse-status-banner"
        data-psb="sse-status-banner"
        data-state={effectiveNetState}
        role="status"
      >
        <span>
          {effectiveNetState === 'offline'
            ? collabCopy.networkOffline
            : effectiveNetState === 'reconnecting'
              ? collabCopy.sseReconnecting
              : collabCopy.sseDisconnected}
        </span>
      </div>
    );
  const collabBanner =
    props.collabStatus.state === 'locked' ? (
      <div
        className="psb-collab-banner"
        data-psb="collab-banner"
        data-state="locked"
        role="status"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          padding: '8px 16px',
          background: 'rgba(245, 158, 11, 0.12)',
          borderBottom: '1px solid rgba(245, 158, 11, 0.35)',
        }}
      >
        <span>
          {props.collabStatus.isRemoteSession
            ? collabCopy.bannerLockedRemote
            : collabCopy.bannerLocked}
        </span>
        {props.collabStatus.isRemoteSession ? (
          <button
            className="psb-button psb-button--secondary psb-button--sm"
            data-psb="collab-recover-btn"
            disabled={!props.collabStatus.safeToForceUnlock || props.collabRecovering}
            onClick={props.onRecoverCollab}
            type="button"
          >
            {collabCopy.remoteUnlockBtn}
          </button>
        ) : null}
        {props.collabRecoverError !== null ? (
          <span
            data-psb="collab-recover-error"
            role="alert"
            style={{ color: 'var(--psb-danger)', width: '100%' }}
          >
            {props.collabRecoverError}
          </span>
        ) : null}
      </div>
    ) : props.collabStatus.state === 'crashed' ? (
      <div
        className="psb-collab-banner psb-collab-banner--danger"
        data-psb="collab-banner"
        data-state="crashed"
        role="status"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          padding: '8px 16px',
          background: 'rgba(248, 113, 113, 0.14)',
          borderBottom: '1px solid rgba(248, 113, 113, 0.4)',
        }}
      >
        <span>{collabCopy.bannerCrashed}</span>
        <button
          className="psb-button psb-button--primary psb-button--sm"
          data-psb="collab-recover-btn"
          disabled={!props.collabStatus.safeToForceUnlock || props.collabRecovering}
          onClick={props.onRecoverCollab}
          type="button"
        >
          {collabCopy.recoverBtn}
        </button>
        {props.collabRecoverError !== null ? (
          <span
            data-psb="collab-recover-error"
            role="alert"
            style={{ color: 'var(--psb-danger)', width: '100%' }}
          >
            {props.collabRecoverError}
          </span>
        ) : null}
      </div>
    ) : null;
  const primaryBanner =
    collabBanner !== null ? (
      collabBanner
    ) : data.lock === null ? null : (
      <ReadOnlyBanner reason={messages.app.readonly} />
    );
  const banner =
    sseBanner === null && primaryBanner === null ? null : (
      <>
        {sseBanner}
        {primaryBanner}
      </>
    );
  const problems = data.problems ?? [];
  const problemsBanner =
    problems.length === 0 ? null : (
      <p className="psb-problems-banner" role="alert">
        {interpolate(messages.app.problemsBanner, { count: problems.length })}
      </p>
    );
  switch (props.route.page) {
    case 'project':
      return (
        <>
          {banner}
          <ProjectOverviewPage
            project={data.project}
            counts={data.counts}
            timeline={props.timeline}
            assets={data.assets ?? []}
            works={data.works ?? []}
            pages={data.pages ?? []}
          />
        </>
      );
    case 'ai':
      return (
        <>
          {banner}
          <AiHubPage
            client={props.client}
            readOnly={isAiTakeoverLocked}
            siteContext={{
              siteName:
                data.project.site.name.trim().length > 0
                  ? data.project.site.name
                  : messages.topbar.siteFallback,
              projectRoot: data.root,
              assetCount: data.counts.assets,
              workCount: data.counts.works,
              collectionCount: data.counts.collections,
              pageCount: data.counts.pages,
              styleFamilyId: data.project.site.styleFamily?.id ?? null,
              locales: data.project.site.locales,
            }}
          />
        </>
      );
    case 'prototypes':
      return (
        <>
          {banner}
          <PrototypeLabPage
            readOnly={isAiTakeoverLocked}
            onOpenProposals={props.onOpenProposals}
            onSnapshotChanged={() => {
              invalidateEditorCatalog(props.client);
              props.onWorkSaved();
            }}
          />
        </>
      );
    case 'media': {
      const workSummary =
        props.route.workId === null
          ? undefined
          : (data.works ?? []).find((work) => work.id === props.route.workId);
      return (
        <>
          {banner}
          {problemsBanner}
          {props.route.workId === null ? (
            <MediaHostPage
              activeTab={props.route.mediaTab ?? 'all'}
              assets={data.assets ?? []}
              client={props.client}
              focusWorkId={props.worksFocusId}
              locales={data.project.site.locales}
              onFocused={props.onWorksFocused}
              onImported={props.onImported}
              onOpenWork={props.onOpenWork}
              onTabChange={props.onMediaTabChange}
              readOnly={isAiTakeoverLocked}
              sourceLocale={data.project.site.sourceLocale}
              totalWorks={data.counts.works}
              works={data.works ?? []}
            />
          ) : (
            <WorkRouteDispatcher
              key={props.route.workId}
              knownKind={workSummary?.kind}
              workId={props.route.workId}
              assets={data.assets ?? []}
              works={data.works ?? []}
              sourceLocale={data.project.site.sourceLocale}
              locales={data.project.site.locales}
              readOnly={isAiTakeoverLocked}
              onSaved={props.onWorkSaved}
              onDissolved={props.onDissolved}
            />
          )}
        </>
      );
    }
    case 'import':
      return (
        <>
          {banner}
          <ImportPage
            client={props.client}
            onImported={() => {
              void props.onImported();
            }}
            readOnly={isAiTakeoverLocked}
          />
        </>
      );
    case 'collections':
      return (
        <>
          {banner}
          <CollectionsPage
            collections={data.collections ?? []}
            works={data.works ?? []}
            assets={data.assets ?? []}
            locales={data.project.site.locales}
            sourceLocale={data.project.site.sourceLocale}
            readOnly={isAiTakeoverLocked}
            onSaved={props.onWorkSaved}
          />
        </>
      );
    case 'templates':
      return (
        <>
          {banner}
          {problemsBanner}
          <TemplateLibraryPage
            client={props.client}
            project={data.project}
            works={data.works ?? []}
            pages={data.pages ?? []}
            assets={data.assets ?? []}
            collections={data.collections ?? []}
            readOnly={isAiTakeoverLocked}
            activeTab={props.route.templateTab ?? 'blocks'}
            onTabChange={(tab) => navigateHash(templateLibraryHash(tab))}
            onRefreshState={() => {
              invalidateEditorCatalog(props.client);
              props.onWorkSaved();
              markPreviewStale();
            }}
            onOpenPage={(pageId) => navigateHash(pageEditorHash(pageId))}
          />
        </>
      );
    case 'pages': {
      if (props.route.pageView === 'board') {
        return (
          <>
            {banner}
            {problemsBanner}
            <NavigationPage
              projectRoot={data.root}
              client={props.client}
              hideModeTabsInCenterPortal
              navigation={data.project.navigation}
              pages={data.pages ?? []}
              addresses={data.project.addresses}
              locales={data.project.site.locales}
              sourceLocale={data.project.site.sourceLocale}
              locale={props.previewLocale}
              works={data.works ?? []}
              lock={data.lock}
              readOnly={isAiTakeoverLocked}
              schemaVersion={data.project.schemaVersion}
              onSaved={props.onWorkSaved}
            />
          </>
        );
      }
      const pages = data.pages ?? [];
      const lastValidId =
        props.lastPageView !== null && pages.some((item) => item.id === props.lastPageView?.id)
          ? props.lastPageView.id
          : null;
      const fallbackPage =
        pages.find((item) => item.kind === 'home') ??
        pages.find((item) => item.kind !== 'detail-preset') ??
        pages[0] ??
        null;
      const targetPageId =
        props.route.pageId ?? lastValidId ?? (fallbackPage === null ? null : fallbackPage.id);
      return (
        <>
          {banner}
          {problemsBanner}
          {targetPageId === null ? (
            <>
              <TopbarPortal
                left={
                  <a
                    className="btn btn-sm btn-with-icon"
                    data-psb="editor-exit"
                    href={routeToHash('project')}
                  >
                    <ArrowLeftIcon size={14} />
                    <span>{messages.app.exitEdit.replace(/^←\s*/u, '')}</span>
                  </a>
                }
              />
              <div className="empty-state" data-psb="pages-empty">
                <h3>{messages.app.pagesEmptyTitle}</h3>
                <p>{messages.app.pagesEmptyDescription}</p>
                <button
                  className="btn btn-primary"
                  data-psb="pages-create-starter"
                  disabled={isAiTakeoverLocked || creatingStarterPage}
                  onClick={() => {
                    if (
                      isAiTakeoverLocked ||
                      creatingStarterPage ||
                      creatingStarterPageRef.current
                    ) {
                      return;
                    }
                    creatingStarterPageRef.current = true;
                    setCreatingStarterPage(true);
                    setStarterPageError(null);
                    void props.client
                      .createPage({
                        kind: 'about',
                        title: messages.app.starterAboutTitle,
                        address: 'about',
                        inNavigation: true,
                      })
                      .then((res) => {
                        if (!mainAliveRef.current) {
                          return;
                        }
                        if (!res.ok) {
                          setStarterPageError(errorKindLabels[res.errorKind] ?? res.errorKind);
                          return;
                        }
                        props.onWorkSaved();
                      })
                      .catch(() => {
                        if (mainAliveRef.current) {
                          setStarterPageError(errorKindLabels.env);
                        }
                      })
                      .finally(() => {
                        creatingStarterPageRef.current = false;
                        if (mainAliveRef.current) {
                          setCreatingStarterPage(false);
                        }
                      });
                  }}
                  type="button"
                >
                  {messages.app.pagesEmptyAction}
                </button>
                {starterPageError !== null ? (
                  <p role="alert" style={{ marginTop: '8px', color: 'var(--psb-danger)' }}>
                    {starterPageError}
                  </p>
                ) : null}
              </div>
            </>
          ) : (
            <PageEditorPage
              key={`${data.root}:${targetPageId}`}
              hideModeTabsInCenterPortal
              projectRoot={data.root}
              pageId={targetPageId}
              {...(data.project.site.styleFamily == null
                ? {}
                : { styleFamily: data.project.site.styleFamily })}
              site={data.project.site}
              {...(data.project.site.theme === undefined
                ? {}
                : { siteTheme: data.project.site.theme })}
              navigation={data.project.navigation}
              schemaVersion={data.project.schemaVersion}
              lock={data.lock}
              sourceLocale={data.project.site.sourceLocale}
              locales={data.project.site.locales}
              addresses={data.project.addresses}
              pages={pages}
              collections={data.collections ?? []}
              works={data.works ?? []}
              assets={data.assets ?? []}
              readOnly={isAiTakeoverLocked}
              previewMode={props.editorPreviewSession.previewMode}
              onPreviewModeChange={(nextMode) => {
                props.onEditorPreviewSessionChange({
                  ...props.editorPreviewSession,
                  previewMode: nextMode,
                });
              }}
              routeHistory={props.editorPreviewSession.routeHistory}
              onRouteHistoryChange={(nextHistory) => {
                props.onEditorPreviewSessionChange({
                  ...props.editorPreviewSession,
                  routeHistory: nextHistory,
                });
              }}
              onSaved={props.onWorkSaved}
            />
          )}
        </>
      );
    }
    case 'settings':
      return (
        <>
          {banner}
          <SettingsPage
            onRestored={props.onRestored}
            onAssetsChanged={() => {
              void props.onImported();
            }}
            restoreRevision={props.restoreRevision}
            site={data.project.site}
            schemaVersion={data.project.schemaVersion}
            onSave={props.saveProject}
            client={props.client}
            lang={data.project.site.sourceLocale}
            pages={data.pages ?? []}
            onBuildPreview={props.onBuild}
            updateBridge={desktopBridge() ?? null}
            aiBridge={desktopBridge() ?? null}
            readOnly={isAiTakeoverLocked}
            paramsEnabled={data.project.settings.params.enabled}
            defaultLightbox={data.project.settings.defaultLightbox === true}
            localeSwitcher={resolveLocaleSwitcher(data.project)}
            counts={data.counts}
            timeline={props.timeline}
            projectRoot={data.root}
            theme={props.theme}
            onThemeChange={props.onThemeChange}
            sidebarCollapsed={props.sidebarCollapsed}
            onToggleSidebar={props.onToggleSidebar}
          />
        </>
      );
    case 'preview':
      return (
        <>
          {banner}
          <PreviewPage
            locale={props.previewLocale}
            probe={props.preview}
            build={props.build}
            onBuild={props.onBuild}
            onRefresh={props.onRefresh}
            siteName={data.project.site.name}
            client={props.client}
            readOnly={isAiTakeoverLocked}
            pages={data.pages ?? []}
            addresses={data.project.addresses}
            projectRoot={data.root}
            {...(props.lastPageView === null ? {} : { currentPage: props.lastPageView })}
          />
        </>
      );
  }
});
