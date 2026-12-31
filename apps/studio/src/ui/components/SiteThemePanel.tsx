/**
 * 全站视觉外观五维编辑器（Stage 4 SiteTheme）：
 * 配色（palette）/ 字体组合（fontPair）/ 圆角阶梯（radiusTier）/ 按钮家族（buttonKit）/ 字阶比例（scalePreset）。
 * 供页面编辑器的「全站外观」页签（M3）与设置页（M5）共享复用。
 */
import { startTransition, type ReactElement, useRef, useState } from 'react';
import {
  SITE_BUTTON_KIT_IDS,
  SITE_FONT_PAIR_IDS,
  SITE_PALETTE_IDS,
  SITE_RADIUS_TIER_IDS,
  SITE_SCALE_PRESET_IDS,
} from '@psb/core-schema';
import {
  SegmentedControl,
  useFluidTabIndicator,
  useScrollEdgeFade,
  useTablistKeyboard,
} from '@psb/ui-kit';

import { messages, useUiLanguage } from '../app/messages.js';
import type {
  SiteButtonKitIdView,
  SiteFontPairIdView,
  SitePaletteIdView,
  SiteScalePresetIdView,
  SiteThemeView,
} from '../data/types.js';

export interface SiteThemePanelProps {
  readonly value: SiteThemeView | undefined;
  readonly onChange: (next: SiteThemeView) => void;
  readonly disabled?: boolean;
  readonly compact?: boolean;
}

type ButtonKitGroupKey = 'classic' | 'editorial' | 'craft' | 'softMinimal';
type ButtonKitFilterKey = 'all' | ButtonKitGroupKey;

const BUTTON_KIT_GROUP_ORDER: readonly ButtonKitGroupKey[] = [
  'classic',
  'editorial',
  'craft',
  'softMinimal',
];

const BUTTON_KIT_GROUP_MAP: Readonly<Record<SiteButtonKitIdView, ButtonKitGroupKey>> = {
  'minimal-rail': 'classic',
  'serif-underline': 'classic',
  'editorial-pill': 'classic',
  'orb-arrow': 'classic',
  'curtain-fill': 'classic',
  'gallery-tag': 'classic',
  'monolith-slab': 'classic',
  'signal-dot-link': 'classic',
  'liquid-glass': 'editorial',
  'double-hairline': 'editorial',
  'split-duo-badge': 'editorial',
  'soft-sculpt': 'editorial',
  'kinetic-underline-box': 'editorial',
  'hover-bloom-ghost': 'editorial',
  'kinetic-roller-type': 'editorial',
  'elastic-underline-badge': 'editorial',
  'spotlight-halo-touch': 'editorial',
  'magnetic-pill-ring': 'editorial',
  'editorial-index-num': 'editorial',
  'frosted-ink-badge': 'editorial',
  'chamfer-octa-plate': 'craft',
  'ribbon-fold-corner': 'craft',
  'vertical-spine-pair': 'craft',
  'museum-plinth-elevated': 'craft',
  'corner-reticle-marks': 'craft',
  'twin-notch-ticket': 'craft',
  'split-curtain-lift': 'craft',
  'hairline-pill-notch': 'craft',
  'diagonal-chevron-tab': 'craft',
  'dotted-stitch-folio': 'craft',
  'sliding-pill-shutter': 'craft',
  'underline-orbit-dot': 'craft',
  'slash-index-tab': 'craft',
  'contact-slip': 'craft',
  'aperture-bezel': 'craft',
  'sm-kit-01': 'softMinimal',
  'sm-kit-02': 'softMinimal',
  'sm-kit-03': 'softMinimal',
  'sm-kit-04': 'softMinimal',
  'sm-kit-05': 'softMinimal',
};

const BUTTON_KITS_BY_GROUP: Readonly<Record<ButtonKitGroupKey, readonly SiteButtonKitIdView[]>> = {
  classic: SITE_BUTTON_KIT_IDS.filter((id) => BUTTON_KIT_GROUP_MAP[id] === 'classic'),
  editorial: SITE_BUTTON_KIT_IDS.filter((id) => BUTTON_KIT_GROUP_MAP[id] === 'editorial'),
  craft: SITE_BUTTON_KIT_IDS.filter((id) => BUTTON_KIT_GROUP_MAP[id] === 'craft'),
  softMinimal: SITE_BUTTON_KIT_IDS.filter((id) => BUTTON_KIT_GROUP_MAP[id] === 'softMinimal'),
};

const PALETTE_SWATCHES: Readonly<
  Record<SitePaletteIdView, { readonly bg: string; readonly accent: string; readonly ink: string }>
