import type { CommandContext } from '../../types.js';
import { fetchWithTimeoutAndRetry, type DeployFetchRetryOptions } from '../http.js';
import {
  MANAGED_MANIFEST_FILE,
  PROTECTED_REMOTE_FILES,
  collectDeployReadyBundle,
  computeGitBlobSha1,
  computeManagedDiff,
  parseManagedManifest,
  serializeManagedManifest,
} from '../manifest.js';
import {
  sanitizeSecretText,
  type DeployBundleFile,
  type DeployBundleSummary,
  type DeploySyncNotice,
  type DeploySyncPlan,
  type DeploySyncProgress,
  type GitHubPagesCredentials,
  type GitHubPagesTarget,
} from '../types.js';

const DEFAULT_GH_API = 'https://api.github.com';
const BLOB_UPLOAD_CONCURRENCY = 6;

export interface GitHubProviderOptions {
  readonly fetchImpl?: typeof fetch;
  readonly apiBaseUrl?: string;
  readonly now?: () => Date;
  readonly pollIntervalMs?: number;
  readonly maxPollAttempts?: number;
  readonly requestTimeoutMs?: number;
  readonly retryBaseMs?: number;
}

interface GitHubTreeItem {
  readonly path: string;
  readonly mode: string;
  readonly type: string;
  readonly sha: string;
}

function repoPrefixOf(publishDir: '/' | '/docs'): string {
  return publishDir === '/docs' ? 'docs/' : '';
}

function toRepoPath(publishDir: '/' | '/docs', relPath: string): string {
  const clean = relPath.replace(/^\/+/u, '');
  const prefix = repoPrefixOf(publishDir);
  return `${prefix}${clean}`;
}

function fromRepoPath(publishDir: '/' | '/docs', repoPath: string): string | null {
  const prefix = repoPrefixOf(publishDir);
  if (prefix === '') return repoPath;
  return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : null;
}

function resolveGitHubPagesUrl(target: GitHubPagesTarget, pagesApiUrl?: string): string {
  if (target.customDomain !== undefined && target.customDomain.trim() !== '') {
    return `https://${target.customDomain
      .trim()
      .replace(/^https?:\/\//iu, '')
      .replace(/\/+$/u, '')}`;
  }
  if (pagesApiUrl !== undefined && pagesApiUrl.trim() !== '') {
    return pagesApiUrl.trim().replace(/\/+$/u, '');
  }
  const owner = target.owner.trim();
  const repo = target.repo.trim();
  if (repo.toLowerCase() === `${owner.toLowerCase()}.github.io`) {
    return `https://${owner.toLowerCase()}.github.io`;
  }
  return `https://${owner.toLowerCase()}.github.io/${repo}`;
}

function retryOptsOf(
  options: GitHubProviderOptions,
  override?: DeployFetchRetryOptions,
): DeployFetchRetryOptions {
  return {
    ...(options.requestTimeoutMs === undefined ? {} : { timeoutMs: options.requestTimeoutMs }),
    ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
    ...(override ?? {}),
  };
}

const EMPTY_REPO_ERROR_MSG =
  '目标 GitHub 仓库当前完全为空（无任何提交记录），Git Data API 无法直接写入。请先在仓库初始化至少一笔提交（例如创建 README）后再同步。';

async function ghFetch<T>(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
  secrets: readonly string[],
  init?: RequestInit & { readonly allowStatuses?: readonly number[] },
  retryOpts?: DeployFetchRetryOptions,
): Promise<{ readonly status: number; readonly data: T | null }> {
  const headers = new Headers(init?.headers);
  headers.set('authorization', `Bearer ${token}`);
  headers.set('accept', 'application/vnd.github+json');
  headers.set('x-github-api-version', '2022-11-28');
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
  const allowed = init?.allowStatuses ?? [];
  if (allowed.includes(res.status)) {
    return { status: res.status, data: null };
  }
  let rawText: string;
  try {
    rawText = await res.text();
  } catch {
    rawText = '';
  }
  let parsed: unknown = null;
  if (rawText.trim() !== '') {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { message?: unknown }).message === 'string'
        ? (parsed as { message: string }).message
        : `HTTP ${String(res.status)}`;
    if (res.status === 409 && /empty/iu.test(errMsg)) {
      throw new Error(EMPTY_REPO_ERROR_MSG);
    }
    throw new Error(`GitHub API 请求失败：${sanitizeSecretText(errMsg, secrets)}`);
  }
  return { status: res.status, data: parsed as T };
}

