/**
 * HTTP 基础件：JSON 体读取与信封写出（studio-http.md §2）。
 *
 * 业务失败统一 200（界面按 `errorKind` 分支），只有鉴权/路由失败用 401/403/404；
 * 这条分流规则落在本文件的两个出口上：`sendEnvelope*`（200）与 `sendTransportFailure`。
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import type { StudioEnvelope, TransportFailure } from './types.js';

/** 请求体上限：保存补丁是结构化小对象，1 MiB 绰绰有余。 */
export const MAX_BODY_BYTES = 1024 * 1024;

export type JsonBodyResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: 'too-large' | 'not-json' };

/** 把请求体读完并解析成 JSON；超过上限或解析失败按结果返回，不抛异常。 */
export function readJsonBody(req: IncomingMessage): Promise<JsonBodyResult> {
  return new Promise((resolvePromise) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const finish = (result: JsonBodyResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolvePromise(result);
    };

    let discarded = 0;
    const MAX_DISCARD_BYTES = MAX_BODY_BYTES * 2;
    const onDiscardData = (chunk: Buffer): void => {
      discarded += chunk.length;
      if (discarded > MAX_DISCARD_BYTES) {
        req.off('data', onDiscardData);
        req.pause();
      }
    };
    const abortOversized = (): void => {
      chunks.length = 0;
      req.off('data', onData);
      const rawContentLength = req.headers['content-length'];
      const declared =
        typeof rawContentLength === 'string' && /^\d+$/u.test(rawContentLength.trim())
          ? Number.parseInt(rawContentLength.trim(), 10)
          : NaN;
      if (Number.isFinite(declared) && declared > MAX_DISCARD_BYTES) {
        req.pause();
      } else {
        // 仅零分配丢弃有界字节（<= 2 MiB），避免 Windows TCP 在未读完缓冲时发 RST 打断 413 响应。
        req.on('data', onDiscardData);
        req.resume();
      }
      finish({ ok: false, reason: 'too-large' });
    };

    const onData = (chunk: Buffer): void => {
      if (settled) {
        return;
      }
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        abortOversized();
        return;
      }
      chunks.push(chunk);
    };

    const rawContentLength = req.headers['content-length'];
    if (typeof rawContentLength === 'string' && /^\d+$/u.test(rawContentLength.trim())) {
      const declared = Number.parseInt(rawContentLength.trim(), 10);
      if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
        abortOversized();
        return;
      }
    }

    req.on('data', onData);
    req.on('error', () => {
      finish({ ok: false, reason: 'not-json' });
    });
    req.on('close', () => {
      if (!req.complete) {
        finish({ ok: false, reason: 'not-json' });
      }
    });
    req.on('end', () => {
      if (settled) {
        return;
      }
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.trim() === '') {
        // 空 body = 「没带载荷」（studio-http.md §3 /api/publish 行「body 可省略」）：
        // 返回 undefined 让路由自己决定收不收；要载荷的路由的 isRecord 守卫会照常拒收。
        finish({ ok: true, value: undefined });
        return;
      }
      try {
        finish({ ok: true, value: JSON.parse(text) as unknown });
      } catch {
        finish({ ok: false, reason: 'not-json' });
      }
    });
  });
}

function writeJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Readonly<Record<string, string | readonly string[]>>,
): void {
  if (res.writableEnded) {
    return;
  }
  const payload = JSON.stringify(body);
  const headers: Record<string, string | string[]> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(payload)),
    ...(status === 413 ? { connection: 'close' } : {}),
  };
  if (extraHeaders !== undefined) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      headers[key] = typeof value === 'string' ? value : [...value];
    }
  }
  res.writeHead(status, headers);
  res.end(payload);
}

export function sendEnvelope(res: ServerResponse, envelope: StudioEnvelope, status = 200): void {
  writeJson(res, status, envelope);
}

export function sendEnvelopeWithHeaders(
  res: ServerResponse,
  envelope: StudioEnvelope,
  status: number,
  headers: Readonly<Record<string, string | readonly string[]>>,
): void {
  writeJson(res, status, envelope, headers);
}

export function sendTransportFailure(res: ServerResponse, failure: TransportFailure): void {
  writeJson(res, failure.status, failure.body, failure.headers);
}

/** 路由未命中/方法不对（404）的统一响应体。 */
export function notFound(received: string): TransportFailure {
  return {
    status: 404,
    body: {
      ok: false,
      errorKind: 'usage',
      usage: { arg: 'route', expected: 'studio-http.md §3 中的路由', received },
    },
  };
}

/** 图片等二进制响应：不走 JSON 信封（studio-http.md §3 的两条只读取图路由）。 */
export interface BinaryResponse {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly etag?: string;
}

export function sendBinary(res: ServerResponse, body: BinaryResponse, status = 200): void {
  if (res.writableEnded) {
    return;
  }
  res.writeHead(status, {
    'content-type': body.contentType,
    'content-length': body.bytes.length,
    'cache-control': body.cacheControl,
    'x-content-type-options': 'nosniff',
    ...(body.etag === undefined ? {} : { etag: body.etag }),
  });
  res.end(body.bytes);
}

/** `If-None-Match` 命中：304 只回头，不带正文。 */
export function sendNotModified(res: ServerResponse, cacheControl: string, etag: string): void {
  if (res.writableEnded) {
    return;
  }
  res.writeHead(304, { 'cache-control': cacheControl, etag });
  res.end();
}

/** 请求载荷不是调用方该有的形状（200 + `usage`，参数层的拒绝）。 */
export function usageFailure(arg: string, expected: string, received: string): StudioEnvelope {
  return { ok: false, errorKind: 'usage', usage: { arg, expected, received } };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
