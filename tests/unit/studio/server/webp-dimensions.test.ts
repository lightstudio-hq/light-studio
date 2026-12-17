import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  parseWebpDimensions,
  readBlockThumbDimensions,
} from '../../../../apps/studio/src/server/block-thumb.js';
import { createStudioServer } from '../../../../apps/studio/src/server/index.js';
import { computeManifestDigest } from '../../../../packages/templates/src/index.js';
import {
  addBlockVariant,
  buildBlock,
  declaredFile,
  setupFamily,
} from '../../templates/block-helpers.js';
import { FIXED_NOW, freshDir, stopServer } from './helpers.js';

function makeVp8Buffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  buf.writeUInt16LE(width & 0x3fff, 26);
  buf.writeUInt16LE(height & 0x3fff, 28);
  return buf;
}

function makeVp8lBuffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(25, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(17, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(5, 16);
  buf[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(bits >>> 0, 21);
  return buf;
}

function makeVp8xBuffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  const w = width - 1;
  const h = height - 1;
  buf[24] = w & 0xff;
  buf[25] = (w >> 8) & 0xff;
  buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff;
  buf[28] = (h >> 8) & 0xff;
  buf[29] = (h >> 16) & 0xff;
  return buf;
}

describe('parseWebpDimensions & readBlockThumbDimensions', () => {
  it('parses VP8 (lossy), VP8L (lossless), and VP8X (extended) WebP headers', () => {
    expect(parseWebpDimensions(makeVp8Buffer(640, 420))).toEqual({ width: 640, height: 420 });
    expect(parseWebpDimensions(makeVp8lBuffer(640, 912))).toEqual({ width: 640, height: 912 });
    expect(parseWebpDimensions(makeVp8xBuffer(1280, 2200))).toEqual({ width: 1280, height: 2200 });
  });

  it('returns null for truncated, malformed, zero-dimension, or non-WebP buffers', () => {
    expect(parseWebpDimensions(Buffer.alloc(0))).toBeNull();
    expect(parseWebpDimensions(Buffer.alloc(24))).toBeNull();
    expect(parseWebpDimensions(Buffer.from('PNG_NOT_WEBP_00000000000000000'))).toBeNull();

    const badVp8 = makeVp8Buffer(640, 400);
    badVp8[24] = 0xff; // corrupt start code
    expect(parseWebpDimensions(badVp8)).toBeNull();
    expect(parseWebpDimensions(makeVp8Buffer(640, 400).subarray(0, 29))).toBeNull();

    const badVp8l = makeVp8lBuffer(640, 400);
    badVp8l[20] = 0x00; // missing 0x2f signature
    expect(parseWebpDimensions(badVp8l)).toBeNull();

    expect(parseWebpDimensions(makeVp8xBuffer(640, 400).subarray(0, 29))).toBeNull();
  });

  it('rejects path traversal and symlink escapes cleanly', async () => {
    const root = await freshDir('webp-dims-guard');
    const boundary = join(root, 'family');
    const versionDir = join(boundary, 'blocks', 'hero', '1.0.0');
    const outsideFile = join(root, 'outside.webp');
    await mkdir(versionDir, { recursive: true });
    await writeFile(outsideFile, makeVp8Buffer(640, 500));

    expect(
      await readBlockThumbDimensions({
        boundaryRoot: boundary,
        versionDir,
        variantPreview: { thumbnailDark: '../../outside.webp' },
        tone: 'dark',
      }),
    ).toBeNull();

    try {
      await symlink(outsideFile, join(versionDir, 'escape.webp'));
      expect(
        await readBlockThumbDimensions({
          boundaryRoot: boundary,
          versionDir,
          variantPreview: { thumbnailDark: 'escape.webp' },
          tone: 'dark',
        }),
      ).toBeNull();
    } catch {
      // Symlinks may require elevated privileges on Windows without Developer Mode
    }
  });

  it('enriches GET /api/blocks with per-variant thumbSizes for both official and project blocks', async () => {
    const multi = buildBlock({ id: 'hero-sized' });
    addBlockVariant(multi, { id: 'compact' });

    const family = await setupFamily({
      family: (manifest) => {
        manifest.id = 'sized-family';
        manifest.provenance = { status: 'approved', archiveBatch: 'test-batch' };
      },
      blocks: [
        {
          build: multi,
          mutate: (manifest) => {
            manifest.styleFamilyId = 'sized-family';
            manifest.provenance = { status: 'approved', archiveBatch: 'test-batch' };
            manifest.preview = {
              thumbnail: 'thumb-dark.webp',
              thumbnailDark: 'thumb-dark.webp',
              thumbnailLight: 'thumb-light.webp',
              sourceViewport: 'desktop-1280',
            };
            manifest.variants[1]!.preview = {
              thumbnailDark: 'variants/compact/thumb-dark.webp',
              thumbnailLight: 'variants/compact/thumb-light.webp',
              sourceViewport: 'desktop-1280',
            };
          },
        },
      ],
    });

    const blockDir = join(family.root, 'blocks', 'hero-sized', '1.0.0');
    await mkdir(join(blockDir, 'variants', 'compact'), { recursive: true });
    await writeFile(join(blockDir, 'thumb-dark.webp'), makeVp8Buffer(640, 480));
    await writeFile(join(blockDir, 'thumb-light.webp'), makeVp8lBuffer(640, 482));
    await writeFile(
      join(blockDir, 'variants', 'compact', 'thumb-dark.webp'),
      makeVp8xBuffer(640, 260),
    );
    await writeFile(
      join(blockDir, 'variants', 'compact', 'thumb-light.webp'),
      makeVp8Buffer(640, 264),
    );

    const projectDir = await freshDir('webp-dims-api');
    await writeFile(
      join(projectDir, 'project.json'),
      JSON.stringify(
        {
          schemaVersion: 2,
          site: {
            name: 'Sized Project',
            author: 'Tester',
            sourceLocale: 'zh-CN',
            locales: ['zh-CN'],
            styleFamily: null,
            favicon: null,
            footer: { 'zh-CN': 'Footer' },
            basePath: '',
          },
          settings: { params: { enabled: true } },
          navigation: [],
          addresses: { 'zh-CN': {} },
        },
        null,
        2,
      ),
    );
    const customDir = join(projectDir, 'blocks', 'custom-card', '1.0.0');
    await mkdir(customDir, { recursive: true });
    const html = '<div class="cc"><h2>{{text.title}}</h2></div>\n';
    const css = '.cc h2 { font-size: 20px; }\n';
    await writeFile(join(customDir, 'block.html'), html);
    await writeFile(join(customDir, 'block.css'), css);
    await writeFile(join(customDir, 'thumb-dark.webp'), makeVp8Buffer(640, 310));
    const customManifest = {
      manifestVersion: 1,
      renderContractVersion: 4,
      id: 'custom-card',
      version: '1.0.0',
      name: { 'zh-CN': '自定义卡片', en: 'Custom Card' },
      category: 'custom',
      pageKinds: ['home'],
      preview: {
        thumbnail: 'thumb-dark.webp',
        thumbnailDark: 'thumb-dark.webp',
        sourceViewport: 'desktop-1280',
      },
      inputs: [{ name: 'title', type: 'text', required: true, role: 'content', localizable: true }],
      variants: [
        {
          id: 'default',
          name: { 'zh-CN': '默认', en: 'Default' },
          files: {
            html: declaredFile('block.html', html),
            css: declaredFile('block.css', css),
          },
        },
      ],
    };
    await writeFile(
      join(customDir, 'block.json'),
      JSON.stringify({ ...customManifest, digest: computeManifestDigest(customManifest) }, null, 2),
    );

    const server = await createStudioServer({
      root: projectDir,
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [family.root],
      now: () => FIXED_NOW,
    });

    try {
      const openRes = await fetch(`${server.url}/api/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ root: projectDir }),
      });
      expect(openRes.status).toBe(200);

      const res = await fetch(`${server.url}/api/blocks`, {
        headers: { 'x-psb-token': server.token },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        value: {
          families: Array<{
            blocks: Array<{
              blockId: string;
              thumbSizes?: Record<
                string,
                {
                  dark?: { width: number; height: number };
                  light?: { width: number; height: number };
                }
              >;
            }>;
          }>;
          projectBlocks?: Array<{
            blockId: string;
            thumbSizes?: Record<
              string,
              {
                dark?: { width: number; height: number };
                light?: { width: number; height: number };
              }
            >;
          }>;
        };
      };
      expect(body.ok).toBe(true);
      expect(body.value.families[0]?.blocks[0]?.thumbSizes).toEqual({
        default: {
          dark: { width: 640, height: 480 },
          light: { width: 640, height: 482 },
        },
        compact: {
          dark: { width: 640, height: 260 },
          light: { width: 640, height: 264 },
        },
      });
      expect(body.value.projectBlocks?.[0]?.thumbSizes).toEqual({
        default: {
          dark: { width: 640, height: 310 },
          light: { width: 640, height: 310 },
        },
      });
    } finally {
      await stopServer(server, projectDir);
      await family.cleanup();
    }
  });
});
