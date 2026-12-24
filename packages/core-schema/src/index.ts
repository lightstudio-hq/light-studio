/**
 * @psb/core-schema —— L0 契约形状源。
 * 导出规范见 docs/architecture/packages.md §4：显式点名导出、类型用 `export type`、
 * 每个导出指向契约条款、无默认导出。
 */

// 类型：基础（docs/specs/data-model.md §3）
export type { Localized } from './primitives.js';
export type {
  Binding,
  BindingItemOverride,
  BlockInstance,
  CollectionSortBy,
  DesignBlockInstance,
  LinkTarget,
  Params,
  ProjectBlockInstance,
  SystemBlockInstance,
} from './block.js';
export type {
  BlockClickAction,
  BlockSurface,
  HeadingGroupId,
  HeadingPresetId,
  LinkRole,
  PageHeadingMode,
  ScrollTransitionId,
  SiteButtonKitId,
  SiteFontPairId,
  SitePaletteId,
  SiteRadiusTierId,
  SiteScalePresetId,
  SiteTheme,
  SurfaceSeamId,
  SurfaceSpacingId,
  SurfaceToneId,
  SurfaceWidthId,
} from './theme.js';
export type { CompositionBindingSlot, CompositionEntry, PageComposition } from './composition.js';
// 类型：Asset 及其 EXIF / 参数项 / 无损修整元数据（docs/specs/data-model.md §4、§14）
export type {
  Asset,
  AssetAmbientColors,
  AssetFocalPoint,
  AssetPickFlag,
  AssetRating,
  AssetRotation,
  ExifSummary,
  ParamItem,
} from './asset.js';
// 类型：作品两种形态与自定义栏（docs/specs/data-model.md §5）
export type { CustomField, SeriesWork, SingleWork, Work } from './work.js';
// 类型：合集（docs/specs/data-model.md §6.1）
export type { Collection } from './collection.js';
// 类型：页面、模块、目录项与展列取材（docs/specs/data-model.md §6.2–§6.3）
export type {
  CatalogEntry,
  GallerySource,
  Module,
  Page,
  PageKind,
  PageLayout,
  PageV2,
} from './page.js';
// 类型：project.json 根与站点 / 导航 / 设置（docs/specs/data-model.md §6.4）
export type {
  AntiTheftSettings,
  ExifFrameFields,
  ExifFrameSettings,
  FooterLinkIcon,
  FooterLinkItem,
  LocaleSwitcherMode,
  MediaProtectionSettings,
  NavigationItem,
  Project,
  ProjectV2,
  Settings,
  Site,
  SiteV2,
  StyleFamilyReference,
  WatermarkPosition,
  WatermarkSettings,
} from './project.js';
// 类型：结构诊断（docs/specs/diagnostics.md §5–§7）
export type {
  DiagnosticParamValue,
  DiagnosticTarget,
  DiagnosticTargetKind,
  SchemaDiagnostic,
  SchemaDiagnosticCode,
  Severity,
} from './schema-diagnostics.js';
// 类型：跨包统一诊断与诊断 code 表（docs/specs/diagnostics.md §6、§8.1）
export type {
  Conclusion,
  Diagnostic,
  DiagnosticCategory,
  DiagnosticCode,
  DiagnosticCodeSpec,
} from './diagnostics.js';
// 类型：`.lock` 形状（D-052、docs/architecture/packages.md §5.2、ADR-0003）
export type { LockInfo, LockMode, LockTransport } from './lock.js';
// 类型：构建产物与渲染链共享形状（docs/specs/build-output.md §3–§5、§9；ADR-0016 / D-070）
export type {
  ArtifactFreshness,
  AssetArtifact,
  AssetArtifactFile,
  ComposeInput,
  ComposedCatalogEntry,
  ComposedImage,
  ComposedModuleData,
  ComposedNavEntry,
  ComposedPage,
  ComposedSite,
  ComposedWork,
  DeletedPageLanding,
  DeletedWorkLanding,
  HreflangEntry,
  PageArtifact,
  PageArtifactKind,
  PageArtifactSkeleton,
  RenderedPage,
  ScopedSourceFile,
  Sha256Hex,
  SiteManifest,
  SiteManifestSkeleton,
  SourceFileDigest,
  SourceFingerprintScope,
} from './artifacts.js';

// 函数：纯计算，无 I/O（docs/specs/data-model.md §3、docs/architecture/packages.md §5.1）
export { graphemeCount, zDisplayText, zLocalized } from './primitives.js';
export { effectiveAssetDimensions, isDefaultFocalPoint, normalizeFocalPoint } from './asset.js';
export {
  computeExifFrameStripHeight,
  computeExifFrameTotalHeight,
  resolveLocaleSwitcherMode,
} from './project.js';
// 函数：zod 错误 → 结构诊断（docs/specs/diagnostics.md §7、docs/ARCHITECTURE.md §6）
export { toSchemaDiagnostics } from './schema-diagnostics.js';
// 函数：地址 → 页面产物路径（docs/specs/build-output.md §2、ADR-0017 / D-079）
export { pageArtifactPath } from './artifacts.js';
// 函数：地址格式判定，不含占用/唯一性（docs/architecture/packages.md §5.1、docs/adr/0010 §2）
export { checkAddressFormat } from './address-reserved.js';

