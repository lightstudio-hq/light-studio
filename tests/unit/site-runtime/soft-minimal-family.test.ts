import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type {
  Asset,
  Binding,
  BlockInstance,
  BlockResourceView,
  BlockSourceSnapshot,
  PageV2,
  SiteTheme,
  Work,
} from '../../../packages/core-schema/src/index.js';
import { createBlockPageView, resolvePageBlocks } from '../../../packages/compose/src/index.js';
import {
  renderBlockPage,
  type BlockRenderBundle,
} from '../../../packages/site-runtime/src/index.js';
import { createNodeResourceSource } from '../../../packages/skill-cli/src/block-source.js';
import {
  blockResourceView,
  loadBlock,
  loadProductionFamilyCatalog,
  loadStyleFamily,
  type BlockBundle,
} from '../../../packages/templates/src/index.js';

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function toRenderBundle(bundle: BlockBundle, resource: BlockResourceView): BlockRenderBundle {
  const scriptFile = bundle.variant.files.script;
  const enhancement =
    bundle.script !== undefined && scriptFile !== undefined
      ? {
          source: bundle.script,
          sha256: scriptFile.sha256,
          admission: 'host-reviewed' as const,
          motion: Boolean(bundle.variant.layoutBehavior?.viewportEffects),
        }
      : undefined;
  return {
    bundle,
    resource,
    ...(enhancement === undefined ? {} : { enhancement }),
  };
}

const REPO_ROOT = process.cwd();
const FAMILY_ROOT = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal');

const SHA_IMG_1 = '1'.repeat(64);
const SHA_IMG_2 = '2'.repeat(64);
const SHA_IMG_3 = '3'.repeat(64);
const SHA_IMG_4 = '4'.repeat(64);

const ID_PAGE_HOME = '01ARZ3NDEKTSV4RRFFQ69G5H01';
const ID_PAGE_ABOUT = '01ARZ3NDEKTSV4RRFFQ69G5H02';
const ID_PAGE_DETAIL = '01ARZ3NDEKTSV4RRFFQ69G5H03';
const ID_COL_1 = '01ARZ3NDEKTSV4RRFFQ69G5C01';
const ID_WORK_SINGLE = '01ARZ3NDEKTSV4RRFFQ69G5W01';
const ID_WORK_SERIES = '01ARZ3NDEKTSV4RRFFQ69G5W02';
const ID_ASSET_1 = '01ARZ3NDEKTSV4RRFFQ69G5A01';
const ID_ASSET_2 = '01ARZ3NDEKTSV4RRFFQ69G5A02';
const ID_ASSET_3 = '01ARZ3NDEKTSV4RRFFQ69G5A03';
const ID_ASSET_4 = '01ARZ3NDEKTSV4RRFFQ69G5A04';
const ID_INST_PREFIX = '01ARZ3NDEKTSV4RRFFQ69G5I';

function makeTestAssets(): Asset[] {
  return [
    {
      id: ID_ASSET_1,
      sha256: SHA_IMG_1,
      bytes: 2048,
      mime: 'image/jpeg',
      width: 1600,
      height: 1000,
      originalPath: 'assets/originals/IMG_9001.JPG',
      importedAt: '2026-10-01T08:00:00.000Z',
      title: '清晨市场光束',
      text: { 'zh-CN': '冬晨蒸汽穿过市场入口' },
      locationName: { 'zh-CN': '沈阳' },
      exif: {
        capturedAt: '2025-12-10T07:20:00.000Z',
        camera: 'Canon EOS R5 C',
        lens: 'EF 35mm f/1.4L II',
        focalLength: '35mm',
        aperture: 'f/2.8',
        shutter: '1/250',
        iso: 400,
        location: { lat: 41.8, lon: 123.4 },
        readOk: true,
      },
      params: [],
    },
    {
      id: ID_ASSET_2,
      sha256: SHA_IMG_2,
      bytes: 2048,
      mime: 'image/jpeg',
      width: 1000,
      height: 1500,
      originalPath: 'assets/originals/IMG_9002.JPG',
      importedAt: '2026-10-02T08:00:00.000Z',
      title: '红砖窗影',
      text: { 'zh-CN': '斜阳映在老厂红砖拱窗上' },
      locationName: { 'zh-CN': '沈阳' },
      exif: {
        capturedAt: '2025-11-15T15:30:00.000Z',
        camera: 'Canon EOS R5 C',
        lens: 'EF 70-200mm f/2.8L',
        focalLength: '95mm',
        aperture: 'f/4',
        shutter: '1/500',
        iso: 200,
        location: null,
        readOk: true,
      },
      params: [],
    },
    {
      id: ID_ASSET_3,
      sha256: SHA_IMG_3,
      bytes: 2048,
      mime: 'image/jpeg',
      width: 1696,
      height: 960,
      originalPath: 'assets/originals/IMG_9003.JPG',
      importedAt: '2026-10-03T08:00:00.000Z',
      title: '无参数老照片',
      text: { 'zh-CN': '' },
      exif: null,
      params: [],
    },
    {
      id: ID_ASSET_4,
      sha256: SHA_IMG_4,
      bytes: 2048,
      mime: 'image/jpeg',
      width: 1696,
      height: 960,
      originalPath: 'assets/originals/IMG_9004.JPG',
      importedAt: '2026-10-04T08:00:00.000Z',
      title: '夏日光影对照',
      text: { 'zh-CN': '同机位夏日光影' },
      locationName: { 'zh-CN': '天津' },
      exif: {
        capturedAt: '2026-06-20T10:15:00.000Z',
        camera: 'Canon EOS R5 C',
        lens: 'EF 35mm f/1.4L II',
        focalLength: '35mm',
        aperture: 'f/5.6',
        shutter: '1/400',
        iso: 100,
        location: null,
        readOk: true,
      },
      params: [],
    },
  ];
}

