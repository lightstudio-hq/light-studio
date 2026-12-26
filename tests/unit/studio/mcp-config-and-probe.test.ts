/**
 * Track 1B Studio MCP 配置矩阵（11 端 / --follow-active）、.mcpb 扩展包、
 * 真实 stdio 连通探测、HTTP 路由与 #/ai / 设置页文案规范测试（ADR-0108）。
 *
 * 全程使用临时隔离目录与 `PSB_USER_POINTER_DIR`，绝不触碰宿主机真实用户目录。
 */

import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import { PSB_VERSION } from '../../../packages/skill-cli/src/index.js';

import { setUiLanguage } from '../../../apps/studio/src/ui/app/messages.js';
import {
  RuntimeProvider,
  type RuntimeContextValue,
} from '../../../apps/studio/src/ui/data/runtime-context.js';
import { AiHubPage } from '../../../apps/studio/src/ui/features/ai-hub/AiHubPage.js';
import {
  AI_HUB_CLIENT_IDS,
  getAiHubCopy,
  type AiHubSiteContext,
} from '../../../apps/studio/src/ui/features/ai-hub/ai-hub-copy.js';
import { SettingsPage } from '../../../apps/studio/src/ui/routes/SettingsPage.js';
import { createElement, renderToStaticMarkup } from '../../../apps/studio/src/ui/testing.js';
import { createStudioServer, type StudioServer } from '../../../apps/studio/src/server/index.js';
import {
  MCP_CLIENT_IDS,
  applyMcpClientConfig,
  buildMcpBundleArchive,
  buildMcpPresets,
  canClientAutoApply,
  probeMcpConnection,
  resolveClientConfigPath,
  type McpConfigEnv,
} from '../../../apps/studio/src/server/mcp-config.js';
import { FIXED_NOW, TYPICAL_FIXTURE, freshDir } from './server/helpers.js';
import { createClientFixture } from './ui/client-fixture.js';

const servers: StudioServer[] = [];
const dirs: string[] = [];
const savedPointerDir = process.env['PSB_USER_POINTER_DIR'];

