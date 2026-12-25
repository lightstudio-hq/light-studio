/**
 * Studio MCP 客户端配置生成与安全写入接口测试（ADR-0103 / D-304）。
 *
 * 全程通过注入隔离临时 `mcpConfigEnv` 目录运行，绝不触碰宿主机真实 AI 软件配置文件。
 */

import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import type { McpConfigEnv } from '../../../../apps/studio/src/server/mcp-config.js';
import { FIXED_NOW, freshDir, TYPICAL_FIXTURE } from './helpers.js';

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

async function setupServerWithFakeHome(
  name: string,
  options: { readonly runtimeMode?: 'desktop' | 'server' } = {},
): Promise<{
  readonly server: StudioServer;
  readonly projectRoot: string;
  readonly fakeHome: string;
  readonly fakeAppData: string;
  readonly fakeCodexHome: string;
}> {
  const base = await freshDir(name);
  dirs.push(base);
  const projectRoot = join(base, 'site');
  const fakeHome = join(base, 'home');
  const fakeAppData = join(base, 'appdata');
  const fakeCodexHome = join(base, 'codex-home');
  await mkdir(projectRoot, { recursive: true });
  await mkdir(fakeHome, { recursive: true });
  await mkdir(fakeAppData, { recursive: true });
  await mkdir(fakeCodexHome, { recursive: true });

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
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ root: projectRoot }),
    });
  }

  return { server, projectRoot, fakeHome, fakeAppData, fakeCodexHome };
}

