/**
 * Select——基于 `@base-ui/react/select` 的暗房风格下拉选择器。
 *
 * 替代原生 `<select>`，提供统一的键盘导航、暗色弹层与选中指示；Portal
 * 挂载 `.psb-dialog-portal` 作用域以继承工作台角色变量。
 */
import { Select as BaseSelect } from '@base-ui/react/select';
import type { ReactElement, ReactNode } from 'react';

import { CheckIcon, ChevronDownIcon } from './icons.js';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
}

export interface SelectProps {
  readonly options: readonly SelectOption[];
  readonly value?: string | null;
  readonly defaultValue?: string;
  readonly onValueChange?: (value: string) => void;
  readonly placeholder?: string;
  readonly label?: string;
  readonly id?: string;
  readonly name?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly size?: 'sm' | 'md';
  readonly className?: string;
  readonly dataPsb?: string;
}

export function Select(props: SelectProps): ReactElement {
  const {
    options,
    value,
    defaultValue,
    onValueChange,
    placeholder = '请选择…',
    label,
    id,
    name,
    disabled = false,
    required = false,
    size = 'md',
    className,
    dataPsb = 'select',
  } = props;

  const selectedOption = options.find((item) => item.value === (value ?? defaultValue));

  return (
    <BaseSelect.Root
      disabled={disabled}
      name={name}
      onValueChange={(nextValue) => {
        if (typeof nextValue === 'string') {
          onValueChange?.(nextValue);
        }
      }}
      required={required}
      {...(value !== undefined ? { value } : {})}
      {...(defaultValue !== undefined ? { defaultValue } : {})}
    >
      <BaseSelect.Trigger
        aria-label={label}
        className={
          className === undefined ? 'psb-select-trigger' : `psb-select-trigger ${className}`
        }
        data-psb={dataPsb}
        data-size={size}
        id={id}
      >
        <BaseSelect.Value className="psb-select-value" placeholder={placeholder}>
          {(currentValue: unknown) => {
            const found =
              typeof currentValue === 'string'
                ? options.find((item) => item.value === currentValue)
                : selectedOption;
            if (found === undefined) {
              return typeof currentValue === 'string' ? currentValue : placeholder;
            }
            if (found.icon === undefined) {
              return found.label;
            }
            return (
              <span className="psb-select-value-inner">
                <span aria-hidden="true" className="psb-select-option-icon">
                  {found.icon}
                </span>
                <span className="psb-select-value-label">{found.label}</span>
              </span>
            );
          }}
        </BaseSelect.Value>
        <BaseSelect.Icon className="psb-select-icon">
          <ChevronDownIcon size={13} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal className="psb-dialog-portal">
        <BaseSelect.Positioner className="psb-select-positioner" sideOffset={4}>
          <BaseSelect.Popup className="psb-select-popup" data-psb={`${dataPsb}-popup`}>
            <BaseSelect.List>
              {options.map((option) => (
                <BaseSelect.Item
                  className="psb-select-item"
                  data-psb={`${dataPsb}-option`}
                  data-value={option.value}
                  disabled={option.disabled === true}
                  key={option.value}
                  value={option.value}
                >
                  <span className="psb-select-item-main">
                    {option.icon === undefined ? null : (
                      <span aria-hidden="true" className="psb-select-option-icon">
                        {option.icon}
                      </span>
                    )}
                    <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                  </span>
                  <BaseSelect.ItemIndicator className="psb-select-item-indicator">
                    <CheckIcon size={13} />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
