import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { MEDIA_ERROR_CODES, MediaError } from '../../../packages/media/src/errors.js';
import { extractImageExif } from '../../../packages/media/src/exif.js';
import { sha256File } from '../../../packages/media/src/hash.js';
import * as heicModule from '../../../packages/media/src/heic.js';
import { readImageMeta, type Orientation } from '../../../packages/media/src/meta.js';
import { createWorkerPool } from '../../../packages/media/src/pool.js';
import {
  detectRawFormat,
  extractRawExifBuffers,
  extractRawPreview,
} from '../../../packages/media/src/raw.js';
import { renderVariants } from '../../../packages/media/src/render.js';
import { planVariants } from '../../../packages/media/src/variants.js';

import { makeScratchDir, removeScratchDir, sharp } from './helpers/scratch.js';

const SYNTHETIC_HEIC_PATH = fileURLToPath(
  new URL('./fixtures/synthetic-sample.heic', import.meta.url),
);

let scratch: string;

beforeAll(async () => {
  scratch = await makeScratchDir('heic-raw');
});

afterAll(async () => {
  await removeScratchDir(scratch);
});

async function expectMediaError(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MediaError);
    expect((error as MediaError).code).toBe(code);
    return;
  }
  throw new Error(`预期抛出 MediaError(${code})，但调用成功返回`);
}

interface SharpRawHelper {
  (
    input:
      | Buffer
      | {
          create: {
            width: number;
            height: number;
            channels: 3;
            background: { r: number; g: number; b: number };
          };
        },
  ): {
    withExif(exif: {
      readonly IFD0?: Readonly<Record<string, string>>;
      readonly IFD2?: Readonly<Record<string, string>>;
      readonly IFD3?: Readonly<Record<string, string>>;
    }): SharpRawHelperInstance;
    withMetadata(opts: { orientation: number }): SharpRawHelperInstance;
    jpeg(opts?: { quality?: number }): SharpRawHelperInstance;
    tiff(): SharpRawHelperInstance;
    avif(): SharpRawHelperInstance;
    raw(): {
      toBuffer(opts: {
        resolveWithObject: true;
      }): Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }>;
    };
    metadata(): Promise<{ width?: number; height?: number; format?: string; exif?: Buffer }>;
    toBuffer(): Promise<Buffer>;
  };
}

interface SharpRawHelperInstance {
  withExif(exif: {
    readonly IFD0?: Readonly<Record<string, string>>;
    readonly IFD2?: Readonly<Record<string, string>>;
    readonly IFD3?: Readonly<Record<string, string>>;
  }): SharpRawHelperInstance;
  withMetadata(opts: { orientation: number }): SharpRawHelperInstance;
  jpeg(opts?: { quality?: number }): SharpRawHelperInstance;
  tiff(): SharpRawHelperInstance;
  avif(): SharpRawHelperInstance;
  toBuffer(): Promise<Buffer>;
}

const sharpEx = sharp as unknown as SharpRawHelper;

async function makeJpegWithExif(
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
  exif?: {
    readonly IFD0?: Readonly<Record<string, string>>;
    readonly IFD2?: Readonly<Record<string, string>>;
    readonly IFD3?: Readonly<Record<string, string>>;
  },
  orientation?: Orientation,
): Promise<Buffer> {
  let pipe = sharpEx({
    create: { width, height, channels: 3, background: color },
  });
  if (exif !== undefined) {
    pipe = pipe.withExif(exif) as unknown as typeof pipe;
  }
  if (orientation !== undefined) {
    pipe = pipe.withMetadata({ orientation }) as unknown as typeof pipe;
  }
  return (pipe as unknown as SharpRawHelperInstance).jpeg({ quality: 92 }).toBuffer();
}

interface IfdTagSpec {
  readonly tag: number;
  readonly type: 1 | 2 | 3 | 4 | 5 | 7;
  readonly count: number;
  readonly data: Buffer;
}

function asciiTag(tag: number, value: string): IfdTagSpec {
  const buf = Buffer.from(`${value}\0`, 'ascii');
  return { tag, type: 2, count: buf.length, data: buf };
}

function shortTag(tag: number, value: number, le = true): IfdTagSpec {
  const buf = Buffer.alloc(2);
  if (le) {
    buf.writeUInt16LE(value, 0);
  } else {
    buf.writeUInt16BE(value, 0);
  }
  return { tag, type: 3, count: 1, data: buf };
}

function longTag(tag: number, values: readonly number[], le = true): IfdTagSpec {
  const buf = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i += 1) {
    if (le) {
      buf.writeUInt32LE(values[i] ?? 0, i * 4);
    } else {
      buf.writeUInt32BE(values[i] ?? 0, i * 4);
    }
  }
  return { tag, type: 4, count: values.length, data: buf };
}

function bytesTag(tag: number, bytes: readonly number[]): IfdTagSpec {
  return { tag, type: 1, count: bytes.length, data: Buffer.from(bytes) };
}

function rationalBuf(pairs: readonly (readonly [number, number])[], le = true): Buffer {
  const buf = Buffer.alloc(pairs.length * 8);
  for (let i = 0; i < pairs.length; i += 1) {
    const [num, den] = pairs[i] ?? [0, 1];
    if (le) {
      buf.writeUInt32LE(num, i * 8);
      buf.writeUInt32LE(den, i * 8 + 4);
    } else {
      buf.writeUInt32BE(num, i * 8);
      buf.writeUInt32BE(den, i * 8 + 4);
    }
  }
  return buf;
}

