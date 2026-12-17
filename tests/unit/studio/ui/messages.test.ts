/**
 * 界面文案四语表与语言选择（zh-CN / zh-TW / en / ja）：
 * - 四语主表与模块辅表键路径完全一致（缺键既有类型兜住，也由单测双保险）；
 * - BCP-47 解析与优先级：?lang= → storedLocale → desktopLocale → navigatorLanguages → zh-CN；
 * - en 渲染壳零中日文字符泄漏；四语 SSR 壳均能正常渲染；订阅机制即时通知。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_BUTTON_KIT_IDS } from '../../../../packages/core-schema/src/index.js';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { StudioApp } from '../../../../apps/studio/src/ui/app/StudioApp.js';
import {
  enMessages,
  jaMessages,
  LOCALE_NATIVE_NAMES,
  LOCALES,
  messages,
  resolveUiLanguage,
  setUiLanguage,
  subscribeUiLanguage,
  workEditorMessages,
  zhCNMessages,
  zhTWMessages,
} from '../../../../apps/studio/src/ui/app/messages.js';
import { ONBOARDING_EXTRA_TABLES } from '../../../../apps/studio/src/ui/app/onboarding-messages.js';
import { U3_COPY_TABLES } from '../../../../apps/studio/src/ui/features/library/u3-copy.js';
import { BLOCK_EDITOR_TABLES } from '../../../../apps/studio/src/ui/features/page-editor/block-editor-messages.js';
import { BOARD_MESSAGE_TABLES } from '../../../../apps/studio/src/ui/features/page-editor/board-messages.js';
import { TEMPLATE_LIBRARY_TABLES } from '../../../../apps/studio/src/ui/features/template-library/template-library-messages.js';
import { createClientFixture } from './client-fixture.js';

/** 把嵌套对象拍平成「a.b.c」键路径，用于比较各语种结构。 */
function flatten(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) {
    return [prefix];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    flatten(child, prefix === '' ? key : `${prefix}.${key}`),
  );
}

const CJK_OR_KANA = /[\u4e00-\u9fff\u3040-\u30ff]/u;

afterEach(() => {
  setUiLanguage('zh-CN');
});

describe('文案表结构（四语全覆盖）', () => {
  it('zh-CN / zh-TW / en / ja 主表键路径完全一致', () => {
    const baseKeys = flatten(zhCNMessages).sort();
    expect(flatten(zhTWMessages).sort()).toEqual(baseKeys);
    expect(flatten(enMessages).sort()).toEqual(baseKeys);
    expect(flatten(jaMessages).sort()).toEqual(baseKeys);
  });

  it('workEditorMessages 四语键路径完全一致', () => {
    const baseKeys = flatten(workEditorMessages['zh-CN']).sort();
    for (const locale of LOCALES) {
      expect(flatten(workEditorMessages[locale]).sort()).toEqual(baseKeys);
    }
  });

  it('各模块辅助文案表（onboarding / u3-copy / block-editor / board / template-library）四语键路径完全一致', () => {
    const tables = [
      ONBOARDING_EXTRA_TABLES,
      U3_COPY_TABLES,
      BLOCK_EDITOR_TABLES,
      BOARD_MESSAGE_TABLES,
      TEMPLATE_LIBRARY_TABLES,
    ] as const;
    for (const table of tables) {
      const baseKeys = flatten(table['zh-CN']).sort();
      for (const locale of LOCALES) {
        expect(flatten(table[locale]).sort()).toEqual(baseKeys);
      }
    }
  });

  it('en 主表与所有辅助表均不含中日文字符（避免漏翻）', () => {
    for (const path of flatten(enMessages)) {
      const value = path
        .split('.')
        .reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], enMessages);
      expect(String(value), `${path} 含非英文字符`).not.toMatch(CJK_OR_KANA);
    }
    const extraEnTables = [
      workEditorMessages.en,
      ONBOARDING_EXTRA_TABLES.en,
      U3_COPY_TABLES.en,
      BLOCK_EDITOR_TABLES.en,
      BOARD_MESSAGE_TABLES.en,
      TEMPLATE_LIBRARY_TABLES.en,
    ] as const;
    for (const table of extraEnTables) {
      for (const path of flatten(table)) {
        const value = path
          .split('.')
          .reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], table);
        expect(String(value), `${path} 含非英文字符`).not.toMatch(CJK_OR_KANA);
      }
    }
  });
});

