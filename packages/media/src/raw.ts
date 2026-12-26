import path from 'node:path';

import sharp, { type Metadata } from 'sharp';

import { MEDIA_ERROR_CODES, MediaError } from './errors.js';
import { inspectIsobmffBrand } from './heic.js';
import type { Orientation, RawImageFormat } from './meta.js';

export interface RawPreviewResult {
  readonly jpeg: Buffer;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly previewOrientation: Orientation;
  readonly previewOrientationExplicit: boolean;
  readonly containerOrientation: Orientation;
  readonly containerOrientationExplicit: boolean;
  readonly hasExif: boolean;
  readonly space: string | undefined;
}

interface TiffIfdEntry {
  readonly tag: number;
  readonly type: number;
  readonly count: number;
  readonly entryOffset: number;
}

interface IsobmffBox {
  readonly type: string;
  readonly uuidHex: string | undefined;
  readonly data: Buffer;
}

const TIFF_TYPE_SIZES: Readonly<Record<number, number>> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
  13: 4, // IFD
};

const MAX_IFD_VISITS = 64;
const MAX_IFD_ENTRIES = 4096;
const MAX_SUBIFDS_PER_TAG = 16;
const MAX_ISOBMFF_DEPTH = 8;
const MAX_ISOBMFF_TOTAL_BOXES = 4096;
const MAX_TRAK_SAMPLES = 32;
const MAX_SCANNED_JPEGS = 16;
const MAX_JPEG_SOI_PROBES = 256;
const MAX_RAW_EXIF_COPY_BYTES = 4 * 1024 * 1024;
const DIRECT_PREVIEW_SUFFICIENT_PIXELS = 640 * 480;

const JPEG_SOI_PREFIX = Buffer.from([0xff, 0xd8, 0xff]);
const CANON_META_UUIDS: ReadonlySet<string> = new Set([
  '85c0b687820f11e08111f4ce462b6a48',
  '85c0b687830f11e08e2900b0d020f762',
]);
const CANON_PREVIEW_UUID = 'eaf42b5e1c984b88b9fbb7dc406e4d16';

function parseOptionalOrientation(value: number | undefined): Orientation | undefined {
  if (value !== undefined && Number.isInteger(value) && value >= 1 && value <= 8) {
    return value as Orientation;
  }
  return undefined;
}

function readU16(bytes: Buffer, offset: number, littleEndian: boolean): number | undefined {
  if (offset < 0 || offset + 2 > bytes.byteLength) {
    return undefined;
  }
  return littleEndian ? bytes.readUInt16LE(offset) : bytes.readUInt16BE(offset);
}

function readU32(bytes: Buffer, offset: number, littleEndian: boolean): number | undefined {
  if (offset < 0 || offset + 4 > bytes.byteLength) {
    return undefined;
  }
  return littleEndian ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset);
}

function writeU16(bytes: Buffer, offset: number, value: number, littleEndian: boolean): void {
  if (littleEndian) {
    bytes.writeUInt16LE(value, offset);
  } else {
    bytes.writeUInt16BE(value, offset);
  }
}

function writeU32(bytes: Buffer, offset: number, value: number, littleEndian: boolean): void {
  if (littleEndian) {
    bytes.writeUInt32LE(value, offset);
  } else {
    bytes.writeUInt32BE(value, offset);
  }
}

function readUintTagValues(
  bytes: Buffer,
  entry: TiffIfdEntry,
  littleEndian: boolean,
  maxValues = 16,
): readonly number[] {
  if (entry.count === 0) {
    return [];
  }
  const elemSize = entry.type === 3 ? 2 : entry.type === 4 || entry.type === 13 ? 4 : 0;
  if (elemSize === 0) {
    return [];
  }

  const readCount = Math.min(entry.count, maxValues);
  const inlineBytes = entry.count * elemSize;
  const values: number[] = [];

  if (inlineBytes <= 4) {
    for (let i = 0; i < readCount; i += 1) {
      const pos = entry.entryOffset + 8 + i * elemSize;
      const val =
        elemSize === 2 ? readU16(bytes, pos, littleEndian) : readU32(bytes, pos, littleEndian);
      if (val === undefined) {
        break;
      }
      values.push(val);
    }
    return values;
  }

  const dataOffset = readU32(bytes, entry.entryOffset + 8, littleEndian);
  if (
    dataOffset === undefined ||
    dataOffset < 8 ||
    dataOffset + readCount * elemSize > bytes.byteLength
  ) {
    return [];
  }
  for (let i = 0; i < readCount; i += 1) {
    const pos = dataOffset + i * elemSize;
    const val =
      elemSize === 2 ? readU16(bytes, pos, littleEndian) : readU32(bytes, pos, littleEndian);
    if (val === undefined) {
      break;
    }
    values.push(val);
  }
  return values;
}

function readAsciiTag(
  bytes: Buffer,
  entry: TiffIfdEntry,
  littleEndian: boolean,
): string | undefined {
  if (entry.type !== 2 || entry.count === 0) {
    return undefined;
  }
  const len = Math.min(entry.count, 256);
  let slice: Buffer;
  if (entry.count <= 4) {
    const start = entry.entryOffset + 8;
    if (start + len > bytes.byteLength) {
      return undefined;
    }
    slice = bytes.subarray(start, start + len);
  } else {
    const dataOffset = readU32(bytes, entry.entryOffset + 8, littleEndian);
    if (dataOffset === undefined || dataOffset < 8 || dataOffset + len > bytes.byteLength) {
      return undefined;
    }
    slice = bytes.subarray(dataOffset, dataOffset + len);
  }
  const text = slice.toString('ascii').replaceAll('\0', '').trim();
  return text.length > 0 ? text : undefined;
}

