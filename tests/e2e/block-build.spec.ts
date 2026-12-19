import { SiteManifestV2Schema } from '../../packages/core-schema/src/index.js';
import type { EnhancementApi } from '../support/enhancement-types.js';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blockBrowserFixture } from '../support/block-browser.js';

let fixture: Awaited<ReturnType<typeof blockBrowserFixture>>;
test.beforeAll(async () => {
  fixture = await blockBrowserFixture('s5-browser');
});
test.afterAll(async () => {
  await fixture?.close();
});

test('real v2 SSR, per-page local resources and no-JS reading', async ({ browser, request }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(fixture.origin + '/photos/zh-CN/index.html');
  await expect(page.locator('main [data-block-instance]')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Synthetic mechanism' })).toHaveCount(3);
  await expect(page.locator('main img')).toHaveCount(3);
  const ids = await page
    .locator('[id]')
    .evaluateAll((elements) => elements.map((element) => element.id));
  expect(new Set(ids).size).toBe(ids.length);
  const isolation = await page
    .locator('main [data-block-instance] > .card')
    .evaluateAll((elements) =>
      elements.map((element) => ({
        animation: getComputedStyle(element).animationName,
        color: getComputedStyle(element).color,
        label: element.getAttribute('aria-labelledby'),
        reference: element.querySelector('rect[clip-path]')?.getAttribute('clip-path'),
      })),
    );
  expect(new Set(isolation.map((item) => item.animation)).size).toBe(3);
  expect(new Set(isolation.map((item) => item.label)).size).toBe(3);
  expect(new Set(isolation.map((item) => item.reference)).size).toBe(3);
  expect(isolation.every((item) => item.color === 'rgb(34, 34, 34)')).toBe(true);
  expect(
    await page.locator('header').evaluate((element) => getComputedStyle(element).backgroundColor),
  ).not.toBe('rgb(238, 238, 238)');
  expect(requests.every((url) => url.startsWith(fixture.origin))).toBe(true);
  const manifest = SiteManifestV2Schema.parse(
    JSON.parse(
      await readFile(join(fixture.root, 'dist/zh-CN/site-manifest.json'), 'utf8'),
    ) as unknown,
  );
  for (const resource of manifest.resources) {
    const response = await request.get(fixture.origin + '/photos/' + resource.path);
    expect(response.status(), resource.path).toBe(200);
    expect(response.headers()['content-type']).toContain(
      resource.kind === 'style'
        ? 'text/css'
        : resource.kind === 'image'
          ? 'image/'
          : resource.kind === 'font'
            ? 'font/'
            : 'javascript',
    );
  }
  for (const link of await page
    .locator('link[rel=alternate]')
    .evaluateAll((elements) => elements.map((element) => (element as HTMLLinkElement).href)))
    expect((await request.get(link)).status()).toBe(200);
  await page.goto(fixture.origin + '/photos/en/index.html');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await context.close();
});

test('enhancement errors preserve SSR, deduplicate modules and clean pending init once', async ({
  page,
  request,
}) => {
  await page.goto(fixture.origin + '/photos/zh-CN/index.html');
  const enhanced = await blockBrowserFixture('s5-browser-enhanced', 'enhanced');
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(enhanced.origin + '/photos/zh-CN/index.html');
    await expect(page.locator('[data-enhancement=failed]')).toHaveCount(2);
    await expect(page.locator('[data-test-ready=true]')).toHaveCount(1);
    await expect(page.locator('[data-motion=true]')).toHaveCount(1);
    await expect(page.locator('[data-block-instance]').first()).toBeVisible();
    expect(
      await page.evaluate(() => ({
        loads: (globalThis as unknown as { s5Loads: number }).s5Loads,
        inits: (globalThis as unknown as { s5Inits: number }).s5Inits,
      })),
    ).toEqual({ loads: 1, inits: 3 });
    const manifest = SiteManifestV2Schema.parse(
      JSON.parse(
        await readFile(join(enhanced.directory, 'zh-CN/site-manifest.json'), 'utf8'),
      ) as unknown,
    );
    for (const resource of manifest.resources) {
      const response = await request.get(enhanced.origin + '/photos/' + resource.path);
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toContain(
        resource.kind === 'font'
          ? 'font/'
          : resource.kind === 'script'
            ? 'javascript'
            : resource.kind === 'style'
              ? 'text/css'
              : 'image/',
      );
    }
    const url = enhanced.origin + '/photos/' + enhanced.entry.ENHANCEMENT_RUNTIME_PATH;
    await page.evaluate(async (url) => {
      const { createEnhancementController } = (await import(url)) as EnhancementApi;
      const roots = [...document.querySelectorAll('[data-block-instance]')] as HTMLElement[];
      if (!roots[0] || !roots[1] || !roots[2]) throw Error('three roots required');
      const baseline = roots.map((root) => root.textContent);
      let loads = 0;
      let cleaned = 0;
      let finish: ((value: () => void) => void) | undefined;
      let began: (() => void) | undefined;
      const started = new Promise<void>((resolve) => {
        began = resolve;
      });
      const controller = createEnhancementController({
        errorMessage: 'enhancement unavailable',
        reducedMotion: false,
        load: (id: string) => {
          loads++;
          return {
            init: ({ root }: { root: HTMLElement }) => {
              if (id === 'sync') {
                root.replaceChildren();
                throw new Error('sync');
              }
              if (id === 'async') return Promise.reject(new Error('async'));
              if (id === 'pending')
                return new Promise((resolve) => {
                  finish = resolve;
                  began?.();
                });
              root.dataset.testReady = 'yes';
              return () => {
                cleaned++;
                throw new Error('cleanup');
              };
            },
          };
        },
      });
      await Promise.all([
        controller.mount({ root: roots[0], module: 'sync' }),
        controller.mount({ root: roots[1], module: 'async' }),
        controller.mount({ root: roots[2], module: 'good' }),
      ]);
      if (roots.some((root, index) => !root.textContent?.includes(baseline[index] ?? '')))
        throw new Error('SSR lost');
      await controller.mount({ root: roots[2], module: 'good' });
      if (loads !== 3) throw new Error('duplicate init');
      await controller.unmount(roots[2]);
      await controller.unmount(roots[2]);
      if (cleaned !== 1) throw new Error('cleanup repeated');
      const pending = controller.mount({ root: roots[2], module: 'pending' });
      await started;
      const unmount = controller.unmount(roots[2]);
      finish?.(() => {
        cleaned++;
      });
      await pending;
      await unmount;
      if (Number(cleaned) !== 2) throw new Error('pending cleanup wrong');
      await controller.dispose();
      let motionLoaded = false;
      const reduced = createEnhancementController({
        errorMessage: 'failed',
        reducedMotion: true,
        load: () => {
          motionLoaded = true;
        },
      });
      await reduced.mount({ root: roots[2], module: 'motion', motion: true });
      if (motionLoaded) throw new Error('motion executed');
    }, url);
    const fonts = manifest.resources.filter((file: { kind: string }) => file.kind === 'font');
    expect(fonts).toHaveLength(1);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(
      await page.evaluate(() =>
        document.fonts.check('16px "i-01JD8Q2W3X4Y5Z6A7B8C9D0F03-S5 Test"', 'A'),
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() =>
        [...document.fonts]
          .filter((font) => font.family.includes('F03-S5 Test'))
          .map((font) => font.status),
      ),
    ).toContain('loaded');
  } finally {
    await enhanced.close();
  }
  await expect(page.locator('main [data-block-instance]')).toHaveCount(3);
});

