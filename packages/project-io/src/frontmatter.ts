/**
 * Markdown frontmatter 的读与写（`project-layout.md` §4：「YAML frontmatter + 正文」）。
 *
 * 为什么在 `project-io`：`toolchain.md` §4.2 把 `yaml@2.9.1` 分配给本包，且「项目目录里
 * 文件怎么读写」本来就归本包（§5.2）。`skill-cli` 只调这里的函数，不自己实现 YAML 子集
 * （手写子集遇到引号、多行折叠、锚点就会坏，§4.2 已明确否掉）。
 *
 * 读失败**不抛**：返回 `null`，让调用方把「这份文件不符合契约」变成一条 `SchemaIssue`
 * ——诊断要能指到文件，异常只能指到栈。
 */

import { parse, stringify } from 'yaml';

/**
 * `---` 包住的 frontmatter（首个 `---` 行到下一个 `---` 行，行尾 CRLF 也认）。
 *
 * 结尾多吞**一个**空行：`---\n…\n---\n\n正文` 的正文是「正文」，不是「\n正文」——
 * `writeFrontMatter` 正是这么写的，读回时不能凭空多一个换行。
 */
const FRONTMATTER =
  /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n(?:[ \t]*\r?\n)?|$)/u;

/**
 * 取 frontmatter 里的对象。
 *
 * - 没有 frontmatter、不是映射（YAML 顶层是标量或数组）、或语法错 → `null`；
 * - 空 frontmatter（`---\n---`）→ 空对象，由 schema 判断缺了哪些必填字段。
 */
export function readFrontMatter(text: string): unknown {
  const match = FRONTMATTER.exec(text);
  if (match === null) {
    return null;
  }
  try {
    const value: unknown = parse(match[1] ?? '');
    if (value === null || value === undefined) {
      // 空 frontmatter：交给 schema 报缺字段，而不是在这里编一条「文件坏了」。
      return {};
    }
    // 顶层必须是映射：数组（`- a`）或标量（`标题`）都不是实体字段表。
    if (typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

/** 取正文（frontmatter 之后的部分）；没有 frontmatter 时原样返回。 */
export function readFrontMatterBody(text: string): string {
  const match = FRONTMATTER.exec(text);
  return match === null ? text : text.slice((match.index ?? 0) + match[0].length);
}

/**
 * 造一份 Markdown：`---\n<YAML>\n---\n\n<正文>`。
 *
 * 序列化交给 `yaml`，行宽不折行（`lineWidth: 0`）：frontmatter 是给人看的，折行会把
 * 「一行一个字段」打散，也会让 diff 变成噪声。
 */
export function writeFrontMatter(data: unknown, body: string): string {
  const yaml = stringify(data, { lineWidth: 0 }).replace(/\n$/u, '');
  const trimmed = body.replace(/^\r?\n+/u, '');
  return `---\n${yaml}\n---\n\n${trimmed}`;
}
