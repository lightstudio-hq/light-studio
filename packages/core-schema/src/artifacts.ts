/**
 * 构建产物与渲染链的共享形状：docs/specs/build-output.md §3、§3.1、§3.2、§4、§5、§9，
 * ADR-0016 / D-067～D-073。
 *
 * 本文件只放**形状、zod schema 与纯路径约定**，不放任何带 I/O 的算法：指纹怎么算、
 * 过期怎么判在 `compose`，渲染上下文与插槽填充在 `site-runtime`。两个包都只从这里转发
 * 类型，不另写一份（D-052 / D-070）。
 *
 * 两个刻意的取舍：
 * 1. `ComposeInput` 不接收模板束：`compose` 是纯函数、不读盘也不做模板加载；契约校验
 *    （`contractVersion` / `slots.accepts`）归编排层先 `loadTemplate` 再调 `composeSite`（ADR-0017 / D-074）。
 * 2. `SlotAssignment` 不在这里：它的 `slot` 字段类型（`SlotName`）归 `templates`（L3），
 *    且只有 `site-runtime` 消费，所以落在 `site-runtime`（ADR-0017 / D-075）。
 */
import { z } from 'zod';
import type {
  Asset,
  AssetAmbientColors,
  AssetFocalPoint,
  AssetRotation,
  ExifSummary,
  ParamItem,
} from './asset.js';
import type { Collection } from './collection.js';
import type { Diagnostic } from './diagnostics.js';
import type { Module, Page, PageKind } from './page.js';
import type { Project } from './project.js';
import type { Localized } from './primitives.js';
import type { Work } from './work.js';
import { zBasePath, zId, zLocale, zSha256 } from './primitives.js';

/* ------------------------------------------------------------------------------------------ */
/* 基础：注入的哈希原语与源文件摘要                                                             */
/* ------------------------------------------------------------------------------------------ */

/**
 * 注入的哈希原语（ADR-0008）：唯一实现归 `packages/media`，
 * 本仓任何形状层都不落哈希实现（`build-output.md` §4.3、§14-3）。
 */
export type Sha256Hex = (bytes: Uint8Array) => string;

/** 一个源文件的路径与内容摘要（`build-output.md` §4.1、`PageArtifact.inputs`）。 */
export interface SourceFileDigest {
  path: string;
  sha256: string;
}

/** 带作用域的源文件摘要：`compose` 按 `scope` 分桶算五类指纹（`build-output.md` §4.3）。 */
export interface ScopedSourceFile extends SourceFileDigest {
  scope: SourceFingerprintScope;
}

/** 五类输入指纹的作用域（ADR-0002 追加 `assets`；ADR-0016 / D-067 订正为五值）。 */
export const SourceFingerprintScopeSchema = z.enum([
  'content',
  'project',
  'templates',
  'renderer',
  'assets',
]);
export type SourceFingerprintScope = z.infer<typeof SourceFingerprintScopeSchema>;

/* ------------------------------------------------------------------------------------------ */
/* 产物级形状（site-manifest.json）                                                             */
/* ------------------------------------------------------------------------------------------ */

/** 四类页面产物（`build-output.md` §9、D-069）。 */
export const PageArtifactKindSchema = z.enum(['page', 'detail', 'moved-alias', 'withdrawn']);
export type PageArtifactKind = z.infer<typeof PageArtifactKindSchema>;

/** 相对产物根的路径：不带前导斜杠、不带反斜杠、含扩展名（`build-output.md` §3.1）。 */
const zRelativePath = z
  .string()
  .min(1)
  .refine((path) => !path.startsWith('/') && !path.includes('\\'), 'relative path');

/** 页面产物路径一律 `<slug>/index.html`（D-030）：不带前导斜杠、以 `.html` 结尾。 */
const zPageArtifactPath = z
  .string()
  .regex(/^(?:[^/]+\/)*[^/]+\.html$/, 'html artifact path')
  .refine((path) => !path.startsWith('/') && !path.includes('\\'), 'relative path');

