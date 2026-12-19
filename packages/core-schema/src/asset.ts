/**
 * Asset（照片）：docs/specs/data-model.md §4。
 * 只声明形状；判重、读文件与派生图都不在这里（media / project-io 负责）。
 */
import { z } from 'zod';
import { zId, zLocalized, zSha256 } from './primitives.js';

/** EXIF 摘要；readOk=false 时界面必须显示「未知」而不是空白（M08-R05）。 */
export const ExifSummarySchema = z.object({
  capturedAt: z.iso.datetime().nullable(),
  camera: z.string().nullable(),
  lens: z.string().nullable(),
  focalLength: z.string().nullable(),
  aperture: z.string().nullable(),
  shutter: z.string().nullable(),
  iso: z.number().int().nullable(),
  location: z.object({ lat: z.number(), lon: z.number() }).nullable(),
  readOk: z.boolean(),
});
export type ExifSummary = z.infer<typeof ExifSummarySchema>;

/** 可读参数条目：可改 / 可删 / 可补，区分读出来的与用户填的（M08-R05）。 */
export const ParamItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.string(),
  source: z.enum(['exif', 'manual']),
});
export type ParamItem = z.infer<typeof ParamItemSchema>;

/** 看片星级（0 = 未定级，1–5 = 星级，ADR-0102 / D-303）。 */
export const AssetRatingSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);
export type AssetRating = z.infer<typeof AssetRatingSchema>;

/** 看片选片标记（unflagged = 未标，picked = 精选，rejected = 弃片，ADR-0102 / D-303）。 */
export const AssetPickFlagSchema = z.enum(['unflagged', 'picked', 'rejected']);
export type AssetPickFlag = z.infer<typeof AssetPickFlagSchema>;

/** 顺时针无损旋转角度（0 / 90 / 180 / 270，缺省等效 0，原片 100% 只读，ADR-0104 / D-305）。 */
export const AssetRotationSchema = z.union([
  z.literal(0),
  z.literal(90),
  z.literal(180),
  z.literal(270),
]);
export type AssetRotation = z.infer<typeof AssetRotationSchema>;

/** 归一化构图焦点坐标（0..1，缺省等效 { x: 0.5, y: 0.5 }，ADR-0104 / D-305）。 */
export const AssetFocalPointSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
  })
  .strict();
export type AssetFocalPoint = z.infer<typeof AssetFocalPointSchema>;

/** 合法 6 位十六进制色值，解析后统一规范化为小写 `#rrggbb`（ADR-0104 / D-305）。 */
export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((value) => value.toLowerCase());

/** 图像旋正后上半区与下半区柔和真实平均色（ADR-0104 / D-305）。 */
export const AssetAmbientColorsSchema = z
  .object({
    top: HexColorSchema,
    bottom: HexColorSchema,
  })
  .strict();
export type AssetAmbientColors = z.infer<typeof AssetAmbientColorsSchema>;

/** 计算考虑顺时针 90°/270° 无损旋转后的有效展示宽高（ADR-0104 / D-305）。 */
export function effectiveAssetDimensions(asset: {
  readonly width: number;
  readonly height: number;
  readonly rotation?: 0 | 90 | 180 | 270 | undefined;
}): { readonly width: number; readonly height: number } {
  if (asset.rotation === 90 || asset.rotation === 270) {
    return { width: asset.height, height: asset.width };
  }
  return { width: asset.width, height: asset.height };
}

function clampFocalAxis(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0.5;
  }
  const clamped = Math.min(1, Math.max(0, value));
  const rounded = Math.round(clamped * 10000) / 10000;
  return rounded === 0 ? 0 : rounded;
}

/** 归一化焦点坐标：缺省或越界安全收敛至 [0, 1]，保留最多 4 位小数，默认 { x: 0.5, y: 0.5 }。 */
export function normalizeFocalPoint(fp?: { readonly x: number; readonly y: number } | null): {
  readonly x: number;
  readonly y: number;
} {
  if (fp === undefined || fp === null) {
    return { x: 0.5, y: 0.5 };
  }
  return {
    x: clampFocalAxis(fp.x),
    y: clampFocalAxis(fp.y),
  };
}

/** 判断焦点坐标归一化后是否等于默认中心 { x: 0.5, y: 0.5 }。 */
export function isDefaultFocalPoint(
  fp?: { readonly x: number; readonly y: number } | null,
): boolean {
  const normalized = normalizeFocalPoint(fp);
  return normalized.x === 0.5 && normalized.y === 0.5;
}

/** 照片资产；判重只认 sha256，不认文件名或导入批次（M02-R05、CHG-021）。 */
export const AssetSchema = z.object({
  id: zId,
  sha256: zSha256,
  bytes: z.number().int().positive(),
  mime: z.enum([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/tiff',
    'image/heic',
    'image/x-adobe-dng',
    'image/x-canon-cr2',
    'image/x-canon-cr3',
    'image/x-nikon-nef',
    'image/x-sony-arw',
    'image/x-fuji-raf',
    'image/x-olympus-orf',
    'image/x-panasonic-rw2',
  ]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  originalPath: z.string(),
  importedAt: z.iso.datetime(),
  /** 显示字符 ≤20 是校验器规则 I-03；这里只做契约字段表里的 200 字符上限。 */
  title: z.string().max(200),
  /** 可选多语言标题映射（缺省或缺键回退 `title`，向后兼容 v1/v2，ADR-0117 / D-318）。 */
  titleLocalized: zLocalized(z.string().max(200)).optional(),
  text: zLocalized(z.string()),
  /** 作者填写真实可读地点名（如 "Tokyo · Shibuya"）；不从 EXIF GPS 坐标反查，可选以向后兼容 v2。 */
  locationName: zLocalized(z.string()).optional(),
  exif: ExifSummarySchema.nullable(),
  params: z.array(ParamItemSchema),
  /** 可选看片星级（缺省等效 0，向后兼容 v1/v2 既有 assets.json）。 */
  rating: AssetRatingSchema.optional(),
  /** 可选看片标记（缺省等效 'unflagged'，向后兼容 v1/v2 既有 assets.json）。 */
  pickFlag: AssetPickFlagSchema.optional(),
  /** 可选顺时针无损旋转角度（0 | 90 | 180 | 270，缺省等效 0，原片只读，ADR-0104 / D-305）。 */
  rotation: AssetRotationSchema.optional(),
  /** 可选归一化构图焦点坐标（x/y ∈ [0, 1]，缺省等效 { x: 0.5, y: 0.5 }，ADR-0104 / D-305）。 */
  focalPoint: AssetFocalPointSchema.optional(),
  /** 可选图像旋正后上下半区柔和平均色（小写 #rrggbb，ADR-0104 / D-305）。 */
  ambientColors: AssetAmbientColorsSchema.optional(),
});
export type Asset = z.infer<typeof AssetSchema>;