afterEach(async () => {
  setUiLanguage('zh-CN');
  if (savedPointerDir === undefined) {
    delete process.env['PSB_USER_POINTER_DIR'];
  } else {
    process.env['PSB_USER_POINTER_DIR'] = savedPointerDir;
  }
  for (const s of servers.splice(0)) {
    await s.close();
  }
  for (const d of dirs.splice(0)) {
    await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
});

function extractZipTextEntries(zipBytes: Buffer): Record<string, string> {
  const entries: Record<string, string> = {};
  let offset = 0;
  while (offset + 30 <= zipBytes.length) {
    const sig = zipBytes.readUInt32LE(offset);
    if (sig !== 0x04034b50) {
      break;
    }
    const compression = zipBytes.readUInt16LE(offset + 8);
    const compressedSize = zipBytes.readUInt32LE(offset + 18);
    const nameLen = zipBytes.readUInt16LE(offset + 26);
    const extraLen = zipBytes.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = zipBytes.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const raw = zipBytes.subarray(dataStart, dataStart + compressedSize);
    const body = compression === 0 ? raw : compression === 8 ? inflateRawSync(raw) : raw;
    entries[name] = body.toString('utf8');
    offset = dataStart + compressedSize;
  }
  return entries;
}

async function setupStudio(
  name: string,
  options: { readonly runtimeMode?: 'desktop' | 'server' } = {},
): Promise<{
  readonly server: StudioServer;
  readonly projectRoot: string;
  readonly fakeHome: string;
  readonly fakeAppData: string;
  readonly pointerDir: string;
}> {
  const base = await freshDir(name);
  dirs.push(base);
  const projectRoot = join(base, 'site');
  const fakeHome = join(base, 'home');
  const fakeAppData = join(base, 'appdata');
  const fakeCodexHome = join(base, 'codex-home');
  const pointerDir = join(base, 'user-pointer');
  await mkdir(projectRoot, { recursive: true });
  await mkdir(fakeHome, { recursive: true });
  await mkdir(fakeAppData, { recursive: true });
  await mkdir(fakeCodexHome, { recursive: true });
  await mkdir(pointerDir, { recursive: true });

  process.env['PSB_USER_POINTER_DIR'] = pointerDir;

  const { cp } = await import('node:fs/promises');
  for (const entry of await readdir(TYPICAL_FIXTURE)) {
    await cp(join(TYPICAL_FIXTURE, entry), join(projectRoot, entry), { recursive: true });
  }

  const mcpConfigEnv: McpConfigEnv = {
    platform: 'win32',
    homeDir: fakeHome,
    appDataDir: fakeAppData,
    codexHome: fakeCodexHome,
    now: () => FIXED_NOW,
  };

  const server = await createStudioServer({
    root: projectRoot,
    appVersion: '0.0.0-test',
    now: () => FIXED_NOW,
    mcpConfigEnv,
    ...(options.runtimeMode === 'server'
      ? {
          runtimeMode: 'server',
          authMode: 'server-session',
          setupCode: 'test-code',
          adminOrigin: 'https://photos.example.com',
        }
      : {}),
  });
  servers.push(server);

  if (options.runtimeMode !== 'server') {
    await fetch(`${server.url}/api/open`, {
      method: 'POST',
      headers: { 'x-psb-token': server.token, 'content-type': 'application/json' },
      body: JSON.stringify({ root: projectRoot }),
    });
  }

  return { server, projectRoot, fakeHome, fakeAppData, pointerDir };
}

describe('11 客户端 MCP 配置矩阵、--follow-active 与 .mcpb 扩展包', () => {
  it('覆盖 11 个客户端：8 个可自动写入、3 个仅片段（canAutoApply=false）且全局配置使用 --follow-active 不写死站点路径', async () => {
    expect(MCP_CLIENT_IDS).toEqual([
      'claude-desktop',
      'cursor',
      'windsurf',
      'codex',
      'claude-code',
      'antigravity',
      'vscode',
      'trae',
      'cherry-studio',
      'chatbox',
      'jan',
    ]);

    const autoClients = [
      'claude-desktop',
      'cursor',
      'windsurf',
      'codex',
      'claude-code',
      'antigravity',
      'vscode',
      'trae',
    ] as const;
    const snippetOnlyClients = ['cherry-studio', 'chatbox', 'jan'] as const;

    for (const id of autoClients) {
      expect(canClientAutoApply(id)).toBe(true);
    }
    for (const id of snippetOnlyClients) {
      expect(canClientAutoApply(id)).toBe(false);
    }

    const base = await freshDir('presets-11');
    dirs.push(base);
    const projectRoot = join(base, 'my-unique-photo-site');
    const fakeHome = join(base, 'home');
    const fakeAppData = join(base, 'appdata');
    await mkdir(projectRoot, { recursive: true });
    await mkdir(fakeHome, { recursive: true });
    await mkdir(fakeAppData, { recursive: true });
    const { cp } = await import('node:fs/promises');
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(projectRoot, entry), { recursive: true });
    }

    const env: McpConfigEnv = {
      platform: 'win32',
      homeDir: fakeHome,
      appDataDir: fakeAppData,
      codexHome: join(base, 'codex'),
      now: () => FIXED_NOW,
    };

    const presets = await buildMcpPresets({
      runtimeMode: 'desktop',
      projectRoot,
      env,
    });

    expect(presets.cliCommand).toBe('psb mcp --root .');
    expect(presets.args).toContain('--follow-active');
    expect(presets.args).not.toContain(projectRoot);
    expect(presets.genericJson).toContain('--follow-active');
    expect(presets.genericJson).not.toContain('my-unique-photo-site');
    expect(presets.clients).toHaveLength(11);

    for (const id of autoClients) {
      const item = presets.clients.find((c) => c.id === id)!;
      expect(item.canAutoApply).toBe(true);
      expect(item.configPath).toBe(resolveClientConfigPath(id, env));
      expect(item.snippet).toContain('--follow-active');
      expect(item.snippet).not.toContain('my-unique-photo-site');
    }
    for (const id of snippetOnlyClients) {
      const item = presets.clients.find((c) => c.id === id)!;
      expect(item.canAutoApply).toBe(false);
      expect(item.configPath).toBeNull();
      expect(item.exists).toBeNull();
      expect(item.snippet).toContain('--follow-active');
      expect(item.snippet).not.toContain('my-unique-photo-site');
    }

    const vscodeItem = presets.clients.find((c) => c.id === 'vscode')!;
    const parsedVscode = JSON.parse(vscodeItem.snippet) as {
      servers: Record<string, { type: string; args: string[] }>;
    };
    expect(parsedVscode.servers['light-studio']?.type).toBe('stdio');
    expect(parsedVscode.servers['light-studio']?.args).toContain('--follow-active');
  });

  it('仅片段型客户端调用 applyMcpClientConfig 返回 manual-config-only 且不写盘；VS Code / Antigravity 可自动写入', async () => {
    const base = await freshDir('apply-11');
    dirs.push(base);
    const fakeHome = join(base, 'home');
    const fakeAppData = join(base, 'appdata');
    const env: McpConfigEnv = {
      platform: 'win32',
      homeDir: fakeHome,
      appDataDir: fakeAppData,
      now: () => FIXED_NOW,
    };

    for (const manualId of ['cherry-studio', 'chatbox', 'jan'] as const) {
      const rejected = await applyMcpClientConfig({ clientId: manualId, env });
      expect(rejected).toEqual({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'manual-config-only' },
      });
    }

    const vsRes = await applyMcpClientConfig({ clientId: 'vscode', env });
    expect(vsRes.ok).toBe(true);
    if (vsRes.ok) {
      const written = JSON.parse(await readFile(vsRes.value.configPath, 'utf8')) as {
        servers: Record<string, { type: string; args: string[] }>;
      };
      expect(written.servers['light-studio']?.type).toBe('stdio');
      expect(written.servers['light-studio']?.args).toContain('--follow-active');
    }
  });

  it('buildMcpBundleArchive 在内存中零临时文件生成合法 .mcpb ZIP 归档', async () => {
    const base = await freshDir('mcpb-bundle');
    dirs.push(base);
    const env: McpConfigEnv = {
      platform: 'win32',
      homeDir: join(base, 'home'),
      appDataDir: join(base, 'appdata'),
      now: () => FIXED_NOW,
    };

    const archive = buildMcpBundleArchive({ env, appVersion: '1.2.3-test' });
    expect(archive.fileName).toBe('light-studio.mcpb');
    expect(archive.entries).toBe(3);
    expect(archive.bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));

    const entries = extractZipTextEntries(archive.bytes);
    expect(Object.keys(entries).sort()).toEqual(['README.md', 'manifest.json', 'mcp-config.json']);

    const manifest = JSON.parse(entries['manifest.json']!) as {
      manifest_version: string;
      name: string;
      version: string;
      server: { mcp_config: { args: string[] } };
    };
    expect(manifest.manifest_version).toBe('0.2');
    expect(manifest.name).toBe('light-studio');
    expect(manifest.version).toBe('1.2.3-test');
    expect(manifest.server.mcp_config.args).toContain('--follow-active');
    expect(entries['README.md']).toContain('psb mcp --root .');
    expect(existsSync(join(base, 'home'))).toBe(false);

    // 省略 appVersion 时回退至真实 PSB_VERSION，绝不硬编码 0.0.0
    const defaultArchive = buildMcpBundleArchive({ env });
    const defaultEntries = extractZipTextEntries(defaultArchive.bytes);
    const defaultManifest = JSON.parse(defaultEntries['manifest.json']!) as { version: string };
    expect(defaultManifest.version).toBe(PSB_VERSION);
    expect(defaultManifest.version).not.toBe('0.0.0');
  });
});

