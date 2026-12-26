/**
 * Studio MCP 客户端配置生成、桌面端安全写入、.mcpb 扩展包构建与连通自检模块（ADR-0103 / ADR-0108）。
 *
 * 安全边界：
 * 1. 仅接受白名单客户端标识（11 端）；仅其中 8 个桌面/编辑器白名单路径允许自动写入（`canAutoApply: true`），
 *    `cherry-studio` / `chatbox` / `jan` 仅提供只读片段（`canAutoApply: false`）；绝不接受外部自由路径；
 * 2. 自托管模式（`runtimeMode === 'server'`）严禁探测、写入或启动服务器宿主本地配置/子进程；
 * 3. 写入已存在文件前必须先生成同目录 `.bak` 备份，坏文件直接拒写并原样保留；
 * 4. 桌面全局配置统一使用 `--follow-active`，绝不把单个站点路径写死进全局配置文件。
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { readProjectDocument, writeTextAtomic } from '@psb/project-io';
import { PSB_VERSION, createZip, dosDateTimeOf } from '@psb/skill-cli';

import { normalizeOrigin } from './auth.js';
import type { StudioFailure, StudioRuntimeMode } from './types.js';

export const MCP_CLIENT_IDS = [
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
] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

export const AUTO_APPLY_CLIENTS = new Set<McpClientId>([
  'claude-desktop',
  'cursor',
  'windsurf',
  'codex',
  'claude-code',
  'antigravity',
  'vscode',
  'trae',
]);

export const MCP_SERVER_NAME = 'light-studio';
export const CLI_RELATIVE_MCP_COMMAND = 'psb mcp --root .';

export function isMcpClientId(value: unknown): value is McpClientId {
  return typeof value === 'string' && (MCP_CLIENT_IDS as readonly string[]).includes(value);
}

export function canClientAutoApply(clientId: McpClientId): boolean {
  return AUTO_APPLY_CLIENTS.has(clientId);
}

export interface McpConfigEnv {
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
  readonly appDataDir?: string;
  readonly xdgConfigHome?: string;
  readonly codexHome?: string;
  readonly execPath?: string;
  readonly resourcesPath?: string;
  readonly repoRoot?: string;
  readonly productionStyleFamilyRoots?: readonly string[];
  readonly runtimeVendorRoots?: readonly string[];
  readonly isElectronRuntime?: boolean;
  readonly now?: () => Date;
}

export interface McpClientPresetItem {
  readonly id: McpClientId;
  readonly format: 'json' | 'toml';
  readonly configPath: string | null;
  readonly exists: boolean | null;
  readonly snippet: string;
  readonly canAutoApply: boolean;
  readonly remoteConfigMode?: 'json-config' | 'toml-config' | 'connector-ui';
}

export interface McpPresetsPayload {
  readonly runtimeMode: StudioRuntimeMode;
  readonly canAutoApply: boolean;
  readonly projectRoot: string | null;
  readonly siteName: string;
  readonly serverName: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cliCommand: string;
  readonly genericJson: string;
  readonly clients: readonly McpClientPresetItem[];
  readonly remoteEndpointUrl?: string;
  readonly remoteOriginConfigured?: boolean;
  readonly remoteTransport?: 'http-json-rpc';
  readonly bearerHeaderName?: 'Authorization';
}

export interface McpApplyPayload {
  readonly clientId: McpClientId;
  readonly configPath: string;
  readonly backupPath: string | null;
  readonly createdNew: boolean;
  readonly serverName: string;
  readonly appliedAt: string;
}

export interface McpBundleArchive {
  readonly fileName: string;
  readonly bytes: Buffer;
  readonly entries: number;
}

export interface McpProbeResult {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly serverInfo: { readonly name: string; readonly version: string } | null;
  readonly toolCount: number;
  readonly error?: string;
}

export type McpConfigResult<T> = { readonly ok: true; readonly value: T } | StudioFailure;

interface ResolvedCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

interface ResolvedMcpEnv {
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly appDataDir: string | undefined;
  readonly xdgConfigHome: string | undefined;
  readonly codexHome: string | undefined;
  readonly execPath: string;
  readonly resourcesPath: string | undefined;
  readonly repoRoot: string | undefined;
  readonly productionStyleFamilyRoots: readonly string[] | undefined;
  readonly runtimeVendorRoots: readonly string[] | undefined;
  readonly isElectronRuntime: boolean;
  readonly now: () => Date;
}

function resolveEnv(overrides: McpConfigEnv | undefined): ResolvedMcpEnv {
  return {
    platform: overrides?.platform ?? process.platform,
    homeDir: overrides?.homeDir ?? homedir(),
    appDataDir: overrides?.appDataDir ?? process.env['APPDATA'],
    xdgConfigHome: overrides?.xdgConfigHome ?? process.env['XDG_CONFIG_HOME'],
    codexHome: overrides?.codexHome ?? process.env['CODEX_HOME'],
    execPath: overrides?.execPath ?? process.execPath,
    resourcesPath:
      overrides?.resourcesPath ??
      (process as NodeJS.Process & { readonly resourcesPath?: string }).resourcesPath,
    repoRoot: overrides?.repoRoot,
    productionStyleFamilyRoots: overrides?.productionStyleFamilyRoots,
    runtimeVendorRoots: overrides?.runtimeVendorRoots,
    isElectronRuntime: overrides?.isElectronRuntime ?? process.versions['electron'] !== undefined,
    now: overrides?.now ?? (() => new Date()),
  };
}

function platformAppConfigRoot(resolved: ResolvedMcpEnv): string {
  if (resolved.platform === 'win32') {
    return resolved.appDataDir && resolved.appDataDir.trim().length > 0
      ? resolved.appDataDir
      : join(resolved.homeDir, 'AppData', 'Roaming');
  }
  if (resolved.platform === 'darwin') {
    return join(resolved.homeDir, 'Library', 'Application Support');
  }
  return resolved.xdgConfigHome && resolved.xdgConfigHome.trim().length > 0
    ? resolved.xdgConfigHome
    : join(resolved.homeDir, '.config');
}

/** 根据客户端白名单映射跨平台默认配置文件路径（仅片段型客户端返回 `null`，绝不接受外部传入路径）。 */
export function resolveClientConfigPath(clientId: McpClientId, env?: McpConfigEnv): string | null {
  const resolved = resolveEnv(env);
  switch (clientId) {
    case 'claude-desktop':
      return join(platformAppConfigRoot(resolved), 'Claude', 'claude_desktop_config.json');
    case 'cursor':
      return join(resolved.homeDir, '.cursor', 'mcp.json');
    case 'windsurf':
      return join(resolved.homeDir, '.codeium', 'windsurf', 'mcp_config.json');
    case 'codex': {
      const codexRoot =
        resolved.codexHome && resolved.codexHome.trim().length > 0
          ? resolved.codexHome
          : join(resolved.homeDir, '.codex');
      return join(codexRoot, 'config.toml');
    }
    case 'claude-code':
      return join(resolved.homeDir, '.claude.json');
    case 'antigravity':
      return join(resolved.homeDir, '.gemini', 'antigravity', 'mcp_config.json');
    case 'vscode':
      return join(platformAppConfigRoot(resolved), 'Code', 'User', 'mcp.json');
    case 'trae':
      return join(platformAppConfigRoot(resolved), 'Trae', 'User', 'mcp.json');
    case 'cherry-studio':
    case 'chatbox':
    case 'jan':
      return null;
  }
}

