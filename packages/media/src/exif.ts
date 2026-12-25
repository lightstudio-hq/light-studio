import { readFile } from 'node:fs/promises';

import exifr from 'exifr';
import sharp from 'sharp';

import { detectRawFormat, extractRawExifBuffers } from './raw.js';

/**
 * 相机 EXIF 摘要（与 `@psb/core-schema` 的 `ExifSummary` 结构保持一致；
 * 本包 L1 不依赖 `core-schema`，因此在此声明结构化同构类型）。
 *
 * 隐私边界（M08-R05 / ADR-0094 D-283）：绝不解析也不输出 GPS 经纬度，`location` 恒为 `null`。
 */
export interface ExifSummary {
  readonly capturedAt: string | null;
  readonly camera: string | null;
  readonly lens: string | null;
  readonly focalLength: string | null;
  readonly aperture: string | null;
  readonly shutter: string | null;
  readonly iso: number | null;
  readonly location: null;
  readonly readOk: boolean;
}

/** 从 EXIF 生成的可读参数条目（对应 `Asset.params` 中 `source: 'exif'` 项）。 */
export interface ExifParamItem {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly source: 'exif';
}

export interface ExtractedImageExif {
  readonly exif: ExifSummary;
  readonly params: readonly ExifParamItem[];
}

const EXIFR_PARSE_OPTIONS = {
  ifd0: {
    translateKeys: true,
    translateValues: true,
    reviveValues: false,
  },
  ifd1: false,
  exif: true,
  gps: false,
  interop: false,
  xmp: false,
  icc: false,
  iptc: false,
  jfif: false,
  ihdr: false,
  makerNote: false,
  userComment: false,
  translateKeys: true,
  translateValues: true,
  reviveValues: false,
  sanitize: true,
  mergeOutput: true,
} as const;

function emptyExifSummary(): ExifSummary {
  return {
    capturedAt: null,
    camera: null,
    lens: null,
    focalLength: null,
    aperture: null,
    shutter: null,
    iso: null,
    location: null,
    readOk: false,
  };
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.replaceAll('\0', '').trim();
  return normalized.length > 0 ? normalized : null;
}

