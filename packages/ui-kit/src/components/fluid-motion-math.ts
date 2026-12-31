/**
 * 流体页签与墨滴开关动效的纯数学物理引擎（`01 | 伸缩标签` & `10 | 墨滴相连`）。
 *
 * - 零 DOM 依赖、纯函数与固定子步长阻尼弹簧积分，保证任意帧率稳定、随时可打断且保留实时速度。
 * - `stretchy-pill` / `stretchy-bar`：高刚度临界阻尼双弹簧（220–280ms 干脆收束），最大拉伸严格限制在
 *   `<= 1.4×`，超过 200px 的跨组远距跳转采用平稳淡移（不拉成巨型橡胶条盖住无关项）。
 * - `ink-drop`：前导墨滴（k=480, d=41）与粘滞尾滴（k=175, d=26）之间由 C¹ 连续对称三次贝塞尔
 *   凹腰液桥实时连接，配合 `computeIndicatorCoverage` 同步目标文字反色（>=55% 覆盖，0ms 隐身闪烁）。
 */

export type FluidTabMode = 'stretchy-pill' | 'stretchy-bar' | 'ink-drop';
export type FluidOrientation = 'horizontal' | 'vertical';
export type FluidAxis = 'x' | 'y';

export interface FluidRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SpringConfig {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass?: number | undefined;
}

export interface SpringState {
  readonly position: number;
  readonly velocity: number;
}

export interface StretchyRectOptions {
  readonly mode: 'stretchy-pill' | 'stretchy-bar';
  readonly orientation?: FluidOrientation | undefined;
  readonly targetSpan?: number | undefined;
  readonly radius?: number | undefined;
  readonly barHeight?: number | undefined;
}

export interface StretchyRectGeometry {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rx: number;
  readonly ry: number;
}

export interface InkDropPathOptions {
  readonly radius?: number | undefined;
  readonly orientation?: FluidOrientation | undefined;
  readonly leadingSide?: 'left' | 'right' | 'top' | 'bottom' | 'none' | undefined;
  readonly maxRowDelta?: number | undefined;
}

export interface FluidSimulationConfig {
  readonly mode: FluidTabMode;
  readonly orientation?: FluidOrientation | undefined;
  readonly radius?: number | undefined;
  readonly barHeight?: number | undefined;
  readonly maxStretchPx?: number | undefined;
}

export interface StretchySimulationState {
  readonly kind: 'stretchy';
  readonly mode: 'stretchy-pill' | 'stretchy-bar';
  readonly orientation: FluidOrientation;
  readonly radius: number | undefined;
  readonly barHeight: number | undefined;
  readonly maxStretchPx: number | undefined;
  readonly longJumpTotalDistance?: number | undefined;
  readonly target: FluidRect;
  readonly direction: -1 | 0 | 1;
  readonly start: SpringState;
  readonly end: SpringState;
  readonly crossStart: SpringState;
  readonly crossSize: SpringState;
}

export interface InkDropSimulationState {
  readonly kind: 'ink-drop';
  readonly mode: 'ink-drop';
  readonly orientation: FluidOrientation;
  readonly radius: number | undefined;
  readonly target: FluidRect;
  readonly leadCx: SpringState;
  readonly leadCy: SpringState;
  readonly leadW: SpringState;
  readonly leadH: SpringState;
  readonly trailCx: SpringState;
  readonly trailCy: SpringState;
  readonly trailW: SpringState;
  readonly trailH: SpringState;
}

export type FluidSimulationState = StretchySimulationState | InkDropSimulationState;

export type FluidRenderFrame =
  | {
      readonly kind: 'rect';
      readonly rect: StretchyRectGeometry;
      readonly opacity?: number | undefined;
    }
  | {
      readonly kind: 'path';
      readonly d: string;
      readonly leadRect: FluidRect;
      readonly trailRect: FluidRect;
      readonly opacity?: number | undefined;
    };

/** Soft-Arc 同心圆角默认内半径（外轨 10px / 内指示器 8px，取代 9999px 肥药丸）。 */
export const DEFAULT_FLUID_RADIUS = 8;

/** `01 | 伸缩标签` 最大拉伸倍率上限（严格 <= 1.4×，杜绝跨组拉成巨型虚影）。 */
export const STRETCHY_MAX_STRETCH_RATIO = 1.4;

/** 超过该像素距离的跨组跳转采用平稳淡移（不跨项拉扯）。 */
export const STRETCHY_LONG_JUMP_PX = 200;

/** `ink-drop` 前导墨滴覆盖目标面积达到该阈值时翻转前景色（0ms 飞行隐身闪烁）。 */
export const INK_DROP_COVER_THRESHOLD = 0.55;

/** `01 | 伸缩标签` 前导边弹簧（零过冲离散临界阻尼，~233ms 彻底收束）。 */
export const STRETCHY_LEAD_SPRING: SpringConfig = { stiffness: 2400, damping: 80 };

/** `01 | 伸缩标签` 拖尾边弹簧（零过冲离散临界阻尼，~267ms 彻底收束，形成 1.24× 克制拉伸）。 */
export const STRETCHY_TRAIL_SPRING: SpringConfig = { stiffness: 1650, damping: 68 };

