/**
 * 窗口位置与尺寸记忆校验（R2-A）：多显示器断开、越界钳位、最小尺寸与最大化标记。
 */
import { describe, expect, it } from 'vitest';

import { LAUNCHER_WINDOW_SIZE } from '../../../apps/desktop/src/launcher-window.js';
import {
  clampInitialWindowSize,
  MAIN_WINDOW_SIZE,
  resolveInitialWindowMinSize,
  validateWindowBounds,
  type DisplayWorkArea,
} from '../../../apps/desktop/src/window.js';

const PRIMARY: DisplayWorkArea = { x: 0, y: 0, width: 1920, height: 1080 };
const SECONDARY: DisplayWorkArea = { x: 1920, y: 0, width: 1440, height: 900 };

describe('validateWindowBounds', () => {
  it('落在主屏工作区内的合法尺寸 → 原样保留并维持 maximized 标记', () => {
    expect(
      validateWindowBounds({ x: 120, y: 80, width: 1280, height: 820, maximized: true }, [PRIMARY]),
    ).toEqual({ x: 120, y: 80, width: 1280, height: 820, maximized: true });
  });

  it('落在副屏上且副屏仍在线 → 正常保留副屏坐标', () => {
    expect(
      validateWindowBounds({ x: 2000, y: 60, width: 1200, height: 800, maximized: false }, [
        PRIMARY,
        SECONDARY,
      ]),
    ).toEqual({ x: 2000, y: 60, width: 1200, height: 800, maximized: false });
  });

  it('副屏断开导致窗口完全跑出屏幕 → 返回 null 回退默认居中', () => {
    expect(
      validateWindowBounds({ x: 2200, y: 60, width: 1200, height: 800, maximized: false }, [
        PRIMARY,
      ]),
    ).toBeNull();
  });

  it('尺寸小于最小宽高 / 非有限数值 / 空显示器列表 → 返回 null', () => {
    expect(MAIN_WINDOW_SIZE.minWidth).toBe(1080);
    expect(
      validateWindowBounds({ x: 0, y: 0, width: 1000, height: 700, maximized: false }, [PRIMARY]),
    ).toBeNull();
    expect(
      validateWindowBounds(
        { x: 0, y: 0, width: MAIN_WINDOW_SIZE.minWidth - 1, height: 700, maximized: false },
        [PRIMARY],
      ),
    ).toBeNull();
    expect(
      validateWindowBounds(
        { x: 0, y: 0, width: 1200, height: MAIN_WINDOW_SIZE.minHeight - 1, maximized: false },
        [PRIMARY],
      ),
    ).toBeNull();
    expect(
      validateWindowBounds({ x: Number.NaN, y: 0, width: 1200, height: 700, maximized: false }, [
        PRIMARY,
      ]),
    ).toBeNull();
    expect(
      validateWindowBounds({ x: 0, y: 0, width: 1200, height: 700, maximized: false }, []),
    ).toBeNull();
    expect(validateWindowBounds(null, [PRIMARY])).toBeNull();
  });

  it('超大窗口与边缘坐标 → 钳位到显示器工作区内并保证最小可见面积', () => {
    expect(
      validateWindowBounds({ x: -400, y: -300, width: 2560, height: 1440, maximized: false }, [
        PRIMARY,
      ]),
    ).toEqual({ x: 0, y: 0, width: 1920, height: 1080, maximized: false });
  });

  it('跨双屏窗口优先归属重叠面积更大的显示器，并将右下角钳回屏幕内', () => {
    // 窗口 1200x800 位于 x=1700..2900：主屏重叠 220x800=176000，副屏重叠 980x800=784000
    expect(
      validateWindowBounds({ x: 1700, y: 40, width: 1200, height: 800, maximized: false }, [
        PRIMARY,
        SECONDARY,
      ]),
    ).toEqual({ x: 1920, y: 40, width: 1200, height: 800, maximized: false });
    // 单屏右侧/底部溢出 → 钳位至 x=1920-1200=720, y=1080-800=280，确保标题栏按钮完整可见
    expect(
      validateWindowBounds({ x: 1500, y: 900, width: 1200, height: 800, maximized: false }, [
        PRIMARY,
      ]),
    ).toEqual({ x: 720, y: 280, width: 1200, height: 800, maximized: false });
  });

  it('高 DPI 缩小逻辑工作区（小于最小宽高）时钳回显示器内，不溢出屏幕边缘，且合法保存的 960×500 尺寸可直接恢复', () => {
    const hidpi200: DisplayWorkArea = { x: 0, y: 0, width: 960, height: 500 };
    expect(
      validateWindowBounds({ x: 100, y: 40, width: 1280, height: 820, maximized: false }, [
        hidpi200,
      ]),
    ).toEqual({ x: 0, y: 0, width: 960, height: 500, maximized: false });
    // 已钳位保存的 960×500 在 960×500 工作区上应被视为合法，不再在 display-metrics-changed 时误判回退
    expect(
      validateWindowBounds({ x: 0, y: 0, width: 960, height: 500, maximized: false }, [hidpi200]),
    ).toEqual({ x: 0, y: 0, width: 960, height: 500, maximized: false });
    // 但若连该工作区等效最小尺寸都不足，仍返回 null
    expect(
      validateWindowBounds({ x: 0, y: 0, width: 900, height: 500, maximized: false }, [hidpi200]),
    ).toBeNull();
    expect(
      validateWindowBounds({ x: 0, y: 0, width: 0, height: 500, maximized: false }, [hidpi200]),
    ).toBeNull();
  });

  it('支持传入自定义最小尺寸（启动页 840×580）避免显示变更时被主窗 1080 门槛误判', () => {
    expect(
      validateWindowBounds(
        { x: 120, y: 80, width: 980, height: 680, maximized: false },
        [PRIMARY],
        LAUNCHER_WINDOW_SIZE,
      ),
    ).toEqual({ x: 120, y: 80, width: 980, height: 680, maximized: false });
    expect(
      validateWindowBounds(
        { x: 120, y: 80, width: 800, height: 680, maximized: false },
        [PRIMARY],
        LAUNCHER_WINDOW_SIZE,
      ),
    ).toBeNull();
  });
});

