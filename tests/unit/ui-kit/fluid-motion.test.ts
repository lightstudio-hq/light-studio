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
  FluidTabIndicator,
  INK_LEAD_SPRING,
  INK_TRAIL_SPRING,
  SPRING_MAX_DT,
  STRETCHY_LEAD_SPRING,
  STRETCHY_TRAIL_SPRING,
  SegmentedControl,
  Tabs,
  buildCapsulePath,
  buildInkDropPath,
  buildStretchyRect,
  createFluidSimulation,
  getFluidSimulationFrame,
  isFluidSimulationSettled,
  resolveOrientation,
  retargetFluidSimulation,
  snapFluidSimulation,
  stepFluidSimulation,
  stepSpring,
  useFluidTabIndicator,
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

  it('前导弹簧迅捷无过冲抖动，拖尾弹簧平滑滞后收敛', () => {
    let lead = { position: 0, velocity: 0 };
    let trail = { position: 0, velocity: 0 };
    let maxLead = 0;

    for (let i = 0; i < 60; i += 1) {
      lead = stepSpring(lead, 160, STRETCHY_LEAD_SPRING, 1 / 60);
      trail = stepSpring(trail, 160, STRETCHY_TRAIL_SPRING, 1 / 60);
      maxLead = Math.max(maxLead, lead.position);
      if (i === 5) {
        // ~100ms 时前导边明显领先拖尾边
        expect(lead.position - trail.position).toBeGreaterThan(30);
      }
    }

    // 近临界阻尼，无明显回弹过冲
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
  });
});

