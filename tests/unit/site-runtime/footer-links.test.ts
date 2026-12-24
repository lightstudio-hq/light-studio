import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createBlockPageView, resolvePageBlocks } from '../../../packages/compose/src/index.js';
import {
  FooterLinkItemSchema,
  MAX_FOOTER_LINK_LABEL_LENGTH,
  MAX_SITE_FOOTER_LINKS,
  ProjectV2Schema,
  SiteV2Schema,
  type FooterLinkItem,
  type LocaleSwitcherMode,
} from '../../../packages/core-schema/src/index.js';
import {
  NEUTRAL_CHROME_CSS,
  renderBlockPage,
  renderNeutralChrome,
} from '../../../packages/site-runtime/src/index.js';
import { hash, page, snapshot as baseSnapshot } from '../compose/block-helpers.js';

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function makeSnapshot(options?: {
  locales?: string[];
  footer?: Record<string, string>;
  footerLinks?: FooterLinkItem[];
  localeSwitcher?: LocaleSwitcherMode;
}) {
  const locales = options?.locales ?? ['zh-CN', 'en'];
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
        footer: options?.footer ?? { 'zh-CN': '© 2026 光影工坊', en: '© 2026 Light Studio' },
        ...(options?.footerLinks === undefined ? {} : { footerLinks: options.footerLinks }),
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

describe('ADR-0122 site.footerLinks schema validation', () => {
  it('accepts valid multi-locale links with optional police-badge and stays backward-compatible when omitted', () => {
    const legacyV2 = SiteV2Schema.safeParse({
      name: 'Light Studio',
      author: 'Owner',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN', 'en'],
      styleFamily: null,
      favicon: null,
      footer: { 'zh-CN': '© 2026' },
      basePath: '',
    });
    expect(legacyV2.success).toBe(true);

    const withLinks = ProjectV2Schema.safeParse({
      schemaVersion: 2,
      site: {
        name: 'Light Studio',
        author: 'Owner',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN', 'en'],
        styleFamily: null,
        favicon: null,
        footer: { 'zh-CN': '© 2026' },
        footerLinks: [
          {
            label: { 'zh-CN': '京ICP备2026000001号-1' },
            url: 'https://beian.miit.gov.cn/',
          },
          {
            label: { 'zh-CN': '京公网安备 11010002000001号' },
            url: 'https://beian.mps.gov.cn/#/query/webSearch?code=11010002000001',
            icon: 'police-badge',
          },
          {
            label: { 'zh-CN': '联系邮箱', en: 'Email' },
            url: 'mailto:hello@example.com',
            icon: 'none',
          },
          {
            label: { 'zh-CN': '电话' },
            url: 'tel:+8613800138000',
          },
        ],
        basePath: '',
      },
      settings: { params: { enabled: true } },
      navigation: [],
      addresses: { 'zh-CN': {}, en: {} },
    });
    expect(withLinks.success).toBe(true);
  });

  it('rejects unsafe URLs, blank labels, oversize labels, >12 links, and unknown fields', () => {
    for (const badUrl of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'https://example.com/has space',
      '',
    ]) {
      expect(
        FooterLinkItemSchema.safeParse({
          label: { 'zh-CN': 'Test' },
          url: badUrl,
        }).success,
        `should reject ${badUrl}`,
      ).toBe(false);
    }

    expect(
      FooterLinkItemSchema.safeParse({
        label: { 'zh-CN': '   ', en: '' },
        url: 'https://example.com',
      }).success,
    ).toBe(false);

    expect(
      FooterLinkItemSchema.safeParse({
        label: { 'zh-CN': 'a'.repeat(MAX_FOOTER_LINK_LABEL_LENGTH + 1) },
        url: 'https://example.com',
      }).success,
    ).toBe(false);

    expect(
      FooterLinkItemSchema.safeParse({
        label: { 'zh-CN': 'Test' },
        url: 'https://example.com',
        icon: 'custom-icon',
      }).success,
    ).toBe(false);

    expect(
      FooterLinkItemSchema.safeParse({
        label: { 'zh-CN': 'Test' },
        url: 'https://example.com',
        extra: true,
      }).success,
    ).toBe(false);

    const tooMany = Array.from({ length: MAX_SITE_FOOTER_LINKS + 1 }, (_, i) => ({
      label: { 'zh-CN': `Link ${String(i)}` },
      url: `https://example.com/${String(i)}`,
    }));
    expect(
      SiteV2Schema.safeParse({
        name: 'Light Studio',
        author: 'Owner',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN'],
        styleFamily: null,
        favicon: null,
        footer: {},
        footerLinks: tooMany,
        basePath: '',
      }).success,
    ).toBe(false);
  });
});

