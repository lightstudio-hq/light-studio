/**
 * 窗口位置与尺寸记忆校验（R2-A）：多显示器断开、越界钳位、最小尺寸与最大化标记。
 */
import { describe, expect, it } from 'vitest';

import {
  MAIN_WINDOW_SIZE,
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
});