function traverseTiffIfds(
  bytes: Buffer,
  littleEndian: boolean,
  initialOffsets: readonly number[],
  onIfd: (ifdIndex: number, entries: readonly TiffIfdEntry[]) => void,
): void {
  const visitedOffsets = new Set<number>();
  const queue: number[] = [...initialOffsets];
  let visitedCount = 0;

  while (queue.length > 0 && visitedCount < MAX_IFD_VISITS) {
    const offset = queue.shift();
    if (
      offset === undefined ||
      offset < 8 ||
      offset + 2 > bytes.byteLength ||
      visitedOffsets.has(offset)
    ) {
      continue;
    }
    visitedOffsets.add(offset);

    const declaredCount = readU16(bytes, offset, littleEndian);
    if (declaredCount === undefined) {
      continue;
    }
    const maxFittingEntries = Math.floor((bytes.byteLength - offset - 2) / 12);
    const entryCount = Math.min(declaredCount, maxFittingEntries, MAX_IFD_ENTRIES);

    const entries: TiffIfdEntry[] = [];
    const subIfdOffsets: number[] = [];

    for (let i = 0; i < entryCount; i += 1) {
      const entryOffset = offset + 2 + i * 12;
      const tag = readU16(bytes, entryOffset, littleEndian);
      const type = readU16(bytes, entryOffset + 2, littleEndian);
      const count = readU32(bytes, entryOffset + 4, littleEndian);
      if (tag === undefined || type === undefined || count === undefined) {
        break;
      }
      const entry: TiffIfdEntry = { tag, type, count, entryOffset };
      entries.push(entry);

      if (tag === 0x014a) {
        const offsets = readUintTagValues(bytes, entry, littleEndian, MAX_SUBIFDS_PER_TAG);
        for (const subOffset of offsets) {
          if (subOffset >= 8 && subOffset < bytes.byteLength && !visitedOffsets.has(subOffset)) {
            subIfdOffsets.push(subOffset);
          }
        }
      }
    }

    onIfd(visitedCount, entries);
    visitedCount += 1;

    if (entryCount === declaredCount) {
      const nextIfdOffset = readU32(bytes, offset + 2 + entryCount * 12, littleEndian);
      if (nextIfdOffset !== undefined && nextIfdOffset >= 8 && nextIfdOffset < bytes.byteLength) {
        queue.push(nextIfdOffset);
      }
    }
    for (const subOffset of subIfdOffsets) {
      queue.push(subOffset);
    }
  }
}

function getTiffStartOffsets(
  bytes: Buffer,
  format: Exclude<RawImageFormat, 'raf' | 'cr3'>,
): { readonly littleEndian: boolean; readonly offsets: readonly number[] } | null {
  if (bytes.byteLength < 8) {
    return null;
  }
  const magic4 = bytes.subarray(0, 4).toString('latin1');
  const littleEndian = magic4 !== 'MM\0*' && magic4 !== 'MMOR';
  const primaryOffset = readU32(bytes, 4, littleEndian);
  const offsets: number[] = [];
  if (primaryOffset !== undefined && primaryOffset >= 8 && primaryOffset + 2 <= bytes.byteLength) {
    offsets.push(primaryOffset);
  }
  if ((format === 'orf' || format === 'rw2') && offsets.length === 0 && bytes.byteLength >= 10) {
    offsets.push(8);
  }
  return offsets.length > 0 ? { littleEndian, offsets } : null;
}

/**
 * 识别字节流是否为受支持的 8 种相机 RAW 格式之一；普通 RGB/灰度 TIFF 必须返回 `null`
 * 以继续交由 `sharp` 按 `'tiff'` 解码。
 */
