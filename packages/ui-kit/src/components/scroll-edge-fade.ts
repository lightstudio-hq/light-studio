/**
 * 动态滚动边缘平滑羽化工具（C-11 三级选择性羽化策略）。
 *
 * - 仅服务溢界滚动的 UI 菜单条（Tier A）与垂直滚动面板列表（Tier B），通过动态写入
 *   `data-fade-start="true"` 与 `data-fade-end="true"` 驱动 `tokens-bridge.css` 的
 *   `.psb-scroll-fade-x` / `.psb-scroll-fade-y` 4 节点三次 smoothstep `mask-image`；
 * - 滚到首尾或无溢出时自动清除对应边羽化，不残留半透明断层；
 * - SSR 零副作用；严禁对照片、灯箱、焦点裁切框、预览画框与输入框启用（Tier C 0px 锐利直边）。
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react';

export type ScrollEdgeAxis = 'x' | 'y';

export interface ScrollEdgeMetrics {
  readonly scrollPos: number;
  readonly scrollSize: number;
  readonly clientSize: number;
}

export interface ScrollEdgeFadeState {
  readonly hasStart: boolean;
  readonly hasEnd: boolean;
}

export interface UseScrollEdgeFadeOptions<T extends HTMLElement = HTMLDivElement> {
  readonly axis?: ScrollEdgeAxis | undefined;
  /** 外部已有 ref 时直接透传复用，无需合并双 ref。 */
  readonly ref?: RefObject<T | null> | undefined;
  /** 判定未到达首尾的像素阈值，默认 2px。 */
  readonly threshold?: number | undefined;
  readonly disabled?: boolean | undefined;
  /** 语言/数据长度等布局变化键，变化时立即重测首尾状态。 */
  readonly layoutKey?: string | undefined;
}

export interface ScrollEdgeFadeBindings<T extends HTMLElement = HTMLDivElement> {
  readonly ref: RefObject<T | null>;
  readonly className: 'psb-scroll-fade-x' | 'psb-scroll-fade-y';
  readonly refresh: () => void;
}

const DEFAULT_THRESHOLD_PX = 2;

export function computeScrollEdgeFade(
  metrics: ScrollEdgeMetrics,
  threshold = DEFAULT_THRESHOLD_PX,
): ScrollEdgeFadeState {
  if (
    !Number.isFinite(metrics.scrollPos) ||
    !Number.isFinite(metrics.scrollSize) ||
    !Number.isFinite(metrics.clientSize) ||
    metrics.clientSize <= 0 ||
    metrics.scrollSize <= 0
  ) {
    return { hasStart: false, hasEnd: false };
  }
  const safeThreshold = Number.isFinite(threshold) ? Math.max(0, threshold) : DEFAULT_THRESHOLD_PX;
  const overflow = metrics.scrollSize - metrics.clientSize;
  if (!Number.isFinite(overflow) || overflow <= safeThreshold) {
    return { hasStart: false, hasEnd: false };
  }
  const pos = Math.max(0, metrics.scrollPos);
  return {
    hasStart: pos > safeThreshold,
    hasEnd: pos < overflow - safeThreshold,
  };
}

function setOrRemoveFadeAttr(element: HTMLElement, name: string, active: boolean): void {
  const has = element.getAttribute(name) === 'true';
  if (active && !has) {
    element.setAttribute(name, 'true');
  } else if (!active && has) {
    element.removeAttribute(name);
  }
}

export function syncScrollEdgeFade(
  element: HTMLElement,
  axis: ScrollEdgeAxis = 'x',
  threshold = DEFAULT_THRESHOLD_PX,
): ScrollEdgeFadeState {
  const metrics: ScrollEdgeMetrics =
    axis === 'y'
      ? {
          scrollPos: element.scrollTop,
          scrollSize: element.scrollHeight,
          clientSize: element.clientHeight,
        }
      : {
          scrollPos: element.scrollLeft,
          scrollSize: element.scrollWidth,
          clientSize: element.clientWidth,
        };
  const next = computeScrollEdgeFade(metrics, threshold);
  setOrRemoveFadeAttr(element, 'data-fade-start', next.hasStart);
  setOrRemoveFadeAttr(element, 'data-fade-end', next.hasEnd);
  return next;
}

export function clearScrollEdgeFade(element: HTMLElement): void {
  element.removeAttribute('data-fade-start');
  element.removeAttribute('data-fade-end');
}

export function useScrollEdgeFade<T extends HTMLElement = HTMLDivElement>(
  options?: UseScrollEdgeFadeOptions<T>,
): ScrollEdgeFadeBindings<T> {
  const axis: ScrollEdgeAxis = options?.axis ?? 'x';
  const threshold = options?.threshold ?? DEFAULT_THRESHOLD_PX;
  const disabled = options?.disabled === true;
  const layoutKey = options?.layoutKey;
  const internalRef = useRef<T | null>(null);
  const targetRef = options?.ref ?? internalRef;

  const refresh = useCallback(() => {
    const el = targetRef.current;
    if (el === null) {
      return;
    }
    if (disabled) {
      clearScrollEdgeFade(el);
      return;
    }
    syncScrollEdgeFade(el, axis, threshold);
  }, [axis, disabled, targetRef, threshold]);

  useEffect(() => {
    const el = targetRef.current;
    if (el === null) {
      return undefined;
    }
    if (disabled) {
      clearScrollEdgeFade(el);
      return undefined;
    }

    let disposed = false;
    let rafId: number | null = null;
    const scheduleSync = () => {
      if (disposed || rafId !== null || typeof window === 'undefined') {
        return;
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!disposed) {
          syncScrollEdgeFade(el, axis, threshold);
        }
      });
    };

    const observeChildren = (obs: ResizeObserver) => {
      obs.disconnect();
      obs.observe(el);
      for (let i = 0; i < el.children.length; i += 1) {
        const child = el.children[i];
        if (child instanceof HTMLElement && !child.hasAttribute('data-fluid-indicator')) {
          obs.observe(child);
        }
      }
    };

    syncScrollEdgeFade(el, axis, threshold);
    el.addEventListener('scroll', scheduleSync, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleSync);
      observeChildren(resizeObserver);
    }

    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => {
        if (resizeObserver !== null) {
          observeChildren(resizeObserver);
        }
        scheduleSync();
      });
      mutationObserver.observe(el, { childList: true });
    }

    return () => {
      disposed = true;
      el.removeEventListener('scroll', scheduleSync);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      clearScrollEdgeFade(el);
    };
  }, [axis, disabled, layoutKey, targetRef, threshold]);

  return {
    ref: targetRef,
    className: axis === 'y' ? 'psb-scroll-fade-y' : 'psb-scroll-fade-x',
    refresh,
  };
}
