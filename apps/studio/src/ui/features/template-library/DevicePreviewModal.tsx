import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react';

import type { BlockPreviewTone, SiteTemplateSummaryView } from '../../data/types.js';
import { buildBlockPreviewUrl } from '../page-editor/block-catalog-filter.js';
import type { BlockManifestView, CompositionView } from '../page-editor/block-editor-model.js';
import { localizedName } from '../page-editor/block-editor-messages.js';
import { computeDeviceModalScale, type DevicePreviewType } from './masonry-layout.js';
import { ModalDialog } from './ModalDialog.js';
import { buildCompositionPreviewUrl, buildStarterPreviewUrl } from './template-filters.js';
import type { TemplateLibraryCopy } from './template-library-messages.js';

export type DevicePreviewTarget =
  | {
      readonly kind: 'block';
      readonly block: BlockManifestView;
      readonly initialVariantId?: string;
      readonly itemKey: string;
      readonly title: string;
      readonly subtitle?: string;
    }
  | {
      readonly kind: 'composition';
      readonly composition: CompositionView;
      readonly itemKey: string;
      readonly title: string;
      readonly subtitle?: string;
    }
  | {
      readonly kind: 'starter';
      readonly starter: SiteTemplateSummaryView;
      readonly title: string;
      readonly subtitle?: string;
    };

export interface DevicePreviewActionContext {
  readonly variantId?: string;
  readonly tone: BlockPreviewTone;
  readonly source: 'sample' | 'site';
}

export interface DevicePreviewAction {
  readonly id: string;
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly dataPsb?: string;
  readonly onClick: (ctx: DevicePreviewActionContext) => void;
}

export interface DevicePreviewModalProps {
  readonly open: boolean;
  readonly target: DevicePreviewTarget | null;
  readonly tone: BlockPreviewTone;
  readonly locale: string;
  readonly buttonKit?: string;
  readonly isFavorite?: boolean;
  readonly onToggleFavorite?: (itemKey: string) => void;
  readonly copy: TemplateLibraryCopy;
  readonly onClose: () => void;
  readonly primaryActions?: readonly DevicePreviewAction[];
}

function DesktopIcon(): ReactElement {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="4" width="19" height="13" rx="1.8" />
      <path d="M8 20h8M12 17v3" />
    </svg>
  );
}

function TabletIcon(): ReactElement {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4.5" y="2.5" width="15" height="19" rx="2" />
      <path d="M11 18.5h2" />
    </svg>
  );
}

function MobileIcon(): ReactElement {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="6.5" y="2.5" width="11" height="19" rx="2" />
      <path d="M11 18.5h2" />
    </svg>
  );
}

function MoonIcon(): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
    </svg>
  );
}

function SunIcon(): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
    </svg>
  );
}

function HeartIcon(props: { filled: boolean }): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill={props.filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20.4s-7.5-4.7-9.2-9.2C1.6 8 3.6 4.5 7 4.5c2 0 3.7 1.1 5 2.8 1.3-1.7 3-2.8 5-2.8 3.4 0 5.4 3.5 4.2 6.7-1.7 4.5-9.2 9.2-9.2 9.2Z" />
    </svg>
  );
}