test('rebuilds changed bindings, reversed order and distinct automatic detail contexts', async ({
  page,
}) => {
  await fixture.entry.rebuildWithChangedBindings(fixture.root);
  await page.goto(fixture.origin + '/photos/zh-CN/index.html');
  expect(
    await page
      .locator('main > [data-block-instance]')
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-block-instance')),
      ),
  ).toEqual([
    '01JD8Q2W3X4Y5Z6A7B8C9D0F03',
    '01JD8Q2W3X4Y5Z6A7B8C9D0F02',
    '01JD8Q2W3X4Y5Z6A7B8C9D0F01',
  ]);
  await expect(page.locator('main figcaption')).toHaveText([
    '第一张照片',
    'Second binding',
    '第一张照片',
  ]);
  await page.goto(fixture.origin + '/photos/zh-CN/second/');
  await expect(page.locator('h1')).toHaveText('Second binding');
  await page.goto(fixture.origin + '/photos/zh-CN/morning/');
  await expect(page.locator('h1')).toHaveText('第一张照片');
});

test('renders neutral states and moved history from a real isolated v2 write', async ({
  page,
  request,
}) => {
  const states = await blockBrowserFixture('s5-browser-states', 'states');
  try {
    for (const [path, state] of [
      ['new/', 'empty'],
      ['zero/', 'empty'],
      ['short/', 'invalid'],
      ['confirmed/', 'insufficient'],
      ['invalid/', 'invalid'],
      ['withdrawn/', 'withdrawn'],
      ['index/index.html', 'moved'],
    ]) {
      await page.goto(states.origin + '/photos/zh-CN/' + path);
      await expect(page.locator('[data-neutral-state=' + state + ']')).toHaveCount(1);
      await expect(page.locator('main')).toHaveCount(1);
      await expect(page.locator('main img')).toHaveCount(0);
      expect(await page.content()).not.toContain('assets/originals');
    }
    const link = await page.getByRole('link', { name: '前往新地址' }).getAttribute('href');
    expect(link).toBe('/photos/zh-CN/new/index.html');
    expect((await request.get(states.origin + link)).status()).toBe(200);
  } finally {
    await states.close();
  }
});

