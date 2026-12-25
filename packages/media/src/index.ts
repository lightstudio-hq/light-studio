/**
 * @psb/media —— 图片派生流水线。
 *
 * 分层：L1，只允许依赖 L0 与第三方图像库（docs/architecture/packages.md §3、§5.3）。
 * 导出规范见 docs/architecture/packages.md §4（I1–I5）：显式点名、按「类型 → 函数 → 常量」分组、
 * 类型使用 `export type`、无默认导出、不导出 wasm/sharp 等底层实例。
 *
 * 职责边界（刻意不做的）：
 * - 不决定项目目录结构、不读写 `.lock`、不写 assets.json / manifest —— 那是 project-io。
 * - 不判断「哪些图该发布」—— 那是 compose。
 * - 不拼接诊断句子 —— 失败用带稳定错误码的 `MediaError` 抛出，由上层映射诊断 code。
 * - 只接收路径与元数据，返回纯数据；同一输入同一输出名（内容寻址）。
 */

// —— 类型 ——

// 见 docs/architecture/packages.md §5.3、errors.ts（带稳定错误码的失败模型）
export type { MediaErrorCode, MediaErrorOptions } from './errors.js';

// 见 docs/specs/data-model.md §4 / §13、docs/adr/0098（原图元数据与 RAW 枚举）
export type {
  ImageFormat,
  ImageMeta,
  Orientation,
  RawImageFormat,
  ReadImageMetaOptions,
} from './meta.js';

// 见 docs/adr/0098 D-294（HEIC 容器探测、元数据与 RGBA 解码结果）
export type { DecodedHeicRgba, HeicMeta, IsobmffBrand } from './heic.js';

// 见 docs/adr/0098 D-295（相机 RAW 内嵌预览提取结果）
export type { RawPreviewResult } from './raw.js';

// 见 docs/specs/data-model.md §4、docs/adr/0094 D-283（EXIF 摘要与参数项）
export type {
  ExifParamItem,
  ExifSummary,
  ExtractImageExifOptions,
  ExtractedImageExif,
} from './exif.js';

// 见 docs/specs/build-output.md §7、docs/adr/0104 D-305（派生格式、命名口径、旋转角度与编码参数）
export type {
  VariantEncoding,
  VariantFormat,
  VariantNamingKind,
  VariantRotation,
} from './formats.js';

// 见 docs/specs/build-output.md §7（派生档位规划）
export type { VariantPlan, VariantPreset } from './variants.js';

// 见 docs/architecture/packages.md §5.3（并发池抽象）
export type { MediaWorkerPool } from './pool.js';

// 见 docs/adr/0102 D-303（派生图无损水印与相机参数底框配置）
export type {
  VariantExifFrameConfig,
  VariantExifFrameFields,
  VariantExifFrameMeta,
  VariantProtectionConfig,
  VariantWatermarkConfig,
  WatermarkPosition,
} from './protection.js';

// 见 docs/architecture/packages.md §5.3、docs/specs/build-output.md §7、docs/adr/0104 D-305（派生渲染、缓存检验与双色氛围采样）
export type {
  AmbientColors,
  ExtractAmbientColorsOptions,
  RenderedVariant,
  RenderVariantsInput,
  RenderVariantsResult,
  VariantExpectation,
  VariantFreshness,
  VariantStaleReason,
} from './render.js';

// 见 docs/adr/0110（纯内存联系表合成与只读派生选图）
export type {
  ContactSheetAspect,
  ContactSheetCell,
  ContactSheetEntry,
  ContactSheetResult,
  ContactSheetToneTag,
  GenerateContactSheetOptions,
} from './contact-sheet.js';

// —— 函数与错误类 ——

// 见 docs/architecture/packages.md §5.3（统一异常收敛）
export { MediaError, abortedError, asMediaError } from './errors.js';

// 见 docs/specs/build-output.md §4.2、docs/architecture/packages.md F9（内容指纹唯一实现）
export { isSha256Hex, sha256File, sha256Hex } from './hash.js';

// 见 docs/architecture/packages.md §5.3、docs/adr/0098（元数据读取）
export { readImageMeta } from './meta.js';

// 见 docs/adr/0098 D-294（ISOBMFF 品牌鉴别与 HEIC 完整解码；不导出底层 WASM 实例）
export { decodeHeicToRgba, inspectIsobmffBrand, readHeicMeta } from './heic.js';

// 见 docs/adr/0098 D-295 / D-296（相机 RAW 识别、内嵌预览提取与脱敏 EXIF 切片）
export { detectRawFormat, extractRawExifBuffers, extractRawPreview } from './raw.js';

// 见 docs/adr/0094 D-283、docs/adr/0098 D-296（相机 EXIF 提取与零 GPS 隐私边界）
export { buildExifParamItems, extractImageExif } from './exif.js';

// 见 docs/specs/build-output.md §7、docs/adr/0104 D-305（派生文件名、旋转校验与参数摘要）
export {
  assetFileName,
  formatsFor,
  normalizeVariantRotation,
  protectionParamsDigest,
  publicVariantFileName,
  sha12Of,
  variantFileName,
  variantParamsDigest,
} from './formats.js';

// 见 docs/adr/0102 D-303（派生图无损水印与相机参数底框计算）
export {
  applyProtectionTransform,
  computeExifFrameStripHeight,
  computeExifFrameTotalHeight,
  computeExpectedVariantHeight,
  hasActiveProtection,
  isExifFrameActive,
  isWatermarkActive,
  normalizeProtectionForDigest,
} from './protection.js';

// 见 docs/specs/build-output.md §7（派生档位计算）
export { planVariants } from './variants.js';

// 见 docs/architecture/packages.md §5.3（进程内并发池）
export { createWorkerPool, defaultConcurrency } from './pool.js';

// 见 docs/architecture/packages.md §5.3、docs/specs/build-output.md §7、docs/adr/0104 D-305（派生图渲染、缓存判断与双色氛围采样）
export { extractAmbientColors, inspectVariant, renderVariants } from './render.js';

// 见 docs/adr/0110（纯内存联系表合成、只读派生选图与预览图缩放）
export {
  generateContactSheet,
  normalizePreviewWebp,
  pickPublicWebpVariant,
} from './contact-sheet.js';

// —— 常量 ——

// 见 docs/architecture/packages.md §5.3（错误码封闭表）
export { MEDIA_ERROR_CODES } from './errors.js';

// 见 docs/adr/0110（联系表默认格数常量）
export {
  DEFAULT_CONTACT_SHEET_MAX_FRAMES,
  RECOMMENDED_CONTACT_SHEET_FRAMES,
} from './contact-sheet.js';

// 见 docs/specs/data-model.md §13、docs/adr/0098 D-295（8 种受支持相机 RAW 格式）
export { RAW_IMAGE_FORMATS } from './meta.js';

// 见 docs/specs/build-output.md §7（派生宽度与编码参数表）
export {
  DEFAULT_MAX_WIDTH,
  VARIANT_ENCODINGS,
  VARIANT_ENCODER_VERSION,
  VARIANT_WIDTHS,
} from './formats.js';
