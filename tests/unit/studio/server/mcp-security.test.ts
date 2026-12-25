/**
 * Track R1-A 远程 MCP 安全加固与令牌治理专项测试（ADR-0115 / D-316）：
 * - 令牌上限 20、过期校验、吊销/过期跳过、legacy 无 scope 默认 read-write、lastUsedAt 60s 节流落盘；
 * - 认证失败锁定（15 分钟内 5 次失败锁定 15 分钟返回 HTTP 429）；
 * - 滑动窗口 RPC 限流（60/min）与重型工具限流（10/min）；
 * - read-only 令牌严格白名单拦截所有写工具；
 * - 脱敏审计日志 `<root>/.studio/mcp-audit.jsonl`（0600 权限、零明文密钥/Cookie/参数/宿主路径、2 MiB 轮转 `.1`）；
 * - 人工 Studio UI `POST /api/proposals/:id/apply` 在 `tiered` 档位下仍正常运行。
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import {
  MCP_AUDIT_MAX_BYTES,
  McpSecurityGuard,
  appendMcpAuditEvent,
  isMcpCallAllowedForScope,
  mcpAuditFilePath,
  readMcpAuditEvents,
  scrubSourceForAudit,
} from '../../../../apps/studio/src/server/mcp-security.js';
import {
  LAST_USED_THROTTLE_MS,
  MAX_ACTIVE_MCP_TOKENS,
  McpTokenManager,
} from '../../../../apps/studio/src/server/mcp-tokens.js';
import {
  computeContentRevision,
  mcpTokensFilePath,
  writeAiPolicy,
  writeProposal,
} from '../../../../packages/project-io/src/index.js';
import { createV2Site } from '../../skill-cli/helpers.js';
import { FIXED_NOW } from './helpers.js';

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

function extractCookie(headers: Headers): string {
  const raw = headers.get('set-cookie');
  if (raw === null) {
    throw new Error('missing set-cookie header');
  }
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

async function startServerSite(options?: { readonly now?: () => Date }): Promise<{
  readonly server: StudioServer;
  readonly root: string;
  readonly cookie: string;
}> {
  const root = await createV2Site('r1a-mcp-sec');
  dirs.push(root);
  let seq = 0;
  const server = await createStudioServer({
    root,
    appVersion: '0.0.0-test',
    now: options?.now ?? (() => FIXED_NOW),
    newId: () => {
      seq += 1;
      return `01JD8Q2W3X4Y5Z6A7B8C9DR1${String(seq).padStart(2, '0')}`.slice(0, 26);
    },
    runtimeMode: 'server',
    authMode: 'server-session',
    setupCode: 'r1a-setup',
    authFailDelaysMs: [],
  });
  servers.push(server);

  const setupRes = await fetch(`${server.url}/api/auth/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'admin-password-r1a', setupCode: 'r1a-setup' }),
  });
  expect(setupRes.status).toBe(200);
  return { server, root, cookie: extractCookie(setupRes.headers) };
}

describe('McpTokenManager 治理策略与 lastUsedAt 60 秒节流落盘', () => {
  it('强制活跃令牌上限 20、吊销/过期不占名额、支持 scope 与 expiresAt 并返回 expired', async () => {
    const root = await createV2Site('r1a-token-cap');
    dirs.push(root);

    let nowMs = FIXED_NOW.getTime();
    let seq = 0;
    const mgr = new McpTokenManager({
      now: () => new Date(nowMs),
      newId: () => `tok-${String((seq += 1))}`,
    });

    const issuedTokens: Array<{ tokenId: string; plaintextToken: string }> = [];
    for (let i = 0; i < MAX_ACTIVE_MCP_TOKENS; i += 1) {
      const issued = await mgr.issueToken(root, `client-${String(i)}`, {
        scope: i === 0 ? 'read-only' : 'read-write',
      });
      expect(issued.ok).toBe(true);
      if (issued.ok) {
        issuedTokens.push({ tokenId: issued.token.tokenId, plaintextToken: issued.plaintextToken });
      }
    }

    const overflow = await mgr.issueToken(root, 'client-21');
    expect(overflow).toMatchObject({ ok: false, code: 'token-limit' });

    // 吊销 1 个后可再次签发带过期时间的令牌
    await mgr.revokeToken(root, issuedTokens[0]!.tokenId);
    const futureIso = new Date(nowMs + 10_000).toISOString();
    const reIssued = await mgr.issueToken(root, 'short-lived', {
      scope: 'read-only',
      expiresAt: futureIso,
    });
    expect(reIssued.ok).toBe(true);
    if (!reIssued.ok) return;
    expect(reIssued.token.scope).toBe('read-only');
    expect(reIssued.token.expiresAt).toBe(futureIso);

    // 过期前有效
    const beforeExpiry = await mgr.verifyBearerHeader(root, `Bearer ${reIssued.plaintextToken}`);
    expect(beforeExpiry.ok).toBe(true);

    // 推进到过期时间后必须返回 expired，且列表标为 active=false、expired=true
    nowMs += 10_000;
    const afterExpiry = await mgr.verifyBearerHeader(root, `Bearer ${reIssued.plaintextToken}`);
    expect(afterExpiry).toEqual({ ok: false, reason: 'expired' });

    const list = await mgr.listTokens(root);
    const expiredSummary = list.find((item) => item.tokenId === reIssued.token.tokenId);
    expect(expiredSummary).toMatchObject({ active: false, expired: true, scope: 'read-only' });

    // 过期令牌释放活跃名额
    const afterExpireIssue = await mgr.issueToken(root, 'replacement');
    expect(afterExpireIssue.ok).toBe(true);

    // 非法过去时间拒绝签发
    const pastIssue = await mgr.issueToken(root, 'past', {
      expiresAt: new Date(nowMs - 5000).toISOString(),
    });
    expect(pastIssue.ok).toBe(false);
  });

  it('legacy 无 scope 字段默认视为 read-write，且间隔 <60s 的重复校验不重写 mcp-tokens.json', async () => {
    const root = await createV2Site('r1a-token-throttle');
    dirs.push(root);

    let nowMs = FIXED_NOW.getTime();
    const mgr = new McpTokenManager({
      now: () => new Date(nowMs),
      newId: () => 'tok-throttle-1',
    });

    const issued = await mgr.issueToken(root, 'throttle-client');
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    // 模拟旧盘面移除 scope 字段，验证向后兼容默认 read-write
    const storePath = mcpTokensFilePath(root);
    const parsed = JSON.parse(await readFile(storePath, 'utf8')) as {
      version: 1;
      tokens: Array<Record<string, unknown>>;
    };
    delete parsed.tokens[0]!['scope'];
    await writeFile(storePath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');

    const firstVerify = await mgr.verifyBearerHeader(root, `Bearer ${issued.plaintextToken}`);
    expect(firstVerify.ok).toBe(true);
    if (!firstVerify.ok) return;
    expect(firstVerify.token.scope).toBe('read-write');
    expect(firstVerify.token.lastUsedAt).toBe(new Date(nowMs).toISOString());

    const firstContent = await readFile(storePath, 'utf8');
    const firstStat = await stat(storePath);

    // 30 秒后再次校验：不应触发重写
    nowMs += 30_000;
    const secondVerify = await mgr.verifyBearerHeader(root, `Bearer ${issued.plaintextToken}`);
    expect(secondVerify.ok).toBe(true);
    if (!secondVerify.ok) return;
    expect(secondVerify.token.lastUsedAt).toBe(firstVerify.token.lastUsedAt);
    const secondStat = await stat(storePath);
    const secondContent = await readFile(storePath, 'utf8');
    expect(secondStat.mtimeMs).toBe(firstStat.mtimeMs);
    expect(secondContent).toBe(firstContent);

    // 达到 60 秒阈值后再次校验：必须更新 lastUsedAt 并落盘
    nowMs += LAST_USED_THROTTLE_MS;
    const thirdVerify = await mgr.verifyBearerHeader(root, `Bearer ${issued.plaintextToken}`);
    expect(thirdVerify.ok).toBe(true);
    if (!thirdVerify.ok) return;
    expect(thirdVerify.token.lastUsedAt).toBe(new Date(nowMs).toISOString());
    const thirdContent = await readFile(storePath, 'utf8');
    expect(thirdContent).toContain(new Date(nowMs).toISOString());
  });
});

describe('McpSecurityGuard 认证锁定、滑动限流、只读白名单与脱敏审计轮转', () => {
  it('按 IP 5 次失败锁定 15 分钟，支持窗口期后自动恢复；支持 60/min 与重型工具 10/min 限流', () => {
    const guard = new McpSecurityGuard();
    const startMs = FIXED_NOW.getTime();
    const ip = '203.0.113.42';

    for (let i = 1; i <= 4; i += 1) {
      expect(guard.recordAuthFailure(ip, startMs + i * 1000).locked).toBe(false);
    }
    const fifth = guard.recordAuthFailure(ip, startMs + 5000);
    expect(fifth.locked).toBe(true);
    expect(fifth.retryAfterSec).toBeGreaterThan(0);
    expect(guard.checkAuthLockout(ip, startMs + 60_000).allowed).toBe(false);
    expect(guard.checkAuthLockout(ip, startMs + 5000 + 15 * 60 * 1000).allowed).toBe(true);

    // 滑动窗口 RPC 限流：60 次放行，第 61 次拒绝
    for (let i = 0; i < 60; i += 1) {
      expect(guard.consumeRpcQuota('tok-rpc', startMs + i * 100, 'psb_site_overview').allowed).toBe(
        true,
      );
    }
    const rpcBlocked = guard.consumeRpcQuota('tok-rpc', startMs + 6000, 'psb_site_overview');
    expect(rpcBlocked.allowed).toBe(false);
    expect(rpcBlocked.bucket).toBe('rpc');

    // 重型工具额外 10/min 限流
    for (let i = 0; i < 10; i += 1) {
      expect(
        guard.consumeRpcQuota('tok-heavy', startMs + i * 100, 'psb_build_or_publish').allowed,
      ).toBe(true);
    }
    const heavyBlocked = guard.consumeRpcQuota(
      'tok-heavy',
      startMs + 2000,
      'psb_publish_and_deploy',
    );
    expect(heavyBlocked.allowed).toBe(false);
    expect(heavyBlocked.bucket).toBe('heavy-tool');
  });

  it('严格执行 read-only 令牌白名单，阻断全部写工具与未知工具', () => {
    expect(isMcpCallAllowedForScope('read-only', 'tools/list', undefined).allowed).toBe(true);
    expect(
      isMcpCallAllowedForScope('read-only', 'tools/call', { name: 'psb_site_overview' }).allowed,
    ).toBe(true);
    expect(
      isMcpCallAllowedForScope('read-only', 'tools/call', {
        name: 'psb_manage_proposals',
        arguments: { action: 'list' },
      }).allowed,
    ).toBe(true);

    for (const blocked of [
      { name: 'psb_create_work', arguments: {} },
      { name: 'psb_update_site_theme', arguments: {} },
      { name: 'psb_build_or_publish', arguments: { mode: 'build' } },
      { name: 'psb_publish_and_deploy', arguments: { action: 'plan' } },
      { name: 'psb_record_deployment', arguments: {} },
      { name: 'psb_manage_proposals', arguments: { action: 'apply' } },
      { name: 'psb_manage_proposals', arguments: { action: 'discard' } },
      { name: 'psb_manage_proposals', arguments: { action: 'set_policy' } },
      { name: 'psb_unknown_future_tool', arguments: {} },
    ]) {
      expect(
        isMcpCallAllowedForScope('read-only', 'tools/call', blocked).allowed,
        JSON.stringify(blocked),
      ).toBe(false);
    }
  });

  it('审计日志严格脱敏且在达到阈值（含 2 MiB）时轮转保留 .1', async () => {
    const root = await createV2Site('r1a-audit-log');
    dirs.push(root);

    expect(scrubSourceForAudit('203.0.113.42')).toBe('203.0.113.x');
    expect(scrubSourceForAudit('::ffff:127.0.0.1')).toBe('127.0.0.1');

    const secretToken = `psb_mcp_${'a'.repeat(32)}`;
    await appendMcpAuditEvent(root, {
      ts: FIXED_NOW.toISOString(),
      tokenId: 'tok-audit',
      label: `Bearer ${secretToken} psb_session=secret123 C:\\Users\\alice\\site`,
      source: '203.0.113.42',
      method: 'tools/call',
      tool: 'psb_site_overview',
      outcome: 'ok',
      status: 200,
      durationMs: 12,
    });

    const auditPath = mcpAuditFilePath(root);
    const content = await readFile(auditPath, 'utf8');
    expect(content).not.toContain(secretToken);
    expect(content).not.toContain('secret123');
    expect(content).not.toContain('C:\\Users\\alice');
    expect(content).toContain('203.0.113.x');
    if (process.platform !== 'win32') {
      const info = await stat(auditPath);
      expect(info.mode & 0o777).toBe(0o600);
    }

    // 写入接近 2 MiB 内容验证真实 MCP_AUDIT_MAX_BYTES 轮转保留 .1
    const padding = 'x'.repeat(MCP_AUDIT_MAX_BYTES - 10);
    await writeFile(auditPath, padding, 'utf8');
    await appendMcpAuditEvent(root, {
      ts: FIXED_NOW.toISOString(),
      tokenId: 'tok-rotate',
      label: 'after-rotate',
      source: '127.0.0.1',
      method: 'tools/list',
      outcome: 'ok',
      status: 200,
      durationMs: 3,
    });
    expect(existsSync(`${auditPath}.1`)).toBe(true);
    const rotated = await readFile(auditPath, 'utf8');
    expect(rotated).toContain('after-rotate');
    expect(rotated.length).toBeLessThan(1024);
  });

  it('readMcpAuditEvents 合并 .1 轮转文件、倒序返回、支持 filter/tokenId/limit 并二次脱敏', async () => {
    const root = await createV2Site('r3-read-audit');
    dirs.push(root);

    const auditPath = mcpAuditFilePath(root);
    await mkdir(dirname(auditPath), { recursive: true });

    const rotatedLines = [
      JSON.stringify({
        ts: '2026-12-20T01:00:00.000Z',
        tokenId: 'tok-1',
        label: 'old-ok',
        source: '198.51.100.12',
        method: 'tools/list',
        outcome: 'ok',
        status: 200,
        durationMs: 4,
      }),
      '{bad-json-line',
    ].join('\n');
    const activeLines = [
      JSON.stringify({
        ts: '2026-12-20T01:01:00.000Z',
        tokenId: 'tok-1',
        label: `Bearer psb_mcp_${'f'.repeat(32)} C:\\Users\\demo\\secret`,
        source: '198.51.100.13',
        method: 'tools/call',
        tool: 'psb_update_site_theme',
        outcome: 'scope-denied',
        status: 403,
        durationMs: 7,
      }),
      JSON.stringify({
        ts: '2026-12-20T01:02:00.000Z',
        tokenId: 'tok-2',
        label: 'writer-ok',
        source: '127.0.0.1',
        method: 'tools/call',
        tool: 'psb_site_overview',
        outcome: 'ok',
        status: 200,
        durationMs: 11,
      }),
    ].join('\n');

    await writeFile(`${auditPath}.1`, `${rotatedLines}\n`, 'utf8');
    await writeFile(auditPath, `${activeLines}\n`, 'utf8');

    const all = await readMcpAuditEvents(root, { limit: 999 });
    expect(all.total).toBe(3);
    expect(all.events).toHaveLength(3);
    expect(all.events[0]?.ts).toBe('2026-12-20T01:02:00.000Z');
    expect(all.events[2]?.ts).toBe('2026-12-20T01:00:00.000Z');
    expect(all.events[1]?.label).not.toContain(`psb_mcp_${'f'.repeat(32)}`);
    expect(all.events[1]?.label).not.toContain('C:\\Users\\demo');
    expect(all.events[0]?.source).toBe('127.0.0.1');
    expect(all.events[2]?.source).toBe('198.51.100.x');

    const limited = await readMcpAuditEvents(root, { limit: 0 });
    expect(limited.events).toHaveLength(1);
    expect(limited.total).toBe(3);

    const blocked = await readMcpAuditEvents(root, { filter: 'blocked' });
    expect(blocked.total).toBe(1);
    expect(blocked.events[0]?.outcome).toBe('scope-denied');

    const byToken = await readMcpAuditEvents(root, { tokenId: 'tok-1' });
    expect(byToken.total).toBe(2);
    expect(byToken.events.every((event) => event.tokenId === 'tok-1')).toBe(true);
  });
});

describe('POST /api/mcp 与人工提案箱端到端集成守卫', () => {
  it('强制执行 read-only 令牌 403、auth 失败 429 锁定、审计落盘，且人工 Studio UI 仍可在 tiered 下采纳提案', async () => {
    const nowMs = FIXED_NOW.getTime();
    const { server, root, cookie } = await startServerSite({ now: () => new Date(nowMs) });

    // 1. 签发 read-only 令牌
    const roIssueRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        label: 'readonly-viewer',
        scope: 'read-only',
        expiresAt: new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString(),
      }),
    });
    expect(roIssueRes.status).toBe(200);
    const roJson = (await roIssueRes.json()) as {
      ok: boolean;
      value: { token: { scope: string; expiresAt: string }; plaintextToken: string };
    };
    expect(roJson.value.token.scope).toBe('read-only');
    const roToken = roJson.value.plaintextToken;

    // 2. read-only 令牌允许只读工具，拦截写工具（403）
    const allowedRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${roToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'psb_site_overview', arguments: {} },
      }),
    });
    expect(allowedRes.status).toBe(200);

    const deniedRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${roToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'psb_update_site_theme', arguments: { palette: 'paper' } },
      }),
    });
    expect(deniedRes.status).toBe(403);

    // 3. 验证人工 Studio UI 路由 POST /api/proposals/:id/apply 在 tiered 档位下依然正常生效
    await writeAiPolicy(root, 'tiered', () => new Date(nowMs));
    const rev = await computeContentRevision(root, () => new Date(nowMs));
    expect(rev.ok).toBe(true);
    if (!rev.ok) return;
    await writeProposal(root, {
      version: 1,
      id: 'prop-human-ui-1',
      title: '切换纸白主题',
      status: 'pending',
      safetyTier: 'tiered',
      baseRevision: rev.value.revision,
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
      items: [
        {
          id: 'item-theme',
          title: '纸白配色',
          operation: 'update-site-theme',
          targetKind: 'project',
          targetId: 'project.json',
          risk: 'low',
          patch: { palette: 'paper' },
        },
      ],
    });
    const humanApplyRes = await fetch(`${server.url}/api/proposals/prop-human-ui-1/apply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ itemIds: ['item-theme'], noCommit: true }),
    });
    expect(humanApplyRes.status).toBe(200);
    const humanApplyJson = (await humanApplyRes.json()) as {
      ok: boolean;
      value?: { proposal: { status: string } };
    };
    expect(humanApplyJson.ok).toBe(true);
    expect(humanApplyJson.value?.proposal.status).toBe('applied');

    // 4. 连续 5 次认证失败触发 HTTP 429 锁定
    for (let i = 1; i <= 4; i += 1) {
      const failRes = await fetch(`${server.url}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '198.51.100.7',
          authorization: `Bearer psb_mcp_${String(i).repeat(32)}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 10 + i, method: 'ping' }),
      });
      expect(failRes.status).toBe(401);
    }
    const lockoutRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-real-ip': '198.51.100.7',
        authorization: `Bearer psb_mcp_${'5'.repeat(32)}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 15, method: 'ping' }),
    });
    expect(lockoutRes.status).toBe(429);
    expect(Number(lockoutRes.headers.get('retry-after'))).toBeGreaterThan(0);

    // 锁定期间即使持有效令牌也必须被 429 拦截
    const blockedValidRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-real-ip': '198.51.100.7',
        authorization: `Bearer ${roToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 16, method: 'ping' }),
    });
    expect(blockedValidRes.status).toBe(429);

    // 5. 验证审计日志已生成且不含明文令牌与宿主绝对路径
    const auditText = await readFile(mcpAuditFilePath(root), 'utf8');
    expect(auditText).not.toContain(roToken);
    expect(auditText).not.toContain(root);
    expect(auditText).toContain('scope-denied');
    expect(auditText).toContain('auth-locked');
  });

  it('extractTrustedClientIp 仅在环回代理来源时采信 x-real-ip，并正确归因 scope 校验错误字段', async () => {
    const { extractTrustedClientIp } =
      await import('../../../../apps/studio/src/server/server-auth.js');
    expect(
      extractTrustedClientIp({
        headers: { 'x-real-ip': '203.0.113.9' },
        socket: { remoteAddress: '127.0.0.1' },
      } as never),
    ).toBe('203.0.113.9');
    expect(
      extractTrustedClientIp({
        headers: { 'x-real-ip': '203.0.113.9' },
        socket: { remoteAddress: '198.51.100.42' },
      } as never),
    ).toBe('198.51.100.42');
    expect(
      extractTrustedClientIp(
        {
          headers: { 'x-real-ip': '203.0.113.9' },
          socket: { remoteAddress: '172.18.0.5' },
        } as never,
        'loopback,private',
      ),
    ).toBe('203.0.113.9');
    expect(
      extractTrustedClientIp(
        {
          headers: { 'x-real-ip': '203.0.113.9' },
          socket: { remoteAddress: '198.51.100.42' },
        } as never,
        'loopback,private',
      ),
    ).toBe('198.51.100.42');

    const { server, root, cookie } = await startServerSite();
    const tokenRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ label: 'oversize-test', scope: 'read-only' }),
    });
    const tokenJson = (await tokenRes.json()) as { value: { plaintextToken: string } };
    const oversizedBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 99,
      method: 'ping',
      pad: 'x'.repeat(1024 * 1024 + 64),
    });
    const oversizeRes = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokenJson.value.plaintextToken}`,
      },
      body: oversizedBody,
    });
    expect(oversizeRes.status).toBe(413);
    const auditText = await readFile(mcpAuditFilePath(root), 'utf8');
    expect(auditText).toContain('payload-too-large');

    const badScopeRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ label: 'test-token', scope: 'admin-all' }),
    });
    const badScope = (await badScopeRes.json()) as {
      ok: boolean;
      errorKind?: string;
      usage?: { arg: string };
    };
    expect(badScope.ok).toBe(false);
    expect(badScope.errorKind).toBe('usage');
    expect(badScope.usage?.arg).toBe('scope');
  });

  it('损坏的 mcp-tokens.json 返回 503 fail-closed 且不触发 429 锁定、不覆写原文件', async () => {
    const { server, root, cookie } = await startServerSite();
    const tokensPath = join(root, '.studio', 'mcp-tokens.json');
    await mkdir(join(root, '.studio'), { recursive: true });
    await writeFile(tokensPath, '{broken json', 'utf8');

    for (let i = 0; i < 6; i += 1) {
      const res = await fetch(`${server.url}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '198.51.100.88',
          authorization: `Bearer psb_mcp_${'a'.repeat(32)}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: i + 1, method: 'ping' }),
      });
      expect(res.status).toBe(503);
    }

    const issueRes = await fetch(`${server.url}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ label: 'should-fail' }),
    });
    expect(issueRes.status).toBe(503);
    expect(await readFile(tokensPath, 'utf8')).toBe('{broken json');
  });

  it('规范化 IPv6 与 IPv4 映射地址，避免通过格式变形绕过锁定或泄露审计位', async () => {
    const { normalizeClientIp } = await import('../../../../apps/studio/src/server/server-auth.js');
    const { McpSecurityGuard, scrubSourceForAudit } =
      await import('../../../../apps/studio/src/server/mcp-security.js');

    expect(normalizeClientIp('::ffff:203.0.113.42')).toBe('203.0.113.42');
    expect(normalizeClientIp('::ffff:cb00:712a')).toBe('203.0.113.42');
    expect(normalizeClientIp('[2001:0DB8:0000:0000:0000:0000:0000:0001]')).toBe('2001:db8::1');
    expect(normalizeClientIp('fe80::42%eth0')).toBe('fe80::42');

    expect(scrubSourceForAudit('2001:db8::1')).toBe('2001:db8:0::x');
    expect(scrubSourceForAudit('fe80::42')).toBe('fe80:0:0::x');
    expect(scrubSourceForAudit('::2')).toBe('0:0:0::x');
    expect(scrubSourceForAudit('::ffff:cb00:712a')).toBe('203.0.113.x');
    expect(scrubSourceForAudit('::1')).toBe('::1');

    const guard = new McpSecurityGuard({ authFailMax: 2 });
    const now = 1_000_000;
    expect(guard.recordAuthFailure('2001:0DB8::1', now).locked).toBe(false);
    expect(guard.recordAuthFailure('2001:db8:0:0:0:0:0:1', now + 100).locked).toBe(true);
    expect(guard.checkAuthLockout('[2001:db8::1]', now + 200).allowed).toBe(false);
  });
});
