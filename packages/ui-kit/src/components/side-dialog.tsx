/**
 * SideDialog——右侧滑入的模态抽屉（新建向导、后续取材器等表单型浮层）。
 *
 * 行为（焦点陷阱、Esc / 点背景关闭、焦点归还、aria）来自 `@base-ui/react/dialog`，
 * 与 ConfirmDialog 同一基元；`Popup` 必须在 `Portal` 里（Base UI 1.9 强制）。
 * 外观是自研的右贴边面板：480px（max-width 92vw）、全高、表面底色 + 左边框 +
 * 浮层阴影，窄屏（<900px）全宽；头部 48px 标题 + 关闭，内容区滚动，`footer`
 * 固定在底部（宿主放动作条）。
 *
 * 已知边界：Portal 内容不进 `renderToStaticMarkup` 输出（与 ConfirmDialog 同），
 * 开态结构由单测直接调组件断言元素树，见 `tests/unit/ui-kit/side-dialog.test.ts`。
 */
import { Dialog } from '@base-ui/react/dialog';
import type { ReactElement, ReactNode } from 'react';

import { cancelIgnoredDialogEscape, shouldIgnoreDialogEscape } from './dialog-escape.js';
import { CloseIcon } from './icons.js';

export interface SideDialogProps {
  readonly open: boolean;
  /** Esc / 点背景 / 点关闭都会归到这里（宿主负责翻转 `open`）。 */
  readonly onClose: () => void;
  readonly title: string;
  readonly closeLabel?: string;
  readonly headerExtra?: ReactNode;
  readonly children: ReactNode;
  /** 底部固定动作区（按钮条，主按钮居最右）；不给且无 `footerStart` 就不渲染底栏。 */
  readonly footer?: ReactNode;
  /** 底部左侧辅助/危险动作槽位，确保右侧主次按钮顺序稳定。 */
  readonly footerStart?: ReactNode;
  /** 追加到弹层根上的类（尺寸变体等）。 */
  readonly className?: string;
  /** 测试定位（默认 `side-dialog`）。 */
  readonly dataPsb?: string;
  /** 关闭按钮的测试定位（默认 `side-dialog-close`；宿主有专属钩子时覆盖）。 */
  readonly closeDataPsb?: string;
}

export function SideDialog(props: SideDialogProps): ReactElement | null {
  const {
    open,
    onClose,
    title,
    closeLabel,
    headerExtra,
    children,
    footer,
    footerStart,
    className,
    dataPsb,
    closeDataPsb,
  } = props;
  if (!open) {
    return null;
  }
  const hasFooter = footer !== undefined || footerStart !== undefined;
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, eventDetails) => {
        if (!next) {
          if (shouldIgnoreDialogEscape(eventDetails, 'dialog')) {
            cancelIgnoredDialogEscape(eventDetails);
            return;
          }
          onClose();
        }
      }}
    >
      <Dialog.Portal className="psb-dialog-portal">
        <Dialog.Backdrop className="psb-side-dialog-backdrop" data-psb="side-dialog-backdrop" />
        <Dialog.Popup
          className={className === undefined ? 'psb-side-dialog' : `psb-side-dialog ${className}`}
          data-psb={dataPsb ?? 'side-dialog'}
        >
          <header className="psb-side-dialog-header">
            <Dialog.Title className="psb-side-dialog-title">{title}</Dialog.Title>
            <div className="psb-side-dialog-header-actions">
              {headerExtra}
              <button
                aria-label={closeLabel ?? 'Close'}
                className="psb-button psb-button--subtle psb-button--sm psb-dialog-close"
                data-psb={closeDataPsb ?? 'side-dialog-close'}
                onClick={onClose}
                type="button"
              >
                <CloseIcon size={16} />
              </button>
            </div>
          </header>
          <div className="psb-side-dialog-body">{children}</div>
          {hasFooter ? (
            <footer
              className="psb-side-dialog-footer"
              data-has-start={footerStart === undefined ? undefined : 'true'}
            >
              {footerStart === undefined ? null : (
                <div className="psb-dialog-footer-start">{footerStart}</div>
              )}
              <div className="psb-dialog-footer-end">{footer}</div>
            </footer>
          ) : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
