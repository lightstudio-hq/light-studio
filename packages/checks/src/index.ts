/**
 * @psb/checks —— 12 条检查规则（CHK-01～CHK-12）的纯函数实现。
 *
 * 契约：docs/specs/checks.md（12 条 v1 规则及 W16 增补）、docs/specs/diagnostics.md（62 条 code）。
 *
 * 三条设计约束：
 * 1. 规则只输出 `{ code, severity, params, target }`，不拼成品句子，也不决定「拦不拦」。
 * 2. 纯函数：无 I/O、无时间、无随机数；同样的输入永远得到同样的输出。
 * 3. 单文件：packages/.dependency-cruiser.js 的 no-relative-path-out-of-workspace 会拦截
 *    包内相对 import（根配置冻结），所以 code 表、快照类型与规则都放在本文件内。
 *    code 表是 docs/specs/diagnostics.md §6 的镜像，tests/unit/checks/codes.test.ts 会逐条比对。
 */

import type {
  Diagnostic,
  DiagnosticCategory,
  DiagnosticCode,
  DiagnosticCodeSpec,
  DiagnosticParamValue,
  DiagnosticTarget,
  DiagnosticTargetKind,
  ResolvedPageBlocks,
} from '@psb/core-schema';
import { DIAGNOSTIC_CODES, RESERVED_ADDRESSES } from '@psb/core-schema';

// 跨包形状的唯一来源是 core-schema（D-052）；这里只 re-export 保持 checks 公开面不变。
export type {
  Diagnostic,
  DiagnosticCategory,
  DiagnosticCode,
  DiagnosticCodeSpec,
  DiagnosticTarget,
  Severity,
} from '@psb/core-schema';
export { DIAGNOSTIC_CODES };

/** 检查时机表（checks.md §7）：保存 / 关系 / 源码 / 发布。 */
export type CheckStage = DiagnosticCategory;

/** 诊断目标种类；形状与取值由 core-schema 的 DiagnosticTarget 定义。 */
export type TargetKind = DiagnosticTargetKind;

/** 允许进 params 的机器值（diagnostics.md §4.2、§5）。 */
export type ParamValue = DiagnosticParamValue;

export type DiagnosticParams = Readonly<Record<string, ParamValue>>;

const SPEC_BY_CODE: ReadonlyMap<string, DiagnosticCodeSpec> = new Map(
  DIAGNOSTIC_CODES.map((spec): [string, DiagnosticCodeSpec] => [spec.code, spec]),
);

export function isDiagnosticCode(value: string): value is DiagnosticCode {
  return SPEC_BY_CODE.has(value);
}

export function getDiagnosticSpec(code: DiagnosticCode): DiagnosticCodeSpec {
  const spec = SPEC_BY_CODE.get(code);
  if (spec === undefined) {
    throw new Error(`unknown diagnostic code: ${code}`);
  }
  return spec;
}

/**
 * 每条 code 的 params 结构（compile-time 约束）。
 * 与 CODE_TABLE.params 的键集合由 emit() 在运行时对账，防止两处漂移。
 */
export interface DiagnosticParamsMap {
  'address.invalid_chars': {
    readonly locale: string;
    readonly entityId: string;
    readonly slug: string;
    readonly char: string;
  };
  'address.too_long': { readonly slug: string; readonly length: number; readonly max: number };
  'address.duplicate': {
    readonly locale: string;
    readonly slug: string;
    readonly count: number;
    readonly ids: string;
  };
  'address.reserved_word': { readonly slug: string; readonly reserved: string };
  'address.parent_prefix_mismatch': {
    readonly locale: string;
    readonly pageId: string;
    readonly slug: string;
    readonly parentSlug: string;
  };
  'media.missing_original': {
    readonly assetId: string;
    readonly path: string;
    readonly reason: string;
  };
  'media.sha256_mismatch': {
    readonly assetId: string;
    readonly expected: string;
    readonly actual: string;
  };
  'media.duplicate_suspected': {
    readonly assetId: string;
    readonly candidateId: string;
    readonly width: number;
    readonly height: number;
  };
  'media.delete_blocked_by_reference': {
    readonly assetId: string;
    readonly count: number;
    readonly ids: string;
  };
  'work.title_too_long': {
    readonly entityKind: string;
    readonly entityId: string;
    readonly length: number;
    readonly max: number;
  };
  'work.single_asset_conflict': {
    readonly assetId: string;
    readonly count: number;
    readonly workIds: string;
  };
  'work.series_single_member': { readonly workId: string; readonly memberCount: number };
  'work.cover_not_in_members': { readonly workId: string; readonly coverAssetId: string };
  'work.missing_asset': {
    readonly workId: string;
    readonly assetId: string;
    readonly field: string;
  };
  'work.missing': { readonly workId: string; readonly field: string };
  'collection.delete_blocked_by_page': {
    readonly collectionId: string;
    readonly count: number;
    readonly ids: string;
  };
  'collection.has_children': {
    readonly collectionId: string;
    readonly count: number;
    readonly ids: string;
  };
  'collection.cycle': {
    readonly collectionId: string;
    readonly count: number;
    readonly ids: string;
  };
  'page.detail_preset_multiple': { readonly count: number; readonly ids: string };
  'page.module_follow_missing': {
    readonly pageId: string;
    readonly moduleIndex: number;
    readonly collectionId: string;
  };
  'page.catalog_target_missing': {
    readonly pageId: string;
    readonly moduleIndex: number;
    readonly entryIndex: number;
    readonly entryTitle: string;
  };
  'page.nav_missing_page': { readonly navIndex: number; readonly pageId: string };
  'page.nav_missing_translation': {
    readonly navIndex: number;
    readonly locale: string;
    readonly pageId: string;
  };
  'project.schema_too_new': { readonly found: number; readonly supported: number };
  'project.locale_not_declared': {
    readonly locale: string;
    readonly declared: string;
    readonly path: string;
  };
  'project.preset_missing': { readonly preset: string; readonly path: string };
  'build.stale': { readonly scopes: string; readonly manifestPath: string };
  'build.asset_hash_mismatch': {
    readonly path: string;
    readonly expected: string;
    readonly actual: string;
  };
  'build.link_policy_mixed': {
    readonly path: string;
    readonly count: number;
    readonly kind: string;
  };
  'build.withdrawn_in_sitemap': {
    readonly pageId: string;
    readonly slug: string;
    readonly reason: string;
  };
  'git.lock_conflict': {
    readonly lockPath: string;
    readonly pid: number;
    readonly holder: string;
  };
  'check.result_stale': {
    readonly checkId: string;
    readonly ruleId: string;
    readonly scopes: string;
  };
  'check.rule_crashed': {
    readonly ruleId: string;
    readonly stage: string;
    readonly errorKind: string;
  };
  'template.missing_manifest': { readonly templateId: string; readonly path: string };
  'template.invalid_json': {
    readonly path: string;
    readonly line: number;
    readonly reason: string;
  };
  'template.duplicate_id': { readonly templateId: string; readonly directoryName: string };
  'template.contract_mismatch': {
    readonly templateId: string;
    readonly found: number;
    readonly supported: number;
  };
  'template.slot_unknown': {
    readonly templateId: string;
    readonly slot: string;
    readonly location: string;
  };
  'template.slot_duplicate': {
    readonly templateId: string;
    readonly slot: string;
    readonly location: string;
  };
  'template.module_not_accepted': {
    readonly templateId: string;
    readonly slot: string;
    readonly moduleType: string;
    readonly pageId: string;
  };
  'template.missing_layout': { readonly templateId: string; readonly pageKind: string };
  'template.token_unknown': { readonly templateId: string; readonly token: string };
  'template.style_missing': { readonly templateId: string; readonly path: string };
  'template.important_override': {
    readonly templateId: string;
    readonly selector: string;
    readonly property: string;
  };
  'template.style_budget': {
    readonly templateId: string;
    readonly bytes: number;
    readonly budget: number;
  };
  'template.color_literal': {
    readonly templateId: string;
    readonly path: string;
    readonly line: number;
    readonly literal: string;
  };
  'template.breakpoint_unknown': {
    readonly templateId: string;
    readonly path: string;
    readonly breakpoint: string;
  };
  'template.renderer_timeout': {
    readonly templateId: string;
    readonly ms: number;
    readonly scope: string;
  };
  'template.renderer_escape': { readonly templateId: string; readonly capability: string };
  'template.renderer_invalid': { readonly templateId: string; readonly reason: string };
  'block.invalid_manifest': {
    readonly blockId: string;
    readonly field: string;
    readonly reason: string;
  };
  'block.resource_invalid': {
    readonly blockId: string;
    readonly resource: string;
    readonly reason: string;
  };
  'block.version_unsupported': {
    readonly blockId: string;
    readonly found: number;
    readonly supported: number;
  };
  'block.adaptation_unsupported': {
    readonly blockId: string;
    readonly resource: string;
    readonly reason: string;
  };
  'block.incompatible': { readonly blockId: string; readonly reason: string };
  'block.params_invalid': {
    readonly blockId: string;
    readonly field: string;
    readonly reason: string;
  };
  'block.binding_missing': {
    readonly blockId: string;
    readonly inputName: string;
    readonly entityId: string;
    readonly kind: string;
  };
  'block.content_insufficient': {
    readonly blockId: string;
    readonly inputName: string;
    readonly actual: number;
    readonly min: number;
  };
  'block.empty': {
    readonly blockId: string;
    readonly inputName: string;
    readonly mode: string;
  };
  'block.overflow': {
    readonly blockId: string;
    readonly inputName: string;
    readonly actual: number;
    readonly max: number;
  };
  'block.fallback_unconfirmed': {
    readonly blockId: string;
    readonly inputName: string;
    readonly reason: string;
  };
  'migration.edit_conflict': {
    readonly migrationId: string;
    readonly actualSha256: string;
  };
}