function buildTiffDoc(options: {
  readonly magic?: readonly [number, number, number, number];
  readonly littleEndian?: boolean;
  readonly postHeaderBytes?: Buffer;
  readonly buildIfd0: (allocData: (buf: Buffer) => number) => readonly IfdTagSpec[];
}): Buffer {
  const le = options.littleEndian ?? true;
  const magic = options.magic ?? (le ? [0x49, 0x49, 0x2a, 0x00] : [0x4d, 0x4d, 0x00, 0x2a]);
  const extra = options.postHeaderBytes ?? Buffer.alloc(0);
  const ifd0Start = 8 + extra.byteLength;

  const dummyAlloc = (): number => 0;
  const dryTags = [...options.buildIfd0(dummyAlloc)].sort((a, b) => a.tag - b.tag);
  const ifd0Size = 2 + dryTags.length * 12 + 4;

  const dataChunks: Buffer[] = [];
  let cursor = ifd0Start + ifd0Size;
  const allocData = (buf: Buffer): number => {
    const off = cursor;
    dataChunks.push(buf);
    cursor += buf.byteLength;
    if (buf.byteLength % 2 === 1) {
      dataChunks.push(Buffer.alloc(1, 0));
      cursor += 1;
    }
    return off;
  };

  const finalTags = [...options.buildIfd0(allocData)].sort((a, b) => a.tag - b.tag);
  const ifdBuf = Buffer.alloc(ifd0Size, 0);
  if (le) {
    ifdBuf.writeUInt16LE(finalTags.length, 0);
  } else {
    ifdBuf.writeUInt16BE(finalTags.length, 0);
  }

  let pos = 2;
  for (const tag of finalTags) {
    if (le) {
      ifdBuf.writeUInt16LE(tag.tag, pos);
      ifdBuf.writeUInt16LE(tag.type, pos + 2);
      ifdBuf.writeUInt32LE(tag.count, pos + 4);
    } else {
      ifdBuf.writeUInt16BE(tag.tag, pos);
      ifdBuf.writeUInt16BE(tag.type, pos + 2);
      ifdBuf.writeUInt32BE(tag.count, pos + 4);
    }
    if (tag.data.byteLength <= 4) {
      tag.data.copy(ifdBuf, pos + 8);
    } else {
      const off = allocData(tag.data);
      if (le) {
        ifdBuf.writeUInt32LE(off, pos + 8);
      } else {
        ifdBuf.writeUInt32BE(off, pos + 8);
      }
    }
    pos += 12;
  }

  const hdr = Buffer.alloc(8);
  hdr[0] = magic[0];
  hdr[1] = magic[1];
  hdr[2] = magic[2];
  hdr[3] = magic[3];
  if (le) {
    hdr.writeUInt32LE(ifd0Start, 4);
  } else {
    hdr.writeUInt32BE(ifd0Start, 4);
  }

  return Buffer.concat([hdr, extra, ifdBuf, ...dataChunks]);
}

function makeSubIfd(
  entries: readonly {
    readonly tag: number;
    readonly type: number;
    readonly count: number;
    readonly value: number;
  }[],
  le = true,
): Buffer {
  const buf = Buffer.alloc(2 + entries.length * 12 + 4, 0);
  if (le) {
    buf.writeUInt16LE(entries.length, 0);
  } else {
    buf.writeUInt16BE(entries.length, 0);
  }
  entries.forEach((entry, idx) => {
    const p = 2 + idx * 12;
    if (le) {
      buf.writeUInt16LE(entry.tag, p);
      buf.writeUInt16LE(entry.type, p + 2);
      buf.writeUInt32LE(entry.count, p + 4);
      buf.writeUInt32LE(entry.value, p + 8);
    } else {
      buf.writeUInt16BE(entry.tag, p);
      buf.writeUInt16BE(entry.type, p + 2);
      buf.writeUInt32BE(entry.count, p + 4);
      buf.writeUInt32BE(entry.value, p + 8);
    }
  });
  return buf;
}

function isoBox(type: string, payload: Buffer): Buffer {
  const box = Buffer.alloc(8 + payload.byteLength);
  box.writeUInt32BE(box.byteLength, 0);
  box.write(type, 4, 'ascii');
  payload.copy(box, 8);
  return box;
}

function fullIsoBox(type: string, version: number, flags: number, payload: Buffer): Buffer {
  const vf = Buffer.alloc(4);
  vf.writeUInt32BE(((version & 0xff) << 24) | (flags & 0xffffff), 0);
  return isoBox(type, Buffer.concat([vf, payload]));
}

function uuidBox(uuidHex: string, payload: Buffer): Buffer {
  return isoBox('uuid', Buffer.concat([Buffer.from(uuidHex, 'hex'), payload]));
}

