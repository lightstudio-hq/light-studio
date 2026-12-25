import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import sharp, { type Metadata, type OutputInfo, type Sharp } from 'sharp';

import { MEDIA_ERROR_CODES, MediaError, abortedError, asMediaError } from './errors.js';
import {
  VARIANT_ENCODINGS,
  normalizeVariantRotation,
  protectionParamsDigest,
  sha12Of,
  variantFileName,
  variantParamsDigest,
  type VariantFormat,
  type VariantNamingKind,
  type VariantRotation,
} from './formats.js';
import { sha256File } from './hash.js';
import { decodeHeicToRgba, inspectIsobmffBrand } from './heic.js';
import type { Orientation } from './meta.js';
import type { MediaWorkerPool } from './pool.js';
import {
  applyProtectionTransform,
  computeExpectedVariantHeight,
  hasActiveProtection,
  type VariantProtectionConfig,
} from './protection.js';
import { detectRawFormat, extractRawPreview } from './raw.js';
import type { VariantPlan } from './variants.js';

/** 渲染输入：只给绝对路径、已算好的原图 sha256、输出目录、命名口径与可选无损保护。 */
export interface RenderVariantsInput {
  /** 原图绝对路径（media 不解释项目目录）。 */
  readonly absPath: string;
  /** 原图内容指纹（sha256File 的结果，由调用方先算好）。 */
  readonly sha256: string;
  /** 派生文件输出目录（dist 的 assets/ 或项目缓存目录），media 只往里写，不清理。 */
  readonly outDir: string;
  /** 命名口径：dist 用 `<sha12>-<w>.<ext>`，项目缓存用 `<w>.<ext>`。默认 dist。 */
  readonly naming?: VariantNamingKind;
  /** 可选水印与 EXIF 底框保护配置；只作用于派生文件，绝不修改原片。 */
  readonly protection?: VariantProtectionConfig;
  /** 可选顺时针无损旋转角度（0 | 90 | 180 | 270，缺省 0，原片 100% 只读，ADR-0104 / D-305）。 */
  readonly rotation?: VariantRotation;
  /** 可选预读字节缓冲（例如导入后对已落盘副本只读盘一次），避免重复读大文件。 */
  readonly sourceBuffer?: Buffer;
}

/** 图像旋正后上下半区的柔和真实平均色（小写 `#rrggbb`，ADR-0104 / D-305）。 */
export interface AmbientColors {
  readonly top: string;
  readonly bottom: string;
}

/** 双色氛围采样可选参数（ADR-0104 / D-305）。 */
export interface ExtractAmbientColorsOptions {
  readonly rotation?: VariantRotation;
  /** 可选预读字节缓冲（例如导入后对已落盘副本只读盘一次），避免重复读大文件。 */
  readonly sourceBuffer?: Buffer;
}

/** 一个派生文件的结果。 */
export interface RenderedVariant {
  /** 落盘绝对路径。 */
  readonly path: string;
  readonly fileName: string;
  readonly width: number;
  readonly height: number;
  readonly format: VariantFormat;
  readonly bytes: number;
  /** 编码后字节的 sha256（不是原图哈希），用于 verify 检测写入损坏。 */
  readonly sha256: string;
  /** true 表示命中已有文件、没有重新编码。 */
  readonly cached: boolean;
}

export interface RenderVariantsResult {
  /** 按宽度升序；同一宽度按 plan.formats 顺序（webp、avif、jpeg）。 */
  readonly variants: readonly RenderedVariant[];
  /** 本次参数表摘要，供上层写进构建记录；参数表变更时据此决定是否清缓存。 */
  readonly paramsDigest: string;
  /** 全部命中已有文件时为 true。 */
  readonly cached: boolean;
}

/** 缓存不命中的原因，便于上层决定是清目录还是只记日志。 */
export type VariantStaleReason =
  'missing' | 'empty' | 'unreadable' | 'format' | 'width' | 'aspect' | 'params';

