/**
 * Work（作品）：docs/specs/data-model.md §5。
 * 组照是独立作品而非照片列表；一图组照属运行时规则（I-08），不在 schema 里拦。
 */
import { z } from 'zod';
import { zId, zLocalized } from './primitives.js';

/** 自定义文字栏；复用已有栏按 key 命中，不按 label（M03-R05）。 */
export const CustomFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.string(),
});
export type CustomField = z.infer<typeof CustomFieldSchema>;

const WorkBaseSchema = z.object({
  id: zId,
  kind: z.enum(['single', 'series']),
  /** 显示字符 ≤20 是校验器规则 I-03，不在 schema 里截断。 */
  title: z.string(),
  /** 可选多语言标题映射（缺省或缺键回退 `title`，向后兼容 v1/v2，ADR-0117 / D-318）。 */
  titleLocalized: zLocalized(z.string()).optional(),
  text: zLocalized(z.string()),
  customFields: z.array(CustomFieldSchema),
  createdAt: z.iso.datetime(),
  /**
   * 撤下：文件与地址保留、站点不出现（ADR-0041 / D-179，镜像 `Page.withdrawn`）。
   * 详情地址的产物落 `kind: 'withdrawn'` 说明页（build-output.md §9）；
   * 取材展开按静默过滤处理，不产诊断（D-162 排除口径）。
   */
  withdrawn: z.boolean().default(false),
});

/** 单图作品：恰好一张图。 */
export const SingleWorkSchema = WorkBaseSchema.extend({
  kind: z.literal('single'),
  assetId: zId,
});
export type SingleWork = z.infer<typeof SingleWorkSchema>;

/** 组照：members 有序、至少一张；同一张图可进多个组照（M04-R02）。 */
export const SeriesWorkSchema = WorkBaseSchema.extend({
  kind: z.literal('series'),
  members: z.array(zId).min(1),
  /** null = 跟随首张，成员重排时封面自动跟着动（M04-R02）。 */
  coverAssetId: zId.nullable(),
  sceneNotes: z.record(zId, z.string()),
  /** 可选多语言组内场景补充映射，按 assetId 索引（缺省或缺键回退 `sceneNotes[assetId]`，ADR-0117 / D-318）。 */
  sceneNotesLocalized: z.record(zId, zLocalized(z.string())).optional(),
});
export type SeriesWork = z.infer<typeof SeriesWorkSchema>;

/** 作品判别联合：单图没有 members，组照没有 assetId，让非法态在类型层就不存在。 */
export const WorkSchema = z.discriminatedUnion('kind', [SingleWorkSchema, SeriesWorkSchema]);
export type Work = z.infer<typeof WorkSchema>;
