import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../../hooks/use-dialog-focus.js';

export interface ModalDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly titleId?: string;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly dataPsb?: string;
  readonly children: ReactNode;
}

export function ModalDialog(props: ModalDialogProps): ReactElement | null {
  const { open, onClose } = props;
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

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const content = (
    <div className="psb-dialog-portal tl-dialog-portal" data-theme={docTheme}>
      <div
        className="tl-modal-backdrop"
        onClick={(event) => {
          if (event.target === event.currentTarget) {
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
