/** W16 block instances and content binding shapes. */
import { z } from 'zod';

import { zId, zLocale, zLocalized, zSha256 } from './primitives.js';
import { BlockClickActionSchema, BlockSurfaceSchema, LinkRoleSchema } from './theme.js';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export const BlockSlugSchema = z.string().regex(SLUG_PATTERN, 'slug');
export const ExactVersionSchema = z.string().regex(SEMVER_PATTERN, 'semver');
export const StyleFamilyReferenceSchema = z
  .object({
    id: BlockSlugSchema,
    version: ExactVersionSchema,
    digest: zSha256,
  })
  .strict();
export type StyleFamilyReference = z.infer<typeof StyleFamilyReferenceSchema>;

export const JsonValueSchema: z.ZodType<
  string | number | boolean | null | { [key: string]: unknown } | unknown[]
> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
  ]),
);

export const ParamsSchema = z.record(z.string(), JsonValueSchema);
export type Params = z.infer<typeof ParamsSchema>;

const EXTERNAL_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/u;
const SAFE_MAILTO_ADDR_RE = /^[^\s@/?#]+@[^\s@/?#]+$/u;
const SAFE_TEL_BODY_RE = /^\+?(?=.*\d)[0-9().-]{1,32}$/u;

function hasControlOrWhitespace(raw: string): boolean {
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || /\s/u.test(raw[index]!)) {
      return true;
    }
  }
  return false;
}

/**
 * 校验外部链接目标（ADR-0093 / D-277）：仅允许 https://、http://、mailto:、tel:，
 * 严禁控制字符/空白注入及 javascript:、vbscript:、data:、file: 等危险前缀。
 */
export function isSafeExternalUrl(raw: string): boolean {
  if (raw === '' || raw.length > 2048 || hasControlOrWhitespace(raw)) {
    return false;
  }
  const match = EXTERNAL_SCHEME_RE.exec(raw);
  if (match === null) {
    return false;
  }
  const scheme = match[1]!.toLowerCase();
  if (scheme === 'https' || scheme === 'http') {
    if (!/^https?:\/\//i.test(raw)) {
      return false;
    }
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
        parsed.hostname.length === 0
      ) {
        return false;
      }
      if (parsed.hostname.toLowerCase() === 'beian.mps.gov.cn') {
        const codeMatch = /(?:^|[?#&])code=([^&#]*)/iu.exec(`${parsed.search}${parsed.hash}`);
        if (codeMatch !== null && !/^\d+$/u.test(codeMatch[1] ?? '')) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }
  if (scheme === 'mailto') {
    const body = raw.slice('mailto:'.length);
    const address = body.split('?', 1)[0] ?? '';
    return SAFE_MAILTO_ADDR_RE.test(address);
  }
  if (scheme === 'tel') {
    const body = raw.slice('tel:'.length);
    return SAFE_TEL_BODY_RE.test(body);
  }
  return false;
}

export const SafeExternalUrlSchema = z.string().refine(isSafeExternalUrl, {
  message: 'safe-external-url',
});

export const LinkTargetSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('page'), pageId: zId }).strict(),
  z.object({ type: z.literal('work'), workId: zId }).strict(),
  z.object({ type: z.literal('block-anchor'), pageId: zId, instanceId: zId }).strict(),
  z.object({ type: z.literal('external'), url: SafeExternalUrlSchema }).strict(),
]);
export type LinkTarget = z.infer<typeof LinkTargetSchema>;

const LinkEntrySchema = z
  .object({
    label: z.record(zLocale, z.string()),
    target: LinkTargetSchema,
    role: LinkRoleSchema.optional(),
  })
  .strict();

export const BindingItemOverrideSchema = z
  .object({
    title: zLocalized(z.string()).optional(),
    text: zLocalized(z.string()).optional(),
    locationName: zLocalized(z.string()).optional(),
  })
  .strict();
export type BindingItemOverride = z.infer<typeof BindingItemOverrideSchema>;

