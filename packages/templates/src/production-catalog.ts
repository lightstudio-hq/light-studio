import { validateParamsValue } from './block-manifest.js';
import type { BlockManifest } from './block-manifest.js';
import { loadBlock, loadBlockVariants } from './block-load.js';
import type { BlockRef } from './block-load.js';
import { listCompositionRecipes } from './composition.js';
import type { PageComposition } from '@psb/core-schema';
import { loadStyleFamily } from './family.js';
import type { ResourceSource } from './source.js';
import type { Result } from './types.js';

export interface ProductionBlockListing {
  readonly blockId: string;
  readonly version: string;
  readonly digest: string;
  readonly manifest: BlockManifest;
}

export interface ProductionCompositionListing {
  readonly compositionId: string;
  readonly version: string;
  readonly digest: string;
  readonly recipe: PageComposition;
}

export interface ProductionFamilyCatalog {
  readonly id: string;
  readonly version: string;
  readonly digest: string;
  readonly blocks: readonly ProductionBlockListing[];
  readonly compositions: readonly ProductionCompositionListing[];
}

function compositionUsesValidatedBlocks(
  composition: PageComposition,
  manifests: ReadonlyMap<string, BlockManifest>,
): boolean {
  return composition.entries.every((entry) => {
    const manifest = manifests.get(`${entry.blockId}@${entry.blockVersion}`);
    const variant = manifest?.variants.find((candidate) => candidate.id === entry.variantId);
    return (
      manifest !== undefined &&
      variant !== undefined &&
      variant.paramsSchema !== undefined &&
      validateParamsValue(variant.paramsSchema, entry.params) &&
      composition.pageKinds.every((kind) => manifest.pageKinds.includes(kind)) &&
      Object.entries(entry.bindingSlots).every(([name, slot]) =>
        manifest.inputs.some(
          (input) =>
            input.name === name &&
            (input.type === slot.type ||
              (input.type === 'text' && slot.type === 'entity-field') ||
              (['works', 'collection'].includes(input.type) &&
                ['works', 'collection'].includes(slot.type))),
        ),
      )
    );
  });
}

/**
 * Build a studio-facing catalog from one explicitly supplied production family root.
 *
 * 省略 `refs`：遍历族内全部板块与配方（全局目录浏览；坏资源照旧报告）。
 * 提供 `refs`：只加载这些引用（接任涉及页面的设计板块，含版本与变体），不读同族
 * 其余板块与配方（ADR-0087 / D-243）。定向分支的判据与全量一致：
 * - 族清单无该 `id@version` 声明 → 跳过，调用方按不兼容逐页指名（D-243 §2.3）；
 * - 有声明但加载失败（解析 / 结构 / 摘要 / 变体）→ 原样透传，写入前拒绝；
 * - 加载成功但未准入 → 跳过，与 `approvedOnly` 同口径（接任按不兼容拒绝）。
 */
export async function loadProductionFamilyCatalog(
  source: ResourceSource,
  refs?: readonly BlockRef[],
): Promise<Result<ProductionFamilyCatalog | null>> {
  const family = await loadStyleFamily(source);
  if (!family.ok) {
    return family;
  }
  if (family.value.provenance.status !== 'approved') {
    return { ok: true, value: null };
  }

  if (refs !== undefined) {
    const blocks: ProductionBlockListing[] = [];
    const seenRefs = new Set<string>();
    const emittedBlocks = new Set<string>();
    for (const ref of refs) {
      const refKey = `${ref.blockId}@${ref.version}@${ref.variantId ?? ''}`;
      if (seenRefs.has(refKey)) {
        continue;
      }
      seenRefs.add(refKey);
      const entry = family.value.blocks.find(
        (candidate) => candidate.id === ref.blockId && candidate.version === ref.version,
      );
      if (entry === undefined) {
        continue;
      }
      const loaded = await loadBlock(source, ref);
      if (!loaded.ok) {
        return loaded;
      }
      if (loaded.value.manifest.provenance.status !== 'approved') {
        continue;
      }
      const blockKey = `${ref.blockId}@${ref.version}`;
      if (emittedBlocks.has(blockKey)) {
        continue;
      }
      emittedBlocks.add(blockKey);
      blocks.push({
        blockId: ref.blockId,
        version: ref.version,
        digest: entry.digest,
        manifest: loaded.value.manifest,
      });
    }
    return {
      ok: true,
      value: {
        id: family.value.id,
        version: family.value.version,
        digest: family.value.digest,
        blocks,
        compositions: [],
      },
    };
  }

  const blocks: ProductionBlockListing[] = [];
  const manifests = new Map<string, BlockManifest>();
  const seenBlocks = new Set<string>();
  const uniqueEntries: Array<(typeof family.value.blocks)[number] & { readonly blockKey: string }> =
    [];
  const sortedEntries = [...family.value.blocks].sort((left, right) =>
    left.id !== right.id ? (left.id < right.id ? -1 : 1) : left.version < right.version ? -1 : 1,
  );
  for (const entry of sortedEntries) {
    const blockKey = `${entry.id}@${entry.version}`;
    if (seenBlocks.has(blockKey)) {
      continue;
    }
    seenBlocks.add(blockKey);
    uniqueEntries.push({ ...entry, blockKey });
  }
  const rootPath = await source.rootPath();
  const CONCURRENCY = 16;
  const results = new Array<Awaited<ReturnType<typeof loadBlockVariants>>>(uniqueEntries.length);
  let nextIndex = 0;
  const workerCount = Math.min(CONCURRENCY, uniqueEntries.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < uniqueEntries.length) {
        const index = nextIndex;
        nextIndex += 1;
        const entry = uniqueEntries[index]!;
        results[index] = await loadBlockVariants(
          source,
          { blockId: entry.id, version: entry.version },
          { approvedOnly: true, preloadedFamily: family.value, preloadedRootPath: rootPath },
        );
      }
    }),
  );
  for (let index = 0; index < uniqueEntries.length; index += 1) {
    const entry = uniqueEntries[index]!;
    const loaded = results[index]!;
    if (!loaded.ok) {
      return loaded;
    }
    const manifest = loaded.value[0]?.manifest;
    if (manifest === undefined) {
      continue;
    }
    manifests.set(entry.blockKey, manifest);
    blocks.push({ blockId: entry.id, version: entry.version, digest: entry.digest, manifest });
  }

  const compositionResult = await listCompositionRecipes(source, {
    preloadedFamily: family.value,
  });
  if (!compositionResult.ok) {
    return compositionResult;
  }
  const compositions = compositionResult.value.filter((entry) =>
    compositionUsesValidatedBlocks(entry.recipe, manifests),
  );

  return {
    ok: true,
    value: {
      id: family.value.id,
      version: family.value.version,
      digest: family.value.digest,
      blocks,
      compositions,
    },
  };
}