function positiveFiniteNumber(value: unknown): number | null {
  if (Array.isArray(value)) {
    return value.length > 0 ? positiveFiniteNumber(value[0]) : null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function joinBrandAndModel(make: string | null, model: string | null): string | null {
  if (make === null && model === null) {
    return null;
  }
  if (make === null) {
    return model;
  }
  if (model === null) {
    return make;
  }
  const makeLower = make.toLowerCase();
  const modelLower = model.toLowerCase();
  const firstWord = makeLower.split(/\s+/u)[0] ?? makeLower;
  if (
    modelLower.startsWith(makeLower) ||
    (firstWord.length > 1 && modelLower.startsWith(firstWord))
  ) {
    return model;
  }
  return `${make} ${model}`;
}

function formatNumberTrimmed(value: number): string {
  return String(Number(value.toFixed(1)));
}

function formatFocalLength(tags: Record<string, unknown>): string | null {
  const value =
    positiveFiniteNumber(tags['FocalLength']) ??
    positiveFiniteNumber(tags['FocalLengthIn35mmFormat']);
  return value === null ? null : `${formatNumberTrimmed(value)}mm`;
}

function formatAperture(tags: Record<string, unknown>): string | null {
  let value = positiveFiniteNumber(tags['FNumber']);
  if (value === null) {
    const apex = tags['ApertureValue'];
    if (typeof apex === 'number' && Number.isFinite(apex)) {
      const converted = 2 ** (apex / 2);
      if (Number.isFinite(converted) && converted > 0) {
        value = converted;
      }
    }
  }
  return value === null ? null : `f/${formatNumberTrimmed(value)}`;
}

function formatShutter(tags: Record<string, unknown>): string | null {
  let seconds = positiveFiniteNumber(tags['ExposureTime']);
  if (seconds === null) {
    const sv = tags['ShutterSpeedValue'];
    if (typeof sv === 'number' && Number.isFinite(sv)) {
      const converted = 2 ** -sv;
      if (Number.isFinite(converted) && converted > 0) {
        seconds = converted;
      }
    }
  }
  if (seconds === null) {
    return null;
  }
  if (seconds >= 1) {
    return `${formatNumberTrimmed(seconds)}s`;
  }
  const denominator = Math.round(1 / seconds);
  if (!Number.isSafeInteger(denominator)) {
    return null;
  }
  if (denominator >= 2 && (seconds < 0.5 || Math.abs(1 / denominator - seconds) / seconds < 0.02)) {
    return `1/${denominator}s`;
  }
  return `${formatNumberTrimmed(seconds)}s`;
}

function formatIso(tags: Record<string, unknown>): number | null {
  const value =
    positiveFiniteNumber(tags['ISO']) ??
    positiveFiniteNumber(tags['ISOSpeedRatings']) ??
    positiveFiniteNumber(tags['PhotographicSensitivity']);
  if (value === null) {
    return null;
  }
  const rounded = Math.round(value);
  return Number.isSafeInteger(rounded) && rounded > 0 ? rounded : null;
}

function normalizeDateString(raw: string): string | null {
  const trimmed = raw.replaceAll('\0', '').trim();
  if (trimmed === '') {
    return null;
  }
  const exifMatch =
    /^(\d{4})[:-](\d{2})[:-](\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?)?$/u.exec(
      trimmed,
    );
  if (exifMatch === null) {
    return null;
  }
  const [
    ,
    yearStr,
    monthStr,
    dayStr,
    hourStr = '00',
    minuteStr = '00',
    secondStr = '00',
    subsec,
    zone,
  ] = exifMatch;
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  const second = Number(secondStr);
  if (
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }
  // 使用 UTC 往返校验公历日期合法性，拒绝 2026:02:31 等自动进位脏值。
  const calendarCheck = new Date(Date.UTC(2000, month - 1, day));
  calendarCheck.setUTCFullYear(year);
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }
  let tz = 'Z';
  if (zone !== undefined && zone !== 'Z') {
    const normalizedZone = zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
    const tzHours = Number(normalizedZone.slice(1, 3));
    const tzMinutes = Number(normalizedZone.slice(4, 6));
    if (tzHours < 0 || tzHours > 23 || tzMinutes < 0 || tzMinutes > 59) {
      return null;
    }
    tz = normalizedZone;
  }
  const ms = subsec === undefined ? '' : `.${subsec.slice(0, 3).padEnd(3, '0')}`;
  const candidate = new Date(
    `${yearStr}-${monthStr}-${dayStr}T${hourStr}:${minuteStr}:${secondStr}${ms}${tz}`,
  );
  if (Number.isNaN(candidate.getTime())) {
    return null;
  }
  const utcYear = candidate.getUTCFullYear();
  if (utcYear < 1 || utcYear > 9999) {
    return null;
  }
  return candidate.toISOString();
}

function formatCapturedAt(tags: Record<string, unknown>): string | null {
  for (const key of ['DateTimeOriginal', 'CreateDate', 'ModifyDate'] as const) {
    const raw = tags[key];
    if (raw instanceof Date) {
      const utcYear = raw.getUTCFullYear();
      if (!Number.isNaN(raw.getTime()) && utcYear >= 1 && utcYear <= 9999) {
        return raw.toISOString();
      }
      continue;
    }
    if (typeof raw === 'string') {
      const normalized = normalizeDateString(raw);
      if (normalized !== null) {
        return normalized;
      }
    }
  }
  return null;
}

/**
 * 根据 EXIF 摘要生成可读的参数条目数组（全部标记 `source: 'exif'`）。
 * 绝不输出 `location` 或任何 GPS 坐标。
 */
export function buildExifParamItems(exif: ExifSummary): ExifParamItem[] {
  const items: ExifParamItem[] = [];
  if (exif.camera !== null) {
    items.push({ key: 'camera', label: '相机', value: exif.camera, source: 'exif' });
  }
  if (exif.lens !== null) {
    items.push({ key: 'lens', label: '镜头', value: exif.lens, source: 'exif' });
  }
  if (exif.focalLength !== null) {
    items.push({ key: 'focalLength', label: '焦距', value: exif.focalLength, source: 'exif' });
  }
  if (exif.aperture !== null) {
    items.push({ key: 'aperture', label: '光圈', value: exif.aperture, source: 'exif' });
  }
  if (exif.shutter !== null) {
    items.push({ key: 'shutter', label: '快门', value: exif.shutter, source: 'exif' });
  }
  if (exif.iso !== null) {
    items.push({ key: 'iso', label: 'ISO', value: String(exif.iso), source: 'exif' });
  }
  if (exif.capturedAt !== null) {
    items.push({
      key: 'capturedAt',
      label: '拍摄时间',
      value: exif.capturedAt.slice(0, 19).replace('T', ' '),
      source: 'exif',
    });
  }
  return items;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isGpsFieldName(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    lower.startsWith('gps') || lower === 'latitude' || lower === 'longitude' || lower === 'altitude'
  );
}

function mergeCameraTags(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || isGpsFieldName(key) || target[key] !== undefined) {
      continue;
    }
    target[key] = value;
  }
}

