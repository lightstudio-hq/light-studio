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
  errorResult,
  isRecord,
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

const HANDLER_BY_NAME = new Map<string, McpToolHandler>(
  ORDERED_ENTRIES.map((entry) => [entry.definition.name, entry.handler]),
);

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
  return handler(ctx, args);
}
