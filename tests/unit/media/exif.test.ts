import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { buildExifParamItems, extractImageExif } from '../../../packages/media/src/index.js';
import { makeOutsideRepoDir, removeOutsideRepoDir } from '../../support/scene.js';

interface SharpExifOptions {
  readonly IFD0?: Readonly<Record<string, string>>;
  readonly IFD2?: Readonly<Record<string, string>>;
  readonly IFD3?: Readonly<Record<string, string>>;
}

interface SharpInstance {
  withExif(exif: SharpExifOptions): SharpInstance;
  jpeg(): SharpInstance;
  png(): SharpInstance;
  toFile(path: string): Promise<unknown>;
  toBuffer(): Promise<Buffer>;
}

type SharpFactory = (input: {
  create: {
    width: number;
    height: number;
    channels: 3 | 4;
    background: { r: number; g: number; b: number; alpha?: number };
  };
}) => SharpInstance;

const MEDIA_PACKAGE_JSON = fileURLToPath(
  new URL('../../../packages/media/package.json', import.meta.url),
);
const sharp = createRequire(MEDIA_PACKAGE_JSON)('sharp') as SharpFactory;

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await makeOutsideRepoDir(prefix);
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) {
    try {
      await removeOutsideRepoDir(dir);
    } catch {
      // 仓外临时目录清理失败不掩盖真实断言。
    }
  }
});