describe('HEIC 完整解码、渲染派生与 EXIF 脱敏', () => {
  it('synthetic-sample.heic 走 readImageMeta、renderVariants（中心像素 #336699、无 EXIF）与 extractImageExif（屏蔽 GPS）', async () => {
    const meta = await readImageMeta(SYNTHETIC_HEIC_PATH);
    expect(meta.format).toBe('heic');
    expect(meta.width).toBe(64);
    expect(meta.height).toBe(48);
    expect(meta.storageWidth).toBe(64);
    expect(meta.storageHeight).toBe(48);
    expect(meta.orientation).toBe(1);
    expect(meta.hasAlpha).toBe(false);
    expect(meta.space).toBe('srgb');
    expect(meta.hasExif).toBe(true);
    expect(meta.bytes).toBeLessThan(10_240);

    const sha = await sha256File(SYNTHETIC_HEIC_PATH);
    const plan = planVariants(meta);
    const outDir = path.join(scratch, 'heic-out');
    const pool = createWorkerPool({ concurrency: 2 });
    const rendered = await renderVariants(
      { absPath: SYNTHETIC_HEIC_PATH, sha256: sha, outDir },
      plan,
      pool,
    );
    await pool.drain();

    expect(rendered.cached).toBe(false);
    expect(rendered.variants.map((v) => v.format)).toEqual(['webp', 'avif']);
    for (const variant of rendered.variants) {
      expect(variant.width).toBe(64);
      expect(variant.height).toBe(48);
      const outBytes = await readFile(variant.path);
      const outMeta = await sharpEx(outBytes).metadata();
      expect(outMeta.exif).toBeUndefined();

      const decoded = await sharpEx(outBytes).raw().toBuffer({ resolveWithObject: true });
      const cx = Math.floor(decoded.info.width / 2);
      const cy = Math.floor(decoded.info.height / 2);
      const idx = (cy * decoded.info.width + cx) * decoded.info.channels;
      expect(Math.abs((decoded.data[idx] ?? 0) - 51)).toBeLessThanOrEqual(12);
      expect(Math.abs((decoded.data[idx + 1] ?? 0) - 102)).toBeLessThanOrEqual(12);
      expect(Math.abs((decoded.data[idx + 2] ?? 0) - 153)).toBeLessThanOrEqual(12);
    }

    // 二次渲染全部命中缓存（不触发解码）
    const spy = vi.spyOn(heicModule, 'decodeHeicToRgba');
    try {
      const cachedResult = await renderVariants(
        { absPath: SYNTHETIC_HEIC_PATH, sha256: sha, outDir },
        plan,
      );
      expect(cachedResult.cached).toBe(true);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }

    const exifResult = await extractImageExif(SYNTHETIC_HEIC_PATH);
    expect(exifResult.exif.readOk).toBe(true);
    expect(exifResult.exif.camera).toBe('FUJIFILM X-T5');
    expect(exifResult.exif.lens).toBe('XF23mmF1.4 R LM WR');
    expect(exifResult.exif.focalLength).toBe('23mm');
    expect(exifResult.exif.aperture).toBe('f/1.4');
    expect(exifResult.exif.shutter).toBe('1/250s');
    expect(exifResult.exif.iso).toBe(160);
    expect(exifResult.exif.location).toBeNull();
    expect(JSON.stringify(exifResult)).not.toMatch(/gps|latitude|longitude|31\.2|121\.4/iu);
  });

  it('HEIC 解码仅执行一次 decodeHeicToRgba 即可服务多宽度多格式派生', async () => {
    const outDir = path.join(scratch, 'heic-single-decode');
    const sha = await sha256File(SYNTHETIC_HEIC_PATH);
    const meta = await readImageMeta(SYNTHETIC_HEIC_PATH);
    const multiPlan = {
      ...planVariants(meta, { legacyJpeg: true }),
      widths: [32, 64],
    };

    const spy = vi.spyOn(heicModule, 'decodeHeicToRgba');
    try {
      const result = await renderVariants(
        { absPath: SYNTHETIC_HEIC_PATH, sha256: sha, outDir },
        multiPlan,
      );
      expect(result.variants).toHaveLength(6);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('8 种相机 RAW 轻量快解、方向一致性、普通 TIFF 负例与 EXIF 脱敏', () => {
  it('普通 RGB TIFF（即使携带 Make=SONY 且扩展名为 .nef/.tif）绝不误判为 RAW', async () => {
    const rgbTiff = await sharpEx({
      create: { width: 40, height: 30, channels: 3, background: { r: 80, g: 120, b: 160 } },
    })
      .withExif({ IFD0: { Make: 'SONY', Model: 'ILCE-7M4' } })
      .tiff()
      .toBuffer();

    expect(detectRawFormat(rgbTiff, '/tmp/photo.tif')).toBeNull();
    expect(detectRawFormat(rgbTiff, '/tmp/misnamed.nef')).toBeNull();

    const tiffPath = path.join(scratch, 'normal-sony.tif');
    await writeFile(tiffPath, rgbTiff);
    const meta = await readImageMeta(tiffPath);
    expect(meta.format).toBe('tiff');
    expect(meta.width).toBe(40);
    expect(meta.height).toBe(30);

    const rendered = await renderVariants(
      {
        absPath: tiffPath,
        sha256: await sha256File(tiffPath),
        outDir: path.join(scratch, 'tiff-out'),
      },
      planVariants(meta),
    );
    expect(rendered.variants[0]?.width).toBe(40);
    expect(rendered.variants[0]?.height).toBe(30);
  });

  it('DNG：从 16x12 缩略图与 48x32 高清预览中选择最大分辨率 48x32', async () => {
    const thumb = await makeJpegWithExif(16, 12, { r: 20, g: 20, b: 20 });
    const large = await makeJpegWithExif(48, 32, { r: 200, g: 100, b: 50 });

    const dng = buildTiffDoc({
      buildIfd0: (allocData) => {
        const thumbOff = allocData(thumb);
        const largeOff = allocData(large);
        const subRaw = makeSubIfd([
          { tag: 0x0100, type: 4, count: 1, value: 120 },
          { tag: 0x0101, type: 4, count: 1, value: 80 },
          { tag: 0x0106, type: 3, count: 1, value: 32803 },
        ]);
        const subPreview = makeSubIfd([
          { tag: 0x0201, type: 4, count: 1, value: largeOff },
          { tag: 0x0202, type: 4, count: 1, value: large.byteLength },
        ]);
        return [
          asciiTag(0x010f, 'LEICA CAMERA AG'),
          asciiTag(0x0110, 'LEICA M11'),
          longTag(0x014a, [allocData(subRaw), allocData(subPreview)]),
          longTag(0x0201, [thumbOff]),
          longTag(0x0202, [thumb.byteLength]),
          bytesTag(0xc612, [1, 4, 0, 0]),
        ];
      },
    });

    const dngPath = path.join(scratch, 'sample.dng');
    await writeFile(dngPath, dng);
    const meta = await readImageMeta(dngPath);
    expect(meta.format).toBe('dng');
    expect(meta.width).toBe(48);
    expect(meta.height).toBe(32);

    const exif = await extractImageExif(dngPath);
    expect(exif.exif.readOk).toBe(true);
    expect(exif.exif.camera).toBe('LEICA M11');
    expect(exif.exif.location).toBeNull();
  });

  it('CR2（II*\\0 + CR\\x02\\x00）正确识别并提取预览与 EXIF', async () => {
    const preview = await makeJpegWithExif(44, 30, { r: 120, g: 180, b: 90 });
    const cr2HeaderExtra = Buffer.from([0x43, 0x52, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const cr2 = buildTiffDoc({
      postHeaderBytes: cr2HeaderExtra,
      buildIfd0: (allocData) => {
        const jpgOff = allocData(preview);
        const fnumOff = allocData(rationalBuf([[28, 10]]));
        const exifSub = makeSubIfd([
          { tag: 0x829d, type: 5, count: 1, value: fnumOff },
          { tag: 0x8827, type: 3, count: 1, value: 800 },
        ]);
        return [
          asciiTag(0x010f, 'Canon'),
          asciiTag(0x0110, 'Canon EOS 5D Mark IV'),
          longTag(0x0111, [jpgOff]),
          longTag(0x0117, [preview.byteLength]),
          longTag(0x8769, [allocData(exifSub)]),
        ];
      },
    });

    const cr2Path = path.join(scratch, 'sample.cr2');
    await writeFile(cr2Path, cr2);
    const meta = await readImageMeta(cr2Path);
    expect(meta.format).toBe('cr2');
    expect(meta.width).toBe(44);
    expect(meta.height).toBe(30);

    const exif = await extractImageExif(cr2Path);
    expect(exif.exif.camera).toBe('Canon EOS 5D Mark IV');
    expect(exif.exif.aperture).toBe('f/2.8');
    expect(exif.exif.iso).toBe(800);
    expect(exif.exif.location).toBeNull();
  });

  it('CR3：从 CMT1/CMT2 读取 EXIF、屏蔽 CMT4 GPS，并从 PRVW 与 moov/trak mdat 帧中选择最大预览', async () => {
    const smallPrvw = await makeJpegWithExif(16, 12, { r: 10, g: 10, b: 10 });
    const largeMdatFrame = await makeJpegWithExif(48, 32, { r: 40, g: 140, b: 220 });

    const cmt1 = buildTiffDoc({
      buildIfd0: () => [
        asciiTag(0x010f, 'Canon'),
        asciiTag(0x0110, 'Canon EOS R5'),
        shortTag(0x0112, 1),
      ],
    });
    const cmt2 = buildTiffDoc({
      buildIfd0: () => {
        const lens = Buffer.from('RF50mm F1.2 L USM\0', 'ascii');
        const dt = Buffer.from('2026:12:05 16:45:00\0', 'ascii');
        const entries: readonly IfdTagSpec[] = [
          { tag: 0x829a, type: 5, count: 1, data: rationalBuf([[1, 500]]) },
          { tag: 0x829d, type: 5, count: 1, data: rationalBuf([[14, 10]]) },
          shortTag(0x8827, 200),
          { tag: 0x9003, type: 2, count: dt.byteLength, data: dt },
          { tag: 0x920a, type: 5, count: 1, data: rationalBuf([[50, 1]]) },
          { tag: 0xa434, type: 2, count: lens.byteLength, data: lens },
        ];
        return entries;
      },
    });
    const cmt4 = buildTiffDoc({
      buildIfd0: () => [
        asciiTag(0x0001, 'N'),
        {
          tag: 0x0002,
          type: 5,
          count: 3,
          data: rationalBuf([
            [35, 1],
            [41, 1],
            [22, 1],
          ]),
        },
        asciiTag(0x0003, 'E'),
        {
          tag: 0x0004,
          type: 5,
          count: 3,
          data: rationalBuf([
            [139, 1],
            [41, 1],
            [30, 1],
          ]),
        },
      ],
    });

    const ftyp = isoBox('ftyp', Buffer.from('crx \x00\x00\x00\x01isom', 'ascii'));
    const canonMeta = uuidBox(
      '85c0b687830f11e08e2900b0d020f762',
      Buffer.concat([isoBox('CMT1', cmt1), isoBox('CMT2', cmt2), isoBox('CMT4', cmt4)]),
    );
    const prvwHdr = Buffer.alloc(16, 0);
    const prvwUuid = uuidBox(
      'eaf42b5e1c984b88b9fbb7dc406e4d16',
      isoBox('PRVW', Buffer.concat([prvwHdr, smallPrvw])),
    );

    const stsz = (() => {
      const b = Buffer.alloc(12);
      b.writeUInt32BE(0, 0);
      b.writeUInt32BE(1, 4);
      b.writeUInt32BE(largeMdatFrame.byteLength, 8);
      return fullIsoBox('stsz', 0, 0, b);
    })();
    const makeTrak = (chunkOffset: number): Buffer => {
      const stcoBuf = Buffer.alloc(8);
      stcoBuf.writeUInt32BE(1, 0);
      stcoBuf.writeUInt32BE(chunkOffset, 4);
      const stbl = isoBox('stbl', Buffer.concat([stsz, fullIsoBox('stco', 0, 0, stcoBuf)]));
      return isoBox('trak', isoBox('mdia', isoBox('minf', stbl)));
    };

    const dummyMoov = isoBox('moov', Buffer.concat([canonMeta, prvwUuid, makeTrak(0)]));
    const mdatHeaderStart = ftyp.byteLength + dummyMoov.byteLength;
    const mdatPayloadOffset = mdatHeaderStart + 8;
    const realMoov = isoBox(
      'moov',
      Buffer.concat([canonMeta, prvwUuid, makeTrak(mdatPayloadOffset)]),
    );
    const cr3 = Buffer.concat([ftyp, realMoov, isoBox('mdat', largeMdatFrame)]);

    const cr3Path = path.join(scratch, 'sample.cr3');
    await writeFile(cr3Path, cr3);

    const meta = await readImageMeta(cr3Path);
    expect(meta.format).toBe('cr3');
    expect(meta.width).toBe(48);
    expect(meta.height).toBe(32);

    const exifBuffers = extractRawExifBuffers(cr3, 'cr3');
    expect(JSON.stringify(exifBuffers.map((b) => b.toString('latin1')))).not.toContain('35');

    const exif = await extractImageExif(cr3Path);
    expect(exif.exif.readOk).toBe(true);
    expect(exif.exif.camera).toBe('Canon EOS R5');
    expect(exif.exif.lens).toBe('RF50mm F1.2 L USM');
    expect(exif.exif.focalLength).toBe('50mm');
    expect(exif.exif.aperture).toBe('f/1.4');
    expect(exif.exif.shutter).toBe('1/500s');
    expect(exif.exif.iso).toBe(200);
    expect(exif.exif.location).toBeNull();
    expect(JSON.stringify(exif)).not.toMatch(/35\.|139\.|gps/iu);
  });

  it('NEF（SubIFDs + Orientation=6）：meta 宽高互换，renderVariants 产出旋正后的 32x48 图并二次命中缓存', async () => {
    const preview = await makeJpegWithExif(48, 32, { r: 220, g: 80, b: 40 });
    const nef = buildTiffDoc({
      buildIfd0: (allocData) => {
        const jpgOff = allocData(preview);
        const subRaw = makeSubIfd([
          { tag: 0x0100, type: 4, count: 1, value: 48 },
          { tag: 0x0101, type: 4, count: 1, value: 32 },
          { tag: 0x0103, type: 3, count: 1, value: 34713 },
          { tag: 0x0106, type: 3, count: 1, value: 32803 },
        ]);
        const subPreview = makeSubIfd([
          { tag: 0x0201, type: 4, count: 1, value: jpgOff },
          { tag: 0x0202, type: 4, count: 1, value: preview.byteLength },
        ]);
        const fnumOff = allocData(rationalBuf([[28, 10]]));
        const exifSub = makeSubIfd([
          { tag: 0x829d, type: 5, count: 1, value: fnumOff },
          { tag: 0x8827, type: 3, count: 1, value: 100 },
        ]);
        return [
          asciiTag(0x010f, 'NIKON CORPORATION'),
          asciiTag(0x0110, 'NIKON Z8'),
          shortTag(0x0112, 6),
          longTag(0x014a, [allocData(subRaw), allocData(subPreview)]),
          longTag(0x8769, [allocData(exifSub)]),
        ];
      },
    });

    const nefPath = path.join(scratch, 'sample-rot6.nef');
    await writeFile(nefPath, nef);
    const meta = await readImageMeta(nefPath);
    expect(meta.format).toBe('nef');
    expect(meta.orientation).toBe(6);
    expect(meta.storageWidth).toBe(48);
    expect(meta.storageHeight).toBe(32);
    expect(meta.width).toBe(32);
    expect(meta.height).toBe(48);

    const outDir = path.join(scratch, 'nef-out');
    const sha = await sha256File(nefPath);
    const plan = planVariants(meta);
    const first = await renderVariants({ absPath: nefPath, sha256: sha, outDir }, plan);
    expect(first.cached).toBe(false);
    expect(first.variants[0]?.width).toBe(32);
    expect(first.variants[0]?.height).toBe(48);
    const webpMeta = await sharpEx(await readFile(first.variants[0]!.path)).metadata();
    expect(webpMeta.width).toBe(32);
    expect(webpMeta.height).toBe(48);
    expect(webpMeta.exif).toBeUndefined();

    const second = await renderVariants({ absPath: nefPath, sha256: sha, outDir }, plan);
    expect(second.cached).toBe(true);
  });

  it('RAW 容器外层 Orientation 1..8（含 5/7 镜像旋转）在 readImageMeta 与 renderVariants 中宽高完全一致', async () => {
    const baseJpeg = await makeJpegWithExif(40, 20, { r: 90, g: 160, b: 210 });
    for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
      const arw = buildTiffDoc({
        buildIfd0: (allocData) => {
          const jpgOff = allocData(baseJpeg);
          return [
            asciiTag(0x010f, 'SONY'),
            asciiTag(0x0110, 'ILCE-7RV'),
            shortTag(0x0112, orientation),
            shortTag(0x0103, 32767),
            shortTag(0x0106, 32803),
            longTag(0x0201, [jpgOff]),
            longTag(0x0202, [baseJpeg.byteLength]),
          ];
        },
      });
      const file = path.join(scratch, `ori-${orientation}.arw`);
      await writeFile(file, arw);
      const meta = await readImageMeta(file);
      expect(meta.format).toBe('arw');
      expect(meta.orientation).toBe(orientation);
      const expectedW = orientation >= 5 ? 20 : 40;
      const expectedH = orientation >= 5 ? 40 : 20;
      expect(meta.width).toBe(expectedW);
      expect(meta.height).toBe(expectedH);

      const rendered = await renderVariants(
        {
          absPath: file,
          sha256: await sha256File(file),
          outDir: path.join(scratch, `ori-out-${orientation}`),
        },
        planVariants(meta),
      );
      expect(rendered.variants[0]?.width).toBe(expectedW);
      expect(rendered.variants[0]?.height).toBe(expectedH);
    }
  });

  it('ARW / RAF / ORF (IIRO & MMOR) / RW2 (0x002E) 全部准确识别、派生并读出 EXIF', async () => {
    const jpegWithCam = await makeJpegWithExif(
      48,
      36,
      { r: 100, g: 150, b: 200 },
      {
        IFD0: { Make: 'FUJIFILM', Model: 'X-Pro3' },
        IFD2: { FocalLength: '35/1', FNumber: '20/10', ISOSpeedRatings: '320' },
      },
    );

    // 1. RAF
    const rafHeader = Buffer.alloc(92, 0);
    rafHeader.write('FUJIFILMCCD-RAW ', 0, 'ascii');
    rafHeader.writeUInt32BE(92, 84);
    rafHeader.writeUInt32BE(jpegWithCam.byteLength, 88);
    const rafPath = path.join(scratch, 'sample.raf');
    await writeFile(rafPath, Buffer.concat([rafHeader, jpegWithCam]));
    const rafMeta = await readImageMeta(rafPath);
    expect(rafMeta.format).toBe('raf');
    expect(rafMeta.width).toBe(48);
    expect(rafMeta.height).toBe(36);
    const rafExif = await extractImageExif(rafPath);
    expect(rafExif.exif.camera).toBe('FUJIFILM X-Pro3');
    expect(rafExif.exif.iso).toBe(320);

    // 2. ORF (IIRO + MMOR)
    const orfPreview = await makeJpegWithExif(44, 28, { r: 70, g: 90, b: 110 });
    const orfIiro = buildTiffDoc({
      magic: [0x49, 0x49, 0x52, 0x4f],
      buildIfd0: (allocData) => {
        const jpgOff = allocData(orfPreview);
        return [
          asciiTag(0x010f, 'OLYMPUS CORPORATION'),
          asciiTag(0x0110, 'E-M1MarkIII'),
          longTag(0x0201, [jpgOff]),
          longTag(0x0202, [orfPreview.byteLength]),
        ];
      },
    });
    const orfMmor = buildTiffDoc({
      magic: [0x4d, 0x4d, 0x4f, 0x52],
      littleEndian: false,
      buildIfd0: (allocData) => {
        const jpgOff = allocData(orfPreview);
        return [
          asciiTag(0x010f, 'OLYMPUS'),
          asciiTag(0x0110, 'OM-5'),
          longTag(0x0201, [jpgOff], false),
          longTag(0x0202, [orfPreview.byteLength], false),
        ];
      },
    });
    const orfIiroPath = path.join(scratch, 'sample-iiro.orf');
    const orfMmorPath = path.join(scratch, 'sample-mmor.orf');
    await writeFile(orfIiroPath, orfIiro);
    await writeFile(orfMmorPath, orfMmor);
    expect((await readImageMeta(orfIiroPath)).format).toBe('orf');
    expect((await readImageMeta(orfMmorPath)).format).toBe('orf');
    expect((await extractImageExif(orfIiroPath)).exif.camera).toContain('E-M1MarkIII');
    expect((await extractImageExif(orfMmorPath)).exif.camera).toContain('OM-5');

    // 3. RW2 (IIU\0 + 0x002E JpgFromRaw)
    const rw2Preview = await makeJpegWithExif(52, 34, { r: 150, g: 120, b: 90 });
    const rw2 = buildTiffDoc({
      magic: [0x49, 0x49, 0x55, 0x00],
      buildIfd0: () => [
        asciiTag(0x010f, 'Panasonic'),
        asciiTag(0x0110, 'DC-S5M2'),
        { tag: 0x002e, type: 7, count: rw2Preview.byteLength, data: rw2Preview },
      ],
    });
    const rw2Path = path.join(scratch, 'sample.rw2');
    await writeFile(rw2Path, rw2);
    const rw2Meta = await readImageMeta(rw2Path);
    expect(rw2Meta.format).toBe('rw2');
    expect(rw2Meta.width).toBe(52);
    expect(rw2Meta.height).toBe(34);
    expect((await extractImageExif(rw2Path)).exif.camera).toBe('Panasonic DC-S5M2');
  });

  it('无直接 IFD 指针但包含内嵌预览的 RAW 仍可通过有界 FF D8 FF 扫描命中预览', async () => {
    const hiddenPreview = await makeJpegWithExif(36, 24, { r: 210, g: 180, b: 60 });
    const dng = buildTiffDoc({
      buildIfd0: () => [
        asciiTag(0x010f, 'RICOH IMAGING'),
        asciiTag(0x0110, 'GR IIIx'),
        bytesTag(0xc612, [1, 4, 0, 0]),
      ],
    });
    const withEmbedded = Buffer.concat([dng, Buffer.alloc(32, 0xff), hiddenPreview]);
    const preview = await extractRawPreview(withEmbedded, 'dng', 'embedded.dng');
    expect(preview.previewWidth).toBe(36);
    expect(preview.previewHeight).toBe(24);
  });
});

describe('失败拦截：伪造后缀、截断 HEIC、坏 HEVC 负载、无预览 RAW 与真实 AVIF', () => {
  it('真实 AVIF（含改后缀 .heic）明确抛出 MEDIA_UNSUPPORTED_FORMAT，绝不放行为 HEIC', async () => {
    const avif = await sharpEx({
      create: { width: 32, height: 24, channels: 3, background: { r: 60, g: 90, b: 120 } },
    })
      .avif()
      .toBuffer();

    const avifPath = path.join(scratch, 'real.avif');
    const disguisedPath = path.join(scratch, 'disguised.heic');
    await writeFile(avifPath, avif);
    await writeFile(disguisedPath, avif);

    await expectMediaError(readImageMeta(avifPath), MEDIA_ERROR_CODES.unsupportedFormat);
    await expectMediaError(readImageMeta(disguisedPath), MEDIA_ERROR_CODES.unsupportedFormat);
    await expectMediaError(
      renderVariants(
        {
          absPath: disguisedPath,
          sha256: await sha256File(disguisedPath),
          outDir: path.join(scratch, 'avif-out'),
        },
        {
          sourceWidth: 32,
          sourceHeight: 24,
          widths: [32],
          formats: ['webp'],
          maxWidth: 32,
          encoderVersion: 1,
        },
      ),
      MEDIA_ERROR_CODES.unsupportedFormat,
    );
  });

  it('伪造后缀文件 → MEDIA_UNSUPPORTED_FORMAT；截断 HEIC 与坏 mdat HEIC → MEDIA_DECODE_FAILED', async () => {
    const fakeHeic = path.join(scratch, 'fake.heic');
    await writeFile(fakeHeic, 'plain text not an image', 'utf8');
    await expectMediaError(readImageMeta(fakeHeic), MEDIA_ERROR_CODES.unsupportedFormat);

    const validHeic = await readFile(SYNTHETIC_HEIC_PATH);
    const truncatedHeic = path.join(scratch, 'truncated.heic');
    await writeFile(truncatedHeic, validHeic.subarray(0, 48));
    await expectMediaError(readImageMeta(truncatedHeic), MEDIA_ERROR_CODES.decodeFailed);

    // 保留完整的 meta/ispe/hvcC 结构（readImageMeta 可读出尺寸），但破坏 mdat 的 HEVC 负载
    const mdatOffset = validHeic.indexOf(Buffer.from('mdat', 'ascii'));
    expect(mdatOffset).toBeGreaterThan(8);
    const badPayloadHeic = Buffer.from(validHeic);
    for (let i = mdatOffset + 4; i < badPayloadHeic.byteLength; i += 1) {
      badPayloadHeic[i] = 0xaa;
    }
    const badPayloadPath = path.join(scratch, 'bad-payload.heic');
    await writeFile(badPayloadPath, badPayloadHeic);

    const badMeta = await readImageMeta(badPayloadPath);
    expect(badMeta.format).toBe('heic');
    await expectMediaError(
      renderVariants(
        {
          absPath: badPayloadPath,
          sha256: await sha256File(badPayloadPath),
          outDir: path.join(scratch, 'bad-heic-out'),
        },
        planVariants(badMeta),
      ),
      MEDIA_ERROR_CODES.decodeFailed,
    );
  });

  it('无合法内嵌 JPEG 预览的 RAW（DNG / CR3 / RAF）抛出 MEDIA_DECODE_FAILED', async () => {
    const noPreviewDng = buildTiffDoc({
      buildIfd0: () => [bytesTag(0xc612, [1, 4, 0, 0])],
    });
    const dngPath = path.join(scratch, 'empty-preview.dng');
    await writeFile(dngPath, noPreviewDng);
    await expectMediaError(readImageMeta(dngPath), MEDIA_ERROR_CODES.decodeFailed);

    const noPreviewCr3 = Buffer.concat([
      isoBox('ftyp', Buffer.from('crx \x00\x00\x00\x01isom', 'ascii')),
      isoBox(
        'moov',
        uuidBox(
          'eaf42b5e1c984b88b9fbb7dc406e4d16',
          isoBox('PRVW', Buffer.concat([Buffer.alloc(16), Buffer.from('BAD_JPEG')])),
        ),
      ),
    ]);
    const cr3Path = path.join(scratch, 'empty-preview.cr3');
    await writeFile(cr3Path, noPreviewCr3);
    await expectMediaError(readImageMeta(cr3Path), MEDIA_ERROR_CODES.decodeFailed);

    const noPreviewRaf = Buffer.alloc(128, 0);
    noPreviewRaf.write('FUJIFILMCCD-RAW ', 0, 'ascii');
    const rafPath = path.join(scratch, 'empty-preview.raf');
    await writeFile(rafPath, noPreviewRaf);
    await expectMediaError(readImageMeta(rafPath), MEDIA_ERROR_CODES.decodeFailed);
  });

  it('并发 decodeHeicToRgba 串行执行且各自返回独立像素缓冲', async () => {
    const heicBytes = await readFile(SYNTHETIC_HEIC_PATH);
    const baseline = await heicModule.decodeHeicToRgba(heicBytes, SYNTHETIC_HEIC_PATH);
    const results = await Promise.all([
      heicModule.decodeHeicToRgba(heicBytes, SYNTHETIC_HEIC_PATH),
      heicModule.decodeHeicToRgba(heicBytes, SYNTHETIC_HEIC_PATH),
      heicModule.decodeHeicToRgba(heicBytes, SYNTHETIC_HEIC_PATH),
    ]);
    for (const item of results) {
      expect(item.width).toBe(baseline.width);
      expect(item.height).toBe(baseline.height);
      expect(item.rgba.equals(baseline.rgba)).toBe(true);
    }
    const firstByte = results[0].rgba[0] ?? 0;
    results[0].rgba[0] = (firstByte ^ 0xff) & 0xff;
    expect(results[1].rgba.equals(baseline.rgba)).toBe(true);
    expect(results[2].rgba.equals(baseline.rgba)).toBe(true);
  });

  it('RAW 预览图显式标注 Orientation=1 时优先于容器 Orientation=6，且 renderVariants 拒绝 SVG 输入', async () => {
    const oriented1Jpeg = await makeJpegWithExif(48, 32, { r: 100, g: 120, b: 140 }, undefined, 1);
    const nef = buildTiffDoc({
      buildIfd0: (allocData) => {
        const jpgOff = allocData(oriented1Jpeg);
        const subRaw = makeSubIfd([
          { tag: 0x0100, type: 4, count: 1, value: 48 },
          { tag: 0x0101, type: 4, count: 1, value: 32 },
          { tag: 0x0103, type: 3, count: 1, value: 34713 },
          { tag: 0x0106, type: 3, count: 1, value: 32803 },
        ]);
        const subPreview = makeSubIfd([
          { tag: 0x0201, type: 4, count: 1, value: jpgOff },
          { tag: 0x0202, type: 4, count: 1, value: oriented1Jpeg.byteLength },
        ]);
        return [
          asciiTag(0x010f, 'NIKON CORPORATION'),
          shortTag(0x0112, 6),
          longTag(0x014a, [allocData(subRaw), allocData(subPreview)]),
        ];
      },
    });
    const nefPath = path.join(scratch, 'explicit-preview-ori-1.nef');
    await writeFile(nefPath, nef);
    const meta = await readImageMeta(nefPath);
    expect(meta.format).toBe('nef');
    expect(meta.orientation).toBe(1);
    expect(meta.width).toBe(48);
    expect(meta.height).toBe(32);

    const svgPath = path.join(scratch, 'vector.svg');
    await writeFile(
      svgPath,
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32"/></svg>',
      'utf8',
    );
    await expectMediaError(
      renderVariants(
        {
          absPath: svgPath,
          sha256: await sha256File(svgPath),
          outDir: path.join(scratch, 'svg-out'),
        },
        {
          sourceWidth: 32,
          sourceHeight: 32,
          widths: [32],
          formats: ['webp'],
          maxWidth: 32,
          encoderVersion: 1,
        },
      ),
      MEDIA_ERROR_CODES.unsupportedFormat,
    );
  });
});
