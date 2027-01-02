import { existsSync } from 'node:fs';
import { copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  computeExifFrameStripHeight,
  computeExifFrameTotalHeight,
} from '../../../packages/core-schema/src/index.js';
import {
  MEDIA_ERROR_CODES,
  applyProtectionTransform,
  computeExifFrameStripHeight as mediaStripHeight,
  computeExifFrameTotalHeight as mediaTotalHeight,
  planVariants,
  protectionParamsDigest,
  readDirectoryDigest,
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

  it('徽标缺失或损坏且未配置文字兜底时抛出 MEDIA_DECODE_FAILED，绝不静默输出无水印图（P2-23）', async () => {
    const brokenLogo = path.join(scratch, 'broken-logo.png');
    await writeFile(brokenLogo, 'not-a-valid-image', 'utf8');

    await expect(
      renderVariants(
        {
          absPath: sourcePath,
          sha256: sourceSha,
          outDir: path.join(scratch, 'logo-missing-no-text'),
          naming: 'public',
          protection: {
            watermark: {
              enabled: true,
              mode: 'logo',
              text: '',
              logoAbsPath: path.join(scratch, 'missing-logo-strict.png'),
            },
          },
        },
        { ...plan, widths: [480] },
      ),
    ).rejects.toMatchObject({ code: MEDIA_ERROR_CODES.decodeFailed });

    await expect(
      renderVariants(
        {
          absPath: sourcePath,
          sha256: sourceSha,
          outDir: path.join(scratch, 'logo-corrupt-no-text'),
          naming: 'public',
          protection: {
            watermark: {
              enabled: true,
              mode: 'logo',
              text: '   ',
              logoAbsPath: brokenLogo,
            },
          },
        },
        { ...plan, widths: [480] },
      ),
    ).rejects.toMatchObject({ code: MEDIA_ERROR_CODES.decodeFailed });
  });

  it('不传 logoSha256 时自动按徽标字节求哈希写入 .psb-digest，原地替换徽标自动失效重建（P2-23）', async () => {
    const mutableLogo = path.join(scratch, 'mutable-logo.png');
    const outDir = path.join(scratch, 'logo-auto-sha');
    const logo1 = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    await writeFile(mutableLogo, logo1);

    const cfg: VariantProtectionConfig = {
      watermark: {
        enabled: true,
        mode: 'logo',
        position: 'bottom-right',
        opacity: 0.7,
        scale: 0.16,
        margin: 0.03,
        logoAbsPath: mutableLogo,
      },
    };
    const first = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: cfg },
      { ...plan, widths: [480] },
    );
    expect(first.cached).toBe(false);
    const digest1 = await readDirectoryDigest(outDir);
    expect(digest1).toMatch(/^[0-9a-f]{64}$/u);

    // 同一徽标字节二次调用命中缓存
    const hit = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: cfg },
      { ...plan, widths: [480] },
    );
    expect(hit.cached).toBe(true);

    // 原地替换徽标字节：即使未显式传 logoSha256 也必须自动失效并重绘
    const logo2 = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 4,
        background: { r: 20, g: 220, b: 80, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    await writeFile(mutableLogo, logo2);

    const rebuilt = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: cfg },
      { ...plan, widths: [480] },
    );
    expect(rebuilt.cached).toBe(false);
    const digest2 = await readDirectoryDigest(outDir);
    expect(digest2).not.toBe(digest1);
  });

  it('宽体大写拉丁水印不裁切，且 Display P3 广色域图合成彩色徽标不出现严重色偏（P2-23）', async () => {
    const outWideText = await renderVariants(
      {
        absPath: sourcePath,
        sha256: sourceSha,
        outDir: path.join(scratch, 'wide-latin-wm'),
        naming: 'public',
        protection: {
          watermark: {
            enabled: true,
            mode: 'text',
            text: 'WWWWWWWWWWWWWWWW',
            position: 'center',
            opacity: 0.85,
            scale: 0.25,
            margin: 0.03,
          },
        },
      },
      { ...plan, widths: [480] },
    );
    expect(outWideText.variants[0]?.width).toBe(480);

    // Display P3 图像叠加 sRGB 绿色徽标 (50, 200, 50)
    const greenLogoPath = path.join(scratch, 'green-srgb-logo.png');
    await sharp({
      create: {
        width: 40,
        height: 40,
        channels: 4,
        background: { r: 50, g: 200, b: 50, alpha: 1 },
      },
    })
      .png()
      .toFile(greenLogoPath);

    const p3BasePng = await (
      sharp as unknown as (input: unknown) => {
        withIccProfile(profile: string): { png(): { toBuffer(): Promise<Buffer> } };
      }
    )({
      create: { width: 200, height: 200, channels: 3, background: { r: 30, g: 30, b: 30 } },
    })
      .withIccProfile('p3')
      .png()
      .toBuffer();

    const transformed = await applyProtectionTransform(p3BasePng, 200, 200, {
      watermark: {
        enabled: true,
        mode: 'logo',
        position: 'center',
        opacity: 0.95,
        scale: 0.25,
        margin: 0.02,
        logoAbsPath: greenLogoPath,
      },
    });
    const outBuf = await transformed.pipeline.png().toBuffer();
    const outMeta = (await sharp(outBuf).metadata()) as { icc?: Buffer };
    expect(outMeta.icc?.byteLength ?? 0).toBeGreaterThanOrEqual(128);

    // 转换回 sRGB 核验中心绿色徽标未发生 (0, 203, 0) 级别的过饱和色偏
    const { data, info } = await sharp(outBuf).raw().toBuffer({ resolveWithObject: true });
    const cx = Math.floor(info.width / 2);
    const cy = Math.floor(info.height / 2);
    const idx = (cy * info.width + cx) * info.channels;
    const r = data[idx] ?? 0;
    const g = data[idx + 1] ?? 0;
    const b = data[idx + 2] ?? 0;
    expect(r).toBeGreaterThanOrEqual(35);
    expect(g).toBeGreaterThanOrEqual(175);
    expect(b).toBeGreaterThanOrEqual(35);
  });

  it('A-7：损坏或空的 .psb-digest 在关闭保护后强制重建纯净像素并清理残留侧车', async () => {
    const outDir = path.join(scratch, 'corrupt-sidecar-cycle');
    const protectedCfg: VariantProtectionConfig = {
      watermark: {
        enabled: true,
        mode: 'text',
        text: 'WATERMARKED',
        position: 'center',
        opacity: 0.75,
      },
      exifFrame: {
        enabled: true,
        theme: 'paper',
        borderRatio: 0.14,
        meta: { title: 'Protected' },
      },
    };

    const first = await renderVariants(
      {
        absPath: sourcePath,
        sha256: sourceSha,
        outDir,
        naming: 'public',
        protection: protectedCfg,
      },
      { ...plan, widths: [480] },
    );
    expect(first.cached).toBe(false);
    const sidecarPath = path.join(outDir, '.psb-digest');
    expect(existsSync(sidecarPath)).toBe(true);

    // 破坏 .psb-digest 为非法文本后关闭保护：绝不能复用旧水印/底框图，必须重建纯净图并删除侧车。
    await writeFile(sidecarPath, 'not-a-valid-sha256\n', 'utf8');
    const cleanAfterCorrupt = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public' },
      { ...plan, widths: [480] },
    );
    expect(cleanAfterCorrupt.cached).toBe(false);
    expect(cleanAfterCorrupt.variants[0]?.height).toBe(Math.round((480 * 600) / 1000));
    expect(existsSync(sidecarPath)).toBe(false);

    // 同样验证空 .psb-digest 在关闭保护时不会静默命中缓存。
    await writeFile(sidecarPath, '', 'utf8');
    const cleanAfterEmpty = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public' },
      { ...plan, widths: [480] },
    );
    expect(cleanAfterEmpty.cached).toBe(false);
    expect(existsSync(sidecarPath)).toBe(false);
  });

  it('A-7：徽标回退文字后恢复徽标文件时强制重绘徽标像素，且不信任调用方陈旧 logoSha256', async () => {
    const outDir = path.join(scratch, 'logo-fallback-then-restore');
    const restorableLogo = path.join(scratch, 'restorable-logo.png');
    await rm(restorableLogo, { force: true });

    const realLogoSha = await sha256File(logoPath);
    const logoConfig: VariantProtectionConfig = {
      watermark: {
        enabled: true,
        mode: 'logo',
        text: 'FALLBACK-TEXT',
        position: 'center',
        opacity: 0.85,
        scale: 0.25,
        margin: 0.03,
        logoAbsPath: restorableLogo,
        // 调用方提前带了预期 logoSha256，但磁盘文件此时缺失 -> 不得用它污染 .psb-digest。
        logoSha256: realLogoSha,
      },
    };

    const fallbackRender = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: logoConfig },
      { ...plan, widths: [480] },
    );
    expect(fallbackRender.cached).toBe(false);
    const fallbackDigest = await readDirectoryDigest(outDir);
    const expectedLogoDigest = protectionParamsDigest(logoConfig);
    expect(fallbackDigest).not.toBeNull();
    expect(fallbackDigest).not.toBe(expectedLogoDigest);
    const fallbackWebpSha = fallbackRender.variants.find((v) => v.format === 'webp')?.sha256;

    // 恢复徽标文件后以完全相同的配置再次渲染：必须缓存失效重建真实徽标像素。
    await copyFile(logoPath, restorableLogo);
    const restoredRender = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: logoConfig },
      { ...plan, widths: [480] },
    );
    expect(restoredRender.cached).toBe(false);
    expect(await readDirectoryDigest(outDir)).toBe(expectedLogoDigest);
    const restoredWebpSha = restoredRender.variants.find((v) => v.format === 'webp')?.sha256;
    expect(restoredWebpSha).not.toBe(fallbackWebpSha);

    // 原地替换徽标文件，但调用方仍传旧 logoSha256：必须以磁盘实际字节哈希重绘，不被陈旧入参遮蔽。
    const replacedLogoBytes = await sharp({
      create: {
        width: 80,
        height: 40,
        channels: 4,
        background: { r: 220, g: 40, b: 40, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    await writeFile(restorableLogo, replacedLogoBytes);

    const replacedRender = await renderVariants(
      { absPath: sourcePath, sha256: sourceSha, outDir, naming: 'public', protection: logoConfig },
      { ...plan, widths: [480] },
    );
    expect(replacedRender.cached).toBe(false);
    expect(await readDirectoryDigest(outDir)).not.toBe(expectedLogoDigest);
    const replacedWebpSha = replacedRender.variants.find((v) => v.format === 'webp')?.sha256;
    expect(replacedWebpSha).not.toBe(restoredWebpSha);
  });
});