/**
 * 唯一的诊断构造入口：severity 来自 code 表，参数键集合与 target 种类都会被校验。
 * 参数不合法是编程错误（不是用户数据错误），直接抛错，避免把错 code 写进快照。
 */
export function emit<C extends DiagnosticCode>(
  code: C,
  params: DiagnosticParamsMap[C],
  target: DiagnosticTarget,
): Diagnostic {
  const spec = getDiagnosticSpec(code);
  const expectedKeys = [...spec.params].sort();
  const actualKeys = Object.keys(params).sort();
  const keysMatch =
    expectedKeys.length === actualKeys.length &&
    expectedKeys.every((key, index) => key === actualKeys[index]);
  if (!keysMatch) {
    throw new Error(`diagnostic params mismatch for ${code}`);
  }
  if (!spec.targets.includes(target.kind)) {
    throw new Error(`diagnostic target kind mismatch for ${code}`);
  }
  return { code, severity: spec.severity, params, target };
}

// ---------------------------------------------------------------------------
// 项目快照（只读输入）
//
// 契约字段来自 packages.md §5.6 的 CheckInput；因为 core-schema / templates 还没有类型，
// 这里先声明结构等价的最小投影。字段缺失 = 该级规则跳过，不猜测文件系统事实。
// ---------------------------------------------------------------------------

export type LocalizedText = Readonly<Record<string, string>>;

/** locale → (实体 id → slug)。 */
export type AddressBook = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface ProjectSiteSnapshot {
  readonly name?: string;
  readonly author?: string;
  readonly sourceLocale: string;
  readonly locales: readonly string[];
  readonly preset: string;
}

export interface NavigationSnapshot {
  readonly pageId: string;
  readonly label?: LocalizedText;
  readonly order?: number;
  /** checks.md 提到的 nav 级地址覆盖；data-model 尚无该字段，缺省回退到页面地址。 */
  readonly slug?: LocalizedText;
}

export interface PresetStateSnapshot {
  readonly exists: boolean;
  readonly hasManifest: boolean;
}

/** 模板目录里出现、但 project.json 没有声明的语言。 */
export interface ObservedLocaleSnapshot {
  readonly locale: string;
  readonly path: string;
}

export interface ProjectSnapshot {
  readonly schemaVersion: number;
  readonly supportedSchemaVersion?: number;
  readonly site: ProjectSiteSnapshot;
  readonly addresses: AddressBook;
  readonly navigation?: readonly NavigationSnapshot[];
  readonly presetState?: PresetStateSnapshot;
  readonly observedLocales?: readonly ObservedLocaleSnapshot[];
}

export interface AssetFileFacts {
  readonly exists: boolean;
  readonly readable?: boolean;
  readonly sha256?: string;
  readonly bytes?: number;
}

export interface AssetExifSnapshot {
  readonly capturedAt?: string | null;
  readonly camera?: string | null;
}

export interface AssetSnapshot {
  readonly id: string;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly title: string;
  readonly titleLocalized?: LocalizedText;
  /** 相对项目根的原图路径（用于报告「原图不见了」）。 */
  readonly originalPath: string;
  readonly exif?: AssetExifSnapshot;
  /** 原图探测事实；缺省表示调用方没有做这项探测。 */
  readonly file?: AssetFileFacts;
}

interface WorkBaseSnapshot {
  readonly id: string;
  readonly title: string;
  readonly titleLocalized?: LocalizedText;
  readonly createdAt?: string;
}

export interface SingleWorkSnapshot extends WorkBaseSnapshot {
  readonly kind: 'single';
  readonly assetId: string;
}

export interface SeriesWorkSnapshot extends WorkBaseSnapshot {
  readonly kind: 'series';
  readonly members: readonly string[];
  readonly coverAssetId: string | null;
  /** assetId → 现场备注。 */
  readonly sceneNotes?: Readonly<Record<string, string>>;
  /** assetId → 多语言现场备注。 */
  readonly sceneNotesLocalized?: Readonly<Record<string, LocalizedText>>;
}

export type WorkSnapshot = SingleWorkSnapshot | SeriesWorkSnapshot;

export interface CollectionSnapshot {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly nameLocalized?: LocalizedText;
  readonly order?: number;
  readonly workIds?: readonly string[];
}

export interface PageTargetSnapshot {
  readonly kind: 'page';
  readonly pageId: string;
}

export interface SectionTargetSnapshot {
  readonly kind: 'section';
  readonly index: number;
}

export interface MissingTargetSnapshot {
  readonly kind: 'missing';
}

export type CatalogTargetSnapshot =
  PageTargetSnapshot | SectionTargetSnapshot | MissingTargetSnapshot;

export interface CatalogEntrySnapshot {
  readonly title: string;
  readonly target: CatalogTargetSnapshot;
}

export interface FollowSourceSnapshot {
  readonly mode: 'follow';
  readonly collectionId: string;
  readonly includeDescendants?: boolean;
}

export interface FixedSourceSnapshot {
  readonly mode: 'fixed';
  readonly workIds: readonly string[];
}

export type GallerySourceSnapshot = FollowSourceSnapshot | FixedSourceSnapshot;

export interface CatalogModuleSnapshot {
  readonly type: 'catalog';
  readonly entries: readonly CatalogEntrySnapshot[];
}

export interface SectionModuleSnapshot {
  readonly type: 'section';
  readonly title: string;
  readonly source: GallerySourceSnapshot;
}

export interface GalleryModuleSnapshot {
  readonly type: 'gallery';
  readonly title: string;
  readonly source: GallerySourceSnapshot;
}

export type ModuleSnapshot = CatalogModuleSnapshot | SectionModuleSnapshot | GalleryModuleSnapshot;

export type PageKind = 'home' | 'about' | 'gallery' | 'detail-preset' | 'custom';

export interface PageSnapshot {
  readonly id: string;
  readonly kind: PageKind;
  readonly parentId: string | null;
  readonly title: string;
  readonly titleLocalized?: LocalizedText;
  readonly modules: readonly ModuleSnapshot[];
  readonly inNavigation?: boolean;
  readonly order?: number;
}

export interface DeletionSnapshot {
  readonly kind: 'asset' | 'collection';
  readonly id: string;
}

