/**
 * Studio HTTP 接口的载荷类型（`docs/architecture/studio-http.md` 的形状镜像）。
 *
 * 为什么本树自带一份：`apps/studio` 的 package.json（脚手架钉住）只声明了
 * `@psb/ui-kit`，F8 禁止 import 未声明的内部包，core-schema 的类型拿不到；
 * 这里只镜像界面消费到的形状，字段名以 studio-http.md / data-model.md 为准。
 * B 树交付后若形状有出入，以契约为准改这里，不改接口路由。
 */

/** skill-commands.md §3.4 的九值；HTTP 信封与本地分支共用。 */
export type ErrorKind =
  | 'usage'
  | 'precondition'
  | 'schema'
  | 'diagnostics'
  | 'readonly'
  | 'locked'
  | 'env'
  | 'internal'
  | 'version';

/** studio-http.md §2：成功 `{ ok: true, value }`。 */
export interface ApiSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

/** studio-http.md §2：失败 `{ ok: false, errorKind, diagnostics? }`（业务失败 HTTP 200）。 */
export interface ApiFailure {
  readonly ok: false;
  readonly errorKind: ErrorKind;
  readonly diagnostics?: readonly AppDiagnostic[];
  /**
   * 信封 `precondition` 载荷的镜像：invalid-state（文件不存在等）带 `path` 指向
   * 相对项目根的文件，界面要能显示「哪个文件」；token/origin 这类没有 path。
   */
  readonly precondition?: Readonly<{ reason: string; path?: string }>;
  /**
   * 信封 `usage` 载荷的镜像（参数层拒绝，studio-http.md §2）：`arg` 告诉界面
   * 哪个参数不对（如地址格式 vs 语言键），界面据此选行内提示文案。
   */
  readonly usage?: Readonly<{ arg: string; expected?: string; received?: string }>;
  /**
   * delete 失败信封顶层的附加机器字段（studio-http.md §3 的 delete 行，S1 落地）：
   * 作品仍被页面引用时 `paths` 列出引用它的页面文件（相对项目根）；
   * 合集仍有下级时 `children` 列出下级合集 id（S4，界面翻译成名称回显）。
   */
  readonly paths?: readonly string[];
  readonly children?: readonly string[];
  /**
   * set-home 失败信封顶层的附加机器字段（ADR-0087 / D-243）：接任涉及的页面里有
   * 板块在「接任后的页面类型」下不可渲染时，逐页列出板块类型 id——界面翻译成
   * 「哪页哪个板块」成句回显。
   */
  readonly incompatible?: readonly Readonly<{ pageId: string; blocks: readonly string[] }>[];
  /**
   * `errorKind: 'schema'` 时的定位列表（服务端 `schemaFailure` 的载荷）：
   * `path` 是相对实体根的键路径（如 `modules.0.title`），界面逐条显示。
   */
  readonly issues?: readonly Readonly<{ path: string; expected?: string; received?: string }>[];
  /** 自托管鉴权/路由错误信封可能附带的顶层原因与锁定时长（秒）。 */
  readonly reason?: string;
  readonly lockRetryAfterSec?: number;
  readonly retryAfterSec?: number;
}

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

/** ARCHITECTURE.md §11.5 的 Diagnostic 形状（界面侧只读镜像）。 */
export interface AppDiagnostic {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly params: Readonly<Record<string, string | number | boolean | readonly string[]>>;
  readonly target: Readonly<{ kind: string; id: string }>;
  readonly evidence?: Readonly<{ path: string; range?: readonly [number, number] }>;
}

/** GET /api/health。`token` 是 C 树的宽容位：B 树若把一次性令牌放进健康载荷，界面就直接取用。 */
export interface HealthPayload {
  readonly version: string;
  readonly appVersion: string;
  readonly startedAt: string;
  readonly token?: string;
}

/** data-model.md §3 的 Localized（缺语言键回退 sourceLocale）。 */
export type Localized<T> = Partial<Record<string, T>>;

/** Stage 4 站点配色方案（ADR-0095 / ADR-0096，ui 层只读镜像）。 */
export type SitePaletteIdView = 'darkroom' | 'cinema' | 'paper' | 'pure';
export type SiteFontPairIdView = 'sans-modern' | 'serif-editorial' | 'mono-catalog';
export type SiteRadiusTierIdView = 'sharp' | 'soft' | 'round';
export type SiteButtonKitIdView =
  | 'minimal-rail'
  | 'serif-underline'
  | 'editorial-pill'
  | 'orb-arrow'
  | 'curtain-fill'
  | 'gallery-tag'
  | 'monolith-slab'
  | 'signal-dot-link'
  | 'liquid-glass'
  | 'double-hairline'
  | 'split-duo-badge'
  | 'soft-sculpt'
  | 'kinetic-underline-box'
  | 'hover-bloom-ghost'
  | 'kinetic-roller-type'
  | 'elastic-underline-badge'
  | 'spotlight-halo-touch'
  | 'magnetic-pill-ring'
  | 'chamfer-octa-plate'
  | 'editorial-index-num'
  | 'ribbon-fold-corner'
  | 'vertical-spine-pair'
  | 'frosted-ink-badge'
  | 'museum-plinth-elevated'
  | 'corner-reticle-marks'
  | 'twin-notch-ticket'
  | 'split-curtain-lift'
  | 'hairline-pill-notch'
  | 'diagonal-chevron-tab'
  | 'dotted-stitch-folio'
  | 'sliding-pill-shutter'
  | 'underline-orbit-dot'
  | 'slash-index-tab'
  | 'contact-slip'
  | 'aperture-bezel'
  | 'sm-kit-01'
  | 'sm-kit-02'
  | 'sm-kit-03'
  | 'sm-kit-04'
  | 'sm-kit-05';
export type SiteScalePresetIdView = 'compact' | 'standard' | 'display';

export interface SiteThemeView {
  readonly palette?: SitePaletteIdView;
  readonly fontPair?: SiteFontPairIdView;
  readonly radiusTier?: SiteRadiusTierIdView;
  readonly buttonKit?: SiteButtonKitIdView;
  readonly scalePreset?: SiteScalePresetIdView;
}

export type HeadingGroupIdView = 'minimal' | 'editorial' | 'poster' | 'catalog';

