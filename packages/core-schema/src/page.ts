/**
 * Page / Module（页面与展示单元）：docs/specs/data-model.md §6.2、§6.3。
 * 页面地址在 Project.addresses 里按语言存，页面自身不带 slug（P-3）。
 */
import { z } from 'zod';
import { BlockInstanceSchema, ExactVersionSchema } from './block.js';
import { zId, zLocalized } from './primitives.js';
import { PageHeadingModeSchema } from './theme.js';

/** 页面类型；detail-preset 是作品详情版式预设，不是逐张照片建页（M01-R02）。 */
export const PageKindSchema = z.enum(['home', 'about', 'gallery', 'detail-preset', 'custom']);
export type PageKind = z.infer<typeof PageKindSchema>;

/** 目录项目标；missing 可保存，发布前需处理（data-model.md §6.3）。 */
export const CatalogEntrySchema = z.object({
  title: z.string(),
  intro: z.string(),
  imageAssetId: zId.nullable(),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('page'), pageId: zId }),
    z.object({ kind: z.literal('section'), index: z.number().int() }),
    z.object({ kind: z.literal('missing') }),
  ]),
  showCount: z.boolean(),
});
export type CatalogEntry = z.infer<typeof CatalogEntrySchema>;

/** 展列取材：follow 跟合集（含子合集与否），fixed 固定成员与排序（M05-R03、M05-R04）。 */
export const GallerySourceSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('follow'),
    collectionId: zId,
    includeDescendants: z.boolean(),
  }),
  z.object({ mode: z.literal('fixed'), workIds: z.array(zId) }),
]);
export type GallerySource = z.infer<typeof GallerySourceSchema>;

/** 模块只有三类：目录 / 章节 / 展列；不设自由 HTML 模块（M05-R03–R07）。 */
export const ModuleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('catalog'), entries: z.array(CatalogEntrySchema) }),
  z.object({
    type: z.literal('section'),
    title: z.string(),
    intro: zLocalized(z.string()),
    source: GallerySourceSchema,
  }),
  z.object({
    type: z.literal('gallery'),
    title: z.string(),
    source: GallerySourceSchema,
  }),
]);
export type Module = z.infer<typeof ModuleSchema>;

/** 页面；inNavigation 默认 false，自建页不自动入导航（M05-R02）。 */
export const PageSchema = z.object({
  id: zId,
  kind: PageKindSchema,
  parentId: zId.nullable(),
  title: z.string(),
  /** 可选多语言标题映射（缺省或缺键回退 `title`，向后兼容 v1/v2，ADR-0117 / D-318）。 */
  titleLocalized: zLocalized(z.string()).optional(),
  intro: zLocalized(z.string()),
  modules: z.array(ModuleSchema),
  inNavigation: z.boolean(),
  order: z.number().int(),
  /**
   * 撤下：地址保留在 `project.addresses`，页不进导航与 sitemap，
   * 产物为 `kind: 'withdrawn'`（ADR-0016 / D-069、build-output.md §9）。
   */
  withdrawn: z.boolean().default(false),
});
export type Page = z.infer<typeof PageSchema>;

export const PageChromeSchema = z
  .object({
    navigation: z.enum(['auto', 'neutral']),
    footer: z.enum(['auto', 'neutral']),
  })
  .strict();

export const PageOriginCompositionSchema = z
  .object({
    id: zId,
    version: ExactVersionSchema,
    digest: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export const PageLayoutSchema = z
  .object({
    mode: z.literal('blocks'),
    blocks: z.array(BlockInstanceSchema),
    chrome: PageChromeSchema,
    originComposition: PageOriginCompositionSchema.optional(),
    /** 缺省等同 'auto'：若首块自带标题区/开场区则自动抑制系统页头 .psb-page-heading。 */
    pageHeading: PageHeadingModeSchema.optional(),
  })
  .strict();
export type PageLayout = z.infer<typeof PageLayoutSchema>;

export const PageV2Schema = z
  .object({
    id: zId,
    kind: PageKindSchema,
    parentId: zId.nullable(),
    title: z.string(),
    /** 可选多语言标题映射（缺省或缺键回退 `title`，向后兼容 v1/v2，ADR-0117 / D-318）。 */
    titleLocalized: zLocalized(z.string()).optional(),
    intro: zLocalized(z.string()),
    inNavigation: z.boolean(),
    order: z.number().int(),
    withdrawn: z.boolean().default(false),
    layout: PageLayoutSchema,
  })
  .strict();
export type PageV2 = z.infer<typeof PageV2Schema>;
