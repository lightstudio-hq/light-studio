import { readProjectDocument } from '@psb/project-io';

import { runDeployCheck, type DeployCheckValue } from '../commands/deploy-check.js';
import { recordDeployLedgerEntry } from '../deploy-ledger.js';
import type { CommandContext } from '../types.js';
import {
  preflightAlibabaOss,
  planAlibabaOss,
  rollbackAlibabaOss,
  syncAlibabaOss,
} from './providers/alibaba-oss.js';
import {
  preflightCloudflarePages,
  planCloudflarePages,
  rollbackCloudflarePages,
  syncCloudflarePages,
} from './providers/cloudflare-pages.js';
import {
  preflightGitHubPages,
  planGitHubPages,
  rollbackGitHubPages,
  syncGitHubPages,
} from './providers/github-pages.js';
import {
  extractCredentialSecrets,
  sanitizeSecretText,
  type AlibabaOssCredentials,
  type CloudflarePagesCredentials,
  type DeployPreflightResult,
  type DeployRollbackResult,
  type DeploySyncCredentials,
  type DeploySyncPlan,
  type DeploySyncProgress,
  type DeploySyncResult,
  type DeploySyncTarget,
  type GitHubPagesCredentials,
} from './types.js';

export interface DeploySyncRunnerOptions {
  readonly fetchImpl?: typeof fetch;
  readonly cloudflareApiBaseUrl?: string;
  readonly githubApiBaseUrl?: string;
  readonly ossEndpointOriginOverride?: string;
  readonly pollIntervalMs?: number;
  readonly maxPollAttempts?: number;
  readonly requestTimeoutMs?: number;
  readonly retryBaseMs?: number;
  readonly skipLiveVerify?: boolean;
  readonly now?: () => Date;
  readonly newId?: () => string;
  readonly debug?: boolean;
  readonly debugLog?: (message: string) => void;
}

function projectOrBucketOf(target: DeploySyncTarget): string {
  switch (target.platform) {
    case 'cloudflare-pages':
      return target.projectName.trim();
    case 'github-pages':
      return `${target.owner.trim()}/${target.repo.trim()}`;
    case 'alibaba-oss':
      return target.bucket.trim();
  }
}

async function resolveSiteBasePath(root: string): Promise<string> {
  const doc = await readProjectDocument(root);
  if (!doc.ok || doc.value.kind !== 'v2') return '';
  return doc.value.value.site.basePath.trim();
}

async function verifyLiveDeployment(
  root: string,
  ctx: CommandContext,
  target: DeploySyncTarget,
  url: string,
  options: DeploySyncRunnerOptions,
): Promise<DeployCheckValue | undefined> {
  if (options.skipLiveVerify === true) {
    return undefined;
  }
  const outcome = await runDeployCheck(
    ctx,
    {
      global: { root, waitSeconds: 0, noCommit: true, quiet: true },
      deployCheck: { platform: target.platform, url, timeoutMs: 10_000 },
    },
    options.fetchImpl === undefined ? undefined : { fetchImpl: options.fetchImpl },
  );
  if (outcome.value !== undefined) {
    return outcome.value as DeployCheckValue;
  }
  return undefined;
}

export async function preflightDeploySync(
  root: string,
  ctx: CommandContext,
  target: DeploySyncTarget,
  credentials: DeploySyncCredentials,
  options: DeploySyncRunnerOptions = {},
): Promise<DeployPreflightResult> {
  const secrets = extractCredentialSecrets(credentials);
  try {
    if (target.platform === 'cloudflare-pages') {
      const res = await preflightCloudflarePages(
        root,
        ctx,
        target,
        credentials as CloudflarePagesCredentials,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.cloudflareApiBaseUrl === undefined
            ? {}
            : { apiBaseUrl: options.cloudflareApiBaseUrl }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
        },
      );
      return { platform: target.platform, ...res };
    }
    if (target.platform === 'github-pages') {
      const res = await preflightGitHubPages(
        root,
        ctx,
        target,
        credentials as GitHubPagesCredentials,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.githubApiBaseUrl === undefined
            ? {}
            : { apiBaseUrl: options.githubApiBaseUrl }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
        },
      );
      return { platform: target.platform, ...res };
    }
    const res = await preflightAlibabaOss(root, ctx, target, credentials as AlibabaOssCredentials, {
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.ossEndpointOriginOverride === undefined
        ? {}
        : { endpointOriginOverride: options.ossEndpointOriginOverride }),
      ...(options.requestTimeoutMs === undefined
        ? {}
        : { requestTimeoutMs: options.requestTimeoutMs }),
      ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.debug === undefined ? {} : { debug: options.debug }),
      ...(options.debugLog === undefined ? {} : { debugLog: options.debugLog }),
    });
    return { platform: target.platform, ...res };
  } catch (err) {
    return {
      ok: false,
      platform: target.platform,
      notices: [
        {
          code: 'deploy.preflight_error',
          severity: 'error',
          message: sanitizeSecretText(err instanceof Error ? err.message : String(err), secrets),
        },
      ],
      bundle: null,
    };
  }
}

