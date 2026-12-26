import { createHash } from 'node:crypto';

import type { CommandContext } from '../../types.js';
import { fetchWithTimeoutAndRetry } from '../http.js';
import {
  MANAGED_MANIFEST_FILE,
  PROTECTED_REMOTE_FILES,
  collectDeployReadyBundle,
  isSafeRemoteRelativePath,
} from '../manifest.js';
import {
  formatOssV4SignatureDebug,
  isOssSignatureMismatchError,
  normalizeOssRegion,
  parseOssXmlError,
  signOssV4Request,
  type SignedOssV4Request,
} from '../oss-v4-sign.js';
import { readDeploySnapshot, saveDeploySnapshot } from '../snapshots.js';
import {
  isDeployDebugEnabled,
  isSyncPlatform,
  sanitizeSecretText,
  type AlibabaOssCredentials,
  type AlibabaOssTarget,
  type DeployBundleFile,
  type DeployBundleSummary,
  type DeploySyncNotice,
  type DeploySyncPlan,
  type DeploySyncProgress,
} from '../types.js';

const OSS_DELETE_BATCH_SIZE = 1000;

export interface AlibabaOssProviderOptions {
  readonly fetchImpl?: typeof fetch;
  readonly endpointOriginOverride?: string;
  readonly now?: () => Date;
  readonly newId?: () => string;
  readonly requestTimeoutMs?: number;
  readonly retryBaseMs?: number;
  readonly debug?: boolean;
  readonly debugLog?: (message: string) => void;
}

interface OssManagedFileMeta {
  readonly sha256: string;
  readonly cacheControl: string;
  readonly contentType: string;
}

interface OssManagedManifest {
  readonly schemaVersion: 1;
  readonly platform: 'alibaba-oss';
  readonly updatedAt: string;
  readonly files: Readonly<Record<string, OssManagedFileMeta>>;
}

function normalizePrefix(raw: string | undefined): string {
  if (raw === undefined) return '';
  return raw.trim().replace(/^\/+|\/+$/gu, '');
}

function toOssObjectKey(prefix: string, relPath: string): string {
  const cleanRel = relPath.replace(/^\/+/u, '');
  return prefix === '' ? cleanRel : `${prefix}/${cleanRel}`;
}

function targetKeyForOss(target: AlibabaOssTarget): string {
  const region = normalizeOssRegion(target.region);
  const prefix = normalizePrefix(target.prefix);
  return prefix === ''
    ? `${region}:${target.bucket.trim()}`
    : `${region}:${target.bucket.trim()}/${prefix}`;
}

