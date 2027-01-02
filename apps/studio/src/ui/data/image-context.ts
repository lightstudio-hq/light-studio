/**
 * 图片供给的 React 接线：容器放一次 store，叶子组件按需租 object URL。
 *
 * 组件只拿到 `string | null`（null = 取不到，走占位），租约的释放留在
 * 本文件：组件卸载或键变化时释放；StrictMode 下第一次挂载晚到的结果会
 * 在取消分支里立即释放，不会把 URL 漏在缓存里。
 * 订阅 `store.subscribe` 后，单张素材旋转调用 `invalidateAsset(id)` 时所有
 * 挂载中的缩略图与预览立即重新拉取旋正画面。
 */
import { createContext, useContext, useEffect, useState } from 'react';

import type { AssetImageWidth } from './client.js';
import type { ImageLease, ImageStore } from './images.js';

export const ImageStoreContext = createContext<ImageStore | null>(null);

export function useImageStore(): ImageStore {
  const store = useContext(ImageStoreContext);
  if (store === null) {
    throw new Error('ImageStoreContext is missing: useImageStore must be called inside StudioApp');
  }
  return store;
}

type ImageRequest =
  | Readonly<{ kind: 'asset'; id: string; width: AssetImageWidth }>
  | Readonly<{ kind: 'thumb'; sha: string }>;

interface LoadedImage {
  readonly store: ImageStore;
  readonly key: string;
  readonly url: string | null;
}

function useLeasedImage(request: ImageRequest | null): string | null {
  const store = useImageStore();
  const id = request?.kind === 'asset' ? request.id : null;
  const sha = request?.kind === 'thumb' ? request.sha : null;
  const width: AssetImageWidth = request?.kind === 'asset' ? request.width : 480;
  const [, bumpTick] = useState(0);

  useEffect(() => {
    if ((id === null && sha === null) || typeof store.subscribe !== 'function') {
      return undefined;
    }
    return store.subscribe(() => {
      bumpTick((prev) => prev + 1);
    });
  }, [store, id, sha]);

  const generation = typeof store.getGeneration === 'function' ? store.getGeneration() : 0;
  const assetRev =
    id !== null && typeof store.getAssetRevision === 'function' ? store.getAssetRevision(id) : 0;
  const key =
    request === null
      ? null
      : request.kind === 'asset'
        ? `asset:${request.id}:${String(request.width)}:r${String(assetRev)}:g${String(generation)}`
        : `thumb:${request.sha}:g${String(generation)}`;
  const [loaded, setLoaded] = useState<LoadedImage | null>(null);

  // 依赖只有原始值：调用方每次渲染新建的闭包不会再触发请求。旧键的 URL
  // 在新结果到达前不返回（state 里带着键，渲染时比对），避免闪一张旧图。
  useEffect(() => {
    if (key === null) {
      return;
    }
    let cancelled = false;
    let lease: ImageLease | null = null;
    const pending =
      id !== null
        ? store.acquireAsset(id, width)
        : sha !== null
          ? store.acquireImportThumb(sha)
          : Promise.resolve(null);
    void pending.then((next) => {
      if (cancelled) {
        next?.release();
        return;
      }
      lease = next;
      setLoaded({ store, key, url: next?.url ?? null });
    });
    return () => {
      cancelled = true;
      lease?.release();
      lease = null;
    };
  }, [store, key, id, sha, width]);

  return loaded !== null && loaded.store === store && loaded.key === key ? loaded.url : null;
}

/** 素材图（默认 480 档，列表缩略图用；灯箱用 1440）。 */
export function useAssetImageUrl(
  id: string | null | undefined,
  width: AssetImageWidth = 480,
): string | null {
  return useLeasedImage(id === null || id === undefined ? null : { kind: 'asset', id, width });
}

/** 导入候选缩略图（sha 必须来自最近一次成功扫描）。 */
export function useImportThumbUrl(sha: string | null | undefined): string | null {
  return useLeasedImage(sha === null || sha === undefined ? null : { kind: 'thumb', sha });
}