export type VariantFreshness =
  | { readonly fresh: true; readonly height: number; readonly bytes: number }
  | { readonly fresh: false; readonly reason: VariantStaleReason };

export interface VariantExpectation {
  readonly width: number;
  readonly format: VariantFormat;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  /** 可选顺时针无损旋转角度（0 | 90 | 180 | 270）；传入未旋转原图宽高时 90/270 自动互换宽高判定比例。 */
  readonly rotation?: VariantRotation;
  /** 若包含 EXIF 底框扩展高度等非单纯等比场景，可显式给出期望高度。 */
  readonly expectedHeight?: number;
  /** 若调用方启用了摘要侧车校验，传入期望摘要与磁盘已记录摘要。 */
  readonly expectedDigest?: string;
  readonly actualDigest?: string | null;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
  );
}

function detectFormat(metadata: Metadata): VariantFormat | undefined {
  if (metadata.format === 'webp' || metadata.format === 'jpeg') {
    return metadata.format;
  }
  // libvips 把 AVIF 报告成 heif + av1 压缩；sharp 的 Metadata.format 里没有 'avif'。
  if (metadata.format === 'heif' && metadata.compression === 'av1') {
    return 'avif';
  }
  return undefined;
}

/**
 * 判断一个已存在的派生文件能不能直接复用。
 *
 * 这里只承诺**路径即参数**能表达的三件事：身份（文件名里的 sha12 / 目录名）、宽度、
 * 格式，外加「只缩放不裁切」推出的比例。编码质量/effort/libvips 版本无法从文件反推，
 * 所以参数表一改必须靠 `VARIANT_ENCODER_VERSION` 让上层清缓存（契约允许整目录删除重建）。
 */
export async function inspectVariant(
  absPath: string,
  expected: VariantExpectation,
): Promise<VariantFreshness> {
  if (expected.expectedDigest !== undefined && expected.actualDigest !== expected.expectedDigest) {
    return { fresh: false, reason: 'params' };
  }
  let info;
  try {
    info = await stat(absPath);
  } catch (error) {
    if (isEnoent(error)) {
      return { fresh: false, reason: 'missing' };
    }
    throw asMediaError(
      error,
      MEDIA_ERROR_CODES.ioFailed,
      `读取派生文件信息失败（${absPath}）`,
      absPath,
    );
  }
  if (!info.isFile() || info.size === 0) {
    return { fresh: false, reason: 'empty' };
  }

  let metadata: Metadata;
  try {
    // 缓冲输入：sharp 对路径输入持惰性 mmap，实例到 GC 才释放句柄——Windows 上
    // 调用方（导入/后台补全）刚写完的派生图会因此被本进程滞留几百毫秒到不确定
    // 久，git clean / rm 撞 EINVAL/EBUSY（性能批 2026-10-26 实测根因）。
    metadata = await sharp(await readFile(absPath)).metadata();
  } catch {
    // 文件在但解不开：当损坏处理，重新编码覆盖。
    return { fresh: false, reason: 'unreadable' };
  }

  if (detectFormat(metadata) !== expected.format) {
    return { fresh: false, reason: 'format' };
  }
  if (metadata.width !== expected.width) {
    return { fresh: false, reason: 'width' };
  }
  const rotation = normalizeVariantRotation(expected.rotation);
  const swapAxes = rotation === 90 || rotation === 270;
  const effectiveSourceWidth = swapAxes ? expected.sourceHeight : expected.sourceWidth;
  const effectiveSourceHeight = swapAxes ? expected.sourceWidth : expected.sourceHeight;
  const expectedHeight =
    expected.expectedHeight ??
    Math.round((expected.width * effectiveSourceHeight) / effectiveSourceWidth);
  if (metadata.height === undefined || Math.abs(metadata.height - expectedHeight) > 1) {
    return { fresh: false, reason: 'aspect' };
  }
  return { fresh: true, height: metadata.height, bytes: info.size };
}

