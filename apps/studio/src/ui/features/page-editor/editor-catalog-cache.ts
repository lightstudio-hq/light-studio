/**
 * 页面编辑器板块/组合目录的按客户端实例 + 项目根目录缓存与并发去重。
 *
 * 使用 WeakMap<StudioClient, Map<string, ClientCatalogSlot>> 隔离：
 * - 按 `StudioClient` 实例隔离，避免跨测试/跨会话串味并支持垃圾回收；
 * - 按归一化 `projectRoot` 隔离，切换站点时绝不把 A 站私有板块/配方泄露给 B 站；
 * - 并发调用共享同一次 `/api/blocks` + `/api/compositions` 请求；
 * - 失效递增 `generation`，在途旧请求返回后不会回写污染新缓存；
 * - 失败结果不入缓存，下一次重试仍可恢复。
 */
import type { BlocksPayload, CompositionsPayload, StudioClient } from '../../data/client.js';

export interface CachedEditorCatalog {
  readonly blocks: BlocksPayload;
  readonly compositions: CompositionsPayload;
}

export type EditorCatalogLoadResult =
  Readonly<{ ok: true; value: CachedEditorCatalog }> | Readonly<{ ok: false }>;

export interface LoadEditorCatalogOptions {
  readonly force?: boolean | undefined;
  readonly projectRoot?: string | null | undefined;
}

interface ClientCatalogSlot {
  data: CachedEditorCatalog | null;
  inflight: Promise<EditorCatalogLoadResult> | null;
  generation: number;
}

const DEFAULT_PROJECT_ROOT_KEY = '';
export const MAX_CACHED_PROJECTS_PER_CLIENT = 8;

const catalogCache = new WeakMap<StudioClient, Map<string, ClientCatalogSlot>>();

function normalizeProjectRootKey(projectRoot?: string | null): string {
  if (typeof projectRoot !== 'string') {
    return DEFAULT_PROJECT_ROOT_KEY;
  }
  const trimmed = projectRoot.trim();
  if (trimmed.length === 0) {
    return DEFAULT_PROJECT_ROOT_KEY;
  }
  const unified = trimmed.replace(/\\/gu, '/');
  if (unified === '/' || /^[A-Za-z]:\/$/u.test(unified)) {
    return unified;
  }
  return unified.replace(/\/+$/u, '');
}

function getClientSlots(client: StudioClient): Map<string, ClientCatalogSlot> {
  let slots = catalogCache.get(client);
  if (slots === undefined) {
    slots = new Map<string, ClientCatalogSlot>();
    catalogCache.set(client, slots);
  }
  return slots;
}

function touchSlot(
  slots: Map<string, ClientCatalogSlot>,
  key: string,
  slot: ClientCatalogSlot,
): void {
  slots.delete(key);
  slots.set(key, slot);
}

function evictOverflowSlots(slots: Map<string, ClientCatalogSlot>, protectKey: string): void {
  if (slots.size <= MAX_CACHED_PROJECTS_PER_CLIENT) {
    return;
  }
  for (const [candidateKey, candidateSlot] of slots) {
    if (slots.size <= MAX_CACHED_PROJECTS_PER_CLIENT) {
      break;
    }
    if (candidateKey === protectKey || candidateSlot.inflight !== null) {
      continue;
    }
    candidateSlot.generation += 1;
    candidateSlot.data = null;
    slots.delete(candidateKey);
  }
}

function getSlot(slots: Map<string, ClientCatalogSlot>, key: string): ClientCatalogSlot {
  let slot = slots.get(key);
  if (slot === undefined) {
    slot = { data: null, inflight: null, generation: 0 };
    slots.set(key, slot);
  } else {
    touchSlot(slots, key, slot);
  }
  evictOverflowSlots(slots, key);
  return slot;
}

