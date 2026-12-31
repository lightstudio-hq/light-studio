/**
 * Drawer——诊断抽屉（推挤 / 覆盖两态由 CSS 断点切换，组件只负责开合语义）。
 *
 * - 由关到开时焦点进抽屉（关闭按钮），关闭时还给打开前的元素；
 * - Esc 关闭；推挤式不拦主区，覆盖式由遮罩阻断并点击关闭；
 * - 标题由 `aria-labelledby` 关联，抽屉本身是 `role="dialog"`；
 * - 覆盖态的遮罩是纯装饰（`aria-hidden`），点击等同关闭。
 */
import type { ReactElement, ReactNode } from 'react';
import { useCallback, useEffect, useId, useRef } from 'react';

import { ESCAPE_LAYER_PRIORITY, useEscapeLayer } from './escape-stack.js';

import { CloseIcon } from './icons.js';

export interface DrawerProps {
  readonly open: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly headerExtra?: ReactNode;
  /** 底部操作栏（主按钮居最右）。 */
  readonly footer?: ReactNode;
  /** 底部操作栏左侧辅助/危险动作槽位。 */
  readonly footerStart?: ReactNode;
  readonly className?: string;
  readonly id?: string | undefined;
}

export function Drawer(props: DrawerProps): ReactElement {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const startedInsideRef = useRef<boolean>(false);
  const { open, onClose } = props;
  const wasOpen = useRef(open);

  // 只有用户主动关闭才归还焦点；路由切换导致的收起不抢导航链接的焦点。
  const handleClose = useCallback((): void => {
    if (!open) {
      return;
    }
    onClose();
    const target = previouslyFocused.current;
    previouslyFocused.current = null;
    if (target !== null && target.isConnected) {
      target.focus();
    }
  }, [onClose, open]);

  // 首次渲染就展开（如默认展开的诊断抽屉）不抢焦点；之后每次由关到开才进入抽屉。
  useEffect(() => {
    if (open && !wasOpen.current) {
      previouslyFocused.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      closeRef.current?.focus();
    } else if (!open) {
      previouslyFocused.current = null;
      startedInsideRef.current = false;
    }
    wasOpen.current = open;
  }, [open]);

  // 防止在抽屉内点击或拖出窗口释放（pointercancel / blur / 未触发遮罩 click）残留 startedInsideRef=true，
  // 导致下一次有效遮罩点击被误吞。
  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      return undefined;
    }
    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    const clearPendingReset = (): void => {
      if (resetTimer !== null) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
    };
    const scheduleReset = (): void => {
      if (!startedInsideRef.current) {
        return;
      }
      clearPendingReset();
      resetTimer = setTimeout(() => {
        resetTimer = null;
        startedInsideRef.current = false;
      }, 0);
    };
    const resetImmediately = (): void => {
      clearPendingReset();
      startedInsideRef.current = false;
    };
    window.addEventListener('pointerup', scheduleReset, true);
    window.addEventListener('mouseup', scheduleReset, true);
    window.addEventListener('pointercancel', resetImmediately, true);
    window.addEventListener('blur', resetImmediately);
    return () => {
      clearPendingReset();
      window.removeEventListener('pointerup', scheduleReset, true);
      window.removeEventListener('mouseup', scheduleReset, true);
      window.removeEventListener('pointercancel', resetImmediately, true);
      window.removeEventListener('blur', resetImmediately);
    };
  }, [open]);

  useEscapeLayer(open, ESCAPE_LAYER_PRIORITY.drawer, () => {
    handleClose();
    return true;
  });

  return (
    <>
      <div
        className="psb-drawer-backdrop"
        data-psb="drawer-backdrop"
        aria-hidden="true"
        onMouseDown={() => {
          startedInsideRef.current = false;
        }}
        onPointerDown={() => {
          startedInsideRef.current = false;
        }}
        onClick={() => {
          if (startedInsideRef.current) {
            startedInsideRef.current = false;
            return;
          }
          handleClose();
        }}
      />
      <aside
        aria-hidden={!open}
        aria-labelledby={titleId}
        className={props.className === undefined ? 'psb-drawer' : `psb-drawer ${props.className}`}
        data-open={open ? 'true' : 'false'}
        data-psb="drawer"
        id={props.id}
        inert={!open}
        onMouseDownCapture={() => {
          startedInsideRef.current = true;
        }}
        onPointerDownCapture={() => {
          startedInsideRef.current = true;
        }}
        role="dialog"
      >
        <header className="psb-drawer-header">
          <h2 className="psb-drawer-title" id={titleId}>
            {props.title}
          </h2>
          <div className="psb-drawer-header-actions">
            {props.headerExtra}
            <button
              aria-label={props.closeLabel}
              className="psb-drawer-close"
              data-psb="drawer-close"
              onClick={handleClose}
              ref={closeRef}
              type="button"
            >
              <CloseIcon size={16} />
            </button>
          </div>
        </header>
        <div className="psb-drawer-body">{props.children}</div>
        {props.footer !== undefined || props.footerStart !== undefined ? (
          <footer
            className="psb-drawer-footer"
            data-has-start={props.footerStart === undefined ? undefined : 'true'}
            data-psb="drawer-footer"
          >
            {props.footerStart === undefined ? null : (
              <div className="psb-dialog-footer-start">{props.footerStart}</div>
            )}
            <div className="psb-dialog-footer-end">{props.footer}</div>
          </footer>
        ) : null}
      </aside>
    </>
  );
}