const VALID_ORIENTATIONS: readonly Orientation[] = [1, 2, 3, 4, 5, 6, 7, 8];

function toSafeOrientation(value: number | undefined): Orientation {
  return value !== undefined && VALID_ORIENTATIONS.includes(value as Orientation)
    ? (value as Orientation)
    : 1;
}

type PreparedSource =
  | {
      readonly kind: 'raw-rgba';
      readonly width: number;
      readonly height: number;
      readonly rgba: Buffer;
      readonly iccProfile?: Buffer;
    }
  | {
      readonly kind: 'raw-preview';
      readonly jpeg: Buffer;
      readonly previewOrientation: Orientation;
      readonly previewOrientationExplicit: boolean;
      readonly containerOrientation: Orientation;
    }
  | {
      readonly kind: 'sharp-buffer';
      readonly bytes: Buffer;
      readonly orientation: Orientation;
    };

/**
 * 将已按 ICC 色彩空间解码的 RGBA 像素包装为无压缩 TIFF（含 Tag 34675 ICCProfile），
 * 使 sharp 在不重复转换色域（避免 Display P3 双重变换）的前提下保留原始 ICC 文件。
 */
function wrapRgbaAsTiffWithIcc(
  rgba: Buffer,
  width: number,
  height: number,
  iccProfile: Buffer,
): Buffer {
  const entryCount = 11;
  const ifdOffset = 8;
  const ifdSize = 2 + entryCount * 12 + 4;
  const bpsOffset = ifdOffset + ifdSize;
  const iccOffset = bpsOffset + 8;
  const iccPaddedLen = iccProfile.byteLength + (iccProfile.byteLength % 2);
  const pixelOffset = iccOffset + iccPaddedLen;
  const buf = Buffer.allocUnsafe(pixelOffset + rgba.byteLength);

  buf.write('II', 0, 'ascii');
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(ifdOffset, 4);
  buf.writeUInt16LE(entryCount, ifdOffset);

  const writeEntry = (
    idx: number,
    tag: number,
    type: number,
    count: number,
    valueOrOffset: number,
  ): void => {
    const pos = ifdOffset + 2 + idx * 12;
    buf.writeUInt16LE(tag, pos);
    buf.writeUInt16LE(type, pos + 2);
    buf.writeUInt32LE(count, pos + 4);
    if (type === 3 && count === 1) {
      buf.writeUInt16LE(valueOrOffset, pos + 8);
      buf.writeUInt16LE(0, pos + 10);
    } else {
      buf.writeUInt32LE(valueOrOffset, pos + 8);
    }
  };

  // 标签必须严格按 tag 升序排列。
  writeEntry(0, 256, 4, 1, width); // ImageWidth
  writeEntry(1, 257, 4, 1, height); // ImageLength
  writeEntry(2, 258, 3, 4, bpsOffset); // BitsPerSample
  writeEntry(3, 259, 3, 1, 1); // Compression = None
  writeEntry(4, 262, 3, 1, 2); // PhotometricInterpretation = RGB
  writeEntry(5, 273, 4, 1, pixelOffset); // StripOffsets
  writeEntry(6, 277, 3, 1, 4); // SamplesPerPixel = 4 (RGBA)
  writeEntry(7, 278, 4, 1, height); // RowsPerStrip
  writeEntry(8, 279, 4, 1, rgba.byteLength); // StripByteCounts
  writeEntry(9, 338, 3, 1, 2); // ExtraSamples = Unassociated alpha
  writeEntry(10, 34675, 7, iccProfile.byteLength, iccOffset); // ICCProfile
  buf.writeUInt32LE(0, ifdOffset + 2 + entryCount * 12);

  buf.writeUInt16LE(8, bpsOffset);
  buf.writeUInt16LE(8, bpsOffset + 2);
  buf.writeUInt16LE(8, bpsOffset + 4);
  buf.writeUInt16LE(8, bpsOffset + 6);

  iccProfile.copy(buf, iccOffset);
  if (iccPaddedLen > iccProfile.byteLength) {
    buf[iccOffset + iccProfile.byteLength] = 0;
  }
  rgba.copy(buf, pixelOffset);
  return buf;
}

