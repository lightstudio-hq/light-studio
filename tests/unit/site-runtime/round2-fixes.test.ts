import { chromium } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';

import {
  BLOCK_SCROLL_TRANSITION_SOURCE,
  LIGHTBOX_CSS,
  LIGHTBOX_SCRIPT_SOURCE,
  LOCALE_SWITCHER_SCRIPT_SOURCE,
  buildAntiTheftScriptSource,
  renderNeutralChrome,
} from '../../../packages/site-runtime/src/index.js';
import { SITE_PALETTES } from '../../../packages/templates/src/index.js';
import { applyProtectionTransform } from '../../../packages/media/src/index.js';
import { createZip, dosDateTimeOf } from '../../../packages/skill-cli/src/zip.js';
import { scanHtmlReferences } from '../../../packages/skill-cli/src/export-references.js';
import { validateDeploySyncTarget } from '../../../packages/skill-cli/src/deploy-sync/manifest.js';
import { fetchWithTimeoutAndRetry } from '../../../packages/skill-cli/src/deploy-sync/http.js';
import { sharp } from '../media/helpers/scratch.js';

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function stripExports(source: string): string {
  return source.replace(/^export /gmu, '');
}

describe('Round 2 site-runtime, media, and deploy fixes', () => {
  it('scanHtmlReferences handles invalid percent escapes without throwing and enforces multiLocale basePath', () => {
    const res = scanHtmlReferences('<a href="100%_raw.html">bad</a>', {
      locale: 'zh-CN',
      pagePath: 'index.html',
      basePath: '',
      files: new Set(['zh-CN/index.html']),
    });
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]?.kind).toBe('broken-local-link');

    const missingLocalePrefix = scanHtmlReferences(
      '<a href="/portfolio/about/index.html">about</a>',
      {
        locale: 'zh-CN',
        pagePath: 'index.html',
        basePath: '/portfolio',
        multiLocale: true,
        files: new Set(['zh-CN/about/index.html']),
      },
    );
    expect(missingLocalePrefix.findings).toHaveLength(1);
    expect(missingLocalePrefix.findings[0]?.kind).toBe('broken-local-link');

    const okLocalePrefix = scanHtmlReferences(
      '<a href="/portfolio/zh-CN/about/index.html">about</a>',
      {
        locale: 'zh-CN',
        pagePath: 'index.html',
        basePath: '/portfolio',
        multiLocale: true,
        files: new Set(['zh-CN/about/index.html']),
      },
    );
    expect(okLocalePrefix.findings).toHaveLength(0);
  });

  it('createZip writes POSIX forward slashes and validateDeploySyncTarget normalizes OSS prefix backslashes', () => {
    const { dosDate, dosTime } = dosDateTimeOf(new Date('2026-01-01T00:00:00Z'));
    const zip = createZip([
      { name: 'zh-CN\\index.html', data: new TextEncoder().encode('ok'), dosDate, dosTime },
    ]);
    const rawText = Buffer.from(zip.bytes).toString('latin1');
    expect(rawText).toContain('zh-CN/index.html');
    expect(rawText).not.toContain('zh-CN\\index.html');

    const validated = validateDeploySyncTarget({
      platform: 'alibaba-oss',
      region: 'cn-hangzhou',
      bucket: 'my-bucket',
      prefix: '\\gallery\\2025\\',
    });
    expect(validated.ok).toBe(true);
    if (validated.ok && validated.target.platform === 'alibaba-oss') {
      expect(validated.target.prefix).toBe('gallery/2025');
    }
  });

  it('locale dropdown avoids role="list" with bare anchors and paper palette meets WCAG AA contrast', () => {
    const rendered = renderNeutralChrome(
      {
        locale: 'zh-CN',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN', 'en'],
        localeSwitcher: 'header-dropdown',
        path: 'index.html',
        basePath: '',
        siteName: '光影样站',
        title: '首页',
        intro: '',
        kind: 'formal',
        navigation: [],
        hreflang: [
          { locale: 'zh-CN', address: 'index' },
          { locale: 'en', address: 'index' },
        ],
        footer: '',
        resolved: { blocks: [] },
      } as never,
      [],
    );
    expect(rendered.before).not.toContain('role="list"');
    expect(rendered.before).toContain('class="psb-locale-popover" role="navigation"');

    const paper = SITE_PALETTES.find((p) => p.id === 'paper');
    expect(paper).toBeDefined();
    expect(contrastRatio(paper!.accent, paper!.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(paper!.accent, paper!.bgAlt)).toBeGreaterThanOrEqual(4.5);
  });

  it('Chromium: lightbox photo click keeps open, dblclick zooms 2x, keyboard Enter opens, bfcache preserves listeners, and scroll-transitions are monotonic', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      const svgBody =
        '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#446"/></svg>';
      await page.route('https://example.local/photo.svg', async (route) => {
        await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgBody });
      });
      await page.route('https://example.local/', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: `<!doctype html><html><head><style>
            body { margin: 0; }
            section { height: 1000px; }
            ${LIGHTBOX_CSS}
          </style></head><body>
            <details class="psb-locale-menu" open><summary>简</summary></details>
            <section id="s1" data-psb-lightbox="1"><figure><img id="photo" src="photo.svg" data-psb-lb-src="photo.svg" alt="Alpine" style="width:300px;height:200px"></figure></section>
            <section id="s2" data-scroll-transition="stack-cover" style="background:#222"></section>
            <script type="module">${stripExports(LIGHTBOX_SCRIPT_SOURCE)}</script>
            <script type="module">${stripExports(LOCALE_SWITCHER_SCRIPT_SOURCE)}</script>
            <script type="module">${stripExports(buildAntiTheftScriptSource({ enabled: true, disableContextMenu: true, disableDrag: true }))}</script>
            <script type="module">${stripExports(BLOCK_SCROLL_TRANSITION_SOURCE)}</script>
          </body></html>`,
        });
      });
      await page.goto('https://example.local/');

      // Wait for modules to initialize
      await page.waitForFunction(
        () => document.getElementById('photo')?.getAttribute('tabindex') === '0',
      );
      expect(await page.getAttribute('#photo', 'role')).toBe('button');

      // Single click opens lightbox; clicking photo keeps it open; dblclick zooms 2x
      await page.click('#photo');
      await page.waitForSelector('.psb-lb-overlay.is-open');
      const imgBox = await page.locator('.psb-lb-img').boundingBox();
      expect(imgBox).not.toBeNull();
      await page.mouse.click(imgBox!.x + imgBox!.width / 2, imgBox!.y + imgBox!.height / 2);
      expect(await page.locator('.psb-lb-overlay').count()).toBe(1);

      await page.mouse.dblclick(imgBox!.x + imgBox!.width / 2, imgBox!.y + imgBox!.height / 2);
      expect(await page.locator('.psb-lb-overlay').count()).toBe(1);
      expect(await page.getAttribute('.psb-lb-stage', 'data-zoomed')).toBe('true');

      // Simulate bfcache persisted pagehide -> lightbox closes cleanly, listeners stay active
      const bfcacheCheck = await page.evaluate(() => {
        const ph = new PageTransitionEvent('pagehide', { persisted: true });
        window.dispatchEvent(ph);
        const lbClosed = document.querySelector('.psb-lb-overlay') === null;
        const menu = document.querySelector('details')!;
        const menuClosed = !menu.open;
        menu.open = true;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        const menuEscWorks = !menu.open;
        const img = document.getElementById('photo')!;
        const ctxEv = new Event('contextmenu', { bubbles: true, cancelable: true });
        img.dispatchEvent(ctxEv);
        img.focus();
        img.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        const enterReopened = document.querySelector('.psb-lb-overlay') !== null;
        return {
          lbClosed,
          menuClosed,
          menuEscWorks,
          antiTheftKept: ctxEv.defaultPrevented,
          enterReopened,
        };
      });
      expect(bfcacheCheck).toEqual({
        lbClosed: true,
        menuClosed: true,
        menuEscWorks: true,
        antiTheftKept: true,
        enterReopened: true,
      });

      // Scroll transitions monotonicity
      await page.keyboard.press('Escape');
      const opacities: number[] = [];
      for (const y of [200, 400, 600, 800, 1000]) {
        await page.evaluate((scrollY) => {
          window.scrollTo(0, scrollY);
          window.dispatchEvent(new Event('scroll'));
        }, y);
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const op = await page.evaluate(() =>
          Number(document.getElementById('s2')!.style.opacity || '1'),
        );
        opacities.push(op);
      }
      for (let i = 1; i < opacities.length; i += 1) {
        expect(opacities[i]!).toBeGreaterThanOrEqual(opacities[i - 1]!);
      }
      expect(opacities.at(-1)).toBe(1);
    } finally {
      await browser.close();
    }
  }, 30_000);

  it('fetchWithTimeoutAndRetry retries HTTP 503 and surfaces timeout errors', async () => {
    let calls = 0;
    const flakyFetch = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(new Response('busy', { status: 503 }));
      return Promise.resolve(new Response('ok', { status: 200 }));
    });
    const okRes = await fetchWithTimeoutAndRetry(
      flakyFetch,
      'https://example.com',
      { method: 'GET' },
      { timeoutMs: 2000, retryBaseMs: 1 },
    );
    expect(okRes.status).toBe(200);
    expect(calls).toBe(2);

    const hangingFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(
              init?.signal?.reason instanceof Error
                ? init.signal.reason
                : new Error('TimeoutError'),
            );
          });
        }),
    );
    await expect(
      fetchWithTimeoutAndRetry(
        hangingFetch as unknown as typeof fetch,
        'https://example.com',
        { method: 'GET' },
        { timeoutMs: 25, retryBaseMs: 1 },
      ),
    ).rejects.toThrow();
  });

  it('EXIF frame renders cleanly at 960px with full metadata without crashing', async () => {
    const base = await sharp({
      create: { width: 960, height: 640, channels: 3, background: { r: 20, g: 30, b: 40 } },
    })
      .png()
      .toBuffer();
    const out = await applyProtectionTransform(base, 960, 640, {
      exifFrame: {
        enabled: true,
        theme: 'paper',
        meta: {
          title: 'Alpine Morning Above The Sea Of Clouds',
          author: 'Photographer Zhang San',
          camera: 'Fujifilm GFX100S',
          lens: 'GF45-100mmF4 R LM OIS WR',
          focalLength: '55mm',
          aperture: 'f/5.6',
          shutter: '1/250s',
          iso: 160,
        },
      },
    });
    const meta = await out.pipeline.metadata();
    expect(out.width).toBe(960);
    expect(out.height).toBeGreaterThan(640);
    expect(meta.width ?? out.width).toBe(960);
  });
});
