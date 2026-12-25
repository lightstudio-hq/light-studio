import { readFile, stat } from 'node:fs/promises';

import sharp, { type Metadata } from 'sharp';

import { MEDIA_ERROR_CODES, MediaError, asMediaError } from './errors.js';
import { inspectIsobmffBrand, readHeicMeta } from './heic.js';
import { detectRawFormat, extractRawPreview } from './raw.js';

/**
 * 受支持的相机 RAW 格式标识符（ADR-0098 / D-295）。
 */
export const RAW_IMAGE_FORMATS = ['dng', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'orf', 'rw2'] as const;

export type RawImageFormat = (typeof RAW_IMAGE_FORMATS)[number];

/**
 * 输入图片格式。与 `docs/specs/data-model.md` §4 及 §13（ADR-0098）的 `Asset.mime` 一一对应：
 * 支持 jpeg / png / webp / tiff / heic 与 8 种相机 RAW，其余（gif、svg、avif…）显式不支持。
 */
export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'tiff' | 'heic' | RawImageFormat;

/** EXIF 方向值 1–8（5–8 表示存储宽高与显示宽高互换）。 */
export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface ImageMeta {
  /** 原图绝对路径（media 只接收路径，不解释项目目录）。 */
  readonly absPath: string;
  readonly format: ImageFormat;
  /** 显示方向的宽（已按 EXIF 方向换算）。 */
  readonly width: number;
  /** 显示方向的高（已按 EXIF 方向换算）。 */
  readonly height: number;
  /** 存储方向（解码器实际字节布局）的宽，仅用于排查方向问题。 */
  readonly storageWidth: number;
  readonly storageHeight: number;
  readonly orientation: Orientation;
  readonly hasAlpha: boolean;
  /** 色彩空间字符串（libvips 原样返回，如 srgb / rgb16 / cmyk）。 */
  readonly space: string | undefined;
  /** 是否带 EXIF 块（详细相机参数摘要由 `extractImageExif` 提取）。 */
  readonly hasExif: boolean;
  /** 文件字节数。 */
  readonly bytes: number;
}

const ORIENTATIONS: readonly Orientation[] = [1, 2, 3, 4, 5, 6, 7, 8];

function isOrientation(value: number): value is Orientation {
  return ORIENTATIONS.includes(value as Orientation);
}

function toImageFormat(format: string | undefined, compression: string | undefined): ImageFormat {
  if (format === 'jpeg' || format === 'png' || format === 'webp' || format === 'tiff') {
    return format;
  }
  // HEIC 在 libvips 里是 heif 容器 + hevc 压缩；AVIF 是 heif + av1，不属于 Asset.mime。
  if (format === 'heif' && compression === 'hevc') {
    return 'heic';
  }
  throw new MediaError(
    MEDIA_ERROR_CODES.unsupportedFormat,
    `不支持的图片格式：${format ?? 'unknown'}${compression === undefined ? '' : `/${compression}`}`,
  );
}

/**
 * sharp 0.35 的错误不挂 code/errno，只能按 message 前缀区分
 * （实测：Input file is missing / unsupported image format / corrupt header）。
 */
function mapSharpReadError(error: unknown, absPath: string): MediaError {
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith('Input file is missing')) {
    return new MediaError(MEDIA_ERROR_CODES.missingFile, `输入文件不存在：${absPath}`, {
      cause: error,
      path: absPath,
    });
  }
  if (message.includes('unsupported image format') || message.includes('Input Buffer is empty')) {
    return new MediaError(MEDIA_ERROR_CODES.unsupportedFormat, `不支持的图片格式（${absPath}）`, {
      cause: error,
      path: absPath,
    });
  }
  return new MediaError(MEDIA_ERROR_CODES.decodeFailed, `无法解码图片（${absPath}）：${message}`, {
    cause: error,
    path: absPath,
  });
}

export interface ReadImageMetaOptions {
  /** 可选预读字节缓冲（例如导入后对已落盘副本只读盘一次），避免重复读大文件。 */
  readonly sourceBuffer?: Buffer;
}