async function prepareSource(absPath: string, sourceBuffer?: Buffer): Promise<PreparedSource> {
  let bytes: Buffer;
  if (sourceBuffer !== undefined) {
    bytes = sourceBuffer;
  } else {
    try {
      bytes = await readFile(absPath);
    } catch (error) {
      throw asMediaError(error, MEDIA_ERROR_CODES.ioFailed, `读取原图失败（${absPath}）`, absPath);
    }
  }

  const brand = inspectIsobmffBrand(bytes);
  if (brand === 'avif') {
    throw new MediaError(
      MEDIA_ERROR_CODES.unsupportedFormat,
      `不支持的图片格式：avif（${absPath}）`,
      {
        path: absPath,
      },
    );
  }
  if (brand === 'heic') {
    const decoded = await decodeHeicToRgba(bytes, absPath);
    return {
      kind: 'raw-rgba',
      width: decoded.width,
      height: decoded.height,
      rgba: decoded.rgba,
      ...(decoded.iccProfile === undefined ? {} : { iccProfile: decoded.iccProfile }),
    };
  }

  const rawFormat = detectRawFormat(bytes, absPath);
  if (rawFormat !== null) {
    const preview = await extractRawPreview(bytes, rawFormat, absPath);
    return {
      kind: 'raw-preview',
      jpeg: preview.jpeg,
      previewOrientation: preview.previewOrientation,
      previewOrientationExplicit: preview.previewOrientationExplicit,
      containerOrientation: preview.containerOrientation,
    };
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(bytes).metadata();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('unsupported image format') || msg.includes('Input Buffer is empty')) {
      throw new MediaError(MEDIA_ERROR_CODES.unsupportedFormat, `不支持的图片格式（${absPath}）`, {
        cause: error,
        path: absPath,
      });
    }
    throw asMediaError(
      error,
      MEDIA_ERROR_CODES.decodeFailed,
      `无法解码图片（${absPath}）`,
      absPath,
    );
  }
  const fmt = metadata.format;
  const isAllowed =
    fmt === 'jpeg' ||
    fmt === 'png' ||
    fmt === 'webp' ||
    fmt === 'tiff' ||
    (fmt === 'heif' && metadata.compression === 'hevc');
  if (!isAllowed) {
    throw new MediaError(
      MEDIA_ERROR_CODES.unsupportedFormat,
      `不支持的图片格式：${fmt ?? 'unknown'}（${absPath}）`,
      { path: absPath },
    );
  }

  return {
    kind: 'sharp-buffer',
    bytes,
    orientation: toSafeOrientation(metadata.orientation),
  };
}

/**
 * 将 EXIF 方向（1..8）与用户顺时针旋转角度（0 | 90 | 180 | 270）单通合成到同一 Sharp 实例。
 *
 * sharp 内部对同一实例固定先执行 flop 再执行 rotate(angle)，因此：
 * `R_user(R_base(Flop(p))) = R_{(base + user) % 360}(Flop(p))`，与分两步「先 EXIF 摆正、再顺时针转 rotation」逐像素等价。
 */
const ORIENTATION_FLOP_AND_ANGLE: Readonly<
  Record<Orientation, readonly [boolean, VariantRotation]>
> = {
  1: [false, 0],
  2: [true, 0],
  3: [false, 180],
  4: [true, 180],
  5: [true, 270],
  6: [false, 90],
  7: [true, 90],
  8: [false, 270],
};

function applyOrientationAndRotation(
  pipeline: Sharp,
  orientation: Orientation,
  extraRotation: VariantRotation,
): Sharp {
  const [doFlop, baseAngle] = ORIENTATION_FLOP_AND_ANGLE[orientation];
  const totalAngle = ((baseAngle + extraRotation) % 360) as VariantRotation;
  let next = pipeline;
  if (doFlop) {
    next = next.flop();
  }
  if (totalAngle !== 0) {
    next = next.rotate(totalAngle);
  }
  return next;
}

