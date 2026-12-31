/**
 * `@psb/ui-kit` 共享格式化工具单元测试（V2-08）：
 * 覆盖 `formatDateTime` / `formatDate` / `formatBytes` / `formatDimensions` 的常规、本地时区与边界输入。
 */
import { describe, expect, it } from 'vitest';

import {
  formatBytes,
  formatDate,
  formatDateTime,
  formatDimensions,
} from '../../../packages/ui-kit/src/index.js';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

describe('formatDateTime', () => {
  it('将 Date 实例格式化为本地 YYYY-MM-DD HH:mm 与 YYYY-MM-DD HH:mm:ss', () => {
    const localDate = new Date(2026, 3, 5, 9, 7, 42);
    expect(formatDateTime(localDate)).toBe('2026-04-05 09:07');
    expect(formatDateTime(localDate, { seconds: true })).toBe('2026-04-05 09:07:42');
  });

  it('将 UTC ISO 字符串与 epoch 毫秒转换为本地时区格式，绝不裸露 T/Z', () => {
    const iso = '2026-12-16T02:07:52.262Z';
    const expectedDate = new Date(iso);
    const expectedDatePart = `${expectedDate.getFullYear()}-${pad2(expectedDate.getMonth() + 1)}-${pad2(expectedDate.getDate())}`;
    const expectedHm = `${pad2(expectedDate.getHours())}:${pad2(expectedDate.getMinutes())}`;
    const expectedHms = `${expectedHm}:${pad2(expectedDate.getSeconds())}`;

    const formatted = formatDateTime(iso);
    expect(formatted).toBe(`${expectedDatePart} ${expectedHm}`);
    expect(formatted).not.toContain('T');
    expect(formatted).not.toContain('Z');

    expect(formatDateTime(iso, { seconds: true })).toBe(`${expectedDatePart} ${expectedHms}`);
    expect(formatDateTime(expectedDate.getTime())).toBe(`${expectedDatePart} ${expectedHm}`);
  });

  it('支持 EXIF 冒号日期、无时区本地日期时间、纯日历日期与 RFC-2822 且统一横杠补零', () => {
    expect(formatDateTime('2026:11:06 01:56:09')).toBe('2026-11-06 01:56');
    expect(formatDateTime('2026:11:06 01:56:09', { seconds: true })).toBe('2026-11-06 01:56:09');
    expect(formatDateTime('2026:11:06')).toBe('2026-11-06 00:00');
    expect(formatDateTime('2026/1/4 8:05')).toBe('2026-01-04 08:05');
    expect(formatDateTime('2026.01.06 14:30:05', { seconds: true })).toBe('2026-01-06 14:30:05');
    expect(formatDateTime('2026-04-12')).toBe('2026-04-12 00:00');
    expect(formatDateTime('2024-02-29T12:00:00Z')).not.toBe('');
    expect(formatDateTime('2026-11-06 01:56:00+08:00')).not.toBe('');
    expect(formatDateTime('2026-04-12t10:05:09', { seconds: true })).toBe('2026-04-12 10:05:09');
    expect(formatDateTime('Fri, 06 Nov 2026 01:56:00 GMT')).not.toBe('');
    expect(formatDate('Feb 29, 2024')).toBe('2024-02-29');
    expect(formatDate('January 15, 2026')).toBe('2026-01-15');
    expect(formatDate('February 29, 2024')).toBe('2024-02-29');
    expect(formatDateTime('2026-04-02 02:30')).toBe('2026-04-02 02:30');
    expect(formatDateTime('2026-03-26 01:30')).toBe('2026-03-26 01:30');
    expect(formatDate('0004-02-29')).toBe('0004-02-29');
    expect(formatDateTime(0)).not.toBe('');
    expect(formatDateTime(-0)).toBe(formatDateTime(0));
    expect(formatDateTime(-86_400_000)).not.toBe('');
    expect(formatDate(new Date(Date.UTC(-1, 5, 15, 12, 0, 0)))).toMatch(/^-0001-06-1[456]$/u);
  });

  it('空值、非法公历日期（含带时区与英文月份顺延陷阱）、混用分隔符与非日期数字串返回空串', () => {
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime('')).toBe('');
    expect(formatDateTime('   ')).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
    expect(formatDateTime('1')).toBe('');
    expect(formatDateTime('2026')).toBe('');
    expect(formatDateTime('hello 2026')).toBe('');
    expect(formatDateTime('2026-04/12')).toBe('');
    expect(formatDateTime('2026:04-12 10:00')).toBe('');
    expect(formatDateTime('2026-02-30')).toBe('');
    expect(formatDateTime('2026-02-30T10:00:00Z')).toBe('');
    expect(formatDateTime('2026-04-31T00:00:00+08:00')).toBe('');
    expect(formatDateTime('2026-02-29T12:00:00Z')).toBe('');
    expect(formatDateTime('2025-02-29')).toBe('');
    expect(formatDateTime('Feb 30 2026')).toBe('');
    expect(formatDateTime('Feb 30')).toBe('');
    expect(formatDateTime('Feb 29')).toBe('');
    expect(formatDateTime('Apr 31')).toBe('');
    expect(formatDateTime('Feb 29, 2025')).toBe('');
    expect(formatDateTime('February 29, 2025')).toBe('');
    expect(formatDateTime('Marchx 15, 2026')).toBe('');
    expect(formatDateTime('Apr 31, 2026')).toBe('');
    expect(formatDateTime('Fri, 30 Feb 2026 01:56:00 GMT')).toBe('');
    expect(formatDateTime('2026-01-01T10:00:00+25:00')).toBe('');
    expect(formatDateTime('2026-13-01 10:00')).toBe('');
    expect(formatDateTime('2026-01-01 25:00')).toBe('');
    expect(formatDateTime(Number.NaN)).toBe('');
    expect(formatDateTime(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatDateTime(Number.NEGATIVE_INFINITY)).toBe('');
    expect(formatDateTime(new Date(Number.NaN))).toBe('');
  });
});