/** `01 | 伸缩标签` 远距（>200px）跨组淡移专用高刚度临界阻尼弹簧（ζ ≈ 1.00，730px 在 ~150ms 内干脆收束）。 */
export const STRETCHY_LONG_JUMP_SPRING: SpringConfig = { stiffness: 9000, damping: 190 };

const LONG_JUMP_POS_EPSILON = 0.6;
const LONG_JUMP_VEL_EPSILON = 8;

/** `10 | 墨滴相连` 前导墨滴弹簧（ζ ≈ 0.94）。 */
export const INK_LEAD_SPRING: SpringConfig = { stiffness: 480, damping: 41 };

/** `10 | 墨滴相连` 粘滞拖尾墨滴弹簧（ζ ≈ 0.98）。 */
export const INK_TRAIL_SPRING: SpringConfig = { stiffness: 175, damping: 26 };

/** 交叉轴对齐与高度跟随弹簧（零过冲快速收束）。 */
export const CROSS_AXIS_SPRING: SpringConfig = { stiffness: 2000, damping: 75 };

export const SPRING_MAX_DT = 0.032;
export const SPRING_SUBSTEP_DT = 1 / 120;
export const SPRING_POS_EPSILON = 0.15;
export const SPRING_VEL_EPSILON = 0.5;

const ROW_WRAP_THRESHOLD_PX = 4;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function isFiniteRect(rect: FluidRect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  );
}

function sanitizeRect(rect: FluidRect): FluidRect {
  return {
    x: Number.isFinite(rect.x) ? rect.x : 0,
    y: Number.isFinite(rect.y) ? rect.y : 0,
    width: Number.isFinite(rect.width) && rect.width > 0 ? rect.width : 0,
    height: Number.isFinite(rect.height) && rect.height > 0 ? rect.height : 0,
  };
}

function formatNum(value: number): string {
  if (!Number.isFinite(value)) {
    return '0.00';
  }
  const normalized = Math.abs(value) < 0.005 ? 0 : value;
  return normalized.toFixed(2);
}

export function resolveOrientation(
  orientation?: FluidOrientation,
  axis?: FluidAxis,
): FluidOrientation {
  if (orientation !== undefined) {
    return orientation;
  }
  return axis === 'y' ? 'vertical' : 'horizontal';
}

export function isSpringSettled(state: SpringState, target: number): boolean {
  if (
    !Number.isFinite(state.position) ||
    !Number.isFinite(state.velocity) ||
    !Number.isFinite(target)
  ) {
    return true;
  }
  return (
    Math.abs(state.position - target) < SPRING_POS_EPSILON &&
    Math.abs(state.velocity) < SPRING_VEL_EPSILON
  );
}

/**
 * 固定子步长半隐式欧拉弹簧积分器。
 * - `dtSeconds` 上限钳制到 `SPRING_MAX_DT`（32ms），切后台或掉帧时不爆炸。
 * - 按 `SPRING_SUBSTEP_DT`（≤ 1/120s）细分，保证 k=560 高刚度下数值绝对稳定。
 */
export function stepSpring(
  state: SpringState,
  target: number,
  config: SpringConfig,
  dtSeconds: number,
): SpringState {
  if (!Number.isFinite(target)) {
    return {
      position: Number.isFinite(state.position) ? state.position : 0,
      velocity: 0,
    };
  }
  if (!Number.isFinite(state.position) || !Number.isFinite(state.velocity)) {
    return { position: target, velocity: 0 };
  }
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return state;
  }
  if (
    !Number.isFinite(config.stiffness) ||
    config.stiffness <= 0 ||
    !Number.isFinite(config.damping) ||
    config.damping < 0
  ) {
    return { position: target, velocity: 0 };
  }
  const clampedDt = Math.min(SPRING_MAX_DT, dtSeconds);
  const mass =
    config.mass !== undefined && Number.isFinite(config.mass) && config.mass > 0 ? config.mass : 1;
  const normalizedStiffness = config.stiffness / mass;
  const normalizedDamping = config.damping / mass;
  const maxSafeSubDt =
    normalizedStiffness > 3000 || normalizedDamping > 90
      ? Math.min(
          SPRING_SUBSTEP_DT,
          0.25 / Math.max(1, normalizedDamping),
          0.25 / Math.sqrt(Math.max(1, normalizedStiffness)),
        )
      : SPRING_SUBSTEP_DT;
  const steps = Math.max(1, Math.ceil(clampedDt / maxSafeSubDt));
  const subDt = clampedDt / steps;

  let pos = state.position;
  let vel = state.velocity;

  for (let i = 0; i < steps; i += 1) {
    const force = -config.stiffness * (pos - target) - config.damping * vel;
    const accel = force / mass;
    vel += accel * subDt;
    pos += vel * subDt;
  }

  const next: SpringState = { position: pos, velocity: vel };
  if (isSpringSettled(next, target)) {
    return { position: target, velocity: 0 };
  }
  return next;
}