function makeSnapshot(
  pages: PageV2[],
  resources: BlockResourceView[],
  familyDigest: string,
  options?: { theme?: SiteTheme; assets?: Asset[] },
): BlockSourceSnapshot {
  const assets = options?.assets ?? makeTestAssets();
  const works: Work[] = [
    {
      id: ID_WORK_SINGLE,
      kind: 'single',
      title: '红砖窗影',
      text: { 'zh-CN': '单张作品说明文本' },
      assetId: ID_ASSET_1,
      customFields: [{ key: 'print', label: '纸基', value: '哈内姆勒纯棉' }],
      createdAt: '2026-10-01T00:00:00.000Z',
      withdrawn: false,
    },
    {
      id: ID_WORK_SERIES,
      kind: 'series',
      title: '城市四季光影',
      text: { 'zh-CN': '跨年记录城市早市、老厂与长桥日光。' },
      members: [ID_ASSET_1, ID_ASSET_2, ID_ASSET_3, ID_ASSET_4],
      coverAssetId: ID_ASSET_1,
      sceneNotes: { [ID_ASSET_1]: '冬晨市场第一缕光' },
      customFields: [],
      createdAt: '2026-10-02T00:00:00.000Z',
      withdrawn: false,
    },
  ];
  const assetFiles = Object.fromEntries(
    assets.map((asset) => [
      asset.id,
      [
        {
          path: `assets/${asset.sha256.slice(0, 12)}-480.webp`,
          w: 480,
          format: 'webp' as const,
          bytes: 320,
          sha256: asset.sha256,
        },
        {
          path: `assets/${asset.sha256.slice(0, 12)}-1440.webp`,
          w: 1440,
          format: 'webp' as const,
          bytes: 820,
          sha256: asset.sha256,
        },
      ],
    ]),
  );

  return {
    project: {
      schemaVersion: 2,
      site: {
        name: '柔弧极简摄影站',
        author: '林岚',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN'],
        styleFamily: { id: 'soft-minimal', version: '1.0.0', digest: familyDigest },
        favicon: null,
        footer: { 'zh-CN': '版权所有' },
        basePath: '',
        theme: options?.theme ?? {
          palette: 'paper',
          fontPair: 'sans-modern',
          radiusTier: 'soft',
          buttonKit: 'minimal-rail',
          scalePreset: 'standard',
        },
      },
      settings: { params: { enabled: true } },
      navigation: [
        { pageId: ID_PAGE_HOME, label: { 'zh-CN': '首页' }, order: 0 },
        { pageId: ID_PAGE_ABOUT, label: { 'zh-CN': '关于' }, order: 1 },
      ],
      addresses: {
        'zh-CN': {
          [ID_PAGE_HOME]: 'index',
          [ID_PAGE_ABOUT]: 'about',
          [ID_PAGE_DETAIL]: 'detail',
          [ID_WORK_SINGLE]: 'work-single',
          [ID_WORK_SERIES]: 'work-series',
        },
      },
    },
    pages,
    works,
    collections: [
      {
        id: ID_COL_1,
        parentId: null,
        name: '代表作品集',
        order: 0,
        workIds: [ID_WORK_SINGLE, ID_WORK_SERIES],
        withdrawn: false,
      },
    ],
    assets,
    resources,
    assetFiles,
    toolVersion: '0.1.0',
    renderContractVersion: 4,
  };
}

function defaultBindingsForBundle(bundle: BlockBundle): Record<string, Binding> {
  const bindings: Record<string, Binding> = {};
  for (const input of bundle.manifest.inputs) {
    if (input.type === 'works' || input.type === 'collection') {
      bindings[input.name] = {
        type: 'works',
        workIds: [ID_WORK_SERIES, ID_WORK_SINGLE],
        ...(input.expand ? { expand: input.expand } : {}),
      };
    } else if (input.type === 'assets') {
      const req = bundle.variant.contentRequirements?.[input.name];
      const useTwo = req?.minItems === 2 || req?.maxItems === 2;
      bindings[input.name] = {
        type: 'assets',
        assetIds: useTwo ? [ID_ASSET_3, ID_ASSET_4] : [ID_ASSET_2],
      };
    } else if (input.type === 'context') {
      bindings[input.name] = {
        type: 'current-work',
        fields: ['title', 'text', 'members'],
      };
    } else if (input.type === 'text') {
      bindings[input.name] = {
        type: 'text',
        value: {
          'zh-CN':
            input.richText === true
              ? '<p>留白之间保留<strong>真实光影</strong>与<em>原片比例</em>，<a href="https://example.com/essay">阅读更多</a>。</p>'
              : `示例文本 · ${input.name}`,
        },
        ...(input.richText ? { format: 'rich' as const } : {}),
      };
    } else if (input.type === 'links') {
      bindings[input.name] = {
        type: 'links',
        entries: [
          {
            label: { 'zh-CN': '浏览作品' },
            target: { type: 'page', pageId: ID_PAGE_ABOUT },
            role: 'primary',
          },
          {
            label: { 'zh-CN': '联系摄影师' },
            target: { type: 'external', url: 'mailto:studio@example.com' },
            role: 'secondary',
          },
        ],
      };
    }
  }
  return bindings;
}

