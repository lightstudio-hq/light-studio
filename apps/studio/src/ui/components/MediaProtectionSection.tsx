import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import {
  Checkbox,
  InlineAlert,
  PhotoIcon,
  Select,
  Switch,
  TypeIcon,
  formatDate,
  useTablistKeyboard,
} from '@psb/ui-kit';
import { interpolate, messages, pickText, useUiLanguage, type Locale } from '../app/messages.js';

const LOGO_MISSING_ALERT: Readonly<Record<Locale, string>> = {
  'zh-CN': '已启用图片徽标水印，请先选择一张 PNG 素材后再保存或重绘。',
  'zh-TW': '已啟用圖片徽標浮水印，請先選擇一張 PNG 素材後再儲存或重繪。',
  en: 'Logo watermark is enabled. Select a PNG asset before saving or reapplying.',
  ja: 'ロゴ透かしが有効です。保存または再適用する前に PNG 素材を選択してください。',
};

interface ProtectionPreviewCopy {
  readonly watermarkPlaceholder: string;
  readonly watermarkPreviewFallback: string;
  readonly emptySampleNotice: string;
  readonly exifEmptyNotice: string;
}

const PROTECTION_PREVIEW_COPY: Readonly<Record<Locale, ProtectionPreviewCopy>> = {
  'zh-CN': {
    watermarkPlaceholder: '输入水印文字（如署名或版权说明）',
    watermarkPreviewFallback: '水印文字预览',
    emptySampleNotice: '导入照片后可在此预览真实样张',
    exifEmptyNotice: '当前样张暂无 EXIF 拍摄参数',
  },
  'zh-TW': {
    watermarkPlaceholder: '輸入浮水印文字（如署名或版權說明）',
    watermarkPreviewFallback: '浮水印文字預覽',
    emptySampleNotice: '匯入照片後可在此預覽真實樣張',
    exifEmptyNotice: '目前樣張尚無 EXIF 拍攝參數',
  },
  en: {
    watermarkPlaceholder: 'Enter watermark text (e.g. name or copyright)',
    watermarkPreviewFallback: 'Watermark preview',
    emptySampleNotice: 'Import photos to preview on your real images',
    exifEmptyNotice: 'No EXIF camera metadata on current sample photo',
  },
  ja: {
    watermarkPlaceholder: '透かしテキストを入力（氏名や著作権表記など）',
    watermarkPreviewFallback: '透かしプレビュー',
    emptySampleNotice: '写真を取り込むと実際の写真でプレビューできます',
    exifEmptyNotice: '現在のサンプル写真には EXIF 撮影情報がありません',
  },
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

export function MediaProtectionSection(props: {
  readonly value: MediaProtectionSettingsView;
  readonly disabled: boolean;
  readonly siteName?: string;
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
  const previewCopy = pickText(PROTECTION_PREVIEW_COPY, lang);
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
  const wmModeGroupRef = useRef<HTMLDivElement | null>(null);
  const wmPosGroupRef = useRef<HTMLDivElement | null>(null);
  const exifThemeGroupRef = useRef<HTMLDivElement | null>(null);

  useTablistKeyboard(wmModeGroupRef, {
    orientation: 'horizontal',
    itemSelector: '[role="radio"]',
  });
  useTablistKeyboard(wmPosGroupRef, {
    orientation: 'horizontal',
    itemSelector: '[role="radio"]',
  });
  useTablistKeyboard(exifThemeGroupRef, {
    orientation: 'horizontal',
    itemSelector: '[role="radio"]',
  });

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

  const ownerSignature = (props.siteAuthor.trim() || props.siteName?.trim() || '').trim();
  const watermarkInputPlaceholder =
    ownerSignature.length > 0 ? `© ${ownerSignature}` : previewCopy.watermarkPlaceholder;
  const watermarkPreviewText =
    normalized.watermark.text.trim() ||
    (ownerSignature.length > 0 ? `© ${ownerSignature}` : previewCopy.watermarkPreviewFallback);

  const sampleTitle = props.sampleAsset?.title?.trim() ?? '';
  const sampleExif = props.sampleAsset?.exif;
  const leftPreviewParts: string[] = [];
  if (normalized.exifFrame.fields.title && sampleTitle.length > 0) {
    leftPreviewParts.push(sampleTitle);
  }
  if (normalized.exifFrame.fields.author && props.siteAuthor.trim().length > 0) {
    leftPreviewParts.push(props.siteAuthor.trim());
  }
  if (normalized.exifFrame.fields.camera && sampleExif?.camera) {
    leftPreviewParts.push(sampleExif.camera);
  }
  if (normalized.exifFrame.fields.lens && sampleExif?.lens) {
    leftPreviewParts.push(sampleExif.lens);
  }

  const rightPreviewParts: string[] = [];
  if (normalized.exifFrame.fields.exposure && sampleExif !== undefined && sampleExif !== null) {
    if (sampleExif.focalLength) rightPreviewParts.push(sampleExif.focalLength);
    if (sampleExif.aperture) rightPreviewParts.push(sampleExif.aperture);
    if (sampleExif.shutter) rightPreviewParts.push(sampleExif.shutter);
    if (sampleExif.iso) rightPreviewParts.push(`ISO ${String(sampleExif.iso)}`);
  }
  if (normalized.exifFrame.fields.year && sampleExif?.capturedAt) {
    const year = formatDate(sampleExif.capturedAt).slice(0, 4);
    if (year.length === 4) {
      rightPreviewParts.push(year);
    }
  }
  const hasRealExifPreview = leftPreviewParts.length > 0 || rightPreviewParts.length > 0;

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
          <Switch
            ariaLabel={mp.watermarkEnable}
            checked={normalized.watermark.enabled}
            dataPsb="protection-watermark-switch"
            disabled={props.disabled}
            onCheckedChange={(checked) => updateWatermark({ enabled: checked })}
          />
        </div>
      </div>

      {normalized.watermark.enabled ? (
        <>
          <div className="st-row">
            <div className="st-row-info">
              <span className="st-row-label" id="protection-wm-mode-label">
                {mp.watermarkMode}
              </span>
            </div>
            <div className="st-row-ctrl st-row-control">
              <div
                aria-labelledby="protection-wm-mode-label"
                className="psb-protection-mode-grid"
                data-psb="protection-watermark-mode-cards"
                ref={wmModeGroupRef}
                role="radiogroup"
              >
                {(
                  [
                    { id: 'text', label: mp.watermarkModeText },
                    { id: 'logo', label: mp.watermarkModeLogo },
                  ] as const
                ).map((opt) => {
                  const active = normalized.watermark.mode === opt.id;
                  return (
                    <button
                      aria-checked={active}
                      className={
                        active ? 'psb-protection-mode-btn is-active' : 'psb-protection-mode-btn'
                      }
                      data-psb={`protection-watermark-mode-${opt.id}`}
                      disabled={props.disabled}
                      key={opt.id}
                      onClick={() => updateWatermark({ mode: opt.id })}
                      role="radio"
                      tabIndex={active ? 0 : -1}
                      type="button"
                    >
                      {opt.id === 'text' ? <TypeIcon size={16} /> : <PhotoIcon size={16} />}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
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
                  placeholder={watermarkInputPlaceholder}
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
                <Select
                  ariaInvalid={logoMissing}
                  ariaLabel={mp.watermarkLogoAsset}
                  dataPsb="protection-watermark-logo"
                  disabled={props.disabled}
                  id="protection-wm-logo"
                  invalid={logoMissing}
                  onValueChange={(nextValue) =>
                    updateWatermark({
                      logoAssetId: nextValue === '' ? null : nextValue,
                    })
                  }
                  options={[
                    { value: '', label: mp.watermarkLogoNone },
                    ...props.pngAssets.map((asset) => ({
                      value: asset.id,
                      label: asset.title || asset.path,
                    })),
                  ]}
                  value={normalized.watermark.logoAssetId ?? ''}
                />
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
                aria-hidden="true"
                className="psb-sr-only"
                data-psb="protection-watermark-position"
                disabled={props.disabled}
                id="protection-wm-position"
                onChange={(event) =>
                  updateWatermark({ position: event.target.value as WatermarkPositionView })
                }
                tabIndex={-1}
                value={normalized.watermark.position}
              >
                <option value="bottom-right">{mp.posBottomRight}</option>
                <option value="bottom-left">{mp.posBottomLeft}</option>
                <option value="top-right">{mp.posTopRight}</option>
                <option value="top-left">{mp.posTopLeft}</option>
                <option value="center">{mp.posCenter}</option>
              </select>
              {(() => {
                const positions: readonly {
                  readonly id: WatermarkPositionView;
                  readonly label: string;
                }[] = [
                  { id: 'top-left', label: mp.posTopLeft },
                  { id: 'top-right', label: mp.posTopRight },
                  { id: 'center', label: mp.posCenter },
                  { id: 'bottom-left', label: mp.posBottomLeft },
                  { id: 'bottom-right', label: mp.posBottomRight },
                ];
                const activePositionLabel =
                  positions.find((p) => p.id === normalized.watermark.position)?.label ??
                  mp.posBottomRight;
                return (
                  <div className="psb-wm-pos-wrap">
                    <div
                      aria-label={mp.watermarkPosition}
                      className="psb-wm-pos-canvas"
                      data-psb="protection-watermark-position-canvas"
                      ref={wmPosGroupRef}
                      role="radiogroup"
                    >
                      <svg
                        aria-hidden="true"
                        className="psb-wm-pos-guides"
                        fill="none"
                        viewBox="0 0 156 104"
                      >
                        <line
                          stroke="currentColor"
                          strokeWidth="0.8"
                          x1="78"
                          x2="78"
                          y1="14"
                          y2="90"
                        />
                        <line
                          stroke="currentColor"
                          strokeWidth="0.8"
                          x1="14"
                          x2="142"
                          y1="52"
                          y2="52"
                        />
                      </svg>
                      {positions.map((pos) => {
                        const active = normalized.watermark.position === pos.id;
                        return (
                          <button
                            aria-checked={active}
                            aria-label={pos.label}
                            className={active ? 'psb-wm-pos-dot is-active' : 'psb-wm-pos-dot'}
                            data-pos={pos.id}
                            data-psb={`protection-watermark-pos-${pos.id}`}
                            disabled={props.disabled}
                            key={pos.id}
                            onClick={() => updateWatermark({ position: pos.id })}
                            role="radio"
                            tabIndex={active ? 0 : -1}
                            title={pos.label}
                            type="button"
                          >
                            <span aria-hidden="true" className="psb-wm-pos-mark" />
                          </button>
                        );
                      })}
                    </div>
                    <span className="psb-wm-pos-readout" data-psb="protection-watermark-pos-label">
                      {activePositionLabel}
                    </span>
                  </div>
                );
              })()}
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
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) {
                    updateWatermark({ opacity: Math.min(0.95, Math.max(0.1, next)) });
                  }
                }}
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
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) {
                    updateWatermark({ scale: Math.min(0.4, Math.max(0.05, next)) });
                  }
                }}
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
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) {
                    updateWatermark({ margin: Math.min(0.15, Math.max(0.01, next)) });
                  }
                }}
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
          <Switch
            ariaLabel={mp.exifFrameEnable}
            checked={normalized.exifFrame.enabled}
            dataPsb="protection-exif-switch"
            disabled={props.disabled}
            onCheckedChange={(checked) => updateExifFrame({ enabled: checked })}
          />
        </div>
      </div>

      {normalized.exifFrame.enabled ? (
        <>
          <div className="st-row">
            <div className="st-row-info">
              <span className="st-row-label" id="protection-ef-theme-label">
                {mp.exifFrameTheme}
              </span>
            </div>
            <div className="st-row-ctrl st-row-control">
              <div
                aria-labelledby="protection-ef-theme-label"
                className="psb-mat-swatches"
                data-psb="protection-exif-theme-cards"
                ref={exifThemeGroupRef}
                role="radiogroup"
              >
                {(
                  [
                    { id: 'paper', label: mp.exifFrameThemePaper },
                    { id: 'ink', label: mp.exifFrameThemeInk },
                  ] as const
                ).map((opt) => {
                  const active = normalized.exifFrame.theme === opt.id;
                  return (
                    <button
                      aria-checked={active}
                      className={active ? 'psb-mat-swatch is-active' : 'psb-mat-swatch'}
                      data-mat-theme={opt.id}
                      data-psb={`protection-exif-theme-${opt.id}`}
                      disabled={props.disabled}
                      key={opt.id}
                      onClick={() => updateExifFrame({ theme: opt.id })}
                      role="radio"
                      tabIndex={active ? 0 : -1}
                      type="button"
                    >
                      <span aria-hidden="true" className={`psb-mat-mini psb-mat-mini--${opt.id}`}>
                        <span className="psb-mat-photo">
                          <svg
                            className="psb-mat-photo-art"
                            fill="none"
                            preserveAspectRatio="none"
                            viewBox="0 0 100 36"
                          >
                            <path d="M0 36L28 16L52 28L76 12L100 26V36H0Z" fill="currentColor" />
                          </svg>
                        </span>
                        <span className="psb-mat-strip">
                          <span className="psb-mat-tick psb-mat-tick--left" />
                          <span className="psb-mat-tick psb-mat-tick--right" />
                        </span>
                      </span>
                      <span className="psb-mat-swatch-label">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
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
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) {
                    updateExifFrame({ borderRatio: Math.min(0.24, Math.max(0.08, next)) });
                  }
                }}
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
          <Switch
            ariaLabel={mp.antiTheftEnable}
            checked={normalized.antiTheft.enabled}
            dataPsb="protection-antitheft-switch"
            disabled={props.disabled}
            onCheckedChange={(checked) => updateAntiTheft({ enabled: checked })}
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
              <Switch
                ariaLabel={mp.antiTheftContextMenu}
                checked={normalized.antiTheft.disableContextMenu}
                dataPsb="protection-antitheft-context-switch"
                disabled={props.disabled}
                onCheckedChange={(checked) =>
                  updateAntiTheft({
                    disableContextMenu: checked,
                  })
                }
              />
            </div>
          </div>
          <div className="st-row-spread">
            <div className="st-row-spread-text st-row-info">
              <span className="st-row-main">{mp.antiTheftDrag}</span>
            </div>
            <div className="st-row-actions st-row-control">
              <Switch
                ariaLabel={mp.antiTheftDrag}
                checked={normalized.antiTheft.disableDrag}
                dataPsb="protection-antitheft-drag-switch"
                disabled={props.disabled}
                onCheckedChange={(checked) =>
                  updateAntiTheft({
                    disableDrag: checked,
                  })
                }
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
        {normalized.antiTheft.enabled ? (
          <p className="st-row-sub" style={{ margin: 0 }}>
            {mp.previewRightClickTest}
          </p>
        ) : null}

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
            {sampleUrl !== null ? (
              <img
                alt={sampleTitle || mp.previewGroup}
                draggable={!(normalized.antiTheft.enabled && normalized.antiTheft.disableDrag)}
                src={sampleUrl}
              />
            ) : (
              <div className="psb-protection-photo-empty" data-psb="protection-preview-empty">
                <PhotoIcon size={20} />
                <span>{previewCopy.emptySampleNotice}</span>
              </div>
            )}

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
                    {normalized.watermark.text.trim() || mp.watermarkModeLogo}
                  </span>
                ) : normalized.watermark.mode === 'logo' ? null : (
                  watermarkPreviewText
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
              {hasRealExifPreview ? (
                <>
                  <span>{leftPreviewParts.join(' · ')}</span>
                  <span className="num">{rightPreviewParts.join(' · ')}</span>
                </>
              ) : (
                <span className="psb-protection-exif-empty">{previewCopy.exifEmptyNotice}</span>
              )}
            </div>
          ) : null}
        </div>

        <div className="st-theme-actions">
          <button
            className="btn btn-sm"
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