export interface LockFactsSnapshot {
  readonly lockPath: string;
  readonly pid: number;
  readonly holder: string;
}

export interface ExternalFacts {
  readonly gitClean?: boolean;
  readonly originalsVerified?: boolean;
  /** 调用方读到 `.lock` 时的持锁事实；只在 CHK-11 里如实转述。 */
  readonly lock?: LockFactsSnapshot;
}

export interface TemplateSlotSnapshot {
  readonly name: string;
  readonly accepts: readonly string[];
}

export interface TemplateLayoutSnapshot {
  readonly kind: string;
  readonly slots: readonly string[];
}

export interface TemplateStyleFileSnapshot {
  readonly path: string;
  readonly exists: boolean;
}

export interface ImportantOverrideSnapshot {
  readonly selector: string;
  readonly property: string;
}

export interface ColorLiteralSnapshot {
  readonly path: string;
  readonly line: number;
  readonly literal: string;
}

export interface BreakpointSnapshot {
  readonly path: string;
  readonly breakpoint: number;
}

export interface TemplateStyleFindingsSnapshot {
  readonly importantOverrides?: readonly ImportantOverrideSnapshot[];
  readonly totalBytes?: number;
  readonly colorLiterals?: readonly ColorLiteralSnapshot[];
  readonly breakpoints?: readonly BreakpointSnapshot[];
  /** bundle.styles 里没有被任何 layout.uses 引用到的样式文件。 */
  readonly unreferencedStyles?: readonly string[];
}

export interface TemplateRendererFindingsSnapshot {
  readonly timeouts?: readonly { readonly ms: number; readonly scope: string }[];
  readonly escapes?: readonly { readonly capability: string }[];
}

/** 模板已读到时的结构投影（style/renderer 发现来自 templates.scanStyles/scanRenderer）。 */
export interface TemplateBundleSnapshot {
  readonly directoryName: string;
  readonly templateId: string;
  readonly contractVersion: number;
  readonly slots: readonly TemplateSlotSnapshot[];
  readonly accepts: readonly string[];
  readonly layouts: readonly TemplateLayoutSnapshot[];
  readonly tokens: readonly string[];
  readonly styles: readonly TemplateStyleFileSnapshot[];
  readonly styleFindings?: TemplateStyleFindingsSnapshot;
  readonly rendererFindings?: TemplateRendererFindingsSnapshot;
}

/** 模板读不到时，loadTemplate 已经产出的诊断原样带回。 */
export interface TemplateMissingSnapshot {
  readonly missing: readonly Diagnostic[];
}

export type TemplateSnapshot = TemplateBundleSnapshot | TemplateMissingSnapshot;

export interface ArtifactFileFacts {
  readonly path: string;
  readonly exists: boolean;
  readonly sha256?: string;
  readonly bytes?: number;
}

export interface ArtifactPageSnapshot {
  /** dist 相对路径。 */
  readonly path: string;
  readonly pageId: string;
  readonly slug: string;
  readonly address: string | null;
  readonly indexable: boolean;
  readonly sha256?: string;
  readonly links: readonly string[];
}

export interface ArtifactAssetSnapshot {
  readonly assetId: string;
  readonly path: string;
  readonly sha256: string;
}

export interface ArtifactHistorySnapshot {
  readonly pageId: string;
  readonly slug: string;
  readonly address: string;
  readonly indexable: boolean;
  readonly hasMetaRefresh: boolean;
  readonly hasJsRedirect: boolean;
  readonly withdrawn: boolean;
  readonly internalHrefs: readonly string[];
}

export interface ScopeHashes {
  readonly content?: string;
  readonly assets?: string;
  readonly project?: string;
  readonly templates?: string;
  readonly theme?: string;
  readonly renderer?: string;
}

/** 发布级 facts：dist 探测结果，由 build 包/调用方装配。 */
export interface ArtifactSnapshot {
  readonly distDir?: string;
  readonly basePath?: string;
  readonly locale: string;
  readonly files: readonly ArtifactFileFacts[];
  readonly pages: readonly ArtifactPageSnapshot[];
  readonly assets: readonly ArtifactAssetSnapshot[];
  readonly sitemapLocs: readonly string[];
  readonly history?: readonly ArtifactHistorySnapshot[];
  readonly currentScopes?: ScopeHashes;
  readonly manifestScopes?: ScopeHashes;
  readonly manifestPath?: string;
}

export interface CheckInput {
  readonly blockPages?: readonly ResolvedPageBlocks[];
  readonly blockDiagnostics?: readonly Diagnostic[];
  readonly project: ProjectSnapshot;
  readonly works: readonly WorkSnapshot[];
  readonly pages: readonly PageSnapshot[];
  readonly assets: readonly AssetSnapshot[];
  readonly collections: readonly CollectionSnapshot[];
  readonly templates: TemplateSnapshot;
  readonly tokenNames: readonly string[];
  readonly external: ExternalFacts;
  readonly renderContractVersion?: number;
  readonly deletion?: DeletionSnapshot;
  readonly artifact?: ArtifactSnapshot;
}

export { checkBlockContent } from './block-content.js';
export { checkBlockDeletion } from './block-references.js';
export type { BlockDeletion } from './block-references.js';
export { checkBlockEditorialReadiness, detectConsecutiveHeadings } from './block-headings.js';
export type {
  BlockEditorialAdvisory,
  ConsecutiveHeadingAdvisory,
  EditorialItemHint,
} from './block-headings.js';

// ---------------------------------------------------------------------------
// 常量（与契约阈值一致）
// ---------------------------------------------------------------------------

export const LIMITS = {
  slugMaxGraphemes: 60,
  titleMaxGraphemes: 20,
  templateIdMaxLength: 40,
  styleBudgetBytes: 204_800,
} as const;

const SLUG_CHARACTER = /^[a-z0-9-]$/;
const SLUG_SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEMPLATE_ID = /^[a-z][a-z0-9-]*$/;

/** template-contract §6.1：10 个插槽的封闭集。 */
const SLOT_NAMES: readonly string[] = [
  'site.header',
  'site.nav',
  'page.hero',
  'page.body',
  'page.aside',
  'page.footer',
  'detail.meta',
  'detail.gallery',
  'list.item',
  'list.empty',
];

const MODULE_TYPES: readonly string[] = ['catalog', 'section', 'gallery'];

/** template-contract §3 的 layouts 键，与 Page.kind 同名（含 detail-preset）。 */
const TEMPLATE_LAYOUT_KINDS: readonly string[] = [
  'home',
  'about',
  'gallery',
  'custom',
  'detail-preset',
];

const BREAKPOINTS: readonly number[] = [480, 767, 1120, 1600];

// ---------------------------------------------------------------------------
// 纯工具
// ---------------------------------------------------------------------------

const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh', { granularity: 'grapheme' });

/** 按字素簇计数（emoji / 组合字符算一个）。 */
export function graphemeCount(text: string): number {
  return Array.from(GRAPHEME_SEGMENTER.segment(text)).length;
}

function compareText(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareText);
}

/** §6 表格统一用 ids: string（逗号分隔）；排序保证同一集合的输出稳定。 */
function joinIds(values: readonly string[]): string {
  return uniqueSorted(values).join(',');
}

function localizedValue(text: LocalizedText | undefined, locale: string): string | undefined {
  if (text === undefined) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(text, locale) ? text[locale] : undefined;
}

function baseName(value: string): string {
  const parts = value.replace(/\\/g, '/').split('/');
  const filtered = parts.filter((part) => part.length > 0);
  return filtered[filtered.length - 1] ?? '';
}

interface SlugInspection {
  readonly invalidChar?: string;
}

/** 校验单段 slug；子页地址允许 `parent/child`，逐段校验。 */
function inspectSlug(slug: string): SlugInspection {
  const segments = slug.split('/');
  for (const segment of segments) {
    for (const character of segment) {
      if (!SLUG_CHARACTER.test(character)) {
        return { invalidChar: character };
      }
    }
  }
  for (const segment of segments) {
    if (segment.length === 0) {
      return { invalidChar: '/' };
    }
    if (!SLUG_SEGMENT.test(segment)) {
      return { invalidChar: '-' };
    }
  }
  return {};
}

