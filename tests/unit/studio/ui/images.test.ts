/**
 * 界面图片缓存（`data/images.ts`，studio-http.md §3 / §5，ADR-0047 P2）。
 *
 * 这里不碰真实 DOM / 真实 URL：object URL 的创建与吊销都注入，断言的是
 * 「同键并发只取一次、最后一个持有者释放才吊销、失败不缓存、clear 全吊销」。
 */
import { describe, expect, it, vi } from 'vitest';

import type { AssetImageWidth, StudioClient } from '../../../../apps/studio/src/ui/data/client.js';
import { createImageStore } from '../../../../apps/studio/src/ui/data/images.js';

type ImageClient = Pick<StudioClient, 'assetImage' | 'importThumb'>;

function blob(label: string): Blob {
  return new Blob([label], { type: 'image/png' });
}

function setup() {
  const created: string[] = [];
  const revoked: string[] = [];
  const assetImage = vi.fn((_id: string, _width?: AssetImageWidth): Promise<Blob | null> =>
    Promise.resolve(blob('asset')),
  );
  const importThumb = vi.fn((_sha: string): Promise<Blob | null> => Promise.resolve(blob('thumb')));
  const client: ImageClient = { assetImage, importThumb };
  let sequence = 0;
  const store = createImageStore(client, {
    createObjectUrl: () => {
      sequence += 1;
      const url = `blob:test/${String(sequence)}`;
      created.push(url);
      return url;
    },
    revokeObjectUrl: (url) => {
      revoked.push(url);
    },
  });
  return { store, client, assetImage, importThumb, created, revoked };
}