/**
 * 只读文件元数据：格式、显示方向尺寸、方向值、alpha、色彩空间、是否带 EXIF、字节数。
 *
 * 不做 EXIF 标签解析（那由 `./exif.js` 的 `extractImageExif` 负责）；不做色彩空间转换；不写任何文件。
 * 文件不存在 → `MEDIA_MISSING_FILE`；能读但不是受支持图片 → `MEDIA_UNSUPPORTED_FORMAT`；
 * 读到了但解码失败 → `MEDIA_DECODE_FAILED`。
 */
export async function readImageMeta(
  absPath: string,
  options?: ReadImageMetaOptions,
): Promise<ImageMeta> {
  let bytes: number;
  let fileBytes: Buffer;
  if (options?.sourceBuffer !== undefined) {
    fileBytes = options.sourceBuffer;
    bytes = fileBytes.byteLength;
  } else {
    try {
      const info = await stat(absPath);
      if (!info.isFile()) {
        throw new MediaError(MEDIA_ERROR_CODES.invalidInput, `不是文件：${absPath}`, {
          path: absPath,
        });
      }
      bytes = info.size;
    } catch (error) {
      throw asMediaError(
        error,
        MEDIA_ERROR_CODES.ioFailed,
        `读取文件信息失败（${absPath}）`,
        absPath,
      );
    }

    try {
      fileBytes = await readFile(absPath);
    } catch (error) {
      throw asMediaError(error, MEDIA_ERROR_CODES.ioFailed, `读取文件失败（${absPath}）`, absPath);
    }
  }

  const isobmffBrand = inspectIsobmffBrand(fileBytes);
  if (isobmffBrand === 'avif') {
    throw new MediaError(
      MEDIA_ERROR_CODES.unsupportedFormat,
      `不支持的图片格式：avif（${absPath}）`,
      {
        path: absPath,
      },
    );
  }
  if (isobmffBrand === 'heic') {
    const heic = readHeicMeta(fileBytes, absPath);
    return {
      absPath,
      format: 'heic',
      width: heic.width,
      height: heic.height,
      storageWidth: heic.width,
      storageHeight: heic.height,
      orientation: 1,
      hasAlpha: heic.hasAlpha,
      space: 'srgb',
      hasExif: heic.hasExif,
      bytes,
    };
  }

  const rawFormat = detectRawFormat(fileBytes, absPath);
  if (rawFormat !== null) {
    const preview = await extractRawPreview(fileBytes, rawFormat, absPath);
    const orientation: Orientation = preview.previewOrientationExplicit
      ? preview.previewOrientation
      : preview.containerOrientation;
    const width = orientation >= 5 ? preview.previewHeight : preview.previewWidth;
    const height = orientation >= 5 ? preview.previewWidth : preview.previewHeight;
    return {
      absPath,
      format: rawFormat,
      width,
      height,
      storageWidth: preview.previewWidth,
      storageHeight: preview.previewHeight,
      orientation,
      hasAlpha: false,
      space: preview.space ?? 'srgb',
      hasExif: preview.hasExif,
      bytes,
    };
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(fileBytes).metadata();
  } catch (error) {
    throw mapSharpReadError(error, absPath);
  }

  const storageWidth = metadata.width;
  const storageHeight = metadata.height;
  if (storageWidth === undefined || storageHeight === undefined) {
    throw new MediaError(MEDIA_ERROR_CODES.decodeFailed, `图片缺少宽高信息（${absPath}）`, {
      path: absPath,
    });
  }

  const rawOrientation = metadata.orientation ?? 1;
  const orientation = isOrientation(rawOrientation) ? rawOrientation : 1;
  // sharp 0.35 的 autoOrient 已按 EXIF 折算成显示方向尺寸；缺失时退回手动换算。
  const displayWidth =
    metadata.autoOrient?.width ?? (orientation >= 5 ? storageHeight : storageWidth);
  const displayHeight =
    metadata.autoOrient?.height ?? (orientation >= 5 ? storageWidth : storageHeight);

  return {
    absPath,
    format: toImageFormat(metadata.format, metadata.compression),
    width: displayWidth,
    height: displayHeight,
    storageWidth,
    storageHeight,
    orientation,
    hasAlpha: metadata.hasAlpha === true,
    space: metadata.space,
    hasExif: metadata.exif !== undefined,
    bytes,
  };
}
