/**
 * @psb/i18n —— 诊断与界面文案的唯一目录：`code` → 字符串，按 locale 取，缺键回退 SOURCE_LOCALE。
 *
 * 纯数据 + 插值层：零 I/O、零第三方；只做查表与占位符替换，不判断业务规则（packages.md §5.13）。
 */
import { CATALOGS, interpolate, listSeparator } from './catalog.js';
import type { MessageParams } from './catalog.js';
import {
  isSupportedLocale,
  LOCALES,
  LOCALE_NATIVE_NAMES,
  pickLocalizedText,
  resolveEntityTitle,
  resolveLocale,
  SOURCE_LOCALE,
} from './locales.js';
import type { Locale } from './locales.js';

/** 见 packages.md §5.13：形状最终归 core-schema，本包因「零运行时依赖」先自持。 */
export type { Locale, PickLocalizedTextOptions } from './locales.js';

/** 见 packages.md §5.13：插值参数只允许机器值，字符串永远不是文案片段（diagnostics.md §4.1）。 */
export type { MessageParams } from './catalog.js';

/**
 * 见 packages.md §5.13：按 locale 查文案并插值。
 *
 * 省略 locale 或传入未知 locale → 回退 SOURCE_LOCALE；目标 locale 缺该键 → 回退 SOURCE_LOCALE
 * 的文案；两边都没有 → 返回 `[key]` 占位，不抛错。列表分隔符跟随实际命中的模板语言。
 */
export function t(key: string, params?: MessageParams, locale?: Locale): string {
  const requestedLocale: Locale =
    locale !== undefined && LOCALES.includes(locale) ? locale : SOURCE_LOCALE;

  let templateLocale: Locale = requestedLocale;
  let template = Object.hasOwn(CATALOGS[requestedLocale], key)
    ? CATALOGS[requestedLocale][key]
    : undefined;
  if (template === undefined) {
    templateLocale = SOURCE_LOCALE;
    template = Object.hasOwn(CATALOGS[SOURCE_LOCALE], key)
      ? CATALOGS[SOURCE_LOCALE][key]
      : undefined;
  }
  if (template === undefined) {
    return `[${key}]`;
  }
  return interpolate(template, params, templateLocale);
}

/** 见 packages.md §5.13：只看该 locale 本身，不做回退。 */
export function hasMessage(key: string, locale: Locale): boolean {
  return Object.hasOwn(CATALOGS[locale], key);
}

/** 见 packages.md §5.13：返回「SOURCE_LOCALE 有、该 locale 没有」的键，按字典序升序。 */
export function missingKeys(locale: Locale): readonly string[] {
  const target = CATALOGS[locale];
  return Object.keys(CATALOGS[SOURCE_LOCALE])
    .filter((key) => !Object.hasOwn(target, key))
    .sort();
}

/** 见 packages.md §5.13：支持的语言，首项为 SOURCE_LOCALE。 */
export {
  isSupportedLocale,
  listSeparator,
  LOCALES,
  LOCALE_NATIVE_NAMES,
  pickLocalizedText,
  resolveEntityTitle,
  resolveLocale,
  SOURCE_LOCALE,
};