/** 生成标准胶囊/圆角矩形/正圆的闭合 SVG 路径（零退化线段）。 */
export function buildCapsulePath(rect: FluidRect, radius?: number): string {
  if (!isFiniteRect(rect)) {
    return '';
  }
  const { x, y, width: w, height: h } = rect;
  if (w <= 0 || h <= 0) {
    return '';
  }

  const maxR = Math.min(w / 2, h / 2);
  const r = clamp(radius !== undefined && Number.isFinite(radius) ? radius : maxR, 0, maxR);

  if (r <= 0.01) {
    return `M ${formatNum(x)} ${formatNum(y)} H ${formatNum(x + w)} V ${formatNum(y + h)} H ${formatNum(x)} Z`;
  }

  // 纯圆（如 32x32 图标切换钮）
  if (Math.abs(w - 2 * r) <= 0.05 && Math.abs(h - 2 * r) <= 0.05) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rStr = formatNum(r);
    return (
      `M ${formatNum(cx)} ${formatNum(cy - r)} ` +
      `A ${rStr} ${rStr} 0 1 1 ${formatNum(cx)} ${formatNum(cy + r)} ` +
      `A ${rStr} ${rStr} 0 1 1 ${formatNum(cx)} ${formatNum(cy - r)} Z`
    );
  }

  // 全圆角水平胶囊（h ≈ 2r，最常见的标签胶囊）
  if (Math.abs(h - 2 * r) <= 0.05) {
    const xL = x + r;
    const xR = x + w - r;
    const yTop = y;
    const yBot = y + h;
    const rStr = formatNum(r);
    return (
      `M ${formatNum(xL)} ${formatNum(yTop)} ` +
      `L ${formatNum(xR)} ${formatNum(yTop)} ` +
      `A ${rStr} ${rStr} 0 0 1 ${formatNum(xR)} ${formatNum(yBot)} ` +
      `L ${formatNum(xL)} ${formatNum(yBot)} ` +
      `A ${rStr} ${rStr} 0 0 1 ${formatNum(xL)} ${formatNum(yTop)} Z`
    );
  }

  // 通用圆角矩形
  const xL = x + r;
  const xR = x + w - r;
  const yT = y + r;
  const yB = y + h - r;
  const rStr = formatNum(r);

  return (
    `M ${formatNum(xL)} ${formatNum(y)} ` +
    `L ${formatNum(xR)} ${formatNum(y)} ` +
    `A ${rStr} ${rStr} 0 0 1 ${formatNum(x + w)} ${formatNum(yT)} ` +
    `L ${formatNum(x + w)} ${formatNum(yB)} ` +
    `A ${rStr} ${rStr} 0 0 1 ${formatNum(xR)} ${formatNum(y + h)} ` +
    `L ${formatNum(xL)} ${formatNum(y + h)} ` +
    `A ${rStr} ${rStr} 0 0 1 ${formatNum(x)} ${formatNum(yB)} ` +
    `L ${formatNum(x)} ${formatNum(yT)} ` +
    `A ${rStr} ${rStr} 0 0 1 ${formatNum(xL)} ${formatNum(y)} Z`
  );
}

/**
 * 计算 `stretchy-pill` / `stretchy-bar` 当前帧的精确矩形与圆角几何，
 * 包含拉伸过程中的交叉轴体积微压缩（≤ 1.5px）。
 */
export function buildStretchyRect(
  startEdge: number,
  endEdge: number,
  crossStart: number,
  crossSize: number,
  options: StretchyRectOptions,
): StretchyRectGeometry {
  const safeStart = Number.isFinite(startEdge) ? startEdge : 0;
  const safeEnd = Number.isFinite(endEdge) ? endEdge : safeStart;
  const safeCrossStart = Number.isFinite(crossStart) ? crossStart : 0;
  const safeCrossSize = Number.isFinite(crossSize) && crossSize > 0 ? crossSize : 0;
  const orientation = options.orientation ?? 'horizontal';

  if (orientation === 'vertical') {
    const y = Math.min(safeStart, safeEnd);
    const h = Math.max(8, Math.abs(safeEnd - safeStart));
    const targetH = Math.max(
      1,
      options.targetSpan !== undefined && Number.isFinite(options.targetSpan)
        ? options.targetSpan
        : h,
    );
    const stretchRatio = Math.max(0, h / targetH - 1);

    if (options.mode === 'stretchy-bar') {
      const barW = Math.max(
        1,
        options.barHeight !== undefined && Number.isFinite(options.barHeight)
          ? options.barHeight
          : 3,
      );
      const r = barW / 2;
      return {
        x: safeCrossStart,
        y,
        width: barW,
        height: h,
        rx: r,
        ry: Math.min(r, h / 2),
      };
    }

    const squash = Math.min(1.5, stretchRatio * 1.1);
    const w = Math.max(8, safeCrossSize - squash * 2);
    const x = safeCrossStart + (safeCrossSize - w) / 2;
    const r = clamp(
      options.radius !== undefined && Number.isFinite(options.radius) ? options.radius : w / 2,
      0,
      Math.min(w / 2, h / 2),
    );
    return { x, y, width: w, height: h, rx: r, ry: r };
  }

  const x = Math.min(safeStart, safeEnd);
  const w = Math.max(4, Math.abs(safeEnd - safeStart));
  const targetW = Math.max(
    1,
    options.targetSpan !== undefined && Number.isFinite(options.targetSpan)
      ? options.targetSpan
      : w,
  );
  const stretchRatio = Math.max(0, w / targetW - 1);

  if (options.mode === 'stretchy-bar') {
    const barH = Math.max(
      1,
      options.barHeight !== undefined && Number.isFinite(options.barHeight) ? options.barHeight : 3,
    );
    const r = barH / 2;
    return {
      x,
      y: safeCrossStart + safeCrossSize - barH,
      width: w,
      height: barH,
      rx: Math.min(r, w / 2),
      ry: r,
    };
  }

  const squash = Math.min(1.5, stretchRatio * 1.1);
  const h = Math.max(8, safeCrossSize - squash * 2);
  const y = safeCrossStart + (safeCrossSize - h) / 2;
  const r = clamp(
    options.radius !== undefined && Number.isFinite(options.radius) ? options.radius : h / 2,
    0,
    Math.min(w / 2, h / 2),
  );
  return { x, y, width: w, height: h, rx: r, ry: r };
}