export function detectRawFormat(bytes: Buffer, absPath?: string): RawImageFormat | null {
  if (bytes.byteLength < 8) {
    return null;
  }

  if (bytes.byteLength >= 16 && bytes.subarray(0, 16).toString('ascii') === 'FUJIFILMCCD-RAW ') {
    return 'raf';
  }
  if (inspectIsobmffBrand(bytes) === 'cr3') {
    return 'cr3';
  }

  const magic4 = bytes.subarray(0, 4).toString('latin1');
  if (magic4 === 'IIRO' || magic4 === 'IIRS' || magic4 === 'MMOR') {
    return 'orf';
  }
  if (magic4 === 'IIU\0') {
    return 'rw2';
  }
  if (
    magic4 === 'II*\0' &&
    bytes.byteLength >= 12 &&
    bytes.subarray(8, 12).toString('latin1') === 'CR\x02\x00'
  ) {
    return 'cr2';
  }

  if (magic4 !== 'II*\0' && magic4 !== 'MM\0*') {
    return null;
  }

  const littleEndian = magic4 === 'II*\0';
  const ifd0Offset = readU32(bytes, 4, littleEndian);
  if (ifd0Offset === undefined || ifd0Offset < 8 || ifd0Offset + 2 > bytes.byteLength) {
    return null;
  }

  let hasDngVersion = false;
  let make = '';
  let hasCfaPhotometric = false;
  let hasArwCompression = false;
  let hasNefCompression = false;

  traverseTiffIfds(bytes, littleEndian, [ifd0Offset], (ifdIndex, entries) => {
    for (const entry of entries) {
      if (entry.tag === 0xc612) {
        hasDngVersion = true;
      } else if (entry.tag === 0x010f && ifdIndex === 0 && make === '') {
        make = readAsciiTag(bytes, entry, littleEndian) ?? '';
      } else if (entry.tag === 0x0106) {
        for (const val of readUintTagValues(bytes, entry, littleEndian, 2)) {
          if (val === 32803 || val === 34892) {
            hasCfaPhotometric = true;
          }
        }
      } else if (entry.tag === 0x0103) {
        for (const val of readUintTagValues(bytes, entry, littleEndian, 2)) {
          if (val === 32767) {
            hasArwCompression = true;
          } else if (val === 34713) {
            hasNefCompression = true;
          }
        }
      }
    }
  });

  if (hasDngVersion) {
    return 'dng';
  }

  const hasRawIndicator = hasCfaPhotometric || hasArwCompression || hasNefCompression;
  if (!hasRawIndicator) {
    return null;
  }

  const upperMake = make.toUpperCase();
  if (upperMake.includes('NIKON')) {
    return 'nef';
  }
  if (upperMake.includes('SONY')) {
    return 'arw';
  }

  const ext = absPath === undefined ? '' : path.extname(absPath).toLowerCase();
  if (ext === '.nef') {
    return 'nef';
  }
  if (ext === '.arw') {
    return 'arw';
  }
  if (hasNefCompression) {
    return 'nef';
  }
  if (hasArwCompression) {
    return 'arw';
  }
  return null;
}

function isJpegPrefix(buf: Buffer): boolean {
  return buf.byteLength >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

/**
 * 跳过 JPEG 段长度（包括 APP1 内嵌 EXIF 缩略图），找到真正匹配的 EOI (`FF D9`) 结束位置。
 */
function findJpegEnd(bytes: Buffer, start: number): number | null {
  if (start < 0 || start + 4 > bytes.byteLength) {
    return null;
  }
  if (bytes[start] !== 0xff || bytes[start + 1] !== 0xd8 || bytes[start + 2] !== 0xff) {
    return null;
  }
  const fourth = bytes[start + 3];
  if (fourth === undefined || fourth < 0xc0 || fourth === 0xff) {
    return null;
  }

  let pos = start + 2;
  let segments = 0;
  while (pos + 2 <= bytes.byteLength && segments < 2048) {
    segments += 1;
    while (pos < bytes.byteLength && bytes[pos] === 0xff) {
      pos += 1;
    }
    if (pos >= bytes.byteLength) {
      return null;
    }
    const marker = bytes[pos];
    pos += 1;
    if (marker === undefined) {
      return null;
    }
    if (marker === 0xd9) {
      return pos;
    }
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue;
    }
    if (pos + 2 > bytes.byteLength) {
      return null;
    }
    const segLen = bytes.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > bytes.byteLength) {
      return null;
    }
    pos += segLen;

    if (marker === 0xda) {
      // 熵编码扫描：跳过 FF 00（填充）与 FF D0..D7（重启），直到真标记。
      while (pos < bytes.byteLength) {
        const ff = bytes.indexOf(0xff, pos);
        if (ff < 0 || ff + 1 >= bytes.byteLength) {
          return null;
        }
        const nextByte = bytes[ff + 1];
        if (nextByte === undefined) {
          return null;
        }
        if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
          pos = ff + 2;
          continue;
        }
        if (nextByte === 0xff) {
          pos = ff + 1;
          continue;
        }
        if (nextByte === 0xd9) {
          return ff + 2;
        }
        pos = ff;
        break;
      }
    }
  }
  return null;
}

function scanEmbeddedJpegs(bytes: Buffer, maxSegments: number): readonly Buffer[] {
  const results: Buffer[] = [];
  let cursor = 0;
  let probes = 0;

  while (
    cursor + 4 <= bytes.byteLength &&
    results.length < maxSegments &&
    probes < MAX_JPEG_SOI_PROBES
  ) {
    const start = bytes.indexOf(JPEG_SOI_PREFIX, cursor);
    if (start < 0) {
      break;
    }
    probes += 1;
    const end = findJpegEnd(bytes, start);
    if (end !== null && end > start + 4) {
      results.push(bytes.subarray(start, end));
      cursor = end;
    } else {
      cursor = start + 3;
    }
  }
  return results;
}

function pushCandidate(candidates: Buffer[], seenKeys: Set<string>, slice: Buffer): void {
  if (!isJpegPrefix(slice)) {
    return;
  }
  const key = `${slice.byteOffset}:${slice.byteLength}`;
  if (!seenKeys.has(key)) {
    seenKeys.add(key);
    candidates.push(slice);
  }
}

function collectRafCandidates(bytes: Buffer): readonly Buffer[] {
  if (bytes.byteLength < 92) {
    return [];
  }
  const jpegOffset = bytes.readUInt32BE(84);
  const jpegLength = bytes.readUInt32BE(88);
  if (jpegLength < 4 || jpegOffset < 92 || jpegOffset + jpegLength > bytes.byteLength) {
    return [];
  }
  const slice = bytes.subarray(jpegOffset, jpegOffset + jpegLength);
  return isJpegPrefix(slice) ? [slice] : [];
}

