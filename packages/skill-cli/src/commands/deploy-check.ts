/**
 * `psb deploy-check` —— 上线前本地产物与上线后公网网址只读体检命令。
 *
 * - 只读：绝不修改 `dist/` 或项目文件，不取 `.lock`，不产生 Git 提交；
 * - 未提供 `--url` 时，对当前项目的正式产物按目标平台规则做上线前体检（1,000 文件硬上限、25 MiB 单文件上限、
 *   `_headers` 重复星号检查、子路径 `basePath` 对齐等）；
 * - 提供 `--url` 时，以无缓存请求探测已发布的公网地址（首页状态、下载附件误判、语言入口跳转、
 *   图片类型与缓存策略），并在当前目录存在正式产物时顺手核对本地盘面。
 */

import { lookup } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { join } from 'node:path';

import {
  LATEST_SCHEMA_VERSION,
  isProjectRoot,
  readProjectDocument,
  readSchemaVersion,
} from '@psb/project-io';

import type { DeployCheckArgs, DeployCheckPlatform, GlobalArgs } from '../args.js';
import {
  DIST_DIR,
  envFailure,
  firstManifestEntryMismatch,
  formalLocaleDirectories,
  verifyFormalFreshness,
} from '../export-artifact.js';
import { buildCloudflareHeaders, buildMultiLocaleGatewayHtml } from '../export-scaffold.js';
import { preconditionError, usageError, versionError, type CliFailure } from '../errors.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

export const CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES = 1000;
export const CLOUDFLARE_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const DEFAULT_LIVE_PROBE_TIMEOUT_MS = 10_000;
export const MAX_LIVE_PROBE_REDIRECTS = 5;

export type DeployCheckSeverity = 'error' | 'warning' | 'info';

export interface DeployCheckItem {
  readonly code: string;
  readonly severity: DeployCheckSeverity;
  readonly scope: 'pre-deploy' | 'live';
  readonly message: string;
  readonly target?: string;
  readonly action?: string;
}

export interface PreDeploySummary {
  readonly layout: 'single-flat' | 'multi-locale';
  readonly locales: readonly string[];
  readonly totalFiles: number;
  readonly totalBytes: number;
  readonly maxFileBytes: number;
  readonly maxFilePath: string;
  readonly basePath: string;
  readonly hasNoJekyll: boolean;
  readonly hasHeaders: boolean;
  readonly hasRootGateway: boolean;
}

export interface LiveProbeResourceResult {
  readonly url: string;
  readonly finalUrl?: string;
  readonly status: number | null;
  readonly contentType: string | null;
  readonly cacheControl: string | null;
  readonly contentDisposition: string | null;
  readonly error?: string;
}

export interface LiveDeployProbe {
  readonly root: LiveProbeResourceResult;
  readonly localeEntry: LiveProbeResourceResult | null;
  readonly sampleAsset: LiveProbeResourceResult | null;
}

export interface DeployCheckValue {
  readonly status: 'passed' | 'warnings' | 'failed';
  readonly platform: DeployCheckPlatform;
  readonly preDeploy: PreDeploySummary | null;
  readonly liveDeploy: LiveDeployProbe | null;
  readonly items: readonly DeployCheckItem[];
  readonly counts: {
    readonly errors: number;
    readonly warnings: number;
    readonly infos: number;
  };
  readonly summary: string;
}

export type DnsLookupFn = (hostname: string) => Promise<readonly string[]>;

export interface DeployCheckOptions {
  readonly fetchImpl?: typeof fetch;
  readonly lookupAddresses?: DnsLookupFn;
  readonly blockPrivateNetwork?: boolean;
}

function normalizeCheckBasePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '/') return '';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/u, '');
}

async function walkPackagedFiles(
  dir: string,
  prefix: string,
  out: { name: string; path: string; bytes: number }[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = join(dir, entry.name);
    const name = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await walkPackagedFiles(absolute, name, out);
    } else if (entry.isFile()) {
      const info = await stat(absolute);
      out.push({ name, path: absolute, bytes: info.size });
    }
  }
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
    const stars = line.match(/\*/gu)?.length ?? 0;
    if (stars > 1) {
      return line;
    }
  }
  return null;
}

function manifestBasePath(manifest: Record<string, unknown>): string {
  const site = manifest['site'];
  if (typeof site !== 'object' || site === null) return '';
  const basePath = (site as { basePath?: unknown }).basePath;
  return typeof basePath === 'string' ? basePath : '';
}

function parseMaxAgeSeconds(cacheControl: string | null): number | null {
  if (cacheControl === null) return null;
  const match = /(?:^|[,\s])max-age=(\d+)/iu.exec(cacheControl);
  if (match === null) return null;
  return Number.parseInt(match[1] ?? '', 10);
}

function parseIpv4Octets(ip: string): readonly [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return null;
    const value = Number.parseInt(part, 10);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    octets.push(value);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function isFakeIpBenchmarkIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  return a === 198 && (b === 18 || b === 19); // 198.18.0.0/15 (benchmark / TUN Fake-IP)
}

function isBlockedPrivateIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (RFC 5737 TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (isFakeIpBenchmarkIpv4(octets)) return true; // 198.18.0.0/15 (benchmark / TUN Fake-IP)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (RFC 5737 TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (RFC 5737 TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

function isFakeIpBenchmarkAddress(rawIp: string): boolean {
  const cleaned = stripIpv6BracketsAndZone(rawIp);
  if (cleaned === '') return false;
  const v4 = parseIpv4Octets(cleaned);
  if (v4 !== null) {
    return isFakeIpBenchmarkIpv4(v4);
  }
  if (isIP(cleaned) !== 6) return false;
  const hextets = expandIpv6Hextets(cleaned);
  if (hextets === null) return false;
  const isIpv4Mapped = hextets.slice(0, 5).every((h) => h === 0) && hextets[5] === 0xffff;
  if (!isIpv4Mapped) return false;
  const h6 = hextets[6]!;
  const h7 = hextets[7]!;
  return isFakeIpBenchmarkIpv4([(h6 >> 8) & 0xff, h6 & 0xff, (h7 >> 8) & 0xff, h7 & 0xff]);
}

function expandIpv6Hextets(rawIpv6: string): readonly number[] | null {
  let working = rawIpv6;
  const lastColon = working.lastIndexOf(':');
  if (lastColon >= 0 && working.includes('.')) {
    const tailIpv4 = parseIpv4Octets(working.slice(lastColon + 1));
    if (tailIpv4 === null) return null;
    const high = ((tailIpv4[0] << 8) | tailIpv4[1]).toString(16);
    const low = ((tailIpv4[2] << 8) | tailIpv4[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${high}:${low}`;
  }

  const dblParts = working.split('::');
  if (dblParts.length > 2) return null;

  const parseGroups = (segment: string): number[] | null => {
    if (segment === '') return [];
    const groups = segment.split(':');
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/iu.test(g)) return null;
      out.push(Number.parseInt(g, 16));
    }
    return out;
  };

  if (dblParts.length === 1) {
    const all = parseGroups(dblParts[0]!);
    return all !== null && all.length === 8 ? all : null;
  }

  const left = parseGroups(dblParts[0]!);
  const right = parseGroups(dblParts[1]!);
  if (left === null || right === null) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

function stripIpv6BracketsAndZone(raw: string): string {
  let cleaned = raw.trim().toLowerCase();
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
    cleaned = cleaned.slice(1, -1);
  }
  const zoneIdx = cleaned.indexOf('%');
  if (zoneIdx >= 0) {
    cleaned = cleaned.slice(0, zoneIdx);
  }
  return cleaned;
}

/**
 * 判断单个 IP 字面量（IPv4 或 IPv6，含 IPv4 映射 IPv6 点分/十六进制形式）是否属于本机/内网/保留地址。
 */
export function isBlockedPrivateAddress(rawIp: string): boolean {
  const cleaned = stripIpv6BracketsAndZone(rawIp);
  if (cleaned === '') return false;

  const v4 = parseIpv4Octets(cleaned);
  if (v4 !== null) {
    return isBlockedPrivateIpv4(v4);
  }

  if (isIP(cleaned) !== 6) {
    return false;
  }

  const hextets = expandIpv6Hextets(cleaned);
  if (hextets === null) {
    return true;
  }

  const allZero = hextets.every((h) => h === 0);
  if (allZero) return true; // ::

  const isLoopback = hextets.slice(0, 7).every((h) => h === 0) && hextets[7] === 1;
  if (isLoopback) return true; // ::1

  const first = hextets[0]!;
  const second = hextets[1]!;
  const third = hextets[2]!;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 (deprecated site-local)
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
  if (first === 0x0100 && second === 0 && third === 0 && hextets[3] === 0) return true; // 100::/64 (discard)
  if (first === 0x2001 && second === 0x0db8) return true; // 2001:db8::/32 (documentation)
  if (first === 0x2001 && second === 0) return true; // 2001::/32 (Teredo)
  if (first === 0x2002) return true; // 2002::/16 (6to4)
  if (first === 0x0064 && second === 0xff9b && third === 0) return true; // 64:ff9b::/96 (NAT64)
  if (first === 0x0064 && second === 0xff9b && third === 1) return true; // 64:ff9b:1::/48 (local-use NAT64)

  // IPv4-compatible IPv6 (::/96)
  if (hextets.slice(0, 6).every((h) => h === 0)) return true;
  // IPv4-translated IPv6 (::ffff:0:0:0/96)
  if (hextets.slice(0, 4).every((h) => h === 0) && hextets[4] === 0xffff && hextets[5] === 0) {
    return true;
  }

  // IPv4-mapped IPv6 (::ffff:0:0/96)，同时拦截点分（::ffff:127.0.0.1）与十六进制（::ffff:7f00:0001）写法。
  const isIpv4Mapped = hextets.slice(0, 5).every((h) => h === 0) && hextets[5] === 0xffff;
  if (isIpv4Mapped) {
    const h6 = hextets[6]!;
    const h7 = hextets[7]!;
    return isBlockedPrivateIpv4([(h6 >> 8) & 0xff, h6 & 0xff, (h7 >> 8) & 0xff, h7 & 0xff]);
  }

  return false;
}

function isBlockedPrivateHostname(rawHostname: string): boolean {
  const normalized = stripIpv6BracketsAndZone(rawHostname).replace(/\.+$/u, '');
  if (normalized === '') return true;
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal')
  );
}

const MAX_PROBE_BODY_BYTES = 2 * 1024 * 1024;

async function readResponseTextBounded(res: Response, maxBytes: number): Promise<string> {
  if (res.body === null || typeof res.body.getReader !== 'function') {
    const raw = await res.text();
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
      throw new Error(`响应体超过安全上限（${String(maxBytes)} 字节）`);
    }
    return raw;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value !== undefined) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error(`响应体超过安全上限（${String(maxBytes)} 字节）`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

async function defaultLookupAddresses(hostname: string): Promise<readonly string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

async function validateProbeTargetUrl(
  rawUrl: string,
  guard: { readonly blockPrivateNetwork: boolean; readonly lookupAddresses: DnsLookupFn },
): Promise<
  | { readonly ok: true; readonly url: URL; readonly resolvedAddress?: string }
  | {
      readonly ok: false;
      readonly blockedBySsrf: boolean;
      readonly blockedByFakeIpProxy?: boolean;
      readonly error: string;
    }
> {
  const parsed = validateHttpUrl(rawUrl);
  if (parsed === null) {
    return {
      ok: false,
      blockedBySsrf: true,
      error: '仅允许探测合法的 http 或 https 网址（不含账号密码）',
    };
  }
  if (!guard.blockPrivateNetwork) {
    return { ok: true, url: parsed };
  }

  const host = stripIpv6BracketsAndZone(parsed.hostname);
  if (isBlockedPrivateHostname(host)) {
    return {
      ok: false,
      blockedBySsrf: true,
      error: `已拦截本机或内网保留域名（${host}）`,
    };
  }

  if (isIP(host) !== 0) {
    if (isBlockedPrivateAddress(host)) {
      if (isFakeIpBenchmarkAddress(host)) {
        return {
          ok: false,
          blockedBySsrf: true,
          blockedByFakeIpProxy: true,
          error: `已拦截保留测试网段地址（198.18.0.0/15，常见于本机代理虚拟网卡 TUN Fake-IP，${host}）`,
        };
      }
      return {
        ok: false,
        blockedBySsrf: true,
        error: `已拦截本机或内网保留地址（${host}）`,
      };
    }
    return { ok: true, url: parsed, resolvedAddress: host };
  }

  let resolvedAddresses: readonly string[];
  try {
    resolvedAddresses = await guard.lookupAddresses(host);
  } catch {
    return {
      ok: false,
      blockedBySsrf: true,
      error: `域名解析失败，已中止探测（${host}）`,
    };
  }
  if (resolvedAddresses.length === 0) {
    return {
      ok: false,
      blockedBySsrf: true,
      error: `域名未返回可用 IP 地址，已中止探测（${host}）`,
    };
  }
  for (const addr of resolvedAddresses) {
    if (isBlockedPrivateAddress(addr)) {
      if (isFakeIpBenchmarkAddress(addr)) {
        return {
          ok: false,
          blockedBySsrf: true,
          blockedByFakeIpProxy: true,
          error: `目标域名解析到保留网段（198.18.0.0/15，常见于本机代理虚拟网卡 TUN Fake-IP），已拦截（${host} -> ${addr}）`,
        };
      }
      return {
        ok: false,
        blockedBySsrf: true,
        error: `目标域名解析到本机或内网保留地址，已拦截（${host} -> ${addr}）`,
      };
    }
  }
  return { ok: true, url: parsed, resolvedAddress: resolvedAddresses[0]! };
}

function validateHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    return parsed;
  } catch {
    return null;
  }
}

function findLocaleEntryTarget(html: string): string | null {
  for (const metaMatch of html.matchAll(/<meta\b[^>]*>/giu)) {
    const tag = metaMatch[0];
    if (!/\bhttp-equiv\s*=\s*(?:"refresh"|'refresh'|refresh(?:\s|>|\/))/iu.test(tag)) {
      continue;
    }
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/iu.exec(tag);
    const content = contentMatch?.[1] ?? contentMatch?.[2] ?? '';
    const urlMatch = /\burl\s*=\s*(?:'([^']+)'|"([^"]+)"|([^;\s]+))/iu.exec(content);
    const rawTarget = (urlMatch?.[1] ?? urlMatch?.[2] ?? urlMatch?.[3] ?? '').trim();
    if (rawTarget !== '') {
      return rawTarget;
    }
  }
  const gatewayLink = /<a[^>]+href=["'](\.?\/?[a-z]{2}(?:-[A-Za-z]{2,4})?\/index\.html)["']/iu.exec(
    html,
  );
  if (gatewayLink?.[1] !== undefined) {
    return gatewayLink[1].trim();
  }
  return null;
}

function findSampleImageTarget(html: string, baseUrl: string): string | null {
  const origin = new URL(baseUrl).origin;
  const candidates: string[] = [];

  for (const match of html.matchAll(
    /(?:src|href)=["']([^"'\s]+\.(?:avif|webp)(?:\?[^"'\s]*)?)["']/giu,
  )) {
    if (match[1] !== undefined) candidates.push(match[1]);
  }
  for (const match of html.matchAll(/srcset=["']([^"']+)["']/giu)) {
    const list = match[1] ?? '';
    for (const part of list.split(',')) {
      const candidate = part.trim().split(/\s+/u)[0] ?? '';
      if (/\.(?:avif|webp)(?:\?|$)/iu.test(candidate)) {
        candidates.push(candidate);
      }
    }
  }

  for (const rawCandidate of candidates) {
    if (rawCandidate.startsWith('data:')) continue;
    try {
      const resolved = new URL(rawCandidate, baseUrl);
      if (resolved.origin === origin) {
        return resolved.toString();
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchPinnedHttpResponse(
  url: URL,
  pinnedIp: string,
  timeoutMs: number,
  readBody: boolean,
): Promise<{
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly finalUrl: string;
  readonly bodyText?: string;
}> {
  const isHttps = url.protocol === 'https:';
  const hostname = stripIpv6BracketsAndZone(url.hostname);
  const requestFn = isHttps ? httpsRequest : httpRequest;
  const family = isIP(pinnedIp) === 6 ? 6 : 4;
  return new Promise((resolveDone, rejectDone) => {
    const req = requestFn(
      {
        protocol: url.protocol,
        hostname,
        port: url.port === '' ? undefined : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: {
          host: url.host,
          'cache-control': 'no-cache',
        },
        lookup: (_host, _opts, cb) => {
          cb(null, pinnedIp, family);
        },
        ...(isHttps
          ? {
              servername: isIP(hostname) === 0 ? hostname : undefined,
              rejectUnauthorized: true,
            }
          : {}),
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        const headerAccessor = {
          get(name: string): string | null {
            const val = res.headers[name.toLowerCase()];
            if (typeof val === 'string') return val;
            if (Array.isArray(val)) return val.join(', ');
            return null;
          },
        };
        const status = res.statusCode ?? 0;
        const isRedirect = status >= 300 && status < 400;
        if (!readBody || isRedirect) {
          res.resume();
          resolveDone({ status, headers: headerAccessor, finalUrl: url.toString() });
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        let failedSize = false;
        res.on('data', (chunk: Buffer) => {
          if (failedSize) return;
          total += chunk.byteLength;
          if (total > MAX_PROBE_BODY_BYTES) {
            failedSize = true;
            res.destroy();
            rejectDone(new Error(`响应体超过安全上限（${String(MAX_PROBE_BODY_BYTES)} 字节）`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (failedSize) return;
          resolveDone({
            status,
            headers: headerAccessor,
            finalUrl: url.toString(),
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', rejectDone);
      },
    );
    req.on('error', rejectDone);
    req.end();
  });
}

async function fetchResource(
  targetUrl: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  readBody: boolean,
  guard: { readonly blockPrivateNetwork: boolean; readonly lookupAddresses: DnsLookupFn },
): Promise<{
  readonly result: LiveProbeResourceResult;
  readonly bodyText?: string;
  readonly blockedBySsrf?: boolean;
  readonly blockedByFakeIpProxy?: boolean;
}> {
  let currentUrl = targetUrl;
  let hops = 0;

  while (true) {
    const validated = await validateProbeTargetUrl(currentUrl, guard);
    if (!validated.ok) {
      return {
        blockedBySsrf: validated.blockedBySsrf,
        ...(validated.blockedByFakeIpProxy === true ? { blockedByFakeIpProxy: true } : {}),
        result: {
          url: targetUrl,
          ...(currentUrl === targetUrl ? {} : { finalUrl: currentUrl }),
          status: null,
          contentType: null,
          cacheControl: null,
          contentDisposition: null,
          error: validated.error,
        },
      };
    }

    try {
      const pinnedIp =
        fetchImpl === fetch && guard.blockPrivateNetwork ? validated.resolvedAddress : undefined;
      let status: number;
      let location: string | null;
      let contentType: string | null;
      let cacheControl: string | null;
      let contentDisposition: string | null;
      let finalUrl: string;
      let bodyText: string | undefined;

      if (pinnedIp !== undefined) {
        const pinnedRes = await fetchPinnedHttpResponse(
          validated.url,
          pinnedIp,
          timeoutMs,
          readBody,
        );
        status = pinnedRes.status;
        location = pinnedRes.headers.get('location');
        contentType = pinnedRes.headers.get('content-type');
        cacheControl = pinnedRes.headers.get('cache-control');
        contentDisposition = pinnedRes.headers.get('content-disposition');
        finalUrl = pinnedRes.finalUrl;
        bodyText = pinnedRes.bodyText;
      } else {
        const res = await fetchImpl(validated.url.toString(), {
          method: 'GET',
          cache: 'no-store',
          redirect: 'manual',
          headers: { 'cache-control': 'no-cache' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        status = res.status;
        location = res.headers.get('location');
        contentType = res.headers.get('content-type');
        cacheControl = res.headers.get('cache-control');
        contentDisposition = res.headers.get('content-disposition');
        finalUrl = res.url || validated.url.toString();
        if (readBody && !(status >= 300 && status < 400)) {
          bodyText = await readResponseTextBounded(res, MAX_PROBE_BODY_BYTES);
        } else {
          await res.body?.cancel().catch(() => undefined);
        }
      }

      if (status >= 300 && status < 400) {
        if (location !== null && location.trim() !== '') {
          if (hops >= MAX_LIVE_PROBE_REDIRECTS) {
            return {
              result: {
                url: targetUrl,
                finalUrl: currentUrl,
                status: null,
                contentType: null,
                cacheControl: null,
                contentDisposition: null,
                error: `重定向次数超过上限（${String(MAX_LIVE_PROBE_REDIRECTS)} 次）`,
              },
            };
          }
          let nextUrl: string;
          try {
            nextUrl = new URL(location.trim(), validated.url.toString()).toString();
          } catch {
            return {
              blockedBySsrf: true,
              result: {
                url: targetUrl,
                finalUrl: currentUrl,
                status: null,
                contentType: null,
                cacheControl: null,
                contentDisposition: null,
                error: '重定向目标地址无效，已拦截',
              },
            };
          }
          currentUrl = nextUrl;
          hops += 1;
          continue;
        }
      }
      return {
        result: {
          url: targetUrl,
          finalUrl,
          status,
          contentType,
          cacheControl,
          contentDisposition,
        },
        ...(bodyText === undefined ? {} : { bodyText }),
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        result: {
          url: targetUrl,
          ...(currentUrl === targetUrl ? {} : { finalUrl: currentUrl }),
          status: null,
          contentType: null,
          cacheControl: null,
          contentDisposition: null,
          error: detail,
        },
      };
    }
  }
}

async function runPreDeployCheck(
  ctx: CommandContext,
  root: string,
  args: DeployCheckArgs,
  items: DeployCheckItem[],
): Promise<
  | { readonly ok: true; readonly summary: PreDeploySummary }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  const found = await readSchemaVersion(root);
  if (found === null) {
    return { ok: false, failure: preconditionError('invalid-state', 'project.json') };
  }
  if (found !== LATEST_SCHEMA_VERSION) {
    return { ok: false, failure: versionError({ found, supported: LATEST_SCHEMA_VERSION }) };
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
    items.push({
      code: 'deploy.dist_stale',
      severity: 'error',
      scope: 'pre-deploy',
      target: DIST_DIR,
      message: '当前正式构建产物与项目最新改动不一致，请先重新构建正式站点后再导出或上线。',
      action: '运行 psb build 或在发布面板重新正式发布后再检查。',
    });
  }

  for (const formalLocale of formal.locales) {
    const mismatch = await firstManifestEntryMismatch(
      join(distRoot, formalLocale.locale),
      formalLocale.manifest,
    );
    if (mismatch !== null) {
      items.push({
        code: 'deploy.dist_incomplete',
        severity: 'error',
        scope: 'pre-deploy',
        target: `${DIST_DIR}/${formalLocale.locale}/${mismatch.path}`,
        message: '正式产物里缺少或损坏了清单声明的文件，直接上线会出现 404 或裂图。',
        action: '请先重新正式构建，确认文件完整后再打包上传。',
      });
      break;
    }
  }

  const isSingleLocaleFlat = formal.locales.length === 1 && project.site.locales.length === 1;
  const localeOrder = new Map(project.site.locales.map((loc, index) => [loc, index]));
  const sortedFormal = [...formal.locales].sort((left, right) => {
    const li = localeOrder.get(left.locale) ?? Number.MAX_SAFE_INTEGER;
    const ri = localeOrder.get(right.locale) ?? Number.MAX_SAFE_INTEGER;
    return li !== ri ? li - ri : left.locale.localeCompare(right.locale);
  });

  const files: { name: string; path: string; bytes: number }[] = [];
  if (isSingleLocaleFlat) {
    await walkPackagedFiles(join(distRoot, sortedFormal[0]!.locale), '', files);
  } else {
    for (const formalLocale of sortedFormal) {
      await walkPackagedFiles(join(distRoot, formalLocale.locale), formalLocale.locale, files);
    }
  }

  const existingNames = new Set(files.map((item) => item.name));
  const virtualSizes: { name: string; bytes: number }[] = [];
  const layout: 'single-flat' | 'multi-locale' = isSingleLocaleFlat
    ? 'single-flat'
    : 'multi-locale';
  const generatedHeaders = buildCloudflareHeaders(layout);

  if (!existingNames.has('.nojekyll')) {
    virtualSizes.push({ name: '.nojekyll', bytes: 0 });
  }
  if (!existingNames.has('_headers')) {
    virtualSizes.push({ name: '_headers', bytes: Buffer.byteLength(generatedHeaders, 'utf8') });
  }
  if (layout === 'multi-locale' && !existingNames.has('index.html')) {
    const defaultLocale = sortedFormal.some((l) => l.locale === project.site.sourceLocale)
      ? project.site.sourceLocale
      : sortedFormal[0]!.locale;
    const gatewayHtml = buildMultiLocaleGatewayHtml({
      siteName: project.site.name,
      defaultLocale,
      locales: sortedFormal.map((l) => l.locale),
      ...(project.site.theme?.palette === undefined ? {} : { palette: project.site.theme.palette }),
    });
    virtualSizes.push({ name: 'index.html', bytes: Buffer.byteLength(gatewayHtml, 'utf8') });
  }
  if (layout === 'multi-locale' && !existingNames.has('robots.txt')) {
    virtualSizes.push({
      name: 'robots.txt',
      bytes: Buffer.byteLength('User-agent: *\nAllow: /\n', 'utf8'),
    });
  }

  let totalBytes = 0;
  let maxFileBytes = 0;
  let maxFilePath = '';
  for (const file of files) {
    totalBytes += file.bytes;
    if (file.bytes >= maxFileBytes) {
      maxFileBytes = file.bytes;
      maxFilePath = file.name;
    }
  }
  for (const virtual of virtualSizes) {
    totalBytes += virtual.bytes;
    if (virtual.bytes > maxFileBytes) {
      maxFileBytes = virtual.bytes;
      maxFilePath = virtual.name;
    }
  }

  const totalFiles = files.length + virtualSizes.length;
  const detectedBasePath = normalizeCheckBasePath(manifestBasePath(sortedFormal[0]!.manifest));

  // 检查导出内置与盘面可能自带的 _headers 规则，防止回归出 `/*/assets/*` 双星号失效写法。
  const headersToCheck: { label: string; text: string }[] = [
    { label: 'export:_headers', text: generatedHeaders },
  ];
  const distHeadersPath = join(distRoot, '_headers');
  if (existsSync(distHeadersPath)) {
    try {
      headersToCheck.push({
        label: `${DIST_DIR}/_headers`,
        text: await readFile(distHeadersPath, 'utf8'),
      });
    } catch {
      // 忽略不可读辅助文件
    }
  }
  for (const formalLocale of sortedFormal) {
    const localeHeadersPath = join(distRoot, formalLocale.locale, '_headers');
    if (existsSync(localeHeadersPath)) {
      try {
        headersToCheck.push({
          label: `${DIST_DIR}/${formalLocale.locale}/_headers`,
          text: await readFile(localeHeadersPath, 'utf8'),
        });
      } catch {
        // 忽略不可读辅助文件
      }
    }
  }
  for (const entry of headersToCheck) {
    const badRule = findDoubleWildcardRule(entry.text);
    if (badRule !== null) {
      items.push({
        code: 'headers.double_wildcard',
        severity: 'error',
        scope: 'pre-deploy',
        target: `${entry.label} (${badRule})`,
        message:
          '缓存规则中存在含多个星号的路径匹配（如 /*/assets/*），Cloudflare Pages 会拒绝或忽略该条缓存规则。',
        action: '将多语言图片缓存路径改为单一占位匹配 /:locale/assets/*。',
      });
    }
  }

  if (
    totalFiles > CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES &&
    (args.platform === 'cloudflare-pages' || args.platform === 'generic')
  ) {
    items.push({
      code: 'cloudflare.direct_upload_file_limit',
      severity: 'warning',
      scope: 'pre-deploy',
      target: `${totalFiles} 个文件`,
      message: `当前导出包共 ${totalFiles} 个文件，已超过 Cloudflare 网页直接拖拽上限（${CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES} 个），直接在网页拖拽会上传失败。`,
      action:
        '请改用 AI 助手或命令行工具 wrangler pages deploy（建纯静态项目时需加 --force）上传。',
    });
  }

  if (maxFileBytes > CLOUDFLARE_MAX_FILE_BYTES) {
    const sizeMiB = (maxFileBytes / (1024 * 1024)).toFixed(2);
    items.push({
      code: 'cloudflare.max_file_bytes',
      severity: args.platform === 'cloudflare-pages' ? 'error' : 'warning',
      scope: 'pre-deploy',
      target: `${maxFilePath} (${sizeMiB} MiB)`,
      message: `存在单个文件体积（${sizeMiB} MiB）超过 Cloudflare Pages 单文件上限（25 MiB）。`,
      action: '请检查是否有误打包的大图或原始视频，减小体积后再导出。',
    });
  }

  if (args.basePath !== undefined) {
    const expectedBasePath = normalizeCheckBasePath(args.basePath);
    if (expectedBasePath !== detectedBasePath) {
      items.push({
        code: 'deploy.base_path_mismatch',
        severity: 'error',
        scope: 'pre-deploy',
        target: `期望 "${expectedBasePath || '/'}", 产物 "${detectedBasePath || '/'}"`,
        message: '目标子路径（basePath）与当前构建产物不一致，传到子目录仓库后图片和跳转会 404。',
        action: '请先对齐站点设置里的 basePath 并重新正式构建，再重新导出压缩包。',
      });
    }
  }

  if (args.platform === 'github-pages') {
    if (detectedBasePath === '') {
      items.push({
        code: 'github.subpath_reminder',
        severity: 'info',
        scope: 'pre-deploy',
        target: 'basePath=""',
        message:
          '当前 basePath 为空，产物使用相对链接，直接部署到「用户名.github.io/仓库名/」子路径仓库也可正常跳转与加载图片，无需填写 basePath；仅当明确希望产出 /仓库名/... 绝对路径前缀时才需设置。',
      });
    }
  } else if (args.platform === 'alibaba-oss') {
    items.push({
      code: 'oss.static_hosting_checklist',
      severity: 'info',
      scope: 'pre-deploy',
      message:
        '阿里云 OSS 上线三要点：静态页面需开启子目录默认首页（SupportSubDir: true）、绑定自定义域名 CNAME 避免默认桶域触发下载附件，并用 set-props 拆开网页（no-cache）与图片缓存。',
    });
  } else if (args.platform === 'tencent-cos') {
    items.push({
      code: 'cos.static_hosting_checklist',
      severity: 'info',
      scope: 'pre-deploy',
      message:
        '腾讯云 COS 提醒：请开启存储桶静态网站与子目录索引，绑定自有域名访问以防默认域名强制弹出下载。',
    });
  }

  return {
    ok: true,
    summary: {
      layout,
      locales: sortedFormal.map((entry) => entry.locale),
      totalFiles,
      totalBytes,
      maxFileBytes,
      maxFilePath,
      basePath: detectedBasePath,
      hasNoJekyll: true,
      hasHeaders: true,
      hasRootGateway: layout === 'multi-locale',
    },
  };
}

const FAKE_IP_SSRF_ACTION_HINT =
  '检测到目标域名解析到了代理虚拟网卡常用的 198.18.0.0/15 保留网段（TUN Fake-IP）：请临时关闭全局代理或把目标域名加入直连规则后重试；若域名本身指向内网，请改填公网正式站点 http/https 网址。';

async function runLiveProbe(
  url: string,
  args: DeployCheckArgs,
  items: DeployCheckItem[],
  fetchImpl: typeof fetch,
  guard: { readonly blockPrivateNetwork: boolean; readonly lookupAddresses: DnsLookupFn },
): Promise<LiveDeployProbe> {
  const rootFetch = await fetchResource(url, args.timeoutMs, fetchImpl, true, guard);
  const rootResult = rootFetch.result;
  let localeEntry: LiveProbeResourceResult | null = null;
  let sampleAsset: LiveProbeResourceResult | null = null;

  if (rootResult.status === null) {
    if (rootFetch.blockedBySsrf === true) {
      items.push({
        code: 'live.ssrf_blocked',
        severity: 'error',
        scope: 'live',
        target: rootResult.finalUrl ?? url,
        message: rootResult.error ?? '已拦截本机或内网保留地址。',
        action:
          rootFetch.blockedByFakeIpProxy === true
            ? FAKE_IP_SSRF_ACTION_HINT
            : '请仅填入公开可访问的正式站点 http/https 网址。',
      });
    } else {
      items.push({
        code: 'live.unreachable',
        severity: 'error',
        scope: 'live',
        target: url,
        message: `无法访问线上地址（${rootResult.error ?? '网络请求失败'}）。`,
        action:
          '请确认网址是否拼写正确、平台发布状态是否已完成（部分平台传完后需等待 15–60 秒生效），以及当前网络能否连上该域名。',
      });
    }
    return { root: rootResult, localeEntry: null, sampleAsset: null };
  }

  if (rootResult.status < 200 || rootResult.status >= 400) {
    items.push({
      code: 'live.root_http_status',
      severity: 'error',
      scope: 'live',
      target: `${rootResult.finalUrl ?? url} -> HTTP ${String(rootResult.status)}`,
      message: `线上首页返回异常状态码 HTTP ${String(rootResult.status)}，访客无法正常打开网站。`,
      action:
        '请检查是否把含 index.html 和语言目录的那一层文件传到网站根目录，或是否遗漏开启默认首页。',
    });
  }

  if (
    rootResult.contentDisposition !== null &&
    /\battachment\b/iu.test(rootResult.contentDisposition)
  ) {
    items.push({
      code: 'live.attachment_download',
      severity: 'error',
      scope: 'live',
      target: rootResult.finalUrl ?? url,
      message:
        '网站首页响应了「下载附件」头部（Content-Disposition: attachment），浏览器会直接弹出下载框而不是打开网页。',
      action:
        '若使用阿里云 OSS 或腾讯云 COS，请绑定并访问自定义域名，不要用平台默认存储桶域名分享作品。',
    });
  }

  if (
    rootResult.status === 200 &&
    rootResult.contentType !== null &&
    !/text\/html/iu.test(rootResult.contentType)
  ) {
    items.push({
      code: 'live.root_content_type',
      severity: 'warning',
      scope: 'live',
      target: rootResult.contentType,
      message: `入口页面返回的资源类型不是网页（${rootResult.contentType}），可能影响浏览器正常解析。`,
    });
  }

  const htmlMaxAge = parseMaxAgeSeconds(rootResult.cacheControl);
  if (
    rootResult.cacheControl !== null &&
    (/immutable/iu.test(rootResult.cacheControl) || (htmlMaxAge !== null && htmlMaxAge > 3600))
  ) {
    items.push({
      code: 'live.html_long_cache',
      severity: 'warning',
      scope: 'live',
      target: rootResult.cacheControl,
      message: `网页 HTML 设置了较长缓存（${rootResult.cacheControl}），以后更新照片后老访客可能会继续看到旧页面。`,
      action: '建议把网页 HTML 设为 no-cache（或较短缓存时间），仅对图片资源开长期缓存。',
    });
  }

  let inspectionHtml = rootFetch.bodyText ?? '';
  let inspectionBaseUrl = rootResult.finalUrl ?? url;

  if (inspectionHtml !== '') {
    const localeTarget = findLocaleEntryTarget(inspectionHtml);
    if (localeTarget !== null) {
      let resolvedLocaleUrl: string | null = null;
      try {
        const target = new URL(localeTarget, inspectionBaseUrl);
        if (target.toString() !== inspectionBaseUrl) {
          resolvedLocaleUrl = target.toString();
        }
      } catch {
        resolvedLocaleUrl = null;
      }
      if (resolvedLocaleUrl !== null) {
        const localeFetch = await fetchResource(
          resolvedLocaleUrl,
          args.timeoutMs,
          fetchImpl,
          true,
          guard,
        );
        localeEntry = localeFetch.result;
        if (localeFetch.blockedBySsrf === true) {
          items.push({
            code: 'live.ssrf_blocked',
            severity: 'error',
            scope: 'live',
            target: localeEntry.finalUrl ?? resolvedLocaleUrl,
            message: localeEntry.error ?? '已拦截指向本机或内网的语言入口地址。',
            action:
              localeFetch.blockedByFakeIpProxy === true
                ? FAKE_IP_SSRF_ACTION_HINT
                : '请检查首页跳转链接是否指向公开可访问的站点地址。',
          });
        } else if (localeEntry.status !== 200) {
          items.push({
            code: 'live.locale_http_status',
            severity: 'error',
            scope: 'live',
            target: `${resolvedLocaleUrl} -> HTTP ${String(localeEntry.status ?? 'ERR')}`,
            message: '多语言首页入口无法正常打开，可能是子目录默认页未启用或上传漏掉了语言文件夹。',
            action:
              '在阿里云 OSS 上请确认开启了 SupportSubDir: true；其他平台请核对语言目录与根 index.html 是否在同一层。',
          });
        } else {
          if (
            localeEntry.contentDisposition !== null &&
            /\battachment\b/iu.test(localeEntry.contentDisposition)
          ) {
            items.push({
              code: 'live.attachment_download',
              severity: 'error',
              scope: 'live',
              target: resolvedLocaleUrl,
              message: '语言首页返回了下载附件头部，请改用自定义域名访问。',
            });
          }
          if (localeEntry.contentType === null || !/text\/html/iu.test(localeEntry.contentType)) {
            items.push({
              code: 'live.locale_content_type',
              severity: 'warning',
              scope: 'live',
              target: `${resolvedLocaleUrl} (${localeEntry.contentType ?? '未设置'})`,
              message: `语言首页内容类型可能异常（当前为 ${localeEntry.contentType ?? '未设置'}，预期 text/html），浏览器可能无法正常渲染网页。`,
            });
          }
          const localeMaxAge = parseMaxAgeSeconds(localeEntry.cacheControl);
          if (
            localeEntry.cacheControl !== null &&
            (/immutable/iu.test(localeEntry.cacheControl) ||
              (localeMaxAge !== null && localeMaxAge > 3_600))
          ) {
            items.push({
              code: 'live.html_long_cache',
              severity: 'warning',
              scope: 'live',
              target: `${resolvedLocaleUrl} (${localeEntry.cacheControl})`,
              message: '语言首页 HTML 缓存时间过长，后续发版时访客可能仍看到旧版页面。',
              action: '建议为 *.html 设置 Cache-Control: no-cache。',
            });
          }
          if (localeFetch.bodyText !== undefined && localeFetch.bodyText.length > 0) {
            inspectionHtml = localeFetch.bodyText;
            inspectionBaseUrl = localeEntry.finalUrl ?? resolvedLocaleUrl;
          }
        }
      }
    }

    const sampleAssetUrl = findSampleImageTarget(inspectionHtml, inspectionBaseUrl);
    if (sampleAssetUrl !== null) {
      const assetFetch = await fetchResource(
        sampleAssetUrl,
        args.timeoutMs,
        fetchImpl,
        false,
        guard,
      );
      sampleAsset = assetFetch.result;
      if (assetFetch.blockedBySsrf === true) {
        items.push({
          code: 'live.ssrf_blocked',
          severity: 'error',
          scope: 'live',
          target: sampleAsset.finalUrl ?? sampleAssetUrl,
          message: sampleAsset.error ?? '已拦截指向本机或内网的图片地址。',
          action:
            assetFetch.blockedByFakeIpProxy === true
              ? FAKE_IP_SSRF_ACTION_HINT
              : '请检查页面图片引用是否指向公开可访问的站点地址。',
        });
      } else if (sampleAsset.status !== 200) {
        items.push({
          code: 'live.asset_http_status',
          severity: 'error',
          scope: 'live',
          target: `${sampleAssetUrl} -> HTTP ${String(sampleAsset.status ?? 'ERR')}`,
          message: '抽查的网站照片返回异常状态，公网网页上可能出现裂图。',
          action: '请检查路径子目录（basePath）配置或是否遗漏上传 assets/ 文件夹里的图片。',
        });
      } else {
        if (
          sampleAsset.contentDisposition !== null &&
          /\battachment\b/iu.test(sampleAsset.contentDisposition)
        ) {
          items.push({
            code: 'live.attachment_download',
            severity: 'error',
            scope: 'live',
            target: sampleAssetUrl,
            message: '图片资源返回了下载附件头部，请改用自定义域名访问。',
          });
        }
        const expectedMime = /\.avif(?:\?|$)/iu.test(sampleAssetUrl) ? 'image/avif' : 'image/webp';
        if (
          sampleAsset.contentType === null ||
          !sampleAsset.contentType.toLowerCase().includes(expectedMime)
        ) {
          const shownMime = sampleAsset.contentType ?? '未设置';
          items.push({
            code: 'live.asset_mime',
            severity: 'error',
            scope: 'live',
            target: `${sampleAssetUrl} (${shownMime})`,
            message: `图片资源类型识别不正确（当前为 ${shownMime}，应包含 ${expectedMime}），部分浏览器可能无法显示照片。`,
          });
        }
        if (
          args.platform === 'cloudflare-pages' ||
          args.platform === 'alibaba-oss' ||
          args.platform === 'tencent-cos'
        ) {
          const maxAge = parseMaxAgeSeconds(sampleAsset.cacheControl);
          const hasImmutable =
            sampleAsset.cacheControl !== null && /immutable/iu.test(sampleAsset.cacheControl);
          if (!hasImmutable || maxAge === null || maxAge < 86_400) {
            items.push({
              code: 'live.asset_short_cache',
              severity: 'warning',
              scope: 'live',
              target: `${sampleAssetUrl} (${sampleAsset.cacheControl ?? '未设置'})`,
              message: `抽查到的图片缓存时间偏短或未开永久缓存（当前：${sampleAsset.cacheControl ?? '未设置'}），回访时可能重复下载图片。`,
              action:
                args.platform === 'cloudflare-pages'
                  ? '检查站点根目录 _headers 是否包含 /assets/*（单语言平铺）或 /:locale/assets/*（多语言）的长缓存规则，并确认没有 /*/assets/* 这类双星号失效写法。'
                  : args.platform === 'alibaba-oss'
                    ? '在阿里云 OSS 上用 ossutil set-props 同时为 assets/* 与 */assets/* 补设 public, max-age=31536000, immutable。'
                    : '在腾讯云 COS 上为单语言平铺 assets/* 与多语言 */assets/* 补设 Cache-Control: public, max-age=31536000, immutable。',
            });
          }
        }
      }
    }
  }

  return {
    root: rootResult,
    localeEntry,
    sampleAsset,
  };
}

export async function runDeployCheck(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs; readonly deployCheck: DeployCheckArgs },
  options?: DeployCheckOptions,
): Promise<CommandOutcome> {
  const { global, deployCheck } = input;
  const root = global.root;
  const items: DeployCheckItem[] = [];
  let preDeploy: PreDeploySummary | null = null;
  let liveDeploy: LiveDeployProbe | null = null;

  if (deployCheck.url !== undefined) {
    const parsedUrl = validateHttpUrl(deployCheck.url);
    if (parsedUrl === null) {
      return failed(
        usageError({
          arg: '--url',
          expected: '合法的 http 或 https 网址（不含账号密码）',
          received: deployCheck.url,
        }),
      );
    }

    if (await isProjectRoot(root)) {
      try {
        const preItems: DeployCheckItem[] = [];
        const pre = await runPreDeployCheck(ctx, root, deployCheck, preItems);
        if (pre.ok) {
          preDeploy = pre.summary;
        }
        for (const item of preItems) {
          items.push(
            (item.code === 'deploy.dist_stale' || item.code === 'deploy.dist_incomplete') &&
              item.severity === 'error'
              ? { ...item, severity: 'warning' }
              : item,
          );
        }
      } catch {
        // 线上公网巡检时忽略本地预检异常，继续完成远端网址探测
      }
    }

    const fetchImpl = options?.fetchImpl ?? fetch;
    const guard = {
      blockPrivateNetwork: options?.blockPrivateNetwork ?? true,
      lookupAddresses: options?.lookupAddresses ?? defaultLookupAddresses,
    };
    liveDeploy = await runLiveProbe(parsedUrl.toString(), deployCheck, items, fetchImpl, guard);
  } else {
    try {
      const pre = await runPreDeployCheck(ctx, root, deployCheck, items);
      if (!pre.ok) {
        return failed(pre.failure);
      }
      preDeploy = pre.summary;
    } catch (error) {
      return failed(envFailure(error));
    }
  }

  const errors = items.filter((item) => item.severity === 'error').length;
  const warnings = items.filter((item) => item.severity === 'warning').length;
  const infos = items.filter((item) => item.severity === 'info').length;
  const status: DeployCheckValue['status'] =
    errors > 0 ? 'failed' : warnings > 0 ? 'warnings' : 'passed';

  const scopeLabel = liveDeploy !== null ? '线上公网巡检' : '上线前本地检查';
  const summary =
    errors > 0
      ? `${scopeLabel}未通过：发现 ${errors} 项必须处理的问题、${warnings} 项提醒，请按建议修正后重试。`
      : warnings > 0
        ? `${scopeLabel}已完成：无拦截错误，但有 ${warnings} 项重要提醒建议留意。`
        : `${scopeLabel}全部通过，未发现异常。`;

  if (!global.quiet) {
    ctx.deps.stderr(`psb: deploy-check：${summary}\n`);
  }

  return succeeded({
    status,
    platform: deployCheck.platform,
    preDeploy,
    liveDeploy,
    items,
    counts: { errors, warnings, infos },
    summary,
  } satisfies DeployCheckValue);
}