function transposeRect(rect: FluidRect): FluidRect {
  return {
    x: rect.y,
    y: rect.x,
    width: rect.height,
    height: rect.width,
  };
}

/**
 * `10 | 墨滴相连` 矢量 SVG 元球液桥路径生成器。
 *
 * 在前导墨滴 `leadRect` 与粘滞尾滴 `trailRect` 之间构造 C¹ 连续对称三次贝塞尔凹腰液桥：
 * - 多槽位跨跳（40px–260px+）平滑收腰至半径 ~16%–22%，永不断裂撕扯。
 * - 前导滴 +3.5%、尾滴 -5% 的体积转移微变化，贴合真实墨滴张力。
 * - 同时原生适配圆形图标切换钮与宽文字胶囊。
 * - 跨行换行跳变（`|Δcross| > maxRowDelta`）自动回退为干净单胶囊，避免斜向拉丝。
 */
export function buildInkDropPath(
  leadRect: FluidRect,
  trailRect: FluidRect,
  options?: InkDropPathOptions,
): string {
  if (!isFiniteRect(leadRect) || leadRect.width <= 0 || leadRect.height <= 0) {
    return '';
  }
  if (!isFiniteRect(trailRect) || trailRect.width <= 0 || trailRect.height <= 0) {
    return buildCapsulePath(leadRect, options?.radius);
  }

  const orientation = options?.orientation ?? 'horizontal';
  const isVertical = orientation === 'vertical';

  const lead = isVertical ? transposeRect(leadRect) : leadRect;
  const trail = isVertical ? transposeRect(trailRect) : trailRect;

  const leadCx = lead.x + lead.width / 2;
  const leadCy = lead.y + lead.height / 2;
  const trailCx = trail.x + trail.width / 2;
  const trailCy = trail.y + trail.height / 2;

  const maxRowDelta = options?.maxRowDelta ?? ROW_WRAP_THRESHOLD_PX;
  if (Math.abs(leadCy - trailCy) > maxRowDelta) {
    return buildCapsulePath(leadRect, options?.radius);
  }

  if (
    Math.abs(leadCx - trailCx) < 0.75 &&
    Math.abs(lead.width - trail.width) < 0.75 &&
    Math.abs(lead.height - trail.height) < 0.75
  ) {
    return buildCapsulePath(leadRect, options?.radius);
  }

  const leadIsRight = leadCx >= trailCx;
  const L = leadIsRight ? trail : lead;
  const R = leadIsRight ? lead : trail;

  let leadingSide: 'left' | 'right' | 'none';
  if (options?.leadingSide !== undefined) {
    if (options.leadingSide === 'top') {
      leadingSide = 'left';
    } else if (options.leadingSide === 'bottom') {
      leadingSide = 'right';
    } else {
      leadingSide = options.leadingSide;
    }
  } else {
    leadingSide = Math.abs(leadCx - trailCx) < 0.01 ? 'none' : leadIsRight ? 'right' : 'left';
  }

  const lCx = L.x + L.width / 2;
  const rCx = R.x + R.width / 2;
  const centerSep = Math.max(0, rCx - lCx);
  const cy = (L.y + L.height / 2 + (R.y + R.height / 2)) / 2;

  const baseHalfHL = L.height / 2;
  const baseHalfHR = R.height / 2;
  const baseRAvg = (baseHalfHL + baseHalfHR) / 2;

  const p = clamp(centerSep / Math.max(1, baseRAvg * 3.4), 0, 1);
  const pinch = p * p * (3 - 2 * p);

  const scaleL =
    leadingSide === 'left' ? 1 + 0.035 * pinch : leadingSide === 'right' ? 1 - 0.05 * pinch : 1;
  const scaleR =
    leadingSide === 'right' ? 1 + 0.035 * pinch : leadingSide === 'left' ? 1 - 0.05 * pinch : 1;

  const halfHL = clamp(baseHalfHL * scaleL, 2, baseHalfHL + 0.75);
  const halfHR = clamp(baseHalfHR * scaleR, 2, baseHalfHR + 0.75);
  const halfHAvg = (halfHL + halfHR) / 2;

  const rCap = options?.radius;
  const cornerL = clamp(rCap ?? halfHL, 0, Math.min(halfHL, L.width / 2));
  const cornerR = clamp(rCap ?? halfHR, 0, Math.min(halfHR, R.width / 2));

  const lLeft = L.x + cornerL;
  const lRight = L.x + L.width - cornerL;
  const rLeft = R.x + cornerR;
  const rRight = R.x + R.width - cornerR;

  let axL = lRight;
  let axR = rLeft;
  const targetMinSpan = Math.min(halfHAvg * 2.2, Math.max(0, rRight - lLeft));
  const curSpan = axR - axL;
  if (curSpan < targetMinSpan) {
    const deficit = targetMinSpan - curSpan;
    const slackL = Math.max(0, axL - lLeft);
    const slackR = Math.max(0, rRight - axR);
    const totalSlack = slackL + slackR;
    if (totalSlack > 0.001) {
      const take = Math.min(deficit, totalSlack);
      const takeL = Math.min(slackL, take * (slackL / totalSlack));
      const takeR = Math.min(slackR, take - takeL);
      axL -= takeL;
      axR += takeR;
    }
  }

  if (axR - axL <= 0.5) {
    return buildCapsulePath(leadRect, options?.radius);
  }

  const xMid = (axL + axR) / 2;
  const halfSpan = (axR - axL) / 2;
  const hWaist = Math.min(halfHL, halfHR, Math.max(1.2, halfHAvg * (1 - 0.84 * pinch)));

  const pt = (main: number, cross: number): string =>
    isVertical
      ? `${formatNum(cross)} ${formatNum(main)}`
      : `${formatNum(main)} ${formatNum(cross)}`;

  // 水平坐标系为顺时针（sweep=1）；垂直转置反射后顺逆时针翻转（sweep=0）。
  const sweep = isVertical ? 0 : 1;

  const segments: string[] = [];

  // 起点：左滴顶边桥接锚点
  segments.push(`M ${pt(axL, cy - halfHL)}`);

  // 顶部凹腰液桥（两段对称三次贝塞尔，两端与中点切线严格水平，C¹ 连续零折角）
  segments.push(
    `C ${pt(axL + halfSpan * 0.52, cy - halfHL)}, ${pt(xMid - halfSpan * 0.44, cy - hWaist)}, ${pt(xMid, cy - hWaist)}`,
  );
  segments.push(
    `C ${pt(xMid + halfSpan * 0.44, cy - hWaist)}, ${pt(axR - halfSpan * 0.52, cy - halfHR)}, ${pt(axR, cy - halfHR)}`,
  );

  // 右滴顶边与右端圆弧
  if (rRight > axR + 0.01) {
    segments.push(`L ${pt(rRight, cy - halfHR)}`);
  }
  if (cornerR <= 0.01) {
    segments.push(`L ${pt(rRight, cy + halfHR)}`);
  } else if (Math.abs(halfHR - cornerR) <= 0.05) {
    const rStr = formatNum(cornerR);
    segments.push(`A ${rStr} ${rStr} 0 0 ${sweep} ${pt(rRight, cy + halfHR)}`);
  } else {
    const rStr = formatNum(cornerR);
    segments.push(`A ${rStr} ${rStr} 0 0 ${sweep} ${pt(rRight + cornerR, cy - halfHR + cornerR)}`);
    segments.push(`L ${pt(rRight + cornerR, cy + halfHR - cornerR)}`);
    segments.push(`A ${rStr} ${rStr} 0 0 ${sweep} ${pt(rRight, cy + halfHR)}`);
  }
  if (rRight > axR + 0.01) {
    segments.push(`L ${pt(axR, cy + halfHR)}`);
  }

  // 底部凹腰液桥（精确纵向镜像）
  segments.push(
    `C ${pt(axR - halfSpan * 0.52, cy + halfHR)}, ${pt(xMid + halfSpan * 0.44, cy + hWaist)}, ${pt(xMid, cy + hWaist)}`,
  );
  segments.push(
    `C ${pt(xMid - halfSpan * 0.44, cy + hWaist)}, ${pt(axL + halfSpan * 0.52, cy + halfHL)}, ${pt(axL, cy + halfHL)}`,
  );

  // 左滴底边与左端圆弧
  if (axL > lLeft + 0.01) {
    segments.push(`L ${pt(lLeft, cy + halfHL)}`);
  }
  if (cornerL <= 0.01) {
    segments.push(`L ${pt(lLeft, cy - halfHL)}`);
  } else if (Math.abs(halfHL - cornerL) <= 0.05) {
    const rStr = formatNum(cornerL);
    segments.push(`A ${rStr} ${rStr} 0 0 ${sweep} ${pt(lLeft, cy - halfHL)}`);
  } else {
    const rStr = formatNum(cornerL);
    segments.push(`A ${rStr} ${rStr} 0 0 ${sweep} ${pt(lLeft - cornerL, cy + halfHL - cornerL)}`);
    segments.push(`L ${pt(lLeft - cornerL, cy - halfHL + cornerL)}`);
    segments.push(`A ${rStr} ${rStr} 0 0 ${sweep} ${pt(lLeft, cy - halfHL)}`);
  }
  if (axL > lLeft + 0.01) {
    segments.push(`L ${pt(axL, cy - halfHL)}`);
  }

  segments.push('Z');
  return segments.join(' ');
}

