/**
 * 原片无损 90° 旋转控件与构图焦点准星 + 3 画幅实时裁切预览组件（ADR-0104 / D-305）。
 *
 * - 全量覆盖 `zh-CN` / `zh-TW` / `en` / `ja` 四语；
 * - 严守前端红线：每个交互按钮均带匹配 SVG 图标、清晰轮廓底色与悬停/键盘聚焦反馈，无冗余次要说明字；
 * - 严格遵守 `.lock` 只读保护（`disabled` 时禁写且不可拖拽准星）。
 */
import '../../styles/media-adjustments.css';
import { useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactElement } from 'react';
import { FocusTargetIcon, HistoryRestoreIcon, RotateCcwIcon, RotateCwIcon } from '@psb/ui-kit';

import { interpolate, pickText, useUiLanguage, type Locale } from '../../app/messages.js';
import { resolveAssetFocalPoint, resolveAssetRotation } from '../../data/mapping.js';
import type { AssetFocalPointView, AssetRotationView, SaveAssetPatch } from '../../data/types.js';
import { IconCamera } from '../library/u3-icons.js';
import { useSafeAssetImageUrl } from '../library/use-safe-image.js';
import {
  buildRotationAssetPatch,
  clientPointToFocalPoint,
  focalPointToObjectPosition,
  formatFocalPercent,
  isCenterFocalPoint,
  nextRotationAngle,
  nudgeFocalPoint,
  type RotationAction,
} from './media-adjustments-model.js';

interface AdjustmentCopy {
  readonly rotateGroupAria: string;
  readonly rotateCcwLabel: string;
  readonly rotateCcwAria: string;
  readonly rotateCwLabel: string;
  readonly rotateCwAria: string;
  readonly resetRotationLabel: string;
  readonly resetRotationAria: string;
  readonly focalTitle: string;
  readonly focalStageAria: string;
  readonly resetFocalLabel: string;
  readonly resetFocalAria: string;
  readonly crop16x9: string;
  readonly crop1x1: string;
  readonly crop3x4: string;
}

const ADJUSTMENT_COPY: Readonly<Record<Locale, AdjustmentCopy>> = {
  'zh-CN': {
    rotateGroupAria: '无损 90° 旋转',
    rotateCcwLabel: '-90°',
    rotateCcwAria: '逆时针旋转 90°',
    rotateCwLabel: '+90°',
    rotateCwAria: '顺时针旋转 90°',
    resetRotationLabel: '复位 0°',
    resetRotationAria: '复位旋转至 0°',
    focalTitle: '封面构图焦点',
    focalStageAria: '构图焦点准星（当前 {coords}）',
    resetFocalLabel: '恢复居中',
    resetFocalAria: '恢复居中（50%, 50%）',
    crop16x9: '16:9 横幅',
    crop1x1: '1:1 方卡',
    crop3x4: '3:4 竖卡',
  },
  'zh-TW': {
    rotateGroupAria: '無損 90° 旋轉',
    rotateCcwLabel: '-90°',
    rotateCcwAria: '逆時針旋轉 90°',
    rotateCwLabel: '+90°',
    rotateCwAria: '順時針旋轉 90°',
    resetRotationLabel: '復位 0°',
    resetRotationAria: '復位旋轉至 0°',
    focalTitle: '封面構圖焦點',
    focalStageAria: '構圖焦點準星（目前 {coords}）',
    resetFocalLabel: '恢復置中',
    resetFocalAria: '恢復置中（50%, 50%）',
    crop16x9: '16:9 橫幅',
    crop1x1: '1:1 方卡',
    crop3x4: '3:4 直卡',
  },
  en: {
    rotateGroupAria: 'Nondestructive 90° rotation',
    rotateCcwLabel: '-90°',
    rotateCcwAria: 'Rotate 90° counter-clockwise',
    rotateCwLabel: '+90°',
    rotateCwAria: 'Rotate 90° clockwise',
    resetRotationLabel: 'Reset 0°',
    resetRotationAria: 'Reset rotation to 0°',
    focalTitle: 'Focal point',
    focalStageAria: 'Focal point picker ({coords})',
    resetFocalLabel: 'Reset center',
    resetFocalAria: 'Reset to center (50%, 50%)',
    crop16x9: '16:9 Hero',
    crop1x1: '1:1 Index',
    crop3x4: '3:4 Gallery',
  },
  ja: {
    rotateGroupAria: '無劣化 90° 回転',
    rotateCcwLabel: '-90°',
    rotateCcwAria: '反時計回りに 90° 回転',
    rotateCwLabel: '+90°',
    rotateCwAria: '時計回りに 90° 回転',
    resetRotationLabel: '0° に戻す',
    resetRotationAria: '回転を 0° にリセット',
    focalTitle: '構図フォーカルポイント',
    focalStageAria: 'フォーカルポイント選択（現在 {coords}）',
    resetFocalLabel: '中央に戻す',
    resetFocalAria: '中央（50%, 50%）にリセット',
    crop16x9: '16:9 ワイド',
    crop1x1: '1:1 正方形',
    crop3x4: '3:4 縦型',
  },
};