export type HeadingPresetIdView =
  | 'light-subtitle-clean'
  | 'light-section-tag'
  | 'light-micro-footnote'
  | 'lockup-minimal-stair'
  | 'lockup-capsule-horizon'
  | 'lockup-baseline'
  | 'lockup-editorial'
  | 'lockup-stagger'
  | 'lockup-split'
  | 'lockup-watermark'
  | 'lockup-index-rail'
  | 'lockup-monograph-folio'
  | 'lockup-catalog-band'
  | 'lockup-gallery-plinth'
  | 'lockup-cinema-credit'
  | 'lockup-asymmetric-folio'
  | 'lockup-editorial-mast'
  | 'lockup-duotone-stroke'
  | 'lockup-superscript-index'
  | 'lockup-diagonal-balance'
  | 'lockup-band-backdrop'
  | 'lockup-giant-scale-clash'
  | 'lockup-kinetic-cascade'
  | 'lockup-right-flush-monograph'
  | 'lockup-crosshair-folio'
  | 'lockup-inverted-slab'
  | 'lockup-split-folio-serif'
  | 'lockup-floating-index-tag'
  | 'lockup-kunsthalle-poster'
  | 'lockup-ledger-sheet'
  | 'lockup-bookplate-hanging'
  | 'lockup-widescreen-split';

export type BlockPreviewTone = 'dark' | 'light';

export interface BlockThumbDimensionsView {
  readonly width: number;
  readonly height: number;
}

export interface BlockVariantThumbSizesView {
  readonly dark?: BlockThumbDimensionsView;
  readonly light?: BlockThumbDimensionsView;
}

export type BlockThumbSizesMapView = Readonly<Record<string, BlockVariantThumbSizesView>>;

export interface BlockThumbRequest {
  readonly familyId: string;
  readonly blockId: string;
  readonly version: string;
  readonly variantId?: string;
  readonly tone?: BlockPreviewTone;
  readonly origin?: 'official' | 'project';
}

export type PageHeadingModeView = 'auto' | 'show' | 'hide';

export type SurfaceToneIdView = 'follow' | 'base' | 'alt' | 'darkroom' | 'paper';
export type SurfaceSpacingIdView = 'follow' | 'compact' | 'standard' | 'generous';
export type SurfaceWidthIdView = 'follow' | 'standard' | 'wide' | 'full';
export type SurfaceSeamIdView =
  'follow' | 'whitespace' | 'hairline' | 'tone-shift' | 'soft-arc' | 'slant-cut' | 'paper-mist';

export type ScrollTransitionIdView =
  | 'none'
  | 'stack-cover'
  | 'curtain-reveal'
  | 'soft-glow'
  | 'micro-parallax'
  | 'iris-open'
  | 'diagonal-blade'
  | 'louver-blinds'
  | 'split-doors'
  | 'focus-dissolve'
  | 'horizon-wash'
  | 'concentric-ripple'
  | 'prism-diamond'
  | 'film-advance';

export interface BlockSurfaceView {
  readonly tone?: SurfaceToneIdView;
  readonly spacing?: SurfaceSpacingIdView;
  readonly width?: SurfaceWidthIdView;
  readonly seam?: SurfaceSeamIdView;
  readonly scrollTransition?: ScrollTransitionIdView;
}

export type BlockClickActionView = 'lightbox' | 'work-detail' | 'link' | 'none';
export type LinkRoleView = 'primary' | 'secondary' | 'link';

export type LinkTargetView =
  | Readonly<{ type: 'page'; pageId: string }>
  | Readonly<{ type: 'work'; workId: string }>
  | Readonly<{ type: 'block-anchor'; pageId: string; instanceId: string }>
  | Readonly<{ type: 'external'; url: string }>;

export interface LinkEntryView {
  readonly label: Readonly<Record<string, string>>;
  readonly target: LinkTargetView;
  readonly role?: LinkRoleView;
}

export type CollectionSortByView = 'collection' | 'captured-desc' | 'captured-asc' | 'title-asc';

export interface BindingItemOverrideView {
  readonly title?: Localized<string>;
  readonly text?: Localized<string>;
  readonly locationName?: Localized<string>;
}

export type BindingView =
  | Readonly<{
      type: 'collection';
      collectionId: string;
      includeDescendants: boolean;
      selection: 'all';
      sortBy?: CollectionSortByView;
      limit?: number;
      expand?: 'cover' | 'members';
      itemOverrides?: Readonly<Record<string, BindingItemOverrideView>>;
    }>
  | Readonly<{
      type: 'works';
      workIds: readonly string[];
      expand?: 'cover' | 'members';
      limit?: number;
      itemOverrides?: Readonly<Record<string, BindingItemOverrideView>>;
    }>
  | Readonly<{
      type: 'assets';
      assetIds: readonly string[];
      limit?: number;
      itemOverrides?: Readonly<Record<string, BindingItemOverrideView>>;
    }>
  | Readonly<{
      type: 'entity-field';
      entity: 'site' | 'page' | 'work' | 'asset';
      id?: string;
      field: string;
    }>
  | Readonly<{
      type: 'text';
      value: Readonly<Record<string, string>>;
      format?: 'plain' | 'rich';
    }>
  | Readonly<{
      type: 'current-work';
      fields: readonly string[];
    }>
  | Readonly<{
      type: 'links';
      entries: readonly LinkEntryView[];
    }>;

export interface BlockFallbackView {
  readonly mode: 'neutral-insufficient';
  readonly acknowledgedDigest: string;
}

export interface DesignBlockInstanceView {
  readonly source: 'design';
  readonly instanceId: string;
  readonly blockId: string;
  readonly blockVersion: string;
  readonly variantId: string;
  readonly family?: Readonly<{ id: string; version: string; digest: string }>;
  readonly params: Readonly<Record<string, unknown>>;
  readonly bindings: Readonly<Record<string, BindingView>>;
  readonly fallbacks?: Readonly<Record<string, BlockFallbackView>>;
  readonly surface?: BlockSurfaceView;
  readonly clickAction?: BlockClickActionView;
  readonly blockLink?: LinkTargetView;
}

export interface ProjectBlockInstanceView {
  readonly source: 'project';
  readonly instanceId: string;
  readonly blockId: string;
  readonly blockVersion: string;
  readonly variantId: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly bindings: Readonly<Record<string, BindingView>>;
  readonly fallbacks?: Readonly<Record<string, BlockFallbackView>>;
  readonly surface?: BlockSurfaceView;
  readonly clickAction?: BlockClickActionView;
  readonly blockLink?: LinkTargetView;
}

