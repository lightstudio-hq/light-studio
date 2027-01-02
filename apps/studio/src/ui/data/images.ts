/**
 * 界面侧图片缓存：二进制 → object URL（studio-http.md §3 / §5，ADR-0047 P2 / ADR-0104）。
 *
 * 图片请求同样带 `x-psb-token`，所以不能直接把 `/api/...` 塞进 `<img src>`：
 * 令牌既不能进 URL（日志 / Referer），也不能指望壳给每个 `<img>` 注入头。
 * 这里用 `StudioClient` 取 Blob，转成 object URL 交给组件，并在最后一个持有者
 * 释放时吊销。缓存键：素材 `id + width`、导入候选 `sha`。
 *
 * 支持按单张素材 `invalidateAsset(id)` 精确失效并广播版本号变更：旋转 90° 或重绘
 * 派生图后无需整页刷新，列表缩略图、右侧大图与看片灯箱立即拉取最新旋正像素。
 *
 * 失败不缓存（下次重试会重新请求）；同一个键的并发请求只发一次。
 */
import type { AssetImageWidth, StudioClient } from './client.js';

export interface ImageLease {
  readonly url: string;
  /** 幂等：多次调用只减一次引用。 */
  release(): void;
}

export interface ImageStore {
  acquireAsset(id: string, width?: AssetImageWidth): Promise<ImageLease | null>;
  acquireImportThumb(sha: string, width?: number): Promise<ImageLease | null>;
  /** 使单张素材的所有宽度档缓存失效并通知订阅者立即重新拉取（ADR-0104 旋转即时刷新）。 */
  invalidateAsset?(id: string): void;
  /** 读取单张素材当前的缓存修订号（初始为 0，每次 invalidateAsset 递增）。 */
  getAssetRevision?(id: string): number;
  /** 读取缓存代次（初始为 0，每次 clear() 递增）。 */
  getGeneration?(): number;
  /** 订阅缓存失效 / 清空事件，返回取消订阅函数。 */
  subscribe?(listener: () => void): () => void;
  /** 吊销全部 object URL（界面卸载 / 项目关闭时调用）。 */
  clear(): void;
  /** 当前缓存的图片数（测试与诊断用）。 */
  readonly size: number;
}

export interface ImageStoreOptions {
  readonly createObjectUrl?: (blob: Blob) => string;
  readonly revokeObjectUrl?: (url: string) => void;
}

type ImageClient = Pick<StudioClient, 'assetImage' | 'importThumb'>;

interface CacheEntry {
  readonly url: string;
  refs: number;
  revoked: boolean;
}

interface PendingLoad {
  readonly task: Promise<CacheEntry | null>;
  readonly startedIn: number;
  readonly startedAssetRev: number;
  waiters: number;
}

