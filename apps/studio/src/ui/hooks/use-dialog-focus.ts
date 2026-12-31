import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isInExternalSelectPopup(node: Element | null, root: HTMLElement): boolean {
  if (node === null || root.contains(node)) {
    return false;
  }
  return node.closest('[data-psb-select-popup="true"], [role="listbox"]') !== null;
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('disabled')) {
    return false;
  }
  if (el.hidden || el.closest('[hidden], [inert]') !== null) {
    return false;
  }
  if (el.closest('[hidden], [inert], [aria-hidden="true"]') !== null) {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    let cursor: HTMLElement | null = el;
    while (cursor !== null) {
      const style = window.getComputedStyle(cursor);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
      cursor = cursor.parentElement;
    }
  }
  return true;
}

function focusableElementsIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementVisible,
  );
}

function isInsideOrSelfDialog(element: HTMLElement, dialogEl: HTMLElement | null): boolean {
  if (dialogEl !== null && (element === dialogEl || dialogEl.contains(element))) {
    return true;
  }
  return element.tagName === 'DIALOG' && element.hasAttribute('open');
}

const activeDialogTraps: Array<RefObject<HTMLElement | null>> = [];

function isTopmostActiveTrap(target: RefObject<HTMLElement | null>): boolean {
  for (let i = activeDialogTraps.length - 1; i >= 0; i -= 1) {
    const candidate = activeDialogTraps[i];
    const el = candidate?.current ?? null;
    if (el !== null && el.isConnected) {
      return candidate === target;
    }
  }
  return false;
}

function canReceiveFocus(el: HTMLElement): boolean {
  return (
    el.isConnected &&
    !el.hasAttribute('disabled') &&
    el.closest('[hidden], [inert], [aria-hidden="true"]') === null &&
    isElementVisible(el)
  );
}

/**
 * 弹窗焦点管理：打开时记录触发元素并将焦点移入容器，拦截 Tab / Shift+Tab
 * 在最顶层活跃弹窗内循环（支持叠层弹框不互相抢焦，且不抢占外部 Select 弹层焦点），
 * 关闭或卸载时安全归还焦点。
 */
export function useDialogFocus(containerRef: RefObject<HTMLElement | null>, active: boolean): void {
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!active || typeof document === 'undefined') {
      openerRef.current = null;
      return;
    }
    const container = containerRef.current;
    if (openerRef.current === null) {
      const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (
        current !== null &&
        current !== document.body &&
        current !== document.documentElement &&
        (container === null || !container.contains(current))
      ) {
        openerRef.current = current;
      }
    }
    if (container !== null) {
      const focusables = focusableElementsIn(container);
      const initialTarget = focusables[0] ?? container;
      if (!container.contains(document.activeElement)) {
        if (initialTarget === container && !container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        initialTarget.focus();
      }
    }

    activeDialogTraps.push(containerRef);

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') {
        return;
      }
      if (!isTopmostActiveTrap(containerRef)) {
        return;
      }
      const root = containerRef.current;
      if (root === null) {
        return;
      }
      const current = document.activeElement;
      if (current instanceof Element && isInExternalSelectPopup(current, root)) {
        return;
      }
      const focusables = focusableElementsIn(root);
      if (focusables.length === 0) {
        event.preventDefault();
        if (!root.hasAttribute('tabindex')) {
          root.setAttribute('tabindex', '-1');
        }
        root.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey) {
        if (current === first || !root.contains(current)) {
          event.preventDefault();
          last.focus();
        }
      } else if (current === last || !root.contains(current)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const trapIdx = activeDialogTraps.lastIndexOf(containerRef);
      if (trapIdx >= 0) {
        activeDialogTraps.splice(trapIdx, 1);
      }
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener !== null && canReceiveFocus(opener)) {
        const current = document.activeElement;
        const focusStillInsideOrBody =
          current === null ||
          current === document.body ||
          current === document.documentElement ||
          (container !== null && container.contains(current));
        if (focusStillInsideOrBody) {
          opener.focus();
        }
      }
    };
  }, [active, containerRef]);
}

/**
 * 原生 `<dialog>` 关闭时归还触发元素焦点（供灯箱等已用 showModal 的组件复用）。
 *
 * - 在 `useLayoutEffect`（早于 `useEffect` 中的 `showModal()`）首次捕获触发元素，
 *   并在 React StrictMode 二次挂载时绝不用 `<dialog>` 或其内部节点覆盖原触发元素；
 * - 关闭/卸载后通过宏任务 + rAF 延迟归还焦点，避免 `<dialog open>` 退出 top-layer 前
 *   背景仍处于 inert 状态导致同步 `.focus()` 被浏览器忽略而掉回 `BODY`。
 */
export function useRestoreOpenerFocus(
  active: boolean,
  dialogRef?: RefObject<HTMLElement | null>,
): void {
  const openerRef = useRef<HTMLElement | null>(null);
  const activeInEffectRef = useRef(false);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRafRef = useRef<number | null>(null);

  useIsomorphicLayoutEffect(() => {
    if (!active || typeof document === 'undefined') {
      openerRef.current = null;
      return;
    }

    activeInEffectRef.current = true;
    if (pendingTimerRef.current !== null) {
      clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    if (pendingRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(pendingRafRef.current);
      pendingRafRef.current = null;
    }

    if (openerRef.current === null) {
      const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const dialogEl = dialogRef?.current ?? null;
      if (
        current !== null &&
        current !== document.body &&
        current !== document.documentElement &&
        !isInsideOrSelfDialog(current, dialogEl)
      ) {
        openerRef.current = current;
      }
    }

    return () => {
      activeInEffectRef.current = false;
      const opener = openerRef.current;
      if (opener === null) {
        return;
      }

      const tryFocusOpener = (): boolean => {
        if (activeInEffectRef.current) {
          return true;
        }
        const dialogEl = dialogRef?.current ?? null;
        if (dialogEl !== null && dialogEl.isConnected && dialogEl.hasAttribute('open')) {
          return false;
        }
        if (!canReceiveFocus(opener)) {
          openerRef.current = null;
          return true;
        }
        const current = document.activeElement;
        if (
          current !== null &&
          current !== document.body &&
          current !== document.documentElement &&
          current !== opener &&
          (dialogEl === null || !dialogEl.contains(current))
        ) {
          openerRef.current = null;
          return true;
        }
        opener.focus();
        if (document.activeElement === opener) {
          openerRef.current = null;
          return true;
        }
        return false;
      };

      pendingTimerRef.current = setTimeout(() => {
        pendingTimerRef.current = null;
        if (tryFocusOpener()) {
          return;
        }
        if (typeof requestAnimationFrame === 'function') {
          pendingRafRef.current = requestAnimationFrame(() => {
            pendingRafRef.current = null;
            tryFocusOpener();
            if (!activeInEffectRef.current) {
              openerRef.current = null;
            }
          });
        } else if (!activeInEffectRef.current) {
          openerRef.current = null;
        }
      }, 0);
    };
  }, [active, dialogRef]);
}
