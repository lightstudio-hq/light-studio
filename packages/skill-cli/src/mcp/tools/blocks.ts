/**
 * `psb mcp` 四层渐进板块发现（L0–L2）与自定义板块审计工具集（Track 1E）。
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { PageKindSchema, type PageKind } from '@psb/core-schema';
import { createProjectBlocksReader } from '@psb/project-io';
import {
  inspectCssScope,
  loadProjectBlock,
  loadProjectBlocksCatalog,
  validateCustomBlockScript,
} from '@psb/templates';

import { collectOfficialBlockIds } from '../../block-source.js';
import {
  discoverBlocks,
  inspectBlockDetail,
  resolveProductionStyleFamilyRoots,
  searchBlocksCatalog,
} from '../catalog.js';
import {
  effectiveDeps,
  errorResult,
  okResult,
  richOkResult,
  targetRootOf,
  type McpRichContentItem,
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

async function handleDiscoverBlocks(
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

  const orientationRaw = args['orientation'];
  const orientation =
    orientationRaw === 'any' ||
    orientationRaw === 'landscape' ||
    orientationRaw === 'portrait' ||
    orientationRaw === 'square' ||
    orientationRaw === 'wide'
      ? orientationRaw
      : undefined;

  const densityRaw = args['density'];
  const density =
    densityRaw === 'airy' || densityRaw === 'balanced' || densityRaw === 'dense'
      ? densityRaw
      : undefined;

  const originRaw = args['origin'];
  const origin =
    originRaw === 'design' || originRaw === 'project' || originRaw === 'all' ? originRaw : 'all';

  const result = await discoverBlocks({
    root,
    deps: effectiveDeps(ctx.deps),
    ...(typeof args['query'] === 'string' ? { query: args['query'] } : {}),
    ...(pageKind === undefined ? {} : { pageKind }),
    ...(typeof args['category'] === 'string' ? { category: args['category'] } : {}),
    ...(typeof args['familyId'] === 'string' ? { familyId: args['familyId'] } : {}),
    ...(typeof args['photoCount'] === 'number' ? { photoCount: args['photoCount'] } : {}),
    ...(orientation === undefined ? {} : { orientation }),
    ...(density === undefined ? {} : { density }),
    ...(typeof args['mood'] === 'string' ? { mood: args['mood'] } : {}),
    origin,
    ...(typeof args['limit'] === 'number' ? { limit: args['limit'] } : {}),
  });

  const payload = {
    totalOfficialBlocks: result.totalOfficialBlocks,
    matchedCount: result.matchedCount,
    returnedCount: result.items.length,
    items: result.items,
  };

  return richOkResult(
    [
      { type: 'text', text: JSON.stringify(payload, null, 2) },
      {
        type: 'resource_link',
        uri: 'psb://catalog/taxonomy',
        name: 'L0 官方板块分类树',
        description: '查看完整 23 个板块品类与数量统计',
        mimeType: 'application/json',
      },
      {
        type: 'resource_link',
        uri: 'psb://catalog/official-blocks',
        name: '官方板块目录索引',
        description: '查看全部官方及站点私有板块完整清单',
        mimeType: 'application/json',
      },
    ],
    payload,
  );
}

async function handleInspectBlock(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const blockId = typeof args['blockId'] === 'string' ? args['blockId'].trim() : '';
  if (blockId === '') {
    return errorResult('psb_inspect_block 必须提供 blockId');
  }

  const originRaw = args['origin'];
  const origin = originRaw === 'design' || originRaw === 'project' ? originRaw : undefined;

  const detail = await inspectBlockDetail({
    root,
    deps: effectiveDeps(ctx.deps),
    blockId,
    ...(typeof args['familyId'] === 'string' && args['familyId'].trim() !== ''
      ? { familyId: args['familyId'].trim() }
      : {}),
    ...(typeof args['version'] === 'string' && args['version'].trim() !== ''
      ? { version: args['version'].trim() }
      : {}),
    ...(typeof args['variantId'] === 'string' && args['variantId'].trim() !== ''
      ? { variantId: args['variantId'].trim() }
      : {}),
    ...(origin === undefined ? {} : { origin }),
  });

  if (detail === null) {
    return errorResult(`未找到目标板块：${blockId}`);
  }

  const summary = {
    origin: detail.origin,
    family: detail.family,
    manifest: {
      id: detail.manifest.id,
      version: detail.manifest.version,
      styleFamilyId: detail.manifest.styleFamilyId,
      familyVersion: detail.manifest.familyVersion,
      category: detail.manifest.category,
      name: detail.manifest.name,
      ...(detail.manifest.description === undefined
        ? {}
        : { description: detail.manifest.description }),
      pageKinds: detail.manifest.pageKinds,
      inputs: detail.manifest.inputs,
    },
    variants: detail.variants,
    previewTones: [
      ...(detail.previews.darkWebpBase64 === undefined ? [] : ['dark']),
      ...(detail.previews.lightWebpBase64 === undefined ? [] : ['light']),
    ],
  };

  const content: McpRichContentItem[] = [{ type: 'text', text: JSON.stringify(summary, null, 2) }];
  if (detail.previews.darkWebpBase64 !== undefined) {
    content.push({
      type: 'image',
      data: detail.previews.darkWebpBase64,
      mimeType: 'image/webp',
    });
  }
  if (detail.previews.lightWebpBase64 !== undefined) {
    content.push({
      type: 'image',
      data: detail.previews.lightWebpBase64,
      mimeType: 'image/webp',
    });
  }

  return richOkResult(content, summary);
}

function decodeUtf8OrNull(bytes: Uint8Array | null): string | null {
  if (bytes === null) {
    return null;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function handleCustomBlockStudio(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const action = args['action'];
  if (action !== 'list' && action !== 'read' && action !== 'audit') {
    return errorResult('action 必须是 list | read | audit');
  }

  const deps = effectiveDeps(ctx.deps);
  const familyRoots = resolveProductionStyleFamilyRoots(deps);
  const officialBlockIds = await collectOfficialBlockIds(familyRoots);

  if (action === 'list') {
    if (!existsSync(join(root, 'blocks'))) {
      return okResult({ root, blocks: [], diagnostics: [] });
    }
    const reader = createProjectBlocksReader(root);
    const catalog = await loadProjectBlocksCatalog(reader, { officialBlockIds });
    return okResult({
      root,
      blocks: catalog.blocks.map((b) => ({
        blockId: b.blockId,
        version: b.version,
        digest: b.digest,
        category: b.manifest.category,
        pageKinds: b.manifest.pageKinds,
        name: b.manifest.name,
        hasScript: b.hasScript,
        variants: b.manifest.variants.map((v) => v.id),
      })),
      diagnostics: catalog.diagnostics,
    });
  }

  const inlineCss = typeof args['css'] === 'string' ? args['css'] : undefined;
  const inlineScript = typeof args['script'] === 'string' ? args['script'] : undefined;

  if (action === 'audit' && (inlineCss !== undefined || inlineScript !== undefined)) {
    const cssAudit =
      inlineCss === undefined ? null : inspectCssScope(inlineCss, { allowFontFace: false });
    const scriptAudit = inlineScript === undefined ? null : validateCustomBlockScript(inlineScript);

    const passed = (cssAudit === null || cssAudit.ok) && (scriptAudit === null || scriptAudit.ok);

    return okResult({
      mode: 'inline-audit',
      passed,
      cssAudit:
        cssAudit === null
          ? null
          : {
              ok: cssAudit.ok,
              diagnostics: cssAudit.diagnostics,
            },
      scriptAudit:
        scriptAudit === null
          ? null
          : {
              ok: scriptAudit.ok,
              violations: scriptAudit.ok ? [] : scriptAudit.violations,
            },
    });
  }

  const blockId = typeof args['blockId'] === 'string' ? args['blockId'].trim() : '';
  if (blockId === '') {
    return errorResult(`${action} 操作必须提供 blockId`);
  }

  if (!existsSync(join(root, 'blocks'))) {
    return errorResult(`站点缺少 blocks/ 目录：${root}`);
  }

  const reader = createProjectBlocksReader(root);
  let version = typeof args['version'] === 'string' ? args['version'].trim() : '';
  if (version === '') {
    const versions = (await reader.listDir(blockId)) ?? [];
    if (versions.length === 0) {
      return errorResult(`未找到自定义板块目录：blocks/${blockId}`);
    }
    version = versions[0]!;
  }

  const manifestBytes = await reader.readFile(`${blockId}/${version}/block.json`);
  const manifestText = decodeUtf8OrNull(manifestBytes);
  let parsedManifest: Record<string, unknown> | null = null;
  if (manifestText !== null) {
    try {
      parsedManifest = JSON.parse(manifestText.replace(/^\uFEFF/u, '')) as Record<string, unknown>;
    } catch {
      parsedManifest = null;
    }
  }

  const variantId = typeof args['variantId'] === 'string' ? args['variantId'].trim() : undefined;
  const loaded = await loadProjectBlock(
    reader,
    {
      blockId,
      version,
      ...(variantId === undefined ? {} : { variantId }),
    },
    { officialBlockIds },
  );

  let htmlPath = 'index.html';
  let cssPath = 'style.css';
  let scriptPath: string | undefined = 'script.mjs';

  if (parsedManifest !== null && Array.isArray(parsedManifest['variants'])) {
    const variants = parsedManifest['variants'] as Array<Record<string, unknown>>;
    const chosenVariant =
      (variantId === undefined ? variants[0] : variants.find((v) => v['id'] === variantId)) ??
      variants[0];
    const files = chosenVariant?.['files'] as Record<string, { path?: string }> | undefined;
    if (typeof files?.['html']?.path === 'string') htmlPath = files['html'].path;
    if (typeof files?.['css']?.path === 'string') cssPath = files['css'].path;
    scriptPath = typeof files?.['script']?.path === 'string' ? files['script'].path : undefined;
  }

  const htmlText = decodeUtf8OrNull(await reader.readFile(`${blockId}/${version}/${htmlPath}`));
  const cssText = decodeUtf8OrNull(await reader.readFile(`${blockId}/${version}/${cssPath}`));
  const scriptText =
    scriptPath === undefined
      ? null
      : decodeUtf8OrNull(await reader.readFile(`${blockId}/${version}/${scriptPath}`));

  if (action === 'read') {
    return okResult({
      blockId,
      version,
      loadOk: loaded.ok,
      diagnostics: loaded.ok ? [] : loaded.diagnostics,
      manifest: loaded.ok ? loaded.value.bundle.manifest : parsedManifest,
      files: {
        html: htmlText,
        css: cssText,
        ...(scriptText === null ? {} : { script: scriptText }),
      },
    });
  }

  const cssAudit = cssText === null ? null : inspectCssScope(cssText, { allowFontFace: false });
  const scriptAudit = scriptText === null ? null : validateCustomBlockScript(scriptText);

  const passed =
    loaded.ok && (cssAudit === null || cssAudit.ok) && (scriptAudit === null || scriptAudit.ok);

  return okResult({
    mode: 'block-audit',
    blockId,
    version,
    passed,
    manifestDiagnostics: loaded.ok ? [] : loaded.diagnostics,
    cssAudit:
      cssAudit === null
        ? null
        : {
            ok: cssAudit.ok,
            diagnostics: cssAudit.diagnostics,
          },
    scriptAudit:
      scriptAudit === null
        ? null
        : {
            ok: scriptAudit.ok,
            violations: scriptAudit.ok ? [] : scriptAudit.violations,
          },
  });
}

export const BLOCKS_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_search_blocks_catalog',
      description:
        '搜索官方风格族（swiss-editorial / soft-minimal 共 597 块）与站点私有自定义板块（blocks/），返回适用页面类型、变体清单、默认参数与内容输入槽说明。',
      annotations: {
        title: '搜索板块目录',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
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
  {
    definition: {
      name: 'psb_discover_blocks',
      description:
        'L1 四层渐进板块发现：按页面类型、品类、风格族、照片数量、画幅倾向、留白密度与气质筛选静态索引，仅返回最匹配的 5–8 张轻量候选卡及目录资源链接。',
      annotations: {
        title: 'L1 意图发现板块',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          query: { type: 'string' },
          pageKind: {
            type: 'string',
            enum: ['home', 'gallery', 'about', 'detail-preset', 'custom'],
          },
          category: { type: 'string' },
          familyId: { type: 'string' },
          photoCount: { type: 'integer', minimum: 0 },
          orientation: {
            type: 'string',
            enum: ['any', 'landscape', 'portrait', 'square', 'wide'],
          },
          density: { type: 'string', enum: ['airy', 'balanced', 'dense'] },
          mood: { type: 'string' },
          origin: { type: 'string', enum: ['all', 'design', 'project'] },
          limit: { type: 'integer', minimum: 1, maximum: 8 },
        },
        additionalProperties: false,
      },
    },
    handler: handleDiscoverBlocks,
  },
  {
    definition: {
      name: 'psb_inspect_block',
      description:
        'L2 精确检查单个板块：返回完整变体列表、paramsSchema 默认值与约束、输入槽定义、contentRequirements，以及 640px 深色与浅色双底色 WebP 预览图。',
      annotations: {
        title: 'L2 检查板块契约与预览图',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        required: ['blockId'],
        properties: {
          root: { type: 'string' },
          blockId: { type: 'string' },
          familyId: { type: 'string' },
          version: { type: 'string' },
          variantId: { type: 'string' },
          origin: { type: 'string', enum: ['design', 'project'] },
        },
        additionalProperties: false,
      },
    },
    handler: handleInspectBlock,
  },
  {
    definition: {
      name: 'psb_custom_block_studio',
      description:
        '站点私有自定义板块（blocks/）Wave 1 只读工作台与静态安全审计：支持 list / read / audit，对 script.mjs 与 style.css（@import、@font-face、position: fixed、解析错误）返回精确 1-based 行号与列号。',
      annotations: {
        title: '自定义板块只读与安全审计',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          root: { type: 'string' },
          action: { type: 'string', enum: ['list', 'read', 'audit'] },
          blockId: { type: 'string' },
          version: { type: 'string' },
          variantId: { type: 'string' },
          css: { type: 'string', description: 'audit 模式可直接传入待检查 CSS 文本。' },
          script: { type: 'string', description: 'audit 模式可直接传入待检查 script.mjs 文本。' },
        },
        additionalProperties: false,
      },
    },
    handler: handleCustomBlockStudio,
  },
];
