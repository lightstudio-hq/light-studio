/**
 * 阶段 3-2 自托管模式测试 ①：双模切换、`/admin/` 托管、单站长引导与登录、防暴力限流、
 * HTTPS Cookie 边界、口令 CLI 重置、以及 5 类桌面专属路由禁用（ADR-0097 / D-292）。
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import { FIXED_NOW, freshDir, TYPICAL_FIXTURE } from './helpers.js';

const SCRIPT_PATH = join(process.cwd(), 'apps', 'studio', 'scripts', 'server-password.mjs');

function extractSessionCookie(headers: Headers): string {
  const raw = headers.get('set-cookie');
  if (raw === null) {
    throw new Error('响应缺少 Set-Cookie');
  }
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const request = get({ host: '127.0.0.1', port, path }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        resolvePromise({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    request.on('error', rejectPromise);
  });
}

async function createTypicalProject(name: string): Promise<string> {
  const root = await freshDir(name);
  for (const entry of await readdir(TYPICAL_FIXTURE)) {
    await cp(join(TYPICAL_FIXTURE, entry), join(root, entry), { recursive: true });
  }
  return root;
}

describe('自托管模式 ①：双模切换、/admin/ 托管、认证限流、HTTPS 与桌面路由禁用', () => {
  const servers: StudioServer[] = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await s.close();
    }
    for (const d of dirs.splice(0)) {
      await rm(d, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('双模切换与同域 /admin/ 静态托管（强缓存、SPA 兜底、路径穿越 404）', async () => {
    const base = await freshDir('dual-mode-admin');
    dirs.push(base);
    const root = join(base, 'project');
    const uiDir = join(base, 'ui-dist');
    await mkdir(root, { recursive: true });
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(root, entry), { recursive: true });
    }
    await mkdir(join(uiDir, 'assets'), { recursive: true });
    await writeFile(join(uiDir, 'index.html'), '<html><body>Admin SPA</body></html>', 'utf8');
    await writeFile(join(uiDir, 'assets', 'app-123.js'), 'console.log("admin");', 'utf8');
    await writeFile(join(base, 'outer-secret.txt'), 'SECRET', 'utf8');

    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      uiDir,
      uiBasePrefix: '/admin/',
      setupCode: 'setup-ok',
    });
    servers.push(server);

    // server-session 不写桌面一次性 .studio/session.json，且启动即内部钉死项目根
    expect(existsSync(join(root, '.studio', 'session.json'))).toBe(false);

    // /admin/ 与 SPA 路由返回 index.html + no-store
    const adminRoot = await fetch(`${server.url}/admin/`);
    expect(adminRoot.status).toBe(200);
    expect(adminRoot.headers.get('cache-control')).toBe('no-store');
    expect(await adminRoot.text()).toContain('Admin SPA');

    const adminSpa = await fetch(`${server.url}/admin/works/123`);
    expect(adminSpa.status).toBe(200);
    expect(await adminSpa.text()).toContain('Admin SPA');

    // /admin/assets/ 强缓存 immutable
    const assetRes = await fetch(`${server.url}/admin/assets/app-123.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await assetRes.text()).toContain('console.log("admin")');

    // 非 /admin/ 前缀返回 404
    const outsidePrefix = await fetch(`${server.url}/`);
    expect(outsidePrefix.status).toBe(404);
    const outsideAsset = await fetch(`${server.url}/assets/app-123.js`);
    expect(outsideAsset.status).toBe(404);

    // 路径穿越被拦截返回 404
    const traversal = await rawGet(server.port, '/admin/%2e%2e/outer-secret.txt');
    expect(traversal.status).toBe(404);
    expect(traversal.body).not.toContain('SECRET');

    // 未登录只能访问 /api/health 与 /api/auth/status
    const health = await fetch(`${server.url}/api/health`);
    expect(health.status).toBe(200);
    const status = (await (await fetch(`${server.url}/api/auth/status`)).json()) as {
      ok: boolean;
      value: Record<string, unknown>;
    };
    expect(status.ok).toBe(true);
    expect(status.value).toEqual({
      runtimeMode: 'server',
      authMode: 'server-session',
      initialized: false,
      projectInitialized: true,
      authenticated: false,
      setupCodeRequired: true,
    });

    // 受保护路由（含 /api/state、/api/preview/*、/api/events、/api/asset/*）未登录均返回 401
    for (const path of [
      '/api/state',
      '/api/preview/zh-CN/index.html',
      '/api/events',
      '/api/asset/01JD8Q2W3X4Y5Z6A7B8C9DA001/image',
    ]) {
      const denied = await fetch(`${server.url}${path}`);
      expect(denied.status).toBe(401);
      expect(await denied.json()).toMatchObject({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'session' },
      });
    }
  });

  it('首次 setup（含 setupCode 校验与二次永久拒绝）、登录/登出、Origin 校验与五类桌面路由禁用', async () => {
    const root = await createTypicalProject('setup-and-routes');
    dirs.push(root);

    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: 'https://photos.example.com',
      setupCode: 'ONE-TIME-CODE',
      authFailDelaysMs: [],
    });
    servers.push(server);

    // 1. 错误 setupCode 被拒（403）
    const wrongSetup = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://photos.example.com',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: 'my-strong-password', setupCode: 'WRONG' }),
    });
    expect(wrongSetup.status).toBe(403);
    expect(await wrongSetup.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'invalid-setup-code' },
    });

    // 2. 正确 setupCode 完成初始化，写入 .studio/auth.json 并签发 HttpOnly; Secure; SameSite=Lax Cookie
    const okSetup = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://photos.example.com',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: 'my-strong-password', setupCode: 'ONE-TIME-CODE' }),
    });
    expect(okSetup.status).toBe(200);
    expect(await okSetup.json()).toEqual({ ok: true, value: { authenticated: true } });
    const setCookieHeader = okSetup.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain('psb_session=');
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('Secure');
    expect(setCookieHeader).toContain('SameSite=Lax');
    const cookie = extractSessionCookie(okSetup.headers);

    const authFile = JSON.parse(
      await readFile(join(root, '.studio', 'auth.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(authFile['algorithm']).toBe('scrypt');
    expect(authFile['params']).toEqual({ N: 16384, r: 8, p: 1 });

    // 3. 第二次调用 /api/auth/setup 永久拒绝
    const secondSetup = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://photos.example.com',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: 'another-password', setupCode: 'ONE-TIME-CODE' }),
    });
    expect(secondSetup.status).toBe(403);
    expect(await secondSetup.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'auth-already-initialized' },
    });

    // 4. 已登录态访问自动打开的项目（/api/state）与允许的 Origin
    const stateOk = await fetch(`${server.url}/api/state`, {
      headers: {
        cookie,
        origin: 'https://photos.example.com',
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(stateOk.status).toBe(200);
    const stateJson = (await stateOk.json()) as { ok: boolean; value: { root: string } };
    expect(stateJson.ok).toBe(true);
    expect(stateJson.value.root).toBe(root);

    // 5. 跨站/非白名单 Origin 返回 403
    const evilOrigin = await fetch(`${server.url}/api/state`, {
      headers: {
        cookie,
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(evilOrigin.status).toBe(403);
    expect(await evilOrigin.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'origin' },
    });

    // 6. 桌面专属路由全部返回 403 desktop-only（鉴权后）
    const desktopRoutes: Array<{ method: 'GET' | 'POST'; path: string; body?: unknown }> = [
      { method: 'POST', path: '/api/open', body: { root } },
      { method: 'POST', path: '/api/import/scan', body: { directory: root } },
      {
        method: 'POST',
        path: '/api/import/apply',
        body: { directory: root, files: [], createWorks: false },
      },
      { method: 'GET', path: `/api/import/thumb/${'a'.repeat(64)}` },
    ];
    for (const route of desktopRoutes) {
      const res = await fetch(`${server.url}${route.path}`, {
        method: route.method,
        headers: {
          cookie,
          origin: 'https://photos.example.com',
          ...(route.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(route.body === undefined ? {} : { body: JSON.stringify(route.body) }),
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'desktop-only' },
      });
    }

    // 7. 登出立即吊销 sid 并下发 Max-Age=0，旧 Cookie 立即失效
    const logoutRes = await fetch(`${server.url}/api/auth/logout`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://photos.example.com',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ ok: true, value: { authenticated: false } });
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    const afterLogout = await fetch(`${server.url}/api/state`, {
      headers: { cookie, origin: 'https://photos.example.com' },
    });
    expect(afterLogout.status).toBe(401);
  });

  it('防暴力限流：单 IP 5 次锁 15 分钟、全局 15 次锁 15 分钟、忽略 X-Forwarded-For、渐进延迟与解锁', async () => {
    const root = await createTypicalProject('rate-limit');
    dirs.push(root);

    let currentNowMs = FIXED_NOW.getTime();
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => new Date(currentNowMs),
      runtimeMode: 'server',
      authMode: 'server-session',
      authFailDelaysMs: [40, 80, 120],
    });
    servers.push(server);

    const setupRes = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'correct-password' }),
    });
    expect(setupRes.status).toBe(200);

    // 伪造相同 X-Forwarded-For 但使用不同 X-Real-IP，证明只信单头 X-Real-IP
    // 对 IP 1.2.3.4 连续输错 5 次，并校验渐进退避耗时递增
    const attemptTimes: number[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const start = performance.now();
      const res = await fetch(`${server.url}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '1.2.3.4',
          'x-forwarded-for': `9.9.9.${String(i)}`,
        },
        body: JSON.stringify({ password: 'wrong' }),
      });
      attemptTimes.push(performance.now() - start);
      if (i < 5) {
        expect(res.status).toBe(401);
      } else {
        expect(res.status).toBe(429);
        expect(res.headers.get('retry-after')).toBe('900');
        expect(await res.json()).toMatchObject({
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'auth-locked' },
          retryAfterSec: 900,
        });
      }
    }
    expect(attemptTimes[1]!).toBeGreaterThanOrEqual(60);
    expect(attemptTimes[2]!).toBeGreaterThanOrEqual(100);

    // 锁定期内即使输入正确密码也被拒绝
    const lockedGood = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '1.2.3.4' },
      body: JSON.stringify({ password: 'correct-password' }),
    });
    expect(lockedGood.status).toBe(429);

    // 另一 IP 1.2.3.5 此时尚未锁定
    const otherIpStatus = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '1.2.3.5' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    expect(otherIpStatus.status).toBe(401);

    // 推进时钟 15 分钟，1.2.3.4 解锁并成功登录清零计数
    currentNowMs += 15 * 60 * 1000 + 1000;
    const unlockedGood = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '1.2.3.4' },
      body: JSON.stringify({ password: 'correct-password' }),
    });
    expect(unlockedGood.status).toBe(200);

    // 全局 15 次失败：换 15 个不同 X-Real-IP 撞库，第 15 次触发全局锁定，第 16 个新 IP 也被锁
    for (let i = 1; i <= 15; i += 1) {
      const res = await fetch(`${server.url}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': `10.0.0.${String(i)}` },
        body: JSON.stringify({ password: 'wrong' }),
      });
      if (i < 15) {
        expect(res.status).toBe(401);
      } else {
        expect(res.status).toBe(429);
      }
    }
    const freshIpBlocked = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.99' },
      body: JSON.stringify({ password: 'correct-password' }),
    });
    expect(freshIpBlocked.status).toBe(429);
    expect(await freshIpBlocked.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'auth-locked' },
    });
  });

  it('HTTPS Cookie 边界：公网非 HTTPS 拒绝签发 Cookie，本地环回调试允许省略 Secure', async () => {
    const rootProd = await createTypicalProject('https-prod');
    dirs.push(rootProd);
    const prodServer = await createStudioServer({
      root: rootProd,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: 'https://photos.example.com',
      authFailDelaysMs: [],
    });
    servers.push(prodServer);

    // 经反代 HTTP 请求（非 HTTPS）setup 被拒且无 Set-Cookie
    const insecureSetup = await fetch(`${prodServer.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://photos.example.com',
        'x-forwarded-proto': 'http',
        'x-forwarded-host': 'photos.example.com',
      },
      body: JSON.stringify({ password: 'pass-123' }),
    });
    expect(insecureSetup.status).toBe(403);
    expect(insecureSetup.headers.get('set-cookie')).toBeNull();
    expect(await insecureSetup.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'https-required' },
    });

    // 通过 HTTPS 反代完成 setup，下发带 Secure 标志 Cookie
    const secureSetup = await fetch(`${prodServer.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://photos.example.com',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'photos.example.com',
      },
      body: JSON.stringify({ password: 'pass-123' }),
    });
    expect(secureSetup.status).toBe(200);
    expect(secureSetup.headers.get('set-cookie')).toContain('; Secure;');

    // 本地 127.0.0.1 调试允许省略 Secure
    const rootLocal = await createTypicalProject('https-local');
    dirs.push(rootLocal);
    const localServer = await createStudioServer({
      root: rootLocal,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      authFailDelaysMs: [],
    });
    servers.push(localServer);

    const localSetup = await fetch(`${localServer.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'pass-123' }),
    });
    expect(localSetup.status).toBe(200);
    const localCookie = localSetup.headers.get('set-cookie') ?? '';
    expect(localCookie).toContain('psb_session=');
    expect(localCookie).not.toContain('Secure');
  });

  it('server-password.mjs：init-password 与 reset-password 轮换密钥并立即吊销既有登录态', async () => {
    const root = await createTypicalProject('password-cli');
    dirs.push(root);

    // 1. CLI init-password 预设口令
    const initOut = execFileSync(
      process.execPath,
      [SCRIPT_PATH, 'init-password', '--project', root, '--password', 'initial-pass', '--json'],
      { encoding: 'utf8' },
    );
    expect((JSON.parse(initOut) as { ok: boolean }).ok).toBe(true);

    // 2. 启动服务端：已初始化，/api/auth/setup 永久关闭，可用 initial-pass 登录
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      authFailDelaysMs: [],
    });
    servers.push(server);

    const login1 = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'initial-pass' }),
    });
    expect(login1.status).toBe(200);
    const oldCookie = extractSessionCookie(login1.headers);

    const beforeReset = await fetch(`${server.url}/api/state`, { headers: { cookie: oldCookie } });
    expect(beforeReset.status).toBe(200);

    // 3. CLI reset-password 重置口令并轮换 sessionSecretHex
    const resetOut = execFileSync(
      process.execPath,
      [SCRIPT_PATH, 'reset-password', '--project', root, '--password', 'rotated-pass', '--json'],
      { encoding: 'utf8' },
    );
    expect((JSON.parse(resetOut) as { ok: boolean }).ok).toBe(true);

    // 4. 运行中的服务端无需重启，旧 Cookie 立即 401，新口令可登录
    const afterReset = await fetch(`${server.url}/api/state`, { headers: { cookie: oldCookie } });
    expect(afterReset.status).toBe(401);

    const oldPassLogin = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'initial-pass' }),
    });
    expect(oldPassLogin.status).toBe(401);

    const newPassLogin = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'rotated-pass' }),
    });
    expect(newPassLogin.status).toBe(200);

    // 5. hash-password 产出供 PSB_INIT_PASSWORD_HASH 预置启动，且默认退避延迟生效（首错 >= 250ms）
    const preRoot = await createTypicalProject('init-hash-pre');
    dirs.push(preRoot);
    const encodedHash = execFileSync(
      process.execPath,
      [SCRIPT_PATH, 'hash-password', '--password', 'preset-pass'],
      { encoding: 'utf8' },
    ).trim();
    expect(encodedHash.startsWith('scrypt$16384$8$1$')).toBe(true);

    const preServer = await createStudioServer({
      root: preRoot,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      initPasswordHash: encodedHash,
    });
    servers.push(preServer);

    const preStatus = (await (await fetch(`${preServer.url}/api/auth/status`)).json()) as {
      value: { initialized: boolean };
    };
    expect(preStatus.value.initialized).toBe(true);
    const setupClosed = await fetch(`${preServer.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'hijack' }),
    });
    expect(setupClosed.status).toBe(403);

    const failStart = performance.now();
    const defaultDelayFail = await fetch(`${preServer.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    const failElapsed = performance.now() - failStart;
    expect(defaultDelayFail.status).toBe(401);
    expect(failElapsed).toBeGreaterThanOrEqual(250);

    const preLoginOk = await fetch(`${preServer.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'preset-pass' }),
    });
    expect(preLoginOk.status).toBe(200);
  });

  it('POST /api/auth/setup 连续输错 setupCode 5 次后触发 429 锁定', async () => {
    const root = await createTypicalProject('setup-lockout');
    dirs.push(root);
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      setupCode: 'REAL-SETUP-CODE',
      authFailDelaysMs: [],
    });
    servers.push(server);

    for (let i = 1; i <= 4; i += 1) {
      const failRes = await fetch(`${server.url}/api/auth/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.77' },
        body: JSON.stringify({ password: 'pw', setupCode: `BAD-${String(i)}` }),
      });
      expect(failRes.status).toBe(403);
    }
    const lockRes = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.77' },
      body: JSON.stringify({ password: 'pw', setupCode: 'BAD-5' }),
    });
    expect(lockRes.status).toBe(429);
    expect(Number(lockRes.headers.get('retry-after'))).toBeGreaterThan(0);

    const blockedGood = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.77' },
      body: JSON.stringify({ password: 'pw', setupCode: 'REAL-SETUP-CODE' }),
    });
    expect(blockedGood.status).toBe(429);
  });

  it('并发失败登录在退避等待前立即落锁，且忽略非受信对端的 X-Forwarded-Proto', async () => {
    const { ServerAuthManager } = await import('../../../../apps/studio/src/server/server-auth.js');
    const root = await createTypicalProject('auth-race-and-proxy');
    dirs.push(root);
    const manager = new ServerAuthManager({
      root,
      now: () => FIXED_NOW,
      adminOrigin: 'https://photos.example.com',
      authFailDelaysMs: [250],
    });

    // 非受信对端伪造 x-forwarded-proto: https 必须被拒（https-required）
    const fakeProxyReq = {
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'photos.example.com',
        host: 'photos.example.com',
      },
      socket: { remoteAddress: '203.0.113.55', encrypted: false },
    } as never;
    const spoofedSetup = await manager.setup(fakeProxyReq, { password: 'correct-password' });
    expect(spoofedSetup.status).toBe(403);
    expect(spoofedSetup.envelope).toMatchObject({
      ok: false,
      precondition: { reason: 'https-required' },
    });

    // 经受信本机代理完成 setup
    const trustedReq = {
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'photos.example.com',
        'x-real-ip': '198.51.100.10',
        host: 'photos.example.com',
      },
      socket: { remoteAddress: '127.0.0.1', encrypted: false },
    } as never;
    const setupOk = await manager.setup(trustedReq, { password: 'correct-password' });
    expect(setupOk.status).toBe(200);

    // 并发 6 次错密：第 5 次在 sleep 前立即落锁，第 6 次及紧随的正确口令均应被 429 拦截
    const bursts = await Promise.all([
      manager.login(trustedReq, { password: 'bad' }),
      manager.login(trustedReq, { password: 'bad' }),
      manager.login(trustedReq, { password: 'bad' }),
      manager.login(trustedReq, { password: 'bad' }),
      manager.login(trustedReq, { password: 'bad' }),
      manager.login(trustedReq, { password: 'bad' }),
    ]);
    expect(bursts.some((r) => r.status === 429)).toBe(true);
    const lockedGood = await manager.login(trustedReq, { password: 'correct-password' });
    expect(lockedGood.status).toBe(429);
  });

  it('server-password.mjs init-password 支持在无 project.json 的空目录初始化密码', async () => {
    const emptyRoot = await freshDir('empty-init-password');
    dirs.push(emptyRoot);
    const out = execFileSync(
      process.execPath,
      [SCRIPT_PATH, 'init-password', '--project', emptyRoot, '--password-stdin', '--json'],
      { input: 'empty-dir-pass\n', encoding: 'utf8' },
    );
    const parsed = JSON.parse(out) as { ok: boolean; value: { authFile: string } };
    expect(parsed.ok).toBe(true);
    expect(existsSync(parsed.value.authFile)).toBe(true);
  });
});