describe('probeMcpConnection 真实 stdio 连通探测', () => {
  it('成功探测受控 stdio MCP 服务的 initialize + tools/list 握手并返回工具数量与延迟', async () => {
    const fakeServerScript = [
      "const rl = require('node:readline').createInterface({ input: process.stdin });",
      "rl.on('line', (line) => {",
      '  if (!line.trim()) return;',
      '  const msg = JSON.parse(line);',
      "  if (msg.method === 'initialize') {",
      "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'probe-ok', version: '9.9.9' } } }) + '\\n');",
      "  } else if (msg.method === 'tools/list') {",
      "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 't1' }, { name: 't2' }] } }) + '\\n');",
      '  }',
      '});',
    ].join(' ');

    const okProbe = await probeMcpConnection({
      command: process.execPath,
      args: ['-e', fakeServerScript],
      timeoutMs: 5000,
    });
    expect(okProbe.ok).toBe(true);
    expect(okProbe.latencyMs).toBeGreaterThanOrEqual(0);
    expect(okProbe.serverInfo).toEqual({ name: 'probe-ok', version: '9.9.9' });
    expect(okProbe.toolCount).toBe(2);
    expect(okProbe.error).toBeUndefined();
  });

  it('子进程异常退出或超时时返回 ok=false 与错误摘要，不抛未捕获异常', async () => {
    const failProbe = await probeMcpConnection({
      command: process.execPath,
      args: ['-e', "process.stderr.write('boom'); process.exit(2);"],
      timeoutMs: 5000,
    });
    expect(failProbe.ok).toBe(false);
    expect(failProbe.toolCount).toBe(0);
    expect(failProbe.error).toContain('boom');

    const timeoutProbe = await probeMcpConnection({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 5000);'],
      timeoutMs: 120,
    });
    expect(timeoutProbe.ok).toBe(false);
    expect(timeoutProbe.error).toContain('timeout');
  });
});

