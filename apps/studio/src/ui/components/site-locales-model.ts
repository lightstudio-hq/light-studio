/**
 * 站点支持的语言列表与原生展示名（拆分自组件文件以保持热更新规范）。
 */
import type { Locale } from '../app/messages.js';

export const SUPPORTED_SITE_LOCALES: readonly Locale[] = ['zh-CN', 'zh-TW', 'en', 'ja'];

const LOCALE_NATIVE_NAMES: Readonly<Record<string, string>> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
};

export function localeDisplayName(locale: string): string {
  return LOCALE_NATIVE_NAMES[locale] ?? locale;
}
