/**
 * 缺键回退：目标 locale 缺键 → 用 SOURCE_LOCALE 的文案；missingKeys 能发现缺失；
 * hasMessage 只看该 locale、不做回退。测试期临时改写内存目录，结束（含断言失败）时还原。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CATALOGS } from '../../../packages/i18n/src/catalog.js';
import { hasMessage, missingKeys, t } from '../../../packages/i18n/src/index.js';

type MutableTable = Record<string, string>;

/** `Readonly` 只在类型层：测试需要临时注入「源语言独有」的键。 */
const SOURCE_TABLE = CATALOGS['zh-CN'] as unknown as MutableTable;
const EN_TABLE = CATALOGS.en as unknown as MutableTable;

const INJECTED_KEYS = ['test.source_only_aaa', 'test.source_only_zzz'] as const;

function injectSourceOnlyKeys(): void {
  for (const key of INJECTED_KEYS) {
    SOURCE_TABLE[key] = `源语言文案 ${key} {value}`;
  }
}

describe('目标 locale 缺键时回退 SOURCE_LOCALE 的文案', () => {
  afterEach(() => {
    for (const key of INJECTED_KEYS) {
      delete SOURCE_TABLE[key];
    }
  });

  it('回退到源语言文案并正常插值', () => {
    injectSourceOnlyKeys();

    expect(t('test.source_only_aaa', { value: 7 }, 'en')).toBe('源语言文案 test.source_only_aaa 7');
  });

  it('missingKeys 返回「源语言有、目标 locale 没有」的键，按字典序升序', () => {
    injectSourceOnlyKeys();

    expect(missingKeys('en')).toEqual(['test.source_only_aaa', 'test.source_only_zzz']);
    expect(missingKeys('zh-CN')).toEqual([]);
  });

  it('hasMessage 不做回退：源语言独有键在 en 下为 false', () => {
    injectSourceOnlyKeys();

    expect(hasMessage('test.source_only_aaa', 'en')).toBe(false);
    expect(hasMessage('test.source_only_aaa', 'zh-CN')).toBe(true);
  });
});

describe('目标 locale 的既有键被删除时同样回退', () => {
  it('t() 回退到源语言，且 missingKeys 能发现该键', () => {
    const saved = EN_TABLE['ui.action.retry'];
    expect(saved).toBeDefined();
    delete EN_TABLE['ui.action.retry'];
    try {
      expect(missingKeys('en')).toEqual(['ui.action.retry']);
      expect(t('ui.action.retry', undefined, 'en')).toBe(t('ui.action.retry', undefined, 'zh-CN'));
    } finally {
      if (saved !== undefined) {
        EN_TABLE['ui.action.retry'] = saved;
      }
    }
  });

  it('原型链属性名（如 toString）不误命中，返回占位符且不抛错（AUD-152）', () => {
    expect(t('toString', undefined, 'en')).toBe('[toString]');
    expect(t('constructor', undefined, 'zh-CN')).toBe('[constructor]');
    expect(t('test.proto', { value: 1 }, 'en')).toBe('[test.proto]');
  });
});
