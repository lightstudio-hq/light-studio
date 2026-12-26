/**
 * `@psb/templates` 的公开面（docs/architecture/packages.md §5.5）。
 *
 * 本包是 L3：只能依赖 L0 的 `core-schema` 与 `ui-tokens`（packages.md §3 F5）。
 * 尤其**不要**从这里转发 `@psb/site-runtime` 的任何东西——`renderContractVersion` 由调用方
 * 传数字，就是为了不让「运行时版本」变成 L3 对 L7 的依赖。
 *
 * 导出清单是白名单而不是约定：§5.5 之外的东西不从这里出去，否则每个下游都会开始依赖内部
 * 实现，而 §11 的 14 条校验就没法单独改了。
 */

// ---- 类型 ----

/** 模板束：加载期读齐的声明 + 样式源 + 素材清单（§5.5）。 */
export type { TemplateBundle, TemplateStyle } from './types.js';
/** `template.json` 的解析结果类型（§4）。 */
export type { SlotDeclaration, TemplateManifest, TemplateTokens } from './manifest.js';
/** 10 个插槽名的联合类型（§6.1）。 */
export type { SlotName } from './slots.js';
/** 模板可接受的模块类型（§6.2）。 */
export type { ModuleType } from './slots.js';
/** 跨包一致的 `Result` 形状（D-051）。 */
export type { Result } from './types.js';
/** `scanStyles` 的发现结果（§7.2、§7.3）。 */
export type { BreakpointFinding, StyleFinding, StyleFindings } from './types.js';
/** `collectPresetFiles` 的元素类型（§14 T-Q10）。 */
export type { PresetFile } from './types.js';
/** 模板清单项（ADR-0031 / D-163）。 */
export type { ListTemplatesInput, TemplateListing } from './list.js';

// ---- 类型：W16 板块资源契约 v3（ADR-0061 / ADR-0062；template-contract.md §16）----

/** 资源读取来源；磁盘实现由宿主装配（apps/site-runtime/src），包内不做路径假设。 */
export type { ResourceSource } from './source.js';
/** 族清单与来源证据（template-contract.md §16.1、设计 C0/C1）。 */
export type { FamilyFont, FamilyManifest, Provenance } from './family.js';
/** 板块清单形状：声明文件、参数节点、输入、内容约束与变体。 */
export type {
  BlockInput,
  BlockManifest,
  BlockVariant,
  ContentRequirements,
  DeclaredFile,
  ParamsNode,
  ParamsUiMeta,
  ParamsWidget,
  VariantHeader,
} from './block-manifest.js';
/** 板块加载引用与加载束（设计 D1）。 */
export type { BlockBundle, BlockRef } from './block-load.js';
/** 生产注册表视图：块列表项、注册表与快照写入计划。 */
export type {
  BlockListing,
  BlockRegistry,
  SnapshotInstallOptions,
  SnapshotInstallPlan,
} from './block-registry.js';
/** 组合列表项（组合资源校验的产物形状）。 */
export type { CompositionListing, CompositionRecipeListing } from './composition.js';
export type {
  ProductionBlockListing,
  ProductionCompositionListing,
  ProductionFamilyCatalog,
} from './production-catalog.js';

// ---- 函数 ----

/** 按 §11 的 14 条校验加载模板目录；顺序短路，返回 §5.5 的 `Result`。 */
export { loadTemplate } from './load.js';
/** 用户目录优先、同名内置预设整目录覆盖的解析（§3.3、T-Q02）。 */
export { resolveTemplate } from './resolve.js';
/** 合并内置与项目模板的有效清单（ADR-0031 / D-163）。 */
export { listTemplates } from './list.js';
/** `presetDigest` 的文件白名单（§14 T-Q10）。 */
export { collectPresetFiles } from './preset-files.js';
/** 换版式前的三条兼容检查（§10.1、T-Q05）。 */
export { checkSwapCompatibility } from './swap.js';
/** 用 postcss 解析样式源，报告颜色字面量/滤镜/裸 px/断点（§7.1、§7.2、§7.3）。 */
export { scanStyles } from './scan.js';

// ---- 函数：W16 板块资源契约 v3（ADR-0062 / D-207、D-208）----

/** 声明相对路径合法性（静态半边）；realpath 越界由 source 侧配合判定。 */
export { isWithinRoot, validateRelativePath } from './source.js';
/** 规范化清单摘要（§16.4 单点实现）与逐文件字节摘要。 */
export { computeFileSha256, computeManifestDigest } from './family.js';
/** 族清单加载：缺失 → 解析 → 版本 → schema → 摘要 → 字体闭包，顺序短路。 */
export { loadStyleFamily } from './family.js';
/** 板块加载：族清单 → 准入 → 清单 → 引用一致 → 摘要 → 结构 → 变体 → 文件 → 字体闭包。 */
export { loadBlock } from './block-load.js';
/** 生产注册表与独立列表视图；单块隔离诊断经 registry 暴露。 */
export { createBlockRegistry, listBlocks } from './block-registry.js';
/** 独立列出官方组合；单组合隔离诊断同样经 registry 暴露。 */
export { listCompositionRecipes, listCompositions } from './composition.js';
/** Production-facing catalog: approved family/blocks only, with schema-backed recipes. */
export { loadProductionFamilyCatalog } from './production-catalog.js';
/** 精确版本快照的确定性写入计划（不写盘；接线归有授权的调用方）。 */
export { planFamilySnapshotInstall } from './block-registry.js';

// ---- 常量 ----

