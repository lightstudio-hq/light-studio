import {
  CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES,
  CLOUDFLARE_MAX_FILE_BYTES,
} from '../../commands/deploy-check.js';
import type { CommandContext } from '../../types.js';
import { cloudflareAssetHash } from '../blake3.js';
import { fetchWithTimeoutAndRetry, type DeployFetchRetryOptions } from '../http.js';
import {
  collectDeployReadyBundle,
  isValidBranchRef,
  isValidDeployPathSegment,
} from '../manifest.js';
import {
  sanitizeSecretText,
  type CloudflarePagesCredentials,
  type CloudflarePagesTarget,
  type DeployBundleFile,
  type DeployBundleSummary,
  type DeploySyncNotice,
  type DeploySyncPlan,
  type DeploySyncProgress,
} from '../types.js';

const DEFAULT_CF_API = 'https://api.cloudflare.com/client/v4';
const CHECK_MISSING_BATCH = 1000;
const UPLOAD_MAX_BATCH_BYTES = 20 * 1024 * 1024;
const UPLOAD_MAX_BATCH_COUNT = 200;
const CF_PAGES_CONTROL_FILES = new Set(['_headers', '_redirects', '_routes.json']);

function isCloudflareControlFile(file: DeployBundleFile): boolean {
  return CF_PAGES_CONTROL_FILES.has(file.path);
}

export interface CloudflareProviderOptions {
  readonly fetchImpl?: typeof fetch;
  readonly apiBaseUrl?: string;
  readonly pollIntervalMs?: number;
  readonly maxPollAttempts?: number;
  readonly requestTimeoutMs?: number;
  readonly retryBaseMs?: number;
}

interface CfEnvelope<T> {
  readonly success?: boolean;
  readonly result?: T;
  readonly errors?: readonly { readonly message?: string; readonly code?: number }[];
}

function findDoubleWildcardRule(headersText: string): string | null {
  for (const rawLine of headersText.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (
      line === '' ||
      line.startsWith('#') ||
      rawLine.startsWith(' ') ||
      rawLine.startsWith('\t')
    ) {
      continue;
    }
    if ((line.match(/\*/gu)?.length ?? 0) > 1) {
      return line;
    }
  }
  return null;
}

function retryOptsOf(
  options: CloudflareProviderOptions,
  override?: DeployFetchRetryOptions,
): DeployFetchRetryOptions {
  return {
    ...(options.requestTimeoutMs === undefined ? {} : { timeoutMs: options.requestTimeoutMs }),
    ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
    ...(override ?? {}),
  };
}

async function cfJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  bearer: string,
  secrets: readonly string[],
  init?: RequestInit,
  retryOpts?: DeployFetchRetryOptions,
): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('authorization', `Bearer ${bearer}`);
  if (init?.body !== undefined && typeof init.body === 'string' && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const res = await fetchWithTimeoutAndRetry(
    fetchImpl,
    url,
    {
      ...init,
      headers,
    },
    retryOpts,
  );
  let parsed: CfEnvelope<T> | undefined;
  let parseErrMsg = '';
  try {
    parsed = (await res.json()) as CfEnvelope<T>;
  } catch (err) {
    parseErrMsg = sanitizeSecretText(err instanceof Error ? err.message : String(err), secrets);
  }
  if (parsed === undefined) {
    throw new Error(
      `Cloudflare 接口返回非 JSON 响应（HTTP ${String(res.status)}）：${parseErrMsg}`,
    );
  }
  if (!res.ok || parsed.success !== true) {
    const firstErr = parsed.errors?.[0]?.message ?? `HTTP ${String(res.status)}`;
    throw new Error(`Cloudflare API 拒绝请求：${sanitizeSecretText(firstErr, secrets)}`);
  }
  return parsed.result as T;
}

