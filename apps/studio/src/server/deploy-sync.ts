/**
 * Studio 第 2 期桌面端多平台一键同步上线服务桥接（ADR-0106 / D-307）。
 *
 * 严格遵循零落盘密钥铁律：credentials 仅在请求/任务内存中短暂传入 `@psb/skill-cli`，
 * 任务状态表与回执仅记录无密钥的网址、数量、巡检状态与非敏感 ID，所有错误文案先脱敏。
 */
import {
  clearDeploySnapshots,
  executeDeploySync,
  isSyncPlatform,
  listDeploySnapshots,
  planDeploySync,
  preflightDeploySync,
  readDeployLedger,
  readDeployTargets,
  rollbackDeploySync,
  sanitizeSecretText,
  saveDeployTarget,
  systemDeps,
  validateDeploySyncTarget,
  type CommandContext,
  type DeployLedger,
  type DeployPreflightResult,
  type DeployRollbackResult,
  type DeploySnapshotsSummary,
  type DeploySyncCredentials,
  type DeploySyncPlan,
  type DeploySyncResult,
  type DeploySyncTarget,
  type DeployTargetsStore,
} from '@psb/skill-cli';

import { failureOf, ioFailure, type ServiceResult } from './state.js';
import type { TaskRunner } from './tasks.js';

const MAX_TASK_RECORDS = 20;

export interface DeploySyncServerOptions {
  readonly appVersion: string;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly productionStyleFamilyRoots?: readonly string[];
  readonly runtimeVendorRoots?: readonly string[];
  readonly fetchImpl?: typeof fetch;
}

export interface DeployOverviewValue {
  readonly targets: DeployTargetsStore;
  readonly ledger: DeployLedger;
  readonly snapshots: DeploySnapshotsSummary;
}

export type DeployTaskStatusRecord =
  | {
      readonly taskId: string;
      readonly kind: 'sync';
      readonly status: 'running';
    }
  | {
      readonly taskId: string;
      readonly kind: 'sync';
      readonly status: 'done';
      readonly result: DeploySyncResult;
    }
  | {
      readonly taskId: string;
      readonly kind: 'rollback';
      readonly status: 'running';
    }
  | {
      readonly taskId: string;
      readonly kind: 'rollback';
      readonly status: 'done';
      readonly result: DeployRollbackResult;
    };

export class DeployTaskRegistry {
  private readonly items = new Map<string, DeployTaskStatusRecord>();

  set(record: DeployTaskStatusRecord): void {
    this.items.set(record.taskId, record);
    while (this.items.size > MAX_TASK_RECORDS) {
      const oldest = this.items.keys().next().value;
      if (oldest === undefined) break;
      this.items.delete(oldest);
    }
  }