function parseIsobmffBoxes(
  bytes: Buffer,
  maxBoxes = MAX_ISOBMFF_TOTAL_BOXES,
): readonly IsobmffBox[] {
  if (maxBoxes <= 0) {
    return [];
  }
  const boxes: IsobmffBox[] = [];
  let offset = 0;

  while (offset + 8 <= bytes.byteLength && boxes.length < maxBoxes) {
    const size32 = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    let headerLen = 8;
    let boxSize: number;

    if (size32 === 1) {
      if (offset + 16 > bytes.byteLength) {
        break;
      }
      const size64 = bytes.readBigUInt64BE(offset + 8);
      if (size64 < 16n || size64 > BigInt(bytes.byteLength - offset)) {
        break;
      }
      headerLen = 16;
      boxSize = Number(size64);
    } else if (size32 === 0) {
      boxSize = bytes.byteLength - offset;
    } else {
      if (size32 < 8 || offset + size32 > bytes.byteLength) {
        break;
      }
      boxSize = size32;
    }

    let uuidHex: string | undefined;
    let dataStart = offset + headerLen;
    if (type === 'uuid') {
      if (headerLen + 16 > boxSize) {
        break;
      }
      uuidHex = bytes.subarray(dataStart, dataStart + 16).toString('hex');
      dataStart += 16;
    }

    boxes.push({
      type,
      uuidHex,
      data: bytes.subarray(dataStart, offset + boxSize),
    });
    offset += boxSize;
  }

  return boxes;
}

function extractEmbeddedJpegFromPayload(payload: Buffer): Buffer | null {
  const probeLimit = Math.min(payload.byteLength, 64);
  const soiRel = payload.subarray(0, probeLimit).indexOf(JPEG_SOI_PREFIX);
  if (soiRel < 0) {
    return null;
  }
  const end = findJpegEnd(payload, soiRel);
  const slice =
    end !== null && end > soiRel + 4 ? payload.subarray(soiRel, end) : payload.subarray(soiRel);
  return isJpegPrefix(slice) ? slice : null;
}

function readSingleIfdOrientation(tiffBytes: Buffer): Orientation | undefined {
  if (tiffBytes.byteLength < 10) {
    return undefined;
  }
  const magic = tiffBytes.subarray(0, 4).toString('latin1');
  if (magic !== 'II*\0' && magic !== 'MM\0*') {
    return undefined;
  }
  const le = magic === 'II*\0';
  const ifd0 = readU32(tiffBytes, 4, le);
  if (ifd0 === undefined || ifd0 < 8 || ifd0 + 2 > tiffBytes.byteLength) {
    return undefined;
  }

  let orientation: Orientation | undefined;
  traverseTiffIfds(tiffBytes, le, [ifd0], (ifdIndex, entries) => {
    if (ifdIndex !== 0) {
      return;
    }
    for (const entry of entries) {
      if (entry.tag === 0x0112) {
        const vals = readUintTagValues(tiffBytes, entry, le, 1);
        orientation = parseOptionalOrientation(vals[0]);
        break;
      }
    }
  });
  return orientation;
}

