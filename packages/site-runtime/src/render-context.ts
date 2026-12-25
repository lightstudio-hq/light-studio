/**
 * 渲染上下文（packages.md §5.9）。
 *
 * 一次构建、一个语言的只读事实：`locale` 决定 `lang` 与文案回退，`basePath` 决定
 * 链接策略（build-output.md §8），`tokenNames` 是本语言允许写出的 CSS 变量白名单，
 * `manifestDigest` 是骨架 manifest 的规范序列化摘要（D-073）。
 *
 * 渲染器只消费它，不回写、不读盘、不读时间。
 */
export interface RenderContext {
  /** 本次构建的语言（`html[lang]` 与 `t()` 的 locale）。 */
  locale: string;
  /** 内容回退语言（字段缺失时先用它，再退到任意可用值）。 */
  sourceLocale: string;
  /** 站点部署前缀；空串表示纯相对链接（build-output.md §8）。 */
  basePath: string;
  /** 可选的多语言 hreflang 根前缀（未传时退回 `basePath`）。 */
  hreflangBasePath?: string;
  /** 骨架 manifest 的摘要，只进渲染脚本数据，不进正文 HTML。 */
  manifestDigest: string;
  /** 允许输出的 CSS 变量名（通常来自 `ui-tokens` 的 `TOKEN_NAMES`）。 */
  tokenNames: readonly string[];
}
