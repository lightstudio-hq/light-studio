/**
 * Direction D (D-1 .. D-7) 行为回归测试。
 *
 * 在 Node/Vitest 环境中以极简 React Hook 运行器直接驱动真实组件与 Hook 代码：
 * - D-1：`BlockInspector` / `ParamsFields` 清空数值参数时实际删除键并保留兄弟键；
 * - D-2：`StudioApp` 在 `projectInitialized: false` 期间会话过期并重登后回到 `ServerOnboardingGate`；
 * - D-3：`PageEditorPage` 保存站点外观后不再钉死草稿/覆盖值，外部 `props.siteTheme` 或 `psb:state-changed` 更新立即生效；
 * - D-4：`useSafeAssetImageUrl` / `useRetainedAssetImageUrl` / `useSafeImportThumbUrl` 在 `imageStore.clear()` 后绝不返回已吊销 `blob:` URL；
 * - D-5：`BlockEditorView` 脏状态删除当前编辑页时跳过未保存路由守卫，不弹 `window.confirm`；
 * - D-6：`useReadOnlyLock` 乱序响应不覆盖新状态、拒绝请求无未处理 rejection、卸载后不落盘；
 * - D-7：`SettingsPage` 禁用 `settingsNavFluid` 重复键盘监听且单次方向键跨双 tablist 精确推进一格。
 */
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface EffectRecord {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | undefined;
  pending: (() => void | (() => void)) | undefined;
}

interface HookInstance {
  slots: unknown[];
  effects: EffectRecord[];
  cursor: number;
  dirty: boolean;
  mounted: boolean;
  contexts: Map<object, unknown>;
}

const requireFromHere = createRequire(import.meta.url);
const reactInternals = (
  requireFromHere('../../../../apps/studio/node_modules/react') as {
    readonly __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
      H: unknown;
    };
  }
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

let activeInstance: HookInstance | null = null;
let idCounter = 0;

function depsChanged(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (prev === undefined || next === undefined) {
    return true;
  }
  if (prev.length !== next.length) {
    return true;
  }
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) {
      return true;
    }
  }
  return false;
}

function requireInstance(): HookInstance {
  if (activeInstance === null) {
    throw new Error('Hook called outside test harness');
  }
  return activeInstance;
}

function useEffectImpl(effect: () => void | (() => void), deps?: readonly unknown[]): void {
  const inst = requireInstance();
  const idx = inst.cursor++;
  const existing = inst.slots[idx] as EffectRecord | undefined;
  if (existing === undefined) {
    const rec: EffectRecord = { deps, cleanup: undefined, pending: effect };
    inst.slots[idx] = rec;
    inst.effects.push(rec);
  } else if (depsChanged(existing.deps, deps)) {
    existing.deps = deps;
    existing.pending = effect;
  }
}

const testDispatcher = {
  readContext<T>(ctx: { readonly _currentValue?: T }): T {
    const inst = activeInstance;
    if (inst !== null && inst.contexts.has(ctx)) {
      return inst.contexts.get(ctx) as T;
    }
    return ctx._currentValue as T;
  },
  useContext<T>(ctx: { readonly _currentValue?: T }): T {
    const inst = activeInstance;
    if (inst !== null && inst.contexts.has(ctx)) {
      return inst.contexts.get(ctx) as T;
    }
    return ctx._currentValue as T;
  },
  useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const inst = requireInstance();
    const idx = inst.cursor++;
    if (!(idx in inst.slots)) {
      inst.slots[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
    }
    const setState = (next: T | ((prev: T) => T)): void => {
      const prev = inst.slots[idx] as T;
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      if (!Object.is(prev, resolved)) {
        inst.slots[idx] = resolved;
        inst.dirty = true;
      }
    };
    return [inst.slots[idx] as T, setState];
  },
  useReducer<S, A>(
    reducer: (state: S, action: A) => S,
    initialArg: S,
    init?: (arg: S) => S,
  ): [S, (action: A) => void] {
    const [state, setState] = testDispatcher.useState<S>(() =>
      init === undefined ? initialArg : init(initialArg),
    );
    const dispatch = (action: A): void => {
      setState((prev) => reducer(prev, action));
    };
    return [state, dispatch];
  },
  useRef<T>(initial: T): { current: T } {
    const inst = requireInstance();
    const idx = inst.cursor++;
    if (!(idx in inst.slots)) {
      inst.slots[idx] = { current: initial };
    }
    return inst.slots[idx] as { current: T };
  },
  useMemo<T>(factory: () => T, deps?: readonly unknown[]): T {
    const inst = requireInstance();
    const idx = inst.cursor++;
    const existing = inst.slots[idx] as
      { readonly value: T; readonly deps: readonly unknown[] | undefined } | undefined;
    if (existing === undefined || depsChanged(existing.deps, deps)) {
      const value = factory();
      inst.slots[idx] = { value, deps };
      return value;
    }
    return existing.value;
  },
  useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]): T {
    const inst = requireInstance();
    const idx = inst.cursor++;
    const existing = inst.slots[idx] as
      { readonly fn: T; readonly deps: readonly unknown[] | undefined } | undefined;
    if (existing === undefined || depsChanged(existing.deps, deps)) {
      inst.slots[idx] = { fn, deps };
      return fn;
    }
    return existing.fn;
  },
  useEffect: useEffectImpl,
  useLayoutEffect: useEffectImpl,
  useInsertionEffect: useEffectImpl,
  useDeferredValue<T>(value: T): T {
    return value;
  },
  useSyncExternalStore<T>(
    _subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T,
  ): T {
    return getSnapshot();
  },
  useId(): string {
    const inst = requireInstance();
    const idx = inst.cursor++;
    if (!(idx in inst.slots)) {
      idCounter += 1;
      inst.slots[idx] = `:r${String(idCounter)}:`;
    }
    return inst.slots[idx] as string;
  },
  useTransition(): [boolean, (fn: () => void) => void] {
    return [
      false,
      (fn: () => void) => {
        fn();
      },
    ];
  },
  useDebugValue(): void {
    // no-op
  },
  useImperativeHandle(): void {
    // no-op
  },
};

