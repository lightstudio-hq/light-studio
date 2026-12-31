/**
 * Base UI Dialog 系列弹层（Dialog / SideDialog / ConfirmDialog / Lightbox）的共享 Esc 协调保护。
 *
 * 根因：Base UI 1.9 的 `DialogInteractions` 不建 `FloatingTree`，其 `useDismiss` 在 `document`
 * 上注册的 `keydown` 监听早于内部打开的 `<Select>` / `<Menu>` / `<Tooltip>` 或后开的兄弟
 * `<ConfirmDialog>` / `<Lightbox>`，且不检查 `event.defaultPrevented` 或 Windows IME `keyCode === 229`。
 * 结果用户在弹窗内按 `Esc` 收起下拉框或提示气泡时，事件冒泡到 `document` 会连同父弹窗一起关掉。
 */

export type DialogEscapeTier = 'dialog' | 'confirm' | 'lightbox';

export interface DialogOpenChangeEventDetails {
  readonly reason?: string;
  readonly event?: Event;
  readonly cancel?: () => void;
  readonly allowPropagation?: () => void;
}

const HIGHER_POPUP_SELECTOR_BY_TIER: Readonly<Record<DialogEscapeTier, string>> = {
  dialog: [
    '.psb-select-popup[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-row-menu-list[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[role="listbox"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[role="menu"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-tooltip-popup[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-tooltip[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[data-psb="confirm-dialog"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[data-psb="lightbox"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
  ].join(', '),
  confirm: [
    '.psb-select-popup[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-row-menu-list[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[role="listbox"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[role="menu"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-tooltip-popup[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-tooltip[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[data-psb="lightbox"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
  ].join(', '),
  lightbox: [
    '.psb-select-popup[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-row-menu-list[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[role="listbox"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '[role="menu"][data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-tooltip-popup[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
    '.psb-tooltip[data-open]:not([data-closed]):not([data-ending-style]):not([hidden])',
  ].join(', '),
};

function isActiveOpenPopupElement(el: unknown): boolean {
  if (el === null || typeof el !== 'object') {
    return false;
  }
  const candidate = el as Partial<Element>;
  if (typeof candidate.hasAttribute === 'function') {
    if (
      candidate.hasAttribute('hidden') ||
      candidate.hasAttribute('inert') ||
      candidate.hasAttribute('data-closed') ||
      candidate.hasAttribute('data-ending-style')
    ) {
      return false;
    }
  }
  if (
    typeof candidate.closest === 'function' &&
    candidate.closest('[hidden], [data-closed], [data-ending-style], [inert]') !== null
  ) {
    return false;
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function' &&
    typeof Element !== 'undefined' &&
    el instanceof Element
  ) {
    try {
      let current: Element | null = el;
      while (current !== null) {
        const style = window.getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden') {
          return false;
        }
        current = current.parentElement;
      }
    } catch {
      // 非标准或已脱离文档的测试节点跳过样式计算
    }
  }
  return true;
}

function hasActiveHigherPopup(selector: string): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  if (typeof document.querySelectorAll === 'function') {
    const matches = document.querySelectorAll(selector);
    for (const el of matches) {
      if (isActiveOpenPopupElement(el)) {
        return true;
      }
    }
    return false;
  }
  if (typeof document.querySelector === 'function') {
    const match = document.querySelector(selector);
    return match !== null && isActiveOpenPopupElement(match);
  }
  return false;
}

/**
 * 判定当前 `onOpenChange(false, eventDetails)` 是否应让位给更高层浮层、IME 组字或已被内层消费的 `Escape`。
 * 返回 `true` 时调用方应 `eventDetails?.cancel?.()` 并直接返回（不调用 `preventDefault`，以便更高层继续消费）。
 */
export function shouldIgnoreDialogEscape(
  eventDetails: DialogOpenChangeEventDetails | undefined,
  tier: DialogEscapeTier,
): boolean {
  if (eventDetails?.reason !== 'escape-key') {
    return false;
  }
  const nativeEvent = eventDetails.event;
  if (nativeEvent !== undefined) {
    if (nativeEvent.defaultPrevented) {
      return true;
    }
    const maybeKeyEvent = nativeEvent as Partial<KeyboardEvent>;
    if (maybeKeyEvent.isComposing === true || maybeKeyEvent.keyCode === 229) {
      return true;
    }
  }
  if (hasActiveHigherPopup(HIGHER_POPUP_SELECTOR_BY_TIER[tier])) {
    return true;
  }
  return false;
}

/**
 * 当 `shouldIgnoreDialogEscape` 命中（更高层弹层、IME 组字或已被内层消费的 `Escape`）时调用：
 * 取消当前弹窗关闭并放行事件传播（`allowPropagation()`），防止 Base UI `useDismiss`
 * 仍调用 `event.stopPropagation()` 吞掉 IME 按键或阻断更高层监听。
 */
export function cancelIgnoredDialogEscape(
  eventDetails: DialogOpenChangeEventDetails | undefined,
): void {
  eventDetails?.cancel?.();
  eventDetails?.allowPropagation?.();
}

/**
 * 当不可关闭的模态框（`Dialog(dismissible=false)` / `ConfirmDialog(pending=true)`）拒绝关闭时，
 * 取消 Base UI 内部关闭转换，并在 `escape-key` 场景下消费该按键事件，防止下层兄弟对话框或 `escape-stack` 误关。
 */
export function cancelLockedDialogDismiss(
  eventDetails: DialogOpenChangeEventDetails | undefined,
): void {
  eventDetails?.cancel?.();
  if (eventDetails?.reason === 'escape-key') {
    eventDetails.event?.preventDefault?.();
  }
}