/** 产物地址：支持子页多段路径（`parent/child`），拒绝空段、反斜杠、首尾斜杠与 `.` / `..`。 */
const zArtifactAddress = z
  .string()
  .min(1)
  .refine(
    (address) =>
      !address.includes('\\') &&
      !address.startsWith('/') &&
      !address.endsWith('/') &&
      address
        .split('/')
        .every((segment) => segment.length > 0 && segment !== '.' && segment !== '..'),
    'artifact address',
  );

/** 按路径升序（`build-output.md` §3.1：`inputs` 按路径排序）。 */
function isSortedByPath(entries: readonly SourceFileDigest[]): boolean {
  return entries.every(
    (entry, index) => index === 0 || (entries[index - 1]?.path ?? '') < entry.path,
  );
}

/** 其他语言的同 id 页面（D-018 / D-021：靠 id 关联，不靠地址推导）。 */
export interface HreflangEntry {
  locale: string;
  address: string;
}

/** 一个页面产物的形状（`build-output.md` §3.1）。 */
export const PageArtifactSchema = z.object({
  id: zId,
  kind: PageArtifactKindSchema,
  path: zPageArtifactPath,
  address: zArtifactAddress,
  title: z.string(),
  bytes: z.number().int().nonnegative(),
  sha256: zSha256,
  inputDigest: zSha256,
  inputScopes: z
    .object({
      content: zSha256,
      project: zSha256,
      templates: zSha256,
      renderer: zSha256,
      assets: zSha256,
    })
    .optional(),
  inputs: z
    .array(z.object({ path: zRelativePath, sha256: zSha256 }))
    .refine(isSortedByPath, 'inputs 必须按 path 升序'),
  indexable: z.boolean(),
  hreflang: z.array(z.object({ locale: zLocale, address: zArtifactAddress })),
});
export type PageArtifact = z.infer<typeof PageArtifactSchema>;

/** 一张派生图的一个档位（`build-output.md` §3.2、§7）。 */
export const AssetArtifactFileSchema = z.object({
  path: zRelativePath,
  w: z.number().int().positive(),
  format: z.enum(['avif', 'webp', 'jpeg']),
  bytes: z.number().int().nonnegative(),
  sha256: zSha256,
});
export type AssetArtifactFile = z.infer<typeof AssetArtifactFileSchema>;

/** 引用闭包内的一张图及其全部档位（`build-output.md` §3.2：按 `w` 升序）。 */
export const AssetArtifactSchema = z.object({
  assetId: zId,
  sha256: zSha256,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  files: z.array(AssetArtifactFileSchema).refine(
    // §7 规定每档固定生成 webp + avif 两格式：同一 w 必然有两个文件，「升序」只能按
    // 非严格（≤）校验；严格 < 会把契约自己要求的同宽双格式判成非法（D-094 接线实测）。
    (files) => files.every((file, index) => index === 0 || (files[index - 1]?.w ?? 0) <= file.w),
    'files 必须按 w 升序（同 w 允许多格式）',
  ),
  usedBy: z.array(zId),
});
export type AssetArtifact = z.infer<typeof AssetArtifactSchema>;

/** `builtAt`：ISO 8601、UTC、毫秒（`build-output.md` §3；只展示，禁入指纹）。 */
const zBuiltAt = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'utc millisecond timestamp');

/** `site-manifest.json` 的形状（`build-output.md` §3）。 */
export const SiteManifestSchema = z.object({
  schemaVersion: z.literal(1),
  toolVersion: z.string().min(1),
  renderContractVersion: z.number().int().positive(),
  builtAt: zBuiltAt,
  buildId: zId,
  locale: zLocale,
  sourceLocale: zLocale,
  preset: z.string().min(1),
  presetDigest: zSha256,
  site: z.object({ name: z.string(), author: z.string(), basePath: zBasePath }),
  pages: z.array(PageArtifactSchema),
  assets: z.array(AssetArtifactSchema),
  sourceFingerprints: z.object({
    content: zSha256,
    project: zSha256,
    templates: zSha256,
    renderer: zSha256,
    assets: zSha256,
  }),
  inputCounts: z.object({
    works: z.number().int().nonnegative(),
    assets: z.number().int().nonnegative(),
    pages: z.number().int().nonnegative(),
    collections: z.number().int().nonnegative(),
  }),
  warnings: z.record(z.string(), z.number().int().nonnegative()).default({}),
});
export type SiteManifest = z.infer<typeof SiteManifestSchema>;