function resolveProductionUrl(target: CloudflarePagesTarget, subdomain?: string): string {
  if (target.customDomain !== undefined && target.customDomain.trim() !== '') {
    return `https://${target.customDomain
      .trim()
      .replace(/^https?:\/\//iu, '')
      .replace(/\/+$/u, '')}`;
  }
  if (subdomain !== undefined && subdomain.trim() !== '') {
    return subdomain.includes('.') ? `https://${subdomain}` : `https://${subdomain}.pages.dev`;
  }
  return `https://${target.projectName.trim()}.pages.dev`;
}

function validateCloudflareBundleNotices(
  summary: DeployBundleSummary,
  headersText: string,
): DeploySyncNotice[] {
  const notices: DeploySyncNotice[] = [];
  if (summary.maxFileBytes > CLOUDFLARE_MAX_FILE_BYTES) {
    notices.push({
      code: 'cloudflare.max_file_bytes',
      severity: 'error',
      message: `单个文件超过 Cloudflare Pages 的 25 MiB 上限：${summary.maxFilePath}。`,
    });
  }
  const badRule = findDoubleWildcardRule(headersText);
  if (badRule !== null) {
    notices.push({
      code: 'cloudflare.headers_double_wildcard',
      severity: 'error',
      message: `_headers 中存在含多个星号的路径规则（${badRule}），会被 Cloudflare Pages 忽略。`,
    });
  }
  if (summary.totalFiles > CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES) {
    notices.push({
      code: 'cloudflare.over_web_drop_cap',
      severity: 'info',
      message: `当前站点共 ${String(summary.totalFiles)} 个文件，桌面直传通道会自动绕开网页拖拽的 1,000 文件限制。`,
    });
  }
  return notices;
}

function encodeCfTargetSegments(target: CloudflarePagesTarget): {
  readonly accountId: string;
  readonly projectName: string;
} {
  const rawAccount = target.accountId.trim();
  const rawProject = target.projectName.trim();
  if (!isValidDeployPathSegment(rawAccount)) {
    throw new Error(`非法的 Cloudflare accountId：${rawAccount}`);
  }
  if (!isValidDeployPathSegment(rawProject)) {
    throw new Error(`非法的 Cloudflare projectName：${rawProject}`);
  }
  if (target.branch.trim() !== '' && !isValidBranchRef(target.branch)) {
    throw new Error(`非法的 Cloudflare 分支名称：${target.branch}`);
  }
  return {
    accountId: encodeURIComponent(rawAccount),
    projectName: encodeURIComponent(rawProject),
  };
}

async function verifyProjectAndUrl(
  target: CloudflarePagesTarget,
  creds: CloudflarePagesCredentials,
  options: CloudflareProviderOptions,
): Promise<{ readonly resolvedUrl: string; readonly productionBranch?: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? DEFAULT_CF_API).replace(/\/+$/u, '');
  const { accountId, projectName } = encodeCfTargetSegments(target);
  const projectInfo = await cfJson<{
    readonly subdomain?: string;
    readonly production_branch?: string;
  }>(
    fetchImpl,
    `${apiBase}/accounts/${accountId}/pages/projects/${projectName}`,
    creds.apiToken,
    [creds.apiToken],
    { method: 'GET' },
    retryOptsOf(options),
  );
  const productionBranch = projectInfo?.production_branch?.trim();
  return {
    resolvedUrl: resolveProductionUrl(target, projectInfo?.subdomain),
    ...(productionBranch ? { productionBranch } : {}),
  };
}

