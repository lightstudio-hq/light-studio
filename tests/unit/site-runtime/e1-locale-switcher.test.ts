import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createBlockPageView, resolvePageBlocks } from '../../../packages/compose/src/index.js';
import type { LocaleSwitcherMode } from '../../../packages/core-schema/src/index.js';
import {
  LOCALE_SWITCHER_SCRIPT_SOURCE,
  NEUTRAL_CHROME_CSS,
  renderBlockPage,
  renderNeutralChrome,
  type BlockRenderBundle,
} from '../../../packages/site-runtime/src/index.js';
import { buildBlock, firstVariant } from '../templates/block-helpers.js';
import {
  hash,
  instance,
  page,
  resource,
  snapshot as baseSnapshot,
} from '../compose/block-helpers.js';

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function makeMultiLocaleSnapshot(options?: {
  locales?: string[];
  localeSwitcher?: LocaleSwitcherMode;
  basePath?: string;
}) {
  const locales = options?.locales ?? ['zh-CN', 'zh-TW', 'en', 'ja'];
  const sourceLocale = locales[0] ?? 'zh-CN';
  const base = baseSnapshot([page([])]);
  const addresses: Record<string, Record<string, string>> = {};
  for (const loc of locales) {
    addresses[loc] = { P1: 'index', P2: 'about', W1: 'one', W2: 'series' };
  }
  return {
    ...base,
    project: {
      ...base.project,
      site: {
        ...base.project.site,
        sourceLocale,
        locales,
        basePath: options?.basePath ?? '',
      },
      settings: {
        ...base.project.settings,
        ...(options?.localeSwitcher === undefined
          ? {}
          : { localeSwitcher: options.localeSwitcher }),
      },
      addresses,
    },
    assetFiles: Object.fromEntries(
      base.assets.map((asset) => [
        asset.id,
        [
          {
            path: 'derived/' + asset.id + '.webp',
            format: 'webp' as const,
            w: 100,
            bytes: 10,
            sha256: hash(new Uint8Array([1])),
          },
        ],
      ]),
    ),
  };
}