function CloseIcon(): ReactElement {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function DevicePreviewBody(
  props: Omit<DevicePreviewModalProps, 'open' | 'target'> & {
    readonly target: DevicePreviewTarget;
  },
): ReactElement {
  const { target, tone: initialTone, locale, buttonKit, copy, onClose } = props;

  const [device, setDevice] = useState<DevicePreviewType>('desktop');
  const [tone, setTone] = useState<BlockPreviewTone>(initialTone);
  const [source, setSource] = useState<'sample' | 'site'>('sample');
  const [variantId, setVariantId] = useState<string>(() =>
    target.kind === 'block'
      ? (target.initialVariantId ?? target.block.manifest.variants[0]?.id ?? 'default')
      : '',
  );
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 1100,
    height: 640,
  });

  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const node = stageRef.current;
    if (node === null) return;

    const measure = (): void => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width - 28, height: rect.height - 24 });
      }
    };
    measure();

    const observer = new ResizeObserver(() => {
      measure();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, []);

  const activeVariantId =
    target.kind === 'block'
      ? variantId !== ''
        ? variantId
        : (target.initialVariantId ?? target.block.manifest.variants[0]?.id ?? 'default')
      : undefined;

  const previewUrl = useMemo(() => {
    if (target.kind === 'block') {
      return buildBlockPreviewUrl(target.block, {
        ...(activeVariantId !== undefined ? { variantId: activeVariantId } : {}),
        tone,
        locale,
        ...(buttonKit !== undefined ? { buttonKit } : {}),
        source,
      });
    }
    if (target.kind === 'composition') {
      const famId = target.composition.family?.id ?? 'swiss-editorial';
      return buildCompositionPreviewUrl(famId, target.composition.compositionId, {
        tone,
        locale,
        source,
        ...(buttonKit !== undefined ? { buttonKit } : {}),
      });
    }
    return buildStarterPreviewUrl(target.starter.id, {
      tone,
      locale,
      source,
    });
  }, [target, activeVariantId, tone, locale, buttonKit, source]);

  const scaleMetrics = computeDeviceModalScale(device, stageSize.width, stageSize.height);
  const blockVariants = target.kind === 'block' ? target.block.manifest.variants : [];
  const favKey = target.kind !== 'starter' ? target.itemKey : null;
  const isFav = Boolean(props.isFavorite);

  return (
    <>
      <header className="tl-preview-toolbar">
        <div className="tl-preview-heading">
          <strong className="tl-preview-title">{target.title}</strong>
          {target.subtitle !== undefined && target.subtitle !== '' ? (
            <span className="tl-preview-subtitle">{target.subtitle}</span>
          ) : null}
        </div>

        <div className="tl-preview-controls">
          <div className="tl-icon-group" role="group" aria-label={copy.previewModal.deviceDesktop}>
            <button
              type="button"
              className={`tl-icon-btn ${device === 'desktop' ? 'is-active' : ''}`}
              aria-label={copy.previewModal.deviceDesktop}
              title={copy.previewModal.deviceDesktop}
              aria-pressed={device === 'desktop'}
              data-psb="preview-device-desktop"
              onClick={() => setDevice('desktop')}
            >
              <DesktopIcon />
            </button>
            <button
              type="button"
              className={`tl-icon-btn ${device === 'tablet' ? 'is-active' : ''}`}
              aria-label={copy.previewModal.deviceTablet}
              title={copy.previewModal.deviceTablet}
              aria-pressed={device === 'tablet'}
              data-psb="preview-device-tablet"
              onClick={() => setDevice('tablet')}
            >
              <TabletIcon />
            </button>
            <button
              type="button"
              className={`tl-icon-btn ${device === 'mobile' ? 'is-active' : ''}`}
              aria-label={copy.previewModal.deviceMobile}
              title={copy.previewModal.deviceMobile}
              aria-pressed={device === 'mobile'}
              data-psb="preview-device-mobile"
              onClick={() => setDevice('mobile')}
            >
              <MobileIcon />
            </button>
          </div>

          <div className="tl-icon-group" role="group" aria-label={copy.previewModal.toneDark}>
            <button
              type="button"
              className={`tl-icon-btn ${tone === 'dark' ? 'is-active' : ''}`}
              aria-label={copy.previewModal.toneDark}
              title={copy.previewModal.toneDark}
              aria-pressed={tone === 'dark'}
              data-psb="preview-tone-dark"
              onClick={() => setTone('dark')}
            >
              <MoonIcon />
            </button>
            <button
              type="button"
              className={`tl-icon-btn ${tone === 'light' ? 'is-active' : ''}`}
              aria-label={copy.previewModal.toneLight}
              title={copy.previewModal.toneLight}
              aria-pressed={tone === 'light'}
              data-psb="preview-tone-light"
              onClick={() => setTone('light')}
            >
              <SunIcon />
            </button>
          </div>

          <div className="tl-pill-group" role="group" aria-label={copy.previewModal.sourceSample}>
            <button
              type="button"
              className={`tl-pill-btn ${source === 'sample' ? 'is-active' : ''}`}
              aria-pressed={source === 'sample'}
              data-psb="preview-source-sample"
              onClick={() => setSource('sample')}
            >
              {copy.previewModal.sourceSample}
            </button>
            <button
              type="button"
              className={`tl-pill-btn ${source === 'site' ? 'is-active' : ''}`}
              aria-pressed={source === 'site'}
              data-psb="preview-source-site"
              onClick={() => setSource('site')}
            >
              {copy.previewModal.sourceSite}
            </button>
          </div>

          {blockVariants.length > 1 ? (
            <label className="tl-variant-select-wrap">
              <span className="psb-sr-only">{copy.previewModal.variantLabel}</span>
              <select
                className="tl-select"
                data-psb="preview-variant-select"
                aria-label={copy.previewModal.variantLabel}
                value={activeVariantId}
                onChange={(event) => setVariantId(event.target.value)}
              >
                {blockVariants.map((variant) => (
                  <option key={variant.id} value={variant.id}>
                    {localizedName(variant.name, locale) || variant.id}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {favKey !== null && props.onToggleFavorite !== undefined ? (
            <button
              type="button"
              className={`tl-icon-btn ${isFav ? 'is-favorited' : ''}`}
              aria-label={isFav ? copy.blocksTab.favoriteRemove : copy.blocksTab.favoriteAdd}
              title={isFav ? copy.blocksTab.favoriteRemove : copy.blocksTab.favoriteAdd}
              aria-pressed={isFav}
              data-psb="preview-favorite-btn"
              onClick={() => props.onToggleFavorite?.(favKey)}
            >
              <HeartIcon filled={isFav} />
            </button>
          ) : null}

          <button
            type="button"
            className="tl-icon-btn tl-modal-close-btn"
            aria-label={copy.previewModal.close}
            title={copy.previewModal.close}
            data-psb="preview-modal-close"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>
      </header>

      <div ref={stageRef} className="tl-preview-stage" data-psb="preview-stage">
        <div
          className="tl-device-scaler"
          style={{
            width: `${scaleMetrics.scaledW}px`,
            height: `${scaleMetrics.scaledH}px`,
          }}
        >
          <div
            className={`tl-device-bezel is-${device}`}
            data-psb={`preview-frame-${device}`}
            style={{
              width: `${scaleMetrics.outerW}px`,
              height: `${scaleMetrics.outerH}px`,
              transform: `scale(${scaleMetrics.scale})`,
              transformOrigin: 'top left',
            }}
          >
            <div className="tl-device-chrome" aria-hidden="true">
              {device === 'desktop' ? (
                <div className="tl-chrome-dots">
                  <span />
                  <span />
                  <span />
                </div>
              ) : device === 'mobile' ? (
                <div className="tl-chrome-notch" />
              ) : (
                <div className="tl-chrome-cam" />
              )}
            </div>
            <iframe
              key={previewUrl}
              className="tl-device-iframe"
              data-psb="preview-iframe"
              src={previewUrl}
              title={target.title}
              style={{
                width: `${scaleMetrics.innerW}px`,
                height: `${scaleMetrics.innerH}px`,
              }}
            />
          </div>
        </div>
      </div>

      <footer className="tl-preview-footer">
        <span className="tl-preview-dims">
          {scaleMetrics.innerW} × {scaleMetrics.innerH}
        </span>
        <div className="tl-preview-footer-actions">
          {(props.primaryActions ?? []).map((action) => (
            <button
              key={action.id}
              type="button"
              disabled={action.disabled}
              data-psb={action.dataPsb}
              className={action.primary ? 'tl-btn tl-btn-primary' : 'tl-btn tl-btn-secondary'}
              onClick={() =>
                action.onClick({
                  ...(activeVariantId === undefined ? {} : { variantId: activeVariantId }),
                  tone,
                  source,
                })
              }
            >
              {action.label}
            </button>
          ))}
        </div>
      </footer>
    </>
  );
}

export function DevicePreviewModal(props: DevicePreviewModalProps): ReactElement | null {
  const { open, target, onClose, ...rest } = props;
  if (!open || target === null) return null;

  const targetIdentity =
    target.kind === 'block'
      ? `block:${target.block.blockId}:${target.initialVariantId ?? ''}`
      : target.kind === 'composition'
        ? `comp:${target.composition.compositionId}`
        : `starter:${target.starter.id}`;

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      dataPsb="device-preview-modal"
      className="tl-preview-modal"
      ariaLabel={target.title}
    >
      <DevicePreviewBody key={targetIdentity} target={target} onClose={onClose} {...rest} />
    </ModalDialog>
  );
}