async function fetchRepoAndPagesState(
  target: GitHubPagesTarget,
  creds: GitHubPagesCredentials,
  options: GitHubProviderOptions,
): Promise<{
  readonly resolvedUrl: string;
  readonly notices: readonly DeploySyncNotice[];
}> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? DEFAULT_GH_API).replace(/\/+$/u, '');
  const owner = encodeURIComponent(target.owner.trim());
  const repo = encodeURIComponent(target.repo.trim());
  const secrets = [creds.token];

  const repoResp = await ghFetch<{
    readonly permissions?: { readonly push?: boolean; readonly admin?: boolean };
  }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}`,
    creds.token,
    secrets,
    { method: 'GET' },
    retryOptsOf(options),
  );

  if (repoResp.data?.permissions?.push !== true) {
    throw new Error(
      '当前访问令牌对该仓库缺少写入权限（permissions.push 不为 true），无法推送发布文件。',
    );
  }

  const notices: DeploySyncNotice[] = [];
  const pagesResp = await ghFetch<{
    readonly html_url?: string;
    readonly source?: { readonly branch?: string; readonly path?: string };
  }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/pages`,
    creds.token,
    secrets,
    {
      method: 'GET',
      allowStatuses: [404, 403],
    },
    retryOptsOf(options),
  );

  if (pagesResp.status === 404) {
    notices.push({
      code: 'github.pages_not_enabled',
      severity: 'warning',
      message:
        '尚未检测到仓库 Pages 站点配置，推送文件后请在仓库 Settings → Pages 绑定对应分支与目录。',
    });
  } else if (pagesResp.status === 403) {
    notices.push({
      code: 'github.pages_permission_limited',
      severity: 'warning',
      message:
        '当前访问令牌缺少 Pages 读取权限（pages:read），无法自动核验仓库 Pages 配置，将按默认推导地址继续。',
    });
  } else if (pagesResp.data?.source !== undefined) {
    const srcBranch = pagesResp.data.source.branch;
    const srcPath = pagesResp.data.source.path;
    if (
      (srcBranch !== undefined && srcBranch !== target.branch.trim()) ||
      (srcPath !== undefined && srcPath !== target.publishDir)
    ) {
      notices.push({
        code: 'github.pages_source_mismatch',
        severity: 'warning',
        message: `仓库当前 Pages 来源为 ${srcBranch ?? '?'}:${srcPath ?? '?'}，与本次目标 ${target.branch}:${target.publishDir} 不一致。`,
      });
    }
  }

  return {
    resolvedUrl: resolveGitHubPagesUrl(target, pagesResp.data?.html_url),
    notices,
  };
}

