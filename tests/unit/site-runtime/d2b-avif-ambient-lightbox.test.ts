import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import { createBlockPageView, resolvePageBlocks } from '../../../packages/compose/src/index.js';
import type {
  Asset,
  AssetArtifactFile,
  BlockInstance,
  BlockResourceView,
  BlockSourceSnapshot,
  PageV2,
  ProjectV2,
  SeriesWork,
} from '../../../packages/core-schema/src/index.js';
import {
  LIGHTBOX_CSS,
  LIGHTBOX_SCRIPT_SOURCE,
  renderBlock,
  renderBlockPage,
  type BlockRenderBundle,
} from '../../../packages/site-runtime/src/index.js';
import type { BlockBundle } from '../../../packages/templates/src/block-load.js';
import { blockResourceView } from '../../../packages/templates/src/index.js';

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const FAMILY_DIGEST = 'b'.repeat(64);
const ASSET_A_ID = '01JD8Q2W3X4Y5Z6A7B8C9DA001';
const ASSET_B_ID = '01JD8Q2W3X4Y5Z6A7B8C9DA002';
const ASSET_C_ID = '01JD8Q2W3X4Y5Z6A7B8C9DA003';
const SERIES_ID = '01JD8Q2W3X4Y5Z6A7B8C9DS001';
const PAGE_HOME_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const PAGE_DETAIL_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP002';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'c'.repeat(64);
const SHA_C = 'd'.repeat(64);

function makeDualFiles(sha: string, includeAvif = true): AssetArtifactFile[] {
  const prefix = sha.slice(0, 12);
  const widths = [480, 960, 1440, 2400];
  const out: AssetArtifactFile[] = [];
  for (const w of widths) {
    if (includeAvif) {
      out.push({
        path: `assets/${prefix}-${String(w)}.avif`,
        w,
        format: 'avif',
        bytes: w * 10,
        sha256: sha,
      });
    }
    out.push({
      path: `assets/${prefix}-${String(w)}.webp`,
      w,
      format: 'webp',
      bytes: w * 14,
      sha256: sha,
    });
  }
  return out;
}

function makeBundle(options: {
  id: string;
  html: string;
  css?: string;
  inputs?: BlockBundle['manifest']['inputs'];
  defaultClickAction?: BlockBundle['variant']['defaultClickAction'];
  script?: string;
}): BlockRenderBundle {
  const css = options.css ?? `.${options.id} { display: grid; }`;
  const htmlSha = sha256Hex(Buffer.from(options.html, 'utf8'));
  const cssSha = sha256Hex(Buffer.from(css, 'utf8'));
  const scriptSha =
    options.script === undefined ? undefined : sha256Hex(Buffer.from(options.script, 'utf8'));
  const variant: BlockBundle['variant'] = {
    id: 'default',
    name: { 'zh-CN': options.id, en: options.id },
    ...(options.defaultClickAction === undefined
      ? {}
      : { defaultClickAction: options.defaultClickAction }),
    files: {
      html: { path: 'index.html', sha256: htmlSha, bytes: Buffer.byteLength(options.html) },
      css: { path: 'style.css', sha256: cssSha, bytes: Buffer.byteLength(css) },
      ...(scriptSha === undefined || options.script === undefined
        ? {}
        : {
            script: {
              path: 'script.mjs',
              sha256: scriptSha,
              bytes: Buffer.byteLength(options.script),
            },
          }),
    },
  };
  const bundle: BlockBundle = {
    manifest: {
      manifestVersion: 1,
      renderContractVersion: 4,
      id: options.id,
      version: '1.0.0',
      styleFamilyId: 'd2b-family',
      familyVersion: '1.0.0',
      name: { 'zh-CN': options.id, en: options.id },
      category: 'gallery',
      provenance: { status: 'approved', archiveBatch: 'd2b-test' },
      pageKinds: ['home', 'gallery', 'custom', 'detail-preset'],
      inputs: options.inputs ?? [
        {
          name: 'items',
          type: 'works',
          required: true,
          role: 'content',
          localizable: true,
          expand: 'members',
        },
      ],
      fonts: [],
      variants: [variant],
      digest: FAMILY_DIGEST,
    },
    variant,
    html: options.html,
    css,
    ...(options.script === undefined ? {} : { script: options.script }),
    files: [
      { path: 'index.html', sha256: htmlSha, bytes: Buffer.byteLength(options.html) },
      { path: 'style.css', sha256: cssSha, bytes: Buffer.byteLength(css) },
      ...(scriptSha === undefined || options.script === undefined
        ? []
        : [
            {
              path: 'script.mjs',
              sha256: scriptSha,
              bytes: Buffer.byteLength(options.script),
            },
          ]),
    ],
  };
  const resource: BlockResourceView = blockResourceView(bundle, {
    adapterVersion: 'native',
    familyDigest: FAMILY_DIGEST,
    admission: 'production-approved',
  });
  return {
    bundle,
    resource,
    ...(options.script === undefined || scriptSha === undefined
      ? {}
      : {
          enhancement: {
            source: options.script,
            sha256: scriptSha,
            admission: 'host-reviewed',
            motion: false,
          },
        }),
  };
}