describe('clampInitialWindowSize', () => {
  it('常规桌面工作区保持原尺寸，高 DPI 笔记本工作区按可用宽高安全钳位', () => {
    expect(clampInitialWindowSize(LAUNCHER_WINDOW_SIZE, PRIMARY)).toEqual(LAUNCHER_WINDOW_SIZE);
    // 1080p @ 150% 缩放常见工作区（扣任务栏约 1280×672）：启动页高度钳至 672 避免底部被任务栏遮挡
    expect(
      clampInitialWindowSize(LAUNCHER_WINDOW_SIZE, { x: 0, y: 0, width: 1280, height: 672 }),
    ).toEqual({ width: 980, height: 672, minWidth: 840, minHeight: 580 });
    // 1080p @ 200% 缩放（960×500）：宽高与最小宽高同步钳位
    expect(
      clampInitialWindowSize(MAIN_WINDOW_SIZE, { x: 0, y: 0, width: 960, height: 500 }),
    ).toEqual({ width: 960, height: 500, minWidth: 960, minHeight: 500 });
    expect(clampInitialWindowSize(LAUNCHER_WINDOW_SIZE, null)).toEqual(LAUNCHER_WINDOW_SIZE);
  });

  it('resolveInitialWindowMinSize 按窗口落点显示器计算最小尺寸，支持混合 DPI 双屏两个方向', () => {
    const hidpiPrimary: DisplayWorkArea = { x: 0, y: 0, width: 960, height: 500 };
    const largeSecondary: DisplayWorkArea = { x: 960, y: 0, width: 1920, height: 1080 };
    // 主屏高 DPI（960×500）+ 副屏 1080p：落在副屏的 1280×820 窗口保持标准 1080×600 最小尺寸
    expect(
      resolveInitialWindowMinSize(
        { x: 1000, y: 80, width: 1280, height: 820, maximized: false },
        [hidpiPrimary, largeSecondary],
        hidpiPrimary,
        MAIN_WINDOW_SIZE,
      ),
    ).toEqual({ minWidth: 1080, minHeight: 600 });

    // 主屏 1080p + 副屏高 DPI（960×500）：落在高 DPI 副屏的 960×500 窗口同步降至 960×500 最小尺寸
    const hidpiSecondary: DisplayWorkArea = { x: 1920, y: 0, width: 960, height: 500 };
    expect(
      resolveInitialWindowMinSize(
        { x: 1920, y: 0, width: 960, height: 500, maximized: false },
        [PRIMARY, hidpiSecondary],
        PRIMARY,
        MAIN_WINDOW_SIZE,
      ),
    ).toEqual({ minWidth: 960, minHeight: 500 });

    // 无已保存边界时回退主屏钳位最小尺寸
    expect(resolveInitialWindowMinSize(null, [hidpiPrimary, largeSecondary], hidpiPrimary)).toEqual(
      { minWidth: 960, minHeight: 500 },
    );
  });
});