/* ────────────────────────────────────────────────────────────────────────────
 * W16 S7 性价比阶段 D 写域：无 JS 全页可读闭包。
 * 独立夹具 + 独立 context，放在文件末尾：不共享本文件第 3 条用例会重建的 `fixture`。
 * ──────────────────────────────────────────────────────────────────────────── */
test('D-E2E-04 renders a complete readable no-JS closure over every production page', async ({
  browser,
}) => {
  const nojs = await blockBrowserFixture('s7-cost-nojs');
  let imageTotal = 0;
  try {
    const manifest = SiteManifestV2Schema.parse(
      JSON.parse(
        await readFile(join(nojs.root, 'dist/zh-CN/site-manifest.json'), 'utf8'),
      ) as unknown,
    );
    expect(manifest.purpose).toBe('production');
    expect(manifest.pages.length).toBeGreaterThan(0);
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      for (const entry of manifest.pages) {
        await page.goto(nojs.origin + '/photos/' + entry.path);
        await expect(page.locator('main'), entry.path).toHaveCount(1);
        // 无脚本时不应残留任何增强标记：内容必须完全来自 SSR。
        await expect(page.locator('[data-enhancement]'), entry.path).toHaveCount(0);
        expect(await page.content(), entry.path).not.toMatch(/\{\{|\}\}/);
        const targets = await page.locator('[href], [src]').evaluateAll((elements) =>
          elements.map((element) => ({
            tag: element.tagName.toLowerCase(),
            value: element.getAttribute(element.hasAttribute('href') ? 'href' : 'src') ?? '',
          })),
        );
        expect(targets.length, entry.path).toBeGreaterThan(0);
        for (const target of targets) {
          if (target.value.startsWith('#')) continue;
          expect(target.value, entry.path + ' ' + target.tag).toMatch(/^\/photos\//);
        }
        const decoded = await page.evaluate(() =>
          [...document.images].map((image) => image.complete && image.naturalWidth > 0),
        );
        expect(
          decoded.every((ready) => ready),
          entry.path,
        ).toBe(true);
        imageTotal += decoded.length;
      }
    } finally {
      await context.close();
    }
  } finally {
    await nojs.close();
  }
  expect(imageTotal).toBeGreaterThan(0);
});
