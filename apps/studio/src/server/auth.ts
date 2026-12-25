/**
 * 请求门卫（ARCHITECTURE.md §11.2 的三条安全约定 + studio-http.md §1）。
 *
 * localhost 不是安全边界：用户浏览器里任何一个网页都能向 127.0.0.1 发请求。所以
 * 每个请求都按「token → Sec-Fetch-Site → Origin」的顺序过三道门，任何一道不过就
 * 在路由分发之前拒绝。顺序有讲究：token 是身份（401），Origin/Site 是来路（403）。
 *
 * Origin 的放宽口径：开发期 Vite 在 4317、服务在另一个端口，浏览器经代理发来的
 * Origin 端口与监听端口不同。这里把「环回地址任意端口」都算同源——真正的边界
 * 仍然是 token（跨源页面拿不到 .studio/session.json 里的值）。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { IncomingHttpHeaders } from 'node:http';

import type { SessionRecord, TransportFailure } from './types.js';

/** 一次性 token：24 字节随机数的十六进制（48 字符），重启即失效。 */
export function generateToken(): string {
  return randomBytes(24).toString('hex');
}

/** 写 `<项目>/.studio/session.json`；目录不存在就建（`.studio` 归本服务所有），权限收紧至 0600。 */
export async function writeSessionFile(root: string, record: SessionRecord): Promise<string> {
  const dir = join(root, '.studio');
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'session.json');
  const tmpFile = join(dir, `.session.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await writeFile(tmpFile, JSON.stringify(record), { encoding: 'utf8', mode: 0o600 });
    await chmod(tmpFile, 0o600).catch(() => undefined);
    await rename(tmpFile, file);
    await chmod(file, 0o600).catch(() => undefined);
  } catch (error) {
    await rm(tmpFile, { force: true }).catch(() => undefined);
    throw error;
  }
  return file;
}

export function normalizeOrigin(origin: string): string | null {
  if (origin === 'null') {
    // file:// 页面的 Origin 是字面量 null：不算同源，拒绝。
    return null;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }
  return url.origin;
}

export function isLoopbackOrigin(origin: string): boolean {
  const normalized = normalizeOrigin(origin);
  if (normalized === null) {
    return false;
  }
  const host = new URL(normalized).hostname.toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

/**
 * 三道门全过返回 `null`，否则给出 401/403 的响应体。
 *
 * token 缺失/不符 → 401；Sec-Fetch-Site 为 cross-site，或 Origin 不是环回地址 → 403
 * （studio-http.md §1 的两种 `{ ok:false, errorKind:'precondition', reason }`）。
 */
export function checkAuth(headers: IncomingHttpHeaders, token: string): TransportFailure | null {
  const supplied = headers['x-psb-token'];
  if (typeof supplied !== 'string' || token.length === 0) {
    return {
      status: 401,
      body: { ok: false, errorKind: 'precondition', reason: 'token' },
    };
  }
  const suppliedBuf = Buffer.from(supplied, 'utf8');
  const expectedBuf = Buffer.from(token, 'utf8');
  if (suppliedBuf.length !== expectedBuf.length || !timingSafeEqual(suppliedBuf, expectedBuf)) {
    return {
      status: 401,
      body: { ok: false, errorKind: 'precondition', reason: 'token' },
    };
  }

  const secFetchSite = headers['sec-fetch-site'];
  if (secFetchSite !== undefined && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return {
      status: 403,
      body: { ok: false, errorKind: 'precondition', reason: 'origin' },
    };
  }

  const origin = headers['origin'];
  if (typeof origin === 'string' && !isLoopbackOrigin(origin)) {
    return {
      status: 403,
      body: { ok: false, errorKind: 'precondition', reason: 'origin' },
    };
  }

  return null;
}

/**
 * 写操作只接受 POST + `Content-Type: application/json`（studio-http.md §1）。
 *
 * 违反属于路由层拒绝（404），不带响应体细节——这扇门后面没有值得泄露的语义。
 */
export function isJsonWriteRequest(
  method: string,
  headers: IncomingHttpHeaders,
): TransportFailure | null {
  if (method !== 'POST') {
    return {
      status: 404,
      body: {
        ok: false,
        errorKind: 'usage',
        usage: { arg: 'method', expected: 'POST', received: method },
      },
    };
  }
  const contentType = headers['content-type'];
  if (
    typeof contentType !== 'string' ||
    !contentType.toLowerCase().startsWith('application/json')
  ) {
    return {
      status: 404,
      body: {
        ok: false,
        errorKind: 'usage',
        usage: {
          arg: 'content-type',
          expected: 'application/json',
          received: contentType ?? '(missing)',
        },
      },
    };
  }
  return null;
}

/**
 * 二进制分片写路由的四重 CSRF 前三道门（第 4 道有效会话与活跃 uploadId 在路由/上传管理器校验）：
 * 1. 非简单方法 `PUT` + `Content-Type: application/octet-stream`（违者 404）；
 * 2. `Sec-Fetch-Site` 严格只放行 `same-origin` / `none`（缺失、cross-site、same-site 一律 403）；
 * 3. `Origin` 必须存在且严格匹配 `expectedOrigin`（未配置时只允许环回地址），违者 403。
 */
export function checkBinaryChunkCsrf(
  method: string,
  headers: IncomingHttpHeaders,
  options: { readonly expectedOrigin: string | null },
): TransportFailure | null {
  if (method !== 'PUT') {
    return {
      status: 404,
      body: {
        ok: false,
        errorKind: 'usage',
        usage: { arg: 'method', expected: 'PUT', received: method },
      },
    };
  }
  const contentType = headers['content-type'];
  if (
    typeof contentType !== 'string' ||
    !contentType.toLowerCase().startsWith('application/octet-stream')
  ) {
    return {
      status: 404,
      body: {
        ok: false,
        errorKind: 'usage',
        usage: {
          arg: 'content-type',
          expected: 'application/octet-stream',
          received: contentType ?? '(missing)',
        },
      },
    };
  }
  const secFetchSite = headers['sec-fetch-site'];
  if (secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return {
      status: 403,
      body: {
        ok: false,
        errorKind: 'precondition',
        reason: 'origin',
        precondition: { reason: 'csrf-sec-fetch-site' },
      },
    };
  }
  const origin = headers['origin'];
  if (typeof origin !== 'string') {
    return {
      status: 403,
      body: {
        ok: false,
        errorKind: 'precondition',
        reason: 'origin',
        precondition: { reason: 'csrf-origin' },
      },
    };
  }
  const normalized = normalizeOrigin(origin);
  const allowed =
    options.expectedOrigin !== null
      ? normalized !== null && normalized === options.expectedOrigin
      : isLoopbackOrigin(origin);
  if (!allowed) {
    return {
      status: 403,
      body: {
        ok: false,
        errorKind: 'precondition',
        reason: 'origin',
        precondition: { reason: 'csrf-origin' },
      },
    };
  }
  return null;
}
