import type { ResolvedBlock } from '@psb/core-schema';

export function hasActiveScrollTransitions(blocks: readonly ResolvedBlock[]): boolean {
  return blocks.some(
    (block) =>
      block.state === 'ready' &&
      block.surface?.scrollTransition !== undefined &&
      block.surface.scrollTransition !== 'none',
  );
}

export const BLOCK_SCROLL_TRANSITION_SOURCE = String.raw`export function computeTransitionFrame(transitionId, progress, isMobile) {
  const p = Math.max(0, Math.min(1, Number(progress) || 0));
  if (p >= 1 || !transitionId || transitionId === 'none') {
    return { clipPath: '', transform: '', opacity: '', filter: '', settled: true };
  }
  switch (transitionId) {
    case 'stack-cover':
      return { clipPath: '', transform: 'translateY(' + Math.round((1 - p) * 60) + '%)', opacity: String((0.5 + 0.5 * p).toFixed(2)), filter: '', settled: false };
    case 'curtain-reveal':
      return { clipPath: 'inset(' + Math.round((1 - p) * 100) + '% 0 0 0)', transform: '', opacity: '1', filter: '', settled: false };
    case 'soft-glow':
      return { clipPath: '', transform: 'scale(' + (0.96 + 0.04 * p).toFixed(3) + ')', opacity: String(p.toFixed(2)), filter: isMobile ? '' : 'brightness(' + (0.75 + 0.25 * p).toFixed(2) + ')', settled: false };
    case 'micro-parallax':
      return { clipPath: '', transform: 'translateY(' + Math.round((1 - p) * 28) + 'px)', opacity: String((0.4 + 0.6 * p).toFixed(2)), filter: '', settled: false };
    case 'iris-open':
      return { clipPath: 'circle(' + Math.round(p * 85) + '% at 50% 50%)', transform: '', opacity: '1', filter: '', settled: false };
    case 'diagonal-blade':
      return { clipPath: 'polygon(0 0,' + Math.round(p * 130) + '% 0,' + Math.round(Math.max(0, p * 130 - 30)) + '% 100%,0 100%)', transform: '', opacity: '1', filter: '', settled: false };
    case 'louver-blinds':
      return { clipPath: 'inset(0 ' + Math.round((1 - p) * 45) + '% 0 0)', transform: isMobile ? '' : 'skewX(' + ((1 - p) * -4).toFixed(1) + 'deg)', opacity: String((0.3 + 0.7 * p).toFixed(2)), filter: '', settled: false };
    case 'split-doors': {
      const insetX = Math.round((1 - p) * 50);
      return { clipPath: 'inset(0 ' + insetX + '% 0 ' + insetX + '%)', transform: '', opacity: '1', filter: '', settled: false };
    }
    case 'focus-dissolve':
      return { clipPath: '', transform: 'scale(' + (1.04 - 0.04 * p).toFixed(3) + ')', opacity: String(p.toFixed(2)), filter: isMobile ? '' : 'blur(' + ((1 - p) * 6).toFixed(1) + 'px)', settled: false };
    case 'horizon-wash':
      return { clipPath: 'inset(0 0 ' + Math.round((1 - p) * 100) + '% 0)', transform: '', opacity: String((0.4 + 0.6 * p).toFixed(2)), filter: '', settled: false };
    case 'concentric-ripple':
      return { clipPath: 'ellipse(' + Math.round(20 + p * 80) + '% ' + Math.round(15 + p * 85) + '% at 50% 50%)', transform: '', opacity: '1', filter: '', settled: false };
    case 'prism-diamond': {
      const half = Math.round(p * 100);
      return { clipPath: 'polygon(50% ' + (50 - half) + '%,' + (50 + half) + '% 50%,50% ' + (50 + half) + '%,' + (50 - half) + '% 50%)', transform: '', opacity: '1', filter: '', settled: false };
    }
    case 'film-advance':
      return { clipPath: '', transform: 'translateX(' + Math.round((1 - p) * 75) + '%)', opacity: String((0.5 + 0.5 * p).toFixed(2)), filter: '', settled: false };
    default:
      return { clipPath: '', transform: '', opacity: '', filter: '', settled: true };
  }
}

export function clearTransitionStyles(el) {
  el.style.clipPath = '';
  el.style.transform = '';
  el.style.opacity = '';
  el.style.filter = '';
  el.style.position = '';
  el.style.top = '';
  el.style.bottom = '';
  el.style.zIndex = '';
}

export function initScrollTransitions(doc = typeof document !== 'undefined' ? document : undefined) {
  if (!doc) return () => {};
  const sections = [...doc.querySelectorAll('section[data-scroll-transition]')].filter(
    (el) => el.dataset.scrollTransition && el.dataset.scrollTransition !== 'none',
  );
  if (sections.length === 0) return () => {};

  const win = doc.defaultView || (typeof window !== 'undefined' ? window : undefined);
  const reduced = Boolean(win?.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const settle = (el) => {
    el.dataset.transitionState = 'settled';
    clearTransitionStyles(el);
  };
  if (reduced) {
    for (const el of sections) settle(el);
    return () => {};
  }

  let raf = 0;
  const lastShiftY = new WeakMap();
  const getLayoutViewportTop = (el, rect) => {
    if (el.offsetParent != null || (typeof el.offsetTop === 'number' && el.offsetTop > 0)) {
      let top = 0;
      let cur = el;
      while (cur) {
        top += cur.offsetTop || 0;
        cur = cur.offsetParent;
      }
      const scrollY = win?.scrollY || doc.documentElement?.scrollTop || 0;
      return top - scrollY;
    }
    return rect.top - (lastShiftY.get(el) || 0);
  };
  const estimateShiftY = (transform, height) => {
    if (!transform) return 0;
    const pxMatch = /translateY\((-?\d+(?:\.\d+)?)px\)/.exec(transform);
    if (pxMatch) return Number(pxMatch[1]) || 0;
    const pctMatch = /translateY\((-?\d+(?:\.\d+)?)%\)/.exec(transform);
    if (pctMatch) return ((Number(pctMatch[1]) || 0) / 100) * (height || 0);
    return 0;
  };
  const update = () => {
    raf = 0;
    const vh = Math.max(1, win?.innerHeight || doc.documentElement?.clientHeight || 800);
    const vw = win?.innerWidth || doc.documentElement?.clientWidth || 1280;
    const isMobile = vw <= 768;

    for (const el of sections) {
      const prev = el.previousElementSibling;
      const rect = el.getBoundingClientRect();
      const layoutTop = getLayoutViewportTop(el, rect);
      const rawProgress = (vh - layoutTop) / (vh * 0.72);
      const p = Math.max(0, Math.min(1, rawProgress));
      if (p >= 1) {
        lastShiftY.delete(el);
        settle(el);
        if (prev && prev.dataset && prev.dataset.transitionState === 'docking') {
          prev.dataset.transitionState = '';
          clearTransitionStyles(prev);
        }
        continue;
      }
      if (prev && prev.tagName === 'SECTION') {
        const prevRect = prev.getBoundingClientRect();
        if (prevRect.height > vh && prevRect.bottom <= vh && p > 0) {
          prev.dataset.transitionState = 'docking';
          prev.style.position = 'sticky';
          prev.style.top = Math.round(vh - prevRect.height) + 'px';
          prev.style.bottom = '';
          prev.style.zIndex = '1';
        } else if (prev.dataset.transitionState === 'docking') {
          prev.dataset.transitionState = '';
          clearTransitionStyles(prev);
        }
      }
      el.dataset.transitionState = 'entering';
      const frame = computeTransitionFrame(el.dataset.scrollTransition, p, isMobile);
      el.style.position = 'relative';
      el.style.clipPath = frame.clipPath;
      el.style.transform = frame.transform;
      el.style.opacity = frame.opacity;
      el.style.filter = frame.filter;
      el.style.zIndex = '2';
      lastShiftY.set(el, estimateShiftY(frame.transform, rect.height));
    }
  };

  const schedule = () => {
    if (!raf && win?.requestAnimationFrame) {
      raf = win.requestAnimationFrame(update);
    } else if (!raf) {
      update();
    }
  };

  update();
  win?.addEventListener('scroll', schedule, { passive: true });
  win?.addEventListener('resize', schedule, { passive: true });
  const cleanup = () => {
    if (raf && win?.cancelAnimationFrame) win.cancelAnimationFrame(raf);
    win?.removeEventListener('scroll', schedule);
    win?.removeEventListener('resize', schedule);
  };
  const onPageHide = (event) => {
    if (event && event.persisted) return;
    cleanup();
  };
  win?.addEventListener('pagehide', onPageHide);
  return () => {
    win?.removeEventListener('pagehide', onPageHide);
    cleanup();
  };
}

if (typeof document !== 'undefined') {
  initScrollTransitions(document);
}
`;
