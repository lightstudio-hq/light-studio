import { useState, type ReactElement } from 'react';
import { HEADING_GROUP_IDS, HEADING_PRESET_IDS, type HeadingGroupId } from '@psb/core-schema';
import { SideDialog, useFluidTabIndicator } from '@psb/ui-kit';
import {
  interpolate,
  pickText,
  resolveLocale,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import {
  HEADING_GROUPS,
  HEADING_PRESETS,
  headingPresetName,
  PRESET_BY_ID,
  renderHeadingThumbnailSvg,
} from './header-presets-catalog.js';

interface HeaderPickerLocaleCopy {
  readonly choosePreset: string;
  readonly dialogTitle: string;
  readonly close: string;
  readonly done: string;
  readonly presetGroupsAria: string;
  readonly allWithCount: string;
}

const HEADER_PICKER_TEXT: Readonly<Record<Locale, HeaderPickerLocaleCopy>> = {
  'zh-CN': {
    choosePreset: '选择样式',
    dialogTitle: '选择章头排版样式（32 套）',
    close: '关闭',
    done: '完成',
    presetGroupsAria: '章头分组',
    allWithCount: '全部 ({count})',
  },
  'zh-TW': {
    choosePreset: '選擇樣式',
    dialogTitle: '選擇章頭排版樣式（32 套）',
    close: '關閉',
    done: '完成',
    presetGroupsAria: '章頭分組',
    allWithCount: '全部 ({count})',
  },
  en: {
    choosePreset: 'Choose preset',
    dialogTitle: 'Choose header preset (32)',
    close: 'Close',
    done: 'Done',
    presetGroupsAria: 'Preset groups',
    allWithCount: 'All ({count})',
  },
  ja: {
    choosePreset: 'スタイルを選択',
    dialogTitle: 'ヘッダー組版スタイルを選択（32 種）',
    close: '閉じる',
    done: '完了',
    presetGroupsAria: 'スタイルグループ',
    allWithCount: 'すべて ({count})',
  },
};

export function HeaderPresetPicker(props: {
  readonly id?: string;
  readonly value: string | undefined;
  readonly allowedValues?: readonly string[];
  readonly locale: string;
  readonly uiLang?: Locale;
  readonly label?: string;
  readonly disabled?: boolean;
  readonly onChange: (presetId: string) => void;
}): ReactElement {
  useUiLanguage();
  const disabled = props.disabled === true;
  const lang = props.uiLang ?? resolveLocale(props.locale);
  const pt = pickText(HEADER_PICKER_TEXT, lang);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [prevDisabled, setPrevDisabled] = useState(disabled);
  if (prevDisabled !== disabled) {
    setPrevDisabled(disabled);
    if (disabled && dialogOpen) {
      setDialogOpen(false);
    }
  }
  const [activeGroup, setActiveGroup] = useState<HeadingGroupId | 'all'>('all');

  const allowedSet =
    props.allowedValues && props.allowedValues.length > 0 ? new Set(props.allowedValues) : null;
  const availablePresets = HEADING_PRESETS.filter(
    (preset) => allowedSet === null || allowedSet.has(preset.id),
  );
  const currentId =
    props.value && PRESET_BY_ID.has(props.value) ? props.value : HEADING_PRESET_IDS[6];
  const currentMeta = PRESET_BY_ID.get(currentId);
  const currentGroupMeta = HEADING_GROUPS.find((g) => g.id === currentMeta?.group);

  const visiblePresets =
    activeGroup === 'all'
      ? availablePresets
      : availablePresets.filter((preset) => preset.group === activeGroup);

  const groupTabsFluid = useFluidTabIndicator({
    mode: 'stretchy-pill',
    activeKey: activeGroup,
    disabled: !dialogOpen || disabled,
    layoutKey: `${dialogOpen ? '1' : '0'}:${lang}:${availablePresets.length}`,
  });

  return (
    <div className="psb-bi-heading-picker" data-psb="header-preset-picker">
      <div className="psb-bi-heading-preview-card">
        <div className="psb-bi-heading-thumb-box">{renderHeadingThumbnailSvg(currentId)}</div>
        <div className="psb-bi-heading-preview-meta">
          <strong className="psb-bi-heading-preview-name">
            {headingPresetName(currentId, lang)}
          </strong>
          {currentGroupMeta ? (
            <span className="psb-bi-heading-preview-group">
              {pickText(currentGroupMeta.names, lang)}
            </span>
          ) : null}
        </div>
        <button
          id={props.id}
          type="button"
          className="psb-button psb-button--sm"
          data-psb="header-preset-open"
          disabled={disabled}
          onClick={() => {
            if (!disabled) {
              setDialogOpen(true);
            }
          }}
        >
          {pt.choosePreset}
        </button>
      </div>

      <SideDialog
        open={dialogOpen && !disabled}
        onClose={() => setDialogOpen(false)}
        title={props.label ?? pt.dialogTitle}
        closeLabel={pt.close}
        className="psb-bi-heading-dialog"
        dataPsb="header-preset-dialog"
        footer={
          <button
            type="button"
            className="psb-button psb-button--primary psb-button--sm"
            onClick={() => setDialogOpen(false)}
          >
            {pt.done}
          </button>
        }
      >
        <div
          {...groupTabsFluid.railProps}
          className="psb-bi-heading-group-tabs"
          role="tablist"
          aria-label={pt.presetGroupsAria}
        >
          {groupTabsFluid.indicator}
          <button
            type="button"
            role="tab"
            className="psb-button psb-button--sm"
            aria-selected={activeGroup === 'all'}
            data-psb="header-group-all"
            onClick={() => setActiveGroup('all')}
          >
            {interpolate(pt.allWithCount, { count: availablePresets.length })}
          </button>
          {HEADING_GROUP_IDS.map((groupId) => {
            const meta = HEADING_GROUPS.find((g) => g.id === groupId)!;
            const count = availablePresets.filter((p) => p.group === groupId).length;
            return (
              <button
                key={groupId}
                type="button"
                role="tab"
                className="psb-button psb-button--sm"
                aria-selected={activeGroup === groupId}
                data-psb={`header-group-${groupId}`}
                onClick={() => setActiveGroup(groupId)}
              >
                {`${pickText(meta.names, lang)} (${count})`}
              </button>
            );
          })}
        </div>
        <div className="psb-bi-heading-grid" data-psb="header-preset-grid">
          {visiblePresets.map((preset) => {
            const selected = preset.id === currentId;
            return (
              <button
                key={preset.id}
                type="button"
                className="psb-bi-heading-card"
                aria-pressed={selected}
                data-psb={`header-preset-option-${preset.id}`}
                onClick={() => {
                  if (disabled) return;
                  props.onChange(preset.id);
                  setDialogOpen(false);
                }}
              >
                <div className="psb-bi-heading-thumb-box">
                  {renderHeadingThumbnailSvg(preset.id)}
                </div>
                <span className="psb-bi-heading-card-name">{pickText(preset.names, lang)}</span>
              </button>
            );
          })}
        </div>
      </SideDialog>
    </div>
  );
}