function invokeComponent<P>(component: unknown, props: P): unknown {
  if (typeof component === 'function') {
    return (component as (p: P) => unknown)(props);
  }
  if (typeof component === 'object' && component !== null && 'type' in component) {
    const inner = (component as { readonly type: unknown }).type;
    if (typeof inner === 'function') {
      return (inner as (p: P) => unknown)(props);
    }
  }
  throw new Error('Expected callable or memoized React component');
}

import { AuthGate } from '../../../../apps/studio/src/ui/app/AuthGate.js';
import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import { BEFORE_ROUTE_CHANGE, routeToHash } from '../../../../apps/studio/src/ui/app/router.js';
import { ServerOnboardingGate } from '../../../../apps/studio/src/ui/app/ServerOnboardingGate.js';
import { StudioApp } from '../../../../apps/studio/src/ui/app/StudioApp.js';
import type { AssetImageWidth, StudioClient } from '../../../../apps/studio/src/ui/data/client.js';
import { StudioClientContext } from '../../../../apps/studio/src/ui/data/context.js';
import {
  ImageStoreContext,
  useAssetImageUrl,
  useImportThumbUrl,
} from '../../../../apps/studio/src/ui/data/image-context.js';
import { createImageStore } from '../../../../apps/studio/src/ui/data/images.js';
import type {
  ApiResult,
  AuthStatusPayload,
  LockSnapshotView,
  PageSummaryView,
  SiteThemeView,
  SiteView,
  StatePayload,
} from '../../../../apps/studio/src/ui/data/types.js';
import { useReadOnlyLock } from '../../../../apps/studio/src/ui/features/library/use-readonly-lock.js';
import {
  useRetainedAssetImageUrl,
  useSafeAssetImageUrl,
  useSafeImportThumbUrl,
} from '../../../../apps/studio/src/ui/features/library/use-safe-image.js';
import { BlockEditorView } from '../../../../apps/studio/src/ui/features/page-editor/BlockEditorView.js';
import {
  BlockInspector,
  ParamsFields,
} from '../../../../apps/studio/src/ui/features/page-editor/BlockInspector.js';
import type {
  BlockManifestView,
  EditableBlockInstance,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import { PageEditorPage } from '../../../../apps/studio/src/ui/features/page-editor/PageEditorPage.js';
import type { PageDraft } from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import { SettingsPage } from '../../../../apps/studio/src/ui/routes/SettingsPage.js';
import { ConfirmDialog, FluidTabIndicator } from '../../../../packages/ui-kit/src/index.js';
import { createClientFixture } from './client-fixture.js';

interface MountedHarness<R> {
  readonly result: () => R;
  readonly rerender: (nextFn?: () => R) => R;
  readonly flush: () => Promise<void>;
  readonly unmount: () => void;
}

function mountHarness<R>(
  initialFn: () => R,
  contexts: ReadonlyArray<readonly [object, unknown]> = [],
): MountedHarness<R> {
  const inst: HookInstance = {
    slots: [],
    effects: [],
    cursor: 0,
    dirty: false,
    mounted: true,
    contexts: new Map<object, unknown>(contexts),
  };
  let renderFn = initialFn;
  let lastResult!: R;

  const runRenderCycle = (): R => {
    for (let pass = 0; pass < 25; pass += 1) {
      inst.cursor = 0;
      inst.dirty = false;
      const prevDispatcher = reactInternals.H;
      activeInstance = inst;
      reactInternals.H = testDispatcher;
      try {
        lastResult = renderFn();
      } finally {
        activeInstance = null;
        reactInternals.H = prevDispatcher;
      }
      if (!inst.dirty) {
        break;
      }
    }
    for (const rec of inst.effects) {
      if (rec.pending !== undefined) {
        const nextEffect = rec.pending;
        rec.pending = undefined;
        if (rec.cleanup !== undefined) {
          const prevCleanup = rec.cleanup;
          rec.cleanup = undefined;
          prevCleanup();
        }
        if (!inst.mounted) {
          break;
        }
        const maybeCleanup = nextEffect();
        rec.cleanup = typeof maybeCleanup === 'function' ? maybeCleanup : undefined;
      }
    }
    if (inst.dirty && inst.mounted) {
      return runRenderCycle();
    }
    return lastResult;
  };

  runRenderCycle();

  return {
    result: () => lastResult,
    rerender: (nextFn?: () => R) => {
      if (nextFn !== undefined) {
        renderFn = nextFn;
      }
      return runRenderCycle();
    },
    flush: async () => {
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
        if (inst.dirty && inst.mounted) {
          runRenderCycle();
        }
      }
    },
    unmount: () => {
      inst.mounted = false;
      for (const rec of inst.effects) {
        if (rec.cleanup !== undefined) {
          const cleanup = rec.cleanup;
          rec.cleanup = undefined;
          cleanup();
        }
      }
    },
  };
}

