/**
 * 安全的按需图片租约 hook：如果外层未挂 ImageStoreContext（如纯 SSR 单元测试），
 * 安静返回 null 走占位符而不是抛异常；挂了 ImageStoreContext 时行为与 useAssetImageUrl 一致，
 * 并在 `store.invalidateAsset(id)` 触发时自动重拉旋正后的最新画面。
 *
 * 另提供：
 * - `useRetainedAssetImageUrl`：灯箱切图专用，新图解码就绪后再释放旧租约，消除切图黑屏闪烁；
 * - `usePreloadAssetImages`：灯箱预取相邻上一张 / 下一张租约，命中缓存实现瞬切。
 */
import { useContext, useEffect, useRef, useState } from 'react';

import type { AssetImageWidth } from '../../data/client.js';
import { ImageStoreContext } from '../../data/image-context.js';
import type { ImageLease, ImageStore } from '../../data/images.js';

interface LoadedLease {
  readonly store: ImageStore;
  readonly key: string;
  readonly url: string | null;
}

interface RetainedLease extends LoadedLease {
  readonly generation: number;
}

export interface DecodeImageTask {
  readonly promise: Promise<boolean>;
  readonly cancel: () => void;
}

export function decodeImageUrl(url: string): DecodeImageTask {
  if (typeof Image === 'undefined') {
    return { promise: Promise.resolve(true), cancel: () => undefined };
  }
  let cancelFn = (): void => undefined;
  const promise = new Promise<boolean>((resolve) => {
    const img = new Image();
    let settled = false;
    const cleanup = (): void => {
      img.onload = null;
      img.onerror = null;
    };
    const finish = (ok: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(ok);
    };
    cancelFn = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      img.src = '';
      resolve(false);
    };
    img.onerror = () => finish(false);
    if (typeof img.decode === 'function') {
      img.src = url;
      void img.decode().then(
        () => finish(true),
        () => finish(false),
      );
    } else {
      img.onload = () => finish(true);
      img.src = url;
    }
  });
  return { promise, cancel: cancelFn };
}

function useOptionalLeasedImage(
  request:
    | Readonly<{ kind: 'asset'; id: string; width: AssetImageWidth }>
    | Readonly<{ kind: 'thumb'; sha: string; width?: number }>
    | null,
): string | null {
  const store = useContext(ImageStoreContext);
  const id = request?.kind === 'asset' ? request.id : null;
  const sha = request?.kind === 'thumb' ? request.sha : null;
  const width: AssetImageWidth = request?.kind === 'asset' ? request.width : 480;
  const thumbWidth = request?.kind === 'thumb' ? request.width : undefined;
  const [, bumpTick] = useState(0);

  useEffect(() => {
    if (store === null || (id === null && sha === null) || typeof store.subscribe !== 'function') {
      return undefined;
    }
    return store.subscribe(() => {
      bumpTick((prev) => prev + 1);
    });
  }, [store, id, sha]);

  const generation =
    store !== null && typeof store.getGeneration === 'function' ? store.getGeneration() : 0;
  const assetRev =
    store !== null && id !== null && typeof store.getAssetRevision === 'function'
      ? store.getAssetRevision(id)
      : 0;
  const key =
    store === null || request === null
      ? null
      : request.kind === 'asset'
        ? `asset:${request.id}:${String(request.width)}:r${String(assetRev)}:g${String(generation)}`
        : thumbWidth === undefined
          ? `thumb:${request.sha}:g${String(generation)}`
          : `thumb:${request.sha}:${String(thumbWidth)}:g${String(generation)}`;
  const [loaded, setLoaded] = useState<LoadedLease | null>(null);

  useEffect(() => {
    if (store === null || key === null) {
      return;
    }
    let cancelled = false;
    let lease: ImageLease | null = null;
    const pending =
      id !== null
        ? store.acquireAsset(id, width)
        : sha !== null
          ? store.acquireImportThumb(sha, thumbWidth)
          : Promise.resolve(null);
    void pending.then(
      (next) => {
        if (cancelled) {
          next?.release();
          return;
        }
        lease = next;
        setLoaded({ store, key, url: next?.url ?? null });
      },
      () => {
        if (cancelled) {
          return;
        }
        setLoaded({ store, key, url: null });
      },
    );
    return () => {
      cancelled = true;
      lease?.release();
    };
  }, [store, key, id, sha, width, thumbWidth]);

  if (store === null || key === null || loaded === null) {
    return null;
  }
  return loaded.store === store && loaded.key === key ? loaded.url : null;
}

export function useSafeAssetImageUrl(
  assetId: string | null | undefined,
  width: AssetImageWidth = 480,
): string | null {
  return useOptionalLeasedImage(
    assetId === null || assetId === undefined || assetId === ''
      ? null
      : { kind: 'asset', id: assetId, width },
  );
}

/**
 * 保留上一帧画面的安全图片租约 hook（灯箱切图专用）：
 * 当 `assetId` 切换时保留旧租约和旧画面，待新图租约拿到并完成离屏 `decode()` 后
 * 再切换显示并释放旧租约，避免快速前/后翻页时闪现纯黑占位框；
 * 若新图获取失败或解码损坏，主动清回 `null` 降级占位，绝不卡死在上一张旧图。
 */
