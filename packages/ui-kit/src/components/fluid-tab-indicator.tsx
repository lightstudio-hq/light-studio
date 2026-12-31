/**
 * 流体页签与墨滴开关指示器（`useFluidTabIndicator` Hook 与 `<FluidTabIndicator>` 声明式组件）。
 *
 * - SSR 零输出：服务端与客户端首次水合前严格返回 `null`，不产生任何内联 `style`、括号或 DOM 差异；
 *   CSS 静态高亮在无 `data-fluid-ready="true"` 时充当无闪烁兜底。
 * - 客户端 `useLayoutEffect` 首帧前同步落位（无飞入动画），并为容器打 `data-fluid-ready="true"`、
 *   为命中激活项打 `data-fluid-active="true"`，由 z-index:0 的 SVG 矢量层接管指示器，文字与图标保持 100% 锐利。
 * - rAF 循环直接写 SVG 属性（零 React 逐帧重渲染），双弹簧收敛后立即停止（静息 0% CPU）。
 * - 自动监听 `ResizeObserver`（容器与激活项）、`document.fonts.ready` 与 `prefers-reduced-motion: reduce`。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from 'react';

import {
  DEFAULT_FLUID_RADIUS,
  INK_DROP_COVER_THRESHOLD,
  SPRING_MAX_DT,
  computeIndicatorCoverage,
  createFluidSimulation,
  getFluidSimulationFrame,
  isFluidSimulationSettled,
  resolveOrientation,
  retargetFluidSimulation,
  snapFluidSimulation,
  stepFluidSimulation,
  type FluidAxis,
  type FluidOrientation,
  type FluidRect,
  type FluidRenderFrame,
  type FluidSimulationConfig,
  type FluidSimulationState,
  type FluidTabMode,
} from './fluid-motion-math.js';

export const DEFAULT_FLUID_ACTIVE_SELECTOR =
  '[data-active], [aria-selected="true"], [aria-pressed="true"], [aria-current="page"], [aria-current="true"], .is-active, .active';

export interface UseTablistKeyboardOptions {
  /** 未传时自动读取容器的 `aria-orientation`（默认 `'horizontal'`）。 */
  readonly orientation?: FluidOrientation | undefined;
  /** 可选自定义子项选择器；缺省优先匹配 `[role="tab"]` → `[aria-pressed]` / `[role="radio"]` → 按钮与链接。 */
  readonly itemSelector?: string | undefined;
  /** 方向键移动焦点时是否立即触发选中点击，默认 `true`。 */
  readonly activateOnFocus?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  /** `disabled` 的直观反向别名，传 `false` 时禁用监听。 */
  readonly enabled?: boolean | undefined;
}

/** 纯函数：根据当前索引、总数、按键与方向解析下一个目标索引（支持循环、Home/End 与水平 RTL）。 */
export function resolveTablistKeyTarget(
  currentIndex: number,
  count: number,
  key: string,
  orientation: FluidOrientation,
  direction: 'ltr' | 'rtl' = 'ltr',
): number | null {
  if (count <= 1 || currentIndex < 0 || currentIndex >= count) {
    return null;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return count - 1;
  }
  if (orientation === 'vertical') {
    if (key === 'ArrowDown') {
      return (currentIndex + 1) % count;
    }
    if (key === 'ArrowUp') {
      return (currentIndex - 1 + count) % count;
    }
    return null;
  }
  const forwardKey = direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
  const backwardKey = direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
  if (key === forwardKey) {
    return (currentIndex + 1) % count;
  }
  if (key === backwardKey) {
    return (currentIndex - 1 + count) % count;
  }
  return null;
}

function isEditableElement(node: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(node instanceof HTMLElement)) {
    return false;
  }
  const tag = node.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (node.isContentEditable) {
    return true;
  }
  const contentEditable = node.getAttribute('contenteditable');
  if (
    contentEditable === '' ||
    contentEditable === 'true' ||
    contentEditable === 'plaintext-only'
  ) {
    return true;
  }
  return (
    node.closest(
      '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
    ) !== null
  );
}

