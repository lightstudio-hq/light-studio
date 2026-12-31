/**
 * Pure masonry geometry, proportional card clamping, and 3-device modal scaling calculations.
 */

export type MasonryColumnCount = 1 | 2 | 3;

export type DevicePreviewType = 'desktop' | 'tablet' | 'mobile';

export interface CardVisualMetrics {
  readonly naturalHeight: number;
  readonly displayHeight: number;
  readonly clamped: boolean;
  readonly naturalRatio: number;
}

export interface CompositionStackMetrics {
  readonly sliceHeights: readonly number[];
  readonly totalNaturalHeight: number;
  readonly displayHeight: number;
  readonly clamped: boolean;
}

export interface DeviceModalScaleMetrics {
  readonly scale: number;
  readonly innerW: number;
  readonly innerH: number;
  readonly outerW: number;
  readonly outerH: number;
  readonly scaledW: number;
  readonly scaledH: number;
}

/**
 * Resolves 1/2/3 masonry columns by container width (`<= 820` -> 1, `821..1279` -> 2, `>= 1280` -> 3).
 * Enables 3-column layout on wide desktop screens (`>= 1600px` viewport minus sidebar/padding).
 */
export function resolveMasonryColumns(containerWidth: number): MasonryColumnCount {
  if (!Number.isFinite(containerWidth) || containerWidth <= 820) return 1;
  if (containerWidth >= 1280) return 3;
  return 2;
}

/**
 * Computes natural card visual height at `columnWidth`, capping display height at `columnWidth * maxRatio`.
 */
export function computeCardVisualHeight(
  naturalW: number,
  naturalH: number,
  columnWidth: number,
  maxRatio = 1.3,
): CardVisualMetrics {
  const safeW = Number.isFinite(naturalW) && naturalW > 0 ? naturalW : 640;
  const safeH = Number.isFinite(naturalH) && naturalH > 0 ? naturalH : 400;
  const safeCol = Number.isFinite(columnWidth) && columnWidth > 0 ? columnWidth : 400;
  const safeMaxRatio = Number.isFinite(maxRatio) && maxRatio > 0 ? maxRatio : 1.3;

  const naturalRatio = safeH / safeW;
  const naturalHeight = Math.max(1, Math.round(safeCol * naturalRatio));
  const maxHeight = Math.max(1, Math.round(safeCol * safeMaxRatio));
  const clamped = naturalHeight > maxHeight;
  const displayHeight = clamped ? maxHeight : naturalHeight;

  return {
    naturalHeight,
    displayHeight,
    clamped,
    naturalRatio,
  };
}

/**
 * Computes stacked thumbnail metrics for a full-page composition card with 0px seams.
 */
export function computeCompositionStackMetrics(
  blockSizes: readonly { readonly width: number; readonly height: number }[],
  columnWidth: number,
  maxRatio = 1.3,
): CompositionStackMetrics {
  const safeCol = Number.isFinite(columnWidth) && columnWidth > 0 ? columnWidth : 400;
  const safeMaxRatio = Number.isFinite(maxRatio) && maxRatio > 0 ? maxRatio : 1.3;

  const sliceHeights = blockSizes.map((size) => {
    const safeW = Number.isFinite(size.width) && size.width > 0 ? size.width : 640;
    const safeH = Number.isFinite(size.height) && size.height > 0 ? size.height : 400;
    return Math.max(1, Math.round(safeCol * (safeH / safeW)));
  });

  const totalNaturalHeight =
    sliceHeights.length > 0
      ? sliceHeights.reduce((acc, next) => acc + next, 0)
      : Math.round(safeCol * 0.65);

  const maxHeight = Math.max(1, Math.round(safeCol * safeMaxRatio));
  const clamped = totalNaturalHeight > maxHeight;
  const displayHeight = clamped ? maxHeight : totalNaturalHeight;

  return {
    sliceHeights,
    totalNaturalHeight,
    displayHeight,
    clamped,
  };
}

/**
 * Deterministic shortest-column-first distribution into `columns` buckets.
 */
export function distributeShortestColumn<T>(
  items: readonly T[],
  columns: number,
  estimateHeight: (item: T) => number,
): readonly (readonly T[])[] {
  const safeCols = Math.max(1, Math.min(3, Math.floor(Number.isFinite(columns) ? columns : 1)));
  const buckets: T[][] = Array.from({ length: safeCols }, () => []);
  const heights = Array.from({ length: safeCols }, () => 0);

  for (const item of items) {
    let shortestIdx = 0;
    for (let idx = 1; idx < safeCols; idx += 1) {
      if ((heights[idx] ?? 0) < (heights[shortestIdx] ?? 0)) {
        shortestIdx = idx;
      }
    }
    buckets[shortestIdx]?.push(item);
    const est = estimateHeight(item);
    heights[shortestIdx] =
      (heights[shortestIdx] ?? 0) + (Number.isFinite(est) && est > 0 ? est : 200);
  }

  return buckets;
}

const DEVICE_FRAME_SPECS: Readonly<
  Record<
    DevicePreviewType,
    Readonly<{ innerW: number; innerH: number; chromeW: number; chromeH: number }>
  >
> = {
  desktop: { innerW: 1280, innerH: 800, chromeW: 20, chromeH: 44 },
  tablet: { innerW: 768, innerH: 1024, chromeW: 32, chromeH: 56 },
  mobile: { innerW: 390, innerH: 844, chromeW: 24, chromeH: 60 },
};

/**
 * Computes uniform proportional scaling for Desktop (1280x800), Tablet (768x1024), or Mobile (390x844)
 * hardware bezel frames within available stage pixels, clamping scale to [0.2, 1].
 */
export function computeDeviceModalScale(
  device: DevicePreviewType,
  availW: number,
  availH: number,
): DeviceModalScaleMetrics {
  const spec = DEVICE_FRAME_SPECS[device];
  const outerW = spec.innerW + spec.chromeW;
  const outerH = spec.innerH + spec.chromeH;

  const safeAvailW = Number.isFinite(availW) && availW > 0 ? availW : outerW;
  const safeAvailH = Number.isFinite(availH) && availH > 0 ? availH : outerH;

  const rawScale = Math.min(1, safeAvailW / outerW, safeAvailH / outerH);
  const scale = Math.max(0.2, rawScale);

  return {
    scale,
    innerW: spec.innerW,
    innerH: spec.innerH,
    outerW,
    outerH,
    scaledW: Math.round(outerW * scale),
    scaledH: Math.round(outerH * scale),
  };
}