> = {
  darkroom: { bg: '#0b0c0e', accent: '#ddc28e', ink: '#f0eee6' },
  cinema: { bg: '#141518', accent: '#d8c39e', ink: '#eceae4' },
  paper: { bg: '#F7F5F0', accent: '#8B6D3B', ink: '#1E1D1B' },
  pure: { bg: '#FAFAFA', accent: '#2F5D50', ink: '#171717' },
};

const FONT_SPECIMEN: Readonly<
  Record<SiteFontPairIdView, { readonly sampleClass: string; readonly sampleText: string }>
> = {
  'sans-modern': { sampleClass: 'psb-theme-font-sample--sans', sampleText: 'Aa' },
  'serif-editorial': { sampleClass: 'psb-theme-font-sample--serif', sampleText: 'Aa' },
  'mono-catalog': { sampleClass: 'psb-theme-font-sample--mono', sampleText: 'Aa 01' },
};

export function SiteThemePanel(props: SiteThemePanelProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.siteTheme;
  const [activeKitGroup, setActiveKitGroup] = useState<ButtonKitFilterKey>('all');
  const radiusGroupRef = useRef<HTMLDivElement | null>(null);
  const kitScrollRef = useRef<HTMLDivElement | null>(null);
  const kitTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: activeKitGroup,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: `${lang}:${props.compact === true ? '1' : '0'}`,
  });
  const kitTabsFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: kitTabsFluid.containerRef,
    layoutKey: `${lang}:${props.compact === true ? '1' : '0'}`,
  });
  const kitScrollFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'y',
    ref: kitScrollRef,
    layoutKey: `${activeKitGroup}:${props.compact === true ? '1' : '0'}`,
  });
  useTablistKeyboard(radiusGroupRef, {
    orientation: 'horizontal',
    itemSelector: '[role="radio"]',
  });
  const current: Required<SiteThemeView> = {
    palette: props.value?.palette ?? 'darkroom',
    fontPair: props.value?.fontPair ?? 'sans-modern',
    radiusTier: props.value?.radiusTier ?? 'soft',
    buttonKit: props.value?.buttonKit ?? 'minimal-rail',
    scalePreset: props.value?.scalePreset ?? 'standard',
  };

  const update = <K extends keyof SiteThemeView>(key: K, nextValue: SiteThemeView[K]): void => {
    if (props.disabled === true) {
      return;
    }
    startTransition(() => {
      props.onChange({
        ...props.value,
        [key]: nextValue,
      });
    });
  };

  const visibleGroups: readonly ButtonKitGroupKey[] =
    activeKitGroup === 'all' ? BUTTON_KIT_GROUP_ORDER : [activeKitGroup];

  const renderKitCard = (id: SiteButtonKitIdView): ReactElement => {
    const selected = current.buttonKit === id;
    return (
      <button
        aria-pressed={selected}
        className="psb-theme-kit-btn"
        data-psb={`site-theme-button-${id}`}
        disabled={props.disabled === true}
        key={id}
        onClick={() => {
          update('buttonKit', id);
        }}
        title={text.buttonKits[id]}
        type="button"
      >
        <span aria-hidden="true" className="psb-theme-kit-stage">
          <span className="psb-theme-kit-preview" data-kit={id}>
            {text.previewButtonText}
          </span>
        </span>
        <span className="psb-theme-kit-name">{text.buttonKits[id]}</span>
      </button>
    );
  };

  return (
    <div
      className="psb-site-theme-panel"
      data-compact={props.compact === true ? 'true' : undefined}
      data-psb="site-theme-panel"
    >
      <section className="psb-site-theme-group" aria-label={text.paletteLabel}>
        <h4 className="psb-site-theme-label">{text.paletteLabel}</h4>
        <div className="psb-theme-swatch-grid">
          {SITE_PALETTE_IDS.map((id) => {
            const swatch = PALETTE_SWATCHES[id];
            const selected = current.palette === id;
            return (
              <button
                aria-pressed={selected}
                className="psb-theme-swatch-btn"
                data-psb={`site-theme-palette-${id}`}
                disabled={props.disabled === true}
                key={id}
                onClick={() => {
                  update('palette', id);
                }}
                type="button"
              >
                <span
                  aria-hidden="true"
                  className="psb-theme-swatch-chip"
                  style={{ backgroundColor: swatch.bg, borderColor: swatch.ink }}
                >
                  <span
                    className="psb-theme-swatch-dot"
                    style={{ backgroundColor: swatch.accent }}
                  />
                </span>
                <span className="psb-theme-swatch-name">{text.palettes[id]}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="psb-site-theme-group" aria-label={text.fontPairLabel}>
        <h4 className="psb-site-theme-label">{text.fontPairLabel}</h4>
        <div className="psb-theme-font-grid">
          {SITE_FONT_PAIR_IDS.map((id) => {
            const selected = current.fontPair === id;
            return (
              <button
                aria-pressed={selected}
                className="psb-theme-font-btn"
                data-psb={`site-theme-font-${id}`}
                disabled={props.disabled === true}
                key={id}
                onClick={() => {
                  update('fontPair', id);
                }}
                type="button"
              >
                <span
                  aria-hidden="true"
                  className={`psb-theme-font-sample ${FONT_SPECIMEN[id].sampleClass}`}
                >
                  {FONT_SPECIMEN[id].sampleText}
                </span>
                <span className="psb-theme-font-name">{text.fontPairs[id]}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="psb-site-theme-group" aria-label={text.radiusTierLabel}>
        <h4 className="psb-site-theme-label">{text.radiusTierLabel}</h4>
        <div
          aria-label={text.radiusTierLabel}
          className="psb-theme-radius-grid"
          data-psb="site-theme-radius"
          ref={radiusGroupRef}
          role="radiogroup"
        >
          {SITE_RADIUS_TIER_IDS.map((id) => {
            const selected = current.radiusTier === id;
            return (
              <button
                aria-checked={selected}
                className="psb-theme-radius-btn"
                data-psb={`site-theme-radius-${id}`}
                data-radius-tier={id}
                disabled={props.disabled === true}
                key={id}
                onClick={() => {
                  update('radiusTier', id);
                }}
                role="radio"
                tabIndex={selected ? 0 : -1}
                type="button"
              >
                <span aria-hidden="true" className="psb-theme-radius-glyph" data-radius-tier={id} />
                <span className="psb-theme-radius-name">{text.radiusTiers[id]}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="psb-site-theme-group" aria-label={text.buttonKitLabel}>
        <div className="psb-theme-kit-header">
          <h4 className="psb-site-theme-label">{text.buttonKitLabel}</h4>
          <span className="psb-theme-kit-current" data-psb="site-theme-kit-current">
            {text.buttonKits[current.buttonKit]}
          </span>
        </div>
        <div
          {...kitTabsFluid.railProps}
          className={`psb-theme-kit-tabs ${kitTabsFade.className}`}
          data-psb="site-theme-kit-groups"
          role="group"
          aria-label={text.buttonKitLabel}
        >
          {kitTabsFluid.indicator}
          {(['all', ...BUTTON_KIT_GROUP_ORDER] as const).map((groupKey) => {
            const count =
              groupKey === 'all'
                ? SITE_BUTTON_KIT_IDS.length
                : BUTTON_KITS_BY_GROUP[groupKey].length;
            const pressed = activeKitGroup === groupKey;
            return (
              <button
                aria-pressed={pressed}
                className="psb-theme-kit-tab"
                data-psb={`site-theme-kit-group-${groupKey}`}
                key={groupKey}
                onClick={() => {
                  startTransition(() => {
                    setActiveKitGroup(groupKey);
                  });
                }}
                type="button"
              >
                <span>{text.buttonKitGroups[groupKey]}</span>
                <span className="psb-theme-kit-tab-count">{count}</span>
              </button>
            );
          })}
        </div>
        <div ref={kitScrollRef} className={`psb-theme-kit-scroll ${kitScrollFade.className}`}>
          {visibleGroups.map((groupKey) => (
            <div className="psb-theme-kit-section" key={groupKey}>
              {activeKitGroup === 'all' ? (
                <div className="psb-theme-kit-section-title">{text.buttonKitGroups[groupKey]}</div>
              ) : null}
              <div className="psb-theme-kit-grid">
                {BUTTON_KITS_BY_GROUP[groupKey].map((id) => renderKitCard(id))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="psb-site-theme-group" aria-label={text.scalePresetLabel}>
        <h4 className="psb-site-theme-label">{text.scalePresetLabel}</h4>
        <div className="psb-theme-segmented-wrap" data-psb="site-theme-scale">
          <SegmentedControl<SiteScalePresetIdView>
            disabled={props.disabled === true}
            label={text.scalePresetLabel}
            onChange={(next) => {
              update('scalePreset', next);
            }}
            options={SITE_SCALE_PRESET_IDS.map((id) => ({
              value: id,
              label: text.scalePresets[id],
            }))}
            value={current.scalePreset}
          />
        </div>
      </section>
    </div>
  );
}