export async function preflightCloudflarePages(
  root: string,
  ctx: CommandContext,
  target: CloudflarePagesTarget,
  creds: CloudflarePagesCredentials,
  options: CloudflareProviderOptions = {},
): Promise<{
  readonly ok: boolean;
  readonly resolvedUrl?: string;
  readonly notices: readonly DeploySyncNotice[];
  readonly bundle: DeployBundleSummary | null;
}> {
  const collected = await collectDeployReadyBundle(root, ctx);
  if (!collected.ok) {
    return {
      ok: false,
      notices: [
        {
          code: 'bundle.not_ready',
          severity: 'error',
          message: `导出产物尚未就绪（${collected.failure.errorKind}），请先构建正式站点。`,
        },
      ],
      bundle: null,
    };
  }
  const notices = validateCloudflareBundleNotices(collected.summary, collected.headersText);
  const secrets = [creds.apiToken];
  try {
    const info = await verifyProjectAndUrl(target, creds, options);
    const hasError = notices.some((n) => n.severity === 'error');
    return {
      ok: !hasError,
      resolvedUrl: info.resolvedUrl,
      notices,
      bundle: collected.summary,
    };
  } catch (err) {
    return {
      ok: false,
      notices: [
        ...notices,
        {
          code: 'cloudflare.auth_or_project_error',
          severity: 'error',
          message: sanitizeSecretText(err instanceof Error ? err.message : String(err), secrets),
        },
      ],
      bundle: collected.summary,
    };
  }
}

async function getUploadJwtAndMissing(
  target: CloudflarePagesTarget,
  creds: CloudflarePagesCredentials,
  files: readonly DeployBundleFile[],
  options: CloudflareProviderOptions,
): Promise<{
  readonly uploadJwt: string;
  readonly resolvedUrl: string;
  readonly productionBranch?: string;
  readonly manifest: Record<string, string>;
  readonly hashByPath: Map<string, string>;
  readonly missingHashes: Set<string>;
  readonly assetFiles: readonly DeployBundleFile[];
  readonly controlFiles: readonly DeployBundleFile[];
}> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? DEFAULT_CF_API).replace(/\/+$/u, '');
  const { accountId, projectName } = encodeCfTargetSegments(target);
  const secrets = [creds.apiToken];

  const { resolvedUrl, productionBranch } = await verifyProjectAndUrl(target, creds, options);
  const trimmedBranch = target.branch.trim();
  if (productionBranch !== undefined && trimmedBranch !== '') {
    if (target.environment === 'production' && trimmedBranch !== productionBranch) {
      throw new Error(
        `表单保存的分支（${trimmedBranch}）与 Cloudflare 项目的生产分支（${productionBranch}）不一致，继续上传会落到预览环境而非生产环境。`,
      );
    }
    if (target.environment === 'preview' && trimmedBranch === productionBranch) {
      throw new Error(
        `预览环境不能使用 Cloudflare 项目的生产分支（${productionBranch}），否则会覆盖线上生产站点。`,
      );
    }
  }
  const tokenResp = await cfJson<{ readonly jwt?: string }>(
    fetchImpl,
    `${apiBase}/accounts/${accountId}/pages/projects/${projectName}/upload-token`,
    creds.apiToken,
    secrets,
    { method: 'GET' },
    retryOptsOf(options),
  );
  const uploadJwt = tokenResp?.jwt?.trim() ?? '';
  if (uploadJwt === '') {
    throw new Error('Cloudflare 未返回有效的 upload-token JWT。');
  }
  const allSecrets = [...secrets, uploadJwt];

  const manifest: Record<string, string> = {};
  const hashByPath = new Map<string, string>();
  const uniqueHashes: string[] = [];
  const seen = new Set<string>();
  const assetFiles: DeployBundleFile[] = [];
  const controlFiles: DeployBundleFile[] = [];

  for (const file of files) {
    if (isCloudflareControlFile(file)) {
      controlFiles.push(file);
      continue;
    }
    assetFiles.push(file);
    const h = cloudflareAssetHash(file.bytes, file.path);
    const manifestKey = `/${file.path}`;
    manifest[manifestKey] = h;
    hashByPath.set(file.path, h);
    if (!seen.has(h)) {
      seen.add(h);
      uniqueHashes.push(h);
    }
  }

  const missingHashes = new Set<string>();
  for (let i = 0; i < uniqueHashes.length; i += CHECK_MISSING_BATCH) {
    const batch = uniqueHashes.slice(i, i + CHECK_MISSING_BATCH);
    const missing = await cfJson<readonly string[]>(
      fetchImpl,
      `${apiBase}/pages/assets/check-missing`,
      uploadJwt,
      allSecrets,
      {
        method: 'POST',
        body: JSON.stringify({ hashes: batch }),
      },
      retryOptsOf(options),
    );
    for (const h of missing ?? []) {
      missingHashes.add(h);
    }
  }

  return {
    uploadJwt,
    resolvedUrl,
    ...(productionBranch === undefined ? {} : { productionBranch }),
    manifest,
    hashByPath,
    missingHashes,
    assetFiles,
    controlFiles,
  };
}

