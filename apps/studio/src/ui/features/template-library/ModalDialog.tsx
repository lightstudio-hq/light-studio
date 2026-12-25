import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ESCAPE_LAYER_PRIORITY, useEscapeLayer } from '@psb/ui-kit';
import { useDialogFocus } from '../../hooks/use-dialog-focus.js';

export interface ModalDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly dismissDisabled?: boolean;
  readonly titleId?: string;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly dataPsb?: string;
  readonly children: ReactNode;
}

export function ModalDialog(props: ModalDialogProps): ReactElement | null {
  const { open, onClose, dismissDisabled = false } = props;
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [docTheme, setDocTheme] = useState<'dark' | 'light'>(() =>
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-theme') === 'light'
      ? 'light'
      : 'dark',
  );

  useDialogFocus(surfaceRef, open);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const syncTheme = (): void => {
      setDocTheme(
        document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
      );
    };
    syncTheme();
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => {
      observer.disconnect();
    };
  }, [open]);

  useEscapeLayer(open, ESCAPE_LAYER_PRIORITY.modal, () => {
    if (!dismissDisabled) {
      onClose();
    }
    return true;
  });

  if (!open) return null;

  const content = (
    <div className="psb-dialog-portal tl-dialog-portal" data-theme={docTheme}>
      <div
        className="tl-modal-backdrop"
        onClick={(event) => {
          if (!dismissDisabled && event.target === event.currentTarget) {
            onClose();
          }
        }}
      >
        <div
          ref={surfaceRef}
          role="dialog"
          aria-modal="true"
          {...(props.titleId !== undefined ? { 'aria-labelledby': props.titleId } : {})}
          {...(props.ariaLabel !== undefined ? { 'aria-label': props.ariaLabel } : {})}
          {...(props.dataPsb !== undefined ? { 'data-psb': props.dataPsb } : {})}
          className={props.className ? `tl-modal-surface ${props.className}` : 'tl-modal-surface'}
          onClick={(event) => event.stopPropagation()}
        >
          {props.children}
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body !== null) {
    return createPortal(content, document.body);
  }
  return content;
}
