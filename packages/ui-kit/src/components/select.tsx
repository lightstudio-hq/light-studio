/**
 * Select——基于 `@base-ui/react/select` 的暗房风格下拉选择器。
 *
 * 替代原生 `<select>`，提供统一的键盘导航、暗色弹层与选中指示；Portal
 * 挂载 `.psb-dialog-portal` 作用域以继承工作台角色变量。
 */
import { Select as BaseSelect } from '@base-ui/react/select';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';

import { CheckIcon, ChevronDownIcon } from './icons.js';

const EMPTY_VALUE_SENTINEL = '__psb_select_empty__';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
}

export interface SelectOptionGroup {
  readonly label: string;
  readonly options: readonly SelectOption[];
}

export interface SelectProps {
  readonly options: readonly SelectOption[];
  readonly groups?: readonly SelectOptionGroup[];
  readonly value?: string | null;
  readonly defaultValue?: string;
  readonly onValueChange?: (value: string) => void;
  readonly placeholder?: string;
  readonly label?: string;
  readonly ariaLabelledBy?: string;
  readonly ariaInvalid?: boolean;
  readonly title?: string;
  readonly id?: string;
  readonly name?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly size?: 'sm' | 'md';
  readonly variant?: 'field' | 'pill' | 'ghost';
  readonly className?: string;
  readonly dataPsb?: string;
  readonly dataTestId?: string;
}

function renderSelectOptionItem(
  option: SelectOption,
  dataPsb: string,
  encodeOptionValue: (raw: string) => string,
): ReactElement {
  return (
    <BaseSelect.Item
      className="psb-select-item"
      data-psb={`${dataPsb}-option`}
      data-value={option.value}
      disabled={option.disabled === true}
      key={option.value === '' ? EMPTY_VALUE_SENTINEL : option.value}
      value={encodeOptionValue(option.value)}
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
  );
}

export function Select(props: SelectProps): ReactElement {
  const {
    options,
    groups,
    value,
    defaultValue,
    onValueChange,
    placeholder = '请选择…',
    label,
    ariaLabelledBy,
    ariaInvalid,
    title,
    id,
    name,
    disabled = false,
    required = false,
    size = 'md',
    variant = 'field',
    className,
    dataPsb = 'select',
    dataTestId,
  } = props;

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);

  useIsomorphicLayoutEffect(() => {
    const dialog = triggerRef.current?.closest('dialog');
    setPortalContainer(dialog instanceof HTMLElement ? dialog : null);
  }, []);

  const allOptions = useMemo(
    () =>
      groups === undefined || groups.length === 0
        ? options
        : [...options, ...groups.flatMap((group) => group.options)],
    [options, groups],
  );
  const hasEmptyOption = useMemo(() => allOptions.some((item) => item.value === ''), [allOptions]);

  const encodeOptionValue = (raw: string): string =>
    hasEmptyOption && raw === '' ? EMPTY_VALUE_SENTINEL : raw;

  const encodeRootValue = (raw: string | null | undefined): string | null | undefined => {
    if (raw === undefined || raw === null) {
      return raw;
    }
    if (raw === '') {
      return hasEmptyOption ? EMPTY_VALUE_SENTINEL : null;
    }
    return raw;
  };

  const decodeValue = (raw: string): string => (raw === EMPTY_VALUE_SENTINEL ? '' : raw);

  const encodedValue = value !== undefined ? encodeRootValue(value) : undefined;
  const encodedDefaultValue =
    defaultValue !== undefined ? encodeRootValue(defaultValue) : undefined;
  const activeRawValue = value ?? defaultValue;
  const selectedOption = allOptions.find((item) => item.value === activeRawValue);

  return (
    <BaseSelect.Root
      disabled={disabled}
      modal={false}
      name={name}
      onValueChange={(nextValue) => {
        if (typeof nextValue === 'string') {
          onValueChange?.(decodeValue(nextValue));
        }
      }}
      required={required}
      {...(encodedValue !== undefined ? { value: encodedValue } : {})}
      {...(typeof encodedDefaultValue === 'string' ? { defaultValue: encodedDefaultValue } : {})}
    >
      <BaseSelect.Trigger
        aria-invalid={ariaInvalid === true ? true : undefined}
        aria-label={label}
        aria-labelledby={ariaLabelledBy}
        className={
          className === undefined ? 'psb-select-trigger' : `psb-select-trigger ${className}`
        }
        data-psb={dataPsb}
        data-size={size}
        data-testid={dataTestId}
        data-variant={variant}
        id={id}
        ref={triggerRef}
        title={title}
      >
        <BaseSelect.Value className="psb-select-value" placeholder={placeholder}>
          {(currentValue: unknown) => {
            const decoded =
              typeof currentValue === 'string' ? decodeValue(currentValue) : currentValue;
            const found =
              typeof decoded === 'string'
                ? allOptions.find((item) => item.value === decoded)
                : selectedOption;
            if (found === undefined) {
              if (typeof decoded === 'string' && decoded !== '') {
                return decoded;
              }
              return placeholder;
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
      <BaseSelect.Portal
        className="psb-dialog-portal"
        {...(portalContainer !== null ? { container: portalContainer } : {})}
      >
        <BaseSelect.Positioner
          alignItemWithTrigger={false}
          className="psb-select-positioner"
          sideOffset={6}
        >
          <BaseSelect.Popup className="psb-select-popup" data-psb={`${dataPsb}-popup`}>
            <BaseSelect.List>
              {options.map((option) => renderSelectOptionItem(option, dataPsb, encodeOptionValue))}
              {groups?.map((group) => (
                <BaseSelect.Group className="psb-select-group" key={group.label}>
                  <BaseSelect.GroupLabel className="psb-select-group-label">
                    {group.label}
                  </BaseSelect.GroupLabel>
                  {group.options.map((option) =>
                    renderSelectOptionItem(option, dataPsb, encodeOptionValue),
                  )}
                </BaseSelect.Group>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