export function resolveAlibabaOssUrl(target: AlibabaOssTarget): string {
  const prefix = normalizePrefix(target.prefix);
  const suffix = prefix === '' ? '' : `/${prefix}`;
  if (target.customDomain !== undefined && target.customDomain.trim() !== '') {
    const cleanDomain = target.customDomain
      .trim()
      .replace(/^https?:\/\//iu, '')
      .replace(/\/+$/u, '');
    return `https://${cleanDomain}${suffix}`;
  }
  const region = normalizeOssRegion(target.region);
  return `https://${target.bucket.trim()}.oss-${region}.aliyuncs.com${suffix}`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function formatOssErrorDetail(bodyText: string, secrets: readonly string[]): string {
  const trimmed = bodyText.trim();
  if (trimmed === '') return '';
  const parsed = parseOssXmlError(trimmed);
  if (parsed.code !== undefined || parsed.message !== undefined) {
    const parts: string[] = [];
    if (parsed.code !== undefined) parts.push(parsed.code);
    if (parsed.message !== undefined) parts.push(parsed.message);
    const base = parts.join(': ');
    const withReqId =
      parsed.requestId === undefined ? base : `${base} (RequestId: ${parsed.requestId})`;
    return sanitizeSecretText(withReqId, secrets).slice(0, 300);
  }
  return sanitizeSecretText(trimmed, secrets).slice(0, 200);
}

interface OssHttpErrorInput {
  readonly operation: string;
  readonly label: string;
  readonly res: Response;
  readonly signed: SignedOssV4Request;
  readonly creds: AlibabaOssCredentials;
  readonly options: AlibabaOssProviderOptions;
}

async function createOssHttpError(input: OssHttpErrorInput): Promise<Error> {
  const secrets = [input.creds.accessKeyId, input.creds.accessKeySecret];
  const bodyText = await input.res.text().catch(() => '');
  const debugEnabled = input.options.debug ?? isDeployDebugEnabled();
  if (debugEnabled && isOssSignatureMismatchError(input.res.status, bodyText)) {
    const formatted = formatOssV4SignatureDebug({
      operation: input.operation,
      status: input.res.status,
      signed: input.signed,
      responseBody: bodyText,
      secrets,
    });
    // 未提供自定义日志出口时只写入 stderr，避免污染 MCP / CLI 的 stdout 通道。
    if (input.options.debugLog !== undefined) {
      input.options.debugLog(formatted);
    } else {
      process.stderr.write(`${formatted}\n`);
    }
  }
  const detail = formatOssErrorDetail(bodyText, secrets);
  const suffix = detail === '' ? '' : `：${detail}`;
  return new Error(`${input.label}（HTTP ${String(input.res.status)}）${suffix}`);
}

function parseOssManagedManifest(rawText: string): OssManagedManifest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  if (
    rec['schemaVersion'] !== 1 ||
    !isSyncPlatform(rec['platform']) ||
    rec['platform'] !== 'alibaba-oss' ||
    typeof rec['updatedAt'] !== 'string' ||
    typeof rec['files'] !== 'object' ||
    rec['files'] === null ||
    Array.isArray(rec['files'])
  ) {
    return null;
  }
  const files: Record<string, OssManagedFileMeta> = {};
  for (const [k, v] of Object.entries(rec['files'] as Record<string, unknown>)) {
    if (!isSafeRemoteRelativePath(k)) return null;
    if (typeof v !== 'object' || v === null) return null;
    const f = v as Record<string, unknown>;
    if (
      typeof f['sha256'] !== 'string' ||
      typeof f['cacheControl'] !== 'string' ||
      typeof f['contentType'] !== 'string'
    ) {
      return null;
    }
    files[k] = {
      sha256: f['sha256'],
      cacheControl: f['cacheControl'],
      contentType: f['contentType'],
    };
  }
  return {
    schemaVersion: 1,
    platform: 'alibaba-oss',
    updatedAt: rec['updatedAt'],
    files,
  };
}

function serializeOssManagedManifest(files: readonly DeployBundleFile[], now: Date): string {
  const map: Record<string, OssManagedFileMeta> = {};
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const f of sorted) {
    map[f.path] = {
      sha256: f.sha256,
      cacheControl: f.cacheControl,
      contentType: f.contentType,
    };
  }
  const manifest: OssManagedManifest = {
    schemaVersion: 1,
    platform: 'alibaba-oss',
    updatedAt: now.toISOString(),
    files: map,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

async function fetchOssWebsiteCheck(
  target: AlibabaOssTarget,
  creds: AlibabaOssCredentials,
  options: AlibabaOssProviderOptions,
): Promise<readonly DeploySyncNotice[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const signed = signOssV4Request({
    method: 'GET',
    bucket: target.bucket,
    region: target.region,
    query: { website: '' },
    accessKeyId: creds.accessKeyId,
    accessKeySecret: creds.accessKeySecret,
    now: now(),
    ...(options.endpointOriginOverride === undefined
      ? {}
      : { endpointOriginOverride: options.endpointOriginOverride }),
  });

  const notices: DeploySyncNotice[] = [];
  if (target.customDomain === undefined || target.customDomain.trim() === '') {
    notices.push({
      code: 'oss.custom_domain_recommended',
      severity: 'warning',
      message:
        '未配置自定义域名：阿里云 OSS 默认域名会自动附加下载头部，导致网页在浏览器中被当作附件下载，建议绑定自定义域名（CNAME）。',
    });
  }

  const res = await fetchWithTimeoutAndRetry(
    fetchImpl,
    signed.url,
    { method: 'GET', headers: signed.headers },
    {
      ...(options.requestTimeoutMs === undefined ? {} : { timeoutMs: options.requestTimeoutMs }),
      ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
    },
  );
  if (res.status === 404) {
    notices.push({
      code: 'oss.website_not_configured',
      severity: 'warning',
      message:
        '存储桶尚未启用静态网站托管（默认首页 index.html），同步后请在 OSS 控制台开启静态页面设置并勾选开通子目录首页（SupportSubDir）。',
    });
    return notices;
  }
  if (!res.ok) {
    throw await createOssHttpError({
      operation: 'website-check',
      label: '阿里云 OSS 检查失败',
      res,
      signed,
      creds,
      options,
    });
  }
  const xml = await res.text();
  if (!/<SupportSubDir>\s*true\s*<\/SupportSubDir>/iu.test(xml)) {
    notices.push({
      code: 'oss.support_subdir_disabled',
      severity: 'warning',
      message:
        '检测到 OSS 静态托管未开启子目录首页（SupportSubDir），多语言站点的 /zh-CN/ 等路径可能返回 404，请在 OSS 控制台开启。',
    });
  }
  return notices;
}

async function fetchRemoteOssManifest(
  target: AlibabaOssTarget,
  creds: AlibabaOssCredentials,
  options: AlibabaOssProviderOptions,
): Promise<OssManagedManifest | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const prefix = normalizePrefix(target.prefix);
  const signed = signOssV4Request({
    method: 'GET',
    bucket: target.bucket,
    region: target.region,
    objectKey: toOssObjectKey(prefix, MANAGED_MANIFEST_FILE),
    accessKeyId: creds.accessKeyId,
    accessKeySecret: creds.accessKeySecret,
    now: now(),
    ...(options.endpointOriginOverride === undefined
      ? {}
      : { endpointOriginOverride: options.endpointOriginOverride }),
  });
  const res = await fetchWithTimeoutAndRetry(
    fetchImpl,
    signed.url,
    { method: 'GET', headers: signed.headers },
    {
      ...(options.requestTimeoutMs === undefined ? {} : { timeoutMs: options.requestTimeoutMs }),
      ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
    },
  );
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw await createOssHttpError({
      operation: 'read-manifest',
      label: '读取 OSS 受管清单失败',
      res,
      signed,
      creds,
      options,
    });
  }
  const parsed = parseOssManagedManifest(await res.text());
  if (parsed === null) {
    throw new Error(
      '远端 OSS 受管清单 .psb-sync-manifest.json 损坏或包含非法路径，已中止同步以防误删或覆盖文件。',
    );
  }
  return parsed;
}