describe('Studio /api/mcp/* 配置生成与安全写入', () => {
  it('GET /api/mcp/presets 返回 11 个客户端、--follow-active 全局配置与存在性检测', async () => {
    const { server, projectRoot, fakeHome } = await setupServerWithFakeHome('mcp-presets');
    const cursorDir = join(fakeHome, '.cursor');
    await mkdir(cursorDir, { recursive: true });
    await writeFile(join(cursorDir, 'mcp.json'), '{"mcpServers":{}}\n', 'utf8');

    const res = await fetch(`${server.url}/api/mcp/presets`, {
      headers: { 'x-psb-token': server.token },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      value: {
        runtimeMode: string;
        canAutoApply: boolean;
        projectRoot: string;
        clients: Array<{
          id: string;
          exists: boolean | null;
          configPath: string | null;
          snippet: string;
          canAutoApply: boolean;
        }>;
      };
    };
    expect(json.ok).toBe(true);
    expect(json.value.runtimeMode).toBe('desktop');
    expect(json.value.canAutoApply).toBe(true);
    expect(json.value.projectRoot).toBe(projectRoot);
    expect(json.value.clients).toHaveLength(11);
    const cursor = json.value.clients.find((c) => c.id === 'cursor')!;
    const claude = json.value.clients.find((c) => c.id === 'claude-desktop')!;
    const cherry = json.value.clients.find((c) => c.id === 'cherry-studio')!;
    expect(cursor.exists).toBe(true);
    expect(cursor.canAutoApply).toBe(true);
    expect(claude.exists).toBe(false);
    expect(claude.canAutoApply).toBe(true);
    expect(cherry.canAutoApply).toBe(false);
    expect(cherry.configPath).toBeNull();
    expect(cursor.snippet).toContain('light-studio');
    expect(cursor.snippet).toContain('--follow-active');
    expect(cursor.snippet).not.toContain(projectRoot.replaceAll('\\', '\\\\'));
  });

  it('POST /api/mcp/apply 保留既有 mcpServers 条目并生成 .bak 备份', async () => {
    const { server, fakeAppData } = await setupServerWithFakeHome('mcp-apply-merge');
    const claudeDir = join(fakeAppData, 'Claude');
    const claudeFile = join(claudeDir, 'claude_desktop_config.json');
    await mkdir(claudeDir, { recursive: true });
    const originalContent = JSON.stringify(
      {
        globalShortcut: 'Ctrl+Space',
        mcpServers: {
          'other-tool': { command: 'npx', args: ['other-mcp'] },
        },
      },
      null,
      2,
    );
    await writeFile(claudeFile, originalContent, 'utf8');

    const res = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'claude-desktop' }),
    });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      ok: boolean;
      value: { backupPath: string; createdNew: boolean; configPath: string };
    };
    expect(payload.ok).toBe(true);
    expect(payload.value.createdNew).toBe(false);
    expect(payload.value.configPath).toBe(claudeFile);
    expect(existsSync(payload.value.backupPath)).toBe(true);
    expect(await readFile(payload.value.backupPath, 'utf8')).toBe(originalContent);

    const updated = JSON.parse(await readFile(claudeFile, 'utf8')) as {
      globalShortcut: string;
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    expect(updated.globalShortcut).toBe('Ctrl+Space');
    expect(updated.mcpServers['other-tool']).toEqual({ command: 'npx', args: ['other-mcp'] });
    expect(updated.mcpServers['light-studio']).toBeDefined();
    expect(updated.mcpServers['light-studio']!.args).toContain('mcp');
  });

  it('坏 JSON 文件安全报错不覆写原文件，也不留下半截修改', async () => {
    const { server, fakeHome } = await setupServerWithFakeHome('mcp-bad-json');
    const windsurfDir = join(fakeHome, '.codeium', 'windsurf');
    const windsurfFile = join(windsurfDir, 'mcp_config.json');
    await mkdir(windsurfDir, { recursive: true });
    const brokenText = '{ "mcpServers": [broken json ';
    await writeFile(windsurfFile, brokenText, 'utf8');

    const res = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'windsurf' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      errorKind: string;
      precondition?: { reason: string };
    };
    expect(body.ok).toBe(false);
    expect(body.errorKind).toBe('precondition');
    expect(body.precondition?.reason).toBe('invalid-config-json');
    expect(await readFile(windsurfFile, 'utf8')).toBe(brokenText);
  });

  it('Codex TOML 合并写入保留已有段落与注释并生成 .bak 备份', async () => {
    const { server, fakeCodexHome } = await setupServerWithFakeHome('mcp-codex-toml');
    const tomlPath = join(fakeCodexHome, 'config.toml');
    const originalToml = [
      '# My Codex Config',
      'model = "gpt-5"',
      '',
      '[mcp_servers.other]',
      'command = "node"',
      '',
      '[mcp_servers."light-studio"]',
      'command = "old-psb"',
      'args = ["old"]',
      '',
      '[mcp_servers."light-studio".env]',
      'OLD_VAR = "1"',
      '',
      '[profiles.fast]',
      'approval_policy = "on-request"',
      '',
    ].join('\n');
    await writeFile(tomlPath, originalToml, 'utf8');

    const res = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'codex' }),
    });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      ok: boolean;
      value: { backupPath: string; createdNew: boolean };
    };
    expect(payload.ok).toBe(true);
    expect(payload.value.createdNew).toBe(false);
    expect(await readFile(payload.value.backupPath, 'utf8')).toBe(originalToml);

    const updatedToml = await readFile(tomlPath, 'utf8');
    expect(updatedToml).toContain('# My Codex Config');
    expect(updatedToml).toContain('[mcp_servers.other]');
    expect(updatedToml).toContain('[profiles.fast]');
    expect(updatedToml).not.toContain('old-psb');
    expect(updatedToml).not.toContain('OLD_VAR');
    expect(updatedToml).toContain('[mcp_servers."light-studio"]');
  });

  it('拒绝未知 clientId 与任何自定义文件路径字段（防目录穿越）', async () => {
    const { server } = await setupServerWithFakeHome('mcp-traversal');

    const badClientRes = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: '../../etc/passwd' }),
    });
    const badClient = (await badClientRes.json()) as { ok: boolean; errorKind: string };
    expect(badClient.ok).toBe(false);
    expect(badClient.errorKind).toBe('usage');

    const extraPathRes = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'cursor', configPath: 'C:/Windows/evil.json' }),
    });
    const extraPath = (await extraPathRes.json()) as { ok: boolean; errorKind: string };
    expect(extraPath.ok).toBe(false);
    expect(extraPath.errorKind).toBe('usage');
  });

  it('runtimeMode=server 时 POST /api/mcp/apply 返回 403 desktop-only，GET /api/mcp/presets 不探测宿主机路径', async () => {
    const { server, projectRoot } = await setupServerWithFakeHome('mcp-server-mode', {
      runtimeMode: 'server',
    });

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

    const presetsRes = await fetch(`${server.url}/api/mcp/presets`, {
      headers: { cookie },
    });
    expect(presetsRes.status).toBe(200);
    const presetsBody = (await presetsRes.json()) as {
      ok: boolean;
      value: {
        runtimeMode: string;
        canAutoApply: boolean;
        projectRoot: string | null;
        clients: Array<{
          configPath: string | null;
          exists: boolean | null;
          canAutoApply: boolean;
        }>;
      };
    };
    expect(presetsBody.ok).toBe(true);
    expect(presetsBody.value.runtimeMode).toBe('server');
    expect(presetsBody.value.canAutoApply).toBe(false);
    expect(presetsBody.value.projectRoot).toBeNull();
    expect(JSON.stringify(presetsBody)).not.toContain(projectRoot);
    for (const c of presetsBody.value.clients) {
      expect(c.configPath).toBeNull();
      expect(c.exists).toBeNull();
      expect(c.canAutoApply).toBe(false);
    }

    const applyRes = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://photos.example.com',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'cursor' }),
    });
    expect(applyRes.status).toBe(403);
    expect(await applyRes.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'desktop-only' },
    });
  });

  it('Windows 打包安装环境下优先生成主程序与 kernel/server.mjs 启动命令并透传随包资源与 Git', async () => {
    const base = await freshDir('mcp-packaged-win');
    dirs.push(base);
    const projectRoot = join(base, 'site');
    const fakeHome = join(base, 'home');
    const fakeResources = join(base, 'resources');
    const fakeExecPath = 'C:\\Program Files\\LightStudio\\LightStudio.exe';

    const { cp } = await import('node:fs/promises');
    await mkdir(projectRoot, { recursive: true });
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(projectRoot, entry), { recursive: true });
    }
    await mkdir(join(fakeResources, 'bin'), { recursive: true });
    await mkdir(join(fakeResources, 'kernel'), { recursive: true });
    await mkdir(join(fakeResources, 'style-families'), { recursive: true });
    await mkdir(join(fakeResources, 'runtime-vendors'), { recursive: true });
    await mkdir(join(fakeResources, 'git', 'cmd'), { recursive: true });
    await writeFile(join(fakeResources, 'bin', 'psb.cmd'), '@echo off\r\n', 'utf8');
    await writeFile(join(fakeResources, 'kernel', 'server.mjs'), '// stub\n', 'utf8');
    await writeFile(join(fakeResources, 'git', 'cmd', 'git.exe'), '', 'utf8');

    const server = await createStudioServer({
      root: projectRoot,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      mcpConfigEnv: {
        platform: 'win32',
        homeDir: fakeHome,
        appDataDir: join(base, 'appdata'),
        codexHome: join(base, 'codex-home'),
        execPath: fakeExecPath,
        resourcesPath: fakeResources,
        productionStyleFamilyRoots: [],
        runtimeVendorRoots: [],
        now: () => FIXED_NOW,
      },
    });
    servers.push(server);

    await fetch(`${server.url}/api/open`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ root: projectRoot }),
    });

    const presetsRes = await fetch(`${server.url}/api/mcp/presets`, {
      headers: { 'x-psb-token': server.token },
    });
    expect(presetsRes.status).toBe(200);
    const body = (await presetsRes.json()) as {
      ok: boolean;
      value: {
        command: string;
        args: string[];
        env: Record<string, string>;
      };
    };
    expect(body.ok).toBe(true);
    expect(body.value.command).toBe(fakeExecPath);
    expect(body.value.command.toLowerCase().endsWith('.cmd')).toBe(false);
    expect(body.value.args).toEqual([
      join(fakeResources, 'kernel', 'server.mjs'),
      '--cli-mode',
      'mcp',
      '--follow-active',
    ]);
    expect(body.value.env['ELECTRON_RUN_AS_NODE']).toBe('1');
    expect(body.value.env['PSB_GIT_EXECUTABLE']).toBe(join(fakeResources, 'git', 'cmd', 'git.exe'));
    expect(body.value.env['PSB_PRODUCTION_STYLE_FAMILIES']).toBe(
      join(fakeResources, 'style-families'),
    );
    expect(body.value.env['PSB_RUNTIME_VENDORS']).toBe(join(fakeResources, 'runtime-vendors'));
  });

  it('macOS 打包安装环境下生成主程序与 kernel/server.mjs 启动命令且不注入 git.exe', async () => {
    const base = await freshDir('mcp-packaged-mac');
    dirs.push(base);
    const projectRoot = join(base, 'site');
    const fakeHome = join(base, 'home');
    const fakeResources = join(base, 'LightStudio.app', 'Contents', 'Resources');
    const fakeExecPath = join(base, 'LightStudio.app', 'Contents', 'MacOS', 'LightStudio');

    const { cp } = await import('node:fs/promises');
    await mkdir(projectRoot, { recursive: true });
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(projectRoot, entry), { recursive: true });
    }
    await mkdir(join(fakeResources, 'bin'), { recursive: true });
    await mkdir(join(fakeResources, 'kernel'), { recursive: true });
    await mkdir(join(fakeResources, 'style-families'), { recursive: true });
    await mkdir(join(fakeResources, 'runtime-vendors'), { recursive: true });
    await writeFile(join(fakeResources, 'bin', 'psb'), '#!/bin/sh\n', 'utf8');
    await writeFile(join(fakeResources, 'kernel', 'server.mjs'), '// stub\n', 'utf8');

    const server = await createStudioServer({
      root: projectRoot,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      mcpConfigEnv: {
        platform: 'darwin',
        homeDir: fakeHome,
        codexHome: join(base, 'codex-home'),
        execPath: fakeExecPath,
        resourcesPath: fakeResources,
        productionStyleFamilyRoots: [],
        runtimeVendorRoots: [],
        now: () => FIXED_NOW,
      },
    });
    servers.push(server);

    await fetch(`${server.url}/api/open`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ root: projectRoot }),
    });

    const presetsRes = await fetch(`${server.url}/api/mcp/presets`, {
      headers: { 'x-psb-token': server.token },
    });
    expect(presetsRes.status).toBe(200);
    const body = (await presetsRes.json()) as {
      ok: boolean;
      value: {
        command: string;
        args: string[];
        env: Record<string, string>;
        clients: Array<{ id: string; configPath: string | null }>;
      };
    };
    expect(body.ok).toBe(true);
    expect(body.value.command).toBe(fakeExecPath);
    expect(body.value.args).toEqual([
      join(fakeResources, 'kernel', 'server.mjs'),
      '--cli-mode',
      'mcp',
      '--follow-active',
    ]);
    expect(body.value.env['ELECTRON_RUN_AS_NODE']).toBe('1');
    expect(body.value.env['PSB_GIT_EXECUTABLE']).toBeUndefined();
    expect(body.value.env['PSB_PRODUCTION_STYLE_FAMILIES']).toBe(
      join(fakeResources, 'style-families'),
    );
    expect(body.value.env['PSB_RUNTIME_VENDORS']).toBe(join(fakeResources, 'runtime-vendors'));
    expect(body.value.clients.find((c) => c.id === 'claude-desktop')?.configPath).toBe(
      join(fakeHome, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    );
  });

  it('Codex TOML 支持 BOM 与段头行尾注释，并拒绝未闭合或含非法尾缀的段头', async () => {
    const { server, fakeCodexHome } = await setupServerWithFakeHome('mcp-codex-inline-comment');
    const tomlPath = join(fakeCodexHome, 'config.toml');
    const bomToml =
      '\uFEFF' +
      [
        'model = "gpt-5"',
        '[mcp_servers."light-studio"] # old server comment',
        'command = "old-psb"',
        '[profiles.fast] # keep me',
        'approval_policy = "on-request"',
        '',
      ].join('\n');
    await writeFile(tomlPath, bomToml, 'utf8');

    const okRes = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'codex' }),
    });
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { ok: boolean };
    expect(okJson.ok).toBe(true);
    const updated = await readFile(tomlPath, 'utf8');
    expect(updated).toContain('[profiles.fast] # keep me');
    expect(updated).not.toContain('old-psb');
    expect(updated).toContain('[mcp_servers."light-studio"]');

    for (const badToml of ['[unclosed\nkey = 1\n', '[profiles.fast] trailing_junk\n']) {
      await writeFile(tomlPath, badToml, 'utf8');
      const badRes = await fetch(`${server.url}/api/mcp/apply`, {
        method: 'POST',
        headers: {
          'x-psb-token': server.token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ clientId: 'codex' }),
      });
      expect(badRes.status).toBe(200);
      expect(await badRes.json()).toMatchObject({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'invalid-config-toml' },
      });
      expect(await readFile(tomlPath, 'utf8')).toBe(badToml);
    }
  });

  it('目标配置路径无法创建目录或为目录时返回结构化 env 错误而非 HTTP 500', async () => {
    const { server, fakeHome, fakeCodexHome } = await setupServerWithFakeHome('mcp-io-env-err');

    // 用同名普通文件占住 .cursor，使 mkdir 失败
    await writeFile(join(fakeHome, '.cursor'), 'not-a-directory', 'utf8');
    const cursorRes = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'cursor' }),
    });
    expect(cursorRes.status).toBe(200);
    expect(await cursorRes.json()).toMatchObject({
      ok: false,
      errorKind: 'env',
    });

    // 用目录占住 config.toml，使 readFile 返回 EISDIR
    await mkdir(join(fakeCodexHome, 'config.toml'), { recursive: true });
    const codexRes = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ clientId: 'codex' }),
    });
    expect(codexRes.status).toBe(200);
    expect(await codexRes.json()).toMatchObject({
      ok: false,
      errorKind: 'env',
    });
  });

  it('Codex TOML 清理根级点号键与 [mcp_servers] 内联多行键，并拒绝未闭合多行字符串', async () => {
    const { server, fakeCodexHome } = await setupServerWithFakeHome('mcp-codex-dotted-multiline');
    const tomlPath = join(fakeCodexHome, 'config.toml');
    const dottedToml = [
      'mcp_servers.light-studio.command = "legacy-root"',
      '[mcp_servers]',
      '"light-studio" = {',
      '  command = "legacy-inline",',
      '  args = ["old"],',
      '}',
      'other = { command = "keep-other" }',
      '',
    ].join('\n');
    await writeFile(tomlPath, dottedToml, 'utf8');

    const okRes = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: { 'x-psb-token': server.token, 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: 'codex' }),
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({ ok: true });
    const updated = await readFile(tomlPath, 'utf8');
    expect(updated).not.toContain('legacy-root');
    expect(updated).not.toContain('legacy-inline');
    expect(updated).toContain('keep-other');

    const unclosedToml = 'desc = """unterminated\n';
    await writeFile(tomlPath, unclosedToml, 'utf8');
    const badRes = await fetch(`${server.url}/api/mcp/apply`, {
      method: 'POST',
      headers: { 'x-psb-token': server.token, 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: 'codex' }),
    });
    expect(badRes.status).toBe(200);
    expect(await badRes.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'invalid-config-toml' },
    });
    expect(await readFile(tomlPath, 'utf8')).toBe(unclosedToml);
  });
});