describe('soft-minimal 正式风格族全量迁移校验（Render Contract v4）', () => {
  it('family.json 与全部已注册板块通过 loadStyleFamily / loadBlock / loadProductionFamilyCatalog 零诊断验收', async () => {
    const source = createNodeResourceSource(FAMILY_ROOT);
    const familyRes = await loadStyleFamily(source);
    expect(familyRes.ok, JSON.stringify(familyRes)).toBe(true);
    if (!familyRes.ok) return;

    const family = familyRes.value;
    expect(family.id).toBe('soft-minimal');
    expect(family.renderContractVersion).toBe(4);
    expect(family.provenance.status).toBe('approved');
    expect(family.provenance.license?.status).toBe('confirmed');
    expect(family.fonts).toEqual([]);
    expect(family.compositions.map((entry) => entry.id)).toEqual([
      '01JH8SM0000000000000000A03',
      '01JH8SM0000000000000000D04',
      '01JH8SM0000000000000000E05',
      '01JH8SM0000000000000000G02',
      '01JH8SM0000000000000000H01',
      '01JH8SM0000000000000000P06',
    ]);
    expect(family.blocks).toHaveLength(327);

    const expectedTitles = Array.from(
      { length: 21 },
      (_unused, idx) => `sm-title-${String(idx + 1).padStart(2, '0')}`,
    );
    for (const titleId of expectedTitles) {
      expect(
        family.blocks.some((entry) => entry.id === titleId),
        `missing ${titleId}`,
      ).toBe(true);
    }

    // 确认 style-families/ 根目录无非目录文件
    const familiesRoot = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
    expect(readdirSync(familiesRoot).sort()).toEqual([
      'black-gold',
      'soft-minimal',
      'swiss-editorial',
    ]);

    const catalogRes = await loadProductionFamilyCatalog(source);
    expect(catalogRes.ok).toBe(true);
    if (!catalogRes.ok || catalogRes.value === null) throw new Error('missing catalog');
    expect(catalogRes.value.blocks).toHaveLength(family.blocks.length);
    expect(catalogRes.value.compositions.map((entry) => entry.compositionId)).toEqual([
      '01JH8SM0000000000000000A03',
      '01JH8SM0000000000000000D04',
      '01JH8SM0000000000000000E05',
      '01JH8SM0000000000000000G02',
      '01JH8SM0000000000000000H01',
      '01JH8SM0000000000000000P06',
    ]);

    const categoryCounts: Record<string, number> = {};
    const linkActionBlocks: string[] = [];

    for (const entry of family.blocks) {
      const loaded = await loadBlock(source, {
        blockId: entry.id,
        version: entry.version,
        variantId: 'default',
      });
      expect(loaded.ok, `loadBlock(${entry.id})`).toBe(true);
      if (!loaded.ok) continue;
      const { manifest, variant, html, css, script } = loaded.value;
      categoryCounts[manifest.category] = (categoryCounts[manifest.category] ?? 0) + 1;
      if (variant.defaultClickAction === 'link') {
        linkActionBlocks.push(entry.id);
      }
      if (manifest.category === 'timeline') {
        expect(
          variant.contentRequirements?.works?.requiresExifDate,
          `${entry.id}: requiresExifDate`,
        ).toBe(true);
      }

      expect(manifest.renderContractVersion).toBe(4);
      expect(manifest.provenance.status).toBe('approved');
      expect(manifest.provenance.license?.status).toBe('confirmed');
      expect(manifest.fonts).toEqual([]);
      expect(variant.runtimeAssets ?? []).toEqual([]);

      if (script !== undefined) {
        expect(variant.files.script?.path).toBe('script.mjs');
        expect(script, `${entry.id}: export init`).toMatch(
          /export\s+(?:async\s+)?function\s+init\b/,
        );
        expect(script, `${entry.id}: cleanup`).toMatch(
          /\bcleanup\b|return\s+\(\s*\)\s*=>|return\s+function\b/,
        );
        expect(script, `${entry.id}: setAttribute style`).not.toMatch(
          /setAttribute\s*\(\s*['"]style['"]/,
        );
        expect(script, `${entry.id}: cssText`).not.toMatch(/\.style\.cssText\b/);
        expect(script, `${entry.id}: inline on*`).not.toMatch(
          /setAttribute\s*\(\s*['"]on[a-z]+['"]/i,
        );
        expect(script, `${entry.id}: THREE`).not.toMatch(/\bTHREE\b|three\.min/i);
        expect(script, `${entry.id}: network`).not.toMatch(
          /\bfetch\s*\(|XMLHttpRequest|https?:\/\//i,
        );
        expect(script, `${entry.id}: position fixed`).not.toMatch(/position\s*:\s*fixed/i);
      }

      // 视觉铁律与工程护栏扫描
      expect(css, `${entry.id}: non-none box-shadow`).not.toMatch(/box-shadow\s*:\s*(?!none\b)/i);
      expect(css, `${entry.id}: object-fit cover`).not.toMatch(/object-fit\s*:\s*cover/i);
      expect(css, `${entry.id}: uppercase transform`).not.toMatch(
        /text-transform\s*:\s*uppercase/i,
      );
      expect(css, `${entry.id}: transition all`).not.toMatch(/transition\s*:\s*all\b/i);
      expect(css, `${entry.id}: 100vh`).not.toMatch(/100vh\b/i);
      expect(css, `${entry.id}: position fixed`).not.toMatch(/position\s*:\s*fixed/i);
      expect(css, `${entry.id}: hover:hover`).toMatch(/@media\s*\(hover:\s*hover\)/i);
      expect(css, `${entry.id}: pointer:coarse`).toMatch(/@media\s*\(pointer:\s*coarse\)/i);
      expect(css, `${entry.id}: reduced-motion`).toMatch(/prefers-reduced-motion:\s*reduce/i);
      expect(css, `${entry.id}: overflow-x clip`).toMatch(/overflow-x:\s*clip/i);

      const combined = html + '\n' + css;
      expect(combined, `${entry.id}: demo shell leak`).not.toMatch(
        /sm-pk-|sm-workbench-drawer|sm-route-intro|data-sm-inner|catalog\.js/i,
      );
      expect(html, `${entry.id}: unsafe html`).not.toMatch(
        /<script|\bon[a-z]+\s*=|\bsrcset\s*=|\bstyle\s*=|\bid\s*=/i,
      );
      if (variant.defaultClickAction === 'link') {
        expect(html, `${entry.id}: link action nested interactive`).not.toMatch(
          /<(?:a|button)\b|role\s*=\s*["']button/i,
        );
      }
    }

    expect(categoryCounts).toEqual({
      titles: 21,
      opening: 16,
      waterfall: 21,
      'pure-photo': 15,
      detail: 21,
      'editorial-layout': 15,
      curatorial: 15,
      'single-photo': 15,
      'full-bleed': 15,
      book: 15,
      accordion: 21,
      fan: 21,
      compare: 15,
      timeline: 15,
      about: 16,
      interactive: 25,
      'three-craft': 15,
      'spatial-lab': 15,
      'scroll-story': 15,
    });
    expect(linkActionBlocks.sort()).toEqual([
      'sm-cur-seasons-acts',
      'sm-fb-horizon-band',
      'sm-sp-monolith',
    ]);
  }, 90_000);

  it('全部已注册板块逐一通过 resolvePageBlocks -> renderBlockPage 严格 CSP 渲染（含跨色板与接缝）', async () => {
    const source = createNodeResourceSource(FAMILY_ROOT);
    const familyRes = await loadStyleFamily(source);
    if (!familyRes.ok) throw new Error('family load failed');
    const family = familyRes.value;

    const loadedBundles: Array<{ bundle: BlockBundle; resource: BlockResourceView }> = [];
    for (const entry of family.blocks) {
      const res = await loadBlock(source, {
        blockId: entry.id,
        version: entry.version,
        variantId: 'default',
      });
      if (!res.ok) throw new Error(`block load failed: ${entry.id}`);
      const resource = blockResourceView(res.value, {
        adapterVersion: '1.0.0',
        familyDigest: family.digest,
        admission: 'production-approved',
      });
      loadedBundles.push({ bundle: res.value, resource });
    }

    const renderBundles: BlockRenderBundle[] = loadedBundles.map(({ bundle, resource }) =>
      toRenderBundle(bundle, resource),
    );
    const resources = loadedBundles.map(({ resource }) => resource);
    const familyRef = { id: family.id, version: family.version, digest: family.digest };

    for (let i = 0; i < loadedBundles.length; i += 1) {
      const { bundle } = loadedBundles[i]!;
      const isDetail = bundle.manifest.pageKinds.includes('detail-preset');
      const instanceId = `${ID_INST_PREFIX}${String(i).padStart(3, '0')}`;
      const blockInstance: BlockInstance = {
        source: 'design',
        instanceId,
        blockId: bundle.manifest.id,
        blockVersion: bundle.manifest.version,
        variantId: bundle.variant.id,
        family: familyRef,
        params: {},
        bindings: defaultBindingsForBundle(bundle),
        surface: {
          tone: i % 2 === 0 ? 'base' : 'alt',
          spacing: 'standard',
          width: 'wide',
          seam: i % 2 === 0 ? 'soft-arc' : 'paper-mist',
          scrollTransition: 'none',
        },
        ...(bundle.variant.defaultClickAction === 'link'
          ? { blockLink: { type: 'page', pageId: ID_PAGE_ABOUT } }
          : {}),
      };

      const targetPage: PageV2 = {
        id: isDetail ? ID_PAGE_DETAIL : ID_PAGE_HOME,
        kind: isDetail
          ? 'detail-preset'
          : bundle.manifest.pageKinds.includes('home')
            ? 'home'
            : 'about',
        parentId: null,
        title: `测试页 · ${bundle.manifest.id}`,
        intro: { 'zh-CN': '导语' },
        inNavigation: !isDetail,
        order: 0,
        withdrawn: false,
        layout: {
          mode: 'blocks',
          chrome: { navigation: 'auto', footer: 'auto' },
          pageHeading: 'auto',
          blocks: [blockInstance],
        },
      };

      const aboutPage: PageV2 = {
        id: ID_PAGE_ABOUT,
        kind: 'about',
        parentId: null,
        title: '关于',
        intro: { 'zh-CN': '' },
        inNavigation: true,
        order: 1,
        withdrawn: false,
        layout: { mode: 'blocks', chrome: { navigation: 'auto', footer: 'auto' }, blocks: [] },
      };

      const snapshot = makeSnapshot([targetPage, aboutPage], resources, family.digest, {
        theme: {
          palette: i % 2 === 0 ? 'paper' : 'darkroom',
          fontPair: 'sans-modern',
          radiusTier: 'soft',
          buttonKit: 'minimal-rail',
          scalePreset: 'standard',
        },
      });

      const resolved = resolvePageBlocks(targetPage, snapshot, {
        locale: 'zh-CN',
        sha256Hex,
        ...(isDetail ? { currentWorkId: ID_WORK_SERIES } : {}),
      });
      expect(
        resolved.contentReady,
        `${bundle.manifest.id} resolve diagnostics: ${JSON.stringify(resolved.diagnostics)}`,
      ).toBe(true);

      const pageView = createBlockPageView(snapshot, resolved);
      const rendered = renderBlockPage({
        page: pageView,
        bundles: renderBundles,
        purpose: 'production',
        sha256Hex,
      });
      expect(
        rendered.ok,
        `${bundle.manifest.id} renderBlockPage: ${rendered.ok ? 'ok' : JSON.stringify(rendered.diagnostics)}`,
      ).toBe(true);
      if (!rendered.ok) continue;

      const htmlOut = rendered.value.rendered.html;
      expect(htmlOut).toContain('script-src &#39;self&#39;');
      expect(htmlOut).not.toContain("'unsafe-inline'");
      const hasScript = rendered.value.resources.some((r) => r.kind === 'script');
      const currentRenderBundle = renderBundles[i]!;
      expect(hasScript).toBe(currentRenderBundle.enhancement !== undefined);
      expect(rendered.value.resources.some((r) => r.path.includes('three.min.js'))).toBe(false);

      if (bundle.variant.header?.suppressesPageHeading) {
        expect(htmlOut).not.toContain('class="psb-page-heading"');
      }

      if (
        bundle.manifest.category !== 'titles' &&
        bundle.manifest.inputs.some(
          (inp) => inp.type === 'works' || inp.type === 'assets' || inp.type === 'context',
        )
      ) {
        expect(htmlOut).toContain('<img');
        expect(htmlOut).toContain('srcset=');
      }

      if (bundle.variant.defaultClickAction === 'link') {
        expect(htmlOut).toContain('class="psb-block-hitarea"');
        expect(htmlOut).toContain('data-click-action="link"');
      }
    }
  }, 120_000);

  it('0 图 / 少图 / 缺 EXIF 与文件名防兜底诚实折叠（含 paired-compare 中性态与 richText 清洗）', async () => {
    const source = createNodeResourceSource(FAMILY_ROOT);
    const familyRes = await loadStyleFamily(source);
    if (!familyRes.ok) throw new Error('family load failed');
    const family = familyRes.value;
    const familyRef = { id: family.id, version: family.version, digest: family.digest };

    const loadBundle = async (blockId: string) => {
      const res = await loadBlock(source, { blockId, version: '1.0.0', variantId: 'default' });
      if (!res.ok) throw new Error(`loadBlock failed: ${blockId}`);
      const resource = blockResourceView(res.value, {
        adapterVersion: '1.0.0',
        familyDigest: family.digest,
        admission: 'production-approved',
      });
      return { bundle: res.value, resource };
    };

    const wf = await loadBundle('sm-wf-justified');
    const detail = await loadBundle('sm-detail-inspect');
    const cmp = await loadBundle('sm-cmp-paired');
    const cmpSplit = await loadBundle('sm-cmp-vertical-split');
    const tl = await loadBundle('sm-tl-chronicle');
    const about = await loadBundle('sm-about-profile');
    const aboutContact = await loadBundle('sm-about-contact');

    const resources = [
      wf.resource,
      detail.resource,
      cmp.resource,
      cmpSplit.resource,
      tl.resource,
      about.resource,
      aboutContact.resource,
    ];
    const renderBundles: BlockRenderBundle[] = [
      toRenderBundle(wf.bundle, wf.resource),
      toRenderBundle(detail.bundle, detail.resource),
      toRenderBundle(cmp.bundle, cmp.resource),
      toRenderBundle(cmpSplit.bundle, cmpSplit.resource),
      toRenderBundle(tl.bundle, tl.resource),
      toRenderBundle(about.bundle, about.resource),
      toRenderBundle(aboutContact.bundle, aboutContact.resource),
    ];

    // 1. 0 图折叠：sm-wf-justified 绑定 0 作品时应诚实折叠，不输出 <img 与空框
    const emptyWfPage: PageV2 = {
      id: ID_PAGE_HOME,
      kind: 'home',
      parentId: null,
      title: '空展墙',
      intro: { 'zh-CN': '' },
      inNavigation: true,
      order: 0,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'auto', footer: 'auto' },
        pageHeading: 'auto',
        blocks: [
          {
            source: 'design',
            instanceId: `${ID_INST_PREFIX}91`,
            blockId: 'sm-wf-justified',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: familyRef,
            params: { headerPreset: 'light-subtitle-clean', headerTitle: '极简展墙' },
            bindings: { works: { type: 'works', workIds: [], expand: 'members' } },
          },
        ],
      },
    };
    const emptySnap = makeSnapshot([emptyWfPage], resources, family.digest);
    const emptyResolved = resolvePageBlocks(emptyWfPage, emptySnap, { locale: 'zh-CN', sha256Hex });
    expect(emptyResolved.contentReady).toBe(true);
    const emptyRendered = renderBlockPage({
      page: createBlockPageView(emptySnap, emptyResolved),
      bundles: renderBundles,
      purpose: 'production',
      sha256Hex,
    });
    expect(emptyRendered.ok).toBe(true);
    if (emptyRendered.ok) {
      expect(emptyRendered.value.rendered.html).toContain('psb-lockup--light-subtitle-clean');
      expect(emptyRendered.value.rendered.html).not.toContain('class="psb-page-heading"');
      expect(emptyRendered.value.rendered.html).not.toContain('<img');
      expect(emptyRendered.value.rendered.html).not.toContain('sm-wfj-grid');
    }

    // 2. 缺 EXIF 与无文件名兜底：资产仅保留无 EXIF 图片且标题/说明全空时不吐 IMG_9003 与悬空点号
    const bareAssets: Asset[] = [
      {
        id: ID_ASSET_3,
        sha256: SHA_IMG_3,
        bytes: 2048,
        mime: 'image/jpeg',
        width: 1696,
        height: 960,
        originalPath: 'assets/originals/IMG_9003.JPG',
        importedAt: '2026-10-03T08:00:00.000Z',
        title: '',
        text: { 'zh-CN': '' },
        exif: null,
        params: [],
      },
    ];
    const noExifPage: PageV2 = {
      id: ID_PAGE_DETAIL,
      kind: 'detail-preset',
      parentId: null,
      title: '无参数详情',
      intro: { 'zh-CN': '' },
      inNavigation: false,
      order: 1,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'auto', footer: 'auto' },
        blocks: [
          {
            source: 'design',
            instanceId: `${ID_INST_PREFIX}92`,
            blockId: 'sm-detail-inspect',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: familyRef,
            params: {},
            bindings: { work: { type: 'current-work', fields: ['members'] } },
          },
        ],
      },
    };
    const baseBare = makeSnapshot([noExifPage], resources, family.digest, { assets: bareAssets });
    const bareWork: Work = {
      id: ID_WORK_SINGLE,
      kind: 'single',
      title: '',
      text: { 'zh-CN': '' },
      assetId: ID_ASSET_3,
      customFields: [],
      createdAt: '2026-10-01T00:00:00.000Z',
      withdrawn: false,
    };
    const bareSnap = {
      ...baseBare,
      works: [bareWork, ...baseBare.works.slice(1)],
    };
    const bareResolved = resolvePageBlocks(noExifPage, bareSnap, {
      locale: 'zh-CN',
      sha256Hex,
      currentWorkId: ID_WORK_SINGLE,
    });
    const bareRendered = renderBlockPage({
      page: createBlockPageView(bareSnap, bareResolved),
      bundles: renderBundles,
      purpose: 'production',
      sha256Hex,
    });
    expect(bareRendered.ok).toBe(true);
    if (bareRendered.ok) {
      expect(bareRendered.value.rendered.html).toContain('<img');
      expect(bareRendered.value.rendered.html).not.toContain('IMG_9003');
      expect(bareRendered.value.rendered.html).not.toContain('sm-dt1-exif');
      expect(bareRendered.value.rendered.html).not.toContain('sm-dt1-caption');
    }

    // 3. paired-compare：0 图输出 neutral-empty；1 图少图拦阻直至确认；2 图正常渲染
    const cmpZeroPage: PageV2 = {
      ...emptyWfPage,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'auto', footer: 'auto' },
        blocks: [
          {
            source: 'design',
            instanceId: `${ID_INST_PREFIX}93`,
            blockId: 'sm-cmp-paired',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: familyRef,
            params: {},
            bindings: { photos: { type: 'assets', assetIds: [] } },
          },
        ],
      },
    };
    const cmpZeroSnap = makeSnapshot([cmpZeroPage], resources, family.digest);
    const cmpZeroResolved = resolvePageBlocks(cmpZeroPage, cmpZeroSnap, {
      locale: 'zh-CN',
      sha256Hex,
    });
    expect(cmpZeroResolved.blocks[0]?.state).toBe('neutral-empty');
    const cmpZeroRendered = renderBlockPage({
      page: createBlockPageView(cmpZeroSnap, cmpZeroResolved),
      bundles: renderBundles,
      purpose: 'production',
      sha256Hex,
    });
    expect(cmpZeroRendered.ok).toBe(true);
    if (cmpZeroRendered.ok) {
      expect(cmpZeroRendered.value.rendered.html).toContain('data-neutral-state="empty"');
    }

    const cmpOnePage: PageV2 = {
      ...cmpZeroPage,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'auto', footer: 'auto' },
        blocks: [
          {
            source: 'design',
            instanceId: `${ID_INST_PREFIX}94`,
            blockId: 'sm-cmp-paired',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: familyRef,
            params: {},
            bindings: { photos: { type: 'assets', assetIds: [ID_ASSET_3] } },
          },
        ],
      },
    };
    const cmpOneSnap = makeSnapshot([cmpOnePage], resources, family.digest);
    const cmpOneResolved = resolvePageBlocks(cmpOnePage, cmpOneSnap, {
      locale: 'zh-CN',
      sha256Hex,
    });
    expect(cmpOneResolved.contentReady).toBe(false);
    expect(cmpOneResolved.diagnostics[0]?.code).toBe('block.content_insufficient');

    // 4. richText 白名单清洗：sm-about-profile 拦截 <script> 与 javascript:
    const aboutPage: PageV2 = {
      id: ID_PAGE_ABOUT,
      kind: 'about',
      parentId: null,
      title: '关于',
      intro: { 'zh-CN': '' },
      inNavigation: true,
      order: 2,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'auto', footer: 'auto' },
        blocks: [
          {
            source: 'design',
            instanceId: `${ID_INST_PREFIX}95`,
            blockId: 'sm-about-profile',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: familyRef,
            params: {},
            bindings: {
              name: { type: 'text', value: { 'zh-CN': '林岚' } },
              bio: {
                type: 'text',
                format: 'rich',
                value: {
                  'zh-CN':
                    '<p>专注<strong>纪实摄影</strong><script>alert(1)</script>与<a href="javascript:alert(2)">无效脚本</a>和<a href="https://example.com/bio">公开展讯</a></p>',
                },
              },
            },
          },
        ],
      },
    };
    const aboutSnap = makeSnapshot([aboutPage], resources, family.digest);
    const aboutResolved = resolvePageBlocks(aboutPage, aboutSnap, { locale: 'zh-CN', sha256Hex });
    const aboutRendered = renderBlockPage({
      page: createBlockPageView(aboutSnap, aboutResolved),
      bundles: renderBundles,
      purpose: 'production',
      sha256Hex,
    });
    expect(aboutRendered.ok).toBe(true);
    if (aboutRendered.ok) {
      const out = aboutRendered.value.rendered.html;
      expect(out).toMatch(/<strong\b[^>]*data-psb-instance="[^"]+"[^>]*>纪实摄影<\/strong>/u);
      expect(out).toContain('href="https://example.com/bio"');
      expect(out).not.toContain('alert(1)');
      expect(out).not.toContain('javascript:');
      expect(out).not.toContain('<img');
      expect(out).not.toContain('sm-ab1-portrait-col');
    }

    // 5. 第 2 套对照 (sm-cmp-vertical-split) 同样拦截 0图/1图，2图正常；sm-tl-chronicle 0图折叠；sm-about-contact 空二维码折叠
    const cmpSplitZeroPage: PageV2 = {
      ...cmpZeroPage,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'auto', footer: 'auto' },
        blocks: [
          {
            source: 'design',
            instanceId: `${ID_INST_PREFIX}96`,
            blockId: 'sm-cmp-vertical-split',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: familyRef,
            params: {},
            bindings: { photos: { type: 'assets', assetIds: [] } },
          },
          {
            source: 'design',
            instanceId: `${ID_INST_PREFIX}97`,
            blockId: 'sm-tl-chronicle',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: familyRef,
            params: {},
            bindings: { works: { type: 'works', workIds: [], expand: 'members' } },
          },
          {
            source: 'design',
            instanceId: `${ID_INST_PREFIX}98`,
            blockId: 'sm-about-contact',
            blockVersion: '1.0.0',
            variantId: 'default',
            family: familyRef,
            params: {},
            bindings: {
              title: { type: 'text', value: { 'zh-CN': '工作室联络' } },
              intro: {
                type: 'text',
                format: 'rich',
                value: { 'zh-CN': '<p>欢迎发送邮件<script>alert(3)</script></p>' },
              },
              qr: { type: 'assets', assetIds: [] },
            },
          },
        ],
      },
    };
    const extraSnap = makeSnapshot([cmpSplitZeroPage], resources, family.digest);
    const extraResolved = resolvePageBlocks(cmpSplitZeroPage, extraSnap, {
      locale: 'zh-CN',
      sha256Hex,
    });
    expect(extraResolved.blocks[0]?.state).toBe('neutral-empty');
    expect(extraResolved.blocks[1]?.state).toBe('ready');
    const extraRendered = renderBlockPage({
      page: createBlockPageView(extraSnap, extraResolved),
      bundles: renderBundles,
      purpose: 'production',
      sha256Hex,
    });
    expect(extraRendered.ok).toBe(true);
    if (extraRendered.ok) {
      const htmlOut = extraRendered.value.rendered.html;
      expect(htmlOut).toContain('data-neutral-state="empty"');
      expect(htmlOut).toContain('工作室联络');
      expect(htmlOut).not.toContain('alert(3)');
      expect(htmlOut).not.toContain('<img');
      expect(htmlOut).not.toContain('sm-ab3-side');
    }
  });

  it('M-03 全站外观主题切换时块 CSS 还原 --psb-* 且 :root 令牌随主题真实切换', async () => {
    const source = createNodeResourceSource(FAMILY_ROOT);
    const familyRes = await loadStyleFamily(source);
    if (!familyRes.ok) throw new Error(JSON.stringify(familyRes.diagnostics));

    const targetIds = ['sm-open-stage', 'sm-wf-justified', 'sm-cur-directory'] as const;
    const bundles: BlockBundle[] = [];
    for (const id of targetIds) {
      const res = await loadBlock(source, { blockId: id, version: '1.0.0', variantId: 'default' });
      if (!res.ok) throw new Error(`${id}: ${JSON.stringify(res.diagnostics)}`);
      bundles.push(res.value);
    }

    const resources = bundles.map((bundle) =>
      blockResourceView(bundle, {
        adapterVersion: '1.0.0',
        admission: 'production-approved',
        familyDigest: familyRes.value.digest,
      }),
    );
    const renderBundles: BlockRenderBundle[] = bundles.map((bundle, idx) =>
      toRenderBundle(bundle, resources[idx]!),
    );
    const familyRef = {
      id: familyRes.value.id,
      version: familyRes.value.version,
      digest: familyRes.value.digest,
    };
    const makeHomePage = (prefix: string): PageV2 => ({
      id: ID_PAGE_HOME,
      kind: 'home',
      parentId: null,
      title: '首页',
      intro: { 'zh-CN': '' },
      inNavigation: true,
      order: 0,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'auto', footer: 'auto' },
        blocks: bundles.map((bundle, idx) => ({
          source: 'design',
          instanceId: `${prefix}${idx + 1}`,
          blockId: bundle.manifest.id,
          blockVersion: '1.0.0',
          variantId: 'default',
          family: familyRef,
          params: {},
          bindings: defaultBindingsForBundle(bundle),
        })),
      },
    });

    const aboutPage: PageV2 = {
      id: ID_PAGE_ABOUT,
      kind: 'about',
      parentId: null,
      title: '关于',
      intro: { 'zh-CN': '' },
      inNavigation: true,
      order: 1,
      withdrawn: false,
      layout: { mode: 'blocks', chrome: { navigation: 'auto', footer: 'auto' }, blocks: [] },
    };

    const purePage = makeHomePage(`${ID_INST_PREFIX}1`);
    const darkPage = makeHomePage(`${ID_INST_PREFIX}2`);
    const pureSnap = makeSnapshot([purePage, aboutPage], resources, familyRes.value.digest, {
      theme: {
        palette: 'pure',
        fontPair: 'sans-modern',
        radiusTier: 'soft',
        buttonKit: 'minimal-rail',
        scalePreset: 'standard',
      },
    });
    const darkSnap = makeSnapshot([darkPage, aboutPage], resources, familyRes.value.digest, {
      theme: {
        palette: 'darkroom',
        fontPair: 'serif-editorial',
        radiusTier: 'round',
        buttonKit: 'orb-arrow',
        scalePreset: 'display',
      },
    });

    const pureResolved = resolvePageBlocks(purePage, pureSnap, { locale: 'zh-CN', sha256Hex });
    const darkResolved = resolvePageBlocks(darkPage, darkSnap, { locale: 'zh-CN', sha256Hex });
    const pureRendered = renderBlockPage({
      page: createBlockPageView(pureSnap, pureResolved),
      bundles: renderBundles,
      purpose: 'production',
      sha256Hex,
    });
    const darkRendered = renderBlockPage({
      page: createBlockPageView(darkSnap, darkResolved),
      bundles: renderBundles,
      purpose: 'production',
      sha256Hex,
    });

    expect(pureRendered.ok, JSON.stringify(pureRendered)).toBe(true);
    expect(darkRendered.ok, JSON.stringify(darkRendered)).toBe(true);
    if (!pureRendered.ok || !darkRendered.ok) return;

    const collectCss = (r: typeof pureRendered.value): string =>
      r.resources
        .filter((res) => res.kind === 'style')
        .map((res) => new TextDecoder().decode(res.bytes))
        .join('\n');

    const pureCss = collectCss(pureRendered.value);
    const darkCss = collectCss(darkRendered.value);
    expect(pureCss).not.toMatch(new RegExp(`--${ID_INST_PREFIX}1[123]-psb-`));
    expect(darkCss).not.toMatch(new RegExp(`--${ID_INST_PREFIX}2[123]-psb-`));
    expect(pureCss).toContain('var(--psb-font-display');
    expect(pureCss).toContain('var(--psb-font-mono');
    expect(pureCss).toContain('var(--psb-radius-inner');
    expect(pureCss).toContain('--psb-bg:#FAFAFA');
    expect(darkCss).toContain('--psb-bg:#0b0c0e');
    expect(darkCss).toContain('--psb-radius-card:12px');
    expect(pureRendered.value.rendered.html).toContain('data-psb-light="true"');
    expect(pureRendered.value.rendered.html).toContain('data-button-kit="minimal-rail"');
    expect(darkRendered.value.rendered.html).toContain('data-psb-light="false"');
    expect(darkRendered.value.rendered.html).toContain('data-button-kit="orb-arrow"');
  });
});
