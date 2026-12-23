import { createHash, createHmac } from 'node:crypto';

import { sanitizeSecretText } from './types.js';

export function normalizeOssRegion(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const stripped = trimmed.startsWith('oss-') ? trimmed.slice(4) : trimmed;
  if (!/^[a-z0-9-]+$/u.test(stripped)) {
    throw new Error(`非法的阿里云地域格式：${raw}`);
  }
  return stripped;
}

export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replaceAll(
    /[!'()*]/gu,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeObjectPath(objectKey?: string): string {
  if (objectKey === undefined || objectKey === '') {
    return '/';
  }
  const segments = objectKey
    .replace(/^\/+/u, '')
    .split('/')
    .filter((seg) => seg !== '');
  if (segments.length === 0) {
    return '/';
  }
  return `/${segments.map((seg) => encodeRfc3986(seg)).join('/')}`;
}

function encodeCanonicalUri(bucket: string, objectKey?: string): string {
  const cleanBucket = bucket.trim();
  return `/${encodeRfc3986(cleanBucket)}${encodeObjectPath(objectKey)}`;
}

function buildCanonicalQueryString(query?: Readonly<Record<string, string | undefined>>): string {
  if (query === undefined) return '';
  const pairs: [string, string | undefined][] = [];
  for (const [key, val] of Object.entries(query)) {
    if (key.trim() === '') continue;
    pairs.push([encodeRfc3986(key), val === undefined ? undefined : encodeRfc3986(val)]);
  }
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return pairs.map(([ek, ev]) => (ev === undefined || ev === '' ? ek : `${ek}=${ev}`)).join('&');
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function formatOssDate(now: Date): { readonly date8: string; readonly iso8601: string } {
  const y = String(now.getUTCFullYear()).padStart(4, '0');
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const mm = String(now.getUTCMinutes()).padStart(2, '0');
  const ss = String(now.getUTCSeconds()).padStart(2, '0');
  const date8 = `${y}${m}${d}`;
  return { date8, iso8601: `${date8}T${hh}${mm}${ss}Z` };
}

export interface SignOssV4Input {
  readonly method: 'GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD';
  readonly bucket: string;
  readonly region: string;
  readonly objectKey?: string;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly payloadSha256?: string;
  readonly accessKeyId: string;
  readonly accessKeySecret: string;
  readonly now?: Date;
  readonly endpointOriginOverride?: string;
}

export interface SignedOssV4Request {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly canonicalRequest: string;
  readonly stringToSign: string;
  readonly scope: string;
}

const DEFAULT_SIGNED_HEADERS = new Set(['content-type', 'content-md5']);

export function signOssV4Request(input: SignOssV4Input): SignedOssV4Request {
  const signRegion = normalizeOssRegion(input.region);
  const bucket = input.bucket.trim();
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(bucket)) {
    throw new Error(`非法的 OSS 存储桶名称：${input.bucket}`);
  }
  const host = `${bucket}.oss-${signRegion}.aliyuncs.com`;
  const { date8, iso8601 } = formatOssDate(input.now ?? new Date());
  const payloadHash = input.payloadSha256 ?? 'UNSIGNED-PAYLOAD';

  const headerMap = new Map<string, string>();
  headerMap.set('host', host);
  headerMap.set('x-oss-date', iso8601);
  headerMap.set('x-oss-content-sha256', payloadHash);

  if (input.headers !== undefined) {
    for (const [rawKey, rawVal] of Object.entries(input.headers)) {
      if (rawVal === undefined) continue;
      const lower = rawKey.trim().toLowerCase();
      if (lower === '') continue;
      headerMap.set(lower, rawVal.trim());
    }
  }

  const canonicalEntries: [string, string][] = [];
  const additionalList: string[] = [];

  for (const [k, v] of headerMap.entries()) {
    canonicalEntries.push([k, v]);
    if (!k.startsWith('x-oss-') && !DEFAULT_SIGNED_HEADERS.has(k)) {
      additionalList.push(k);
    }
  }

  canonicalEntries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  additionalList.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const canonicalUri = encodeCanonicalUri(bucket, input.objectKey);
  const canonicalQuery = buildCanonicalQueryString(input.query);
  const canonicalHeaders = canonicalEntries.map(([k, v]) => `${k}:${v}\n`).join('');
  const additionalHeaders = [...new Set(additionalList)].join(';');

  const canonicalRequest = [
    input.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    additionalHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${date8}/${signRegion}/oss/aliyun_v4_request`;
  const stringToSign = ['OSS4-HMAC-SHA256', iso8601, scope, sha256Hex(canonicalRequest)].join('\n');

  const dateKey = hmacSha256(`aliyun_v4${input.accessKeySecret}`, date8);
  const regionKey = hmacSha256(dateKey, signRegion);
  const serviceKey = hmacSha256(regionKey, 'oss');
  const signingKey = hmacSha256(serviceKey, 'aliyun_v4_request');
  const signature = hmacSha256(signingKey, stringToSign).toString('hex');

  const outHeaders: Record<string, string> = {};
  for (const [k, v] of headerMap.entries()) {
    if (k === 'host' && input.endpointOriginOverride === undefined) {
      continue;
    }
    outHeaders[k] = v;
  }
  outHeaders['authorization'] =
    `OSS4-HMAC-SHA256 Credential=${input.accessKeyId.trim()}/${scope},AdditionalHeaders=${additionalHeaders},Signature=${signature}`;

  const origin = input.endpointOriginOverride ?? `https://${host}`;
  const pathPart = encodeObjectPath(input.objectKey);
  const queryPart = canonicalQuery === '' ? '' : `?${canonicalQuery}`;

  return {
    url: `${origin}${pathPart}${queryPart}`,
    headers: outHeaders,
    canonicalRequest,
    stringToSign,
    scope,
  };
}

export interface OssXmlErrorSummary {
  readonly code?: string;
  readonly message?: string;
  readonly requestId?: string;
}

function extractXmlTagText(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'iu').exec(xml);
  const value = match?.[1]?.trim();
  return value !== undefined && value !== '' ? value : undefined;
}

export function parseOssXmlError(bodyText: string): OssXmlErrorSummary {
  const code = extractXmlTagText(bodyText, 'Code');
  const message = extractXmlTagText(bodyText, 'Message');
  const requestId = extractXmlTagText(bodyText, 'RequestId');
  return {
    ...(code === undefined ? {} : { code }),
    ...(message === undefined ? {} : { message }),
    ...(requestId === undefined ? {} : { requestId }),
  };
}

export function isOssSignatureMismatchError(status: number, bodyText: string): boolean {
  if (status !== 403) return false;
  const parsed = parseOssXmlError(bodyText);
  if (parsed.code !== undefined) {
    return parsed.code.toLowerCase() === 'signaturedoesnotmatch';
  }
  return /\bSignatureDoesNotMatch\b/iu.test(bodyText);
}

export interface FormatOssV4SignatureDebugInput {
  readonly operation: string;
  readonly status: number;
  readonly signed: SignedOssV4Request;
  readonly responseBody?: string;
  readonly secrets?: readonly string[];
}

export function formatOssV4SignatureDebug(input: FormatOssV4SignatureDebugInput): string {
  const authHeader = input.signed.headers['authorization'] ?? '';
  const additionalMatch = /\bAdditionalHeaders=([^,\s]*)/u.exec(authHeader);
  const additionalHeaders = additionalMatch?.[1] ?? '';
  const authTemplate = `OSS4-HMAC-SHA256 Credential=[REDACTED],AdditionalHeaders=${additionalHeaders},Signature=[REDACTED]`;
  const parsed =
    input.responseBody === undefined ? undefined : parseOssXmlError(input.responseBody);

  const lines: string[] = [
    `[psb:deploy-sync:oss-v4-debug] OSS signature mismatch (HTTP ${String(input.status)}, operation=${input.operation})`,
  ];
  if (parsed?.code !== undefined) {
    lines.push(`code: ${parsed.code}`);
  }
  if (parsed?.requestId !== undefined) {
    lines.push(`requestId: ${parsed.requestId}`);
  }
  const ossDate = input.signed.headers['x-oss-date'];
  if (ossDate !== undefined) {
    lines.push(`x-oss-date: ${ossDate}`);
  }
  lines.push(
    `scope: ${input.signed.scope}`,
    `additionalHeaders: ${additionalHeaders}`,
    `authTemplate: ${authTemplate}`,
    '--- canonicalRequest ---',
    input.signed.canonicalRequest,
    '--- stringToSign ---',
    input.signed.stringToSign,
    '--- end oss-v4-debug ---',
  );

  return sanitizeSecretText(lines.join('\n'), input.secrets);
}
