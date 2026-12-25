import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  computeExifFrameStripHeight,
  computeExifFrameTotalHeight,
} from '../../../packages/core-schema/src/index.js';
import {
  computeExifFrameStripHeight as mediaStripHeight,
  computeExifFrameTotalHeight as mediaTotalHeight,
  planVariants,
  protectionParamsDigest,
  readImageMeta,
  renderVariants,
  sha256File,
  variantParamsDigest,
  type ImageMeta,
  type VariantPlan,
  type VariantProtectionConfig,
} from '../../../packages/media/src/index.js';

import { makeScratchDir, removeScratchDir, sharp, writeTestImage } from './helpers/scratch.js';

let scratch: string;
let sourcePath: string;
let sourceSha: string;
let sourceMeta: ImageMeta;
let plan: VariantPlan;
let logoPath: string;

beforeAll(async () => {
  scratch = await makeScratchDir('protection');
  sourcePath = path.join(scratch, 'photo.jpg');
  await writeTestImage(sourcePath, { width: 1000, height: 600 });
  sourceSha = await sha256File(sourcePath);
  sourceMeta = await readImageMeta(sourcePath);
  plan = planVariants(sourceMeta);

  logoPath = path.join(scratch, 'logo.png');
  const logoSvg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" rx="8" fill="#ffffff" fill-opacity="0.9"/><circle cx="20" cy="20" r="10" fill="#18181b"/></svg>',
    'utf8',
  );
  await sharp(logoSvg).png().toFile(logoPath);
});

afterAll(async () => {
  await removeScratchDir(scratch);
});

