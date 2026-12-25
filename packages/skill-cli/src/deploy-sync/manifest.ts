import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, posix } from 'node:path';

import {
  LATEST_SCHEMA_VERSION,
  isProjectRoot,
  readProjectDocument,
  readSchemaVersion,
  writeTextAtomic,
} from '@psb/project-io';

import {
  DIST_DIR,
  envFailure,
  firstManifestEntryMismatch,
  formalLocaleDirectories,
  verifyFormalFreshness,
} from '../export-artifact.js';
import { buildCloudflareHeaders, buildMultiLocaleGatewayHtml } from '../export-scaffold.js';
import { preconditionError, versionError, type CliFailure } from '../errors.js';
import type { CommandContext } from '../types.js';
import { normalizeOssRegion } from './oss-v4-sign.js';
import {
  isSyncPlatform,
  type AlibabaOssTarget,
  type CloudflarePagesTarget,
  type DeployBundleFile,
  type DeployBundleSummary,
  type DeployDiffSummary,
  type DeploySyncTarget,
  type DeployTargetsStore,
  type GitHubPagesTarget,
  type SyncPlatform,
} from './types.js';

export const MANAGED_MANIFEST_FILE = '.psb-sync-manifest.json';
export const DEPLOY_TARGETS_RELATIVE_PATH = '.studio/deploy-targets.json';
export const MANAGED_MANIFEST_VERSION = 1 as const;
export const PROTECTED_REMOTE_FILES = new Set(['CNAME', MANAGED_MANIFEST_FILE]);

export interface ManagedSyncManifest {
  readonly schemaVersion: typeof MANAGED_MANIFEST_VERSION;
  readonly platform: SyncPlatform;
  readonly updatedAt: string;
  readonly files: readonly string[];
}

const SECRET_TOKEN_RE =
  /\b(?:ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|LTAI[A-Za-z0-9]{8,}|AKID[A-Za-z0-9]{8,}|sk-[A-Za-z0-9]{10,}|Bearer\s+[A-Za-z0-9._-]{8,})/u;
const SECRET_KV_RE =
  /(?:access[_-]?key[_-]?secret|secret[_-]?key|api[_-]?key|password|token)\s*[:=]/iu;

function containsPotentialSecret(value: string): boolean {
  return SECRET_TOKEN_RE.test(value) || SECRET_KV_RE.test(value);
}

export function sha256HexBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function computeGitBlobSha1(bytes: Uint8Array): string {
  return createHash('sha1')
    .update(`blob ${String(bytes.byteLength)}\0`, 'utf8')
    .update(bytes)
    .digest('hex');
}

export function contentTypeForPath(relPath: string): string {
  const ext = extname(relPath).toLowerCase();
  switch (ext) {
    case '.html':
    case '.htm':
      return 'text/html; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.js':
    case '.mjs':
      return 'text/javascript; charset=utf-8';
    case '.json':
    case '.webmanifest':
      return 'application/json; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.avif':
      return 'image/avif';
    case '.webp':
      return 'image/webp';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.woff2':
      return 'font/woff2';
    case '.woff':
      return 'font/woff';
    case '.xml':
      return 'application/xml; charset=utf-8';
    case '.txt':
      return 'text/plain; charset=utf-8';
    default:
      if (posix.basename(relPath) === '_headers') {
        return 'text/plain; charset=utf-8';
      }
      return 'application/octet-stream';
  }
}

