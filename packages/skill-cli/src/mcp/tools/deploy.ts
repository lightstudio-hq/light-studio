/**
 * `psb mcp` 构建、发布、部署体检与上线档案域工具集（Track 2C 扩展）。
 */

import { isProjectRoot, readAiPolicy } from '@psb/project-io';

import { DEPLOY_CHECK_PLATFORMS, type DeployCheckPlatform } from '../../args.js';
import { runBuild } from '../../commands/build.js';
import { runCheck } from '../../commands/check.js';
import { DEFAULT_LIVE_PROBE_TIMEOUT_MS, runDeployCheck } from '../../commands/deploy-check.js';
import { runExport } from '../../commands/export.js';
import { runPublish } from '../../commands/publish.js';
import {
  DEPLOY_PLATFORMS,
  DEPLOY_VERIFY_STATUSES,
  isDeployPlatform,
  isDeployVerifyStatus,
  readDeployLedger,
  recordDeployLedgerEntry,
  validateDeployLedgerEntryInput,
  type RecordDeployEntryInput,
} from '../../deploy-ledger.js';
import {
  SYNC_PLATFORMS,
  collectDeployReadyBundle,
  computeManagedDiff,
  isSyncPlatform,
  listDeploySnapshots,
  readDeploySnapshot,
  readDeployTargets,
  type DeployDiffSummary,
  type SyncPlatform,
} from '../../deploy-sync/index.js';
import { preconditionError, type CliFailure } from '../../errors.js';
import { classifyWriteIntent, shouldStageProposal, stageProposal } from '../../proposal-engine.js';
import type { CommandOutcome } from '../../types.js';
import {
  assertNoServerRootOverride,
  boundSessionIdForRoot,
  effectiveDeps,
  errorResult,
  isRecord,
  isServerMode,
  makeCommandContext,
  makeGlobalArgs,
  okResult,
  redactHostPath,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

function isBlockingPublishCheckFailure(failure: CliFailure): boolean {
  if (failure.errorKind !== 'diagnostics') {
    return true;
  }
  return (failure.diagnostics ?? []).some((diag) => diag.severity === 'error');
}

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

async function handleBuildOrPublish(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  const mode = args['mode'];
  if (mode !== 'preview' && mode !== 'build' && mode !== 'publish' && mode !== 'export') {
    return errorResult('mode 必须是 preview | build | publish | export');
  }
  if (mode === 'export' && isServerMode(ctx)) {
    return errorResult('服务端模式禁止导出到服务器本地文件系统路径');
  }
  const locales = Array.isArray(args['locales'])
    ? args['locales'].filter((item): item is string => typeof item === 'string')
    : [];
  const allowPartial = args['allowPartial'] === true;
  const noCommit = args['noCommit'] === true;
  const deps = effectiveDeps(ctx.deps);
  const cmdCtx = makeCommandContext(root, deps);
  const global = makeGlobalArgs(root, true, noCommit, boundSessionIdForRoot(ctx, root));

  if (mode === 'export' || mode === 'build' || mode === 'publish') {
    const policyRes = await readAiPolicy(root, deps.now);
    const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';

    if (mode === 'export' && safetyTier === 'staging') {
      return errorResult(
        '全部暂存档位下禁止 AI 直接导出离线压缩包，请在工作台手动导出或调整安全档位',
        {
          errorKind: 'precondition',
          precondition: {
            reason: 'human-approval-required',
            path: '.studio/ai-policy.json',
            safetyTier,
          },
        },
      );
    }

    if (mode === 'build' || mode === 'publish') {
      const intentSize = classifyWriteIntent('publish-site', 1, { subOp: mode });
      if (shouldStageProposal(safetyTier, intentSize)) {
        if (mode === 'publish') {
          const checkOutcome = await runCheck(cmdCtx, {
            global: makeGlobalArgs(root, true, false),
            check: { levels: ['publish'], only: [], assertWritable: false },
          });
          if (
            checkOutcome.failure !== undefined &&
            isBlockingPublishCheckFailure(checkOutcome.failure)
          ) {
            return errorResult('publish 预检未通过', redactServerValue(checkOutcome.failure, ctx));
          }
        }
        const staged = await stageProposal(
          root,
          {
            title: mode === 'publish' ? '正式发布站点产物' : '生成正式静态构建',
            summary: mode === 'publish' ? '待人类确认后执行正式发布' : '待人类确认后执行静态构建',
            items: [
              {
                id: `publish-${deps.newId()}`,
                title: mode === 'publish' ? '正式发布站点产物' : '生成正式静态构建',
                operation: 'publish-site',
                targetKind: 'deploy',
                targetId: mode,
                targetPath: 'dist',
                risk: mode === 'publish' ? 'high' : 'medium',
                patch: { mode, locales, allowPartial, noCommit },
                selectedByDefault: true,
              },
            ],
            safetyTier,
          },
          deps,
        );
        if (!staged.ok) {
          return errorResult('暂存构建发布提案未通过校验', redactServerValue(staged.failure, ctx));
        }
        return okResult({
          staged: true,
          mode,
          safetyTier,
          intentSize,
          proposalId: staged.value.proposal.id,
          proposal: redactServerValue(staged.value.proposal, ctx),
          overlay: staged.value.overlay,
          revision: staged.value.revision,
          event: {
            type: 'proposal.created',
            proposalId: staged.value.proposal.id,
            title: staged.value.proposal.title,
            itemCount: staged.value.proposal.items.length,
          },
        });
      }
    }
  }

  let outcome: CommandOutcome;
  if (mode === 'preview' || mode === 'build') {
    outcome = await runBuild(cmdCtx, {
      global,
      build: {
        locales,
        preview: mode === 'preview',
        allowPartial,
      },
    });
  } else if (mode === 'publish') {
    outcome = await runPublish(cmdCtx, {
      global,
      publish: {
        locales,
        excludes: [],
      },
    });
  } else {
    const outZipPath = typeof args['outZipPath'] === 'string' ? args['outZipPath'].trim() : '';
    if (outZipPath === '') {
      return errorResult('mode=export 时必须提供 outZipPath（输出的 .zip 文件路径）');
    }
    outcome = await runExport(cmdCtx, {
      global: makeGlobalArgs(root, true, false),
      exportArgs: { out: outZipPath },
    });
  }

  if (outcome.failure !== undefined) {
    return errorResult(`${mode} 执行未通过`, redactServerValue(outcome.failure, ctx));
  }
  return okResult({
    mode,
    result: redactServerValue(outcome.value ?? {}, ctx),
  });
}

async function handleDeployCheck(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  const platformRaw = typeof args['platform'] === 'string' ? args['platform'] : 'generic';
  if (!(DEPLOY_CHECK_PLATFORMS as readonly string[]).includes(platformRaw)) {
    return errorResult(`platform 必须是 ${DEPLOY_CHECK_PLATFORMS.join(' | ')} 之一`);
  }
  const url = typeof args['url'] === 'string' ? args['url'].trim() : undefined;
  const basePath = typeof args['basePath'] === 'string' ? args['basePath'] : undefined;
  const timeoutRaw = args['timeoutMs'];
  let timeoutMs = DEFAULT_LIVE_PROBE_TIMEOUT_MS;
  if (timeoutRaw !== undefined) {
    if (
      typeof timeoutRaw !== 'number' ||
      !Number.isInteger(timeoutRaw) ||
      timeoutRaw < 1000 ||
      timeoutRaw > 60_000
    ) {
      return errorResult('timeoutMs 必须是 1000–60000 之间的整数');
    }
    timeoutMs = timeoutRaw;
  }

  const outcome = await runDeployCheck(
    makeCommandContext(root, ctx.deps),
    {
      global: makeGlobalArgs(root, true, false),
      deployCheck: {
        platform: platformRaw as DeployCheckPlatform,
        ...(url === undefined || url === '' ? {} : { url }),
        ...(basePath === undefined ? {} : { basePath }),
        timeoutMs,
      },
    },
    { blockPrivateNetwork: true },
  );
  if (outcome.failure !== undefined) {
    return errorResult('上线体检未完成', redactServerValue(outcome.failure, ctx));
  }
  return okResult(redactServerValue(outcome.value ?? {}, ctx));
}

async function handleGetDeployments(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  if (!(await isProjectRoot(root))) {
    return errorResult(
      '目标目录不是有效的 Light Studio 站点项目',
      redactServerValue(preconditionError('not-a-project', root), ctx),
    );
  }
  const res = await readDeployLedger(root);
  if (!res.ok) {
    return errorResult(redactHostPath(res.error, ctx));
  }
  return okResult({
    exists: res.exists,
    path: isServerMode(ctx) ? '.studio/deployments.json' : res.path,
    ledger: res.ledger,
  });
}

async function handleRecordDeployment(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  if (!(await isProjectRoot(root))) {
    return errorResult(
      '目标目录不是有效的 Light Studio 站点项目',
      redactServerValue(preconditionError('not-a-project', root), ctx),
    );
  }
  const platform = args['platform'];
  const url = args['url'];
  const projectOrBucket = args['projectOrBucket'];
  if (!isDeployPlatform(platform)) {
    return errorResult(`platform 必须是 ${DEPLOY_PLATFORMS.join(' | ')} 之一`);
  }
  if (typeof url !== 'string' || typeof projectOrBucket !== 'string') {
    return errorResult('url 和 projectOrBucket 必须是字符串');
  }
  const verifyRaw = args['verifyStatus'];
  if (verifyRaw !== undefined && !isDeployVerifyStatus(verifyRaw)) {
    return errorResult(`verifyStatus 必须是 ${DEPLOY_VERIFY_STATUSES.join(' | ')} 之一`);
  }
  const filesCountRaw = args['filesCount'];
  if (
    filesCountRaw !== undefined &&
    (typeof filesCountRaw !== 'number' || !Number.isInteger(filesCountRaw) || filesCountRaw < 0)
  ) {
    return errorResult('filesCount 必须是非负整数');
  }

  const input: RecordDeployEntryInput = {
    platform,
    url,
    projectOrBucket,
    ...(typeof args['customDomain'] === 'string' ? { customDomain: args['customDomain'] } : {}),
    ...(typeof args['basePath'] === 'string' ? { basePath: args['basePath'] } : {}),
    ...(typeof args['editionTag'] === 'string' ? { editionTag: args['editionTag'] } : {}),
    ...(verifyRaw === undefined ? {} : { verifyStatus: verifyRaw }),
    ...(typeof filesCountRaw === 'number' ? { filesCount: filesCountRaw } : {}),
    ...(typeof args['note'] === 'string' ? { note: args['note'] } : {}),
  };

  const validated = validateDeployLedgerEntryInput(input);
  if (!validated.ok) {
    return errorResult(redactHostPath(validated.error, ctx));
  }

  const deps = effectiveDeps(ctx.deps);
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';
  const intentSize = classifyWriteIntent('record-deployment', 1);
  if (shouldStageProposal(safetyTier, intentSize)) {
    const staged = await stageProposal(
      root,
      {
        title: `记录上线档案 ${validated.value.platform}`,
        summary: `登记发版地址 ${validated.value.url}`,
        items: [
          {
            id: `deploy-rec-${deps.newId()}`,
            title: `记录上线档案 ${validated.value.platform}`,
            operation: 'record-deployment',
            targetKind: 'deploy',
            targetId: validated.value.platform,
            targetPath: '.studio/deployments.json',
            risk: 'medium',
            patch: { ...validated.value },
            selectedByDefault: true,
          },
        ],
        safetyTier,
      },
      deps,
    );
    if (!staged.ok) {
      return errorResult('暂存上线档案提案未通过校验', redactServerValue(staged.failure, ctx));
    }
    return okResult({
      staged: true,
      safetyTier,
      intentSize,
      proposalId: staged.value.proposal.id,
      proposal: redactServerValue(staged.value.proposal, ctx),
      overlay: staged.value.overlay,
      revision: staged.value.revision,
      event: {
        type: 'proposal.created',
        proposalId: staged.value.proposal.id,
        title: staged.value.proposal.title,
        itemCount: staged.value.proposal.items.length,
      },
    });
  }

  const res = await recordDeployLedgerEntry(root, input, { now: deps.now, newId: deps.newId });
  if (!res.ok) {
    return errorResult(redactHostPath(res.error, ctx));
  }
  return okResult({
    ok: true,
    path: isServerMode(ctx) ? '.studio/deployments.json' : res.path,
    entry: res.entry,
    historyCount: res.ledger.history.length,
  });
}

function resolveTargetSyncPlatform(
  requested: unknown,
  configuredTargets: Readonly<Partial<Record<SyncPlatform, unknown>>>,
  latestPlatform: string | undefined,
): SyncPlatform | null {
  if (requested !== undefined) {
    return isSyncPlatform(requested) ? requested : null;
  }
  if (latestPlatform !== undefined && isSyncPlatform(latestPlatform)) {
    return latestPlatform;
  }
  for (const candidate of SYNC_PLATFORMS) {
    if (configuredTargets[candidate] !== undefined) {
      return candidate;
    }
  }
  return 'cloudflare-pages';
}

async function computeOfflineDeployPlanPreview(
  ctx: McpRuntimeContext,
  root: string,
  platform: SyncPlatform,
): Promise<
  | {
      readonly ok: true;
      readonly value: {
        readonly built: boolean;
        readonly reason?: string;
        readonly platform: SyncPlatform;
        readonly managedManifestFound: boolean;
        readonly snapshotId: string | null;
        readonly bundle: unknown;
        readonly diff: DeployDiffSummary | null;
        readonly deployCheck: unknown;
        readonly targets: unknown;
        readonly targetConfigured: unknown;
        readonly latestDeployment: unknown;
      };
    }
  | { readonly ok: false; readonly message: string; readonly failure: unknown }
> {
  const [targetsStore, ledgerRes, snapshotsSummary] = await Promise.all([
    readDeployTargets(root),
    readDeployLedger(root),
    listDeploySnapshots(root),
  ]);
  const latestDeployment = ledgerRes.ok ? ledgerRes.ledger.latest : null;
  const cmdCtx = makeCommandContext(root, ctx.deps);
  const bundleResult = await collectDeployReadyBundle(root, cmdCtx);

  if (!bundleResult.ok) {
    const isMissing =
      bundleResult.failure.errorKind === 'precondition' &&
      bundleResult.failure.precondition?.reason === 'dist-missing';
    if (isMissing) {
      return {
        ok: true,
        value: {
          built: false,
          reason: 'dist-missing',
          platform,
          managedManifestFound: false,
          snapshotId: null,
          bundle: null,
          diff: null,
          deployCheck: null,
          targets: targetsStore.targets,
          targetConfigured: targetsStore.targets[platform] ?? null,
          latestDeployment,
        },
      };
    }
    return {
      ok: false,
      message: '正式产物未就绪，请先重新执行 build 或 publish',
      failure: redactServerValue(bundleResult.failure, ctx),
    };
  }

  const deployCheckOutcome = await runDeployCheck(cmdCtx, {
    global: makeGlobalArgs(root, true, false),
    deployCheck: {
      platform,
      timeoutMs: DEFAULT_LIVE_PROBE_TIMEOUT_MS,
    },
  });

  const priorMeta = snapshotsSummary.snapshots.find((entry) => entry.platform === platform);
  const priorSnap =
    priorMeta === undefined ? null : await readDeploySnapshot(root, priorMeta.snapshotId);

  let managedManifestFound = false;
  let diff: DeployDiffSummary;
  if (priorSnap === null) {
    diff = {
      added: bundleResult.files.map((file) => file.path),
      updated: [],
      deleted: [],
      unchangedCount: 0,
    };
  } else {
    managedManifestFound = true;
    const previousPaths = new Set(priorSnap.files.map((file) => file.path));
    const remoteHashes = new Map(priorSnap.files.map((file) => [file.path, file.sha256]));
    diff = computeManagedDiff(
      bundleResult.files,
      previousPaths,
      remoteHashes,
      (file) => file.sha256,
    );
  }

  return {
    ok: true,
    value: {
      built: true,
      platform,
      managedManifestFound,
      snapshotId: priorSnap?.meta.snapshotId ?? null,
      bundle: bundleResult.summary,
      diff,
      deployCheck: redactServerValue(deployCheckOutcome.value ?? null, ctx),
      targets: targetsStore.targets,
      targetConfigured: targetsStore.targets[platform] ?? null,
      latestDeployment,
    },
  };
}

async function handlePublishAndDeploy(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  const action = args['action'];
  if (action !== 'plan' && action !== 'publish' && action !== 'export') {
    return errorResult('action 必须是 plan | publish | export');
  }
  if (action === 'export' && isServerMode(ctx)) {
    return errorResult('服务端模式禁止导出到服务器本地文件系统路径');
  }
  if (!(await isProjectRoot(root))) {
    return errorResult(
      '目标目录不是有效的 Light Studio 站点项目',
      redactServerValue(preconditionError('not-a-project', root), ctx),
    );
  }

  const [targetsStore, ledgerRes] = await Promise.all([
    readDeployTargets(root),
    readDeployLedger(root),
  ]);
  const latestPlatform = ledgerRes.ok ? ledgerRes.ledger.latest?.platform : undefined;
  const platform = resolveTargetSyncPlatform(
    args['platform'],
    targetsStore.targets,
    latestPlatform,
  );
  if (platform === null) {
    return errorResult(`platform 必须是 ${SYNC_PLATFORMS.join(' | ')} 之一`);
  }

  if (action === 'plan') {
    const preview = await computeOfflineDeployPlanPreview(ctx, root, platform);
    if (!preview.ok) {
      return errorResult(preview.message, preview.failure);
    }
    return okResult({
      ok: true,
      action: 'plan',
      ...preview.value,
    });
  }

  const deps = effectiveDeps(ctx.deps);
  const cmdCtx = makeCommandContext(root, deps);
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';
  if (action === 'export') {
    if (safetyTier === 'staging') {
      return errorResult(
        '全部暂存档位下禁止 AI 直接导出离线压缩包，请在工作台手动导出或调整安全档位',
        {
          errorKind: 'precondition',
          precondition: {
            reason: 'human-approval-required',
            path: '.studio/ai-policy.json',
            safetyTier,
          },
        },
      );
    }
    const outZipPath = typeof args['outZipPath'] === 'string' ? args['outZipPath'].trim() : '';
    if (outZipPath === '') {
      return errorResult('action=export 时必须提供 outZipPath（输出的 .zip 文件路径）');
    }
    const outcome = await runExport(cmdCtx, {
      global: makeGlobalArgs(root, true, false),
      exportArgs: { out: outZipPath },
    });
    if (outcome.failure !== undefined) {
      return errorResult('export 执行未通过', outcome.failure);
    }
    return okResult({
      ok: true,
      action: 'export',
      platform,
      result: outcome.value ?? {},
    });
  }

  const locales = Array.isArray(args['locales'])
    ? args['locales'].filter((item): item is string => typeof item === 'string')
    : [];
  const allowPartial = args['allowPartial'] === true;
  const noCommit = args['noCommit'] === true;
  const intentSize = classifyWriteIntent('publish-site', 1, { subOp: 'publish' });
  if (shouldStageProposal(safetyTier, intentSize)) {
    const checkOutcome = await runCheck(cmdCtx, {
      global: makeGlobalArgs(root, true, false),
      check: { levels: ['publish'], only: [], assertWritable: false },
    });
    if (checkOutcome.failure !== undefined && isBlockingPublishCheckFailure(checkOutcome.failure)) {
      return errorResult('publish 预检未通过', redactServerValue(checkOutcome.failure, ctx));
    }
    const staged = await stageProposal(
      root,
      {
        title: `正式发布站点并规划 ${platform}`,
        summary: '待人类确认后执行正式发布',
        items: [
          {
            id: `publish-${deps.newId()}`,
            title: `正式发布站点并规划 ${platform}`,
            operation: 'publish-site',
            targetKind: 'deploy',
            targetId: platform,
            targetPath: 'dist',
            risk: 'high',
            patch: { mode: 'publish', locales, allowPartial, noCommit, platform },
            selectedByDefault: true,
          },
        ],
        safetyTier,
      },
      deps,
    );
    if (!staged.ok) {
      return errorResult('暂存发布提案未通过校验', redactServerValue(staged.failure, ctx));
    }
    return okResult({
      staged: true,
      action: 'publish',
      platform,
      safetyTier,
      intentSize,
      proposalId: staged.value.proposal.id,
      proposal: redactServerValue(staged.value.proposal, ctx),
      overlay: staged.value.overlay,
      revision: staged.value.revision,
      event: {
        type: 'proposal.created',
        proposalId: staged.value.proposal.id,
        title: staged.value.proposal.title,
        itemCount: staged.value.proposal.items.length,
      },
    });
  }
  const publishOutcome = await runPublish(cmdCtx, {
    global: makeGlobalArgs(root, true, noCommit, boundSessionIdForRoot(ctx, root)),
    publish: {
      locales,
      excludes: [],
    },
  });
  if (publishOutcome.failure !== undefined) {
    return errorResult('publish 执行未通过', redactServerValue(publishOutcome.failure, ctx));
  }

  const preview = await computeOfflineDeployPlanPreview(ctx, root, platform);
  return okResult({
    ok: true,
    action: 'publish',
    result: redactServerValue(publishOutcome.value ?? {}, ctx),
    ...(preview.ok ? preview.value : { platform }),
  });
}

export const DEPLOY_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_build_or_publish',
      description:
        '执行本地预览构建（preview）、正式静态构建（build）、安全发布（publish）或导出静态网站压缩包（export），全面复用原有锁、检查与指纹新鲜度校验链。',
      annotations: {
        title: '构建发布与导出',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['mode'],
        properties: {
          root: { type: 'string' },
          mode: { type: 'string', enum: ['preview', 'build', 'publish', 'export'] },
          locales: { type: 'array', items: { type: 'string' } },
          allowPartial: { type: 'boolean', default: false },
          outZipPath: {
            type: 'string',
            description: 'mode=export 时必填的输出 .zip 路径（不可覆盖已存在文件）。',
          },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleBuildOrPublish,
  },
  {
    definition: {
      name: 'psb_deploy_check',
      description:
        '只读执行上线前本地产物检查（1,000 文件 Cloudflare 网页拖拽门限、25 MiB 单文件限制、_headers 规则与 basePath 对齐）或上线后公网网址无缓存巡检，不写盘不取锁。',
      annotations: {
        title: '上线前体检与巡检',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          platform: {
            type: 'string',
            enum: [...DEPLOY_CHECK_PLATFORMS],
            default: 'generic',
            description:
              '目标托管平台（generic / cloudflare-pages / github-pages / alibaba-oss / tencent-cos）。',
          },
          url: {
            type: 'string',
            description:
              '可选：已上线公网网址（http/https，不含账号密码）；填写后会拉取首页、语言入口与样图响应头。',
          },
          basePath: {
            type: 'string',
            description: '可选：预期子路径（如 /portfolio-demo），用来核对产物配置是否一致。',
          },
          timeoutMs: {
            type: 'integer',
            minimum: 1000,
            maximum: 60000,
            default: 10000,
            description: '可选：单次公网请求超时毫秒数（1000–60000）。',
          },
        },
        additionalProperties: false,
      },
    },
    handler: handleDeployCheck,
  },
  {
    definition: {
      name: 'psb_get_deployments',
      description:
        '只读读取站点本地无密钥「上线档案单」（.studio/deployments.json），返回最近一次发布记录（latest）与最多 10 条历史记录。',
      annotations: {
        title: '读取上线档案',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    handler: handleGetDeployments,
  },
  {
    definition: {
      name: 'psb_record_deployment',
      description:
        '向站点本地 .studio/deployments.json 写入一条无密钥发版记录（平台、公网网址、自定义域名、basePath、公开项目名/桶名、版本标签与体检结果）；严格拒绝任何疑似令牌或密码文本。',
      annotations: {
        title: '记录上线档案',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['platform', 'url', 'projectOrBucket'],
        properties: {
          root: { type: 'string' },
          platform: { type: 'string', enum: [...DEPLOY_PLATFORMS] },
          url: { type: 'string', description: '公开访问网址（http/https，不含用户名密码）。' },
          customDomain: {
            type: 'string',
            description: '可选：绑定的自定义域名（仅域名，如 photos.example.com）。',
          },
          basePath: {
            type: 'string',
            description: '可选：发布子路径（根站传 ""，子路径传 "/repo"）。',
          },
          projectOrBucket: { type: 'string', description: '公开项目名、owner/repo 或存储桶名称。' },
          editionTag: { type: 'string', description: '可选：版本标记（例如 v1.0 / v1.1）。' },
          verifyStatus: {
            type: 'string',
            enum: [...DEPLOY_VERIFY_STATUSES],
            default: 'unverified',
          },
          filesCount: { type: 'integer', minimum: 0 },
          note: { type: 'string', description: '可选：简要人话备注（如是否已完成增删同步）。' },
        },
        additionalProperties: false,
      },
    },
    handler: handleRecordDeployment,
  },
  {
    definition: {
      name: 'psb_publish_and_deploy',
      description:
        '离线无密钥构建发布与部署差量规划工具：plan 只读预览 dist/ 产物就绪度与受管增删差量；publish 正式发布并更新差量摘要；export 导出本地静态压缩包（仅桌面端可用，绝不读取或传输部署密钥）。',
      annotations: {
        title: '发布与部署差量规划',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          root: { type: 'string' },
          action: { type: 'string', enum: ['plan', 'publish', 'export'] },
          platform: {
            type: 'string',
            enum: [...SYNC_PLATFORMS],
            description: '目标托管平台（cloudflare-pages / github-pages / alibaba-oss）。',
          },
          locales: { type: 'array', items: { type: 'string' } },
          allowPartial: { type: 'boolean', default: false },
          outZipPath: {
            type: 'string',
            description: 'action=export 时必填的输出 .zip 路径（服务端模式禁用）。',
          },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handlePublishAndDeploy,
  },
];
