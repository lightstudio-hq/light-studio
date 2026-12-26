import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import {
  CloseIcon,
  DesktopIcon,
  HeartIcon,
  MobileIcon,
  MoonIcon,
  SunIcon,
  TabletIcon,
  useFluidTabIndicator,
} from '@psb/ui-kit';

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

function DevicePreviewBody(
  props: Omit<DevicePreviewModalProps, 'open' | 'target'> & {
    readonly target: DevicePreviewTarget;
  },
): ReactElement {
  const { target, tone: initialTone, locale, buttonKit, copy, onClose } = props;

  const [device, setDevice] = useState<DevicePreviewType>('desktop');
  const [tone, setTone] = useState<BlockPreviewTone>(initialTone);
  const [source, setSource] = useState<'sample' | 'site'>('sample');
  const deviceFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: device,
    activeSelector: '[aria-pressed="true"]',
  });
  const toneFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: tone,
    activeSelector: '[aria-pressed="true"]',
  });
  const sourceFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: source,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: locale,
  });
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
          <div
            {...deviceFluid.railProps}
            className="tl-icon-group"
            role="group"
            aria-label={copy.previewModal.deviceDesktop}
          >
            {deviceFluid.indicator}
            <button
              type="button"
              className={`tl-icon-btn ${device === 'desktop' ? 'is-active' : ''}`}
              aria-label={copy.previewModal.deviceDesktop}
              title={copy.previewModal.deviceDesktop}
              aria-pressed={device === 'desktop'}
              data-psb="preview-device-desktop"
              onClick={() => setDevice('desktop')}
            >
              <DesktopIcon size={18} />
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
              <TabletIcon size={18} />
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
              <MobileIcon size={18} />
            </button>
          </div>

          <div
            {...toneFluid.railProps}
            className="tl-icon-group"
            role="group"
            aria-label={copy.previewModal.toneDark}
          >
            {toneFluid.indicator}
            <button
              type="button"
              className={`tl-icon-btn ${tone === 'dark' ? 'is-active' : ''}`}
              aria-label={copy.previewModal.toneDark}
              title={copy.previewModal.toneDark}
              aria-pressed={tone === 'dark'}
              data-psb="preview-tone-dark"
              onClick={() => setTone('dark')}
            >
              <MoonIcon size={16} />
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
              <SunIcon size={16} />
            </button>
          </div>

          <div
            {...sourceFluid.railProps}
            className="tl-pill-group"
            role="group"
            aria-label={copy.previewModal.sourceSample}
          >
            {sourceFluid.indicator}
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
              <HeartIcon filled={isFav} size={16} />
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
            <CloseIcon size={18} />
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
              sandbox="allow-scripts allow-same-origin"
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