export function cacheControlForPath(relPath: string): string {
  const normalized = relPath.replaceAll('\\', '/').replace(/^\/+/u, '');
  if (normalized.endsWith('.html') || normalized.endsWith('.htm')) {
    return 'no-cache';
  }
  if (normalized.startsWith('assets/') || /^[^/]+\/assets\//u.test(normalized)) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=3600';
}

function normalizePosixRel(raw: string): string {
  return raw.replaceAll('\\', '/').replace(/^\/+/u, '');
}

function hasControlChar(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function isSafeRemoteRelativePath(raw: string): boolean {
  if (raw.length === 0 || hasControlChar(raw) || raw.includes('\\') || raw.startsWith('/')) {
    return false;
  }
  return raw.split('/').every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

async function walkBundleDir(
  dir: string,
  prefix: string,
  out: { name: string; fullPath: string }[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await walkBundleDir(full, rel, out);
    } else if (entry.isFile()) {
      out.push({ name: normalizePosixRel(rel), fullPath: full });
    }
  }
}

export type CollectBundleResult =
  | {
      readonly ok: true;
      readonly summary: DeployBundleSummary;
      readonly files: readonly DeployBundleFile[];
      readonly headersText: string;
    }
  | {
      readonly ok: false;
      readonly failure: CliFailure;
    };

export async function collectDeployReadyBundle(
  root: string,
  ctx: CommandContext,
): Promise<CollectBundleResult> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  const found = await readSchemaVersion(root);
  if (found === null) {
    return { ok: false, failure: preconditionError('invalid-state', 'project.json') };
  }
  if (found !== LATEST_SCHEMA_VERSION) {
    return {
      ok: false,
      failure: versionError({ found, supported: LATEST_SCHEMA_VERSION }),
    };
  }
  const projectDoc = await readProjectDocument(root);
  if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
    return { ok: false, failure: preconditionError('invalid-state', 'project.json') };
  }
  const project = projectDoc.value.value;

  const distRoot = join(root, DIST_DIR);
  try {
    const distStat = await stat(distRoot);
    if (!distStat.isDirectory()) {
      return { ok: false, failure: preconditionError('invalid-state', DIST_DIR) };
    }
  } catch {
    return { ok: false, failure: preconditionError('dist-missing', DIST_DIR) };
  }

  const formal = await formalLocaleDirectories(distRoot, project.site.locales);
  if (!formal.ok) {
    return { ok: false, failure: formal.failure };
  }
  if (formal.locales.length === 0) {
    return { ok: false, failure: preconditionError('dist-missing', DIST_DIR) };
  }

  const freshnessFailure = await verifyFormalFreshness(root, ctx, formal.locales);
  if (freshnessFailure !== null) {
    return { ok: false, failure: freshnessFailure };
  }

  for (const formalLocale of formal.locales) {
    const mismatch = await firstManifestEntryMismatch(
      join(distRoot, formalLocale.locale),
      formalLocale.manifest,
    );
    if (mismatch !== null) {
      return {
        ok: false,
        failure: preconditionError(
          'invalid-state',
          `${DIST_DIR}/${formalLocale.locale}/${normalizePosixRel(mismatch.path)}`,
        ),
      };
    }
  }

  const isSingleLocaleFlat = formal.locales.length === 1 && project.site.locales.length === 1;
  const layout: 'single-flat' | 'multi-locale' = isSingleLocaleFlat
    ? 'single-flat'
    : 'multi-locale';
  const localeOrder = new Map(project.site.locales.map((loc, index) => [loc, index]));
  const sortedFormal = [...formal.locales].sort((left, right) => {
    const li = localeOrder.get(left.locale) ?? Number.MAX_SAFE_INTEGER;
    const ri = localeOrder.get(right.locale) ?? Number.MAX_SAFE_INTEGER;
    return li !== ri ? li - ri : left.locale.localeCompare(right.locale);
  });

  const diskList: { name: string; fullPath: string }[] = [];
  try {
    if (isSingleLocaleFlat) {
      await walkBundleDir(join(distRoot, sortedFormal[0]!.locale), '', diskList);
    } else {
      for (const formalLocale of sortedFormal) {
        await walkBundleDir(join(distRoot, formalLocale.locale), formalLocale.locale, diskList);
      }
    }
  } catch (error) {
    return { ok: false, failure: envFailure(error) };
  }

  const fileMap = new Map<string, Uint8Array>();
  for (const item of diskList) {
    const bytes = new Uint8Array(await readFile(item.fullPath));
    fileMap.set(item.name, bytes);
  }

  const defaultHeaders = buildCloudflareHeaders(layout);
  if (!fileMap.has('.nojekyll')) {
    fileMap.set('.nojekyll', new Uint8Array(0));
  }
  if (!fileMap.has('_headers')) {
    fileMap.set('_headers', new TextEncoder().encode(defaultHeaders));
  }
  if (layout === 'multi-locale' && !fileMap.has('index.html')) {
    const defaultLocale = sortedFormal.some((l) => l.locale === project.site.sourceLocale)
      ? project.site.sourceLocale
      : sortedFormal[0]!.locale;
    const gatewayHtml = buildMultiLocaleGatewayHtml({
      siteName: project.site.name,
      defaultLocale,
      locales: sortedFormal.map((l) => l.locale),
      ...(project.site.theme?.palette === undefined ? {} : { palette: project.site.theme.palette }),
    });
    fileMap.set('index.html', new TextEncoder().encode(gatewayHtml));
  }
  if (layout === 'multi-locale' && !fileMap.has('robots.txt')) {
    fileMap.set('robots.txt', new TextEncoder().encode('User-agent: *\nAllow: /\n'));
  }

  const sortedPaths = [...fileMap.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const files: DeployBundleFile[] = [];
  let totalBytes = 0;
  let maxFileBytes = 0;
  let maxFilePath = '';
  const headersBytes = fileMap.get('_headers');
  const headersText = headersBytes ? new TextDecoder().decode(headersBytes) : defaultHeaders;

  for (const filePath of sortedPaths) {
    const bytes = fileMap.get(filePath)!;
    fileMap.delete(filePath);
    totalBytes += bytes.byteLength;
    if (bytes.byteLength >= maxFileBytes) {
      maxFileBytes = bytes.byteLength;
      maxFilePath = filePath;
    }
    files.push({
      path: filePath,
      bytes,
      sha256: sha256HexBytes(bytes),
      contentType: contentTypeForPath(filePath),
      cacheControl: cacheControlForPath(filePath),
    });
  }
  fileMap.clear();

  const rawBase = project.site.basePath.trim();
  const basePath =
    rawBase === '' || rawBase === '/'
      ? ''
      : (rawBase.startsWith('/') ? rawBase : `/${rawBase}`).replace(/\/+$/u, '');

  return {
    ok: true,
    summary: {
      layout,
      locales: sortedFormal.map((l) => l.locale),
      basePath,
      totalFiles: files.length,
      totalBytes,
      maxFileBytes,
      maxFilePath,
      hasNoJekyll: fileMap.has('.nojekyll'),
      hasHeaders: fileMap.has('_headers'),
      hasRootGateway: fileMap.has('index.html'),
    },
    files,
    headersText,
  };
}

export function serializeManagedManifest(
  platform: SyncPlatform,
  filePaths: readonly string[],
  now: Date,
): string {
  const uniqueSorted = [...new Set(filePaths.map(normalizePosixRel))].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const manifest: ManagedSyncManifest = {
    schemaVersion: MANAGED_MANIFEST_VERSION,
    platform,
    updatedAt: now.toISOString(),
    files: uniqueSorted,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function parseManagedManifest(rawText: string): ManagedSyncManifest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  if (
    rec['schemaVersion'] !== MANAGED_MANIFEST_VERSION ||
    !isSyncPlatform(rec['platform']) ||
    typeof rec['updatedAt'] !== 'string' ||
    !Array.isArray(rec['files'])
  ) {
    return null;
  }
  const files: string[] = [];
  for (const item of rec['files']) {
    if (typeof item !== 'string' || item.trim() === '') return null;
    if (!isSafeRemoteRelativePath(item)) return null;
    files.push(item);
  }
  return {
    schemaVersion: MANAGED_MANIFEST_VERSION,
    platform: rec['platform'],
    updatedAt: rec['updatedAt'],
    files,
  };
}

/**
 * 计算受管增删差量：
 * - `deleted` 仅从「上次受管清单登记且本次不再存在」的文件中计算，绝不碰仓库/存储桶中的其他文件；
 * - 受保护文件（`CNAME`、`.psb-sync-manifest.json`）永不进删除名单。
 */
export function computeManagedDiff(
  localFiles: readonly DeployBundleFile[],
  previousManagedPaths: ReadonlySet<string>,
  remoteHashByPath: ReadonlyMap<string, string>,
  localHashOf: (file: DeployBundleFile) => string,
): DeployDiffSummary {
  const localPaths = new Set<string>();
  const added: string[] = [];
  const updated: string[] = [];
  let unchangedCount = 0;

  for (const file of localFiles) {
    const p = normalizePosixRel(file.path);
    localPaths.add(p);
    const remoteHash = remoteHashByPath.get(p);
    if (remoteHash === undefined) {
      added.push(p);
    } else if (remoteHash !== localHashOf(file)) {
      updated.push(p);
    } else {
      unchangedCount += 1;
    }
  }

  const deleted: string[] = [];
  for (const prevPath of previousManagedPaths) {
    const p = normalizePosixRel(prevPath);
    if (!localPaths.has(p) && !PROTECTED_REMOTE_FILES.has(p)) {
      deleted.push(p);
    }
  }
  deleted.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return { added, updated, deleted, unchangedCount };
}

function checkCleanText(
  field: string,
  value: unknown,
  required: boolean,
  maxLen = 200,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (value === undefined) {
    return required ? { ok: false, error: `${field} 不能为空` } : { ok: true, value: undefined };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: `${field} 必须是字符串` };
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return required ? { ok: false, error: `${field} 不能为空` } : { ok: true, value: undefined };
  }
  if (trimmed.length > maxLen) {
    return { ok: false, error: `${field} 长度不能超过 ${String(maxLen)} 个字符` };
  }
  if (containsPotentialSecret(trimmed)) {
    return { ok: false, error: `安全限制：${field} 疑似包含密钥或令牌，禁止写入站点配置` };
  }
  return { ok: true, value: trimmed };
}

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/iu;
const OSS_BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u;

function validateOptionalCustomDomain(
  raw: unknown,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  const domain = checkCleanText('customDomain', raw, false, 160);
  if (!domain.ok) return domain;
  if (domain.value === undefined) return domain;
  if (
    domain.value.includes('@') ||
    domain.value.includes('://') ||
    /\s/u.test(domain.value) ||
    !HOSTNAME_RE.test(domain.value)
  ) {
    return {
      ok: false,
      error:
        'customDomain 请只填合法纯域名（例如 photos.example.com），不要带 http://、路径或账号信息',
    };
  }
  return domain;
}

export function validateDeploySyncTarget(
  raw: unknown,
):
  | { readonly ok: true; readonly target: DeploySyncTarget }
  | { readonly ok: false; readonly error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: '目标配置必须是对象' };
  }
  const rec = raw as Record<string, unknown>;
  if (!isSyncPlatform(rec['platform'])) {
    return {
      ok: false,
      error: 'platform 必须是 cloudflare-pages / github-pages / alibaba-oss 之一',
    };
  }

  if (rec['platform'] === 'cloudflare-pages') {
    const accountId = checkCleanText('accountId', rec['accountId'], true, 80);
    if (!accountId.ok) return accountId;
    const projectName = checkCleanText('projectName', rec['projectName'], true, 120);
    if (!projectName.ok) return projectName;
    const branch = checkCleanText('branch', rec['branch'] ?? 'main', true, 120);
    if (!branch.ok) return branch;
    const env = rec['environment'] ?? 'production';
    if (env !== 'production' && env !== 'preview') {
      return { ok: false, error: 'environment 必须是 production 或 preview' };
    }
    const domain = validateOptionalCustomDomain(rec['customDomain']);
    if (!domain.ok) return domain;
    const target: CloudflarePagesTarget = {
      platform: 'cloudflare-pages',
      accountId: accountId.value!,
      projectName: projectName.value!,
      branch: branch.value!,
      environment: env,
      ...(domain.value === undefined ? {} : { customDomain: domain.value }),
    };
    return { ok: true, target };
  }

  if (rec['platform'] === 'github-pages') {
    const owner = checkCleanText('owner', rec['owner'], true, 80);
    if (!owner.ok) return owner;
    const repo = checkCleanText('repo', rec['repo'], true, 120);
    if (!repo.ok) return repo;
    const branch = checkCleanText('branch', rec['branch'] ?? 'gh-pages', true, 120);
    if (!branch.ok) return branch;
    const rawDir = rec['publishDir'] ?? '/';
    if (rawDir !== '/' && rawDir !== '/docs') {
      return { ok: false, error: 'publishDir 必须是 / 或 /docs' };
    }
    const domain = validateOptionalCustomDomain(rec['customDomain']);
    if (!domain.ok) return domain;
    const target: GitHubPagesTarget = {
      platform: 'github-pages',
      owner: owner.value!,
      repo: repo.value!,
      branch: branch.value!,
      publishDir: rawDir,
      ...(domain.value === undefined ? {} : { customDomain: domain.value }),
    };
    return { ok: true, target };
  }

  const region = checkCleanText('region', rec['region'], true, 64);
  if (!region.ok) return region;
  try {
    normalizeOssRegion(region.value!);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  const bucket = checkCleanText('bucket', rec['bucket'], true, 80);
  if (!bucket.ok) return bucket;
  if (!OSS_BUCKET_RE.test(bucket.value!)) {
    return { ok: false, error: `非法的 OSS 存储桶名称：${bucket.value!}` };
  }
  const prefix = checkCleanText('prefix', rec['prefix'], false, 120);
  if (!prefix.ok) return prefix;
  if (prefix.value !== undefined && prefix.value.includes('..')) {
    return { ok: false, error: 'prefix 不能包含 ..' };
  }
  const domain = validateOptionalCustomDomain(rec['customDomain']);
  if (!domain.ok) return domain;
  const normalizedPrefix = prefix.value?.replaceAll('\\', '/').replace(/^\/+|\/+$/gu, '');
  if (normalizedPrefix !== undefined && normalizedPrefix.split('/').includes('..')) {
    return { ok: false, error: 'prefix 不能包含 ..' };
  }
  const target: AlibabaOssTarget = {
    platform: 'alibaba-oss',
    region: region.value!,
    bucket: bucket.value!,
    ...(normalizedPrefix === undefined || normalizedPrefix === ''
      ? {}
      : { prefix: normalizedPrefix }),
    ...(domain.value === undefined ? {} : { customDomain: domain.value }),
  };
  return { ok: true, target };
}

