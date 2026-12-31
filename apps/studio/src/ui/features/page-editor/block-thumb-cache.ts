/**
 * 板块真实静态缩略图的安全加载与对象 URL 缓存（ADR-0099 / Slice B1-5）。
 *
 * - 统一走 `StudioClient.blockThumb`（或降级同源 `fetch` 并携带 `x-psb-token` 请求头与
 *   `credentials: 'same-origin'`），绝不把鉴权令牌拼进 URL 查询串；
 * - 对同一 `origin:familyId:blockId:version:tone` 并发请求去重，缓存有界 LRU 对象 URL，
 *   并在引用归零且被逐出或清理时调用 `URL.revokeObjectURL` 防止内存泄漏；
 * - 404 / 网络失败返回 `null`，由调用方优雅回落至线框 SVG 示意。
 */
import type { StudioClient } from '../../data/client.js';
import type { BlockPreviewTone, BlockThumbRequest } from '../../data/types.js';
import type { BlockManifestView } from './block-editor-model.js';
import { resolveBlockFamilyId } from './block-catalog-filter.js';

const TOKEN_STORAGE_KEY = 'psb.studio.token';
const MAX_CACHED_URLS = 160;
const FAILURE_CACHE_TTL_MS = 15_000;

interface CacheEntry {
  url: string | null;
  refCount: number;
  lastUsed: number;
  expiresAt?: number;
}

let useClock = 0;
let cacheEpoch = 0;
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<string | null>>();
const inflightWaiters = new Map<string, number>();

export function blockThumbCacheKey(request: BlockThumbRequest): string {
  const origin = request.origin === 'project' ? 'project' : 'official';
  const tone = request.tone ?? 'dark';
  const variant =
    request.variantId !== undefined && request.variantId !== '' ? request.variantId : '';
  return `${origin}:${request.familyId}:${request.blockId}:${request.version}:${variant}:${tone}`;
}

export function blockThumbRequestFor(
  block: BlockManifestView,
  tone: BlockPreviewTone,
  variantId?: string,
): BlockThumbRequest {
  const resolvedVariantId =
    variantId !== undefined && variantId !== ''
      ? variantId
      : block.manifest.variants.length > 1
        ? block.manifest.variants[0]?.id
        : undefined;
  return {
    familyId: resolveBlockFamilyId(block),
    blockId: block.blockId,
    version: block.version,
    ...(resolvedVariantId !== undefined && resolvedVariantId !== ''
      ? { variantId: resolvedVariantId }
      : {}),
    tone,
    origin: block.origin === 'project' ? 'project' : 'official',
  };
}

export function buildBlockThumbPath(request: BlockThumbRequest): string {
  const query = new URLSearchParams();
  if (request.variantId !== undefined && request.variantId !== '') {
    query.set('variant', request.variantId);
  }
  if (request.tone !== undefined) query.set('tone', request.tone);
  if (request.origin !== undefined) query.set('origin', request.origin);
  const qs = query.toString();
  const base = `/api/blocks/thumb/${encodeURIComponent(request.familyId)}/${encodeURIComponent(request.blockId)}/${encodeURIComponent(request.version)}`;
  return qs === '' ? base : `${base}?${qs}`;
}

