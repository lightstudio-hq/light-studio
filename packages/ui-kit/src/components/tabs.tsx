/**
 * Tabs——基于 `@base-ui/react/tabs` 的页签切换组件。
 *
 * 支持 `underline`（默认 `stretchy-bar` 伸缩底线，适合设置/属性分区）与
 * `segmented`（默认 `ink-drop` 墨滴相连，适合紧凑分段切换）。
 */
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import { useState, type ReactElement, type ReactNode } from 'react';

import { DEFAULT_FLUID_RADIUS, type FluidTabMode } from './fluid-motion-math.js';
import { useFluidTabIndicator } from './fluid-tab-indicator.js';

export interface TabItem {
  readonly value: string;
  readonly label: ReactNode;
  readonly content?: ReactNode;
  readonly disabled?: boolean;
  readonly testId?: string;
}

export interface TabsProps {
  readonly items: readonly TabItem[];
  readonly value?: string;
  readonly defaultValue?: string;
  readonly onValueChange?: (value: string) => void;
  readonly label?: string;
  readonly variant?: 'underline' | 'segmented';
  readonly orientation?: 'horizontal' | 'vertical';
  readonly className?: string;
  readonly dataPsb?: string;
  /** 流体切换动效模式；默认 `underline` 用 `'stretchy-bar'`，`segmented` 用 `'ink-drop'`。 */
  readonly motionMode?: FluidTabMode;
}

export function Tabs(props: TabsProps): ReactElement {
  const {
    items,
    value,
    defaultValue,
    onValueChange,
    label,
    variant = 'underline',
    orientation = 'horizontal',
    className,
    dataPsb = 'tabs',
    motionMode,
  } = props;

  const resolvedDefaultValue =
    defaultValue ?? items.find((item) => item.disabled !== true)?.value ?? items[0]?.value;
  const [uncontrolledValue, setUncontrolledValue] = useState<string>(
    () => resolvedDefaultValue ?? '',
  );
  const activeKey = value ?? uncontrolledValue;
  const resolvedMode: FluidTabMode =
    motionMode ?? (variant === 'segmented' ? 'ink-drop' : 'stretchy-bar');
  const layoutKey = items
    .map((item) => {
      const labelKey =
        typeof item.label === 'string' || typeof item.label === 'number' ? String(item.label) : '';
      return `${item.value}:${labelKey}:${item.disabled === true ? '1' : '0'}`;
    })
    .join('|');

  const fluid = useFluidTabIndicator<HTMLDivElement>({
    mode: resolvedMode,
    activeKey,
    orientation,
    activeSelector: '[data-active], [aria-selected="true"]',
    radius: resolvedMode === 'stretchy-bar' ? undefined : DEFAULT_FLUID_RADIUS,
    layoutKey,
    // BaseTabs.List（CompositeRoot）已原生提供完整方向键/Home/End/循环/RTL/输入保护，禁用重复监听防止跳双格
    keyboardNav: false,
  });

  return (
    <BaseTabs.Root
      className={className === undefined ? 'psb-tabs' : `psb-tabs ${className}`}
      data-psb={dataPsb}
      data-variant={variant}
      onValueChange={(nextValue) => {
        if (typeof nextValue === 'string') {
          if (value === undefined) {
            setUncontrolledValue(nextValue);
          }
          onValueChange?.(nextValue);
        } else if (nextValue === null && value === undefined) {
          setUncontrolledValue('');
        }
      }}
      orientation={orientation}
      {...(value !== undefined ? { value } : {})}
      {...(value === undefined && resolvedDefaultValue !== undefined
        ? { defaultValue: resolvedDefaultValue }
        : defaultValue !== undefined
          ? { defaultValue }
          : {})}
    >
      <BaseTabs.List
        {...fluid.railProps}
        activateOnFocus
        aria-label={label}
        className="psb-tabs-list"
        data-psb={`${dataPsb}-list`}
        loopFocus
      >
        {fluid.indicator}
        {items.map((item) => (
          <BaseTabs.Tab
            className="psb-tabs-tab"
            data-psb={`${dataPsb}-tab`}
            data-testid={item.testId}
            disabled={item.disabled === true}
            key={item.value}
            value={item.value}
          >
            {item.label}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {items.map((item) =>
        item.content === undefined ? null : (
          <BaseTabs.Panel
            className="psb-tabs-panel"
            data-psb={`${dataPsb}-panel`}
            key={item.value}
            value={item.value}
          >
            {item.content}
          </BaseTabs.Panel>
        ),
      )}
    </BaseTabs.Root>
  );
}