function extractTrakJpegSamples(
  stblChildren: readonly IsobmffBox[],
  fullBytes: Buffer,
): readonly Buffer[] {
  const stszBox = stblChildren.find((box) => box.type === 'stsz');
  const stcoBox = stblChildren.find((box) => box.type === 'stco');
  const co64Box = stblChildren.find((box) => box.type === 'co64');
  const stscBox = stblChildren.find((box) => box.type === 'stsc');

  if (stszBox === undefined || stszBox.data.byteLength < 12) {
    return [];
  }
  const defaultSampleSize = stszBox.data.readUInt32BE(4);
  const totalSamples = stszBox.data.readUInt32BE(8);
  const sampleCount = Math.min(totalSamples, MAX_TRAK_SAMPLES);
  if (sampleCount === 0) {
    return [];
  }

  const sampleSizes: number[] = [];
  if (defaultSampleSize > 0) {
    for (let i = 0; i < sampleCount; i += 1) {
      sampleSizes.push(defaultSampleSize);
    }
  } else {
    for (let i = 0; i < sampleCount; i += 1) {
      const pos = 12 + i * 4;
      if (pos + 4 > stszBox.data.byteLength) {
        break;
      }
      sampleSizes.push(stszBox.data.readUInt32BE(pos));
    }
  }

  const chunkOffsets: number[] = [];
  if (stcoBox !== undefined && stcoBox.data.byteLength >= 8) {
    const count = Math.min(stcoBox.data.readUInt32BE(4), MAX_TRAK_SAMPLES);
    for (let i = 0; i < count; i += 1) {
      const pos = 8 + i * 4;
      if (pos + 4 > stcoBox.data.byteLength) {
        break;
      }
      chunkOffsets.push(stcoBox.data.readUInt32BE(pos));
    }
  } else if (co64Box !== undefined && co64Box.data.byteLength >= 8) {
    const count = Math.min(co64Box.data.readUInt32BE(4), MAX_TRAK_SAMPLES);
    for (let i = 0; i < count; i += 1) {
      const pos = 8 + i * 8;
      if (pos + 8 > co64Box.data.byteLength) {
        break;
      }
      const val = co64Box.data.readBigUInt64BE(pos);
      if (val > BigInt(Number.MAX_SAFE_INTEGER)) {
        break;
      }
      chunkOffsets.push(Number(val));
    }
  }

  if (chunkOffsets.length === 0 || sampleSizes.length === 0) {
    return [];
  }

  interface StscEntry {
    readonly firstChunk: number;
    readonly samplesPerChunk: number;
  }
  const stscEntries: StscEntry[] = [];
  if (stscBox !== undefined && stscBox.data.byteLength >= 8) {
    const count = Math.min(stscBox.data.readUInt32BE(4), MAX_TRAK_SAMPLES);
    for (let i = 0; i < count; i += 1) {
      const pos = 8 + i * 12;
      if (pos + 12 > stscBox.data.byteLength) {
        break;
      }
      stscEntries.push({
        firstChunk: stscBox.data.readUInt32BE(pos),
        samplesPerChunk: stscBox.data.readUInt32BE(pos + 4),
      });
    }
  }

  const results: Buffer[] = [];
  if (stscEntries.length === 0 && chunkOffsets.length === 1) {
    let cursor = chunkOffsets[0] ?? 0;
    for (const size of sampleSizes) {
      if (size >= 4 && cursor >= 0 && cursor + size <= fullBytes.byteLength) {
        const slice = fullBytes.subarray(cursor, cursor + size);
        if (isJpegPrefix(slice)) {
          results.push(slice);
        }
      }
      cursor += size;
    }
    return results;
  }

  let sampleIdx = 0;
  let stscIdx = 0;
  for (
    let chunkIdx = 0;
    chunkIdx < chunkOffsets.length && sampleIdx < sampleSizes.length;
    chunkIdx += 1
  ) {
    const chunkNumber = chunkIdx + 1;
    while (stscIdx + 1 < stscEntries.length) {
      const nextEntry = stscEntries[stscIdx + 1];
      if (nextEntry !== undefined && chunkNumber >= nextEntry.firstChunk) {
        stscIdx += 1;
      } else {
        break;
      }
    }
    const perChunk = stscEntries[stscIdx]?.samplesPerChunk ?? 1;
    let cursor = chunkOffsets[chunkIdx] ?? 0;
    for (let s = 0; s < perChunk && sampleIdx < sampleSizes.length; s += 1) {
      const size = sampleSizes[sampleIdx] ?? 0;
      sampleIdx += 1;
      if (size >= 4 && cursor >= 0 && cursor + size <= fullBytes.byteLength) {
        const slice = fullBytes.subarray(cursor, cursor + size);
        if (isJpegPrefix(slice)) {
          results.push(slice);
        }
      }
      cursor += size;
    }
  }
  return results;
}

interface Cr3ParsedInfo {
  readonly previewCandidates: readonly Buffer[];
  readonly cmt1: Buffer | undefined;
  readonly cmt2: Buffer | undefined;
  readonly containerOrientation: Orientation;
  readonly containerOrientationExplicit: boolean;
  readonly hasExif: boolean;
}

function inspectCr3Container(bytes: Buffer): Cr3ParsedInfo {
  const candidates: Buffer[] = [];
  const seenKeys = new Set<string>();
  let cmt1: Buffer | undefined;
  let cmt2: Buffer | undefined;
  let containerOrientation: Orientation = 1;
  let containerOrientationExplicit = false;
  let hasExif = false;

  interface BoxTask {
    readonly box: IsobmffBox;
    readonly depth: number;
  }

  let remainingBoxes = MAX_ISOBMFF_TOTAL_BOXES;
  const topBoxes = parseIsobmffBoxes(bytes, remainingBoxes);
  remainingBoxes -= topBoxes.length;
  const queue: BoxTask[] = topBoxes.map((box) => ({ box, depth: 0 }));

  const enqueueChildren = (children: readonly IsobmffBox[], nextDepth: number): void => {
    if (nextDepth > MAX_ISOBMFF_DEPTH) {
      return;
    }
    for (const child of children) {
      queue.push({ box: child, depth: nextDepth });
    }
  };

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const task = queue[cursor];
    if (task === undefined || task.depth > MAX_ISOBMFF_DEPTH) {
      continue;
    }
    const { box, depth } = task;

    if (box.type === 'CMT4') {
      // 严禁读取或泄露 GPS 盒 CMT4
      continue;
    }

    if (box.type === 'CMT1') {
      cmt1 = box.data;
      hasExif = true;
      const ori = readSingleIfdOrientation(box.data);
      if (ori !== undefined && !containerOrientationExplicit) {
        containerOrientation = ori;
        containerOrientationExplicit = true;
      }
      continue;
    }

    if (box.type === 'CMT2') {
      cmt2 = box.data;
      hasExif = true;
      continue;
    }

    if (box.type === 'PRVW' || box.type === 'THMB') {
      const jpeg = extractEmbeddedJpegFromPayload(box.data);
      if (jpeg !== null) {
        pushCandidate(candidates, seenKeys, jpeg);
      }
      continue;
    }

    if (box.type === 'stbl') {
      if (remainingBoxes <= 0) {
        continue;
      }
      const stblChildren = parseIsobmffBoxes(box.data, remainingBoxes);
      remainingBoxes -= stblChildren.length;
      for (const sample of extractTrakJpegSamples(stblChildren, bytes)) {
        pushCandidate(candidates, seenKeys, sample);
      }
      continue;
    }

    if (box.type === 'moov' || box.type === 'trak' || box.type === 'mdia' || box.type === 'minf') {
      if (depth >= MAX_ISOBMFF_DEPTH || remainingBoxes <= 0) {
        continue;
      }
      const children = parseIsobmffBoxes(box.data, remainingBoxes);
      remainingBoxes -= children.length;
      enqueueChildren(children, depth + 1);
      continue;
    }

    if (box.type === 'uuid' && box.uuidHex !== undefined) {
      if (depth >= MAX_ISOBMFF_DEPTH || remainingBoxes <= 0) {
        continue;
      }
      let children = parseIsobmffBoxes(box.data, remainingBoxes);
      remainingBoxes -= children.length;
      if (
        box.uuidHex === CANON_PREVIEW_UUID &&
        !children.some((c) => c.type === 'PRVW' || c.type === 'THMB') &&
        box.data.byteLength > 8 &&
        remainingBoxes > 0
      ) {
        // 真实佳能 CR3 的 eaf42b5e... 盒载荷前有 8 字节头，其后才是 PRVW 子盒。
        children = parseIsobmffBoxes(box.data.subarray(8), remainingBoxes);
        remainingBoxes -= children.length;
      }
      if (
        CANON_META_UUIDS.has(box.uuidHex) ||
        box.uuidHex === CANON_PREVIEW_UUID ||
        children.some(
          (c) => c.type === 'CMT1' || c.type === 'CMT2' || c.type === 'PRVW' || c.type === 'THMB',
        )
      ) {
        enqueueChildren(children, depth + 1);
      }
    }
  }

  return {
    previewCandidates: candidates,
    cmt1,
    cmt2,
    containerOrientation,
    containerOrientationExplicit,
    hasExif,
  };
}