/** 骨架里的页面产物：还没有渲染，所以没有 `bytes` / `sha256`（D-073）。 */
export type PageArtifactSkeleton = Omit<PageArtifact, 'bytes' | 'sha256'>;

/**
 * 骨架 manifest（D-073）：`composeSite` 的产物，不含 `builtAt` / `warnings`，
 * `pages[]` 也还没有 `bytes` / `sha256`。`RenderContext.manifestDigest` 取它的规范序列化摘要。
 */
export type SiteManifestSkeleton = Omit<SiteManifest, 'pages' | 'builtAt' | 'warnings'> & {
  pages: PageArtifactSkeleton[];
};

/** 产物过期判定的三段语义（`build-output.md` §5）。 */
export type ArtifactFreshness =
  | { state: 'fresh' }
  | { state: 'stale'; scopes: SourceFingerprintScope[] }
  | { state: 'unknown'; reason: 'tool-version' | 'schema-version' };

/* ------------------------------------------------------------------------------------------ */
/* 渲染链形状（compose 产出 → site-runtime 消费）                                               */
/* ------------------------------------------------------------------------------------------ */

/** 一张图在本次构建里的渲染视图：用的是 `AssetArtifact.files` 里已规划的档位。 */
export interface ComposedImage {
  assetId: string;
  sha256: string;
  width: number;
  height: number;
  alt: string;
  files: AssetArtifactFile[];
  /** 本地化照片说明（Asset.text 按构建语言回退）；可选以向后兼容旧构造。 */
  text?: string;
  /** 作者填写地点名称（Asset.locationName 按构建语言回退）；可选。 */
  locationName?: string;
  /** 板块局部 itemOverrides 覆写的标题；可选。 */
  titleOverride?: string;
  /** 板块局部 itemOverrides 覆写的图注；可选。 */
  textOverride?: string;
  /** 板块局部 itemOverrides 覆写的地点名称；可选。 */
  locationNameOverride?: string;
  /** 相机参数摘要（location 强制脱敏为 null）；可选以向后兼容旧构造。 */
  exif?: ExifSummary | null;
  /** 照片可读参数列表（受 settings.params.enabled 控制）；可选以向后兼容旧构造。 */
  params?: readonly ParamItem[];
  /** 顺时针无损旋转角度（0 | 90 | 180 | 270）；可选（ADR-0104 / D-305）。 */
  rotation?: AssetRotation | undefined;
  /** 归一化构图焦点坐标（0..1）；可选（ADR-0104 / D-305）。 */
  focalPoint?: AssetFocalPoint | undefined;
  /** 图像旋正后上下半区柔和平均色（#rrggbb）；可选（ADR-0104 / D-305）。 */
  ambientColors?: AssetAmbientColors | undefined;
  /** 高清大图档位相对地址（供公开站全屏灯箱按需加载）；可选（ADR-0104 / D-305）。 */
  fullImage?: string | undefined;
}

/** 目录项展开后的目标：目标页未在本语言发布时为 `null`（不猜地址，D-021）。 */
export interface ComposedCatalogEntry {
  title: string;
  intro: string;
  showCount: boolean;
  /** `showCount` 要显示的数字：目标可数时给数字，算不出时 `null`（ADR-0017 / D-079）。 */
  count: number | null;
  targetAddress: string | null;
  targetPath: string | null;
  image: ComposedImage | null;
}

/** 展列取材展开后的一件作品：详情页地址可能为空（作品详情不是 `Page` 实体）。 */
export interface ComposedWork {
  work: Work;
  cover: ComposedImage | null;
  images: ComposedImage[];
  detailAddress: string | null;
  detailPath: string | null;
}

