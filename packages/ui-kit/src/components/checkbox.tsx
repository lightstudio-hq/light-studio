/**
 * Checkbox——基于 `@base-ui/react/checkbox` 的暗房复选框控件。
 */
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import type { ReactElement, ReactNode } from 'react';

import { CheckIcon, MinusIcon } from './icons.js';

export interface CheckboxProps {
  readonly checked?: boolean;
  readonly defaultChecked?: boolean;
  readonly indeterminate?: boolean;
  readonly onCheckedChange?: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly id?: string;
  readonly name?: string;
  readonly label?: ReactNode;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly dataPsb?: string;
}

export function Checkbox(props: CheckboxProps): ReactElement {
  const {
    checked,
    defaultChecked,
    indeterminate = false,
    onCheckedChange,
    disabled = false,
    id,
    name,
    label,
    ariaLabel,
    className,
    dataPsb = 'checkbox',
  } = props;

  const box = (
    <BaseCheckbox.Root
      aria-label={label === undefined ? ariaLabel : undefined}
      className={className === undefined ? 'psb-checkbox-root' : `psb-checkbox-root ${className}`}
      data-psb={dataPsb}
      disabled={disabled}
      id={id}
      indeterminate={indeterminate}
      name={name}
      onCheckedChange={(nextChecked) => {
        onCheckedChange?.(nextChecked);
      }}
      {...(checked !== undefined ? { checked } : {})}
      {...(defaultChecked !== undefined ? { defaultChecked } : {})}
    >
      <BaseCheckbox.Indicator className="psb-checkbox-indicator" keepMounted={false}>
        {indeterminate ? (
          <MinusIcon size={12} strokeWidth={2} />
        ) : (
          <CheckIcon size={12} strokeWidth={2} />
        )}
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );

  if (label === undefined) {
    return box;
  }

  return (
    <label className="psb-checkbox" data-disabled={disabled ? 'true' : undefined}>
      {box}
      <span className="psb-checkbox-label">{label}</span>
    </label>
  );
}
