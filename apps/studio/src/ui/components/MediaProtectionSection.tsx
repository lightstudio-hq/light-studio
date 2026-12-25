import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { Checkbox, InlineAlert } from '@psb/ui-kit';
import { interpolate, messages, pickText, useUiLanguage, type Locale } from '../app/messages.js';

const LOGO_MISSING_ALERT: Readonly<Record<Locale, string>> = {
  'zh-CN': '已启用图片徽标水印，请先选择一张 PNG 素材后再保存或重绘。',
  'zh-TW': '已啟用圖片徽標浮水印，請先選擇一張 PNG 素材後再儲存或重繪。',
  en: 'Logo watermark is enabled. Select a PNG asset before saving or reapplying.',
  ja: 'ロゴ透かしが有効です。保存または再適用する前に PNG 素材を選択してください。',
};
import { normalizeMediaProtection } from './media-protection-model.js';
import type {
  AssetSummaryView,
  ExifFrameFieldsView,
  MediaProtectionSettingsView,
  WatermarkPositionView,
  WatermarkSettingsView,
} from '../data/types.js';
import { useSafeAssetImageUrl } from '../features/library/use-safe-image.js';

function overlayPositionStyle(
  position: WatermarkPositionView,
  marginPct: number,
  opacity: number,
  scale: number,
): CSSProperties {
  const pct = `${(marginPct * 100).toFixed(1)}%`;
  const fontSize = `${Math.max(11, Math.round(scale * 92))}px`;
  const base: CSSProperties = { opacity, fontSize };
  switch (position) {
    case 'top-left':
      return { ...base, left: pct, top: pct };
    case 'top-right':
      return { ...base, right: pct, top: pct };
    case 'bottom-left':
      return { ...base, left: pct, bottom: pct };
    case 'center':
      return { ...base, left: '50%', top: '50%', transform: 'translate(-50%, -50%)' };
    case 'bottom-right':
    default:
      return { ...base, right: pct, bottom: pct };
  }
}

const SAMPLE_PREVIEW_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600">' +
      '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#1f2937"/><stop offset="58%" stop-color="#475569"/>' +
      '<stop offset="100%" stop-color="#94a3b8"/></linearGradient></defs>' +
      '<rect width="900" height="600" fill="url(#sky)"/>' +
      '<circle cx="670" cy="170" r="46" fill="#fef3c7" opacity="0.88"/>' +
      '<path d="M0 410 Q210 330 430 390 T900 365 L900 600 L0 600 Z" fill="#18181b"/>' +
      '<path d="M0 465 Q280 415 560 460 T900 440 L900 600 L0 600 Z" fill="#09090b" opacity="0.85"/>' +
      '</svg>',
  );

