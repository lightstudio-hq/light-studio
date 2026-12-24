import libheifFactory, {
  type HeifContext,
  type HeifDecodedImage,
  type HeifError,
  type HeifImageHandle,
  type LibheifModule,
} from 'libheif-js/libheif-wasm/libheif-bundle.mjs';

import { MEDIA_ERROR_CODES, MediaError } from './errors.js';

export type IsobmffBrand = 'heic' | 'avif' | 'cr3';

export interface HeicMeta {
  readonly width: number;
  readonly height: number;
  readonly hasAlpha: boolean;
  readonly hasExif: boolean;
}

export interface DecodedHeicRgba {
  readonly width: number;
  readonly height: number;
  readonly rgba: Buffer;
}

const HEIC_CODEC_BRANDS: ReadonlySet<string> = new Set(['heic', 'heix', 'hevc', 'hevx']);
const HEIF_CONTAINER_BRANDS: ReadonlySet<string> = new Set(['mif1', 'msf1']);
const AVIF_BRANDS: ReadonlySet<string> = new Set(['avif', 'avis']);
const EXIF_HEADER = Buffer.from('Exif\0\0', 'ascii');
const EXIF_TYPE_FILTER_BYTES = [0x45, 0x78, 0x69, 0x66, 0x00] as const;
const MAX_FTYP_SCAN_BYTES = 4096;

let cachedLibheif: LibheifModule | undefined;
/** 串行化 libheif WASM 解码，避免并发调用共用线性内存导致像素踩踏或释放竞态。 */
let heicDecodeQueue: Promise<void> = Promise.resolve();

function runHeicSerialized<T>(task: () => Promise<T>): Promise<T> {
  const next = heicDecodeQueue.then(task, task);
  heicDecodeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/**
 * 懒加载并缓存内嵌 WASM 的 `libheif` 实例，避免重复实例化开销。
 */
export function getLibheif(): LibheifModule {
  if (cachedLibheif === undefined) {
    cachedLibheif = libheifFactory();
  }
  return cachedLibheif;
}

/**
 * 从 ISOBMFF `ftyp` 盒识别容器品牌，严格区分 `heic`、`avif` 与佳能 `cr3`。
 *
 * - 含 `'crx '` → `'cr3'`；
 * - 含 `'avif'`/`'avis'` 且不含 `'heic'`/`'heix'`/`'hevc'`/`'hevx'` → `'avif'`；
 * - 含 `'heic'`/`'heix'`/`'hevc'`/`'hevx'`/`'mif1'`/`'msf1'`（且排除 `'avif'`/`'avis'`）→ `'heic'`；
 * - 其余（非 `ftyp`、越界或未知品牌）→ `null`。
 */
export function inspectIsobmffBrand(header: Buffer): IsobmffBrand | null {
  if (header.byteLength < 12) {
    return null;
  }
  if (header.subarray(4, 8).toString('ascii') !== 'ftyp') {
    return null;
  }

  const rawSize = header.readUInt32BE(0);
  let majorStart = 8;
  let compatStart = 16;
  let boxEnd: number;

  if (rawSize === 1) {
    if (header.byteLength < 20) {
      return null;
    }
    const largeSize = header.readBigUInt64BE(8);
    if (largeSize < 20n) {
      return null;
    }
    majorStart = 16;
    compatStart = 24;
    const capped = largeSize < BigInt(header.byteLength) ? Number(largeSize) : header.byteLength;
    boxEnd = Math.min(capped, MAX_FTYP_SCAN_BYTES);
  } else {
    if (rawSize < 12) {
      return null;
    }
    boxEnd = Math.min(header.byteLength, rawSize, MAX_FTYP_SCAN_BYTES);
  }

  if (majorStart + 4 > boxEnd) {
    return null;
  }

  const brands = new Set<string>();
  brands.add(header.subarray(majorStart, majorStart + 4).toString('ascii'));
  for (let offset = compatStart; offset + 4 <= boxEnd; offset += 4) {
    brands.add(header.subarray(offset, offset + 4).toString('ascii'));
  }

  if (brands.has('crx ')) {
    return 'cr3';
  }

  let hasHeicCodecBrand = false;
  let hasHeifContainerBrand = false;
  let hasAvifBrand = false;
  for (const brand of brands) {
    if (HEIC_CODEC_BRANDS.has(brand)) {
      hasHeicCodecBrand = true;
    }
    if (HEIF_CONTAINER_BRANDS.has(brand)) {
      hasHeifContainerBrand = true;
    }
    if (AVIF_BRANDS.has(brand)) {
      hasAvifBrand = true;
    }
  }

  if (hasAvifBrand && !hasHeicCodecBrand) {
    return 'avif';
  }
  if (hasHeicCodecBrand || (hasHeifContainerBrand && !hasAvifBrand)) {
    return 'heic';
  }
  return null;
}

function isHeifError(value: unknown): value is HeifError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    typeof (value as { code?: { value?: unknown } }).code?.value === 'number'
  );
}