export async function planCloudflarePages(
  root: string,
  ctx: CommandContext,
  target: CloudflarePagesTarget,
  creds: CloudflarePagesCredentials,
  options: CloudflareProviderOptions = {},
): Promise<DeploySyncPlan> {
  const collected = await collectDeployReadyBundle(root, ctx);
  if (!collected.ok) {
    throw new Error(`导出产物未就绪（${collected.failure.errorKind}），请先构建正式站点。`);
  }
  const notices = validateCloudflareBundleNotices(collected.summary, collected.headersText);
  const blocking = notices.find((n) => n.severity === 'error');
  if (blocking !== undefined) {
    throw new Error(blocking.message);
  }

  const { resolvedUrl, hashByPath, missingHashes, assetFiles, controlFiles } =
    await getUploadJwtAndMissing(target, creds, collected.files, options);

  const added: string[] = [];
  let unchangedCount = 0;
  for (const file of assetFiles) {
    const h = hashByPath.get(file.path)!;
    if (missingHashes.has(h)) {
      added.push(file.path);
    } else {
      unchangedCount += 1;
    }
  }
  for (const file of controlFiles) {
    added.push(file.path);
  }

  return {
    platform: 'cloudflare-pages',
    bundle: collected.summary,
    diff: {
      added,
      updated: [],
      deleted: [],
      unchangedCount,
    },
    notices: [
      ...notices,
      {
        code: 'cloudflare.atomic_snapshot',
        severity: 'info',
        message:
          'Cloudflare Pages 每次发布均为全量声明式快照，未包含的文件会自动从新版失效，不会残留旧版本。',
      },
    ],
    managedManifestFound: true,
    resolvedUrl,
  };
}

async function pollCloudflareDeployment(
  fetchImpl: typeof fetch,
  apiBase: string,
  accountId: string,
  projectName: string,
  deploymentId: string,
  bearer: string,
  secrets: readonly string[],
  pollIntervalMs: number,
  maxPollAttempts: number,
  retryOpts?: DeployFetchRetryOptions,
): Promise<{ readonly url?: string }> {
  for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
    const statusObj = await cfJson<{
      readonly url?: string;
      readonly latest_stage?: { readonly name?: string; readonly status?: string };
    }>(
      fetchImpl,
      `${apiBase}/accounts/${accountId}/pages/projects/${projectName}/deployments/${encodeURIComponent(deploymentId)}`,
      bearer,
      secrets,
      { method: 'GET' },
      retryOpts,
    );
    const stageStatus = statusObj?.latest_stage?.status;
    if (stageStatus === 'success') {
      return { ...(statusObj.url === undefined ? {} : { url: statusObj.url }) };
    }
    if (stageStatus === 'failure' || stageStatus === 'canceled') {
      throw new Error(`Cloudflare 部署构建失败（阶段状态：${stageStatus}）`);
    }
    if (pollIntervalMs > 0 && attempt + 1 < maxPollAttempts) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
  }
  throw new Error('等待 Cloudflare Pages 发布生效超时，请稍后检查后台状态。');
}