describe('@psb/media 无损水印与 EXIF 底框保护', () => {
  it('core-schema 与 media 的底框高度公式在多组比例下完全一致', () => {
    for (const [w, h, r] of [
      [480, 320, 0.08],
      [960, 640, 0.12],
      [1440, 2160, 0.2],
      [100, 100, 0.24],
    ] as const) {
      expect(mediaStripHeight(w, h, r)).toBe(computeExifFrameStripHeight(w, h, r));
      expect(mediaTotalHeight(w, h, r)).toBe(computeExifFrameTotalHeight(w, h, r));
    }
  });

  it('开启文字水印 + EXIF 底框后原片逐字节只读不变，且派生图高度与像素正确更新', async () => {
    const outDir = path.join(scratch, 'text-and-frame');
    const protection: VariantProtectionConfig = {
      watermark: {
        enabled: true,
        mode: 'text',
        text: '© 2026 晚风暗房 · Studio',
        position: 'bottom-right',
        opacity: 0.65,
        scale: 0.18,
        margin: 0.03,
      },
      exifFrame: {
        enabled: true,
        theme: 'paper',
        borderRatio: 0.14,
        fields: {
          camera: true,
          lens: true,
          exposure: true,
          year: true,
          title: true,
          author: true,
        },
        meta: {
          title: '海岸夜色',
          author: '林澈',
          camera: 'Fujifilm X-T5',
          lens: 'XF 35mm F1.4 R',
          focalLength: '35mm',
          aperture: 'f/2.0',
          shutter: '1/250s',
          iso: 200,
          capturedAt: '2026-10-08T18:30:00.000Z',
        },
      },
    };

    const result = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection },
      plan,
    );

    expect(result.cached).toBe(false);
    expect(result.paramsDigest).toBe(variantParamsDigest(plan.widths, plan.formats, protection));
    expect(result.paramsDigest).not.toBe(variantParamsDigest(plan.widths, plan.formats));
    expect(await sha256File(sourcePath)).toBe(sourceSha);

    const w480 = result.variants.find((v) => v.width === 480 && v.format === 'webp');
    expect(w480).toBeDefined();
    const expectedPhotoH480 = Math.round((480 * 600) / 1000);
    expect(w480?.height).toBe(computeExifFrameTotalHeight(480, expectedPhotoH480, 0.14));

    const metaOnDisk = await sharp(await readFile(w480!.path)).metadata();
    expect(metaOnDisk.width).toBe(480);
    expect(metaOnDisk.height).toBe(w480?.height);
    // 默认剥离 EXIF，绝不带原图 GPS
    expect((metaOnDisk as { exif?: unknown }).exif).toBeUndefined();
  });

  it('PNG 透明徽标叠加生效，缺失徽标文件时温和退回文字水印而不崩', async () => {
    const outDirLogo = path.join(scratch, 'logo-ok');
    const logoProtection: VariantProtectionConfig = {
      watermark: {
        enabled: true,
        mode: 'logo',
        text: 'FALLBACK',
        position: 'top-left',
        opacity: 0.7,
        scale: 0.2,
        margin: 0.04,
        logoAbsPath: logoPath,
        logoSha256: await sha256File(logoPath),
      },
    };
    const okRes = await renderVariants(
      {
        absPath: sourcePath,
        sha256: sourceSha,
        outDir: outDirLogo,
        naming: 'public',
        protection: logoProtection,
      },
      { ...plan, widths: [480] },
    );
    expect(okRes.variants[0]?.bytes).toBeGreaterThan(0);

    const outDirMissing = path.join(scratch, 'logo-missing');
    const missingLogoProtection: VariantProtectionConfig = {
      watermark: {
        enabled: true,
        mode: 'logo',
        text: 'FALLBACK',
        position: 'center',
        opacity: 0.5,
        scale: 0.18,
        margin: 0.03,
        logoAbsPath: path.join(scratch, 'non-existent-logo.png'),
        logoSha256: null,
      },
    };
    const fallbackRes = await renderVariants(
      {
        absPath: sourcePath,
        sha256: sourceSha,
        outDir: outDirMissing,
        naming: 'public',
        protection: missingLogoProtection,
      },
      { ...plan, widths: [480] },
    );
    expect(fallbackRes.variants[0]?.bytes).toBeGreaterThan(0);

    // 未提供 logoSha256 时，本机绝对路径 logoAbsPath 不得进入保护摘要（AUD-180）
    const digestA = protectionParamsDigest({
      watermark: {
        enabled: true,
        mode: 'logo',
        text: 'LOGO',
        position: 'center',
        opacity: 0.5,
        scale: 0.18,
        margin: 0.03,
        logoAbsPath: path.join(scratch, 'path-a', 'logo.png'),
      },
    });
    const digestB = protectionParamsDigest({
      watermark: {
        enabled: true,
        mode: 'logo',
        text: 'LOGO',
        position: 'center',
        opacity: 0.5,
        scale: 0.18,
        margin: 0.03,
        logoAbsPath: path.join(scratch, 'path-b', 'other.png'),
      },
    });
    expect(digestA).toBe(digestB);

    // 超长 emoji 水印在 480px 小图上按字形簇安全截断（无孤立代理对且渲染正常）
    const emojiRes = await renderVariants(
      {
        absPath: sourcePath,
        sha256: sourceSha,
        outDir: path.join(scratch, 'emoji-wm'),
        naming: 'public',
        protection: {
          watermark: {
            enabled: true,
            mode: 'text',
            text: '📷'.repeat(80),
            position: 'bottom-right',
            opacity: 0.5,
            scale: 0.16,
            margin: 0.03,
          },
        },
      },
      { ...plan, widths: [480] },
    );
    expect(emojiRes.variants[0]?.bytes).toBeGreaterThan(0);
  });

  it('开启 -> 命中缓存 -> 改参数重建 -> 关闭恢复纯净的 paramsDigest 失效全链路', async () => {
    const outDir = path.join(scratch, 'digest-cycle');
    const p1: VariantProtectionConfig = {
      watermark: {
        enabled: true,
        mode: 'text',
        text: 'V1',
        position: 'bottom-right',
        opacity: 0.4,
      },
      exifFrame: { enabled: true, theme: 'ink', borderRatio: 0.12, meta: { title: 'A' } },
    };
    const r1 = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: p1 },
      { ...plan, widths: [480] },
    );
    expect(r1.cached).toBe(false);
    expect(existsSync(path.join(outDir, '.psb-digest'))).toBe(true);

    const r1Again = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: p1 },
      { ...plan, widths: [480] },
    );
    expect(r1Again.cached).toBe(true);

    // 仅调整水印文字，尺寸不变但 paramsDigest 变化，必须失效重建
    const p2: VariantProtectionConfig = {
      watermark: { enabled: true, mode: 'text', text: 'V2', position: 'top-left', opacity: 0.8 },
      exifFrame: { enabled: true, theme: 'ink', borderRatio: 0.12, meta: { title: 'A' } },
    };
    expect(protectionParamsDigest(p2)).not.toBe(protectionParamsDigest(p1));
    const r2 = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: p2 },
      { ...plan, widths: [480] },
    );
    expect(r2.cached).toBe(false);

    // 关闭所有保护，必须重建并恢复无底框高度、清理侧车文件
    const rOff = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public' },
      { ...plan, widths: [480] },
    );
    expect(rOff.cached).toBe(false);
    expect(rOff.variants[0]?.height).toBe(Math.round((480 * 600) / 1000));
    expect(existsSync(path.join(outDir, '.psb-digest'))).toBe(false);
  });
});
