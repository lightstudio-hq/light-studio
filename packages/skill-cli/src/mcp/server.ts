/**
 * `psb mcp` 标准输入/输出（stdio）JSON-RPC 2.0 MCP Server（ADR-0103 / D-304）。
 *
 * 严格约束：
 * 1. 支持 MCP `2025-03-26` 与 `2024-11-05`；
 * 2. 兼容 NDJSON（每行 JSON）与 `Content-Length` 帧头；
 * 3. `stdout` 仅输出合法 JSON-RPC 2.0 报文；人类日志/错误一律走 `stderr`（`--quiet` 可静默）。
 */

import { resolve } from 'node:path';

import { isProjectRoot, readActiveSitePointer, readLockInfo } from '@psb/project-io';

import type { KernelDeps } from '../types.js';
import { supportsClientElicitation } from './elicitation.js';
import { MCP_PROMPTS, getMcpPrompt } from './prompts.js';
import {
  JSON_RPC_ERRORS,
  JsonRpcFrameParser,
  encodeJsonRpcFrame,
  formatJsonRpcError,
  formatJsonRpcSuccess,
  parseJsonRpcMessage,
  type FramingMode,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from './protocol.js';
import { MCP_RESOURCES, readMcpResource } from './resources.js';
import { callMcpTool, listMcpToolsForContext, type McpRuntimeContext } from './tools.js';
import {
  redactHostPath,
  type McpSessionOwnershipRegistry,
  type McpToolCallResult,
} from './tools/shared.js';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';
type SupportedProtocolVersion = (typeof SUPPORTED_PROTOCOL_VERSIONS)[number];

export interface McpServerOptions {
  readonly root: string;
  readonly quiet: boolean;
  readonly followActive?: boolean;
  readonly serverMode?: boolean;
  readonly tokenScope?: 'read-only' | 'read-write';
  readonly ownerTokenId?: string;
  readonly sessionOwnership?: McpSessionOwnershipRegistry;
  readonly deps: KernelDeps;
}

export interface McpServerInstance {
  handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null>;
  processRawFrame(raw: string): Promise<JsonRpcResponse | null>;
  getBoundSessionId(): string | undefined;
  clearBoundSessionId(sessionId?: string): void;
  getProtocolVersion(): string;
  syncHeaderProtocolVersion(version: string): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function negotiateProtocolVersion(params: unknown): SupportedProtocolVersion {
  if (isRecord(params) && typeof params['protocolVersion'] === 'string') {
    const requested = params['protocolVersion'];
    if ((SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)) {
      return requested as SupportedProtocolVersion;
    }
  }
  return DEFAULT_PROTOCOL_VERSION;
}

function adaptToolResultForProtocolVersion(
  result: McpToolCallResult,
  protocolVersion: SupportedProtocolVersion,
): McpToolCallResult {
  if (protocolVersion === '2025-06-18') {
    return result;
  }
  const nextContent = result.content.map((item) => {
    const raw = item as unknown as Record<string, unknown>;
    if (raw['type'] === 'resource_link' && typeof raw['uri'] === 'string') {
      const name =
        typeof raw['name'] === 'string' && raw['name'].length > 0 ? raw['name'] : raw['uri'];
      const desc =
        typeof raw['description'] === 'string' && raw['description'].length > 0
          ? ` — ${raw['description']}`
          : '';
      return {
        type: 'text' as const,
        text: `[resource] ${name}: ${raw['uri']}${desc}`,
      };
    }
    return item;
  });
  const { structuredContent: _omitted, ...rest } = result;
  return {
    ...rest,
    content: nextContent,
  };
}

export function createMcpServer(options: McpServerOptions): McpServerInstance {
  let activeRoot = options.root;
  let manualSwitchRoot: string | null = null;
  let lastPointerUpdatedAt: string | null = null;
  let supportsElicitation = false;
  let negotiatedProtocolVersion: SupportedProtocolVersion = DEFAULT_PROTOCOL_VERSION;
  let hasInitialized = false;
  const serverMode = options.serverMode === true;

  const ctx: McpRuntimeContext = {
    get root(): string {
      return activeRoot;
    },
    set root(nextRoot: string) {
      if (serverMode) {
        return;
      }
      activeRoot = nextRoot;
      manualSwitchRoot = nextRoot;
    },
    get supportsElicitation(): boolean {
      return supportsElicitation;
    },
    quiet: options.quiet,
    serverMode,
    ...(options.tokenScope === undefined ? {} : { tokenScope: options.tokenScope }),
    ...(options.ownerTokenId === undefined ? {} : { ownerTokenId: options.ownerTokenId }),
    ...(options.sessionOwnership === undefined
      ? {}
      : { sessionOwnership: options.sessionOwnership }),
    deps: options.deps,
  };

  const refreshFollowActiveRoot = async (): Promise<void> => {
    if (serverMode || options.followActive !== true) {
      return;
    }
    if (ctx.sessionId !== undefined) {
      const lockedRoot = resolve(ctx.sessionRoot ?? activeRoot);
      const lockInfo = await readLockInfo(lockedRoot);
      const lockStillMine =
        lockInfo.ok &&
        lockInfo.value !== null &&
        lockInfo.value.mode === 'session' &&
        lockInfo.value.sessionId === ctx.sessionId;
      if (lockStillMine) {
        activeRoot = lockedRoot;
        return;
      }
      delete ctx.sessionId;
      delete ctx.sessionRoot;
    }
    const pointer = await readActiveSitePointer({ env: options.deps.env });
    if (pointer !== null && (await isProjectRoot(pointer.root))) {
      if (pointer.updatedAt !== lastPointerUpdatedAt) {
        activeRoot = pointer.root;
        lastPointerUpdatedAt = pointer.updatedAt;
        manualSwitchRoot = null;
      } else if (manualSwitchRoot === null) {
        activeRoot = pointer.root;
      }
      return;
    }
    if (pointer === null && manualSwitchRoot === null) {
      lastPointerUpdatedAt = null;
    }
    if (
      manualSwitchRoot === null &&
      activeRoot !== options.root &&
      (await isProjectRoot(options.root))
    ) {
      activeRoot = options.root;
    }
  };

  const logStderr = (message: string): void => {
    if (!options.quiet) {
      options.deps.stderr(`psb mcp: ${message}\n`);
    }
  };

  const handleRequest = async (request: JsonRpcRequest): Promise<JsonRpcResponse | null> => {
    const isNotification = request.id === undefined;

    if (
      request.method === 'notifications/initialized' ||
      request.method === 'notifications/cancelled'
    ) {
      return null;
    }

    if (isNotification && request.method.startsWith('notifications/')) {
      return null;
    }

    const id = request.id ?? null;

    try {
      switch (request.method) {
        case 'initialize': {
          await refreshFollowActiveRoot();
          const protocolVersion = negotiateProtocolVersion(request.params);
          negotiatedProtocolVersion = protocolVersion;
          hasInitialized = true;
          const clientCapabilities = isRecord(request.params)
            ? request.params['capabilities']
            : undefined;
          supportsElicitation = supportsClientElicitation(clientCapabilities);
          logStderr(`initialized (${protocolVersion}) for root ${ctx.root}`);
          return formatJsonRpcSuccess(id, {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: 'light-studio-psb',
              version: options.deps.version,
            },
            instructions: [
              'Connected to Light Studio photography site workspace.',
              'Start by reading psb_site_overview, psb://site/taste-profile, and psb://studio/selection before planning edits.',
              'Prefer modern intent tools: psb_query_library for media screening, psb_discover_blocks + psb_inspect_block for L1/L2 block selection, psb_compose_page_blocks for layout edits (including elicit_layout), psb_upsert_works_and_collections for batch works/collections, psb_style_and_protection for theme/watermark, psb_update_copy_and_i18n for copy, and psb_deploy_check + psb_publish_and_deploy for release planning.',
              'Wrap multi-step edits with psb_session_control(begin -> end), respect staging/tiered proposal approvals, never invent unrecorded photo metadata, and always verify with psb_run_check or psb_preview_and_audit.',
              ...(serverMode
                ? [
                    'Server mode is bound to a single remote site: omit host root/directory/files/outZipPath arguments; psb_list_sites, psb_switch_site, and export are desktop-only.',
                  ]
                : []),
            ].join(' '),
          });
        }

        case 'ping':
          return formatJsonRpcSuccess(id, {});

        case 'tools/list':
          return formatJsonRpcSuccess(id, { tools: listMcpToolsForContext({ serverMode }) });

        case 'tools/call': {
          if (!isRecord(request.params) || typeof request.params['name'] !== 'string') {
            return formatJsonRpcError(
              id,
              JSON_RPC_ERRORS.INVALID_PARAMS,
              'tools/call requires params.name (string)',
            );
          }
          await refreshFollowActiveRoot();
          const result = await callMcpTool(
            ctx,
            request.params['name'],
            request.params['arguments'],
          );
          return formatJsonRpcSuccess(
            id,
            adaptToolResultForProtocolVersion(result, negotiatedProtocolVersion),
          );
        }

        case 'resources/list':
          return formatJsonRpcSuccess(id, { resources: MCP_RESOURCES });

        case 'resources/read': {
          if (!isRecord(request.params) || typeof request.params['uri'] !== 'string') {
            return formatJsonRpcError(
              id,
              JSON_RPC_ERRORS.INVALID_PARAMS,
              'resources/read requires params.uri (string)',
            );
          }
          await refreshFollowActiveRoot();
          const read = await readMcpResource(ctx, request.params['uri']);
          if (!read.ok) {
            return formatJsonRpcError(id, JSON_RPC_ERRORS.INVALID_PARAMS, read.message);
          }
          return formatJsonRpcSuccess(id, { contents: read.contents });
        }

        case 'prompts/list':
          return formatJsonRpcSuccess(id, { prompts: MCP_PROMPTS });

        case 'prompts/get': {
          if (!isRecord(request.params) || typeof request.params['name'] !== 'string') {
            return formatJsonRpcError(
              id,
              JSON_RPC_ERRORS.INVALID_PARAMS,
              'prompts/get requires params.name (string)',
            );
          }
          const prompt = getMcpPrompt(request.params['name'], request.params['arguments']);
          if (!prompt.ok) {
            return formatJsonRpcError(id, JSON_RPC_ERRORS.INVALID_PARAMS, prompt.message);
          }
          return formatJsonRpcSuccess(id, {
            description: prompt.description,
            messages: prompt.messages,
          });
        }

        default:
          if (isNotification) {
            return null;
          }
          return formatJsonRpcError(
            id,
            JSON_RPC_ERRORS.METHOD_NOT_FOUND,
            `Method not found: ${request.method}`,
          );
      }
    } catch (error) {
      const rawDetail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      const safeDetail = redactHostPath(rawDetail, ctx);
      logStderr(`internal error on ${request.method}: ${safeDetail}`);
      if (isNotification) {
        return null;
      }
      return formatJsonRpcError(id, JSON_RPC_ERRORS.INTERNAL_ERROR, safeDetail);
    }
  };

  const processRawFrame = async (raw: string): Promise<JsonRpcResponse | null> => {
    const parsed = parseJsonRpcMessage(raw);
    if (!parsed.ok) {
      return parsed.response;
    }
    return handleRequest(parsed.request);
  };

  return {
    handleRequest,
    processRawFrame,
    getBoundSessionId: () => ctx.sessionId,
    clearBoundSessionId: (targetSessionId?: string) => {
      if (targetSessionId === undefined || ctx.sessionId === targetSessionId) {
        delete ctx.sessionId;
        delete ctx.sessionRoot;
      }
    },
    getProtocolVersion: () => negotiatedProtocolVersion,
    syncHeaderProtocolVersion: (version: string) => {
      if (!hasInitialized && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
        negotiatedProtocolVersion = version as SupportedProtocolVersion;
      }
    },
  };
}

export async function runMcpStdio(options: McpServerOptions): Promise<number> {
  const server = createMcpServer(options);
  const parser = new JsonRpcFrameParser();
  const input = options.deps.stdin ?? process.stdin;
  const writeFrame = (response: JsonRpcResponse, mode: FramingMode): void => {
    const encoded = encodeJsonRpcFrame(response, mode);
    if (options.deps.stdoutStream !== undefined) {
      options.deps.stdoutStream.write(encoded);
    } else {
      options.deps.stdout(encoded);
    }
  };

  let chain: Promise<void> = Promise.resolve();

  const enqueueFrame = (raw: string, mode: FramingMode): void => {
    chain = chain
      .then(async () => {
        const response = await server.processRawFrame(raw);
        if (response !== null) {
          writeFrame(response, mode);
        }
      })
      .catch((error: unknown) => {
        if (!options.quiet) {
          options.deps.stderr(
            `psb mcp: fatal frame processing error: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
      });
  };

  await new Promise<void>((resolveDone) => {
    const onData = (chunk: string | Buffer): void => {
      try {
        const frames = parser.push(chunk);
        for (const frame of frames) {
          enqueueFrame(frame.raw, frame.mode);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        writeFrame(
          formatJsonRpcError(null, JSON_RPC_ERRORS.INVALID_REQUEST, message),
          parser.framingMode,
        );
      }
    };
    const finish = (): void => {
      input.off('data', onData);
      input.off('end', finish);
      input.off('close', finish);
      input.off('error', onError);
      resolveDone();
    };
    const onError = (error: unknown): void => {
      if (!options.quiet) {
        options.deps.stderr(
          `psb mcp: stdin error: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      }
      finish();
    };

    input.on('data', onData);
    input.once('end', finish);
    input.once('close', finish);
    input.once('error', onError);
    if (typeof (input as { resume?: () => void }).resume === 'function') {
      (input as { resume: () => void }).resume();
    }
  });

  await chain;
  return 0;
}
