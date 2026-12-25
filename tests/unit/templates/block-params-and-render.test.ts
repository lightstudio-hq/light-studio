import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { BlockBundle } from '../../../packages/templates/src/block-load.js';
import { prepareBlockMarkup } from '../../../packages/templates/src/block-render.js';
import { blockResourceView } from '../../../packages/templates/src/index.js';

function makeBundle(
  options: {
    html?: string;
    css?: string;
    paramsSchema?: BlockBundle['variant']['paramsSchema'];
  } = {},
): BlockBundle {
  const html =
    options.html ??
    '<section class="hero">{{#items}}<figure><img src="{{item.image}}" alt="{{item.alt}}"><figcaption>{{item.title}}</figcaption></figure>{{/items}}</section>';
  const css =
    options.css ??
    '.hero { accent-color: var(--psb-param-accent); gap: var(--psb-param-layout_gap); }';
  const digest = 'a'.repeat(64);
  const variant: BlockBundle['variant'] = {
    id: 'default',
    name: { 'zh-CN': '默认', en: 'Default' },
    files: {
      html: { path: 'index.html', sha256: digest, bytes: Buffer.byteLength(html) },
      css: { path: 'style.css', sha256: digest, bytes: Buffer.byteLength(css) },
    },
    ...(options.paramsSchema === undefined ? {} : { paramsSchema: options.paramsSchema }),
  };
  return {
    manifest: {
      manifestVersion: 1,
      renderContractVersion: 3,
      id: 'hero-test',
      version: '1.0.0',
      styleFamilyId: 'folio-test',
      familyVersion: '1.0.0',
      name: { 'zh-CN': '测试头图', en: 'Test Hero' },
      category: 'hero',
      provenance: {
        status: 'approved',
        archiveBatch: 'test',
      },
      pageKinds: ['home', 'custom'],
      inputs: [
        {
          name: 'photos',
          type: 'assets',
          required: false,
          role: 'content',
          localizable: false,
        },
      ],
      fonts: [],
      variants: [variant],
      digest,
    },
    variant,
    html,
    css,
    files: [],
  };
}