export interface SystemBlockInstanceView {
  readonly source: 'system';
  readonly instanceId: string;
  readonly blockId: 'system.legacy-module' | 'system.legacy-body';
  readonly blockVersion: string;
  readonly variantId: string;
  readonly params: Readonly<Record<string, never>>;
  readonly bindings: Readonly<Record<string, never>>;
  readonly legacyPayload: string | Readonly<Record<string, unknown>>;
}

export type BlockInstanceView =
  DesignBlockInstanceView | ProjectBlockInstanceView | SystemBlockInstanceView;

export interface PageLayoutView {
  readonly mode: 'blocks';
  readonly blocks: readonly BlockInstanceView[];
  readonly chrome: Readonly<{
    navigation: 'auto' | 'neutral';
    footer: 'auto' | 'neutral';
  }>;
  readonly originComposition?: Readonly<{
    id: string;
    version: string;
    digest: string;
  }>;
  readonly pageHeading?: PageHeadingModeView;
}

export type FooterLinkIconView = 'none' | 'police-badge';

export interface FooterLinkItemView {
  readonly label: Localized<string>;
  readonly url: string;
  readonly icon?: FooterLinkIconView;
}

export interface SiteView {
  readonly name: string;
  readonly author: string;
  readonly sourceLocale: string;
  readonly locales: readonly string[];
  readonly preset?: string;
  readonly styleFamily?: Readonly<{ id: string; version: string; digest: string }> | null;
  readonly favicon: string | null;
  readonly footer: Localized<string>;
  readonly footerLinks?: readonly FooterLinkItemView[];
  readonly basePath: string;
  readonly theme?: SiteThemeView;
}

export type WatermarkPositionView =
  'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';

export interface WatermarkSettingsView {
  readonly enabled: boolean;
  readonly mode: 'text' | 'logo';
  readonly text: string;
  readonly position: WatermarkPositionView;
  readonly opacity: number;
  readonly scale: number;
  readonly margin: number;
  readonly logoAssetId?: string | null;
  readonly logoPath?: string | null;
}

export interface ExifFrameFieldsView {
  readonly camera: boolean;
  readonly lens: boolean;
  readonly exposure: boolean;
  readonly year: boolean;
  readonly title: boolean;
  readonly author: boolean;
}

export interface ExifFrameSettingsView {
  readonly enabled: boolean;
  readonly theme: 'paper' | 'ink';
  readonly borderRatio: number;
  readonly fields?: ExifFrameFieldsView;
}

export interface AntiTheftSettingsView {
  readonly enabled: boolean;
  readonly disableContextMenu: boolean;
  readonly disableDrag: boolean;
  readonly noticeText?: string;
}

export interface MediaProtectionSettingsView {
  readonly watermark?: WatermarkSettingsView;
  readonly exifFrame?: ExifFrameSettingsView;
  readonly antiTheft?: AntiTheftSettingsView;
}

export type LocaleSwitcherModeView = 'header-dropdown' | 'header-inline' | 'footer' | 'hidden';

export interface SiteSettingsView {
  readonly params: Readonly<{ enabled: boolean }>;
  readonly mediaProtection?: MediaProtectionSettingsView;
  readonly defaultLightbox?: boolean;
  readonly localeSwitcher?: LocaleSwitcherModeView;
}

export type SiteSettings = SiteSettingsView;