function getPrimaryBounds(
  rect: FluidRect,
  orientation: FluidOrientation,
): {
  readonly start: number;
  readonly end: number;
  readonly crossStart: number;
  readonly crossSize: number;
} {
  if (orientation === 'vertical') {
    return {
      start: rect.y,
      end: rect.y + rect.height,
      crossStart: rect.x,
      crossSize: rect.width,
    };
  }
  return {
    start: rect.x,
    end: rect.x + rect.width,
    crossStart: rect.y,
    crossSize: rect.height,
  };
}

/** 创建并立即落位到 `initialRect` 的静息模拟态（零首帧飞入）。 */
export function createFluidSimulation(
  initialRect: FluidRect,
  config: FluidSimulationConfig,
): FluidSimulationState {
  const safeInitial = sanitizeRect(initialRect);
  const orientation = config.orientation ?? 'horizontal';

  if (config.mode === 'ink-drop') {
    const cx = safeInitial.x + safeInitial.width / 2;
    const cy = safeInitial.y + safeInitial.height / 2;
    return {
      kind: 'ink-drop',
      mode: 'ink-drop',
      orientation,
      radius: config.radius,
      target: safeInitial,
      leadCx: { position: cx, velocity: 0 },
      leadCy: { position: cy, velocity: 0 },
      leadW: { position: safeInitial.width, velocity: 0 },
      leadH: { position: safeInitial.height, velocity: 0 },
      trailCx: { position: cx, velocity: 0 },
      trailCy: { position: cy, velocity: 0 },
      trailW: { position: safeInitial.width, velocity: 0 },
      trailH: { position: safeInitial.height, velocity: 0 },
    };
  }

  const bounds = getPrimaryBounds(safeInitial, orientation);
  return {
    kind: 'stretchy',
    mode: config.mode,
    orientation,
    radius: config.radius,
    barHeight: config.barHeight,
    maxStretchPx: config.maxStretchPx,
    target: safeInitial,
    direction: 0,
    start: { position: bounds.start, velocity: 0 },
    end: { position: bounds.end, velocity: 0 },
    crossStart: { position: bounds.crossStart, velocity: 0 },
    crossSize: { position: bounds.crossSize, velocity: 0 },
  };
}