export function useRetainedAssetImageUrl(
  assetId: string | null | undefined,
  width: AssetImageWidth = 1440,
): string | null {
  const store = useContext(ImageStoreContext);
  const id = assetId === null || assetId === undefined || assetId === '' ? null : assetId;
  const [, bumpTick] = useState(0);

  useEffect(() => {
    if (store === null || id === null || typeof store.subscribe !== 'function') {
      return undefined;
    }
    return store.subscribe(() => {
      bumpTick((prev) => prev + 1);
    });
  }, [store, id]);

  const generation =
    store !== null && typeof store.getGeneration === 'function' ? store.getGeneration() : 0;
  const assetRev =
    store !== null && id !== null && typeof store.getAssetRevision === 'function'
      ? store.getAssetRevision(id)
      : 0;
  const key =
    store === null || id === null
      ? null
      : `asset:${id}:${String(width)}:r${String(assetRev)}:g${String(generation)}`;

  const activeLeaseRef = useRef<ImageLease | null>(null);
  const seqRef = useRef(0);
  const [displayed, setDisplayed] = useState<RetainedLease | null>(null);

  useEffect(() => {
    return () => {
      seqRef.current += 1;
      activeLeaseRef.current?.release();
      activeLeaseRef.current = null;
    };
  }, []);

  useEffect(() => {
    const seq = ++seqRef.current;
    let cancelled = false;
    let activeDecode: DecodeImageTask | null = null;

    if (store === null || id === null || key === null) {
      void Promise.resolve().then(() => {
        if (!cancelled && seq === seqRef.current) {
          const prevLease = activeLeaseRef.current;
          activeLeaseRef.current = null;
          setDisplayed(null);
          prevLease?.release();
        }
      });
      return () => {
        cancelled = true;
      };
    }

    const clearToFallback = (): void => {
      const prevLease = activeLeaseRef.current;
      activeLeaseRef.current = null;
      setDisplayed({ store, key, generation, url: null });
      prevLease?.release();
    };

    void store.acquireAsset(id, width).then(
      async (nextLease) => {
        if (cancelled || seq !== seqRef.current) {
          nextLease?.release();
          return;
        }
        if (nextLease === null) {
          clearToFallback();
          return;
        }
        const task = decodeImageUrl(nextLease.url);
        activeDecode = task;
        const decodedOk = await task.promise;
        activeDecode = null;
        if (cancelled || seq !== seqRef.current) {
          nextLease.release();
          return;
        }
        if (!decodedOk) {
          nextLease.release();
          clearToFallback();
          return;
        }
        const prevLease = activeLeaseRef.current;
        activeLeaseRef.current = nextLease;
        setDisplayed({ store, key, generation, url: nextLease.url });
        prevLease?.release();
      },
      () => {
        if (cancelled || seq !== seqRef.current) {
          return;
        }
        clearToFallback();
      },
    );

    return () => {
      cancelled = true;
      activeDecode?.cancel();
      activeDecode = null;
    };
  }, [store, id, key, width, generation]);

  if (
    store === null ||
    id === null ||
    displayed === null ||
    displayed.store !== store ||
    displayed.generation !== generation
  ) {
    return null;
  }
  return displayed.url;
}

/**
 * 为灯箱相邻照片预取租约并预热解码缓存，切图时可直接命中缓存。
 */
export function usePreloadAssetImages(
  assetIds: readonly (string | null | undefined)[],
  width: AssetImageWidth = 1440,
): void {
  const store = useContext(ImageStoreContext);
  const deduped: string[] = [];
  for (const raw of assetIds) {
    if (raw !== null && raw !== undefined && raw.length > 0 && !deduped.includes(raw)) {
      deduped.push(raw);
    }
  }
  const depsKey = deduped.join('\u0000');

  useEffect(() => {
    if (store === null || depsKey.length === 0) {
      return;
    }
    const ids = depsKey.split('\u0000');
    let cancelled = false;
    const leases: ImageLease[] = [];
    const decodes = new Set<DecodeImageTask>();

    for (const id of ids) {
      void store.acquireAsset(id, width).then(
        (lease) => {
          if (lease === null) {
            return;
          }
          if (cancelled) {
            lease.release();
            return;
          }
          leases.push(lease);
          const task = decodeImageUrl(lease.url);
          decodes.add(task);
          void task.promise.finally(() => {
            decodes.delete(task);
          });
        },
        () => undefined,
      );
    }

    return () => {
      cancelled = true;
      for (const task of decodes) {
        task.cancel();
      }
      decodes.clear();
      for (const lease of leases) {
        lease.release();
      }
    };
  }, [store, depsKey, width]);
}

export function useSafeImportThumbUrl(
  sha256: string | null | undefined,
  width?: number,
): string | null {
  return useOptionalLeasedImage(
    sha256 === null || sha256 === undefined || sha256 === ''
      ? null
      : width === undefined
        ? { kind: 'thumb', sha: sha256 }
        : { kind: 'thumb', sha: sha256, width },
  );
}
