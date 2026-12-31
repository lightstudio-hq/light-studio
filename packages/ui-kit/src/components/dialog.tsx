/**
 * Dialog——通用居中模态对话框（基于 `@base-ui/react/dialog`）。
 *
 * 统一规范弹窗的头部（标题 + `<CloseIcon size={16} />` 关闭按钮）、稳定滚动内容区
 * （`scrollbar-gutter: stable`）与底部操作栏（次操作居左 / 主按钮固定最右，可选 `footerStart`
 * 承载左侧辅助或危险动作）。
 *
 * 已知边界同 `ConfirmDialog` / `SideDialog`：Portal 内容不进 `renderToStaticMarkup`，
 * 开态结构与回调接线由单测直接调组件断言元素树，见 `tests/unit/ui-kit/dialog.test.ts`。
 */
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import type { ReactElement, ReactNode } from 'react';

import {
  cancelIgnoredDialogEscape,
  cancelLockedDialogDismiss,
  shouldIgnoreDialogEscape,
} from './dialog-escape.js';
import { CloseIcon } from './icons.js';

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl';

export interface DialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly closeLabel?: string;
  readonly hideCloseButton?: boolean;
  readonly size?: DialogSize;
  /** 头部右侧、关闭按钮左侧的扩展槽（如计数或切换）。 */
  readonly headerExtra?: ReactNode;
  readonly children: ReactNode;
  /** 底部操作区主/次按钮（统一右对齐，唯一主按钮居最右）。 */
  readonly footer?: ReactNode;
  /** 底部操作区左侧辅助槽（如危险操作或状态提示），避免打乱右侧主次顺序。 */
  readonly footerStart?: ReactNode;
  /** 是否允许 Esc / 点背景关闭（默认 true；异步提交中可置 false）。 */
  readonly dismissible?: boolean;
  readonly className?: string;
  readonly bodyClassName?: string;
  readonly dataPsb?: string;
  readonly closeDataPsb?: string;
}

export function Dialog(props: DialogProps): ReactElement | null {
  const {
    open,
    onClose,
    title,
    description,
    closeLabel,
    hideCloseButton = false,
    size = 'md',
    headerExtra,
    children,
    footer,
    footerStart,
    dismissible = true,
    className,
    bodyClassName,
    dataPsb,
    closeDataPsb,
  } = props;

  if (!open) {
    return null;
  }

  const hasFooter = footer !== undefined || footerStart !== undefined;

  return (
    <BaseDialog.Root
      disablePointerDismissal={!dismissible}
      open={open}
      onOpenChange={(next, eventDetails) => {
        if (!next) {
          if (shouldIgnoreDialogEscape(eventDetails, 'dialog')) {
            cancelIgnoredDialogEscape(eventDetails);
            return;
          }
          if (!dismissible) {
            cancelLockedDialogDismiss(eventDetails);
            return;
          }
          onClose();
        }
      }}
    >
      <BaseDialog.Portal className="psb-dialog-portal">
        <BaseDialog.Backdrop className="psb-dialog-backdrop" data-psb="dialog-backdrop" />
        <BaseDialog.Popup
          className={className === undefined ? 'psb-dialog' : `psb-dialog ${className}`}
          data-psb={dataPsb ?? 'dialog'}
          data-size={size}
        >
          <header className="psb-dialog-header">
            <div className="psb-dialog-header-main">
              <BaseDialog.Title className="psb-dialog-title">{title}</BaseDialog.Title>
              {description === undefined ? null : (
                <BaseDialog.Description className="psb-dialog-description">
                  {description}
                </BaseDialog.Description>
              )}
            </div>
            {headerExtra !== undefined || !hideCloseButton ? (
              <div className="psb-dialog-header-actions">
                {headerExtra}
                {hideCloseButton ? null : (
                  <button
                    aria-label={closeLabel ?? 'Close'}
                    className="psb-dialog-close"
                    data-psb={closeDataPsb ?? 'dialog-close'}
                    disabled={!dismissible}
                    onClick={() => {
                      if (dismissible) {
                        onClose();
                      }
                    }}
                    type="button"
                  >
                    <CloseIcon size={16} />
                  </button>
                )}
              </div>
            ) : null}
          </header>
          <div
            className={
              bodyClassName === undefined ? 'psb-dialog-body' : `psb-dialog-body ${bodyClassName}`
            }
            data-psb="dialog-body"
          >
            {children}
          </div>
          {hasFooter ? (
            <footer
              className="psb-dialog-footer"
              data-has-start={footerStart === undefined ? undefined : 'true'}
              data-psb="dialog-footer"
            >
              {footerStart === undefined ? null : (
                <div className="psb-dialog-footer-start">{footerStart}</div>
              )}
              <div className="psb-dialog-footer-end">{footer}</div>
            </footer>
          ) : null}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
