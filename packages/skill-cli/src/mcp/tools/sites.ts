/**
 * `psb mcp` 站点概览与检查域工具集（Track 1B 扩展）。
 */

import type { Diagnostic } from '@psb/core-schema';
import { readLockInfo } from '@psb/project-io';

import { runCheck } from '../../commands/check.js';
import { toLockSnapshot } from '../../lock.js';
import {
  errorResult,
  extractCheckSummary,
  formatDiagnosticList,
  isRecord,
  makeCommandContext,
  makeGlobalArgs,
  okResult,
  pageAddressesOf,
  readSiteSnapshot,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

async function handleSiteOverview(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取站点项目', snap.failure);
  }
  const lockInfo = await readLockInfo(root);
  const cmdCtx = makeCommandContext(root, ctx.deps);
  const checkOutcome = await runCheck(cmdCtx, {
    global: makeGlobalArgs(root, true),
    check: { levels: ['save', 'relation', 'source'], only: [], assertWritable: false },
  });

  const checkSummary = extractCheckSummary(checkOutcome);
  const project = snap.project;

  return okResult({
    root,
    schemaVersion: project.schemaVersion,
    kind: snap.kind,
    site: project.site,
    settings: project.settings,
    counts: {
      assets: snap.assets.length,
      works: snap.works.length,
      collections: snap.collections.length,
      pages: snap.pages.length,
    },
    pages: snap.pages.map((page) => ({
      id: page.id,
      kind: page.kind,
      title: page.title,
      inNavigation: project.navigation.some((item) => item.pageId === page.id),
      withdrawn: page.withdrawn,
      blockCount: 'layout' in page ? page.layout.blocks.length : page.modules.length,
      addresses: pageAddressesOf(project.addresses, page.id),
    })),
    collections: snap.collections.map((col) => ({
      id: col.id,
      name: col.name,
      parentId: col.parentId,
      workCount: col.workIds.length,
      withdrawn: col.withdrawn,
    })),
    lock: lockInfo.ok && lockInfo.value !== null ? toLockSnapshot(lockInfo.value) : null,
    readIssues: snap.issues,
    checkSummary,
  });
}

async function handleRunCheck(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const level = args['level'] === 'publish' ? 'publish' : 'save';
  const locale = typeof args['locale'] === 'string' ? args['locale'] : 'zh-CN';
  const cmdCtx = makeCommandContext(root, ctx.deps);
  const outcome = await runCheck(cmdCtx, {
    global: makeGlobalArgs(root, true),
    check: {
      levels: level === 'publish' ? ['publish'] : ['save', 'relation', 'source'],
      only: [],
      assertWritable: false,
    },
  });

  if (outcome.kind === 'none' && isRecord(outcome.value)) {
    const diagnostics = (outcome.value['diagnostics'] as readonly Diagnostic[] | undefined) ?? [];
    return okResult({
      passed: true,
      level: outcome.value['level'],
      counts: outcome.value['counts'],
      writable: outcome.value['writable'],
      artifactPresent: outcome.value['artifactPresent'],
      diagnostics: formatDiagnosticList(diagnostics, locale),
    });
  }

  if (outcome.failure?.errorKind === 'diagnostics') {
    const value = isRecord(outcome.failure.value) ? outcome.failure.value : undefined;
    return okResult({
      passed: false,
      level: value?.['level'] ?? [level],
      counts: value?.['counts'] ?? null,
      writable: value?.['writable'] ?? null,
      artifactPresent: value?.['artifactPresent'] ?? null,
      diagnostics: formatDiagnosticList(outcome.failure.diagnostics ?? [], locale),
    });
  }

  return errorResult('运行检查失败', outcome.failure);
}

export const SITES_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_site_overview',
      description:
        '只读获取当前摄影站点的完整概览：站点名称、作者、语言列表、风格族与主题 5 项、页面清单、合集结构、作品/素材数量、锁状态与最新只读检查摘要。',
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string', description: '可选：覆盖当前站点根目录绝对路径。' },
        },
        additionalProperties: false,
      },
    },
    handler: handleSiteOverview,
  },
  {
    definition: {
      name: 'psb_run_check',
      description:
        '执行只读全站检查（save 日常保存级或 publish 发布前严格级），不写盘不取锁，返回人类可读的问题摘要、诊断 code 与可写状态。',
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          level: { type: 'string', enum: ['save', 'publish'], default: 'save' },
          locale: {
            type: 'string',
            description: '返回诊断解释的语言（zh-CN / zh-TW / en / ja）。',
          },
        },
        additionalProperties: false,
      },
    },
    handler: handleRunCheck,
  },
];