interface AddressUse {
  readonly locale: string;
  readonly slug: string;
  readonly ownerId: string;
  readonly pageId: string | null;
}

/** 收集所有生效的地址：project.addresses 为主，nav 显式覆盖为辅。 */
function collectAddressUses(
  input: CheckInput,
  pagesById: ReadonlyMap<string, PageSnapshot>,
): AddressUse[] {
  const uses: AddressUse[] = [];
  const locales = Object.keys(input.project.addresses).sort(compareText);
  for (const locale of locales) {
    const entries = input.project.addresses[locale];
    if (entries === undefined) {
      continue;
    }
    const entityIds = Object.keys(entries).sort(compareText);
    for (const entityId of entityIds) {
      const slug = entries[entityId];
      if (slug === undefined) {
        continue;
      }
      uses.push({
        locale,
        slug,
        ownerId: entityId,
        pageId: pagesById.has(entityId) ? entityId : null,
      });
    }
  }
  const navigation = input.project.navigation ?? [];
  for (let index = 0; index < navigation.length; index += 1) {
    const item = navigation[index];
    if (item === undefined || item.slug === undefined) {
      continue;
    }
    const localesWithSlug = Object.keys(item.slug).sort(compareText);
    for (const locale of localesWithSlug) {
      const slug = item.slug[locale];
      if (slug === undefined) {
        continue;
      }
      if (input.project.addresses[locale]?.[item.pageId] === slug) {
        continue;
      }
      uses.push({
        locale,
        slug,
        ownerId: item.pageId,
        pageId: pagesById.has(item.pageId) ? item.pageId : null,
      });
    }
  }
  return uses;
}

// ---------------------------------------------------------------------------
// 保存级（CHK-01～CHK-05）
// ---------------------------------------------------------------------------

/**
 * CHK-01：slug 格式（字符集、连续/首尾连字符）、保留字（ADR-0010 §2 的 12 个路由词）、子页前缀。
 * 首页（`kind === 'home'`）的地址不是用户可选的自定义 slug，由产物路径固定为 `index`
 * （`pageArtifactPath`，D-030 / D-079），因此保留字对它豁免（ADR-0019 / D-085）。
 */
function checkAddressValidity(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const pagesById = new Map(input.pages.map((page) => [page.id, page] as const));
  const reserved = new Set(RESERVED_ADDRESSES.map((word) => word.toLowerCase()));
  for (const use of collectAddressUses(input, pagesById)) {
    const target: DiagnosticTarget = { kind: 'address', id: `${use.locale}:${use.slug}` };
    const inspection = inspectSlug(use.slug);
    if (inspection.invalidChar !== undefined) {
      diagnostics.push(
        emit(
          'address.invalid_chars',
          {
            locale: use.locale,
            entityId: use.ownerId,
            slug: use.slug,
            char: inspection.invalidChar,
          },
          target,
        ),
      );
      continue;
    }
    const owner = use.pageId === null ? undefined : pagesById.get(use.pageId);
    const lowerSlug = use.slug.toLowerCase();
    if (reserved.has(lowerSlug) && !(owner?.kind === 'home' && lowerSlug === 'index')) {
      diagnostics.push(
        emit('address.reserved_word', { slug: use.slug, reserved: use.slug }, target),
      );
    }
    if (use.pageId !== null) {
      const page = pagesById.get(use.pageId);
      if (page !== undefined && page.parentId !== null) {
        const parentSlug = input.project.addresses[use.locale]?.[page.parentId];
        if (parentSlug !== undefined && !use.slug.startsWith(`${parentSlug}/`)) {
          diagnostics.push(
            emit(
              'address.parent_prefix_mismatch',
              {
                locale: use.locale,
                pageId: page.id,
                slug: use.slug,
                parentSlug,
              },
              { kind: 'page', id: page.id },
            ),
          );
        }
      }
    }
  }
  return diagnostics;
}

/** CHK-02：slug 字素数 ≤ 60。 */
function checkAddressLength(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const pagesById = new Map(input.pages.map((page) => [page.id, page] as const));
  for (const use of collectAddressUses(input, pagesById)) {
    const length = graphemeCount(use.slug);
    if (length > LIMITS.slugMaxGraphemes) {
      diagnostics.push(
        emit(
          'address.too_long',
          { slug: use.slug, length, max: LIMITS.slugMaxGraphemes },
          { kind: 'address', id: `${use.locale}:${use.slug}` },
        ),
      );
    }
  }
  return diagnostics;
}

interface AddressGroup {
  readonly locale: string;
  readonly slug: string;
  readonly owners: Set<string>;
}