function makeFixture(overrides?: {
  defaultLightbox?: boolean;
  includeAvifForB?: boolean;
  blocks?: BlockInstance[];
  pageKind?: PageV2['kind'];
  resources?: readonly BlockResourceView[];
  rotationA?: 0 | 90 | 180 | 270;
  focalA?: { readonly x: number; readonly y: number };
  ambientA?: { readonly top: string; readonly bottom: string };
}) {
  const exifWithGps = {
    capturedAt: '2026-11-01T08:30:00.000Z',
    camera: 'Leica M11',
    lens: 'Summilux-M 35 f/1.4 ASPH.',
    focalLength: '35mm',
    aperture: 'f/2',
    shutter: '1/1000s',
    iso: 64,
    location: { lat: 35.6762, lon: 139.6503 },
    readOk: true,
  };

  const assetA: Asset = {
    id: ASSET_A_ID,
    sha256: SHA_A,
    bytes: 8192,
    mime: 'image/jpeg',
    width: 2400,
    height: 1600,
    rotation: overrides?.rotationA ?? 90,
    focalPoint: overrides?.focalA ?? { x: 0.25, y: 0.35 },
    ambientColors: overrides?.ambientA ?? { top: '#2A3B4C', bottom: '#101820' },
    originalPath: `assets/originals/${SHA_A}.jpg`,
    importedAt: '2026-11-01T00:00:00.000Z',
    title: '东京晨光',
    text: { 'zh-CN': '雨后清晨的第一束侧逆光。', en: 'First morning sidelight after rain.' },
    locationName: { 'zh-CN': '东京代官山', en: 'Daikanyama, Tokyo' },
    exif: exifWithGps,
    params: [],
  };

  const assetB: Asset = {
    id: ASSET_B_ID,
    sha256: SHA_B,
    bytes: 6144,
    mime: 'image/jpeg',
    width: 2000,
    height: 1500,
    focalPoint: { x: 0.5, y: 0.5 },
    ambientColors: { top: '#3c3630', bottom: '#1a1714' },
    originalPath: `assets/originals/${SHA_B}.jpg`,
    importedAt: '2026-11-01T00:00:00.000Z',
    title: '街角暗影',
    text: { 'zh-CN': '静谧石阶与树影。', en: 'Quiet stone steps and shadow.' },
    exif: null,
    params: [],
  };

  const assetC: Asset = {
    id: ASSET_C_ID,
    sha256: SHA_C,
    bytes: 5120,
    mime: 'image/jpeg',
    width: 1800,
    height: 1200,
    originalPath: `assets/originals/${SHA_C}.jpg`,
    importedAt: '2026-11-01T00:00:00.000Z',
    title: '夜幕银盐',
    text: { 'zh-CN': '终章长曝光。', en: 'Final long exposure.' },
    exif: null,
    params: [],
  };

  const series: SeriesWork = {
    id: SERIES_ID,
    kind: 'series',
    title: '冬日光影录',
    text: { 'zh-CN': '城市光影三部曲', en: 'Urban light trilogy' },
    members: [ASSET_A_ID, ASSET_B_ID, ASSET_C_ID],
    coverAssetId: ASSET_A_ID,
    sceneNotes: {},
    customFields: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    withdrawn: false,
  };

  const project: ProjectV2 = {
    schemaVersion: 2,
    site: {
      name: 'D2B Verification Studio',
      author: 'Light Studio',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN', 'en'],
      styleFamily: { id: 'd2b-family', version: '1.0.0', digest: FAMILY_DIGEST },
      favicon: null,
      footer: {},
      basePath: '',
    },
    navigation: [],
    addresses: {
      'zh-CN': {
        [PAGE_HOME_ID]: 'index',
        [PAGE_DETAIL_ID]: 'works/winter-light',
        [SERIES_ID]: 'works/winter-light',
      },
      en: {
        [PAGE_HOME_ID]: 'index',
        [PAGE_DETAIL_ID]: 'works/winter-light',
        [SERIES_ID]: 'works/winter-light',
      },
    },
    settings: {
      params: { enabled: true },
      localeSwitcher: 'hidden',
      ...(overrides?.defaultLightbox === undefined
        ? {}
        : { defaultLightbox: overrides.defaultLightbox }),
    },
  };

  const targetPage: PageV2 = {
    id: overrides?.pageKind === 'detail-preset' ? PAGE_DETAIL_ID : PAGE_HOME_ID,
    kind: overrides?.pageKind ?? 'home',
    parentId: null,
    title: '冬日展厅',
    intro: { 'zh-CN': '暗房展陈' },
    order: 0,
    inNavigation: true,
    withdrawn: false,
    layout: {
      mode: 'blocks',
      chrome: { navigation: 'neutral', footer: 'neutral' },
      blocks: overrides?.blocks ?? [],
    },
  };

  const snapshot: BlockSourceSnapshot = {
    project,
    assets: [assetA, assetB, assetC],
    works: [series],
    collections: [],
    pages: [targetPage],
    resources: overrides?.resources ?? [],
    assetFiles: {
      [ASSET_A_ID]: makeDualFiles(SHA_A, true),
      [ASSET_B_ID]: makeDualFiles(SHA_B, overrides?.includeAvifForB ?? true),
      [ASSET_C_ID]: makeDualFiles(SHA_C, true),
    },
    toolVersion: '0.1.0-d2b',
    renderContractVersion: 4,
  };

  return { snapshot, targetPage };
}