/** 立即将模拟态贴合到目标矩形（用于首次测量、Resize、`prefers-reduced-motion`）。 */
export function snapFluidSimulation(
  sim: FluidSimulationState,
  targetRect: FluidRect,
): FluidSimulationState {
  if (sim.kind === 'ink-drop') {
    return createFluidSimulation(targetRect, {
      mode: 'ink-drop',
      orientation: sim.orientation,
      radius: sim.radius,
    });
  }
  return createFluidSimulation(targetRect, {
    mode: sim.mode,
    orientation: sim.orientation,
    radius: sim.radius,
    barHeight: sim.barHeight,
    maxStretchPx: sim.maxStretchPx,
  });
}

/**
 * 切换目标矩形并 100% 保留当前实时位置与速度（用于正常切换与中途快速连点打断）。
 */
export function retargetFluidSimulation(
  sim: FluidSimulationState,
  targetRect: FluidRect,
  configOverrides?: Partial<FluidSimulationConfig>,
): FluidSimulationState {
  const safeTarget = sanitizeRect(targetRect);
  if (sim.kind === 'ink-drop') {
    const targetCx = safeTarget.x + safeTarget.width / 2;
    const targetCy = safeTarget.y + safeTarget.height / 2;
    const isRowJump =
      sim.orientation === 'horizontal'
        ? Math.abs(targetCy - sim.leadCy.position) > ROW_WRAP_THRESHOLD_PX
        : Math.abs(targetCx - sim.leadCx.position) > ROW_WRAP_THRESHOLD_PX;

    return {
      ...sim,
      radius: configOverrides?.radius !== undefined ? configOverrides.radius : sim.radius,
      target: safeTarget,
      // 跨行跳变时让尾滴贴齐前导滴当前位置，以完整液滴干净平移至新行，避免跨行斜拉
      ...(isRowJump
        ? {
            trailCx: sim.leadCx,
            trailCy: sim.leadCy,
            trailW: sim.leadW,
            trailH: sim.leadH,
          }
        : {}),
    };
  }

  const targetBounds = getPrimaryBounds(safeTarget, sim.orientation);
  const liveCenter = (sim.start.position + sim.end.position) / 2;
  const targetCenter = (targetBounds.start + targetBounds.end) / 2;
  const travelDistance = Math.abs(targetCenter - liveCenter);
  const isRowJump =
    Math.abs(targetBounds.crossStart - sim.crossStart.position) > ROW_WRAP_THRESHOLD_PX;
  const isLongJump = !isRowJump && travelDistance > STRETCHY_LONG_JUMP_PX;

  let direction: -1 | 0 | 1;
  if (isRowJump || isLongJump) {
    // 跨行或远距（>200px）跨组跳转：两端同步走前导弹簧，零巨型拉扯，配合淡移收束
    direction = 0;
  } else if (
    targetBounds.end > sim.end.position + 0.5 &&
    targetBounds.start > sim.start.position + 0.5
  ) {
    direction = 1;
  } else if (
    targetBounds.start < sim.start.position - 0.5 &&
    targetBounds.end < sim.end.position - 0.5
  ) {
    direction = -1;
  } else {
    // 中途折返或目标落在当前拉伸区间内：双边同步走前导弹簧快速收口，避免反向拖尾放大
    direction = 0;
  }

  return {
    ...sim,
    radius: configOverrides?.radius !== undefined ? configOverrides.radius : sim.radius,
    barHeight: configOverrides?.barHeight !== undefined ? configOverrides.barHeight : sim.barHeight,
    maxStretchPx:
      configOverrides?.maxStretchPx !== undefined ? configOverrides.maxStretchPx : sim.maxStretchPx,
    longJumpTotalDistance: isLongJump ? travelDistance : undefined,
    target: safeTarget,
    direction,
  };
}

