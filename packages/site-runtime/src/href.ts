import { posix } from 'node:path';

/**
 * `build-output.md` §8 的唯一实现：产物内的链接只在 `resolveHref` 里算一次。
 *
 * 两种策略互斥，不允许在同一个产物里混用（§8）：
 * - `basePath` 非空 → 一律站根绝对路径，不做相对推导；
 * - `basePath` 为空 → 纯相对路径，深度由当前页路径推出。
 * 外部链接（带 scheme、协议相对 `//`、页内锚点 `#`）原样返回。
 */
const EXTERNAL_LINK = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

/** 产物路径一律 POSIX；Windows 上误传反斜杠时先归一，避免拼出浏览器不认的链接。 */
function toPosixPath(value: string): string {
  return value.replaceAll('\\', '/');
}

/** 把站根绝对路径接到 `basePath` 上：`basePath` 去尾斜杠，`to` 去前导斜杠。 */
function joinBasePath(basePath: string, to: string): string {
  const base = basePath.replace(/\/+$/, '');
  return `${base}/${to.replace(/^\/+/, '')}`;
}

/**
 * 计算 `from` 页面指向 `to` 产物的链接。
 *
 * 入参都是产物根的相对路径（如 `about/index.html`、`works/x/index.html`）；
 * 返回的链接**不以 `/` 开头**（`basePath` 为空时）、不含反斜杠、不出现 `./../`。
 */
export function resolveHref(input: { from: string; to: string; basePath: string }): string {
  if (EXTERNAL_LINK.test(input.to)) {
    return input.to;
  }

  const to = toPosixPath(input.to);
  if (input.basePath !== '') {
    return joinBasePath(input.basePath, to);
  }

  const from = toPosixPath(input.from).replace(/^\/+/, '');
  const normalizedTo = to.replace(/^\/+/, '');
  const fromDir = from === '' ? '.' : posix.dirname(from);
  const relative = posix.relative(fromDir, normalizedTo);
  if (relative === '') {
    return `./${posix.basename(normalizedTo)}`;
  }
  return relative;
}
