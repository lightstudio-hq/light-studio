/**
 * 基础类型：docs/specs/data-model.md §3。
 * 只做形状与格式校验，不做任何 I/O（docs/architecture/packages.md §5.1）。
 */
import { z } from 'zod';

/**
 * 显示字符计数用字素簇，不用 `.length`（data-model.md §3 不变量）。
 * 口径单点在这里：改成别的计数方式只改这一处。
 */
const graphemeSegmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });

/** 字素簇计数：emoji 与组合字符按一个显示字符算（data-model.md §3、Q-02）。 */
export function graphemeCount(text: string): number {
  return [...graphemeSegmenter.segment(text)].length;
}

/** ULID：26 字符、时间有序、可排序（data-model.md §3）。 */
export const zId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'ulid');

/** 语言标签，BCP-47 子集（data-model.md §3）。 */
export const zLocale = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/);

/** 素材指纹：原始字节的 sha256，小写十六进制（data-model.md §3）。 */
export const zSha256 = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * 显示字符上限（data-model.md §3、§7 I-03）。
 * 这里的 message 只是 zod 内部占位；诊断只取 code 与 params（ARCHITECTURE.md §6）。
 */
export const zDisplayText = (max: number) =>
  z.string().refine((text) => graphemeCount(text) <= max, `不得超过 ${max} 个显示字符`);

/**
 * 部署子路径前缀（data-model.md §6.4、ADR-0016 / D-068）：
 * 空串，或以 `/` 开头、不以 `/` 结尾、只含路径安全字符（字母、数字、`.`、`_`、`~`、`-`）。
 * 它是 `project.json` 的字段而不是构建参数——产物要自证自己部署在哪个前缀下。
 */
export const zBasePath = z
  .string()
  .regex(/^(?:|(?:\/(?!(?:\.\.?)(?:\/|$))[A-Za-z0-9._~-]+)+)$/, 'basePath');

/**
 * 按语言存的一份内容。缺某语言时渲染层回退到 `site.sourceLocale`，
 * 但地址不继承：没有该语言地址 = 该语言未发布（data-model.md §3、D-021）。
 */
export type Localized<T> = Partial<Record<string, T>>;

/**
 * zLocalized：运行时就是 `z.record(zLocale, inner)`，TS 输出收窄为 `Localized<T>`
 * （缺键 = 该语言没有这份内容）。只改类型标注，不改变任何校验行为。
 */
export function zLocalized<T extends z.ZodType>(inner: T): z.ZodType<Localized<z.infer<T>>> {
  return z.record(zLocale, inner);
}
