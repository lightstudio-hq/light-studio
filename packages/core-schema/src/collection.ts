/**
 * Collection（合集）：docs/specs/data-model.md §6.1。
 * 成员是 work id 的引用，不复制；合集没有 path / slug（M05-R01）。
 */
import { z } from 'zod';
import { zId, zLocalized } from './primitives.js';

/** 合集；parentId=null 为根，删除父合集前先安置子合集属校验规则 G-04。 */
export const CollectionSchema = z.object({
  id: zId,
  parentId: zId.nullable(),
  /** 显示字符 ≤20 是校验器规则 I-03。 */
  name: z.string(),
  /** 可选多语言合集名映射（缺省或缺键回退 `name`，向后兼容 v1/v2，ADR-0117 / D-318）。 */
  nameLocalized: zLocalized(z.string()).optional(),
  order: z.number().int(),
  workIds: z.array(zId),
  /**
   * 撤下：成员不进 `follow` 展开与目录计数（ADR-0041 / D-179，镜像 `Page.withdrawn`）；
   * 子合集不受牵连（D-131 不级联）。合集无地址，撤下不产生任何产物形态。
   */
  withdrawn: z.boolean().default(false),
});
export type Collection = z.infer<typeof CollectionSchema>;
