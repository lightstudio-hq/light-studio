/**
 * 工作台容器：42px 一体化 L 形外壳顶栏 + 可折叠侧栏 + 圆角内嵌主区 + 诊断抽屉 + 7 入口 hash 路由。
 *
 * - 启动期严格串行鉴权门卫：先 `await client.authStatus()`，再决定进入工作台或渲染 `AuthGate`；
 *   未通过 `server-session` 登录前绝不请求 `/api/open`、`/api/state`、`/api/timeline` 或 `/api/events`。
 * - Node/SSR 环境（单测）没有 window，`readCurrentRoute` 回默认入口；副作用都在 effect 里，
 *   初渲保持完整 `AppShell` + 加载态文案。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  AppShell,
  Menu,
  NavIcon,
  ReadOnlyBanner,
  ThemeProvider,
  TooltipProvider,
  readStoredTheme,
} from '@psb/ui-kit';
import type { ThemeName } from '@psb/ui-kit';

import '../styles/index.js';

import { AuthGate } from './AuthGate.js';
import { DiagnosticsPanel, DiagnosticsTrigger } from './DiagnosticsPanel.js';
import { neighborIdAfterDelete } from './focus-after-delete.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { CommandPalette } from '../components/CommandPalette.js';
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
  ApiResult,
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
import { ProposalsDrawer } from '../features/proposals/ProposalsDrawer.js';
import { PrototypeLabPage } from '../features/prototype-lab/PrototypeLabPage.js';
import { getPrototypeLabCopy } from '../features/prototype-lab/prototype-lab-copy.js';
import { TemplateLibraryPage } from '../features/template-library/TemplateLibraryPage.js';
import { TopbarPortal } from '../features/page-editor/TopbarPortal.js';
import { SeriesEditorPage } from '../features/series-editor/SeriesEditorPage.js';
import { WorkEditorPage } from '../features/work-editor/WorkEditorPage.js';
import { createProposalsClient } from '../data/proposals-client.js';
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
  readonly status: 'checking' | 'ready';
  readonly runtimeMode: RuntimeModeView;
  readonly authMode: AuthModeView;
  readonly initialized: boolean;
  readonly projectInitialized: boolean;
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
  if (typeof result !== 'object' || result === null) {
    return false;
  }
  const candidate = result as Partial<ApiResult<unknown>>;
  if (candidate.ok !== false || candidate.errorKind !== 'precondition') {
    return false;
  }
  return candidate.precondition?.reason === 'session' || candidate.reason === 'session';
}

const AUTH_EXEMPT_METHODS = new Set<keyof StudioClient>([
  'authStatus',
  'authSetup',
  'authLogin',
  'authLogout',
  'assetImage',
  'importThumb',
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
  },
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
  const [collabStatus, setCollabStatus] = useState<CollabStatusView>({
    state: 'idle',
    clientName: null,
    sessionId: null,
    startedAt: null,
    safeToForceUnlock: false,
    isRemoteSession: false,
    focusBlockId: null,
  });
  const [collabRecovering, setCollabRecovering] = useState(false);
  const collabRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [proposalCount, setProposalCount] = useState<number>(0);
  const [proposalsDrawerOpen, setProposalsDrawerOpen] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [restoreRevision, setRestoreRevision] = useState<number>(0);
  const canOpenCommandPaletteRef = useRef<boolean>(false);
  const proposalsClient = useMemo(() => createProposalsClient(), []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const onGlobalKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || !canOpenCommandPaletteRef.current) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', onGlobalKeyDown);
    };
  }, []);

  const handleSessionExpired = useCallback((): void => {
    setAuthBoot((previous) => {
      if (previous.authMode !== 'server-session') {
        return previous;
      }
      if (!previous.authenticated && previous.sessionExpired) {
        return previous;
      }
      return {
        ...previous,
        status: 'ready',
        initialized: true,
        authenticated: false,
        sessionExpired: true,
      };
    });
    setSnapshot({ status: 'loading' });
    setTimeline({ status: 'loading' });
    setDiagnosticsRaw([]);
    setHasChecked(false);
    setCheckError(null);
    setProposalCount(0);
    setProposalsDrawerOpen(false);
    setCommandPaletteOpen(false);
  }, []);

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
    () => wrapClientWithSessionGuard(rawClient, handleSessionExpired),
    [rawClient, handleSessionExpired],
  );

  const imageStore = useMemo(() => createImageStore(client), [client]);

  useEffect(
    () => () => {
      imageStore.clear();
    },
    [imageStore],
  );

  // S11：记住最近编辑的页面（发布面板「本页待处理」的过滤范围）。
  const [lastPageId, setLastPageId] = useState<string | null>(() => {
    const initial = readCurrentRoute();
    return initial.page === 'pages' ? initial.pageId : null;
  });
  useEffect(() => {
    const onHashChange = (event: HashChangeEvent): void => {
      if (!window.dispatchEvent(new Event(BEFORE_ROUTE_CHANGE, { cancelable: true }))) {
        window.history.replaceState(window.history.state, '', event.oldURL);
        return;
      }
      const next = readCurrentRoute();
      setRoute(next);
      if (next.page === 'pages' && next.pageId !== null) {
        setLastPageId(next.pageId);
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
    void rawClient
      .authStatus()
      .then((result) => {
        if (!alive) {
          return;
        }
        if (!result.ok) {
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
        const status = result.value;
        setAuthBoot({
          status: 'ready',
          runtimeMode: status.runtimeMode,
          authMode: status.authMode,
          initialized: status.initialized,
          projectInitialized: status.projectInitialized !== false,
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
      });
    return () => {
      alive = false;
    };
  }, [rawClient]);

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
    void fetchCollabStatus()
      .then((result) => {
        if (result.ok) {
          setCollabStatus(toCollabStatusView(result.value));
        }
      })
      .catch(() => undefined);
  }, []);

  const refreshProposalCount = useCallback((): void => {
    void proposalsClient
      .listProposals()
      .then((result) => {
        if (!result.ok) {
          return;
        }
        const pendingCount = result.value.proposals.filter(
          (item) => item.status === 'pending' || item.status === 'partially-applied',
        ).length;
        setProposalCount(pendingCount);
      })
      .catch(() => undefined);
  }, [proposalsClient]);

  const fetchSnapshot = useCallback((): void => {
    void client.state().then((result) => {
      setSnapshot(
        result.ok
          ? { status: 'ready', data: result.value }
          : { status: 'error', errorKind: result.errorKind },
      );
    });
    void client.timeline().then((result) => {
      setTimeline(
        result.ok ? { status: 'ready', commits: result.value.commits } : { status: 'error' },
      );
    });
    refreshCollabStatus();
    refreshProposalCount();
  }, [client, refreshCollabStatus, refreshProposalCount]);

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
        fetchSnapshot();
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
          clientName: event.clientName ?? previous.clientName,
          sessionId: event.sessionId ?? previous.sessionId,
          startedAt: event.startedAt ?? previous.startedAt,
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

  const handleRecoverCollab = useCallback((): void => {
    if (collabRecovering || !collabStatus.safeToForceUnlock) {
      return;
    }
    setCollabRecovering(true);
    void forceUnlockCollab()
      .then((result) => {
        if (result.ok) {
          setCollabStatus((previous) => ({
            ...previous,
            state: 'idle',
            clientName: null,
            sessionId: null,
            startedAt: null,
            safeToForceUnlock: false,
            isRemoteSession: false,
          }));
          fetchSnapshot();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('psb:state-changed'));
          }
        } else {
          refreshCollabStatus();
        }
      })
      .finally(() => {
        setCollabRecovering(false);
      });
  }, [collabRecovering, collabStatus.safeToForceUnlock, fetchSnapshot, refreshCollabStatus]);

  const previewLocale =
    snapshot.status === 'ready' ? snapshot.data.project.site.sourceLocale : DEFAULT_PREVIEW_LOCALE;

  const refreshPreview = useCallback((): void => {
    void client.probePreview(previewLocale).then(setPreview);
  }, [client, previewLocale]);

  const hasTransientProcessLock =
    canAccessWorkspace &&
    snapshot.status === 'ready' &&
    snapshot.data.lock !== null &&
    collabStatus.state === 'idle';

  useEffect(() => {
    if (!hasTransientProcessLock || typeof window === 'undefined') {
      return;
    }
    const timer = window.setInterval(() => {
      fetchSnapshot();
    }, 1500);
    return () => {
      window.clearInterval(timer);
      window.dispatchEvent(new Event('psb:state-changed'));
    };
  }, [fetchSnapshot, hasTransientProcessLock]);

  useEffect(() => {
    if (!canAccessWorkspace) {
      return;
    }
    if (authBoot.runtimeMode === 'desktop') {
      const autoOpenRoot: string = import.meta.env.VITE_STUDIO_PROJECT ?? '';
      if (autoOpenRoot.length > 0) {
        void client.open(autoOpenRoot).then((result) => {
          if (result.ok) {
            fetchSnapshot();
          } else {
            setSnapshot({ status: 'error', errorKind: result.errorKind });
          }
        });
      } else {
        fetchSnapshot();
      }
    } else {
      fetchSnapshot();
    }

    const unsubscribe = client.subscribe((event) => {
      const sseEvent = event as { readonly type: string; readonly path?: string };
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
        void window.psbDesktop?.notifyBuildDone().catch(() => undefined);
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
      setBuild((previous) => reduceBuildEvent(previous, event));
    });

    return () => {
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
      const deadline = Date.now() + 3000;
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
    if (!canStartBuild(build)) {
      return;
    }
    const started: NonNullable<typeof buildTaskRef.current> = { id: null, events: [] };
    buildTaskRef.current = started;
    const queued: BuildViewState = { status: 'running', phase: 'queued', done: 0, total: 1 };
    setBuild(queued);
    void client
      .buildPreview()
      .then((result) => {
        if (!result.ok) {
          buildTaskRef.current = null;
          setBuild({ status: 'failed', errorKind: result.errorKind });
          return;
        }
        const id = result.value.taskId;
        started.id = id;
        const buffered = started.events.splice(0);
        setBuild(
          buffered.reduce<BuildViewState>(
            (state, event) =>
              isEventForBuildTask(event, id) ? reduceBuildEvent(state, event) : state,
            queued,
          ),
        );
        refreshPreview();
      })
      .catch(() => {
        buildTaskRef.current = null;
        setBuild({ status: 'failed', errorKind: 'env' });
      });
  }, [build, client, refreshPreview]);

  const runCheck = useCallback(() => {
    setChecking(true);
    void client.runCheck('save').then((result) => {
      setChecking(false);
      if (result.ok) {
        setCheckError(null);
        setHasChecked(true);
        const diagnostics: readonly AppDiagnostic[] = result.value.report.diagnostics ?? [];
        setDiagnosticsRaw(diagnostics);
      } else {
        setCheckError(result.errorKind);
      }
    });
  }, [client]);

  const saveProject = useCallback(
    (patch: Readonly<Record<string, unknown>>): Promise<SaveOutcome> =>
      client.save({ kind: 'project', id: 'project.json', patch }).then((result) => {
        if (!result.ok) {
          return { ok: false, errorKind: result.errorKind };
        }
        fetchSnapshot();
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
  const toggleTheme = useCallback((): void => {
    setTheme((previous) => (previous === 'dark' ? 'light' : 'dark'));
  }, []);
  const toggleSidebar = useCallback((): void => {
    setSidebarCollapsed((previous) => {
      const next = !previous;
      writeStoredSidebarCollapsed(next);
      return next;
    });
  }, []);

  useEffect(() => {
    void desktopBridge()?.setWindowTheme?.(theme);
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
  const handleDissolved = useCallback(
    (workId: string): void => {
      const ids =
        snapshot.status === 'ready' ? (snapshot.data.works ?? []).map((work) => work.id) : [];
      setWorksFocusId(neighborIdAfterDelete(ids, workId) ?? '');
      fetchSnapshot();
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
        setRecentProjects(entries);
      })
      .catch(() => {
        setRecentProjects([]);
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
    void call.then((result) => {
      if (!result.ok) {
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
      setSnapshot({ status: 'loading' });
      setTimeline({ status: 'loading' });
      setAuthBoot(({ lockRetryAfterSec: _cleared, ...previous }) => ({
        ...previous,
        status: 'ready',
        initialized: true,
        authenticated: true,
        ...(outcome?.projectInitialized === undefined
          ? {}
          : { projectInitialized: outcome.projectInitialized }),
        sessionExpired: false,
      }));
    },
    [],
  );

  const handleProjectReady = useCallback((): void => {
    imageStore.clear();
    setSnapshot({ status: 'loading' });
    setTimeline({ status: 'loading' });
    setDiagnosticsRaw([]);
    setHasChecked(false);
    setCheckError(null);
    setAuthBoot((previous) => ({
      ...previous,
      status: 'ready',
      initialized: true,
      authenticated: true,
      projectInitialized: true,
      sessionExpired: false,
    }));
  }, [imageStore]);

  const handleProjectRestored = useCallback((): void => {
    imageStore.clear();
    markPreviewStale();
    setDiagnosticsRaw([]);
    setHasChecked(false);
    setCheckError(null);
    setPreview({ state: 'unknown' });
    setRestoreRevision((prev) => prev + 1);
    fetchSnapshot();
  }, [fetchSnapshot, imageStore]);

  const handleLogout = useCallback(async (): Promise<void> => {
    await rawClient.authLogout().catch(() => undefined);
    setSnapshot({ status: 'loading' });
    setTimeline({ status: 'loading' });
    setDiagnosticsRaw([]);
    setHasChecked(false);
    setCheckError(null);
    setProposalCount(0);
    setProposalsDrawerOpen(false);
    setCommandPaletteOpen(false);
    setAuthBoot((previous) => ({
      ...previous,
      status: 'ready',
      initialized: true,
      authenticated: false,
      sessionExpired: false,
    }));
  }, [rawClient]);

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
  const showAuthGate =
    authBoot.status === 'ready' &&
    authBoot.authMode === 'server-session' &&
    !authBoot.authenticated;
  const showOnboardingGate =
    authBoot.status === 'ready' &&
    authBoot.authMode === 'server-session' &&
    authBoot.authenticated &&
    !authBoot.projectInitialized;
  const collabCopy = pickText(COLLAB_TEXT, uiLang);
  const collabPillTone =
    collabStatus.state === 'crashed'
      ? 'danger'
      : collabStatus.state === 'locked'
        ? 'warning'
        : 'success';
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
            <svg
              aria-hidden="true"
              className="psb-nav-icon"
              fill="none"
              height="16"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.75"
              viewBox="0 0 24 24"
              width="16"
            >
              <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
              <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
            </svg>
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
          fetchSnapshot();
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
              {showAuthGate ? (
                <AuthGate
                  client={rawClient}
                  initialized={authBoot.initialized}
                  {...(authBoot.lockRetryAfterSec === undefined
                    ? {}
                    : { initialLockRetryAfterSec: authBoot.lockRetryAfterSec })}
                  onAuthenticated={handleAuthenticated}
                  projectInitialized={authBoot.projectInitialized}
                  sessionExpired={authBoot.sessionExpired}
                  setupCodeRequired={authBoot.setupCodeRequired}
                />
              ) : showOnboardingGate ? (
                <ServerOnboardingGate
                  client={client}
                  onLogout={handleLogout}
                  onProjectReady={handleProjectReady}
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
                  sidebarCollapsed={sidebarCollapsed}
                  skipLabel={messages.app.skipToMain}
                  topbar={
                    <>
                      <div className="psb-topbar-left">
                        <span aria-hidden="true" className="psb-topbar-logo" data-psb="topbar-logo">
                          <svg fill="none" height="18" viewBox="0 0 32 32" width="18">
                            <rect fill="#fff6e3" height="8" rx="1.2" width="9" x="11.5" y="12" />
                            <circle cx="16" cy="16" fill="#141722" r="1.9" />
                            <rect
                              height="12.5"
                              rx="2.6"
                              stroke="#e6decb"
                              strokeWidth="2"
                              width="15.5"
                              x="5"
                              y="6.5"
                            />
                            <rect
                              height="12.5"
                              rx="2.6"
                              stroke="#f4a847"
                              strokeWidth="2"
                              width="15.5"
                              x="11.5"
                              y="12"
                            />
                          </svg>
                        </span>
                        {isEditorRoute ? null : (
                          <>
                            <button
                              aria-label={
                                sidebarCollapsed
                                  ? messages.topbar.expandSidebar
                                  : messages.topbar.collapseSidebar
                              }
                              aria-pressed={sidebarCollapsed}
                              className="psb-topbar-icon-btn icon-btn"
                              data-psb="sidebar-toggle"
                              onClick={toggleSidebar}
                              title={
                                sidebarCollapsed
                                  ? messages.topbar.expandSidebar
                                  : messages.topbar.collapseSidebar
                              }
                              type="button"
                            >
                              <svg
                                aria-hidden="true"
                                fill="none"
                                height="15"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                viewBox="0 0 16 16"
                                width="15"
                              >
                                <rect x="2" y="2.5" width="12" height="11" rx="1.6" />
                                <path d="M6 2.5v11" />
                              </svg>
                            </button>
                            {isServerMode ? (
                              <span className="psb-topbar-site-label" data-psb="topbar-site-label">
                                <span className="psb-topbar-site-name">{siteTitle}</span>
                              </span>
                            ) : (
                              <Menu.Root
                                onOpenChange={(open) => {
                                  if (open) {
                                    loadRecentProjects();
                                  }
                                }}
                              >
                                <Menu.Trigger
                                  aria-label={messages.topbar.siteMenuLabel}
                                  className="psb-topbar-site-trigger"
                                  data-psb="topbar-site-trigger"
                                >
                                  <span className="psb-topbar-site-name">{siteTitle}</span>
                                  <svg
                                    aria-hidden="true"
                                    fill="none"
                                    height="12"
                                    stroke="currentColor"
                                    strokeWidth="1.6"
                                    viewBox="0 0 16 16"
                                    width="12"
                                  >
                                    <path d="m4 6 4 4 4-4" />
                                  </svg>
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
                              data-psb="topbar-back"
                              onClick={() => {
                                navigateHash(secondaryContext.backHash);
                              }}
                              type="button"
                            >
                              <svg
                                aria-hidden="true"
                                fill="none"
                                height="12"
                                stroke="currentColor"
                                strokeWidth="1.6"
                                viewBox="0 0 16 16"
                                width="12"
                              >
                                <path d="M10 3 5 8l5 5" />
                              </svg>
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
                        <div className="psb-topbar-slot" id="psb-topbar-center-slot" />
                      </div>

                      <div className="psb-topbar-right">
                        <div className="psb-topbar-slot" id="psb-topbar-right-save-slot" />
                        {topbarCollabSlot}
                        <button
                          aria-label={pickText(CMDK_TRIGGER_TEXT, uiLang)}
                          className="psb-topbar-cmdk-btn"
                          data-psb="topbar-cmdk-trigger"
                          onClick={() => setCommandPaletteOpen(true)}
                          title={`${pickText(CMDK_TRIGGER_TEXT, uiLang)} ${cmdkShortcut}`}
                          type="button"
                        >
                          <svg
                            aria-hidden="true"
                            fill="none"
                            height="13"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            viewBox="0 0 16 16"
                            width="13"
                          >
                            <circle cx="7" cy="7" r="4.5" />
                            <path d="m10.5 10.5 3 3" strokeLinecap="round" />
                          </svg>
                          <span className="num">{cmdkShortcut}</span>
                        </button>
                        <LanguageSwitcher variant="menu" />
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
                          title={
                            theme === 'dark'
                              ? messages.topbar.themeToLight
                              : messages.topbar.themeToDark
                          }
                          type="button"
                        >
                          {theme === 'dark' ? (
                            <svg
                              aria-hidden="true"
                              fill="none"
                              height="15"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              viewBox="0 0 16 16"
                              width="15"
                            >
                              <circle cx="8" cy="8" r="3" />
                              <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
                            </svg>
                          ) : (
                            <svg
                              aria-hidden="true"
                              fill="none"
                              height="15"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              viewBox="0 0 16 16"
                              width="15"
                            >
                              <path d="M13 9.7A5.2 5.2 0 0 1 6.3 3a5.2 5.2 0 1 0 6.7 6.7Z" />
                            </svg>
                          )}
                        </button>
                        <DiagnosticsTrigger
                          checkError={checkError !== null}
                          checking={checking}
                          hasChecked={hasChecked}
                          items={diagnosisItems}
                          onToggle={toggleDrawer}
                          open={drawerOpen}
                          variant="topbar"
                        />
                        <button
                          aria-label={messages.topbar.previewShortcut}
                          className="psb-topbar-icon-btn icon-btn"
                          data-psb="topbar-preview"
                          onClick={() => {
                            navigateHash(routeToHash('preview'));
                          }}
                          title={messages.topbar.previewShortcut}
                          type="button"
                        >
                          <svg
                            aria-hidden="true"
                            fill="none"
                            height="15"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            viewBox="0 0 24 24"
                            width="15"
                          >
                            <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
                            <circle cx="12" cy="12" r="2.5" />
                          </svg>
                          <span className="psb-sr-only">{messages.topbar.previewShortcut}</span>
                        </button>
                        {isServerMode && authBoot.authenticated ? (
                          <button
                            aria-label={messages.topbar.logout}
                            className="psb-topbar-icon-btn icon-btn"
                            data-psb="topbar-logout"
                            onClick={() => {
                              void handleLogout();
                            }}
                            title={messages.topbar.logout}
                            type="button"
                          >
                            <svg
                              aria-hidden="true"
                              fill="none"
                              height="15"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              viewBox="0 0 16 16"
                              width="15"
                            >
                              <path d="M6.5 2.5h-3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3" />
                              <path d="M10.5 11 13.5 8l-3-3M6 8h7.5" />
                            </svg>
                            <span className="psb-sr-only">{messages.topbar.logout}</span>
                          </button>
                        ) : null}
                      </div>
                    </>
                  }
                  nav={
                    <NavList
                      route={route.page}
                      proposalCount={proposalCount}
                      proposalsNavSlot={proposalsNavSlot}
                    />
                  }
                  main={
                    <MainArea
                      route={route}
                      client={client}
                      snapshot={snapshot}
                      collabStatus={collabStatus}
                      collabRecovering={collabRecovering}
                      onRecoverCollab={handleRecoverCollab}
                      lastPageView={lastPageView}
                      timeline={timeline}
                      saveProject={saveProject}
                      onImported={fetchSnapshot}
                      onWorkSaved={fetchSnapshot}
                      onOpenWork={openWork}
                      onMediaTabChange={handleMediaTabChange}
                      onDissolved={handleDissolved}
                      worksFocusId={worksFocusId}
                      onWorksFocused={() => {
                        setWorksFocusId(undefined);
                      }}
                      previewLocale={previewLocale}
                      preview={preview}
                      build={build}
                      onBuild={buildPreview}
                      onRefresh={refreshPreview}
                      onRestored={handleProjectRestored}
                      restoreRevision={restoreRevision}
                      theme={theme}
                      onThemeChange={setTheme}
                      sidebarCollapsed={sidebarCollapsed}
                      onToggleSidebar={toggleSidebar}
                      onOpenProposals={() => setProposalsDrawerOpen(true)}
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
                          {errorKindLabels[checkError]}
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
              {proposalsDrawerMount}
              {canAccessWorkspace && snapshot.status === 'ready' ? (
                <CommandPalette
                  collections={snapshot.data.collections ?? []}
                  onClose={() => setCommandPaletteOpen(false)}
                  onNavigate={(hash) => {
                    setProposalsDrawerOpen(false);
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

function NavList(props: {
  route: RouteId;
  proposalCount?: number;
  proposalsNavSlot?: ReactElement | null;
}): ReactElement {
  const uiLang = useUiLanguage();
  const aiNavLabel = getAiHubCopy(uiLang).navLabel;
  const protoNavLabel = getPrototypeLabCopy(uiLang).navLabel;
  const showProposalSlot = (props.proposalCount ?? 0) > 0 || props.proposalsNavSlot != null;
  return (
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
                  <a
                    aria-current={props.route === item.id ? 'page' : undefined}
                    className={
                      item.emphasis === 'publish'
                        ? 'psb-nav-item psb-nav-item--publish'
                        : 'psb-nav-item'
                    }
                    href={routeToHash(item.id)}
                    title={label}
                  >
                    <NavIcon name={item.icon} />
                    <span className="psb-nav-label">{label}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
      {showProposalSlot ? (props.proposalsNavSlot ?? null) : null}
    </ul>
  );
}

function MainArea(props: {
  route: AppRoute;
  client: StudioClient;
  snapshot: SnapshotState;
  collabStatus: CollabStatusView;
  collabRecovering: boolean;
  onRecoverCollab: () => void;
  lastPageView: Readonly<{ id: string; title: string }> | null;
  timeline: TimelineBlock;
  saveProject: (patch: Readonly<Record<string, unknown>>) => Promise<SaveOutcome>;
  onImported: () => void;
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
  if (props.snapshot.status === 'loading') {
    return <p>{messages.app.loading}</p>;
  }
  if (props.snapshot.status === 'error') {
    return (
      <p role="alert">
        {messages.app.loadFailed}
        {messages.app.colon}
        {errorKindLabels[props.snapshot.errorKind]}
      </p>
    );
  }
  const collabCopy = pickText(COLLAB_TEXT, uiLang);
  const data = props.snapshot.data;
  const isAiTakeoverLocked = data.lock !== null || props.collabStatus.state !== 'idle';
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
      </div>
    ) : null;
  const banner =
    collabBanner !== null ? (
      collabBanner
    ) : data.lock === null ? null : (
      <ReadOnlyBanner reason={messages.app.readonly} />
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
            onSnapshotChanged={props.onWorkSaved}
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
          ) : workSummary?.kind === 'series' ? (
            <SeriesEditorPage
              key={props.route.workId}
              workId={props.route.workId}
              assets={data.assets ?? []}
              onSaved={props.onWorkSaved}
              onDissolved={props.onDissolved}
            />
          ) : (
            <WorkEditorPage
              key={props.route.workId}
              workId={props.route.workId}
              assets={data.assets ?? []}
              works={data.works ?? []}
              onSaved={props.onWorkSaved}
            />
          )}
        </>
      );
    }
    case 'import':
      return (
        <>
          {banner}
          <ImportPage client={props.client} onImported={props.onImported} />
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
              client={props.client}
              navigation={data.project.navigation}
              pages={data.pages ?? []}
              addresses={data.project.addresses}
              locales={data.project.site.locales}
              sourceLocale={data.project.site.sourceLocale}
              locale={props.previewLocale}
              works={data.works ?? []}
              lock={data.lock}
              readOnly={isAiTakeoverLocked}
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
                  <a className="btn btn-sm" data-psb="editor-exit" href={routeToHash('project')}>
                    {messages.app.exitEdit}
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
                    if (isAiTakeoverLocked || creatingStarterPage) {
                      return;
                    }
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
                        setCreatingStarterPage(false);
                        if (!res.ok) {
                          setStarterPageError(errorKindLabels[res.errorKind] ?? res.errorKind);
                          return;
                        }
                        props.onWorkSaved();
                      })
                      .catch(() => {
                        setCreatingStarterPage(false);
                        setStarterPageError(errorKindLabels.env);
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
              key={targetPageId}
              pageId={targetPageId}
              {...(data.project.site.styleFamily == null
                ? {}
                : { styleFamily: data.project.site.styleFamily })}
              sourceLocale={data.project.site.sourceLocale}
              locales={data.project.site.locales}
              addresses={data.project.addresses}
              pages={pages}
              collections={data.collections ?? []}
              works={data.works ?? []}
              assets={data.assets ?? []}
              readOnly={isAiTakeoverLocked}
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
            restoreRevision={props.restoreRevision}
            site={data.project.site}
            schemaVersion={data.project.schemaVersion}
            onSave={props.saveProject}
            client={props.client}
            lang={data.project.site.sourceLocale}
            pages={data.pages ?? []}
            onBuildPreview={props.onBuild}
            updateBridge={window.psbDesktop ?? null}
            aiBridge={window.psbDesktop ?? null}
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
}