describe('formatDate', () => {
  it('统一输出本地 YYYY-MM-DD，纯日历日期与 EXIF 日期不被 UTC 偏移倒推或误解析', () => {
    expect(formatDate(new Date(2026, 0, 4, 23, 59))).toBe('2026-01-04');
    expect(formatDate('2026-04-12')).toBe('2026-04-12');
    expect(formatDate('2026/1/5')).toBe('2026-01-05');
    expect(formatDate('2026.1.6')).toBe('2026-01-06');
    expect(formatDate('2026:11:06')).toBe('2026-11-06');
    expect(formatDate('2026:11:06 01:56:00')).toBe('2026-11-06');
  });

  it('空值与非法日期返回空串', () => {
    expect(formatDate(null)).toBe('');
    expect(formatDate(undefined)).toBe('');
    expect(formatDate('')).toBe('');
    expect(formatDate('2026-02-29')).toBe('');
    expect(formatDate('2026-02-30T10:00:00Z')).toBe('');
    expect(formatDate('1')).toBe('');
    expect(formatDate('invalid')).toBe('');
  });
});

describe('formatBytes', () => {
  it('严格使用单空格与规范单位，>= 1024 B 统一 1 位小数', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(480)).toBe('480 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1023.9)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(12800)).toBe('12.5 KB');
    expect(formatBytes(1024 * 1024 - 1)).toBe('1.0 MB');
    expect(formatBytes(Math.round(1.2 * 1024 * 1024))).toBe('1.2 MB');
    expect(formatBytes(Math.round(2.4 * 1024 * 1024 * 1024))).toBe('2.4 GB');
    expect(formatBytes(1024 ** 4)).toBe('1.0 TB');
    expect(formatBytes(1024 ** 5)).toBe('1024.0 TB');
  });

  it('空值、负数或非有限数值返回空串，-0 归零为 0 B', () => {
    expect(formatBytes(-0)).toBe('0 B');
    expect(formatBytes(0.9)).toBe('0 B');
    expect(formatBytes(null)).toBe('');
    expect(formatBytes(undefined)).toBe('');
    expect(formatBytes(-1)).toBe('');
    expect(formatBytes(Number.NaN)).toBe('');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatBytes(Number.NEGATIVE_INFINITY)).toBe('');
  });
});

describe('formatDimensions', () => {
  it('严格使用带空格乘号 W × H（\\u00D7）', () => {
    expect(formatDimensions(1280, 800)).toBe('1280 \u00D7 800');
    expect(formatDimensions(4096, 2731)).toBe('4096 \u00D7 2731');
    expect(formatDimensions(1920.4, 1080.6)).toBe('1920 \u00D7 1081');
    expect(formatDimensions(0.5, 0.5)).toBe('1 \u00D7 1');
  });

  it('缺失、非正、四舍五入后归零或非有限宽高返回空串', () => {
    expect(formatDimensions(null, 800)).toBe('');
    expect(formatDimensions(1280, undefined)).toBe('');
    expect(formatDimensions(0, 800)).toBe('');
    expect(formatDimensions(-0, 800)).toBe('');
    expect(formatDimensions(0.2, 800)).toBe('');
    expect(formatDimensions(1280, 0.4)).toBe('');
    expect(formatDimensions(1280, -10)).toBe('');
    expect(formatDimensions(Number.NaN, 800)).toBe('');
    expect(formatDimensions(1280, Number.POSITIVE_INFINITY)).toBe('');
    expect(formatDimensions('1280' as unknown as number, 800)).toBe('');
  });
});
