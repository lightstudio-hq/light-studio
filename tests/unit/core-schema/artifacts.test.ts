import { describe, expect, it } from 'vitest';
import {
  AssetArtifactSchema,
  PageArtifactKindSchema,
  PageArtifactSchema,
  SiteManifestSchema,
  SourceFingerprintScopeSchema,
} from '../../../packages/core-schema/src/artifacts.js';

// U- 用例：覆盖 docs/specs/build-output.md §3–§4、§9 的产物形状与排序约束
// （ADR-0016 / D-067～D-070）；只断言结构与边界，不断言诊断文案。
const PAGE_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAZ';
const ASSET_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const BUILD_ID = '01ARZ3NDEKTSV4RRFFQ69G5FB1';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

const pageArtifactFixture = {
  id: PAGE_ID,
  kind: 'page',
  path: 'works/index.html',
  address: 'works',
  title: '作品',
  bytes: 1024,
  sha256: SHA_A,
  inputDigest: SHA_B,
  inputs: [
    { path: 'content/pages/works.md', sha256: SHA_A },
    { path: 'templates/default/page.css', sha256: SHA_B },
  ],
  indexable: true,
  hreflang: [{ locale: 'en', address: 'works' }],
};

const assetFileFixture = {
  path: 'assets/works/01ARZ3NDEKTSV4RRFFQ69G5FAZ/480.avif',
  w: 480,
  format: 'avif',
  bytes: 2048,
  sha256: SHA_A,
};

const assetArtifactFixture = {
  assetId: ASSET_ID,
  sha256: SHA_A,
  width: 4000,
  height: 3000,
  files: [
    assetFileFixture,
    {
      ...assetFileFixture,
      path: 'assets/works/01ARZ3NDEKTSV4RRFFQ69G5FAZ/960.webp',
      w: 960,
      format: 'webp',
      bytes: 4096,
    },
    {
      ...assetFileFixture,
      path: 'assets/works/01ARZ3NDEKTSV4RRFFQ69G5FAZ/1600.jpeg',
      w: 1600,
      format: 'jpeg',
      bytes: 8192,
    },
  ],
  usedBy: [PAGE_ID],
};

const manifestFixture = {
  schemaVersion: 1,
  toolVersion: '0.1.0',
  renderContractVersion: 1,
  builtAt: '2026-10-18T10:00:00.000Z',
  buildId: BUILD_ID,
  locale: 'zh',
  sourceLocale: 'zh',
  preset: 'default',
  presetDigest: SHA_A,
  site: { name: '摄影集', author: '张三', basePath: '' },
  pages: [pageArtifactFixture],
  assets: [assetArtifactFixture],
  sourceFingerprints: {
    content: SHA_A,
    project: SHA_A,
    templates: SHA_B,
    renderer: SHA_A,
    assets: SHA_B,
  },
  inputCounts: { works: 2, assets: 1, pages: 1, collections: 0 },
};

describe('SourceFingerprintScopeSchema', () => {
  it('五个 scope 全部通过，第六个值失败', () => {
    for (const scope of ['content', 'project', 'templates', 'renderer', 'assets']) {
      expect(SourceFingerprintScopeSchema.safeParse(scope).success).toBe(true);
    }
    expect(SourceFingerprintScopeSchema.safeParse('pages').success).toBe(false);
  });
});

describe('PageArtifactKindSchema', () => {
  it('只接受契约里的四类产物', () => {
    for (const kind of ['page', 'detail', 'moved-alias', 'withdrawn']) {
      expect(PageArtifactKindSchema.safeParse(kind).success).toBe(true);
    }
    expect(PageArtifactKindSchema.safeParse('index').success).toBe(false);
  });
});

describe('PageArtifactSchema', () => {
  it('接受合法样例', () => {
    expect(PageArtifactSchema.safeParse(pageArtifactFixture).success).toBe(true);
  });

  it('path 必须是产物根下的相对 HTML 路径', () => {
    expect(
      PageArtifactSchema.safeParse({ ...pageArtifactFixture, path: '/works/index.html' }).success,
    ).toBe(false);
    expect(
      PageArtifactSchema.safeParse({ ...pageArtifactFixture, path: 'works/index' }).success,
    ).toBe(false);
    expect(
      PageArtifactSchema.safeParse({ ...pageArtifactFixture, path: 'works\\index.html' }).success,
    ).toBe(false);
  });

  it('inputs 必须按 path 严格升序', () => {
    const unsortedInputs = [
      { path: 'templates/default/page.css', sha256: SHA_B },
      { path: 'content/pages/works.md', sha256: SHA_A },
    ];
    expect(
      PageArtifactSchema.safeParse({ ...pageArtifactFixture, inputs: unsortedInputs }).success,
    ).toBe(false);
  });

  it('kind 只接受四类产物', () => {
    for (const kind of ['page', 'detail', 'moved-alias', 'withdrawn']) {
      expect(PageArtifactSchema.safeParse({ ...pageArtifactFixture, kind }).success).toBe(true);
    }
    expect(PageArtifactSchema.safeParse({ ...pageArtifactFixture, kind: 'index' }).success).toBe(
      false,
    );
  });

  it('address 与 hreflang.address 支持多段子页路径并拒绝非法路径段', () => {
    expect(
      PageArtifactSchema.safeParse({
        ...pageArtifactFixture,
        address: 'series/kyoto',
        hreflang: [{ locale: 'en', address: 'series/kyoto' }],
      }).success,
    ).toBe(true);

    for (const bad of ['', '/works', 'works/', 'a//b', 'a\\b', '.', '..', 'a/../b', 'a/./b']) {
      expect(PageArtifactSchema.safeParse({ ...pageArtifactFixture, address: bad }).success).toBe(
        false,
      );
      expect(
        PageArtifactSchema.safeParse({
          ...pageArtifactFixture,
          hreflang: [{ locale: 'en', address: bad }],
        }).success,
      ).toBe(false);
    }
  });

  it('indexable 必须是布尔', () => {
    expect(PageArtifactSchema.safeParse({ ...pageArtifactFixture, indexable: false }).success).toBe(
      true,
    );
    expect(
      PageArtifactSchema.safeParse({ ...pageArtifactFixture, indexable: 'false' }).success,
    ).toBe(false);
  });
});

