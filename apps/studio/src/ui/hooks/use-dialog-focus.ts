import { useEffect, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function focusableElementsIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getAttribute('aria-hidden') !== 'true' && !el.hasAttribute('disabled'),
  );
}

/**
 * 弹窗焦点管理：打开时记录触发元素并将焦点移入容器，拦截 Tab / Shift+Tab
 * 在弹窗内循环，关闭或卸载时将焦点归还原触发元素。
 */
export function useDialogFocus(containerRef: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') {
      return;
    }
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const container = containerRef.current;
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

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') {
        return;
      }
      const root = containerRef.current;
      if (root === null) {
        return;
      }
      const focusables = focusableElementsIn(root);
      if (focusables.length === 0) {
        event.preventDefault();
        root.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const current = document.activeElement;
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
      if (opener !== null && opener.isConnected) {
        opener.focus();
      }
    };
  }, [active, containerRef]);
}

/**
 * 原生 `<dialog>` 关闭时归还触发元素焦点（供灯箱等已用 showModal 的组件复用）。
 */
export function useRestoreOpenerFocus(active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') {
      return;
    }
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (opener !== null && opener.isConnected) {
        opener.focus();
      }
    };
  }, [active]);
}