describe('Studio HTTP onboarding 路由与安全档位提示词', () => {
  it('server 模式下 POST /api/mcp/test 与 GET /api/mcp/bundle 均返回 403 desktop-only', async () => {
    const { server } = await setupStudio('onboarding-server-403', { runtimeMode: 'server' });

    const setupRes = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        origin: 'https://photos.example.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ password: 'strong-password-123', setupCode: 'test-code' }),
    });
    expect(setupRes.status).toBe(200);
    const cookie = setupRes.headers.get('set-cookie')!.split(';')[0]!;

    const testRes = await fetch(`${server.url}/api/mcp/test`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://photos.example.com',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(testRes.status).toBe(403);
    expect(await testRes.json()).toEqual({
      ok: false,
      errorKind: 'precondition',
      reason: 'desktop-only',
      precondition: { reason: 'desktop-only' },
    });

    const bundleRes = await fetch(`${server.url}/api/mcp/bundle`, {
      headers: { cookie },
    });
    expect(bundleRes.status).toBe(403);
    expect(await bundleRes.json()).toEqual({
      ok: false,
      errorKind: 'precondition',
      reason: 'desktop-only',
      precondition: { reason: 'desktop-only' },
    });

    const promptRes = await fetch(`${server.url}/api/ai/prompt?safetyTier=staging`, {
      headers: { cookie },
    });
    expect(promptRes.status).toBe(200);
    const promptBody = (await promptRes.json()) as {
      ok: boolean;
      value: {
        safetyTier: string;
        prompt: string;
        cliCommand: string;
        remoteEndpointUrl?: string;
        remoteTransport?: string;
        bearerHeaderName?: string;
      };
    };
    expect(promptBody.ok).toBe(true);
    expect(promptBody.value.safetyTier).toBe('staging');
    expect(promptBody.value.cliCommand).toBe('');
    expect(promptBody.value.remoteEndpointUrl).toBe('https://photos.example.com/api/mcp');
    expect(promptBody.value.remoteTransport).toBe('http-json-rpc');
    expect(promptBody.value.bearerHeaderName).toBe('Authorization');
    expect(promptBody.value.prompt).toContain('全部暂存');
    expect(promptBody.value.prompt).toContain('https://photos.example.com/api/mcp');
    expect(promptBody.value.prompt).not.toContain('psb mcp --root .');
  });

  it('desktop 模式下 GET /api/mcp/bundle 返回 .mcpb ZIP，POST /api/mcp/test 真实探测，GET /api/ai/prompt 响应三档安全把关', async () => {
    const { server, projectRoot } = await setupStudio('onboarding-desktop');

    const bundleRes = await fetch(`${server.url}/api/mcp/bundle`, {
      headers: { 'x-psb-token': server.token },
    });
    expect(bundleRes.status).toBe(200);
    expect(bundleRes.headers.get('content-type')).toBe('application/zip');
    expect(bundleRes.headers.get('content-disposition')).toContain('light-studio.mcpb');
    const zipBuf = Buffer.from(await bundleRes.arrayBuffer());
    const entries = extractZipTextEntries(zipBuf);
    expect(entries['manifest.json']).toContain('--follow-active');
    expect(entries['manifest.json']).not.toContain(projectRoot);

    const testRes = await fetch(`${server.url}/api/mcp/test`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(testRes.status).toBe(200);
    const testBody = (await testRes.json()) as {
      ok: boolean;
      value: { ok: boolean; toolCount: number; serverInfo: { name: string } | null };
    };
    expect(testBody.ok).toBe(true);
    expect(testBody.value.ok).toBe(true);
    expect(testBody.value.toolCount).toBeGreaterThanOrEqual(10);
    expect(testBody.value.serverInfo?.name).toBe('light-studio-psb');

    // 默认读取 .studio/ai-policy.json，缺失时回落 tiered
    const defaultPromptRes = await fetch(`${server.url}/api/ai/prompt`, {
      headers: { 'x-psb-token': server.token },
    });
    const defaultPromptJson = (await defaultPromptRes.json()) as {
      ok: boolean;
      value: { safetyTier: string; prompt: string };
    };
    expect(defaultPromptJson.ok).toBe(true);
    expect(defaultPromptJson.value.safetyTier).toBe('tiered');
    expect(defaultPromptJson.value.prompt).toContain('分级把关');
    expect(defaultPromptJson.value.prompt).toContain('--follow-active');
    expect(defaultPromptJson.value.prompt).not.toContain(projectRoot);

    // 写入 .studio/ai-policy.json 后默认读取该档位
    await mkdir(join(projectRoot, '.studio'), { recursive: true });
    await writeFile(
      join(projectRoot, '.studio', 'ai-policy.json'),
      JSON.stringify({ version: 1, safetyTier: 'auto', updatedAt: FIXED_NOW.toISOString() }),
      'utf8',
    );
    const fileTierRes = await fetch(`${server.url}/api/ai/prompt`, {
      headers: { 'x-psb-token': server.token },
    });
    const fileTierJson = (await fileTierRes.json()) as {
      ok: boolean;
      value: { safetyTier: string; prompt: string };
    };
    expect(fileTierJson.ok).toBe(true);
    expect(fileTierJson.value.safetyTier).toBe('auto');
    expect(fileTierJson.value.prompt).toContain('直接生效');

    // 显式参数覆盖各档位
    for (const [tier, expectedLabel] of [
      ['auto', '直接生效'],
      ['tiered', '分级把关'],
      ['staging', '全部暂存'],
    ] as const) {
      const res = await fetch(`${server.url}/api/ai/prompt?safetyTier=${tier}`, {
        headers: { 'x-psb-token': server.token },
      });
      const json = (await res.json()) as {
        ok: boolean;
        value: { safetyTier: string; prompt: string };
      };
      expect(json.ok).toBe(true);
      expect(json.value.safetyTier).toBe(tier);
      expect(json.value.prompt).toContain(expectedLabel);
    }

    const badTierRes = await fetch(`${server.url}/api/ai/prompt?safetyTier=invalid`, {
      headers: { 'x-psb-token': server.token },
    });
    const badTierJson = (await badTierRes.json()) as { ok: boolean; errorKind: string };
    expect(badTierJson.ok).toBe(false);
    expect(badTierJson.errorKind).toBe('usage');
  }, 30_000);
});

