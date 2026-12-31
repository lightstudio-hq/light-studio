import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  BlocksPayload,
  CompositionsPayload,
} from '../../../../apps/studio/src/ui/data/client.js';
import type {
  BlockManifestView,
  CompositionView,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import {
  MAX_CACHED_PROJECTS_PER_CLIENT,
  attachEditorCatalogStateInvalidation,
  getCachedEditorCatalog,
  invalidateEditorCatalog,
  loadEditorCatalog,
  updateCachedEditorCompositions,
} from '../../../../apps/studio/src/ui/features/page-editor/editor-catalog-cache.js';
import { createClientFixture } from './client-fixture.js';

function makeProjectBlock(blockId: string, label: string): BlockManifestView {
  return {
    origin: 'project',
    family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
    blockId,
    version: '1.0.0',
    digest: 'b'.repeat(64),
    manifest: {
      id: blockId,
      version: '1.0.0',
      styleFamilyId: 'swiss-editorial',
      pageKinds: ['home', 'custom'],
      category: 'hero',
      name: { 'zh-CN': label, en: blockId },
      inputs: [],
      variants: [{ id: 'default', name: { 'zh-CN': '默认', en: 'Default' } }],
    },
  };
}

function makeComposition(compositionId: string, label: string): CompositionView {
  return {
    family: { id: 'swiss-editorial', version: '1.0.0', digest: 'a'.repeat(64) },
    compositionId,
    version: '1.0.0',
    digest: 'c'.repeat(64),
    recipe: {
      schemaVersion: 1,
      id: compositionId,
      version: '1.0.0',
      styleFamilyId: 'swiss-editorial',
      preview: '',
      pageKinds: ['home'],
      name: { 'zh-CN': label, en: compositionId },
      chrome: { navigation: 'auto', footer: 'auto' },
      entries: [],
    },
  };
}

function makeBlocksPayload(projectBlockId: string, label: string): BlocksPayload {
  return {
    families: [],
    projectBlocks: [makeProjectBlock(projectBlockId, label)],
  };
}

function makeCompositionsPayload(compositionId: string, label: string): CompositionsPayload {
  return {
    families: [
      {
        id: 'swiss-editorial',
        version: '1.0.0',
        digest: 'a'.repeat(64),
        compositions: [makeComposition(compositionId, label)],
      },
    ],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('editor-catalog-cache', () => {
  it('isolates cached blocks and compositions across projectRoot switches on the same StudioClient', async () => {
    let activeSite: 'site-a' | 'site-b' = 'site-a';
    const blocksSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value:
          activeSite === 'site-a'
            ? makeBlocksPayload('site-a-private-hero', 'A 站私有头图')
            : makeBlocksPayload('site-b-private-grid', 'B 站私有画廊'),
      }),
    );
    const compositionsSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value:
          activeSite === 'site-a'
            ? makeCompositionsPayload('comp-site-a', 'A 站首页配方')
            : makeCompositionsPayload('comp-site-b', 'B 站首页配方'),
      }),
    );
    const client = {
      ...createClientFixture(),
      blocks: blocksSpy,
      compositions: compositionsSpy,
    };

    const siteA = await loadEditorCatalog(client, { projectRoot: 'D:\\sites\\site-a\\' });
    expect(siteA.ok).toBe(true);
    if (!siteA.ok) return;
    expect(siteA.value.blocks.projectBlocks?.map((b) => b.blockId)).toEqual([
      'site-a-private-hero',
    ]);
    expect(siteA.value.compositions.families[0]?.compositions.map((c) => c.compositionId)).toEqual([
      'comp-site-a',
    ]);

    // Equivalent normalized path hits the Site A cache without re-fetching.
    const siteACached = getCachedEditorCatalog(client, 'D:/sites/site-a');
    expect(siteACached).not.toBeNull();
    expect(siteACached?.blocks.projectBlocks?.map((b) => b.blockId)).toEqual([
      'site-a-private-hero',
    ]);

    // Switching to Site B on the same client must NEVER return Site A's cached custom blocks or compositions.
    activeSite = 'site-b';
    expect(getCachedEditorCatalog(client, 'D:/sites/site-b')).toBeNull();

    const siteB = await loadEditorCatalog(client, { projectRoot: 'D:/sites/site-b' });
    expect(siteB.ok).toBe(true);
    if (!siteB.ok) return;
    expect(siteB.value.blocks.projectBlocks?.map((b) => b.blockId)).toEqual([
      'site-b-private-grid',
    ]);
    expect(siteB.value.compositions.families[0]?.compositions.map((c) => c.compositionId)).toEqual([
      'comp-site-b',
    ]);
    expect(blocksSpy).toHaveBeenCalledTimes(2);
    expect(compositionsSpy).toHaveBeenCalledTimes(2);
  });

  it('clears all projectRoot entries on invalidateEditorCatalog(client) and forces a fresh fetch', async () => {
    let version = 1;
    const blocksSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: makeBlocksPayload(
          `custom-block-v${String(version)}`,
          `自定义板块 v${String(version)}`,
        ),
      }),
    );
    const compositionsSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: makeCompositionsPayload(`comp-v${String(version)}`, `配方 v${String(version)}`),
      }),
    );
    const client = {
      ...createClientFixture(),
      blocks: blocksSpy,
      compositions: compositionsSpy,
    };

    const first = await loadEditorCatalog(client, { projectRoot: '/sites/alpha' });
    expect(first.ok).toBe(true);
    await loadEditorCatalog(client, { projectRoot: '/sites/beta' });
    expect(blocksSpy).toHaveBeenCalledTimes(2);

    // Scoped invalidation only clears the target projectRoot.
    invalidateEditorCatalog(client, '/sites/alpha');
    expect(getCachedEditorCatalog(client, '/sites/alpha')).toBeNull();
    expect(getCachedEditorCatalog(client, '/sites/beta')).not.toBeNull();

    // Unscoped invalidation clears every projectRoot for this client.
    version = 2;
    invalidateEditorCatalog(client);
    expect(getCachedEditorCatalog(client, '/sites/alpha')).toBeNull();
    expect(getCachedEditorCatalog(client, '/sites/beta')).toBeNull();

    const reloaded = await loadEditorCatalog(client, { projectRoot: '/sites/beta' });
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    expect(reloaded.value.blocks.projectBlocks?.map((b) => b.blockId)).toEqual(['custom-block-v2']);
    expect(
      reloaded.value.compositions.families[0]?.compositions.map((c) => c.compositionId),
    ).toEqual(['comp-v2']);
    expect(blocksSpy).toHaveBeenCalledTimes(3);
  });

  it('invalidates cached catalog on global psb:state-changed events even outside PageEditorPage', async () => {
    let promoted = false;
    const blocksSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: promoted
          ? makeBlocksPayload('promoted-proto-block', '刚转正的原型板块')
          : { families: [], projectBlocks: [] },
      }),
    );
    const compositionsSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: { families: [] },
      }),
    );
    const client = {
      ...createClientFixture(),
      blocks: blocksSpy,
      compositions: compositionsSpy,
    };

    const target = new EventTarget();
    const detach = attachEditorCatalogStateInvalidation(client, target);

    try {
      const initial = await loadEditorCatalog(client, { projectRoot: '/sites/demo' });
      expect(initial.ok).toBe(true);
      if (!initial.ok) return;
      expect(initial.value.blocks.projectBlocks).toEqual([]);
      expect(getCachedEditorCatalog(client, '/sites/demo')).not.toBeNull();

      // Simulate Prototype Lab promoting a custom block while PageEditorPage is unmounted.
      promoted = true;
      target.dispatchEvent(new Event('psb:state-changed'));
      expect(getCachedEditorCatalog(client, '/sites/demo')).toBeNull();

      const nextVisit = await loadEditorCatalog(client, { projectRoot: '/sites/demo' });
      expect(nextVisit.ok).toBe(true);
      if (!nextVisit.ok) return;
      expect(nextVisit.value.blocks.projectBlocks?.map((b) => b.blockId)).toEqual([
        'promoted-proto-block',
      ]);
      expect(blocksSpy).toHaveBeenCalledTimes(2);
    } finally {
      detach();
    }

    // After detach, events no longer clear cache.
    target.dispatchEvent(new Event('psb:state-changed'));
    expect(getCachedEditorCatalog(client, '/sites/demo')).not.toBeNull();
  });

  it('deduplicates concurrent requests and prevents stale in-flight responses from repopulating after invalidation', async () => {
    let resolveFirstBlocks!: (value: { ok: true; value: BlocksPayload }) => void;
    let callCount = 0;
    const blocksSpy = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<{ ok: true; value: BlocksPayload }>((resolve) => {
          resolveFirstBlocks = resolve;
        });
      }
      return Promise.resolve({
        ok: true as const,
        value: makeBlocksPayload('fresh-after-invalidate', '失效后的新板块'),
      });
    });
    const compositionsSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: { families: [] },
      }),
    );
    const client = {
      ...createClientFixture(),
      blocks: blocksSpy,
      compositions: compositionsSpy,
    };

    const inflightA = loadEditorCatalog(client, { projectRoot: '/sites/race' });
    const inflightB = loadEditorCatalog(client, { projectRoot: '/sites/race' });
    expect(inflightA).toBe(inflightB);
    expect(blocksSpy).toHaveBeenCalledTimes(1);

    // Invalidate while the first fetch is still in flight.
    invalidateEditorCatalog(client);

    // Subsequent fetch must start fresh immediately instead of awaiting the stale promise.
    const freshPromise = loadEditorCatalog(client, { projectRoot: '/sites/race' });
    expect(blocksSpy).toHaveBeenCalledTimes(2);
    const freshResult = await freshPromise;
    expect(freshResult.ok).toBe(true);
    if (!freshResult.ok) return;
    expect(freshResult.value.blocks.projectBlocks?.map((b) => b.blockId)).toEqual([
      'fresh-after-invalidate',
    ]);

    // Resolving the stale in-flight request afterwards must NOT overwrite the fresh cache entry.
    resolveFirstBlocks({
      ok: true,
      value: makeBlocksPayload('stale-inflight-block', '陈旧在途板块'),
    });
    await inflightA;

    const cached = getCachedEditorCatalog(client, '/sites/race');
    expect(cached?.blocks.projectBlocks?.map((b) => b.blockId)).toEqual(['fresh-after-invalidate']);
  });

  it('updates compositions only for the matching projectRoot and never caches failures', async () => {
    let shouldFail = true;
    const blocksSpy = vi.fn(() =>
      shouldFail
        ? Promise.resolve({ ok: false as const, errorKind: 'env' as const })
        : Promise.resolve({ ok: true as const, value: makeBlocksPayload('ok-block', '正常板块') }),
    );
    const compositionsSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: makeCompositionsPayload('comp-initial', '初始配方'),
      }),
    );
    const client = {
      ...createClientFixture(),
      blocks: blocksSpy,
      compositions: compositionsSpy,
    };

    const failed = await loadEditorCatalog(client, { projectRoot: '/sites/one' });
    expect(failed.ok).toBe(false);
    expect(getCachedEditorCatalog(client, '/sites/one')).toBeNull();

    shouldFail = false;
    const loadedOne = await loadEditorCatalog(client, { projectRoot: '/sites/one' });
    const loadedTwo = await loadEditorCatalog(client, { projectRoot: '/sites/two' });
    expect(loadedOne.ok).toBe(true);
    expect(loadedTwo.ok).toBe(true);

    updateCachedEditorCompositions(
      client,
      makeCompositionsPayload('comp-updated-one', '一站新配方'),
      '/sites/one',
    );
    expect(
      getCachedEditorCatalog(client, '/sites/one')?.compositions.families[0]?.compositions.map(
        (c) => c.compositionId,
      ),
    ).toEqual(['comp-updated-one']);
    expect(
      getCachedEditorCatalog(client, '/sites/two')?.compositions.families[0]?.compositions.map(
        (c) => c.compositionId,
      ),
    ).toEqual(['comp-initial']);
  });

  it('bounds cached projects per client with LRU eviction and recovers cleanly after rejected fetches', async () => {
    let shouldReject = true;
    let seq = 0;
    const blocksSpy = vi.fn(() => {
      if (shouldReject) {
        return Promise.reject(new Error('network down'));
      }
      seq += 1;
      return Promise.resolve({
        ok: true as const,
        value: makeBlocksPayload(`blk-${seq}`, `板块 ${seq}`),
      });
    });
    const compositionsSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: makeCompositionsPayload('comp-lru', 'LRU 配方'),
      }),
    );
    const client = {
      ...createClientFixture(),
      blocks: blocksSpy,
      compositions: compositionsSpy,
    };

    // Rejected promise must NOT poison cache for subsequent retries.
    const rejected = await loadEditorCatalog(client, { projectRoot: '/sites/retry-me' });
    expect(rejected.ok).toBe(false);
    expect(getCachedEditorCatalog(client, '/sites/retry-me')).toBeNull();

    shouldReject = false;
    const recovered = await loadEditorCatalog(client, { projectRoot: '/sites/retry-me' });
    expect(recovered.ok).toBe(true);
    expect(getCachedEditorCatalog(client, '/sites/retry-me')).not.toBeNull();

    // Fill cache to capacity (MAX_CACHED_PROJECTS_PER_CLIENT = 8)
    for (let i = 1; i < MAX_CACHED_PROJECTS_PER_CLIENT; i += 1) {
      await loadEditorCatalog(client, { projectRoot: `/sites/p-${i}` });
    }
    // Touch the oldest entry so '/sites/p-1' becomes the least-recently-used entry.
    expect(getCachedEditorCatalog(client, '/sites/retry-me')).not.toBeNull();

    // Loading one more project must evict '/sites/p-1' while preserving '/sites/retry-me'.
    await loadEditorCatalog(client, { projectRoot: '/sites/p-overflow' });
    expect(getCachedEditorCatalog(client, '/sites/p-1')).toBeNull();
    expect(getCachedEditorCatalog(client, '/sites/retry-me')).not.toBeNull();
    expect(getCachedEditorCatalog(client, '/sites/p-overflow')).not.toBeNull();
  });

  it('evicts overflow after simultaneous in-flight fetches settle and drops failed slots without evicting healthy entries', async () => {
    const resolvers: Array<() => void> = [];
    let failMode = false;
    const blocksSpy = vi.fn(() => {
      if (failMode) {
        return Promise.resolve({ ok: false as const, errorKind: 'env' as const });
      }
      return new Promise<{ ok: true; value: BlocksPayload }>((resolve) => {
        resolvers.push(() =>
          resolve({ ok: true, value: makeBlocksPayload('burst-blk', '并发板块') }),
        );
      });
    });
    const compositionsSpy = vi.fn(() =>
      Promise.resolve({ ok: true as const, value: makeCompositionsPayload('comp-b', '配方') }),
    );
    const client = {
      ...createClientFixture(),
      blocks: blocksSpy,
      compositions: compositionsSpy,
    };

    const total = MAX_CACHED_PROJECTS_PER_CLIENT + 3;
    const roots = Array.from({ length: total }, (_, idx) => `/sites/burst-${idx}`);
    const promises = roots.map((root) => loadEditorCatalog(client, { projectRoot: root }));

    // Resolve all in-flight promises in the same microtask turn.
    for (const resolve of resolvers) {
      resolve();
    }
    const results = await Promise.all(promises);
    expect(results.every((r) => r.ok)).toBe(true);

    const cachedAfterBurst = roots.filter((root) => getCachedEditorCatalog(client, root) !== null);
    expect(cachedAfterBurst.length).toBeLessThanOrEqual(MAX_CACHED_PROJECTS_PER_CLIENT);

    // Triggering failed fetches for new roots must delete their dead slots cleanly after settlement.
    failMode = true;
    const failedA = await loadEditorCatalog(client, { projectRoot: '/sites/fail-a' });
    const failedB = await loadEditorCatalog(client, { projectRoot: '/sites/fail-b' });
    expect(failedA.ok).toBe(false);
    expect(failedB.ok).toBe(false);
    expect(getCachedEditorCatalog(client, '/sites/fail-a')).toBeNull();
    expect(getCachedEditorCatalog(client, '/sites/fail-b')).toBeNull();
  });
});
