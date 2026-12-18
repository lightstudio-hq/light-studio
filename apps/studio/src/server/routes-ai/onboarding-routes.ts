import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { readProjectDocument, type SafetyTier } from '@psb/project-io';

import { sendEnvelope, sendTransportFailure, usageFailure } from '../http.js';
import {
  buildMcpBundleArchive,
  buildMcpPresets,
  probeMcpConnection,
  type McpConfigEnv,
} from '../mcp-config.js';
import type { AiRouteContext } from './types.js';

const SAFETY_TIERS: readonly SafetyTier[] = ['auto', 'tiered', 'staging'];

function isSafetyTier(value: string): value is SafetyTier {
  return (SAFETY_TIERS as readonly string[]).includes(value);
}

function safetyTierLabel(tier: SafetyTier): string {
  switch (tier) {
    case 'auto':
      return '直接生效';
    case 'tiered':
      return '分级把关';
    case 'staging':
      return '全部暂存';
  }
}

function buildMcpEnv(ctx: AiRouteContext): McpConfigEnv {
  return {
    ...(ctx.deps.mcpConfigEnv ?? {}),
    productionStyleFamilyRoots:
      ctx.deps.mcpConfigEnv?.productionStyleFamilyRoots ??
      ctx.deps.service.productionStyleFamilyRoots,
    runtimeVendorRoots:
      ctx.deps.mcpConfigEnv?.runtimeVendorRoots ?? ctx.deps.service.runtimeVendorRoots,
  };
}

async function readActiveSafetyTier(root: string | null): Promise<SafetyTier> {
  if (root === null) {
    return 'tiered';
  }
  try {
    const raw = await readFile(join(root, '.studio', 'ai-policy.json'), 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/u, '')) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      typeof (parsed as Record<string, unknown>)['safetyTier'] === 'string'
    ) {
      const candidate = (parsed as Record<string, unknown>)['safetyTier'] as string;
      if (isSafetyTier(candidate)) {
        return candidate;
      }
    }
  } catch {
    // 政策文件尚未创建或损坏时回退默认档位。
  }
  return 'tiered';
}

async function readActiveSiteName(root: string | null): Promise<string> {
  if (root === null) {
    return '';
  }
  try {
    const doc = await readProjectDocument(root);
    if (doc.ok) {
      return doc.value.value.site.name;
    }
  } catch {
    // 容错回退。
  }
  return '';
}

function desktopOnlyResponse(ctx: AiRouteContext): void {
  sendTransportFailure(ctx.res, {
    status: 403,
    body: {
      ok: false,
      errorKind: 'precondition',
      reason: 'desktop-only',
      precondition: { reason: 'desktop-only' },
    },
  });
}

function buildDynamicAiPrompt(options: {
  readonly safetyTier: SafetyTier;
  readonly runtimeMode: 'desktop' | 'server';
  readonly siteName: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cliCommand: string;
  readonly remoteEndpointUrl?: string;
}): string {
  const tierName = safetyTierLabel(options.safetyTier);
  const siteLine =
    options.siteName.trim().length > 0
      ? `当前工作台活跃站点：${options.siteName.trim()}`
      : '当前工作台将自动跟随最近打开的摄影站点';

  if (options.runtimeMode === 'server') {
    const endpoint = options.remoteEndpointUrl ?? '/api/mcp';
    const remoteSiteLine =
      options.siteName.trim().length > 0
        ? `当前远程站点：${options.siteName.trim()}`
        : '当前远程摄影站点已就绪';
    return [
      '请帮我把远程摄影工作台接入你的 MCP 工具环境，完成后告诉我检查结果：',
      remoteSiteLine,
      `1. 远程连接地址：${endpoint}`,
      '2. 传输协议与鉴权：使用 Streamable HTTP POST JSON-RPC 2.0，并在请求头附带 Authorization: Bearer <MCP_TOKEN>',
      '3. 请勿使用本机命令行或宿主目录参数，直接通过远程地址读写当前站点',
      `4. 当前安全把关档位：${tierName}`,
      '5. 接入后先调用 tools/list 与 psb_site_overview 确认连通',
    ].join('\n');
  }

  const entryLine = `1. 全局连接入口：${options.command} ${options.args.join(' ')}`;
  const locationLine =
    '2. 站点定位方式：默认自动跟随工作台当前打开的站点，支持多站点切换，无需写死站点路径';

  return [
    '请帮我把本地摄影工作台接入你的工具环境，完成后告诉我检查结果：',
    siteLine,
    entryLine,
    locationLine,
    `3. 若使用命令行工具，请在目标站点目录内运行 ${options.cliCommand}`,
    `4. 当前安全把关档位：${tierName}`,
    '5. 请按你所在客户端的配置文件位置写入入口，写入前先备份原文件，接入后执行一次连通检查',
  ].join('\n');
}

