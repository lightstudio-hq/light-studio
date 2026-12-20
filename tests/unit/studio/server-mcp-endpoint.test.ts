/**
 * Track 2C 验收测试：自托管远程 MCP 端点（`POST /api/mcp`）、独立 Bearer 令牌生命周期、
 * `server` 模式零宿主路径泄露、`serverMode` 工具收紧与 `psb_publish_and_deploy` 离线差量规划（ADR-0108）。
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createStudioServer, type StudioServer } from '../../../apps/studio/src/server/index.js';
import { buildMcpPresets, type McpConfigEnv } from '../../../apps/studio/src/server/mcp-config.js';
import {
  RemoteMcpSessionStore,
  getRemoteMcpSessionStore,
} from '../../../apps/studio/src/server/mcp-sessions.js';
import { McpTokenManager, extractBearerToken } from '../../../apps/studio/src/server/mcp-tokens.js';
import { handleSessionRoutes } from '../../../apps/studio/src/server/routes-ai/session-routes.js';
import { ServerAuthManager } from '../../../apps/studio/src/server/server-auth.js';
import { gitInit, runGit } from '../../../packages/git-service/src/index.js';
import {
  lockFilePath,
  mcpTokensFilePath,
  readLockInfo,
} from '../../../packages/project-io/src/index.js';
import {
  collectDeployReadyBundle,
  createMcpServer,
  recordDeployLedgerEntry,
  saveDeploySnapshot,
  saveDeployTarget,
  type CommandContext,
  type DeployBundleFile,
  type JsonRpcResponse,
} from '../../../packages/skill-cli/src/index.js';
import {
  REPO_ROOT,
  V2_LOCALE,
  createV2Site,
  makeDeps,
  writeFormalDist,
} from '../skill-cli/helpers.js';
import { FIXED_NOW, TYPICAL_FIXTURE, freshDir } from './server/helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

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

function makeFakeReq(headers: Record<string, string | undefined>): IncomingMessage {
  return {
    headers,
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage;
}

function extractSessionCookie(headers: Headers): string {
  const raw = headers.get('set-cookie');
  if (raw === null) {
    throw new Error('响应缺少 Set-Cookie');
  }
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

async function copyTypicalInto(targetRoot: string): Promise<void> {
  await mkdir(targetRoot, { recursive: true });
  for (const entry of await readdir(TYPICAL_FIXTURE)) {
    await cp(join(TYPICAL_FIXTURE, entry), join(targetRoot, entry), { recursive: true });
  }
}

async function setupServerModeStudio(options: {
  readonly name: string;
  readonly kind: 'v2' | 'typical' | 'empty';
  readonly adminOrigin?: string;
  readonly mcpConfigEnv?: McpConfigEnv;
}): Promise<{
  readonly server: StudioServer;
  readonly root: string;
  readonly cookie: string;
}> {
  let root: string;
  if (options.kind === 'v2') {
    root = await createV2Site(options.name);
    dirs.push(root);
  } else if (options.kind === 'typical') {
    root = await freshDir(options.name);
    dirs.push(root);
    await copyTypicalInto(root);
  } else {
    root = await freshDir(options.name);
    dirs.push(root);
  }

  let seq = 0;
  const server = await createStudioServer({
    root,
    appVersion: '0.0.0-test',
    now: () => FIXED_NOW,
    newId: () => {
      seq += 1;
      return `01JD8Q2W3X4Y5Z6A7B8C9DTC${String(seq).padStart(2, '0')}`.slice(0, 26);
    },
    runtimeMode: 'server',
    authMode: 'server-session',
    setupCode: 'setup-2c',
    authFailDelaysMs: [],
    productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
    runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    ...(options.adminOrigin === undefined ? {} : { adminOrigin: options.adminOrigin }),
    ...(options.mcpConfigEnv === undefined ? {} : { mcpConfigEnv: options.mcpConfigEnv }),
  });
  servers.push(server);

  const originHeaders: Record<string, string> =
    options.adminOrigin === undefined
      ? {}
      : {
          origin: options.adminOrigin,
          ...(options.adminOrigin.startsWith('https://') ? { 'x-forwarded-proto': 'https' } : {}),
        };

  const setupRes = await fetch(`${server.url}/api/auth/setup`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...originHeaders,
    },
    body: JSON.stringify({ password: 'admin-password-2c', setupCode: 'setup-2c' }),
  });
  expect(setupRes.status).toBe(200);
  const cookie = extractSessionCookie(setupRes.headers);
  return { server, root, cookie };
}

function parseMcpToolPayload(rpc: JsonRpcResponse): {
  readonly isError: boolean;
  readonly data: Record<string, unknown>;
} {
  const result = (rpc as Extract<JsonRpcResponse, { result: unknown }>).result as {
    readonly isError?: boolean;
    readonly content: readonly { readonly type: string; readonly text: string }[];
  };
  return {
    isError: result.isError === true,
    data: JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>,
  };
}

async function callMcpToolDirect(
  server: ReturnType<typeof createMcpServer>,
  id: number,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly isError: boolean; readonly data: Record<string, unknown> }> {
  const res = await server.handleRequest({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  return parseMcpToolPayload(res!);
}

describe('McpTokenManager 独立 Bearer 令牌生命周期与存储安全', () => {
  it('签发 psb_mcp_<32-hex> 令牌、明文仅返一次、列表脱敏、0600 落盘、恒定时间校验与吊销失效', async () => {
    const root = await createV2Site('mcp-token-mgr');
    dirs.push(root);

    let tick = 0;
    let idSeq = 0;
    const manager = new McpTokenManager({
      now: () => new Date(FIXED_NOW.getTime() + (tick += 1000)),
      newId: () => `tok-${String((idSeq += 1))}`,
    });

    const badLabel = await manager.issueToken(root, '   ');
    expect(badLabel).toMatchObject({ ok: false });
    const newlineLabel = await manager.issueToken(root, 'bad\nlabel');
    expect(newlineLabel).toMatchObject({ ok: false });

    const issued = await manager.issueToken(root, '  Cursor Remote  ');
    expect(issued.ok).toBe(true);
    if (!issued.ok) {
      return;
    }

    expect(issued.plaintextToken).toMatch(/^psb_mcp_[0-9a-f]{32}$/u);
    expect(issued.token).toMatchObject({
      tokenId: 'tok-1',
      label: 'Cursor Remote',
      prefix: issued.plaintextToken.slice(0, 12),
      active: true,
    });
    expect('saltHex' in issued.token).toBe(false);
    expect('hashHex' in issued.token).toBe(false);

    const storePath = mcpTokensFilePath(root);
    const rawStoreText = await readFile(storePath, 'utf8');
    expect(rawStoreText).not.toContain(issued.plaintextToken);
    const rawStore = JSON.parse(rawStoreText) as {
      version: number;
      tokens: Array<{ saltHex: string; hashHex: string }>;
    };
    expect(rawStore.version).toBe(1);
    expect(rawStore.tokens).toHaveLength(1);
    expect(rawStore.tokens[0]!.saltHex).toMatch(/^[0-9a-f]{32}$/u);
    expect(rawStore.tokens[0]!.hashHex).toMatch(/^[0-9a-f]{64}$/u);
    if (process.platform !== 'win32') {
      const info = await stat(storePath);
      expect(info.mode & 0o777).toBe(0o600);
    }

    const listBefore = await manager.listTokens(root);
    expect(listBefore).toHaveLength(1);
    expect(listBefore[0]).toMatchObject({
      tokenId: 'tok-1',
      label: 'Cursor Remote',
      prefix: issued.plaintextToken.slice(0, 12),
      active: true,
    });
    expect('saltHex' in listBefore[0]!).toBe(false);
    expect('hashHex' in listBefore[0]!).toBe(false);
    expect('plaintextToken' in listBefore[0]!).toBe(false);

    expect(extractBearerToken(undefined)).toBeNull();
    expect(extractBearerToken(`Basic ${issued.plaintextToken}`)).toBeNull();
    expect(extractBearerToken('Bearer psb_mcp_1234')).toBeNull();
    expect(extractBearerToken(`Bearer psb_mcp_${'z'.repeat(32)}`)).toBeNull();
    expect(extractBearerToken(`Bearer ${issued.plaintextToken}`)).toBe(issued.plaintextToken);

    expect(await manager.verifyBearerHeader(root, undefined)).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(await manager.verifyBearerHeader(root, 'Bearer invalid-format')).toEqual({
      ok: false,
      reason: 'invalid',
    });
    const wrongSameLen = `psb_mcp_${'0'.repeat(32)}`;
    expect(
      await manager.verifyBearerHeader(
        root,
        `Bearer ${wrongSameLen === issued.plaintextToken ? `psb_mcp_${'1'.repeat(32)}` : wrongSameLen}`,
      ),
    ).toEqual({
      ok: false,
      reason: 'invalid',
    });

    const verified = await manager.verifyBearerHeader(root, `Bearer ${issued.plaintextToken}`);
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.token.tokenId).toBe('tok-1');
      expect(verified.token.lastUsedAt).toBeDefined();
    }

    const missingRevoke = await manager.revokeToken(root, 'unknown-id');
    expect(missingRevoke).toEqual({ ok: false, reason: 'not-found' });
    const emptyRevoke = await manager.revokeToken(root, '   ');
    expect(emptyRevoke).toEqual({ ok: false, reason: 'invalid-id' });

    const revoked = await manager.revokeToken(root, 'tok-1');
    expect(revoked).toEqual({ ok: true, revoked: true, tokenId: 'tok-1' });
    const revokedAgain = await manager.revokeToken(root, 'tok-1');
    expect(revokedAgain).toEqual({ ok: true, revoked: true, tokenId: 'tok-1' });

    expect(await manager.verifyBearerHeader(root, `Bearer ${issued.plaintextToken}`)).toEqual({
      ok: false,
      reason: 'revoked',
    });
  });
});

describe('ServerAuthManager 与 routes.ts 远程 MCP 与令牌管理路由', () => {
  it('ServerAuthManager 仅精确放行 POST /api/mcp（不放行 GET /api/mcp 或 /api/mcp/tokens*），且仍拦截跨站 Origin', async () => {
    const root = await createV2Site('server-auth-mcp-exempt');
    dirs.push(root);

    const auth = new ServerAuthManager({
      root,
      now: () => FIXED_NOW,
      adminOrigin: 'https://photos.example.com',
      authFailDelaysMs: [],
    });

    // POST /api/mcp 无 Cookie 放行会话门（交由路由层校验 Bearer 令牌），但仍执行 checkOriginForServer
    expect(await auth.checkRequestAuth(makeFakeReq({}), '/api/mcp', 'POST')).toBeNull();
    expect(
      await auth.checkRequestAuth(
        makeFakeReq({ origin: 'https://photos.example.com' }),
        '/api/mcp',
        'POST',
      ),
    ).toBeNull();

    const crossSite = await auth.checkRequestAuth(
      makeFakeReq({ 'sec-fetch-site': 'cross-site' }),
      '/api/mcp',
      'POST',
    );
    expect(crossSite).toMatchObject({ status: 403, body: { reason: 'origin' } });

    const foreignOrigin = await auth.checkRequestAuth(
      makeFakeReq({ origin: 'https://evil.example' }),
      '/api/mcp',
      'POST',
    );
    expect(foreignOrigin).toMatchObject({ status: 403, body: { reason: 'origin' } });

    // GET /api/mcp 与 /api/mcp/tokens* 绝不豁免 psb_session
    expect(await auth.checkRequestAuth(makeFakeReq({}), '/api/mcp', 'GET')).toMatchObject({
      status: 401,
      body: { reason: 'session' },
    });
    expect(await auth.checkRequestAuth(makeFakeReq({}), '/api/mcp/tokens', 'GET')).toMatchObject({
      status: 401,
      body: { reason: 'session' },
    });
    expect(await auth.checkRequestAuth(makeFakeReq({}), '/api/mcp/tokens', 'POST')).toMatchObject({
      status: 401,
      body: { reason: 'session' },
    });
    expect(
      await auth.checkRequestAuth(makeFakeReq({}), '/api/mcp/tokens/tok-1/revoke', 'POST'),
    ).toMatchObject({
      status: 401,
      body: { reason: 'session' },
    });
  });

  it('desktop 模式下 /api/mcp 与 /api/mcp/tokens* 一律返回 403 server-only', async () => {
    const root = await createV2Site('desktop-mcp-server-only');
    dirs.push(root);
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'desktop',
      authMode: 'desktop-token',
    });
    servers.push(server);

    const mcpRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(mcpRes.status).toBe(403);
    expect(await mcpRes.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      reason: 'server-only',
    });

    const listRes = await fetch(`${server.url}/api/mcp/tokens`, {
      headers: { 'x-psb-token': server.token },
    });
    expect(listRes.status).toBe(403);
    expect(await listRes.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      reason: 'server-only',
    });

    const issueRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'x-psb-token': server.token, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'test' }),
    });
    expect(issueRes.status).toBe(403);

    const revokeRes = await fetch(`${server.url}/api/mcp/tokens/tok-1/revoke`, {
      method: 'POST',
      headers: { 'x-psb-token': server.token, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(revokeRes.status).toBe(403);
  });

  it('server 模式下完整闭环：管理 Cookie 签发/列举/吊销、Bearer 隔离、无状态 JSON-RPC 2.0 与 403/401/405/409 门卫', async () => {
    const { server, root, cookie } = await setupServerModeStudio({
      name: 'server-mcp-full',
      kind: 'v2',
      adminOrigin: 'https://photos.example.com',
    });

    // 1. Token CRUD 路由严格要求管理 Cookie（Bearer 与匿名均 401）
    expect((await fetch(`${server.url}/api/mcp/tokens`)).status).toBe(401);

    const listEmpty = await fetch(`${server.url}/api/mcp/tokens`, {
      headers: { cookie, origin: 'https://photos.example.com' },
    });
    expect(listEmpty.status).toBe(200);
    expect(await listEmpty.json()).toEqual({ ok: true, value: { tokens: [] } });

    const issueRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://photos.example.com',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ label: 'Remote Claude' }),
    });
    expect(issueRes.status).toBe(200);
    const issuedJson = (await issueRes.json()) as {
      ok: boolean;
      value: {
        token: { tokenId: string; label: string; prefix: string; active: boolean };
        plaintextToken: string;
      };
    };
    expect(issuedJson.ok).toBe(true);
    const bearerToken = issuedJson.value.plaintextToken;
    const tokenId = issuedJson.value.token.tokenId;
    expect(bearerToken).toMatch(/^psb_mcp_[0-9a-f]{32}$/u);

    // 2. Bearer 令牌绝不能访问管理端路由（/api/state、/api/save、/api/mcp/tokens*）
    expect(
      (
        await fetch(`${server.url}/api/mcp/tokens`, {
          headers: { authorization: `Bearer ${bearerToken}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${server.url}/api/mcp/tokens/${encodeURIComponent(tokenId)}/revoke`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${bearerToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${server.url}/api/state`, {
          headers: { authorization: `Bearer ${bearerToken}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${server.url}/api/save`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${bearerToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ kind: 'project', id: 'project.json', patch: {} }),
        })
      ).status,
    ).toBe(401);

    // 3. POST /api/mcp 绝不复用浏览器 psb_session Cookie（回 401 + WWW-Authenticate: Bearer）
    const cookieOnlyMcp = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://photos.example.com',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(cookieOnlyMcp.status).toBe(401);
    expect(cookieOnlyMcp.headers.get('www-authenticate')).toBe('Bearer');
    expect(await cookieOnlyMcp.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      reason: 'mcp-token',
    });

    // 4. GET /api/mcp：匿名 401，带管理 Cookie 返回 405 Allow: POST
    expect((await fetch(`${server.url}/api/mcp`)).status).toBe(401);
    const getWithCookie = await fetch(`${server.url}/api/mcp`, {
      headers: { cookie, origin: 'https://photos.example.com' },
    });
    expect(getWithCookie.status).toBe(405);
    expect(getWithCookie.headers.get('allow')).toBe('POST');

    // 5. POST /api/mcp 跨站拦截 403
    const crossSiteMcp = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(crossSiteMcp.status).toBe(403);

    const foreignOriginMcp = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(foreignOriginMcp.status).toBe(403);

    // 6. 无状态 JSON-RPC 2.0：initialize、tools/list、直连 tools/call、notifications/initialized -> 202
    const initRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          clientInfo: { name: 'remote-test', version: '1' },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    const initRpc = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    expect(initRpc.result.serverInfo.name).toBe('light-studio-psb');

    const notifyRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(notifyRes.status).toBe(202);
    expect(await notifyRes.text()).toBe('');

    const toolsListRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/list' }),
    });
    expect(toolsListRes.status).toBe(200);
    const toolsRpc = (await toolsListRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(toolsRpc.result.tools.map((t) => t.name)).toContain('psb_publish_and_deploy');

    // 无预先 initialize 直接 tools/call（无状态 HTTP）
    const overviewRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'psb_site_overview', arguments: {} },
      }),
    });
    expect(overviewRes.status).toBe(200);
    const overviewParsed = parseMcpToolPayload((await overviewRes.json()) as JsonRpcResponse);
    expect(overviewParsed.isError).toBe(false);
    expect(overviewParsed.data['root']).toBe('.');
    expect(JSON.stringify(overviewParsed.data)).not.toContain(root);

    // 7. 吊销令牌后，listTokens 标为已吊销且 POST /api/mcp 立即返回 401
    const revokeRes = await fetch(
      `${server.url}/api/mcp/tokens/${encodeURIComponent(tokenId)}/revoke`,
      {
        method: 'POST',
        headers: {
          cookie,
          origin: 'https://photos.example.com',
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({ ok: true, value: { revoked: true, tokenId } });

    const listAfterRevoke = await fetch(`${server.url}/api/mcp/tokens`, {
      headers: { cookie, origin: 'https://photos.example.com' },
    });
    const listAfterJson = (await listAfterRevoke.json()) as {
      ok: boolean;
      value: { tokens: Array<{ tokenId: string; active: boolean; revokedAt?: string }> };
    };
    expect(listAfterJson.value.tokens[0]?.active).toBe(false);
    expect(listAfterJson.value.tokens[0]?.revokedAt).toBeDefined();

    const afterRevokeMcp = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearerToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 13, method: 'tools/list' }),
    });
    expect(afterRevokeMcp.status).toBe(401);
    expect(afterRevokeMcp.headers.get('www-authenticate')).toBe('Bearer');
  });

  it('server 模式下项目尚未打开（root === null）时 POST /api/mcp 返回 409 no-project-open', async () => {
    const { server, root } = await setupServerModeStudio({
      name: 'server-no-project-open',
      kind: 'empty',
    });
    const manager = new McpTokenManager({ now: () => FIXED_NOW, newId: () => 'tok-empty' });
    const issued = await manager.issueToken(root, 'Bootstrap');
    expect(issued.ok).toBe(true);
    if (!issued.ok) {
      return;
    }

    const res = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${issued.plaintextToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'no-project-open' },
    });
  });
});

describe('buildMcpPresets 与 GET /api/ai/prompt 服务端零宿主路径泄露', () => {
  it('buildMcpPresets({ runtimeMode: "server" }) 彻底清空本机路径与 stdio 命令并产出远程 HTTP 片段', async () => {
    const root = await createV2Site('presets-server-zero-leak');
    dirs.push(root);

    const presets = await buildMcpPresets({
      runtimeMode: 'server',
      projectRoot: root,
      adminOrigin: 'https://studio.example.com/',
      env: {
        platform: 'win32',
        homeDir: 'C:\\Users\\secret-host-user',
        appDataDir: 'C:\\Users\\secret-host-user\\AppData\\Roaming',
      },
    });

    expect(presets.runtimeMode).toBe('server');
    expect(presets.canAutoApply).toBe(false);
    expect(presets.projectRoot).toBeNull();
    expect(presets.command).toBe('');
    expect(presets.args).toEqual([]);
    expect(presets.env).toEqual({});
    expect(presets.cliCommand).toBe('');
    expect(presets.remoteEndpointUrl).toBe('https://studio.example.com/api/mcp');
    expect(presets.remoteTransport).toBe('http-json-rpc');
    expect(presets.bearerHeaderName).toBe('Authorization');

    const serialized = JSON.stringify(presets);
    expect(serialized).not.toContain(root);
    expect(serialized).not.toContain('secret-host-user');
    expect(serialized).not.toContain('psb mcp --root .');
    expect(serialized).not.toContain('--follow-active');

    for (const client of presets.clients) {
      expect(client.configPath).toBeNull();
      expect(client.exists).toBeNull();
      expect(client.canAutoApply).toBe(false);
      expect(client.snippet).toContain('https://studio.example.com/api/mcp');
      expect(client.snippet).toContain('Authorization');
      expect(client.snippet).toContain('Bearer <MCP_TOKEN>');
      expect(client.snippet).not.toContain('command');
    }

    const noOriginPresets = await buildMcpPresets({
      runtimeMode: 'server',
      projectRoot: null,
    });
    expect(noOriginPresets.remoteEndpointUrl).toBe('/api/mcp');
    expect(noOriginPresets.remoteOriginConfigured).toBe(false);
    expect(noOriginPresets.cliCommand).toBe('');
    expect(presets.remoteOriginConfigured).toBe(true);

    const byId = new Map(presets.clients.map((item) => [item.id, item]));
    expect(byId.get('codex')?.format).toBe('toml');
    expect(byId.get('codex')?.remoteConfigMode).toBe('toml-config');
    expect(byId.get('codex')?.snippet).toContain('[mcp_servers."light-studio"]');
    expect(byId.get('vscode')?.snippet).toContain('"servers"');
    expect(byId.get('vscode')?.snippet).toContain('"type": "http"');
    expect(byId.get('claude-code')?.snippet).toContain('"mcpServers"');
    expect(byId.get('claude-code')?.snippet).toContain('"type": "http"');
    expect(byId.get('windsurf')?.snippet).toContain('"serverUrl"');
    expect(byId.get('antigravity')?.snippet).toContain('"serverUrl"');
    expect(byId.get('cherry-studio')?.snippet).toContain('"type": "streamableHttp"');
    expect(byId.get('claude-desktop')?.remoteConfigMode).toBe('connector-ui');
  });

  it('GET /api/mcp/presets 与 GET /api/ai/prompt 在 server 模式下不泄露任何宿主硬盘路径', async () => {
    const fakeHome = await freshDir('server-prompt-home');
    dirs.push(fakeHome);
    const { server, root, cookie } = await setupServerModeStudio({
      name: 'server-prompt-zero-leak',
      kind: 'v2',
      adminOrigin: 'https://gallery.example.org',
      mcpConfigEnv: { homeDir: fakeHome, appDataDir: fakeHome },
    });

    const presetsRes = await fetch(`${server.url}/api/mcp/presets`, {
      headers: { cookie, origin: 'https://gallery.example.org' },
    });
    expect(presetsRes.status).toBe(200);
    const presetsText = await presetsRes.text();
    expect(presetsText).not.toContain(root);
    expect(presetsText).not.toContain(fakeHome);
    expect(presetsText).not.toContain('psb mcp --root .');

    const promptRes = await fetch(`${server.url}/api/ai/prompt?safetyTier=tiered`, {
      headers: { cookie, origin: 'https://gallery.example.org' },
    });
    expect(promptRes.status).toBe(200);
    const promptJson = (await promptRes.json()) as {
      ok: boolean;
      value: {
        prompt: string;
        command: string;
        args: string[];
        cliCommand: string;
        remoteEndpointUrl: string;
      };
    };
    expect(promptJson.ok).toBe(true);
    expect(promptJson.value.command).toBe('');
    expect(promptJson.value.args).toEqual([]);
    expect(promptJson.value.cliCommand).toBe('');
    expect(promptJson.value.remoteEndpointUrl).toBe('https://gallery.example.org/api/mcp');
    expect(promptJson.value.prompt).toContain('https://gallery.example.org/api/mcp');
    expect(promptJson.value.prompt).toContain('Authorization: Bearer <MCP_TOKEN>');
    expect(promptJson.value.prompt).not.toContain(root);
    expect(promptJson.value.prompt).not.toContain(fakeHome);
    expect(promptJson.value.prompt).not.toContain('psb mcp --root .');
  });
});

describe('serverMode: true MCP 工具安全收紧', () => {
  it('拒绝 psb_list_sites / psb_switch_site / args.root 覆盖 / 本地导入目录与 export，并脱敏返回根路径', async () => {
    const root = await createV2Site('mcp-server-hardening');
    const otherRoot = await createV2Site('mcp-server-other');
    dirs.push(root, otherRoot);

    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, serverMode: true, deps });

    const listSites = await callMcpToolDirect(server, 1, 'psb_list_sites', {});
    expect(listSites.isError).toBe(true);
    expect(String(listSites.data['error'])).toContain('服务端模式');

    const switchSite = await callMcpToolDirect(server, 2, 'psb_switch_site', { root: otherRoot });
    expect(switchSite.isError).toBe(true);
    expect(String(switchSite.data['error'])).toContain('服务端模式');

    // assertNoServerRootOverride 拒绝非 '.' 的 args.root，允许省略或 '.'
    for (const toolCall of [
      { name: 'psb_site_overview', args: { root: otherRoot } },
      { name: 'psb_run_check', args: { root: '../other' } },
      { name: 'psb_list_assets_and_works', args: { root: otherRoot } },
      { name: 'psb_build_or_publish', args: { root: otherRoot, mode: 'build' } },
      { name: 'psb_publish_and_deploy', args: { root: otherRoot, action: 'plan' } },
    ]) {
      const blocked = await callMcpToolDirect(server, 3, toolCall.name, toolCall.args);
      expect(blocked.isError, `${toolCall.name} 应拒绝 root 覆盖`).toBe(true);
      expect(String(blocked.data['error'])).toContain('禁止传入 root 路径覆盖');
    }

    const overviewDot = await callMcpToolDirect(server, 4, 'psb_site_overview', { root: '.' });
    expect(overviewDot.isError).toBe(false);
    expect(overviewDot.data['root']).toBe('.');
    expect(JSON.stringify(overviewDot.data)).not.toContain(root);

    // psb_import_and_rescan 拒绝 directory 与 files，但允许 rescanExif: true
    const importDirRejected = await callMcpToolDirect(server, 5, 'psb_import_and_rescan', {
      directory: 'C:/photos',
    });
    expect(importDirRejected.isError).toBe(true);
    expect(String(importDirRejected.data['error'])).toContain(
      '服务端模式禁止指定服务器本地导入目录',
    );

    const importFilesRejected = await callMcpToolDirect(server, 6, 'psb_import_and_rescan', {
      files: ['a.jpg'],
      rescanExif: true,
    });
    expect(importFilesRejected.isError).toBe(true);

    const rescanOk = await callMcpToolDirect(server, 7, 'psb_import_and_rescan', {
      rescanExif: true,
      noCommit: true,
    });
    expect(rescanOk.isError).toBe(false);
    expect(rescanOk.data['root']).toBe('.');
    expect(JSON.stringify(rescanOk.data)).not.toContain(root);

    // psb_build_or_publish & psb_publish_and_deploy 在 serverMode 拒绝 export
    const exportBuildRejected = await callMcpToolDirect(server, 8, 'psb_build_or_publish', {
      mode: 'export',
      outZipPath: join(otherRoot, 'out.zip'),
    });
    expect(exportBuildRejected.isError).toBe(true);
    expect(String(exportBuildRejected.data['error'])).toContain('服务端模式禁止导出');

    const exportDeployRejected = await callMcpToolDirect(server, 9, 'psb_publish_and_deploy', {
      action: 'export',
      outZipPath: join(otherRoot, 'out.zip'),
    });
    expect(exportDeployRejected.isError).toBe(true);
    expect(String(exportDeployRejected.data['error'])).toContain('服务端模式禁止导出');
  });
});

describe('psb_publish_and_deploy action=plan 离线无密钥差量规划', () => {
  it('dist 缺失时零写盘零取锁干净返回 dist-missing', async () => {
    const root = await createV2Site('deploy-plan-missing');
    dirs.push(root);
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, serverMode: true, deps });

    const res = await callMcpToolDirect(server, 20, 'psb_publish_and_deploy', {
      action: 'plan',
      platform: 'cloudflare-pages',
    });
    expect(res.isError).toBe(false);
    expect(res.data).toMatchObject({
      ok: true,
      action: 'plan',
      built: false,
      reason: 'dist-missing',
      platform: 'cloudflare-pages',
      managedManifestFound: false,
      snapshotId: null,
      diff: null,
    });
    expect(existsSync(join(root, '.lock'))).toBe(false);
    expect(existsSync(join(root, 'dist'))).toBe(false);
  });

  it('dist 就绪且无历史快照时返回 managedManifestFound=false 且全量文件列在 diff.added', async () => {
    const root = await createV2Site('deploy-plan-no-snap');
    dirs.push(root);
    await writeFormalDist(root, '0.0.0-test', V2_LOCALE);

    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, serverMode: true, deps });

    const res = await callMcpToolDirect(server, 21, 'psb_publish_and_deploy', {
      action: 'plan',
      platform: 'github-pages',
    });
    expect(res.isError).toBe(false);
    expect(res.data['built']).toBe(true);
    expect(res.data['managedManifestFound']).toBe(false);
    expect(res.data['snapshotId']).toBeNull();
    const diff = res.data['diff'] as {
      added: string[];
      updated: string[];
      deleted: string[];
      unchangedCount: number;
    };
    expect(diff.added.length).toBeGreaterThan(0);
    expect(diff.added).toContain('index.html');
    expect(diff.updated).toEqual([]);
    expect(diff.deleted).toEqual([]);
    expect(diff.unchangedCount).toBe(0);
    expect(existsSync(join(root, '.lock'))).toBe(false);
  });

  it('存在历史快照时纯离线无密钥计算 computeManagedDiff（added / updated / deleted / unchangedCount）', async () => {
    const root = await createV2Site('deploy-plan-with-snap');
    dirs.push(root);
    await writeFormalDist(root, '0.0.0-test', V2_LOCALE);

    await saveDeployTarget(root, {
      platform: 'alibaba-oss',
      region: 'oss-cn-hongkong',
      bucket: 'gallery-bucket',
      prefix: 'photos',
    });
    await recordDeployLedgerEntry(
      root,
      {
        platform: 'alibaba-oss',
        url: 'https://photos.example.com/',
        projectOrBucket: 'gallery-bucket',
        verifyStatus: 'passed',
      },
      { now: () => FIXED_NOW },
    );

    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const cmdCtx: CommandContext = { cwd: root, deps, json: true };
    const bundle = await collectDeployReadyBundle(root, cmdCtx);
    expect(bundle.ok).toBe(true);
    if (!bundle.ok) {
      return;
    }

    // 基于当前 bundle 构造一份历史快照：保留首项不变、篡改 index.html 哈希（触发 updated）、
    // 剔除最后一项（触发 added）、加入一个已失效历史文件（触发 deleted）。
    const currentFiles = [...bundle.files];
    const addedTarget = currentFiles[currentFiles.length - 1]!;
    const snapshotFiles: DeployBundleFile[] = currentFiles
      .filter((f) => f.path !== addedTarget.path)
      .map((f) => {
        if (f.path === 'index.html') {
          const oldBytes = Buffer.from('<html>old</html>', 'utf8');
          return {
            ...f,
            bytes: oldBytes,
            sha256: createHash('sha256').update(oldBytes).digest('hex'),
          };
        }
        return f;
      });
    const obsoleteBytes = Buffer.from('stale-asset', 'utf8');
    snapshotFiles.push({
      path: 'assets/obsolete-removed.webp',
      bytes: obsoleteBytes,
      sha256: createHash('sha256').update(obsoleteBytes).digest('hex'),
      contentType: 'image/webp',
      cacheControl: 'public, max-age=31536000, immutable',
    });

    await saveDeploySnapshot(root, {
      snapshotId: 'snap-oss-prev',
      platform: 'alibaba-oss',
      targetKey: 'cn-hongkong:gallery-bucket',
      files: snapshotFiles,
      now: () => FIXED_NOW,
    });

    // 确保离线无网络、无任何凭据也可规划
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error('plan 禁止发起任何网络请求');
    };

    try {
      const server = createMcpServer({ root, quiet: true, serverMode: true, deps });
      const res = await callMcpToolDirect(server, 22, 'psb_publish_and_deploy', {
        action: 'plan',
      });
      expect(res.isError).toBe(false);
      expect(res.data['platform']).toBe('alibaba-oss');
      expect(res.data['managedManifestFound']).toBe(true);
      expect(res.data['snapshotId']).toBe('snap-oss-prev');
      expect(res.data['targetConfigured']).toMatchObject({
        platform: 'alibaba-oss',
        bucket: 'gallery-bucket',
      });
      expect(res.data['latestDeployment']).toMatchObject({
        platform: 'alibaba-oss',
        projectOrBucket: 'gallery-bucket',
      });

      const diff = res.data['diff'] as {
        added: string[];
        updated: string[];
        deleted: string[];
        unchangedCount: number;
      };
      expect(diff.added).toEqual([addedTarget.path]);
      expect(diff.updated).toEqual(['index.html']);
      expect(diff.deleted).toEqual(['assets/obsolete-removed.webp']);
      expect(diff.unchangedCount).toBe(currentFiles.length - 2);
      expect(existsSync(join(root, '.lock'))).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }

    // 额外确认：写入额外文件不影响只读约束
    expect(existsSync(join(root, 'project.json'))).toBe(true);
  });
});

describe('F-02 远程 MCP 会话持久化、Mcp-Session-Id 与跨令牌隔离', () => {
  it('initialize 签发 Mcp-Session-Id 并保持 sessionId 与 supportsElicitation，支持无头默认回落、跨令牌 404 与吊销清理', async () => {
    const { server, root, cookie } = await setupServerModeStudio({
      name: 'remote-mcp-sessions',
      kind: 'v2',
      adminOrigin: 'https://photos.example.com',
    });

    const issueToken = async (label: string): Promise<{ tokenId: string; plaintext: string }> => {
      const res = await fetch(`${server.url}/api/mcp/tokens`, {
        method: 'POST',
        headers: {
          cookie,
          origin: 'https://photos.example.com',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ label, scope: 'read-write' }),
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        ok: true;
        value: { token: { tokenId: string }; plaintextToken: string };
      };
      return { tokenId: json.value.token.tokenId, plaintext: json.value.plaintextToken };
    };

    const tokenA = await issueToken('Agent A');
    const tokenB = await issueToken('Agent B');

    const postMcp = (
      token: string,
      body: Record<string, unknown>,
      sessionId?: string,
    ): Promise<Response> =>
      fetch(`${server.url}/api/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          ...(sessionId === undefined ? {} : { 'mcp-session-id': sessionId }),
        },
        body: JSON.stringify(body),
      });

    // 1. Token A initialize (含 elicitation 能力与 2025-06-18 版本)
    const initRes = await postMcp(tokenA.plaintext, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: { elicitation: {} },
        clientInfo: { name: 'agent-a', version: '1.0' },
      },
    });
    expect(initRes.status).toBe(200);
    const sessionIdA = initRes.headers.get('mcp-session-id');
    expect(sessionIdA).toBeTruthy();
    const initJson = (await initRes.json()) as { result: { protocolVersion: string } };
    expect(initJson.result.protocolVersion).toBe('2025-06-18');

    // 2. 携带 Mcp-Session-Id 完成 begin -> write -> elicit -> end（零自锁，elicitation 保留）
    const beginA = await postMcp(
      tokenA.plaintext,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'psb_session_control',
          arguments: { action: 'begin', task: 'remote session write' },
        },
      },
      sessionIdA!,
    );
    expect(beginA.status).toBe(200);
    const beginAParsed = parseMcpToolPayload((await beginA.json()) as JsonRpcResponse);
    expect(beginAParsed.isError).toBe(false);
    const activeSessionIdA =
      typeof beginAParsed.data['sessionId'] === 'string' ? beginAParsed.data['sessionId'] : '';
    expect(activeSessionIdA.length).toBeGreaterThan(0);

    const writeA = await postMcp(
      tokenA.plaintext,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'psb_update_site_theme',
          arguments: { palette: 'darkroom', noCommit: true },
        },
      },
      sessionIdA!,
    );
    expect(writeA.status).toBe(200);
    expect(parseMcpToolPayload((await writeA.json()) as JsonRpcResponse).isError).toBe(false);

    const elicitA = await postMcp(
      tokenA.plaintext,
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'psb_compose_page_blocks',
          arguments: {
            operation: 'elicit_layout',
            elicitationOptions: [
              { id: 'opt-a', label: 'Hero A' },
              { id: 'opt-b', label: 'Hero B' },
            ],
          },
        },
      },
      sessionIdA!,
    );
    expect(elicitA.status).toBe(200);
    const elicitParsed = parseMcpToolPayload((await elicitA.json()) as JsonRpcResponse);
    expect(elicitParsed.isError).toBe(false);
    expect(elicitParsed.data['supportsElicitation']).toBe(true);
    expect(elicitParsed.data['mode']).toBe('elicitation');

    const endA = await postMcp(
      tokenA.plaintext,
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'psb_session_control',
          arguments: { action: 'end', sessionId: activeSessionIdA },
        },
      },
      sessionIdA!,
    );
    expect(endA.status).toBe(200);
    expect(parseMcpToolPayload((await endA.json()) as JsonRpcResponse).isError).toBe(false);

    // 3. 跨令牌隔离：Token B 持 Token A 的 Mcp-Session-Id 必须返回 404
    const crossToken = await postMcp(
      tokenB.plaintext,
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/list',
      },
      sessionIdA!,
    );
    expect(crossToken.status).toBe(404);
    const crossJson = (await crossToken.json()) as { error: { code: number } };
    expect(crossJson.error.code).toBe(-32001);

    // 4. 不携带 Mcp-Session-Id 的默认回落同样可完成 begin -> write -> end
    const beginFallback = await postMcp(tokenA.plaintext, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'psb_session_control',
        arguments: { action: 'begin', task: 'no header fallback' },
      },
    });
    expect(beginFallback.status).toBe(200);
    expect(parseMcpToolPayload((await beginFallback.json()) as JsonRpcResponse).isError).toBe(
      false,
    );

    const writeFallback = await postMcp(tokenA.plaintext, {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'psb_update_site_theme',
        arguments: { palette: 'paper', noCommit: true },
      },
    });
    expect(writeFallback.status).toBe(200);
    expect(parseMcpToolPayload((await writeFallback.json()) as JsonRpcResponse).isError).toBe(
      false,
    );

    // 5. 吊销 Token A 不删除磁盘 .lock（红线 7），但 Token A 的请求被 401 拒绝
    expect(existsSync(join(root, '.lock'))).toBe(true);
    const revokeRes = await fetch(
      `${server.url}/api/mcp/tokens/${encodeURIComponent(tokenA.tokenId)}/revoke`,
      {
        method: 'POST',
        headers: {
          cookie,
          origin: 'https://photos.example.com',
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    expect(revokeRes.status).toBe(200);
    expect(existsSync(join(root, '.lock'))).toBe(true);

    const afterRevoke = await postMcp(
      tokenA.plaintext,
      { jsonrpc: '2.0', id: 9, method: 'tools/list' },
      sessionIdA!,
    );
    expect(afterRevoke.status).toBe(401);
  });

  it('F-07/F-08: 远程会话锁写 transport=remote-http、支持省略 sessionId 收尾、吊销后可人工解锁并作废旧会话且受并发写保护', async () => {
    const { server, root, cookie } = await setupServerModeStudio({
      name: 'server-mcp-remote-unlock',
      kind: 'v2',
      adminOrigin: 'https://photos.example.com',
    });

    await writeFile(
      join(root, '.gitignore'),
      '.studio/\n.lock\n.preview/\nchecks/\ndist/\nexports/\n',
      'utf8',
    );
    expect((await gitInit(root)).ok).toBe(true);
    expect((await runGit(root, ['add', '-A'])).exitCode).toBe(0);
    expect(
      (
        await runGit(root, [
          '-c',
          'user.name=test',
          '-c',
          'user.email=test@example.invalid',
          'commit',
          '-q',
          '-m',
          'init',
        ])
      ).exitCode,
    ).toBe(0);

    const originHeaders = {
      cookie,
      origin: 'https://photos.example.com',
      'content-type': 'application/json',
    };
    const issueToken = async (label: string) => {
      const res = await fetch(`${server.url}/api/mcp/tokens`, {
        method: 'POST',
        headers: originHeaders,
        body: JSON.stringify({ label }),
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        value: { token: { tokenId: string }; plaintextToken: string };
      };
      return { tokenId: json.value.token.tokenId, plaintext: json.value.plaintextToken };
    };
    const tokenA = await issueToken('Remote Unlock A');
    const tokenB = await issueToken('Remote Unlock B');

    const postMcp = (token: string, body: unknown, mcpSessionId?: string) =>
      fetch(`${server.url}/api/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          ...(mcpSessionId === undefined ? {} : { 'mcp-session-id': mcpSessionId }),
        },
        body: JSON.stringify(body),
      });

    // 1. 远程 begin 写入 transport: 'remote-http'，省略 sessionId 调 end 正常释放
    const initA = await postMcp(tokenA.plaintext, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', clientInfo: { name: 'agent-a', version: '1.0' } },
    });
    const mcpSidA = initA.headers.get('mcp-session-id')!;
    const beginA = await postMcp(
      tokenA.plaintext,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'psb_session_control',
          arguments: { action: 'begin', clientName: 'remote-a' },
        },
      },
      mcpSidA,
    );
    expect(parseMcpToolPayload((await beginA.json()) as JsonRpcResponse).isError).toBe(false);
    const lockAfterBegin = await readLockInfo(root);
    expect(lockAfterBegin.ok).toBe(true);
    if (lockAfterBegin.ok) {
      expect(lockAfterBegin.value?.transport).toBe('remote-http');
    }

    const endA = await postMcp(
      tokenA.plaintext,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'psb_session_control', arguments: { action: 'end' } },
      },
      mcpSidA,
    );
    expect(parseMcpToolPayload((await endA.json()) as JsonRpcResponse).isError).toBe(false);
    expect(existsSync(lockFilePath(root))).toBe(false);

    // 2. 令牌未吊销时管理员点击解锁：生成确定性检查点、删锁，且旧 Mcp-Session-Id 失效返回 404
    const beginA2 = await postMcp(
      tokenA.plaintext,
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'psb_session_control',
          arguments: { action: 'begin', clientName: 'remote-a2' },
        },
      },
      mcpSidA,
    );
    expect(parseMcpToolPayload((await beginA2.json()) as JsonRpcResponse).isError).toBe(false);

    // 模拟未收尾脏改动
    const projectJsonPath = join(root, 'project.json');
    const origProjectJson = await readFile(projectJsonPath, 'utf8');
    await appendFile(projectJsonPath, '\n', 'utf8');

    const statusBeforeUnlock = await fetch(`${server.url}/api/collab/status`, {
      headers: { cookie, origin: 'https://photos.example.com' },
    });
    expect(await statusBeforeUnlock.json()).toMatchObject({
      ok: true,
      value: {
        description: {
          pidAlive: true,
          safeToForceUnlock: true,
          lock: { transport: 'remote-http' },
        },
      },
    });

    const unlockRes = await fetch(`${server.url}/api/collab/unlock`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({ confirm: true }),
    });
    expect(unlockRes.status).toBe(200);
    expect(await unlockRes.json()).toMatchObject({ ok: true, value: { unlocked: true } });
    expect(existsSync(lockFilePath(root))).toBe(false);
    const headMsg = (await runGit(root, ['log', '-1', '--pretty=%s'])).stdout.trim();
    expect(headMsg).toBe('psb session: human: remote session takeover checkpoint');
    await writeFile(projectJsonPath, origProjectJson, 'utf8');

    const staleSessionRes = await postMcp(
      tokenA.plaintext,
      { jsonrpc: '2.0', id: 5, method: 'tools/list' },
      mcpSidA,
    );
    expect(staleSessionRes.status).toBe(404);
    expect(((await staleSessionRes.json()) as { error: { code: number } }).error.code).toBe(-32001);

    // 3. 人工解锁后工作台写接口恢复可用
    const saveAfterUnlock = await fetch(`${server.url}/api/save`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        kind: 'project',
        id: 'project.json',
        patch: { site: { name: 'Unlocked Site' } },
      }),
    });
    expect(saveAfterUnlock.status).toBe(200);
    expect((await saveAfterUnlock.json()) as { ok: boolean }).toMatchObject({ ok: true });

    // 4. 吊销令牌仍不自动删锁（红线 7），管理员仍可手动解锁
    const initB = await postMcp(tokenB.plaintext, {
      jsonrpc: '2.0',
      id: 6,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', clientInfo: { name: 'agent-b', version: '1.0' } },
    });
    const mcpSidB = initB.headers.get('mcp-session-id')!;
    const beginB = await postMcp(
      tokenB.plaintext,
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'psb_session_control', arguments: { action: 'begin' } },
      },
      mcpSidB,
    );
    expect(parseMcpToolPayload((await beginB.json()) as JsonRpcResponse).isError).toBe(false);

    const revokeB = await fetch(
      `${server.url}/api/mcp/tokens/${encodeURIComponent(tokenB.tokenId)}/revoke`,
      { method: 'POST', headers: originHeaders, body: '{}' },
    );
    expect(revokeB.status).toBe(200);
    expect(existsSync(lockFilePath(root))).toBe(true);

    const unlockB = await fetch(`${server.url}/api/collab/unlock`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({ confirm: true }),
    });
    expect(unlockB.status).toBe(200);
    expect(existsSync(lockFilePath(root))).toBe(false);

    // 5. 并发写保护：无 transport: 'remote-http' 的活 PID 会话锁依然返回 423 pid-alive
    await writeFile(
      lockFilePath(root),
      JSON.stringify({
        pid: process.pid,
        host: 'LOCAL-PID',
        startedAt: FIXED_NOW.toISOString(),
        appVersion: '0.0.0-test',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DLOC1',
      }),
      'utf8',
    );
    const localBlocked = await fetch(`${server.url}/api/collab/unlock`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({ confirm: true }),
    });
    expect(localBlocked.status).toBe(423);
    expect(await localBlocked.json()).toMatchObject({
      ok: false,
      errorKind: 'locked',
      precondition: { reason: 'pid-alive' },
    });
    await rm(lockFilePath(root), { force: true });
  });

  it('F-07 并发互斥：在途远程写入拒绝解锁(423 remote-request-in-flight)，unlockGate 期间新写入等待至解锁结束', async () => {
    const root = await createV2Site('server-mcp-unlock-mutex');
    dirs.push(root);
    const fakeService = {
      root,
      importDeps: { now: () => FIXED_NOW },
    };
    const store = getRemoteMcpSessionStore(fakeService);

    await writeFile(
      lockFilePath(root),
      JSON.stringify({
        pid: process.pid,
        host: 'REMOTE-MUTEX',
        startedAt: FIXED_NOW.toISOString(),
        appVersion: '0.0.0-test',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DMTX1',
        transport: 'remote-http',
      }),
      'utf8',
    );

    const releaseWrite = await store.acquireWriteSlot();
    expect(store.hasInFlightWrites()).toBe(true);

    let capturedStatus = 200;
    let capturedBody: unknown = null;
    const handled = await handleSessionRoutes({
      req: makeFakeReq({}),
      res: {} as never,
      url: new URL('http://127.0.0.1/api/collab/unlock'),
      rawPathname: '/api/collab/unlock',
      pathname: '/api/collab/unlock',
      method: 'POST',
      runtimeMode: 'server',
      authMode: 'server-session',
      deps: {
        service: fakeService,
        hub: { broadcast: () => {} },
      } as never,
      blockPreviewAssets: {} as never,
      hasEncodedTraversal: () => false,
      respondRead: async (fn) => {
        await fn();
      },
      respondWrite: async (fn) => {
        await fn({ confirm: true });
      },
      sendHtml: () => {},
      sendJson: (data, status = 200) => {
        capturedStatus = status;
        capturedBody = data;
      },
      notOpen: () => ({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'not-open' },
      }),
      describeType: (v) => typeof v,
    });
    expect(handled).toBe(true);
    expect(capturedStatus).toBe(423);
    expect(capturedBody).toMatchObject({
      ok: false,
      errorKind: 'locked',
      precondition: { reason: 'remote-request-in-flight' },
      description: { safeToForceUnlock: false },
    });
    expect(existsSync(lockFilePath(root))).toBe(true);

    releaseWrite();
    expect(store.hasInFlightWrites()).toBe(false);

    // 验证 tryBeginUnlock 期间新来的 acquireWriteSlot 会等待解锁释放
    const releaseUnlock = store.tryBeginUnlock();
    expect(releaseUnlock).not.toBeNull();
    let writerEntered = false;
    const writerPromise = store.acquireWriteSlot().then((rel) => {
      writerEntered = true;
      rel();
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(writerEntered).toBe(false);

    releaseUnlock!();
    await writerPromise;
    expect(writerEntered).toBe(true);
  });

  it('GET /api/mcp/audit 仅允许 server 模式管理员 Cookie 访问并校验查询参数', async () => {
    const desktopRoot = await createV2Site('desktop-audit-route');
    dirs.push(desktopRoot);
    const desktop = await createStudioServer({
      root: desktopRoot,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'desktop',
      authMode: 'desktop-token',
    });
    servers.push(desktop);
    const desktopAudit = await fetch(`${desktop.url}/api/mcp/audit`, {
      headers: { 'x-psb-token': desktop.token },
    });
    expect(desktopAudit.status).toBe(403);
    expect(await desktopAudit.json()).toMatchObject({
      ok: false,
      reason: 'server-only',
    });

    const { server, cookie } = await setupServerModeStudio({
      name: 'server-audit-route',
      kind: 'v2',
    });
    const issuedRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ label: 'audit-ro', scope: 'read-only' }),
    });
    const issuedJson = (await issuedRes.json()) as { value: { plaintextToken: string } };
    const roToken = issuedJson.value.plaintextToken;

    // Bearer-only 必须被 401 拒绝
    const bearerRes = await fetch(`${server.url}/api/mcp/audit`, {
      headers: { authorization: `Bearer ${roToken}` },
    });
    expect(bearerRes.status).toBe(401);

    // 产生一条正常调用与一条权限拒绝记录
    await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${roToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'psb_site_overview', arguments: {} },
      }),
    });
    await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${roToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'psb_update_site_theme', arguments: { palette: 'paper' } },
      }),
    });

    const allRes = await fetch(`${server.url}/api/mcp/audit?limit=10`, {
      headers: { cookie },
    });
    expect(allRes.status).toBe(200);
    const allJson = (await allRes.json()) as {
      ok: boolean;
      value: { events: Array<{ outcome: string; tool?: string }>; total: number };
    };
    expect(allJson.ok).toBe(true);
    expect(allJson.value.total).toBe(2);
    expect(allJson.value.events[0]?.outcome).toBe('scope-denied');
    expect(allJson.value.events[1]?.outcome).toBe('ok');

    const blockedRes = await fetch(`${server.url}/api/mcp/audit?filter=blocked`, {
      headers: { cookie },
    });
    expect(blockedRes.status).toBe(200);
    const blockedJson = (await blockedRes.json()) as {
      ok: boolean;
      value: { events: Array<{ outcome: string }>; total: number };
    };
    expect(blockedJson.ok).toBe(true);
    expect(blockedJson.value.total).toBe(1);
    expect(blockedJson.value.events[0]?.outcome).toBe('scope-denied');

    const badLimit = await fetch(`${server.url}/api/mcp/audit?limit=999`, {
      headers: { cookie },
    });
    expect(await badLimit.json()).toMatchObject({ ok: false, errorKind: 'usage' });

    const badFilter = await fetch(`${server.url}/api/mcp/audit?filter=weird`, {
      headers: { cookie },
    });
    expect(await badFilter.json()).toMatchObject({ ok: false, errorKind: 'usage' });

    const postAudit = await fetch(`${server.url}/api/mcp/audit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({}),
    });
    expect(postAudit.status).toBe(404);
  });

  it('R4: 支持携带 Mcp-Session-Id 的 DELETE 优雅注销（不删 .lock）、MCP-Protocol-Version 校验回显与拒收批量数组', async () => {
    const { server, root, cookie } = await setupServerModeStudio({
      name: 'server-r4-http',
      kind: 'v2',
    });

    const rwRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ label: 'r4-rw', scope: 'read-write' }),
    });
    const rwToken = ((await rwRes.json()) as { value: { plaintextToken: string } }).value
      .plaintextToken;

    const roRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ label: 'r4-ro', scope: 'read-only' }),
    });
    const roToken = ((await roRes.json()) as { value: { plaintextToken: string } }).value
      .plaintextToken;

    // 1. initialize 并校验响应头回显 MCP-Protocol-Version
    const initRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${rwToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', clientInfo: { name: 'r4-cli', version: '1' } },
      }),
    });
    expect(initRes.status).toBe(200);
    const rwSessionId = initRes.headers.get('mcp-session-id') ?? '';
    expect(rwSessionId.length).toBeGreaterThan(0);
    expect(initRes.headers.get('mcp-protocol-version')).toBe('2025-03-26');

    const notifyRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${rwToken}`,
        'mcp-session-id': rwSessionId,
      },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(notifyRes.status).toBe(202);
    expect(notifyRes.headers.get('mcp-protocol-version')).toBe('2025-03-26');

    // 2. 不受支持的 MCP-Protocol-Version 拒绝 400
    const badProtoRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${rwToken}`,
        'mcp-protocol-version': '1999-01-01',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    expect(badProtoRes.status).toBe(400);

    // 3. 无预先 initialize 但携带 MCP-Protocol-Version: 2025-03-26 的请求应剔除 structuredContent 与 resource_link
    const roInitQuery = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${roToken}`,
        'mcp-protocol-version': '2025-03-26',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'psb_discover_blocks', arguments: { pageKind: 'home', query: 'hero' } },
      }),
    });
    expect(roInitQuery.status).toBe(200);
    expect(roInitQuery.headers.get('mcp-protocol-version')).toBe('2025-03-26');
    const roSessionId = roInitQuery.headers.get('mcp-session-id') ?? '';
    const roQueryJson = (await roInitQuery.json()) as {
      result: { structuredContent?: unknown; content: Array<{ type: string }> };
    };
    expect(roQueryJson.result.structuredContent).toBeUndefined();
    expect(roQueryJson.result.content.some((item) => item.type === 'resource_link')).toBe(false);

    // 4. JSON-RPC 批量数组返回清晰 400 错误
    const batchRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${rwToken}` },
      body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }]),
    });
    expect(batchRes.status).toBe(400);
    const batchJson = (await batchRes.json()) as { error: { message: string } };
    expect(batchJson.error.message).toContain('batch');

    // 5. 上锁后测试 DELETE：匿名/仅 Cookie 带会话头 -> 401；跨令牌 DELETE -> 404；本人 DELETE -> 204 且不删 .lock
    const beginRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${rwToken}`,
        'mcp-session-id': rwSessionId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'psb_session_control', arguments: { action: 'begin' } },
      }),
    });
    expect(beginRes.status).toBe(200);
    expect(existsSync(lockFilePath(root))).toBe(true);

    const anonDelete = await fetch(`${server.url}/api/mcp`, {
      method: 'DELETE',
      headers: { 'mcp-session-id': rwSessionId },
    });
    expect(anonDelete.status).toBe(401);
    expect(anonDelete.headers.get('www-authenticate')).toBe('Bearer');

    const cookieDelete = await fetch(`${server.url}/api/mcp`, {
      method: 'DELETE',
      headers: { cookie, 'mcp-session-id': rwSessionId },
    });
    expect(cookieDelete.status).toBe(401);
    expect(cookieDelete.headers.get('www-authenticate')).toBe('Bearer');

    const crossTokenDelete = await fetch(`${server.url}/api/mcp`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${roToken}`, 'mcp-session-id': rwSessionId },
    });
    expect(crossTokenDelete.status).toBe(404);

    // read-only 令牌可优雅注销自己的会话
    const roDelete = await fetch(`${server.url}/api/mcp`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${roToken}`, 'mcp-session-id': roSessionId },
    });
    expect(roDelete.status).toBe(204);

    const rwDelete = await fetch(`${server.url}/api/mcp`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${rwToken}`, 'mcp-session-id': rwSessionId },
    });
    expect(rwDelete.status).toBe(204);
    expect(existsSync(lockFilePath(root))).toBe(true);

    // 注销后再使用旧会话编号返回 404
    const afterDeleteRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${rwToken}`,
        'mcp-session-id': rwSessionId,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'ping' }),
    });
    expect(afterDeleteRes.status).toBe(404);

    // 核查审计日志记录了 session/delete 与 unsupported-protocol-version
    const auditRes = await fetch(`${server.url}/api/mcp/audit?limit=20`, { headers: { cookie } });
    const auditJson = (await auditRes.json()) as {
      ok: boolean;
      value: { events: Array<{ method: string; outcome: string }> };
    };
    expect(auditJson.ok).toBe(true);
    expect(
      auditJson.value.events.some((e) => e.method === 'session/delete' && e.outcome === 'ok'),
    ).toBe(true);
    expect(auditJson.value.events.some((e) => e.outcome === 'unsupported-protocol-version')).toBe(
      true,
    );
  });

  it('S-01: RemoteMcpSessionStore.acquireWriteSlot 按 FIFO 严格串行化并发写入', async () => {
    const store = new RemoteMcpSessionStore();
    const order: string[] = [];

    const release1 = await store.acquireWriteSlot();
    order.push('enter-1');
    expect(store.hasInFlightWrites()).toBe(true);

    let entered2 = false;
    const p2 = store.acquireWriteSlot().then((rel) => {
      entered2 = true;
      order.push('enter-2');
      return rel;
    });
    let entered3 = false;
    const p3 = store.acquireWriteSlot().then((rel) => {
      entered3 = true;
      order.push('enter-3');
      return rel;
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(entered2).toBe(false);
    expect(entered3).toBe(false);
    expect(store.tryBeginUnlock()).toBeNull();

    release1();
    const release2 = await p2;
    expect(entered2).toBe(true);
    expect(entered3).toBe(false);
    expect(store.hasInFlightWrites()).toBe(true);
    expect(store.tryBeginUnlock()).toBeNull();

    release2();
    const release3 = await p3;
    expect(entered3).toBe(true);
    expect(store.hasInFlightWrites()).toBe(true);

    release3();
    expect(store.hasInFlightWrites()).toBe(false);
    expect(order).toEqual(['enter-1', 'enter-2', 'enter-3']);
  });

  it('S-01: 双远程 AI 令牌并发调用 psb_session_control(begin) 时仅一方成功且 .lock 与获胜方一致', async () => {
    const { server, root, cookie } = await setupServerModeStudio({
      name: 'server-s01-dual-race',
      kind: 'v2',
    });

    const createRwToken = async (label: string): Promise<string> => {
      const res = await fetch(`${server.url}/api/mcp/tokens`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ label, scope: 'read-write' }),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { value: { plaintextToken: string } }).value.plaintextToken;
    };

    const initSession = async (token: string, clientName: string): Promise<string> => {
      const res = await fetch(`${server.url}/api/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18', clientInfo: { name: clientName, version: '1' } },
        }),
      });
      expect(res.status).toBe(200);
      return res.headers.get('mcp-session-id') ?? '';
    };

    const callBegin = async (token: string, sessionId: string, clientName: string) => {
      const res = await fetch(`${server.url}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          'mcp-session-id': sessionId,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'psb_session_control',
            arguments: { action: 'begin', task: `race-${clientName}`, clientName },
          },
        }),
      });
      expect(res.status).toBe(200);
      const rpc = (await res.json()) as {
        result: { isError?: boolean; content?: Array<{ type: string; text?: string }> };
      };
      const text = rpc.result.content?.find((item) => item.type === 'text')?.text ?? '{}';
      return {
        clientName,
        isError: rpc.result.isError === true,
        payload: JSON.parse(text) as Record<string, unknown>,
      };
    };

    const [alphaToken, betaToken] = await Promise.all([
      createRwToken('alpha-rw'),
      createRwToken('beta-rw'),
    ]);
    const [alphaSid, betaSid] = await Promise.all([
      initSession(alphaToken, 'AlphaClient'),
      initSession(betaToken, 'BetaClient'),
    ]);

    const [alphaRes, betaRes] = await Promise.all([
      callBegin(alphaToken, alphaSid, 'AlphaClient'),
      callBegin(betaToken, betaSid, 'BetaClient'),
    ]);

    const outcomes = [alphaRes, betaRes];
    const winners = outcomes.filter((item) => !item.isError);
    const losers = outcomes.filter((item) => item.isError);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);

    const winner = winners[0]!;
    const loser = losers[0]!;
    const winnerSessionId =
      typeof winner.payload['sessionId'] === 'string' ? winner.payload['sessionId'] : '';
    expect(winnerSessionId.length).toBeGreaterThan(0);

    const diskLock = await readLockInfo(root);
    expect(diskLock.ok).toBe(true);
    if (diskLock.ok) {
      expect(diskLock.value?.sessionId).toBe(winnerSessionId);
      expect(diskLock.value?.clientName).toBe(winner.clientName);
    }

    const loserDetails = loser.payload['details'] as
      { errorKind?: string; lock?: { sessionId?: string } } | undefined;
    expect(loserDetails?.errorKind).toBe('locked');
    expect(loserDetails?.lock?.sessionId).toBe(winnerSessionId);
  });
});
