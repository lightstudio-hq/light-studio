/**
 * `psb mcp` 板块目录检索与自定义板块域工具集（Track 1E / Track 2A 扩展）。
 */

import { PageKindSchema, type PageKind } from '@psb/core-schema';

import { searchBlocksCatalog } from '../catalog.js';
import {
  effectiveDeps,
  errorResult,
  okResult,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

async function handleSearchBlocksCatalog(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  let pageKind: PageKind | undefined;
  if (args['pageKind'] !== undefined) {
    const parsed = PageKindSchema.safeParse(args['pageKind']);
    if (!parsed.success) {
      return errorResult(`无效的 pageKind：${JSON.stringify(args['pageKind'])}`);
    }
    pageKind = parsed.data;
  }

  const originRaw = args['origin'];
  const origin =
    originRaw === 'design' || originRaw === 'project' || originRaw === 'all' ? originRaw : 'all';

  const result = await searchBlocksCatalog({
    root,
    deps: effectiveDeps(ctx.deps),
    ...(typeof args['query'] === 'string' ? { query: args['query'] } : {}),
    ...(pageKind === undefined ? {} : { pageKind }),
    ...(typeof args['category'] === 'string' ? { category: args['category'] } : {}),
    ...(typeof args['familyId'] === 'string' ? { familyId: args['familyId'] } : {}),
    origin,
    ...(typeof args['limit'] === 'number' ? { limit: args['limit'] } : {}),
  });

  return okResult(result);
}

export const BLOCKS_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_search_blocks_catalog',
      description:
        '搜索官方风格族（swiss-editorial / soft-minimal 共 597 块）与站点私有自定义板块（blocks/），返回适用页面类型、变体清单、默认参数与内容输入槽说明。',
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          query: { type: 'string', description: '按名称、说明或 id 关键词搜索。' },
          pageKind: {
            type: 'string',
            enum: ['home', 'gallery', 'about', 'detail-preset', 'custom'],
            description: '按适用的页面类型过滤。',
          },
          category: { type: 'string', description: '按板块品类过滤（如 hero、gallery、about）。' },
          familyId: {
            type: 'string',
            description: '按风格族过滤（swiss-editorial / soft-minimal）。',
          },
          origin: { type: 'string', enum: ['all', 'design', 'project'] },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
        additionalProperties: false,
      },
    },
    handler: handleSearchBlocksCatalog,
  },
];