/** 鉴权安全读取缩略图二进制：优先 `client.blockThumb`，缺省走同源 header `fetch`。 */
export async function fetchBlockThumbBlob(
  client: StudioClient | undefined,
  request: BlockThumbRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<Blob | null> {
  if (client?.blockThumb !== undefined) {
    return client.blockThumb(request);
  }
  const headers = new Headers();
  if (typeof sessionStorage !== 'undefined') {
    const token = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (token !== null && token !== '') {
      headers.set('x-psb-token', token);
    }
  }
  try {
    const response = await fetchImpl(buildBlockThumbPath(request), {
      credentials: 'same-origin',
      headers,
    });
    if (!response.ok) {
      return null;
    }
    return await response.blob();
  } catch {
    return null;
  }
}

function revokeUrlSafely(url: string | null): void {
  if (url !== null && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

function evictIdleEntriesIfNeeded(): void {
  const now = Date.now();
  for (const [key, entry] of cache.entries()) {
    if (
      entry.url === null &&
      entry.expiresAt !== undefined &&
      now >= entry.expiresAt &&
      entry.refCount <= 0 &&
      (inflightWaiters.get(key) ?? 0) <= 0
    ) {
      cache.delete(key);
    }
  }
  if (cache.size <= MAX_CACHED_URLS) return;
  const idle: Array<[string, CacheEntry]> = [];
  for (const pair of cache.entries()) {
    if (pair[1].refCount <= 0 && (inflightWaiters.get(pair[0]) ?? 0) <= 0) {
      idle.push(pair);
    }
  }
  idle.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  let over = cache.size - MAX_CACHED_URLS;
  for (const [key, entry] of idle) {
    if (over <= 0) break;
    revokeUrlSafely(entry.url);
    cache.delete(key);
    over -= 1;
  }
}

/**
 * 获取并持有一条板块缩略图对象 URL；调用方卸载或切换参数时须配对调用 `releaseBlockThumbUrl`。
 */
export async function acquireBlockThumbUrl(
  client: StudioClient | undefined,
  request: BlockThumbRequest,
): Promise<string | null> {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  const key = blockThumbCacheKey(request);
  const existing = cache.get(key);
  if (existing !== undefined) {
    if (
      existing.url === null &&
      existing.expiresAt !== undefined &&
      Date.now() >= existing.expiresAt
    ) {
      cache.delete(key);
    } else {
      if (existing.url !== null) {
        existing.refCount += 1;
      }
      existing.lastUsed = ++useClock;
      return existing.url;
    }
  }

  const requestEpoch = cacheEpoch;
  let pending = inflight.get(key);
  if (pending === undefined) {
    const created: Promise<string | null> = fetchBlockThumbBlob(client, request)
      .then((blob) => {
        if (cacheEpoch !== requestEpoch) {
          return null;
        }
        if (blob === null || blob.size === 0) {
          cache.set(key, {
            url: null,
            refCount: 0,
            lastUsed: ++useClock,
            expiresAt: Date.now() + FAILURE_CACHE_TTL_MS,
          });
          return null;
        }
        const createdUrl = URL.createObjectURL(blob);
        if (cacheEpoch !== requestEpoch) {
          revokeUrlSafely(createdUrl);
          return null;
        }
        cache.set(key, { url: createdUrl, refCount: 0, lastUsed: ++useClock });
        return createdUrl;
      })
      .catch(() => {
        if (cacheEpoch === requestEpoch) {
          cache.set(key, {
            url: null,
            refCount: 0,
            lastUsed: ++useClock,
            expiresAt: Date.now() + FAILURE_CACHE_TTL_MS,
          });
        }
        return null;
      })
      .finally(() => {
        if (inflight.get(key) === created) {
          inflight.delete(key);
        }
      });
    pending = created;
    inflight.set(key, created);
  }

  inflightWaiters.set(key, (inflightWaiters.get(key) ?? 0) + 1);
  try {
    const url = await pending;
    if (cacheEpoch !== requestEpoch) {
      revokeUrlSafely(url);
      return null;
    }
    const after = cache.get(key);
    if (after !== undefined) {
      if (after.url !== null) {
        after.refCount += 1;
      }
      after.lastUsed = ++useClock;
      return after.url;
    }
    cache.set(key, {
      url,
      refCount: url !== null ? 1 : 0,
      lastUsed: ++useClock,
      ...(url === null ? { expiresAt: Date.now() + FAILURE_CACHE_TTL_MS } : {}),
    });
    return url;
  } finally {
    if (cacheEpoch === requestEpoch) {
      const remaining = (inflightWaiters.get(key) ?? 1) - 1;
      if (remaining <= 0) {
        inflightWaiters.delete(key);
      } else {
        inflightWaiters.set(key, remaining);
      }
      evictIdleEntriesIfNeeded();
    }
  }
}

/** 释放一次缩略图对象 URL 引用；超出缓存上限时回收空闲条目。 */
export function releaseBlockThumbUrl(key: string): void {
  const entry = cache.get(key);
  if (entry === undefined) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  entry.lastUsed = ++useClock;
  evictIdleEntriesIfNeeded();
}

/** 清空所有缓存并立即回收全部对象 URL（供测试与整页卸载清理）。 */
export function clearBlockThumbCache(): void {
  cacheEpoch += 1;
  for (const entry of cache.values()) {
    revokeUrlSafely(entry.url);
  }
  cache.clear();
  inflight.clear();
  inflightWaiters.clear();
  useClock = 0;
}