export const COLLECTION_SORT_MODES = [
  'collection',
  'captured-desc',
  'captured-asc',
  'title-asc',
] as const;
export const CollectionSortBySchema = z.enum(COLLECTION_SORT_MODES);
export type CollectionSortBy = z.infer<typeof CollectionSortBySchema>;

export const BindingSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('collection'),
      collectionId: zId,
      includeDescendants: z.boolean(),
      selection: z.literal('all'),
      sortBy: CollectionSortBySchema.optional(),
      limit: z.number().int().positive().optional(),
      expand: z.enum(['cover', 'members']).optional(),
      itemOverrides: z.record(zId, BindingItemOverrideSchema).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('works'),
      workIds: z.array(zId),
      expand: z.enum(['cover', 'members']).optional(),
      limit: z.number().int().positive().optional(),
      itemOverrides: z.record(zId, BindingItemOverrideSchema).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('assets'),
      assetIds: z.array(zId),
      limit: z.number().int().positive().optional(),
      itemOverrides: z.record(zId, BindingItemOverrideSchema).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('entity-field'),
      entity: z.enum(['site', 'page', 'work', 'asset']),
      id: zId.optional(),
      field: BlockSlugSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('text'),
      value: z.record(zLocale, z.string()),
      format: z.enum(['plain', 'rich']).optional(),
    })
    .strict(),
  z.object({ type: z.literal('current-work'), fields: z.array(BlockSlugSchema).min(1) }).strict(),
  z.object({ type: z.literal('links'), entries: z.array(LinkEntrySchema) }).strict(),
]);
export type Binding = z.infer<typeof BindingSchema>;

export const FallbackSchema = z
  .object({
    mode: z.literal('neutral-insufficient'),
    acknowledgedDigest: zSha256,
  })
  .strict();

export const DesignBlockInstanceSchema = z
  .object({
    source: z.literal('design'),
    instanceId: zId,
    blockId: BlockSlugSchema,
    blockVersion: ExactVersionSchema,
    variantId: BlockSlugSchema,
    family: StyleFamilyReferenceSchema.optional(),
    params: ParamsSchema,
    bindings: z.record(BlockSlugSchema, BindingSchema),
    fallbacks: z.record(BlockSlugSchema, FallbackSchema).optional(),
    surface: BlockSurfaceSchema.optional(),
    clickAction: BlockClickActionSchema.optional(),
    blockLink: LinkTargetSchema.optional(),
  })
  .strict();
export type DesignBlockInstance = z.infer<typeof DesignBlockInstanceSchema>;

export const ProjectBlockInstanceSchema = z
  .object({
    source: z.literal('project'),
    instanceId: zId,
    blockId: BlockSlugSchema,
    blockVersion: ExactVersionSchema,
    variantId: BlockSlugSchema,
    params: ParamsSchema,
    bindings: z.record(BlockSlugSchema, BindingSchema),
    fallbacks: z.record(BlockSlugSchema, FallbackSchema).optional(),
    surface: BlockSurfaceSchema.optional(),
    clickAction: BlockClickActionSchema.optional(),
    blockLink: LinkTargetSchema.optional(),
  })
  .strict();
export type ProjectBlockInstance = z.infer<typeof ProjectBlockInstanceSchema>;

export const SystemBlockInstanceSchema = z
  .object({
    source: z.literal('system'),
    instanceId: zId,
    blockId: z.enum(['system.legacy-module', 'system.legacy-body']),
    blockVersion: ExactVersionSchema,
    variantId: BlockSlugSchema,
    params: z.object({}).strict(),
    bindings: z.object({}).strict(),
    legacyPayload: z.union([z.string(), z.record(z.string(), z.unknown())]),
  })
  .strict();
export type SystemBlockInstance = z.infer<typeof SystemBlockInstanceSchema>;

export const BlockInstanceSchema = z.discriminatedUnion('source', [
  DesignBlockInstanceSchema,
  ProjectBlockInstanceSchema,
  SystemBlockInstanceSchema,
]);
export type BlockInstance = z.infer<typeof BlockInstanceSchema>;