function diffAgainstOssManifest(
  files: readonly DeployBundleFile[],
  remote: OssManagedManifest | null,
): {
  readonly added: readonly string[];
  readonly updated: readonly string[];
  readonly deleted: readonly string[];
  readonly unchangedCount: number;
} {
  const remoteMap = remote?.files ?? {};
  const added: string[] = [];
  const updated: string[] = [];
  const localPaths = new Set<string>();
  let unchangedCount = 0;

  for (const file of files) {
    localPaths.add(file.path);
    const prev = remoteMap[file.path];
    if (prev === undefined) {
      added.push(file.path);
    } else if (
      prev.sha256 !== file.sha256 ||
      prev.cacheControl !== file.cacheControl ||
      prev.contentType !== file.contentType
    ) {
      updated.push(file.path);
    } else {
      unchangedCount += 1;
    }
  }

  const deleted: string[] = [];
  for (const prevPath of Object.keys(remoteMap)) {
    if (!localPaths.has(prevPath) && !PROTECTED_REMOTE_FILES.has(prevPath)) {
      deleted.push(prevPath);
    }
  }
  deleted.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return { added, updated, deleted, unchangedCount };
}

export async function preflightAlibabaOss(
  root: string,
  ctx: CommandContext,
  target: AlibabaOssTarget,
  creds: AlibabaOssCredentials,
  options: AlibabaOssProviderOptions = {},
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
  const secrets = [creds.accessKeyId, creds.accessKeySecret];
  try {
    const notices = await fetchOssWebsiteCheck(target, creds, options);
    return {
      ok: true,
      resolvedUrl: resolveAlibabaOssUrl(target),
      notices,
      bundle: collected.summary,
    };
  } catch (err) {
    return {
      ok: false,
      notices: [
        {
          code: 'oss.preflight_error',
          severity: 'error',
          message: sanitizeSecretText(err instanceof Error ? err.message : String(err), secrets),
        },
      ],
      bundle: collected.summary,
    };
  }
}