export async function syncCloudflarePages(
  root: string,
  ctx: CommandContext,
  target: CloudflarePagesTarget,
  creds: CloudflarePagesCredentials,
  options: CloudflareProviderOptions = {},
  onProgress?: (p: DeploySyncProgress) => void,
): Promise<{
  readonly url: string;
  readonly remoteDeploymentId: string;
  readonly uploadedCount: number;
  readonly deletedCount: number;
  readonly skippedCount: number;
  readonly filesCount: number;
}> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? DEFAULT_CF_API).replace(/\/+$/u, '');
  const { accountId, projectName } = encodeCfTargetSegments(target);
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const maxPollAttempts = options.maxPollAttempts ?? 30;
  const secrets = [creds.apiToken];

  onProgress?.({ phase: 'preflight', done: 0, total: 1 });
  const collected = await collectDeployReadyBundle(root, ctx);
  if (!collected.ok) {
    throw new Error(`导出产物未就绪（${collected.failure.errorKind}），请先构建正式站点。`);
  }
  const notices = validateCloudflareBundleNotices(collected.summary, collected.headersText);
  const blocking = notices.find((n) => n.severity === 'error');
  if (blocking !== undefined) {
    throw new Error(blocking.message);
  }

  onProgress?.({ phase: 'diff', done: 0, total: collected.files.length });
  const { uploadJwt, resolvedUrl, manifest, hashByPath, missingHashes, assetFiles, controlFiles } =
    await getUploadJwtAndMissing(target, creds, collected.files, options);
  const allSecrets = [...secrets, uploadJwt];

  const toUpload: { readonly hash: string; readonly file: DeployBundleFile }[] = [];
  const uploadedSeen = new Set<string>();
  let skippedCount = 0;

  for (const file of assetFiles) {
    const h = hashByPath.get(file.path)!;
    if (missingHashes.has(h)) {
      if (!uploadedSeen.has(h)) {
        uploadedSeen.add(h);
        toUpload.push({ hash: h, file });
      }
    } else {
      skippedCount += 1;
    }
  }

  const allHashes = [...new Set(Object.values(manifest))];
  if (toUpload.length > 0) {
    let uploadedBytesDone = 0;
    let index = 0;
    while (index < toUpload.length) {
      const payload: {
        key: string;
        value: string;
        metadata: { contentType: string };
        base64: true;
      }[] = [];
      let batchBytes = 0;
      while (index < toUpload.length && payload.length < UPLOAD_MAX_BATCH_COUNT) {
        const item = toUpload[index]!;
        const b64 = Buffer.from(item.file.bytes).toString('base64');
        const entryBytes =
          Buffer.byteLength(b64, 'utf8') + Buffer.byteLength(item.file.contentType, 'utf8') + 128;
        if (payload.length > 0 && batchBytes + entryBytes > UPLOAD_MAX_BATCH_BYTES) {
          break;
        }
        payload.push({
          key: item.hash,
          value: b64,
          metadata: { contentType: item.file.contentType },
          base64: true,
        });
        batchBytes += entryBytes;
        index += 1;
      }
      const uploadResult = await cfJson<
        boolean | { readonly unsuccessful_keys?: readonly string[] } | null
      >(
        fetchImpl,
        `${apiBase}/pages/assets/upload`,
        uploadJwt,
        allSecrets,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        retryOptsOf(options),
      );
      if (
        uploadResult !== null &&
        typeof uploadResult === 'object' &&
        Array.isArray(uploadResult.unsuccessful_keys) &&
        uploadResult.unsuccessful_keys.length > 0
      ) {
        const sample = uploadResult.unsuccessful_keys
          .slice(0, 3)
          .map((key) => sanitizeSecretText(String(key), allSecrets))
          .join(', ');
        throw new Error(
          `Cloudflare Pages 资源上传存在 ${String(uploadResult.unsuccessful_keys.length)} 个失败文件（示例：${sample}），已中止创建部署。`,
        );
      }
      uploadedBytesDone += payload.length;
      onProgress?.({
        phase: 'upload',
        done: uploadedBytesDone,
        total: toUpload.length,
      });
    }
  }

  for (let i = 0; i < allHashes.length; i += CHECK_MISSING_BATCH) {
    const batch = allHashes.slice(i, i + CHECK_MISSING_BATCH);
    await cfJson(
      fetchImpl,
      `${apiBase}/pages/assets/upsert-hashes`,
      uploadJwt,
      allSecrets,
      {
        method: 'POST',
        body: JSON.stringify({ hashes: batch }),
      },
      retryOptsOf(options),
    );
  }

  onProgress?.({ phase: 'poll', done: 0, total: 1 });
  const form = new FormData();
  form.set('manifest', JSON.stringify(manifest));
  for (const controlFile of controlFiles) {
    form.set(
      controlFile.path,
      new File([new Uint8Array(controlFile.bytes)], controlFile.path, {
        type: controlFile.contentType,
      }),
    );
  }
  const trimmedBranch = target.branch.trim();
  if (trimmedBranch !== '') {
    form.set('branch', trimmedBranch);
  }

  const created = await cfJson<{ readonly id?: string; readonly url?: string }>(
    fetchImpl,
    `${apiBase}/accounts/${accountId}/pages/projects/${projectName}/deployments`,
    creds.apiToken,
    allSecrets,
    {
      method: 'POST',
      body: form,
    },
    retryOptsOf(options, { maxRetries: 0 }),
  );
  const deploymentId = created?.id?.trim() ?? '';
  if (deploymentId === '') {
    throw new Error('Cloudflare 未返回有效的部署编号。');
  }

  const polled = await pollCloudflareDeployment(
    fetchImpl,
    apiBase,
    accountId,
    projectName,
    deploymentId,
    creds.apiToken,
    allSecrets,
    pollIntervalMs,
    maxPollAttempts,
    retryOptsOf(options),
  );
  onProgress?.({ phase: 'poll', done: 1, total: 1 });

  const finalUrl =
    target.environment === 'preview' && (polled.url ?? created.url) !== undefined
      ? (polled.url ?? created.url)!
      : resolvedUrl;

  return {
    url: finalUrl,
    remoteDeploymentId: deploymentId,
    uploadedCount: toUpload.length + controlFiles.length,
    deletedCount: 0,
    skippedCount,
    filesCount: collected.files.length,
  };
}