describe('ADR-0122 compose digest & site-runtime footerLinks rendering', () => {
  it('keeps DOM and build dependency digest identical when footerLinks is omitted or empty', () => {
    const snapOmitted = makeSnapshot();
    const snapEmpty = makeSnapshot({ footerLinks: [] });

    const resOmitted = resolvePageBlocks(snapOmitted.pages[0]!, snapOmitted, {
      locale: 'zh-CN',
      sha256Hex,
    });
    const resEmpty = resolvePageBlocks(snapEmpty.pages[0]!, snapEmpty, {
      locale: 'zh-CN',
      sha256Hex,
    });
    expect(resOmitted.dependencies.digest).toBe(resEmpty.dependencies.digest);
    expect(
      resOmitted.dependencies.entries.some((entry) => entry.path === 'project/footerLinks'),
    ).toBe(false);

    const viewOmitted = createBlockPageView(snapOmitted, resOmitted);
    const chrome = renderNeutralChrome(viewOmitted, []);
    expect(viewOmitted.footerLinks).toBeUndefined();
    expect(chrome.after).toBe(
      '<footer class="psb-neutral-footer"><p class="psb-footer-copy">© 2026 光影工坊</p></footer>',
    );
  });

  it('invalidates dependency digest when footerLinks changes and falls back to sourceLocale for missing translations', () => {
    const links: FooterLinkItem[] = [
      {
        label: { 'zh-CN': '京ICP备2026000001号-1' },
        url: 'https://beian.miit.gov.cn/',
      },
      {
        label: { 'zh-CN': '京公网安备 11010002000001号' },
        url: 'https://beian.mps.gov.cn/#/query/webSearch?code=11010002000001',
        icon: 'police-badge',
      },
      {
        label: { 'zh-CN': '隐私政策', en: 'Privacy & <Terms>' },
        url: 'mailto:hello@example.com',
      },
    ];
    const snapBase = makeSnapshot({ locales: ['zh-CN', 'en'], localeSwitcher: 'footer' });
    const snapWithLinks = makeSnapshot({
      locales: ['zh-CN', 'en'],
      localeSwitcher: 'footer',
      footerLinks: links,
    });

    const resBase = resolvePageBlocks(snapBase.pages[0]!, snapBase, { locale: 'en', sha256Hex });
    const resLinks = resolvePageBlocks(snapWithLinks.pages[0]!, snapWithLinks, {
      locale: 'en',
      sha256Hex,
    });
    expect(resLinks.dependencies.digest).not.toBe(resBase.dependencies.digest);
    expect(
      resLinks.dependencies.entries.some((entry) => entry.path === 'project/footerLinks'),
    ).toBe(true);

    const viewEn = createBlockPageView(snapWithLinks, resLinks);
    expect(viewEn.footerLinks).toEqual([
      { label: '京ICP备2026000001号-1', url: 'https://beian.miit.gov.cn/', icon: 'none' },
      {
        label: '京公网安备 11010002000001号',
        url: 'https://beian.mps.gov.cn/#/query/webSearch?code=11010002000001',
        icon: 'police-badge',
      },
      { label: 'Privacy & <Terms>', url: 'mailto:hello@example.com', icon: 'none' },
    ]);

    const rendered = renderBlockPage({
      page: viewEn,
      bundles: [],
      purpose: 'production',
      sha256Hex,
    });
    expect(rendered.ok).toBe(true);
    if (!rendered.ok) return;

    const html = rendered.value.rendered.html;
    // Strict CSP preserved: zero inline scripts, zero external image requests, zero data: URIs
    expect(html).toContain('img-src &#39;self&#39;');
    expect(html).toContain('script-src &#39;self&#39;');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('data:image/');

    // Neutral footer wraps copy + links in .psb-footer-main and keeps footer locale switcher intact
    expect(html).toContain('<div class="psb-footer-main">');
    expect(html).toContain('<ul class="psb-footer-links">');
    expect(html).toContain('data-psb-locale-switcher="footer"');

    // http(s) links get target="_blank" rel="noopener noreferrer"
    expect(html).toContain(
      'href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer"',
    );
    expect(html).toContain(
      'href="https://beian.mps.gov.cn/#/query/webSearch?code=11010002000001" target="_blank" rel="noopener noreferrer"',
    );
    // Inline offline police badge SVG rendered once
    expect(html.split('class="psb-footer-badge"').length - 1).toBe(1);

    // mailto: link does NOT get target="_blank" and HTML characters are escaped
    expect(html).toContain(
      '<a class="psb-footer-link" href="mailto:hello@example.com"><span>Privacy &amp; &lt;Terms&gt;</span></a>',
    );
    expect(NEUTRAL_CHROME_CSS).toContain('.psb-footer-links');
    expect(NEUTRAL_CHROME_CSS).toContain('.psb-footer-badge');
  });

  it('renders footerLinks even when plain footer copyright text is empty, and stays hidden when suppressed by custom site-footer block', () => {
    const snap = makeSnapshot({
      locales: ['zh-CN'],
      footer: {},
      footerLinks: [
        { label: { 'zh-CN': '京ICP备2026000001号' }, url: 'https://beian.miit.gov.cn/' },
      ],
    });
    const resolved = resolvePageBlocks(snap.pages[0]!, snap, { locale: 'zh-CN', sha256Hex });
    const view = createBlockPageView(snap, resolved);

    const normal = renderNeutralChrome(view, []);
    expect(normal.after).toContain('<ul class="psb-footer-links">');
    expect(normal.after).not.toContain('psb-footer-copy');

    const suppressed = renderNeutralChrome(view, ['site-footer']);
    expect(suppressed.after).toBe('');
  });
});
