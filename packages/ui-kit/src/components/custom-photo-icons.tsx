/**
 * 摄影与画廊领域定制矢量图标（ADR-0123 / D-325）。
 *
 * 与 `@phosphor-icons/react` 严格同源：
 * - `viewBox="0 0 256 256"`，`strokeLinecap="round"`、`strokeLinejoin="round"`；
 * - 线宽映射：`thin: 8` / `light: 12` / `regular: 16`（等效 `1.5px@24px`）/ `bold: 20`；
 * - 支持 `fill` 与 `duotone`（辅层 `opacity="0.2"`）；
 * - 仅作视觉辅助（`aria-hidden="true"`、`focusable="false"`），颜色跟随 `currentColor`。
 */
import type { CSSProperties, ReactElement, ReactNode } from 'react';

import type { StudioIconWeight } from './icons.js';

export interface CustomPhotoIconProps {
  readonly size?: number;
  readonly weight?: StudioIconWeight;
  readonly filled?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
}

const STROKE_BY_WEIGHT: Readonly<Record<StudioIconWeight, number>> = {
  thin: 8,
  light: 12,
  regular: 16,
  bold: 20,
  fill: 16,
  duotone: 16,
};

function resolveWeight(props: CustomPhotoIconProps): StudioIconWeight {
  if (props.weight !== undefined) {
    return props.weight;
  }
  if (props.filled === true) {
    return 'fill';
  }
  if ((props.size ?? 16) >= 28) {
    return 'light';
  }
  return 'regular';
}

function renderCustomSvg(
  props: CustomPhotoIconProps,
  iconKey: string,
  body: (weight: StudioIconWeight, sw: number) => ReactNode,
): ReactElement {
  const size = props.size ?? 16;
  const weight = resolveWeight(props);
  const sw = STROKE_BY_WEIGHT[weight];
  return (
    <svg
      aria-hidden="true"
      className={props.className === undefined ? 'psb-icon' : `psb-icon ${props.className}`}
      data-icon={iconKey}
      fill="none"
      focusable="false"
      height={size}
      viewBox="0 0 256 256"
      width={size}
      {...(props.style !== undefined ? { style: props.style } : {})}
    >
      {body(weight, sw)}
    </svg>
  );
}

/** 1. 导入照片：取景角框 + 向上入库箭头。 */
export function ImportPhotoIcon(props: CustomPhotoIconProps): ReactElement {
  return renderCustomSvg(props, 'import-photo', (weight, sw) => (
    <>
      {weight === 'duotone' ? (
        <rect fill="currentColor" height="160" opacity="0.2" rx="20" width="192" x="32" y="48" />
      ) : null}
      {weight === 'fill' ? (
        <>
          <rect fill="currentColor" height="176" rx="24" width="208" x="24" y="40" />
          <path
            d="M128 172V92m-32 32 32-32 32 32"
            stroke="var(--psb-bg, #13161d)"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={sw}
          />
        </>
      ) : (
        <>
          <path
            d="M40 88V64a24 24 0 0 1 24-24h24M168 40h24a24 24 0 0 1 24 24V88M216 168V192a24 24 0 0 1-24 24h-24M88 216H64a24 24 0 0 1-24-24V168"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={sw}
          />
          <path
            d="M128 172V92m-34 34 34-34 34 34"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={sw}
          />
        </>
      )}
    </>
  ));
}

