import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setUiLanguage, type Locale } from '../../../../apps/studio/src/ui/app/messages.js';
import { resolveLocaleSwitcher } from '../../../../apps/studio/src/ui/data/mapping.js';
import type { SiteView } from '../../../../apps/studio/src/ui/data/types.js';
import { SettingsPage } from '../../../../apps/studio/src/ui/routes/SettingsPage.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';

afterEach(() => {
  setUiLanguage('zh-CN');
});

const SITE: SiteView = {
  name: '临水映像',
  author: '林晚',
  sourceLocale: 'zh-CN',
  locales: ['zh-CN', 'en'],
  styleFamily: null,
  favicon: null,
  footer: { 'zh-CN': '© 临水映像' },
  basePath: '',
};

describe('E1 Studio SettingsPage 4-mode locale switcher UI & client-fixture', () => {
  it('resolveLocaleSwitcher defaults to header-dropdown and reads configured value', () => {
    expect(resolveLocaleSwitcher({ settings: { params: { enabled: true } } })).toBe(
      'header-dropdown',
    );
    expect(
      resolveLocaleSwitcher({
        settings: { params: { enabled: true }, localeSwitcher: 'header-inline' },
      }),
    ).toBe('header-inline');
    expect(
      resolveLocaleSwitcher({ settings: { params: { enabled: true }, localeSwitcher: 'footer' } }),
    ).toBe('footer');
    expect(
      resolveLocaleSwitcher({ settings: { params: { enabled: true }, localeSwitcher: 'hidden' } }),
    ).toBe('hidden');
  });

  it('renders 4-locale labels and 4 option buttons with aria-pressed and SVG icons', () => {
    const expectedTitles: Readonly<Record<Locale, string>> = {
      'zh-CN': '语言切换位置',
      'zh-TW': '語言切換位置',
      en: 'Language switcher',
      ja: '言語切替の位置',
    };
    const expectedModes = ['header-dropdown', 'header-inline', 'footer', 'hidden'] as const;

    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      setUiLanguage(locale);
      const html = renderToStaticMarkup(
        createElement(SettingsPage, {
          site: SITE,
          schemaVersion: 2,
          localeSwitcher: 'footer',
          client: createClientFixture(),
          onSave: () => Promise.resolve({ ok: true as const, value: { savedAt: '', revision: 1 } }),
        }),
      );
      expect(html).toContain('data-psb="settings-locale-switcher"');
      expect(html).toContain('data-testid="settings-locale-switcher"');
      expect(html).toContain(expectedTitles[locale]);

      for (const mode of expectedModes) {
        expect(html).toContain(`data-psb="settings-locale-switcher-option-${mode}"`);
        expect(html).toContain(`data-value="${mode}"`);
      }
      expect(html).toMatch(
        /aria-pressed="true"[^>]*data-psb="settings-locale-switcher-option-footer"|data-psb="settings-locale-switcher-option-footer"[^>]*aria-pressed="true"/u,
      );
      expect(html).toMatch(
        /aria-pressed="false"[^>]*data-psb="settings-locale-switcher-option-header-dropdown"|data-psb="settings-locale-switcher-option-header-dropdown"[^>]*aria-pressed="false"/u,
      );
      // Every option button must contain an SVG icon (no bare text-only buttons)
      const optionButtons = [
        ...html.matchAll(
          /<button\b[^>]*data-psb="settings-locale-switcher-option-[^"]*"[^>]*>[\s\S]*?<\/button>/gu,
        ),
      ];
      expect(optionButtons).toHaveLength(4);
      for (const btn of optionButtons) {
        expect(btn[0]).toContain('<svg');
      }
    }
  });

  it('hides on v1 and disables buttons when readOnly is true', () => {
    const lockedHtml = renderToStaticMarkup(
      createElement(SettingsPage, {
        site: SITE,
        schemaVersion: 2,
        localeSwitcher: 'header-inline',
        readOnly: true,
        onSave: () => Promise.resolve({ ok: true as const, value: { savedAt: '', revision: 1 } }),
      }),
    );
    expect(lockedHtml).toMatch(
      /data-psb="settings-locale-switcher-option-header-inline"[^>]*disabled=""/u,
    );

    const v1Html = renderToStaticMarkup(
      createElement(SettingsPage, {
        site: { ...SITE, preset: 'editorial-black' },
        schemaVersion: 1,
        onSave: () => Promise.resolve({ ok: true as const, value: { savedAt: '', revision: 1 } }),
      }),
    );
    expect(v1Html).not.toContain('data-psb="settings-locale-switcher"');
  });

  it('persists settings.localeSwitcher through mock clientFixture', async () => {
    const client = createClientFixture();
    const initial = await client.state();
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    expect(initial.value.project.settings.localeSwitcher).toBe('header-dropdown');

    const saveRes = await client.save({
      kind: 'project',
      id: 'project.json',
      patch: { settings: { localeSwitcher: 'hidden' } },
    });
    expect(saveRes.ok).toBe(true);

    const after = await client.state();
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.value.project.settings.localeSwitcher).toBe('hidden');
  });

  it('uses wide full-row layout for storage path & footer copyright and widens EN nav (B-07 & D-15)', () => {
    const html = renderToStaticMarkup(
      createElement(SettingsPage, {
        site: SITE,
        schemaVersion: 2,
        projectRoot:
          'D:\\projects\\code\\phoptography-site-builder\\_local\\deploy-practice-demo-src-v2',
        client: createClientFixture(),
        onSave: () => Promise.resolve({ ok: true as const, value: { savedAt: '', revision: 1 } }),
      }),
    );
    expect(html).toContain('class="st-row st-row--wide"');
    expect(html).toContain('class="field-input num psb-st-dir-input"');
    expect(html).toContain('data-psb="settings-footer-input"');

    const settingsCss = fs.readFileSync(
      path.resolve(
        import.meta.dirname,
        '../../../../apps/studio/src/ui/styles/settings-preview.css',
      ),
      'utf8',
    );
    expect(settingsCss).toMatch(
      /:lang\(en\)\s+\.settings-layout\s+\.settings-nav\s*\{[^}]*width:\s*284px/s,
    );
    expect(settingsCss).toMatch(
      /:lang\(ja\)\s+\.settings-layout\s+\.settings-nav\s*\{[^}]*width:\s*284px/s,
    );
    expect(settingsCss).toMatch(
      /\.settings-layout\s+\.st-row\.st-row--wide\s*\{[^}]*flex-direction:\s*column/s,
    );
    expect(settingsCss).toMatch(
      /\.st-dir-actions\s*>\s*\.field-input\.psb-st-dir-input\s*\{[^}]*max-width:\s*680px/s,
    );

    // PR 4B R2：save-state 带 data-state，工作台主题单选组带 roving tabIndex，跨保存通道与备份具备同步防重锁
    expect(html).toContain('data-psb="settings-save-state" data-state="idle"');
    expect(html).toMatch(/data-psb="settings-theme-dark"[^>]*tabindex="0"/u);
    expect(html).toMatch(/data-psb="settings-theme-light"[^>]*tabindex="-1"/u);

    const settingsSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../../../apps/studio/src/ui/routes/SettingsPage.tsx'),
      'utf8',
    );
    expect(settingsSrc).toMatch(/handleSave = \(\): void => \{[\s\S]*?savingThemeRef\.current/u);
    expect(settingsSrc).toMatch(
      /handleSaveAndReapplyProtection = async[\s\S]*?savingThemeRef\.current/u,
    );
    expect(settingsSrc).toContain('downloadBusyRef');
    expect(settingsSrc).toContain('restoreBusyRef');
    expect(settingsSrc).toContain('checkingRef');
  });
});