function createOrientedPipeline(source: PreparedSource, rotation: VariantRotation): Sharp {
  switch (source.kind) {
    case 'raw-rgba': {
      // libheif 已应用 irot/imir，不能再次调用无参 rotate()；仅按用户顺时针角度旋转。
      const base =
        source.iccProfile !== undefined
          ? sharp(
              wrapRgbaAsTiffWithIcc(source.rgba, source.width, source.height, source.iccProfile),
            )
          : sharp(source.rgba, {
              raw: {
                width: source.width,
                height: source.height,
                channels: 4,
              },
            });
      return rotation === 0 ? base : base.rotate(rotation);
    }
    case 'raw-preview': {
      if (rotation === 0 && source.previewOrientationExplicit) {
        return sharp(source.jpeg).rotate();
      }
      const effectiveOrientation = source.previewOrientationExplicit
        ? source.previewOrientation
        : source.containerOrientation;
      return applyOrientationAndRotation(sharp(source.jpeg), effectiveOrientation, rotation);
    }
    case 'sharp-buffer': {
      // 缓冲输入（同 inspectVariant 的理由）：路径输入的 mmap 句柄要等 GC，
      // 调用方删目录会撞 EINVAL/EBUSY。
      if (rotation === 0) {
        return sharp(source.bytes).rotate();
      }
      return applyOrientationAndRotation(sharp(source.bytes), source.orientation, rotation);
    }
  }
}

function createPipeline(source: PreparedSource, width: number, rotation: VariantRotation): Sharp {
  // 只给 width、不传 height：保持旋转后的有效比例，不裁切；
  // keepIccProfile() 保留原色彩空间，不转 sRGB（契约 C-11 保色）。
  // 不调用 withMetadata：EXIF/GPS 默认被剥离，不把作者隐私带进产物。
  return createOrientedPipeline(source, rotation)
    .resize({ width, withoutEnlargement: true })
    .keepIccProfile();
}

async function encodeToFile(
  source: PreparedSource,
  tmpPath: string,
  width: number,
  format: VariantFormat,
  protection?: VariantProtectionConfig,
  rotation: VariantRotation = 0,
): Promise<OutputInfo> {
  let pipeline = createPipeline(source, width, rotation);
  if (hasActiveProtection(protection)) {
    const { data, info } = await pipeline.png({ compressionLevel: 0 }).toBuffer({
      resolveWithObject: true,
    });
    const transformed = await applyProtectionTransform(data, info.width, info.height, protection);
    pipeline = transformed.pipeline;
  }
  switch (format) {
    case 'webp':
      return pipeline
        .webp({
          quality: VARIANT_ENCODINGS.webp.quality,
          effort: VARIANT_ENCODINGS.webp.effort,
        })
        .toFile(tmpPath);
    case 'avif':
      return pipeline
        .avif({
          quality: VARIANT_ENCODINGS.avif.quality,
          effort: VARIANT_ENCODINGS.avif.effort,
        })
        .toFile(tmpPath);
    case 'jpeg':
      return pipeline
        .jpeg({
          quality: VARIANT_ENCODINGS.jpeg.quality,
          mozjpeg: VARIANT_ENCODINGS.jpeg.mozjpeg,
          progressive: VARIANT_ENCODINGS.jpeg.progressive,
        })
        .toFile(tmpPath);
  }
}

function digestSidecarPath(outDir: string, sha256: string, naming: VariantNamingKind): string {
  return naming === 'public'
    ? path.join(outDir, '.psb-digest')
    : path.join(outDir, `.psb-digest-${sha12Of(sha256)}`);
}