describe('01 | 伸缩标签（stretchy-pill / stretchy-bar）', () => {
  it('向右跨 2 槽位（160px）产生 ~1.6× 弹性拉长、轻微交叉轴挤压且平滑收敛归零', () => {
    const slot1: FluidRect = { x: 0, y: 0, width: 80, height: 34 };
    const slot3: FluidRect = { x: 160, y: 0, width: 80, height: 34 };

    let sim = createFluidSimulation(slot1, { mode: 'stretchy-pill' });
    expect(isFluidSimulationSettled(sim)).toBe(true);

    sim = retargetFluidSimulation(sim, slot3);
    let peakWidth = 0;
    let minHeight = 34;

    for (let ms = 0; ms < 320; ms += 1000 / 60) {
      sim = stepFluidSimulation(sim, 1 / 60);
      const frame = getFluidSimulationFrame(sim);
      expect(frame.kind).toBe('rect');
      if (frame.kind === 'rect') {
        peakWidth = Math.max(peakWidth, frame.rect.width);
        minHeight = Math.min(minHeight, frame.rect.height);
        expect(frame.rect.rx).toBeCloseTo(frame.rect.height / 2, 1);
      }
    }

    // 弹性峰值达到 ~1.55×–1.95× 槽宽，且交叉轴压缩不超过 1.5px（双侧合计 ≤ 3px）
    expect(peakWidth).toBeGreaterThan(80 * 1.5);
    expect(peakWidth).toBeLessThan(80 * 2.1);
    expect(34 - minHeight).toBeGreaterThan(0.5);
    expect(34 - minHeight).toBeLessThanOrEqual(3.01);

    // 320ms 时已视觉到位（>94% 完成），继续积分至临界阻尼尾段完全落入 epsilon 停掉 rAF
    const nearArrival = getFluidSimulationFrame(sim);
    expect(nearArrival.kind).toBe('rect');
    if (nearArrival.kind === 'rect') {
      expect(Math.abs(nearArrival.rect.x - 160)).toBeLessThan(10);
    }

    sim = advanceByMs(sim, 600);
    expect(isFluidSimulationSettled(sim)).toBe(true);
    const settled = getFluidSimulationFrame(sim);
    expect(settled.kind).toBe('rect');
    if (settled.kind === 'rect') {
      expect(settled.rect.x).toBeCloseTo(160, 2);
      expect(settled.rect.width).toBeCloseTo(80, 2);
      expect(settled.rect.height).toBeCloseTo(34, 2);
    }
  });

  it('向左切换时左边前导、右边拖尾，左右物理完全对称', () => {
    const slot1: FluidRect = { x: 0, y: 0, width: 80, height: 34 };
    const slot3: FluidRect = { x: 160, y: 0, width: 80, height: 34 };

    const rightMid = advanceByMs(
      retargetFluidSimulation(createFluidSimulation(slot1, { mode: 'stretchy-pill' }), slot3),
      90,
    );
    const leftMid = advanceByMs(
      retargetFluidSimulation(createFluidSimulation(slot3, { mode: 'stretchy-pill' }), slot1),
      90,
    );
    const rightFrame = getFluidSimulationFrame(rightMid);
    const leftFrame = getFluidSimulationFrame(leftMid);
    expect(rightFrame.kind === 'rect' && leftFrame.kind === 'rect').toBe(true);
    if (rightFrame.kind === 'rect' && leftFrame.kind === 'rect') {
      expect(leftFrame.rect.width).toBeCloseTo(rightFrame.rect.width, 1);
      expect(leftFrame.rect.width).toBeGreaterThan(120);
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

  it('纵向导航（orientation="vertical"）遵守 maxStretchPx 限幅，跨 360px 组间跳转不拖成长条', () => {
    const topNav: FluidRect = { x: 12, y: 16, width: 200, height: 40 };
    const footerNav: FluidRect = { x: 12, y: 416, width: 200, height: 40 };

    let sim = createFluidSimulation(topNav, {
      mode: 'stretchy-pill',
      orientation: 'vertical',
      radius: 11,
      maxStretchPx: 96,
    });
    sim = retargetFluidSimulation(sim, footerNav);

    let peakHeight = 0;
    for (let i = 0; i < 40; i += 1) {
      sim = stepFluidSimulation(sim, 1 / 60);
      const frame = getFluidSimulationFrame(sim);
      if (frame.kind === 'rect') {
        peakHeight = Math.max(peakHeight, frame.rect.height);
        expect(frame.rect.rx).toBeLessThanOrEqual(11);
      }
    }

    expect(peakHeight).toBeGreaterThan(80);
    expect(peakHeight).toBeLessThanOrEqual(40 + 96 + 0.01);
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
});

describe('中途连点可打断性与零空闲收敛', () => {
  it('stretchy-pill 快速连点 Tab 1 → Tab 3 → Tab 2 保留实时位置与速度并平滑收敛', () => {
    const tab1: FluidRect = { x: 0, y: 0, width: 80, height: 34 };
    const tab2: FluidRect = { x: 88, y: 0, width: 80, height: 34 };
    const tab3: FluidRect = { x: 176, y: 0, width: 80, height: 34 };

    let sim = createFluidSimulation(tab1, { mode: 'stretchy-pill' });
    sim = retargetFluidSimulation(sim, tab3);
    sim = advanceByMs(sim, 75);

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

    sim = advanceByMs(sim, 900);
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

describe('深浅双主题令牌与通用 CSS 契约', () => {
  it('workbench-theme.css 在暗色与浅色主题均声明全部 --psb-fluid-* 高对比令牌', async () => {
    const themeCss = await readFile(
      join(repoRoot, 'packages', 'ui-kit', 'src', 'workbench-theme.css'),
      'utf8',
    );
    for (const token of [
      '--psb-fluid-ink-rail-bg',
      '--psb-fluid-ink-rail-border',
      '--psb-fluid-ink-bg',
      '--psb-fluid-ink-fg',
      '--psb-fluid-stretch-bg',
      '--psb-fluid-stretch-border',
      '--psb-fluid-stretch-fg',
      '--psb-fluid-stretch-bar',
    ]) {
      const occurrences = themeCss.match(new RegExp(`${token}:`, 'gu')) ?? [];
      expect(
        occurrences.length,
        `expected dark + light definitions for ${token}`,
      ).toBeGreaterThanOrEqual(2);
    }
    // 暗色珍珠白墨滴 + 深字；浅色曜石黑墨滴 + 纯白字
    expect(themeCss).toContain('--psb-fluid-ink-bg: #e8ecf4;');
    expect(themeCss).toContain('--psb-fluid-ink-fg: #11151d;');
    expect(themeCss).toContain('--psb-fluid-ink-bg: #161a23;');
    expect(themeCss).toContain('--psb-fluid-ink-fg: #ffffff;');
  });

  it('fluid-motion.css 严格隔离 z-index、按 data-fluid-ready 移交高亮并保留焦点环', async () => {
    const motionCss = await readFile(
      join(repoRoot, 'packages', 'ui-kit', 'src', 'styles', 'fluid-motion.css'),
      'utf8',
    );
    expect(motionCss).toContain('z-index: 0;');
    expect(motionCss).toContain('z-index: 1;');
    expect(motionCss).toContain("[data-fluid-mode='ink-drop'][data-fluid-ready='true']");
    expect(motionCss).toContain("[data-fluid-mode='stretchy-pill'][data-fluid-ready='true']");
    expect(motionCss).toContain("[data-fluid-mode='stretchy-bar'][data-fluid-ready='true']");
    expect(motionCss).toContain(".psb-nav-rail[data-fluid-ready='true']");
    expect(motionCss).toContain(':focus-visible');
  });
});