interface ElementLike {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

function isElementLike(node: unknown): node is ElementLike {
  return (
    typeof node === 'object' &&
    node !== null &&
    'type' in node &&
    'props' in node &&
    typeof (node as { readonly props: unknown }).props === 'object' &&
    (node as { readonly props: unknown }).props !== null
  );
}

function findElements(node: unknown, predicate: (el: ElementLike) => boolean): ElementLike[] {
  const found: ElementLike[] = [];
  const walk = (curr: unknown): void => {
    if (Array.isArray(curr)) {
      for (const item of curr) {
        walk(item);
      }
      return;
    }
    if (!isElementLike(curr)) {
      return;
    }
    if (predicate(curr)) {
      found.push(curr);
    }
    walk(curr.props['children']);
  };
  walk(node);
  return found;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface FakeWindowEnv {
  readonly target: EventTarget;
  readonly confirm: ReturnType<typeof vi.fn<(message?: string) => boolean>>;
  readonly hashChanges: string[];
  readonly preventedRouteChanges: boolean[];
  readonly getHash: () => string;
  readonly restore: () => void;
}

function installFakeWindow(initialHash = '#/project'): FakeWindowEnv {
  const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const target = new EventTarget();
  const confirm = vi.fn<(message?: string) => boolean>(() => false);
  const hashChanges: string[] = [];
  const preventedRouteChanges: boolean[] = [];
  let currentHash = initialHash;

  const fakeLocation = {
    get hash(): string {
      return currentHash;
    },
    set hash(next: string) {
      currentHash = next;
      hashChanges.push(next);
      const allowed = target.dispatchEvent(
        new CustomEvent(BEFORE_ROUTE_CHANGE, {
          cancelable: true,
          detail: { targetHash: next },
        }),
      );
      preventedRouteChanges.push(!allowed);
    },
    search: '',
    href: `http://127.0.0.1/${initialHash}`,
  };

  const fakeWindow = {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    confirm,
    location: fakeLocation,
    history: {
      state: null,
      replaceState: () => undefined,
    },
    localStorage: {
      getItem: () => null,
      setItem: () => undefined,
    },
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    open: () => null,
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: fakeWindow,
  });

  const fakeDocument = {
    documentElement: { lang: 'zh-CN', dataset: {} as Record<string, string> },
    activeElement: null as unknown,
    getElementById: () => null as unknown,
    querySelector: () => null as unknown,
    querySelectorAll: () => [] as unknown[],
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: fakeDocument,
  });

  return {
    target,
    confirm,
    hashChanges,
    preventedRouteChanges,
    getHash: () => currentHash,
    restore: () => {
      if (prevWindowDescriptor === undefined) {
        Reflect.deleteProperty(globalThis, 'window');
      } else {
        Object.defineProperty(globalThis, 'window', prevWindowDescriptor);
      }
      if (prevDocumentDescriptor === undefined) {
        Reflect.deleteProperty(globalThis, 'document');
      } else {
        Object.defineProperty(globalThis, 'document', prevDocumentDescriptor);
      }
    },
  };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  setUiLanguage('zh-CN');
  vi.restoreAllMocks();
});

describe('D-1: BlockInspector numeric parameter clearing', () => {
  it('clearing a numeric input in BlockInspector removes the param key while keeping sibling keys across groups', () => {
    const manifest: BlockManifestView = {
      origin: 'official',
      blockId: 'gallery-grid',
      version: '1.0.0',
      digest: 'a'.repeat(64),
      manifest: {
        id: 'gallery-grid',
        version: '1.0.0',
        styleFamilyId: 'swiss-editorial',
        pageKinds: ['gallery'],
        name: { 'zh-CN': '画廊网格' },
        inputs: [],
        variants: [
          {
            id: 'default',
            name: { 'zh-CN': '标准' },
            paramsSchema: {
              type: 'object',
              properties: {
                limit: { type: 'integer', minimum: 1, maximum: 50 },
                density: { type: 'enum', values: ['compact', 'roomy'], default: 'compact' },
                headerGap: { type: 'integer', uiGroup: 'header', minimum: 0, maximum: 64 },
                headerTitle: { type: 'string', uiGroup: 'header' },
              },
              required: [],
              additionalProperties: false,
            },
          },
        ],
      },
    };

    const initialBlock: EditableBlockInstance = {
      source: 'design',
      instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DV101',
      blockId: 'gallery-grid',
      blockVersion: '1.0.0',
      variantId: 'default',
      params: {
        limit: 12,
        density: 'roomy',
        headerGap: 24,
        headerTitle: '精选',
      },
      bindings: {},
    };

    const emitted: EditableBlockInstance[] = [];
    const harness = mountHarness(() =>
      invokeComponent(BlockInspector, {
        block: initialBlock,
        manifest,
        manifests: [manifest],
        options: {
          pageId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
          locale: 'zh-CN',
          pages: [],
          works: [],
          collections: [],
          assets: [],
          blocks: [initialBlock],
        },
        onChange: (next: EditableBlockInstance) => {
          emitted.push(next);
        },
      }),
    );
    cleanups.push(harness.unmount);

    const expandParamsTree = (node: unknown): ElementLike[] => {
      const inputs: ElementLike[] = [];
      const visit = (curr: unknown): void => {
        if (Array.isArray(curr)) {
          for (const item of curr) {
            visit(item);
          }
          return;
        }
        if (!isElementLike(curr)) {
          return;
        }
        if (curr.type === ParamsFields) {
          const prevDispatcher = reactInternals.H;
          reactInternals.H = testDispatcher;
          let expanded: unknown;
          try {
            expanded = ParamsFields(curr.props as Parameters<typeof ParamsFields>[0]);
          } finally {
            reactInternals.H = prevDispatcher;
          }
          visit(expanded);
          return;
        }
        if (curr.type === 'input' && curr.props['type'] === 'number') {
          inputs.push(curr);
        }
        visit(curr.props['children']);
        const items = curr.props['items'];
        if (Array.isArray(items)) {
          for (const item of items) {
            if (typeof item === 'object' && item !== null && 'content' in item) {
              visit((item as { readonly content: unknown }).content);
            }
          }
        }
      };
      visit(node);
      return inputs;
    };

    // Content tab: clear `limit` numeric input -> `limit` deleted, sibling & header keys preserved.
    const contentNumericInputs = expandParamsTree(harness.result());
    const limitInput = contentNumericInputs.find(
      (el) => el.props['id'] === `block-param-${initialBlock.instanceId}-limit`,
    );
    expect(limitInput).toBeDefined();
    (limitInput?.props['onChange'] as (event: { target: { value: string } }) => void)({
      target: { value: '' },
    });

    expect(emitted).toHaveLength(1);
    expect('limit' in emitted[0]!.params).toBe(false);
    expect(emitted[0]!.params).toEqual({
      density: 'roomy',
      headerGap: 24,
      headerTitle: '精选',
    });

    // Appearance tab (`onlyGroup="header"`): clear `headerGap` -> `headerGap` deleted, non-header keys preserved.
    const appearanceHarness = mountHarness(() =>
      invokeComponent(BlockInspector, {
        block: emitted[0]!,
        manifest,
        manifests: [manifest],
        initialTab: 'appearance',
        options: {
          pageId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
          locale: 'zh-CN',
          pages: [],
          works: [],
          collections: [],
          assets: [],
          blocks: [emitted[0]!],
        },
        onChange: (next: EditableBlockInstance) => {
          emitted.push(next);
        },
      }),
    );
    cleanups.push(appearanceHarness.unmount);

    const headerNumericInputs = expandParamsTree(appearanceHarness.result());
    const headerGapInput = headerNumericInputs.find(
      (el) => el.props['id'] === `block-header-${initialBlock.instanceId}-headerGap`,
    );
    expect(headerGapInput).toBeDefined();
    (headerGapInput?.props['onChange'] as (event: { target: { value: string } }) => void)({
      target: { value: '' },
    });

    expect(emitted).toHaveLength(2);
    expect('headerGap' in emitted[1]!.params).toBe(false);
    expect(emitted[1]!.params).toEqual({
      density: 'roomy',
      headerTitle: '精选',
    });
  });
});