function describeHeifError(err: HeifError): string {
  const msg = err.message;
  if (typeof msg === 'string') {
    return msg;
  }
  if (msg instanceof ArrayBuffer) {
    return new TextDecoder().decode(new Uint8Array(msg));
  }
  return new TextDecoder().decode(new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength));
}

function detectHeicExif(libheif: LibheifModule, handle: HeifImageHandle, bytes: Buffer): boolean {
  const getMetaCount =
    libheif._heif_image_handle_get_number_of_metadata_blocks ??
    libheif.heif_image_handle_get_number_of_metadata_blocks;
  const handlePtr = handle.$$?.ptr;

  if (
    typeof getMetaCount === 'function' &&
    typeof handlePtr === 'number' &&
    Number.isInteger(handlePtr) &&
    handlePtr > 0 &&
    typeof libheif._malloc === 'function' &&
    typeof libheif._free === 'function' &&
    libheif.HEAPU8 instanceof Uint8Array
  ) {
    const filterPtr = libheif._malloc(EXIF_TYPE_FILTER_BYTES.length);
    if (filterPtr !== 0) {
      try {
        libheif.HEAPU8.set(EXIF_TYPE_FILTER_BYTES, filterPtr);
        const count = getMetaCount(handlePtr, filterPtr);
        if (count > 0) {
          return true;
        }
      } finally {
        libheif._free(filterPtr);
      }
    }
  }

  return bytes.includes(EXIF_HEADER);
}

interface OpenedHeicHandle {
  readonly libheif: LibheifModule;
  readonly ctx: HeifContext;
  readonly handle: HeifImageHandle;
}

function openPrimaryHandle(bytes: Buffer, absPath: string): OpenedHeicHandle {
  if (bytes.byteLength === 0) {
    throw new MediaError(MEDIA_ERROR_CODES.decodeFailed, `HEIC 文件为空（${absPath}）`, {
      path: absPath,
    });
  }

  const libheif = getLibheif();
  const ctx = libheif.heif_context_alloc();
  try {
    const readError = libheif.heif_context_read_from_memory(ctx, bytes);
    if (readError.code.value !== libheif.heif_error_code.heif_error_Ok.value) {
      throw new MediaError(
        MEDIA_ERROR_CODES.decodeFailed,
        `无法解析 HEIC 容器（${absPath}）：${describeHeifError(readError)}`,
        { path: absPath },
      );
    }

    const handleOrError = libheif.heif_js_context_get_primary_image_handle(ctx);
    if (isHeifError(handleOrError)) {
      throw new MediaError(
        MEDIA_ERROR_CODES.decodeFailed,
        `HEIC 缺少主图像（${absPath}）：${describeHeifError(handleOrError)}`,
        { path: absPath },
      );
    }

    return { libheif, ctx, handle: handleOrError };
  } catch (error) {
    libheif.heif_context_free(ctx);
    throw error;
  }
}

/**
 * 使用 `libheif-js` 低层 API 读取 HEIC 显示宽高（已应用 `irot`/`imir`）、alpha 与 EXIF 存在性。
 * 绕过带调试 `console.log` 的 `HeifDecoder` 包装层。
 */
