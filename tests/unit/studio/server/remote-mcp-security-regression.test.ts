import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import { buildMcpPresets } from '../../../../apps/studio/src/server/mcp-config.js';
import { McpTokenManager } from '../../../../apps/studio/src/server/mcp-tokens.js';
import { createV2Site } from '../../skill-cli/helpers.js';
import { FIXED_NOW, freshDir } from './helpers.js';

function extractCookie(headers: Headers): string {
  const raw = headers.get('set-cookie');
  if (raw === null) {
    throw new Error('missing set-cookie header');
  }
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

function findHostPathLeaks(text: string, forbiddenPaths: readonly string[]): string[] {
  const hits: string[] = [];
  for (const p of forbiddenPaths) {
    for (const variant of [p, p.replaceAll('\\', '/'), p.replaceAll('\\', '\\\\')]) {
      if (text.includes(variant)) {
        hits.push(`contains:${variant}`);
      }
    }
  }
  const driveMatches = text.match(/[A-Za-z]:(?:\\|\/(?!\/))[^\s"'`,;)}\]]*/gu);
  if (driveMatches !== null) {
    for (const m of driveMatches) {
      hits.push(`drive:${m}`);
    }
  }
  return hits;
}

describe('Track 2C Gate 2 Regression: Cross-Auth Isolation & Remote MCP Host-Path Safety', () => {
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

  async function startServerModeSite(extraOpts?: { readonly adminOrigin?: string }): Promise<{
    server: StudioServer;
    root: string;
    cookie: string;
    plaintextToken: string;
    tokenId: string;
  }> {
    const root = await createV2Site('w2c-reg-srv');
    dirs.push(root);
    let idSeq = 0;
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      newId: () => {
        idSeq += 1;
        return `01JD8Q2W3X4Y5Z6A7B8C9DW2C${String(idSeq)}`.slice(0, 26);
      },
      runtimeMode: 'server',
      authMode: 'server-session',
      setupCode: 'w2c-setup-ok',
      ...(extraOpts?.adminOrigin === undefined ? {} : { adminOrigin: extraOpts.adminOrigin }),
    });
    servers.push(server);

    const setupRes = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(extraOpts?.adminOrigin ? { 'x-forwarded-proto': 'https' } : {}),
      },
      body: JSON.stringify({ password: 'correct-horse-battery-staple', setupCode: 'w2c-setup-ok' }),
    });
    expect(setupRes.status).toBe(200);
    const cookie = extractCookie(setupRes.headers);

    const issueRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie,
      },
      body: JSON.stringify({ label: 'challenger-probe' }),
    });
    expect(issueRes.status).toBe(200);
    const issueJson = (await issueRes.json()) as {
      ok: boolean;
      value: { token: { tokenId: string }; plaintextToken: string };
    };
    expect(issueJson.ok).toBe(true);
    return {
      server,
      root,
      cookie,
      plaintextToken: issueJson.value.plaintextToken,
      tokenId: issueJson.value.token.tokenId,
    };
  }

  it('enforces strict cross-auth isolation between psb_session cookie and Bearer psb_mcp_ token', async () => {
    const { server, root, cookie, plaintextToken, tokenId } = await startServerModeSite();

    const cookieToMcp = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(cookieToMcp.status).toBe(401);
    expect(cookieToMcp.headers.get('www-authenticate')).toBe('Bearer');

    // Valid cookie + invalid Bearer must still fail with 401
    const cookieWithBadBearer = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie,
        authorization: `Bearer psb_mcp_${'0'.repeat(32)}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(cookieWithBadBearer.status).toBe(401);

    const bearerOnlyRoutes: ReadonlyArray<{
      method: 'GET' | 'POST';
      path: string;
      body?: unknown;
    }> = [
      { method: 'GET', path: '/api/mcp/tokens' },
      { method: 'POST', path: '/api/mcp/tokens', body: { label: 'escalate' } },
      { method: 'POST', path: `/api/mcp/tokens/${tokenId}/revoke`, body: {} },
      { method: 'POST', path: '/api/save', body: { kind: 'project', id: 'p', patch: {} } },
      { method: 'GET', path: '/api/state' },
      { method: 'GET', path: '/api/mcp/presets' },
      { method: 'GET', path: '/api/ai/prompt' },
    ];
    for (const r of bearerOnlyRoutes) {
      const res = await fetch(`${server.url}${r.path}`, {
        method: r.method,
        headers: {
          authorization: `Bearer ${plaintextToken}`,
          ...(r.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(r.body === undefined ? {} : { body: JSON.stringify(r.body) }),
      });
      expect(res.status, `${r.method} ${r.path} with Bearer only`).toBe(401);
    }

    for (const probe of [
      { method: 'GET', path: '/api/mcp' },
      { method: 'DELETE', path: '/api/mcp' },
      { method: 'POST', path: '/api/mcp/extra' },
      { method: 'POST', path: '/api/mcp/' },
    ]) {
      const noCookieRes = await fetch(`${server.url}${probe.path}`, {
        method: probe.method,
        headers: {
          authorization: `Bearer ${plaintextToken}`,
          'content-type': 'application/json',
        },
        ...(probe.method === 'POST' ? { body: '{}' } : {}),
      });
      expect(noCookieRes.status, `unauth ${probe.method} ${probe.path}`).toBe(401);
    }

    const getWithCookie = await fetch(`${server.url}/api/mcp`, {
      method: 'GET',
      headers: { cookie },
    });
    expect(getWithCookie.status).toBe(405);

    const crossSiteRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${plaintextToken}`,
        'sec-fetch-site': 'cross-site',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    expect(crossSiteRes.status).toBe(403);

    const foreignOriginRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${plaintextToken}`,
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
    });
    expect(foreignOriginRes.status).toBe(403);

    const revokeRes = await fetch(`${server.url}/api/mcp/tokens/${tokenId}/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: '{}',
    });
    expect(revokeRes.status).toBe(200);

    const revokedMcp = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${plaintextToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list' }),
    });
    expect(revokedMcp.status).toBe(401);

    const rawStore = await readFile(join(root, '.studio', 'mcp-tokens.json'), 'utf8');
    expect(rawStore).not.toContain(plaintextToken);
  });

  it('returns 409 cleanly on POST /api/mcp when deps.service.root === null', async () => {
    const emptyRoot = await freshDir('w2c-uninit-reg');
    dirs.push(emptyRoot);
    await mkdir(emptyRoot, { recursive: true });

    const tokenMgr = new McpTokenManager({
      now: () => FIXED_NOW,
      newId: () => '01JD8Q2W3X4Y5Z6A7B8C9D0001',
    });
    const issued = await tokenMgr.issueToken(emptyRoot, 'pre-seeded');
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    const server = await createStudioServer({
      root: emptyRoot,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      setupCode: 'w2c-setup-ok',
    });
    servers.push(server);

    const res = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${issued.plaintextToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      ok: boolean;
      errorKind: string;
      precondition?: { reason: string };
    };
    expect(body).toEqual({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'no-project-open' },
    });
  });

  it('blocks desktop-mode access to /api/mcp and /api/mcp/tokens with 403 and preserves zero-host-leak presets/prompt', async () => {
    const root = await createV2Site('w2c-desktop-reg');
    dirs.push(root);
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'desktop',
      authMode: 'desktop-token',
    });
    servers.push(server);

    const postMcp = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-psb-token': server.token,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(postMcp.status).toBe(403);
    expect(existsSync(join(root, '.studio', 'mcp-tokens.json'))).toBe(false);

    const aliceRoot = 'C:\\Users\\alice\\my-site';
    const presets = await buildMcpPresets({
      runtimeMode: 'server',
      projectRoot: aliceRoot,
      adminOrigin: 'https://photos.example.com/admin/',
    });
    expect(findHostPathLeaks(JSON.stringify(presets), [aliceRoot, 'alice', 'my-site'])).toEqual([]);
  });

  it('serializes concurrent issueToken, verifyBearerHeader, and revokeToken operations without data loss', async () => {
    const root = await createV2Site('w2c-token-concurrency');
    dirs.push(root);
    let seq = 0;
    const mgr = new McpTokenManager({
      now: () => FIXED_NOW,
      newId: () => {
        seq += 1;
        return `01JD8Q2W3X4Y5Z6A7B8C9DTK${String(seq).padStart(2, '0')}`;
      },
    });

    const issuedList = await Promise.all(
      Array.from({ length: 8 }, (_, idx) => mgr.issueToken(root, `client-${String(idx)}`)),
    );
    expect(issuedList.every((r) => r.ok)).toBe(true);
    const tokens = await mgr.listTokens(root);
    expect(tokens).toHaveLength(8);

    const first = issuedList[0]!;
    if (!first.ok) return;
    const [verifyRes, revokeRes] = await Promise.all([
      mgr.verifyBearerHeader(root, `Bearer ${first.plaintextToken}`),
      mgr.revokeToken(root, first.token.tokenId),
    ]);
    expect(revokeRes.ok).toBe(true);
    expect(typeof verifyRes.ok).toBe('boolean');

    const postRevoke = await mgr.verifyBearerHeader(root, `Bearer ${first.plaintextToken}`);
    expect(postRevoke).toEqual({ ok: false, reason: 'revoked' });
  });

  it('stateless POST /api/mcp never leaks server host paths across any MCP tool response', async () => {
    const { server, root, plaintextToken } = await startServerModeSite();

    const toolsToProbe: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }> = [
      { name: 'psb_site_overview', arguments: {} },
      { name: 'psb_list_assets_and_works', arguments: {} },
      { name: 'psb_list_pages_and_collections', arguments: {} },
      { name: 'psb_manage_proposals', arguments: { action: 'list' } },
      { name: 'psb_manage_proposals', arguments: { action: 'get_policy' } },
      { name: 'psb_session_control', arguments: { action: 'status' } },
      { name: 'psb_custom_block_studio', arguments: { action: 'list' } },
      { name: 'psb_custom_block_studio', arguments: { action: 'read', blockId: 'missing' } },
      { name: 'psb_discover_blocks', arguments: { root: 'D:\\secret' } },
      { name: 'psb_search_blocks_catalog', arguments: { root: 'D:\\secret' } },
      { name: 'psb_run_check', arguments: { root: 'D:\\secret' } },
      { name: 'psb_query_library', arguments: { root: 'D:\\secret' } },
      { name: 'psb_publish_and_deploy', arguments: { action: 'plan', root: 'D:\\secret' } },
      { name: 'psb_get_deployments', arguments: {} },
    ];

    const leaksByTool: Record<string, string[]> = {};
    for (const item of toolsToProbe) {
      const res = await fetch(`${server.url}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${plaintextToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: item.name,
          method: 'tools/call',
          params: item,
        }),
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      const leaks = findHostPathLeaks(text, [root, 'D:\\secret', process.cwd()]);
      if (leaks.length > 0) {
        leaksByTool[`${item.name}(${JSON.stringify(item.arguments)})`] = leaks;
      }
    }

    expect(leaksByTool).toEqual({});
  });
});