export async function planDeploySync(
  root: string,
  ctx: CommandContext,
  target: DeploySyncTarget,
  credentials: DeploySyncCredentials,
  options: DeploySyncRunnerOptions = {},
): Promise<DeploySyncPlan> {
  const secrets = extractCredentialSecrets(credentials);
  let safeErrMsg: string | undefined;
  try {
    if (target.platform === 'cloudflare-pages') {
      return await planCloudflarePages(
        root,
        ctx,
        target,
        credentials as CloudflarePagesCredentials,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.cloudflareApiBaseUrl === undefined
            ? {}
            : { apiBaseUrl: options.cloudflareApiBaseUrl }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
        },
      );
    }
    if (target.platform === 'github-pages') {
      return await planGitHubPages(root, ctx, target, credentials as GitHubPagesCredentials, {
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        ...(options.githubApiBaseUrl === undefined ? {} : { apiBaseUrl: options.githubApiBaseUrl }),
        ...(options.requestTimeoutMs === undefined
          ? {}
          : { requestTimeoutMs: options.requestTimeoutMs }),
        ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
      });
    }
    return await planAlibabaOss(root, ctx, target, credentials as AlibabaOssCredentials, {
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.ossEndpointOriginOverride === undefined
        ? {}
        : { endpointOriginOverride: options.ossEndpointOriginOverride }),
      ...(options.requestTimeoutMs === undefined
        ? {}
        : { requestTimeoutMs: options.requestTimeoutMs }),
      ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.debug === undefined ? {} : { debug: options.debug }),
      ...(options.debugLog === undefined ? {} : { debugLog: options.debugLog }),
    });
  } catch (err) {
    safeErrMsg = sanitizeSecretText(err instanceof Error ? err.message : String(err), secrets);
  }
  throw new Error(safeErrMsg);
}