/** 推进一步流体模拟（`dtSeconds` 会自动钳制并按 ≤1/120s 子步长积分）。 */
export function stepFluidSimulation(
  sim: FluidSimulationState,
  dtSeconds: number,
): FluidSimulationState {
  if (sim.kind === 'ink-drop') {
    const targetCx = sim.target.x + sim.target.width / 2;
    const targetCy = sim.target.y + sim.target.height / 2;
    return {
      ...sim,
      leadCx: stepSpring(sim.leadCx, targetCx, INK_LEAD_SPRING, dtSeconds),
      leadCy: stepSpring(sim.leadCy, targetCy, INK_LEAD_SPRING, dtSeconds),
      leadW: stepSpring(sim.leadW, sim.target.width, INK_LEAD_SPRING, dtSeconds),
      leadH: stepSpring(sim.leadH, sim.target.height, INK_LEAD_SPRING, dtSeconds),
      trailCx: stepSpring(sim.trailCx, targetCx, INK_TRAIL_SPRING, dtSeconds),
      trailCy: stepSpring(sim.trailCy, targetCy, INK_TRAIL_SPRING, dtSeconds),
      trailW: stepSpring(sim.trailW, sim.target.width, INK_TRAIL_SPRING, dtSeconds),
      trailH: stepSpring(sim.trailH, sim.target.height, INK_TRAIL_SPRING, dtSeconds),
    };
  }

  const targetBounds = getPrimaryBounds(sim.target, sim.orientation);
  const isLongJump = sim.longJumpTotalDistance !== undefined && sim.longJumpTotalDistance > 0;
  const startCfg = isLongJump
    ? STRETCHY_LONG_JUMP_SPRING
    : sim.direction === -1 || sim.direction === 0
      ? STRETCHY_LEAD_SPRING
      : STRETCHY_TRAIL_SPRING;
  const endCfg = isLongJump
    ? STRETCHY_LONG_JUMP_SPRING
    : sim.direction === 1 || sim.direction === 0
      ? STRETCHY_LEAD_SPRING
      : STRETCHY_TRAIL_SPRING;

  const prevSpan = Math.abs(sim.end.position - sim.start.position);
  let nextStart = stepSpring(sim.start, targetBounds.start, startCfg, dtSeconds);
  let nextEnd = stepSpring(sim.end, targetBounds.end, endCfg, dtSeconds);
  if (isLongJump) {
    if (
      Math.abs(nextStart.position - targetBounds.start) < LONG_JUMP_POS_EPSILON &&
      Math.abs(nextStart.velocity) < LONG_JUMP_VEL_EPSILON
    ) {
      nextStart = { position: targetBounds.start, velocity: 0 };
    }
    if (
      Math.abs(nextEnd.position - targetBounds.end) < LONG_JUMP_POS_EPSILON &&
      Math.abs(nextEnd.velocity) < LONG_JUMP_VEL_EPSILON
    ) {
      nextEnd = { position: targetBounds.end, velocity: 0 };
    }
  }
  const nextCrossStart = stepSpring(
    sim.crossStart,
    targetBounds.crossStart,
    CROSS_AXIS_SPRING,
    dtSeconds,
  );
  const nextCrossSize = stepSpring(
    sim.crossSize,
    targetBounds.crossSize,
    CROSS_AXIS_SPRING,
    dtSeconds,
  );

  // 拉伸限幅：严格控制弹性拉长 <= 1.4×（并遵守更紧的 maxStretchPx），杜绝拉成巨型虚影
  const targetSpan = Math.max(1, targetBounds.end - targetBounds.start);
  const ratioMaxExtra = targetSpan * (STRETCHY_MAX_STRETCH_RATIO - 1);
  const effectiveMaxExtra =
    sim.maxStretchPx !== undefined && sim.maxStretchPx >= 0
      ? Math.min(sim.maxStretchPx, ratioMaxExtra)
      : ratioMaxExtra;
  const maxAllowedSpan = Math.max(targetSpan + effectiveMaxExtra, prevSpan);
  const liveSpan = nextEnd.position - nextStart.position;
  if (liveSpan > maxAllowedSpan) {
    if (sim.direction === 1) {
      nextStart = {
        position: nextEnd.position - maxAllowedSpan,
        velocity: Math.max(nextStart.velocity, nextEnd.velocity * 0.85),
      };
    } else if (sim.direction === -1) {
      nextEnd = {
        position: nextStart.position + maxAllowedSpan,
        velocity: Math.min(nextEnd.velocity, nextStart.velocity * 0.85),
      };
    }
  }

  return {
    ...sim,
    start: nextStart,
    end: nextEnd,
    crossStart: nextCrossStart,
    crossSize: nextCrossSize,
  };
}