/** CHK-03：同一语言下 slug 被两个及以上实体占用。 */
function checkAddressDuplicates(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const pagesById = new Map(input.pages.map((page) => [page.id, page] as const));
  const groups = new Map<string, AddressGroup>();
  for (const use of collectAddressUses(input, pagesById)) {
    const key = `${use.locale}\u0000${use.slug}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { locale: use.locale, slug: use.slug, owners: new Set([use.ownerId]) });
    } else {
      group.owners.add(use.ownerId);
    }
  }
  const keys = [...groups.keys()].sort(compareText);
  for (const key of keys) {
    const group = groups.get(key);
    if (group === undefined || group.owners.size < 2) {
      continue;
    }
    diagnostics.push(
      emit(
        'address.duplicate',
        {
          locale: group.locale,
          slug: group.slug,
          count: group.owners.size,
          ids: joinIds([...group.owners]),
        },
        { kind: 'address', id: `${group.locale}:${group.slug}` },
      ),
    );
  }
  return diagnostics;
}

/** CHK-04：标题字素数 ≤ 20（work / asset / collection / page，含非空多语言译名）。 */
function checkTitleLength(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const checkOne = (
    entityKind: 'work' | 'asset' | 'collection' | 'page',
    entityId: string,
    title: string,
  ): void => {
    const length = graphemeCount(title);
    if (length > LIMITS.titleMaxGraphemes) {
      diagnostics.push(
        emit(
          'work.title_too_long',
          { entityKind, entityId, length, max: LIMITS.titleMaxGraphemes },
          { kind: entityKind, id: entityId },
        ),
      );
    }
  };
  const checkLocalized = (
    entityKind: 'work' | 'asset' | 'collection' | 'page',
    entityId: string,
    localized: LocalizedText | undefined,
  ): void => {
    if (localized === undefined) {
      return;
    }
    const locales = Object.keys(localized).sort(compareText);
    for (const locale of locales) {
      const value = localized[locale];
      if (typeof value !== 'string' || value.trim().length === 0) {
        continue;
      }
      if (locale === input.project.site.sourceLocale) {
        const primaryMatch =
          entityKind === 'work'
            ? input.works.find((item) => item.id === entityId)?.title
            : entityKind === 'asset'
              ? input.assets.find((item) => item.id === entityId)?.title
              : entityKind === 'collection'
                ? input.collections.find((item) => item.id === entityId)?.name
                : input.pages.find((item) => item.id === entityId)?.title;
        if (primaryMatch === value) {
          continue;
        }
      }
      checkOne(entityKind, entityId, value);
    }
  };
  for (const work of input.works) {
    checkOne('work', work.id, work.title);
    checkLocalized('work', work.id, work.titleLocalized);
  }
  for (const asset of input.assets) {
    checkOne('asset', asset.id, asset.title);
    checkLocalized('asset', asset.id, asset.titleLocalized);
  }
  for (const collection of input.collections) {
    checkOne('collection', collection.id, collection.name);
    checkLocalized('collection', collection.id, collection.nameLocalized);
  }
  for (const page of input.pages) {
    checkOne('page', page.id, page.title);
    checkLocalized('page', page.id, page.titleLocalized);
  }
  return diagnostics;
}

/** CHK-05：同一个 assetId 被 2 个及以上单幅作品引用。 */
function checkSingleAssetConflict(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const worksByAsset = new Map<string, string[]>();
  for (const work of input.works) {
    if (work.kind !== 'single') {
      continue;
    }
    const existing = worksByAsset.get(work.assetId);
    if (existing === undefined) {
      worksByAsset.set(work.assetId, [work.id]);
    } else {
      existing.push(work.id);
    }
  }
  const assetIds = [...worksByAsset.keys()].sort(compareText);
  for (const assetId of assetIds) {
    const workIds = worksByAsset.get(assetId);
    if (workIds === undefined || workIds.length < 2) {
      continue;
    }
    diagnostics.push(
      emit(
        'work.single_asset_conflict',
        { assetId, count: workIds.length, workIds: joinIds(workIds) },
        { kind: 'asset', id: assetId },
      ),
    );
  }
  return diagnostics;
}

// ---------------------------------------------------------------------------
// 关系级（CHK-06～CHK-09）
// ---------------------------------------------------------------------------

/** CHK-06：原图缺失 / 不可读 / sha256 不符 / 疑似重复（提示）。 */
function checkMediaIntegrity(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const assets = [...input.assets].sort((left, right) => compareText(left.id, right.id));
  for (const asset of assets) {
    const file = asset.file;
    if (file === undefined) {
      continue;
    }
    if (!file.exists) {
      diagnostics.push(
        emit(
          'media.missing_original',
          { assetId: asset.id, path: asset.originalPath, reason: 'not_found' },
          { kind: 'asset', id: asset.id },
        ),
      );
      continue;
    }
    if (file.readable === false) {
      diagnostics.push(
        emit(
          'media.missing_original',
          { assetId: asset.id, path: asset.originalPath, reason: 'unreadable' },
          { kind: 'asset', id: asset.id },
        ),
      );
      continue;
    }
    if (file.sha256 !== undefined && file.sha256 !== asset.sha256) {
      diagnostics.push(
        emit(
          'media.sha256_mismatch',
          { assetId: asset.id, expected: asset.sha256, actual: file.sha256 },
          { kind: 'asset', id: asset.id },
        ),
      );
    }
  }

  // 尺寸 + 拍摄参数全等而 sha256 不同 → 疑似重复。两组都缺 EXIF 时不猜（噪声太大）。
  const groups = new Map<string, AssetSnapshot[]>();
  for (const asset of assets) {
    const capturedAt = asset.exif?.capturedAt ?? null;
    const camera = asset.exif?.camera ?? null;
    if (capturedAt === null && camera === null) {
      continue;
    }
    const key = [String(asset.width), String(asset.height), capturedAt ?? '', camera ?? ''].join(
      '\u0000',
    );
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [asset]);
    } else {
      group.push(asset);
    }
  }
  const keys = [...groups.keys()].sort(compareText);
  for (const key of keys) {
    const group = groups.get(key);
    if (group === undefined) {
      continue;
    }
    for (let left = 0; left < group.length; left += 1) {
      for (let right = left + 1; right < group.length; right += 1) {
        const first = group[left];
        const second = group[right];
        if (first === undefined || second === undefined || first.sha256 === second.sha256) {
          continue;
        }
        diagnostics.push(
          emit(
            'media.duplicate_suspected',
            {
              assetId: first.id,
              candidateId: second.id,
              width: first.width,
              height: first.height,
            },
            { kind: 'asset', id: first.id },
          ),
        );
      }
    }
  }
  return diagnostics;
}

/** CHK-07：删除前检查引用。 */
function checkDeletionSafety(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const deletion = input.deletion;
  if (deletion === undefined) {
    return diagnostics;
  }
  if (deletion.kind === 'asset') {
    const workIds: string[] = [];
    for (const work of input.works) {
      if (work.kind === 'single') {
        if (work.assetId === deletion.id) {
          workIds.push(work.id);
        }
        continue;
      }
      const citedByMembers = work.members.includes(deletion.id);
      const citedByCover = work.coverAssetId === deletion.id;
      const citedByNotes =
        (work.sceneNotes !== undefined &&
          Object.prototype.hasOwnProperty.call(work.sceneNotes, deletion.id)) ||
        (work.sceneNotesLocalized !== undefined &&
          Object.prototype.hasOwnProperty.call(work.sceneNotesLocalized, deletion.id));
      if (citedByMembers || citedByCover || citedByNotes) {
        workIds.push(work.id);
      }
    }
    if (workIds.length > 0) {
      diagnostics.push(
        emit(
          'media.delete_blocked_by_reference',
          { assetId: deletion.id, count: workIds.length, ids: joinIds(workIds) },
          { kind: 'asset', id: deletion.id },
        ),
      );
    }
    return diagnostics;
  }
  const pageIds: string[] = [];
  const seenPageIds = new Set<string>();
  for (const page of input.pages) {
    for (const module of page.modules) {
      if (
        (module.type === 'gallery' || module.type === 'section') &&
        module.source.mode === 'follow' &&
        module.source.collectionId === deletion.id &&
        !seenPageIds.has(page.id)
      ) {
        seenPageIds.add(page.id);
        pageIds.push(page.id);
      }
    }
  }
  if (pageIds.length > 0) {
    diagnostics.push(
      emit(
        'collection.delete_blocked_by_page',
        { collectionId: deletion.id, count: pageIds.length, ids: joinIds(pageIds) },
        { kind: 'collection', id: deletion.id },
      ),
    );
  }
  const childIds = input.collections
    .filter((collection) => collection.parentId === deletion.id)
    .map((collection) => collection.id);
  if (childIds.length > 0) {
    diagnostics.push(
      emit(
        'collection.has_children',
        { collectionId: deletion.id, count: childIds.length, ids: joinIds(childIds) },
        { kind: 'collection', id: deletion.id },
      ),
    );
  }
  return diagnostics;
}

/** CHK-08：作品引用的资产是否存在、封面是否在成员里、组照是否只剩一个成员。 */
function checkWorkIntegrity(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const assetIds = new Set(input.assets.map((asset) => asset.id));
  for (const work of input.works) {
    if (work.kind === 'single') {
      if (!assetIds.has(work.assetId)) {
        diagnostics.push(
          emit(
            'work.missing_asset',
            { workId: work.id, assetId: work.assetId, field: 'assetId' },
            { kind: 'work', id: work.id },
          ),
        );
      }
      continue;
    }
    const reported = new Set<string>();
    for (const memberId of work.members) {
      if (!assetIds.has(memberId) && !reported.has(memberId)) {
        reported.add(memberId);
        diagnostics.push(
          emit(
            'work.missing_asset',
            { workId: work.id, assetId: memberId, field: 'members' },
            { kind: 'work', id: work.id },
          ),
        );
      }
    }
    const noteKeys = [
      ...new Set([
        ...Object.keys(work.sceneNotes ?? {}),
        ...Object.keys(work.sceneNotesLocalized ?? {}),
      ]),
    ].sort(compareText);
    for (const noteKey of noteKeys) {
      if (!assetIds.has(noteKey) && !reported.has(noteKey)) {
        reported.add(noteKey);
        diagnostics.push(
          emit(
            'work.missing_asset',
            { workId: work.id, assetId: noteKey, field: 'sceneNotes' },
            { kind: 'work', id: work.id },
          ),
        );
      }
    }
    if (work.coverAssetId !== null) {
      if (!work.members.includes(work.coverAssetId)) {
        diagnostics.push(
          emit(
            'work.cover_not_in_members',
            { workId: work.id, coverAssetId: work.coverAssetId },
            { kind: 'work', id: work.id },
          ),
        );
      } else if (!assetIds.has(work.coverAssetId) && !reported.has(work.coverAssetId)) {
        reported.add(work.coverAssetId);
        diagnostics.push(
          emit(
            'work.missing_asset',
            { workId: work.id, assetId: work.coverAssetId, field: 'coverAssetId' },
            { kind: 'work', id: work.id },
          ),
        );
      }
    }
    if (work.members.length === 1) {
      diagnostics.push(
        emit(
          'work.series_single_member',
          { workId: work.id, memberCount: work.members.length },
          { kind: 'work', id: work.id },
        ),
      );
    }
  }
  return diagnostics;
}

/** CHK-09：follow 目标、detail-preset 唯一性、导航指向与翻译、catalog 目标。 */
function checkPageRelations(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const pagesById = new Map(input.pages.map((page) => [page.id, page] as const));
  const collectionIds = new Set(input.collections.map((collection) => collection.id));

  for (const page of input.pages) {
    for (let moduleIndex = 0; moduleIndex < page.modules.length; moduleIndex += 1) {
      const module = page.modules[moduleIndex];
      if (module === undefined) {
        continue;
      }
      const moduleTarget: DiagnosticTarget = {
        kind: 'module',
        id: `${page.id}#${moduleIndex}`,
      };
      if (module.type === 'catalog') {
        for (let entryIndex = 0; entryIndex < module.entries.length; entryIndex += 1) {
          const entry = module.entries[entryIndex];
          if (entry === undefined || entry.target.kind !== 'missing') {
            continue;
          }
          diagnostics.push(
            emit(
              'page.catalog_target_missing',
              { pageId: page.id, moduleIndex, entryIndex, entryTitle: entry.title },
              moduleTarget,
            ),
          );
        }
        continue;
      }
      if (module.source.mode === 'follow' && !collectionIds.has(module.source.collectionId)) {
        diagnostics.push(
          emit(
            'page.module_follow_missing',
            {
              pageId: page.id,
              moduleIndex,
              collectionId: module.source.collectionId,
            },
            moduleTarget,
          ),
        );
      }
    }
  }

  const detailPresetPages = input.pages.filter((page) => page.kind === 'detail-preset');
  if (detailPresetPages.length > 1) {
    const first = detailPresetPages[0];
    diagnostics.push(
      emit(
        'page.detail_preset_multiple',
        { count: detailPresetPages.length, ids: joinIds(detailPresetPages.map((page) => page.id)) },
        { kind: 'page', id: first === undefined ? '' : first.id },
      ),
    );
  }

  const navigation = input.project.navigation ?? [];
  const projectTarget: DiagnosticTarget = { kind: 'project', id: 'project.json' };
  const locales = [...new Set(input.project.site.locales)];
  for (let navIndex = 0; navIndex < navigation.length; navIndex += 1) {
    const item = navigation[navIndex];
    if (item === undefined) {
      continue;
    }
    if (!pagesById.has(item.pageId)) {
      diagnostics.push(
        emit('page.nav_missing_page', { navIndex, pageId: item.pageId }, projectTarget),
      );
      continue;
    }
    for (const locale of locales) {
      const address =
        localizedValue(item.slug, locale) ?? input.project.addresses[locale]?.[item.pageId];
      if (address === undefined) {
        diagnostics.push(
          emit(
            'page.nav_missing_translation',
            { navIndex, locale, pageId: item.pageId },
            projectTarget,
          ),
        );
      }
    }
  }
  return diagnostics;
}

