/**
 * U-：SSE 帧解析（apps/studio/src/ui/data/client.ts 的 subscribe）。
 * 用假 fetch 喂一段真实帧文本：注释心跳必须忽略，两帧事件按序到达。
 */
import { describe, expect, it } from 'vitest';

import { computeFileSha256, createHttpClient } from '../../../../apps/studio/src/ui/data/client.js';
import type { BuildEvent } from '../../../../apps/studio/src/ui/data/build-events.js';

describe('StudioClient.subscribe', () => {
  it('解析 task.progress 与 preview.ready，忽略注释心跳', async () => {
    const frames = [
      ': ping\n\n',
      'event: task.progress\ndata: {"type":"task.progress","taskId":"t1","phase":"precheck","done":0,"total":2}\n\n',
      'event: preview.ready\ndata: {"type":"preview.ready","buildId":"b-9","locales":["zh-CN"]}\n\n',
    ];
    const encoder = new TextEncoder();
    const fetchImpl = (() =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const frame of frames) {
                controller.enqueue(encoder.encode(frame));
              }
              controller.close();
            },
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ),
      )) as unknown as typeof fetch;

    const client = createHttpClient({ fetchImpl, token: 'tok' });
    const seen: BuildEvent[] = [];
    const received = new Promise<void>((resolve) => {
      client.subscribe((event) => {
        seen.push(event);
        if (seen.length === 2) {
          resolve();
        }
      });
    });
    await received;
    expect(seen[0]).toMatchObject({ type: 'task.progress', phase: 'precheck' });
    expect(seen[1]).toMatchObject({ type: 'preview.ready', buildId: 'b-9' });
  });

  it('连接失败不抛，取消函数可安全调用', async () => {
    const fetchImpl = (() => Promise.reject(new Error('ECONNREFUSED'))) as unknown as typeof fetch;
    const client = createHttpClient({ fetchImpl, token: 'tok' });
    const unsubscribe = client.subscribe(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(() => {
      unsubscribe();
    }).not.toThrow();
  });

  it('断线后按退避间隔重连，遇到 401 停止重连并汇报 disconnected', async () => {
    let attempts = 0;
    const statuses: string[] = [];
    const fetchImpl = (() => {
      attempts += 1;
      if (attempts === 1) {
        return Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.close();
              },
            }),
            { status: 200, headers: { 'content-type': 'text/event-stream' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: false, precondition: { reason: 'session' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }) as unknown as typeof fetch;

    const client = createHttpClient({ fetchImpl, token: 'tok' });
    const unsubscribe = client.subscribe(() => undefined, {
      initialRetryMs: 10,
      maxRetryMs: 20,
      onStatusChange: (status) => {
        statuses.push(status);
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    unsubscribe();
    expect(attempts).toBe(2);
    expect(statuses).toEqual(['connected', 'reconnecting', 'disconnected']);
  });
});

describe('createHttpClient 自托管与 Stage 4 接口', () => {
  it('所有 HTTP 请求传递 credentials: same-origin，且处理 429 锁定响应', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl: typeof fetch = (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, init });
      if (url === '/api/auth/login') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: false,
              errorKind: 'precondition',
              precondition: { reason: 'auth-locked' },
              retryAfterSec: 420,
              lockRetryAfterSec: 420,
            }),
            { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '420' } },
          ),
        );
      }
      if (url === '/api/backup/archive') {
        return Promise.resolve(
          new Response(new Uint8Array([1, 2, 3, 4, 5]), {
            status: 200,
            headers: {
              'content-type': 'application/gzip',
              'x-psb-backup-filename': 'psb-project-backup-test.tar.gz',
              'x-psb-backup-created-at': '2026-12-08T00:00:00.000Z',
            },
          }),
        );
      }
      if (url.startsWith('/api/asset/')) {
        return Promise.resolve(new Response(new Uint8Array([9, 8]), { status: 200 }));
      }
      if (url.endsWith('/site-manifest.json')) {
        return Promise.resolve(
          new Response(JSON.stringify({ buildId: 'b1', builtAt: '2026-12-08T00:00:00.000Z' }), {
            status: 200,
          }),
        );
      }
      if (url.startsWith('/api/preview/')) {
        return Promise.resolve(new Response('ok', { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, value: { index: 0, bytes: 3 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };

    const client = createHttpClient({ fetchImpl });

    const loginRes = await client.authLogin({ password: 'wrong' });
    expect(loginRes).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'auth-locked' },
      retryAfterSec: 420,
      lockRetryAfterSec: 420,
    });

    const chunkRes = await client.uploadChunk('u1', 0, new Uint8Array([1, 2, 3]));
    expect(chunkRes).toEqual({ ok: true, value: { index: 0, bytes: 3 } });

    const backupRes = await client.downloadBackupArchive({ includeGit: true });
    expect(backupRes.ok).toBe(true);
    if (backupRes.ok) {
      expect(backupRes.value.fileName).toBe('psb-project-backup-test.tar.gz');
      expect(backupRes.value.createdAt).toBe('2026-12-08T00:00:00.000Z');
      expect(backupRes.value.bytes).toBe(5);
      expect(backupRes.value.blob).toBeInstanceOf(Blob);
    }

    await client.assetImage('a1', 480);
    await client.probePreview('zh-CN');
    await client.previewBuild('zh-CN');
    await client.rescanAssetsExif();
    await client.publishRollback();

    expect(calls.length).toBeGreaterThanOrEqual(8);
    for (const call of calls) {
      expect(call.init?.credentials).toBe('same-origin');
    }
    const chunkCall = calls.find((c) => c.url === '/api/upload/u1/chunk/0');
    expect(chunkCall?.init?.method).toBe('PUT');
    expect(new Headers(chunkCall?.init?.headers).get('content-type')).toBe(
      'application/octet-stream',
    );
  });

  it('downloadBackupArchive 遇到 application/json 写锁信封时返回 ApiFailure', async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: false, errorKind: 'locked' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )) as unknown as typeof fetch;

    const client = createHttpClient({ fetchImpl });
    await expect(client.downloadBackupArchive()).resolves.toEqual({
      ok: false,
      errorKind: 'locked',
    });
  });

  it('computeFileSha256 返回 64 位小写 hex，crypto.subtle 不可用时优雅返回 undefined', async () => {
    const hash = await computeFileSha256(new Blob(['hello']));
    expect(hash).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');

    const originalCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: undefined,
      configurable: true,
    });
    try {
      await expect(computeFileSha256(new Blob(['hello']))).resolves.toBeUndefined();
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        value: originalCrypto,
        configurable: true,
      });
    }
  });
});