export async function planAlibabaOss(
  root: string,
  ctx: CommandContext,
  target: AlibabaOssTarget,
  creds: AlibabaOssCredentials,
  options: AlibabaOssProviderOptions = {},
): Promise<DeploySyncPlan> {
  const collected = await collectDeployReadyBundle(root, ctx);
  if (!collected.ok) {
    throw new Error(`导出产物未就绪（${collected.failure.errorKind}），请先构建正式站点。`);
  }
  const notices = [...(await fetchOssWebsiteCheck(target, creds, options))];
  const remoteManifest = await fetchRemoteOssManifest(target, creds, options);
  const diff = diffAgainstOssManifest(collected.files, remoteManifest);
  if (remoteManifest === null) {
    notices.push({
      code: 'oss.first_managed_manifest',
      severity: 'info',
      message:
        '首次同步将在目标目录写入光影工坊专属受管清单，存储桶内原有无关文件不会被触碰或删除。',
    });
  }
  return {
    platform: 'alibaba-oss',
    bundle: collected.summary,
    diff,
    notices,
    managedManifestFound: remoteManifest !== null,
    resolvedUrl: resolveAlibabaOssUrl(target),
  };
}

async function applyFilesToOss(
  target: AlibabaOssTarget,
  creds: AlibabaOssCredentials,
  files: readonly DeployBundleFile[],
  options: AlibabaOssProviderOptions,
  onProgress?: (p: DeploySyncProgress) => void,
): Promise<{
  readonly url: string;
  readonly uploadedCount: number;
  readonly deletedCount: number;
  readonly skippedCount: number;
}> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const prefix = normalizePrefix(target.prefix);

  const remoteManifest = await fetchRemoteOssManifest(target, creds, options);
  const diff = diffAgainstOssManifest(files, remoteManifest);
  const fileMap = new Map<string, DeployBundleFile>(files.map((f) => [f.path, f]));
  const uploadPaths = [...diff.added, ...diff.updated];

  let uploadedDone = 0;
  for (const rel of uploadPaths) {
    const file = fileMap.get(rel)!;
    const objectKey = toOssObjectKey(prefix, rel);
    const signed = signOssV4Request({
      method: 'PUT',
      bucket: target.bucket,
      region: target.region,
      objectKey,
      headers: {
        'content-type': file.contentType,
        'cache-control': file.cacheControl,
      },
      accessKeyId: creds.accessKeyId,
      accessKeySecret: creds.accessKeySecret,
      now: now(),
      ...(options.endpointOriginOverride === undefined
        ? {}
        : { endpointOriginOverride: options.endpointOriginOverride }),
    });
    const res = await fetchWithTimeoutAndRetry(
      fetchImpl,
      signed.url,
      {
        method: 'PUT',
        headers: signed.headers,
        body: Buffer.from(file.bytes),
      },
      {
        ...(options.requestTimeoutMs === undefined ? {} : { timeoutMs: options.requestTimeoutMs }),
        ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
      },
    );
    if (!res.ok) {
      throw await createOssHttpError({
        operation: 'upload',
        label: `OSS 上传 ${objectKey} 失败`,
        res,
        signed,
        creds,
        options,
      });
    }
    uploadedDone += 1;
    onProgress?.({ phase: 'upload', done: uploadedDone, total: uploadPaths.length });
  }

  if (diff.deleted.length > 0) {
    for (let i = 0; i < diff.deleted.length; i += OSS_DELETE_BATCH_SIZE) {
      const batch = diff.deleted.slice(i, i + OSS_DELETE_BATCH_SIZE);
      const xml =
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Delete><Quiet>true</Quiet>' +
        batch
          .map((rel) => `<Object><Key>${escapeXml(toOssObjectKey(prefix, rel))}</Key></Object>`)
          .join('') +
        '</Delete>';
      const xmlBytes = Buffer.from(xml, 'utf8');
      const contentMd5 = createHash('md5').update(xmlBytes).digest('base64');
      const signedDelete = signOssV4Request({
        method: 'POST',
        bucket: target.bucket,
        region: target.region,
        query: { delete: '' },
        headers: {
          'content-type': 'application/xml; charset=utf-8',
          'content-md5': contentMd5,
        },
        accessKeyId: creds.accessKeyId,
        accessKeySecret: creds.accessKeySecret,
        now: now(),
        ...(options.endpointOriginOverride === undefined
          ? {}
          : { endpointOriginOverride: options.endpointOriginOverride }),
      });
      const delRes = await fetchWithTimeoutAndRetry(
        fetchImpl,
        signedDelete.url,
        {
          method: 'POST',
          headers: signedDelete.headers,
          body: xmlBytes,
        },
        {
          ...(options.requestTimeoutMs === undefined
            ? {}
            : { timeoutMs: options.requestTimeoutMs }),
          ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
        },
      );
      if (!delRes.ok) {
        throw await createOssHttpError({
          operation: 'batch-delete',
          label: 'OSS 清理过期受管文件失败',
          res: delRes,
          signed: signedDelete,
          creds,
          options,
        });
      }
      const delBody = await delRes.text().catch(() => '');
      if (/<Error\b[\s\S]*?<\/Error>/iu.test(delBody)) {
        const errorDetails = [...delBody.matchAll(/<Error\b[^>]*>([\s\S]*?)<\/Error>/giu)].map(
          (match) => {
            const inner = match[1] ?? '';
            const key = /<Key>([\s\S]*?)<\/Key>/iu.exec(inner)?.[1]?.trim() ?? 'unknown';
            const code = /<Code>([\s\S]*?)<\/Code>/iu.exec(inner)?.[1]?.trim() ?? 'Error';
            return `${key} (${code})`;
          },
        );
        throw new Error(
          `OSS 清理过期受管文件时发生部分失败：${sanitizeSecretText(errorDetails.join(', '), [creds.accessKeyId, creds.accessKeySecret])}`,
        );
      }
    }
    onProgress?.({ phase: 'cleanup', done: diff.deleted.length, total: diff.deleted.length });
  }

  const manifestBytes = Buffer.from(serializeOssManagedManifest(files, now()), 'utf8');
  const manifestSigned = signOssV4Request({
    method: 'PUT',
    bucket: target.bucket,
    region: target.region,
    objectKey: toOssObjectKey(prefix, MANAGED_MANIFEST_FILE),
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-cache',
    },
    accessKeyId: creds.accessKeyId,
    accessKeySecret: creds.accessKeySecret,
    now: now(),
    ...(options.endpointOriginOverride === undefined
      ? {}
      : { endpointOriginOverride: options.endpointOriginOverride }),
  });
  const manifestRes = await fetchWithTimeoutAndRetry(
    fetchImpl,
    manifestSigned.url,
    {
      method: 'PUT',
      headers: manifestSigned.headers,
      body: manifestBytes,
    },
    {
      ...(options.requestTimeoutMs === undefined ? {} : { timeoutMs: options.requestTimeoutMs }),
      ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
    },
  );
  if (!manifestRes.ok) {
    throw await createOssHttpError({
      operation: 'write-manifest',
      label: '写入 OSS 受管清单失败',
      res: manifestRes,
      signed: manifestSigned,
      creds,
      options,
    });
  }

  return {
    url: resolveAlibabaOssUrl(target),
    uploadedCount: uploadPaths.length,
    deletedCount: diff.deleted.length,
    skippedCount: diff.unchangedCount,
  };
}