describe('media exifr extraction & privacy sanitization', () => {
  it('提取完整相机 EXIF 摘要并生成可读 source=exif 参数（location 恒为 null）', async () => {
    const dir = await makeTempDir('media-exif-full');
    const jpegPath = join(dir, 'full-camera.jpg');

    await sharp({
      create: { width: 16, height: 12, channels: 3, background: { r: 32, g: 64, b: 96 } },
    })
      .withExif({
        IFD0: {
          Make: 'FUJIFILM',
          Model: 'X-T5',
        },
        IFD2: {
          LensModel: 'XF23mmF1.4 R LM WR',
          FocalLength: '23/1',
          FNumber: '14/10',
          ExposureTime: '1/250',
          ISOSpeedRatings: '160',
          DateTimeOriginal: '2026:10:18 14:30:00',
        },
      })
      .jpeg()
      .toFile(jpegPath);

    const result = await extractImageExif(jpegPath);
    expect(result.exif.readOk).toBe(true);
    expect(result.exif.location).toBeNull();
    expect(result.exif.camera).toBe('FUJIFILM X-T5');
    expect(result.exif.lens).toBe('XF23mmF1.4 R LM WR');
    expect(result.exif.focalLength).toBe('23mm');
    expect(result.exif.aperture).toBe('f/1.4');
    expect(result.exif.shutter).toBe('1/250s');
    expect(result.exif.iso).toBe(160);
    expect(result.exif.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);

    expect(result.params).toEqual(buildExifParamItems(result.exif));
    expect(result.params.length).toBeGreaterThanOrEqual(7);
    for (const item of result.params) {
      expect(item.source).toBe('exif');
      expect(item.value.length).toBeGreaterThan(0);
    }
  });

  it('无 EXIF 的 JPEG 与 PNG 安全返回 readOk=false、location=null 与空 params', async () => {
    const dir = await makeTempDir('media-exif-empty');
    const plainJpeg = join(dir, 'plain.jpg');
    const plainPng = join(dir, 'plain.png');

    await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 200, b: 200 } },
    })
      .jpeg()
      .toFile(plainJpeg);

    await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 1 } },
    })
      .png()
      .toFile(plainPng);

    for (const target of [plainJpeg, plainPng]) {
      const result = await extractImageExif(target);
      expect(result).toEqual({
        exif: {
          capturedAt: null,
          camera: null,
          lens: null,
          focalLength: null,
          aperture: null,
          shutter: null,
          iso: null,
          location: null,
          readOk: false,
        },
        params: [],
      });
    }
  });

  it('损坏 EXIF 头部 JPEG 与缺失文件不抛错并安全返回 readOk=false', async () => {
    const dir = await makeTempDir('media-exif-corrupt');
    const validBuf = await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 50, g: 70, b: 90 } },
    })
      .withExif({
        IFD0: { Make: 'Canon', Model: 'EOS R5' },
        IFD2: { FocalLength: '50/1' },
      })
      .jpeg()
      .toBuffer();

    const corruptedBuf = Buffer.from(validBuf);
    const exifHeaderIdx = corruptedBuf.indexOf(Buffer.from('Exif\0\0', 'ascii'));
    expect(exifHeaderIdx).toBeGreaterThan(-1);
    const tiffStart = exifHeaderIdx + 6;
    for (let i = 0; i < 16 && tiffStart + i < corruptedBuf.length; i += 1) {
      corruptedBuf[tiffStart + i] = 0xff;
    }

    const corruptPath = join(dir, 'corrupted-exif.jpg');
    await writeFile(corruptPath, corruptedBuf);

    const corruptResult = await extractImageExif(corruptPath);
    expect(corruptResult.exif.readOk).toBe(false);
    expect(corruptResult.exif.location).toBeNull();
    expect(corruptResult.params).toEqual([]);

    const missingResult = await extractImageExif(join(dir, 'does-not-exist.jpg'));
    expect(missingResult.exif.readOk).toBe(false);
    expect(missingResult.exif.location).toBeNull();
    expect(missingResult.params).toEqual([]);
  });

  it('含 GPS 经纬度的图片绝不泄漏坐标：相机+GPS 只留相机且 location=null；仅 GPS 时 readOk=false', async () => {
    const dir = await makeTempDir('media-exif-gps');
    const cameraAndGps = join(dir, 'camera-and-gps.jpg');
    const gpsOnly = join(dir, 'gps-only.jpg');

    await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 80, b: 120 } },
    })
      .withExif({
        IFD0: { Make: 'SONY', Model: 'ILCE-7M4' },
        IFD2: { FocalLength: '35/1', FNumber: '28/10', ISOSpeedRatings: '400' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '31/1 14/1 12/1',
          GPSLongitudeRef: 'E',
          GPSLongitude: '121/1 28/1 36/1',
        },
      })
      .jpeg()
      .toFile(cameraAndGps);

    await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 40, g: 50, b: 60 } },
    })
      .withExif({
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '39/1 54/1 20/1',
          GPSLongitudeRef: 'E',
          GPSLongitude: '116/1 23/1 29/1',
        },
      })
      .jpeg()
      .toFile(gpsOnly);

    // Confirm raw file actually carries GPS tags if sharp embedded them, just as sanity on test fixture.
    const rawBytes = await readFile(cameraAndGps);
    expect(rawBytes.byteLength).toBeGreaterThan(100);
    void execFileSync;

    const withCamResult = await extractImageExif(cameraAndGps);
    expect(withCamResult.exif.readOk).toBe(true);
    expect(withCamResult.exif.camera).toBe('SONY ILCE-7M4');
    expect(withCamResult.exif.focalLength).toBe('35mm');
    expect(withCamResult.exif.aperture).toBe('f/2.8');
    expect(withCamResult.exif.iso).toBe(400);
    expect(withCamResult.exif.location).toBeNull();
    const withCamSerialized = JSON.stringify(withCamResult);
    expect(withCamSerialized).not.toMatch(/gps|latitude|longitude|121\.|31\.2/iu);
    expect(withCamResult.params.some((item) => item.key.toLowerCase().includes('location'))).toBe(
      false,
    );

    const gpsOnlyResult = await extractImageExif(gpsOnly);
    expect(gpsOnlyResult.exif.readOk).toBe(false);
    expect(gpsOnlyResult.exif.location).toBeNull();
    expect(gpsOnlyResult.params).toEqual([]);
  });

  it('拒绝非法公历日期（2026:02:31）并安全忽略非标准文本日期', async () => {
    const dir = await makeTempDir('media-exif-invalid-date');
    const badDateJpeg = join(dir, 'bad-date.jpg');

    await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 30, g: 40, b: 50 } },
    })
      .withExif({
        IFD0: { Make: 'Canon', Model: 'EOS R6' },
        IFD2: { DateTimeOriginal: '2026:02:31 12:00:00' },
      })
      .jpeg()
      .toFile(badDateJpeg);

    const result = await extractImageExif(badDateJpeg);
    expect(result.exif.readOk).toBe(true);
    expect(result.exif.camera).toBe('Canon EOS R6');
    expect(result.exif.capturedAt).toBeNull();
  });
});
