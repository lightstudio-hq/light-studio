import { describe, expect, it } from 'vitest';

import type { BlockBundle } from '../../../packages/templates/src/block-load.js';
import { prepareBlockMarkup } from '../../../packages/templates/src/block-render.js';

const SHA = 'a'.repeat(64);

function makeTestBundle(html: string, richText = false): BlockBundle {
  const manifest: BlockBundle['manifest'] = {
    manifestVersion: 1,
    renderContractVersion: 4,
    id: 'gate2-reg-block',
    version: '1.0.0',
    styleFamilyId: 'folio-paper',
    familyVersion: '1.0.0',
    name: { 'zh-CN': '回归测试块' },
    category: 'gallery',
    provenance: { status: 'approved', archiveBatch: 'gate2-regression' },
    pageKinds: ['home'],
    inputs: richText
      ? [
          {
            name: 'bio',
            type: 'text',
            required: false,
            role: 'content',
            localizable: true,
            richText: true,
          },
        ]
      : [],
    fonts: [],
    variants: [
      {
        id: 'default',
        name: { 'zh-CN': '默认' },
        files: {
          html: { path: 'index.html', sha256: SHA, bytes: html.length },
          css: { path: 'style.css', sha256: SHA, bytes: 20 },
        },
      },
    ],
    digest: SHA,
  };
  return {
    manifest,
    variant: manifest.variants[0]!,
    html,
    css: '.wrap { display: block; }',
    files: [],
  };
}

describe('Stage 4 Gate 2 回归用例', () => {
  it('{{item.exifLine}} 在 locationNameOverride 为纯空白时应与 {{item.locationName}} 一致回退到 locationName', () => {
    const bundle = makeTestBundle(
      '<div class="wrap">{{#items}}<img src="{{item.image}}" alt="{{item.alt}}"><span class="loc">{{item.locationName}}</span><span class="exif">{{item.exifLine}}</span>{{/items}}</div>',
    );
    const res = prepareBlockMarkup(bundle, {
      instanceId: 'i-reg-exif',
      items: [
        {
          image: 'assets/a.webp',
          alt: '',
          title: '',
          locationName: 'Tokyo',
          locationNameOverride: '   ',
          exif: {
            capturedAt: null,
            camera: 'M11',
            lens: null,
            focalLength: null,
            aperture: null,
            shutter: null,
            iso: null,
            location: null,
            readOk: true,
          },
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.html).toMatch(/<span class="loc"[^>]*>Tokyo<\/span>/);
    expect(res.value.html).toMatch(/<span class="exif"[^>]*>Tokyo · M11<\/span>/);
  });

  it('{{richtext.*}} 允许安全页内锚点 #top 且在 adapted=true (reinstanceBlock) 下不因缺少 data-psb-instance 失败', () => {
    const unadaptedBundle = makeTestBundle('<div class="wrap">{{richtext.bio}}</div>', true);
    const hashAnchorRes = prepareBlockMarkup(unadaptedBundle, {
      instanceId: 'i-reg-rt-hash',
      items: [],
      text: { bio: '<p><a href="#top">回到顶部</a></p>' },
    });
    expect(hashAnchorRes.ok).toBe(true);
    if (hashAnchorRes.ok) {
      expect(hashAnchorRes.value.html).toContain('href="#top"');
    }

    const adaptedBundle: BlockBundle = {
      ...makeTestBundle(
        '<div class="wrap" data-psb-instance="i-old" data-psb-root="i-old">{{richtext.bio}}</div>',
        true,
      ),
      css: '.wrap[data-psb-instance="i-old"] { display: block; }',
    };
    const adaptedRes = prepareBlockMarkup(adaptedBundle, {
      instanceId: 'i-reg-rt-adapted',
      adapted: true,
      items: [],
      text: { bio: '<p>Hello <strong>World</strong></p>' },
    });
    expect(adaptedRes.ok).toBe(true);
    if (adaptedRes.ok) {
      expect(adaptedRes.value.html).toContain(
        '<strong data-psb-instance="i-reg-rt-adapted">World</strong>',
      );
    }
  });

  it('{{richtext.*}} 延迟水合占位符不得被 items / linkLists / params 中的同名文本伪造或破坏属性边界', () => {
    const bundle = makeTestBundle(
      '<div class="wrap">{{richtext.bio}}{{#items}}<img src="{{item.image}}" alt="{{item.alt}}"><span>{{item.title}}</span>{{/items}}{{#links.nav}}<a href="{{link.href}}">{{link.label}}</a>{{/links.nav}}</div>',
      true,
    );
    const res = prepareBlockMarkup(bundle, {
      instanceId: 'i-reg-spoof',
      items: [
        {
          image: 'assets/a.webp',
          alt: 'PSBHTMLSLOT_0_END',
          title: 'PSBHTMLSLOT_99_END',
        },
      ],
      text: {
        bio: '<p><a href="https://example.com">link</a></p>',
      },
      linkLists: {
        nav: [{ label: 'PSBHTMLSLOT_0_END', href: '/about' }],
      },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.html).toContain('alt="PSBHTMLSLOT_0_END"');
    expect(res.value.html).toContain('>PSBHTMLSLOT_99_END</span>');
    expect(res.value.html).toContain('>PSBHTMLSLOT_0_END</a>');
  });
});