describe('templates resolveParams defaults & prepareBlockMarkup rendering', () => {
  it('resolveParams 在校验通过后递归合并默认参数且保留显式 falsy 值', () => {
    const bundle = makeBundle({
      paramsSchema: {
        type: 'object',
        additionalProperties: false,
        default: { accent: '#111111' },
        properties: {
          accent: { type: 'string', default: '#222222' },
          showTitle: { type: 'boolean', default: true },
          columns: { type: 'integer', minimum: 0, maximum: 6, default: 3 },
          subtitle: { type: 'string', default: '默认副标题' },
          layout: {
            type: 'object',
            additionalProperties: false,
            properties: {
              gap: { type: 'integer', minimum: 0, default: 24 },
              align: { type: 'enum', values: ['left', 'center'], default: 'center' },
            },
          },
        },
      },
    });
    const resource = blockResourceView(bundle, {
      adapterVersion: 'w16-s3-content-v1',
      admission: 'production-approved',
    });

    const defaulted = resource.resolveParams({});
    expect(defaulted).toEqual({
      ok: true,
      value: {
        accent: '#111111',
        showTitle: true,
        columns: 3,
        subtitle: '默认副标题',
        layout: {
          gap: 24,
          align: 'center',
        },
      },
    });

    const explicitFalsy = resource.resolveParams({
      showTitle: false,
      columns: 0,
      subtitle: '',
      layout: { gap: 0 },
    });
    expect(explicitFalsy).toEqual({
      ok: true,
      value: {
        accent: '#111111',
        showTitle: false,
        columns: 0,
        subtitle: '',
        layout: {
          gap: 0,
          align: 'center',
        },
      },
    });

    const invalid = resource.resolveParams({ columns: 99 });
    expect(invalid).toEqual({ ok: false, fields: ['$'] });
  });

  it('prepareBlockMarkup 注入块根参数属性/CSS变量、还原 var(--psb-param-*) 并生成准确 CSP styleHashes', () => {
    const bundle = makeBundle({
      html: '<section class="hero" style="margin:0">{{#items}}<img src="{{item.image}}" alt="{{item.alt}}">{{/items}}</section>',
      css: '.hero { color: var(--psb-param-accent); padding: var(--psb-param-gap); }',
    });

    const prepared = prepareBlockMarkup(bundle, {
      instanceId: 'blk-1',
      items: [{ image: 'assets/demo-480.webp', alt: 'Demo', title: 'Demo' }],
      params: {
        accent: '#ff5500',
        gap: 16,
        enabled: true,
        nested: { skipMe: 1 },
      },
    });

    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;

    expect(prepared.value.html).toContain('data-psb-root="blk-1"');
    expect(prepared.value.html).toContain('data-psb-param-accent="#ff5500"');
    expect(prepared.value.html).toContain('data-psb-param-gap="16"');
    expect(prepared.value.html).toContain('data-psb-param-enabled="true"');
    expect(prepared.value.html).not.toContain('data-psb-param-nested');

    const styleMatch = /style="([^"]+)"/u.exec(prepared.value.html);
    expect(styleMatch).not.toBeNull();
    const rawStyle = styleMatch?.[1] ?? '';
    expect(rawStyle).toContain('margin:0');
    expect(rawStyle).toContain('--psb-param-accent:#ff5500');
    expect(rawStyle).toContain('--psb-param-gap:16');
    expect(rawStyle).toContain('--psb-param-enabled:true');
    expect(rawStyle).not.toContain(';;');

    const expectedHash = `'sha256-${createHash('sha256').update(rawStyle).digest('base64')}'`;
    expect(prepared.value.styleHashes).toContain(expectedHash);

    // adaptBlock 后 var(--psb-param-*) 被 rewriteCss 还原，不被 --blk-1- 前缀破坏
    expect(prepared.value.css).toContain('var(--psb-param-accent)');
    expect(prepared.value.css).toContain('var(--psb-param-gap)');
    expect(prepared.value.css).not.toContain('--blk-1-psb-param-');

    const adaptedBundle = makeBundle({
      html: '<section data-psb-instance="old-1" data-psb-root="old-1" class="hero"><img data-psb-instance="old-1" src="{{item.0.image}}" alt="{{item.0.alt}}"></section>',
      css: ':where([data-psb-instance="old-1"]) .hero { color: var(--old-1-psb-param-accent); }',
    });
    const reinstanced = prepareBlockMarkup(adaptedBundle, {
      instanceId: 'blk-2',
      adapted: true,
      items: [{ image: 'assets/demo-480.webp', alt: 'Demo', title: 'Demo' }],
      params: { accent: '#00aa55' },
    });
    expect(reinstanced.ok).toBe(true);
    if (!reinstanced.ok) return;
    expect(reinstanced.value.html).toContain('data-psb-root="blk-2"');
    expect(reinstanced.value.html).toContain('data-psb-param-accent="#00aa55"');
    expect(reinstanced.value.html).toContain('--psb-param-accent:#00aa55');
    expect(reinstanced.value.styleHashes).toHaveLength(1);
    expect(reinstanced.value.css).toContain('var(--psb-param-accent)');
    expect(reinstanced.value.css).not.toContain('--old-1-');
    expect(reinstanced.value.css).not.toContain('--blk-2-psb-param-');
  });

  it('带恶意分号/花括号/url(...) 的参数值走安全 CSS 字符串转义且空 params 不产生空 style 属性', () => {
    const bundle = makeBundle();

    const unsafeParamResult = prepareBlockMarkup(bundle, {
      instanceId: 'blk-safe',
      items: [{ image: 'assets/demo-480.webp', alt: 'Demo', title: 'Demo' }],
      params: {
        accent: 'red; } body { background: url(https://evil.test/x)',
      },
    });

    expect(unsafeParamResult.ok).toBe(true);
    if (!unsafeParamResult.ok) return;

    const styleMatch = /style="([^"]*)"/u.exec(unsafeParamResult.value.html);
    expect(styleMatch).not.toBeNull();
    const decodedStyle = (styleMatch?.[1] ?? '').replaceAll('&quot;', '"');
    expect(decodedStyle).toContain('--psb-param-accent:"');
    expect(decodedStyle).toContain('\\7d');
    expect(decodedStyle).toContain('\\7b');

    const expectedHash = `'sha256-${createHash('sha256').update(decodedStyle).digest('base64')}'`;
    expect(unsafeParamResult.value.styleHashes).toEqual([expectedHash]);

    const emptyParamResult = prepareBlockMarkup(bundle, {
      instanceId: 'blk-empty',
      items: [{ image: 'assets/demo-480.webp', alt: 'Demo', title: 'Demo' }],
      params: {},
    });
    expect(emptyParamResult.ok).toBe(true);
    if (!emptyParamResult.ok) return;
    expect(emptyParamResult.value.html).not.toContain('style=');
    expect(emptyParamResult.value.styleHashes).toEqual([]);
  });

  it('拦截模板手写 srcset 与未入白名单/外链 item.srcset，放行受控多档 variants', () => {
    const templateSrcsetBundle = makeBundle({
      html: '<section><img src="{{item.0.image}}" srcset="assets/other.jpg 2x" alt="{{item.0.alt}}"></section>',
    });
    const blockedTemplate = prepareBlockMarkup(templateSrcsetBundle, {
      instanceId: 'blk-tpl-srcset',
      items: [{ image: 'assets/demo-480.webp', alt: 'Demo', title: 'Demo' }],
    });
    expect(blockedTemplate.ok).toBe(false);

    const bundle = makeBundle();
    const blockedExternal = prepareBlockMarkup(bundle, {
      instanceId: 'blk-ext-srcset',
      items: [
        {
          image: 'assets/demo-480.webp',
          alt: 'Demo',
          title: 'Demo',
          variants: [
            { url: 'assets/demo-480.webp', w: 480, format: 'webp' },
            { url: 'assets/demo-960.webp', w: 960, format: 'webp' },
          ],
          srcset: 'assets/demo-480.webp 480w, https://evil.test/steal.webp 960w',
          sizes: '100vw',
        },
      ],
    });
    expect(blockedExternal.ok).toBe(false);

    const allowed = prepareBlockMarkup(bundle, {
      instanceId: 'blk-ok-srcset',
      items: [
        {
          image: 'assets/demo-480.webp',
          alt: 'Demo',
          title: 'Demo',
          width: 1600,
          height: 1200,
          variants: [
            { url: 'assets/demo-480.webp', w: 480, format: 'webp' },
            { url: 'assets/demo-960.webp', w: 960, format: 'webp' },
          ],
          srcset: 'assets/demo-480.webp 480w, assets/demo-960.webp 960w',
          sizes: '(min-width: 767px) 50vw, 100vw',
        },
      ],
    });
    expect(allowed.ok).toBe(true);
    if (!allowed.ok) return;
    expect(allowed.value.html).toContain('width="1600"');
    expect(allowed.value.html).toContain('height="1200"');
    expect(allowed.value.html).toContain(
      'srcset="assets/demo-480.webp 480w, assets/demo-960.webp 960w"',
    );
    expect(allowed.value.html).toContain('sizes="(min-width: 767px) 50vw, 100vw"');
    expect(allowed.value.usedUrls).toContain('assets/demo-480.webp');
    expect(allowed.value.usedUrls).toContain('assets/demo-960.webp');
  });

  it('M-03 还原未在块内声明的全站 --psb-* 主题/按钮令牌，同时保留块局部覆写与私有变量', () => {
    const globalBundle = makeBundle({
      html: '<section class="hero" style="color: var(--psb-ink); border-color: var(--sw-border)"><span style="font-size: calc(16px * var(--psb-scale-mul))">A</span></section>',
      css: '.hero { background: var(--psb-bg, var(--psb-bg-alt, #fff)); color: var(--psb-ink); font-family: var(--psb-font-display); border-radius: var(--psb-radius-card); max-width: var(--psb-measure-prose); accent-color: var(--psb-accent); border-color: var(--sw-border); }',
    });

    const preparedGlobal = prepareBlockMarkup(globalBundle, {
      instanceId: 'blk-m03',
      items: [],
      params: { accent: '#0088ff' },
    });
    expect(preparedGlobal.ok).toBe(true);
    if (!preparedGlobal.ok) return;

    // 未在块内声明的全局 --psb-*（含嵌套 fallback）应还原为 global var(--psb-*)
    expect(preparedGlobal.value.css).toContain('var(--psb-bg, var(--psb-bg-alt, #fff))');
    expect(preparedGlobal.value.css).toContain('var(--psb-ink)');
    expect(preparedGlobal.value.css).toContain('var(--psb-font-display)');
    expect(preparedGlobal.value.css).toContain('var(--psb-radius-card)');
    expect(preparedGlobal.value.css).toContain('var(--psb-measure-prose)');
    expect(preparedGlobal.value.css).toContain('var(--psb-accent)');
    expect(preparedGlobal.value.html).toContain('var(--psb-ink)');
    expect(preparedGlobal.value.html).toContain('var(--psb-scale-mul)');
    // 私有 --sw-* 变量与内联私有引用保持实例化前缀
    expect(preparedGlobal.value.css).toContain('--blk-m03-sw-border');
    expect(preparedGlobal.value.css).not.toContain('var(--sw-border)');

    const overrideBundle = makeBundle({
      css: [
        '.hero-local { --psb-bg: #123456; background: var(--psb-bg); color: var(--psb-ink); }',
        '@property --psb-custom { syntax: "<color>"; inherits: false; initial-value: #ff0000; }',
        '.hero-prop { color: var(--psb-custom); }',
      ].join('\n'),
    });
    const preparedOverride = prepareBlockMarkup(overrideBundle, {
      instanceId: 'blk-m03b',
      items: [],
    });
    expect(preparedOverride.ok).toBe(true);
    if (!preparedOverride.ok) return;
    // 块自身声明/覆写的 --psb-bg 与 @property --psb-custom 保留实例化前缀；未声明的 --psb-ink 还原为全局
    expect(preparedOverride.value.css).toContain('--blk-m03b-psb-bg: #123456');
    expect(preparedOverride.value.css).toContain('var(--blk-m03b-psb-bg)');
    expect(preparedOverride.value.css).toContain('var(--blk-m03b-psb-custom)');
    expect(preparedOverride.value.css).toContain('var(--psb-ink)');
  });

  it('按条目序号精确绑定 img 元数据：同图双条目及单条目双 img 互不串位', () => {
    const dualImgBundle = makeBundle({
      html: '<section class="grid">{{#items}}<article><img class="a" src="{{item.image}}" alt="{{item.title}}" /><img class="b" src="{{item.image}}" alt="" /></article>{{/items}}</section>',
      css: '.grid { display: grid; }',
    });
    const rendered = prepareBlockMarkup(dualImgBundle, {
      instanceId: 'blk-aud183',
      lightbox: true,
      items: [
        {
          image: 'assets/same.webp',
          alt: 'First',
          title: 'First',
          width: 1000,
          height: 800,
          caption: 'First Caption',
        },
        {
          image: 'assets/same.webp',
          alt: 'Second',
          title: 'Second',
          width: 2000,
          height: 1200,
          caption: 'Second Caption',
          focalPoint: { x: 0.2, y: 0.8 },
        },
      ],
    });
    expect(rendered.ok).toBe(true);
    if (!rendered.ok) return;
    expect(rendered.value.html).not.toContain('PSBITEMIMG');
    const articles = rendered.value.html.split(/<article\b[^>]*>/u).slice(1);
    expect(articles).toHaveLength(2);
    const firstImgs = articles[0]!.match(/<img[^>]+>/gu) ?? [];
    const secondImgs = articles[1]!.match(/<img[^>]+>/gu) ?? [];
    expect(firstImgs).toHaveLength(2);
    expect(secondImgs).toHaveLength(2);
    for (const tag of firstImgs) {
      expect(tag).toContain('src="assets/same.webp"');
      expect(tag).toContain('width="1000"');
      expect(tag).toContain('height="800"');
      expect(tag).toContain('data-psb-lb-caption="First Caption"');
    }
    for (const tag of secondImgs) {
      expect(tag).toContain('src="assets/same.webp"');
      expect(tag).toContain('width="2000"');
      expect(tag).toContain('height="1200"');
      expect(tag).toContain('data-psb-lb-caption="Second Caption"');
      expect(tag).toContain('object-position:20% 80%');
    }
  });
});