describe('AssetArtifactSchema', () => {
  it('接受 files 按 w 升序的合法样例', () => {
    expect(AssetArtifactSchema.safeParse(assetArtifactFixture).success).toBe(true);
  });

  it('files 必须按 w 升序（同 w 允许 webp/avif 双格式，乱序仍拒）', () => {
    const reversedFiles = [...assetArtifactFixture.files].reverse();
    expect(
      AssetArtifactSchema.safeParse({ ...assetArtifactFixture, files: reversedFiles }).success,
    ).toBe(false);

    // §7 每档固定生成 webp + avif：同 w 双格式是契约要求的常态（D-094 接线实测），
    // 「按 w 升序」按非严格（≤）校验。
    const sameWidthPair = [
      { ...assetFileFixture, w: 480, format: 'webp' as const },
      { ...assetFileFixture, w: 480, format: 'avif' as const },
    ];
    expect(
      AssetArtifactSchema.safeParse({ ...assetArtifactFixture, files: sameWidthPair }).success,
    ).toBe(true);

    // 乱序（大 w 在前）依然非法。
    const outOfOrder = [assetArtifactFixture.files[1], assetArtifactFixture.files[0]];
    expect(
      AssetArtifactSchema.safeParse({ ...assetArtifactFixture, files: outOfOrder }).success,
    ).toBe(false);
  });

  it('format 只接受 avif / webp / jpeg', () => {
    for (const format of ['avif', 'webp', 'jpeg']) {
      expect(
        AssetArtifactSchema.safeParse({
          ...assetArtifactFixture,
          files: [{ ...assetFileFixture, format }],
        }).success,
      ).toBe(true);
    }
    expect(
      AssetArtifactSchema.safeParse({
        ...assetArtifactFixture,
        files: [{ ...assetFileFixture, format: 'png' }],
      }).success,
    ).toBe(false);
    expect(
      AssetArtifactSchema.safeParse({
        ...assetArtifactFixture,
        files: [{ ...assetFileFixture, format: 'jpg' }],
      }).success,
    ).toBe(false);
  });
});

describe('SiteManifestSchema', () => {
  it('接受最小合法样例', () => {
    expect(SiteManifestSchema.safeParse(manifestFixture).success).toBe(true);
  });

  it('warnings 缺省为 {}，显式计数通过、负数拒绝', () => {
    expect(SiteManifestSchema.parse(manifestFixture).warnings).toEqual({});
    expect(
      SiteManifestSchema.safeParse({ ...manifestFixture, warnings: { 'build.stale': 2 } }).success,
    ).toBe(true);
    expect(
      SiteManifestSchema.safeParse({ ...manifestFixture, warnings: { 'build.stale': -1 } }).success,
    ).toBe(false);
  });

  it('schemaVersion 目前只接受 1', () => {
    expect(SiteManifestSchema.safeParse({ ...manifestFixture, schemaVersion: 2 }).success).toBe(
      false,
    );
    expect(SiteManifestSchema.safeParse({ ...manifestFixture, schemaVersion: '1' }).success).toBe(
      false,
    );
  });

  it('builtAt 只接受 UTC 毫秒时间戳', () => {
    expect(
      SiteManifestSchema.safeParse({ ...manifestFixture, builtAt: '2026-10-18T10:00:00Z' }).success,
    ).toBe(false);
    expect(
      SiteManifestSchema.safeParse({
        ...manifestFixture,
        builtAt: '2026-10-18T10:00:00.000+08:00',
      }).success,
    ).toBe(false);
  });

  it('site.basePath 受 zBasePath 约束', () => {
    expect(
      SiteManifestSchema.safeParse({
        ...manifestFixture,
        site: { ...manifestFixture.site, basePath: '/portfolio' },
      }).success,
    ).toBe(true);
    expect(
      SiteManifestSchema.safeParse({
        ...manifestFixture,
        site: { ...manifestFixture.site, basePath: 'portfolio' },
      }).success,
    ).toBe(false);
    expect(
      SiteManifestSchema.safeParse({
        ...manifestFixture,
        site: { ...manifestFixture.site, basePath: '/portfolio/' },
      }).success,
    ).toBe(false);
  });

  it('sourceFingerprints 五键与 inputCounts 四键都是必填', () => {
    const missingFingerprint: Record<string, unknown> = { ...manifestFixture.sourceFingerprints };
    delete missingFingerprint['assets'];
    expect(
      SiteManifestSchema.safeParse({ ...manifestFixture, sourceFingerprints: missingFingerprint })
        .success,
    ).toBe(false);

    const missingCount: Record<string, unknown> = { ...manifestFixture.inputCounts };
    delete missingCount['collections'];
    expect(
      SiteManifestSchema.safeParse({ ...manifestFixture, inputCounts: missingCount }).success,
    ).toBe(false);
  });
});