/** 一个模块的展开数据；`type` 与 `Module.type` 一一对应，禁止模板侧再过滤或排序（§5）。 */
export interface ComposedModuleData {
  type: Module['type'];
  entries: ComposedCatalogEntry[];
  works: ComposedWork[];
}

/** 导航项：顺序与文案来自 `Project.navigation`，路径来自本次地址池（M08、I-10）。 */
export interface ComposedNavEntry {
  pageId: string;
  /** 自定义导航文案；缺目标语言时按 `Localized` 规则回退（D-021）。 */
  label: Localized<string>;
  order: number;
  path: string;
}

/** 一个待渲染页面：`PageArtifact` 的渲染期视图（D-070 的最小字段集）。 */
export interface ComposedPage {
  id: string;
  kind: PageArtifactKind;
  address: string;
  path: string;
  title: string;
  locale: string;
  sourceLocale: string;
  indexable: boolean;
  /** 模板版式：`Page.kind` 五种之一；作品详情页固定 `detail-preset`。 */
  layout: PageKind;
  page: Page | null;
  work: Work | null;
  modules: Module[];
  moduleData: ComposedModuleData[];
  hreflang: HreflangEntry[];
  /** `kind: 'moved-alias'` 时的旧 slug；其余为 `null`。 */
  movedFrom: string | null;
  /** `kind: 'moved-alias'` 时的去向；其余为 `null`。 */
  movedTo: { address: string; path: string; title: string } | null;
  inputs: SourceFileDigest[];
  inputScopes?: Record<SourceFingerprintScope, string>;
  inputDigest: string;
  blocking: Diagnostic[];
}

/**
 * `composeSite` 的产物（D-070 的最小字段集，另加 `basePath` / `warnings`）：
 * 一个语言的完整构建计划，manifest 还是骨架，页面字节要等渲染。
 */
export interface ComposedSite {
  locale: string;
  sourceLocale: string;
  preset: string;
  basePath: string;
  pages: ComposedPage[];
  /** 站内导航（`Project.navigation` 的投影，已过滤掉本语言未发布的页）；渲染层不再自行排序。 */
  navigation: ComposedNavEntry[];
  assets: AssetArtifact[];
  manifest: SiteManifestSkeleton;
  /** 阻塞级诊断（内容侧）：有这些的页面不得发布，但产物仍可生成以供排障。 */
  blocking: Diagnostic[];
  /** 非阻塞诊断：`finalizeManifest` 按 `code` 计数写进 manifest.warnings（D-067-7）。 */
  warnings: Diagnostic[];
}

/**
 * 已删除页面的落点输入（`build-output.md` §9、ADR-0038 §2.4、ADR-0041 §2.1）。
 *
 * 页面移入项目根 `.trash/` 后实体已不在 `content/`，但地址保留；compose 据此在
 * 旧地址上生成 `kind: 'withdrawn'` 说明页。由构建编排读 `.trash/manifest.json`
 * 后传入（compose 保持纯函数不读盘）；回收区缺失或清单损坏时调用方传空——
 * 退化为不生成、不报错（ADR-0038 §2.4）。
 */
export interface DeletedPageLanding {
  readonly id: string;
  readonly title: string;
}

/**
 * 已删除作品的落点输入（ADR-0038 §2.4「回原归属」、ROADMAP §4 执行条目 2）。
 *
 * 作品移入项目根 `.trash/` 后详情地址保留；compose 在旧地址上生成落点页——能解析出
 * 原归属（组照详情 / 所属合集的呈现页）时落 `moved-alias` 形态（带去向链接、无自动
 * 跳转，§9 既有唯一带去向的产物形态），解析不出时退化为无去向的 `withdrawn` 说明页。
 * 由构建编排读 `.trash/manifest.json` 与回收区作品文件后传入（compose 保持纯函数
 * 不读盘）；回收区缺失或清单损坏时调用方传空——不生成、不报错。
 *
 * 删除合集不进这里：合集没有地址（`data-model.md` §6.1），「回父合集/最外层」
 * （站长 2026-10-21 拍板）只记在删除时 `.trash/` 落点判定（`project-io` 的
 * `TrashLanding`）里，产物层没有可落的地址。
 */
