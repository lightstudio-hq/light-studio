/**
 * 生产模式的界面静态服务（Wave 7 S1，ADR-0029）。
 *
 * 开发期界面由 Vite 提供；打包后没有 Vite，也没有 `apps/studio/src`，界面是
 * `vite build` 的 `dist/`，由内核在同一个 127.0.0.1 端口上提供——这样界面与
 * `/api/*` 同源，令牌路径（sessionStorage → `x-psb-token`）原样不变。
 *
 * 安全边界（任务书 S1）：
 * - 只读，只认 GET/HEAD；其它方法按路由层 404；
 * - URL 解码后拒绝 `..`、`.`、盘符段与反斜杠；`resolve` 之后再 `realpath`
 *   复核目标仍落在 uiDir 内（防符号链接逃逸）；
 * - 未知路径回 `index.html`（SPA 兜底），但越界请求直接 404，不回落。
 */
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { extname, isAbsolute, relative, resolve } from 'node:path';

import { notFound, sendTransportFailure } from './http.js';

/** 静态文件的 content-type；Vite 产物的扩展名都在这里，未知按二进制流。 */
const CONTENT_TYPES = new Map<string, string>([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

/** `root` 是否包含 `target`（含相等）；两条路径都必须已规范化。 */
function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * 把 pathname 拆成安全段；任何可疑形状返回 null（调用方 404）。
 * `.` / `..` 既拦字面量也拦百分号编码（解码后同一套判定）。
 */
function decodePath(pathname: string): string[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }
  const segments = decoded.split('/').filter((segment) => segment.length > 0);
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || segment.includes(':')) {
      return null;
    }
  }
  return segments;
}

/** 解析目标文件；未命中返回 index.html，越界或 index 也缺失返回 null。 */
async function resolveFile(
  root: string,
  segments: readonly string[],
): Promise<{ file: string; fallback: boolean } | null> {
  const candidate = resolve(root, ...segments);
  if (isInside(root, candidate)) {
    try {
      const info = await stat(candidate);
      const target = info.isDirectory() ? resolve(candidate, 'index.html') : candidate;
      const real = await realpath(target);
      if (isInside(root, real) && (await stat(real)).isFile()) {
        return { file: real, fallback: segments.length === 0 || info.isDirectory() };
      }
    } catch {
      // 不存在：落到 SPA 兜底。
    }
  }
  try {
    const index = await realpath(resolve(root, 'index.html'));
    return isInside(root, index) && (await stat(index)).isFile()
      ? { file: index, fallback: true }
      : null;
  } catch {
    return null;
  }
}

/** 规范化静态界面挂载前缀（默认 `'/'`，自托管默认 `'/admin/'`）。 */
export function normalizeUiBasePrefix(raw?: string): string {
  if (raw === undefined) {
    return '/';
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '/') {
    return '/';
  }
  if (
    trimmed.includes('\0') ||
    trimmed.includes('\\') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    trimmed.includes(':')
  ) {
    throw new Error(`无效的 uiBasePrefix：${raw}`);
  }
  const inner = trimmed.replace(/^\/+|\/+$/gu, '');
  if (inner === '') {
    return '/';
  }
  const segments = inner.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`无效的 uiBasePrefix：${raw}`);
  }
  return `/${inner}/`;
}

/** 从原始请求路径剥离 `uiBasePrefix`（保留百分号编码以便 `decodePath` 拦截穿越）。 */
export function stripUiBasePrefix(rawPathname: string, uiBasePrefix: string): string | null {
  if (uiBasePrefix === '/') {
    return rawPathname;
  }
  const bare = uiBasePrefix.slice(0, -1);
  if (rawPathname === bare) {
    return '/';
  }
  if (rawPathname.startsWith(uiBasePrefix)) {
    return `/${rawPathname.slice(uiBasePrefix.length)}`;
  }
  return null;
}

/**
 * 响应一个界面请求。`uiDir` 由 `createStudioServer` 解析成绝对路径；
 * 这里只负责「前缀剥离 → 落在目录内 → 读文件」。
 */
export async function serveUiRequest(
  res: ServerResponse,
  uiDir: string,
  pathname: string,
  method: string,
  uiBasePrefix = '/',
): Promise<void> {
  if (method !== 'GET' && method !== 'HEAD') {
    sendTransportFailure(res, notFound(`${method} ${pathname}`));
    return;
  }
  const strippedPathname = stripUiBasePrefix(pathname, uiBasePrefix);
  if (strippedPathname === null) {
    sendTransportFailure(res, notFound(`${method} ${pathname}`));
    return;
  }
  const segments = decodePath(strippedPathname);
  if (segments === null) {
    sendTransportFailure(res, notFound(`GET ${pathname}`));
    return;
  }
  let root: string;
  try {
    root = await realpath(uiDir);
  } catch {
    sendTransportFailure(res, notFound(`GET ${pathname}`));
    return;
  }
  const resolved = await resolveFile(root, segments);
  if (resolved === null) {
    sendTransportFailure(res, notFound(`GET ${pathname}`));
    return;
  }
  const info = await stat(resolved.file);
  const cacheControl = resolved.fallback
    ? 'no-store'
    : segments[0] === 'assets'
      ? 'public, max-age=31536000, immutable'
      : 'no-store';
  const contentType =
    CONTENT_TYPES.get(extname(resolved.file).toLowerCase()) ?? 'application/octet-stream';
  const headers: Record<string, string | number> = {
    'content-type': contentType,
    'content-length': info.size,
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
  };
  if (contentType.startsWith('text/html')) {
    headers['content-security-policy'] =
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; frame-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; object-src 'none'";
  }
  res.writeHead(200, headers);
  if (method === 'HEAD') {
    res.end();
    return;
  }
  await new Promise<void>((resolvePromise) => {
    const stream = createReadStream(resolved.file);
    stream.once('error', () => {
      if (!res.headersSent) {
        sendTransportFailure(res, notFound(`GET ${pathname}`));
      } else {
        res.destroy();
      }
      resolvePromise();
    });
    stream.once('end', () => {
      resolvePromise();
    });
    res.once('close', () => {
      stream.destroy();
      resolvePromise();
    });
    stream.pipe(res);
  });
}
