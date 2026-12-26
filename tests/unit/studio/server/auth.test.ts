/**
 * 鉴权与会话门（studio-http.md §1、ARCHITECTURE.md §11.2 三条安全约定）。
 *
 * 这里断言的是**契约**：token 缺失/不符 401、来路不可信 403、写请求必须 POST+JSON、
 * 未知路由 404；session.json 的形状（token/pid/startedAt/port）与一次性写入。
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { api, startServerOnTypical, stopServer, type StudioServer } from './helpers.js';

let server: StudioServer;
let root: string;

afterAll(async () => {
  if (server !== undefined && root !== undefined) {
    await stopServer(server, root);
  }
});

describe('§1 启动与会话文件', () => {
  it('服务只听 127.0.0.1、写 session.json（token/pid/startedAt/port）', async () => {
    const started = await startServerOnTypical('auth-session');
    server = started.server;
    root = started.root;

    expect(server.url.startsWith('http://127.0.0.1:')).toBe(true);
    expect(server.port).toBeGreaterThan(0);

    const session = JSON.parse(
      await readFile(join(root, '.studio', 'session.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(session['token']).toBe(server.token);
    expect(session['pid']).toBe(process.pid);
    expect(session['port']).toBe(server.port);
    expect(typeof session['startedAt']).toBe('string');
    // startedAt 来自注入时钟：测试里不出现真实「现在」
    expect(session['startedAt']).toBe('2026-10-18T00:00:00.000Z');
    if (process.platform !== 'win32') {
      const { stat } = await import('node:fs/promises');
      const info = await stat(join(root, '.studio', 'session.json'));
      expect(info.mode & 0o777).toBe(0o600);
    }
  });
});

describe('§1 token 门', () => {
  it('缺失 token → 401 { errorKind: precondition, reason: token }', async () => {
    const response = await api(server, 'GET', '/api/health', { token: null });
    expect(response.status).toBe(401);
    expect(response.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      reason: 'token',
    });
  });

  it('token 不符 → 401', async () => {
    const response = await api(server, 'GET', '/api/health', { token: 'not-the-token' });
    expect(response.status).toBe(401);
    expect(response.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      reason: 'token',
    });
  });

  it('token 正确 → /api/health 200（version/appVersion/startedAt）', async () => {
    const response = await api(server, 'GET', '/api/health');
    expect(response.status).toBe(200);
    const value = response.json() as { ok: boolean; value: Record<string, unknown> };
    expect(value.ok).toBe(true);
    expect(typeof value.value['version']).toBe('string');
    expect(value.value['appVersion']).toBe('0.0.0-test');
    expect(value.value['startedAt']).toBe('2026-10-18T00:00:00.000Z');
  });
});

describe('§1 来路门（Sec-Fetch-Site / Origin）', () => {
  it('Sec-Fetch-Site: cross-site → 403 { reason: origin }', async () => {
    const response = await api(server, 'GET', '/api/health', {
      headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
    });
    expect(response.status).toBe(403);
    expect(response.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      reason: 'origin',
    });
  });

  it('Origin 非环回地址 → 403', async () => {
    const response = await api(server, 'GET', '/api/health', {
      headers: { origin: 'https://evil.example' },
    });
    expect(response.status).toBe(403);
    expect(response.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      reason: 'origin',
    });
  });

  it('Origin: null（file:// 页面）→ 403', async () => {
    const response = await api(server, 'GET', '/api/health', {
      headers: { origin: 'null' },
    });
    expect(response.status).toBe(403);
  });

  it('环回 Origin 任意端口（Vite 反代 4317）+ same-origin → 200', async () => {
    const response = await api(server, 'GET', '/api/health', {
      headers: {
        origin: 'http://127.0.0.1:4317',
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(response.status).toBe(200);
  });

  it('无 Origin、无 Sec-Fetch-Site（非浏览器客户端）→ 200', async () => {
    const response = await api(server, 'GET', '/api/health');
    expect(response.status).toBe(200);
  });
});

describe('§1 路由门', () => {
  it('未知路径 → 404', async () => {
    const response = await api(server, 'GET', '/api/unknown');
    expect(response.status).toBe(404);
  });

  it('已知路径用错方法 → 404（GET /api/save）', async () => {
    const response = await api(server, 'GET', '/api/save');
    expect(response.status).toBe(404);
  });

  it('写操作缺 Content-Type: application/json → 404', async () => {
    const response = await fetch(`${server.url}/api/open`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'text/plain',
      },
      body: '{"root":"x"}',
    });
    expect(response.status).toBe(404);
  });

  it('请求体不是合法 JSON → 200 { errorKind: usage }', async () => {
    const response = await fetch(`${server.url}/api/open`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: '{broken',
    });
    expect(response.status).toBe(200);
    const envelope = (await response.json()) as Record<string, unknown>;
    expect(envelope['ok']).toBe(false);
    expect(envelope['errorKind']).toBe('usage');
  });

  it('载荷缺字段 → 200 { errorKind: usage }（open 缺 root）', async () => {
    const response = await api(server, 'POST', '/api/open', { body: {} });
    expect(response.status).toBe(200);
    expect(response.json()).toMatchObject({ ok: false, errorKind: 'usage' });
  });
});