/** 2. 瀑布流画廊：双列错落高度照片卡片。 */
export function MasonryLayoutIcon(props: CustomPhotoIconProps): ReactElement {
  return renderCustomSvg(props, 'masonry-layout', (weight, sw) => {
    const fillMain = weight === 'fill' ? 'currentColor' : 'none';
    const strokeMain = weight === 'fill' ? 'none' : 'currentColor';
    const isDuotone = weight === 'duotone';
    return (
      <>
        <rect
          fill={isDuotone ? 'currentColor' : fillMain}
          height="104"
          opacity={isDuotone ? 0.2 : 1}
          rx="12"
          width="80"
          x="32"
          y="36"
        />
        <rect
          fill={isDuotone ? 'currentColor' : fillMain}
          height="56"
          opacity={isDuotone ? 0.2 : 1}
          rx="12"
          width="80"
          x="32"
          y="164"
        />
        <rect
          fill={isDuotone ? 'currentColor' : fillMain}
          height="64"
          opacity={isDuotone ? 0.2 : 1}
          rx="12"
          width="80"
          x="144"
          y="36"
        />
        <rect
          fill={isDuotone ? 'currentColor' : fillMain}
          height="96"
          opacity={isDuotone ? 0.2 : 1}
          rx="12"
          width="80"
          x="144"
          y="124"
        />
        {strokeMain !== 'none' ? (
          <>
            <rect
              height="104"
              rx="12"
              stroke={strokeMain}
              strokeWidth={sw}
              width="80"
              x="32"
              y="36"
            />
            <rect
              height="56"
              rx="12"
              stroke={strokeMain}
              strokeWidth={sw}
              width="80"
              x="32"
              y="164"
            />
            <rect
              height="64"
              rx="12"
              stroke={strokeMain}
              strokeWidth={sw}
              width="80"
              x="144"
              y="36"
            />
            <rect
              height="96"
              rx="12"
              stroke={strokeMain}
              strokeWidth={sw}
              width="80"
              x="144"
              y="124"
            />
          </>
        ) : null}
      </>
    );
  });
}

/** 3. 等高行画廊：两行无裁切宽窄不一的横向照片条。 */
export function JustifiedLayoutIcon(props: CustomPhotoIconProps): ReactElement {
  return renderCustomSvg(props, 'justified-layout', (weight, sw) => {
    const fillMain = weight === 'fill' ? 'currentColor' : 'none';
    const isDuotone = weight === 'duotone';
    const strokeMain = weight === 'fill' ? 'none' : 'currentColor';
    return (
      <>
        {isDuotone ? (
          <>
            <rect fill="currentColor" height="72" opacity="0.2" rx="10" width="112" x="28" y="44" />
            <rect fill="currentColor" height="72" opacity="0.2" rx="10" width="64" x="164" y="44" />
            <rect fill="currentColor" height="72" opacity="0.2" rx="10" width="64" x="28" y="140" />
            <rect
              fill="currentColor"
              height="72"
              opacity="0.2"
              rx="10"
              width="112"
              x="116"
              y="140"
            />
          </>
        ) : null}
        <rect
          fill={fillMain}
          height="72"
          rx="10"
          stroke={strokeMain}
          strokeWidth={sw}
          width="112"
          x="28"
          y="44"
        />
        <rect
          fill={fillMain}
          height="72"
          rx="10"
          stroke={strokeMain}
          strokeWidth={sw}
          width="64"
          x="164"
          y="44"
        />
        <rect
          fill={fillMain}
          height="72"
          rx="10"
          stroke={strokeMain}
          strokeWidth={sw}
          width="64"
          x="28"
          y="140"
        />
        <rect
          fill={fillMain}
          height="72"
          rx="10"
          stroke={strokeMain}
          strokeWidth={sw}
          width="112"
          x="116"
          y="140"
        />
      </>
    );
  });
}

/** 4. 单列画册：居中大幅照片 + 图注双线。 */
export function EditorialStreamIcon(props: CustomPhotoIconProps): ReactElement {
  return renderCustomSvg(props, 'editorial-stream', (weight, sw) => (
    <>
      {weight === 'duotone' ? (
        <rect fill="currentColor" height="128" opacity="0.2" rx="12" width="160" x="48" y="36" />
      ) : null}
      <rect
        fill={weight === 'fill' ? 'currentColor' : 'none'}
        height="128"
        rx="12"
        stroke={weight === 'fill' ? 'none' : 'currentColor'}
        strokeWidth={sw}
        width="160"
        x="48"
        y="36"
      />
      <path
        d="M64 192h128M84 220h88"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth={sw}
      />
    </>
  ));
}

