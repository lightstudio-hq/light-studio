/**
 * 页面编辑器板块/组合目录的按客户端实例缓存与并发去重。
 *
 * 使用 WeakMap 绑定 `StudioClient` 实例：避免跨测试/跨会话串味，并支持垃圾回收。
 * - 命中缓存时切换页面或重进编辑器可首帧同步可用；
 * - 并发调用共享同一次 `/api/blocks` + `/api/compositions` 请求；
 * - 失败结果不入缓存，下一次重试仍可恢复。
 */
import type { BlocksPayload, CompositionsPayload, StudioClient } from '../../data/client.js';

export interface CachedEditorCatalog {
  readonly blocks: BlocksPayload;
  readonly compositions: CompositionsPayload;
}

export type EditorCatalogLoadResult =
  Readonly<{ ok: true; value: CachedEditorCatalog }> | Readonly<{ ok: false }>;

interface ClientCatalogSlot {
  data: CachedEditorCatalog | null;
  inflight: Promise<EditorCatalogLoadResult> | null;
}

const catalogCache = new WeakMap<StudioClient, ClientCatalogSlot>();

function getSlot(client: StudioClient): ClientCatalogSlot {
  let slot = catalogCache.get(client);
  if (slot === undefined) {
    slot = { data: null, inflight: null };
    catalogCache.set(client, slot);
  }
  return slot;
}

export function getCachedEditorCatalog(client: StudioClient): CachedEditorCatalog | null {
  return catalogCache.get(client)?.data ?? null;
}

export function loadEditorCatalog(
  client: StudioClient,
  options?: { readonly force?: boolean },
): Promise<EditorCatalogLoadResult> {
  const slot = getSlot(client);
  if (options?.force !== true && slot.data !== null) {
    return Promise.resolve({ ok: true, value: slot.data });
  }
  if (slot.inflight !== null) {
    return slot.inflight;
  }
  const promise = Promise.all([client.blocks(), client.compositions()])
    .then(([blocks, compositions]): EditorCatalogLoadResult => {
      if (!blocks.ok || !compositions.ok) {
        return { ok: false };
      }
      const value: CachedEditorCatalog = {
        blocks: blocks.value,
        compositions: compositions.value,
      };
      slot.data = value;
      return { ok: true, value };
    })
    .catch((): EditorCatalogLoadResult => ({ ok: false }))
    .finally(() => {
      if (slot.inflight === promise) {
        slot.inflight = null;
      }
    });
  slot.inflight = promise;
  return promise;
}

export function updateCachedEditorCompositions(
  client: StudioClient,
  compositions: CompositionsPayload,
): void {
  const slot = catalogCache.get(client);
  if (slot?.data != null) {
    slot.data = {
      blocks: slot.data.blocks,
      compositions,
    };
  }
}

export function invalidateEditorCatalog(client: StudioClient): void {
  const slot = catalogCache.get(client);
  if (slot !== undefined) {
    slot.data = null;
  }
}