/** 10 个插槽名，顺序与 §6.1 的表格一致。 */
export { SLOT_NAMES } from './slots.js';
/** `template.json` 的 zod schema（§4；字段严格照表，不自创）。 */
export { TemplateManifestSchema } from './manifest.js';

// ---- 常量：W16 板块资源契约 v3 ----

/** 资源清单 manifestVersion 与渲染契约版本（三条版本轴中资源侧的两条）。 */
export {
  BLOCK_RESOURCE_MANIFEST_VERSION,
  BLOCK_RESOURCE_RENDER_CONTRACT_VERSION,
  SUPPORTED_BLOCK_RENDER_CONTRACT_VERSIONS,
  SupportedBlockRenderContractVersionSchema,
} from './family.js';
/** 族清单 / 板块清单的 zod schema（§16 严格形状；导出供下游校验复用）。 */
export { FamilyManifestSchema } from './family.js';
export {
  BlockManifestSchema,
  ParamsNodeSchema,
  ParamsWidgetSchema,
  VariantHeaderSchema,
  validateParamsValue,
} from './block-manifest.js';
export { blockResourceView } from './block-resource-view.js';

// ---- Stage 4 主题令牌、章头预设、四级图注与轻富文本（ADR-0096 / D-289～D-291）----

export type {
  HeadingGroupSpec,
  HeadingLockupData,
  HeadingPresetSpec,
  ScrollTransitionSpec,
  SiteButtonKitSpec,
  SiteFontPairSpec,
  SitePaletteSpec,
  SiteRadiusTierSpec,
  SiteScalePresetSpec,
} from './theme-catalog.js';
export {
  HEADING_GROUPS,
  HEADING_PRESETS,
  SCROLL_TRANSITIONS,
  SITE_BUTTON_KITS,
  SITE_FONT_PAIRS,
  SITE_PALETTES,
  SITE_RADIUS_TIERS,
  SITE_SCALE_PRESETS,
  SURFACE_SEAMS,
  SURFACE_SPACINGS,
  SURFACE_TONES,
  SURFACE_WIDTHS,
  buildThemeTokensCss,
  renderHeadingLockupHtml,
  renderHeadingThumbnailSvg,
} from './theme-catalog.js';
export {
  assembleItemCaption,
  assembleItemExifLine,
  renderRichTextHtml,
  sanitizeRichTextHtml,
} from './block-render.js';

// ---- 站点私有自定义板块与轻量脚本安全围栏（ADR-0093 / D-280、D-281）----

export type {
  ProjectBlockCatalogEntry,
  ProjectBlockLoadOptions,
  ProjectBlocksCatalog,
  ProjectLoadedBlock,
} from './project-block-load.js';
export {
  loadProjectBlock,
  loadProjectBlockVariants,
  loadProjectBlocksCatalog,
  projectBlockResourceView,
} from './project-block-load.js';
export type { ScriptGuardReason, ScriptGuardResult, ScriptGuardViolation } from './script-guard.js';
export { MAX_CUSTOM_BLOCK_SCRIPT_BYTES, validateCustomBlockScript } from './script-guard.js';

// ---- Track 1E: 静态板块索引、主题令牌快照与 CSS 行号级作用域审计（ADR-0112）----

import catalogIndexJson from './catalog-index.generated.json' with { type: 'json' };

export interface CatalogIndexFamily {
  readonly id: string;
  readonly version: string;
  readonly digest: string;
  readonly name: Readonly<Record<string, string>>;
  readonly blockCount: number;
}

export interface CatalogIndexCategory {
  readonly category: string;
  readonly count: number;
  readonly families: readonly string[];
  readonly pageKinds: readonly string[];
}

export interface CatalogIndexBlock {
  readonly familyId: string;
  readonly blockId: string;
  readonly version: string;
  readonly category: string;
  readonly pageKinds: readonly string[];
  readonly name: Readonly<Record<string, string>>;
  readonly description?: Readonly<Record<string, string>>;
  readonly variantCount: number;
  readonly variantIds: readonly string[];
  readonly hasScript: boolean;
  readonly photoCountRange: readonly [number, number] | null;
  readonly orientationAffinity: 'any' | 'landscape' | 'portrait' | 'square' | 'wide';
  readonly density: 'airy' | 'balanced' | 'dense';
  readonly moodTags: readonly string[];
}

export interface CatalogIndex {
  readonly version: number;
  readonly totalFamilies: number;
  readonly totalBlocks: number;
  readonly families: readonly CatalogIndexFamily[];
  readonly categories: readonly CatalogIndexCategory[];
  readonly blocks: readonly CatalogIndexBlock[];
}

export const OFFICIAL_CATALOG_INDEX: CatalogIndex = catalogIndexJson as CatalogIndex;

export function getOfficialCatalogIndex(): CatalogIndex {
  return OFFICIAL_CATALOG_INDEX;
}

export type { FamilyTokensSnapshotInput, ThemeTokensSnapshot } from './theme-tokens-snapshot.js';
export { buildThemeTokensSnapshot } from './theme-tokens-snapshot.js';
export type {
  InspectCssScopeOptions,
  ScopeCssDiagnostic,
  ScopeCssDiagnosticReason,
  ScopeCssInspectionResult,
  ScopeCssOptions,
  ScopedCss,
} from './scope-css.js';
export { inspectCssScope, scopeCss } from './scope-css.js';
export type { ScannedHtmlTag } from './prototype-sanitize.js';
export {
  sanitizePrototypeCss,
  sanitizePrototypeFragmentHtml,
  scanPrototypeHtmlTags,
} from './prototype-sanitize.js';
export { decodeCssEscapes } from './css-values.js';
