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
  SPRING_MAX_DT,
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
  /** 胶囊圆角上限（px）；未设时为全圆角 `h / 2`。 */
  readonly radius?: number | undefined;
  /** `stretchy-bar` 线条厚度（px），默认 3。 */
  readonly barHeight?: number | undefined;
  /** 长距离或纵向跨组跳转的最大额外拉长上限（px）；未设时按自然弹簧物理伸缩。 */
  readonly maxStretchPx?: number | undefined;
  /** 布局变化键（如折叠侧栏、展开筛选项、切语言），变化时立即重测落位而不播放位移动画。 */
  readonly layoutKey?: string | undefined;
  /** 显式关闭流体指示器时传 `true`。 */
  readonly disabled?: boolean | undefined;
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

  const safeInset = Math.max(0, inset);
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
    radius,
    barHeight,
    maxStretchPx,
    layoutKey,
    disabled = false,
    className,
    onReadyChange,
    manageContainerAttributes = true,
  } = props;

  const orientation = resolveOrientation(orientationProp, axis);
  const [mounted, setMounted] = useState(false);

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
  const prevTrackingRef = useRef<{
    readonly mode: FluidTabMode;
    readonly orientation: FluidOrientation;
    readonly layoutKey: string | undefined;
    readonly activeKey: string;
  } | null>(null);

  const onReadyChangeRef = useRef(onReadyChange);
  onReadyChangeRef.current = onReadyChange;

  useIsomorphicLayoutEffect(() => {
    setMounted(true);
  }, []);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = null;
    lastTsRef.current = null;
  }, []);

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

      svg.setAttribute('opacity', '1');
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
      onReadyChangeRef.current?.(ready);
    }
  }, []);

  const syncActiveAttr = useCallback((nextEl: HTMLElement | null) => {
    const prevEl = activeElRef.current;
    if (prevEl !== nextEl) {
      prevEl?.removeAttribute('data-fluid-active');
      activeElRef.current = nextEl;
    }
    if (nextEl !== null && nextEl.getAttribute('data-fluid-active') !== 'true') {
      nextEl.setAttribute('data-fluid-active', 'true');
    }
  }, []);

  const startLoop = useCallback(() => {
    if (rafRef.current !== null || typeof window === 'undefined') {
      return;
    }
    lastTsRef.current = null;
    const tick = (now: number) => {
      const sim = simRef.current;
      if (sim === null) {
        rafRef.current = null;
        lastTsRef.current = null;
        return;
      }
      const prevTs = lastTsRef.current;
      lastTsRef.current = now;
      const dtSeconds =
        prevTs === null ? 1 / 60 : Math.min(SPRING_MAX_DT, Math.max(0, (now - prevTs) / 1000));

      const nextSim = stepFluidSimulation(sim, dtSeconds);
      simRef.current = nextSim;
      paintFrame(getFluidSimulationFrame(nextSim));

      if (isFluidSimulationSettled(nextSim)) {
        rafRef.current = null;
        lastTsRef.current = null;
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
  }, [paintFrame]);

  // 订阅 `prefers-reduced-motion: reduce` 动态变化：开启瞬间立即停止 rAF 并贴合目标。
  useIsomorphicLayoutEffect(() => {
    if (!mounted || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = mq.matches;

    const handleChange = (event: MediaQueryListEvent) => {
      reducedMotionRef.current = event.matches;
      if (event.matches && simRef.current !== null) {
        stopLoop();
        const snapped = snapFluidSimulation(simRef.current, simRef.current.target);
        simRef.current = snapped;
        paintFrame(getFluidSimulationFrame(snapped));
      }
    };

    mq.addEventListener('change', handleChange);
    return () => {
      mq.removeEventListener('change', handleChange);
    };
  }, [mounted, paintFrame, stopLoop]);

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
      syncActiveAttr(null);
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
      syncActiveAttr(null);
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
        syncActiveAttr(null);
        paintFrame(null);
        syncReady(container, false);
        return null;
      }

      syncActiveAttr(activeEl);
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
        return activeEl;
      }

      if (prev.activeKey !== activeKey) {
        const retargeted = retargetFluidSimulation(currentSim, rect, simConfig);
        simRef.current = retargeted;
        paintFrame(getFluidSimulationFrame(retargeted));
        if (!isFluidSimulationSettled(retargeted)) {
          startLoop();
        }
        return activeEl;
      }

      if (rafRef.current !== null) {
        simRef.current = retargetFluidSimulation(currentSim, rect, simConfig);
      } else {
        const snapped = createFluidSimulation(rect, simConfig);
        simRef.current = snapped;
        paintFrame(getFluidSimulationFrame(snapped));
      }
      return activeEl;
    };

    const activeEl = applyMeasurement(false);

    let cancelled = false;
    const handleRelayout = () => {
      if (cancelled) {
        return;
      }
      const nextEl = findActiveElement(container, activeSelector);
      const nextRect = nextEl !== null ? measureActiveRect(container, nextEl, inset) : null;
      if (nextEl === null || nextRect === null) {
        stopLoop();
        simRef.current = null;
        syncActiveAttr(null);
        paintFrame(null);
        syncReady(container, false);
        return;
      }

      syncActiveAttr(nextEl);
      syncReady(container, true);

      if (simRef.current === null || rafRef.current === null || reducedMotionRef.current) {
        stopLoop();
        const snapped = createFluidSimulation(nextRect, simConfig);
        simRef.current = snapped;
        paintFrame(getFluidSimulationFrame(snapped));
      } else {
        simRef.current = retargetFluidSimulation(simRef.current, nextRect, simConfig);
      }
    };

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        handleRelayout();
      });
      observer.observe(container);
      if (activeEl !== null && activeEl !== container) {
        observer.observe(activeEl);
      }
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
      observer?.disconnect();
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