function hasCompleteCameraTags(tags: Record<string, unknown>): boolean {
  const hasCamera = tags['Make'] !== undefined || tags['Model'] !== undefined;
  const hasLens = tags['LensModel'] !== undefined;
  const hasFocal =
    tags['FocalLength'] !== undefined || tags['FocalLengthIn35mmFormat'] !== undefined;
  const hasAperture = tags['FNumber'] !== undefined || tags['ApertureValue'] !== undefined;
  const hasShutter = tags['ExposureTime'] !== undefined || tags['ShutterSpeedValue'] !== undefined;
  const hasIso =
    tags['ISO'] !== undefined ||
    tags['ISOSpeedRatings'] !== undefined ||
    tags['PhotographicSensitivity'] !== undefined;
  return hasCamera && hasLens && hasFocal && hasAperture && hasShutter && hasIso;
}

export interface ExtractImageExifOptions {
  /** 可选预读字节缓冲（例如导入后对已落盘副本只读盘一次），避免重复读大文件。 */
  readonly sourceBuffer?: Buffer;
}

async function parseRawExifTags(
  absPath: string,
  sourceBuffer?: Buffer,
): Promise<Record<string, unknown> | null> {
  const merged: Record<string, unknown> = {};

  try {
    const direct: unknown = await exifr.parse(sourceBuffer ?? absPath, EXIFR_PARSE_OPTIONS);
    if (isPlainRecord(direct)) {
      mergeCameraTags(merged, direct);
    }
  } catch {
    // 某些容器（CR3 / RAF / ORF / RW2 / WebP）不被 exifr 文件嗅探直接识别，继续走下方回退。
  }

  if (hasCompleteCameraTags(merged)) {
    return merged;
  }

  let bytes: Buffer;
  try {
    bytes = sourceBuffer ?? (await readFile(absPath));
  } catch {
    return Object.keys(merged).length > 0 ? merged : null;
  }

  let rawFormat: ReturnType<typeof detectRawFormat>;
  let rawBuffers: readonly Buffer[] = [];
  try {
    rawFormat = detectRawFormat(bytes, absPath);
    if (rawFormat !== null) {
      rawBuffers = extractRawExifBuffers(bytes, rawFormat);
    }
  } catch {
    return Object.keys(merged).length > 0 ? merged : null;
  }
  if (rawFormat !== null) {
    for (const buf of rawBuffers) {
      try {
        const parsed: unknown = await exifr.parse(buf, EXIFR_PARSE_OPTIONS);
        if (isPlainRecord(parsed)) {
          mergeCameraTags(merged, parsed);
        }
      } catch {
        // 单个片段解析失败不影响后续备用预览 JPEG。
      }
    }
    return Object.keys(merged).length > 0 ? merged : null;
  }

  if (Object.keys(merged).length > 0) {
    return merged;
  }

  // WebP 等容器不直接受 exifr 文件解析器识别；回退读取 sharp 暴露的原始 EXIF 块再交 exifr 解析。
  try {
    const metadata = await sharp(bytes).metadata();
    const raw = metadata.exif;
    if (raw === undefined || raw.byteLength === 0) {
      return null;
    }
    const tiffSlice =
      raw.byteLength >= 6 && raw.subarray(0, 6).toString('ascii') === 'Exif\0\0'
        ? raw.subarray(6)
        : raw;
    const parsed: unknown = await exifr.parse(tiffSlice, EXIFR_PARSE_OPTIONS);
    if (isPlainRecord(parsed)) {
      mergeCameraTags(merged, parsed);
      return Object.keys(merged).length > 0 ? merged : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 提取单张图片的基础相机 EXIF 摘要与可读参数条目。
 *
 * - 关闭 GPS 段解析，且 `location` 强制保持 `null`；
 * - 文件不存在、无 EXIF 或坏 EXIF 头部时安全返回 `readOk: false` 与空 `params: []`，绝不抛错。
 */
export async function extractImageExif(
  absPath: string,
  options?: ExtractImageExifOptions,
): Promise<ExtractedImageExif> {
  const tags = await parseRawExifTags(absPath, options?.sourceBuffer);
  if (tags === null) {
    return { exif: emptyExifSummary(), params: [] };
  }

  const camera = joinBrandAndModel(cleanText(tags['Make']), cleanText(tags['Model']));
  const lens = joinBrandAndModel(cleanText(tags['LensMake']), cleanText(tags['LensModel']));
  const focalLength = formatFocalLength(tags);
  const aperture = formatAperture(tags);
  const shutter = formatShutter(tags);
  const iso = formatIso(tags);
  const capturedAt = formatCapturedAt(tags);

  const readOk =
    capturedAt !== null ||
    camera !== null ||
    lens !== null ||
    focalLength !== null ||
    aperture !== null ||
    shutter !== null ||
    iso !== null;

  const exif: ExifSummary = {
    capturedAt,
    camera,
    lens,
    focalLength,
    aperture,
    shutter,
    iso,
    location: null,
    readOk,
  };
  return {
    exif,
    params: readOk ? buildExifParamItems(exif) : [],
  };
}