export interface PhotoRotationBarProps {
  readonly rotation?: AssetRotationView | undefined;
  readonly focalPoint?: AssetFocalPointView | null | undefined;
  readonly disabled?: boolean | undefined;
  readonly compact?: boolean | undefined;
  readonly surface?: 'default' | 'darkroom' | undefined;
  readonly lang?: Locale | undefined;
  readonly testPrefix?: string | undefined;
  readonly onApplyPatch: (patch: SaveAssetPatch) => void;
}

export function PhotoRotationBar(props: PhotoRotationBarProps): ReactElement {
  const uiLang = useUiLanguage();
  const lang = props.lang ?? uiLang;
  const copy = pickText(ADJUSTMENT_COPY, lang);
  const currentRotation = resolveAssetRotation(
    props.rotation === undefined ? {} : { rotation: props.rotation },
  );
  const disabled = props.disabled === true;
  const compact = props.compact === true;
  const prefix = props.testPrefix ?? 'media';
  const btnClass = compact ? 'psb-adj-btn psb-adj-btn--compact' : 'psb-adj-btn';

  const trigger = (action: RotationAction): void => {
    if (disabled) {
      return;
    }
    const target = nextRotationAngle(currentRotation, action);
    if (target === currentRotation) {
      return;
    }
    props.onApplyPatch(buildRotationAssetPatch(currentRotation, target, props.focalPoint));
  };

  return (
    <div
      aria-label={copy.rotateGroupAria}
      className="psb-adj-bar"
      data-psb={`${prefix}-rotation-bar`}
      data-rotation={String(currentRotation)}
      data-surface={props.surface ?? 'default'}
      role="group"
    >
      <div className="psb-adj-bar-group">
        <button
          aria-label={copy.rotateCcwAria}
          className={btnClass}
          data-psb={`${prefix}-rotate-ccw`}
          disabled={disabled}
          onClick={() => trigger('ccw')}
          title={copy.rotateCcwAria}
          type="button"
        >
          <RotateCcwIcon size={compact ? 13 : 14} />
          <span>{copy.rotateCcwLabel}</span>
        </button>
        <button
          aria-label={copy.rotateCwAria}
          className={btnClass}
          data-psb={`${prefix}-rotate-cw`}
          disabled={disabled}
          onClick={() => trigger('cw')}
          title={copy.rotateCwAria}
          type="button"
        >
          <RotateCwIcon size={compact ? 13 : 14} />
          <span>{copy.rotateCwLabel}</span>
        </button>
      </div>

      {currentRotation !== 0 ? (
        <div className="psb-adj-bar-group">
          <span className="psb-adj-angle-pill" data-psb={`${prefix}-rotation-badge`}>
            {`${String(currentRotation)}°`}
          </span>
          <button
            aria-label={copy.resetRotationAria}
            className={`${btnClass} psb-adj-btn--accent`}
            data-psb={`${prefix}-rotate-reset`}
            disabled={disabled}
            onClick={() => trigger('reset')}
            title={copy.resetRotationAria}
            type="button"
          >
            <HistoryRestoreIcon size={compact ? 12 : 13} />
            <span>{copy.resetRotationLabel}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface FocalPointEditorProps {
  readonly assetId: string;
  readonly alt: string;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly focalPoint?: AssetFocalPointView | null | undefined;
  readonly disabled?: boolean | undefined;
  readonly size?: 'compact' | 'large' | undefined;
  readonly lang?: Locale | undefined;
  readonly testPrefix?: string | undefined;
  readonly onCommitFocalPoint: (focalPoint: AssetFocalPointView | null) => void;
}

export function FocalPointEditor(props: FocalPointEditorProps): ReactElement {
  const uiLang = useUiLanguage();
  const lang = props.lang ?? uiLang;
  const copy = pickText(ADJUSTMENT_COPY, lang);
  const disabled = props.disabled === true;
  const prefix = props.testPrefix ?? 'media';
  const imageUrl = useSafeAssetImageUrl(props.assetId, 960);
  const canvasRef = useRef<HTMLDivElement>(null);
  const draggingPointerIdRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);

  const propFocal = resolveAssetFocalPoint(props.focalPoint);
  const propKey = `${props.assetId}:${String(propFocal.x)}:${String(propFocal.y)}`;
  const [optimistic, setOptimistic] = useState<{
    readonly forKey: string;
    readonly value: AssetFocalPointView;
  } | null>(null);

  const activeFocal =
    optimistic !== null && optimistic.forKey === propKey ? optimistic.value : propFocal;
  const isCenter = isCenterFocalPoint(activeFocal);
  const formatted = formatFocalPercent(activeFocal);
  const objectPosition = focalPointToObjectPosition(activeFocal);

  const commitFocal = (next: AssetFocalPointView): void => {
    setOptimistic({ forKey: propKey, value: next });
    props.onCommitFocalPoint(isCenterFocalPoint(next) ? null : next);
  };

  const resolveFromClientPoint = (clientX: number, clientY: number): AssetFocalPointView | null => {
    const el = canvasRef.current;
    if (el === null) {
      return null;
    }
    return clientPointToFocalPoint(clientX, clientY, el.getBoundingClientRect());
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (disabled || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }
    const next = resolveFromClientPoint(event.clientX, event.clientY);
    if (next === null) {
      return;
    }
    event.preventDefault();
    draggingPointerIdRef.current = event.pointerId;
    suppressClickRef.current = true;
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 测试桩无真实 pointerId 时忽略捕获异常。
      }
    }
    event.currentTarget.focus();
    setOptimistic({ forKey: propKey, value: next });
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (disabled || draggingPointerIdRef.current !== event.pointerId) {
      return;
    }
    const next = resolveFromClientPoint(event.clientX, event.clientY);
    if (next !== null) {
      setOptimistic({ forKey: propKey, value: next });
    }
  };

  const finishPointer = (event: PointerEvent<HTMLDivElement>): void => {
    if (draggingPointerIdRef.current !== event.pointerId) {
      return;
    }
    draggingPointerIdRef.current = null;
    if (typeof event.currentTarget.releasePointerCapture === 'function') {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // 忽略。
      }
    }
    if (disabled) {
      return;
    }
    const next = resolveFromClientPoint(event.clientX, event.clientY) ?? activeFocal;
    commitFocal(next);
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (disabled) {
      return;
    }
    const next = resolveFromClientPoint(event.clientX, event.clientY);
    if (next !== null) {
      commitFocal(next);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (disabled) {
      return;
    }
    const nudged = nudgeFocalPoint(activeFocal, event.key, event.shiftKey);
    if (nudged === null) {
      return;
    }
    event.preventDefault();
    commitFocal(nudged);
  };

  const handleResetCenter = (): void => {
    if (disabled || isCenter) {
      return;
    }
    setOptimistic({ forKey: propKey, value: { x: 0.5, y: 0.5 } });
    props.onCommitFocalPoint(null);
  };

  const placeholderRatio =
    props.width !== undefined && props.width > 0 && props.height !== undefined && props.height > 0
      ? `${String(props.width)} / ${String(props.height)}`
      : '4 / 3';

  return (
    <div
      className="psb-focal-panel"
      data-psb={`${prefix}-focal-editor`}
      data-size={props.size ?? 'compact'}
    >
      <div className="psb-focal-head">
        <div className="psb-focal-title-cluster">
          <span className="psb-focal-title">{copy.focalTitle}</span>
          <span
            className="psb-focal-coords"
            data-custom={String(!isCenter)}
            data-psb={`${prefix}-focal-coords`}
            role="status"
          >
            {formatted.label}
          </span>
        </div>
        <button
          aria-label={copy.resetFocalAria}
          className={`psb-adj-btn psb-adj-btn--compact${!isCenter ? ' psb-adj-btn--accent' : ''}`}
          data-psb={`${prefix}-focal-reset`}
          disabled={disabled || isCenter}
          onClick={handleResetCenter}
          title={copy.resetFocalAria}
          type="button"
        >
          <FocusTargetIcon size={12} />
          <span>{copy.resetFocalLabel}</span>
        </button>
      </div>

      <div className="psb-focal-well">
        <div
          aria-disabled={disabled}
          aria-label={interpolate(copy.focalStageAria, { coords: formatted.label })}
          className={`psb-focal-canvas${imageUrl === null ? ' psb-focal-canvas--placeholder' : ''}`}
          data-disabled={String(disabled)}
          data-focal-x={String(activeFocal.x)}
          data-focal-y={String(activeFocal.y)}
          data-psb={`${prefix}-focal-stage`}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          onPointerCancel={finishPointer}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          ref={canvasRef}
          role="group"
          style={imageUrl === null ? { aspectRatio: placeholderRatio } : undefined}
          tabIndex={disabled ? -1 : 0}
        >
          {imageUrl !== null ? (
            <img alt={props.alt} draggable={false} src={imageUrl} />
          ) : (
            <IconCamera size={22} />
          )}
          <span aria-hidden="true" className="psb-focal-grid" />
          <span
            aria-hidden="true"
            className="psb-focal-reticle"
            data-psb={`${prefix}-focal-reticle`}
            style={{ left: formatted.cssX, top: formatted.cssY }}
          >
            <span className="psb-focal-reticle-dot" />
          </span>
        </div>
      </div>

      <div className="psb-focal-crops" data-psb={`${prefix}-focal-crops`}>
        {(
          [
            { id: '16x9', aspect: '16:9', label: copy.crop16x9 },
            { id: '1x1', aspect: '1:1', label: copy.crop1x1 },
            { id: '3x4', aspect: '3:4', label: copy.crop3x4 },
          ] as const
        ).map((frame) => (
          <div className="psb-focal-crop-item" key={frame.id}>
            <div
              className="psb-focal-crop-frame"
              data-aspect={frame.aspect}
              data-object-position={objectPosition}
              data-psb={`${prefix}-focal-crop-${frame.id}`}
            >
              {imageUrl !== null ? (
                <img
                  alt=""
                  draggable={false}
                  src={imageUrl}
                  style={{ objectFit: 'cover', objectPosition }}
                />
              ) : (
                <span aria-hidden="true" className="psb-focal-crop-placeholder">
                  <IconCamera size={14} />
                </span>
              )}
            </div>
            <span className="psb-focal-crop-tag">{frame.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