function commonParentDir(paths: readonly string[]): string | undefined {
  if (paths.length === 0) {
    return undefined;
  }
  const parents = paths.map((entry) => dirname(entry));
  const first = parents[0];
  if (first === undefined) {
    return undefined;
  }
  return parents.every((entry) => entry === first) ? first : undefined;
}

/** 探测桌面运行态或源码开发态的全局启动命令（使用 `--follow-active`，不写死单个站点路径）。 */
function resolveDesktopCommand(env?: McpConfigEnv): ResolvedCommand {
  const resolved = resolveEnv(env);
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const extraEnv: Record<string, string> = {};

  if (resolved.isElectronRuntime) {
    extraEnv['ELECTRON_RUN_AS_NODE'] = '1';
  }
  const familiesDir = commonParentDir(resolved.productionStyleFamilyRoots ?? []);
  if (familiesDir !== undefined) {
    extraEnv['PSB_PRODUCTION_STYLE_FAMILIES'] = familiesDir;
  }
  if (resolved.runtimeVendorRoots !== undefined && resolved.runtimeVendorRoots.length > 0) {
    extraEnv['PSB_RUNTIME_VENDORS'] = resolved.runtimeVendorRoots[0]!;
  }

  // 1. 打包后的 Electron 安装环境（优先直调主程序 + kernel/server.mjs --cli-mode，避免直接 spawn .cmd 触发 Windows EINVAL）
  const packagedResources =
    resolved.resourcesPath ??
    (existsSync(resolve(moduleDir, '..', 'kernel', 'server.mjs'))
      ? resolve(moduleDir, '..')
      : undefined);

  if (packagedResources !== undefined) {
    const kernelServer = join(packagedResources, 'kernel', 'server.mjs');
    if (existsSync(kernelServer)) {
      const packagedEnv: Record<string, string> = {
        ...extraEnv,
        ELECTRON_RUN_AS_NODE: '1',
      };
      const packagedFamiliesDir = join(packagedResources, 'style-families');
      if (
        packagedEnv['PSB_PRODUCTION_STYLE_FAMILIES'] === undefined &&
        existsSync(packagedFamiliesDir)
      ) {
        packagedEnv['PSB_PRODUCTION_STYLE_FAMILIES'] = packagedFamiliesDir;
      }
      const packagedVendorsDir = join(packagedResources, 'runtime-vendors');
      if (packagedEnv['PSB_RUNTIME_VENDORS'] === undefined && existsSync(packagedVendorsDir)) {
        packagedEnv['PSB_RUNTIME_VENDORS'] = packagedVendorsDir;
      }
      const packagedGit = join(packagedResources, 'git', 'cmd', 'git.exe');
      if (existsSync(packagedGit)) {
        packagedEnv['PSB_GIT_EXECUTABLE'] = packagedGit;
      }
      return {
        command: resolved.execPath,
        args: [kernelServer, '--cli-mode', 'mcp', '--follow-active'],
        env: packagedEnv,
      };
    }
    const psbCmd = join(packagedResources, 'bin', 'psb.cmd');
    if (resolved.platform === 'win32' && existsSync(psbCmd)) {
      return {
        command: 'cmd.exe',
        args: ['/d', '/s', '/c', psbCmd, 'mcp', '--follow-active'],
        env: {},
      };
    }
    const psbPosix = join(packagedResources, 'bin', 'psb');
    if (resolved.platform !== 'win32' && existsSync(psbPosix)) {
      return {
        command: psbPosix,
        args: ['mcp', '--follow-active'],
        env: {},
      };
    }
  }

  // 2. 源码开发态（相对当前模块定位仓库根 scripts/psb.mjs，不硬编码仓库绝对路径）
  const candidateRepoRoot = resolved.repoRoot ?? resolve(moduleDir, '..', '..', '..', '..');
  const psbScript = join(candidateRepoRoot, 'scripts', 'psb.mjs');
  if (existsSync(psbScript)) {
    return {
      command: resolved.execPath,
      args: [psbScript, 'mcp', '--follow-active'],
      env: extraEnv,
    };
  }

  // 3. 回退到 PATH 上的 psb 命令
  return {
    command: 'psb',
    args: ['mcp', '--follow-active'],
    env: extraEnv,
  };
}