export function MediaProtectionSection(props: {
  readonly value: MediaProtectionSettingsView;
  readonly disabled: boolean;
  readonly siteAuthor: string;
  readonly sampleAsset: AssetSummaryView | null;
  readonly pngAssets: readonly AssetSummaryView[];
  readonly reapplying: boolean;
  readonly reapplySummary: string | null;
  readonly reapplyError: string | null;
  readonly onChange: (next: MediaProtectionSettingsView) => void;
  readonly onSaveAndReapply: () => void;
}): ReactElement {
  const lang = useUiLanguage();
  const mp = messages.mediaProtection;
  const normalized = useMemo(() => normalizeMediaProtection(props.value), [props.value]);
  const logoMissing =
    normalized.watermark.enabled &&
    normalized.watermark.mode === 'logo' &&
    !normalized.watermark.logoAssetId &&
    !(normalized.watermark.logoPath && normalized.watermark.logoPath.trim().length > 0);
  const sampleUrl = useSafeAssetImageUrl(props.sampleAsset?.id ?? null, 960);
  const logoPreviewUrl = useSafeAssetImageUrl(
    normalized.watermark.mode === 'logo' ? (normalized.watermark.logoAssetId ?? null) : null,
    480,
  );
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const updateWatermark = (patch: Partial<WatermarkSettingsView>): void => {
    props.onChange({
      ...normalized,
      watermark: { ...normalized.watermark, ...patch },
    });
  };

  const updateExifFrame = (
    patch: Partial<{
      enabled: boolean;
      theme: 'paper' | 'ink';
      borderRatio: number;
      fields: ExifFrameFieldsView;
    }>,
  ): void => {
    props.onChange({
      ...normalized,
      exifFrame: { ...normalized.exifFrame, ...patch },
    });
  };

  const updateAntiTheft = (
    patch: Partial<{
      enabled: boolean;
      disableContextMenu: boolean;
      disableDrag: boolean;
      noticeText: string;
    }>,
  ): void => {
    props.onChange({
      ...normalized,
      antiTheft: { ...normalized.antiTheft, ...patch },
    });
  };

  const sampleTitle = props.sampleAsset?.title || mp.previewSampleTitle;
  const sampleExif = props.sampleAsset?.exif;
  const leftPreviewParts: string[] = [];
  if (normalized.exifFrame.fields.title) leftPreviewParts.push(sampleTitle);
  if (normalized.exifFrame.fields.author && props.siteAuthor.trim().length > 0) {
    leftPreviewParts.push(props.siteAuthor.trim());
  }
  if (normalized.exifFrame.fields.camera) {
    leftPreviewParts.push(sampleExif?.camera || 'Fujifilm X-T5');
  }
  if (normalized.exifFrame.fields.lens) {
    leftPreviewParts.push(sampleExif?.lens || 'XF 35mm F1.4 R');
  }

  const rightPreviewParts: string[] = [];
  if (normalized.exifFrame.fields.exposure) {
    rightPreviewParts.push(
      sampleExif?.focalLength || '35mm',
      sampleExif?.aperture || 'f/2.0',
      sampleExif?.shutter || '1/250s',
      sampleExif?.iso ? `ISO ${sampleExif.iso}` : 'ISO 200',
    );
  }
  if (normalized.exifFrame.fields.year) {
    rightPreviewParts.push(sampleExif?.capturedAt?.slice(0, 4) || '2026');
  }

  const triggerPreviewNotice = (): void => {
    if (!normalized.antiTheft.enabled || !normalized.antiTheft.disableContextMenu) {
      return;
    }
    setToastVisible(true);
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastVisible(false);
    }, 1800);
  };

  return (
    <>
      <p className="st-row-sub" style={{ margin: '0 0 12px' }}>
        {mp.chapterLead}
      </p>

      {/* 1. 水印 */}
      <div className="st-subhead">
        <h3 className="st-subhead-label">{mp.watermarkGroup}</h3>
      </div>

      <div className="st-row-spread">
        <div className="st-row-spread-text st-row-info">
          <span className="st-row-main">{mp.watermarkEnable}</span>
        </div>
        <div className="st-row-actions st-row-control">
          <button
            aria-checked={normalized.watermark.enabled}
            aria-label={mp.watermarkEnable}
            className="st-switch"
            data-psb="protection-watermark-switch"
            disabled={props.disabled}
            onClick={() => updateWatermark({ enabled: !normalized.watermark.enabled })}
            role="switch"
            type="button"
          />
        </div>
      </div>

      {normalized.watermark.enabled ? (
        <>
          <div className="st-row">
            <div className="st-row-info">
              <label className="st-row-label" htmlFor="protection-wm-mode">
                {mp.watermarkMode}
              </label>
            </div>
            <div className="st-row-ctrl st-row-control">
              <select
                className="field-select"
                data-psb="protection-watermark-mode"
                disabled={props.disabled}
                id="protection-wm-mode"
                onChange={(event) =>
                  updateWatermark({ mode: event.target.value as 'text' | 'logo' })
                }
                value={normalized.watermark.mode}
              >
                <option value="text">{mp.watermarkModeText}</option>
                <option value="logo">{mp.watermarkModeLogo}</option>
              </select>
            </div>
          </div>

          {normalized.watermark.mode === 'text' ? (
            <div className="st-row">
              <div className="st-row-info">
                <label className="st-row-label" htmlFor="protection-wm-text">
                  {mp.watermarkText}
                </label>
              </div>
              <div className="st-row-ctrl st-row-control">
                <input
                  className="field-input"
                  data-psb="protection-watermark-text"
                  disabled={props.disabled}
                  id="protection-wm-text"
                  maxLength={120}
                  onChange={(event) => updateWatermark({ text: event.target.value })}
                  placeholder={mp.watermarkTextPlaceholder}
                  type="text"
                  value={normalized.watermark.text}
                />
              </div>
            </div>
          ) : (
            <div className="st-row">
              <div className="st-row-info">
                <label className="st-row-label" htmlFor="protection-wm-logo">
                  {mp.watermarkLogoAsset}
                </label>
              </div>
              <div className="st-row-ctrl st-row-control">
                <select
                  aria-invalid={logoMissing}
                  className="field-select"
                  data-psb="protection-watermark-logo"
                  disabled={props.disabled}
                  id="protection-wm-logo"
                  onChange={(event) =>
                    updateWatermark({
                      logoAssetId: event.target.value === '' ? null : event.target.value,
                    })
                  }
                  value={normalized.watermark.logoAssetId ?? ''}
                >
                  <option value="">{mp.watermarkLogoNone}</option>
                  {props.pngAssets.map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      {asset.title || asset.path}
                    </option>
                  ))}
                </select>
                {logoMissing ? (
                  <div
                    className="st-inline-err"
                    data-psb="protection-logo-missing-err"
                    role="alert"
                  >
                    {pickText(LOGO_MISSING_ALERT, lang)}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          <div className="st-row">
            <div className="st-row-info">
              <label className="st-row-label" htmlFor="protection-wm-position">
                {mp.watermarkPosition}
              </label>
            </div>
            <div className="st-row-ctrl st-row-control">
              <select
                className="field-select"
                data-psb="protection-watermark-position"
                disabled={props.disabled}
                id="protection-wm-position"
                onChange={(event) =>
                  updateWatermark({ position: event.target.value as WatermarkPositionView })
                }
                value={normalized.watermark.position}
              >
                <option value="bottom-right">{mp.posBottomRight}</option>
                <option value="bottom-left">{mp.posBottomLeft}</option>
                <option value="top-right">{mp.posTopRight}</option>
                <option value="top-left">{mp.posTopLeft}</option>
                <option value="center">{mp.posCenter}</option>
              </select>
            </div>
          </div>

          <div className="st-row">
            <div className="st-row-info">
              <label className="st-row-label" htmlFor="protection-wm-opacity">
                {mp.watermarkOpacity}
              </label>
            </div>
            <div className="st-row-ctrl st-row-control psb-range-row">
              <input
                data-psb="protection-watermark-opacity"
                disabled={props.disabled}
                id="protection-wm-opacity"
                max={0.95}
                min={0.1}
                onChange={(event) => updateWatermark({ opacity: Number(event.target.value) })}
                step={0.05}
                type="range"
                value={normalized.watermark.opacity}
              />
              <span className="psb-range-val">
                {Math.round(normalized.watermark.opacity * 100)}%
              </span>
            </div>
          </div>

          <div className="st-row">
            <div className="st-row-info">
              <label className="st-row-label" htmlFor="protection-wm-scale">
                {mp.watermarkScale}
              </label>
            </div>
            <div className="st-row-ctrl st-row-control psb-range-row">
              <input
                data-psb="protection-watermark-scale"
                disabled={props.disabled}
                id="protection-wm-scale"
                max={0.4}
                min={0.05}
                onChange={(event) => updateWatermark({ scale: Number(event.target.value) })}
                step={0.01}
                type="range"
                value={normalized.watermark.scale}
              />
              <span className="psb-range-val">{Math.round(normalized.watermark.scale * 100)}%</span>
            </div>
          </div>

          <div className="st-row">
            <div className="st-row-info">
              <label className="st-row-label" htmlFor="protection-wm-margin">
                {mp.watermarkMargin}
              </label>
            </div>
            <div className="st-row-ctrl st-row-control psb-range-row">
              <input
                data-psb="protection-watermark-margin"
                disabled={props.disabled}
                id="protection-wm-margin"
                max={0.15}
                min={0.01}
                onChange={(event) => updateWatermark({ margin: Number(event.target.value) })}
                step={0.01}
                type="range"
                value={normalized.watermark.margin}
              />
              <span className="psb-range-val">
                {Math.round(normalized.watermark.margin * 100)}%
              </span>
            </div>
          </div>
        </>
      ) : null}

      {/* 2. EXIF 底框 */}
      <div className="st-subhead">
        <h3 className="st-subhead-label">{mp.exifFrameGroup}</h3>
      </div>

      <div className="st-row-spread">
        <div className="st-row-spread-text st-row-info">
          <span className="st-row-main">{mp.exifFrameEnable}</span>
        </div>
        <div className="st-row-actions st-row-control">
          <button
            aria-checked={normalized.exifFrame.enabled}
            aria-label={mp.exifFrameEnable}
            className="st-switch"
            data-psb="protection-exif-switch"
            disabled={props.disabled}
            onClick={() => updateExifFrame({ enabled: !normalized.exifFrame.enabled })}
            role="switch"
            type="button"
          />
        </div>
      </div>

      {normalized.exifFrame.enabled ? (
        <>
          <div className="st-row">
            <div className="st-row-info">
              <label className="st-row-label" htmlFor="protection-ef-theme">
                {mp.exifFrameTheme}
              </label>
            </div>
            <div className="st-row-ctrl st-row-control">
              <select
                className="field-select"
                data-psb="protection-exif-theme"
                disabled={props.disabled}
                id="protection-ef-theme"
                onChange={(event) =>
                  updateExifFrame({ theme: event.target.value as 'paper' | 'ink' })
                }
                value={normalized.exifFrame.theme}
              >
                <option value="paper">{mp.exifFrameThemePaper}</option>
                <option value="ink">{mp.exifFrameThemeInk}</option>
              </select>
            </div>
          </div>

          <div className="st-row">
            <div className="st-row-info">
              <label className="st-row-label" htmlFor="protection-ef-ratio">
                {mp.exifFrameBorderRatio}
              </label>
            </div>
            <div className="st-row-ctrl st-row-control psb-range-row">
              <input
                data-psb="protection-exif-ratio"
                disabled={props.disabled}
                id="protection-ef-ratio"
                max={0.24}
                min={0.08}
                onChange={(event) => updateExifFrame({ borderRatio: Number(event.target.value) })}
                step={0.01}
                type="range"
                value={normalized.exifFrame.borderRatio}
              />
              <span className="psb-range-val">
                {Math.round(normalized.exifFrame.borderRatio * 100)}%
              </span>
            </div>
          </div>

          <div className="st-row">
            <div className="st-row-info">
              <span className="st-row-label">{mp.exifFrameFields}</span>
            </div>
            <div className="st-row-ctrl st-row-control psb-fields-grid">
              {(
                [
                  ['camera', mp.fieldCamera],
                  ['lens', mp.fieldLens],
                  ['exposure', mp.fieldExposure],
                  ['year', mp.fieldYear],
                  ['title', mp.fieldTitle],
                  ['author', mp.fieldAuthor],
                ] as const
              ).map(([fieldKey, label]) => (
                <Checkbox
                  checked={normalized.exifFrame.fields[fieldKey]}
                  disabled={props.disabled}
                  key={fieldKey}
                  label={label}
                  onCheckedChange={(checked) =>
                    updateExifFrame({
                      fields: { ...normalized.exifFrame.fields, [fieldKey]: checked },
                    })
                  }
                />
              ))}
            </div>
          </div>

          <InlineAlert tone="info">{mp.gpsBoundaryNote}</InlineAlert>
        </>
      ) : null}

      {/* 3. 防右键与禁拖拽 */}
      <div className="st-subhead">
        <h3 className="st-subhead-label">{mp.antiTheftGroup}</h3>
      </div>

      <div className="st-row-spread">
        <div className="st-row-spread-text st-row-info">
          <span className="st-row-main">{mp.antiTheftEnable}</span>
          <span className="st-row-sub">{mp.antiTheftEnableDesc}</span>
        </div>
        <div className="st-row-actions st-row-control">
          <button
            aria-checked={normalized.antiTheft.enabled}
            aria-label={mp.antiTheftEnable}
            className="st-switch"
            data-psb="protection-antitheft-switch"
            disabled={props.disabled}
            onClick={() => updateAntiTheft({ enabled: !normalized.antiTheft.enabled })}
            role="switch"
            type="button"
          />
        </div>
      </div>

      {normalized.antiTheft.enabled ? (
        <>
          <div className="st-row-spread">
            <div className="st-row-spread-text st-row-info">
              <span className="st-row-main">{mp.antiTheftContextMenu}</span>
            </div>
            <div className="st-row-actions st-row-control">
              <button
                aria-checked={normalized.antiTheft.disableContextMenu}
                aria-label={mp.antiTheftContextMenu}
                className="st-switch"
                disabled={props.disabled}
                onClick={() =>
                  updateAntiTheft({
                    disableContextMenu: !normalized.antiTheft.disableContextMenu,
                  })
                }
                role="switch"
                type="button"
              />
            </div>
          </div>
          <div className="st-row-spread">
            <div className="st-row-spread-text st-row-info">
              <span className="st-row-main">{mp.antiTheftDrag}</span>
            </div>
            <div className="st-row-actions st-row-control">
              <button
                aria-checked={normalized.antiTheft.disableDrag}
                aria-label={mp.antiTheftDrag}
                className="st-switch"
                disabled={props.disabled}
                onClick={() =>
                  updateAntiTheft({
                    disableDrag: !normalized.antiTheft.disableDrag,
                  })
                }
                role="switch"
                type="button"
              />
            </div>
          </div>
          <div className="st-row">
            <div className="st-row-info">
              <label className="st-row-label" htmlFor="protection-at-notice">
                {mp.antiTheftNotice}
              </label>
            </div>
            <div className="st-row-ctrl st-row-control">
              <input
                className="field-input"
                data-psb="protection-antitheft-notice"
                disabled={props.disabled}
                id="protection-at-notice"
                maxLength={120}
                onChange={(event) => updateAntiTheft({ noticeText: event.target.value })}
                placeholder={mp.antiTheftNoticePlaceholder}
                type="text"
                value={normalized.antiTheft.noticeText}
              />
            </div>
          </div>
        </>
      ) : null}

      {/* 4. 实时预览与重绘 */}
      <div className="st-subhead">
        <h3 className="st-subhead-label">{mp.previewGroup}</h3>
      </div>

      <div className="psb-protection-preview-card" data-psb="protection-live-preview">
        <p className="st-row-sub" style={{ margin: 0 }}>
          {mp.previewHint}
          {normalized.antiTheft.enabled ? ` ${mp.previewRightClickTest}` : ''}
        </p>

        <div
          className="psb-protection-stage"
          onContextMenu={(event) => {
            if (normalized.antiTheft.enabled && normalized.antiTheft.disableContextMenu) {
              event.preventDefault();
              triggerPreviewNotice();
            }
          }}
          onDragStart={(event) => {
            if (normalized.antiTheft.enabled && normalized.antiTheft.disableDrag) {
              event.preventDefault();
            }
          }}
        >
          <div className="psb-protection-photo-wrap">
            <img
              alt={sampleTitle}
              draggable={!(normalized.antiTheft.enabled && normalized.antiTheft.disableDrag)}
              src={sampleUrl ?? SAMPLE_PREVIEW_SVG}
            />

            {normalized.watermark.enabled ? (
              <div
                className="psb-protection-wm-overlay"
                data-psb="protection-preview-watermark"
                style={overlayPositionStyle(
                  normalized.watermark.position,
                  normalized.watermark.margin,
                  normalized.watermark.opacity,
                  normalized.watermark.scale,
                )}
              >
                {normalized.watermark.mode === 'logo' && logoPreviewUrl !== null ? (
                  <img
                    alt={mp.watermarkModeLogo}
                    src={logoPreviewUrl}
                    style={{
                      width: `${Math.round(normalized.watermark.scale * 420)}px`,
                      maxHeight: '110px',
                      objectFit: 'contain',
                    }}
                  />
                ) : normalized.watermark.mode === 'logo' && !logoMissing ? (
                  <span className="psb-protection-wm-logo-badge">
                    {normalized.watermark.text.trim() || 'PNG LOGO'}
                  </span>
                ) : normalized.watermark.mode === 'logo' ? null : (
                  normalized.watermark.text.trim() || mp.watermarkTextPlaceholder
                )}
              </div>
            ) : null}

            {toastVisible ? (
              <div
                className="psb-protection-toast"
                data-psb="protection-preview-toast"
                role="status"
              >
                {normalized.antiTheft.noticeText.trim() || mp.antiTheftNoticePlaceholder}
              </div>
            ) : null}
          </div>

          {normalized.exifFrame.enabled ? (
            <div
              className="psb-protection-exif-strip"
              data-psb="protection-preview-exif"
              data-theme={normalized.exifFrame.theme}
            >
              <span>{leftPreviewParts.join(' · ')}</span>
              <span className="num">{rightPreviewParts.join(' · ')}</span>
            </div>
          ) : null}
        </div>

        <div className="st-theme-actions">
          <button
            className="btn btn-primary btn-sm"
            data-psb="protection-reapply-btn"
            disabled={props.disabled || props.reapplying || logoMissing}
            onClick={props.onSaveAndReapply}
            type="button"
          >
            {props.reapplying ? mp.reapplying : mp.reapplyButton}
          </button>
          {props.reapplySummary !== null ? (
            <span className="st-inline-ok" data-psb="protection-reapply-status" role="status">
              {props.reapplySummary}
            </span>
          ) : null}
          {props.reapplyError !== null ? (
            <span className="st-inline-err" role="alert">
              {interpolate(mp.reapplyFailed, {})} ({props.reapplyError})
            </span>
          ) : null}
        </div>
      </div>
    </>
  );
}