  get(taskId: string): DeployTaskStatusRecord | null {
    return this.items.get(taskId) ?? null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function usageErr(arg: string, expected: string, received: string): ServiceResult<never> {
  return failureOf({ errorKind: 'usage', usage: { arg, expected, received } });
}

function preErr(reason: string, path?: string): ServiceResult<never> {
  return failureOf({
    errorKind: 'precondition',
    precondition: { reason, ...(path === undefined ? {} : { path }) },
  });
}

function makeCommandContext(options: DeploySyncServerOptions): CommandContext {
  return {
    cwd: process.cwd(),
    deps: systemDeps({
      appVersion: options.appVersion,
      now: options.now,
      newId: options.newId,
      ...(options.productionStyleFamilyRoots === undefined
        ? {}
        : { productionStyleFamilyRoots: options.productionStyleFamilyRoots }),
      ...(options.runtimeVendorRoots === undefined
        ? {}
        : { runtimeVendorRoots: options.runtimeVendorRoots }),
      stdout: () => {},
      stderr: () => {},
    }),
    json: true,
  };
}

function parseCredentialsForPlatform(
  target: DeploySyncTarget,
  rawCreds: unknown,
):
  | {
      readonly ok: true;
      readonly credentials: DeploySyncCredentials;
      readonly secrets: readonly string[];
    }
  | { readonly ok: false; readonly envelope: ServiceResult<never> } {
  if (!isRecord(rawCreds)) {
    return {
      ok: false,
      envelope: usageErr('credentials', 'object', typeof rawCreds),
    };
  }
  if (target.platform === 'cloudflare-pages') {
    const apiToken = typeof rawCreds['apiToken'] === 'string' ? rawCreds['apiToken'].trim() : '';
    if (apiToken === '') {
      return { ok: false, envelope: usageErr('credentials.apiToken', '非空字符串', 'empty') };
    }
    return { ok: true, credentials: { apiToken }, secrets: [apiToken] };
  }
  if (target.platform === 'github-pages') {
    const token = typeof rawCreds['token'] === 'string' ? rawCreds['token'].trim() : '';
    if (token === '') {
      return { ok: false, envelope: usageErr('credentials.token', '非空字符串', 'empty') };
    }
    return { ok: true, credentials: { token }, secrets: [token] };
  }
  const accessKeyId =
    typeof rawCreds['accessKeyId'] === 'string' ? rawCreds['accessKeyId'].trim() : '';
  const accessKeySecret =
    typeof rawCreds['accessKeySecret'] === 'string' ? rawCreds['accessKeySecret'].trim() : '';
  if (accessKeyId === '' || accessKeySecret === '') {
    return {
      ok: false,
      envelope: usageErr('credentials', 'accessKeyId 与 accessKeySecret 均不能为空', 'empty'),
    };
  }
  return {
    ok: true,
    credentials: { accessKeyId, accessKeySecret },
    secrets: [accessKeyId, accessKeySecret],
  };
}

function parseTargetAndCredentials(body: unknown):
  | {
      readonly ok: true;
      readonly target: DeploySyncTarget;
      readonly credentials: DeploySyncCredentials;
      readonly secrets: readonly string[];
      readonly rawBody: Record<string, unknown>;
    }
  | { readonly ok: false; readonly envelope: ServiceResult<never> } {
  if (!isRecord(body)) {
    return { ok: false, envelope: usageErr('body', 'object', typeof body) };
  }
  const targetCheck = validateDeploySyncTarget(body['target']);
  if (!targetCheck.ok) {
    return { ok: false, envelope: usageErr('target', targetCheck.error, 'invalid') };
  }
  const credsCheck = parseCredentialsForPlatform(targetCheck.target, body['credentials']);
  if (!credsCheck.ok) {
    return credsCheck;
  }
  return {
    ok: true,
    target: targetCheck.target,
    credentials: credsCheck.credentials,
    secrets: credsCheck.secrets,
    rawBody: body,
  };
}

export async function readDeployOverviewForStudio(
  root: string,
): Promise<ServiceResult<DeployOverviewValue>> {
  const [targets, ledgerRes, snapshots] = await Promise.all([
    readDeployTargets(root),
    readDeployLedger(root),
    listDeploySnapshots(root),
  ]);
  if (!ledgerRes.ok) {
    return ioFailure(new Error(ledgerRes.error));
  }
  return {
    ok: true,
    value: {
      targets,
      ledger: ledgerRes.ledger,
      snapshots,
    },
  };
}

export async function saveDeployTargetForStudio(
  root: string,
  body: unknown,
): Promise<ServiceResult<{ readonly targets: DeployTargetsStore }>> {
  if (!isRecord(body)) {
    return usageErr('body', 'object', typeof body);
  }
  const saved = await saveDeployTarget(root, body['target']);
  if (!saved.ok) {
    return usageErr('target', saved.error, 'invalid');
  }
  return { ok: true, value: { targets: saved.store } };
}

export async function preflightDeployForStudio(
  root: string,
  options: DeploySyncServerOptions,
  body: unknown,
): Promise<ServiceResult<DeployPreflightResult>> {
  const parsed = parseTargetAndCredentials(body);
  if (!parsed.ok) return parsed.envelope;

  const result = await preflightDeploySync(
    root,
    makeCommandContext(options),
    parsed.target,
    parsed.credentials,
    {
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      now: options.now,
    },
  );
  return { ok: true, value: result };
}

export async function planDeployForStudio(
  root: string,
  options: DeploySyncServerOptions,
  body: unknown,
): Promise<ServiceResult<DeploySyncPlan>> {
  const parsed = parseTargetAndCredentials(body);
  if (!parsed.ok) return parsed.envelope;

  try {
    const plan = await planDeploySync(
      root,
      makeCommandContext(options),
      parsed.target,
      parsed.credentials,
      {
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        now: options.now,
      },
    );
    return { ok: true, value: plan };
  } catch (err) {
    const msg = sanitizeSecretText(
      err instanceof Error ? err.message : String(err),
      parsed.secrets,
    );
    return preErr('deploy-plan-failed', msg);
  }
}

export function startDeploySyncForStudio(
  root: string,
  runner: TaskRunner,
  registry: DeployTaskRegistry,
  options: DeploySyncServerOptions,
  body: unknown,
): ServiceResult<{ readonly taskId: string }> {
  const parsed = parseTargetAndCredentials(body);
  if (!parsed.ok) return parsed.envelope;

  const editionTag =
    typeof parsed.rawBody['editionTag'] === 'string' && parsed.rawBody['editionTag'].trim() !== ''
      ? parsed.rawBody['editionTag'].trim()
      : undefined;
  const note =
    typeof parsed.rawBody['note'] === 'string' && parsed.rawBody['note'].trim() !== ''
      ? parsed.rawBody['note'].trim()
      : undefined;

  const taskId = options.newId();
  const accepted = runner.submitCustom(taskId, 'deploy-sync', async (report) => {
    try {
      const res = await executeDeploySync(
        root,
        makeCommandContext(options),
        {
          target: parsed.target,
          credentials: parsed.credentials,
          ...(editionTag === undefined ? {} : { editionTag }),
          ...(note === undefined ? {} : { note }),
        },
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          now: options.now,
          newId: options.newId,
        },
        (p) => report(`deploy:${p.phase}`, p.done, Math.max(1, p.total)),
      );
      registry.set({ taskId, kind: 'sync', status: 'done', result: res });
      if (res.ok) {
        return { ok: true, artifacts: res.url === undefined ? [] : [res.url] };
      }
      return { ok: false, errorKind: 'env' };
    } catch (error) {
      const secrets = Object.values(parsed.credentials).filter(
        (v): v is string => typeof v === 'string' && v.length > 0,
      );
      const message = sanitizeSecretText(
        error instanceof Error ? error.message : String(error),
        secrets,
      );
      registry.set({
        taskId,
        kind: 'sync',
        status: 'done',
        result: {
          ok: false,
          platform: parsed.target.platform,
          uploadedCount: 0,
          deletedCount: 0,
          skippedCount: 0,
          error: `同步任务异常中断：${message}`,
        },
      });
      return { ok: false, errorKind: 'internal' };
    }
  });

  if (!accepted) {
    if (runner.runningKind === 'deploy-sync') {
      return preErr('deploy-sync-in-progress');
    }
    return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
  }
  registry.set({ taskId, kind: 'sync', status: 'running' });
  return { ok: true, value: { taskId } };
}

export function startDeployRollbackForStudio(
  root: string,
  runner: TaskRunner,
  registry: DeployTaskRegistry,
  options: DeploySyncServerOptions,
  body: unknown,
): ServiceResult<{ readonly taskId: string }> {
  const parsed = parseTargetAndCredentials(body);
  if (!parsed.ok) return parsed.envelope;

  const remoteDeploymentId =
    typeof parsed.rawBody['remoteDeploymentId'] === 'string'
      ? parsed.rawBody['remoteDeploymentId'].trim()
      : undefined;
  const commitSha =
    typeof parsed.rawBody['commitSha'] === 'string'
      ? parsed.rawBody['commitSha'].trim()
      : undefined;
  const snapshotId =
    typeof parsed.rawBody['snapshotId'] === 'string'
      ? parsed.rawBody['snapshotId'].trim()
      : undefined;
  const editionTag =
    typeof parsed.rawBody['editionTag'] === 'string' && parsed.rawBody['editionTag'].trim() !== ''
      ? parsed.rawBody['editionTag'].trim()
      : undefined;

  if (
    parsed.target.platform === 'cloudflare-pages' &&
    (remoteDeploymentId === undefined || remoteDeploymentId === '')
  ) {
    return usageErr('remoteDeploymentId', 'Cloudflare 部署编号不能为空', 'empty');
  }
  if (parsed.target.platform === 'github-pages' && (commitSha === undefined || commitSha === '')) {
    return usageErr('commitSha', 'GitHub 提交编号不能为空', 'empty');
  }
  if (parsed.target.platform === 'alibaba-oss' && (snapshotId === undefined || snapshotId === '')) {
    return usageErr('snapshotId', '阿里云恢复快照编号不能为空', 'empty');
  }

  const taskId = options.newId();
  const accepted = runner.submitCustom(taskId, 'deploy-sync', async (report) => {
    try {
      const res = await rollbackDeploySync(
        root,
        makeCommandContext(options),
        {
          target: parsed.target,
          credentials: parsed.credentials,
          ...(remoteDeploymentId === undefined ? {} : { remoteDeploymentId }),
          ...(commitSha === undefined ? {} : { commitSha }),
          ...(snapshotId === undefined ? {} : { snapshotId }),
          ...(editionTag === undefined ? {} : { editionTag }),
        },
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          now: options.now,
          newId: options.newId,
        },
        (p) => report(`deploy:${p.phase}`, p.done, Math.max(1, p.total)),
      );
      registry.set({ taskId, kind: 'rollback', status: 'done', result: res });
      if (res.ok) {
        return { ok: true, artifacts: res.url === undefined ? [] : [res.url] };
      }
      return { ok: false, errorKind: 'env' };
    } catch (error) {
      const secrets = Object.values(parsed.credentials).filter(
        (v): v is string => typeof v === 'string' && v.length > 0,
      );
      const message = sanitizeSecretText(
        error instanceof Error ? error.message : String(error),
        secrets,
      );
      registry.set({
        taskId,
        kind: 'rollback',
        status: 'done',
        result: {
          ok: false,
          platform: parsed.target.platform,
          uploadedCount: 0,
          deletedCount: 0,
          error: `回退任务异常中断：${message}`,
        },
      });
      return { ok: false, errorKind: 'internal' };
    }
  });

  if (!accepted) {
    if (runner.runningKind === 'deploy-sync') {
      return preErr('deploy-sync-in-progress');
    }
    return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
  }
  registry.set({ taskId, kind: 'rollback', status: 'running' });
  return { ok: true, value: { taskId } };
}

export function readDeployTaskStatusForStudio(
  registry: DeployTaskRegistry,
  taskId: string,
): ServiceResult<DeployTaskStatusRecord> {
  const record = registry.get(taskId);
  if (record === null) {
    return preErr('not-found', taskId);
  }
  return { ok: true, value: record };
}

export async function clearDeploySnapshotsForStudio(
  root: string,
): Promise<ServiceResult<{ readonly clearedCount: number; readonly freedBytes: number }>> {
  const res = await clearDeploySnapshots(root);
  return { ok: true, value: res };
}

export { isSyncPlatform };