interface TiffParsedInfo {
  readonly directCandidates: readonly Buffer[];
  readonly containerOrientation: Orientation;
  readonly containerOrientationExplicit: boolean;
  readonly hasExif: boolean;
}

function collectTiffDirectInfo(
  bytes: Buffer,
  format: Exclude<RawImageFormat, 'raf' | 'cr3'>,
): TiffParsedInfo {
  const started = getTiffStartOffsets(bytes, format);
  if (started === null) {
    return {
      directCandidates: [],
      containerOrientation: 1,
      containerOrientationExplicit: false,
      hasExif: false,
    };
  }

  const candidates: Buffer[] = [];
  const seenKeys = new Set<string>();
  let containerOrientation: Orientation = 1;
  let containerOrientationExplicit = false;
  let hasExif = false;

  traverseTiffIfds(bytes, started.littleEndian, started.offsets, (ifdIndex, entries) => {
    let jpegOffset: number | undefined;
    let jpegLength: number | undefined;
    let stripOffset: number | undefined;
    let stripLength: number | undefined;

    for (const entry of entries) {
      if (entry.tag === 0x0112) {
        const vals = readUintTagValues(bytes, entry, started.littleEndian, 1);
        const ori = parseOptionalOrientation(vals[0]);
        if (ori !== undefined) {
          if (ifdIndex === 0 && !containerOrientationExplicit) {
            containerOrientation = ori;
            containerOrientationExplicit = true;
          } else if (!containerOrientationExplicit && ori !== 1) {
            containerOrientation = ori;
            containerOrientationExplicit = true;
          }
        }
      } else if (entry.tag === 0x8769) {
        const ptrs = readUintTagValues(bytes, entry, started.littleEndian, 1);
        const exifPtr = ptrs[0];
        if (exifPtr !== undefined && exifPtr >= 8 && exifPtr + 2 <= bytes.byteLength) {
          hasExif = true;
        }
      } else if (entry.tag === 0x0201) {
        jpegOffset = readUintTagValues(bytes, entry, started.littleEndian, 1)[0];
      } else if (entry.tag === 0x0202) {
        jpegLength = readUintTagValues(bytes, entry, started.littleEndian, 1)[0];
      } else if (entry.tag === 0x0111 && entry.count === 1) {
        stripOffset = readUintTagValues(bytes, entry, started.littleEndian, 1)[0];
      } else if (entry.tag === 0x0117 && entry.count === 1) {
        stripLength = readUintTagValues(bytes, entry, started.littleEndian, 1)[0];
      } else if (entry.tag === 0x002e) {
        // Panasonic RW2 JpgFromRaw
        if ((entry.type === 7 || entry.type === 1) && entry.count > 4) {
          const ptr = readU32(bytes, entry.entryOffset + 8, started.littleEndian);
          if (ptr !== undefined && ptr >= 8 && ptr + entry.count <= bytes.byteLength) {
            pushCandidate(candidates, seenKeys, bytes.subarray(ptr, ptr + entry.count));
          }
        } else if ((entry.type === 4 || entry.type === 3) && entry.count === 1) {
          const ptr = readUintTagValues(bytes, entry, started.littleEndian, 1)[0];
          if (ptr !== undefined && ptr >= 8 && ptr < bytes.byteLength) {
            const end = findJpegEnd(bytes, ptr);
            if (end !== null) {
              pushCandidate(candidates, seenKeys, bytes.subarray(ptr, end));
            }
          }
        }
      }
    }

    if (
      jpegOffset !== undefined &&
      jpegLength !== undefined &&
      jpegOffset >= 8 &&
      jpegLength >= 4 &&
      jpegOffset + jpegLength <= bytes.byteLength
    ) {
      pushCandidate(candidates, seenKeys, bytes.subarray(jpegOffset, jpegOffset + jpegLength));
    }
    if (
      stripOffset !== undefined &&
      stripLength !== undefined &&
      stripOffset >= 8 &&
      stripLength >= 4 &&
      stripOffset + stripLength <= bytes.byteLength
    ) {
      pushCandidate(candidates, seenKeys, bytes.subarray(stripOffset, stripOffset + stripLength));
    }
  });

  return {
    directCandidates: candidates,
    containerOrientation,
    containerOrientationExplicit,
    hasExif,
  };
}