describe('createImageStore', () => {
  it('素材按 id+width 取一次，释放后吊销 object URL', async () => {
    const { store, assetImage, created, revoked } = setup();
    const lease = await store.acquireAsset('asset-1', 960);
    expect(lease?.url).toBe(created[0]);
    expect(assetImage).toHaveBeenCalledTimes(1);
    expect(assetImage).toHaveBeenCalledWith('asset-1', 960);
    expect(store.size).toBe(1);

    lease?.release();
    expect(revoked).toEqual([created[0] as string]);
    expect(store.size).toBe(0);
  });

  it('缺省宽度按 480 请求', async () => {
    const { store, assetImage } = setup();
    await store.acquireAsset('asset-1');
    expect(assetImage).toHaveBeenCalledWith('asset-1', 480);
  });

  it('同键并发只发一次请求；引用计数归零才吊销', async () => {
    const { store, assetImage, revoked } = setup();
    let resolve!: (value: Blob | null) => void;
    assetImage.mockImplementationOnce(
      () =>
        new Promise<Blob | null>((settle) => {
          resolve = settle;
        }),
    );

    const first = store.acquireAsset('asset-1', 480);
    const second = store.acquireAsset('asset-1', 480);
    expect(assetImage).toHaveBeenCalledTimes(1);
    resolve(blob('shared'));

    const [left, right] = await Promise.all([first, second]);
    expect(left?.url).toBe(right?.url);
    left?.release();
    expect(revoked).toEqual([]);
    right?.release();
    expect(revoked).toHaveLength(1);
    expect(store.size).toBe(0);
  });

  it('不同宽度 / 素材与缩略图各走各的缓存键', async () => {
    const { store, assetImage, importThumb } = setup();
    const a = await store.acquireAsset('same', 480);
    const b = await store.acquireAsset('same', 960);
    const c = await store.acquireImportThumb('same');
    expect(a?.url).not.toBe(b?.url);
    expect(c?.url).not.toBe(a?.url);
    expect(assetImage).toHaveBeenCalledTimes(2);
    expect(importThumb).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(3);
  });

  it('加载失败返回 null、不缓存；下次重试会重新请求', async () => {
    const { store, assetImage } = setup();
    assetImage.mockResolvedValueOnce(null);
    await expect(store.acquireAsset('missing')).resolves.toBeNull();
    expect(store.size).toBe(0);

    const retry = await store.acquireAsset('missing');
    expect(retry).not.toBeNull();
    expect(assetImage).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(1);
  });

  it('请求抛错按失败处理，不留给界面未处理的 rejection', async () => {
    const { store, assetImage } = setup();
    assetImage.mockRejectedValueOnce(new Error('network down'));
    await expect(store.acquireAsset('boom')).resolves.toBeNull();
    expect(store.size).toBe(0);
  });

  it('release 幂等：重复调用只减一次引用', async () => {
    const { store, revoked } = setup();
    const lease = await store.acquireAsset('asset-1');
    lease?.release();
    lease?.release();
    expect(revoked).toHaveLength(1);
  });

  it('clear 吊销全部并清空缓存，之后重新请求', async () => {
    const { store, assetImage, revoked } = setup();
    const a = await store.acquireAsset('a');
    const b = await store.acquireAsset('b');
    store.clear();
    expect(revoked).toEqual([a?.url, b?.url]);
    expect(store.size).toBe(0);

    await store.acquireAsset('a');
    expect(assetImage).toHaveBeenCalledTimes(3);
  });

  it('请求途中 clear：结果不落缓存，URL 立即吊销', async () => {
    const { store, assetImage, revoked } = setup();
    let resolve!: (value: Blob | null) => void;
    assetImage.mockImplementationOnce(
      () =>
        new Promise<Blob | null>((settle) => {
          resolve = settle;
        }),
    );
    const pending = store.acquireAsset('late');
    store.clear();
    resolve(blob('late'));

    await expect(pending).resolves.toBeNull();
    expect(revoked).toHaveLength(1);
    expect(store.size).toBe(0);
  });

  it('invalidateAsset 仅失效目标素材各宽度档并递增 revision，不影响其他素材且旧租约释放时正常吊销', async () => {
    const { store, assetImage, created, revoked } = setup();
    const notify = vi.fn();
    const unsub = store.subscribe?.(notify);

    const a480 = await store.acquireAsset('asset-a', 480);
    const a960 = await store.acquireAsset('asset-a', 960);
    const b480 = await store.acquireAsset('asset-b', 480);
    expect(store.size).toBe(3);
    expect(store.getAssetRevision?.('asset-a')).toBe(0);

    // 旋转触发单素材缓存失效：仍在挂载中的旧租约尚未吊销，但 store 已摘除旧键并广播订阅
    store.invalidateAsset?.('asset-a');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(store.getAssetRevision?.('asset-a')).toBe(1);
    expect(store.getAssetRevision?.('asset-b')).toBe(0);
    expect(store.size).toBe(1);
    expect(revoked).toEqual([]);

    // 重新拉取 asset-a 必须穿透缓存请求新旋正像素，而 asset-b 直接命中原缓存
    const a480Next = await store.acquireAsset('asset-a', 480);
    const b480Cached = await store.acquireAsset('asset-b', 480);
    expect(a480Next?.url).toBe(created[3]);
    expect(a480Next?.url).not.toBe(a480?.url);
    expect(b480Cached?.url).toBe(b480?.url);
    expect(assetImage).toHaveBeenCalledTimes(4);

    // 旧组件 effect 清理释放旧租约时安全吊销旧 URL，绝不误删新条目
    a480?.release();
    a960?.release();
    expect(revoked).toEqual([created[0] as string, created[1] as string]);
    expect(store.size).toBe(2);

    unsub?.();
  });

  it('请求途中 invalidateAsset：迟到的旧旋转图不进缓存并立即吊销 URL', async () => {
    const { store, assetImage, revoked } = setup();
    let resolveStale!: (value: Blob | null) => void;
    assetImage.mockImplementationOnce(
      () =>
        new Promise<Blob | null>((settle) => {
          resolveStale = settle;
        }),
    );

    const stalePending = store.acquireAsset('rotating', 960);
    store.invalidateAsset?.('rotating');

    const freshLease = await store.acquireAsset('rotating', 960);
    expect(freshLease).not.toBeNull();

    resolveStale(blob('stale-0deg'));
    await expect(stalePending).resolves.toBeNull();
    expect(revoked).toHaveLength(1);
    expect(store.size).toBe(1);
  });

  it('V-25 竞态：落表与微任务恢复之间若有另一方同步 acquire 并 release，不得提前吊销仍在等待中的租约', async () => {
    const { store, assetImage, created, revoked } = setup();
    let resolveLoad!: (value: Blob | null) => void;
    assetImage.mockImplementationOnce(
      () =>
        new Promise<Blob | null>((settle) => {
          resolveLoad = settle;
        }),
    );

    const callerA = store.acquireAsset('race-1', 480);
    resolveLoad(blob('shared-race'));

    // 等待 load() 的 .then 写完 entries，但在同一轮抢先命中缓存并立即释放。
    await Promise.resolve();
    const callerB = await store.acquireAsset('race-1', 480);
    expect(callerB?.url).toBe(created[0]);
    callerB?.release();
    // callerA 尚未领走租约，引用计数必须仍为 1，绝不可吊销。
    expect(revoked).toEqual([]);

    const leaseA = await callerA;
    expect(leaseA?.url).toBe(created[0]);
    expect(revoked).toEqual([]);

    leaseA?.release();
    expect(revoked).toEqual([created[0] as string]);
    expect(store.size).toBe(0);
  });

  it('V-25 竞态：落表与恢复之间触发 invalidateAsset 时，释放旧预占并自动重拉最新像素，绝不返回已吊销 URL', async () => {
    const { store, assetImage, created, revoked } = setup();
    let resolveFirst!: (value: Blob | null) => void;
    assetImage.mockImplementationOnce(
      () =>
        new Promise<Blob | null>((settle) => {
          resolveFirst = settle;
        }),
    );

    const callerA = store.acquireAsset('race-inv', 480);
    resolveFirst(blob('v1'));
    await Promise.resolve();

    // 在 callerA 恢复前触发单素材失效：旧条目有预占 ref，先转 detached，callerA 恢复时自动重拉 v2。
    store.invalidateAsset?.('race-inv');
    const leaseA = await callerA;
    expect(leaseA).not.toBeNull();
    expect(leaseA?.url).toBe(created[1]);
    expect(revoked).toContain(created[0] as string);
    expect(revoked).not.toContain(created[1] as string);

    leaseA?.release();
    expect(revoked).toEqual([created[0] as string, created[1] as string]);
  });

  it('V-25 竞态：落表与恢复之间触发 clear 时，返回 null 绝不交出已吊销 blob URL', async () => {
    const { store, assetImage, created, revoked } = setup();
    let resolveLoad!: (value: Blob | null) => void;
    assetImage.mockImplementationOnce(
      () =>
        new Promise<Blob | null>((settle) => {
          resolveLoad = settle;
        }),
    );

    const callerA = store.acquireAsset('race-clear', 480);
    resolveLoad(blob('cleared'));
    await Promise.resolve();
    store.clear();

    const leaseA = await callerA;
    expect(leaseA).toBeNull();
    expect(revoked).toEqual([created[0] as string]);
    expect(store.size).toBe(0);
  });

  it('P3-02：acquireImportThumb 支持按 width 分档请求并独立缓存（灯箱 1440px vs 网格 128px）', async () => {
    const { store, importThumb } = setup();
    const thumbSmall = await store.acquireImportThumb('abc123');
    const thumbLarge = await store.acquireImportThumb('abc123', 1440);
    expect(importThumb).toHaveBeenNthCalledWith(1, 'abc123', undefined);
    expect(importThumb).toHaveBeenNthCalledWith(2, 'abc123', 1440);
    expect(thumbSmall?.url).not.toBe(thumbLarge?.url);
    expect(store.size).toBe(2);
    thumbSmall?.release();
    thumbLarge?.release();
    expect(store.size).toBe(0);
  });

  it('D-4：getGeneration 初始为 0，invalidateAsset 不递增，clear 先递增代次再通知订阅者', async () => {
    const { store } = setup();
    expect(store.getGeneration?.()).toBe(0);

    const observed: number[] = [];
    const unsub = store.subscribe?.(() => {
      observed.push(store.getGeneration?.() ?? -1);
    });

    await store.acquireAsset('a1', 480);
    store.invalidateAsset?.('a1');
    expect(store.getGeneration?.()).toBe(0);
    expect(observed).toEqual([0]);

    store.clear();
    expect(store.getGeneration?.()).toBe(1);
    expect(observed).toEqual([0, 1]);

    store.clear();
    expect(store.getGeneration?.()).toBe(2);
    expect(observed).toEqual([0, 1, 2]);
    unsub?.();
  });
});
