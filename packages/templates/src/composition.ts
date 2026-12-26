/**
 * 页面组合资源（族根 `compositions/<id>.json`）的读取与校验。
 *
 * 组合资源文件的形状直接复用 core-schema 的 `PageCompositionSchema`（官方与用户组合同一份
 * schema，不另造第二份）；本文件只负责「族根目录里的官方组合文件」的读取、准入与摘要复核。
 */
import { PageCompositionSchema, type PageComposition } from '@psb/core-schema';

import { diagnostic } from './diagnostics.js';
import { computeManifestDigest, loadStyleFamily } from './family.js';
import type { FamilyManifest } from './family.js';
import { isWithinRoot, type ResourceSource } from './source.js';
import type { Diagnostic } from '@psb/core-schema';
import type { Result } from './types.js';

export const COMPOSITIONS_DIR = 'compositions';

/** 组合资源列表项；`digest` 与族登记一致。 */
export interface CompositionListing {
  readonly compositionId: string;
  readonly version: string;
  readonly digest: string;
}

export interface CompositionRecipeListing extends CompositionListing {
  readonly recipe: PageComposition;
}

function compositionInvalid(
  compositionPath: string,
  compositionId: string,
  field: string,
  reason: string,
): Diagnostic {
  return diagnostic({
    code: 'block.invalid_manifest',
    severity: 'error',
    params: { blockId: compositionId, field, reason },
    target: { kind: 'artifact', id: compositionPath },
  });
}

function caseCollisions(names: string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const name of names) {
    const key = name.toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(name);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => new Set(group).size > 1);
}

/**
 * 校验族根下的组合资源：族登记 ∩ 磁盘，逐个复核；未登记文件与损坏文件只出诊断、不进列表。
 * 返回值只在本函数内使用（诊断随 registry 暴露；Result 成功态不携带 warning，D-051）。
 */
export async function collectCompositions(
  source: ResourceSource,
  family: FamilyManifest,
): Promise<{
  listings: CompositionListing[];
  recipes: CompositionRecipeListing[];
  diagnostics: Diagnostic[];
}> {
  const diagnostics: Diagnostic[] = [];
  const recipes: CompositionRecipeListing[] = [];
  const diskNames = ((await source.listDir(COMPOSITIONS_DIR)) ?? []).filter(
    (name) => !name.startsWith('.') && name.endsWith('.json'),
  );
  for (const group of caseCollisions(diskNames)) {
    diagnostics.push(
      compositionInvalid(
        `${COMPOSITIONS_DIR}`,
        [...group].sort().join(' | '),
        COMPOSITIONS_DIR,
        'case-collision',
      ),
    );
  }
  const collided = new Set(caseCollisions(diskNames).flat());

  const listings: CompositionListing[] = [];
  const registeredIds = new Set(family.compositions.map((entry) => entry.id));

  for (const entry of [...family.compositions].sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  )) {
    const compositionPath = `${COMPOSITIONS_DIR}/${entry.id}.json`;
    // realpath 根校验（冲突会话加固 2026-11-03 并入）：组合文件同样不允许越出族根。
    try {
      const resolved = await source.realpath(compositionPath);
      if (resolved === null || !isWithinRoot(await source.rootPath(), resolved)) {
        diagnostics.push(compositionInvalid(compositionPath, entry.id, COMPOSITIONS_DIR, 'escape'));
        continue;
      }
    } catch {
      diagnostics.push(compositionInvalid(compositionPath, entry.id, COMPOSITIONS_DIR, 'io'));
      continue;
    }
    const bytes = await source.readFile(compositionPath);
    if (bytes === null) {
      diagnostics.push(
        compositionInvalid(compositionPath, entry.id, COMPOSITIONS_DIR, 'composition-json-missing'),
      );
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      diagnostics.push(
        compositionInvalid(compositionPath, entry.id, COMPOSITIONS_DIR, 'composition-json-parse'),
      );
      continue;
    }
    const parsed = PageCompositionSchema.safeParse(raw);
    if (!parsed.success) {
      diagnostics.push(compositionInvalid(compositionPath, entry.id, 'schema', 'schema'));
      continue;
    }
    const composition: PageComposition = parsed.data;
    if (composition.styleFamilyId !== family.id) {
      diagnostics.push(
        compositionInvalid(compositionPath, entry.id, 'styleFamilyId', 'family-mismatch'),
      );
      continue;
    }
    if (computeManifestDigest(composition) !== entry.digest) {
      diagnostics.push(compositionInvalid(compositionPath, entry.id, 'digest', 'digest-mismatch'));
      continue;
    }
    const unregisteredEntry = composition.entries.find(
      (candidate) =>
        !family.blocks.some(
          (block) => block.id === candidate.blockId && block.version === candidate.blockVersion,
        ),
    );
    if (unregisteredEntry !== undefined) {
      diagnostics.push(
        compositionInvalid(compositionPath, entry.id, 'entries', 'entry-unregistered'),
      );
      continue;
    }
    listings.push({ compositionId: entry.id, version: entry.version, digest: entry.digest });
    recipes.push({
      compositionId: entry.id,
      version: entry.version,
      digest: entry.digest,
      recipe: composition,
    });
  }

  for (const name of [...diskNames].sort()) {
    if (collided.has(name)) {
      continue;
    }
    const id = name.replace(/\.json$/, '');
    if (!registeredIds.has(id)) {
      diagnostics.push(
        compositionInvalid(
          `${COMPOSITIONS_DIR}/${name}`,
          id,
          COMPOSITIONS_DIR,
          'unregistered-file',
        ),
      );
    }
  }

  return { listings, recipes, diagnostics };
}

/** 独立读取组合列表；单组合的隔离诊断经 `createBlockRegistry` 暴露（成功态不带 warning）。 */
export async function listCompositions(
  source: ResourceSource,
): Promise<Result<readonly CompositionListing[]>> {
  const family = await loadStyleFamily(source);
  if (!family.ok) {
    return family;
  }
  const collected = await collectCompositions(source, family.value);
  return { ok: true, value: collected.listings };
}

/** Return validated recipe documents for callers that must instantiate compositions. */
export async function listCompositionRecipes(
  source: ResourceSource,
  options?: { readonly preloadedFamily?: FamilyManifest },
): Promise<Result<readonly CompositionRecipeListing[]>> {
  const family =
    options?.preloadedFamily !== undefined
      ? ({ ok: true, value: options.preloadedFamily } as const)
      : await loadStyleFamily(source);
  if (!family.ok) {
    return family;
  }
  const collected = await collectCompositions(source, family.value);
  return { ok: true, value: collected.recipes };
}