export async function syncAlibabaOss(
  root: string,
  ctx: CommandContext,
  target: AlibabaOssTarget,
  creds: AlibabaOssCredentials,
  options: AlibabaOssProviderOptions = {},
  onProgress?: (p: DeploySyncProgress) => void,
  editionTag?: string,
): Promise<{
  readonly url: string;
  readonly snapshotId?: string;
  readonly snapshotWarning?: string;
  readonly uploadedCount: number;
  readonly deletedCount: number;
  readonly skippedCount: number;
  readonly filesCount: number;
}> {
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? ctx.deps.newId;

  onProgress?.({ phase: 'preflight', done: 0, total: 1 });
  const collected = await collectDeployReadyBundle(root, ctx);
  if (!collected.ok) {
    throw new Error(`导出产物未就绪（${collected.failure.errorKind}），请先构建正式站点。`);
  }
  await fetchOssWebsiteCheck(target, creds, options);

  onProgress?.({ phase: 'diff', done: 0, total: collected.files.length });
  const applied = await applyFilesToOss(target, creds, collected.files, options, onProgress);
  const candidateSnapshotId = newId();
  try {
    await saveDeploySnapshot(root, {
      snapshotId: candidateSnapshotId,
      platform: 'alibaba-oss',
      targetKey: targetKeyForOss(target),
      ...(editionTag === undefined ? {} : { editionTag }),
      files: collected.files,
      now,
    });
    return {
      ...applied,
      snapshotId: candidateSnapshotId,
      filesCount: collected.files.length,
    };
  } catch (error) {
    const detail = sanitizeSecretText(error instanceof Error ? error.message : String(error), [
      creds.accessKeyId,
      creds.accessKeySecret,
    ]);
    return {
      ...applied,
      snapshotWarning: `远端 OSS 同步已完成，但保存本地恢复快照失败：${detail}`,
      filesCount: collected.files.length,
    };
  }
}

