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
type PromptLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja';

function normalizePromptLocale(raw: string | null): PromptLocale {
  if (raw === 'zh-TW' || raw === 'en' || raw === 'ja') {
    return raw;
  }
  return 'zh-CN';
}

function isSafetyTier(value: string): value is SafetyTier {
  return (SAFETY_TIERS as readonly string[]).includes(value);
}

function safetyTierLabel(tier: SafetyTier, locale: PromptLocale): string {
  switch (locale) {
    case 'zh-TW':
      return tier === 'auto' ? '直接生效' : tier === 'staging' ? '全部暫存' : '分級把關';
    case 'en':
      return tier === 'auto'
        ? 'Direct apply'
        : tier === 'staging'
          ? 'Stage all proposals'
          : 'Tiered review';
    case 'ja':
      return tier === 'auto' ? '直接反映' : tier === 'staging' ? 'すべて一時保存' : '段階確認';
    case 'zh-CN':
      return tier === 'auto' ? '直接生效' : tier === 'staging' ? '全部暂存' : '分级把关';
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
  readonly locale: PromptLocale;
  readonly siteName: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cliCommand: string;
  readonly remoteEndpointUrl?: string;
}): string {
  const tierName = safetyTierLabel(options.safetyTier, options.locale);
  const trimmedName = options.siteName.trim();

  if (options.runtimeMode === 'server') {
    const endpoint = options.remoteEndpointUrl ?? '/api/mcp';
    switch (options.locale) {
      case 'zh-TW':
        return [
          '請幫我把遠端攝影工作台接入你的 MCP 工具環境，完成後告訴我檢查結果：',
          trimmedName.length > 0 ? `目前遠端網站：${trimmedName}` : '目前遠端攝影網站已就緒',
          `1. 遠端連線位址：${endpoint}`,
          '2. 連線方式與權杖：使用 HTTP POST JSON-RPC 2.0，並在請求標頭附上 Authorization: Bearer <MCP_TOKEN>',
          '3. 請勿使用本機命令列或主機目錄參數，直接透過遠端位址讀寫目前網站',
          `4. 目前安全把關檔位：${tierName}`,
          '5. 接入後先呼叫 tools/list 與 psb_site_overview 確認連通',
        ].join('\n');
      case 'en':
        return [
          'Please connect my remote Light Studio workspace to your MCP tools and report the check result:',
          trimmedName.length > 0
            ? `Active remote site: ${trimmedName}`
            : 'The remote photography site is ready',
          `1. Remote endpoint URL: ${endpoint}`,
          '2. Transport & auth: send HTTP POST JSON-RPC 2.0 with header Authorization: Bearer <MCP_TOKEN>',
          '3. Do not use local CLI or host directory paths; read and edit this site through the remote endpoint',
          `4. Active safety tier: ${tierName}`,
          '5. After connecting, call tools/list and psb_site_overview to verify connectivity',
        ].join('\n');
      case 'ja':
        return [
          'リモートの Light Studio ワークスペースを MCP ツール環境に接続し、確認結果を教えてください：',
          trimmedName.length > 0
            ? `現在のリモートサイト：${trimmedName}`
            : 'リモート写真サイトの準備が完了しています',
          `1. リモート接続先 URL：${endpoint}`,
          '2. 接続方式と認証：HTTP POST JSON-RPC 2.0 を使用し、Authorization: Bearer <MCP_TOKEN> ヘッダーを付与してください',
          '3. ローカル CLI やホストディレクトリパスは使わず、リモート接続先経由で操作してください',
          `4. 現在の安全確認レベル：${tierName}`,
          '5. 接続後、tools/list と psb_site_overview を呼び出して疎通確認してください',
        ].join('\n');
      case 'zh-CN':
        return [
          '请帮我把远程摄影工作台接入你的 MCP 工具环境，完成后告诉我检查结果：',
          trimmedName.length > 0 ? `当前远程站点：${trimmedName}` : '当前远程摄影站点已就绪',
          `1. 远程连接地址：${endpoint}`,
          '2. 连接方式与口令：使用 HTTP POST JSON-RPC 2.0，并在请求头附带 Authorization: Bearer <MCP_TOKEN>',
          '3. 请勿使用本机命令行或宿主目录参数，直接通过远程地址读写当前站点',
          `4. 当前安全把关档位：${tierName}`,
          '5. 接入后先调用 tools/list 与 psb_site_overview 确认连通',
        ].join('\n');
    }
  }

  const cmdLine = `${options.command} ${options.args.join(' ')}`;
  switch (options.locale) {
    case 'zh-TW':
      return [
        '請幫我把本機攝影工作台接入你的工具環境，完成後告訴我檢查結果：',
        trimmedName.length > 0
          ? `目前工作台活躍網站：${trimmedName}`
          : '目前工作台將自動跟隨最近開啟的攝影網站',
        `1. 全域連線入口：${cmdLine}`,
        '2. 網站定位方式：預設自動跟隨工作台目前開啟的網站，支援多網站切換，無需寫死路徑',
        `3. 若使用命令列工具，請在目標網站目錄內執行 ${options.cliCommand}`,
        `4. 目前安全把關檔位：${tierName}`,
        '5. 請依你的用戶端設定檔位置寫入入口，寫入前先備份原檔，接入後執行一次連通檢查',
      ].join('\n');
    case 'en':
      return [
        'Please connect my local Light Studio workspace to your tools and report the check result:',
        trimmedName.length > 0
          ? `Active workspace site: ${trimmedName}`
          : 'The workspace automatically follows the most recently opened photography site',
        `1. Global entry command: ${cmdLine}`,
        '2. Site targeting: automatically tracks the active site in the desktop app, supporting multi-site switching without hardcoded paths',
        `3. If using the CLI, run ${options.cliCommand} inside the target site directory`,
        `4. Active safety tier: ${tierName}`,
        '5. Back up your client config file before writing the entry, then run a connectivity check',
      ].join('\n');
    case 'ja':
      return [
        'ローカルの Light Studio ワークスペースをツール環境に接続し、確認結果を教えてください：',
        trimmedName.length > 0
          ? `現在のアクティブサイト：${trimmedName}`
          : '最近開いた写真サイトを自動的に追跡します',
        `1. グローバル接続コマンド：${cmdLine}`,
        '2. サイト指定方法：デスクトップアプリで開いているサイトに自動追従し、パス固定は不要です',
        `3. CLI を使う場合は対象サイトディレクトリ内で ${options.cliCommand} を実行してください`,
        `4. 現在の安全確認レベル：${tierName}`,
        '5. 設定ファイルを書き換える前にバックアップを取り、接続後に疎通確認を実行してください',
      ].join('\n');
    case 'zh-CN':
      return [
        '请帮我把本地摄影工作台接入你的工具环境，完成后告诉我检查结果：',
        trimmedName.length > 0
          ? `当前工作台活跃站点：${trimmedName}`
          : '当前工作台将自动跟随最近打开的摄影站点',
        `1. 全局连接入口：${cmdLine}`,
        '2. 站点定位方式：默认自动跟随工作台当前打开的站点，支持多站点切换，无需写死站点路径',
        `3. 若使用命令行工具，请在目标站点目录内运行 ${options.cliCommand}`,
        `4. 当前安全把关档位：${tierName}`,
        '5. 请按你所在客户端的配置文件位置写入入口，写入前先备份原文件，接入后执行一次连通检查',
      ].join('\n');
  }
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

      const promptLocale = normalizePromptLocale(ctx.url.searchParams.get('locale'));
      const prompt = buildDynamicAiPrompt({
        safetyTier,
        runtimeMode: ctx.runtimeMode,
        locale: promptLocale,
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
          ...(presets.remoteOriginConfigured === undefined
            ? {}
            : { remoteOriginConfigured: presets.remoteOriginConfigured }),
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
