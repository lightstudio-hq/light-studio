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

import { CloseIcon } from './icons.js';

export interface DrawerProps {
  readonly open: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly id?: string | undefined;
}

export function Drawer(props: DrawerProps): ReactElement {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const { open, onClose } = props;
  const wasOpen = useRef(open);

  // 只有用户主动关闭才归还焦点；路由切换导致的收起不抢导航链接的焦点。
  const handleClose = useCallback((): void => {
    onClose();
    const target = previouslyFocused.current;
    previouslyFocused.current = null;
    if (target !== null && target.isConnected) {
      target.focus();
    }
  }, [onClose]);

  // 首次渲染就展开（如默认展开的诊断抽屉）不抢焦点；之后每次由关到开才进入抽屉。
  useEffect(() => {
    if (open && !wasOpen.current) {
      previouslyFocused.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      closeRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, handleClose]);

  return (
    <>
      <div
        className="psb-drawer-backdrop"
        data-psb="drawer-backdrop"
        aria-hidden="true"
        onClick={handleClose}
      />
      <aside
        aria-hidden={!open}
        aria-labelledby={titleId}
        className="psb-drawer"
        data-open={open ? 'true' : 'false'}
        data-psb="drawer"
        id={props.id}
        inert={!open}
        role="dialog"
      >
        <header className="psb-drawer-header">
          <h2 className="psb-drawer-title" id={titleId}>
            {props.title}
          </h2>
          <button
            aria-label={props.closeLabel}
            className="psb-drawer-close"
            data-psb="drawer-close"
            onClick={handleClose}
            ref={closeRef}
            type="button"
          >
            <CloseIcon size={15} />
          </button>
        </header>
        <div className="psb-drawer-body">{props.children}</div>
      </aside>
    </>
  );
}