export async function executeDeploySync(
  root: string,
  ctx: CommandContext,
  input: {
    readonly target: DeploySyncTarget;
    readonly credentials: DeploySyncCredentials;
    readonly editionTag?: string;
    readonly note?: string;
  },
  options: DeploySyncRunnerOptions = {},
  onProgress?: (p: DeploySyncProgress) => void,
): Promise<DeploySyncResult> {
  const { target, credentials } = input;
  const secrets = extractCredentialSecrets(credentials);
  const now = options.now ?? ctx.deps.now;
  const newId = options.newId ?? ctx.deps.newId;

  try {
    let url: string;
    let uploadedCount = 0;
    let deletedCount = 0;
    let skippedCount = 0;
    let filesCount = 0;
    let remoteDeploymentId: string | undefined;
    let commitSha: string | undefined;
    let snapshotId: string | undefined;
    let snapshotWarning: string | undefined;

    if (target.platform === 'cloudflare-pages') {
      const cf = await syncCloudflarePages(
        root,
        ctx,
        target,
        credentials as CloudflarePagesCredentials,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.cloudflareApiBaseUrl === undefined
            ? {}
            : { apiBaseUrl: options.cloudflareApiBaseUrl }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
          ...(options.pollIntervalMs === undefined
            ? {}
            : { pollIntervalMs: options.pollIntervalMs }),
          ...(options.maxPollAttempts === undefined
            ? {}
            : { maxPollAttempts: options.maxPollAttempts }),
        },
        onProgress,
      );
      url = cf.url;
      remoteDeploymentId = cf.remoteDeploymentId;
      uploadedCount = cf.uploadedCount;
      deletedCount = cf.deletedCount;
      skippedCount = cf.skippedCount;
      filesCount = cf.filesCount;
    } else if (target.platform === 'github-pages') {
      const gh = await syncGitHubPages(
        root,
        ctx,
        target,
        credentials as GitHubPagesCredentials,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.githubApiBaseUrl === undefined
            ? {}
            : { apiBaseUrl: options.githubApiBaseUrl }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
          now,
        },
        onProgress,
      );
      url = gh.url;
      commitSha = gh.commitSha;
      uploadedCount = gh.uploadedCount;
      deletedCount = gh.deletedCount;
      skippedCount = gh.skippedCount;
      filesCount = gh.filesCount;
    } else {
      const oss = await syncAlibabaOss(
        root,
        ctx,
        target,
        credentials as AlibabaOssCredentials,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.ossEndpointOriginOverride === undefined
            ? {}
            : { endpointOriginOverride: options.ossEndpointOriginOverride }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
          now,
          newId,
          ...(options.debug === undefined ? {} : { debug: options.debug }),
          ...(options.debugLog === undefined ? {} : { debugLog: options.debugLog }),
        },
        onProgress,
        input.editionTag,
      );
      url = oss.url;
      snapshotId = oss.snapshotId;
      snapshotWarning = oss.snapshotWarning;
      uploadedCount = oss.uploadedCount;
      deletedCount = oss.deletedCount;
      skippedCount = oss.skippedCount;
      filesCount = oss.filesCount;
    }

    onProgress?.({ phase: 'verify', done: 0, total: 1 });
    const verify = await verifyLiveDeployment(root, ctx, target, url, options);
    onProgress?.({ phase: 'verify', done: 1, total: 1 });

    onProgress?.({ phase: 'record', done: 0, total: 1 });
    const basePath = await resolveSiteBasePath(root);
    const ledgerRes = await recordDeployLedgerEntry(
      root,
      {
        platform: target.platform,
        url,
        ...(target.customDomain === undefined ? {} : { customDomain: target.customDomain }),
        basePath,
        projectOrBucket: projectOrBucketOf(target),
        ...(input.editionTag === undefined ? {} : { editionTag: input.editionTag }),
        verifyStatus: verify?.status ?? 'unverified',
        filesCount,
        ...(input.note === undefined ? {} : { note: input.note }),
        ...(remoteDeploymentId === undefined ? {} : { remoteDeploymentId }),
        ...(commitSha === undefined ? {} : { commitSha }),
        ...(snapshotId === undefined ? {} : { snapshotId }),
      },
      { now, newId },
    );
    onProgress?.({ phase: 'record', done: 1, total: 1 });

    return {
      ok: true,
      platform: target.platform,
      url,
      uploadedCount,
      deletedCount,
      skippedCount,
      ...(remoteDeploymentId === undefined ? {} : { remoteDeploymentId }),
      ...(commitSha === undefined ? {} : { commitSha }),
      ...(snapshotId === undefined ? {} : { snapshotId }),
      ...(snapshotWarning === undefined ? {} : { snapshotWarning }),
      ...(verify === undefined ? {} : { verify }),
      ...(ledgerRes.ok ? { entry: ledgerRes.entry, ledger: ledgerRes.ledger } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      platform: target.platform,
      uploadedCount: 0,
      deletedCount: 0,
      skippedCount: 0,
      error: sanitizeSecretText(err instanceof Error ? err.message : String(err), secrets),
    };
  }
}

