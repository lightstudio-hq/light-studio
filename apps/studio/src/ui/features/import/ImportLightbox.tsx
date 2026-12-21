/**
 * 导入页全屏灯箱（1:1 对齐原型 `#lightbox` / `dialog.lightbox-dialog`）。
 *
 * - SSR 安全：仅在开启态且存在 `document` 时通过 `createPortal` 挂载到 `document.body`，
 *   `renderToStaticMarkup` 下安静返回 `null`。
 * - 支持左右方向键循环切换、Esc 与遮罩点击关闭，以及 RAW/HEIC 无浏览器直出图时的占位提示。
 */
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from '@psb/ui-kit';

import { useSafeImportThumbUrl } from '../library/use-safe-image.js';
import { useRestoreOpenerFocus } from '../../hooks/use-dialog-focus.js';

export interface ImportLightboxItem {
  readonly id: string;
  readonly name: string;
  readonly dimLabel: string;
  readonly formatLabel: string;
  readonly previewUrl?: string | null;
  readonly thumbSha256?: string | null;
}

export interface ImportLightboxLabels {
  readonly dialogAria: string;
  readonly closeAria: string;
  readonly prevAria: string;
  readonly nextAria: string;
  readonly noPreviewHint: string;
}

export interface ImportLightboxProps {
  readonly items: readonly ImportLightboxItem[];
  readonly index: number | null;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
  readonly labels: ImportLightboxLabels;
}

export function ImportLightbox(props: ImportLightboxProps): ReactElement | null {
  const { items, index } = props;
  if (index === null || items.length === 0 || typeof document === 'undefined') {
    return null;
  }
  const clamped = Math.min(Math.max(index, 0), items.length - 1);
  const current = items[clamped];
  if (current === undefined) {
    return null;
  }

  return createPortal(
    <ImportLightboxDialog
      current={current}
      index={clamped}
      labels={props.labels}
      onClose={props.onClose}
      onIndexChange={props.onIndexChange}
      total={items.length}
    />,
    document.body,
  );
}

function ImportLightboxDialog(props: {
  readonly current: ImportLightboxItem;
  readonly index: number;
  readonly total: number;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
  readonly labels: ImportLightboxLabels;
}): ReactElement {
  const { current, index, total, onIndexChange, onClose, labels } = props;
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const leasedThumb = useSafeImportThumbUrl(current.thumbSha256 ?? undefined);
  const resolvedUrl = current.previewUrl ?? leasedThumb;

  useRestoreOpenerFocus(true);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (!dialog.open && typeof dialog.showModal === 'function') {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
    }
  }, []);

  const stepPrev = (): void => {
    if (total > 1) {
      onIndexChange((index - 1 + total) % total);
    }
  };

  const stepNext = (): void => {
    if (total > 1) {
      onIndexChange((index + 1) % total);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDialogElement>): void => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepPrev();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepNext();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>): void => {
    if (event.target === dialogRef.current) {
      onClose();
    }
  };

  const showImage = resolvedUrl !== null && failedUrl !== resolvedUrl;

  return (
    <dialog
      aria-label={labels.dialogAria}
      className="lightbox-dialog"
      data-psb="lightbox"
      id="lightbox"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={handleBackdropClick}
      onKeyDown={handleKeyDown}
      ref={dialogRef}
    >
      <div className="lb-bar">
        <span className="num imp-lb-info" id="lb-info">
          {current.name} · {current.dimLabel} · {index + 1} / {total}
        </span>
        <button
          aria-label={labels.closeAria}
          className="icon-btn"
          data-psb="lightbox-close"
          id="lb-close"
          onClick={onClose}
          title={labels.closeAria}
          type="button"
        >
          <CloseIcon size={18} />
        </button>
      </div>
      <div className="lb-stage">
        {total > 1 ? (
          <button
            aria-label={labels.prevAria}
            className="icon-btn lb-arrow lb-prev"
            data-psb="lightbox-prev"
            id="lb-prev"
            onClick={stepPrev}
            title={labels.prevAria}
            type="button"
          >
            <ChevronLeftIcon size={20} />
          </button>
        ) : null}
        {showImage ? (
          <img
            alt={current.name}
            data-psb="lightbox-image"
            id="lb-img"
            onError={() => {
              setFailedUrl(resolvedUrl);
            }}
            src={resolvedUrl}
          />
        ) : (
          <div className="lb-fallback">
            <span className="imp-format-badge">{current.formatLabel}</span>
            <span>{labels.noPreviewHint}</span>
          </div>
        )}
        {total > 1 ? (
          <button
            aria-label={labels.nextAria}
            className="icon-btn lb-arrow lb-next"
            data-psb="lightbox-next"
            id="lb-next"
            onClick={stepNext}
            title={labels.nextAria}
            type="button"
          >
            <ChevronRightIcon size={20} />
          </button>
        ) : null}
      </div>
    </dialog>
  );
}