describe('Stage D2-B: <picture> AVIF+WebP 双格式、Hero Preload、双色氛围底、焦点对齐与暗房高清灯箱', () => {
  it('旋正宽高 effectiveAssetDimensions、元数据投影及 rotation/focalPoint/ambientColors/defaultLightbox 新鲜度指纹追踪', () => {
    const gallery = makeBundle({
      id: 'd2b-gallery',
      defaultClickAction: 'none',
      html: '<div class="d2b-gallery">{{#items}}<figure><img src="{{item.image}}" alt="{{item.alt}}" loading="lazy"></figure>{{/items}}</div>',
    });
    const blockInst: BlockInstance = {
      source: 'design',
      instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB001',
      blockId: 'd2b-gallery',
      blockVersion: '1.0.0',
      variantId: 'default',
      params: {},
      bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
    };

    const f1 = makeFixture({
      blocks: [blockInst],
      resources: [gallery.resource],
      rotationA: 90,
      focalA: { x: 0.25, y: 0.35 },
      ambientA: { top: '#2A3B4C', bottom: '#101820' },
      defaultLightbox: false,
    });
    const r1 = resolvePageBlocks(f1.targetPage, f1.snapshot, { locale: 'zh-CN', sha256Hex });
    expect(r1.contentReady).toBe(true);
    const pv1 = createBlockPageView(f1.snapshot, r1);
    expect(pv1.defaultLightbox).toBe(false);

    const rb1 = renderBlock({
      block: r1.blocks[0]!,
      page: pv1,
      bundle: gallery,
      sha256Hex,
    });
    expect(rb1.ok).toBe(true);
    if (!rb1.ok) return;

    // Asset A raw 2400x1600 rotated 90° => rendered width="1600" height="2400"
    expect(rb1.value.html).toContain('width="1600" height="2400"');

    // Dependency digest changes when focalPoint, rotation, ambientColors, or defaultLightbox changes
    const depDigest = (resolved: ReturnType<typeof resolvePageBlocks>): string =>
      sha256Hex(Buffer.from(JSON.stringify(resolved.dependencies), 'utf8'));

    const fFocalChanged = makeFixture({
      blocks: [blockInst],
      resources: [gallery.resource],
      rotationA: 90,
      focalA: { x: 0.8, y: 0.2 },
      ambientA: { top: '#2A3B4C', bottom: '#101820' },
      defaultLightbox: false,
    });
    const rFocal = resolvePageBlocks(fFocalChanged.targetPage, fFocalChanged.snapshot, {
      locale: 'zh-CN',
      sha256Hex,
    });
    expect(depDigest(rFocal)).not.toBe(depDigest(r1));

    const fLightboxChanged = makeFixture({
      blocks: [blockInst],
      resources: [gallery.resource],
      rotationA: 90,
      focalA: { x: 0.25, y: 0.35 },
      ambientA: { top: '#2A3B4C', bottom: '#101820' },
      defaultLightbox: true,
    });
    const rLb = resolvePageBlocks(fLightboxChanged.targetPage, fLightboxChanged.snapshot, {
      locale: 'zh-CN',
      sha256Hex,
    });
    expect(depDigest(rLb)).not.toBe(depDigest(r1));
  });

  it('升级 <picture data-psb-picture="1"> AVIF+WebP 双格式、完整收集 imagePaths 闭包，并兼容无 AVIF 回退与已有 <picture>', () => {
    const heroAndExistingPic = makeBundle({
      id: 'd2b-mixed-pic',
      defaultClickAction: 'none',
      html: [
        '<div class="d2b-mixed-pic">',
        '<figure class="slot-a"><img src="{{item.0.image}}" alt="{{item.0.alt}}" loading="eager"></figure>',
        '<figure class="slot-b"><img src="{{item.1.image}}" alt="{{item.1.alt}}" loading="lazy"></figure>',
        '<figure class="slot-c"><picture class="manual-pic"><img src="{{item.2.image}}" alt="{{item.2.alt}}" loading="lazy"></picture></figure>',
        '</div>',
      ].join(''),
    });

    const blockInst: BlockInstance = {
      source: 'design',
      instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB002',
      blockId: 'd2b-mixed-pic',
      blockVersion: '1.0.0',
      variantId: 'default',
      params: {},
      bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
    };

    const { snapshot, targetPage } = makeFixture({
      includeAvifForB: false,
      blocks: [blockInst],
      resources: [heroAndExistingPic.resource],
    });
    const resolved = resolvePageBlocks(targetPage, snapshot, { locale: 'zh-CN', sha256Hex });
    const pageView = createBlockPageView(snapshot, resolved);
    const rendered = renderBlockPage({
      page: pageView,
      bundles: [heroAndExistingPic],
      purpose: 'production',
      sha256Hex,
    });
    expect(rendered.ok).toBe(true);
    if (!rendered.ok) return;

    const html = rendered.value.rendered.html;
    const prefixA = SHA_A.slice(0, 12);
    const prefixB = SHA_B.slice(0, 12);
    const prefixC = SHA_C.slice(0, 12);

    // Slot A (has AVIF) => wrapped in <picture data-psb-picture="1"> with AVIF <source> + WebP <img>
    expect(html).toContain('data-psb-picture="1"');
    expect(html).toContain(
      `type="image/avif" srcset="assets/${prefixA}-480.avif 480w, assets/${prefixA}-960.avif 960w, assets/${prefixA}-1440.avif 1440w, assets/${prefixA}-2400.avif 2400w"`,
    );
    expect(html).toContain(
      `srcset="assets/${prefixA}-480.webp 480w, assets/${prefixA}-960.webp 960w, assets/${prefixA}-1440.webp 1440w, assets/${prefixA}-2400.webp 2400w"`,
    );

    // Slot B (WebP only, no AVIF) => bare <img> without <source type="image/avif"> for prefixB
    expect(html).not.toContain(`assets/${prefixB}-480.avif`);
    expect(html).toContain(`src="assets/${prefixB}-480.webp"`);

    // Slot C (already inside <picture class="manual-pic">) => never double-wrapped <picture><picture>
    expect(html).toContain(`src="assets/${prefixC}-480.webp"`);
    expect(html).not.toMatch(/<picture[^>]*>\s*<picture/iu);

    // Theme CSS contains display:contents for picture[data-psb-picture] and reduced-motion reveal rule
    const allCss = rendered.value.resources
      .filter((file) => file.kind === 'style')
      .map((file) => new TextDecoder().decode(file.bytes))
      .join('\n');
    expect(allCss).toContain('picture[data-psb-picture]');
    expect(allCss).toContain('display:contents');
    expect(allCss).toContain('img[data-psb-ambient]');
    expect(allCss).toContain('prefers-reduced-motion:reduce');

    // imagePaths closure contains all 4 AVIF + 4 WebP for A, and all 4 WebP for B
    expect(rendered.value.imagePaths).toEqual(
      expect.arrayContaining([
        `assets/${prefixA}-480.avif`,
        `assets/${prefixA}-960.avif`,
        `assets/${prefixA}-1440.avif`,
        `assets/${prefixA}-2400.avif`,
        `assets/${prefixA}-480.webp`,
        `assets/${prefixA}-960.webp`,
        `assets/${prefixA}-1440.webp`,
        `assets/${prefixA}-2400.webp`,
        `assets/${prefixB}-480.webp`,
        `assets/${prefixB}-2400.webp`,
      ]),
    );
  });

  it('在 <head> 为页面前 1~2 张 loading="eager" 主图注入高优先级 <link rel="preload">，无 AVIF 时回退 image/webp，纯 lazy 页零注入', () => {
    const eagerHero = makeBundle({
      id: 'd2b-hero-preload',
      defaultClickAction: 'none',
      html: '<div class="d2b-hero-preload">{{#items}}<img src="{{item.image}}" alt="{{item.alt}}" loading="eager">{{/items}}</div>',
    });
    const lazyGrid = makeBundle({
      id: 'd2b-lazy-grid',
      defaultClickAction: 'none',
      html: '<div class="d2b-lazy-grid">{{#items}}<img src="{{item.image}}" alt="{{item.alt}}" loading="lazy">{{/items}}</div>',
    });

    // 3 eager images (A has AVIF, B is WebP-only, C has AVIF) -> preloads at most first 2 (A as image/avif, B as image/webp)
    const eagerFixture = makeFixture({
      includeAvifForB: false,
      blocks: [
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB003',
          blockId: 'd2b-hero-preload',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
      ],
      resources: [eagerHero.resource],
    });
    const rEager = resolvePageBlocks(eagerFixture.targetPage, eagerFixture.snapshot, {
      locale: 'zh-CN',
      sha256Hex,
    });
    const pEager = renderBlockPage({
      page: createBlockPageView(eagerFixture.snapshot, rEager),
      bundles: [eagerHero],
      purpose: 'production',
      sha256Hex,
    });
    expect(pEager.ok).toBe(true);
    if (!pEager.ok) return;

    const preloadTags = [
      ...pEager.value.rendered.html.matchAll(/<link\s+rel="preload"\s+as="image"[^>]*>/gu),
    ].map((m) => m[0]);
    expect(preloadTags).toHaveLength(2);
    expect(preloadTags[0]).toContain('type="image/avif"');
    expect(preloadTags[0]).toContain(`assets/${SHA_A.slice(0, 12)}-2400.avif 2400w`);
    expect(preloadTags[0]).toContain('fetchpriority="high"');
    expect(preloadTags[1]).toContain('type="image/webp"');
    expect(preloadTags[1]).toContain(`assets/${SHA_B.slice(0, 12)}-2400.webp 2400w`);

    // Lazy-only page -> 0 preload links
    const lazyFixture = makeFixture({
      blocks: [
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB004',
          blockId: 'd2b-lazy-grid',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
      ],
      resources: [lazyGrid.resource],
    });
    const rLazy = resolvePageBlocks(lazyFixture.targetPage, lazyFixture.snapshot, {
      locale: 'zh-CN',
      sha256Hex,
    });
    const pLazy = renderBlockPage({
      page: createBlockPageView(lazyFixture.snapshot, rLazy),
      bundles: [lazyGrid],
      purpose: 'production',
      sha256Hex,
    });
    expect(pLazy.ok).toBe(true);
    if (!pLazy.ok) return;
    expect(pLazy.value.rendered.html).not.toContain('rel="preload"');
  });

  it('写入构图焦点 object-position 与双色柔和渐变氛围底，且全部内联 style 属性 SHA-256 精确匹配严格 CSP styleHashes', () => {
    const gallery = makeBundle({
      id: 'd2b-csp-styles',
      defaultClickAction: 'none',
      html: '<div class="d2b-csp-styles">{{#items}}<figure><img src="{{item.image}}" alt="{{item.alt}}" loading="lazy"></figure>{{/items}}</div>',
    });
    const { snapshot, targetPage } = makeFixture({
      blocks: [
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB005',
          blockId: 'd2b-csp-styles',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
      ],
      resources: [gallery.resource],
    });
    const resolved = resolvePageBlocks(targetPage, snapshot, { locale: 'zh-CN', sha256Hex });
    const rendered = renderBlockPage({
      page: createBlockPageView(snapshot, resolved),
      bundles: [gallery],
      purpose: 'production',
      sha256Hex,
    });
    expect(rendered.ok).toBe(true);
    if (!rendered.ok) return;

    const html = rendered.value.rendered.html;
    // Asset A: non-default focalPoint (0.25, 0.35) + ambientColors (#2A3B4C -> #101820)
    expect(html).toContain(
      'style="object-position:25% 35%;background-image:linear-gradient(180deg,#2a3b4c 0%,#101820 100%);background-color:#2a3b4c"',
    );
    // Asset B: default focalPoint (0.5, 0.5) => NO object-position, only ambient gradient
    expect(html).toContain(
      'style="background-image:linear-gradient(180deg,#3c3630 0%,#1a1714 100%);background-color:#3c3630"',
    );
    expect(html).not.toContain('object-position:50% 50%');

    // Verify EVERY single style="..." attribute in the entire document has its exact SHA-256 hash in CSP
    const cspMatch = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/u.exec(html);
    expect(cspMatch).not.toBeNull();
    const csp = (cspMatch?.[1] ?? '').replaceAll('&#39;', "'");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).toContain("style-src-attr 'unsafe-hashes'");

    const allStyleAttrs = [...html.matchAll(/\sstyle="([^"]*)"/gu)].map((m) =>
      m[1]!.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&'),
    );
    expect(allStyleAttrs.length).toBeGreaterThanOrEqual(2);
    for (const rawStyle of allStyleAttrs) {
      const expectedHash = `'sha256-${createHash('sha256').update(rawStyle).digest('base64')}'`;
      expect(csp).toContain(expectedHash);
    }
  });

  it('按需外置加载暗房灯箱（零冗余输出、defaultLightbox 绝不抢占带 enhancement 交互脚本板块/详情页/显式关闭块，且严禁泄露 GPS）', () => {
    const staticGallery = makeBundle({
      id: 'd2b-static-gallery',
      defaultClickAction: 'none',
      html: '<div class="d2b-static-gallery">{{#items}}<figure><img src="{{item.image}}" alt="{{item.alt}}" loading="lazy"></figure>{{/items}}</div>',
    });
    const scriptedCompare = makeBundle({
      id: 'd2b-scripted-compare',
      defaultClickAction: 'none',
      html: '<div class="d2b-scripted-compare">{{#items}}<img src="{{item.image}}" alt="{{item.alt}}">{{/items}}</div>',
      script: 'export function mount() { return () => {}; }',
    });
    const textOnlyBlock = makeBundle({
      id: 'd2b-text-only',
      defaultClickAction: 'none',
      inputs: [
        { name: 'heading', type: 'text', required: false, role: 'content', localizable: true },
      ],
      html: '<div class="d2b-text-only"><h2>{{text.heading}}</h2></div>',
    });

    // Case 1: defaultLightbox=false, clickAction=none => 0 lightbox bytes, 0 scripts, 0 data-psb-lb-*
    const offFix = makeFixture({
      defaultLightbox: false,
      blocks: [
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB010',
          blockId: 'd2b-static-gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
      ],
      resources: [staticGallery.resource],
    });
    const offRes = renderBlockPage({
      page: createBlockPageView(
        offFix.snapshot,
        resolvePageBlocks(offFix.targetPage, offFix.snapshot, { locale: 'zh-CN', sha256Hex }),
      ),
      bundles: [staticGallery],
      purpose: 'production',
      sha256Hex,
    });
    expect(offRes.ok).toBe(true);
    if (!offRes.ok) return;
    expect(offRes.value.rendered.html).not.toContain('data-psb-lightbox');
    expect(offRes.value.rendered.html).not.toContain('data-psb-lb-src');
    expect(offRes.value.rendered.html).not.toContain('<script');
    expect(offRes.value.resources.some((f) => f.kind === 'script')).toBe(false);
    expect(
      offRes.value.resources.some((f) => new TextDecoder().decode(f.bytes) === LIGHTBOX_CSS),
    ).toBe(false);

    // Case 2: defaultLightbox=true on page with ONLY scripted block + text-only block + explicit 'none' static block => 0 lightbox runtime!
    const excludedFix = makeFixture({
      defaultLightbox: true,
      blocks: [
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB011',
          blockId: 'd2b-scripted-compare',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB012',
          blockId: 'd2b-text-only',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { heading: { type: 'text', value: { 'zh-CN': '纯文字导言' } } },
        },
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB013',
          blockId: 'd2b-static-gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          clickAction: 'none',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
      ],
      resources: [scriptedCompare.resource, textOnlyBlock.resource, staticGallery.resource],
    });
    const excludedRes = renderBlockPage({
      page: createBlockPageView(
        excludedFix.snapshot,
        resolvePageBlocks(excludedFix.targetPage, excludedFix.snapshot, {
          locale: 'zh-CN',
          sha256Hex,
        }),
      ),
      bundles: [scriptedCompare, textOnlyBlock, staticGallery],
      purpose: 'production',
      sha256Hex,
    });
    expect(excludedRes.ok).toBe(true);
    if (!excludedRes.ok) return;
    expect(excludedRes.value.rendered.html).not.toContain('data-psb-lightbox="1"');
    expect(
      excludedRes.value.resources.some(
        (f) => f.kind === 'script' && new TextDecoder().decode(f.bytes) === LIGHTBOX_SCRIPT_SOURCE,
      ),
    ).toBe(false);

    // Case 3: defaultLightbox=true on detail page => does NOT auto-enable unless explicit clickAction='lightbox'
    const detailFix = makeFixture({
      defaultLightbox: true,
      pageKind: 'detail-preset',
      blocks: [
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB014',
          blockId: 'd2b-static-gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
      ],
      resources: [staticGallery.resource],
    });
    const detailPageView = createBlockPageView(
      detailFix.snapshot,
      resolvePageBlocks({ ...detailFix.targetPage, id: SERIES_ID }, detailFix.snapshot, {
        locale: 'zh-CN',
        currentWorkId: SERIES_ID,
        sha256Hex,
      }),
    );
    expect(detailPageView.kind).toBe('detail');
    const detailRes = renderBlockPage({
      page: detailPageView,
      bundles: [staticGallery],
      purpose: 'production',
      sha256Hex,
    });
    expect(detailRes.ok).toBe(true);
    if (!detailRes.ok) return;
    expect(detailRes.value.rendered.html).not.toContain('data-psb-lightbox="1"');

    // Case 4: defaultLightbox=true on home page with static gallery + scripted compare => enables ONLY on static gallery!
    const activeFix = makeFixture({
      defaultLightbox: true,
      blocks: [
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB015',
          blockId: 'd2b-static-gallery',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
        {
          source: 'design',
          instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB016',
          blockId: 'd2b-scripted-compare',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: { items: { type: 'works', workIds: [SERIES_ID] } },
        },
      ],
      resources: [staticGallery.resource, scriptedCompare.resource],
    });
    const activeRes = renderBlockPage({
      page: createBlockPageView(
        activeFix.snapshot,
        resolvePageBlocks(activeFix.targetPage, activeFix.snapshot, { locale: 'zh-CN', sha256Hex }),
      ),
      bundles: [staticGallery, scriptedCompare],
      purpose: 'production',
      sha256Hex,
    });
    expect(activeRes.ok).toBe(true);
    if (!activeRes.ok) return;

    const activeHtml = activeRes.value.rendered.html;
    expect(activeHtml).toContain(
      'id="block-01JD8Q2W3X4Y5Z6A7B8C9DB015" data-block-instance="01JD8Q2W3X4Y5Z6A7B8C9DB015" data-click-action="lightbox" data-psb-lightbox="1"',
    );
    expect(activeHtml).toContain(
      'id="block-01JD8Q2W3X4Y5Z6A7B8C9DB016" data-block-instance="01JD8Q2W3X4Y5Z6A7B8C9DB016" data-click-action="none"',
    );
    expect(activeHtml).toContain(`data-psb-lb-src="assets/${SHA_A.slice(0, 12)}-2400.webp"`);
    expect(activeHtml).toContain(`data-psb-lb-avif="assets/${SHA_A.slice(0, 12)}-2400.avif"`);
    expect(activeHtml).toContain('data-psb-lb-href="works/winter-light/index.html"');
    expect(activeHtml).toContain('Leica M11');
    // GPS coordinates (35.6762, 139.6503) MUST NEVER leak anywhere in HTML!
    expect(activeHtml).not.toContain('35.6762');
    expect(activeHtml).not.toContain('139.6503');

    // External hashed lightbox.css & lightbox.mjs emitted, 0 inline scripts
    expect(
      activeRes.value.resources.some(
        (f) => f.kind === 'style' && new TextDecoder().decode(f.bytes) === LIGHTBOX_CSS,
      ),
    ).toBe(true);
    expect(
      activeRes.value.resources.some(
        (f) => f.kind === 'script' && new TextDecoder().decode(f.bytes) === LIGHTBOX_SCRIPT_SOURCE,
      ),
    ).toBe(true);
    const scriptMatches = [...activeHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scriptMatches.length).toBeGreaterThanOrEqual(1);
    for (const match of scriptMatches) {
      expect(match[1]).toContain('src=');
      expect(match[2]?.trim()).toBe('');
    }
  });

  it('暗房灯箱外置 ESM 模块：四语自适应、URL 安全校验、真实 Chromium 缩放拖拽、左右翻片、CTA 放行与 Esc 焦点归位', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'psb-d2b-lb-'));
    const browser = await chromium.launch({ headless: true });
    try {
      const modPath = join(dir, 'lightbox.mjs');
      await writeFile(modPath, LIGHTBOX_SCRIPT_SOURCE, 'utf8');
      const mod = (await import(pathToFileURL(modPath).href)) as {
        resolveLightboxLocale: (lang: string) => string;
        isSafeLightboxUrl: (raw: string, allowExternalHttp?: boolean) => boolean;
      };

      expect(mod.resolveLightboxLocale('zh-CN')).toBe('zh-CN');
      expect(mod.resolveLightboxLocale('zh-TW')).toBe('zh-TW');
      expect(mod.resolveLightboxLocale('zh-HK')).toBe('zh-TW');
      expect(mod.resolveLightboxLocale('en-US')).toBe('en');
      expect(mod.resolveLightboxLocale('ja-JP')).toBe('ja');

      expect(mod.isSafeLightboxUrl('assets/photo-2400.avif')).toBe(true);
      expect(mod.isSafeLightboxUrl('javascript:alert(1)')).toBe(false);
      expect(mod.isSafeLightboxUrl('data:text/html,evil')).toBe(false);
      expect(mod.isSafeLightboxUrl('//evil.example/a.webp')).toBe(false);
      expect(mod.isSafeLightboxUrl('https://example.com/work', false)).toBe(false);
      expect(mod.isSafeLightboxUrl('https://example.com/work', true)).toBe(true);

      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const cspViolations: string[] = [];
      await page.exposeFunction('__onCspViolation', (directive: string) => {
        cspViolations.push(directive);
      });
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (e) => {
          (window as unknown as { __onCspViolation: (d: string) => void }).__onCspViolation(
            e.violatedDirective,
          );
        });
      });

      const svg1 =
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#2b4c65"/></svg>';
      const svg2 =
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#5e3c2c"/></svg>';
      const pageHtml = `<!doctype html>
        <html lang="ja">
        <head>
          <meta charset="utf-8">
          <link rel="stylesheet" href="assets/lightbox.css">
        </head>
        <body>
          <section id="block-1" data-psb-lightbox="1">
            <a id="cta-only" href="#cta-clicked">Read Essay</a>
            <figure>
              <img id="photo-1" src="assets/photo-1.svg" alt="First" data-psb-lb-src="assets/photo-1.svg" data-psb-lb-caption="京都朝霧" data-psb-lb-exif="Leica M11 · 35mm · f/2 · ISO 64" data-psb-lb-href="#work-1">
            </figure>
            <figure>
              <img id="photo-2" src="assets/photo-2.svg" alt="Second" data-psb-lb-src="assets/photo-2.svg" data-psb-lb-caption="嵐山竹林" data-psb-lb-href="#series-8" data-psb-lb-series-count="8">
            </figure>
          </section>
          <script type="module" src="assets/lightbox.mjs"></script>
        </body>
        </html>`;

      await page.route('https://d2b-test.local/**', async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === '/index.html') {
          await route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: pageHtml,
          });
        } else if (pathname === '/assets/lightbox.css') {
          await route.fulfill({
            status: 200,
            contentType: 'text/css; charset=utf-8',
            body: LIGHTBOX_CSS,
          });
        } else if (pathname === '/assets/lightbox.mjs') {
          await route.fulfill({
            status: 200,
            contentType: 'text/javascript; charset=utf-8',
            body: LIGHTBOX_SCRIPT_SOURCE,
          });
        } else if (pathname === '/assets/photo-1.svg') {
          await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg1 });
        } else if (pathname === '/assets/photo-2.svg') {
          await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg2 });
        } else {
          await route.fulfill({ status: 404, body: 'not found' });
        }
      });

      await page.goto('https://d2b-test.local/index.html');

      // Clicking a non-image CTA anchor passes through without opening lightbox
      await page.click('#cta-only');
      expect(await page.locator('.psb-lb-overlay').count()).toBe(0);
      expect(page.url()).toContain('#cta-clicked');

      // Clicking photo-1 opens Japanese localized darkroom dialog
      await page.click('#photo-1');
      const dialog = page.locator('.psb-lb-overlay[role="dialog"][aria-modal="true"]');
      await expect.poll(async () => await dialog.count()).toBe(1);
      expect(await dialog.getAttribute('aria-label')).toBe('暗室ライトボックス表示');
      expect(await page.locator('.psb-lb-counter').textContent()).toBe('01 / 02');
      expect(await page.locator('.psb-lb-caption').textContent()).toBe('京都朝霧');
      expect(await page.locator('.psb-lb-exif').textContent()).toBe(
        'Leica M11 · 35mm · f/2 · ISO 64',
      );
      expect(await page.locator('.psb-lb-work-link').textContent()).toContain('作品詳細を見る');

      // Zoom 1x -> 2x + drag to pan
      const zoomBtn = page.locator('button[data-psb-lb-action="zoom"]');
      const zoomPath = zoomBtn.locator('svg path');
      expect(await zoomBtn.textContent()).toBe('1×');
      expect(await zoomBtn.getAttribute('data-zoom-icon')).toBe('zoom-in');
      const zoomInPathD = await zoomPath.getAttribute('d');
      await zoomBtn.click();
      expect(await zoomBtn.textContent()).toBe('2×');
      expect(await zoomBtn.getAttribute('aria-pressed')).toBe('true');
      expect(await zoomBtn.getAttribute('data-zoom-icon')).toBe('zoom-out');
      expect(await zoomPath.getAttribute('d')).not.toBe(zoomInPathD);

      const stageBox = await page.locator('.psb-lb-stage').boundingBox();
      expect(stageBox).not.toBeNull();
      const cx = stageBox!.x + stageBox!.width / 2;
      const cy = stageBox!.y + stageBox!.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 60, cy + 35, { steps: 4 });
      await page.mouse.up();
      const transformAfterPan = await page
        .locator('.psb-lb-media')
        .evaluate((el: Element) => (el as HTMLElement).style.transform);
      expect(transformAfterPan).toMatch(/translate3d\(60px,\s*35px,\s*0(?:px)?\)/u);
      expect(transformAfterPan).toContain('scale(2)');

      // Navigate to slide 2 via ArrowRight (resets zoom to 1x)
      await page.keyboard.press('ArrowRight');
      expect(await page.locator('.psb-lb-counter').textContent()).toBe('02 / 02');
      expect(await page.locator('.psb-lb-caption').textContent()).toBe('嵐山竹林');
      expect(await page.locator('.psb-lb-work-link').textContent()).toContain('8 枚の組写真を見る');
      expect(await page.locator('.psb-lb-work-link').getAttribute('href')).toBe('#series-8');
      expect(await zoomBtn.textContent()).toBe('1×');
      expect(await zoomBtn.getAttribute('data-zoom-icon')).toBe('zoom-in');
      expect(await zoomPath.getAttribute('d')).toBe(zoomInPathD);

      // Escape closes modal and restores focus to #photo-1
      await page.keyboard.press('Escape');
      expect(await dialog.count()).toBe(0);
      const activeId = await page.evaluate(() => document.activeElement?.id ?? '');
      expect(activeId).toBe('photo-1');
      expect(cspViolations).toEqual([]);
    } finally {
      await browser.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
