import './block-inspector-stage4.css';
import '../../styles/culling-protection.css';
import { memo, useContext, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  BLOCK_CLICK_ACTIONS,
  SCROLL_TRANSITION_IDS,
  SURFACE_SEAM_IDS,
  SURFACE_SPACING_IDS,
  SURFACE_TONE_IDS,
  SURFACE_WIDTH_IDS,
  isSafeExternalUrl,
  type Binding,
  type BindingItemOverride,
  type BlockClickAction,
  type BlockSurface,
  type CollectionSortBy,
  type LinkRole,
  type LinkTarget,
  type PageHeadingMode,
  type PageLayout,
  type ScrollTransitionId,
  type SurfaceSeamId,
  type SurfaceSpacingId,
  type SurfaceToneId,
  type SurfaceWidthId,
} from '@psb/core-schema';
import { pickLocalizedText } from '@psb/i18n';
import {
  Checkbox,
  ChevronRightIcon,
  SegmentedControl,
  Select,
  SideDialog,
  Switch,
  Tabs,
} from '@psb/ui-kit';
import { messages, pickText, useUiLanguage, type Locale } from '../../app/messages.js';
import type { StudioClient } from '../../data/client.js';
import { StudioClientContext } from '../../data/context.js';
import { ImageStoreContext, useAssetImageUrl } from '../../data/image-context.js';
import type {
  AssetPickFlagView,
  AssetRatingView,
  AssetSummaryView,
  BlockFallbackView,
  BlockPreviewTone,
  CollectionSummaryView,
  PageSummaryView,
  WorkSummaryView,
} from '../../data/types.js';
import { localeDisplayName } from '../../components/site-locales-model.js';
import { CullingCornerBadges } from '../media/CullingControls.js';
import { BlockThumbImage } from './BlockThumbImage.js';
import {
  blockCatalogKey,
  catalogBlockForInstance,
  replaceBlock,
  resolveCollectionWorkIds,
  resolveEnumControlState,
  switchBindingToWorksFromCollection,
  replaceBlockParams,
  updateBlockBinding,
  updateBlockClickAction,
  updateBlockFallback,
  updateBlockParams,
  updateBlockSurface,
  type BlockContentRequirementView,
  type BlockInputView,
  type BlockManifestView,
  type EditableBlockInstance,
  type ParamsNodeView,
} from './block-editor-model.js';
import {
  blockText,
  friendlyEnumLabel,
  friendlyFieldLabel,
  friendlyGroupLabel,
  localizedName,
} from './block-editor-messages.js';
import { boardText } from './board-messages.js';
import { HeaderPresetPicker } from './header-presets.js';
import { resolveBindingText } from './preview-edit-bridge.js';

const PALETTE_SWATCH_COLORS: Readonly<
  Record<string, { readonly bg: string; readonly accent: string }>
> = {
  darkroom: { bg: '#0b0c0e', accent: '#ddc28e' },
  cinema: { bg: '#141518', accent: '#d8c39e' },
  paper: { bg: '#F7F5F0', accent: '#8B6D3B' },
  pure: { bg: '#FAFAFA', accent: '#2F5D50' },
};

const RICHTEXT_DEFAULTS: Readonly<
  Record<Locale, { readonly bold: string; readonly italic: string; readonly link: string }>
> = {
  'zh-CN': { bold: '加粗文字', italic: '斜体文字', link: '链接' },
  'zh-TW': { bold: '粗體文字', italic: '斜體文字', link: '連結' },
  en: { bold: 'bold text', italic: 'italic text', link: 'link' },
  ja: { bold: '太字テキスト', italic: '斜体テキスト', link: 'リンク' },
};

function OptionalAssetThumbInner(props: {
  readonly assetId: string;
  readonly alt: string;
}): ReactElement {
  const url = useAssetImageUrl(props.assetId, 480);
  if (url === null) {
    return <span className="psb-bi-thumb-empty" aria-hidden="true" />;
  }
  return <img src={url} alt={props.alt} />;
}

function OptionalAssetThumb(props: {
  readonly assetId: string | null | undefined;
  readonly alt: string;
}): ReactElement {
  const store = useContext(ImageStoreContext);
  if (!props.assetId || store === null) {
    return <span className="psb-bi-thumb-empty" aria-hidden="true" />;
  }
  return <OptionalAssetThumbInner assetId={props.assetId} alt={props.alt} />;
}

function renderParamScalarControl(props: {
  readonly id: string;
  readonly schema: ParamsNodeView;
  readonly value: unknown;
  readonly labelText: string;
  readonly locale: string;
  readonly uiLang: Locale;
  readonly disabled?: boolean;
  readonly onChange: (value: unknown) => void;
}): ReactElement {
  const { schema, value, labelText, locale, uiLang, disabled = false } = props;
  const widget = schema.widget;

  if (widget === 'header-preset') {
    const allowedValues =
      schema.type === 'enum' ? schema.values.map((entry) => String(entry)) : undefined;
    return (
      <HeaderPresetPicker
        id={props.id}
        disabled={disabled}
        value={typeof value === 'string' ? value : undefined}
        {...(allowedValues === undefined ? {} : { allowedValues })}
        locale={locale}
        uiLang={uiLang}
        label={labelText}
        onChange={(presetId) => {
          if (!disabled) props.onChange(presetId);
        }}
      />
    );
  }

  if (widget === 'palette' && schema.type === 'enum') {
    const paletteLabels = messages.siteTheme.palettes as Readonly<Record<string, string>>;
    return (
      <div className="psb-bi-palette-grid" role="group" aria-label={labelText}>
        {schema.values.map((entry) => {
          const str = String(entry);
          const swatch = PALETTE_SWATCH_COLORS[str];
          return (
            <button
              key={str}
              type="button"
              className="psb-bi-palette-btn"
              aria-pressed={value === entry}
              disabled={disabled}
              onClick={() => {
                if (!disabled) props.onChange(entry);
              }}
            >
              {swatch ? (
                <span
                  className="psb-bi-palette-chip"
                  aria-hidden="true"
                  style={{ backgroundColor: swatch.bg, borderColor: swatch.accent }}
                />
              ) : null}
              <span>{paletteLabels[str] ?? str}</span>
            </button>
          );
        })}
      </div>
    );
  }

  if (widget === 'toggle' && schema.type === 'boolean') {
    return (
      <Switch
        id={props.id}
        disabled={disabled}
        checked={value === true}
        ariaLabel={labelText}
        onCheckedChange={(checked) => {
          if (!disabled) props.onChange(checked);
        }}
      />
    );
  }

  if (widget === 'segmented' && schema.type === 'enum') {
    const enumState = resolveEnumControlState(schema.values, value, (raw) =>
      friendlyEnumLabel(raw, uiLang),
    );
    return (
      <SegmentedControl<string>
        disabled={disabled}
        label={labelText}
        value={enumState.segmentedValue}
        options={enumState.baseOptions}
        onChange={(nextIndex) => {
          if (disabled) return;
          const chosen = schema.values[Number(nextIndex)];
          if (chosen !== undefined) props.onChange(chosen);
        }}
      />
    );
  }

  if (widget === 'select' && schema.type === 'enum') {
    const enumState = resolveEnumControlState(schema.values, value, (raw) =>
      friendlyEnumLabel(raw, uiLang),
    );
    return (
      <Select
        id={props.id}
        disabled={disabled}
        label={labelText}
        size="sm"
        value={enumState.selectValue}
        options={enumState.selectOptions}
        onValueChange={(nextIndex) => {
          if (disabled) return;
          const chosen = schema.values[Number(nextIndex)];
          if (chosen !== undefined) props.onChange(chosen);
        }}
      />
    );
  }

  if (widget === 'slider' && (schema.type === 'integer' || schema.type === 'number')) {
    const min = schema.minimum ?? 0;
    const max = schema.maximum ?? 100;
    const step = schema.step ?? (schema.type === 'integer' ? 1 : 0.1);
    const num = typeof value === 'number' && Number.isFinite(value) ? value : min;
    return (
      <div className="psb-bi-slider-row">
        <input
          id={props.id}
          disabled={disabled}
          type="range"
          min={min}
          max={max}
          step={step}
          value={num}
          onChange={(event) => {
            if (disabled) return;
            const parsed = Number(event.target.value);
            if (Number.isFinite(parsed)) props.onChange(parsed);
          }}
        />
        <span className="psb-bi-slider-val">
          {num}
          {schema.unit ? ` ${schema.unit}` : ''}
        </span>
      </div>
    );
  }

  if (schema.type === 'boolean') {
    return (
      <Switch
        id={props.id}
        disabled={disabled}
        checked={value === true}
        ariaLabel={labelText}
        onCheckedChange={(checked) => {
          if (!disabled) props.onChange(checked);
        }}
      />
    );
  }

  if (schema.type === 'enum') {
    const enumState = resolveEnumControlState(schema.values, value, (raw) =>
      friendlyEnumLabel(raw, uiLang),
    );
    if (enumState.baseOptions.length >= 2 && enumState.baseOptions.length <= 3) {
      return (
        <SegmentedControl<string>
          disabled={disabled}
          fullWidth
          label={labelText}
          onChange={(nextIndex) => {
            if (disabled) return;
            const chosen = schema.values[Number(nextIndex)];
            if (chosen !== undefined) props.onChange(chosen);
          }}
          options={enumState.baseOptions}
          size="sm"
          value={enumState.segmentedValue}
        />
      );
    }
    return (
      <Select
        disabled={disabled}
        id={props.id}
        label={labelText}
        onValueChange={(nextIndex) => {
          if (disabled) return;
          const chosen = schema.values[Number(nextIndex)];
          if (chosen !== undefined) props.onChange(chosen);
        }}
        options={enumState.selectOptions}
        size="sm"
        value={enumState.selectValue}
      />
    );
  }

  if (schema.type === 'string') {
    return (
      <input
        id={props.id}
        disabled={disabled}
        type="text"
        value={typeof value === 'string' ? value : ''}
        minLength={schema.minLength}
        maxLength={schema.maxLength}
        onChange={(event) => {
          if (!disabled) props.onChange(event.target.value);
        }}
      />
    );
  }

  const isNumeric = schema.type === 'integer' || schema.type === 'number';
  const numberInput = (
    <input
      id={props.id}
      disabled={disabled}
      type="number"
      step={schema.step ?? (schema.type === 'integer' ? 1 : 'any')}
      min={isNumeric ? schema.minimum : undefined}
      max={isNumeric ? schema.maximum : undefined}
      value={typeof value === 'number' && Number.isFinite(value) ? value : ''}
      onChange={(event) => {
        if (disabled) return;
        if (event.target.value === '') {
          props.onChange(undefined);
          return;
        }
        const parsed = Number(event.target.value);
        if (Number.isFinite(parsed)) props.onChange(parsed);
      }}
    />
  );

  if (schema.unit) {
    return (
      <div className="psb-bi-unit-input">
        {numberInput}
        <span className="psb-bi-unit-suffix">{schema.unit}</span>
      </div>
    );
  }

  return numberInput;
}