/** 判定全部弹簧是否均已收敛静止（用于立刻停掉 rAF，静息 0% CPU）。 */
export function isFluidSimulationSettled(sim: FluidSimulationState): boolean {
  if (sim.kind === 'ink-drop') {
    const targetCx = sim.target.x + sim.target.width / 2;
    const targetCy = sim.target.y + sim.target.height / 2;
    return (
      isSpringSettled(sim.leadCx, targetCx) &&
      isSpringSettled(sim.leadCy, targetCy) &&
      isSpringSettled(sim.leadW, sim.target.width) &&
      isSpringSettled(sim.leadH, sim.target.height) &&
      isSpringSettled(sim.trailCx, targetCx) &&
      isSpringSettled(sim.trailCy, targetCy) &&
      isSpringSettled(sim.trailW, sim.target.width) &&
      isSpringSettled(sim.trailH, sim.target.height)
    );
  }

  const targetBounds = getPrimaryBounds(sim.target, sim.orientation);
  return (
    isSpringSettled(sim.start, targetBounds.start) &&
    isSpringSettled(sim.end, targetBounds.end) &&
    isSpringSettled(sim.crossStart, targetBounds.crossStart) &&
    isSpringSettled(sim.crossSize, targetBounds.crossSize)
  );
}

/** 从当前模拟态生成 SVG 渲染帧。 */
export function getFluidSimulationFrame(sim: FluidSimulationState): FluidRenderFrame {
  if (sim.kind === 'ink-drop') {
    const leadW = Math.max(4, sim.leadW.position);
    const leadH = Math.max(4, sim.leadH.position);
    const trailW = Math.max(4, sim.trailW.position);
    const trailH = Math.max(4, sim.trailH.position);
    const leadRect: FluidRect = {
      x: sim.leadCx.position - leadW / 2,
      y: sim.leadCy.position - leadH / 2,
      width: leadW,
      height: leadH,
    };
    const trailRect: FluidRect = {
      x: sim.trailCx.position - trailW / 2,
      y: sim.trailCy.position - trailH / 2,
      width: trailW,
      height: trailH,
    };
    const d = buildInkDropPath(leadRect, trailRect, {
      radius: sim.radius,
      orientation: sim.orientation,
    });
    return { kind: 'path', d, leadRect, trailRect, opacity: 1 };
  }

  const targetBounds = getPrimaryBounds(sim.target, sim.orientation);
  const rect = buildStretchyRect(
    sim.start.position,
    sim.end.position,
    sim.crossStart.position,
    Math.max(4, sim.crossSize.position),
    {
      mode: sim.mode,
      orientation: sim.orientation,
      targetSpan: Math.max(1, targetBounds.end - targetBounds.start),
      radius: sim.radius,
      barHeight: sim.barHeight,
    },
  );
  let opacity = 1;
  if (
    sim.longJumpTotalDistance !== undefined &&
    sim.longJumpTotalDistance > 0 &&
    !isFluidSimulationSettled(sim)
  ) {
    const liveCenter = (sim.start.position + sim.end.position) / 2;
    const targetCenter = (targetBounds.start + targetBounds.end) / 2;
    const remaining = Math.abs(targetCenter - liveCenter);
    const progress = clamp(1 - remaining / sim.longJumpTotalDistance, 0, 1);
    opacity = Number((1 - 0.55 * Math.sin(Math.PI * progress)).toFixed(3));
  }
  return { kind: 'rect', rect, opacity };
}

/**
 * 计算当前渲染帧对目标按钮区域的面积覆盖比例（0..1）。
 * 用于 `ink-drop` 模式在覆盖 >= 55% 时再翻转文字前景色，彻底消除飞行中途隐身闪烁（A-02）。
 */
export function computeIndicatorCoverage(frame: FluidRenderFrame, target: FluidRect): number {
  if (!isFiniteRect(target) || target.width <= 0 || target.height <= 0) {
    return 1;
  }
  const targetArea = target.width * target.height;
  if (!Number.isFinite(targetArea) || targetArea <= 0) {
    return 1;
  }
  const box: FluidRect = frame.kind === 'path' ? frame.leadRect : frame.rect;
  if (!isFiniteRect(box) || box.width <= 0 || box.height <= 0) {
    return 0;
  }
  const overlapW = Math.max(
    0,
    Math.min(box.x + box.width, target.x + target.width) - Math.max(box.x, target.x),
  );
  const overlapH = Math.max(
    0,
    Math.min(box.y + box.height, target.y + target.height) - Math.max(box.y, target.y),
  );
  return clamp((overlapW * overlapH) / targetArea, 0, 1);
}
