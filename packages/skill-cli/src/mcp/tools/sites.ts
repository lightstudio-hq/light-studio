/**
 * `psb mcp` 站点概览与检查域工具集（Track 1B 扩展）。
 */

import { resolve } from 'node:path';

import type { Diagnostic } from '@psb/core-schema';
import {
  isProjectRoot,
  readActiveSitePointer,
  readKnownSites,
  readLockInfo,
  upsertKnownSite,
  writeActiveSitePointer,
} from '@psb/project-io';

import { runCheck } from '../../commands/check.js';
import { toLockSnapshot } from '../../lock.js';
import {
  assertNoServerRootOverride,
  errorResult,
  extractCheckSummary,
  formatDiagnosticList,
  isRecord,
  isServerMode,
  makeCommandContext,
  makeGlobalArgs,
  okResult,
  pageAddressesOf,
  readSiteSnapshot,
  redactHostPath,
  redactLockForScope,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

function redactServerValue(value: unknown, ctx: McpRuntimeContext): unknown {
  if (!isServerMode(ctx) || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactHostPath(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactServerValue(item, ctx));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactServerValue(v, ctx);
    }
    return out;
  }
  return value;
}

async function handleSiteOverview(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取站点项目', redactServerValue(snap.failure, ctx));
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
    root: isServerMode(ctx) ? '.' : root,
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
    lock:
      lockInfo.ok && lockInfo.value !== null
        ? redactLockForScope(toLockSnapshot(lockInfo.value), ctx)
        : null,
    readIssues: redactServerValue(snap.issues, ctx),
    checkSummary: redactServerValue(checkSummary, ctx),
  });
}

async function handleRunCheck(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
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
      diagnostics: redactServerValue(formatDiagnosticList(diagnostics, locale), ctx),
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
      diagnostics: redactServerValue(
        formatDiagnosticList(outcome.failure.diagnostics ?? [], locale),
        ctx,
      ),
    });
  }

  return errorResult('运行检查失败', redactServerValue(outcome.failure, ctx));
}

async function handleListSites(ctx: McpRuntimeContext): Promise<McpToolCallResult> {
  if (isServerMode(ctx)) {
    return errorResult('服务端模式已禁用多站点枚举与切换');
  }
  const pointerOpts = { env: ctx.deps.env, now: ctx.deps.now };
  const [pointer, store] = await Promise.all([
    readActiveSitePointer(pointerOpts),
    readKnownSites(pointerOpts),
  ]);
  const sites = await Promise.all(
    store.sites.map(async (entry) => ({
      ...entry,
      exists: await isProjectRoot(entry.root),
    })),
  );
  return okResult({
    activeRoot: ctx.root,
    pointer,
    sites,
  });
}

async function handleSwitchSite(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  if (isServerMode(ctx)) {
    return errorResult('服务端模式已禁用多站点枚举与切换');
  }
  const rawRoot = args['root'];
  if (typeof rawRoot !== 'string' || rawRoot.trim().length === 0) {
    return errorResult('请提供有效的目标站点根目录路径 root');
  }
  const targetRoot = resolve(ctx.deps.cwd, rawRoot.trim());
  if (ctx.sessionId !== undefined) {
    const lockedRoot = resolve(ctx.sessionRoot ?? ctx.root);
    const lockInfo = await readLockInfo(lockedRoot);
    const lockStillMine =
      lockInfo.ok &&
      lockInfo.value !== null &&
      lockInfo.value.mode === 'session' &&
      lockInfo.value.sessionId === ctx.sessionId;
    if (lockStillMine && targetRoot !== lockedRoot) {
      return errorResult(
        '当前站点仍有未结束的 AI 协作会话锁，请先调用 psb_session_control(action="end") 结束当前会话后再切换站点',
        { activeRoot: lockedRoot, sessionId: ctx.sessionId },
      );
    }
    if (!lockStillMine) {
      delete ctx.sessionId;
      delete ctx.sessionRoot;
    }
  }
  if (!(await isProjectRoot(targetRoot))) {
    return errorResult('目标目录不是有效的摄影站点项目（缺少 project.json）', {
      root: targetRoot,
    });
  }
  const snap = await readSiteSnapshot(targetRoot);
  if (!snap.ok) {
    return errorResult('无法读取目标站点项目', snap.failure);
  }
  try {
    (ctx as { root: string }).root = targetRoot;
  } catch {
    // 若调用方传入了冻结上下文，仍同步更新用户级指针并返回目标摘要。
  }
  const pointerOpts = { env: ctx.deps.env, now: ctx.deps.now };
  const pointer = await writeActiveSitePointer(
    {
      root: targetRoot,
      siteName: snap.project.site.name,
      updatedBy: 'mcp',
      pid: process.pid,
    },
    pointerOpts,
  );
  await upsertKnownSite(
    {
      root: targetRoot,
      siteName: snap.project.site.name,
      schemaVersion: snap.project.schemaVersion,
    },
    pointerOpts,
  );
  return okResult({
    switched: true,
    root: targetRoot,
    siteName: snap.project.site.name,
    schemaVersion: snap.project.schemaVersion,
    kind: snap.kind,
    pointer,
    counts: {
      assets: snap.assets.length,
      works: snap.works.length,
      collections: snap.collections.length,
      pages: snap.pages.length,
    },
  });
}

export const SITES_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_site_overview',
      description:
        '只读获取当前摄影站点的完整概览：站点名称、作者、语言列表、风格族与主题 5 项、页面清单、合集结构、作品/素材数量、锁状态与最新只读检查摘要。',
      annotations: {
        title: '站点全览',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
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
      annotations: {
        title: '站点只读检查',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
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
  {
    definition: {
      name: 'psb_list_sites',
      description: '只读列出本机已知摄影站点历史清单、当前活跃站点指针及有效状态。',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      annotations: {
        title: '列出已知站点',
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    handler: handleListSites,
  },
  {
    definition: {
      name: 'psb_switch_site',
      description: '校验目标目录为合法摄影站点后，切换当前 MCP 会话活跃站点并同步用户级指针。',
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string', description: '目标摄影站点根目录绝对路径。' },
        },
        required: ['root'],
        additionalProperties: false,
      },
      annotations: {
        title: '切换活跃站点',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    handler: handleSwitchSite,
  },
];