function updateObjectParam(
  values: Record<string, unknown>,
  key: string,
  next: unknown,
): Record<string, unknown> {
  if (next === undefined) {
    const copy = { ...values };
    delete copy[key];
    return copy;
  }
  return { ...values, [key]: next };
}

function resolveAnchorTargetOption(
  target: LinkTarget | undefined,
  key: string,
  options: Pick<BindingOptions, 'pageId' | 'pages' | 'blocks'>,
  anchorLabel: string,
): { readonly valid: boolean; readonly label?: string } {
  if (target?.type !== 'block-anchor') {
    return { valid: false };
  }
  if (target.pageId === options.pageId) {
    return {
      valid: options.blocks.some((b) => 'anchor:' + options.pageId + ':' + b.instanceId === key),
    };
  }
  const targetPage = options.pages.find((p) => p.id === target.pageId && !p.withdrawn);
  if (targetPage === undefined) {
    return { valid: false };
  }
  return {
    valid: true,
    label: `${anchorLabel} · ${targetPage.title} (#${target.instanceId.slice(-6)})`,
  };
}

export function ParamsFields(props: {
  readonly id: string;
  readonly schema: ParamsNodeView;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
  readonly label?: string;
  readonly locale?: string;
  readonly excludeGroup?: string;
  readonly onlyGroup?: string;
  readonly disabled?: boolean;
}): ReactElement {
  const uiLang = useUiLanguage();
  const { schema, value, disabled = false } = props;
  const locale = props.locale ?? 'zh-CN';
  const text = blockText(uiLang);

  if (schema.type === 'object') {
    const entries = Object.entries(schema.properties).filter(([, child]) => {
      if (props.onlyGroup !== undefined) return child.uiGroup === props.onlyGroup;
      if (props.excludeGroup !== undefined) return child.uiGroup !== props.excludeGroup;
      return true;
    });
    if (entries.length === 0) {
      return <></>;
    }
    const values =
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

    const hasNamedGroups = entries.some(([, child]) => child.uiGroup !== undefined);
    if (!hasNamedGroups) {
      return (
        <fieldset
          id={props.id}
          tabIndex={-1}
          className="psb-bi-params-fieldset"
          disabled={disabled}
        >
          <legend>{props.label ?? text.parameters}</legend>
          {entries.map(([key, child]) => (
            <ParamsFields
              key={key}
              id={props.id + '-' + key}
              schema={child}
              disabled={disabled}
              label={friendlyFieldLabel(key, child.title, uiLang, key)}
              locale={locale}
              value={values[key] ?? child.default}
              onChange={(next) => {
                if (!disabled) props.onChange(updateObjectParam(values, key, next));
              }}
            />
          ))}
        </fieldset>
      );
    }

    const groups = new Map<string, [string, ParamsNodeView][]>();
    for (const entry of entries) {
      const groupName = entry[1].uiGroup ?? '';
      const bucket = groups.get(groupName) ?? [];
      bucket.push(entry);
      groups.set(groupName, bucket);
    }

    return (
      <fieldset id={props.id} tabIndex={-1} className="psb-bi-params-fieldset" disabled={disabled}>
        <legend>{props.label ?? text.parameters}</legend>
        {Array.from(groups.entries()).map(([groupKey, groupEntries]) => (
          <div key={groupKey || '_default'} className="psb-bi-param-group">
            {groupKey !== '' ? (
              <h4 className="psb-bi-param-group-title">{friendlyGroupLabel(groupKey, uiLang)}</h4>
            ) : null}
            {groupEntries.map(([key, child]) => (
              <ParamsFields
                key={key}
                id={props.id + '-' + key}
                schema={child}
                disabled={disabled}
                label={friendlyFieldLabel(key, child.title, uiLang, key)}
                locale={locale}
                value={values[key] ?? child.default}
                onChange={(next) => {
                  if (!disabled) props.onChange(updateObjectParam(values, key, next));
                }}
              />
            ))}
          </div>
        ))}
      </fieldset>
    );
  }

  if (schema.type === 'array') {
    const values: unknown[] = Array.isArray(value) ? (value as unknown[]) : [];
    return (
      <fieldset className="psb-bi-params-fieldset" disabled={disabled}>
        <legend>{props.label}</legend>
        {values.map((entry, index) => (
          <div key={index} className="psb-bi-param-group">
            <ParamsFields
              id={props.id + '-' + index}
              schema={schema.items}
              disabled={disabled}
              value={entry}
              label={String(index + 1)}
              locale={locale}
              onChange={(next) => {
                if (!disabled) {
                  const nextItem = next === undefined ? (schema.items.default ?? 0) : next;
                  props.onChange(
                    values.map((item, position) => (position === index ? nextItem : item)),
                  );
                }
              }}
            />
            <button
              className="psb-button psb-button--sm"
              type="button"
              disabled={disabled || values.length <= (schema.minItems ?? 0)}
              onClick={() => {
                if (!disabled) props.onChange(values.filter((_, position) => position !== index));
              }}
            >
              {text.remove}
            </button>
          </div>
        ))}
        <button
          className="psb-button psb-button--sm"
          type="button"
          disabled={disabled || values.length >= (schema.maxItems ?? Number.POSITIVE_INFINITY)}
          onClick={() => {
            if (!disabled) {
              props.onChange([
                ...values,
                schema.items.default ??
                  (schema.items.type === 'object'
                    ? {}
                    : schema.items.type === 'boolean'
                      ? false
                      : schema.items.type === 'string'
                        ? ''
                        : schema.items.type === 'array'
                          ? []
                          : schema.items.type === 'enum'
                            ? schema.items.values[0]
                            : 0),
              ]);
            }
          }}
        >
          {text.add}
        </button>
      </fieldset>
    );
  }

  const labelText = props.label ?? '';
  return (
    <div className="psb-block-field">
      <label htmlFor={props.id}>{labelText}</label>
      {renderParamScalarControl({
        id: props.id,
        schema,
        value,
        labelText,
        locale,
        uiLang,
        disabled,
        onChange: props.onChange,
      })}
    </div>
  );
}

export interface BindingOptions {
  readonly pageId: string;
  readonly locale: string;
  readonly pages: readonly PageSummaryView[];
  readonly works: readonly WorkSummaryView[];
  readonly collections: readonly CollectionSummaryView[];
  readonly assets: readonly AssetSummaryView[];
  readonly blocks: PageLayout['blocks'];
  readonly manifests?: readonly BlockManifestView[];
}

function missingBinding(
  binding: Binding | undefined,
  options: BindingOptions,
  input: BlockInputView,
): boolean {
  if (binding === undefined) return true;
  if (binding.type === 'collection')
    return !options.collections.some((item) => item.id === binding.collectionId);
  if (binding.type === 'text')
    return !Object.values(binding.value).some((value) => value.trim() !== '');
  if (binding.type === 'entity-field') {
    if (binding.entity === 'site') return false;
    const id = binding.id ?? (binding.entity === 'page' ? options.pageId : undefined);
    return (
      id === undefined ||
      !(
        binding.entity === 'page'
          ? options.pages
          : binding.entity === 'work'
            ? options.works
            : options.assets
      ).some((item) => item.id === id)
    );
  }
  if (binding.type === 'works')
    return (
      binding.workIds.length === 0 ||
      binding.workIds.some((id) => {
        const work = options.works.find((item) => item.id === id);
        return (
          work === undefined ||
          (input.expand === 'cover' &&
            (work.coverAssetId === null ||
              !options.assets.some((asset) => asset.id === work.coverAssetId)))
        );
      })
    );
  if (binding.type === 'assets')
    return (
      binding.assetIds.length === 0 ||
      binding.assetIds.some((id) => !options.assets.some((item) => item.id === id))
    );
  if (binding.type === 'links')
    return binding.entries.some((entry) => {
      const target = entry.target;
      if (target.type === 'page') return !options.pages.some((item) => item.id === target.pageId);
      if (target.type === 'work') return !options.works.some((item) => item.id === target.workId);
      if (target.type === 'external') return !isSafeExternalUrl(target.url);
      return (
        !options.pages.some((item) => item.id === target.pageId) ||
        (target.pageId === options.pageId &&
          !options.blocks.some((item) => item.instanceId === target.instanceId))
      );
    });
  return false;
}

function updateItemOverride(
  currentOverrides: Readonly<Record<string, BindingItemOverride>> | undefined,
  itemId: string,
  field: keyof BindingItemOverride,
  locale: string,
  val: string,
): Readonly<Record<string, BindingItemOverride>> | undefined {
  const nextAll = { ...(currentOverrides ?? {}) };
  const prevItem = nextAll[itemId] ?? {};
  const nextLocalized = { ...(prevItem[field] ?? {}) };
  if (val === '') {
    delete nextLocalized[locale];
  } else {
    nextLocalized[locale] = val;
  }
  const nextItem: BindingItemOverride = {
    ...(prevItem.title === undefined ? {} : { title: prevItem.title }),
    ...(prevItem.text === undefined ? {} : { text: prevItem.text }),
    ...(prevItem.locationName === undefined ? {} : { locationName: prevItem.locationName }),
  };
  if (Object.keys(nextLocalized).length === 0) {
    delete (nextItem as Record<string, unknown>)[field];
  } else {
    (nextItem as Record<string, unknown>)[field] = nextLocalized;
  }
  if (Object.keys(nextItem).length === 0) {
    delete nextAll[itemId];
  } else {
    nextAll[itemId] = nextItem;
  }
  return Object.keys(nextAll).length === 0 ? undefined : nextAll;
}