describe('AiHubPage 与 SettingsPage 文案纪律（零括号、短按钮 <= 8 字、跳转收口）', () => {
  const SITE_CTX: AiHubSiteContext = {
    siteName: '松影集',
    projectRoot: 'C:/demo/pine-shadow',
    assetCount: 12,
    workCount: 4,
    collectionCount: 2,
    pageCount: 3,
    styleFamilyId: 'soft-minimal',
    locales: ['zh-CN', 'en'],
  };

  it('AiHub 四语词典零括号且按钮文案简洁短小，并涵盖 11 客户端与 3 安全档位', () => {
    expect(AI_HUB_CLIENT_IDS).toHaveLength(11);
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      const copy = getAiHubCopy(locale);
      const allCopyTexts: string[] = [
        copy.navLabel,
        copy.pageTitle,
        copy.goPagesBtn,
        copy.safetyTitle,
        copy.safetySavedBadge,
        copy.wizardTitle,
        copy.promptGuide,
        copy.desktopGuide,
        copy.desktopManualGuide,
        copy.cliGuide,
        copy.bundleGuide,
        copy.copyPromptBtn,
        copy.writeConfigBtn,
        copy.writingConfigBtn,
        copy.copyConfigBtn,
        copy.copiedBtn,
        copy.probeBtn,
        copy.probingBtn,
        copy.downloadBundleBtn,
        copy.downloadingBundleBtn,
        copy.retryBtn,
        copy.serverModeHint,
        ...copy.tiers.flatMap((t) => [t.title, t.sub]),
        ...Object.values(copy.tabs),
        ...Object.values(copy.clientLabels),
      ];

      for (const text of allCopyTexts) {
        expect(text, `[${locale}] 不得含括号: ${text}`).not.toMatch(/[()（）]/u);
      }

      if (locale === 'zh-CN' || locale === 'zh-TW' || locale === 'ja') {
        const buttonTexts = [
          copy.goPagesBtn,
          copy.copyPromptBtn,
          copy.writeConfigBtn,
          copy.writingConfigBtn,
          copy.copyConfigBtn,
          copy.copiedBtn,
          copy.probeBtn,
          copy.probingBtn,
          copy.downloadBundleBtn,
          copy.downloadingBundleBtn,
          copy.retryBtn,
          ...Object.values(copy.tabs),
        ];
        for (const btn of buttonTexts) {
          expect(btn.length, `[${locale}] 按钮 "${btn}" 超过 8 字`).toBeLessThanOrEqual(8);
        }
      }
    }
  });

  it('AiHubPage 渲染安全把关三档、接入向导四页签与 ai-hub-taste-slot 占位，server 模式隐藏本机检测', () => {
    setUiLanguage('zh-CN');
    const desktopHtml = renderToStaticMarkup(
      createElement(AiHubPage, {
        client: createClientFixture(),
        siteContext: SITE_CTX,
      }),
    );

    expect(desktopHtml).toContain('data-psb="ai-hub-page"');
    expect(desktopHtml).toContain('data-psb="ai-tier-auto"');
    expect(desktopHtml).toContain('data-psb="ai-tier-tiered"');
    expect(desktopHtml).toContain('data-psb="ai-tier-staging"');
    expect(desktopHtml).toContain('data-psb="ai-wizard-tab-prompt"');
    expect(desktopHtml).toContain('data-psb="ai-wizard-tab-desktop"');
    expect(desktopHtml).toContain('data-psb="ai-wizard-tab-cli"');
    expect(desktopHtml).toContain('data-psb="ai-wizard-tab-bundle"');
    expect(desktopHtml).toContain('data-psb="ai-copy-prompt-btn"');
    expect(desktopHtml).toContain('data-psb="ai-probe-btn"');
    expect(desktopHtml).toContain('data-psb="ai-hub-taste-slot"');
    expect(desktopHtml.replace(/<[^>]*>/gu, '')).not.toMatch(/[()（）]/u);

    const serverRuntime: RuntimeContextValue = {
      runtimeMode: 'server',
      authMode: 'server-session',
      authenticated: true,
      initialized: true,
      onLogout: () => Promise.resolve(),
    };
    const serverHtml = renderToStaticMarkup(
      createElement(
        RuntimeProvider,
        { value: serverRuntime },
        createElement(AiHubPage, {
          client: createClientFixture(),
          siteContext: SITE_CTX,
        }),
      ),
    );
    expect(serverHtml).not.toContain('data-psb="ai-hub-server-notice"');
    expect(serverHtml).toContain('远程 AI');
    expect(serverHtml).not.toContain('data-psb="ai-probe-btn"');
    expect(serverHtml).not.toContain('data-psb="ai-auto-apply-btn"');
  });

  it('SettingsPage 移除旧 AiInstructionsSection，改为单行跳转 #/ai 入口', () => {
    setUiLanguage('zh-CN');
    const html = renderToStaticMarkup(
      createElement(SettingsPage, {
        site: {
          name: '松影集',
          author: '林',
          sourceLocale: 'zh-CN',
          locales: ['zh-CN'],
          styleFamily: null,
          favicon: null,
          footer: {},
          basePath: '',
        },
        schemaVersion: 2,
        onSave: () => Promise.resolve({ ok: true as const, value: { savedAt: '', revision: 1 } }),
      }),
    );

    expect(html).not.toContain('data-testid="settings-ai-instructions"');
    expect(html).toContain('data-psb="settings-ai-section"');
    expect(html).toContain('data-psb="settings-ai-redirect"');
    expect(html).toContain('href="#/ai"');
    expect(html).toContain('前往 AI 助手');
  });
});
