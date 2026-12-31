/**
 * `@psb/ui-kit` 流体页签与墨滴开关动效单元测试（`01 | 伸缩标签` & `10 | 墨滴相连`）。
 *
 * 覆盖：
 * 1. 阻尼弹簧积分器数值稳定性与大步长钳制；
 * 2. `stretchy-pill` / `stretchy-bar` 双边弹簧弹性拉长、交叉轴体积挤压、纵向 `maxStretchPx` 限幅与换行保护；
 * 3. `ink-drop` 24 FPS 轨迹对照、40px–260px 连续单闭合凹腰 SVG 路径、圆钮与宽胶囊支持、跨行不拉丝；
 * 4. 快速连点 `Tab 1 → Tab 3 → Tab 2` 中途打断的速度连续性与收敛归零；
 * 5. SSR 零 `<svg>`、零内联 `style`、零括号，以及深浅双主题令牌与 CSS 钩子完整性。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_FLUID_RADIUS,
  FluidTabIndicator,
  INK_DROP_COVER_THRESHOLD,
  INK_LEAD_SPRING,
  INK_TRAIL_SPRING,
  SPRING_MAX_DT,
  STRETCHY_LEAD_SPRING,
  STRETCHY_LONG_JUMP_PX,
  STRETCHY_MAX_STRETCH_RATIO,
  STRETCHY_TRAIL_SPRING,
  SegmentedControl,
  Tabs,
  buildCapsulePath,
  buildInkDropPath,
  buildStretchyRect,
  computeIndicatorCoverage,
  computeScrollEdgeFade,
  createFluidSimulation,
  getFluidSimulationFrame,
  isFluidSimulationSettled,
  resolveOrientation,
  resolveTablistKeyTarget,
  retargetFluidSimulation,
  snapFluidSimulation,
  stepFluidSimulation,
  stepSpring,
  useFluidTabIndicator,
  useScrollEdgeFade,
  useTablistKeyboard,
  type FluidRect,
  type FluidSimulationState,
} from '../../../packages/ui-kit/src/index.js';
import { createElement, renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';

const repoRoot = join(import.meta.dirname, '..', '..', '..');

function advanceByMs(
  initial: FluidSimulationState,
  totalMs: number,
  frameMs = 1000 / 60,
): FluidSimulationState {
  let sim = initial;
  let elapsed = 0;
  while (elapsed < totalMs - 1e-6) {
    const stepMs = Math.min(frameMs, totalMs - elapsed);
    sim = stepFluidSimulation(sim, stepMs / 1000);
    elapsed += stepMs;
  }
  return sim;
}

function parseWaistPoints(pathD: string): readonly number[] {
  // 匹配顶/底凹腰贝塞尔中点：第二组 C 的终点与第三组 C 的终点前后的 y 值
  const cubicMatches = [...pathD.matchAll(/C\s+([^C^L^A^M^Z]+)/gu)];
  const ys: number[] = [];
  for (const match of cubicMatches) {
    const coords =
      match[1]
        ?.trim()
        .split(/[\s,]+/u)
        .map(Number) ?? [];
    if (coords.length === 6 && Number.isFinite(coords[5])) {
      ys.push(coords[5]!);
    }
  }
  return ys;
}

describe('弹簧积分器与方向解析', () => {
  it('resolveOrientation 支持 orientation 与 axis="x"/"y" 别名', () => {
    expect(resolveOrientation()).toBe('horizontal');
    expect(resolveOrientation(undefined, 'x')).toBe('horizontal');
    expect(resolveOrientation(undefined, 'y')).toBe('vertical');
    expect(resolveOrientation('vertical', 'x')).toBe('vertical');
  });

  it('前导弹簧迅捷无过冲抖动，拖尾弹簧在 <=280ms 内干脆收敛', () => {
    let lead = { position: 0, velocity: 0 };
    let trail = { position: 0, velocity: 0 };
    let maxLead = 0;

    for (let i = 0; i < 17; i += 1) {
      lead = stepSpring(lead, 160, STRETCHY_LEAD_SPRING, 1 / 60);
      trail = stepSpring(trail, 160, STRETCHY_TRAIL_SPRING, 1 / 60);
      maxLead = Math.max(maxLead, lead.position);
      if (i === 2) {
        // ~50ms 时前导边领先拖尾边
        expect(lead.position - trail.position).toBeGreaterThan(8);
      }
    }

    // 近临界阻尼，无明显回弹过冲，且 <=283ms（17 帧）即稳定落位
    expect(maxLead).toBeLessThan(162);
    expect(lead).toEqual({ position: 160, velocity: 0 });
    expect(trail).toEqual({ position: 160, velocity: 0 });
  });

  it('超大 dt 与非法 dt 不会导致数值发散或 NaN', () => {
    const start = { position: 0, velocity: 0 };
    const afterBigDt = stepSpring(start, 200, STRETCHY_LEAD_SPRING, 5);
    const afterClampedDt = stepSpring(start, 200, STRETCHY_LEAD_SPRING, SPRING_MAX_DT);
    expect(afterBigDt).toEqual(afterClampedDt);
    expect(Number.isFinite(afterBigDt.position)).toBe(true);
    expect(stepSpring(start, 200, STRETCHY_LEAD_SPRING, 0)).toEqual(start);
    expect(stepSpring(start, 200, STRETCHY_LEAD_SPRING, Number.NaN)).toEqual(start);

    // 非有限 target / state / 刚度均安全回落且绝不产生 NaN 或卡死 rAF
    expect(stepSpring(start, Number.NaN, STRETCHY_LEAD_SPRING, 1 / 60)).toEqual({
      position: 0,
      velocity: 0,
    });
    expect(
      stepSpring(
        { position: Number.NaN, velocity: Number.POSITIVE_INFINITY },
        80,
        STRETCHY_LEAD_SPRING,
        1 / 60,
      ),
    ).toEqual({ position: 80, velocity: 0 });
    expect(stepSpring(start, 80, { stiffness: 0, damping: 10 }, 1 / 60)).toEqual({
      position: 80,
      velocity: 0,
    });

    // 零宽与 NaN 矩形安全回退，绝不产出含 NaN 的 SVG 路径或覆盖率
    expect(buildCapsulePath({ x: 0, y: 0, width: 0, height: 32 })).toBe('');
    expect(buildCapsulePath({ x: 0, y: 0, width: Number.NaN, height: 32 })).toBe('');
    expect(
      buildInkDropPath(
        { x: 0, y: 0, width: Number.NaN, height: 32 },
        { x: 0, y: 0, width: 32, height: 32 },
      ),
    ).toBe('');
    expect(
      buildInkDropPath(
        { x: 0, y: 0, width: 32, height: 32 },
        { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 32 },
      ),
    ).toBe(buildCapsulePath({ x: 0, y: 0, width: 32, height: 32 }));
    const safeStretchy = buildStretchyRect(Number.NaN, 100, Number.NaN, Number.NaN, {
      mode: 'stretchy-pill',
    });
    expect(Number.isFinite(safeStretchy.x)).toBe(true);
    expect(Number.isFinite(safeStretchy.width)).toBe(true);
    expect(Number.isFinite(safeStretchy.rx)).toBe(true);
    expect(
      computeIndicatorCoverage(
        { kind: 'rect', rect: { x: Number.NaN, y: 0, width: 40, height: 30, rx: 8, ry: 8 } },
        { x: 0, y: 0, width: 40, height: 30 },
      ),
    ).toBe(0);
    const nanSim = createFluidSimulation(
      { x: Number.NaN, y: 0, width: 0, height: 0 },
      { mode: 'stretchy-pill' },
    );
    expect(isFluidSimulationSettled(nanSim)).toBe(true);
  });
});

describe('01 | 伸缩标签（stretchy-pill / stretchy-bar，A-06 / C-10 限幅与快收束）', () => {
  it('向右跨 2 槽位（160px）弹性拉伸严格 <=1.4×、无巨幅变形且在 <=280ms 内收束归零', () => {
    const slot1: FluidRect = { x: 0, y: 0, width: 80, height: 34 };
    const slot3: FluidRect = { x: 160, y: 0, width: 80, height: 34 };

    let sim = createFluidSimulation(slot1, { mode: 'stretchy-pill' });
    expect(isFluidSimulationSettled(sim)).toBe(true);

    sim = retargetFluidSimulation(sim, slot3);
    let peakWidth = 0;
    let minHeight = 34;

    for (let ms = 0; ms < 280; ms += 1000 / 60) {
      sim = stepFluidSimulation(sim, 1 / 60);
      const frame = getFluidSimulationFrame(sim);
      expect(frame.kind).toBe('rect');
      if (frame.kind === 'rect') {
        peakWidth = Math.max(peakWidth, frame.rect.width);
        minHeight = Math.min(minHeight, frame.rect.height);
        expect(frame.rect.rx).toBeCloseTo(frame.rect.height / 2, 1);
      }
    }

    // 弹性峰值克制在 >1.05× 且严格 <=1.4× 槽宽，交叉轴压缩 <= 3px
    expect(peakWidth).toBeGreaterThan(80 * 1.05);
    expect(peakWidth).toBeLessThanOrEqual(80 * STRETCHY_MAX_STRETCH_RATIO + 0.01);
    expect(34 - minHeight).toBeGreaterThanOrEqual(0);
    expect(34 - minHeight).toBeLessThanOrEqual(3.01);

    // 280ms 内彻底停稳并停掉 rAF
    expect(isFluidSimulationSettled(sim)).toBe(true);
    const settled = getFluidSimulationFrame(sim);
    expect(settled.kind).toBe('rect');
    if (settled.kind === 'rect') {
      expect(settled.rect.x).toBeCloseTo(160, 2);
      expect(settled.rect.width).toBeCloseTo(80, 2);
      expect(settled.rect.height).toBeCloseTo(34, 2);
      expect(settled.opacity).toBe(1);
    }
  });

  it('向左切换时左边前导、右边拖尾，左右物理完全对称', () => {
    const slot1: FluidRect = { x: 0, y: 0, width: 80, height: 34 };
    const slot3: FluidRect = { x: 160, y: 0, width: 80, height: 34 };

    const rightMid = advanceByMs(
      retargetFluidSimulation(createFluidSimulation(slot1, { mode: 'stretchy-pill' }), slot3),
      48,
    );
    const leftMid = advanceByMs(
      retargetFluidSimulation(createFluidSimulation(slot3, { mode: 'stretchy-pill' }), slot1),
      48,
    );
    const rightFrame = getFluidSimulationFrame(rightMid);
    const leftFrame = getFluidSimulationFrame(leftMid);
    expect(rightFrame.kind === 'rect' && leftFrame.kind === 'rect').toBe(true);
    if (rightFrame.kind === 'rect' && leftFrame.kind === 'rect') {
      expect(leftFrame.rect.width).toBeCloseTo(rightFrame.rect.width, 1);
      expect(leftFrame.rect.width).toBeGreaterThan(84);
      expect(leftFrame.rect.width).toBeLessThanOrEqual(80 * STRETCHY_MAX_STRETCH_RATIO + 0.01);
    }
  });

  it('stretchy-bar 严格贴齐底边、高度 3px 且端帽全圆角', () => {
    const rect = buildStretchyRect(20, 140, 0, 38, {
      mode: 'stretchy-bar',
      targetSpan: 72,
      barHeight: 3,
    });
    expect(rect.x).toBe(20);
    expect(rect.y).toBe(35);
    expect(rect.width).toBe(120);
    expect(rect.height).toBe(3);
    expect(rect.rx).toBe(1.5);
    expect(rect.ry).toBe(1.5);
  });

  it('纵向导航远距跨组跳转（>200px）采用平稳淡移：零巨型拉伸且 <=280ms 落位', () => {
    const topNav: FluidRect = { x: 12, y: 16, width: 200, height: 40 };
    const footerNav: FluidRect = { x: 12, y: 416, width: 200, height: 40 };

    let sim = createFluidSimulation(topNav, {
      mode: 'stretchy-pill',
      orientation: 'vertical',
      radius: DEFAULT_FLUID_RADIUS,
      maxStretchPx: 96,
    });
    sim = retargetFluidSimulation(sim, footerNav);

    expect(STRETCHY_LONG_JUMP_PX).toBe(200);
    let peakHeight = 0;
    let minOpacity = 1;
    for (let ms = 0; ms < 280; ms += 1000 / 60) {
      sim = stepFluidSimulation(sim, 1 / 60);
      const frame = getFluidSimulationFrame(sim);
      if (frame.kind === 'rect') {
        peakHeight = Math.max(peakHeight, frame.rect.height);
        minOpacity = Math.min(minOpacity, frame.opacity ?? 1);
        expect(frame.rect.rx).toBeLessThanOrEqual(DEFAULT_FLUID_RADIUS);
      }
    }

    // 远距跨组保持紧凑高度（不盖住中间菜单）并伴随柔和淡移
    expect(peakHeight).toBeLessThanOrEqual(40 * STRETCHY_MAX_STRETCH_RATIO + 0.01);
    expect(minOpacity).toBeLessThan(0.8);
    expect(isFluidSimulationSettled(sim)).toBe(true);
    const settled = getFluidSimulationFrame(sim);
    expect(settled.opacity).toBe(1);
  });

  it('侧栏 730px 超远距跨组跳转（Overview→Settings）零过冲并在 <=180ms 内干脆收束（A-06）', () => {
    const overviewNav: FluidRect = { x: 12, y: 16, width: 200, height: 40 };
    const settingsNav: FluidRect = { x: 12, y: 746, width: 200, height: 40 };

    let sim = createFluidSimulation(overviewNav, {
      mode: 'stretchy-pill',
      orientation: 'vertical',
      radius: DEFAULT_FLUID_RADIUS,
      maxStretchPx: 18,
    });
    sim = retargetFluidSimulation(sim, settingsNav);

    let peakHeight = 0;
    let maxY = 0;
    let minOpacity = 1;
    let settledAtMs: number | null = null;
    for (let frameIdx = 1; frameIdx <= 18; frameIdx += 1) {
      sim = stepFluidSimulation(sim, 1 / 60);
      const frame = getFluidSimulationFrame(sim);
      if (frame.kind === 'rect') {
        peakHeight = Math.max(peakHeight, frame.rect.height);
        maxY = Math.max(maxY, frame.rect.y);
        minOpacity = Math.min(minOpacity, frame.opacity ?? 1);
      }
      if (settledAtMs === null && isFluidSimulationSettled(sim)) {
        settledAtMs = frameIdx * (1000 / 60);
      }
    }

    expect(peakHeight).toBeLessThanOrEqual(40.5);
    expect(maxY).toBeLessThanOrEqual(746.1);
    expect(minOpacity).toBeLessThan(0.8);
    expect(settledAtMs).not.toBeNull();
    expect(settledAtMs!).toBeLessThanOrEqual(180);
  });

  it('纵向短距相邻切换遵守 <=1.4× 与显式 maxStretchPx 双重上限', () => {
    const item1: FluidRect = { x: 12, y: 16, width: 200, height: 40 };
    const item3: FluidRect = { x: 12, y: 112, width: 200, height: 40 };

    let sim = createFluidSimulation(item1, {
      mode: 'stretchy-pill',
      orientation: 'vertical',
      radius: DEFAULT_FLUID_RADIUS,
      maxStretchPx: 14,
    });
    sim = retargetFluidSimulation(sim, item3);

    let peakHeight = 0;
    for (let ms = 0; ms < 280; ms += 1000 / 60) {
      sim = stepFluidSimulation(sim, 1 / 60);
      const frame = getFluidSimulationFrame(sim);
      if (frame.kind === 'rect') {
        peakHeight = Math.max(peakHeight, frame.rect.height);
      }
    }

    expect(peakHeight).toBeLessThanOrEqual(40 + 14 + 0.01);
    expect(isFluidSimulationSettled(sim)).toBe(true);
  });

  it('横向多行换行跳转时不产生横跨整行的剧烈水平拉丝', () => {
    const row1Last: FluidRect = { x: 320, y: 0, width: 84, height: 32 };
    const row2First: FluidRect = { x: 0, y: 42, width: 84, height: 32 };

    let sim = createFluidSimulation(row1Last, { mode: 'stretchy-pill' });
    sim = retargetFluidSimulation(sim, row2First);

    let peakWidth = 0;
    for (let i = 0; i < 25; i += 1) {
      sim = stepFluidSimulation(sim, 1 / 60);
      const frame = getFluidSimulationFrame(sim);
      if (frame.kind === 'rect') {
        peakWidth = Math.max(peakWidth, frame.rect.width);
      }
    }

    // 跨行时两端同步走前导弹簧，保持紧凑宽度平移
    expect(peakWidth).toBeLessThanOrEqual(84.5);
  });
});

describe('10 | 墨滴相连（ink-drop 与 buildInkDropPath）', () => {
  it('160px 4 槽位跨跳曲线与 24 FPS 视频时序吻合（萌芽 → 花生 → 沙漏 → 融合）', () => {
    const slot1: FluidRect = { x: 0, y: 0, width: 32, height: 32 };
    const slot5: FluidRect = { x: 160, y: 0, width: 32, height: 32 };

    const base = retargetFluidSimulation(createFluidSimulation(slot1, { mode: 'ink-drop' }), slot5);

    const sepAt = (ms: number): number => {
      const s = advanceByMs(base, ms);
      expect(s.kind).toBe('ink-drop');
      return s.kind === 'ink-drop' ? Math.abs(s.leadCx.position - s.trailCx.position) : 0;
    };

    const sep42 = sepAt(42);
    const sep83 = sepAt(83);
    const sep125 = sepAt(125);
    const sep167 = sepAt(167);
    const sep250 = sepAt(250);
    const sep450 = sepAt(450);

    // 对照 spec §1.2 24 FPS 轨迹：42ms 萌芽 → 83ms 花生 → 125ms 沙漏峰值 → 167ms 回厚 → 250ms 融合 → 450ms 归零
    expect(sep42).toBeGreaterThan(20);
    expect(sep42).toBeLessThan(38);
    expect(sep83).toBeGreaterThan(40);
    expect(sep125).toBeGreaterThan(44);
    expect(sep167).toBeLessThan(sep125);
    expect(sep250).toBeLessThan(sep167);
    expect(sep250).toBeLessThan(24);
    expect(sep450).toBeLessThan(3);

    // 弹簧常量严格匹配规范
    expect(INK_LEAD_SPRING).toEqual({ stiffness: 480, damping: 41 });
    expect(INK_TRAIL_SPRING).toEqual({ stiffness: 175, damping: 26 });
  });

  it('任意间距（40px 到 260px）均输出单条闭合无断裂凹腰路径，峰值收腰至 ~16%–22% 半径', () => {
    for (const distance of [40, 80, 140, 200, 260]) {
      const trail: FluidRect = { x: 0, y: 0, width: 32, height: 32 };
      const lead: FluidRect = { x: distance, y: 0, width: 32, height: 32 };
      const d = buildInkDropPath(lead, trail);

      expect(d).not.toContain('NaN');
      expect(d).not.toContain('Infinity');
      // 必须严格是单条闭合矢量轮廓（仅 1 个 M 与 1 个 Z），绝不撕裂成两个孤立圆
      expect(d.match(/\bM\b/gu)).toHaveLength(1);
      expect(d.match(/\bZ\b/gu)).toHaveLength(1);
      expect(d).toContain('C ');
      expect(d).toContain('A ');

      const waistYs = parseWaistPoints(d);
      // 4 条贝塞尔分别到达：顶部腰中点、右滴顶、底部腰中点、左滴底
      expect(waistYs).toHaveLength(4);
      const topWaistY = waistYs[0]!;
      const botWaistY = waistYs[2]!;
      const halfWaist = (botWaistY - topWaistY) / 2;
      const radius = 16;

      if (distance >= 80) {
        // 多槽位跨跳峰值凹腰收紧至 ~16%–22% 半径
        expect(halfWaist / radius).toBeGreaterThanOrEqual(0.15);
        expect(halfWaist / radius).toBeLessThanOrEqual(0.22);
      } else {
        // 短距离（40px）呈现饱满花生收腰
        expect(halfWaist).toBeLessThan(radius * 0.6);
        expect(halfWaist).toBeGreaterThan(radius * 0.15);
      }
    }
  });

  it('宽文字胶囊（如 84×32 分段项）在切换中同样呈现清晰对称凹腰', () => {
    const trail: FluidRect = { x: 0, y: 0, width: 84, height: 32 };
    const lead: FluidRect = { x: 42, y: 0, width: 84, height: 32 };
    const d = buildInkDropPath(lead, trail);

    expect(d.match(/\bM\b/gu)).toHaveLength(1);
    expect(d.match(/\bZ\b/gu)).toHaveLength(1);
    expect(d).toContain('C ');

    const waistYs = parseWaistPoints(d);
    expect(waistYs).toHaveLength(4);
    const halfWaist = (waistYs[2]! - waistYs[0]!) / 2;
    expect(halfWaist).toBeLessThan(16 * 0.55);
    expect(halfWaist).toBeGreaterThan(16 * 0.15);
  });

  it('支持静息融合回退单胶囊与跨行换行保护（|Δcy| > 4 不绘斜向液桥）', () => {
    const r1: FluidRect = { x: 10, y: 4, width: 64, height: 30 };
    const restPath = buildInkDropPath(r1, { ...r1, x: 10.2 });
    expect(restPath).toBe(buildCapsulePath(r1));
    expect(restPath).not.toContain('C ');

    const nextRow: FluidRect = { x: 120, y: 44, width: 64, height: 30 };
    const wrapPath = buildInkDropPath(nextRow, r1);
    expect(wrapPath).toBe(buildCapsulePath(nextRow));
    expect(wrapPath).not.toContain('C ');
  });

  it('Soft-Arc 8px 圆角矩形墨滴路径合法闭合且 computeIndicatorCoverage 精确判定 >=55% 覆盖（A-02 / C-10）', () => {
    const slot1: FluidRect = { x: 0, y: 0, width: 84, height: 30 };
    const slot3: FluidRect = { x: 176, y: 0, width: 84, height: 30 };

    const d = buildInkDropPath({ x: 88, y: 0, width: 84, height: 30 }, slot1, {
      radius: DEFAULT_FLUID_RADIUS,
    });
    expect(d).not.toContain('NaN');
    expect(d.match(/\bM\b/gu)).toHaveLength(1);
    expect(d.match(/\bZ\b/gu)).toHaveLength(1);
    expect(d).toContain('C ');

    let sim = createFluidSimulation(slot1, { mode: 'ink-drop', radius: DEFAULT_FLUID_RADIUS });
    sim = retargetFluidSimulation(sim, slot3);

    // 刚起跳（0ms / 16ms）时墨滴未覆盖目标（0% < 55%），不提前翻转文字色
    const atStart = computeIndicatorCoverage(getFluidSimulationFrame(sim), slot3);
    expect(atStart).toBe(0);
    expect(atStart).toBeLessThan(INK_DROP_COVER_THRESHOLD);

    const at16ms = advanceByMs(sim, 16);
    expect(computeIndicatorCoverage(getFluidSimulationFrame(at16ms), slot3)).toBeLessThan(
      INK_DROP_COVER_THRESHOLD,
    );

    // 到达目标后覆盖率 >= 55% 并收敛到 100%
    const settled = advanceByMs(sim, 600);
    expect(
      computeIndicatorCoverage(getFluidSimulationFrame(settled), slot3),
    ).toBeGreaterThanOrEqual(INK_DROP_COVER_THRESHOLD);
    expect(computeIndicatorCoverage(getFluidSimulationFrame(settled), slot3)).toBeCloseTo(1, 2);
  });
});

describe('中途连点可打断性与零空闲收敛', () => {
  it('stretchy-pill 快速连点 Tab 1 → Tab 3 → Tab 2 保留实时位置与速度并在 <=280ms 收束（A-06 / A-07）', () => {
    const tab1: FluidRect = { x: 0, y: 0, width: 80, height: 34 };
    const tab2: FluidRect = { x: 88, y: 0, width: 80, height: 34 };
    const tab3: FluidRect = { x: 176, y: 0, width: 80, height: 34 };

    let sim = createFluidSimulation(tab1, { mode: 'stretchy-pill' });
    sim = retargetFluidSimulation(sim, tab3);
    sim = advanceByMs(sim, 40);

    expect(sim.kind).toBe('stretchy');
    const beforeInterruptStart = sim.kind === 'stretchy' ? sim.start : null;
    const beforeInterruptEnd = sim.kind === 'stretchy' ? sim.end : null;
    expect(beforeInterruptEnd!.velocity).toBeGreaterThan(200);

    // 中途急转至 Tab 2：位置与速度必须连续交接，零瞬移、零清零
    sim = retargetFluidSimulation(sim, tab2);
    expect(sim.kind).toBe('stretchy');
    if (sim.kind === 'stretchy') {
      expect(sim.start).toEqual(beforeInterruptStart);
      expect(sim.end).toEqual(beforeInterruptEnd);
    }

    sim = advanceByMs(sim, 280);
    expect(isFluidSimulationSettled(sim)).toBe(true);
    const finalFrame = getFluidSimulationFrame(sim);
    expect(finalFrame.kind).toBe('rect');
    if (finalFrame.kind === 'rect') {
      expect(finalFrame.rect.x).toBeCloseTo(88, 2);
      expect(finalFrame.rect.width).toBeCloseTo(80, 2);
    }
  });

  it('ink-drop 快速连点 Tab 1 → Tab 3 → Tab 2 保留实时双滴速度并顺滑融合成单滴', () => {
    const tab1: FluidRect = { x: 0, y: 0, width: 36, height: 36 };
    const tab2: FluidRect = { x: 44, y: 0, width: 36, height: 36 };
    const tab3: FluidRect = { x: 132, y: 0, width: 36, height: 36 };

    let sim = createFluidSimulation(tab1, { mode: 'ink-drop' });
    sim = retargetFluidSimulation(sim, tab3);
    sim = advanceByMs(sim, 70);

    expect(sim.kind).toBe('ink-drop');
    const liveLead = sim.kind === 'ink-drop' ? sim.leadCx : null;
    const liveTrail = sim.kind === 'ink-drop' ? sim.trailCx : null;
    expect(liveLead!.velocity).toBeGreaterThan(200);
    expect(liveTrail!.velocity).toBeGreaterThan(80);

    sim = retargetFluidSimulation(sim, tab2);
    expect(sim.kind).toBe('ink-drop');
    if (sim.kind === 'ink-drop') {
      expect(sim.leadCx).toEqual(liveLead);
      expect(sim.trailCx).toEqual(liveTrail);
    }

    sim = advanceByMs(sim, 1000);
    expect(isFluidSimulationSettled(sim)).toBe(true);
    const settled = getFluidSimulationFrame(sim);
    expect(settled.kind).toBe('path');
    if (settled.kind === 'path') {
      expect(settled.d).toBe(buildCapsulePath(tab2));
    }
  });

  it('snapFluidSimulation 立即归零速度并落位目标（用于 reduced-motion 与 resize）', () => {
    const tab1: FluidRect = { x: 0, y: 0, width: 70, height: 32 };
    const tab3: FluidRect = { x: 180, y: 0, width: 90, height: 32 };
    let sim = createFluidSimulation(tab1, { mode: 'ink-drop' });
    sim = retargetFluidSimulation(sim, tab3);
    sim = advanceByMs(sim, 60);
    expect(isFluidSimulationSettled(sim)).toBe(false);

    const snapped = snapFluidSimulation(sim, tab3);
    expect(isFluidSimulationSettled(snapped)).toBe(true);
  });
});

describe('SSR 安全、零括号与共享组件兼容', () => {
  it('useFluidTabIndicator 与 FluidTabIndicator 在 SSR 下零 SVG、零 style、零括号', () => {
    function HookHarness() {
      const fluid = useFluidTabIndicator<HTMLDivElement>({
        mode: 'stretchy-pill',
        activeKey: 'one',
      });
      return createElement(
        'div',
        { ...fluid.railProps, role: 'tablist' },
        fluid.indicator,
        createElement('button', { type: 'button', role: 'tab', 'aria-selected': true }, '第一项'),
        createElement('button', { type: 'button', role: 'tab', 'aria-selected': false }, '第二项'),
      );
    }

    const hookHtml = renderToStaticMarkup(createElement(HookHarness));
    expect(hookHtml).toContain('data-fluid-mode="stretchy-pill"');
    expect(hookHtml).not.toContain('data-fluid-ready');
    expect(hookHtml).not.toContain('data-fluid-indicator');
    expect(hookHtml).not.toContain('<svg');
    expect(hookHtml).not.toContain('style=');
    expect(hookHtml).not.toMatch(/[()（）]/u);

    const standaloneHtml = renderToStaticMarkup(
      createElement(FluidTabIndicator, {
        containerRef: { current: null },
        mode: 'ink-drop',
        activeKey: 'a',
      }),
    );
    expect(standaloneHtml).toBe('');
  });

  it('SegmentedControl 默认 ink-drop，SSR 零 SVG / 零 style / 零括号且保留全部可访问性属性', () => {
    const html = renderToStaticMarkup(
      createElement(SegmentedControl<'desktop' | 'tablet' | 'mobile'>, {
        label: '视口切换',
        value: 'tablet',
        options: [
          { value: 'desktop', label: '桌面' },
          { value: 'tablet', label: '平板' },
          { value: 'mobile', label: '手机' },
        ],
        onChange: () => undefined,
      }),
    );

    expect(html).toContain('data-psb="segmented-control"');
    expect(html).toContain('data-fluid-mode="ink-drop"');
    expect(html).not.toContain('data-fluid-ready');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('style=');
    expect(html).not.toMatch(/[()（）]/u);
    expect(html).toMatch(/aria-pressed="true"[^>]*>平板</u);
  });

  it('Tabs 默认 underline=stretchy-bar、segmented=ink-drop，SSR 零 SVG / 零括号', () => {
    const underlineHtml = renderToStaticMarkup(
      createElement(Tabs, {
        label: '属性分区',
        defaultValue: 'content',
        items: [
          { value: 'content', label: '内容与参数' },
          { value: 'header', label: '页头与外观' },
        ],
      }),
    );
    expect(underlineHtml).toContain('data-variant="underline"');
    expect(underlineHtml).toContain('data-fluid-mode="stretchy-bar"');
    expect(underlineHtml).not.toContain('data-fluid-ready');
    expect(underlineHtml).not.toContain('<svg');
    expect(underlineHtml).not.toMatch(/[()（）]/u);

    const segmentedHtml = renderToStaticMarkup(
      createElement(Tabs, {
        label: '视图模式',
        variant: 'segmented',
        value: 'board',
        items: [
          { value: 'edit', label: '编辑视图' },
          { value: 'board', label: '动线白板' },
        ],
      }),
    );
    expect(segmentedHtml).toContain('data-variant="segmented"');
    expect(segmentedHtml).toContain('data-fluid-mode="ink-drop"');
    expect(segmentedHtml).not.toContain('data-fluid-ready');
    expect(segmentedHtml).not.toContain('<svg');
    expect(segmentedHtml).not.toMatch(/[()（）]/u);
  });
});

describe('深浅双主题令牌、键盘导航、滚动羽化与基础样式护栏（Wave 1 全量契约）', () => {
  it('useTablistKeyboard 与 resolveTablistKeyTarget 正确处理水平/垂直方向键、RTL 与 Home/End（A-15）', () => {
    expect(resolveTablistKeyTarget(0, 3, 'ArrowRight', 'horizontal')).toBe(1);
    expect(resolveTablistKeyTarget(2, 3, 'ArrowRight', 'horizontal')).toBe(0);
    expect(resolveTablistKeyTarget(0, 3, 'ArrowLeft', 'horizontal')).toBe(2);
    expect(resolveTablistKeyTarget(1, 3, 'ArrowDown', 'horizontal')).toBeNull();
    expect(resolveTablistKeyTarget(1, 3, 'Home', 'horizontal')).toBe(0);
    expect(resolveTablistKeyTarget(1, 3, 'End', 'horizontal')).toBe(2);

    // RTL 水平方向键语义镜像，Home/End 与垂直方向不变
    expect(resolveTablistKeyTarget(0, 3, 'ArrowLeft', 'horizontal', 'rtl')).toBe(1);
    expect(resolveTablistKeyTarget(0, 3, 'ArrowRight', 'horizontal', 'rtl')).toBe(2);
    expect(resolveTablistKeyTarget(1, 3, 'Home', 'horizontal', 'rtl')).toBe(0);
    expect(resolveTablistKeyTarget(1, 3, 'End', 'horizontal', 'rtl')).toBe(2);

    expect(resolveTablistKeyTarget(0, 4, 'ArrowDown', 'vertical')).toBe(1);
    expect(resolveTablistKeyTarget(0, 4, 'ArrowUp', 'vertical')).toBe(3);
    expect(resolveTablistKeyTarget(1, 4, 'ArrowLeft', 'vertical')).toBeNull();
    expect(resolveTablistKeyTarget(0, 1, 'ArrowRight', 'horizontal')).toBeNull();

    function KeyboardHarness() {
      useTablistKeyboard({ current: null }, { orientation: 'horizontal' });
      return createElement('div', { role: 'tablist' }, 'tabs');
    }
    expect(renderToStaticMarkup(createElement(KeyboardHarness))).toBe(
      '<div role="tablist">tabs</div>',
    );
  });

  it('computeScrollEdgeFade 与 useScrollEdgeFade 精确判定首尾羽化、零尺寸隐藏容器与边界且 SSR 安全（C-11）', () => {
    expect(computeScrollEdgeFade({ scrollPos: 0, scrollSize: 300, clientSize: 300 })).toEqual({
      hasStart: false,
      hasEnd: false,
    });
    expect(computeScrollEdgeFade({ scrollPos: 0, scrollSize: 500, clientSize: 300 })).toEqual({
      hasStart: false,
      hasEnd: true,
    });
    expect(computeScrollEdgeFade({ scrollPos: 80, scrollSize: 500, clientSize: 300 })).toEqual({
      hasStart: true,
      hasEnd: true,
    });
    // 亚像素取整：scrollLeft + clientWidth >= scrollWidth - 1 时不残留尾端羽化
    expect(computeScrollEdgeFade({ scrollPos: 199, scrollSize: 500, clientSize: 300 })).toEqual({
      hasStart: true,
      hasEnd: false,
    });
    expect(computeScrollEdgeFade({ scrollPos: 199.4, scrollSize: 500, clientSize: 300 })).toEqual({
      hasStart: true,
      hasEnd: false,
    });
    // 隐藏或零尺寸容器不误挂羽化
    expect(computeScrollEdgeFade({ scrollPos: 0, scrollSize: 500, clientSize: 0 })).toEqual({
      hasStart: false,
      hasEnd: false,
    });
    expect(computeScrollEdgeFade({ scrollPos: 0, scrollSize: 0, clientSize: 0 })).toEqual({
      hasStart: false,
      hasEnd: false,
    });
    // 负滚动弹性回弹与 NaN 防护
    expect(computeScrollEdgeFade({ scrollPos: -12, scrollSize: 500, clientSize: 300 })).toEqual({
      hasStart: false,
      hasEnd: true,
    });
    expect(
      computeScrollEdgeFade({ scrollPos: Number.NaN, scrollSize: 500, clientSize: 300 }),
    ).toEqual({
      hasStart: false,
      hasEnd: false,
    });
    expect(
      computeScrollEdgeFade({ scrollPos: 80, scrollSize: 500, clientSize: 300 }, Number.NaN),
    ).toEqual({
      hasStart: true,
      hasEnd: true,
    });

    function ScrollFadeHarness() {
      const fade = useScrollEdgeFade({ axis: 'x' });
      return createElement('div', { className: fade.className }, 'strip');
    }
    expect(renderToStaticMarkup(createElement(ScrollFadeHarness))).toBe(
      '<div class="psb-scroll-fade-x">strip</div>',
    );
  });

  it('workbench-theme.css 在暗色与浅色主题声明克制低眩光墨滴、分语种字体、真实衬线与高特异性无障碍护栏', async () => {
    const themeCss = await readFile(
      join(repoRoot, 'packages', 'ui-kit', 'src', 'workbench-theme.css'),
      'utf8',
    );
    for (const token of [
      '--psb-fluid-ink-rail-bg',
      '--psb-fluid-ink-rail-border',
      '--psb-fluid-ink-bg',
      '--psb-fluid-ink-border',
      '--psb-fluid-ink-fg',
      '--psb-fluid-stretch-bg',
      '--psb-fluid-stretch-border',
      '--psb-fluid-stretch-fg',
      '--psb-fluid-stretch-bar',
      '--psb-input-border',
      '--psb-focus-ring',
    ]) {
      const occurrences = themeCss.match(new RegExp(`${token}:`, 'gu')) ?? [];
      expect(
        occurrences.length,
        `expected dark + light definitions for ${token}`,
      ).toBeGreaterThanOrEqual(2);
    }
    // C-10：沉静暗房墨滴令牌（告别刺眼纯白 #e8ecf4 / 纯黑 #161a23）与 Soft-Arc 10px 轨道圆角
    expect(themeCss).toContain('--psb-fluid-ink-bg: #2c3547;');
    expect(themeCss).toContain('--psb-fluid-ink-fg: #f3f6fc;');
    expect(themeCss).toContain('--psb-fluid-ink-bg: #dfe8f7;');
    expect(themeCss).toContain('--psb-fluid-ink-fg: #111d36;');
    expect(themeCss).toContain('--psb-radius-track: 10px;');

    // A-01：减弱动态下停止骨架屏 1ms 无限爆闪，同时保留受保护的编辑器加载转圈
    expect(themeCss).toContain('animation-iteration-count: 1 !important;');
    expect(themeCss).toContain(':not(.psb-editor-loading-spinner)');
    expect(themeCss).toContain('.psb-skeleton-tile');

    // B-01 / B-02：分语种日文/繁体/英文栈与真实编辑衬线
    expect(themeCss).toContain(':lang(ja)');
    expect(themeCss).toContain(':lang(zh-TW)');
    expect(themeCss).toContain(':lang(en)');
    expect(themeCss).toContain("'Songti SC'");
    expect(themeCss).not.toContain('--psb-font-serif: var(--psb-font-sans);');

    // D-06 / D-09：浅色输入框描边 >=3.4:1，高对比度下显式加浓描边而不是回退到低透明 --psb-line-strong
    expect(themeCss).toContain('--psb-input-border: rgb(15 23 42 / 54%);');
    expect(themeCss).toContain(":root[data-theme='dark']");
    expect(themeCss).toContain(":root[data-theme='light']");
    const contrastBlock = themeCss.slice(themeCss.indexOf('@media (prefers-contrast: more)'));
    expect(contrastBlock).toContain(":root[data-theme='dark']");
    expect(contrastBlock).toContain(":root[data-theme='light']");
    expect(contrastBlock).toContain('--psb-input-border: rgb(255 255 255 / 72%);');
    expect(contrastBlock).toContain('--psb-input-border: rgb(15 23 42 / 78%);');
    expect(contrastBlock).not.toContain('--psb-input-border: var(--psb-line-strong);');
    const reducedTranspBlock = themeCss.slice(
      themeCss.indexOf('@media (prefers-reduced-transparency: reduce)'),
      themeCss.indexOf('@media (prefers-contrast: more)'),
    );
    expect(reducedTranspBlock).toContain(":root[data-theme='dark']");
    expect(reducedTranspBlock).toContain(":root[data-theme='light']");
    // 保留 968c8425 主题切换无闪烁抑制与 #46 图标阶梯令牌
    expect(themeCss).toContain(":root[data-theme-switching='true']");
    expect(themeCss).toContain('--psb-icon-2xl: 36px;');
  });

  it('fluid-motion.css / tokens-bridge.css / layout.css / overlay.css / base-controls.css 满足全部基础契约', async () => {
    const [motionCss, bridgeCss, layoutCss, overlayCss, baseControlsCss] = await Promise.all([
      readFile(join(repoRoot, 'packages', 'ui-kit', 'src', 'styles', 'fluid-motion.css'), 'utf8'),
      readFile(join(repoRoot, 'packages', 'ui-kit', 'src', 'styles', 'tokens-bridge.css'), 'utf8'),
      readFile(join(repoRoot, 'packages', 'ui-kit', 'src', 'styles', 'layout.css'), 'utf8'),
      readFile(join(repoRoot, 'packages', 'ui-kit', 'src', 'styles', 'overlay.css'), 'utf8'),
      readFile(join(repoRoot, 'packages', 'ui-kit', 'src', 'styles', 'base-controls.css'), 'utf8'),
    ]);

    // A-02 / A-07 / D-07：墨滴覆盖门控 + z-index 隔离 + outline 焦点环
    expect(motionCss).toContain('z-index: 0;');
    expect(motionCss).toContain('z-index: 1;');
    expect(motionCss).toContain("[data-fluid-mode='ink-drop'][data-fluid-ready='true']");
    expect(motionCss).toContain("[data-fluid-active='true'][data-fluid-covered='true']");
    expect(motionCss).toContain("[data-fluid-mode='stretchy-pill'][data-fluid-ready='true']");
    expect(motionCss).toContain("[data-fluid-mode='stretchy-bar'][data-fluid-ready='true']");
    expect(motionCss).toContain(".psb-nav-rail[data-fluid-ready='true']");
    expect(motionCss).toContain(':focus-visible');
    expect(motionCss).toContain('outline: 2px solid var(--psb-focus-ring');

    // D-16 / D-07 / D-11 / C-11
    expect(bridgeCss).toContain('[hidden] {');
    expect(bridgeCss).toContain('display: none !important;');
    expect(bridgeCss).toContain('.psb-sr-only');
    expect(bridgeCss).toContain('width: 1px !important;');
    expect(bridgeCss).toContain('outline: 2px solid var(--psb-focus-ring');
    expect(bridgeCss).toContain('.psb-scroll-fade-x');
    expect(bridgeCss).toContain('.psb-scroll-fade-y');

    // b1d58dbc 侧栏平滑折叠过渡保留 + D-02 窄屏抽屉 + D-17 偶数像素图标
    expect(layoutCss).toContain('transition: grid-template-columns');
    expect(layoutCss).toContain('@media (max-width: 899.98px)');
    expect(layoutCss).toContain('display: inline-flex;');
    expect(layoutCss).not.toMatch(/\[data-psb='sidebar-toggle'\][^{]*\{[^}]*display:\s*none/u);
    expect(layoutCss).toMatch(/\.psb-nav-icon\s*\{[^}]*width:\s*16px;\s*height:\s*16px;/u);

    // A-11：顶栏下沿起算幕布 + <1366px 抽屉层级高于 30 保存/批量栏 + b1d58dbc 侧滑过渡保留
    expect(overlayCss).toContain(
      ".psb-app-shell[data-overlay-drawer='true'][data-topbar='true'] .psb-drawer-backdrop",
    );
    expect(overlayCss).toContain('z-index: 45;');
    expect(overlayCss).toContain('@starting-style');

    // C-10 / D-09 / D-10 / D-17
    expect(baseControlsCss).toContain('a.btn,');
    expect(baseControlsCss).toContain('text-decoration: none;');
    expect(baseControlsCss).toContain('border: 1px solid var(--psb-input-border');
    expect(baseControlsCss).toContain('border-radius: var(--psb-radius-track, 10px);');
    expect(baseControlsCss).toMatch(
      /\.psb-select-option-icon\s*\{[^}]*width:\s*16px;\s*height:\s*16px;/u,
    );
  });
});