// ---------------------------------------------------------------------------
// 源码级（CHK-10、CHK-11）
// ---------------------------------------------------------------------------

function uniq(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/**
 * CHK-10：模板能不能装。固定顺序、遇 error 即停：
 * 项目级（schema / locale / preset）→ 模板级（§11 的 1～14 步 + 渲染期发现）。
 */
function checkSourceContract(input: CheckInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const projectTarget: DiagnosticTarget = { kind: 'project', id: 'project.json' };
  const supported = input.project.supportedSchemaVersion ?? 1;
  if (input.project.schemaVersion > supported) {
    return [
      emit(
        'project.schema_too_new',
        { found: input.project.schemaVersion, supported },
        projectTarget,
      ),
    ];
  }

  const declaredLocales = input.project.site.locales;
  for (const observed of input.project.observedLocales ?? []) {
    if (!declaredLocales.includes(observed.locale)) {
      diagnostics.push(
        emit(
          'project.locale_not_declared',
          { locale: observed.locale, declared: joinIds(declaredLocales), path: observed.path },
          projectTarget,
        ),
      );
    }
  }

  const preset = input.project.site.preset;
  const presetState = input.project.presetState;
  if (presetState !== undefined && (!presetState.exists || !presetState.hasManifest)) {
    diagnostics.push(
      emit('project.preset_missing', { preset, path: `templates/${preset}` }, projectTarget),
    );
    return diagnostics;
  }

  const templates = input.templates;
  if (!('templateId' in templates)) {
    return [...diagnostics, ...templates.missing];
  }
  const bundle = templates;
  const templateId = bundle.templateId;
  const templateTarget: DiagnosticTarget = { kind: 'artifact', id: bundle.directoryName };

  const steps: readonly (() => void)[] = [
    // 1. 文件存在性：由 loadTemplate 的 missing 诊断承担（见上面的分支）。
    // 2. templateId 合法性与目录名一致。
    () => {
      if (!TEMPLATE_ID.test(templateId) || templateId.length > LIMITS.templateIdMaxLength) {
        diagnostics.push(
          emit(
            'template.duplicate_id',
            { templateId, directoryName: bundle.directoryName },
            templateTarget,
          ),
        );
        return;
      }
      if (baseName(bundle.directoryName) !== templateId) {
        diagnostics.push(
          emit(
            'template.duplicate_id',
            { templateId, directoryName: bundle.directoryName },
            templateTarget,
          ),
        );
      }
    },
    // 3. 内部契约版本与 renderer 一致。
    () => {
      const expected = input.renderContractVersion;
      if (expected !== undefined && bundle.contractVersion !== expected) {
        diagnostics.push(
          emit(
            'template.contract_mismatch',
            { templateId, found: bundle.contractVersion, supported: expected },
            templateTarget,
          ),
        );
      }
    },
    // 4. slots 名必须在六件清单内且不重复。
    () => {
      const seen = new Set<string>();
      for (let index = 0; index < bundle.slots.length; index += 1) {
        const slot = bundle.slots[index];
        if (slot === undefined) {
          continue;
        }
        const location = `slots[${index}].name`;
        if (!SLOT_NAMES.includes(slot.name)) {
          diagnostics.push(
            emit(
              'template.slot_unknown',
              { templateId, slot: slot.name, location },
              templateTarget,
            ),
          );
        } else if (seen.has(slot.name)) {
          diagnostics.push(
            emit(
              'template.slot_duplicate',
              { templateId, slot: slot.name, location },
              templateTarget,
            ),
          );
        }
        seen.add(slot.name);
      }
    },
    // 5. slots[].accepts 是模块类型的子集，且被 manifest.accepts 覆盖。
    () => {
      for (const slot of bundle.slots) {
        for (const moduleType of slot.accepts) {
          if (!MODULE_TYPES.includes(moduleType) || !bundle.accepts.includes(moduleType)) {
            diagnostics.push(
              emit(
                'template.module_not_accepted',
                { templateId, slot: slot.name, moduleType, pageId: '' },
                templateTarget,
              ),
            );
          }
        }
      }
      for (const moduleType of uniq(bundle.accepts)) {
        if (!MODULE_TYPES.includes(moduleType)) {
          diagnostics.push(
            emit(
              'template.module_not_accepted',
              { templateId, slot: '*', moduleType, pageId: '' },
              templateTarget,
            ),
          );
        }
      }
    },
    // 6. layouts 覆盖五种内置页型。
    () => {
      const layoutKinds = new Set(bundle.layouts.map((layout) => layout.kind));
      for (const pageKind of TEMPLATE_LAYOUT_KINDS) {
        if (!layoutKinds.has(pageKind)) {
          diagnostics.push(
            emit('template.missing_layout', { templateId, pageKind }, templateTarget),
          );
        }
      }
    },
    // 7. layouts[].slots 必须在 manifest.slots 里声明过。
    () => {
      const declared = new Set(bundle.slots.map((slot) => slot.name));
      for (const layout of bundle.layouts) {
        for (let index = 0; index < layout.slots.length; index += 1) {
          const slotName = layout.slots[index];
          if (slotName !== undefined && !declared.has(slotName)) {
            diagnostics.push(
              emit(
                'template.slot_unknown',
                {
                  templateId,
                  slot: slotName,
                  location: `layouts.${layout.kind}.slots[${index}]`,
                },
                templateTarget,
              ),
            );
          }
        }
      }
    },
    // 8. omit 机制：template-contract §8 说「语义同 slot_unknown」，但 §6.10 把
    //    template.slot_unknown 定为 error；冻结契约之间冲突，这里不做判断（见收工汇报）。
    // 9. tokens.allowed 必须都在 token 字典内。
    () => {
      for (const token of uniq(bundle.tokens)) {
        if (!input.tokenNames.includes(token)) {
          diagnostics.push(emit('template.token_unknown', { templateId, token }, templateTarget));
        }
      }
    },
    // 10. styles 文件存在，且每个文件都被某个 layout.uses 引用。
    () => {
      for (const style of bundle.styles) {
        if (!style.exists) {
          diagnostics.push(
            emit('template.style_missing', { templateId, path: style.path }, templateTarget),
          );
        }
      }
      for (const path of bundle.styleFindings?.unreferencedStyles ?? []) {
        diagnostics.push(emit('template.style_missing', { templateId, path }, templateTarget));
      }
    },
    // 11. !important 覆盖清单。
    () => {
      for (const override of bundle.styleFindings?.importantOverrides ?? []) {
        diagnostics.push(
          emit(
            'template.important_override',
            { templateId, selector: override.selector, property: override.property },
            templateTarget,
          ),
        );
      }
    },
    // 12. 样式预算 200 KiB。
    () => {
      const bytes = bundle.styleFindings?.totalBytes;
      if (bytes !== undefined && bytes > LIMITS.styleBudgetBytes) {
        diagnostics.push(
          emit(
            'template.style_budget',
            { templateId, bytes, budget: LIMITS.styleBudgetBytes },
            templateTarget,
          ),
        );
      }
    },
    // 13. 颜色字面量。
    () => {
      for (const literal of bundle.styleFindings?.colorLiterals ?? []) {
        diagnostics.push(
          emit(
            'template.color_literal',
            { templateId, path: literal.path, line: literal.line, literal: literal.literal },
            templateTarget,
          ),
        );
      }
    },
    // 14. 断点只允许 480 / 767 / 1120 / 1600。
    () => {
      for (const finding of bundle.styleFindings?.breakpoints ?? []) {
        if (!BREAKPOINTS.includes(finding.breakpoint)) {
          diagnostics.push(
            emit(
              'template.breakpoint_unknown',
              { templateId, path: finding.path, breakpoint: String(finding.breakpoint) },
              templateTarget,
            ),
          );
        }
      }
    },
    // 渲染期发现（module #4）：超时与能力越界。
    () => {
      for (const timeout of bundle.rendererFindings?.timeouts ?? []) {
        diagnostics.push(
          emit(
            'template.renderer_timeout',
            { templateId, ms: timeout.ms, scope: timeout.scope },
            templateTarget,
          ),
        );
      }
      for (const escape of bundle.rendererFindings?.escapes ?? []) {
        diagnostics.push(
          emit(
            'template.renderer_escape',
            { templateId, capability: escape.capability },
            templateTarget,
          ),
        );
      }
    },
  ];

  for (const step of steps) {
    step();
    if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
      break;
    }
  }
  return diagnostics;
}

