/**
 * SegmentedControl——紧凑的分段选择（预览设备、视图密度这类二到四选一）。
 *
 * 用一组 `aria-pressed` 按钮而不是伪装成 radio：键盘走原生 Tab / Enter / Space，
 * 不引入第二套方向键行为；当前段由 `value` 决定，回调只报新值。
 * 默认附带 `10 | 墨滴相连`（`ink-drop`）流体指示器，SSR 下零输出、无闪烁回退。
 */
import type { ReactElement } from 'react';

import type { FluidTabMode } from './fluid-motion-math.js';
import { useFluidTabIndicator } from './fluid-tab-indicator.js';

export interface SegmentedControlOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export interface SegmentedControlProps<T extends string> {
  /** 按钮组的可访问名（不是可见标题）。 */
  readonly label: string;
  readonly value: T;
  readonly options: readonly SegmentedControlOption<T>[];
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
  /** 流体切换动效模式；默认 `'ink-drop'`（墨滴相连），也可指定 `'stretchy-pill'` 或 `'stretchy-bar'`。 */
  readonly motionMode?: FluidTabMode;
}

export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>): ReactElement {
  const disabled = props.disabled === true;
  const motionMode = props.motionMode ?? 'ink-drop';
  const fluid = useFluidTabIndicator<HTMLDivElement>({
    mode: motionMode,
    activeKey: props.value,
    activeSelector: '[aria-pressed="true"]',
  });

  return (
    <div
      {...fluid.railProps}
      className="psb-segmented"
      data-psb="segmented-control"
      role="group"
      aria-label={props.label}
    >
      {fluid.indicator}
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="psb-segmented-option"
          aria-pressed={props.value === option.value}
          disabled={disabled}
          onClick={() => {
            if (!disabled) {
              props.onChange(option.value);
            }
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
