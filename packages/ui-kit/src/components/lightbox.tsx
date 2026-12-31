/**
 * Lightbox——素材大图（灯箱）。
 *
 * 行为基元仍走 Base UI Dialog（焦点陷阱、Esc、背景点击关闭、aria）；
 * 左右方向键在这里补：首尾循环。监听必须挂在 Dialog.Popup 上——Base UI
 * 会在弹层对方向键 stopPropagation，挂在 document 冒泡阶段收不到。
 * `renderToStaticMarkup` 会丢弃 Portal 内容，因此开态结构由 e2e 断言。
 */
import { Dialog } from '@base-ui/react/dialog';
import type { ReactElement } from 'react';

import { cancelIgnoredDialogEscape, shouldIgnoreDialogEscape } from './dialog-escape.js';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from './icons.js';

export interface LightboxItem {
  readonly id: string;
  readonly title: string;
  readonly imageUrl: string | null;
  readonly caption?: string;
}

export interface LightboxProps {
  readonly open: boolean;
  readonly items: readonly LightboxItem[];
  readonly index: number;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
  readonly label: string;
  readonly closeLabel: string;
  readonly prevLabel: string;
  readonly nextLabel: string;
  readonly failedLabel?: string | undefined;
}

/** 首尾循环的下标；空列表或非有限输入回 0（调用方不渲染）。 */
export function lightboxIndex(index: number, delta: number, length: number): number {
  if (!Number.isFinite(length) || length <= 0) {
    return 0;
  }
  const safeLen = Math.trunc(length);
  if (safeLen <= 0) {
    return 0;
  }
  const safeIndex = Number.isFinite(index) ? Math.trunc(index) : 0;
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((safeIndex + safeDelta) % safeLen) + safeLen) % safeLen;
}

export function Lightbox(props: LightboxProps): ReactElement | null {
  const { open, items, index, onIndexChange, onClose } = props;

  if (!open || items.length === 0) {
    return null;
  }
  const safeIndex = Number.isFinite(index)
    ? Math.min(Math.max(Math.trunc(index), 0), items.length - 1)
    : 0;
  const current = items[safeIndex];
  if (current === undefined) {
    return null;
  }
  const trimmedImageUrl = typeof current.imageUrl === 'string' ? current.imageUrl.trim() : '';
  const imageUrl = trimmedImageUrl.length > 0 ? trimmedImageUrl : null;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, eventDetails) => {
        if (!next) {
          if (shouldIgnoreDialogEscape(eventDetails, 'lightbox')) {
            cancelIgnoredDialogEscape(eventDetails);
            return;
          }
          onClose();
        }
      }}
    >
      <Dialog.Portal className="psb-dialog-portal psb-lightbox-portal">
        <Dialog.Backdrop className="psb-lightbox-backdrop" data-psb="lightbox-backdrop" />
        <Dialog.Popup
          aria-label={props.label}
          className="psb-lightbox"
          data-psb="lightbox"
          onKeyDown={(event) => {
            if (
              event.defaultPrevented ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              event.nativeEvent?.isComposing === true ||
              event.nativeEvent?.keyCode === 229
            ) {
              return;
            }
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              onIndexChange(lightboxIndex(safeIndex, -1, items.length));
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              onIndexChange(lightboxIndex(safeIndex, 1, items.length));
            }
          }}
        >
          <div className="psb-lightbox-bar">
            <div className="psb-lightbox-heading">
              <Dialog.Title className="psb-lightbox-title">{current.title}</Dialog.Title>
              <span className="psb-lightbox-counter" data-psb="lightbox-counter">
                {safeIndex + 1} / {items.length}
              </span>
            </div>
            <button
              className="psb-button psb-button--subtle psb-button--sm"
              data-psb="lightbox-close"
              onClick={onClose}
              type="button"
            >
              <CloseIcon size={14} />
              <span>{props.closeLabel}</span>
            </button>
          </div>
          <div className="psb-lightbox-stage">
            <button
              aria-label={props.prevLabel}
              className="psb-lightbox-nav"
              data-psb="lightbox-prev"
              onClick={() => {
                onIndexChange(lightboxIndex(safeIndex, -1, items.length));
              }}
              type="button"
            >
              <ChevronLeftIcon size={20} />
            </button>
            {imageUrl === null ? (
              <p className="psb-lightbox-fallback">{props.failedLabel ?? current.title}</p>
            ) : (
              <img
                alt={current.title}
                className="psb-lightbox-image"
                src={imageUrl}
                data-psb="lightbox-image"
              />
            )}
            <button
              aria-label={props.nextLabel}
              className="psb-lightbox-nav"
              data-psb="lightbox-next"
              onClick={() => {
                onIndexChange(lightboxIndex(safeIndex, 1, items.length));
              }}
              type="button"
            >
              <ChevronRightIcon size={20} />
            </button>
          </div>
          {current.caption === undefined ? null : (
            <p className="psb-lightbox-caption">{current.caption}</p>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