/**
 * CHK-11：当前写入是否被允许。
 * 只读模式 / schema 过高是「模式」不是诊断，由调用方决定；持锁事实若被传进来，
 * 才以 git.lock_conflict 如实转述（否则随保存失败返回）。
 */
function checkWriteGate(input: CheckInput): Diagnostic[] {
  const lock = input.external.lock;
  if (lock === undefined) {
    return [];
  }
  return [
    emit(
      'git.lock_conflict',
      { lockPath: lock.lockPath, pid: lock.pid, holder: lock.holder },
      { kind: 'repo', id: 'git' },
    ),
  ];
}

// ---------------------------------------------------------------------------
// 发布级（CHK-12）
// ---------------------------------------------------------------------------

function isExternalHref(href: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith('//');
}

/** CHK-12：发布前核对 dist（manifest 存在性由调用方 Result 先行把关）。 */
function checkPublishArtifact(input: CheckInput): Diagnostic[] {
  const artifact = input.artifact;
  if (artifact === undefined) {
    return [];
  }
  const diagnostics: Diagnostic[] = [];
  const distDir = artifact.distDir ?? 'dist';
  const basePath = artifact.basePath ?? '';
  const localeRoot = `${distDir}/${artifact.locale}`;
  const filesByPath = new Map(artifact.files.map((file) => [file.path, file] as const));
  const artifactTarget = (path: string): DiagnosticTarget => ({ kind: 'artifact', id: path });

  const verifyHash = (path: string, expected: string): void => {
    const fact = filesByPath.get(path);
    if (fact === undefined || !fact.exists) {
      diagnostics.push(
        emit(
          'build.asset_hash_mismatch',
          { path, expected, actual: 'missing' },
          artifactTarget(path),
        ),
      );
      return;
    }
    if (fact.sha256 === undefined) {
      // 只有 size+mtime（保存级哈希）时不判定；发布前必须算出全量 sha256。
      return;
    }
    if (fact.sha256 !== expected) {
      diagnostics.push(
        emit(
          'build.asset_hash_mismatch',
          { path, expected, actual: fact.sha256 },
          artifactTarget(path),
        ),
      );
    }
  };

  for (const page of artifact.pages) {
    if (page.sha256 !== undefined) {
      verifyHash(page.path, page.sha256);
    }
  }
  for (const asset of artifact.assets) {
    verifyHash(asset.path, asset.sha256);
  }

  const absolute: string[] = [];
  const relative: string[] = [];
  for (const page of artifact.pages) {
    for (const href of page.links) {
      if (isExternalHref(href) || href.startsWith('#') || href.startsWith('?')) {
        continue;
      }
      if (href.startsWith('/')) {
        absolute.push(href);
      } else {
        relative.push(href);
      }
    }
  }
  const violatesBasePath =
    basePath === ''
      ? absolute
      : absolute.filter((href) => href !== basePath && !href.startsWith(`${basePath}/`));
  if (absolute.length > 0 && relative.length > 0) {
    diagnostics.push(
      emit(
        'build.link_policy_mixed',
        { path: localeRoot, count: absolute.length, kind: 'mixed' },
        artifactTarget(localeRoot),
      ),
    );
  } else if (violatesBasePath.length > 0) {
    diagnostics.push(
      emit(
        'build.link_policy_mixed',
        { path: localeRoot, count: violatesBasePath.length, kind: 'absolute' },
        artifactTarget(localeRoot),
      ),
    );
  }

  const sitemap = new Set(artifact.sitemapLocs);
  const sitemapTarget = artifactTarget(`${localeRoot}/sitemap.xml`);
  for (const history of artifact.history ?? []) {
    if (sitemap.has(history.address) && history.hasMetaRefresh) {
      diagnostics.push(
        emit(
          'build.withdrawn_in_sitemap',
          { pageId: history.pageId, slug: history.slug, reason: 'meta_refresh' },
          sitemapTarget,
        ),
      );
      continue;
    }
    if (sitemap.has(history.address) && history.hasJsRedirect) {
      diagnostics.push(
        emit(
          'build.withdrawn_in_sitemap',
          { pageId: history.pageId, slug: history.slug, reason: 'js_redirect' },
          sitemapTarget,
        ),
      );
    }
    if (history.withdrawn && history.internalHrefs.length > 0) {
      diagnostics.push(
        emit(
          'build.withdrawn_in_sitemap',
          { pageId: history.pageId, slug: history.slug, reason: 'withdrawn_has_target' },
          sitemapTarget,
        ),
      );
    }
  }
  for (const page of artifact.pages) {
    if (page.indexable || page.address === null) {
      continue;
    }
    if (sitemap.has(page.address)) {
      diagnostics.push(
        emit(
          'build.withdrawn_in_sitemap',
          { pageId: page.pageId, slug: page.slug, reason: 'sitemap' },
          sitemapTarget,
        ),
      );
    }
  }

  const current = artifact.currentScopes;
  const manifest = artifact.manifestScopes;
  if (current !== undefined && manifest !== undefined) {
    const scopeKeys = ['content', 'assets', 'project', 'templates', 'theme', 'renderer'] as const;
    const changed: string[] = [];
    for (const key of scopeKeys) {
      if (current[key] !== manifest[key]) {
        changed.push(key);
      }
    }
    if (changed.length > 0) {
      const manifestPath = artifact.manifestPath ?? `${localeRoot}/site-manifest.json`;
      diagnostics.push(
        emit(
          'build.stale',
          { scopes: changed.join(','), manifestPath },
          artifactTarget(manifestPath),
        ),
      );
    }
  }
  return diagnostics;
}

