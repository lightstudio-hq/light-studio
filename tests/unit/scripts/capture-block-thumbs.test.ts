import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

interface CaptureModule {
  readonly parseArgs: (argv: readonly string[]) => {
    readonly family: 'all' | 'swiss-editorial' | 'soft-minimal';
    readonly blocks?: readonly string[];
    readonly variants?: readonly string[];
    readonly concurrency: number;
    readonly skipExisting: boolean;
    readonly refreshDigests: boolean;
    readonly targetRoot?: string;
  };
  readonly resolveVariantThumbSpec: (
    blockDir: string,
    variantId: string,
  ) => {
    readonly isDefault: boolean;
    readonly darkRel: string;
    readonly lightRel: string;
    readonly darkPath: string;
    readonly lightPath: string;
  };
  readonly hasExistingVariantThumbs: (
    blockDir: string,
    rawManifest: Record<string, unknown>,
    variantId: string,
    fileExists?: (path: string) => boolean,
  ) => boolean;
  readonly applyVariantPreviewToManifest: (
    manifestObj: Record<string, unknown>,
    variantId: string,
    sourceViewport?: string,
  ) => Record<string, unknown>;
  readonly captureBlockThumbs: (options?: {
    readonly targetRoot?: string;
    readonly family?: 'all' | 'swiss-editorial' | 'soft-minimal';
    readonly blocks?: readonly string[];
    readonly variants?: readonly string[];
    readonly concurrency?: number;
    readonly skipExisting?: boolean;
    readonly refreshDigests?: boolean;
  }) => Promise<{
    readonly captured: number;
    readonly skipped: number;
    readonly failed: readonly {
      readonly familyId: string;
      readonly blockId: string;
      readonly variantId: string;
      readonly error: string;
    }[];
    readonly total: number;
  }>;
}

interface RefreshModule {
  readonly computeManifestDigest: (manifest: Record<string, unknown>) => string;
  readonly refreshBlockDigests: (options?: {
    readonly repoRoot?: string;
    readonly family?: 'all' | 'swiss-editorial' | 'soft-minimal';
    readonly check?: boolean;
  }) => Promise<{ readonly ok: boolean; readonly mismatches: readonly unknown[] }>;
}

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const CAPTURE_SCRIPT = join(REPO_ROOT, 'scripts', 'capture-block-thumbs.mjs');
const REFRESH_SCRIPT = join(REPO_ROOT, 'scripts', 'refresh-block-digests.mjs');

async function loadModules(): Promise<{ capture: CaptureModule; refresh: RefreshModule }> {
  const [capture, refresh] = await Promise.all([
    import(pathToFileURL(CAPTURE_SCRIPT).href) as Promise<CaptureModule>,
    import(pathToFileURL(REFRESH_SCRIPT).href) as Promise<RefreshModule>,
  ]);
  return { capture, refresh };
}

function readWebpSize(buf: Buffer): { width: number; height: number } {
  const chunk = buf.subarray(12, 16).toString('ascii');
  if (chunk === 'VP8 ') {
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  if (chunk === 'VP8X') {
    return {
      width: 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16)),
      height: 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16)),
    };
  }
  throw new Error(`Unsupported WebP chunk: ${chunk}`);
}