export function readHeicMeta(bytes: Buffer, absPath: string): HeicMeta {
  const { libheif, ctx, handle } = openPrimaryHandle(bytes, absPath);
  try {
    const width = libheif.heif_image_handle_get_width(handle);
    const height = libheif.heif_image_handle_get_height(handle);
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
      throw new MediaError(
        MEDIA_ERROR_CODES.decodeFailed,
        `HEIC 主图像尺寸非法（${width}x${height}，${absPath}）`,
        { path: absPath },
      );
    }
    const hasAlpha = libheif.heif_image_handle_has_alpha_channel(handle) !== 0;
    const hasExif = detectHeicExif(libheif, handle, bytes);
    return { width, height, hasAlpha, hasExif };
  } finally {
    libheif.heif_image_handle_release(handle);
    libheif.heif_context_free(ctx);
  }
}

function isDecodedImage(value: unknown): value is HeifDecodedImage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'image' in value &&
    'channels' in value &&
    Array.isArray((value as { channels?: unknown }).channels)
  );
}

/**
 * 将 HEIC 主图像解码为紧致连续的 RGBA 像素缓冲（大小严格为 `width * height * 4`）。
 * 像素已在 `libheif` 内部按 `irot`/`imir` 旋正。
 */
export async function decodeHeicToRgba(bytes: Buffer, absPath: string): Promise<DecodedHeicRgba> {
  return runHeicSerialized(() => decodeHeicToRgbaSerial(bytes, absPath));
}

async function decodeHeicToRgbaSerial(bytes: Buffer, absPath: string): Promise<DecodedHeicRgba> {
  const { libheif, ctx, handle } = openPrimaryHandle(bytes, absPath);
  try {
    const decodedOrError = await libheif.heif_js_decode_image2(
      handle,
      libheif.heif_colorspace.heif_colorspace_RGB,
      libheif.heif_chroma.heif_chroma_interleaved_RGBA,
    );

    if (isHeifError(decodedOrError)) {
      throw new MediaError(
        MEDIA_ERROR_CODES.decodeFailed,
        `HEIC 像素解码失败（${absPath}）：${describeHeifError(decodedOrError)}`,
        { path: absPath },
      );
    }

    if (!isDecodedImage(decodedOrError)) {
      throw new MediaError(MEDIA_ERROR_CODES.decodeFailed, `HEIC 解码返回结构无效（${absPath}）`, {
        path: absPath,
      });
    }

    try {
      const interleavedId = libheif.heif_channel.heif_channel_interleaved.value;
      const channel = decodedOrError.channels.find((item) => item.id.value === interleavedId);
      if (channel === undefined) {
        throw new MediaError(
          MEDIA_ERROR_CODES.decodeFailed,
          `HEIC 解码缺少 RGBA 交织平面（${absPath}）`,
          { path: absPath },
        );
      }

      const { width, height, stride, data } = channel;
      if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
        throw new MediaError(
          MEDIA_ERROR_CODES.decodeFailed,
          `HEIC 解码平面尺寸非法（${width}x${height}，${absPath}）`,
          { path: absPath },
        );
      }

      const rowBytes = width * 4;
      if (!Number.isInteger(stride) || stride < rowBytes) {
        throw new MediaError(
          MEDIA_ERROR_CODES.decodeFailed,
          `HEIC 解码步幅非法（stride=${stride}, rowBytes=${rowBytes}，${absPath}）`,
          { path: absPath },
        );
      }

      const requiredSourceBytes = (height - 1) * stride + rowBytes;
      if (data.byteLength < requiredSourceBytes) {
        throw new MediaError(
          MEDIA_ERROR_CODES.decodeFailed,
          `HEIC 解码像素数据被截断（${absPath}）`,
          { path: absPath },
        );
      }

      // Embind 解码平面直接指向 WASM 线性内存视图，必须在 heif_image_release 前独立拷贝。
      const rgba = Buffer.allocUnsafe(width * height * 4);
      if (stride === rowBytes) {
        rgba.set(data.subarray(0, width * height * 4));
      } else {
        for (let row = 0; row < height; row += 1) {
          const srcStart = row * stride;
          rgba.set(data.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
        }
      }

      return { width, height, rgba };
    } finally {
      libheif.heif_image_release(decodedOrError.image);
    }
  } finally {
    libheif.heif_image_handle_release(handle);
    libheif.heif_context_free(ctx);
  }
}