export async function rollbackAlibabaOss(
  root: string,
  target: AlibabaOssTarget,
  creds: AlibabaOssCredentials,
  snapshotId: string,
  options: AlibabaOssProviderOptions = {},
  onProgress?: (p: DeploySyncProgress) => void,
): Promise<{
  readonly url: string;
  readonly snapshotId: string;
  readonly uploadedCount: number;
  readonly deletedCount: number;
  readonly filesCount: number;
}> {
  onProgress?.({ phase: 'preflight', done: 0, total: 1 });
  const snapshot = await readDeploySnapshot(root, snapshotId.trim());
  if (snapshot === null) {
    throw new Error(
      `找不到本地恢复快照（${snapshotId}），该快照可能已被清理或超出最近 3 版保留上限。`,
    );
  }
  const expectedTargetKey = targetKeyForOss(target);
  if (snapshot.meta.platform !== 'alibaba-oss' || snapshot.meta.targetKey !== expectedTargetKey) {
    throw new Error(
      `恢复快照目标不匹配：快照属于 ${snapshot.meta.platform}:${snapshot.meta.targetKey}，拒绝写入 ${expectedTargetKey}。`,
    );
  }
  const applied = await applyFilesToOss(target, creds, snapshot.files, options, onProgress);
  return {
    url: applied.url,
    snapshotId: snapshot.meta.snapshotId,
    uploadedCount: applied.uploadedCount,
    deletedCount: applied.deletedCount,
    filesCount: snapshot.files.length,
  };
}