async function readSidecarDigest(sidecarPath: string): Promise<string | null> {
  try {
    const text = (await readFile(sidecarPath, 'utf8')).trim();
    return /^[0-9a-f]{64}$/u.test(text) ? text : null;
  } catch {
    return null;
  }
}

function isRetryableRenameError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

async function writeSidecarDigestAtomic(sidecarPath: string, digest: string): Promise<void> {
  const tmpPath = `${sidecarPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmpPath, `${digest}\n`, 'utf8');
    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        await rename(tmpPath, sidecarPath);
        return;
      } catch (error) {
        if (!isRetryableRenameError(error) || attempt === maxAttempts - 1) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
      }
    }
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw asMediaError(
      error,
      MEDIA_ERROR_CODES.ioFailed,
      `写入派生摘要文件失败（${sidecarPath}）`,
      sidecarPath,
    );
  }
}

async function renderOne(
  input: RenderVariantsInput,
  plan: VariantPlan,
  width: number,
  format: VariantFormat,
  fileName: string,
  getPreparedSource: () => Promise<PreparedSource>,
  digestCheck: { readonly expectedDigest?: string; readonly actualDigest?: string | null },
  signal?: AbortSignal,
): Promise<RenderedVariant> {
  const targetPath = path.join(input.outDir, fileName);
  // VariantPlan.sourceWidth/sourceHeight 已是调用方旋正后的有效显示尺寸，切勿再按 input.rotation 二次交换宽高。
  const expectedHeight = computeExpectedVariantHeight(
    width,
    plan.sourceWidth,
    plan.sourceHeight,
    input.protection,
  );
  const freshness = await inspectVariant(targetPath, {
    width,
    format,
    sourceWidth: plan.sourceWidth,
    sourceHeight: plan.sourceHeight,
    expectedHeight,
    ...(digestCheck.expectedDigest === undefined
      ? {}
      : {
          expectedDigest: digestCheck.expectedDigest,
          actualDigest: digestCheck.actualDigest ?? null,
        }),
  });
  if (freshness.fresh) {
    return {
      path: targetPath,
      fileName,
      width,
      height: freshness.height,
      format,
      bytes: freshness.bytes,
      sha256: await sha256File(targetPath),
      cached: true,
    };
  }

  if (signal?.aborted === true) {
    throw abortedError(input.absPath);
  }

  const tmpPath = `${targetPath}.${randomUUID()}.tmp`;
  try {
    const source = await getPreparedSource();
    const info = await encodeToFile(
      source,
      tmpPath,
      width,
      format,
      input.protection,
      normalizeVariantRotation(input.rotation),
    );
    const encodedSha = await sha256File(tmpPath);
    await rename(tmpPath, targetPath);
    return {
      path: targetPath,
      fileName,
      width: info.width,
      height: info.height,
      format,
      bytes: info.size,
      sha256: encodedSha,
      cached: false,
    };
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw asMediaError(
      error,
      MEDIA_ERROR_CODES.encodeFailed,
      `编码 ${format} ${width}px 派生图失败（${input.absPath}）`,
      input.absPath,
    );
  }
}

/**
 * 生成一张原图的全部派生文件（宽度 × 格式），已存在的复用。
 *
 * 纯函数式边界：只读 `absPath`、只写 `outDir`，不读 `.lock`、不写 manifest、不改项目结构。
 * 返回派生文件列表而不是 AssetArtifact：`assetId` / `usedBy` 属于 compose 与
 * project-io 的知识，media 不知道也不该猜。
 *
 * 失败用 `MediaError` 抛出（`MEDIA_INVALID_INPUT` / `MEDIA_MISSING_FILE` /
 * `MEDIA_ENCODE_FAILED` / `MEDIA_ABORTED`）。**偏差**：契约签名是
 * `Promise<Result<AssetArtifact>>`，但 core-schema 尚未实装 Result、diagnostics 也还没有
 * media 解码/编码 code，本包不伪造诊断，先抛带稳定错误码的异常，待 Result 落地再包一层。
 *
 * 并发：传 `pool` 则并行（受池上限约束），不传则串行，避免无界并发。
 */
export async function renderVariants(
  input: RenderVariantsInput,
  plan: VariantPlan,
  pool?: MediaWorkerPool,
  signal?: AbortSignal,
): Promise<RenderVariantsResult> {
  if (typeof input.absPath !== 'string' || input.absPath.length === 0) {
    throw new MediaError(MEDIA_ERROR_CODES.invalidInput, 'absPath 不能为空');
  }
  if (typeof input.outDir !== 'string' || input.outDir.length === 0) {
    throw new MediaError(MEDIA_ERROR_CODES.invalidInput, 'outDir 不能为空');
  }
  if (typeof input.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(input.sha256)) {
    throw new MediaError(
      MEDIA_ERROR_CODES.invalidInput,
      `sha256 必须是 64 位小写十六进制：${input.sha256}`,
    );
  }

  try {
    await mkdir(input.outDir, { recursive: true });
  } catch (error) {
    throw asMediaError(
      error,
      MEDIA_ERROR_CODES.ioFailed,
      `无法创建输出目录（${input.outDir}）`,
      input.outDir,
    );
  }

  const rotation = normalizeVariantRotation(input.rotation);
  const naming = input.naming ?? 'dist';
  const sidecarPath = digestSidecarPath(input.outDir, input.sha256, naming);
  const storedSidecarDigest = await readSidecarDigest(sidecarPath);
  const currentSidecarDigest = protectionParamsDigest(input.protection, rotation);
  const protectionActive = hasActiveProtection(input.protection);
  const sidecarActive = protectionActive || rotation !== 0;
  const enforceDigest = sidecarActive || storedSidecarDigest !== null;
  const digestCheck = enforceDigest
    ? { expectedDigest: currentSidecarDigest, actualDigest: storedSidecarDigest }
    : {};

  const slots: { width: number; format: VariantFormat }[] = [];
  for (const width of plan.widths) {
    for (const format of plan.formats) {
      slots.push({ width, format });
    }
  }

  let preparedPromise: Promise<PreparedSource> | undefined;
  const getPreparedSource = (): Promise<PreparedSource> => {
    if (preparedPromise === undefined) {
      preparedPromise = prepareSource(input.absPath, input.sourceBuffer);
    }
    return preparedPromise;
  };

  const jobs = slots.map(({ width, format }) => {
    const fileName = variantFileName(input.sha256, width, format, naming);
    return async (): Promise<RenderedVariant> =>
      renderOne(input, plan, width, format, fileName, getPreparedSource, digestCheck, signal);
  });

  const variants: RenderedVariant[] = [];
  if (pool === undefined) {
    for (const job of jobs) {
      if (signal?.aborted === true) {
        throw abortedError(input.absPath);
      }
      variants.push(await job());
    }
  } else {
    variants.push(...(await Promise.all(jobs.map((job) => pool.run(job, signal)))));
  }

  if (sidecarActive) {
    if (storedSidecarDigest !== currentSidecarDigest) {
      await writeSidecarDigestAtomic(sidecarPath, currentSidecarDigest);
    }
  } else if (storedSidecarDigest !== null) {
    try {
      await rm(sidecarPath, { force: true });
    } catch (error) {
      if (!isEnoent(error)) {
        throw asMediaError(
          error,
          MEDIA_ERROR_CODES.ioFailed,
          `清理旧派生摘要文件失败（${sidecarPath}）`,
          sidecarPath,
        );
      }
    }
  }

  return {
    variants,
    paramsDigest: variantParamsDigest(plan.widths, plan.formats, input.protection, rotation),
    cached: variants.every((variant) => variant.cached),
  };
}

function rgbToHsl(r255: number, g255: number, b255: number): { h: number; s: number; l: number } {
  const r = Math.min(1, Math.max(0, r255 / 255));
  const g = Math.min(1, Math.max(0, g255 / 255));
  const b = Math.min(1, Math.max(0, b255 / 255));
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) {
    return { h: 0, s: 0, l };
  }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return { h: h / 6, s, l };
}

function hueToChannel(p: number, q: number, tInput: number): number {
  let t = tInput;
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToHex(h: number, s: number, l: number): string {
  let r: number;
  let g: number;
  let b: number;
  if (s === 0) {
    r = l;
    g = l;
    b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hueToChannel(p, q, h + 1 / 3);
    g = hueToChannel(p, q, h);
    b = hueToChannel(p, q, h - 1 / 3);
  }
  const toByteHex = (channel: number): string =>
    Math.min(255, Math.max(0, Math.round(channel * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByteHex(r)}${toByteHex(g)}${toByteHex(b)}`;
}