export {
  BindingItemOverrideSchema,
  BindingSchema,
  BlockInstanceSchema,
  BlockSlugSchema,
  COLLECTION_SORT_MODES,
  CollectionSortBySchema,
  DesignBlockInstanceSchema,
  ExactVersionSchema,
  FallbackSchema,
  JsonValueSchema,
  LinkTargetSchema,
  ParamsSchema,
  ProjectBlockInstanceSchema,
  SafeExternalUrlSchema,
  SystemBlockInstanceSchema,
  isSafeExternalUrl,
} from './block.js';
export {
  BLOCK_CLICK_ACTIONS,
  BlockClickActionSchema,
  BlockSurfaceSchema,
  HEADING_GROUP_IDS,
  HEADING_PRESET_IDS,
  HeadingGroupIdSchema,
  HeadingPresetIdSchema,
  LINK_ROLES,
  LinkRoleSchema,
  PAGE_HEADING_MODES,
  PageHeadingModeSchema,
  SCROLL_TRANSITION_IDS,
  SITE_BUTTON_KIT_IDS,
  SITE_FONT_PAIR_IDS,
  SITE_PALETTE_IDS,
  SITE_RADIUS_TIER_IDS,
  SITE_SCALE_PRESET_IDS,
  SURFACE_SEAM_IDS,
  SURFACE_SPACING_IDS,
  SURFACE_TONE_IDS,
  SURFACE_WIDTH_IDS,
  ScrollTransitionIdSchema,
  SiteButtonKitIdSchema,
  SiteFontPairIdSchema,
  SitePaletteIdSchema,
  SiteRadiusTierIdSchema,
  SiteScalePresetIdSchema,
  SiteThemeSchema,
  SurfaceSeamIdSchema,
  SurfaceSpacingIdSchema,
  SurfaceToneIdSchema,
  SurfaceWidthIdSchema,
} from './theme.js';
export {
  CompositionBindingSlotSchema,
  CompositionChromeSchema,
  CompositionEntrySchema,
  PageCompositionSchema,
} from './composition.js';

// 常量：基础类型（docs/specs/data-model.md §3）
export { zBasePath, zId, zLocale, zSha256 } from './primitives.js';
// 常量：产物形状（docs/specs/build-output.md §3–§3.2；ADR-0016 / D-070）
export {
  AssetArtifactFileSchema,
  AssetArtifactSchema,
  PageArtifactKindSchema,
  PageArtifactSchema,
  SiteManifestSchema,
  SourceFingerprintScopeSchema,
} from './artifacts.js';
// 常量：诊断 code 全表（docs/specs/diagnostics.md §6、§8.1）
export { DIAGNOSTIC_CODES } from './diagnostics.js';
// 常量：地址保留字与长度上限（docs/adr/0010 §2、docs/architecture/packages.md §5.1）
export { ADDRESS_MAX_LENGTH, RESERVED_ADDRESSES } from './address-reserved.js';
// 常量：Asset 及其子形状（docs/specs/data-model.md §4、§14）
export {
  AssetAmbientColorsSchema,
  AssetFocalPointSchema,
  AssetPickFlagSchema,
  AssetRatingSchema,
  AssetRotationSchema,
  AssetSchema,
  ExifSummarySchema,
  HexColorSchema,
  ParamItemSchema,
} from './asset.js';
// 常量：作品（docs/specs/data-model.md §5）
export { CustomFieldSchema, SeriesWorkSchema, SingleWorkSchema, WorkSchema } from './work.js';
// 常量：合集（docs/specs/data-model.md §6.1）
export { CollectionSchema } from './collection.js';
// 常量：页面与模块（docs/specs/data-model.md §6.2–§6.3）
export {
  CatalogEntrySchema,
  GallerySourceSchema,
  ModuleSchema,
  PageKindSchema,
  PageChromeSchema,
  PageLayoutSchema,
  PageOriginCompositionSchema,
  PageSchema,
  PageV2Schema,
} from './page.js';
// 常量：project.json（docs/specs/data-model.md §6.4）
export {
  AntiTheftSettingsSchema,
  DEFAULT_LOCALE_SWITCHER_MODE,
  ExifFrameFieldsSchema,
  ExifFrameSettingsSchema,
  FOOTER_LINK_ICONS,
  FooterLinkIconSchema,
  FooterLinkItemSchema,
  LocaleSwitcherModeSchema,
  MAX_FOOTER_LINK_LABEL_LENGTH,
  MAX_SITE_FOOTER_LINKS,
  MediaProtectionSettingsSchema,
  NavigationItemSchema,
  ProjectSchema,
  ProjectV2Schema,
  SettingsSchema,
  SiteFooterLinksSchema,
  SiteSchema,
  SiteV2Schema,
  StyleFamilyReferenceSchema,
  WatermarkPositionSchema,
  WatermarkSettingsSchema,
} from './project.js';
export type {
  BlockContentRequirement,
  BlockDependencySet,
  BlockEntityReference,
  BlockInputContract,
  BlockResourceView,
  BlockSourceSnapshot,
  ResolveBlockOptions,
  ResolvedBlock,
  ResolvedBlockInput,
  ResolvedBlockLink,
  ResolvedBlockWork,
  ResolvedPageBlocks,
} from './block-artifacts.js';

export {
  BlockOutputResourceSchema,
  BlockPageArtifactSchema,
  SiteManifestV2Schema,
  ReadableSiteManifestSchema,
} from './block-manifest.js';
export type { BlockOutputResource, BlockPageArtifact, SiteManifestV2 } from './block-manifest.js';