describe('scripts/capture-block-thumbs.mjs', () => {
  it('parses CLI arguments and rejects invalid flags', async () => {
    const { capture } = await loadModules();
    expect(capture.parseArgs([])).toEqual({
      family: 'all',
      blocks: undefined,
      concurrency: 4,
      skipExisting: false,
      refreshDigests: true,
    });
    expect(
      capture.parseArgs([
        '--family',
        'swiss-editorial',
        '--blocks',
        'hero-scroll-aperture,sm-open-stage',
        '--concurrency',
        '2',
        '--skip-existing',
        '--no-refresh-digests',
      ]),
    ).toEqual({
      family: 'swiss-editorial',
      blocks: ['hero-scroll-aperture', 'sm-open-stage'],
      concurrency: 2,
      skipExisting: true,
      refreshDigests: false,
    });
    expect(capture.parseArgs(['--variants', 'default,compact'])).toEqual({
      family: 'all',
      blocks: undefined,
      variants: ['default', 'compact'],
      concurrency: 4,
      skipExisting: false,
      refreshDigests: true,
    });
    expect(capture.parseArgs(['--variants=hero-scroll-aperture:compact'])).toEqual({
      family: 'all',
      blocks: undefined,
      variants: ['hero-scroll-aperture:compact'],
      concurrency: 4,
      skipExisting: false,
      refreshDigests: true,
    });
    expect(() => capture.parseArgs(['--family', 'invalid'])).toThrow(/Unsupported --family/);
    expect(() => capture.parseArgs(['--concurrency', '0'])).toThrow(/Invalid --concurrency/);
    expect(() => capture.parseArgs(['--variants'])).toThrow(/Missing value for --variants/);
    expect(() => capture.parseArgs(['--variants', '--skip-existing'])).toThrow(
      /Missing value for --variants/,
    );
    expect(() => capture.parseArgs(['--variants='])).toThrow(/Missing value for --variants/);
    expect(() => capture.parseArgs(['--variants', ' , '])).toThrow(
      /--variants must include at least one variant id/,
    );
    expect(() => capture.parseArgs(['--bogus'])).toThrow(/Unknown argument/);
  });

  it('routes variant thumbnail paths, checks existing thumbs, and keeps block.json digest consistent', async () => {
    const { capture, refresh } = await loadModules();
    const blockDir = join('/tmp', 'example-block');

    const defaultSpec = capture.resolveVariantThumbSpec(blockDir, 'default');
    expect(defaultSpec).toEqual({
      isDefault: true,
      darkRel: 'thumb-dark.webp',
      lightRel: 'thumb-light.webp',
      darkPath: join(blockDir, 'thumb-dark.webp'),
      lightPath: join(blockDir, 'thumb-light.webp'),
    });

    const compactSpec = capture.resolveVariantThumbSpec(blockDir, 'compact');
    expect(compactSpec).toEqual({
      isDefault: false,
      darkRel: 'variants/compact/thumb-dark.webp',
      lightRel: 'variants/compact/thumb-light.webp',
      darkPath: join(blockDir, 'variants', 'compact', 'thumb-dark.webp'),
      lightPath: join(blockDir, 'variants', 'compact', 'thumb-light.webp'),
    });

    const partialManifest: Record<string, unknown> = {
      id: 'hero-scroll-aperture',
      digest: 'stale-digest',
      preview: {
        thumbnail: 'thumb-dark.webp',
        thumbnailDark: 'thumb-dark.webp',
        thumbnailLight: 'thumb-light.webp',
        sourceViewport: 'desktop-1280',
      },
      variants: [{ id: 'default' }, { id: 'compact' }],
    };
    expect(capture.hasExistingVariantThumbs(blockDir, partialManifest, 'default', () => true)).toBe(
      true,
    );
    expect(capture.hasExistingVariantThumbs(blockDir, partialManifest, 'compact', () => true)).toBe(
      false,
    );
    expect(
      capture.hasExistingVariantThumbs(
        blockDir,
        partialManifest,
        'default',
        (path) => path === join(blockDir, 'thumb-dark.webp'),
      ),
    ).toBe(false);

    const updatedCompact = capture.applyVariantPreviewToManifest(
      {
        id: 'hero-scroll-aperture',
        digest: 'stale-digest',
        variants: [{ id: 'default' }, { id: 'compact' }],
      },
      'compact',
    );
    expect(updatedCompact['preview']).toBeUndefined();
    const updatedVariants = updatedCompact['variants'] as Array<Record<string, unknown>>;
    expect(updatedVariants[1]?.['preview']).toEqual({
      thumbnail: 'variants/compact/thumb-dark.webp',
      thumbnailDark: 'variants/compact/thumb-dark.webp',
      thumbnailLight: 'variants/compact/thumb-light.webp',
      sourceViewport: 'desktop-1280',
    });
    expect(updatedCompact['digest']).toBe(refresh.computeManifestDigest(updatedCompact));

    const updatedBoth = capture.applyVariantPreviewToManifest(updatedCompact, 'default');
    expect(updatedBoth['preview']).toEqual({
      thumbnail: 'thumb-dark.webp',
      thumbnailDark: 'thumb-dark.webp',
      thumbnailLight: 'thumb-light.webp',
      sourceViewport: 'desktop-1280',
    });
    expect((updatedBoth['variants'] as Array<Record<string, unknown>>)[1]?.['preview']).toEqual({
      thumbnail: 'variants/compact/thumb-dark.webp',
      thumbnailDark: 'variants/compact/thumb-dark.webp',
      thumbnailLight: 'variants/compact/thumb-light.webp',
      sourceViewport: 'desktop-1280',
    });
    expect(updatedBoth['digest']).toBe(refresh.computeManifestDigest(updatedBoth));
  });

  it('captures dark/light 640px natural-height WebP thumbnails for hero-scroll-aperture, sm-open-stage, & sm-about-contact, updates block.json only when needed, passes digest check, and honors --skip-existing', async () => {
    const { capture, refresh } = await loadModules();
    const tmpRepo = mkdtempSync(join(tmpdir(), 'psb-capture-thumbs-test-'));
    try {
      const pairs = [
        ['swiss-editorial', 'hero-scroll-aperture'],
        ['soft-minimal', 'sm-open-stage'],
        ['soft-minimal', 'sm-about-contact'],
      ] as const;

      for (const [fam, blockId] of pairs) {
        const srcFam = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', fam);
        const dstFam = join(tmpRepo, 'apps', 'site-runtime', 'style-families', fam);
        mkdirSync(join(dstFam, 'blocks', blockId, '1.0.0'), { recursive: true });
        mkdirSync(join(dstFam, 'compositions'), { recursive: true });
        cpSync(join(srcFam, 'blocks', blockId, '1.0.0'), join(dstFam, 'blocks', blockId, '1.0.0'), {
          recursive: true,
        });
        const famJson = JSON.parse(readFileSync(join(srcFam, 'family.json'), 'utf8')) as {
          blocks: Array<{ id: string }>;
          compositions: unknown[];
        };
        const existingFamJsonPath = join(dstFam, 'family.json');
        const existingIds = existsSync(existingFamJsonPath)
          ? new Set(
              (
                JSON.parse(readFileSync(existingFamJsonPath, 'utf8')) as {
                  blocks: Array<{ id: string }>;
                }
              ).blocks.map((b) => b.id),
            )
          : new Set<string>();
        existingIds.add(blockId);
        famJson.blocks = famJson.blocks.filter((b) => existingIds.has(b.id));
        famJson.compositions = [];
        writeFileSync(existingFamJsonPath, JSON.stringify(famJson, null, 2) + '\n', 'utf8');
      }

      mkdirSync(join(tmpRepo, 'packages', 'skill-cli', 'src'), { recursive: true });
      cpSync(
        join(REPO_ROOT, 'packages', 'skill-cli', 'src', 'site-templates.ts'),
        join(tmpRepo, 'packages', 'skill-cli', 'src', 'site-templates.ts'),
      );

      // Seed valid digests for the trimmed 3-block temp family
      const prep = await refresh.refreshBlockDigests({
        repoRoot: tmpRepo,
        family: 'all',
        check: false,
      });
      expect(prep.ok).toBe(true);

      // Run real capture
      const run1 = await capture.captureBlockThumbs({
        targetRoot: tmpRepo,
        family: 'all',
        blocks: ['hero-scroll-aperture', 'sm-open-stage', 'sm-about-contact'],
        variants: ['default'],
        concurrency: 3,
        skipExisting: false,
        refreshDigests: true,
      });
      expect(run1.failed).toEqual([]);
      expect(run1.captured).toBe(3);
      expect(run1.skipped).toBe(0);

      const heights: Record<string, number> = {};
      for (const [fam, blockId] of pairs) {
        const blockDir = join(
          tmpRepo,
          'apps',
          'site-runtime',
          'style-families',
          fam,
          'blocks',
          blockId,
          '1.0.0',
        );
        for (const thumbName of ['thumb-dark.webp', 'thumb-light.webp']) {
          const thumbPath = join(blockDir, thumbName);
          expect(existsSync(thumbPath)).toBe(true);
          const buf = readFileSync(thumbPath);
          expect(buf.byteLength).toBeGreaterThan(1024);
          expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
          expect(buf.subarray(8, 12).toString('ascii')).toBe('WEBP');
          const size = readWebpSize(buf);
          expect(size.width).toBe(640);
          expect(size.height).toBeGreaterThanOrEqual(60);
          expect(size.height).toBeLessThanOrEqual(1100);
          heights[blockId] = size.height;
        }
        const manifest = JSON.parse(readFileSync(join(blockDir, 'block.json'), 'utf8')) as {
          preview?: {
            thumbnail?: string;
            thumbnailDark?: string;
            thumbnailLight?: string;
            sourceViewport?: string;
          };
        };
        expect(manifest.preview).toMatchObject({
          thumbnail: 'thumb-dark.webp',
          thumbnailDark: 'thumb-dark.webp',
          thumbnailLight: 'thumb-light.webp',
          sourceViewport: 'desktop-1280',
        });
      }
      // Natural height differs from fixed 400px (640x400) for compact contact block vs tall hero
      expect(heights['sm-about-contact']).not.toBe(heights['hero-scroll-aperture']);

      // Digests must match 100% after capture
      const verified = await refresh.refreshBlockDigests({
        repoRoot: tmpRepo,
        family: 'all',
        check: true,
      });
      expect(verified.ok).toBe(true);
      expect(verified.mismatches).toEqual([]);

      // Re-running without --skip-existing must not alter block.json bytes when preview is unchanged
      const contactManifestPath = join(
        tmpRepo,
        'apps',
        'site-runtime',
        'style-families',
        'soft-minimal',
        'blocks',
        'sm-about-contact',
        '1.0.0',
        'block.json',
      );
      const beforeRecapture = readFileSync(contactManifestPath, 'utf8');
      const runRecapture = await capture.captureBlockThumbs({
        targetRoot: tmpRepo,
        family: 'soft-minimal',
        blocks: ['sm-about-contact'],
        variants: ['default'],
        concurrency: 1,
        skipExisting: false,
        refreshDigests: true,
      });
      expect(runRecapture.failed).toEqual([]);
      expect(runRecapture.captured).toBe(1);
      expect(readFileSync(contactManifestPath, 'utf8')).toBe(beforeRecapture);

      // Third run with --skip-existing skips all cleanly
      const run2 = await capture.captureBlockThumbs({
        targetRoot: tmpRepo,
        family: 'all',
        blocks: ['hero-scroll-aperture', 'sm-open-stage', 'sm-about-contact'],
        variants: ['default'],
        concurrency: 2,
        skipExisting: true,
        refreshDigests: true,
      });
      expect(run2.failed).toEqual([]);
      expect(run2.captured).toBe(0);
      expect(run2.skipped).toBe(3);
    } finally {
      rmSync(tmpRepo, { recursive: true, force: true });
    }
  }, 120_000);

  it('captures multi-variant blocks into variants/<id>/, filters with --variants, honors per-variant --skip-existing, and preserves digest consistency', async () => {
    const { capture, refresh } = await loadModules();

    const setupMultiVariantFixture = async (extraVariantId: string): Promise<string> => {
      const tmpRepo = mkdtempSync(join(tmpdir(), 'psb-capture-multivariant-'));
      const srcFam = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial');
      const dstFam = join(tmpRepo, 'apps', 'site-runtime', 'style-families', 'swiss-editorial');
      const blockDir = join(dstFam, 'blocks', 'hero-scroll-aperture', '1.0.0');
      mkdirSync(blockDir, { recursive: true });
      mkdirSync(join(dstFam, 'compositions'), { recursive: true });
      cpSync(join(srcFam, 'blocks', 'hero-scroll-aperture', '1.0.0'), blockDir, {
        recursive: true,
      });

      for (const thumbName of ['thumb-dark.webp', 'thumb-light.webp']) {
        rmSync(join(blockDir, thumbName), { force: true });
      }
      rmSync(join(blockDir, 'variants'), { recursive: true, force: true });

      const famJson = JSON.parse(readFileSync(join(srcFam, 'family.json'), 'utf8')) as {
        blocks: Array<{ id: string }>;
        compositions: unknown[];
      };
      famJson.blocks = famJson.blocks.filter((b) => b.id === 'hero-scroll-aperture');
      famJson.compositions = [];
      writeFileSync(join(dstFam, 'family.json'), JSON.stringify(famJson, null, 2) + '\n', 'utf8');

      const blockJsonPath = join(blockDir, 'block.json');
      const rawManifest = JSON.parse(readFileSync(blockJsonPath, 'utf8')) as {
        preview?: unknown;
        provenance?: { sourceSha256?: Record<string, string> };
        variants: Array<{
          id: string;
          name: Record<string, string>;
          preview?: unknown;
          files: Record<string, { path: string; bytes: number; sha256: string } | undefined>;
        }>;
      };
      delete rawManifest.preview;
      if (rawManifest.provenance?.sourceSha256) {
        for (const key of Object.keys(rawManifest.provenance.sourceSha256)) {
          if (key.startsWith('variants/')) {
            delete rawManifest.provenance.sourceSha256[key];
          }
        }
      }

      const baseVariant = structuredClone(rawManifest.variants[0]!);
      delete baseVariant.preview;
      const variantDir = join(blockDir, 'variants', extraVariantId);
      mkdirSync(variantDir, { recursive: true });
      const variantFiles: Record<
        string,
        { path: string; bytes: number; sha256: string } | undefined
      > = {};
      for (const [key, decl] of Object.entries(baseVariant.files)) {
        if (!decl) continue;
        const fileName = decl.path.split('/').at(-1)!;
        cpSync(join(blockDir, decl.path), join(variantDir, fileName));
        variantFiles[key] = {
          ...decl,
          path: `variants/${extraVariantId}/${fileName}`,
        };
      }
      rawManifest.variants = [
        baseVariant,
        {
          ...structuredClone(baseVariant),
          id: extraVariantId,
          name: { 'zh-CN': '紧凑版', en: 'Compact' },
          files: variantFiles,
        },
      ];
      writeFileSync(blockJsonPath, JSON.stringify(rawManifest, null, 2) + '\n', 'utf8');

      mkdirSync(join(tmpRepo, 'packages', 'skill-cli', 'src'), { recursive: true });
      cpSync(
        join(REPO_ROOT, 'packages', 'skill-cli', 'src', 'site-templates.ts'),
        join(tmpRepo, 'packages', 'skill-cli', 'src', 'site-templates.ts'),
      );

      const prep = await refresh.refreshBlockDigests({
        repoRoot: tmpRepo,
        family: 'swiss-editorial',
        check: false,
      });
      expect(prep.ok).toBe(true);
      return tmpRepo;
    };

    const assertValidWebp = (filePath: string) => {
      expect(existsSync(filePath)).toBe(true);
      const buf = readFileSync(filePath);
      expect(buf.byteLength).toBeGreaterThan(2048);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WEBP');
    };

    // 1. --variants compact with --no-refresh-digests: writes variants/compact/* & keeps block.json digest valid
    const tmpA = await setupMultiVariantFixture('compact');
    try {
      const blockDir = join(
        tmpA,
        'apps',
        'site-runtime',
        'style-families',
        'swiss-editorial',
        'blocks',
        'hero-scroll-aperture',
        '1.0.0',
      );
      const runFiltered = await capture.captureBlockThumbs({
        targetRoot: tmpA,
        family: 'swiss-editorial',
        blocks: ['hero-scroll-aperture'],
        variants: ['compact'],
        concurrency: 2,
        skipExisting: false,
        refreshDigests: false,
      });
      expect(runFiltered.failed).toEqual([]);
      expect(runFiltered.total).toBe(1);
      expect(runFiltered.captured).toBe(1);
      expect(runFiltered.skipped).toBe(0);

      assertValidWebp(join(blockDir, 'variants', 'compact', 'thumb-dark.webp'));
      assertValidWebp(join(blockDir, 'variants', 'compact', 'thumb-light.webp'));
      expect(existsSync(join(blockDir, 'thumb-dark.webp'))).toBe(false);
      expect(existsSync(join(blockDir, 'thumb-light.webp'))).toBe(false);

      const manifestA = JSON.parse(readFileSync(join(blockDir, 'block.json'), 'utf8')) as {
        digest: string;
        preview?: unknown;
        variants: Array<{ id: string; preview?: Record<string, string> }>;
      };
      expect(manifestA.preview).toBeUndefined();
      expect(manifestA.variants.find((v) => v.id === 'compact')?.preview).toEqual({
        thumbnail: 'variants/compact/thumb-dark.webp',
        thumbnailDark: 'variants/compact/thumb-dark.webp',
        thumbnailLight: 'variants/compact/thumb-light.webp',
        sourceViewport: 'desktop-1280',
      });
      expect(manifestA.digest).toBe(refresh.computeManifestDigest(manifestA));
    } finally {
      rmSync(tmpA, { recursive: true, force: true });
    }

    // 2. Concurrent capture of all variants (default + compact) in a single run
    const tmpB = await setupMultiVariantFixture('compact');
    try {
      const blockDir = join(
        tmpB,
        'apps',
        'site-runtime',
        'style-families',
        'swiss-editorial',
        'blocks',
        'hero-scroll-aperture',
        '1.0.0',
      );
      const runConcurrent = await capture.captureBlockThumbs({
        targetRoot: tmpB,
        family: 'swiss-editorial',
        blocks: ['hero-scroll-aperture'],
        concurrency: 2,
        skipExisting: false,
        refreshDigests: true,
      });
      expect(runConcurrent.failed).toEqual([]);
      expect(runConcurrent.total).toBe(2);
      expect(runConcurrent.captured).toBe(2);
      expect(runConcurrent.skipped).toBe(0);

      assertValidWebp(join(blockDir, 'thumb-dark.webp'));
      assertValidWebp(join(blockDir, 'thumb-light.webp'));
      assertValidWebp(join(blockDir, 'variants', 'compact', 'thumb-dark.webp'));
      assertValidWebp(join(blockDir, 'variants', 'compact', 'thumb-light.webp'));

      const manifestB = JSON.parse(readFileSync(join(blockDir, 'block.json'), 'utf8')) as {
        preview?: Record<string, string>;
        variants: Array<{ id: string; preview?: Record<string, string> }>;
      };
      expect(manifestB.preview).toEqual({
        thumbnail: 'thumb-dark.webp',
        thumbnailDark: 'thumb-dark.webp',
        thumbnailLight: 'thumb-light.webp',
        sourceViewport: 'desktop-1280',
      });
      expect(manifestB.variants.find((v) => v.id === 'compact')?.preview).toEqual({
        thumbnail: 'variants/compact/thumb-dark.webp',
        thumbnailDark: 'variants/compact/thumb-dark.webp',
        thumbnailLight: 'variants/compact/thumb-light.webp',
        sourceViewport: 'desktop-1280',
      });

      const verifiedB = await refresh.refreshBlockDigests({
        repoRoot: tmpB,
        family: 'swiss-editorial',
        check: true,
      });
      expect(verifiedB.ok).toBe(true);
      expect(verifiedB.mismatches).toEqual([]);
    } finally {
      rmSync(tmpB, { recursive: true, force: true });
    }

    // 3. Per-variant --skip-existing: default already exists -> skips default and captures compact, then skips both
    const tmpC = await setupMultiVariantFixture('compact');
    try {
      const blockDir = join(
        tmpC,
        'apps',
        'site-runtime',
        'style-families',
        'swiss-editorial',
        'blocks',
        'hero-scroll-aperture',
        '1.0.0',
      );
      const stepDefaultOnly = await capture.captureBlockThumbs({
        targetRoot: tmpC,
        family: 'swiss-editorial',
        blocks: ['hero-scroll-aperture'],
        variants: ['default'],
        concurrency: 2,
        skipExisting: false,
        refreshDigests: true,
      });
      expect(stepDefaultOnly.failed).toEqual([]);
      expect(stepDefaultOnly.captured).toBe(1);

      const stepIncremental = await capture.captureBlockThumbs({
        targetRoot: tmpC,
        family: 'swiss-editorial',
        blocks: ['hero-scroll-aperture'],
        concurrency: 2,
        skipExisting: true,
        refreshDigests: true,
      });
      expect(stepIncremental.failed).toEqual([]);
      expect(stepIncremental.total).toBe(2);
      expect(stepIncremental.skipped).toBe(1);
      expect(stepIncremental.captured).toBe(1);
      assertValidWebp(join(blockDir, 'variants', 'compact', 'thumb-dark.webp'));
      assertValidWebp(join(blockDir, 'variants', 'compact', 'thumb-light.webp'));

      const stepAllSkipped = await capture.captureBlockThumbs({
        targetRoot: tmpC,
        family: 'swiss-editorial',
        blocks: ['hero-scroll-aperture'],
        concurrency: 2,
        skipExisting: true,
        refreshDigests: true,
      });
      expect(stepAllSkipped.failed).toEqual([]);
      expect(stepAllSkipped.total).toBe(2);
      expect(stepAllSkipped.captured).toBe(0);
      expect(stepAllSkipped.skipped).toBe(2);

      const verifiedC = await refresh.refreshBlockDigests({
        repoRoot: tmpC,
        family: 'swiss-editorial',
        check: true,
      });
      expect(verifiedC.ok).toBe(true);
      expect(verifiedC.mismatches).toEqual([]);
    } finally {
      rmSync(tmpC, { recursive: true, force: true });
    }
  }, 180_000);
});