function MediaPickerModal(props: {
  readonly open: boolean;
  readonly kind: 'works' | 'assets';
  readonly selectedIds: readonly string[];
  readonly maxItems: number | undefined;
  readonly enforceMax: boolean;
  readonly works: readonly WorkSummaryView[];
  readonly assets: readonly AssetSummaryView[];
  readonly onToggle: (id: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const uiLang = useUiLanguage();
  const text = blockText(uiLang);
  const [query, setQuery] = useState('');
  const [minRating, setMinRating] = useState<0 | 3 | 4 | 5>(0);
  const [pickFilter, setPickFilter] = useState<'all' | 'picked' | 'not-rejected'>('all');
  const keyword = query.trim().toLowerCase();
  const assetById = new Map(props.assets.map((asset) => [asset.id, asset]));

  const matchesCulling = (rating: AssetRatingView, pickFlag: AssetPickFlagView): boolean => {
    if (minRating > 0 && rating < minRating) {
      return false;
    }
    if (pickFilter === 'picked' && pickFlag !== 'picked') {
      return false;
    }
    if (pickFilter === 'not-rejected' && pickFlag === 'rejected') {
      return false;
    }
    return true;
  };

  const items =
    props.kind === 'works'
      ? props.works
          .map((work) => {
            const cover = work.coverAssetId ? assetById.get(work.coverAssetId) : undefined;
            const rating: AssetRatingView = cover?.rating ?? 0;
            const pickFlag: AssetPickFlagView = cover?.pickFlag ?? 'unflagged';
            return {
              id: work.id,
              title: work.title || work.id,
              thumbAssetId: work.coverAssetId,
              badge: work.kind === 'series' ? messages.works.kindSeries : undefined,
              rating,
              pickFlag,
            };
          })
          .filter(
            (item) =>
              (keyword === '' ||
                item.title.toLowerCase().includes(keyword) ||
                item.id.toLowerCase().includes(keyword)) &&
              matchesCulling(item.rating, item.pickFlag),
          )
      : props.assets
          .map((asset) => ({
            id: asset.id,
            title: asset.title || asset.path || asset.id,
            thumbAssetId: asset.id,
            badge: undefined,
            rating: asset.rating ?? 0,
            pickFlag: asset.pickFlag ?? 'unflagged',
            path: asset.path,
          }))
          .filter(
            (item) =>
              (keyword === '' ||
                item.title.toLowerCase().includes(keyword) ||
                item.path.toLowerCase().includes(keyword) ||
                item.id.toLowerCase().includes(keyword)) &&
              matchesCulling(item.rating, item.pickFlag),
          );

  const atLimit =
    props.enforceMax && props.maxItems !== undefined && props.selectedIds.length >= props.maxItems;

  return (
    <SideDialog
      open={props.open}
      onClose={props.onClose}
      title={props.kind === 'works' ? text.pickWorks : text.pickAssets}
      closeLabel={text.cancel}
      className="psb-bi-picker-dialog"
      dataPsb="media-picker-dialog"
      footer={
        <div className="psb-inline-row">
          <span>
            {text.pickerSelectedCount.replace('{count}', String(props.selectedIds.length))}
          </span>
          <button
            type="button"
            className="psb-button psb-button--primary psb-button--sm"
            data-psb="media-picker-done"
            onClick={props.onClose}
          >
            {text.pickerDone}
          </button>
        </div>
      }
    >
      <div className="psb-bi-picker-bar">
        <input
          type="search"
          className="psb-bi-picker-search"
          aria-label={text.pickerSearch}
          placeholder={text.pickerSearch}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="psb-picker-filters">
          <Select
            ariaLabel={messages.culling.ratingLabel}
            dataPsb="picker-filter-rating"
            onValueChange={(val) => setMinRating(Number(val) as 0 | 3 | 4 | 5)}
            options={[
              { value: '0', label: messages.culling.filterRatingAll },
              { value: '3', label: messages.culling.filterRating3Plus },
              { value: '4', label: messages.culling.filterRating4Plus },
              { value: '5', label: messages.culling.filterRating5 },
            ]}
            size="sm"
            value={String(minRating)}
          />
          <Select
            ariaLabel={messages.culling.pickLabel}
            dataPsb="picker-filter-flag"
            onValueChange={(val) => setPickFilter(val as 'all' | 'picked' | 'not-rejected')}
            options={[
              { value: 'all', label: messages.culling.filterFlagAll },
              { value: 'picked', label: messages.culling.filterFlagPicked },
              { value: 'not-rejected', label: messages.culling.filterFlagNotRejected },
            ]}
            size="sm"
            value={pickFilter}
          />
        </div>
      </div>
      {items.length === 0 ? (
        <p className="psb-builder-hint">{text.pickerEmpty}</p>
      ) : (
        <div className="psb-bi-picker-grid" data-psb="media-picker-grid">
          {items.map((item) => {
            const orderIndex = props.selectedIds.indexOf(item.id);
            const selected = orderIndex >= 0;
            const disabled = !selected && atLimit;
            return (
              <button
                key={item.id}
                type="button"
                className="psb-bi-picker-card"
                aria-pressed={selected}
                disabled={disabled}
                data-psb={`media-picker-item-${item.id}`}
                onClick={() => props.onToggle(item.id)}
              >
                <div className="psb-bi-picker-card-thumb">
                  <OptionalAssetThumb assetId={item.thumbAssetId} alt={item.title} />
                  <CullingCornerBadges pickFlag={item.pickFlag} rating={item.rating} />
                  {selected ? <span className="psb-bi-picker-order">{orderIndex + 1}</span> : null}
                </div>
                <span className="psb-bi-picker-card-title">{item.title}</span>
              </button>
            );
          })}
        </div>
      )}
    </SideDialog>
  );
}

function BindingField(props: {
  readonly id: string;
  readonly block: EditableBlockInstance;
  readonly manifest: BlockManifestView | undefined;
  readonly input: BlockInputView;
  readonly requirement?: BlockContentRequirementView;
  readonly binding: Binding | undefined;
  readonly fallback?: BlockFallbackView;
  readonly options: BindingOptions;
  readonly onChange: (binding: Binding | null) => void;
  readonly onFallbackChange: (fallback: BlockFallbackView | null) => void;
  readonly serverAckDigest?: string;
  readonly locales?: readonly string[];
  readonly sourceLocale?: string;
  readonly disabled?: boolean;
}): ReactElement {
  const uiLang = useUiLanguage();
  const disabled = props.disabled === true;
  const text = blockText(uiLang);
  const rtDefaults = pickText(RICHTEXT_DEFAULTS, uiLang);
  const { input, binding, options, requirement } = props;
  const declaredLocales =
    props.locales !== undefined && props.locales.length > 0 ? props.locales : [options.locale];
  const fallbackSourceLocale = props.sourceLocale ?? options.locale;
  const countFilled = (map: Readonly<Record<string, string | undefined>> | undefined): number =>
    declaredLocales.filter((loc) => (map?.[loc] ?? '').trim().length > 0).length;
  const [lastTextByLocale, setLastTextByLocale] = useState<Readonly<Record<string, string>>>({});
  const lastText = lastTextByLocale[options.locale];
  const [pickerOpen, setPickerOpen] = useState(false);
  const [prevDisabled, setPrevDisabled] = useState(disabled);
  if (prevDisabled !== disabled) {
    setPrevDisabled(disabled);
    if (disabled && pickerOpen) {
      setPickerOpen(false);
    }
  }
  const [expandedOverrides, setExpandedOverrides] = useState<ReadonlySet<string>>(new Set());
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [linkFormOpen, setLinkFormOpen] = useState(false);
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkUrlInvalid, setLinkUrlInvalid] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const resolved = resolveBindingText(binding, options, options.locale, fallbackSourceLocale);
  const selectedType = binding?.type ?? input.type;
  const maxItemsCap = requirement?.allowUserLimit === false ? requirement.maxItems : undefined;

  const chooseType = (type: string): void => {
    if (disabled) return;
    if (type === 'collection' && options.collections[0]) {
      const prevExpand = binding?.type === 'works' ? binding.expand : undefined;
      const prevOverrides = binding?.type === 'works' ? binding.itemOverrides : undefined;
      props.onChange({
        type: 'collection',
        collectionId: options.collections[0].id,
        includeDescendants: false,
        selection: 'all',
        ...(prevExpand === undefined ? {} : { expand: prevExpand }),
        ...(prevOverrides === undefined ? {} : { itemOverrides: prevOverrides }),
      });
      return;
    }
    if (type === 'works') {
      if (binding?.type === 'collection') {
        props.onChange(
          switchBindingToWorksFromCollection(binding, options.collections, {
            works: options.works,
            assets: options.assets,
            locale: options.locale,
          }),
        );
        return;
      }
      props.onChange({ type: 'works', workIds: [] });
      return;
    }
    if (type === 'assets') {
      props.onChange({ type: 'assets', assetIds: [] });
      return;
    }
    if (type === 'text') {
      props.onChange({
        type: 'text',
        value: { [options.locale]: '' },
        ...(input.richText ? { format: 'rich' as const } : {}),
      });
      return;
    }
    if (type === 'entity-field') {
      props.onChange({ type: 'entity-field', entity: 'page', field: input.fields?.[0] ?? 'title' });
      return;
    }
    if (type === 'current-work') {
      props.onChange({
        type: 'current-work',
        fields: input.fields?.length ? input.fields : ['title'],
      });
      return;
    }
    if (type === 'links') {
      props.onChange({ type: 'links', entries: [] });
    }
  };

  const invalid =
    missingBinding(binding, options, input) && (binding !== undefined || input.required);
  const types =
    input.type === 'works' || input.type === 'collection'
      ? ['works', 'collection']
      : input.type === 'text'
        ? ['text', 'entity-field']
        : input.type === 'context'
          ? ['current-work']
          : [input.type];

  const legendLabel = friendlyFieldLabel(input.name, undefined, uiLang, input.name);

  // Live advisories computation for media bindings
  const collectionResolvedIds =
    binding?.type === 'collection'
      ? resolveCollectionWorkIds(
          options.collections,
          binding.collectionId,
          binding.includeDescendants,
          {
            works: options.works,
            assets: options.assets,
            ...(binding.sortBy === undefined ? {} : { sortBy: binding.sortBy }),
            ...(binding.limit === undefined ? {} : { limit: binding.limit }),
            locale: options.locale,
          },
        )
      : [];

  const boundWorkIds =
    binding?.type === 'works'
      ? binding.limit !== undefined
        ? binding.workIds.slice(0, binding.limit)
        : binding.workIds
      : binding?.type === 'collection'
        ? collectionResolvedIds
        : [];

  const boundAssetIds =
    binding?.type === 'assets'
      ? binding.limit !== undefined
        ? binding.assetIds.slice(0, binding.limit)
        : binding.assetIds
      : boundWorkIds
          .map((workId) => options.works.find((work) => work.id === workId)?.coverAssetId ?? null)
          .filter((assetId): assetId is string => assetId !== null);

  const liveMediaCount =
    binding?.type === 'assets'
      ? boundAssetIds.length
      : binding?.type === 'works' || binding?.type === 'collection'
        ? boundWorkIds.length
        : null;

  const missingExifDate =
    requirement?.requiresExifDate === true &&
    boundAssetIds.some((assetId) => {
      const asset = options.assets.find((item) => item.id === assetId);
      return asset !== undefined && !asset.exif?.capturedAt;
    });

  const pairedMismatch =
    requirement?.requiresPairedCompare === true &&
    liveMediaCount !== null &&
    liveMediaCount > 0 &&
    liveMediaCount !== 2;

  const insufficientCount =
    requirement?.minItems !== undefined &&
    liveMediaCount !== null &&
    liveMediaCount > 0 &&
    liveMediaCount < requirement.minItems;

  const applyRichTextSnippet = (
    mode: 'break' | 'bold' | 'italic' | 'link',
    customLabel?: string,
    customUrl?: string,
  ): void => {
    if (disabled || binding?.type !== 'text') return;
    const current = binding.value[options.locale] ?? '';
    const el = textareaRef.current;
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const selected = current.slice(start, end);

    let insertion = '';
    if (mode === 'break') {
      insertion = '\n\n';
    } else if (mode === 'bold') {
      insertion = `**${selected || rtDefaults.bold}**`;
    } else if (mode === 'italic') {
      insertion = `*${selected || rtDefaults.italic}*`;
    } else if (mode === 'link') {
      const label = (customLabel ?? selected) || rtDefaults.link;
      insertion = `[${label}](${customUrl ?? ''})`;
    }
    const nextValue = current.slice(0, start) + insertion + current.slice(end);
    props.onChange({
      ...binding,
      format: 'rich',
      value: { ...binding.value, [options.locale]: nextValue },
    });
  };

  const toggleMediaSelection = (id: string): void => {
    if (disabled) return;
    if (binding?.type === 'works') {
      const exists = binding.workIds.includes(id);
      const nextIds = exists
        ? binding.workIds.filter((item) => item !== id)
        : maxItemsCap !== undefined && binding.workIds.length >= maxItemsCap
          ? binding.workIds
          : [...binding.workIds, id];
      props.onChange({ ...binding, workIds: nextIds });
    } else if (binding?.type === 'assets') {
      const exists = binding.assetIds.includes(id);
      const nextIds = exists
        ? binding.assetIds.filter((item) => item !== id)
        : maxItemsCap !== undefined && binding.assetIds.length >= maxItemsCap
          ? binding.assetIds
          : [...binding.assetIds, id];
      props.onChange({ ...binding, assetIds: nextIds });
    }
  };

  const moveMediaItem = (from: number, to: number): void => {
    if (disabled || (binding?.type !== 'works' && binding?.type !== 'assets')) return;
    const list = binding.type === 'works' ? binding.workIds : binding.assetIds;
    if (from < 0 || to < 0 || from >= list.length || to >= list.length || from === to) return;
    const next = [...list];
    const [picked] = next.splice(from, 1);
    if (picked === undefined) return;
    next.splice(to, 0, picked);
    props.onChange(
      binding.type === 'works' ? { ...binding, workIds: next } : { ...binding, assetIds: next },
    );
  };

  const removeMediaItem = (id: string): void => {
    if (disabled) return;
    if (binding?.type === 'works') {
      props.onChange({ ...binding, workIds: binding.workIds.filter((item) => item !== id) });
    } else if (binding?.type === 'assets') {
      props.onChange({ ...binding, assetIds: binding.assetIds.filter((item) => item !== id) });
    }
  };

  return (
    <fieldset
      id={props.id}
      tabIndex={-1}
      className="psb-bi-binding-fieldset"
      disabled={disabled}
      aria-invalid={invalid}
      aria-describedby={invalid ? props.id + '-error' : undefined}
    >
      <legend>
        {legendLabel}
        {input.required ? ' *' : ''}
      </legend>

      {requirement !== undefined &&
      (requirement.recommendedRange !== undefined ||
        requirement.minItems !== undefined ||
        (requirement.preferredAspect !== undefined && requirement.preferredAspect !== 'any')) ? (
        <div className="psb-bi-req-row">
          {requirement.recommendedRange ? (
            <span className="psb-bi-req-chip">
              {text.requirementRange
                .replace('{min}', String(requirement.recommendedRange[0]))
                .replace('{max}', String(requirement.recommendedRange[1]))}
            </span>
          ) : requirement.minItems !== undefined ? (
            <span className="psb-bi-req-chip">
              {text.requirementMin.replace('{min}', String(requirement.minItems))}
            </span>
          ) : null}
          {requirement.preferredAspect && requirement.preferredAspect !== 'any' ? (
            <span className="psb-bi-req-chip">
              {text.requirementAspectLabel}
              {text.aspectNames[requirement.preferredAspect]}
            </span>
          ) : null}
        </div>
      ) : null}

      {invalid ? (
        <p role="status" id={props.id + '-error'}>
          {text.missing}
        </p>
      ) : null}

      <div className="psb-bi-select-row">
        <span className="psb-bi-select-label">{text.bindingSource}</span>
        <SegmentedControl<string>
          dataPsb={`binding-source-${input.name}`}
          disabled={disabled}
          fullWidth
          label={text.bindingSource}
          onChange={(next) => (next === '__unbound__' ? props.onChange(null) : chooseType(next))}
          options={[
            { value: '__unbound__', label: text.unbound },
            ...types.map((type) => ({
              value: type,
              label:
                type === 'entity-field'
                  ? text.field
                  : type === 'current-work'
                    ? text.context
                    : text[type as 'works' | 'assets' | 'collection' | 'text' | 'links'],
            })),
          ]}
          size="sm"
          value={binding === undefined ? '__unbound__' : selectedType}
        />
      </div>

      {binding?.type === 'text' ? (
        <div className="psb-bi-richtext-wrap">
          {input.richText === true ? (
            <>
              <div className="psb-bi-richtext-toolbar" role="toolbar" aria-label={input.name}>
                <button
                  type="button"
                  data-psb="richtext-break"
                  onClick={() => applyRichTextSnippet('break')}
                >
                  {text.richTextBreak}
                </button>
                <button
                  type="button"
                  data-psb="richtext-bold"
                  onClick={() => applyRichTextSnippet('bold')}
                >
                  {text.richTextBold}
                </button>
                <button
                  type="button"
                  data-psb="richtext-italic"
                  onClick={() => applyRichTextSnippet('italic')}
                >
                  {text.richTextItalic}
                </button>
                <button
                  type="button"
                  data-psb="richtext-link"
                  onClick={() => {
                    setLinkFormOpen((open) => !open);
                    setLinkUrlInvalid(false);
                  }}
                >
                  {text.richTextLink}
                </button>
              </div>
              {linkFormOpen ? (
                <div className="psb-bi-richtext-link-form" data-psb="richtext-link-form">
                  <input
                    type="text"
                    aria-label={text.richTextLinkLabel}
                    placeholder={text.richTextLinkLabel}
                    value={linkLabel}
                    onChange={(event) => setLinkLabel(event.target.value)}
                  />
                  <input
                    type="text"
                    aria-label={text.richTextLinkUrl}
                    placeholder="https:// / mailto: / tel:"
                    value={linkUrl}
                    aria-invalid={linkUrlInvalid}
                    onChange={(event) => {
                      setLinkUrl(event.target.value);
                      setLinkUrlInvalid(false);
                    }}
                  />
                  {linkUrlInvalid ? <p role="alert">{text.invalidExternalUrl}</p> : null}
                  <div className="psb-inline-row">
                    <button
                      type="button"
                      className="psb-button psb-button--sm psb-button--secondary"
                      data-psb="richtext-link-insert"
                      onClick={() => {
                        if (!isSafeExternalUrl(linkUrl)) {
                          setLinkUrlInvalid(true);
                          return;
                        }
                        applyRichTextSnippet('link', linkLabel, linkUrl);
                        setLinkLabel('');
                        setLinkUrl('');
                        setLinkFormOpen(false);
                      }}
                    >
                      {text.richTextLinkInsert}
                    </button>
                    <button
                      type="button"
                      className="psb-button psb-button--sm"
                      onClick={() => setLinkFormOpen(false)}
                    >
                      {text.cancel}
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
          {declaredLocales.length > 1 ? (
            <div className="psb-locale-bar" data-psb={`text-locale-progress-${input.name}`}>
              <span className="psb-locales-code">{localeDisplayName(options.locale)}</span>
              <span className="psb-locale-progress num">
                {`${countFilled(binding.value)}/${declaredLocales.length}`}
              </span>
            </div>
          ) : null}
          <textarea
            ref={textareaRef}
            aria-label={input.name}
            placeholder={
              options.locale !== fallbackSourceLocale
                ? binding.value[fallbackSourceLocale] || undefined
                : undefined
            }
            value={binding.value[options.locale] ?? ''}
            onChange={(event) =>
              props.onChange({
                ...binding,
                value: { ...binding.value, [options.locale]: event.target.value },
              })
            }
          />
          {input.required ? null : (
            <div className="psb-block-text-actions">
              <button
                type="button"
                className="psb-button psb-button--sm"
                onClick={() => {
                  setLastTextByLocale((prev) => ({ ...prev, [options.locale]: resolved.value }));
                  props.onChange({
                    ...binding,
                    value: { ...binding.value, [options.locale]: '' },
                  });
                }}
              >
                {text.hideText}
              </button>
              {lastText === undefined ? null : (
                <button
                  type="button"
                  className="psb-button psb-button--sm"
                  onClick={() =>
                    props.onChange({
                      ...binding,
                      value: { ...binding.value, [options.locale]: lastText },
                    })
                  }
                >
                  {text.restoreText}
                </button>
              )}
            </div>
          )}
        </div>
      ) : null}

      {binding?.type === 'entity-field' ? (
        <div className="psb-bi-param-group">
          {input.fields === undefined ? (
            <label className="psb-bi-select-row">
              {text.field}
              <input
                value={binding.field}
                onChange={(event) => props.onChange({ ...binding, field: event.target.value })}
              />
            </label>
          ) : (
            <div className="psb-bi-select-row">
              <span className="psb-bi-select-label">{text.field}</span>
              <Select
                ariaLabel={text.field}
                dataPsb={`binding-entity-field-${input.name}`}
                disabled={disabled}
                onValueChange={(next) => props.onChange({ ...binding, field: next })}
                options={[
                  ...(binding.field !== '' && !input.fields.includes(binding.field)
                    ? [{ value: binding.field, label: binding.field, disabled: true }]
                    : []),
                  ...input.fields.map((field) => ({ value: field, label: field })),
                ]}
                placeholder={text.choose}
                size="sm"
                value={binding.field === '' ? null : binding.field}
              />
            </div>
          )}
          <Select
            ariaLabel={text.linkTarget}
            dataPsb={`binding-entity-kind-${input.name}`}
            disabled={disabled}
            onValueChange={(nextEntity) => {
              const entity = nextEntity as 'site' | 'page' | 'work' | 'asset';
              const id =
                entity === 'page'
                  ? options.pageId
                  : entity === 'work'
                    ? options.works[0]?.id
                    : entity === 'asset'
                      ? options.assets[0]?.id
                      : undefined;
              props.onChange({
                type: 'entity-field',
                entity,
                field: input.fields?.[0] ?? (entity === 'site' ? 'name' : 'title'),
                ...(id === undefined ? {} : { id }),
              });
            }}
            options={['page', 'site', 'work', 'asset'].map((entity) => ({
              value: entity,
              label: boardText(uiLang).entityLabels[entity] ?? entity,
            }))}
            size="sm"
            value={binding.entity}
          />
          {binding.entity === 'site'
            ? null
            : (() => {
                const targetEntries =
                  binding.entity === 'page'
                    ? options.pages
                    : binding.entity === 'work'
                      ? options.works
                      : options.assets;
                const currentId = binding.id ?? (binding.entity === 'page' ? options.pageId : '');
                const entityIdOptions = [
                  ...(binding.id !== undefined &&
                  !targetEntries.some((entry) => entry.id === binding.id)
                    ? [{ value: binding.id, label: binding.id }]
                    : []),
                  ...targetEntries.map((entry) => ({
                    value: entry.id,
                    label: entry.title || entry.id,
                  })),
                ];
                return (
                  <Select
                    ariaLabel={text.choose}
                    dataPsb={`binding-entity-id-${input.name}`}
                    disabled={disabled}
                    onValueChange={(next) => props.onChange({ ...binding, id: next })}
                    options={entityIdOptions}
                    placeholder={text.choose}
                    size="sm"
                    value={currentId === '' ? null : currentId}
                  />
                );
              })()}
          {resolved.shared ? (
            <div className="psb-block-text-source">
              <p role="status">
                {text.sourcePrefix}
                {resolved.source ?? text.unknown} · {text.sharedWarning}
              </p>
              <button
                type="button"
                className="psb-button psb-button--sm"
                onClick={() =>
                  props.onChange({
                    type: 'text',
                    value: { [options.locale]: resolved.value },
                  })
                }
              >
                {text.makeLocal}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {binding?.type === 'collection' ? (
        <div className="psb-bi-param-group">
          <Select
            ariaLabel={text.collection}
            dataPsb="binding-collection"
            disabled={disabled}
            onValueChange={(next) => props.onChange({ ...binding, collectionId: next })}
            options={options.collections.map((item) => ({ value: item.id, label: item.name }))}
            placeholder={text.choose}
            size="sm"
            value={binding.collectionId === '' ? null : binding.collectionId}
          />
          <div className="psb-builder-check">
            <Switch
              checked={binding.includeDescendants}
              dataPsb={`binding-descendants-${input.name}`}
              disabled={disabled}
              label={text.includeDescendants}
              onCheckedChange={(checked) =>
                props.onChange({ ...binding, includeDescendants: checked })
              }
            />
          </div>
          <div className="psb-bi-select-row">
            <span className="psb-bi-select-label">{text.sortByLabel}</span>
            <Select
              ariaLabel={text.sortByLabel}
              dataPsb={`binding-sort-${input.name}`}
              disabled={disabled}
              onValueChange={(next) => {
                const sortBy = next as CollectionSortBy;
                if (sortBy === 'collection') {
                  const updated = { ...binding };
                  delete updated.sortBy;
                  props.onChange(updated);
                } else {
                  props.onChange({ ...binding, sortBy });
                }
              }}
              options={[
                { value: 'collection', label: text.sortByOptions.collection },
                { value: 'captured-desc', label: text.sortByOptions['captured-desc'] },
                { value: 'captured-asc', label: text.sortByOptions['captured-asc'] },
                { value: 'title-asc', label: text.sortByOptions['title-asc'] },
              ]}
              size="sm"
              value={binding.sortBy ?? 'collection'}
            />
          </div>
          <div className="psb-bi-select-row">
            <span className="psb-bi-select-label">{text.expandLabel}</span>
            <SegmentedControl<'cover' | 'members'>
              dataPsb={`binding-expand-${input.name}`}
              disabled={disabled}
              fullWidth
              label={text.expandLabel}
              onChange={(next) =>
                props.onChange({
                  ...binding,
                  expand: next,
                })
              }
              options={[
                { value: 'cover', label: text.expandCover },
                { value: 'members', label: text.expandMembers },
              ]}
              size="sm"
              value={binding.expand ?? input.expand ?? 'cover'}
            />
          </div>
          {requirement?.allowUserLimit !== false ? (
            <div className="psb-block-field">
              <label htmlFor={`${props.id}-limit`}>{text.limitLabel}</label>
              <input
                disabled={disabled}
                id={`${props.id}-limit`}
                type="number"
                min={1}
                max={requirement?.maxItems}
                placeholder={text.limitUnlimited}
                value={binding.limit ?? ''}
                onChange={(event) => {
                  if (disabled) return;
                  const raw = event.target.value;
                  if (raw === '') {
                    const next = { ...binding };
                    delete next.limit;
                    props.onChange(next);
                    return;
                  }
                  const numeric = Number(raw);
                  if (!Number.isFinite(numeric)) return;
                  const parsed = Math.max(1, Math.floor(numeric));
                  const capped =
                    requirement?.maxItems !== undefined
                      ? Math.min(parsed, requirement.maxItems)
                      : parsed;
                  props.onChange({ ...binding, limit: capped });
                }}
              />
            </div>
          ) : null}
          <span className="psb-bi-req-chip">
            {text.collectionPreviewCount.replace('{count}', String(collectionResolvedIds.length))}
          </span>
        </div>
      ) : null}

      {binding?.type === 'works' || binding?.type === 'assets' ? (
        <div className="psb-bi-param-group">
          {(() => {
            const ids = binding.type === 'works' ? binding.workIds : binding.assetIds;
            return (
              <>
                <div className="psb-inline-row">
                  <button
                    type="button"
                    className="psb-button psb-button--sm"
                    data-psb={`open-picker-${input.name}`}
                    disabled={disabled}
                    onClick={() => {
                      if (!disabled) setPickerOpen(true);
                    }}
                  >
                    {binding.type === 'works' ? text.pickWorks : text.pickAssets}
                  </button>
                  <span className="psb-bi-req-chip">
                    {text.pickerSelectedCount.replace('{count}', String(ids.length))}
                  </span>
                </div>
                {ids.length > 0 ? (
                  <ul className="psb-bi-selected-list" data-psb={`selected-list-${input.name}`}>
                    {ids.map((itemId, index) => {
                      const work =
                        binding.type === 'works'
                          ? options.works.find((entry) => entry.id === itemId)
                          : undefined;
                      const asset =
                        binding.type === 'assets'
                          ? options.assets.find((entry) => entry.id === itemId)
                          : undefined;
                      const found =
                        binding.type === 'works' ? work !== undefined : asset !== undefined;
                      const thumbId = binding.type === 'works' ? work?.coverAssetId : asset?.id;
                      const title =
                        binding.type === 'works'
                          ? work?.title || itemId
                          : asset?.title || asset?.path || itemId;
                      const override = binding.itemOverrides?.[itemId];
                      const isOverrideOpen = expandedOverrides.has(itemId);
                      return (
                        <li
                          key={itemId}
                          className="psb-bi-selected-item"
                          draggable={!disabled}
                          onDragStart={() => {
                            if (disabled) return;
                            setDragFrom(index);
                          }}
                          onDragOver={(event) => {
                            if (!disabled && dragFrom !== null) event.preventDefault();
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            if (!disabled && dragFrom !== null) moveMediaItem(dragFrom, index);
                            setDragFrom(null);
                          }}
                          onDragEnd={() => setDragFrom(null)}
                        >
                          <div className="psb-bi-selected-row">
                            <div className="psb-bi-thumb-box">
                              <OptionalAssetThumb assetId={thumbId} alt={title} />
                            </div>
                            <span className="psb-bi-selected-title">
                              {found ? title : `${text.missing} · ${itemId}`}
                            </span>
                          </div>
                          <div className="psb-bi-selected-ops">
                            <button
                              type="button"
                              className="psb-button psb-button--sm"
                              disabled={disabled || index === 0}
                              aria-label={`${text.up} ${title}`}
                              onClick={() => moveMediaItem(index, index - 1)}
                            >
                              {text.up}
                            </button>
                            <button
                              type="button"
                              className="psb-button psb-button--sm"
                              disabled={disabled || index === ids.length - 1}
                              aria-label={`${text.down} ${title}`}
                              onClick={() => moveMediaItem(index, index + 1)}
                            >
                              {text.down}
                            </button>
                            <button
                              type="button"
                              className="psb-button psb-button--sm"
                              aria-expanded={isOverrideOpen}
                              data-psb={`item-override-toggle-${itemId}`}
                              onClick={() =>
                                setExpandedOverrides((current) => {
                                  const next = new Set(current);
                                  if (next.has(itemId)) next.delete(itemId);
                                  else next.add(itemId);
                                  return next;
                                })
                              }
                            >
                              {text.itemOverrides}
                            </button>
                            <button
                              type="button"
                              className="psb-button psb-button--sm"
                              disabled={disabled}
                              aria-label={`${text.remove} ${title}`}
                              onClick={() => removeMediaItem(itemId)}
                            >
                              {text.remove}
                            </button>
                          </div>
                          {isOverrideOpen ? (
                            <div
                              className="psb-bi-override-box"
                              data-psb={`item-override-box-${itemId}`}
                            >
                              <label>
                                <span>
                                  {text.overrideTitle}
                                  {declaredLocales.length > 1
                                    ? ` · ${countFilled(override?.title)}/${declaredLocales.length}`
                                    : ''}
                                </span>
                                <input
                                  type="text"
                                  placeholder={
                                    options.locale !== fallbackSourceLocale
                                      ? override?.title?.[fallbackSourceLocale] || undefined
                                      : undefined
                                  }
                                  value={override?.title?.[options.locale] ?? ''}
                                  onChange={(event) => {
                                    const nextOverrides = updateItemOverride(
                                      binding.itemOverrides,
                                      itemId,
                                      'title',
                                      options.locale,
                                      event.target.value,
                                    );
                                    const nextBinding = { ...binding };
                                    if (nextOverrides === undefined)
                                      delete nextBinding.itemOverrides;
                                    else nextBinding.itemOverrides = nextOverrides;
                                    props.onChange(nextBinding);
                                  }}
                                />
                              </label>
                              <label>
                                <span>
                                  {text.overrideText}
                                  {declaredLocales.length > 1
                                    ? ` · ${countFilled(override?.text)}/${declaredLocales.length}`
                                    : ''}
                                </span>
                                <input
                                  type="text"
                                  placeholder={
                                    options.locale !== fallbackSourceLocale
                                      ? override?.text?.[fallbackSourceLocale] || undefined
                                      : undefined
                                  }
                                  value={override?.text?.[options.locale] ?? ''}
                                  onChange={(event) => {
                                    const nextOverrides = updateItemOverride(
                                      binding.itemOverrides,
                                      itemId,
                                      'text',
                                      options.locale,
                                      event.target.value,
                                    );
                                    const nextBinding = { ...binding };
                                    if (nextOverrides === undefined)
                                      delete nextBinding.itemOverrides;
                                    else nextBinding.itemOverrides = nextOverrides;
                                    props.onChange(nextBinding);
                                  }}
                                />
                              </label>
                              <label>
                                <span>
                                  {text.overrideLocation}
                                  {declaredLocales.length > 1
                                    ? ` · ${countFilled(override?.locationName)}/${declaredLocales.length}`
                                    : ''}
                                </span>
                                <input
                                  type="text"
                                  placeholder={
                                    options.locale !== fallbackSourceLocale
                                      ? override?.locationName?.[fallbackSourceLocale] || undefined
                                      : undefined
                                  }
                                  value={override?.locationName?.[options.locale] ?? ''}
                                  onChange={(event) => {
                                    const nextOverrides = updateItemOverride(
                                      binding.itemOverrides,
                                      itemId,
                                      'locationName',
                                      options.locale,
                                      event.target.value,
                                    );
                                    const nextBinding = { ...binding };
                                    if (nextOverrides === undefined)
                                      delete nextBinding.itemOverrides;
                                    else nextBinding.itemOverrides = nextOverrides;
                                    props.onChange(nextBinding);
                                  }}
                                />
                              </label>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                {binding.type === 'works' ? (
                  <div className="psb-bi-select-row">
                    <span className="psb-bi-select-label">{text.expandLabel}</span>
                    <SegmentedControl<'cover' | 'members'>
                      dataPsb={`binding-works-expand-${input.name}`}
                      disabled={disabled}
                      fullWidth
                      label={text.expandLabel}
                      onChange={(next) =>
                        props.onChange({
                          ...binding,
                          expand: next,
                        })
                      }
                      options={[
                        { value: 'cover', label: text.expandCover },
                        { value: 'members', label: text.expandMembers },
                      ]}
                      size="sm"
                      value={binding.expand ?? input.expand ?? 'cover'}
                    />
                  </div>
                ) : null}
                <MediaPickerModal
                  open={pickerOpen && !disabled}
                  kind={binding.type}
                  selectedIds={ids}
                  maxItems={maxItemsCap}
                  enforceMax={requirement?.allowUserLimit === false}
                  works={options.works}
                  assets={options.assets}
                  onToggle={toggleMediaSelection}
                  onClose={() => setPickerOpen(false)}
                />
              </>
            );
          })()}
        </div>
      ) : null}

      {missingExifDate ? (
        <p className="psb-bi-advisory" role="status" data-psb="advisory-missing-exif">
          {text.advisoryMissingExif}
        </p>
      ) : null}

      {pairedMismatch ? (
        <p className="psb-bi-advisory" role="status" data-psb="advisory-paired-compare">
          {text.advisoryPairedCompare.replace('{count}', String(liveMediaCount))}
        </p>
      ) : null}

      {insufficientCount ? (
        <>
          <p className="psb-bi-advisory" role="status" data-psb="advisory-insufficient">
            {text.advisoryInsufficient
              .replace('{actual}', String(liveMediaCount))
              .replace('{min}', String(requirement?.minItems ?? 0))}
          </p>
          {requirement?.insufficient === 'neutral-insufficient' ? (
            <div className="psb-bi-fallback-box">
              {(() => {
                const isConfirmed =
                  props.fallback?.mode === 'neutral-insufficient' &&
                  props.serverAckDigest !== undefined &&
                  props.fallback.acknowledgedDigest === props.serverAckDigest;
                return (
                  <Checkbox
                    checked={isConfirmed}
                    dataPsb={`fallback-confirm-${input.name}`}
                    disabled={disabled || props.serverAckDigest === undefined}
                    label={isConfirmed ? text.fallbackConfirmed : text.fallbackConfirm}
                    onCheckedChange={(checked) => {
                      if (disabled) return;
                      if (checked) {
                        if (props.serverAckDigest === undefined) {
                          return;
                        }
                        props.onFallbackChange({
                          mode: 'neutral-insufficient',
                          acknowledgedDigest: props.serverAckDigest,
                        });
                      } else {
                        props.onFallbackChange(null);
                      }
                    }}
                  />
                );
              })()}
            </div>
          ) : null}
        </>
      ) : null}

      {binding?.type === 'links' ? (
        <div className="psb-bi-param-group">
          {binding.entries.map((entry, index) => {
            const target = entry.target;
            const key =
              target.type === 'page'
                ? 'page:' + target.pageId
                : target.type === 'work'
                  ? 'work:' + target.workId
                  : target.type === 'external'
                    ? 'external'
                    : 'anchor:' + target.pageId + ':' + target.instanceId;
            const externalInvalid =
              target.type === 'external' && target.url !== '' && !isSafeExternalUrl(target.url);
            return (
              <div key={index} className="psb-bi-link-entry">
                <input
                  aria-label={text.linkLabel}
                  placeholder={
                    options.locale !== fallbackSourceLocale
                      ? entry.label[fallbackSourceLocale] || undefined
                      : undefined
                  }
                  value={entry.label[options.locale] ?? ''}
                  onChange={(event) =>
                    props.onChange({
                      ...binding,
                      entries: binding.entries.map((item, position) =>
                        position === index
                          ? {
                              ...item,
                              label: { ...item.label, [options.locale]: event.target.value },
                            }
                          : item,
                      ),
                    })
                  }
                />
                {declaredLocales.length > 1 ? (
                  <span className="psb-locale-progress num">
                    {`${countFilled(entry.label)}/${declaredLocales.length}`}
                  </span>
                ) : null}
                <Select
                  ariaLabel={text.linkTarget}
                  dataPsb={`binding-link-target-${index}`}
                  disabled={disabled}
                  onValueChange={(nextVal) => {
                    if (nextVal === 'external') {
                      props.onChange({
                        ...binding,
                        entries: binding.entries.map((item, position) =>
                          position === index
                            ? {
                                ...item,
                                target: {
                                  type: 'external' as const,
                                  url: target.type === 'external' ? target.url : '',
                                },
                              }
                            : item,
                        ),
                      });
                      return;
                    }
                    const [type, id, instanceId] = nextVal.split(':');
                    if (id === undefined) return;
                    const next =
                      type === 'page'
                        ? { type: 'page' as const, pageId: id }
                        : type === 'work'
                          ? { type: 'work' as const, workId: id }
                          : {
                              type: 'block-anchor' as const,
                              pageId: id,
                              instanceId: instanceId ?? id,
                            };
                    props.onChange({
                      ...binding,
                      entries: binding.entries.map((item, position) =>
                        position === index ? { ...item, target: next } : item,
                      ),
                    });
                  }}
                  options={[
                    ...(() => {
                      const anchorOption = resolveAnchorTargetOption(
                        target,
                        key,
                        options,
                        text.anchor,
                      );
                      if (
                        target.type === 'external' ||
                        key === '' ||
                        options.pages.some((p) => 'page:' + p.id === key) ||
                        options.works.some((w) => 'work:' + w.id === key)
                      ) {
                        return [];
                      }
                      if (anchorOption.valid) {
                        return anchorOption.label === undefined
                          ? []
                          : [{ value: key, label: anchorOption.label }];
                      }
                      return [
                        {
                          value: key,
                          label: `${boardText(uiLang).missingTargetPrefix} (${key})`,
                        },
                      ];
                    })(),
                    { value: 'external', label: text.externalLink },
                    ...options.pages.map((page) => ({
                      value: 'page:' + page.id,
                      label: `${text.page} · ${page.title}`,
                    })),
                    ...options.works.map((work) => ({
                      value: 'work:' + work.id,
                      label: `${text.work} · ${work.title}`,
                    })),
                    ...options.blocks.map((block, bIdx) => {
                      const m = catalogBlockForInstance(options.manifests ?? [], block);
                      const bTitle =
                        typeof block.params['headerTitle'] === 'string' &&
                        block.params['headerTitle'].trim() !== ''
                          ? block.params['headerTitle'].trim()
                          : m !== undefined
                            ? localizedName(m.manifest.name, uiLang)
                            : `${text.blocks} #${bIdx + 1}`;
                      return {
                        value: 'anchor:' + options.pageId + ':' + block.instanceId,
                        label: `${text.anchor} · ${bTitle}`,
                      };
                    }),
                  ]}
                  size="sm"
                  value={key === '' ? null : key}
                />
                {target.type === 'external' ? (
                  <>
                    <input
                      aria-label={text.externalUrl}
                      placeholder="https:// / mailto: / tel:"
                      value={target.url}
                      aria-invalid={externalInvalid}
                      onChange={(event) =>
                        props.onChange({
                          ...binding,
                          entries: binding.entries.map((item, position) =>
                            position === index
                              ? {
                                  ...item,
                                  target: { type: 'external', url: event.target.value },
                                }
                              : item,
                          ),
                        })
                      }
                    />
                    {externalInvalid ? <p role="alert">{text.invalidExternalUrl}</p> : null}
                  </>
                ) : null}
                <div className="psb-bi-select-row">
                  <span className="psb-bi-select-label">{text.linkRoleLabel}</span>
                  <SegmentedControl<LinkRole>
                    dataPsb={`binding-link-role-${index}`}
                    disabled={disabled}
                    fullWidth
                    label={text.linkRoleLabel}
                    onChange={(nextRole) =>
                      props.onChange({
                        ...binding,
                        entries: binding.entries.map((item, position) =>
                          position === index ? { ...item, role: nextRole } : item,
                        ),
                      })
                    }
                    options={[
                      { value: 'primary', label: text.linkRoles.primary },
                      { value: 'secondary', label: text.linkRoles.secondary },
                      { value: 'link', label: text.linkRoles.link },
                    ]}
                    size="sm"
                    value={entry.role ?? 'primary'}
                  />
                </div>
                <button
                  className="psb-button psb-button--sm"
                  type="button"
                  onClick={() =>
                    props.onChange({
                      ...binding,
                      entries: binding.entries.filter((_, position) => position !== index),
                    })
                  }
                >
                  {text.remove}
                </button>
              </div>
            );
          })}
          <div className="psb-inline-row">
            <button
              className="psb-button psb-button--sm"
              type="button"
              onClick={() =>
                props.onChange({
                  ...binding,
                  entries: [
                    ...binding.entries,
                    {
                      label: { [options.locale]: '' },
                      target: { type: 'page', pageId: options.pageId },
                    },
                  ],
                })
              }
            >
              {text.add}
            </button>
            <button
              className="psb-button psb-button--sm"
              type="button"
              onClick={() =>
                props.onChange({
                  ...binding,
                  entries: [
                    ...binding.entries,
                    {
                      label: { [options.locale]: '' },
                      target: { type: 'external', url: '' },
                    },
                  ],
                })
              }
            >
              {text.addExternal}
            </button>
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}

function transitionPreviewTransform(
  transitionId: ScrollTransitionId,
  pct: number,
): {
  readonly clipPath: string;
  readonly transform: string;
  readonly opacity: string;
  readonly filter: string;
} {
  const p = Math.max(0, Math.min(100, pct)) / 100;
  if (p >= 1 || transitionId === 'none') {
    return { clipPath: 'none', transform: 'none', opacity: '1', filter: 'none' };
  }
  switch (transitionId) {
    case 'stack-cover':
      return {
        clipPath: 'none',
        transform: `translateY(${Math.round((1 - p) * 60)}%)`,
        opacity: String((0.5 + 0.5 * p).toFixed(2)),
        filter: 'none',
      };
    case 'curtain-reveal':
      return {
        clipPath: `inset(${Math.round((1 - p) * 100)}% 0 0 0)`,
        transform: 'none',
        opacity: '1',
        filter: 'none',
      };
    case 'soft-glow':
      return {
        clipPath: 'none',
        transform: `scale(${(0.96 + 0.04 * p).toFixed(3)})`,
        opacity: String(p.toFixed(2)),
        filter: `brightness(${(0.75 + 0.25 * p).toFixed(2)})`,
      };
    case 'micro-parallax':
      return {
        clipPath: 'none',
        transform: `translateY(${Math.round((1 - p) * 28)}px)`,
        opacity: String((0.4 + 0.6 * p).toFixed(2)),
        filter: 'none',
      };
    case 'iris-open':
      return {
        clipPath: `circle(${Math.round(p * 85)}% at 50% 50%)`,
        transform: 'none',
        opacity: '1',
        filter: 'none',
      };
    case 'diagonal-blade':
      return {
        clipPath: `polygon(0 0, ${Math.round(p * 130)}% 0, ${Math.round(Math.max(0, p * 130 - 30))}% 100%, 0 100%)`,
        transform: 'none',
        opacity: '1',
        filter: 'none',
      };
    case 'louver-blinds':
      return {
        clipPath: `inset(0 ${Math.round((1 - p) * 45)}% 0 0)`,
        transform: `skewX(${((1 - p) * -4).toFixed(1)}deg)`,
        opacity: String((0.3 + 0.7 * p).toFixed(2)),
        filter: 'none',
      };
    case 'split-doors': {
      const insetX = Math.round((1 - p) * 50);
      return {
        clipPath: `inset(0 ${insetX}% 0 ${insetX}%)`,
        transform: 'none',
        opacity: '1',
        filter: 'none',
      };
    }
    case 'focus-dissolve':
      return {
        clipPath: 'none',
        transform: `scale(${(1.04 - 0.04 * p).toFixed(3)})`,
        opacity: String(p.toFixed(2)),
        filter: `blur(${((1 - p) * 6).toFixed(1)}px)`,
      };
    case 'horizon-wash':
      return {
        clipPath: `inset(0 0 ${Math.round((1 - p) * 100)}% 0)`,
        transform: 'none',
        opacity: String((0.4 + 0.6 * p).toFixed(2)),
        filter: 'none',
      };
    case 'concentric-ripple':
      return {
        clipPath: `ellipse(${Math.round(20 + p * 80)}% ${Math.round(15 + p * 85)}% at 50% 50%)`,
        transform: 'none',
        opacity: '1',
        filter: 'none',
      };
    case 'prism-diamond': {
      const half = Math.round(p * 100);
      return {
        clipPath: `polygon(50% ${50 - half}%, ${50 + half}% 50%, 50% ${50 + half}%, ${50 - half}% 50%)`,
        transform: 'none',
        opacity: '1',
        filter: 'none',
      };
    }
    case 'film-advance':
      return {
        clipPath: 'none',
        transform: `translateX(${Math.round((1 - p) * 75)}%)`,
        opacity: String((0.5 + 0.5 * p).toFixed(2)),
        filter: 'none',
      };
    default:
      return {
        clipPath: 'none',
        transform: `scale(${(0.95 + 0.05 * p).toFixed(3)})`,
        opacity: String(p.toFixed(2)),
        filter: 'none',
      };
  }
}

function BlockInspectorInner(props: {
  readonly block: EditableBlockInstance;
  readonly manifest: BlockManifestView | undefined;
  readonly manifests: readonly BlockManifestView[];
  readonly options: BindingOptions;
  readonly disabled?: boolean;
  readonly onChange: (block: EditableBlockInstance) => void;
  readonly pageHeading?: PageHeadingMode;
  readonly onPageHeadingChange?: (mode: PageHeadingMode) => void;
  readonly initialTab?: 'content' | 'appearance';
  readonly focusRequestNonce?: number;
  readonly fallbackDigests?: Readonly<Record<string, string>>;
  readonly client?: StudioClient;
  readonly previewTone?: BlockPreviewTone;
  readonly locales?: readonly string[];
  readonly sourceLocale?: string;
}): ReactElement {
  const uiLang = useUiLanguage();
  const text = blockText(uiLang);
  const bt = boardText(uiLang);
  const contextClient = useContext(StudioClientContext);
  const activeClient = props.client ?? contextClient ?? undefined;
  const isDisabled = props.disabled === true;
  const emitChange = (next: EditableBlockInstance): void => {
    if (!isDisabled) {
      props.onChange(next);
    }
  };
  const [transitionScrub, setTransitionScrub] = useState(55);
  const [activeTab, setActiveTab] = useState<'content' | 'appearance'>(
    props.initialTab ?? 'content',
  );
  const [prevFocusNonce, setPrevFocusNonce] = useState<number>(props.focusRequestNonce ?? 0);
  const focusNonce = props.focusRequestNonce ?? 0;
  if (focusNonce !== prevFocusNonce) {
    setPrevFocusNonce(focusNonce);
    if (focusNonce > 0 && activeTab !== 'content') {
      setActiveTab('content');
    }
  }
  const variant = props.manifest?.manifest.variants.find(
    (item) => item.id === props.block.variantId,
  );
  const currentOrigin = props.block.source === 'project' ? 'project' : 'official';
  const locale = props.options.locale;
  const variantDescription =
    variant?.description === undefined
      ? ''
      : pickLocalizedText(variant.description, uiLang, { sourceLocale: 'zh-CN' });

  const hasHeaderGroupInSchema =
    variant?.paramsSchema?.type === 'object' &&
    Object.values(variant.paramsSchema.properties).some((node) => node.uiGroup === 'header');
  const hasStandaloneHeaderSlot =
    !hasHeaderGroupInSchema && variant?.header?.hasHeadingSlot === true;

  const surface: BlockSurface = props.block.surface ?? {};
  const toneVal: SurfaceToneId = surface.tone ?? 'follow';
  const spacingVal: SurfaceSpacingId = surface.spacing ?? 'follow';
  const widthVal: SurfaceWidthId = surface.width ?? 'follow';
  const seamVal: SurfaceSeamId = surface.seam ?? 'follow';
  const transitionVal: ScrollTransitionId = surface.scrollTransition ?? 'none';

  const clickActionVal: BlockClickAction =
    props.block.clickAction ?? variant?.defaultClickAction ?? 'lightbox';
  const blockLink = props.block.blockLink;
  const blockLinkKey =
    blockLink === undefined
      ? ''
      : blockLink.type === 'page'
        ? 'page:' + blockLink.pageId
        : blockLink.type === 'work'
          ? 'work:' + blockLink.workId
          : blockLink.type === 'external'
            ? 'external'
            : 'anchor:' + blockLink.pageId + ':' + blockLink.instanceId;
  const blockLinkExternalInvalid =
    blockLink?.type === 'external' && blockLink.url !== '' && !isSafeExternalUrl(blockLink.url);

  const previewStyle = transitionPreviewTransform(transitionVal, transitionScrub);

  const tabContent = (
    <div className="psb-bi-tab-body">
      {variant?.paramsSchema === undefined ? null : (
        <ParamsFields
          id={'block-param-' + props.block.instanceId}
          schema={variant.paramsSchema}
          value={props.block.params}
          locale={locale}
          disabled={isDisabled}
          excludeGroup="header"
          onChange={(value) =>
            emitChange(replaceBlockParams(props.block, value as Record<string, unknown>))
          }
        />
      )}
      {props.manifest === undefined ? null : (
        <>
          <h3 className="psb-bi-bindings-title">{text.bindings}</h3>
          {props.manifest.manifest.inputs.map((input) => (
            <BindingField
              key={input.name}
              id={'block-input-' + props.block.instanceId + '-' + input.name}
              block={props.block}
              manifest={props.manifest}
              disabled={isDisabled}
              input={input}
              {...(variant?.contentRequirements?.[input.name] === undefined
                ? {}
                : { requirement: variant.contentRequirements[input.name] })}
              binding={props.block.bindings[input.name]}
              {...(props.block.fallbacks?.[input.name] === undefined
                ? {}
                : { fallback: props.block.fallbacks[input.name] })}
              {...(props.fallbackDigests?.[input.name] === undefined
                ? {}
                : { serverAckDigest: props.fallbackDigests[input.name] })}
              options={{ ...props.options, manifests: props.manifests }}
              {...(props.locales === undefined ? {} : { locales: props.locales })}
              {...(props.sourceLocale === undefined ? {} : { sourceLocale: props.sourceLocale })}
              onChange={(binding) =>
                emitChange(updateBlockBinding(props.block, input.name, binding))
              }
              onFallbackChange={(fallback) =>
                emitChange(updateBlockFallback(props.block, input.name, fallback))
              }
            />
          ))}
        </>
      )}
    </div>
  );

  const tabAppearance = (
    <div className="psb-bi-tab-body">
      {props.onPageHeadingChange !== undefined ? (
        <div className="psb-bi-surface-row">
          <div className="psb-bi-surface-head">
            <span>{text.pageHeadingLabel}</span>
          </div>
          <SegmentedControl<PageHeadingMode>
            disabled={isDisabled}
            label={text.pageHeadingLabel}
            value={props.pageHeading ?? 'auto'}
            options={[
              { value: 'auto', label: text.pageHeadingModes.auto },
              { value: 'show', label: text.pageHeadingModes.show },
              { value: 'hide', label: text.pageHeadingModes.hide },
            ]}
            onChange={(mode) => {
              if (!isDisabled) props.onPageHeadingChange?.(mode);
            }}
          />
          {props.pageHeading === 'show' && variant?.header?.suppressesPageHeading ? (
            <p className="psb-bi-advisory" role="status">
              {text.pageHeadingConflict}
            </p>
          ) : null}
        </div>
      ) : null}

      {hasHeaderGroupInSchema && variant?.paramsSchema !== undefined ? (
        <ParamsFields
          id={'block-header-' + props.block.instanceId}
          schema={variant.paramsSchema}
          value={props.block.params}
          locale={locale}
          disabled={isDisabled}
          onlyGroup="header"
          label={text.headerSection}
          onChange={(value) =>
            emitChange(replaceBlockParams(props.block, value as Record<string, unknown>))
          }
        />
      ) : null}

      {hasStandaloneHeaderSlot ? (
        <div className="psb-block-field">
          <label htmlFor={'block-header-preset-' + props.block.instanceId}>
            {text.headerSection}
          </label>
          <HeaderPresetPicker
            id={'block-header-preset-' + props.block.instanceId}
            disabled={isDisabled}
            value={
              typeof props.block.params['headerPreset'] === 'string'
                ? props.block.params['headerPreset']
                : variant?.header?.defaultPreset
            }
            locale={locale}
            uiLang={uiLang}
            label={text.headerSection}
            onChange={(presetId) =>
              emitChange(updateBlockParams(props.block, { headerPreset: presetId }))
            }
          />
        </div>
      ) : null}

      <details className="psb-bi-details" open data-psb="block-surface-section">
        <summary>
          <ChevronRightIcon aria-hidden="true" className="psb-details-chevron" size={14} />
          <span>{text.surfaceHeading}</span>
        </summary>
        <div className="psb-bi-details-body">
          <div className="psb-bi-surface-row">
            <div className="psb-bi-surface-head">
              <span>{text.surfaceToneLabel}</span>
              {toneVal === 'follow' ? null : (
                <span className="psb-bi-surface-badge is-override">{text.surfaceOverride}</span>
              )}
            </div>
            <Select
              label={text.surfaceToneLabel}
              size="sm"
              dataPsb="surface-tone"
              disabled={isDisabled}
              value={toneVal}
              options={SURFACE_TONE_IDS.map((id) => ({
                value: id,
                label: text.surfaceTones[id],
              }))}
              onValueChange={(next) =>
                emitChange(updateBlockSurface(props.block, { tone: next as SurfaceToneId }))
              }
            />
          </div>

          <div className="psb-bi-surface-row">
            <div className="psb-bi-surface-head">
              <span>{text.surfaceSpacingLabel}</span>
              {spacingVal === 'follow' ? null : (
                <span className="psb-bi-surface-badge is-override">{text.surfaceOverride}</span>
              )}
            </div>
            <Select
              label={text.surfaceSpacingLabel}
              size="sm"
              dataPsb="surface-spacing"
              disabled={isDisabled}
              value={spacingVal}
              options={SURFACE_SPACING_IDS.map((id) => ({
                value: id,
                label: text.surfaceSpacings[id],
              }))}
              onValueChange={(next) =>
                emitChange(updateBlockSurface(props.block, { spacing: next as SurfaceSpacingId }))
              }
            />
          </div>

          <div className="psb-bi-surface-row">
            <div className="psb-bi-surface-head">
              <span>{text.surfaceWidthLabel}</span>
              {widthVal === 'follow' ? null : (
                <span className="psb-bi-surface-badge is-override">{text.surfaceOverride}</span>
              )}
            </div>
            <Select
              label={text.surfaceWidthLabel}
              size="sm"
              dataPsb="surface-width"
              disabled={isDisabled}
              value={widthVal}
              options={SURFACE_WIDTH_IDS.map((id) => ({
                value: id,
                label: text.surfaceWidths[id],
              }))}
              onValueChange={(next) =>
                emitChange(updateBlockSurface(props.block, { width: next as SurfaceWidthId }))
              }
            />
          </div>

          <div className="psb-bi-surface-row">
            <div className="psb-bi-surface-head">
              <span>{text.surfaceSeamLabel}</span>
              {seamVal === 'follow' ? null : (
                <span className="psb-bi-surface-badge is-override">{text.surfaceOverride}</span>
              )}
            </div>
            <Select
              label={text.surfaceSeamLabel}
              size="sm"
              dataPsb="surface-seam"
              disabled={isDisabled}
              value={seamVal}
              options={SURFACE_SEAM_IDS.map((id) => ({
                value: id,
                label: text.surfaceSeams[id],
              }))}
              onValueChange={(next) =>
                emitChange(updateBlockSurface(props.block, { seam: next as SurfaceSeamId }))
              }
            />
          </div>

          <div className="psb-bi-surface-row">
            <div className="psb-bi-surface-head">
              <span>{text.scrollTransitionLabel}</span>
              {transitionVal === 'none' ? null : (
                <span className="psb-bi-surface-badge is-override">{text.surfaceOverride}</span>
              )}
            </div>
            <Select
              label={text.scrollTransitionLabel}
              size="sm"
              dataPsb="surface-scroll-transition"
              disabled={isDisabled}
              value={transitionVal}
              options={SCROLL_TRANSITION_IDS.map((id) => ({
                value: id,
                label: text.scrollTransitions[id],
              }))}
              onValueChange={(next) =>
                emitChange(
                  updateBlockSurface(props.block, {
                    scrollTransition: next as ScrollTransitionId,
                  }),
                )
              }
            />
            {transitionVal !== 'none' ? (
              <div className="psb-bi-trans-preview">
                <div className="psb-bi-trans-stage">
                  <div
                    className="psb-bi-trans-next"
                    style={{
                      clipPath: previewStyle.clipPath,
                      transform: previewStyle.transform,
                      opacity: previewStyle.opacity,
                      filter: previewStyle.filter,
                    }}
                  >
                    {text.scrollTransitions[transitionVal]}
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  aria-label={text.scrollTransitionPreview}
                  value={transitionScrub}
                  onChange={(event) => setTransitionScrub(Number(event.target.value))}
                />
              </div>
            ) : null}
          </div>
        </div>
      </details>

      <div className="psb-bi-surface-row" data-psb="block-click-action-section">
        <div className="psb-bi-surface-head">
          <span>{text.clickActionLabel}</span>
        </div>
        <Select
          label={text.clickActionLabel}
          size="sm"
          dataPsb="block-click-action"
          disabled={isDisabled}
          value={clickActionVal}
          options={BLOCK_CLICK_ACTIONS.map((action) => ({
            value: action,
            label: text.clickActions[action],
          }))}
          onValueChange={(next) => {
            const action = next as BlockClickAction;
            const defaultTarget: LinkTarget | undefined =
              action === 'link'
                ? (blockLink ?? { type: 'page', pageId: props.options.pageId })
                : undefined;
            emitChange(updateBlockClickAction(props.block, action, defaultTarget));
          }}
        />
        {clickActionVal === 'link' ? (
          <div className="psb-bi-param-group">
            <div className="psb-bi-select-row">
              <span className="psb-bi-select-label">{text.blockLinkTargetType}</span>
              <Select
                ariaLabel={text.blockLinkTargetType}
                dataPsb="block-link-target"
                disabled={isDisabled}
                onValueChange={(val) => {
                  if (val === 'external') {
                    emitChange(
                      updateBlockClickAction(props.block, 'link', {
                        type: 'external',
                        url: blockLink?.type === 'external' ? blockLink.url : '',
                      }),
                    );
                    return;
                  }
                  const [type, id, instanceId] = val.split(':');
                  if (!id) return;
                  const target: LinkTarget =
                    type === 'page'
                      ? { type: 'page', pageId: id }
                      : type === 'work'
                        ? { type: 'work', workId: id }
                        : { type: 'block-anchor', pageId: id, instanceId: instanceId ?? id };
                  emitChange(updateBlockClickAction(props.block, 'link', target));
                }}
                options={[
                  ...(() => {
                    const anchorOption = resolveAnchorTargetOption(
                      blockLink,
                      blockLinkKey,
                      props.options,
                      text.anchor,
                    );
                    if (blockLinkKey === '') {
                      return [];
                    }
                    if (
                      blockLink?.type === 'external' ||
                      props.options.pages.some((p) => 'page:' + p.id === blockLinkKey) ||
                      props.options.works.some((w) => 'work:' + w.id === blockLinkKey)
                    ) {
                      return [];
                    }
                    if (anchorOption.valid) {
                      return anchorOption.label === undefined
                        ? []
                        : [{ value: blockLinkKey, label: anchorOption.label }];
                    }
                    return [
                      {
                        value: blockLinkKey,
                        label: `${bt.missingTargetPrefix} (${blockLinkKey})`,
                      },
                    ];
                  })(),
                  { value: 'external', label: text.externalLink },
                  ...props.options.pages.map((page) => ({
                    value: 'page:' + page.id,
                    label: `${text.page} · ${page.title}`,
                  })),
                  ...props.options.works.map((work) => ({
                    value: 'work:' + work.id,
                    label: `${text.work} · ${work.title}`,
                  })),
                  ...props.options.blocks.map((block, bIdx) => {
                    const m = catalogBlockForInstance(props.manifests, block);
                    const bTitle =
                      typeof block.params['headerTitle'] === 'string' &&
                      block.params['headerTitle'].trim() !== ''
                        ? block.params['headerTitle'].trim()
                        : m !== undefined
                          ? localizedName(m.manifest.name, uiLang)
                          : `${text.blocks} #${bIdx + 1}`;
                    return {
                      value: 'anchor:' + props.options.pageId + ':' + block.instanceId,
                      label: `${text.anchor} · ${bTitle}`,
                    };
                  }),
                ]}
                placeholder={text.choose}
                size="sm"
                value={blockLinkKey === '' ? null : blockLinkKey}
              />
            </div>
            {blockLink?.type === 'external' ? (
              <div className="psb-block-field">
                <label htmlFor={'block-link-url-' + props.block.instanceId}>
                  {text.externalUrl}
                </label>
                <input
                  id={'block-link-url-' + props.block.instanceId}
                  type="text"
                  disabled={isDisabled}
                  placeholder="https:// / mailto: / tel:"
                  value={blockLink.url}
                  aria-invalid={blockLinkExternalInvalid}
                  onChange={(event) =>
                    emitChange(
                      updateBlockClickAction(props.block, 'link', {
                        type: 'external',
                        url: event.target.value,
                      }),
                    )
                  }
                />
                {blockLinkExternalInvalid ? <p role="alert">{text.invalidExternalUrl}</p> : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <section
      aria-label={text.inspector}
      className="psb-block-inspector"
      data-disabled={isDisabled ? 'true' : undefined}
    >
      <div className="psb-bi-top">
        <div className="psb-bi-top-head">
          <h2>
            {props.manifest === undefined
              ? text.inspector
              : localizedName(props.manifest.manifest.name, uiLang)}
          </h2>
          {currentOrigin === 'project' ? (
            <span className="psb-block-origin" data-origin={currentOrigin}>
              {text.originProject}
            </span>
          ) : null}
        </div>
        <div className="psb-bi-select-row">
          <span className="psb-bi-select-label">{text.replace}</span>
          <Select
            ariaLabel={text.replace}
            dataPsb="inspector-replace-block"
            disabled={isDisabled}
            onValueChange={(nextKey) => {
              const block = props.manifests.find((entry) => blockCatalogKey(entry) === nextKey);
              const first = block?.manifest.variants[0];
              if (block && first) emitChange(replaceBlock(props.block, block, first.id));
            }}
            options={props.manifests.map((entry) => {
              const label = localizedName(entry.manifest.name, uiLang);
              return {
                value: blockCatalogKey(entry),
                label: entry.origin === 'project' ? `${label} (${text.originProject})` : label,
              };
            })}
            placeholder={text.choose}
            size="sm"
            value={props.manifest === undefined ? null : blockCatalogKey(props.manifest)}
          />
        </div>
        {props.manifest === undefined ? (
          <p>{text.unavailable}</p>
        ) : (
          <>
            <div className="psb-bi-select-row">
              <span className="psb-bi-select-label">{text.variant}</span>
              <Select
                ariaLabel={text.variant}
                dataPsb="inspector-variant"
                disabled={isDisabled}
                onValueChange={(nextVariant) => {
                  if (props.manifest) {
                    emitChange(replaceBlock(props.block, props.manifest, nextVariant));
                  }
                }}
                options={props.manifest.manifest.variants.map((entry) => ({
                  value: entry.id,
                  label: localizedName(entry.name, uiLang),
                }))}
                size="sm"
                value={props.block.variantId}
              />
            </div>
            {variantDescription !== '' ? (
              <p className="psb-bi-variant-desc" data-psb="inspector-variant-description">
                {variantDescription}
              </p>
            ) : null}
            {props.manifest.manifest.variants.length > 1 && variant?.preview !== undefined ? (
              <div className="psb-bi-variant-thumb" data-psb="inspector-variant-thumb">
                <BlockThumbImage
                  block={props.manifest}
                  client={activeClient}
                  fallback={<span className="psb-bi-variant-thumb-fallback" aria-hidden="true" />}
                  tone={props.previewTone ?? 'dark'}
                  variantId={props.block.variantId}
                />
              </div>
            ) : null}
          </>
        )}
      </div>

      {props.manifest === undefined ? null : (
        <Tabs
          value={activeTab}
          onValueChange={(next) => setActiveTab(next === 'appearance' ? 'appearance' : 'content')}
          variant="underline"
          dataPsb="block-inspector-tabs"
          label={text.inspector}
          items={[
            {
              value: 'content',
              label: text.tabContentParams,
              content: tabContent,
              testId: 'inspector-tab-content',
            },
            {
              value: 'appearance',
              label: text.tabHeaderAppearance,
              content: tabAppearance,
              testId: 'inspector-tab-appearance',
            },
          ]}
        />
      )}
    </section>
  );
}

export const BlockInspector = memo(BlockInspectorInner);
