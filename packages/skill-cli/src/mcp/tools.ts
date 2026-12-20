/**
 * `psb mcp` 摄影建站工具聚合入口（ADR-0103 / D-304；Wave 1-0 按域拆分）。
 *
 * 保持对外公开面 `MCP_TOOLS`、`callMcpTool` 与全部导出类型完全不变；
 * 各业务域工具定义与处理函数分别维护在 `./tools/*.ts`，本文件作为薄聚合层不再按线修改。
 */

import { BLOCKS_TOOL_ENTRIES } from './tools/blocks.js';
import { CONTENT_TOOL_ENTRIES } from './tools/content.js';
import { DEPLOY_TOOL_ENTRIES } from './tools/deploy.js';
import { MEDIA_TOOL_ENTRIES } from './tools/media.js';
import { PROPOSALS_TOOL_ENTRIES } from './tools/proposals.js';
import { PROTOTYPE_TOOL_ENTRIES } from './tools/prototype.js';
import { SESSION_TOOL_ENTRIES } from './tools/session.js';
import {
  assertNoServerRootOverride,
  errorResult,
  isRecord,
  isServerMode,
  redactHostPath,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolDefinition,
  type McpToolEntry,
  type McpToolHandler,
} from './tools/shared.js';
import { SITES_TOOL_ENTRIES } from './tools/sites.js';

export type {
  McpImageContent,
  McpResourceLinkContent,
  McpRichContentItem,
  McpRuntimeContext,
  McpTextContent,
  McpToolAnnotations,
  McpToolCallResult,
  McpToolDefinition,
  McpToolEntry,
  McpToolHandler,
} from './tools/shared.js';

const BASELINE_TOOL_ORDER: readonly string[] = [
  'psb_site_overview',
  'psb_list_assets_and_works',
  'psb_list_pages_and_collections',
  'psb_search_blocks_catalog',
  'psb_run_check',
  'psb_create_work',
  'psb_manage_collection',
  'psb_update_page_blocks',
  'psb_update_site_theme',
  'psb_build_or_publish',
  'psb_deploy_check',
  'psb_get_deployments',
  'psb_record_deployment',
];

const ALL_DOMAIN_ENTRIES: readonly McpToolEntry[] = [
  ...SESSION_TOOL_ENTRIES,
  ...SITES_TOOL_ENTRIES,
  ...MEDIA_TOOL_ENTRIES,
  ...BLOCKS_TOOL_ENTRIES,
  ...PROPOSALS_TOOL_ENTRIES,
  ...CONTENT_TOOL_ENTRIES,
  ...PROTOTYPE_TOOL_ENTRIES,
  ...DEPLOY_TOOL_ENTRIES,
];

const BASELINE_ORDER_INDEX = new Map<string, number>(
  BASELINE_TOOL_ORDER.map((toolName, index) => [toolName, index]),
);

const ORDERED_ENTRIES: readonly McpToolEntry[] = [...ALL_DOMAIN_ENTRIES].sort((a, b) => {
  const indexA = BASELINE_ORDER_INDEX.get(a.definition.name);
  const indexB = BASELINE_ORDER_INDEX.get(b.definition.name);
  if (indexA !== undefined && indexB !== undefined) {
    return indexA - indexB;
  }
  if (indexA !== undefined) {
    return -1;
  }
  if (indexB !== undefined) {
    return 1;
  }
  return 0;
});

export const MCP_TOOLS: readonly McpToolDefinition[] = ORDERED_ENTRIES.map(
  (entry) => entry.definition,
);

const SERVER_MODE_HIDDEN_TOOLS: ReadonlySet<string> = new Set([
  'psb_list_sites',
  'psb_switch_site',
]);

function cloneSchemaWithoutKeys(
  schema: McpToolDefinition['inputSchema'],
  removedKeys: ReadonlySet<string>,
  propertyMutator?: (properties: Record<string, unknown>) => void,
): McpToolDefinition['inputSchema'] {
  const nextSchema: Record<string, unknown> = { ...schema };
  const rawProps = schema['properties'];
  if (isRecord(rawProps)) {
    const nextProps: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rawProps)) {
      if (removedKeys.has(key)) {
        continue;
      }
      nextProps[key] = isRecord(value) ? { ...value } : value;
    }
    propertyMutator?.(nextProps);
    nextSchema['properties'] = nextProps;
  }
  const rawRequired = schema['required'];
  if (Array.isArray(rawRequired)) {
    const filtered = rawRequired.filter(
      (entry): entry is string => typeof entry === 'string' && !removedKeys.has(entry),
    );
    if (filtered.length > 0) {
      nextSchema['required'] = filtered;
    } else {
      delete nextSchema['required'];
    }
  }
  return nextSchema;
}