interface EvaluatedPreview {
  readonly jpeg: Buffer;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly previewOrientation: Orientation;
  readonly previewOrientationExplicit: boolean;
  readonly hasExif: boolean;
  readonly space: string | undefined;
}

async function evaluateCandidates(
  candidates: readonly Buffer[],
): Promise<EvaluatedPreview | undefined> {
  let best: EvaluatedPreview | undefined;
  const limit = Math.min(candidates.length, 32);

  for (let i = 0; i < limit; i += 1) {
    const candidate = candidates[i];
    if (candidate === undefined) {
      continue;
    }
    let metadata: Metadata;
    try {
      metadata = await sharp(candidate).metadata();
    } catch {
      continue;
    }
    if (
      metadata.format !== 'jpeg' ||
      metadata.width === undefined ||
      metadata.height === undefined ||
      !Number.isInteger(metadata.width) ||
      !Number.isInteger(metadata.height) ||
      metadata.width <= 0 ||
      metadata.height <= 0
    ) {
      continue;
    }

    const explicitPreviewOrientation = parseOptionalOrientation(metadata.orientation);
    const previewOrientation = explicitPreviewOrientation ?? 1;
    const area = metadata.width * metadata.height;
    const bestArea = best === undefined ? -1 : best.previewWidth * best.previewHeight;

    if (
      best === undefined ||
      area > bestArea ||
      (area === bestArea && candidate.byteLength > best.jpeg.byteLength)
    ) {
      best = {
        jpeg: candidate,
        previewWidth: metadata.width,
        previewHeight: metadata.height,
        previewOrientation,
        previewOrientationExplicit: explicitPreviewOrientation !== undefined,
        hasExif: metadata.exif !== undefined,
        space: metadata.space,
      };
    }
  }

  return best;
}

/**
 * 从 8 种受支持相机 RAW 容器中提取经 `sharp` 校验的最大分辨率内嵌 JPEG 预览图与容器方向。
 */
export async function extractRawPreview(
  bytes: Buffer,
  format: RawImageFormat,
  absPath: string,
): Promise<RawPreviewResult> {
  let containerOrientation: Orientation = 1;
  let containerOrientationExplicit = false;
  let containerHasExif = false;
  let directCandidates: readonly Buffer[];

  if (format === 'raf') {
    directCandidates = collectRafCandidates(bytes);
  } else if (format === 'cr3') {
    const cr3Info = inspectCr3Container(bytes);
    directCandidates = cr3Info.previewCandidates;
    containerOrientation = cr3Info.containerOrientation;
    containerOrientationExplicit = cr3Info.containerOrientationExplicit;
    containerHasExif = cr3Info.hasExif;
  } else {
    const tiffInfo = collectTiffDirectInfo(bytes, format);
    directCandidates = tiffInfo.directCandidates;
    containerOrientation = tiffInfo.containerOrientation;
    containerOrientationExplicit = tiffInfo.containerOrientationExplicit;
    containerHasExif = tiffInfo.hasExif;
  }

  let best = await evaluateCandidates(directCandidates);

  const shouldFallbackScan =
    format !== 'raf' &&
    format !== 'cr3' &&
    (best === undefined ||
      best.previewWidth * best.previewHeight < DIRECT_PREVIEW_SUFFICIENT_PIXELS);

  if (shouldFallbackScan) {
    const seenKeys = new Set<string>(
      directCandidates.map((buf) => `${buf.byteOffset}:${buf.byteLength}`),
    );
    const scanned = scanEmbeddedJpegs(bytes, MAX_SCANNED_JPEGS).filter(
      (buf) => !seenKeys.has(`${buf.byteOffset}:${buf.byteLength}`),
    );
    if (scanned.length > 0) {
      const scannedBest = await evaluateCandidates(scanned);
      if (scannedBest !== undefined) {
        const currentArea = best === undefined ? -1 : best.previewWidth * best.previewHeight;
        const scannedArea = scannedBest.previewWidth * scannedBest.previewHeight;
        if (
          best === undefined ||
          scannedArea > currentArea ||
          (scannedArea === currentArea && scannedBest.jpeg.byteLength > best.jpeg.byteLength)
        ) {
          best = scannedBest;
        }
      }
    }
  }

  if (best === undefined) {
    throw new MediaError(
      MEDIA_ERROR_CODES.decodeFailed,
      `RAW 文件（${format}）缺少合法的内嵌 JPEG 预览（${absPath}）`,
      { path: absPath },
    );
  }

  return {
    jpeg: best.jpeg,
    previewWidth: best.previewWidth,
    previewHeight: best.previewHeight,
    previewOrientation: best.previewOrientation,
    previewOrientationExplicit: best.previewOrientationExplicit,
    containerOrientation,
    containerOrientationExplicit,
    hasExif: containerHasExif || best.hasExif,
    space: best.space,
  };
}