export async function readDeployTargets(root: string): Promise<DeployTargetsStore> {
  const filePath = join(root, '.studio', 'deploy-targets.json');
  try {
    const raw = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return { schemaVersion: 1, targets: {} };
    }
    const rec = raw as Record<string, unknown>;
    if (
      rec['schemaVersion'] !== 1 ||
      typeof rec['targets'] !== 'object' ||
      rec['targets'] === null
    ) {
      return { schemaVersion: 1, targets: {} };
    }
    const targetsMap: Partial<Record<SyncPlatform, DeploySyncTarget>> = {};
    for (const [k, v] of Object.entries(rec['targets'] as Record<string, unknown>)) {
      if (!isSyncPlatform(k)) continue;
      const checked = validateDeploySyncTarget(v);
      if (checked.ok && checked.target.platform === k) {
        targetsMap[k] = checked.target;
      }
    }
    return { schemaVersion: 1, targets: targetsMap };
  } catch {
    return { schemaVersion: 1, targets: {} };
  }
}

export async function saveDeployTarget(
  root: string,
  rawTarget: unknown,
): Promise<
  | { readonly ok: true; readonly store: DeployTargetsStore }
  | { readonly ok: false; readonly error: string }
> {
  const checked = validateDeploySyncTarget(rawTarget);
  if (!checked.ok) {
    return checked;
  }
  const existing = await readDeployTargets(root);
  const next: DeployTargetsStore = {
    schemaVersion: 1,
    targets: {
      ...existing.targets,
      [checked.target.platform]: checked.target,
    },
  };
  const targetDir = join(root, '.studio');
  const filePath = join(targetDir, 'deploy-targets.json');
  await mkdir(targetDir, { recursive: true });
  await writeTextAtomic(filePath, `${JSON.stringify(next, null, 2)}\n`);
  return { ok: true, store: next };
}