function resolveContainerDirection(container: HTMLElement): 'ltr' | 'rtl' {
  const dirAttr = container.closest('[dir]')?.getAttribute('dir')?.toLowerCase();
  if (dirAttr === 'rtl') {
    return 'rtl';
  }
  if (dirAttr === 'ltr') {
    return 'ltr';
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    return window.getComputedStyle(container).direction === 'rtl' ? 'rtl' : 'ltr';
  }
  return 'ltr';
}

function isInteractiveTabItem(element: HTMLElement): boolean {
  if (
    element.hasAttribute('data-fluid-indicator') ||
    element.hasAttribute('hidden') ||
    element.hasAttribute('disabled') ||
    element.getAttribute('aria-disabled') === 'true' ||
    element.hasAttribute('data-disabled') ||
    element.closest('[hidden], [inert]') !== null
  ) {
    return false;
  }
  if (
    typeof HTMLButtonElement !== 'undefined' &&
    element instanceof HTMLButtonElement &&
    element.disabled
  ) {
    return false;
  }
  return true;
}

function queryEnabledTabItems(container: HTMLElement, itemSelector?: string): HTMLElement[] {
  const tryQuery = (selector: string): HTMLElement[] => {
    try {
      const nodes = container.querySelectorAll<HTMLElement>(selector);
      const result: HTMLElement[] = [];
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i]!;
        if (isInteractiveTabItem(node)) {
          result.push(node);
        }
      }
      return result;
    } catch {
      return [];
    }
  };

  if (itemSelector !== undefined) {
    return tryQuery(itemSelector);
  }
  const roleTabs = tryQuery('[role="tab"]');
  if (roleTabs.length > 0) {
    return roleTabs;
  }
  const pressedOrRadio = tryQuery('button[aria-pressed], [role="radio"]');
  if (pressedOrRadio.length > 0) {
    return pressedOrRadio;
  }
  return tryQuery('button, a[href]');
}

/**
 * 通用页签/分段栏键盘方向键导航 Hook（A-15）：
 * - 支持水平 `ArrowLeft`/`ArrowRight`、垂直 `ArrowUp`/`ArrowDown`（尊重 `aria-orientation`）、`Home` 与 `End`；
 * - 尊重 `event.defaultPrevented`，与 Base UI `Tabs` 原生键盘处理零冲突；
 * - 仅在客户端 `useEffect` 挂载，SSR 零额外输出。
 */
export function useTablistKeyboard(
  containerRef: RefObject<HTMLElement | null>,
  options?: UseTablistKeyboardOptions,
): void {
  const orientation = options?.orientation;
  const itemSelector = options?.itemSelector;
  const activateOnFocus = options?.activateOnFocus !== false;
  const isDisabled = options?.disabled === true || options?.enabled === false;

  useEffect(() => {
    if (isDisabled) {
      return undefined;
    }
    const container = containerRef.current;
    if (container === null) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      if (
        event.key !== 'ArrowLeft' &&
        event.key !== 'ArrowRight' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'ArrowDown' &&
        event.key !== 'Home' &&
        event.key !== 'End'
      ) {
        return;
      }
      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
        return;
      }

      const resolvedOrientation: FluidOrientation =
        orientation ??
        (container.getAttribute('aria-orientation') === 'vertical' ? 'vertical' : 'horizontal');
      const items = queryEnabledTabItems(container, itemSelector);
      if (items.length <= 1) {
        return;
      }

      const active =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : event.target instanceof HTMLElement
            ? event.target
            : null;
      if (active === null) {
        return;
      }

      const currentIndex = items.findIndex((item) => item === active || item.contains(active));
      if (currentIndex < 0) {
        return;
      }

      const nextIndex = resolveTablistKeyTarget(
        currentIndex,
        items.length,
        event.key,
        resolvedOrientation,
        resolveContainerDirection(container),
      );
      if (nextIndex === null) {
        return;
      }

      event.preventDefault();
      if (nextIndex === currentIndex) {
        return;
      }

      const nextItem = items[nextIndex]!;
      nextItem.focus();
      if (
        activateOnFocus &&
        nextItem.getAttribute('aria-selected') !== 'true' &&
        nextItem.getAttribute('aria-pressed') !== 'true' &&
        nextItem.getAttribute('aria-current') !== 'page' &&
        nextItem.getAttribute('aria-current') !== 'true'
      ) {
        nextItem.click();
      }
    };

    container.addEventListener('keydown', handleKeyDown);
    return () => {
      container.removeEventListener('keydown', handleKeyDown);
    };
  }, [activateOnFocus, containerRef, isDisabled, itemSelector, orientation]);
}

