import { describe, expect, it } from 'vitest';
import { resolveEntityTitle } from '../../../packages/i18n/src/index.js';

describe('resolveEntityTitle', () => {
  it('returns primary when localized map is undefined', () => {
    expect(resolveEntityTitle('晨雾', undefined, 'en', 'zh-CN')).toBe('晨雾');
  });

  it('returns exact locale match when present and non-blank', () => {
    expect(
      resolveEntityTitle('晨雾', { 'zh-CN': '海边晨雾', en: 'Morning Mist' }, 'en', 'zh-CN'),
    ).toBe('Morning Mist');
  });

  it('supports BCP-47 cognate fallback', () => {
    expect(resolveEntityTitle('晨雾', { en: 'Mist' }, 'en-US', 'zh-CN')).toBe('Mist');
    expect(resolveEntityTitle('晨雾', { ja: '朝霧' }, 'ja-JP', 'zh-CN')).toBe('朝霧');
    expect(resolveEntityTitle('晨雾', { 'zh-TW': '晨霧' }, 'zh-HK', 'zh-CN')).toBe('晨霧');
    expect(resolveEntityTitle('Morning', { 'zh-CN': '晨雾' }, 'zh-Hans', 'en')).toBe('晨雾');
  });

  it('falls back to sourceLocale when target locale is missing', () => {
    expect(
      resolveEntityTitle('主标题', { 'zh-CN': '源语言标题', en: 'English' }, 'ja', 'zh-CN'),
    ).toBe('源语言标题');
  });

  it('skips blank or whitespace-only entries and falls back to primary without leaking unrelated locales', () => {
    expect(resolveEntityTitle('晨雾', { en: '   ' }, 'en', 'zh-CN')).toBe('晨雾');
    expect(resolveEntityTitle('晨雾', { en: 'Morning Mist' }, 'ja', 'zh-CN')).toBe('晨雾');
    expect(resolveEntityTitle('晨雾', { 'zh-TW': '晨霧' }, 'zh-CN', 'zh-CN')).toBe('晨雾');
    expect(resolveEntityTitle('', { en: '   ' }, 'en', 'zh-CN')).toBe('');
  });
});