/**
 * 若 CR3 `CMT2` 将 ExifIFD 标签直接置于其 IFD0（无 `0x8769` 指针），合成一个仅含
 * `0x8769 -> CMT2 IFD0` 的标准 TIFF 外壳，并同步平移 out-of-line 偏移，使 `exifr` 完整译出相机参数。
 */
function normalizeCr3Cmt2Buffer(cmt2: Buffer): Buffer {
  if (cmt2.byteLength < 10) {
    return cmt2;
  }
  const magic = cmt2.subarray(0, 4).toString('latin1');
  if (magic !== 'II*\0' && magic !== 'MM\0*') {
    return cmt2;
  }
  const le = magic === 'II*\0';
  const ifd0Offset = readU32(cmt2, 4, le);
  if (ifd0Offset === undefined || ifd0Offset < 8 || ifd0Offset + 2 > cmt2.byteLength) {
    return cmt2;
  }

  const declaredCount = readU16(cmt2, ifd0Offset, le);
  if (declaredCount === undefined) {
    return cmt2;
  }
  const entryCount = Math.min(
    declaredCount,
    Math.floor((cmt2.byteLength - ifd0Offset - 2) / 12),
    MAX_IFD_ENTRIES,
  );

  for (let i = 0; i < entryCount; i += 1) {
    const tag = readU16(cmt2, ifd0Offset + 2 + i * 12, le);
    if (tag === 0x8769) {
      // 已经带 ExifIFD 指针的合法 TIFF 直接透传
      return cmt2;
    }
  }

  const delta = 26;
  if (ifd0Offset > 0xffff_ffff - delta) {
    return cmt2;
  }
  const wrapped = Buffer.alloc(delta + cmt2.byteLength);
  wrapped.write(le ? 'II' : 'MM', 0, 'ascii');
  writeU16(wrapped, 2, 42, le);
  writeU32(wrapped, 4, 8, le);
  writeU16(wrapped, 8, 1, le);
  writeU16(wrapped, 10, 0x8769, le);
  writeU16(wrapped, 12, 4, le);
  writeU32(wrapped, 14, 1, le);
  writeU32(wrapped, 18, delta + ifd0Offset, le);
  writeU32(wrapped, 22, 0, le);

  cmt2.copy(wrapped, delta);

  for (let i = 0; i < entryCount; i += 1) {
    const eOff = delta + ifd0Offset + 2 + i * 12;
    const type = readU16(wrapped, eOff + 2, le);
    const count = readU32(wrapped, eOff + 4, le);
    if (type === undefined || count === undefined) {
      continue;
    }
    const typeSize = TIFF_TYPE_SIZES[type] ?? 0;
    if (typeSize * count > 4) {
      const oldOff = readU32(wrapped, eOff + 8, le);
      if (oldOff === undefined || oldOff > 0xffff_ffff - delta) {
        return cmt2;
      }
      writeU32(wrapped, eOff + 8, oldOff + delta, le);
    }
  }

  const nextIfdPos = delta + ifd0Offset + 2 + entryCount * 12;
  if (nextIfdPos + 4 <= wrapped.byteLength) {
    writeU32(wrapped, nextIfdPos, 0, le);
  }
  return wrapped;
}

/**
 * 提取供 `exifr` 解析的只读 EXIF 缓冲列表：
 * - `cr3`：提取 `CMT1` 与归一化后的 `CMT2`（严格屏蔽 `CMT4` GPS 盒）+ 内嵌预览 JPEG 兜底；
 * - `raf`：提取内嵌预览 JPEG；
 * - `orf` / `rw2`：归一化前 4 字节魔数为标准 TIFF（`'II*\0'` / `'MM\0*'`) 的局部安全副本 + 内嵌预览 JPEG；
 * - 标准 TIFF RAW（`dng`/`cr2`/`nef`/`arw`）：原始字节 + 内嵌预览 JPEG。
 */
export function extractRawExifBuffers(bytes: Buffer, format: RawImageFormat): readonly Buffer[] {
  if (format === 'raf') {
    return collectRafCandidates(bytes);
  }

  if (format === 'cr3') {
    const cr3Info = inspectCr3Container(bytes);
    const buffers: Buffer[] = [];
    if (cr3Info.cmt1 !== undefined) {
      buffers.push(cr3Info.cmt1);
    }
    if (cr3Info.cmt2 !== undefined) {
      buffers.push(normalizeCr3Cmt2Buffer(cr3Info.cmt2));
    }
    for (const preview of cr3Info.previewCandidates) {
      buffers.push(preview);
    }
    return buffers;
  }

  const buffers: Buffer[] = [];
  if (format === 'orf' || format === 'rw2') {
    if (bytes.byteLength >= 8) {
      const copyLen = Math.min(bytes.byteLength, MAX_RAW_EXIF_COPY_BYTES);
      const normalized = Buffer.from(bytes.subarray(0, copyLen));
      const magic4 = normalized.subarray(0, 4).toString('latin1');
      normalized.write(magic4 === 'MMOR' ? 'MM\0*' : 'II*\0', 0, 'latin1');
      buffers.push(normalized);
    }
  } else {
    buffers.push(bytes);
  }

  const tiffInfo = collectTiffDirectInfo(bytes, format);
  for (const cand of tiffInfo.directCandidates) {
    buffers.push(cand);
  }
  if (tiffInfo.directCandidates.length === 0) {
    for (const scanned of scanEmbeddedJpegs(bytes, 4)) {
      buffers.push(scanned);
    }
  }
  return buffers;
}
