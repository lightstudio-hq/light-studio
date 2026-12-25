/**
 * 最近项目（D-146 / R2-A）：去重、置顶、上限 20、移除、固定与窗口边界解析。
 */
import { describe, expect, it } from 'vitest';

import {
  addRecent,
  isSameProjectRoot,
  parseRecentFile,
  parseWindowBounds,
  RECENT_LIMIT,
  removeRecent,
  togglePinRecent,
} from '../../../../apps/desktop/src/session.js';
import type { RecentEntry } from '../../../../apps/desktop/src/session.js';

function entry(root: string, index: number, pinned?: boolean): RecentEntry {
  return {
    root,
    openedAt: `2026-10-19T00:00:${String(index).padStart(2, '0')}Z`,
    ...(pinned === true ? { pinned: true } : {}),
  };
}

describe('addRecent（recent.json 裁剪与置顶）', () => {
  it('新项目置顶', () => {
    const next = addRecent([entry('a', 1)], 'b', () => new Date('2026-10-20T00:00:00Z'));
    expect(next.map((e) => e.root)).toEqual(['b', 'a']);
  });

  it('重复打开 = 去重并提到最前（时间刷新且保留 pinned 标记）', () => {
    const next = addRecent(
      [entry('a', 1, true), entry('b', 2)],
      'a',
      () => new Date('2026-10-20T00:00:00Z'),
    );
    expect(next.map((e) => e.root)).toEqual(['a', 'b']);
    expect(next[0]?.openedAt).toBe('2026-10-20T00:00:00.000Z');
    expect(next[0]?.pinned).toBe(true);
  });

  it('上限 20 条，最旧的非置顶项被裁掉', () => {
    expect(RECENT_LIMIT).toBe(20);
    const twenty = Array.from({ length: 20 }, (_, i) => entry(`site-${String(i)}`, i));
    const next = addRecent(twenty, 'site-new', () => new Date('2026-10-20T00:00:00Z'));
    expect(next).toHaveLength(20);
    expect(next[0]?.root).toBe('site-new');
    expect(next.some((e) => e.root === 'site-0')).toBe(false);
    expect(next.some((e) => e.root === 'site-19')).toBe(true);
  });

  it('togglePinRecent 与 removeRecent 保持排序与不可变性', () => {
    const initial = [entry('a', 1), entry('b', 2), entry('c', 3)];
    const pinned = togglePinRecent(initial, 'a');
    expect(pinned.map((e) => e.root)).toEqual(['a', 'c', 'b']);
    expect(pinned[0]?.pinned).toBe(true);

    const addedAfterPin = addRecent(pinned, 'd', () => new Date('2026-10-20T00:00:00Z'));
    expect(addedAfterPin.map((e) => e.root)).toEqual(['a', 'd', 'c', 'b']);

    const unpinned = togglePinRecent(pinned, 'a');
    expect(unpinned.map((e) => e.root)).toEqual(['c', 'b', 'a']);
    expect(unpinned[2]?.pinned).toBeUndefined();

    expect(togglePinRecent(initial, 'missing')).toEqual(initial);
    expect(removeRecent(pinned, 'b').map((e) => e.root)).toEqual(['a', 'c']);
  });
});

describe('parseRecentFile / parseWindowBounds（坏形状安全降级，不抛）', () => {
  it('合法列表（含 pinned）→ 条目', () => {
    const raw = JSON.stringify([entry('a', 1), entry('b', 2, true)]);
    expect(parseRecentFile(raw)).toEqual([entry('a', 1), entry('b', 2, true)]);
  });

  it('坏 JSON / 非数组 / 字段缺失 / 空根 → 空表或过滤', () => {
    expect(parseRecentFile('nope')).toEqual([]);
    expect(parseRecentFile('{"root":"a"}')).toEqual([]);
    expect(parseRecentFile('[{"openedAt":"x"}]')).toEqual([]);
    expect(parseRecentFile('[{"root":"","openedAt":"x"}]')).toEqual([]);
  });

  it('parseWindowBounds 解析合法边界并拒绝坏形状', () => {
    expect(
      parseWindowBounds(
        JSON.stringify({ x: 10.4, y: 20.6, width: 1280, height: 820, maximized: true }),
      ),
    ).toEqual({ x: 10, y: 21, width: 1280, height: 820, maximized: true });
    expect(parseWindowBounds('not-json')).toBeNull();
    expect(parseWindowBounds('[]')).toBeNull();
    expect(parseWindowBounds(JSON.stringify({ x: 0, y: 0, width: 1200, height: 800 }))).toBeNull();
    expect(
      parseWindowBounds(
        JSON.stringify({ x: '0', y: 0, width: 1200, height: 800, maximized: false }),
      ),
    ).toBeNull();
  });

  it('isSameProjectRoot 在 Windows 下忽略盘符与路径大小写和尾斜杠', () => {
    expect(isSameProjectRoot('E:\\Sites\\Demo\\', 'e:\\sites\\demo', 'win32')).toBe(true);
    expect(isSameProjectRoot('E:\\Sites\\Demo', 'E:\\Sites\\Other', 'win32')).toBe(false);
    expect(isSameProjectRoot('/srv/sites/Demo/', '/srv/sites/Demo', 'linux')).toBe(true);
    expect(isSameProjectRoot('/srv/sites/Demo', '/srv/sites/demo', 'linux')).toBe(false);
  });
});