export interface UseFluidTabIndicatorOptions {
  readonly mode: FluidTabMode;
  readonly activeKey: string;
  readonly orientation?: FluidOrientation | undefined;
  /** 便捷别名：`'x'` 等价 `'horizontal'`，`'y'` 等价 `'vertical'`。 */
  readonly axis?: FluidAxis | undefined;
  /** 在容器内定位激活项的 CSS 选择器；默认匹配常见 ARIA / data-active / .is-active。 */
  readonly activeSelector?: string | undefined;
  /** 指示器相对激活项边缘的内缩像素（px），默认 0。 */
  readonly inset?: number | undefined;
  /** 胶囊圆角上限（px）；未设时采用 Soft-Arc 默认 8px（不再回归 9999px 肥药丸）。 */
  readonly radius?: number | undefined;
  /** `stretchy-bar` 线条厚度（px），默认 3。 */
  readonly barHeight?: number | undefined;
  /** 长距离或纵向跨组跳转的最大额外拉长上限（px）；仍受 1.4× 物理上限约束。 */
  readonly maxStretchPx?: number | undefined;
  /** 布局变化键（如折叠侧栏、展开筛选项、切语言），变化时立即重测落位而不播放位移动画。 */
  readonly layoutKey?: string | undefined;
  /** 显式关闭流体指示器时传 `true`。 */
  readonly disabled?: boolean | undefined;
  /** 是否内置方向键/Home/End 键盘导航，默认 `true`。 */
  readonly keyboardNav?: boolean | undefined;
  readonly className?: string | undefined;
}

export interface FluidTabRailBindings<T extends HTMLElement = HTMLDivElement> {
  readonly containerRef: RefObject<T | null>;
  /** 仅在客户端完成首次有效 DOM 测量后为 `true`；SSR 下恒为 `false`。 */
  readonly isReady: boolean;
  /** 直接展开到页签容器上的属性：`ref`、`data-fluid-mode`、`data-fluid-ready`。 */
  readonly railProps: {
    readonly ref: RefObject<T | null>;
    readonly 'data-fluid-mode': FluidTabMode;
    readonly 'data-fluid-ready': 'true' | undefined;
  };
  /** `<svg aria-hidden="true" data-fluid-indicator="true" ... />`；SSR 下恒返回 `null`。 */
  readonly indicator: ReactElement | null;
}

export interface FluidTabIndicatorProps extends UseFluidTabIndicatorOptions {
  /** 已有外部容器 ref 时直接传入，无需改写容器 ref。 */
  readonly containerRef: RefObject<HTMLElement | null>;
  /** @internal 由 `useFluidTabIndicator` 同步就绪态使用。 */
  readonly onReadyChange?: ((ready: boolean) => void) | undefined;
  /** @internal 当外部 `railProps` 已托管 `data-fluid-mode` / `data-fluid-ready` 时避免重复写容器属性。 */
  readonly manageContainerAttributes?: boolean | undefined;
}

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function formatCoord(value: number): string {
  if (!Number.isFinite(value)) {
    return '0.00';
  }
  const normalized = Math.abs(value) < 0.005 ? 0 : value;
  return normalized.toFixed(2);
}