function buildRemoteJsonSnippet(endpointUrl: string): string {
  const entry = {
    url: endpointUrl,
    headers: {
      Authorization: 'Bearer <MCP_TOKEN>',
    },
  };
  return `${JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: entry } }, null, 2)}\n`;
}

function buildRemoteVsCodeSnippet(endpointUrl: string): string {
  const entry = {
    type: 'http',
    url: endpointUrl,
    headers: {
      Authorization: 'Bearer <MCP_TOKEN>',
    },
  };
  return `${JSON.stringify({ servers: { [MCP_SERVER_NAME]: entry } }, null, 2)}\n`;
}

function buildRemoteCodexTomlSnippet(endpointUrl: string): string {
  return [
    `[mcp_servers."${MCP_SERVER_NAME}"]`,
    `url = ${tomlQuote(endpointUrl)}`,
    '',
    `[mcp_servers."${MCP_SERVER_NAME}".http_headers]`,
    `Authorization = ${tomlQuote('Bearer <MCP_TOKEN>')}`,
    '',
  ].join('\n');
}

function buildRemoteTypedJsonSnippet(
  endpointUrl: string,
  typeValue: 'http' | 'streamableHttp',
): string {
  const entry = {
    type: typeValue,
    url: endpointUrl,
    headers: {
      Authorization: 'Bearer <MCP_TOKEN>',
    },
  };
  return `${JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: entry } }, null, 2)}\n`;
}

function buildRemoteServerUrlJsonSnippet(endpointUrl: string): string {
  const entry = {
    serverUrl: endpointUrl,
    headers: {
      Authorization: 'Bearer <MCP_TOKEN>',
    },
  };
  return `${JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: entry } }, null, 2)}\n`;
}

function remoteSnippetForClient(clientId: McpClientId, endpointUrl: string): string {
  if (clientId === 'codex') {
    return buildRemoteCodexTomlSnippet(endpointUrl);
  }
  if (clientId === 'vscode') {
    return buildRemoteVsCodeSnippet(endpointUrl);
  }
  if (clientId === 'claude-code') {
    return buildRemoteTypedJsonSnippet(endpointUrl, 'http');
  }
  if (clientId === 'windsurf' || clientId === 'antigravity') {
    return buildRemoteServerUrlJsonSnippet(endpointUrl);
  }
  if (clientId === 'cherry-studio') {
    return buildRemoteTypedJsonSnippet(endpointUrl, 'streamableHttp');
  }
  return buildRemoteJsonSnippet(endpointUrl);
}