export function createImageStore(client: ImageClient, options: ImageStoreOptions = {}): ImageStore {
  const createObjectUrl =
    options.createObjectUrl ?? ((blob: Blob): string => URL.createObjectURL(blob));
  const revokeObjectUrl =
    options.revokeObjectUrl ?? ((url: string): void => URL.revokeObjectURL(url));

  const entries = new Map<string, CacheEntry>();
  const detached = new Set<CacheEntry>();
  const pending = new Map<string, PendingLoad>();
  const assetRevisions = new Map<string, number>();
  const listeners = new Set<() => void>();
  let generation = 0;

  const notifyListeners = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };

  const revokeEntry = (entry: CacheEntry): void => {
    detached.delete(entry);
    if (entry.revoked) {
      return;
    }
    entry.revoked = true;
    revokeObjectUrl(entry.url);
  };

  const releaseReservedRef = (key: string, entry: CacheEntry): void => {
    if (entry.revoked) {
      return;
    }
    entry.refs -= 1;
    if (entry.refs > 0) {
      return;
    }
    if (entries.get(key) === entry) {
      entries.delete(key);
    }
    revokeEntry(entry);
  };

  /** 由调用方已经预占 1 个引用计数的条目构造租约，避免未建租约的 refs===0 窗口被提前吊销。 */
  const makeLeaseFromReserved = (key: string, entry: CacheEntry): ImageLease => {
    let released = false;
    return {
      url: entry.url,
      release: () => {
        if (released) {
          return;
        }
        released = true;
        releaseReservedRef(key, entry);
      },
    };
  };

  const acquire = async (
    key: string,
    load: () => Promise<Blob | null>,
    assetId?: string,
    attempt = 0,
  ): Promise<ImageLease | null> => {
    const cached = entries.get(key);
    if (cached !== undefined && !cached.revoked) {
      cached.refs += 1;
      return makeLeaseFromReserved(key, cached);
    }

    let shared = pending.get(key);
    if (shared === undefined) {
      const startedIn = generation;
      const startedAssetRev = assetId === undefined ? 0 : (assetRevisions.get(assetId) ?? 0);
      const record: PendingLoad = {
        startedIn,
        startedAssetRev,
        waiters: 0,
        task: Promise.resolve(null),
      };
      const task: Promise<CacheEntry | null> = load()
        .then((blob) => {
          // 在冻结 waiters 与写 entries 前先摘除 pending，防止后续新调用方继续递增 waiters。
          if (pending.get(key) === record) {
            pending.delete(key);
          }
          if (blob === null) {
            return null;
          }
          const entry: CacheEntry = {
            url: createObjectUrl(blob),
            refs: Math.max(1, record.waiters),
            revoked: false,
          };
          const currentAssetRev = assetId === undefined ? 0 : (assetRevisions.get(assetId) ?? 0);
          if (startedIn !== generation || startedAssetRev !== currentAssetRev) {
            // clear() 或 invalidateAsset() 发生在请求途中：旧结果不再需要，立即吊销。
            entry.refs = 0;
            revokeEntry(entry);
            return null;
          }
          entries.set(key, entry);
          return entry;
        })
        .catch(() => {
          if (pending.get(key) === record) {
            pending.delete(key);
          }
          return null;
        });
      (record as { task: Promise<CacheEntry | null> }).task = task;
      shared = record;
      pending.set(key, record);
    }

    shared.waiters += 1;
    const entry = await shared.task;
    if (entry === null) {
      return null;
    }
    if (entry.revoked || shared.startedIn !== generation) {
      // clear() 发生在落表与恢复之间：绝不交出已吊销的 blob URL。
      releaseReservedRef(key, entry);
      return null;
    }
    if (assetId !== undefined && shared.startedAssetRev !== (assetRevisions.get(assetId) ?? 0)) {
      // invalidateAsset() 发生在落表与恢复之间：释放旧预占引用并自动拉取最新像素。
      releaseReservedRef(key, entry);
      if (attempt < 2) {
        return acquire(key, load, assetId, attempt + 1);
      }
      return null;
    }
    return makeLeaseFromReserved(key, entry);
  };

  return {
    acquireAsset: (id, width = 480) =>
      acquire(`asset:${id}:${String(width)}`, () => client.assetImage(id, width), id),
    acquireImportThumb: (sha, width) =>
      acquire(width === undefined ? `thumb:${sha}` : `thumb:${sha}:${String(width)}`, () =>
        client.importThumb(sha, width),
      ),
    invalidateAsset: (id: string) => {
      if (id.length === 0) {
        return;
      }
      assetRevisions.set(id, (assetRevisions.get(id) ?? 0) + 1);
      const prefix = `asset:${id}:`;
      for (const [key, entry] of [...entries.entries()]) {
        if (key.startsWith(prefix)) {
          entries.delete(key);
          if (entry.refs <= 0) {
            revokeEntry(entry);
          } else {
            detached.add(entry);
          }
        }
      }
      for (const key of [...pending.keys()]) {
        if (key.startsWith(prefix)) {
          pending.delete(key);
        }
      }
      notifyListeners();
    },
    getAssetRevision: (id: string) => assetRevisions.get(id) ?? 0,
    getGeneration: () => generation,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear: () => {
      generation += 1;
      for (const entry of entries.values()) {
        entry.refs = 0;
        revokeEntry(entry);
      }
      for (const entry of [...detached]) {
        entry.refs = 0;
        revokeEntry(entry);
      }
      entries.clear();
      pending.clear();
      assetRevisions.clear();
      notifyListeners();
    },
    get size() {
      return entries.size;
    },
  };
}
