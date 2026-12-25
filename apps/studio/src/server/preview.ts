/**
 * `GET /api/preview/:locale/*` —— `dist/.preview/<locale>/…` 的只读静态服务
 * （studio-http.md §3 / §5：预览路由只读，`dist/.preview/` 由构建写入）。
 *
 * 只做两件事：把 URL 段安全地映射到磁盘路径（拒绝一切逃出 locale 目录的形状），
 * 把文件字节原样读出去。没有缓存协商——界面靠 `?v=<buildId>` 主动换 URL 刷新。
 */

import { readFile, realpath, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/** 语言段只允许字母开头的字母数字与连字符（`zh-CN` 合法）；路径遍历在这里就死掉。 */
const LOCALE_SEGMENT = /^[A-Za-z][A-Za-z0-9-]*$/u;

/**
 * 把 locale + 其余路径段解析成 `<root>/dist/.preview/<locale>/…` 的绝对路径。
 *
 * 返回 `null` 的三种情形：locale 形状不合法、某一段试图逃逸（`..`、反斜杠、盘符、
 * 点开头的隐藏文件）、或解析后不在 locale 目录之内。解析失败宁可 404，绝不猜测。
 */
export function resolvePreviewPath(
  root: string,
  locale: string,
  segments: readonly string[],
): string | null {
  if (!LOCALE_SEGMENT.test(locale)) {
    return null;
  }
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment.includes('/') ||
      segment.includes('\\') ||
      segment.includes(':') ||
      segment.startsWith('.')
    ) {
      return null;
    }
  }
  const base = resolve(join(root, 'dist', '.preview', locale));
  const target = resolve(join(base, ...segments));
  if (target !== base && !target.startsWith(base + sep)) {
    return null;
  }
  return target;
}

/**
 * 读出预览文件并写回。返回 `null` 表示「没有这个文件/目录」（调用方回 404）；
 * 目录请求自动落 `index.html`（`/api/preview/zh-CN/` 就是首页）。
 */
export async function servePreviewFile(
  res: ServerResponse,
  target: string,
  previewBase?: string,
): Promise<boolean> {
  let file = target;
  try {
    const info = await stat(file);
    if (info.isDirectory()) {
      file = join(file, 'index.html');
    }
    if (previewBase !== undefined) {
      const [baseReal, fileReal] = await Promise.all([realpath(previewBase), realpath(file)]);
      if (fileReal !== baseReal && !fileReal.startsWith(baseReal + sep)) {
        return false;
      }
      file = fileReal;
    }
    const bytes = await readFile(file);
    const type = CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const headers: Record<string, string | number> = {
      'content-type': type,
      'content-length': bytes.length,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    };
    if (type.startsWith('text/html')) {
      headers['content-security-policy'] =
        "frame-ancestors 'self'; object-src 'none'; connect-src 'none'";
    }
    res.writeHead(200, headers);
    res.end(bytes);
    return true;
  } catch {
    return false;
  }
}
