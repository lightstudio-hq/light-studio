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
  readonly iccProfile?: Buffer;
}

const HEIC_CODEC_BRANDS: ReadonlySet<string> = new Set(['heic', 'heix', 'hevc', 'hevx']);
const HEIF_CONTAINER_BRANDS: ReadonlySet<string> = new Set(['mif1', 'msf1']);
const AVIF_BRANDS: ReadonlySet<string> = new Set(['avif', 'avis']);
const ALLOWED_HEIC_ITEM_TYPES: ReadonlySet<string> = new Set(['hvc1', 'grid', 'iden', 'iovl']);
const EXIF_HEADER = Buffer.from('Exif\0\0', 'ascii');
const EXIF_TYPE_FILTER_BYTES = [0x45, 0x78, 0x69, 0x66, 0x00] as const;
const MAX_FTYP_SCAN_BYTES = 4096;
const MAX_HEIC_DIMENSION = 32_768;
const MAX_HEIC_PIXELS = 134_217_728;
const MAX_HEIC_ICC_BYTES = 16 * 1024 * 1024;
const MIN_HEIC_ICC_BYTES = 128;

let cachedLibheif: LibheifModule | undefined;
/** 串行化 libheif WASM 解码，避免并发调用共用线性内存导致像素踩踏或释放竞态。 */
let heicDecodeQueue: Promise<void> = Promise.resolve();

function resetLibheif(): void {
  cachedLibheif = undefined;
}

function isWasmTrapError(error: unknown): boolean {
  if (error instanceof WebAssembly.RuntimeError) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /runtimeerror|memory access out of bounds|unreachable|wasm|abort/iu.test(message);
}

function safeRelease(fn: () => void): void {
  try {
    fn();
  } catch {
    resetLibheif();
  }
}

function fourccFromU32(value: number): string {
  return String.fromCharCode(
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  );
}

