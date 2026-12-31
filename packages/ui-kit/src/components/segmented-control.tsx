/**
 * SegmentedControl——紧凑的分段选择（预览设备、视图密度这类二到四选一）。
 *
 * 使用一组 `aria-pressed` 按钮，支持原生 Tab / Enter / Space 以及内置方向键
 * （ArrowLeft / ArrowRight / Home / End）切换；当前段由 `value` 决定，回调只报新值。
 * 默认附带 `10 | 墨滴相连`（`ink-drop`，Soft-Arc 8px 圆角）流体指示器，SSR 下零输出、无闪烁回退。
 */
import type { ReactElement, ReactNode } from 'react';

import { DEFAULT_FLUID_RADIUS, type FluidTabMode } from './fluid-motion-math.js';
import { useFluidTabIndicator } from './fluid-tab-indicator.js';

export interface SegmentedControlOption<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly dataPsb?: string;
  readonly ariaLabel?: string;
}

export interface SegmentedControlProps<T extends string> {
  /** 按钮组的可访问名（不是可见标题）。 */
  readonly label: string;
  readonly value: T;
  readonly options: readonly SegmentedControlOption<T>[];
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
  readonly size?: 'sm' | 'md';
  readonly fullWidth?: boolean;
  readonly className?: string;
  readonly dataPsb?: string;
  /** 流体切换动效模式；默认 `'ink-drop'`（墨滴相连），也可指定 `'stretchy-pill'` 或 `'stretchy-bar'`。 */
  readonly motionMode?: FluidTabMode;
}

export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>): ReactElement {
  const disabled = props.disabled === true;
  const motionMode = props.motionMode ?? 'ink-drop';
  const layoutKey = `${props.size ?? 'md'}:${props.fullWidth === true ? '1' : '0'}|${props.options
    .map((option) => {
      const labelKey =
        typeof option.label === 'string' || typeof option.label === 'number'
          ? String(option.label)
          : '';
      return `${option.value}:${labelKey}:${option.disabled === true ? '1' : '0'}`;
    })
    .join('|')}`;
  const fluid = useFluidTabIndicator<HTMLDivElement>({
    mode: motionMode,
    activeKey: props.value,
    activeSelector: '[aria-pressed="true"]',
    radius: motionMode === 'stretchy-bar' ? undefined : DEFAULT_FLUID_RADIUS,
    layoutKey,
    keyboardNav: !disabled,
  });

  return (
    <div
      {...fluid.railProps}
      className={
        props.className === undefined ? 'psb-segmented' : `psb-segmented ${props.className}`
      }
      data-full-width={props.fullWidth === true ? 'true' : undefined}
      data-psb={props.dataPsb ?? 'segmented-control'}
      data-size={props.size === 'sm' ? 'sm' : undefined}
      role="group"
      aria-label={props.label}
    >
      {fluid.indicator}
      {props.options.map((option) => {
        const optionDisabled = disabled || option.disabled === true;
        return (
          <button
            key={option.value}
            type="button"
            className="psb-segmented-option"
            aria-label={option.ariaLabel}
            aria-pressed={props.value === option.value}
            data-psb={option.dataPsb}
            disabled={optionDisabled}
            title={option.title}
            onClick={() => {
              if (!optionDisabled) {
                props.onChange(option.value);
              }
            }}
          >
            {option.icon === undefined ? null : (
              <span aria-hidden="true" className="psb-segmented-option-icon">
                {option.icon}
              </span>
            )}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