function adaptToolDefinitionForServerMode(definition: McpToolDefinition): McpToolDefinition {
  if (definition.name === 'psb_import_and_rescan') {
    return {
      ...definition,
      description:
        '服务端模式仅支持对站内既有缺 EXIF 照片只读补扫相机参数（强制剥离 GPS 且保护原片）；从宿主本地目录导入照片仅桌面端可用。',
      inputSchema: cloneSchemaWithoutKeys(
        definition.inputSchema,
        new Set(['root', 'directory', 'files']),
      ),
    };
  }
  if (definition.name === 'psb_build_or_publish') {
    return {
      ...definition,
      description:
        '执行本地预览构建（preview）、正式静态构建（build）或安全发布（publish），复用锁、检查与指纹新鲜度校验；export 导出本地压缩包仅桌面端可用。',
      inputSchema: cloneSchemaWithoutKeys(
        definition.inputSchema,
        new Set(['root', 'outZipPath']),
        (props) => {
          const modeProp = props['mode'];
          if (isRecord(modeProp)) {
            props['mode'] = { ...modeProp, enum: ['preview', 'build', 'publish'] };
          }
        },
      ),
    };
  }
  if (definition.name === 'psb_publish_and_deploy') {
    return {
      ...definition,
      description:
        '离线无密钥构建发布与部署差量规划工具：plan 只读预览 dist/ 就绪度与增删差量；publish 正式发布并更新差量摘要（export 仅桌面端可用）。',
      inputSchema: cloneSchemaWithoutKeys(
        definition.inputSchema,
        new Set(['root', 'outZipPath']),
        (props) => {
          const actionProp = props['action'];
          if (isRecord(actionProp)) {
            props['action'] = { ...actionProp, enum: ['plan', 'publish'] };
          }
        },
      ),
    };
  }
  return {
    ...definition,
    inputSchema: cloneSchemaWithoutKeys(definition.inputSchema, new Set(['root'])),
  };
}

/**
 * 按运行环境返回暴露给 `tools/list` 的工具定义。
 * 桌面端保留全部 34 项与既有顺序；服务端模式隐藏本机多站切换工具并裁剪宿主路径参数，
 * 但 `HANDLER_BY_NAME` 仍保留全部处理函数以便直呼时返回明确拒绝提示。
 */
export function listMcpToolsForContext(ctx: {
  readonly serverMode?: boolean;
}): readonly McpToolDefinition[] {
  if (ctx.serverMode !== true) {
    return MCP_TOOLS;
  }
  return MCP_TOOLS.filter((definition) => !SERVER_MODE_HIDDEN_TOOLS.has(definition.name)).map(
    adaptToolDefinitionForServerMode,
  );
}

const HANDLER_BY_NAME = new Map<string, McpToolHandler>(
  ORDERED_ENTRIES.map((entry) => [entry.definition.name, entry.handler]),
);

function redactServerJsonValue(value: unknown, ctx: McpRuntimeContext): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactHostPath(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactServerJsonValue(item, ctx));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === 'root' && typeof val === 'string') {
        const redactedRoot = redactHostPath(val, ctx);
        out[key] = redactedRoot === val && val === ctx.root ? '.' : redactedRoot;
      } else {
        out[key] = redactServerJsonValue(val, ctx);
      }
    }
    return out;
  }
  return value;
}

function redactServerTextPayload(text: string, ctx: McpRuntimeContext): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null) {
        return JSON.stringify(redactServerJsonValue(parsed, ctx), null, 2);
      }
    } catch {
      // Fall back to direct string redaction when text is not valid JSON.
    }
  }
  return redactHostPath(text, ctx);
}

function redactServerToolResult(
  result: McpToolCallResult,
  ctx: McpRuntimeContext,
): McpToolCallResult {
  return {
    ...result,
    content: result.content.map((item) => {
      if (item.type === 'text' && typeof item.text === 'string') {
        return {
          ...item,
          text: redactServerTextPayload(item.text, ctx),
        };
      }
      const anyItem = item as unknown as Record<string, unknown>;
      if (anyItem['type'] === 'resource_link') {
        return {
          ...anyItem,
          ...(typeof anyItem['uri'] === 'string'
            ? { uri: redactHostPath(anyItem['uri'], ctx) }
            : {}),
          ...(typeof anyItem['name'] === 'string'
            ? { name: redactHostPath(anyItem['name'], ctx) }
            : {}),
          ...(typeof anyItem['description'] === 'string'
            ? { description: redactHostPath(anyItem['description'], ctx) }
            : {}),
        } as unknown as typeof item;
      }
      return item;
    }),
    ...(result.structuredContent === undefined
      ? {}
      : { structuredContent: redactServerJsonValue(result.structuredContent, ctx) }),
  };
}

export async function callMcpTool(
  ctx: McpRuntimeContext,
  name: string,
  rawArgs: unknown,
): Promise<McpToolCallResult> {
  if (rawArgs !== undefined && !isRecord(rawArgs)) {
    return errorResult('工具参数必须是 JSON 对象');
  }
  const args = rawArgs ?? {};
  const handler = HANDLER_BY_NAME.get(name);
  if (handler === undefined) {
    return errorResult(`未知工具：${name}`);
  }
  if (isServerMode(ctx)) {
    const rootGuard = assertNoServerRootOverride(ctx, args);
    if (rootGuard !== null) {
      return redactServerToolResult(rootGuard, ctx);
    }
  }
  const result = await handler(ctx, args);
  return isServerMode(ctx) ? redactServerToolResult(result, ctx) : result;
}