export async function rollbackDeploySync(
  root: string,
  ctx: CommandContext,
  input: {
    readonly target: DeploySyncTarget;
    readonly credentials: DeploySyncCredentials;
    readonly remoteDeploymentId?: string;
    readonly commitSha?: string;
    readonly snapshotId?: string;
    readonly editionTag?: string;
  },
  options: DeploySyncRunnerOptions = {},
  onProgress?: (p: DeploySyncProgress) => void,
): Promise<DeployRollbackResult> {
  const { target, credentials } = input;
  const secrets = extractCredentialSecrets(credentials);
  const now = options.now ?? ctx.deps.now;
  const newId = options.newId ?? ctx.deps.newId;

  try {
    let url: string;
    let uploadedCount = 0;
    let deletedCount = 0;
    let filesCount: number | undefined;
    let remoteDeploymentId: string | undefined;
    let commitSha: string | undefined;
    let snapshotId: string | undefined;

    if (target.platform === 'cloudflare-pages') {
      if (input.remoteDeploymentId === undefined || input.remoteDeploymentId.trim() === '') {
        throw new Error('缺少 Cloudflare 部署编号（remoteDeploymentId），无法退回该历史版本。');
      }
      const res = await rollbackCloudflarePages(
        target,
        credentials as CloudflarePagesCredentials,
        input.remoteDeploymentId,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.cloudflareApiBaseUrl === undefined
            ? {}
            : { apiBaseUrl: options.cloudflareApiBaseUrl }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
          ...(options.pollIntervalMs === undefined
            ? {}
            : { pollIntervalMs: options.pollIntervalMs }),
          ...(options.maxPollAttempts === undefined
            ? {}
            : { maxPollAttempts: options.maxPollAttempts }),
        },
        onProgress,
      );
      url = res.url;
      remoteDeploymentId = res.remoteDeploymentId;
    } else if (target.platform === 'github-pages') {
      if (input.commitSha === undefined || input.commitSha.trim() === '') {
        throw new Error('缺少 GitHub 提交编号（commitSha），无法退回该历史版本。');
      }
      const res = await rollbackGitHubPages(
        target,
        credentials as GitHubPagesCredentials,
        input.commitSha,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.githubApiBaseUrl === undefined
            ? {}
            : { apiBaseUrl: options.githubApiBaseUrl }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
        },
        onProgress,
      );
      url = res.url;
      commitSha = res.commitSha;
      uploadedCount = res.restoredCount;
      deletedCount = res.deletedCount;
    } else {
      if (input.snapshotId === undefined || input.snapshotId.trim() === '') {
        throw new Error('缺少阿里云本地恢复快照编号（snapshotId），无法退回该历史版本。');
      }
      const res = await rollbackAlibabaOss(
        root,
        target,
        credentials as AlibabaOssCredentials,
        input.snapshotId,
        {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.ossEndpointOriginOverride === undefined
            ? {}
            : { endpointOriginOverride: options.ossEndpointOriginOverride }),
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { requestTimeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
          now,
          ...(options.debug === undefined ? {} : { debug: options.debug }),
          ...(options.debugLog === undefined ? {} : { debugLog: options.debugLog }),
        },
        onProgress,
      );
      url = res.url;
      snapshotId = res.snapshotId;
      uploadedCount = res.uploadedCount;
      deletedCount = res.deletedCount;
      filesCount = res.filesCount;
    }

    onProgress?.({ phase: 'verify', done: 0, total: 1 });
    const verify = await verifyLiveDeployment(root, ctx, target, url, options);
    onProgress?.({ phase: 'verify', done: 1, total: 1 });

    onProgress?.({ phase: 'record', done: 0, total: 1 });
    const basePath = await resolveSiteBasePath(root);
    const ledgerRes = await recordDeployLedgerEntry(
      root,
      {
        platform: target.platform,
        url,
        ...(target.customDomain === undefined ? {} : { customDomain: target.customDomain }),
        basePath,
        projectOrBucket: projectOrBucketOf(target),
        ...(input.editionTag === undefined ? {} : { editionTag: input.editionTag }),
        verifyStatus: verify?.status ?? 'unverified',
        ...(filesCount === undefined ? {} : { filesCount }),
        note: '从历史记录恢复并同步上线',
        ...(remoteDeploymentId === undefined ? {} : { remoteDeploymentId }),
        ...(commitSha === undefined ? {} : { commitSha }),
        ...(snapshotId === undefined ? {} : { snapshotId }),
      },
      { now, newId },
    );
    onProgress?.({ phase: 'record', done: 1, total: 1 });

    return {
      ok: true,
      platform: target.platform,
      url,
      uploadedCount,
      deletedCount,
      ...(remoteDeploymentId === undefined ? {} : { remoteDeploymentId }),
      ...(commitSha === undefined ? {} : { commitSha }),
      ...(snapshotId === undefined ? {} : { snapshotId }),
      ...(verify === undefined ? {} : { verify }),
      ...(ledgerRes.ok ? { entry: ledgerRes.entry, ledger: ledgerRes.ledger } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      platform: target.platform,
      uploadedCount: 0,
      deletedCount: 0,
      error: sanitizeSecretText(err instanceof Error ? err.message : String(err), secrets),
    };
  }
}
