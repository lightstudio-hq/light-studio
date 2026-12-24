/**
 * Project（project.json）：docs/specs/data-model.md §6.4。
 * 地址按 `{ [locale]: { [entityId]: slug } }` 分层存，不是平铺 slug 池（P-3、D-021）。
 */
import { z } from 'zod';
import { zBasePath, zId, zLocale, zLocalized } from './primitives.js';
import { SafeExternalUrlSchema, StyleFamilyReferenceSchema } from './block.js';
import { SiteThemeSchema } from './theme.js';
export { StyleFamilyReferenceSchema, type StyleFamilyReference } from './block.js';

/** 导航项；pageId 必须存在是校验器规则 I-10，schema 不解析引用。 */
export const NavigationItemSchema = z.object({
  pageId: zId,
  label: zLocalized(z.string()),
  order: z.number().int(),
});
export type NavigationItem = z.infer<typeof NavigationItemSchema>;

/** 站点信息；locales 至少一种，缺语言内容回退 sourceLocale（D-021）。 */
export const SiteSchema = z.object({
  name: z.string(),
  author: z.string(),
  sourceLocale: zLocale,
  locales: z.array(zLocale).min(1),
  preset: z.string(),
  favicon: z.string().nullable(),
  footer: zLocalized(z.string()),
  /** 部署子路径前缀，缺省空串（ADR-0016 / D-068）。 */
  basePath: zBasePath.default(''),
});
export type Site = z.infer<typeof SiteSchema>;

/** 水印在画面上的角位或居中位置（ADR-0102 / D-303）。 */
export const WatermarkPositionSchema = z.enum([
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'center',
]);
export type WatermarkPosition = z.infer<typeof WatermarkPositionSchema>;

/** 派生图边角文字 / PNG 徽标水印配置；所有字段均可安全缺省，默认关闭。 */
export const WatermarkSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  mode: z.enum(['text', 'logo']).default('text'),
  text: z.string().max(120).default(''),
  position: WatermarkPositionSchema.default('bottom-right'),
  opacity: z.number().min(0.1).max(0.95).default(0.45),
  scale: z.number().min(0.05).max(0.4).default(0.16),
  margin: z.number().min(0.01).max(0.15).default(0.03),
  logoAssetId: zId.nullable().optional(),
  logoPath: z.string().max(240).nullable().optional(),
});
export type WatermarkSettings = z.infer<typeof WatermarkSettingsSchema>;

/** 相机参数底框展示字段（严禁包含 GPS 地理坐标）。 */
export const ExifFrameFieldsSchema = z.object({
  camera: z.boolean().default(true),
  lens: z.boolean().default(true),
  exposure: z.boolean().default(true),
  year: z.boolean().default(false),
  title: z.boolean().default(true),
  author: z.boolean().default(true),
});
export type ExifFrameFields = z.infer<typeof ExifFrameFieldsSchema>;

/** 相机参数画廊底框配置（ADR-0102 / D-303）。 */
export const ExifFrameSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  theme: z.enum(['paper', 'ink']).default('paper'),
  borderRatio: z.number().min(0.08).max(0.24).default(0.12),
  fields: ExifFrameFieldsSchema.optional(),
});
export type ExifFrameSettings = z.infer<typeof ExifFrameSettingsSchema>;

/** 访客端防右键 / 禁拖拽基础防盗配置（严守 script-src 'self'，ADR-0102 / D-303）。 */
export const AntiTheftSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  disableContextMenu: z.boolean().default(true),
  disableDrag: z.boolean().default(true),
  noticeText: z.string().max(120).optional(),
});
export type AntiTheftSettings = z.infer<typeof AntiTheftSettingsSchema>;

/** 站点级无损图片版权保护与防盗总配置（向后兼容，缺省全关闭）。 */
export const MediaProtectionSettingsSchema = z.object({
  watermark: WatermarkSettingsSchema.optional(),
  exifFrame: ExifFrameSettingsSchema.optional(),
  antiTheft: AntiTheftSettingsSchema.optional(),
});
export type MediaProtectionSettings = z.infer<typeof MediaProtectionSettingsSchema>;

/** 计算开启 EXIF 画廊底框时底部延展条高度（与 @psb/media 渲染层严格对齐）。 */
export function computeExifFrameStripHeight(
  photoWidth: number,
  photoHeight: number,
  borderRatio = 0.12,
): number {
  const safeRatio = Number.isFinite(borderRatio)
    ? Math.min(0.24, Math.max(0.08, borderRatio))
    : 0.12;
  const minSide = Math.max(1, Math.min(photoWidth, photoHeight));
  return Math.max(24, Math.round(minSide * safeRatio));
}

