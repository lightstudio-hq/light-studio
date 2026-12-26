/**
 * SegmentedControl——紧凑的分段选择（预览设备、视图密度这类二到四选一）。
 *
 * 用一组 `aria-pressed` 按钮而不是伪装成 radio：键盘走原生 Tab / Enter / Space，
 * 不引入第二套方向键行为；当前段由 `value` 决定，回调只报新值。
 */
import type { ReactElement } from 'react';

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
}

export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>): ReactElement {
  const disabled = props.disabled === true;
  return (
    <div
      className="psb-segmented"
      data-psb="segmented-control"
      role="group"
      aria-label={props.label}
    >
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