function findActiveElement(container: HTMLElement, selector: string): HTMLElement | null {
  try {
    const matched = container.querySelector<HTMLElement>(selector);
    if (matched !== null && !matched.hasAttribute('data-fluid-indicator')) {
      return matched;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 在容器 padding-box 滚动内容坐标系下测量激活元素矩形：
 * - 支持横向/纵向滚动容器（`+ scrollLeft / scrollTop`）；
 * - 自动扣除容器边框（`- clientLeft / clientTop`）；
 * - 抵消按钮按下瞬间的 `:active { transform: scale(0.97) }` 视觉微缩，防止点击时指示器抖动。
 */
function measureActiveRect(
  container: HTMLElement,
  activeEl: HTMLElement,
  inset: number,
): FluidRect | null {
  const cRect = container.getBoundingClientRect();
  const eRect = activeEl.getBoundingClientRect();
  if (eRect.width <= 0 || eRect.height <= 0) {
    return null;
  }

  const containerScaleX = container.offsetWidth > 0 ? cRect.width / container.offsetWidth : 1;
  const containerScaleY = container.offsetHeight > 0 ? cRect.height / container.offsetHeight : 1;
  const invScaleX = containerScaleX > 0.01 ? 1 / containerScaleX : 1;
  const invScaleY = containerScaleY > 0.01 ? 1 / containerScaleY : 1;

  const measuredW = eRect.width * invScaleX;
  const measuredH = eRect.height * invScaleY;
  const isPressScaled =
    activeEl.offsetWidth > 0 &&
    activeEl.offsetHeight > 0 &&
    (Math.abs(measuredW - activeEl.offsetWidth) > 1 ||
      Math.abs(measuredH - activeEl.offsetHeight) > 1);

  const width = isPressScaled ? activeEl.offsetWidth : measuredW;
  const height = isPressScaled ? activeEl.offsetHeight : measuredH;

  const centerX =
    (eRect.left + eRect.width / 2 - cRect.left) * invScaleX -
    container.clientLeft +
    container.scrollLeft;
  const centerY =
    (eRect.top + eRect.height / 2 - cRect.top) * invScaleY -
    container.clientTop +
    container.scrollTop;

  const safeInset = Number.isFinite(inset) ? Math.max(0, inset) : 0;
  return {
    x: centerX - width / 2 + safeInset,
    y: centerY - height / 2 + safeInset,
    width: Math.max(4, width - safeInset * 2),
    height: Math.max(4, height - safeInset * 2),
  };
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 声明式流体指示器组件：适合调用方已自行持有 `containerRef`（如 `ExpandableFacetRow`）的场景。
 * SSR 下严格返回 `null`。
 */
export function FluidTabIndicator(props: FluidTabIndicatorProps): ReactElement | null {
  const {
    containerRef,
    mode,
    activeKey,
    orientation: orientationProp,
    axis,
    activeSelector = DEFAULT_FLUID_ACTIVE_SELECTOR,
    inset = 0,
    radius: radiusProp,
    barHeight,
    maxStretchPx,
    layoutKey,
    disabled = false,
    keyboardNav = true,
    className,
    onReadyChange,
    manageContainerAttributes = true,
  } = props;

  const radius =
    radiusProp !== undefined
      ? radiusProp
      : mode === 'stretchy-bar'
        ? undefined
        : DEFAULT_FLUID_RADIUS;
  const orientation = resolveOrientation(orientationProp, axis);
  const [mounted, setMounted] = useState(false);

  useTablistKeyboard(containerRef, {
    orientation,
    disabled: disabled || keyboardNav === false,
  });

  const svgRef = useRef<SVGSVGElement | null>(null);
  const rectRef = useRef<SVGRectElement | null>(null);
  const pathRef = useRef<SVGPathElement | null>(null);

  const simRef = useRef<FluidSimulationState | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const reducedMotionRef = useRef<boolean>(false);
  const ownedModeAttrRef = useRef<boolean>(false);
  const lastReadyRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const prevTrackingRef = useRef<{
    readonly mode: FluidTabMode;
    readonly orientation: FluidOrientation;
    readonly layoutKey: string | undefined;
    readonly activeKey: string;
  } | null>(null);

  const onReadyChangeRef = useRef(onReadyChange);
  onReadyChangeRef.current = onReadyChange;

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = null;
    lastTsRef.current = null;
  }, []);

  useIsomorphicLayoutEffect(() => {
    unmountedRef.current = false;
    setMounted(true);
    return () => {
      unmountedRef.current = true;
      stopLoop();
    };
  }, [stopLoop]);

  const paintFrame = useCallback(
    (frame: FluidRenderFrame | null) => {
      const svg = svgRef.current;
      if (svg === null) {
        return;
      }
      if (frame === null) {
        svg.setAttribute('opacity', '0');
        pathRef.current?.setAttribute('d', '');
        if (rectRef.current !== null) {
          rectRef.current.setAttribute('width', '0');
          rectRef.current.setAttribute('height', '0');
        }
        return;
      }

      svg.setAttribute('opacity', formatCoord(frame.opacity ?? 1));
      if (frame.kind === 'path') {
        pathRef.current?.setAttribute('d', frame.d);
        return;
      }

      const rectEl = rectRef.current;
      if (rectEl === null) {
        return;
      }
      // `stretchy-pill` 含 1px 发丝描边：内缩 0.5px 让描边严格落在按钮盒内，1× DPI 零发虚。
      const strokeInset = mode === 'stretchy-pill' ? 0.5 : 0;
      const x = frame.rect.x + strokeInset;
      const y = frame.rect.y + strokeInset;
      const w = Math.max(1, frame.rect.width - strokeInset * 2);
      const h = Math.max(1, frame.rect.height - strokeInset * 2);
      const rx = Math.max(0, Math.min(frame.rect.rx - strokeInset, w / 2, h / 2));
      const ry = Math.max(0, Math.min(frame.rect.ry - strokeInset, w / 2, h / 2));

      rectEl.setAttribute('x', formatCoord(x));
      rectEl.setAttribute('y', formatCoord(y));
      rectEl.setAttribute('width', formatCoord(w));
      rectEl.setAttribute('height', formatCoord(h));
      rectEl.setAttribute('rx', formatCoord(rx));
      rectEl.setAttribute('ry', formatCoord(ry));
    },
    [mode],
  );

  const syncReady = useCallback((container: HTMLElement | null, ready: boolean) => {
    if (container !== null) {
      if (ready) {
        container.setAttribute('data-fluid-ready', 'true');
      } else {
        container.removeAttribute('data-fluid-ready');
      }
    }
    if (lastReadyRef.current !== ready) {
      lastReadyRef.current = ready;
      if (!unmountedRef.current) {
        onReadyChangeRef.current?.(ready);
      }
    }
  }, []);

  const syncCoveredAttr = useCallback((el: HTMLElement | null, covered: boolean) => {
    if (el === null) {
      return;
    }
    const isSet = el.getAttribute('data-fluid-covered') === 'true';
    if (covered && !isSet) {
      el.setAttribute('data-fluid-covered', 'true');
    } else if (!covered && isSet) {
      el.removeAttribute('data-fluid-covered');
    }
  }, []);

  const syncActiveAttr = useCallback(
    (container: HTMLElement | null, nextEl: HTMLElement | null) => {
      const prevEl = activeElRef.current;
      if (prevEl !== nextEl) {
        prevEl?.removeAttribute('data-fluid-active');
        prevEl?.removeAttribute('data-fluid-covered');
        activeElRef.current = nextEl;
      }
      if (container !== null) {
        const stale = container.querySelectorAll<HTMLElement>(
          '[data-fluid-active="true"], [data-fluid-covered="true"]',
        );
        for (let i = 0; i < stale.length; i += 1) {
          const node = stale[i]!;
          if (node !== nextEl) {
            node.removeAttribute('data-fluid-active');
            node.removeAttribute('data-fluid-covered');
          }
        }
      }
      if (nextEl !== null && nextEl.getAttribute('data-fluid-active') !== 'true') {
        nextEl.setAttribute('data-fluid-active', 'true');
      }
    },
    [],
  );

  const startLoop = useCallback(() => {
    if (rafRef.current !== null || unmountedRef.current || typeof window === 'undefined') {
      return;
    }
    lastTsRef.current = null;
    const tick = (now: number) => {
      if (unmountedRef.current) {
        rafRef.current = null;
        lastTsRef.current = null;
        return;
      }
      const sim = simRef.current;
      if (sim === null) {
        rafRef.current = null;
        lastTsRef.current = null;
        return;
      }
      const prevTs = lastTsRef.current;
      const validNow = Number.isFinite(now);
      lastTsRef.current = validNow ? now : prevTs;
      const rawDt = prevTs === null || !validNow ? 1 / 60 : (now - prevTs) / 1000;
      const dtSeconds = Number.isFinite(rawDt)
        ? Math.min(SPRING_MAX_DT, Math.max(0, rawDt))
        : 1 / 60;

      const nextSim = stepFluidSimulation(sim, dtSeconds);
      simRef.current = nextSim;
      const frame = getFluidSimulationFrame(nextSim);
      const settled = isFluidSimulationSettled(nextSim);
      paintFrame(frame);

      if (nextSim.mode === 'ink-drop') {
        const covered =
          settled || computeIndicatorCoverage(frame, nextSim.target) >= INK_DROP_COVER_THRESHOLD;
        syncCoveredAttr(activeElRef.current, covered);
      } else {
        syncCoveredAttr(activeElRef.current, true);
      }

      if (settled) {
        rafRef.current = null;
        lastTsRef.current = null;
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
  }, [paintFrame, syncCoveredAttr]);

  // 订阅 `prefers-reduced-motion: reduce` 动态变化：开启瞬间立即停止 rAF 并贴合目标。
  useIsomorphicLayoutEffect(() => {
    if (!mounted || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = mq.matches;

    const handleChange = (event: MediaQueryListEvent) => {
      if (unmountedRef.current) {
        return;
      }
      reducedMotionRef.current = event.matches;
      if (event.matches && simRef.current !== null) {
        stopLoop();
        const snapped = snapFluidSimulation(simRef.current, simRef.current.target);
        simRef.current = snapped;
        paintFrame(getFluidSimulationFrame(snapped));
        syncCoveredAttr(activeElRef.current, true);
      }
    };

    if (typeof mq.addEventListener !== 'function') {
      return undefined;
    }
    mq.addEventListener('change', handleChange);
    return () => {
      mq.removeEventListener('change', handleChange);
    };
  }, [mounted, paintFrame, stopLoop, syncCoveredAttr]);

  // 管理独立组件模式下的容器 `data-fluid-mode` 属性与卸载清理。
  useIsomorphicLayoutEffect(() => {
    if (!mounted || disabled) {
      return undefined;
    }
    const container = containerRef.current;
    if (container === null) {
      return undefined;
    }

    if (manageContainerAttributes) {
      if (!container.hasAttribute('data-fluid-mode')) {
        ownedModeAttrRef.current = true;
      }
      container.setAttribute('data-fluid-mode', mode);
    }

    return () => {
      stopLoop();
      syncActiveAttr(container, null);
      syncReady(container, false);
      if (manageContainerAttributes && ownedModeAttrRef.current) {
        container.removeAttribute('data-fluid-mode');
        ownedModeAttrRef.current = false;
      }
      simRef.current = null;
      prevTrackingRef.current = null;
    };
  }, [
    containerRef,
    disabled,
    manageContainerAttributes,
    mode,
    mounted,
    stopLoop,
    syncActiveAttr,
    syncReady,
  ]);

  // 核心驱动：测量激活项、首次同步落位、切换启动弹簧、监听 ResizeObserver 与字体加载。
  useIsomorphicLayoutEffect(() => {
    if (!mounted || disabled) {
      stopLoop();
      simRef.current = null;
      syncActiveAttr(containerRef.current, null);
      paintFrame(null);
      syncReady(containerRef.current, false);
      return undefined;
    }

    const container = containerRef.current;
    if (container === null) {
      return undefined;
    }

    reducedMotionRef.current = readReducedMotion();

    const simConfig: FluidSimulationConfig = {
      mode,
      orientation,
      radius,
      barHeight,
      maxStretchPx,
    };

    const applyMeasurement = (forceSnap: boolean) => {
      const activeEl = findActiveElement(container, activeSelector);
      const rect = activeEl !== null ? measureActiveRect(container, activeEl, inset) : null;

      if (activeEl === null || rect === null) {
        stopLoop();
        simRef.current = null;
        syncActiveAttr(container, null);
        paintFrame(null);
        syncReady(container, false);
        return null;
      }

      syncActiveAttr(container, activeEl);
      syncReady(container, true);

      const currentSim = simRef.current;
      const prev = prevTrackingRef.current;
      const shouldSnap =
        forceSnap ||
        currentSim === null ||
        reducedMotionRef.current ||
        prev === null ||
        prev.mode !== mode ||
        prev.orientation !== orientation ||
        prev.layoutKey !== layoutKey;

      prevTrackingRef.current = { mode, orientation, layoutKey, activeKey };

      if (shouldSnap || currentSim === null) {
        stopLoop();
        const snapped = createFluidSimulation(rect, simConfig);
        simRef.current = snapped;
        paintFrame(getFluidSimulationFrame(snapped));
        syncCoveredAttr(activeEl, true);
        return activeEl;
      }

      if (prev.activeKey !== activeKey) {
        const retargeted = retargetFluidSimulation(currentSim, rect, simConfig);
        simRef.current = retargeted;
        const frame = getFluidSimulationFrame(retargeted);
        const settled = isFluidSimulationSettled(retargeted);
        paintFrame(frame);
        if (retargeted.mode === 'ink-drop') {
          const covered =
            settled || computeIndicatorCoverage(frame, rect) >= INK_DROP_COVER_THRESHOLD;
          syncCoveredAttr(activeEl, covered);
        } else {
          syncCoveredAttr(activeEl, true);
        }
        if (settled) {
          stopLoop();
        } else {
          startLoop();
        }
        return activeEl;
      }

      if (rafRef.current !== null) {
        const retargeted = retargetFluidSimulation(currentSim, rect, simConfig);
        simRef.current = retargeted;
        if (isFluidSimulationSettled(retargeted)) {
          stopLoop();
          paintFrame(getFluidSimulationFrame(retargeted));
          syncCoveredAttr(activeEl, true);
        }
      } else {
        const snapped = createFluidSimulation(rect, simConfig);
        simRef.current = snapped;
        paintFrame(getFluidSimulationFrame(snapped));
        syncCoveredAttr(activeEl, true);
      }
      return activeEl;
    };

    const activeEl = applyMeasurement(false);

    let cancelled = false;
    let relayoutRaf: number | null = null;
    const handleRelayout = () => {
      if (cancelled || unmountedRef.current) {
        return;
      }
      const nextEl = findActiveElement(container, activeSelector);
      const nextRect = nextEl !== null ? measureActiveRect(container, nextEl, inset) : null;
      if (nextEl === null || nextRect === null) {
        stopLoop();
        simRef.current = null;
        syncActiveAttr(container, null);
        paintFrame(null);
        syncReady(container, false);
        return;
      }

      syncActiveAttr(container, nextEl);
      syncReady(container, true);

      if (simRef.current === null || rafRef.current === null || reducedMotionRef.current) {
        stopLoop();
        const snapped = createFluidSimulation(nextRect, simConfig);
        simRef.current = snapped;
        paintFrame(getFluidSimulationFrame(snapped));
        syncCoveredAttr(nextEl, true);
      } else {
        const retargeted = retargetFluidSimulation(simRef.current, nextRect, simConfig);
        simRef.current = retargeted;
        if (isFluidSimulationSettled(retargeted)) {
          stopLoop();
          paintFrame(getFluidSimulationFrame(retargeted));
          syncCoveredAttr(nextEl, true);
        }
      }
    };

    const scheduleRelayout = () => {
      if (cancelled || relayoutRaf !== null || typeof window === 'undefined') {
        return;
      }
      relayoutRaf = window.requestAnimationFrame(() => {
        relayoutRaf = null;
        handleRelayout();
      });
    };

    const observeRailNodes = (obs: ResizeObserver, currentActive: HTMLElement | null) => {
      obs.disconnect();
      obs.observe(container);
      // 同步监听全部直接子项，相邻兄弟标签文案/计数变宽时 <=1px 即刻重校（A-07）
      for (let i = 0; i < container.children.length; i += 1) {
        const child = container.children[i];
        if (child instanceof HTMLElement && !child.hasAttribute('data-fluid-indicator')) {
          obs.observe(child);
        }
      }
      if (currentActive !== null && currentActive !== container) {
        obs.observe(currentActive);
      }
    };

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        handleRelayout();
      });
      observeRailNodes(observer, activeEl);
    }

    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver((records) => {
        let shouldReobserve = false;
        let hasRelevantChange = false;
        for (let i = 0; i < records.length; i += 1) {
          const rec = records[i]!;
          const target = rec.target;
          if (
            target instanceof Element &&
            (target.hasAttribute('data-fluid-indicator') ||
              target.closest('[data-fluid-indicator="true"]') !== null)
          ) {
            continue;
          }
          hasRelevantChange = true;
          if (rec.type === 'childList') {
            shouldReobserve = true;
          }
        }
        if (!hasRelevantChange) {
          return;
        }
        if (shouldReobserve && observer !== null) {
          observeRailNodes(observer, findActiveElement(container, activeSelector));
        }
        scheduleRelayout();
      });
      mutationObserver.observe(container, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    if (typeof document !== 'undefined' && document.fonts?.ready !== undefined) {
      void document.fonts.ready.then(
        () => {
          handleRelayout();
        },
        () => undefined,
      );
    }

    return () => {
      cancelled = true;
      if (relayoutRaf !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(relayoutRaf);
      }
      observer?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [
    activeKey,
    activeSelector,
    barHeight,
    containerRef,
    disabled,
    inset,
    layoutKey,
    maxStretchPx,
    mode,
    mounted,
    orientation,
    paintFrame,
    radius,
    startLoop,
    stopLoop,
    syncActiveAttr,
    syncCoveredAttr,
    syncReady,
  ]);

  if (!mounted || disabled) {
    return null;
  }

  const svgClassName =
    className === undefined ? 'psb-fluid-indicator' : `psb-fluid-indicator ${className}`;

  return (
    <svg
      aria-hidden="true"
      className={svgClassName}
      data-fluid-indicator="true"
      data-fluid-mode={mode}
      focusable="false"
      opacity="0"
      ref={svgRef}
    >
      {mode === 'ink-drop' ? (
        <path className="psb-fluid-indicator-shape" d="" ref={pathRef} />
      ) : (
        <rect
          className="psb-fluid-indicator-shape"
          height="0"
          ref={rectRef}
          rx="0"
          ry="0"
          width="0"
          x="0"
          y="0"
        />
      )}
    </svg>
  );
}

/**
 * 流体页签/分段切换 Hook：返回 `containerRef`、`isReady`、`railProps` 与 `indicator`。
 * - SSR 阶段 `isReady === false`、`indicator === null`、`railProps['data-fluid-ready'] === undefined`。
 */
export function useFluidTabIndicator<T extends HTMLElement = HTMLDivElement>(
  options: UseFluidTabIndicatorOptions,
): FluidTabRailBindings<T> {
  const containerRef = useRef<T | null>(null);
  const [mounted, setMounted] = useState(false);
  const [isReady, setIsReady] = useState(false);

  useIsomorphicLayoutEffect(() => {
    setMounted(true);
  }, []);

  const handleReadyChange = useCallback((ready: boolean) => {
    setIsReady(ready);
  }, []);

  const disabled = options.disabled === true;

  // `disabled` 切换为 true 时卸载 `<FluidTabIndicator>`；其卸载清理不会回调 `onReadyChange(false)`，
  // 因此这里同步归零 `isReady`，防止重新启用时残留过期的 `data-fluid-ready="true"` 隐藏静态回退高亮。
  useIsomorphicLayoutEffect(() => {
    if (disabled) {
      setIsReady(false);
    }
  }, [disabled]);

  const indicator =
    !mounted || disabled ? null : (
      <FluidTabIndicator
        activeKey={options.activeKey}
        activeSelector={options.activeSelector}
        axis={options.axis}
        barHeight={options.barHeight}
        className={options.className}
        containerRef={containerRef}
        disabled={disabled}
        inset={options.inset}
        keyboardNav={options.keyboardNav}
        layoutKey={options.layoutKey}
        manageContainerAttributes={false}
        maxStretchPx={options.maxStretchPx}
        mode={options.mode}
        onReadyChange={handleReadyChange}
        orientation={options.orientation}
        radius={options.radius}
      />
    );

  return {
    containerRef,
    isReady: !disabled && isReady,
    railProps: {
      ref: containerRef,
      'data-fluid-mode': options.mode,
      'data-fluid-ready': !disabled && isReady ? 'true' : undefined,
    },
    indicator,
  };
}