/** 5. EXIF 参数徽章：带取景圆环与参数行的卡片。 */
export function ExifBadgeIcon(props: CustomPhotoIconProps): ReactElement {
  return renderCustomSvg(props, 'exif-badge', (weight, sw) => (
    <>
      {weight === 'duotone' ? (
        <rect fill="currentColor" height="168" opacity="0.2" rx="18" width="192" x="32" y="44" />
      ) : null}
      <rect
        fill={weight === 'fill' ? 'currentColor' : 'none'}
        height="168"
        rx="18"
        stroke={weight === 'fill' ? 'none' : 'currentColor'}
        strokeWidth={sw}
        width="192"
        x="32"
        y="44"
      />
      <circle
        cx="96"
        cy="128"
        fill="none"
        r="28"
        stroke={weight === 'fill' ? 'var(--psb-bg, #13161d)' : 'currentColor'}
        strokeWidth={sw}
      />
      <path
        d="M148 112h44M148 144h32"
        stroke={weight === 'fill' ? 'var(--psb-bg, #13161d)' : 'currentColor'}
        strokeLinecap="round"
        strokeWidth={sw}
      />
    </>
  ));
}

/** 6. 画幅比例框：外框内嵌对角构图角标。 */
export function AspectRatioFrameIcon(props: CustomPhotoIconProps): ReactElement {
  return renderCustomSvg(props, 'aspect-ratio-frame', (weight, sw) => (
    <>
      {weight === 'duotone' ? (
        <rect fill="currentColor" height="144" opacity="0.2" rx="14" width="192" x="32" y="56" />
      ) : null}
      <rect
        fill={weight === 'fill' ? 'currentColor' : 'none'}
        height="144"
        rx="14"
        stroke={weight === 'fill' ? 'none' : 'currentColor'}
        strokeWidth={sw}
        width="192"
        x="32"
        y="56"
      />
      <path
        d="M72 120V96h24M184 136v24h-24"
        stroke={weight === 'fill' ? 'var(--psb-bg, #13161d)' : 'currentColor'}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={sw}
      />
    </>
  ));
}

/** 7. 暗房对比：中分明暗画框。 */
export function DarkroomCompareIcon(props: CustomPhotoIconProps): ReactElement {
  return renderCustomSvg(props, 'darkroom-compare', (weight, sw) => (
    <>
      <path d="M128 40v176" stroke="currentColor" strokeLinecap="round" strokeWidth={sw} />
      <path
        d="M128 48H64a20 20 0 0 0-20 20v120a20 20 0 0 0 20 20h64Z"
        fill="currentColor"
        opacity={weight === 'light' || weight === 'thin' ? 0.25 : weight === 'duotone' ? 0.35 : 1}
      />
      <rect
        fill="none"
        height="160"
        rx="20"
        stroke="currentColor"
        strokeWidth={sw}
        width="168"
        x="44"
        y="48"
      />
    </>
  ));
}

/** 8. 水印保护画框：照片外框 + 右下角版权印记圆点。 */
export function WatermarkFrameIcon(props: CustomPhotoIconProps): ReactElement {
  return renderCustomSvg(props, 'watermark-frame', (weight, sw) => (
    <>
      {weight === 'duotone' ? (
        <rect fill="currentColor" height="168" opacity="0.2" rx="18" width="192" x="32" y="44" />
      ) : null}
      <rect
        fill={weight === 'fill' ? 'currentColor' : 'none'}
        height="168"
        rx="18"
        stroke={weight === 'fill' ? 'none' : 'currentColor'}
        strokeWidth={sw}
        width="192"
        x="32"
        y="44"
      />
      <path
        d="M68 156 102 122a8 8 0 0 1 11.3 0L140 148"
        stroke={weight === 'fill' ? 'var(--psb-bg, #13161d)' : 'currentColor'}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={sw}
      />
      <circle
        cx="176"
        cy="168"
        fill={weight === 'fill' ? 'var(--psb-bg, #13161d)' : 'currentColor'}
        r={weight === 'fill' ? 16 : 14}
      />
      <path
        d="M180 162a8 8 0 1 0 0 12"
        fill="none"
        stroke={weight === 'fill' ? 'currentColor' : 'var(--psb-bg, #13161d)'}
        strokeLinecap="round"
        strokeWidth={10}
      />
    </>
  ));
}
