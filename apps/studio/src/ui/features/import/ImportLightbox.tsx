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
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ESCAPE_LAYER_PRIORITY,
  useEscapeLayer,
} from '@psb/ui-kit';

import { useSafeAssetImageUrl, useSafeImportThumbUrl } from '../library/use-safe-image.js';
import { isTextInputTarget } from '../media/culling-model.js';
import { useRestoreOpenerFocus } from '../../hooks/use-dialog-focus.js';

export interface ImportLightboxItem {
  readonly id: string;
  readonly name: string;
  readonly dimLabel: string;
  readonly formatLabel: string;
  readonly previewUrl?: string | null;
  readonly assetId?: string | null;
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
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointerDownInsideRef = useRef(false);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const needAssetPreview =
    (current.previewUrl === null || current.previewUrl === undefined) &&
    current.assetId !== null &&
    current.assetId !== undefined &&
    current.assetId !== '';
  const leasedAsset = useSafeAssetImageUrl(needAssetPreview ? current.assetId : null, 1440);
  const needImportHighRes =
    (current.previewUrl === null || current.previewUrl === undefined) &&
    !needAssetPreview &&
    current.thumbSha256 !== null &&
    current.thumbSha256 !== undefined &&
    current.thumbSha256 !== '';
  const leasedHighResThumb = useSafeImportThumbUrl(
    needImportHighRes ? current.thumbSha256 : null,
    1440,
  );
  const needFallbackThumb =
    needImportHighRes && (leasedHighResThumb === null || failedUrl === leasedHighResThumb);
  const leasedFallbackThumb = useSafeImportThumbUrl(needFallbackThumb ? current.thumbSha256 : null);
  const resolvedUrl =
    current.previewUrl ??
    leasedAsset ??
    (leasedHighResThumb !== null && failedUrl !== leasedHighResThumb
      ? leasedHighResThumb
      : leasedFallbackThumb);

  useRestoreOpenerFocus(true);
  useEscapeLayer(true, ESCAPE_LAYER_PRIORITY.modal, () => {
    onClose();
    return true;
  });

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const resetPointerDown = (): void => {
      pointerDownInsideRef.current = false;
    };
    window.addEventListener('blur', resetPointerDown);
    window.addEventListener('pointercancel', resetPointerDown);
    return () => {
      window.removeEventListener('blur', resetPointerDown);
      window.removeEventListener('pointercancel', resetPointerDown);
    };
  }, []);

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
    if (typeof document !== 'undefined' && !dialog.contains(document.activeElement)) {
      dialog.focus();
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
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const typing = isTextInputTarget(event.target);
    const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (!typing && !hasModifier && event.key === 'ArrowLeft') {
      event.preventDefault();
      stepPrev();
    } else if (!typing && !hasModifier && event.key === 'ArrowRight') {
      event.preventDefault();
      stepNext();
    }
  };

  const isBackdropSurface = (target: EventTarget | null): boolean =>
    target === dialogRef.current || target === stageRef.current;

  const handleBackdropPointerDown = (event: { readonly target: EventTarget | null }): void => {
    pointerDownInsideRef.current = !isBackdropSurface(event.target);
  };

  const handleBackdropClick = (event: MouseEvent<HTMLElement>): void => {
    if (event.target !== event.currentTarget) {
      return;
    }
    const startedInside = pointerDownInsideRef.current;
    pointerDownInsideRef.current = false;
    if (!startedInside && isBackdropSurface(event.target)) {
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
      onClose={(event) => {
        if (!event.currentTarget.open) {
          onClose();
        }
      }}
      onKeyDown={handleKeyDown}
      onMouseDown={handleBackdropPointerDown}
      onPointerCancel={() => {
        pointerDownInsideRef.current = false;
      }}
      onPointerDown={handleBackdropPointerDown}
      ref={dialogRef}
      tabIndex={-1}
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
      <div className="lb-stage" onClick={handleBackdropClick} ref={stageRef}>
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