// ---------------------------------------------------------------------------
// 规则注册与执行器
// ---------------------------------------------------------------------------

export type RuleId =
  | 'CHK-01'
  | 'CHK-02'
  | 'CHK-03'
  | 'CHK-04'
  | 'CHK-05'
  | 'CHK-06'
  | 'CHK-07'
  | 'CHK-08'
  | 'CHK-09'
  | 'CHK-10'
  | 'CHK-11'
  | 'CHK-12';

export type RuleFn = (input: CheckInput) => readonly Diagnostic[];

/** 规则号 → 检查时机（checks.md §3 的小节分组，逐条对过）。 */
const RULE_LEVELS: Readonly<Record<RuleId, DiagnosticCategory>> = {
  'CHK-01': 'save',
  'CHK-02': 'save',
  'CHK-03': 'save',
  'CHK-04': 'save',
  'CHK-05': 'save',
  'CHK-06': 'relation',
  'CHK-07': 'relation',
  'CHK-08': 'relation',
  'CHK-09': 'relation',
  'CHK-10': 'source',
  'CHK-11': 'source',
  'CHK-12': 'publish',
};

export interface RuleDescriptor {
  readonly id: RuleId;
  readonly title: string;
  readonly codes: readonly DiagnosticCode[];
  /** 检查时机（§3 分组）；`Conclusion.level` 直接取自这里（ADR-0019 / D-089）。 */
  readonly level: DiagnosticCategory;
  readonly readOnly: true;
  readonly requiresExternal: boolean;
  readonly fn: RuleFn;
}

/** 表里不重复写 `level`：分组只此一张，导出时补上。 */
type RawRule = Omit<RuleDescriptor, 'level'>;

/** 12 条规则（执行顺序与 checks.md §7 一致）。 */
const RAW_RULES: readonly RawRule[] = [
  {
    id: 'CHK-01',
    title: '地址合法性',
    codes: ['address.invalid_chars', 'address.reserved_word', 'address.parent_prefix_mismatch'],
    readOnly: true,
    requiresExternal: false,
    fn: checkAddressValidity,
  },
  {
    id: 'CHK-02',
    title: '地址长度',
    codes: ['address.too_long'],
    readOnly: true,
    requiresExternal: false,
    fn: checkAddressLength,
  },
  {
    id: 'CHK-03',
    title: '地址唯一',
    codes: ['address.duplicate'],
    readOnly: true,
    requiresExternal: false,
    fn: checkAddressDuplicates,
  },
  {
    id: 'CHK-04',
    title: '标题长度',
    codes: ['work.title_too_long'],
    readOnly: true,
    requiresExternal: false,
    fn: checkTitleLength,
  },
  {
    id: 'CHK-05',
    title: '单幅资产复用',
    codes: ['work.single_asset_conflict'],
    readOnly: true,
    requiresExternal: false,
    fn: checkSingleAssetConflict,
  },
  {
    id: 'CHK-06',
    title: '原图与哈希',
    codes: ['media.missing_original', 'media.sha256_mismatch', 'media.duplicate_suspected'],
    readOnly: true,
    requiresExternal: false,
    fn: checkMediaIntegrity,
  },
  {
    id: 'CHK-07',
    title: '删除引用',
    codes: [
      'media.delete_blocked_by_reference',
      'collection.delete_blocked_by_page',
      'collection.has_children',
    ],
    readOnly: true,
    requiresExternal: false,
    fn: checkDeletionSafety,
  },
  {
    id: 'CHK-08',
    title: '作品引用完整',
    codes: ['work.missing_asset', 'work.cover_not_in_members', 'work.series_single_member'],
    readOnly: true,
    requiresExternal: false,
    fn: checkWorkIntegrity,
  },
  {
    id: 'CHK-09',
    title: '页面引用关系',
    codes: [
      'page.module_follow_missing',
      'page.detail_preset_multiple',
      'page.nav_missing_page',
      'page.catalog_target_missing',
      'page.nav_missing_translation',
    ],
    readOnly: true,
    requiresExternal: false,
    fn: checkPageRelations,
  },
  {
    id: 'CHK-10',
    title: '模板与项目契约',
    codes: [
      'project.schema_too_new',
      'project.locale_not_declared',
      'project.preset_missing',
      'template.missing_manifest',
      'template.invalid_json',
      'template.duplicate_id',
      'template.contract_mismatch',
      'template.slot_unknown',
      'template.module_not_accepted',
      'template.missing_layout',
      'template.token_unknown',
      'template.style_missing',
      'template.important_override',
      'template.style_budget',
      'template.color_literal',
      'template.breakpoint_unknown',
      'template.renderer_timeout',
      'template.renderer_escape',
    ],
    readOnly: true,
    requiresExternal: false,
    fn: checkSourceContract,
  },
  {
    id: 'CHK-11',
    title: '写入前置门',
    codes: ['git.lock_conflict'],
    readOnly: true,
    requiresExternal: true,
    fn: checkWriteGate,
  },
  {
    id: 'CHK-12',
    title: '发布产物核对',
    codes: [
      'build.stale',
      'build.asset_hash_mismatch',
      'build.link_policy_mixed',
      'build.withdrawn_in_sitemap',
    ],
    readOnly: true,
    requiresExternal: false,
    fn: checkPublishArtifact,
  },
];

/** 公开的规则表：`level` 由 §3 分组表补上，规则定义处不重复。 */
export const RULES: readonly RuleDescriptor[] = RAW_RULES.map((rule) => ({
  ...rule,
  level: RULE_LEVELS[rule.id],
}));

export function findRule(id: RuleId): RuleDescriptor | undefined {
  return RULES.find((rule) => rule.id === id);
}

export interface RunRuleOptions {
  readonly checkId?: string;
  readonly stage?: CheckStage;
  readonly elapsedMs?: number;
}

/**
 * 单条规则的统一入口。`diagnostic` 是 packages.md §5.6 约定的单条字段（多条时取第一条），
 * `diagnostics` 保留完整结果；规则抛错时转成 check.rule_crashed，不让一次崩溃拖垮整轮检查。
 */
export interface RuleExecution {
  readonly diagnostic: Diagnostic | null;
  readonly diagnostics: readonly Diagnostic[];
  readonly elapsedMs: number;
  readonly readOnly: true;
}

function classifyError(error: unknown): string {
  if (error instanceof TypeError) {
    return 'TypeError';
  }
  if (error instanceof RangeError) {
    return 'RangeError';
  }
  if (error instanceof SyntaxError) {
    return 'SyntaxError';
  }
  if (error instanceof Error) {
    return 'Error';
  }
  return 'Unknown';
}

export function runRule(
  rule: RuleDescriptor,
  input: CheckInput,
  options: RunRuleOptions = {},
): RuleExecution {
  const checkId = options.checkId ?? rule.id;
  const elapsedMs = options.elapsedMs ?? 0;
  try {
    const diagnostics = rule.fn(input);
    return {
      diagnostic: diagnostics[0] ?? null,
      diagnostics,
      elapsedMs,
      readOnly: true,
    };
  } catch (error) {
    const crashed = emit(
      'check.rule_crashed',
      {
        ruleId: rule.id,
        stage: options.stage ?? 'save',
        errorKind: classifyError(error),
      },
      { kind: 'check', id: checkId },
    );
    return { diagnostic: crashed, diagnostics: [crashed], elapsedMs, readOnly: true };
  }
}
