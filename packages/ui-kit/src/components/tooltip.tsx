/**
 * Tooltip & TooltipProvider——基于 `@base-ui/react/tooltip` 的悬停/聚焦说明气泡。
 *
 * 使用 `Trigger render={props.children}` 直接把属性合到宿主按钮/链接上，避免产生
 * 嵌套 `<button>`；Portal 挂载 `.psb-dialog-portal` 作用域以继承暗房变量。
 */
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import type { ReactElement, ReactNode } from 'react';

export const DEFAULT_TOOLTIP_DELAY = 300;
export const DEFAULT_TOOLTIP_CLOSE_DELAY = 80;
export const DEFAULT_TOOLTIP_TIMEOUT = 400;

export interface TooltipProviderProps {
  readonly children: ReactNode;
  /** 首次悬停延迟（默认 300ms 防误触）；同组连续悬停在 `timeout` 窗口内 0ms 即时显示。 */
  readonly delay?: number;
  readonly closeDelay?: number;
  /** 上一个提示关闭后允许相邻提示 0ms 即时接续的窗口时长（默认 400ms）。 */
  readonly timeout?: number;
}

export function TooltipProvider(props: TooltipProviderProps): ReactElement {
  return (
    <BaseTooltip.Provider
      delay={props.delay ?? DEFAULT_TOOLTIP_DELAY}
      closeDelay={props.closeDelay ?? DEFAULT_TOOLTIP_CLOSE_DELAY}
      timeout={props.timeout ?? DEFAULT_TOOLTIP_TIMEOUT}
    >
      {props.children}
    </BaseTooltip.Provider>
  );
}

export interface TooltipProps {
  readonly content: ReactNode;
  readonly children: ReactElement;
  readonly side?: 'top' | 'bottom' | 'left' | 'right';
  readonly sideOffset?: number;
  readonly disabled?: boolean;
  readonly dataPsb?: string;
}

export function Tooltip(props: TooltipProps): ReactElement {
  const {
    content,
    children,
    side = 'bottom',
    sideOffset = 6,
    disabled = false,
    dataPsb = 'tooltip',
  } = props;

  if (
    disabled ||
    content === null ||
    content === undefined ||
    (typeof content === 'string' && content.trim().length === 0)
  ) {
    return children;
  }

  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal className="psb-dialog-portal">
        <BaseTooltip.Positioner
          className="psb-tooltip-positioner"
          side={side}
          sideOffset={sideOffset}
        >
          <BaseTooltip.Popup className="psb-tooltip-popup" data-psb={dataPsb}>
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