export function getCachedEditorCatalog(
  client: StudioClient,
  projectRoot?: string | null,
): CachedEditorCatalog | null {
  const slots = catalogCache.get(client);
  if (slots === undefined) {
    return null;
  }
  const key = normalizeProjectRootKey(projectRoot);
  const slot = slots.get(key);
  if (slot === undefined || slot.data === null) {
    return null;
  }
  touchSlot(slots, key, slot);
  return slot.data;
}

export function loadEditorCatalog(
  client: StudioClient,
  options?: LoadEditorCatalogOptions,
): Promise<EditorCatalogLoadResult> {
  const slots = getClientSlots(client);
  const key = normalizeProjectRootKey(options?.projectRoot);
  const slot = getSlot(slots, key);
  const force = options?.force === true;
  if (!force && slot.data !== null) {
    return Promise.resolve({ ok: true, value: slot.data });
  }
  if (!force && slot.inflight !== null) {
    return slot.inflight;
  }
  if (force) {
    slot.generation += 1;
    slot.data = null;
    slot.inflight = null;
  }
  const requestGeneration = slot.generation;
  const promise = Promise.all([client.blocks(), client.compositions()])
    .then(([blocks, compositions]): EditorCatalogLoadResult => {
      if (!blocks.ok || !compositions.ok) {
        return { ok: false };
      }
      const value: CachedEditorCatalog = {
        blocks: blocks.value,
        compositions: compositions.value,
      };
      if (slot.generation === requestGeneration && slots.get(key) === slot) {
        slot.data = value;
        touchSlot(slots, key, slot);
        evictOverflowSlots(slots, key);
      }
      return { ok: true, value };
    })
    .catch((): EditorCatalogLoadResult => ({ ok: false }))
    .finally(() => {
      if (slot.inflight === promise) {
        slot.inflight = null;
      }
      if (slot.data === null && slot.inflight === null && slots.get(key) === slot) {
        slots.delete(key);
      } else {
        evictOverflowSlots(slots, key);
      }
    });
  slot.inflight = promise;
  return promise;
}

export function updateCachedEditorCompositions(
  client: StudioClient,
  compositions: CompositionsPayload,
  projectRoot?: string | null,
): void {
  const slots = catalogCache.get(client);
  if (slots === undefined) {
    return;
  }
  const key = normalizeProjectRootKey(projectRoot);
  const slot = slots.get(key);
  if (slot?.data != null) {
    slot.data = {
      blocks: slot.data.blocks,
      compositions,
    };
    touchSlot(slots, key, slot);
  }
}

export function invalidateEditorCatalog(client: StudioClient, projectRoot?: string | null): void {
  const slots = catalogCache.get(client);
  if (slots === undefined) {
    return;
  }
  if (projectRoot === undefined || projectRoot === null) {
    for (const slot of slots.values()) {
      slot.generation += 1;
      slot.data = null;
      slot.inflight = null;
    }
    slots.clear();
    return;
  }
  const key = normalizeProjectRootKey(projectRoot);
  const slot = slots.get(key);
  if (slot !== undefined) {
    slot.generation += 1;
    slot.data = null;
    slot.inflight = null;
    slots.delete(key);
  }
}

/**
 * 订阅全局 `psb:state-changed` 事件以失效指定客户端的全部目录缓存。
 * 挂在常驻容器（StudioApp）中，确保离开页面编辑器后在原型工坊/模板库/外部会话
 * 改动自定义板块或配方时仍能即时清掉旧缓存。
 */
export function attachEditorCatalogStateInvalidation(
  client: StudioClient,
  eventTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
): () => void {
  const target = eventTarget ?? (typeof window === 'undefined' ? undefined : window);
  if (target === undefined) {
    return () => undefined;
  }
  const onStateChanged = (): void => {
    invalidateEditorCatalog(client);
  };
  target.addEventListener('psb:state-changed', onStateChanged);
  return () => {
    target.removeEventListener('psb:state-changed', onStateChanged);
  };
}