describe('语言选择与 BCP-47 协商', () => {
  it('BCP-47 URL ?lang= 正确映射四语，不支持语种回退 zh-CN', () => {
    expect(resolveUiLanguage('?lang=en')).toBe('en');
    expect(resolveUiLanguage('?lang=EN')).toBe('en');
    expect(resolveUiLanguage('?lang=en-GB')).toBe('en');
    expect(resolveUiLanguage('lang=en&x=1')).toBe('en');
    expect(resolveUiLanguage('?lang=zh-CN')).toBe('zh-CN');
    expect(resolveUiLanguage('?lang=zh-TW')).toBe('zh-TW');
    expect(resolveUiLanguage('?lang=zh-HK')).toBe('zh-TW');
    expect(resolveUiLanguage('?lang=zh-Hant')).toBe('zh-TW');
    expect(resolveUiLanguage('?lang=ja')).toBe('ja');
    expect(resolveUiLanguage('?lang=ja-JP')).toBe('ja');
    expect(resolveUiLanguage('?lang=fr')).toBe('zh-CN');
    expect(resolveUiLanguage('')).toBe('zh-CN');
  });

  it('按优先级解析：?lang= > storedLocale > desktopLocale > navigatorLanguages > zh-CN', () => {
    expect(
      resolveUiLanguage('?lang=ja', {
        storedLocale: 'en',
        desktopLocale: 'zh-TW',
        navigatorLanguages: ['en-US'],
      }),
    ).toBe('ja');
    expect(
      resolveUiLanguage('', {
        storedLocale: 'zh-HK',
        desktopLocale: 'en',
        navigatorLanguages: ['ja-JP'],
      }),
    ).toBe('zh-TW');
    expect(
      resolveUiLanguage('', {
        storedLocale: null,
        desktopLocale: 'en-US',
        navigatorLanguages: ['ja-JP'],
      }),
    ).toBe('en');
    expect(
      resolveUiLanguage('', {
        storedLocale: null,
        desktopLocale: null,
        navigatorLanguages: ['fr-FR', 'ja-JP'],
      }),
    ).toBe('ja');
  });

  it('切换后 messages 与订阅回调即时响应四语变更', () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeUiLanguage(onChange);

    setUiLanguage('zh-TW');
    expect(messages.app.loading).toBe(zhTWMessages.app.loading);
    setUiLanguage('en');
    expect(messages.app.loading).toBe(enMessages.app.loading);
    setUiLanguage('ja');
    expect(messages.app.loading).toBe(jaMessages.app.loading);
    setUiLanguage('zh-CN');
    expect(messages.app.loading).toBe(zhCNMessages.app.loading);

    expect(onChange).toHaveBeenCalledTimes(4);
    unsubscribe();
    setUiLanguage('en');
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it('模块级快照跟随语言：先取子对象再切四语，值随当前语言实时变化', () => {
    const snapshot = messages.pages.columns;
    setUiLanguage('en');
    expect(snapshot.title).toBe(enMessages.pages.columns.title);
    setUiLanguage('zh-TW');
    expect(snapshot.title).toBe(zhTWMessages.pages.columns.title);
    setUiLanguage('ja');
    expect(snapshot.title).toBe(jaMessages.pages.columns.title);
    setUiLanguage('zh-CN');
    expect(snapshot.title).toBe(zhCNMessages.pages.columns.title);
  });
});

describe('四语渲染壳与防泄漏门禁', () => {
  it('en 渲染壳不含中日文字符且闭合触发器只显示 English', () => {
    setUiLanguage('en');
    const html = renderToStaticMarkup(createElement(StudioApp, { client: createClientFixture() }));
    expect(html).not.toMatch(CJK_OR_KANA);
    expect(html).toContain(enMessages.app.loading);
    expect(html).toContain(enMessages.nav.pages);
    expect(html).toContain('Photos &amp; Works');
    expect(html).toContain(enMessages.topbar.themeToLight);
    expect(html).toContain(LOCALE_NATIVE_NAMES.en);
  });

  it('zh-CN / zh-TW / ja 三种亚洲语言渲染壳均输出对应母语文案', () => {
    setUiLanguage('zh-CN');
    const zhCnHtml = renderToStaticMarkup(
      createElement(StudioApp, { client: createClientFixture() }),
    );
    expect(zhCnHtml).toContain(zhCNMessages.app.loading);
    expect(zhCnHtml).toContain(LOCALE_NATIVE_NAMES['zh-CN']);

    setUiLanguage('zh-TW');
    const zhTwHtml = renderToStaticMarkup(
      createElement(StudioApp, { client: createClientFixture() }),
    );
    expect(zhTwHtml).toContain(zhTWMessages.app.loading);
    expect(zhTwHtml).toContain(zhTWMessages.nav.settings);
    expect(zhTwHtml).toContain(LOCALE_NATIVE_NAMES['zh-TW']);

    setUiLanguage('ja');
    const jaHtml = renderToStaticMarkup(
      createElement(StudioApp, { client: createClientFixture() }),
    );
    expect(jaHtml).toContain(jaMessages.app.loading);
    expect(jaHtml).toContain(jaMessages.nav.settings);
    expect(jaHtml).toContain(LOCALE_NATIVE_NAMES.ja);
  });

  it('40 套按钮家族四语文案全覆盖且亚洲语种零英文回落', () => {
    expect(SITE_BUTTON_KIT_IDS).toHaveLength(40);
    for (const id of SITE_BUTTON_KIT_IDS) {
      const zhCn = zhCNMessages.siteTheme.buttonKits[id];
      const zhTw = zhTWMessages.siteTheme.buttonKits[id];
      const en = enMessages.siteTheme.buttonKits[id];
      const ja = jaMessages.siteTheme.buttonKits[id];
      expect(zhCn.trim().length, `zh-CN missing ${id}`).toBeGreaterThan(0);
      expect(zhTw.trim().length, `zh-TW missing ${id}`).toBeGreaterThan(0);
      expect(en.trim().length, `en missing ${id}`).toBeGreaterThan(0);
      expect(ja.trim().length, `ja missing ${id}`).toBeGreaterThan(0);
      expect(zhCn, `zh-CN fallback ${id}`).not.toBe(en);
      expect(zhTw, `zh-TW fallback ${id}`).not.toBe(en);
      expect(ja, `ja fallback ${id}`).not.toBe(en);
      expect(zhCn, `zh-CN non-CJK ${id}`).toMatch(CJK_OR_KANA);
      expect(zhTw, `zh-TW non-CJK ${id}`).toMatch(CJK_OR_KANA);
      expect(ja, `ja non-CJK/Kana ${id}`).toMatch(CJK_OR_KANA);
      expect(en, `en leaked CJK ${id}`).not.toMatch(CJK_OR_KANA);
    }
  });

  it('板块库 5 大类与全部细分品类四语文案全覆盖且亚洲语种零英文回落', () => {
    const majorKeys = Object.keys(zhCNMessages.blockPicker.majorCategories) as Array<
      keyof typeof zhCNMessages.blockPicker.majorCategories
    >;
    expect(majorKeys).toEqual(['all', 'opening', 'gallery', 'narrative', 'detail']);
    for (const key of majorKeys) {
      const zhCn = zhCNMessages.blockPicker.majorCategories[key];
      const zhTw = zhTWMessages.blockPicker.majorCategories[key];
      const en = enMessages.blockPicker.majorCategories[key];
      const ja = jaMessages.blockPicker.majorCategories[key];
      expect(zhCn).toMatch(CJK_OR_KANA);
      expect(zhTw).toMatch(CJK_OR_KANA);
      expect(ja).toMatch(CJK_OR_KANA);
      expect(en).not.toMatch(CJK_OR_KANA);
      expect(zhCn).not.toBe(en);
      expect(zhTw).not.toBe(en);
      expect(ja).not.toBe(en);
    }

    const fineKeys = Object.keys(zhCNMessages.blockPicker.fineCategories) as Array<
      keyof typeof zhCNMessages.blockPicker.fineCategories
    >;
    expect(fineKeys.length).toBeGreaterThanOrEqual(25);
    for (const key of fineKeys) {
      const zhCn = zhCNMessages.blockPicker.fineCategories[key];
      const zhTw = zhTWMessages.blockPicker.fineCategories[key];
      const en = enMessages.blockPicker.fineCategories[key];
      const ja = jaMessages.blockPicker.fineCategories[key];
      expect(zhCn, `zh-CN non-CJK ${key}`).toMatch(CJK_OR_KANA);
      expect(zhTw, `zh-TW non-CJK ${key}`).toMatch(CJK_OR_KANA);
      expect(ja, `ja non-CJK/Kana ${key}`).toMatch(CJK_OR_KANA);
      expect(en, `en leaked CJK ${key}`).not.toMatch(CJK_OR_KANA);
      expect(zhCn, `zh-CN fallback ${key}`).not.toBe(en);
      expect(zhTw, `zh-TW fallback ${key}`).not.toBe(en);
      expect(ja, `ja fallback ${key}`).not.toBe(en);
    }
  });
});