async function fetchBranchTreeAndManifest(
  apiBase: string,
  fetchImpl: typeof fetch,
  target: GitHubPagesTarget,
  token: string,
  secrets: readonly string[],
  retryOpts?: DeployFetchRetryOptions,
): Promise<{
  readonly headCommitSha: string | null;
  readonly headTreeSha: string | null;
  readonly remoteHashByPath: Map<string, string>;
  readonly previousManagedPaths: Set<string>;
}> {
  const owner = encodeURIComponent(target.owner.trim());
  const repo = encodeURIComponent(target.repo.trim());
  const branch = target.branch.trim();
  const refPath = branch.split('/').map(encodeURIComponent).join('/');

  const refResp = await ghFetch<{ readonly object?: { readonly sha?: string } }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/ref/heads/${refPath}`,
    token,
    secrets,
    { method: 'GET', allowStatuses: [404, 409] },
    retryOpts,
  );

  if (refResp.status === 409) {
    throw new Error(EMPTY_REPO_ERROR_MSG);
  }

  if (refResp.status === 404 || refResp.data?.object?.sha === undefined) {
    return {
      headCommitSha: null,
      headTreeSha: null,
      remoteHashByPath: new Map(),
      previousManagedPaths: new Set(),
    };
  }

  const headCommitSha = refResp.data.object.sha;
  const commitResp = await ghFetch<{ readonly tree?: { readonly sha?: string } }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/commits/${encodeURIComponent(headCommitSha)}`,
    token,
    secrets,
    { method: 'GET' },
    retryOpts,
  );
  const headTreeSha = commitResp.data?.tree?.sha ?? null;
  if (headTreeSha === null) {
    return {
      headCommitSha,
      headTreeSha: null,
      remoteHashByPath: new Map(),
      previousManagedPaths: new Set(),
    };
  }

  const treeResp = await ghFetch<{
    readonly tree?: readonly GitHubTreeItem[];
    readonly truncated?: boolean;
  }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(headTreeSha)}?recursive=1`,
    token,
    secrets,
    { method: 'GET' },
    retryOpts,
  );

  if (treeResp.data?.truncated === true) {
    throw new Error(
      'GitHub 返回的目录树已被截断（truncated: true），为避免增量比对误删文件，已中止同步。',
    );
  }

  const remoteHashByPath = new Map<string, string>();
  let manifestBlobSha: string | null = null;
  for (const entry of treeResp.data?.tree ?? []) {
    if (entry.type !== 'blob') continue;
    const rel = fromRepoPath(target.publishDir, entry.path);
    if (rel === null) continue;
    if (rel === MANAGED_MANIFEST_FILE) {
      manifestBlobSha = entry.sha;
      continue;
    }
    remoteHashByPath.set(rel, entry.sha);
  }

  const previousManagedPaths = new Set<string>();
  if (manifestBlobSha !== null) {
    const blobResp = await ghFetch<{ readonly content?: string; readonly encoding?: string }>(
      fetchImpl,
      `${apiBase}/repos/${owner}/${repo}/git/blobs/${encodeURIComponent(manifestBlobSha)}`,
      token,
      secrets,
      { method: 'GET' },
      retryOpts,
    );
    if (typeof blobResp.data?.content === 'string') {
      const decoded = Buffer.from(blobResp.data.content.replaceAll(/\s+/gu, ''), 'base64').toString(
        'utf8',
      );
      const parsed = parseManagedManifest(decoded);
      if (parsed !== null) {
        for (const p of parsed.files) {
          previousManagedPaths.add(p);
        }
      }
    }
  }

  return {
    headCommitSha,
    headTreeSha,
    remoteHashByPath,
    previousManagedPaths,
  };
}

export async function preflightGitHubPages(
  root: string,
  ctx: CommandContext,
  target: GitHubPagesTarget,
  creds: GitHubPagesCredentials,
  options: GitHubProviderOptions = {},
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
  const secrets = [creds.token];
  try {
    const state = await fetchRepoAndPagesState(target, creds, options);
    return {
      ok: true,
      resolvedUrl: state.resolvedUrl,
      notices: state.notices,
      bundle: collected.summary,
    };
  } catch (err) {
    return {
      ok: false,
      notices: [
        {
          code: 'github.permission_or_repo_error',
          severity: 'error',
          message: sanitizeSecretText(err instanceof Error ? err.message : String(err), secrets),
        },
      ],
      bundle: collected.summary,
    };
  }
}

export async function planGitHubPages(
  root: string,
  ctx: CommandContext,
  target: GitHubPagesTarget,
  creds: GitHubPagesCredentials,
  options: GitHubProviderOptions = {},
): Promise<DeploySyncPlan> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? DEFAULT_GH_API).replace(/\/+$/u, '');
  const secrets = [creds.token];

  const collected = await collectDeployReadyBundle(root, ctx);
  if (!collected.ok) {
    throw new Error(`导出产物未就绪（${collected.failure.errorKind}），请先构建正式站点。`);
  }

  const state = await fetchRepoAndPagesState(target, creds, options);
  const remote = await fetchBranchTreeAndManifest(
    apiBase,
    fetchImpl,
    target,
    creds.token,
    secrets,
    retryOptsOf(options),
  );
  const diff = computeManagedDiff(
    collected.files,
    remote.previousManagedPaths,
    remote.remoteHashByPath,
    (file) => computeGitBlobSha1(file.bytes),
  );

  const notices: DeploySyncNotice[] = [...state.notices];
  if (remote.headCommitSha !== null && remote.previousManagedPaths.size === 0) {
    notices.push({
      code: 'github.first_managed_manifest',
      severity: 'info',
      message: '首次同步将建立光影工坊专属文件清单，仓库中既有 README、CNAME 等文件不会被删除。',
    });
  }

  return {
    platform: 'github-pages',
    bundle: collected.summary,
    diff,
    notices,
    managedManifestFound: remote.previousManagedPaths.size > 0,
    resolvedUrl: state.resolvedUrl,
  };
}

async function createBlobsInBatches(
  fetchImpl: typeof fetch,
  apiBase: string,
  owner: string,
  repo: string,
  token: string,
  secrets: readonly string[],
  items: readonly { readonly repoPath: string; readonly bytes: Uint8Array }[],
  onProgress?: (done: number, total: number) => void,
  retryOpts?: DeployFetchRetryOptions,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const controller = new AbortController();
  let nextIdx = 0;
  let done = 0;

  async function worker(): Promise<void> {
    while (true) {
      if (controller.signal.aborted) return;
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) return;
      const item = items[idx]!;
      const created = await ghFetch<{ readonly sha: string }>(
        fetchImpl,
        `${apiBase}/repos/${owner}/${repo}/git/blobs`,
        token,
        secrets,
        {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            content: Buffer.from(item.bytes).toString('base64'),
            encoding: 'base64',
          }),
        },
        retryOpts,
      );
      if (typeof created.data?.sha !== 'string') {
        throw new Error(`创建 Git Blob 失败：${item.repoPath}`);
      }
      result.set(item.repoPath, created.data.sha);
      done += 1;
      onProgress?.(done, items.length);
    }
  }

  const workers = Array.from({ length: Math.min(BLOB_UPLOAD_CONCURRENCY, items.length) }, () =>
    worker(),
  );
  try {
    await Promise.all(workers);
  } catch (error) {
    controller.abort(error);
    throw error;
  }
  return result;
}

export async function syncGitHubPages(
  root: string,
  ctx: CommandContext,
  target: GitHubPagesTarget,
  creds: GitHubPagesCredentials,
  options: GitHubProviderOptions = {},
  onProgress?: (p: DeploySyncProgress) => void,
): Promise<{
  readonly url: string;
  readonly commitSha: string;
  readonly uploadedCount: number;
  readonly deletedCount: number;
  readonly skippedCount: number;
  readonly filesCount: number;
}> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? DEFAULT_GH_API).replace(/\/+$/u, '');
  const now = options.now ?? (() => new Date());
  const owner = encodeURIComponent(target.owner.trim());
  const repo = encodeURIComponent(target.repo.trim());
  const branch = target.branch.trim();
  const secrets = [creds.token];

  onProgress?.({ phase: 'preflight', done: 0, total: 1 });
  const collected = await collectDeployReadyBundle(root, ctx);
  if (!collected.ok) {
    throw new Error(`导出产物未就绪（${collected.failure.errorKind}），请先构建正式站点。`);
  }
  const state = await fetchRepoAndPagesState(target, creds, options);

  onProgress?.({ phase: 'diff', done: 0, total: collected.files.length });
  const remote = await fetchBranchTreeAndManifest(
    apiBase,
    fetchImpl,
    target,
    creds.token,
    secrets,
    retryOptsOf(options),
  );
  const diff = computeManagedDiff(
    collected.files,
    remote.previousManagedPaths,
    remote.remoteHashByPath,
    (file) => computeGitBlobSha1(file.bytes),
  );

  const fileByPath = new Map<string, DeployBundleFile>();
  for (const f of collected.files) {
    fileByPath.set(f.path, f);
  }
  const changedRelPaths = [...diff.added, ...diff.updated];
  const manifestBytes = new TextEncoder().encode(
    serializeManagedManifest(
      'github-pages',
      collected.files.map((f) => f.path),
      now(),
    ),
  );

  const blobJobs: { readonly repoPath: string; readonly bytes: Uint8Array }[] = [
    ...changedRelPaths.map((rel) => ({
      repoPath: toRepoPath(target.publishDir, rel),
      bytes: fileByPath.get(rel)!.bytes,
    })),
    {
      repoPath: toRepoPath(target.publishDir, MANAGED_MANIFEST_FILE),
      bytes: manifestBytes,
    },
  ];

  const uploadedBlobs = await createBlobsInBatches(
    fetchImpl,
    apiBase,
    owner,
    repo,
    creds.token,
    secrets,
    blobJobs,
    (done, total) => onProgress?.({ phase: 'upload', done, total }),
    retryOptsOf(options),
  );

  const treeEntries: {
    readonly path: string;
    readonly mode: '100644';
    readonly type: 'blob';
    readonly sha: string | null;
  }[] = [];

  for (const [repoPath, sha] of uploadedBlobs.entries()) {
    treeEntries.push({ path: repoPath, mode: '100644', type: 'blob', sha });
  }
  for (const delRel of diff.deleted) {
    treeEntries.push({
      path: toRepoPath(target.publishDir, delRel),
      mode: '100644',
      type: 'blob',
      sha: null,
    });
  }

  onProgress?.({ phase: 'cleanup', done: 0, total: 1 });
  const createdTree = await ghFetch<{ readonly sha: string }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/trees`,
    creds.token,
    secrets,
    {
      method: 'POST',
      body: JSON.stringify({
        ...(remote.headTreeSha === null ? {} : { base_tree: remote.headTreeSha }),
        tree: treeEntries,
      }),
    },
    retryOptsOf(options, { maxRetries: 0 }),
  );
  if (typeof createdTree.data?.sha !== 'string') {
    throw new Error('创建 GitHub Git Tree 失败。');
  }

  const createdCommit = await ghFetch<{ readonly sha: string }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/commits`,
    creds.token,
    secrets,
    {
      method: 'POST',
      body: JSON.stringify({
        message: `deploy(site): sync ${String(collected.files.length)} files via Light Studio`,
        tree: createdTree.data.sha,
        ...(remote.headCommitSha === null ? {} : { parents: [remote.headCommitSha] }),
      }),
    },
    retryOptsOf(options, { maxRetries: 0 }),
  );
  const newCommitSha = createdCommit.data?.sha;
  if (typeof newCommitSha !== 'string') {
    throw new Error('创建 GitHub 提交失败。');
  }

  if (remote.headCommitSha === null) {
    await ghFetch(
      fetchImpl,
      `${apiBase}/repos/${owner}/${repo}/git/refs`,
      creds.token,
      secrets,
      {
        method: 'POST',
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: newCommitSha }),
      },
      retryOptsOf(options, { maxRetries: 0 }),
    );
  } else {
    const refPath = branch.split('/').map(encodeURIComponent).join('/');
    await ghFetch(
      fetchImpl,
      `${apiBase}/repos/${owner}/${repo}/git/refs/heads/${refPath}`,
      creds.token,
      secrets,
      {
        method: 'PATCH',
        body: JSON.stringify({ sha: newCommitSha, force: false }),
      },
      retryOptsOf(options, { maxRetries: 0 }),
    );
  }
  onProgress?.({ phase: 'poll', done: 1, total: 1 });

  return {
    url: state.resolvedUrl,
    commitSha: newCommitSha,
    uploadedCount: changedRelPaths.length,
    deletedCount: diff.deleted.length,
    skippedCount: diff.unchangedCount,
    filesCount: collected.files.length,
  };
}

export async function rollbackGitHubPages(
  target: GitHubPagesTarget,
  creds: GitHubPagesCredentials,
  targetCommitSha: string,
  options: GitHubProviderOptions = {},
  onProgress?: (p: DeploySyncProgress) => void,
): Promise<{
  readonly url: string;
  readonly commitSha: string;
  readonly restoredCount: number;
  readonly deletedCount: number;
}> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? DEFAULT_GH_API).replace(/\/+$/u, '');
  const owner = encodeURIComponent(target.owner.trim());
  const repo = encodeURIComponent(target.repo.trim());
  const branch = target.branch.trim();
  const secrets = [creds.token];

  onProgress?.({ phase: 'preflight', done: 0, total: 1 });
  const state = await fetchRepoAndPagesState(target, creds, options);
  const remote = await fetchBranchTreeAndManifest(
    apiBase,
    fetchImpl,
    target,
    creds.token,
    secrets,
    retryOptsOf(options),
  );
  if (remote.headCommitSha === null || remote.headTreeSha === null) {
    throw new Error('目标发布分支尚无提交记录，无法执行版本恢复。');
  }

  const targetCommitResp = await ghFetch<{ readonly tree?: { readonly sha?: string } }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/commits/${encodeURIComponent(targetCommitSha.trim())}`,
    creds.token,
    secrets,
    { method: 'GET' },
    retryOptsOf(options),
  );
  const targetTreeSha = targetCommitResp.data?.tree?.sha;
  if (typeof targetTreeSha !== 'string') {
    throw new Error(`找不到目标提交记录：${targetCommitSha}`);
  }

  const targetTreeResp = await ghFetch<{
    readonly tree?: readonly GitHubTreeItem[];
    readonly truncated?: boolean;
  }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(targetTreeSha)}?recursive=1`,
    creds.token,
    secrets,
    { method: 'GET' },
    retryOptsOf(options),
  );

  if (targetTreeResp.data?.truncated === true) {
    throw new Error(
      'GitHub 返回的目标提交目录树已被截断（truncated: true），为避免误删文件，已中止版本恢复。',
    );
  }

  const targetBlobByRel = new Map<string, string>();
  let targetManifestBlobSha: string | null = null;
  for (const entry of targetTreeResp.data?.tree ?? []) {
    if (entry.type !== 'blob') continue;
    const rel = fromRepoPath(target.publishDir, entry.path);
    if (rel === null) continue;
    if (rel === MANAGED_MANIFEST_FILE) {
      targetManifestBlobSha = entry.sha;
    } else {
      targetBlobByRel.set(rel, entry.sha);
    }
  }

  if (targetManifestBlobSha === null) {
    throw new Error('目标历史提交未记录受管清单，为保护同仓库其他文件，已取消自动恢复。');
  }

  const manifestBlobResp = await ghFetch<{ readonly content?: string }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/blobs/${encodeURIComponent(targetManifestBlobSha)}`,
    creds.token,
    secrets,
    { method: 'GET' },
    retryOptsOf(options),
  );
  const decodedManifest = Buffer.from(
    (manifestBlobResp.data?.content ?? '').replaceAll(/\s+/gu, ''),
    'base64',
  ).toString('utf8');
  const targetManifest = parseManagedManifest(decodedManifest);
  if (targetManifest === null) {
    throw new Error('目标历史提交的受管清单损坏，无法安全恢复。');
  }

  const targetFilesSet = new Set(targetManifest.files);
  const treeEntries: {
    readonly path: string;
    readonly mode: '100644';
    readonly type: 'blob';
    readonly sha: string | null;
  }[] = [];

  let restoredCount = 0;
  for (const rel of targetManifest.files) {
    const sha = targetBlobByRel.get(rel);
    if (sha !== undefined) {
      treeEntries.push({
        path: toRepoPath(target.publishDir, rel),
        mode: '100644',
        type: 'blob',
        sha,
      });
      restoredCount += 1;
    }
  }
  treeEntries.push({
    path: toRepoPath(target.publishDir, MANAGED_MANIFEST_FILE),
    mode: '100644',
    type: 'blob',
    sha: targetManifestBlobSha,
  });

  let deletedCount = 0;
  for (const headManaged of remote.previousManagedPaths) {
    if (!targetFilesSet.has(headManaged) && !PROTECTED_REMOTE_FILES.has(headManaged)) {
      treeEntries.push({
        path: toRepoPath(target.publishDir, headManaged),
        mode: '100644',
        type: 'blob',
        sha: null,
      });
      deletedCount += 1;
    }
  }

  onProgress?.({ phase: 'upload', done: 1, total: 1 });
  const createdTree = await ghFetch<{ readonly sha: string }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/trees`,
    creds.token,
    secrets,
    {
      method: 'POST',
      body: JSON.stringify({
        base_tree: remote.headTreeSha,
        tree: treeEntries,
      }),
    },
    retryOptsOf(options, { maxRetries: 0 }),
  );
  if (typeof createdTree.data?.sha !== 'string') {
    throw new Error('构建版本恢复提交树失败。');
  }

  const createdCommit = await ghFetch<{ readonly sha: string }>(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/commits`,
    creds.token,
    secrets,
    {
      method: 'POST',
      body: JSON.stringify({
        message: `revert(site): restore managed files from ${targetCommitSha.slice(0, 7)}`,
        tree: createdTree.data.sha,
        parents: [remote.headCommitSha],
      }),
    },
    retryOptsOf(options, { maxRetries: 0 }),
  );
  const newCommitSha = createdCommit.data?.sha;
  if (typeof newCommitSha !== 'string') {
    throw new Error('创建版本恢复提交失败。');
  }

  const refPath = branch.split('/').map(encodeURIComponent).join('/');
  await ghFetch(
    fetchImpl,
    `${apiBase}/repos/${owner}/${repo}/git/refs/heads/${refPath}`,
    creds.token,
    secrets,
    {
      method: 'PATCH',
      body: JSON.stringify({ sha: newCommitSha, force: false }),
    },
    retryOptsOf(options, { maxRetries: 0 }),
  );
  onProgress?.({ phase: 'poll', done: 1, total: 1 });

  return {
    url: state.resolvedUrl,
    commitSha: newCommitSha,
    restoredCount,
    deletedCount,
  };
}