function buildJsonSnippet(spec: ResolvedCommand): string {
  const entry: Record<string, unknown> = {
    command: spec.command,
    args: spec.args,
    ...(Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
  };
  return `${JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: entry } }, null, 2)}\n`;
}

function buildVsCodeSnippet(spec: ResolvedCommand): string {
  const entry: Record<string, unknown> = {
    type: 'stdio',
    command: spec.command,
    args: spec.args,
    ...(Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
  };
  return `${JSON.stringify({ servers: { [MCP_SERVER_NAME]: entry } }, null, 2)}\n`;
}

function tomlQuote(value: string): string {
  return JSON.stringify(value);
}

function buildCodexTomlSnippet(spec: ResolvedCommand): string {
  const lines = [
    `[mcp_servers."${MCP_SERVER_NAME}"]`,
    `command = ${tomlQuote(spec.command)}`,
    `args = [${spec.args.map(tomlQuote).join(', ')}]`,
  ];
  const envEntries = Object.entries(spec.env);
  if (envEntries.length > 0) {
    lines.push('');
    lines.push(`[mcp_servers."${MCP_SERVER_NAME}".env]`);
    for (const [key, val] of envEntries) {
      lines.push(`${key} = ${tomlQuote(val)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function snippetForClient(clientId: McpClientId, spec: ResolvedCommand): string {
  if (clientId === 'codex') {
    return buildCodexTomlSnippet(spec);
  }
  if (clientId === 'vscode') {
    return buildVsCodeSnippet(spec);
  }
  return buildJsonSnippet(spec);
}

async function readSiteName(root: string): Promise<string> {
  try {
    const doc = await readProjectDocument(root);
    if (doc.ok) {
      return doc.value.value.site.name;
    }
  } catch {
    // 读取失败时回退空串，由界面层用默认站点名称兜底。
  }
  return '';
}

export async function buildMcpPresets(options: {
  readonly runtimeMode: StudioRuntimeMode;
  readonly projectRoot: string | null;
  readonly env?: McpConfigEnv;
  readonly adminOrigin?: string;
}): Promise<McpPresetsPayload> {
  const isServer = options.runtimeMode === 'server';
  const siteName = options.projectRoot !== null ? await readSiteName(options.projectRoot) : '';

  if (isServer) {
    const normalizedAdminOrigin =
      options.adminOrigin !== undefined ? normalizeOrigin(options.adminOrigin) : null;
    const remoteEndpointUrl =
      normalizedAdminOrigin !== null ? `${normalizedAdminOrigin}/api/mcp` : '/api/mcp';
    const genericJson = buildRemoteJsonSnippet(remoteEndpointUrl);
    const clients: McpClientPresetItem[] = MCP_CLIENT_IDS.map((id) => ({
      id,
      format: id === 'codex' ? 'toml' : 'json',
      configPath: null,
      exists: null,
      snippet: remoteSnippetForClient(id, remoteEndpointUrl),
      canAutoApply: false,
      remoteConfigMode:
        id === 'codex' ? 'toml-config' : id === 'claude-desktop' ? 'connector-ui' : 'json-config',
    }));

    return {
      runtimeMode: options.runtimeMode,
      canAutoApply: false,
      projectRoot: null,
      siteName,
      serverName: MCP_SERVER_NAME,
      command: '',
      args: [],
      env: {},
      cliCommand: '',
      genericJson,
      clients,
      remoteEndpointUrl,
      remoteOriginConfigured: normalizedAdminOrigin !== null,
      remoteTransport: 'http-json-rpc',
      bearerHeaderName: 'Authorization',
    };
  }

  const spec = resolveDesktopCommand(options.env);

  const genericJson = buildJsonSnippet(spec);
  const canAutoApply = options.projectRoot !== null;

  const clients: McpClientPresetItem[] = MCP_CLIENT_IDS.map((id) => {
    const format: 'json' | 'toml' = id === 'codex' ? 'toml' : 'json';
    const configPath = resolveClientConfigPath(id, options.env);
    const clientCanAutoApply = canAutoApply && canClientAutoApply(id) && configPath !== null;
    return {
      id,
      format,
      configPath,
      exists: configPath === null ? null : existsSync(configPath),
      snippet: snippetForClient(id, spec),
      canAutoApply: clientCanAutoApply,
    };
  });

  return {
    runtimeMode: options.runtimeMode,
    canAutoApply,
    projectRoot: options.projectRoot,
    siteName,
    serverName: MCP_SERVER_NAME,
    command: spec.command,
    args: spec.args,
    env: spec.env,
    cliCommand: CLI_RELATIVE_MCP_COMMAND,
    genericJson,
    clients,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatBackupTimestamp(now: Date): string {
  return now.toISOString().replaceAll(':', '-').replaceAll('.', '-');
}

function parseTomlTableHeader(trimmed: string): string | null {
  if (!trimmed.startsWith('[')) {
    return null;
  }
  const isArrayTable = trimmed.startsWith('[[');
  const openLen = isArrayTable ? 2 : 1;
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let closeIndex = -1;

  for (let i = openLen; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote !== null) {
      if (quote === '"' && escaped) {
        escaped = false;
        continue;
      }
      if (quote === '"' && ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ']') {
      if (isArrayTable) {
        if (trimmed[i + 1] !== ']') {
          return null;
        }
        closeIndex = i;
        break;
      }
      closeIndex = i;
      break;
    }
  }

  if (quote !== null || closeIndex < 0) {
    return null;
  }
  const inner = trimmed.slice(openLen, closeIndex).trim();
  if (inner.length === 0) {
    return null;
  }
  const trailing = trimmed.slice(closeIndex + openLen).trim();
  if (trailing.length > 0 && !trailing.startsWith('#')) {
    return null;
  }
  return inner;
}

const PERMISSION_FS_ERROR_CODES: ReadonlySet<string> = new Set(['EACCES', 'EPERM', 'EROFS']);

function classifyFsErrorReason(error: unknown): 'io-permission' | 'io-error' {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && PERMISSION_FS_ERROR_CODES.has(code)
    ? 'io-permission'
    : 'io-error';
}

function parseTomlKeySegments(rawKey: string): string[] | null {
  const segments: string[] = [];
  let i = 0;
  const len = rawKey.length;
  while (i < len) {
    while (i < len && (rawKey[i] === ' ' || rawKey[i] === '\t')) i += 1;
    if (i >= len) break;
    const ch = rawKey[i]!;
    if (ch === '"') {
      let value = '';
      i += 1;
      while (i < len && rawKey[i] !== '"') {
        if (rawKey[i] === '\\' && i + 1 < len) {
          value += rawKey[i + 1]!;
          i += 2;
        } else {
          value += rawKey[i]!;
          i += 1;
        }
      }
      if (i >= len) return null;
      i += 1;
      segments.push(value);
    } else if (ch === "'") {
      const end = rawKey.indexOf("'", i + 1);
      if (end < 0) return null;
      segments.push(rawKey.slice(i + 1, end));
      i = end + 1;
    } else {
      let value = '';
      while (i < len && rawKey[i] !== '.' && rawKey[i] !== ' ' && rawKey[i] !== '\t') {
        value += rawKey[i]!;
        i += 1;
      }
      if (value.length === 0) return null;
      segments.push(value);
    }
    while (i < len && (rawKey[i] === ' ' || rawKey[i] === '\t')) i += 1;
    if (i < len) {
      if (rawKey[i] !== '.') return null;
      i += 1;
    }
  }
  return segments.length > 0 ? segments : null;
}

function splitTomlStatements(text: string): readonly string[] | null {
  const statements: string[] = [];
  let start = 0;
  let quote: '"""' | "'''" | '"' | "'" | null = null;
  let inComment = false;
  let bracketDepth = 0;
  let braceDepth = 0;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inComment) {
      if (ch === '\n') {
        inComment = false;
        if (quote === null && bracketDepth === 0 && braceDepth === 0) {
          statements.push(text.slice(start, i));
          start = i + 1;
        }
      }
      continue;
    }
    if (quote !== null) {
      if (quote === '"' || quote === '"""') {
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          escaped = true;
          continue;
        }
      }
      if (quote === '"""' && text.startsWith('"""', i)) {
        quote = null;
        i += 2;
        continue;
      }
      if (quote === "'''" && text.startsWith("'''", i)) {
        quote = null;
        i += 2;
        continue;
      }
      if (quote === '"' && ch === '"') {
        quote = null;
        continue;
      }
      if (quote === "'" && ch === "'") {
        quote = null;
        continue;
      }
      if ((quote === '"' || quote === "'") && ch === '\n') {
        return null;
      }
      continue;
    }
    if (ch === '#') {
      inComment = true;
      continue;
    }
    if (text.startsWith('"""', i)) {
      quote = '"""';
      i += 2;
      continue;
    }
    if (text.startsWith("'''", i)) {
      quote = "'''";
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      continue;
    }
    if (ch === ']') {
      bracketDepth -= 1;
      if (bracketDepth < 0) return null;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth -= 1;
      if (braceDepth < 0) return null;
      continue;
    }
    if (ch === '\n' && bracketDepth === 0 && braceDepth === 0) {
      statements.push(text.slice(start, i));
      start = i + 1;
    }
  }

  if (quote !== null || bracketDepth !== 0 || braceDepth !== 0) {
    return null;
  }
  if (start <= text.length) {
    statements.push(text.slice(start));
  }
  return statements;
}

function findTopLevelEquals(statement: string): number {
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < statement.length; i += 1) {
    const ch = statement[i]!;
    if (quote !== null) {
      if (quote === '"' && escaped) {
        escaped = false;
        continue;
      }
      if (quote === '"' && ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#') return -1;
    if (ch === '=') return i;
  }
  return -1;
}

function mergeCodexToml(
  existing: string,
  snippet: string,
): { readonly ok: true; readonly text: string } | { readonly ok: false } {
  const normalizedExisting = existing
    .replace(/^\uFEFF/u, '')
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n');
  if (normalizedExisting.includes('\0')) {
    return { ok: false };
  }
  const statements = splitTomlStatements(normalizedExisting);
  if (statements === null) {
    return { ok: false };
  }

  const kept: string[] = [];
  let section: 'root' | 'mcp-servers' | 'skip-target' | 'other' = 'root';

  for (const statement of statements) {
    const trimmed = statement.trim();
    if (trimmed.startsWith('[')) {
      const headerLine = trimmed.split('\n', 1)[0] ?? trimmed;
      const headerName = parseTomlTableHeader(headerLine.trim());
      if (headerName === null) {
        return { ok: false };
      }
      const headerSegs = parseTomlKeySegments(headerName);
      if (headerSegs === null) {
        return { ok: false };
      }
      if (headerSegs[0] === 'mcp_servers' && headerSegs[1] === MCP_SERVER_NAME) {
        section = 'skip-target';
        continue;
      }
      if (headerSegs.length === 1 && headerSegs[0] === 'mcp_servers') {
        section = 'mcp-servers';
        kept.push(statement);
        continue;
      }
      section = 'other';
      kept.push(statement);
      continue;
    }

    if (section === 'skip-target') {
      continue;
    }

    if (trimmed.length > 0 && !trimmed.startsWith('#')) {
      const eqIndex = findTopLevelEquals(statement);
      if (eqIndex > 0) {
        const keySegs = parseTomlKeySegments(statement.slice(0, eqIndex).trim());
        if (
          section === 'root' &&
          keySegs !== null &&
          keySegs[0] === 'mcp_servers' &&
          keySegs[1] === MCP_SERVER_NAME
        ) {
          continue;
        }
        if (section === 'mcp-servers' && keySegs !== null && keySegs[0] === MCP_SERVER_NAME) {
          continue;
        }
      }
    }

    kept.push(statement);
  }

  while (kept.length > 0 && kept[kept.length - 1]?.trim() === '') {
    kept.pop();
  }

  const prefix = kept.length > 0 ? `${kept.join('\n')}\n\n` : '';
  return { ok: true, text: `${prefix}${snippet}` };
}

export async function applyMcpClientConfig(options: {
  readonly clientId: McpClientId;
  readonly projectRoot?: string;
  readonly env?: McpConfigEnv;
}): Promise<McpConfigResult<McpApplyPayload>> {
  if (!canClientAutoApply(options.clientId)) {
    return {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'manual-config-only' },
    };
  }
  const resolvedEnv = resolveEnv(options.env);
  const now = resolvedEnv.now();
  const configPath = resolveClientConfigPath(options.clientId, options.env);
  if (configPath === null) {
    return {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'manual-config-only' },
    };
  }
  const spec = resolveDesktopCommand(options.env);

  let rawExisting: string | null = null;
  try {
    rawExisting = await readFile(configPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      return {
        ok: false,
        errorKind: 'env',
        params: {
          reason: classifyFsErrorReason(error),
          stderrTail: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  let nextText: string;
  if (options.clientId === 'codex') {
    const snippet = buildCodexTomlSnippet(spec);
    if (rawExisting === null) {
      nextText = snippet;
    } else {
      const merged = mergeCodexToml(rawExisting, snippet);
      if (!merged.ok) {
        return {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'invalid-config-toml', path: configPath },
        };
      }
      nextText = merged.text;
    }
  } else {
    let rootObj: Record<string, unknown> = {};
    if (rawExisting !== null && rawExisting.trim().length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawExisting.replace(/^\uFEFF/u, ''));
      } catch {
        return {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'invalid-config-json', path: configPath },
        };
      }
      if (!isPlainObject(parsed)) {
        return {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'invalid-config-json', path: configPath },
        };
      }
      rootObj = parsed;
    }

    const containerKey = options.clientId === 'vscode' ? 'servers' : 'mcpServers';
    const rawServers = rootObj[containerKey];
    if (rawServers !== undefined && !isPlainObject(rawServers)) {
      return {
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'invalid-config-json', path: configPath },
      };
    }

    const entry: Record<string, unknown> = {
      ...(options.clientId === 'vscode' ? { type: 'stdio' } : {}),
      command: spec.command,
      args: spec.args,
      ...(Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
    };
    const mergedObj: Record<string, unknown> = {
      ...rootObj,
      [containerKey]: {
        ...(rawServers ?? {}),
        [MCP_SERVER_NAME]: entry,
      },
    };
    nextText = `${JSON.stringify(mergedObj, null, 2)}\n`;
  }

  let backupPath: string | null = null;
  try {
    await mkdir(dirname(configPath), { recursive: true });
    if (rawExisting !== null) {
      backupPath = `${configPath}.${formatBackupTimestamp(now)}.bak`;
      await writeTextAtomic(backupPath, rawExisting);
    }
    await writeTextAtomic(configPath, nextText);
  } catch (error) {
    return {
      ok: false,
      errorKind: 'env',
      params: {
        reason: classifyFsErrorReason(error),
        stderrTail: error instanceof Error ? error.message : String(error),
      },
    };
  }

  return {
    ok: true,
    value: {
      clientId: options.clientId,
      configPath,
      backupPath,
      createdNew: rawExisting === null,
      serverName: MCP_SERVER_NAME,
      appliedAt: now.toISOString(),
    },
  };
}

/** 在内存中零临时文件生成 `.mcpb` 扩展包归档。 */
export function buildMcpBundleArchive(options?: {
  readonly env?: McpConfigEnv;
  readonly appVersion?: string;
}): McpBundleArchive {
  const resolved = resolveEnv(options?.env);
  const spec = resolveDesktopCommand(options?.env);
  const version = options?.appVersion ?? PSB_VERSION;
  const { dosDate, dosTime } = dosDateTimeOf(resolved.now());
  const encoder = new TextEncoder();

  const manifest = {
    manifest_version: '0.2',
    name: MCP_SERVER_NAME,
    display_name: 'Light Studio',
    version,
    description:
      'Connect local AI assistants to your active Light Studio photography workspace with follow-active site switching.',
    author: {
      name: 'Light Studio',
    },
    server: {
      type: 'node',
      mcp_config: {
        command: spec.command,
        args: spec.args,
        ...(Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
      },
    },
  };

  const readme = [
    '# Light Studio MCP Bundle',
    '',
    'This package connects local AI assistants to your currently active Light Studio site.',
    '',
    '- Global follow-active mode: automatically tracks the active site in Light Studio.',
    `- Project directory CLI command: \`${CLI_RELATIVE_MCP_COMMAND}\``,
    '',
  ].join('\n');

  const archive = createZip([
    {
      name: 'manifest.json',
      data: encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`),
      dosDate,
      dosTime,
    },
    {
      name: 'mcp-config.json',
      data: encoder.encode(buildJsonSnippet(spec)),
      dosDate,
      dosTime,
    },
    {
      name: 'README.md',
      data: encoder.encode(readme),
      dosDate,
      dosTime,
    },
  ]);

  return {
    fileName: `${MCP_SERVER_NAME}.mcpb`,
    bytes: Buffer.from(archive.bytes),
    entries: archive.entries,
  };
}

const MAX_PROBE_BUFFER_BYTES = 2 * 1024 * 1024;
const MAX_PROBE_HEADER_BYTES = 4 * 1024;
const MAX_PROBE_FRAME_BYTES = 2 * 1024 * 1024;

function findHeaderEnd(
  buffer: Buffer,
): { readonly index: number; readonly sepLength: number } | null {
  const crlf = buffer.indexOf('\r\n\r\n');
  const lf = buffer.indexOf('\n\n');
  if (crlf < 0 && lf < 0) return null;
  if (crlf >= 0 && (lf < 0 || crlf < lf)) {
    return { index: crlf, sepLength: 4 };
  }
  return { index: lf, sepLength: 2 };
}

function parseJsonRpcMessages(buffer: Buffer): {
  readonly messages: readonly Record<string, unknown>[];
  readonly rest: Buffer;
  readonly error?: string;
} {
  const messages: Record<string, unknown>[] = [];
  let cursor = buffer;

  while (cursor.length > 0) {
    let start = 0;
    while (start < cursor.length && (cursor[start] === 0x0d || cursor[start] === 0x0a)) {
      start += 1;
    }
    if (start > 0) {
      cursor = cursor.subarray(start);
    }
    if (cursor.length === 0) {
      break;
    }

    const head = cursor.subarray(0, Math.min(cursor.length, 16)).toString('latin1');
    if (/^content-length:/iu.test(head)) {
      const headerEnd = findHeaderEnd(cursor);
      if (headerEnd === null) {
        if (cursor.length > MAX_PROBE_HEADER_BYTES) {
          return { messages, rest: Buffer.alloc(0), error: 'probe header exceeded limit' };
        }
        break;
      }
      if (headerEnd.index > MAX_PROBE_HEADER_BYTES) {
        return { messages, rest: Buffer.alloc(0), error: 'probe header exceeded limit' };
      }
      const headerText = cursor.subarray(0, headerEnd.index).toString('latin1');
      const lenMatch = /content-length:\s*(\d+)/iu.exec(headerText);
      const bodyStart = headerEnd.index + headerEnd.sepLength;
      if (lenMatch === null) {
        cursor = cursor.subarray(bodyStart);
        continue;
      }
      const length = Number.parseInt(lenMatch[1]!, 10);
      if (!Number.isSafeInteger(length) || length < 0 || length > MAX_PROBE_FRAME_BYTES) {
        return { messages, rest: Buffer.alloc(0), error: 'probe frame exceeded limit' };
      }
      if (cursor.length - bodyStart < length) {
        break;
      }
      const frame = cursor.subarray(bodyStart, bodyStart + length).toString('utf8');
      cursor = cursor.subarray(bodyStart + length);
      try {
        const parsed = JSON.parse(frame) as unknown;
        if (isPlainObject(parsed)) {
          messages.push(parsed);
        }
      } catch {
        // 忽略无效 JSON 帧。
      }
      continue;
    }

    const nl = cursor.indexOf(0x0a);
    if (nl < 0) {
      if (cursor.length > MAX_PROBE_FRAME_BYTES) {
        return { messages, rest: Buffer.alloc(0), error: 'probe frame exceeded limit' };
      }
      break;
    }
    if (nl > MAX_PROBE_FRAME_BYTES) {
      return { messages, rest: Buffer.alloc(0), error: 'probe frame exceeded limit' };
    }
    const line = cursor.subarray(0, nl).toString('utf8').trim();
    cursor = cursor.subarray(nl + 1);
    if (line.length === 0) {
      continue;
    }
    try {
      const parsed = JSON.parse(line) as unknown;
      if (isPlainObject(parsed)) {
        messages.push(parsed);
      }
    } catch {
      // 忽略非 JSON-RPC 行。
    }
  }

  return { messages, rest: cursor };
}

/** 受控执行一次真实 stdio MCP `initialize` + `tools/list` 连通探测（Windows 安全，不裸起 .cmd）。 */
export async function probeMcpConnection(options?: {
  readonly env?: McpConfigEnv;
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly spawnEnv?: Readonly<Record<string, string>>;
}): Promise<McpProbeResult> {
  const started = performance.now();
  const resolvedEnv = resolveEnv(options?.env);
  const spec =
    options?.command !== undefined
      ? {
          command: options.command,
          args: options.args ?? [],
          env: options.spawnEnv ?? {},
        }
      : resolveDesktopCommand(options?.env);

  const timeoutMs = options?.timeoutMs ?? 15000;
  let spawnCmd = spec.command;
  let spawnArgs = [...spec.args];
  if (resolvedEnv.platform === 'win32' && /\.(?:cmd|bat)$/iu.test(spawnCmd)) {
    spawnArgs = ['/d', '/s', '/c', spawnCmd, ...spawnArgs];
    spawnCmd = process.env['ComSpec'] ?? 'cmd.exe';
  }

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...spec.env,
    ...(options?.spawnEnv ?? {}),
  };

  return new Promise<McpProbeResult>((resolveProbe) => {
    let settled = false;
    let stdoutBuffer: Buffer = Buffer.alloc(0);
    let stderrTail = '';
    let stdinError: string | null = null;
    let stdinFallbackTimer: NodeJS.Timeout | null = null;
    let serverInfo: { readonly name: string; readonly version: string } | null = null;
    let toolsRequested = false;

    const child = spawn(spawnCmd, spawnArgs, {
      ...(options?.cwd === undefined ? {} : { cwd: options.cwd }),
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });

    const cleanup = (): void => {
      clearTimeout(timer);
      if (stdinFallbackTimer !== null) {
        clearTimeout(stdinFallbackTimer);
        stdinFallbackTimer = null;
      }
      try {
        if (!child.stdin.destroyed) {
          child.stdin.end();
        }
      } catch {
        // 忽略关闭失败。
      }
      if (!child.killed && child.exitCode === null) {
        try {
          child.kill();
        } catch {
          // 忽略退出清理失败。
        }
      }
    };

    const finish = (result: McpProbeResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolveProbe(result);
    };

    const safeWriteStdin = (payload: string): void => {
      if (settled || child.stdin.destroyed || !child.stdin.writable) {
        return;
      }
      try {
        child.stdin.write(payload);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        stdinError = msg;
      }
    };

    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      stdinError = error.message;
      if (settled) {
        return;
      }
      if (error.code === 'EPIPE' || error.code === 'ERR_STREAM_DESTROYED') {
        if (stdinFallbackTimer === null) {
          stdinFallbackTimer = setTimeout(() => {
            stdinFallbackTimer = null;
            finish({
              ok: false,
              latencyMs: Math.max(0, Math.round(performance.now() - started)),
              serverInfo,
              toolCount: 0,
              error: stderrTail.trim() || stdinError || 'probe stdin closed',
            });
          }, 50);
          stdinFallbackTimer.unref?.();
        }
        return;
      }
      finish({
        ok: false,
        latencyMs: Math.max(0, Math.round(performance.now() - started)),
        serverInfo,
        toolCount: 0,
        error: stderrTail.trim() || error.message,
      });
    });

    const timer = setTimeout(() => {
      finish({
        ok: false,
        latencyMs: Math.max(0, Math.round(performance.now() - started)),
        serverInfo,
        toolCount: 0,
        error: stderrTail.trim() || `probe timeout after ${String(timeoutMs)}ms`,
      });
    }, timeoutMs);

    child.on('error', (error) => {
      finish({
        ok: false,
        latencyMs: Math.max(0, Math.round(performance.now() - started)),
        serverInfo: null,
        toolCount: 0,
        error: error.message,
      });
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString('utf8')}`.slice(-1024);
    });

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) {
        return;
      }
      if (stdoutBuffer.length + chunk.length > MAX_PROBE_BUFFER_BYTES) {
        finish({
          ok: false,
          latencyMs: Math.max(0, Math.round(performance.now() - started)),
          serverInfo,
          toolCount: 0,
          error: 'probe stdout buffer exceeded limit',
        });
        return;
      }
      stdoutBuffer =
        stdoutBuffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([stdoutBuffer, chunk]);
      const parsed = parseJsonRpcMessages(stdoutBuffer);
      if (parsed.error !== undefined) {
        finish({
          ok: false,
          latencyMs: Math.max(0, Math.round(performance.now() - started)),
          serverInfo,
          toolCount: 0,
          error: parsed.error,
        });
        return;
      }
      stdoutBuffer = parsed.rest;

      for (const msg of parsed.messages) {
        if (msg['id'] === 1) {
          if (isPlainObject(msg['error'])) {
            finish({
              ok: false,
              latencyMs: Math.max(0, Math.round(performance.now() - started)),
              serverInfo: null,
              toolCount: 0,
              error:
                typeof msg['error']['message'] === 'string'
                  ? msg['error']['message']
                  : 'initialize failed',
            });
            return;
          }
          const result = isPlainObject(msg['result']) ? msg['result'] : undefined;
          const info =
            result !== undefined && isPlainObject(result['serverInfo'])
              ? result['serverInfo']
              : undefined;
          if (info !== undefined && typeof info['name'] === 'string') {
            serverInfo = {
              name: info['name'],
              version: typeof info['version'] === 'string' ? info['version'] : '',
            };
          }
          if (!toolsRequested) {
            toolsRequested = true;
            safeWriteStdin(
              `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
            );
            safeWriteStdin(
              `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`,
            );
          }
        } else if (msg['id'] === 2) {
          if (isPlainObject(msg['error'])) {
            finish({
              ok: false,
              latencyMs: Math.max(0, Math.round(performance.now() - started)),
              serverInfo,
              toolCount: 0,
              error:
                typeof msg['error']['message'] === 'string'
                  ? msg['error']['message']
                  : 'tools/list failed',
            });
            return;
          }
          const result = isPlainObject(msg['result']) ? msg['result'] : undefined;
          const tools =
            result !== undefined && Array.isArray(result['tools']) ? result['tools'] : [];
          finish({
            ok: true,
            latencyMs: Math.max(0, Math.round(performance.now() - started)),
            serverInfo,
            toolCount: tools.length,
          });
          return;
        }
      }
    });

    child.on('exit', (code) => {
      if (!settled) {
        finish({
          ok: false,
          latencyMs: Math.max(0, Math.round(performance.now() - started)),
          serverInfo,
          toolCount: 0,
          error: stderrTail.trim() || stdinError || `process exited with code ${String(code)}`,
        });
      }
    });

    const initReq = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'light-studio-probe', version: '1.0.0' },
      },
    };
    safeWriteStdin(`${JSON.stringify(initReq)}\n`);
  });
}