/** 计算开启 EXIF 画廊底框后的完整图片高度（原图高 + 底部衬边高）。 */
export function computeExifFrameTotalHeight(
  photoWidth: number,
  photoHeight: number,
  borderRatio = 0.12,
): number {
  return photoHeight + computeExifFrameStripHeight(photoWidth, photoHeight, borderRatio);
}

/** 公开站语言切换器显示模式（ADR-0105 / D-306）。 */
export const LocaleSwitcherModeSchema = z.enum([
  'header-dropdown',
  'header-inline',
  'footer',
  'hidden',
]);
export type LocaleSwitcherMode = z.infer<typeof LocaleSwitcherModeSchema>;
export const DEFAULT_LOCALE_SWITCHER_MODE: LocaleSwitcherMode = 'header-dropdown';

/** 解析公开站语言切换器显示模式（缺省回退 'header-dropdown'）。 */
export function resolveLocaleSwitcherMode(settings?: {
  readonly localeSwitcher?: LocaleSwitcherMode | undefined;
}): LocaleSwitcherMode {
  return settings?.localeSwitcher ?? DEFAULT_LOCALE_SWITCHER_MODE;
}

/** 站点级设置；params.enabled=false 时渲染层不得输出空参数容器（I-12）。 */
export const SettingsSchema = z.object({
  params: z.object({ enabled: z.boolean() }),
  mediaProtection: MediaProtectionSettingsSchema.optional(),
  /** 站点级公开站全屏灯箱默认开关（缺省等效 false，ADR-0104 / D-305）。 */
  defaultLightbox: z.boolean().optional(),
  /** 公开站语言切换器显示模式（缺省等效 'header-dropdown'，ADR-0105 / D-306）。 */
  localeSwitcher: LocaleSwitcherModeSchema.optional(),
});
export type Settings = z.infer<typeof SettingsSchema>;

/** project.json 根；schemaVersion 目前只有 1。 */
export const ProjectSchema = z.object({
  schemaVersion: z.literal(1),
  site: SiteSchema,
  settings: SettingsSchema,
  navigation: z.array(NavigationItemSchema),
  addresses: z.record(zLocale, z.record(zId, z.string())),
});
export type Project = z.infer<typeof ProjectSchema>;

/** 页脚附加链接可选前置图标（ADR-0122 / D-324）。 */
export const FOOTER_LINK_ICONS = ['none', 'police-badge'] as const;
export const FooterLinkIconSchema = z.enum(FOOTER_LINK_ICONS);
export type FooterLinkIcon = z.infer<typeof FooterLinkIconSchema>;

/** 站点页脚附加链接数量与标签长度上限（ADR-0122 / D-324）。 */
export const MAX_SITE_FOOTER_LINKS = 12;
export const MAX_FOOTER_LINK_LABEL_LENGTH = 160;

/** 站点页脚附加链接条目；复用安全外链校验，支持多语言显示文案与可选离线警徽（ADR-0122 / D-324）。 */
export const FooterLinkItemSchema = z
  .object({
    label: zLocalized(z.string().max(MAX_FOOTER_LINK_LABEL_LENGTH)).refine(
      (value) =>
        Object.values(value).some((entry) => typeof entry === 'string' && entry.trim().length > 0),
      { message: 'footer-link-label-required' },
    ),
    url: SafeExternalUrlSchema,
    icon: FooterLinkIconSchema.optional(),
  })
  .strict();
export type FooterLinkItem = z.infer<typeof FooterLinkItemSchema>;

export const SiteFooterLinksSchema = z.array(FooterLinkItemSchema).max(MAX_SITE_FOOTER_LINKS);

export const SiteV2Schema = z
  .object({
    name: z.string(),
    author: z.string(),
    sourceLocale: zLocale,
    locales: z.array(zLocale).min(1),
    styleFamily: StyleFamilyReferenceSchema.nullable(),
    favicon: z.string().nullable(),
    footer: zLocalized(z.string()),
    footerLinks: SiteFooterLinksSchema.optional(),
    basePath: zBasePath.default(''),
    theme: SiteThemeSchema.optional(),
  })
  .strict();
export type SiteV2 = z.infer<typeof SiteV2Schema>;

export const ProjectV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    site: SiteV2Schema,
    settings: SettingsSchema,
    navigation: z.array(NavigationItemSchema),
    addresses: z.record(zLocale, z.record(zId, z.string())),
  })
  .strict();
export type ProjectV2 = z.infer<typeof ProjectV2Schema>;