describe('D-2: StudioApp session expiration & re-login preserves ServerOnboardingGate', () => {
  it('session expiry while projectInitialized is false returns to ServerOnboardingGate after re-login', async () => {
    const fakeEnv = installFakeWindow('#/project');
    cleanups.push(fakeEnv.restore);

    let authPayload: AuthStatusPayload = {
      runtimeMode: 'server',
      authMode: 'server-session',
      initialized: true,
      projectInitialized: false,
      projectCorrupt: true,
      authenticated: true,
      setupCodeRequired: false,
    };
    const authStatusCalls: number[] = [];
    const baseClient = createClientFixture({ authStatus: authPayload });
    const client: StudioClient = {
      ...baseClient,
      authStatus: () => {
        authStatusCalls.push(1);
        return Promise.resolve({ ok: true as const, value: { ...authPayload } });
      },
    };

    const harness = mountHarness(() => StudioApp({ client }));
    cleanups.push(harness.unmount);
    await harness.flush();

    // Initially authenticated with uninitialized/corrupt project -> ServerOnboardingGate.
    const initialOnboarding = findElements(
      harness.result(),
      (el) => el.type === ServerOnboardingGate,
    );
    expect(initialOnboarding).toHaveLength(1);
    expect(initialOnboarding[0]?.props['projectCorrupt']).toBe(true);

    // Session expires -> AuthGate preserves projectInitialized: false & sessionExpired: true.
    authPayload = { ...authPayload, authenticated: false };
    fakeEnv.target.dispatchEvent(new Event('psb:session-expired'));
    await harness.flush();

    const authGates = findElements(harness.result(), (el) => el.type === AuthGate);
    expect(authGates).toHaveLength(1);
    expect(authGates[0]?.props['projectInitialized']).toBe(false);
    expect(authGates[0]?.props['sessionExpired']).toBe(true);

    // Re-login succeeds (AuthGate calls onAuthenticated() without outcome) -> re-probes authStatus -> ServerOnboardingGate!
    authPayload = { ...authPayload, authenticated: true };
    const beforeProbeCount = authStatusCalls.length;
    (authGates[0]?.props['onAuthenticated'] as () => void)();
    await harness.flush();

    expect(authStatusCalls.length).toBeGreaterThan(beforeProbeCount);
    const restoredOnboarding = findElements(
      harness.result(),
      (el) => el.type === ServerOnboardingGate,
    );
    expect(restoredOnboarding).toHaveLength(1);
    expect(restoredOnboarding[0]?.props['projectCorrupt']).toBe(true);
  });

  it('initial authStatus failing with reason=session re-probes after login and lands on ServerOnboardingGate if projectInitialized is false', async () => {
    const fakeEnv = installFakeWindow('#/project');
    cleanups.push(fakeEnv.restore);

    let callIndex = 0;
    const baseClient = createClientFixture();
    const client: StudioClient = {
      ...baseClient,
      authStatus: () => {
        callIndex += 1;
        if (callIndex === 1) {
          return Promise.resolve({
            ok: false as const,
            errorKind: 'precondition' as const,
            precondition: { reason: 'session' },
          });
        }
        return Promise.resolve({
          ok: true as const,
          value: {
            runtimeMode: 'server',
            authMode: 'server-session',
            initialized: true,
            projectInitialized: false,
            authenticated: true,
            setupCodeRequired: false,
          },
        });
      },
    };

    const harness = mountHarness(() => StudioApp({ client }));
    cleanups.push(harness.unmount);
    await harness.flush();

    const authGates = findElements(harness.result(), (el) => el.type === AuthGate);
    expect(authGates).toHaveLength(1);
    expect(authGates[0]?.props['sessionExpired']).toBe(true);

    (authGates[0]?.props['onAuthenticated'] as () => void)();
    await harness.flush();

    expect(callIndex).toBe(2);
    const onboarding = findElements(harness.result(), (el) => el.type === ServerOnboardingGate);
    expect(onboarding).toHaveLength(1);
  });
});

