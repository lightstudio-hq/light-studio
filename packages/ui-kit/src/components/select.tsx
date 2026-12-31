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
  readonly group?: string;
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
  readonly ariaLabel?: string;
  readonly ariaDescribedBy?: string;
  readonly ariaHidden?: boolean;
  readonly ariaLabelledBy?: string;
  readonly ariaInvalid?: boolean;
  readonly invalid?: boolean;
  readonly tabIndex?: number;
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
  readonly testId?: string;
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
        <CheckIcon size={14} />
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
    placeholder = 'Select…',
    label,
    ariaLabel,
    ariaDescribedBy,
    ariaHidden,
    ariaLabelledBy,
    ariaInvalid,
    invalid = false,
    tabIndex,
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
    testId,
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
  const isInvalid = ariaInvalid === true || invalid === true;

  const hasInlineGroups = options.some(
    (item) => item.group !== undefined && item.group.trim().length > 0,
  );

  const renderFlatAndInlineGroupedOptions = (): ReactNode => {
    if (!hasInlineGroups) {
      return options.map((option) => renderSelectOptionItem(option, dataPsb, encodeOptionValue));
    }
    const ungrouped: SelectOption[] = [];
    const groupOrder: string[] = [];
    const grouped = new Map<string, SelectOption[]>();
    for (const option of options) {
      const normalizedGroup = option.group?.trim();
      if (normalizedGroup === undefined || normalizedGroup.length === 0) {
        ungrouped.push(option);
      } else {
        const list = grouped.get(normalizedGroup);
        if (list === undefined) {
          groupOrder.push(normalizedGroup);
          grouped.set(normalizedGroup, [option]);
        } else {
          list.push(option);
        }
      }
    }
    return (
      <>
        {ungrouped.map((option) => renderSelectOptionItem(option, dataPsb, encodeOptionValue))}
        {groupOrder.map((groupLabel) => (
          <BaseSelect.Group className="psb-select-group" key={groupLabel}>
            <BaseSelect.GroupLabel className="psb-select-group-label">
              {groupLabel}
            </BaseSelect.GroupLabel>
            {(grouped.get(groupLabel) ?? []).map((option) =>
              renderSelectOptionItem(option, dataPsb, encodeOptionValue),
            )}
          </BaseSelect.Group>
        ))}
      </>
    );
  };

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
        aria-describedby={ariaDescribedBy}
        aria-hidden={ariaHidden}
        aria-invalid={isInvalid ? true : undefined}
        aria-label={ariaLabel ?? label}
        aria-labelledby={ariaLabelledBy}
        className={
          className === undefined ? 'psb-select-trigger' : `psb-select-trigger ${className}`
        }
        data-psb={dataPsb}
        data-size={size}
        data-testid={dataTestId ?? testId}
        data-variant={variant}
        id={id}
        ref={triggerRef}
        tabIndex={tabIndex}
        title={title}
      >
        <BaseSelect.Value className="psb-select-value" placeholder={placeholder}>
          {(currentValue: unknown) => {
            if (typeof currentValue !== 'string') {
              return placeholder;
            }
            const decoded = decodeValue(currentValue);
            const found = allOptions.find((item) => item.value === decoded);
            if (found === undefined) {
              return decoded.length > 0 ? decoded : placeholder;
            }
            if (found.icon === undefined) {
              return <span className="psb-select-value-label">{found.label}</span>;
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
          <ChevronDownIcon size={14} />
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
          <BaseSelect.Popup
            className="psb-select-popup"
            data-psb={`${dataPsb}-popup`}
            data-psb-select-popup="true"
          >
            <BaseSelect.List>
              {renderFlatAndInlineGroupedOptions()}
              {groups?.map((group) => {
                const groupLabel = group.label.trim();
                if (groupLabel.length === 0) {
                  return group.options.map((option) =>
                    renderSelectOptionItem(option, dataPsb, encodeOptionValue),
                  );
                }
                return (
                  <BaseSelect.Group className="psb-select-group" key={groupLabel}>
                    <BaseSelect.GroupLabel className="psb-select-group-label">
                      {groupLabel}
                    </BaseSelect.GroupLabel>
                    {group.options.map((option) =>
                      renderSelectOptionItem(option, dataPsb, encodeOptionValue),
                    )}
                  </BaseSelect.Group>
                );
              })}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