export interface ProjectView {
  readonly schemaVersion: number;
  readonly site: SiteView;
  readonly settings: SiteSettingsView;
  readonly navigation: readonly Readonly<{
    pageId: string;
    label: Localized<string>;
    order: number;
  }>[];
  readonly addresses: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** `.lock` 快照（core-schema LockInfo 形状）；null = 无锁、可写。 */
export interface LockSnapshotView {
  readonly pid: number;
  readonly host: string;
  readonly startedAt: string;
  readonly appVersion: string;
  readonly mode?: 'process' | 'session';
  readonly sessionId?: string;
  readonly task?: string;
}

export interface CountsPayload {
  readonly pages: number;
  readonly works: number;
  readonly collections: number;
  readonly assets: number;
}

/**
 * 作品列表行（界面视图）。注意：studio-http.md 第一波只给了 `counts`，没有
 * 作品/页面明细的成文路由——本字段是 C 树在 `/api/state` 上的**扩展假设**，
 * B 树未提供时为 undefined，界面显示空态（见工作树手记的待拍板项）。
 */
export interface WorkSummaryView {
  readonly id: string;
  readonly kind: 'single' | 'series';
  readonly title: string;
  readonly titleLocalized?: Localized<string>;
  readonly badge: 'idle' | 'dirty' | 'saved' | 'checked' | 'fresh' | 'stale' | 'failed';
  /**
   * 封面素材的派生投影（studio-http.md §3 state 行，ADR-0057 / D-196）：
   * 单图 = 该作品 `assetId`、组照 = `coverAssetId ?? members[0] ?? null`；
   * 缩略图字节走 `/api/asset/:id/image`，这里只给 id。
   */
  readonly coverAssetId: string | null;
}

/** 页面列表行（界面视图），同上：B 树未提供时为 undefined。 */
export interface PageSummaryView {
  readonly id: string;
  readonly kind: 'home' | 'about' | 'gallery' | 'detail-preset' | 'custom';
  readonly title: string;
  readonly titleLocalized?: Localized<string>;
  /**
   * `Localized<string>` 原样投影（studio-http.md §3 state 行，ADR-0026 拍板）：
   * 与 title 同为 PageSchema 值原样带出——title 在 schema 里是纯字符串、intro
   * 是本地化映射；界面列表取源语言那条显示。
   */
  readonly intro: Localized<string>;
  /**
   * `parentId` 原样投影（ADR-0057 / D-196）：页面树据此组层级，根页为 `null`。
   */
  readonly parentId: string | null;
  readonly order: number;
  /**
   * 按 `Project.navigation` 派生（ADR-0057 / D-196）：导航表里有该页的条目即
   * `true`；frontmatter 的 `Page.inNavigation` 字段保留但不再是权威。
   */
  readonly inNavigation: boolean;
  readonly withdrawn: boolean;
}

/** EXIF 摘要视图（data-model.md §4；公开与状态投影中 `location` 恒为 null）。 */
export interface ExifSummaryView {
  readonly capturedAt: string | null;
  readonly camera: string | null;
  readonly lens: string | null;
  readonly focalLength: string | null;
  readonly aperture: string | null;
  readonly shutter: string | null;
  readonly iso: number | null;
  readonly location: Readonly<{ lat: number; lon: number }> | null;
  readonly readOk: boolean;
}

/** 可读参数条目视图（区分 EXIF 抽取与手工填报）。 */
export interface ParamItemView {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly source: 'exif' | 'manual';
}

/**
 * 素材列表行（studio-http.md §3 的 `AssetSummary` 镜像，Wave 4 S1 落地；
 * `importedAt`/`text`/`exif`/`params` 由 ADR-0094 补全，`locationName` 由 ADR-0095 补全）。
 * `path` 是相对项目根的 originalPath（导入后按内容寻址改名）。
 */
export type AssetRatingView = 0 | 1 | 2 | 3 | 4 | 5;
export type AssetPickFlagView = 'unflagged' | 'picked' | 'rejected';
export type AssetRotationView = 0 | 90 | 180 | 270;

export interface AssetFocalPointView {
  readonly x: number;
  readonly y: number;
}

export interface AssetAmbientColorsView {
  readonly top: string;
  readonly bottom: string;
}

export interface AssetSummaryView {
  readonly id: string;
  readonly path: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly rawWidth?: number;
  readonly rawHeight?: number;
  readonly rotation?: AssetRotationView;
  readonly focalPoint?: AssetFocalPointView;
  readonly ambientColors?: AssetAmbientColorsView;
  readonly sha256: string;
  readonly title: string;
  readonly titleLocalized?: Localized<string>;
  readonly importedAt?: string;
  readonly text?: Localized<string>;
  readonly exif?: ExifSummaryView | null;
  readonly params?: readonly ParamItemView[];
  readonly locationName?: Localized<string>;
  readonly rating?: AssetRatingView;
  readonly pickFlag?: AssetPickFlagView;
}

/** `GET /api/content/asset/:id` 的 `usage`（works 反向查，studio-http.md §3）。 */
export interface AssetUsageView {
  readonly singleWorkId: string | null;
  readonly seriesWorkIds: readonly string[];
}

/** `GET /api/content/asset/:id` 的成功载荷（studio-http.md §3）。 */
export interface AssetDetailPayload {
  readonly id: string;
  readonly path: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly rawWidth?: number;
  readonly rawHeight?: number;
  readonly rotation?: AssetRotationView;
  readonly focalPoint?: AssetFocalPointView;
  readonly ambientColors?: AssetAmbientColorsView;
  readonly sha256: string;
  readonly usage: AssetUsageView;
  readonly title?: string;
  readonly titleLocalized?: Localized<string>;
  readonly importedAt?: string;
  readonly text?: Localized<string>;
  readonly exif?: ExifSummaryView | null;
  readonly params?: readonly ParamItemView[];
  readonly locationName?: Localized<string>;
  readonly rating?: AssetRatingView;
  readonly pickFlag?: AssetPickFlagView;
}

export interface SaveAssetPatch {
  readonly title?: string;
  readonly titleLocalized?: Localized<string> | null;
  readonly text?: Localized<string>;
  readonly locationName?: Localized<string> | null;
  readonly params?: readonly ParamItemView[];
  readonly rating?: AssetRatingView | null;
  readonly pickFlag?: AssetPickFlagView | null;
  readonly rotation?: AssetRotationView | null;
  readonly focalPoint?: AssetFocalPointView | null;
}

export interface BatchUpdateAssetsRequest {
  readonly ids: readonly string[];
  readonly rating?: AssetRatingView;
  readonly pickFlag?: AssetPickFlagView;
  readonly locationName?: Readonly<Record<string, string>>;
  readonly text?: Readonly<Record<string, string>>;
}

export interface BatchUpdateAssetsPayload {
  readonly updatedIds: readonly string[];
}

export type BatchCreateWorksRequest =
  | { readonly mode: 'single'; readonly assetIds: readonly string[] }
  | {
      readonly mode: 'series';
      readonly assetIds: readonly string[];
      readonly title?: string;
      readonly coverAssetId?: string | null;
    };

export interface BatchCreateWorksPayload {
  readonly createdIds: readonly string[];
  readonly skippedAssetIds: readonly string[];
}

export interface RemoveFromCollectionRequest {
  readonly collectionId: string;
  readonly workIds: readonly string[];
}

export interface RemoveFromCollectionPayload {
  readonly collectionId: string;
  readonly removedIds: readonly string[];
  readonly memberCount: number;
}

export interface ReapplyProtectionPayload {
  readonly total: number;
  readonly rebuilt: number;
  readonly cached: number;
  readonly failed: number;
}

/**
 * `GET /api/library` 的素材行（studio-http.md §3，ADR-0026 拍板）：
 * `AssetSummary` 加 `usage`，usage 与 asset/:id 同一处实现。
 */
export interface LibraryAssetView extends AssetSummaryView {
  readonly usage: AssetUsageView;
}

/**
 * `GET /api/library` 的组照行：组照作品（kind='series'）的
 * `{ id, memberCount }`，`memberCount` = `members.length`（作品列表「组照 · N 张」一次取齐）。
 */
export interface SeriesSummaryView {
  readonly id: string;
  readonly memberCount: number;
}

/** `GET /api/library` 的成功载荷。 */
export interface LibraryPayload {
  readonly assets: readonly LibraryAssetView[];
  readonly series: readonly SeriesSummaryView[];
}

/**
 * 合集列表行（studio-http.md §3 的 `CollectionSummary` 镜像，Wave 4 S4 起接入）。
 * `workIds` 是合集内的作品引用（点节点显示成员用）；`memberCount` 恒等于其长度。
 */
export interface CollectionSummaryView {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly nameLocalized?: Localized<string>;
  readonly order: number;
  readonly memberCount: number;
  readonly workIds: readonly string[];
}

/** GET /api/state。 */
/** 读不懂的内容文件（S3）：坏文件被跳过，项目仍能打开去修。 */
export interface ContentProblem {
  /** 项目根相对路径，如 `content/works/01J…md`。 */
  readonly path: string;
  /** 期望什么（zod issue 或「frontmatter 不是 YAML 映射」）。 */
  readonly expected: string;
}

export interface StatePayload {
  readonly root: string;
  readonly project: ProjectView;
  readonly lock: LockSnapshotView | null;
  readonly counts: CountsPayload;
  readonly works?: readonly WorkSummaryView[];
  readonly pages?: readonly PageSummaryView[];
  readonly assets?: readonly AssetSummaryView[];
  readonly collections?: readonly CollectionSummaryView[];
  readonly problems?: readonly ContentProblem[];
}

/** POST /api/open 的成功载荷。 */
export interface OpenPayload {
  readonly root: string;
  readonly project: ProjectView;
  readonly counts: CountsPayload;
}

/** POST /api/save 的请求与成功载荷。 */
export interface SaveRequest {
  readonly kind: 'page' | 'work' | 'collection' | 'project' | 'asset';
  /** project 级没有实体 id，按 diagnostics.md §5 的 target 约定用相对路径。 */
  readonly id: string;
  readonly patch: Readonly<Record<string, unknown>>;
}

export interface SavePayload {
  readonly savedAt: string;
  readonly revision: number;
}

/**
 * GET /api/content/work/:id 的成功载荷（studio-http.md §3）。
 * `frontmatter` 是 `Work` 去掉正文的字段（原始映射，界面只挑 title 用）；
 * `body` 是 `.md` 里 frontmatter 之后的正文原样。
 */
export interface WorkContentPayload {
  readonly id: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly body: string;
}

/**
 * GET /api/content/page/:id 的成功载荷（studio-http.md §3：形状同 work 那条）。
 * `frontmatter` 是 `Page` 的字段原始映射（页面编辑挑 title / intro /
 * inNavigation / withdrawn 四个可编辑字段与 `body` 正文；§3 注对 work 与 page
 * 同样开放 `body` 键，ADR-0026 拍板）。
 */
export interface PageContentPayload extends WorkContentPayload {
  readonly fallbackDigests?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface PageFallbackDigestsPayload {
  readonly digests: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/**
 * POST /api/content/work 的请求（studio-http.md §3 的判别联合）：
 * 单图看 `assetId`；组照看有序 `members`（至少一张）与可选 `coverAssetId`
 * （必须属于 members，null = 跟随首张）。
 */
export type CreateWorkRequest =
  | Readonly<{ kind: 'single'; assetId: string }>
  | Readonly<{ kind: 'series'; members: readonly string[]; coverAssetId?: string | null }>;

/** POST /api/content/work 与 POST /api/content/work/:id/delete 的成功载荷。 */
export interface WorkIdPayload {
  readonly id: string;
}

/** POST /api/content/collection 与 POST /api/content/collection/:id/delete 的成功载荷。 */
export interface CollectionIdPayload {
  readonly id: string;
}

/**
 * POST /api/content/page 的请求（studio-http.md §3，ADR-0056 / D-195）：kind 只收
 * 四类可新建的页面（首页不是可新建的类型）；地址只写源语言，其余语言默认「未发布
 * 此页」；`order` 省略 = 同级最大 +1；`inNavigation` 省略 / `false` = 不进导航。
 */
export interface CreatePageRequest {
  readonly kind: 'about' | 'gallery' | 'custom' | 'detail-preset';
  readonly title: string;
  readonly address: string;
  readonly parentId?: string | null;
  readonly order?: number;
  readonly inNavigation?: boolean;
}

/**
 * 页面侧「只认 id」的成功载荷：`POST /api/content/page`（创建，ADR-0056 / D-195）、
 * `POST /api/content/page/:id/duplicate`（复制，同）、`POST /api/content/page/:id/structure`
 * 与 `POST /api/content/page/:id/address`（结构与地址，12-B S7，同 ADR）与
 * `POST /api/content/page/:id/delete`（studio-http.md §3，ADR-0043 / D-182）共用。
 * 删除还回 `trashPath` 与 `detached`（牵连清单：导航槽位；子页分量自 ADR-0056 起
 * 恒空——有子页的删除被拒），界面删除后重拉 state，不逐字段消费，类型只声明用到的
 * `id`。
 */
export interface PageIdPayload {
  readonly id: string;
}

/**
 * POST /api/content/page/:id/set-home 的成功载荷（studio-http.md §3，ADR-0086 /
 * D-242）：`id` 是接任后的首页，`previousHomeId` 是被接替的原首页 id——站里本来
 * 就没有首页（老候选站首次立首页）时为 null。接任后界面重拉 state，两行的类型
 * 徽标与地址表随 state 更新。
 */
export interface HomeSetPayload {
  readonly id: string;
  readonly previousHomeId: string | null;
}

/**
 * POST /api/content/page/:id/structure 的请求（studio-http.md §3，ADR-0056 / D-195，
 * 12-B S7）：至少一键。`parentId` 指向自己或后代给 precondition / parent-cycle；
 * 改父级导致（子）页地址前缀不合法给 precondition / invalid-state + 顶层 `children`。
 */
export interface UpdatePageStructureRequest {
  readonly parentId?: string | null;
  readonly order?: number;
}

/**
 * POST /api/content/page/:id/address 的请求（studio-http.md §3，ADR-0056 / D-195，
 * 12-B S7）：按语言改地址；锁内只动 `project.addresses`，页面文件不动。
 */
export interface UpdatePageAddressRequest {
  readonly locale: string;
  readonly address: string;
}

/**
 * POST /api/check 的成功载荷。完整 report / conclusions 形状以 skill-commands.md §3
 * 为唯一权威；第一波界面只消费 `report.diagnostics`，其余字段原样透传不解析。
 */
export interface CheckPayload {
  readonly report: Readonly<{ diagnostics?: readonly AppDiagnostic[] }>;
  readonly conclusions: readonly unknown[];
}

/** POST /api/build → `202 { taskId }`（进度事件本波未接，见工作树手记）。 */
export interface BuildPayload {
  readonly taskId: string;
}

/**
 * GET /api/templates 的清单行（studio-http.md §3，Wave 5 S4）。
 * `name` 是 `template.json` 的 Localized 原样；界面按当前语言挑一条显示。
 */
export interface TemplateSummaryView {
  readonly templateId: string;
  readonly name: Readonly<Record<string, string>>;
  readonly contractVersion: number;
  readonly slots: readonly { readonly name: string; readonly accepts: readonly string[] }[];
  readonly source: 'builtin' | 'project';
}

/** GET /api/templates 的载荷：内置预设 + 当前预设（用户模板时）。 */
export interface TemplatesPayload {
  readonly presets: readonly TemplateSummaryView[];
  readonly current: string;
}

/** POST /api/template 的成功载荷：换版不自动构建，界面据此提示「需要重新构建」。 */
export interface TemplateSwapPayload {
  readonly preset: string;
}

/** POST /api/templates/duplicate 的成功载荷（ADR-0031 / D-163）。 */
export interface TemplateDuplicatePayload {
  readonly templateId: string;
  readonly source: 'project';
  /** 同名内置模板存在：复制出的项目模板会整目录覆盖它。 */
  readonly shadowsBuiltin: boolean;
}

/** POST /api/publish → `202 { taskId }`（进度走 SSE，事件形状同 build；Wave 5）。 */
export interface PublishPayload {
  readonly taskId: string;
}

/**
 * POST /api/export 的成功载荷（studio-http.md §3，ADR-0050 / D-189）：同步直回，
 * `out` 是导出文件的**绝对路径**（`<project>/exports/site-<时间戳>.zip`），`files`
 * 是打包条目数，`bytes` 是 zip 字节数。`dist/` 缺失给 precondition / dist-missing。
 */
export interface ExportPayload {
  readonly out: string;
  readonly files: number;
  readonly bytes: number;
}

/** 「检查导出网站」的一条结果：哪页、哪个目标、什么问题（ADR-0090）。 */
export interface ExportSiteFindingPayload {
  readonly kind: string;
  readonly from: string;
  readonly target: string;
  readonly detail?: string;
}

/** POST /api/check-export 的成功载荷：说清检查了哪份产物、哪些页面与目标。 */
export interface ExportSiteCheckPayload {
  readonly status: 'ok' | 'stale' | 'incomplete' | 'issues';
  readonly dist: string;
  readonly artifacts: readonly {
    readonly locale: string;
    readonly dir: string;
    readonly buildId: string | null;
    readonly pages: readonly string[];
  }[];
  readonly findings: readonly ExportSiteFindingPayload[];
  readonly counts: {
    readonly pages: number;
    readonly checkedReferences: number;
    readonly externalSkipped: number;
    readonly anchorSkipped: number;
    readonly specialSkipped: number;
    readonly problems: number;
  };
  readonly hint?: string;
}

/**
 * GET /api/publish-record 的载荷（build-output.md §10 七字段原样投影，Wave 5）。
 * `locale` 是服务端标注「这份记录来自哪个语言的产物目录」（一次发布各语言等价）。
 */
export interface PublishRecordPayload {
  readonly publishId: string;
  readonly buildId: string;
  readonly publishedAt: string;
  readonly previousPublishId: string | null;
  readonly manifestDigest: string;
  readonly blocking: readonly {
    readonly code: string;
    readonly pageId: string;
    readonly target: string;
    readonly decision: string;
    readonly origin: string;
  }[];
  readonly excluded: readonly {
    readonly kind: string;
    readonly id: string;
    readonly code: string;
  }[];
  readonly locale?: string;
}

/**
 * 预览可用性探测结果（GET /api/preview/:locale/ 的状态投影）；
 * `unknown` 是还没探测过的初始态。
 */
export type PreviewProbe =
  | Readonly<{ state: 'unknown' }>
  | Readonly<{ state: 'ready' }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'unreachable' }>;

/**
 * 预览产物的构建信息（`site-manifest.json` 的只读投影）：`buildId` 同时是
 * 刷新缓存用的版本号，`builtAt` 是 ISO UTC 时间串。
 */
export interface PreviewBuildView {
  readonly buildId: string;
  readonly builtAt: string;
}

/** POST /api/import/scan 的候选行（studio-http.md §3 的 ImportCandidate 镜像）。 */
export interface ImportCandidateView {
  readonly path: string;
  readonly fileName: string;
  readonly bytes: number;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  /** 与已有素材同指纹时的 Asset id；无重复为 null（服务端按 assets.json 判）。 */
  readonly duplicateOf: string | null;
}

/** POST /api/import/scan 的成功载荷。`total` 是扩展名命中的文件数（含列不出的）。 */
export interface ImportScanPayload {
  readonly directory: string;
  readonly candidates: readonly ImportCandidateView[];
  readonly total: number;
}

/**
 * POST /api/import/apply 的请求（`files` 用 scan 回传的候选 `path` 原样带回）。
 * 当前范围只导照片：`createWorks` 只接受 false（ADR-0084 / D-235）。
 */
export interface ImportApplyRequest {
  readonly directory: string;
  readonly files: readonly string[];
  readonly createWorks: false;
}

export interface ImportedAssetView {
  readonly assetId: string;
  readonly sha256: string;
  readonly originalPath: string;
  /** 冻结契约保留该字段；当前只导照片，恒为 null（ADR-0084 / D-235）。 */
  readonly workId: string | null;
}

export type ImportSkipReason = 'unsupported' | 'missing' | 'duplicate';

/** POST /api/import/apply 的成功载荷。 */
export interface ImportApplyPayload {
  readonly imported: readonly ImportedAssetView[];
  readonly skipped: readonly {
    readonly path: string;
    readonly reason: ImportSkipReason;
  }[];
}

/** GET /api/timeline 的一条提交（git-service `CommitEntry` 的只读镜像）。 */
export interface TimelineCommitView {
  /** 完整 40 位 sha；界面自行截短展示。 */
  readonly id: string;
  /** 主题（subject 第一行）。 */
  readonly summary: string;
  readonly author: string;
  /** 作者时间，ISO 8601 带时区。 */
  readonly date: string;
}

/** GET /api/timeline 的成功载荷（服务端固定最近 30 条；空仓为空数组）。 */
export interface TimelinePayload {
  readonly commits: readonly TimelineCommitView[];
}

/** 自托管单人服务器后台模式：运行态与鉴权状态（ADR-0097）。 */
export type RuntimeModeView = 'desktop' | 'server';
export type AuthModeView = 'desktop-token' | 'server-session';

/** `GET /api/auth/status` 载荷。 */
export interface AuthStatusPayload {
  readonly runtimeMode: RuntimeModeView;
  readonly authMode: AuthModeView;
  readonly initialized: boolean;
  readonly projectInitialized?: boolean;
  readonly projectCorrupt?: boolean;
  readonly authenticated: boolean;
  readonly setupCodeRequired: boolean;
  readonly lockRetryAfterSec?: number;
}

/** 自托管首次网页建站参数（用于 `auth/setup` 附带建站及 `POST /api/server/init-site`）。 */
export interface ServerSiteInitRequest {
  readonly name: string;
  readonly author?: string;
  readonly siteTemplate?: string;
}

/** `POST /api/server/init-site` 成功载荷。 */
export interface ServerSiteInitPayload {
  readonly root: string;
  readonly siteName: string;
  readonly siteTemplate: string;
  readonly createdCount: number;
}

/** `POST /api/auth/setup` 请求。 */
export interface SetupRequest {
  readonly password: string;
  readonly setupCode?: string;
  readonly siteInit?: ServerSiteInitRequest;
}

/** `POST /api/auth/login` 请求。 */
export interface LoginRequest {
  readonly password: string;
}

/** `POST /api/upload/init` 请求。 */
export interface UploadInitRequest {
  readonly fileName: string;
  readonly bytes: number;
  readonly mime: string;
  readonly totalChunks: number;
  readonly chunkSize: number;
  readonly sha256?: string;
}

/** `POST /api/upload/init` 成功载荷。 */
export type UploadInitPayload =
  | Readonly<{ status: 'duplicate'; existingAssetId: string }>
  | Readonly<{
      status?: 'ready';
      uploadId: string;
      chunkSize: number;
      maxConcurrency: number;
    }>;

/** `POST /api/assets/rescan-exif` 成功载荷。 */
export interface RescanExifPayload {
  readonly scanned: number;
  readonly updated: number;
  readonly skipped: number;
  readonly failed: number;
  readonly updatedIds: readonly string[];
}

/** `POST /api/upload/:uploadId/commit` 请求。 */
export interface UploadCommitRequest {
  readonly createWorks?: false;
}

/** `POST /api/upload/:uploadId/commit` 成功载荷。 */
export interface UploadCommitPayload {
  readonly assetId: string;
  readonly sha256: string;
  readonly originalPath: string;
  readonly workId: string | null;
}

/** `POST /api/publish/rollback` 请求。 */
export interface PublishRollbackRequest {
  readonly targetPublishId?: string;
}

/** `POST /api/publish/rollback` 成功载荷。 */
export interface PublishRollbackPayload {
  readonly publishId: string;
  readonly previousPublishId: string | null;
  readonly rolledBackAt: string;
  readonly retainedReleases: readonly string[];
}

/** `GET /api/publish/releases` 单条已保留发布版本信息。 */
export interface WebReleaseEntryView {
  readonly publishId: string;
  readonly publishedAt: string;
  readonly locales: readonly string[];
  readonly primaryLocale: string;
}

/** `GET /api/publish/releases` 成功载荷（仅 server 模式开放，返回保留的最近 K 版列表）。 */
export interface PublishReleasesPayload {
  readonly configured: boolean;
  readonly currentPublishId: string | null;
  readonly releases: readonly WebReleaseEntryView[];
}

/** `POST /api/backup/archive` 请求。 */
export interface BackupArchiveRequest {
  readonly includeGit?: boolean;
}

/** `POST /api/backup/archive` 元信息载荷。 */
export interface BackupArchivePayload {
  readonly fileName: string;
  readonly bytes: number;
  readonly createdAt: string;
  readonly blob?: Blob;
}

/** `POST /api/backup/restore/init` 请求。 */
export interface BackupRestoreInitRequest {
  readonly fileName: string;
  readonly bytes: number;
  readonly totalChunks: number;
  readonly chunkSize: number;
  readonly sha256?: string;
  readonly confirmReplace?: boolean;
}

/** `POST /api/backup/restore/init` 成功载荷。 */
export interface BackupRestoreInitPayload {
  readonly restoreId: string;
  readonly chunkSize: number;
  readonly maxConcurrency: number;
}

/** `POST /api/backup/restore/:restoreId/commit` 请求。 */
export interface BackupRestoreCommitRequest {
  readonly confirmReplace?: boolean;
}

/** `POST /api/backup/restore/:restoreId/commit` 成功载荷。 */
export interface BackupRestoreCommitPayload {
  readonly siteName: string;
  readonly restoredFiles: number;
  readonly gitRestored: boolean;
  readonly initializedGit: boolean;
  readonly restoredAt: string;
}

/** 分片恢复上传进度回调载荷。 */
export interface BackupRestoreProgress {
  readonly phase: 'hashing' | 'uploading' | 'committing';
  readonly uploadedChunks: number;
  readonly totalChunks: number;
}

/** 受支持的外接 AI 桌面工具标识（ADR-0103 / D-304 / ADR-0108）。 */
export type McpClientId =
  | 'claude-desktop'
  | 'cursor'
  | 'windsurf'
  | 'codex'
  | 'claude-code'
  | 'antigravity'
  | 'vscode'
  | 'trae'
  | 'cherry-studio'
  | 'chatbox'
  | 'jan';

export interface McpClientPresetView {
  readonly id: McpClientId;
  readonly format: 'json' | 'toml';
  readonly configPath: string | null;
  readonly exists: boolean | null;
  readonly snippet: string;
  readonly canAutoApply: boolean;
  readonly remoteConfigMode?: 'json-config' | 'toml-config' | 'connector-ui';
}

/** `GET /api/mcp/presets` 载荷。 */
export interface McpPresetsPayload {
  readonly runtimeMode: RuntimeModeView;
  readonly canAutoApply: boolean;
  readonly projectRoot: string | null;
  readonly siteName: string;
  readonly serverName: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cliCommand?: string;
  readonly genericJson: string;
  readonly clients: readonly McpClientPresetView[];
  readonly remoteEndpointUrl?: string;
  readonly remoteOriginConfigured?: boolean;
  readonly remoteTransport?: 'http-json-rpc';
  readonly bearerHeaderName?: 'Authorization';
}

/** `POST /api/mcp/apply` 成功载荷。 */
export interface McpApplyPayload {
  readonly clientId: McpClientId;
  readonly configPath: string;
  readonly backupPath: string | null;
  readonly createdNew: boolean;
  readonly serverName: string;
  readonly appliedAt: string;
}

/** 第 2 期桌面端多平台一键同步上线（ADR-0106 / D-307，纯无密钥投影）。 */
export type DeploySyncPlatformView = 'cloudflare-pages' | 'github-pages' | 'alibaba-oss';

export interface CloudflareTargetView {
  readonly platform: 'cloudflare-pages';
  readonly accountId: string;
  readonly projectName: string;
  readonly branch: string;
  readonly environment: 'production' | 'preview';
  readonly customDomain?: string;
}

export interface GitHubTargetView {
  readonly platform: 'github-pages';
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  readonly publishDir: '/' | '/docs';
  readonly customDomain?: string;
}

export interface AlibabaOssTargetView {
  readonly platform: 'alibaba-oss';
  readonly region: string;
  readonly bucket: string;
  readonly prefix?: string;
  readonly customDomain?: string;
}

export type DeploySyncTargetView = CloudflareTargetView | GitHubTargetView | AlibabaOssTargetView;

export interface DeployLedgerEntryView {
  readonly id: string;
  readonly platform: string;
  readonly url: string;
  readonly customDomain?: string;
  readonly basePath: string;
  readonly projectOrBucket: string;
  readonly editionTag?: string;
  readonly publishedAt: string;
  readonly verifyStatus: 'passed' | 'warnings' | 'failed' | 'unverified';
  readonly filesCount?: number;
  readonly note?: string;
  readonly remoteDeploymentId?: string;
  readonly commitSha?: string;
  readonly snapshotId?: string;
}

export interface DeploySnapshotEntryView {
  readonly snapshotId: string;
  readonly platform: DeploySyncPlatformView;
  readonly targetKey: string;
  readonly editionTag?: string;
  readonly createdAt: string;
  readonly fileCount: number;
  readonly totalBytes: number;
}

export interface DeployOverviewPayload {
  readonly targets: {
    readonly schemaVersion: 1;
    readonly targets: Readonly<Partial<Record<DeploySyncPlatformView, DeploySyncTargetView>>>;
  };
  readonly ledger: {
    readonly schemaVersion: 1;
    readonly updatedAt: string | null;
    readonly latest: DeployLedgerEntryView | null;
    readonly history: readonly DeployLedgerEntryView[];
  };
  readonly snapshots: {
    readonly snapshots: readonly DeploySnapshotEntryView[];
    readonly totalBytes: number;
  };
}

export interface DeployBundleSummaryView {
  readonly layout: 'single-flat' | 'multi-locale';
  readonly locales: readonly string[];
  readonly basePath: string;
  readonly totalFiles: number;
  readonly totalBytes: number;
  readonly maxFileBytes: number;
  readonly maxFilePath: string;
  readonly hasNoJekyll: boolean;
  readonly hasHeaders: boolean;
  readonly hasRootGateway: boolean;
}

export interface DeploySyncNoticeView {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
}

export interface DeployPreflightPayload {
  readonly ok: boolean;
  readonly platform: DeploySyncPlatformView;
  readonly resolvedUrl?: string;
  readonly notices: readonly DeploySyncNoticeView[];
  readonly bundle: DeployBundleSummaryView | null;
}

export interface DeploySyncPlanPayload {
  readonly platform: DeploySyncPlatformView;
  readonly bundle: DeployBundleSummaryView;
  readonly diff: {
    readonly added: readonly string[];
    readonly updated: readonly string[];
    readonly deleted: readonly string[];
    readonly unchangedCount: number;
  };
  readonly notices: readonly DeploySyncNoticeView[];
  readonly managedManifestFound: boolean;
  readonly resolvedUrl?: string;
}

export interface DeploySyncExecutionResultView {
  readonly ok: boolean;
  readonly platform: DeploySyncPlatformView;
  readonly url?: string;
  readonly uploadedCount: number;
  readonly deletedCount: number;
  readonly skippedCount?: number;
  readonly remoteDeploymentId?: string;
  readonly commitSha?: string;
  readonly snapshotId?: string;
  readonly error?: string;
}

export type DeployTaskStatusPayload =
  | {
      readonly taskId: string;
      readonly kind: 'sync' | 'rollback';
      readonly status: 'running';
    }
  | {
      readonly taskId: string;
      readonly kind: 'sync' | 'rollback';
      readonly status: 'done';
      readonly result: DeploySyncExecutionResultView;
    };

export interface DeployClearSnapshotsPayload {
  readonly clearedCount: number;
  readonly freedBytes: number;
}

/** `GET /api/site-templates` 单页摘要。 */
export interface SiteTemplatePageSummaryView {
  readonly kind: 'home' | 'about' | 'gallery' | 'detail-preset' | 'custom';
  readonly title: string;
  readonly blockIds: readonly string[];
}

/** `GET /api/site-templates` 单个整站起手模板摘要。 */
export interface SiteTemplateSummaryView {
  readonly id: string;
  readonly category: string;
  readonly name: Localized<string>;
  readonly description: Localized<string>;
  readonly styleFamilyId: string;
  readonly defaultTheme: SiteThemeView;
  readonly pageCount: number;
  readonly pages: readonly SiteTemplatePageSummaryView[];
}

/** `GET /api/site-templates` 载荷。 */
export interface SiteTemplatesPayload {
  readonly templates: readonly SiteTemplateSummaryView[];
}

export type StyleSwapModeView = 'theme-only' | 'remap-blocks' | 'rebuild-starter';

export type StyleSwapRequest =
  | { readonly mode: 'theme-only'; readonly theme: SiteThemeView }
  | {
      readonly mode: 'remap-blocks';
      readonly targetFamilyId: string;
      readonly theme?: SiteThemeView;
    }
  | { readonly mode: 'rebuild-starter'; readonly starterTemplateId: string };

export interface StyleSwapKeptBlockView {
  readonly pageId: string;
  readonly pageTitle: string;
  readonly blockId: string;
  readonly reason: string;
}

export type StyleSwapPayload =
  | {
      readonly snapshotId: string;
      readonly mode: 'theme-only';
      readonly fromFamilyId: string | null;
      readonly toFamilyId: string | null;
      readonly theme: SiteThemeView;
    }
  | {
      readonly snapshotId: string;
      readonly mode: 'remap-blocks';
      readonly fromFamilyId: string | null;
      readonly toFamilyId: string;
      readonly updatedPageIds: readonly string[];
      readonly remappedCount: number;
      readonly keptCount: number;
      readonly keptBlocks: readonly StyleSwapKeptBlockView[];
    }
  | {
      readonly snapshotId: string;
      readonly mode: 'rebuild-starter';
      readonly fromFamilyId: string | null;
      readonly toFamilyId: string | null;
      readonly starterTemplateId: string;
      readonly createdPageIds: readonly string[];
      readonly archivedPageIds: readonly string[];
    };

export type StyleSwapSnapshotPayload =
  | { readonly available: false }
  | {
      readonly available: true;
      readonly snapshotId: string;
      readonly createdAt: string;
      readonly mode: StyleSwapModeView;
      readonly fromFamilyId: string | null;
      readonly toFamilyId: string | null;
      readonly starterTemplateId: string | null;
    };

export interface StyleSwapRestorePayload {
  readonly restoredSnapshotId: string;
  readonly mode: StyleSwapModeView;
  readonly restoredPageCount: number;
}