export async function rollbackCloudflarePages(
  target: CloudflarePagesTarget,
  creds: CloudflarePagesCredentials,
  deploymentId: string,
  options: CloudflareProviderOptions = {},
  onProgress?: (p: DeploySyncProgress) => void,
): Promise<{ readonly url: string; readonly remoteDeploymentId: string }> {
  if (target.environment === 'preview') {
    throw new Error(
      'Cloudflare Pages 仅支持对生产环境（production）部署执行退回，不支持预览环境（preview）。',
    );
  }
  const trimmedDeploymentId = deploymentId.trim();
  if (trimmedDeploymentId === '') {
    throw new Error('缺少需要退回的 Cloudflare Pages 部署编号。');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? DEFAULT_CF_API).replace(/\/+$/u, '');
  const { accountId, projectName } = encodeCfTargetSegments(target);
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const maxPollAttempts = options.maxPollAttempts ?? 30;
  const secrets = [creds.apiToken];

  onProgress?.({ phase: 'poll', done: 0, total: 1 });
  const result = await cfJson<{ readonly id?: string; readonly url?: string }>(
    fetchImpl,
    `${apiBase}/accounts/${accountId}/pages/projects/${projectName}/deployments/${encodeURIComponent(trimmedDeploymentId)}/rollback`,
    creds.apiToken,
    secrets,
    { method: 'POST' },
    retryOptsOf(options, { maxRetries: 0 }),
  );
  const activeId = result?.id?.trim() || trimmedDeploymentId;
  await pollCloudflareDeployment(
    fetchImpl,
    apiBase,
    accountId,
    projectName,
    activeId,
    creds.apiToken,
    secrets,
    pollIntervalMs,
    maxPollAttempts,
    retryOptsOf(options),
  );
  const projectInfo = await verifyProjectAndUrl(target, creds, options);
  onProgress?.({ phase: 'poll', done: 1, total: 1 });

  return {
    url: projectInfo.resolvedUrl,
    remoteDeploymentId: activeId,
  };
}