describe('E1 site-runtime configurable 4-mode locale switcher', () => {
  it('auto-hides switcher and script on single-locale sites or when mode is hidden', () => {
    const singleSnap = makeMultiLocaleSnapshot({
      locales: ['zh-CN'],
      localeSwitcher: 'header-dropdown',
    });
    const singleResolved = resolvePageBlocks(singleSnap.pages[0]!, singleSnap, {
      locale: 'zh-CN',
      sha256Hex,
    });
    const singleView = createBlockPageView(singleSnap, singleResolved);
    const singleChrome = renderNeutralChrome(singleView, []);
    expect(singleChrome.needsLocaleSwitcherScript).toBe(false);
    expect(singleChrome.before).not.toContain('data-psb-locale-switcher');
    expect(singleChrome.after).not.toContain('data-psb-locale-switcher');

    const hiddenSnap = makeMultiLocaleSnapshot({
      locales: ['zh-CN', 'en'],
      localeSwitcher: 'hidden',
    });
    const hiddenResolved = resolvePageBlocks(hiddenSnap.pages[0]!, hiddenSnap, {
      locale: 'zh-CN',
      sha256Hex,
    });
    const hiddenView = createBlockPageView(hiddenSnap, hiddenResolved);
    const hiddenPage = renderBlockPage({
      page: hiddenView,
      bundles: [],
      purpose: 'review',
      sha256Hex,
    });
    expect(hiddenPage.ok).toBe(true);
    if (!hiddenPage.ok) return;
    expect(hiddenPage.value.rendered.html).not.toContain('data-psb-locale-switcher');
    expect(hiddenPage.value.rendered.html).not.toContain('<script');
    expect(hiddenPage.value.resources.some((r) => r.kind === 'script')).toBe(false);
  });

  it('renders header-dropdown by default with native names, short trigger code, active state, and external module script', () => {
    const snap = makeMultiLocaleSnapshot({ locales: ['zh-CN', 'zh-TW', 'en', 'ja'] });
    const resolved = resolvePageBlocks(snap.pages[0]!, snap, {
      locale: 'en',
      sha256Hex,
    });
    const view = createBlockPageView(snap, resolved);
    const rendered = renderBlockPage({
      page: view,
      bundles: [],
      purpose: 'review',
      sha256Hex,
    });
    expect(rendered.ok).toBe(true);
    if (!rendered.ok) return;

    const html = rendered.value.rendered.html;
    expect(html).toContain('data-psb-locale-switcher="header-dropdown"');
    expect(html).toContain('class="psb-locale-menu"');
    expect(html).toContain('class="psb-locale-trigger"');
    expect(html).toContain('aria-label="Language switcher"');
    expect(html).toContain('<span class="psb-locale-code">EN</span>');
    expect(html).toContain(
      'class="psb-locale-popover" role="navigation" aria-label="Language switcher"',
    );
    expect(html).toContain('简体中文');
    expect(html).toContain('繁體中文');
    expect(html).toContain('English');
    expect(html).toContain('日本語');
    expect(html).toContain('class="psb-locale-option is-active"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('href="../zh-CN/index.html"');
    expect(html).toContain('href="index.html"');

    // Strict CSP: zero inline script, external .mjs script emitted
    expect(html).toContain('script-src &#39;self&#39;');
    const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scriptTags).toHaveLength(1);
    expect(scriptTags[0]![1]).toContain('type="module"');
    expect(scriptTags[0]![1]).toContain('src="assets/');
    expect(scriptTags[0]![2]!.trim()).toBe('');

    const scriptFiles = rendered.value.resources.filter((r) => r.kind === 'script');
    expect(scriptFiles).toHaveLength(1);
    expect(new TextDecoder().decode(scriptFiles[0]!.bytes)).toBe(LOCALE_SWITCHER_SCRIPT_SOURCE);
  });

  it('renders header-inline and footer modes with zero script bytes', () => {
    const inlineSnap = makeMultiLocaleSnapshot({
      locales: ['zh-CN', 'zh-TW', 'en', 'ja', 'fr'],
      localeSwitcher: 'header-inline',
    });
    const inlineResolved = resolvePageBlocks(inlineSnap.pages[0]!, inlineSnap, {
      locale: 'zh-CN',
      sha256Hex,
    });
    const inlineRendered = renderBlockPage({
      page: createBlockPageView(inlineSnap, inlineResolved),
      bundles: [],
      purpose: 'review',
      sha256Hex,
    });
    expect(inlineRendered.ok).toBe(true);
    if (!inlineRendered.ok) return;
    const inlineHtml = inlineRendered.value.rendered.html;
    expect(inlineHtml).toContain('data-psb-locale-switcher="header-inline"');
    expect(inlineHtml).toContain('class="psb-locale-inline"');
    expect(inlineHtml).toContain('aria-label="语言切换"');
    expect(inlineHtml).toContain('>简<');
    expect(inlineHtml).toContain('>繁<');
    expect(inlineHtml).toContain('>EN<');
    expect(inlineHtml).toContain('>日本語<');
    expect(inlineHtml).toContain('>FR<');
    expect(inlineHtml).toContain('class="psb-locale-pill is-active"');
    expect(inlineHtml).not.toContain('<script');
    expect(inlineRendered.value.resources.some((r) => r.kind === 'script')).toBe(false);

    const footerSnap = makeMultiLocaleSnapshot({
      locales: ['zh-CN', 'ja'],
      localeSwitcher: 'footer',
    });
    const footerResolved = resolvePageBlocks(footerSnap.pages[0]!, footerSnap, {
      locale: 'ja',
      sha256Hex,
    });
    const footerRendered = renderBlockPage({
      page: createBlockPageView(footerSnap, footerResolved),
      bundles: [],
      purpose: 'review',
      sha256Hex,
    });
    expect(footerRendered.ok).toBe(true);
    if (!footerRendered.ok) return;
    const footerHtml = footerRendered.value.rendered.html;
    expect(footerHtml).toContain('<footer class="psb-neutral-footer">');
    expect(footerHtml).toContain('data-psb-locale-switcher="footer"');
    expect(footerHtml).toContain('psb-locale-footer');
    expect(footerHtml).toContain('aria-label="言語切替"');
    expect(footerHtml).not.toContain('<script');
  });

  it('suppresses header-dropdown script when site-navigation capability suppresses neutral header', () => {
    const snap = makeMultiLocaleSnapshot({
      locales: ['zh-CN', 'en'],
      localeSwitcher: 'header-dropdown',
    });
    const autoPage = {
      ...page([instance()]),
      layout: {
        ...page([instance()]).layout,
        chrome: { navigation: 'auto' as const, footer: 'neutral' as const },
      },
    };
    const snapWithPage = { ...snap, pages: [autoPage], resources: [resource()] };
    const built = buildBlock({
      id: 'wall',
      html: '<header>Custom Nav</header><div>{{#items}}<img src="{{item.image}}" alt="{{item.alt}}">{{/items}}</div>',
    });
    const navBundle: BlockRenderBundle = {
      resource: resource(),
      bundle: {
        manifest: built.manifest,
        variant: {
          ...firstVariant(built.manifest),
          capabilities: { provides: ['site-navigation'] },
        },
        html: built.files['index.html']!,
        css: built.files['style.css']!,
        files: [],
      },
    };
    const resolved = resolvePageBlocks(autoPage, snapWithPage, {
      locale: 'zh-CN',
      purpose: 'review',
      sha256Hex,
    });
    const rendered = renderBlockPage({
      page: createBlockPageView(snapWithPage, resolved),
      bundles: [navBundle],
      purpose: 'review',
      sha256Hex,
    });
    expect(rendered.ok).toBe(true);
    if (!rendered.ok) return;
    expect(rendered.value.rendered.html).not.toContain('psb-neutral-header');
    expect(rendered.value.rendered.html).not.toContain('data-psb-locale-switcher');
    expect(rendered.value.rendered.html).not.toContain('<script');
  });

  it('resolves hreflangBasePath, deduplicates locales, and falls back to index on withdrawn pages', () => {
    const chrome = renderNeutralChrome(
      {
        id: 'W1',
        kind: 'withdrawn',
        title: 'Withdrawn',
        intro: '',
        address: 'old-page',
        path: 'old-page/index.html',
        locale: 'zh-TW',
        sourceLocale: 'zh-CN',
        basePath: '/api/preview/zh-TW',
        hreflangBasePath: '/api/preview',
        siteName: 'Site',
        footer: '©',
        navigation: [],
        chrome: { navigation: 'neutral', footer: 'neutral' },
        locales: ['zh-CN', 'zh-TW', 'zh-CN', 'en'],
        localeSwitcher: 'header-dropdown',
        hreflang: [],
        resolved: {
          pageId: 'W1',
          locale: 'zh-TW',
          snapshotDigest: 'a'.repeat(64),
          blocks: [],
          dependencies: {
            entries: [],
            references: [],
            assetIds: [],
            workIds: [],
            collectionIds: [],
            fingerprints: { content: '', project: '', templates: '', renderer: '', assets: '' },
            digest: '',
          },
          diagnostics: [],
          contentReady: true,
          publishable: true,
        },
        detailFields: [],
      },
      [],
    );
    expect(chrome.needsLocaleSwitcherScript).toBe(true);
    expect(chrome.before).toContain('aria-label="語言切換"');
    expect(chrome.before).toContain('href="/api/preview/zh-CN/index.html"');
    expect(chrome.before).toContain('href="/api/preview/zh-TW/index.html"');
    expect(chrome.before).toContain('href="/api/preview/en/index.html"');
    expect(chrome.before.match(/hreflang="zh-CN"/g)).toHaveLength(1);
  });

  it('includes responsive and theme-adaptive rules in NEUTRAL_CHROME_CSS and closes dropdown on Escape/outside click', async () => {
    expect(NEUTRAL_CHROME_CSS).toContain('--psb-surface');
    expect(NEUTRAL_CHROME_CSS).toContain('--psb-ink');
    expect(NEUTRAL_CHROME_CSS).toContain('max-width:calc(100vw - 2rem)');
    expect(NEUTRAL_CHROME_CSS).toContain(':focus-visible');

    // Verify progressive enhancement script parses and handles outside click + Escape
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    let focusCount = 0;
    const summaryEl = {
      focus: () => {
        focusCount += 1;
      },
    };
    const menuEl = {
      open: true,
      contains: (target: unknown) => target === summaryEl,
      querySelector: (sel: string) => (sel === 'summary' ? summaryEl : null),
    };
    const mockDoc = {
      querySelectorAll: (sel: string) => (sel === 'details.psb-locale-menu' ? [menuEl] : []),
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.set(
          type,
          (listeners.get(type) ?? []).filter((item) => item !== fn),
        );
      },
    };

    const modUrl = `data:text/javascript;base64,${Buffer.from(LOCALE_SWITCHER_SCRIPT_SOURCE, 'utf8').toString('base64')}`;
    const mod = (await import(/* @vite-ignore */ modUrl)) as {
      initLocaleSwitcher: (doc: unknown) => () => void;
    };
    const cleanup = mod.initLocaleSwitcher(mockDoc);

    // Click inside keeps menu open
    for (const handler of listeners.get('click') ?? []) handler({ target: summaryEl });
    expect(menuEl.open).toBe(true);

    // Click outside closes menu
    for (const handler of listeners.get('click') ?? []) handler({ target: {} });
    expect(menuEl.open).toBe(false);

    // Re-open and press Escape -> closes and focuses summary
    menuEl.open = true;
    for (const handler of listeners.get('keydown') ?? []) handler({ key: 'Escape' });
    expect(menuEl.open).toBe(false);
    expect(focusCount).toBe(1);

    cleanup();
    expect(listeners.get('click')).toHaveLength(0);
    expect(listeners.get('keydown')).toHaveLength(0);
  });

  it('renders gallery header brand, active nav link without underline, and hides empty footer cleanly', () => {
    const snap = makeMultiLocaleSnapshot({ locales: ['zh-CN', 'en'] });
    const resolved = resolvePageBlocks(snap.pages[0]!, snap, {
      locale: 'zh-CN',
      sha256Hex,
    });
    const baseView = createBlockPageView(snap, resolved);
    const chrome = renderNeutralChrome(
      {
        ...baseView,
        address: 'other',
        footer: '',
        navigation: [
          { label: '作品集', address: 'other' },
          { label: '关于', address: 'about' },
        ],
      },
      [],
    );
    expect(chrome.before).toContain('<a class="psb-brand" href="index.html">');
    expect(chrome.before).toContain('<span class="psb-brand-mark" aria-hidden="true"></span>');
    expect(chrome.before).toContain(
      'class="psb-nav-link is-active" href="other/index.html" aria-current="page"',
    );
    expect(chrome.before).toContain('class="psb-nav-link" href="about/index.html"');
    expect(chrome.after).toBe('<footer class="psb-neutral-footer"></footer>');
    expect(NEUTRAL_CHROME_CSS).toContain('position:sticky');
    expect(NEUTRAL_CHROME_CSS).toContain('text-decoration:none');
    expect(NEUTRAL_CHROME_CSS).toContain('body>.psb-neutral-footer:empty{display:none}');
  });
});