describe('D-3: PageEditorPage site theme override & draft sync after save', () => {
  it('after saving site theme, external props.siteTheme and psb:state-changed updates refresh both saved and clean draft theme', async () => {
    const fakeEnv = installFakeWindow('#/pages/01JCQK5M7N9P2R4T6V8W0X2Z6C');
    cleanups.push(fakeEnv.restore);

    const baseClient = createClientFixture();
    const stateRes = await baseClient.state();
    expect(stateRes.ok).toBe(true);
    if (!stateRes.ok) {
      return;
    }
    const statePages = stateRes.value.pages ?? [];
    const homePageId = statePages[0]!.id;
    let serverTheme: SiteThemeView = { palette: 'darkroom' };

    const client: StudioClient = {
      ...baseClient,
      state: async () => {
        const res = await baseClient.state();
        if (!res.ok) {
          return res;
        }
        return {
          ok: true as const,
          value: {
            ...res.value,
            project: {
              ...res.value.project,
              site: {
                ...res.value.project.site,
                theme: serverTheme,
              },
            },
          },
        };
      },
      getPageContent: () =>
        Promise.resolve({
          ok: true as const,
          value: {
            id: homePageId,
            frontmatter: {
              id: homePageId,
              kind: 'home',
              title: '首页',
              intro: { 'zh-CN': '' },
              withdrawn: false,
              layout: {
                mode: 'blocks',
                blocks: [],
                chrome: { navigation: 'neutral', footer: 'neutral' },
              },
            },
            body: '',
          },
        }),
      save: (input) => {
        const sitePatch = (input.patch as { readonly site?: { readonly theme?: SiteThemeView } })
          .site;
        if (sitePatch?.theme !== undefined) {
          serverTheme = sitePatch.theme;
        }
        return Promise.resolve({
          ok: true as const,
          value: { path: 'project.json', revision: 2, savedAt: '2026-12-01T00:00:00.000Z' },
        });
      },
    };

    let currentPropTheme: SiteThemeView = { palette: 'darkroom' };
    const renderEditor = () =>
      PageEditorPage({
        pageId: homePageId,
        sourceLocale: 'zh-CN',
        site: { ...stateRes.value.project.site, theme: currentPropTheme },
        siteTheme: currentPropTheme,
        pages: statePages,
      });

    const harness = mountHarness(renderEditor, [[StudioClientContext, client]]);
    cleanups.push(harness.unmount);
    await harness.flush();

    const getEditorProps = () => {
      const views = findElements(harness.result(), (el) => el.type === BlockEditorView);
      expect(views).toHaveLength(1);
      return views[0]!.props as {
        readonly siteTheme?: SiteThemeView;
        readonly siteThemeDirty?: boolean;
        readonly onSiteThemeChange?: (next: SiteThemeView) => void;
        readonly onSave: () => void;
      };
    };

    expect(getEditorProps().siteTheme).toEqual({ palette: 'darkroom' });
    expect(getEditorProps().siteThemeDirty).toBe(false);

    // 1. User edits theme and saves.
    getEditorProps().onSiteThemeChange?.({ palette: 'paper' });
    harness.rerender();
    expect(getEditorProps().siteTheme).toEqual({ palette: 'paper' });
    expect(getEditorProps().siteThemeDirty).toBe(true);

    getEditorProps().onSave();
    await harness.flush();
    expect(getEditorProps().siteTheme).toEqual({ palette: 'paper' });
    expect(getEditorProps().siteThemeDirty).toBe(false);

    // 2. External update arrives via props.siteTheme (e.g. StyleSwapDialog / StudioApp snapshot).
    currentPropTheme = { palette: 'cinema' };
    harness.rerender();
    expect(getEditorProps().siteTheme).toEqual({ palette: 'cinema' });
    expect(getEditorProps().siteThemeDirty).toBe(false);

    // 3. External update reverts props.siteTheme back to darkroom -> must not resurrect saved 'paper' override.
    currentPropTheme = { palette: 'darkroom' };
    harness.rerender();
    expect(getEditorProps().siteTheme).toEqual({ palette: 'darkroom' });
    expect(getEditorProps().siteThemeDirty).toBe(false);

    // 4. External update arrives via psb:state-changed (refreshProjectMeta) without props.siteTheme changing.
    serverTheme = { palette: 'pure' };
    fakeEnv.target.dispatchEvent(new Event('psb:state-changed'));
    await harness.flush();
    expect(getEditorProps().siteTheme).toEqual({ palette: 'pure' });
    expect(getEditorProps().siteThemeDirty).toBe(false);

    // 5. If user has an unsaved dirty edit, external props.siteTheme updates saved baseline without clobbering dirty draft.
    getEditorProps().onSiteThemeChange?.({ palette: 'paper' });
    harness.rerender();
    expect(getEditorProps().siteThemeDirty).toBe(true);
    currentPropTheme = { palette: 'cinema' };
    harness.rerender();
    expect(getEditorProps().siteTheme).toEqual({ palette: 'paper' });
    expect(getEditorProps().siteThemeDirty).toBe(true);
  });
});