function assertHeicDimensions(width: number, height: number, absPath: string): void {
  if (
    !Number.isInteger(width) ||
    width <= 0 ||
    !Number.isInteger(height) ||
    height <= 0 ||
    width > MAX_HEIC_DIMENSION ||
    height > MAX_HEIC_DIMENSION ||
    width * height > MAX_HEIC_PIXELS
  ) {
    throw new MediaError(
      MEDIA_ERROR_CODES.decodeFailed,
      `HEIC 主图像尺寸超限或非法（${width}x${height}，${absPath}）`,
      { path: absPath },
    );
  }
}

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

  const majorBrand = header.subarray(majorStart, majorStart + 4).toString('ascii');
  const brands = new Set<string>([majorBrand]);
  for (let offset = compatStart; offset + 4 <= boxEnd; offset += 4) {
    brands.add(header.subarray(offset, offset + 4).toString('ascii'));
  }

  if (brands.has('crx ')) {
    return 'cr3';
  }
  if (AVIF_BRANDS.has(majorBrand)) {
    return 'avif';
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

  if (hasAvifBrand && !HEIC_CODEC_BRANDS.has(majorBrand)) {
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

function verifyPrimaryItemCodec(libheif: LibheifModule, ctx: HeifContext, absPath: string): void {
  const ctxPtr = ctx.$$?.ptr;
  const getPrimaryId = libheif._heif_context_get_primary_image_ID;
  const getItemType = libheif._heif_item_get_item_type;
  if (
    typeof ctxPtr !== 'number' ||
    !Number.isInteger(ctxPtr) ||
    ctxPtr <= 0 ||
    typeof getPrimaryId !== 'function' ||
    typeof getItemType !== 'function' ||
    typeof libheif._malloc !== 'function' ||
    typeof libheif._free !== 'function' ||
    !(libheif.HEAP32 instanceof Int32Array)
  ) {
    return;
  }

  const sretPtr = libheif._malloc(16);
  const outIdPtr = libheif._malloc(4);
  if (sretPtr === 0 || outIdPtr === 0) {
    if (sretPtr !== 0) libheif._free(sretPtr);
    if (outIdPtr !== 0) libheif._free(outIdPtr);
    return;
  }

  let itemType: string | undefined;
  try {
    getPrimaryId(sretPtr, ctxPtr, outIdPtr);
    const errCode = libheif.HEAP32[sretPtr >> 2];
    if (errCode !== 0) {
      return;
    }
    const itemId = libheif.HEAP32[outIdPtr >> 2];
    if (itemId === undefined) {
      return;
    }
    const rawType = getItemType(ctxPtr, itemId);
    if (rawType !== 0) {
      itemType = fourccFromU32(rawType);
    }
  } finally {
    libheif._free(outIdPtr);
    libheif._free(sretPtr);
  }

  if (itemType !== undefined && !ALLOWED_HEIC_ITEM_TYPES.has(itemType)) {
    throw new MediaError(
      MEDIA_ERROR_CODES.unsupportedFormat,
      `不支持的 HEIF 主图像编码类型：${itemType}（${absPath}）`,
      { path: absPath },
    );
  }
}

function extractHeicIccProfile(
  libheif: LibheifModule,
  handle: HeifImageHandle,
): Buffer | undefined {
  const handlePtr = handle.$$?.ptr;
  const getType = libheif._heif_image_handle_get_color_profile_type;
  const getSize = libheif._heif_image_handle_get_raw_color_profile_size;
  const getRaw = libheif._heif_image_handle_get_raw_color_profile;
  if (
    typeof handlePtr !== 'number' ||
    !Number.isInteger(handlePtr) ||
    handlePtr <= 0 ||
    typeof getSize !== 'function' ||
    typeof getRaw !== 'function' ||
    typeof libheif._malloc !== 'function' ||
    typeof libheif._free !== 'function' ||
    !(libheif.HEAPU8 instanceof Uint8Array) ||
    !(libheif.HEAP32 instanceof Int32Array)
  ) {
    return undefined;
  }

  if (typeof getType === 'function') {
    const profileType = fourccFromU32(getType(handlePtr));
    if (profileType !== 'rICC' && profileType !== 'prof') {
      return undefined;
    }
  }

  const profSize = getSize(handlePtr);
  if (
    !Number.isInteger(profSize) ||
    profSize < MIN_HEIC_ICC_BYTES ||
    profSize > MAX_HEIC_ICC_BYTES
  ) {
    return undefined;
  }

  const sretPtr = libheif._malloc(16);
  const outPtr = libheif._malloc(profSize);
  if (sretPtr === 0 || outPtr === 0) {
    if (sretPtr !== 0) libheif._free(sretPtr);
    if (outPtr !== 0) libheif._free(outPtr);
    return undefined;
  }

  try {
    getRaw(sretPtr, handlePtr, outPtr);
    const errCode = libheif.HEAP32[sretPtr >> 2];
    if (errCode !== 0) {
      return undefined;
    }
    const copy = Buffer.allocUnsafe(profSize);
    copy.set(libheif.HEAPU8.subarray(outPtr, outPtr + profSize));
    return copy;
  } catch (error) {
    if (isWasmTrapError(error)) {
      resetLibheif();
    }
    return undefined;
  } finally {
    libheif._free(outPtr);
    libheif._free(sretPtr);
  }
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

    verifyPrimaryItemCodec(libheif, ctx, absPath);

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
    if (isWasmTrapError(error)) {
      resetLibheif();
    }
    safeRelease(() => libheif.heif_context_free(ctx));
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
    assertHeicDimensions(width, height, absPath);
    const hasAlpha = libheif.heif_image_handle_has_alpha_channel(handle) !== 0;
    const hasExif = detectHeicExif(libheif, handle, bytes);
    return { width, height, hasAlpha, hasExif };
  } catch (error) {
    if (isWasmTrapError(error)) {
      resetLibheif();
    }
    throw error;
  } finally {
    safeRelease(() => libheif.heif_image_handle_release(handle));
    safeRelease(() => libheif.heif_context_free(ctx));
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
    const declaredWidth = libheif.heif_image_handle_get_width(handle);
    const declaredHeight = libheif.heif_image_handle_get_height(handle);
    assertHeicDimensions(declaredWidth, declaredHeight, absPath);
    const iccProfile = extractHeicIccProfile(libheif, handle);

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
      assertHeicDimensions(width, height, absPath);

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

      return iccProfile === undefined
        ? { width, height, rgba }
        : { width, height, rgba, iccProfile };
    } finally {
      safeRelease(() => libheif.heif_image_release(decodedOrError.image));
    }
  } catch (error) {
    if (isWasmTrapError(error)) {
      resetLibheif();
    }
    throw error;
  } finally {
    safeRelease(() => libheif.heif_image_handle_release(handle));
    safeRelease(() => libheif.heif_context_free(ctx));
  }
}