/** AI 接入自检、扩展包下载与动态引导指令路由（Track 1B / ADR-0108）。 */
export async function handleOnboardingRoutes(ctx: AiRouteContext): Promise<boolean> {
  if (ctx.pathname === '/api/mcp/test') {
    if (ctx.runtimeMode === 'server') {
      desktopOnlyResponse(ctx);
      return true;
    }
    await ctx.respondWrite(async () => {
      const env = buildMcpEnv(ctx);
      const probe = await probeMcpConnection({
        env,
        ...(ctx.deps.service.root === null ? {} : { cwd: ctx.deps.service.root }),
      });
      sendEnvelope(ctx.res, { ok: true, value: probe });
    });
    return true;
  }

  if (ctx.pathname === '/api/mcp/bundle') {
    if (ctx.runtimeMode === 'server') {
      desktopOnlyResponse(ctx);
      return true;
    }
    await ctx.respondRead(() => {
      const env = buildMcpEnv(ctx);
      const archive = buildMcpBundleArchive({
        env,
        appVersion: ctx.deps.service.appVersion,
      });
      if (!ctx.res.writableEnded) {
        ctx.res.writeHead(200, {
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="${archive.fileName}"`,
          'content-length': String(archive.bytes.length),
          'cache-control': 'no-store',
        });
        ctx.res.end(archive.bytes);
      }
    });
    return true;
  }

  if (ctx.pathname === '/api/ai/prompt') {
    await ctx.respondRead(async () => {
      const rawTier = ctx.url.searchParams.get('safetyTier');
      let safetyTier: SafetyTier;
      if (rawTier !== null && rawTier.trim().length > 0) {
        if (!isSafetyTier(rawTier)) {
          sendEnvelope(ctx.res, usageFailure('safetyTier', 'auto | tiered | staging', rawTier));
          return;
        }
        safetyTier = rawTier;
      } else {
        safetyTier = await readActiveSafetyTier(ctx.deps.service.root);
      }

      const env = buildMcpEnv(ctx);
      const [presets, siteName] = await Promise.all([
        buildMcpPresets({
          runtimeMode: ctx.runtimeMode,
          projectRoot: ctx.deps.service.root,
          env,
          ...(ctx.deps.adminOrigin === undefined ? {} : { adminOrigin: ctx.deps.adminOrigin }),
        }),
        readActiveSiteName(ctx.deps.service.root),
      ]);

      const prompt = buildDynamicAiPrompt({
        safetyTier,
        runtimeMode: ctx.runtimeMode,
        siteName,
        command: presets.command,
        args: presets.args,
        cliCommand: presets.cliCommand,
        ...(presets.remoteEndpointUrl === undefined
          ? {}
          : { remoteEndpointUrl: presets.remoteEndpointUrl }),
      });

      sendEnvelope(ctx.res, {
        ok: true,
        value: {
          safetyTier,
          prompt,
          command: presets.command,
          args: presets.args,
          cliCommand: presets.cliCommand,
          ...(presets.remoteEndpointUrl === undefined
            ? {}
            : { remoteEndpointUrl: presets.remoteEndpointUrl }),
          ...(presets.remoteTransport === undefined
            ? {}
            : { remoteTransport: presets.remoteTransport }),
          ...(presets.bearerHeaderName === undefined
            ? {}
            : { bearerHeaderName: presets.bearerHeaderName }),
        },
      });
    });
    return true;
  }

  return false;
}