describe('D-4: Image hooks drop revoked blob URLs and re-acquire after imageStore.clear()', () => {
  it('useSafeAssetImageUrl, useRetainedAssetImageUrl, and useSafeImportThumbUrl re-acquire unrevoked URLs after clear()', async () => {
    const created: string[] = [];
    const revoked = new Set<string>();
    let seq = 0;

    const client: Pick<StudioClient, 'assetImage' | 'importThumb'> = {
      assetImage: (_id: string, _width?: AssetImageWidth) =>
        Promise.resolve(new Blob(['asset'], { type: 'image/png' })),
      importThumb: (_sha: string) => Promise.resolve(new Blob(['thumb'], { type: 'image/png' })),
    };

    const store = createImageStore(client, {
      createObjectUrl: () => {
        seq += 1;
        const url = `blob:d4/${String(seq)}`;
        created.push(url);
        return url;
      },
      revokeObjectUrl: (url) => {
        revoked.add(url);
      },
    });

    const safeHarness = mountHarness(
      () => useSafeAssetImageUrl('asset-1', 480),
      [[ImageStoreContext, store]],
    );
    const retainedHarness = mountHarness(
      () => useRetainedAssetImageUrl('asset-1', 1440),
      [[ImageStoreContext, store]],
    );
    const thumbHarness = mountHarness(
      () => useSafeImportThumbUrl('sha-1', 128),
      [[ImageStoreContext, store]],
    );
    const contextAssetHarness = mountHarness(
      () => useAssetImageUrl('asset-2', 480),
      [[ImageStoreContext, store]],
    );
    const contextThumbHarness = mountHarness(
      () => useImportThumbUrl('sha-2'),
      [[ImageStoreContext, store]],
    );
    cleanups.push(
      safeHarness.unmount,
      retainedHarness.unmount,
      thumbHarness.unmount,
      contextAssetHarness.unmount,
      contextThumbHarness.unmount,
    );

    await safeHarness.flush();
    await retainedHarness.flush();
    await thumbHarness.flush();
    await contextAssetHarness.flush();
    await contextThumbHarness.flush();

    const firstSafeUrl = safeHarness.result();
    const firstRetainedUrl = retainedHarness.result();
    const firstThumbUrl = thumbHarness.result();
    const firstContextAssetUrl = contextAssetHarness.result();
    const firstContextThumbUrl = contextThumbHarness.result();

    expect(firstSafeUrl).toMatch(/^blob:d4\//u);
    expect(firstRetainedUrl).toMatch(/^blob:d4\//u);
    expect(firstThumbUrl).toMatch(/^blob:d4\//u);
    expect(firstContextAssetUrl).toMatch(/^blob:d4\//u);
    expect(firstContextThumbUrl).toMatch(/^blob:d4\//u);

    // Clear revokes all active blob URLs and notifies subscribers.
    store.clear();
    expect(revoked.has(firstSafeUrl!)).toBe(true);
    expect(revoked.has(firstRetainedUrl!)).toBe(true);
    expect(revoked.has(firstThumbUrl!)).toBe(true);
    expect(revoked.has(firstContextAssetUrl!)).toBe(true);
    expect(revoked.has(firstContextThumbUrl!)).toBe(true);

    // Re-render synchronously before microtasks settle: NONE of the hooks may return a revoked URL!
    safeHarness.rerender();
    retainedHarness.rerender();
    thumbHarness.rerender();
    contextAssetHarness.rerender();
    contextThumbHarness.rerender();
    expect(safeHarness.result()).toBeNull();
    expect(retainedHarness.result()).toBeNull();
    expect(thumbHarness.result()).toBeNull();
    expect(contextAssetHarness.result()).toBeNull();
    expect(contextThumbHarness.result()).toBeNull();

    // After async re-acquisition finishes, every hook returns a fresh unrevoked blob URL.
    await safeHarness.flush();
    await retainedHarness.flush();
    await thumbHarness.flush();
    await contextAssetHarness.flush();
    await contextThumbHarness.flush();

    const nextSafeUrl = safeHarness.result();
    const nextRetainedUrl = retainedHarness.result();
    const nextThumbUrl = thumbHarness.result();
    const nextContextAssetUrl = contextAssetHarness.result();
    const nextContextThumbUrl = contextThumbHarness.result();

    expect(nextSafeUrl).not.toBeNull();
    expect(nextSafeUrl).not.toBe(firstSafeUrl);
    expect(revoked.has(nextSafeUrl!)).toBe(false);

    expect(nextRetainedUrl).not.toBeNull();
    expect(nextRetainedUrl).not.toBe(firstRetainedUrl);
    expect(revoked.has(nextRetainedUrl!)).toBe(false);

    expect(nextThumbUrl).not.toBeNull();
    expect(nextThumbUrl).not.toBe(firstThumbUrl);
    expect(revoked.has(nextThumbUrl!)).toBe(false);

    expect(nextContextAssetUrl).not.toBeNull();
    expect(nextContextAssetUrl).not.toBe(firstContextAssetUrl);
    expect(revoked.has(nextContextAssetUrl!)).toBe(false);

    expect(nextContextThumbUrl).not.toBeNull();
    expect(nextContextThumbUrl).not.toBe(firstContextThumbUrl);
    expect(revoked.has(nextContextThumbUrl!)).toBe(false);
  });
});

describe('D-5: Deleting active dirty page in BlockEditorView bypasses unsaved-changes guard', () => {
  it('deletes the currently edited dirty page and navigates to #/project without calling window.confirm', async () => {
    const fakeEnv = installFakeWindow('#/pages/01JD8Q2W3X4Y5Z6A7B8C9DP002');
    cleanups.push(fakeEnv.restore);

    const activePageId = '01JD8Q2W3X4Y5Z6A7B8C9DP002';
    const pages: readonly PageSummaryView[] = [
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
      {
        id: activePageId,
        kind: 'custom',
        title: '待删页',
        intro: {},
        parentId: null,
        order: 1,
        inNavigation: false,
        withdrawn: false,
      },
    ];
    const savedDraft: PageDraft = {
      title: '待删页',
      intro: '',
      introLocales: {},
      withdrawn: false,
      modules: [],
      layout: {
        mode: 'blocks',
        blocks: [],
        chrome: { navigation: 'neutral', footer: 'neutral' },
      },
    };
    const dirtyDraft: PageDraft = {
      ...savedDraft,
      title: '待删页（未保存修改）',
    };

    const onDeletePage = vi.fn((_pageId: string): Promise<boolean | string> =>
      Promise.resolve(true),
    );
    const harness = mountHarness(() =>
      invokeComponent(BlockEditorView, {
        client: createClientFixture(),
        state: {
          status: 'ready',
          draft: dirtyDraft,
          saved: savedDraft,
          saving: false,
          outcome: null,
        },
        options: {
          pageId: activePageId,
          locale: 'zh-CN',
          pages,
          works: [],
          collections: [],
          assets: [],
        },
        blocks: [],
        compositions: [],
        catalogStatus: 'ready',
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
        onDeletePage,
      }),
    );
    cleanups.push(harness.unmount);

    // Sanity check: ordinary route navigation while dirty DOES call window.confirm and blocks when cancelled.
    const ordinaryEvent = new CustomEvent(BEFORE_ROUTE_CHANGE, {
      cancelable: true,
      detail: { targetHash: '#/settings' },
    });
    const ordinaryAllowed = fakeEnv.target.dispatchEvent(ordinaryEvent);
    expect(ordinaryAllowed).toBe(false);
    expect(fakeEnv.confirm).toHaveBeenCalledTimes(1);
    fakeEnv.confirm.mockClear();

    // Open delete confirmation for the currently edited page and confirm deletion.
    const deleteBtns = findElements(
      harness.result(),
      (el) => el.type === 'button' && el.props['data-psb'] === 'page-delete',
    );
    expect(deleteBtns).toHaveLength(1);
    (deleteBtns[0]!.props['onClick'] as () => void)();
    harness.rerender();

    const confirmDialogs = findElements(
      harness.result(),
      (el) => el.type === ConfirmDialog && el.props['open'] === true,
    );
    expect(confirmDialogs).toHaveLength(1);
    (confirmDialogs[0]!.props['onConfirm'] as () => void)();
    await harness.flush();

    expect(onDeletePage).toHaveBeenCalledWith(activePageId);
    expect(fakeEnv.getHash()).toBe(routeToHash('project'));
    expect(fakeEnv.confirm).not.toHaveBeenCalled();
    expect(fakeEnv.preventedRouteChanges).toEqual([false]);
  });
});

describe('D-6: useReadOnlyLock request sequence, error, and unmount guards', () => {
  const SAMPLE_LOCK: LockSnapshotView = {
    pid: 4242,
    host: 'workstation',
    startedAt: '2026-12-01T00:00:00.000Z',
    appVersion: '0.1.0',
    task: 'psb mcp',
  };

  function makeStateResult(
    base: StatePayload,
    lock: LockSnapshotView | null,
  ): ApiResult<StatePayload> {
    return {
      ok: true,
      value: {
        ...base,
        lock,
      },
    };
  }

  it('ignores stale out-of-order locked responses and handles rejected client.state() without unhandled rejections', async () => {
    const fakeEnv = installFakeWindow('#/media');
    cleanups.push(fakeEnv.restore);

    const baseClient = createClientFixture();
    const baseStateRes = await baseClient.state();
    expect(baseStateRes.ok).toBe(true);
    if (!baseStateRes.ok) {
      return;
    }

    const req1 = createDeferred<ApiResult<StatePayload>>();
    const req2 = createDeferred<ApiResult<StatePayload>>();
    const req3 = createDeferred<ApiResult<StatePayload>>();
    const req4 = createDeferred<ApiResult<StatePayload>>();
    const queue = [req1, req2, req3, req4];
    let callIdx = 0;

    const client: StudioClient = {
      ...baseClient,
      state: () => {
        const next = queue[callIdx];
        callIdx += 1;
        return next ? next.promise : Promise.resolve(makeStateResult(baseStateRes.value, null));
      },
    };

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    cleanups.push(() => {
      process.off('unhandledRejection', onUnhandled);
    });

    // Mount triggers req1 (will resolve late with stale lock).
    const harness = mountHarness(() => useReadOnlyLock(client, false));
    cleanups.push(harness.unmount);
    expect(callIdx).toBe(1);

    // Trigger newer sync (req2) via psb:state-changed, which resolves FIRST as unlocked.
    fakeEnv.target.dispatchEvent(new Event('psb:state-changed'));
    expect(callIdx).toBe(2);
    req2.resolve(makeStateResult(baseStateRes.value, null));
    await harness.flush();
    expect(harness.result().locked).toBe(false);
    expect(harness.result().lock).toBeNull();

    // Now stale req1 resolves with a lock -> must be ignored!
    req1.resolve(makeStateResult(baseStateRes.value, SAMPLE_LOCK));
    await harness.flush();
    expect(harness.result().locked).toBe(false);
    expect(harness.result().lock).toBeNull();

    // Rejected refreshLock (req3) returns null cleanly without throwing or unhandled rejection.
    const refreshPromise = harness.result().refreshLock();
    expect(callIdx).toBe(3);
    req3.reject(new Error('network down'));
    await expect(refreshPromise).resolves.toBeNull();

    // Rejected sync (req4) also settles silently.
    fakeEnv.target.dispatchEvent(new Event('psb:state-changed'));
    expect(callIdx).toBe(4);
    req4.reject(new Error('socket reset'));
    await harness.flush();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(unhandled).toEqual([]);
  });

  it('does not update state when refreshLock settles after unmount', async () => {
    const fakeEnv = installFakeWindow('#/media');
    cleanups.push(fakeEnv.restore);

    const baseClient = createClientFixture();
    const baseStateRes = await baseClient.state();
    expect(baseStateRes.ok).toBe(true);
    if (!baseStateRes.ok) {
      return;
    }

    const req1 = createDeferred<ApiResult<StatePayload>>();
    const req2 = createDeferred<ApiResult<StatePayload>>();
    let calls = 0;
    const client: StudioClient = {
      ...baseClient,
      state: () => {
        calls += 1;
        return calls === 1 ? req1.promise : req2.promise;
      },
    };

    const harness = mountHarness(() => useReadOnlyLock(client, false));
    const pendingRefresh = harness.result().refreshLock();
    harness.unmount();

    req1.resolve(makeStateResult(baseStateRes.value, SAMPLE_LOCK));
    req2.resolve(makeStateResult(baseStateRes.value, SAMPLE_LOCK));
    await expect(pendingRefresh).resolves.toBeNull();
    expect(harness.result().locked).toBe(false);
  });
});

describe('D-7: SettingsPage single keyboard handler across chapter tablists', () => {
  const SAMPLE_SITE: SiteView = {
    name: '临水映像',
    author: '林晚',
    favicon: null,
    basePath: '/',
    sourceLocale: 'zh-CN',
    locales: ['zh-CN'],
    footer: { 'zh-CN': '© 临水映像' },
  };

  it('disables keyboardNav on settingsNavFluid and advances exactly one chapter across both tablists', () => {
    const fakeEnv = installFakeWindow('#/settings');
    cleanups.push(fakeEnv.restore);

    const focusedIds: string[] = [];
    const fakeDoc = globalThis.document as unknown as {
      activeElement: unknown;
      getElementById: (id: string) => { focus: () => void; scrollIntoView?: () => void } | null;
    };
    fakeDoc.getElementById = (id: string) => ({
      focus: () => {
        focusedIds.push(id);
        fakeDoc.activeElement = { id };
      },
      scrollIntoView: () => undefined,
    });

    const harness = mountHarness(() =>
      SettingsPage({
        site: SAMPLE_SITE,
        schemaVersion: 2,
        client: createClientFixture(),
        onSave: () =>
          Promise.resolve({
            ok: true as const,
            value: { path: 'project.json', revision: 1, savedAt: '2026-12-01T00:00:00.000Z' },
          }),
      }),
    );
    cleanups.push(harness.unmount);

    // 1. settingsNavFluid must pass keyboardNav: false to FluidTabIndicator.
    const navList = findElements(
      harness.result(),
      (el) => el.type === 'div' && el.props['className'] === 'settings-nav-list',
    );
    expect(navList).toHaveLength(1);
    const fluidIndicators = findElements(navList[0], (el) => el.type === FluidTabIndicator);
    expect(fluidIndicators).toHaveLength(1);
    expect(fluidIndicators[0]?.props['keyboardNav']).toBe(false);

    // 2. Single ArrowDown from app tablist advances once to 'site' (first tab in the second tablist).
    const getTablists = () =>
      findElements(
        harness.result(),
        (el) => el.type === 'div' && el.props['className'] === 'settings-nav-group-tabs',
      );
    const [appTablist, siteTablist] = getTablists();
    expect(appTablist).toBeDefined();
    expect(siteTablist).toBeDefined();

    const preventDefault1 = vi.fn();
    (appTablist!.props['onKeyDown'] as (event: Record<string, unknown>) => void)({
      key: 'ArrowDown',
      defaultPrevented: false,
      target: { id: 'settings-tab-app' },
      preventDefault: preventDefault1,
    });
    harness.rerender();

    expect(preventDefault1).toHaveBeenCalledTimes(1);
    expect(focusedIds).toEqual(['settings-tab-site']);
    const selectedAfterFirst = findElements(
      harness.result(),
      (el) => el.type === 'button' && el.props['aria-selected'] === true,
    );
    expect(selectedAfterFirst[0]?.props['id']).toBe('settings-tab-site');

    // 3. When focus diverges from activeTab (e.g. focused on 'theme' while activeTab is 'site'),
    // ArrowDown advances relative to the focused tab -> 'protection' (not 'theme').
    const preventDefault2 = vi.fn();
    (getTablists()[1]!.props['onKeyDown'] as (event: Record<string, unknown>) => void)({
      key: 'ArrowDown',
      defaultPrevented: false,
      target: { id: 'settings-tab-theme' },
      preventDefault: preventDefault2,
    });
    harness.rerender();

    expect(preventDefault2).toHaveBeenCalledTimes(1);
    expect(focusedIds).toEqual(['settings-tab-site', 'settings-tab-protection']);

    // 4. Already defaultPrevented event is ignored cleanly.
    const preventDefault3 = vi.fn();
    (getTablists()[1]!.props['onKeyDown'] as (event: Record<string, unknown>) => void)({
      key: 'ArrowDown',
      defaultPrevented: true,
      target: { id: 'settings-tab-protection' },
      preventDefault: preventDefault3,
    });
    harness.rerender();
    expect(preventDefault3).not.toHaveBeenCalled();
    expect(focusedIds).toEqual(['settings-tab-site', 'settings-tab-protection']);
  });
});
