/**
 * `psb mcp` 的只读资源（Resources）注册与读取器（ADR-0103 / D-304；ADR-0110 / ADR-0112 扩展）。
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  SITE_BUTTON_KIT_IDS,
  SITE_FONT_PAIR_IDS,
  SITE_PALETTE_IDS,
  SITE_RADIUS_TIER_IDS,
  SITE_SCALE_PRESET_IDS,
} from '@psb/core-schema';
import {
  buildHeuristicTasteProfile,
  listPrototypes,
  readTasteProfile,
  type AiFocusSelection,
} from '@psb/project-io';
import { buildThemeTokensSnapshot } from '@psb/templates';

import { getCatalogTaxonomy, loadAllCatalogSummaries } from './catalog.js';
import { callMcpTool, type McpRuntimeContext } from './tools.js';
import { isServerMode, readSiteSnapshot, redactHostPath } from './tools/shared.js';

const AI_FOCUS_DEFAULT_STALE_MS = 2 * 60 * 60 * 1000;

export interface McpResourceDefinition {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface McpResourceContent {
  readonly uri: string;
  readonly mimeType: string;
  readonly text: string;
}

export const MCP_RESOURCES: readonly McpResourceDefinition[] = [
  {
    uri: 'psb://site/overview',
    name: '当前摄影站点概览',
    description: '实时读取当前站点的基本配置、页面清单、合集结构、计数与检查摘要。',
    mimeType: 'application/json',
  },
  {
    uri: 'psb://catalog/official-blocks',
    name: '官方板块目录索引',
    description: '汇总全部已准入官方风格族（597 块）及站点私有 blocks/ 板块的分类与 id 索引。',
    mimeType: 'application/json',
  },
  {
    uri: 'psb://site/theme-options',
    name: '全站 5 项主题可选值',
    description: '列出色盘、字体搭配、圆角档位、40 套按钮套件与字号比例的合法取值表。',
    mimeType: 'application/json',
  },
  {
    uri: 'psb://catalog/taxonomy',
    name: 'L0 官方板块分类树',
    description: '紧凑输出已准入官方风格族与 23 个板块品类的数量分布，用于快速意图筛选。',
    mimeType: 'application/json',
  },
  {
    uri: 'psb://site/theme-tokens',
    name: '当前站点 --psb-* 主题令牌快照',
    description: '只读导出当前站点生效的 --psb-* CSS 变量、字体搭配与排版断点常量。',
    mimeType: 'application/json',
  },
  {
    uri: 'psb://site/taste-profile',
    name: '摄影师站风偏好（TASTE.md）',
    description: '读取 .studio/TASTE.md 站风偏好配置；未配置时返回基于站点现状的确定性启发式草稿。',
    mimeType: 'application/json',
  },
  {
    uri: 'psb://studio/selection',
    name: '工作台当前焦点选中对象',
    description:
      '读取 .studio/ai-focus.json 记录的工作台当前焦点（超过 2 小时自动标记 stale: true）。',
    mimeType: 'application/json',
  },
  {
    uri: 'ui://light-studio/prototype-lab',
    name: 'Light Studio 交互原型工坊视图',
    description:
      'MCP Apps HTML 描述符：供支持 MCP Apps 的宿主渲染同源原型工坊容器与当前原型列表（ADR-0113）。',
    mimeType: 'text/html; charset=utf-8',
  },
];

export async function readMcpResource(
  ctx: McpRuntimeContext,
  uri: string,
): Promise<
  | { readonly ok: true; readonly contents: readonly McpResourceContent[] }
  | { readonly ok: false; readonly message: string }
> {
  const raw = await readMcpResourceInner(ctx, uri);
  if (!isServerMode(ctx)) {
    return raw;
  }
  if (!raw.ok) {
    return { ok: false, message: redactHostPath(raw.message, ctx) };
  }
  return {
    ok: true,
    contents: raw.contents.map((item) => ({
      ...item,
      text: redactHostPath(item.text, ctx),
    })),
  };
}

async function readMcpResourceInner(
  ctx: McpRuntimeContext,
  uri: string,
): Promise<
  | { readonly ok: true; readonly contents: readonly McpResourceContent[] }
  | { readonly ok: false; readonly message: string }
> {
  switch (uri) {
    case 'psb://site/overview': {
      const result = await callMcpTool(ctx, 'psb_site_overview', {});
      const text = result.content[0]?.text ?? '{}';
      return {
        ok: true,
        contents: [{ uri, mimeType: 'application/json', text }],
      };
    }
    case 'psb://catalog/official-blocks': {
      const loaded = await loadAllCatalogSummaries({ root: ctx.root, deps: ctx.deps });
      const summary = {
        families: loaded.families,
        officialCount: loaded.officialCount,
        projectCount: loaded.projectCount,
        blocks: loaded.blocks.map((block) => ({
          origin: block.origin,
          familyId: block.family?.id ?? null,
          blockId: block.blockId,
          version: block.version,
          category: block.category,
          pageKinds: block.pageKinds,
          name: block.name,
          variants: block.variants.map((variant) => variant.id),
        })),
      };
      return {
        ok: true,
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(summary, null, 2) }],
      };
    }
    case 'psb://site/theme-options': {
      const options = {
        palette: SITE_PALETTE_IDS,
        fontPair: SITE_FONT_PAIR_IDS,
        radiusTier: SITE_RADIUS_TIER_IDS,
        buttonKit: SITE_BUTTON_KIT_IDS,
        scalePreset: SITE_SCALE_PRESET_IDS,
      };
      return {
        ok: true,
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(options, null, 2) }],
      };
    }
    case 'psb://catalog/taxonomy': {
      const taxonomy = getCatalogTaxonomy();
      return {
        ok: true,
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(taxonomy) }],
      };
    }
    case 'psb://site/theme-tokens': {
      const snap = await readSiteSnapshot(ctx.root);
      const theme = snap.ok && 'theme' in snap.project.site ? snap.project.site.theme : undefined;
      const snapshot = buildThemeTokensSnapshot(theme);
      return {
        ok: true,
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(snapshot, null, 2) }],
      };
    }
    case 'psb://site/taste-profile': {
      const stored = await readTasteProfile(ctx.root);
      if (stored !== null) {
        return {
          ok: true,
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(stored, null, 2) }],
        };
      }
      const snap = await readSiteSnapshot(ctx.root);
      const heuristic = buildHeuristicTasteProfile({
        project: snap.ok ? snap.project : null,
        works: snap.ok ? snap.works : [],
        collections: snap.ok ? snap.collections : [],
        now: ctx.deps.now,
      });
      return {
        ok: true,
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(heuristic, null, 2) }],
      };
    }
    case 'psb://studio/selection': {
      const focusPath = join(ctx.root, '.studio', 'ai-focus.json');
      let selection: AiFocusSelection | null = null;
      let stale = false;
      try {
        const raw = await readFile(focusPath, 'utf8');
        const parsed = JSON.parse(raw.replace(/^\uFEFF/u, '')) as unknown;
        if (
          typeof parsed === 'object' &&
          parsed !== null &&
          !Array.isArray(parsed) &&
          (parsed as { version?: unknown }).version === 1 &&
          typeof (parsed as { updatedAt?: unknown }).updatedAt === 'string' &&
          typeof (parsed as { targetKind?: unknown }).targetKind === 'string'
        ) {
          selection = parsed as AiFocusSelection;
          const updatedMs = Date.parse(selection.updatedAt);
          const maxAgeMs =
            typeof selection.staleAfterMs === 'number' && selection.staleAfterMs > 0
              ? selection.staleAfterMs
              : AI_FOCUS_DEFAULT_STALE_MS;
          stale = Number.isNaN(updatedMs) || ctx.deps.now().getTime() - updatedMs > maxAgeMs;
        }
      } catch {
        selection = null;
      }
      return {
        ok: true,
        contents: [
          {
            uri,
            mimeType: 'application/json',
            text: JSON.stringify({ selection, stale }, null, 2),
          },
        ],
      };
    }
    case 'ui://light-studio/prototype-lab': {
      const prototypes = await listPrototypes(ctx.root);
      const snap = await readSiteSnapshot(ctx.root);
      const theme = snap.ok && 'theme' in snap.project.site ? snap.project.site.theme : undefined;
      const themeSnapshot = buildThemeTokensSnapshot(theme);
      const varsCss = Object.entries(themeSnapshot.cssVariables)
        .map(([k, v]) => `${k}: ${v};`)
        .join(' ');
      const escapeHtml = (text: string): string =>
        text
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
          .replaceAll("'", '&#39;');
      const itemsHtml =
        prototypes.length === 0
          ? '<li class="empty">暂无原型草案</li>'
          : prototypes
              .map(
                (p) =>
                  `<li data-proto-id="${escapeHtml(p.id)}" data-status="${escapeHtml(p.status)}">` +
                  `<strong>${escapeHtml(p.title)}</strong> ` +
                  `<span>${escapeHtml(p.id)}</span> ` +
                  `<em>${escapeHtml(p.status)}</em>` +
                  `</li>`,
              )
              .join('\n');
      const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Light Studio 交互原型工坊</title>
<style>
  :root { ${varsCss} }
  body { margin: 0; padding: 16px; font-family: system-ui, sans-serif; background: var(--psb-bg, #11141a); color: var(--psb-fg, #f4f5f7); }
  h1 { font-size: 16px; margin: 0 0 12px; }
  ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
  li { padding: 10px 12px; border: 1px solid rgba(255,255,255,0.12); border-radius: 6px; display: flex; gap: 12px; align-items: center; }
  em { margin-left: auto; font-style: normal; opacity: 0.75; }
</style>
</head>
<body>
  <main data-mcp-app="ui://light-studio/prototype-lab">
    <h1>交互原型工坊</h1>
    <ul>
      ${itemsHtml}
    </ul>
  </main>
</body>
</html>`;
      return {
        ok: true,
        contents: [{ uri, mimeType: 'text/html; charset=utf-8', text: html }],
      };
    }
    default:
      return { ok: false, message: `未知资源 URI：${uri}` };
  }
}