export interface DeletedWorkLanding {
  readonly id: string;
  /** 删除时记录的标题（manifest `title`）；空串由 compose 回退 id。 */
  readonly title: string;
  /** 单图作品的照片 id（`kind:'single'` 且回收区 frontmatter 可读时才有；组照为 null）。 */
  readonly assetId: string | null;
  /** 删除时点所属合集 id（manifest `references.collectionIds` 快照，顺序即 collections.json 顺序）。 */
  readonly collectionIds: readonly string[];
}

/**
 * `composeSite` 的输入。不接收模板束：加载与契约校验归编排层（ADR-0017 / D-074）。
 */
export interface ComposeInput {
  project: Project;
  pages: Page[];
  works: Work[];
  collections: Collection[];
  assets: Asset[];
  /** 本次构建的语言；必须是 `project.site.locales` 之一。 */
  locale: string;
  /** `ulid`：本次构建标识（`build-output.md` §3）。 */
  buildId: string;
  /** 工具版本（B-Q07：semver，本地构建可带 `+g<sha>`）。 */
  toolVersion: string;
  /** 渲染契约版本（`RENDER_CONTRACT_VERSION`，同时写进 manifest 与 renderer 指纹）。 */
  renderContractVersion: number;
  /** `project.json` 与本次模板文件的摘要（`templates` scope 由 `scope` 标记的条目组成）。 */
  sourceFiles: ScopedSourceFile[];
  /**
   * 已由 `media` 派生好的图片档位清单（按 `assetId` 索引）。
   * `compose` 不生成派生图，只把这里已有的字节摘要写进 `AssetArtifact.files`；
   * 缺省时该图 `files` 为空数组（`site-runtime` 不输出 `srcset`）。见手记 A-03。
   */
  assetFiles?: Record<string, AssetArtifactFile[]>;
  /** 上一次发布的产物清单；首次构建不传（ADR-0016 / D-069）。 */
  prevManifest?: SiteManifest;
  /**
   * 发布级排除集合（ADR-0031 / D-162）：页面与作品不进产物，引用闭包按排除后重算。
   * 只在 `publish --exclude` 传入；`build` / 预览不接。
   */
  exclude?: {
    readonly pageIds: readonly string[];
    readonly workIds: readonly string[];
  };
  /**
   * 已删除页面的落点输入（ADR-0041 §2.1，形状见 `DeletedPageLanding`）：
   * 旧地址生成 `kind: 'withdrawn'` 说明页；缺省 = 回收区不可用，不生成也不报错。
   */
  deletedPages?: readonly DeletedPageLanding[];
  /**
   * 已删除作品的落点输入（ADR-0038 §2.4「回原归属」，形状见 `DeletedWorkLanding`）：
   * 旧地址按原归属生成带去向的 `moved-alias` 落点页，解析不出退化为 `withdrawn`；
   * 缺省 = 回收区不可用，不生成也不报错。
   */
  deletedWorks?: readonly DeletedWorkLanding[];
  /** 哈希原语，由调用方注入（ADR-0008）。 */
  sha256Hex: Sha256Hex;
}

/** 一次页面渲染的结果（D-070、D-073）。 */
export interface RenderedPage {
  kind: PageArtifactKind;
  path: string;
  html: string;
}

/**
 * 地址 → 页面产物路径（`build-output.md` §2 目录树）：首页固定根 `index.html`，其余
 * `<address>/index.html`。`index` 是首页保留字（ADR-0010 / D-059），所以只有首页会命中特例；
 * compose 与 site-runtime 共用本函数，避免两处各写一份（ADR-0017 / D-079）。
 */
export function pageArtifactPath(address: string): string {
  return address === 'index' ? 'index.html' : `${address}/index.html`;
}