function softenAmbientRgb(rMean: number, gMean: number, bMean: number): string {
  const { h, s, l } = rgbToHsl(rMean, gMean, bMean);
  const softS = Math.min(0.78, s * 0.85);
  const softL = Math.min(0.88, Math.max(0.12, l));
  return hslToHex(h, softS, softL);
}

/**
 * 提取图像旋正（原片 EXIF Orientation + 可选顺时针 `rotation`）后上半区与下半区的柔和真实平均色（ADR-0104 / D-305）。
 *
 * 复用覆盖普通 JPEG/PNG/WebP/TIFF、`HEIC` 与 8 种相机 `RAW` 的安全只读解码通道，
 * 缩放至 `16×16` `srgb` 网格（透明通道混合中性灰底），输出标准小写 `#rrggbb`。
 */
export async function extractAmbientColors(
  absPath: string,
  options?: ExtractAmbientColorsOptions,
): Promise<AmbientColors> {
  if (typeof absPath !== 'string' || absPath.length === 0) {
    throw new MediaError(MEDIA_ERROR_CODES.invalidInput, 'absPath 不能为空');
  }
  const rotation = normalizeVariantRotation(options?.rotation);
  const source = await prepareSource(absPath, options?.sourceBuffer);

  const gridSize = 16;
  const halfRows = gridSize / 2;
  try {
    const { data, info } = await createOrientedPipeline(source, rotation)
      .flatten({ background: { r: 128, g: 128, b: 128 } })
      .toColorspace('srgb')
      .resize({ width: gridSize, height: gridSize, fit: 'fill', kernel: 'mitchell' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const channels = info.channels;
    const rowStride = gridSize * channels;
    const pixelsPerHalf = halfRows * gridSize;

    let topR = 0;
    let topG = 0;
    let topB = 0;
    for (let row = 0; row < halfRows; row += 1) {
      const rowOffset = row * rowStride;
      for (let col = 0; col < gridSize; col += 1) {
        const idx = rowOffset + col * channels;
        topR += data[idx] ?? 128;
        topG += data[idx + 1] ?? 128;
        topB += data[idx + 2] ?? 128;
      }
    }

    let bottomR = 0;
    let bottomG = 0;
    let bottomB = 0;
    for (let row = halfRows; row < gridSize; row += 1) {
      const rowOffset = row * rowStride;
      for (let col = 0; col < gridSize; col += 1) {
        const idx = rowOffset + col * channels;
        bottomR += data[idx] ?? 128;
        bottomG += data[idx + 1] ?? 128;
        bottomB += data[idx + 2] ?? 128;
      }
    }

    return {
      top: softenAmbientRgb(topR / pixelsPerHalf, topG / pixelsPerHalf, topB / pixelsPerHalf),
      bottom: softenAmbientRgb(
        bottomR / pixelsPerHalf,
        bottomG / pixelsPerHalf,
        bottomB / pixelsPerHalf,
      ),
    };
  } catch (error) {
    throw asMediaError(
      error,
      MEDIA_ERROR_CODES.decodeFailed,
      `提取图像双色氛围采样失败（${absPath}）`,
      absPath,
    );
  }
}
