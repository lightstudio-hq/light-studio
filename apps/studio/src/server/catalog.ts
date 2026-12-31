import { createHash } from 'node:crypto';
import { readdir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';

import type { Diagnostic } from '@psb/core-schema';
import { createProjectBlocksReader } from '@psb/project-io';
import {
  collectOfficialBlockIds,
  createNodeResourceSource,
  loadProductionFamilyCatalog,
  loadProjectBlocksCatalog,
  type ProductionFamilyCatalog,
  type ProjectBlockCatalogEntry,
} from '@psb/skill-cli';

import { readBlockThumbDimensions, type WebpDimensions } from './block-thumb.js';
import type { StudioFailure } from './types.js';

type CatalogResult<T> = { readonly ok: true; readonly value: T } | StudioFailure;

export interface BlockVariantThumbSizes {
  readonly dark?: WebpDimensions;
  readonly light?: WebpDimensions;
}

export type BlockThumbSizesMap = Readonly<Record<string, BlockVariantThumbSizes>>;

export type StudioCatalogBlock = ProductionFamilyCatalog['blocks'][number] & {
  readonly thumbSizes?: BlockThumbSizesMap;
};

export type StudioCatalogProjectBlock = ProjectBlockCatalogEntry & {
  readonly thumbSizes?: BlockThumbSizesMap;
};

export interface StudioCatalogFamily {
  readonly id: string;
  readonly version: string;
  readonly digest: string;
  readonly blocks: readonly StudioCatalogBlock[];
  readonly compositions: ProductionFamilyCatalog['compositions'];
}

export interface StudioCatalogValue {
  readonly families: readonly StudioCatalogFamily[];
  readonly projectBlocks?: readonly StudioCatalogProjectBlock[];
  readonly projectBlockDiagnostics?: readonly Diagnostic[];
}

async function collectBlockThumbSizes(
  boundaryRoot: string,
  versionDir: string,
  manifest: ProductionFamilyCatalog['blocks'][number]['manifest'],
  resolvedBoundaryRoot?: string,
): Promise<BlockThumbSizesMap | undefined> {
  const result: Record<string, BlockVariantThumbSizes> = {};
  for (const variant of manifest.variants) {
    const [dark, light] = await Promise.all([
      readBlockThumbDimensions({
        boundaryRoot,
        resolvedBoundaryRoot,
        versionDir,
        variantPreview: variant.preview,
        manifestPreview: manifest.preview,
        variantId: variant.id,
        tone: 'dark',
      }),
      readBlockThumbDimensions({
        boundaryRoot,
        resolvedBoundaryRoot,
        versionDir,
        variantPreview: variant.preview,
        manifestPreview: manifest.preview,
        variantId: variant.id,
        tone: 'light',
      }),
    ]);
    if (dark !== null || light !== null) {
      result[variant.id] = {
        ...(dark === null ? {} : { dark }),
        ...(light === null ? {} : { light }),
      };
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

const inFlightCatalogReads = new Map<string, Promise<CatalogResult<StudioCatalogValue>>>();

export async function readProductionCatalog(
  roots: readonly string[],
): Promise<CatalogResult<StudioCatalogValue>> {
  const key = roots.join('\0');
  const existing = inFlightCatalogReads.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const pending = (async (): Promise<CatalogResult<StudioCatalogValue>> => {
    const settled = await Promise.all(
      roots.map(async (root): Promise<CatalogResult<StudioCatalogFamily | null>> => {
        const result = await loadProductionFamilyCatalog(createNodeResourceSource(root));
        if (!result.ok) {
          return { ok: false, errorKind: 'diagnostics', diagnostics: result.diagnostics };
        }
        if (result.value === null) {
          return { ok: true, value: null };
        }
        const resolvedBoundaryRoot = await realpath(root).catch(() => undefined);
        const enrichedBlocks = await Promise.all(
          result.value.blocks.map(async (block): Promise<StudioCatalogBlock> => {
            const versionDir = join(root, 'blocks', block.blockId, block.version);
            const thumbSizes = await collectBlockThumbSizes(
              root,
              versionDir,
              block.manifest,
              resolvedBoundaryRoot,
            );
            return thumbSizes === undefined ? block : { ...block, thumbSizes };
          }),
        );
        return {
          ok: true,
          value: {
            ...result.value,
            blocks: enrichedBlocks,
          },
        };
      }),
    );
    const families: StudioCatalogFamily[] = [];
    for (const entry of settled) {
      if (!entry.ok) {
        return entry;
      }
      if (entry.value !== null) {
        families.push(entry.value);
      }
    }
    families.sort((left, right) =>
      left.id !== right.id
        ? left.id < right.id
          ? -1
          : 1
        : left.version !== right.version
          ? left.version < right.version
            ? -1
            : 1
          : left.digest < right.digest
            ? -1
            : left.digest > right.digest
              ? 1
              : 0,
    );
    return { ok: true, value: { families } };
  })().finally(() => {
    if (inFlightCatalogReads.get(key) === pending) {
      inFlightCatalogReads.delete(key);
    }
  });
  inFlightCatalogReads.set(key, pending);
  return pending;
}

/**
 * 只读取站点实际引用的那一个风格族（按 id/version/digest 精确定位）。
 *
 * 与 `readProductionCatalog` 的差别只在失败范围：风格搜索根里未被本站引用的坏包
 * 不应挡住接任（ADR-0087 的守卫只管本站族与涉及板块），但也不能把“根解析失败”
 * 当成“族不存在”——遍历完仍未命中且至少有一个根读不了时，原样返回该 diagnostics，
 * 让调用方在写入前拒绝。根顺序不影响结果。
 *
 * 传入 `blocks` 时只加载这些引用（接任涉及的两页板块，含版本与变体），同族内其余
 * 板块与配方不读取；省略时保持全目录行为（全局目录浏览仍走 `readProductionCatalog`）。
 */
export async function readProductionFamily(
  roots: readonly string[],
  selector: { readonly id: string; readonly version: string; readonly digest: string },
  blocks?: readonly {
    readonly blockId: string;
    readonly version: string;
    readonly variantId?: string;
  }[],
): Promise<CatalogResult<StudioCatalogFamily | null>> {
  let firstFailure: StudioFailure | null = null;
  for (const root of roots) {
    const source = createNodeResourceSource(root);
    const result = await loadProductionFamilyCatalog(source, blocks);
    if (!result.ok) {
      firstFailure ??= { ok: false, errorKind: 'diagnostics', diagnostics: result.diagnostics };
      continue;
    }
    const family = result.value;
    if (family === null) {
      continue;
    }
    if (
      family.id === selector.id &&
      family.version === selector.version &&
      family.digest === selector.digest
    ) {
      return { ok: true, value: family };
    }
  }
  if (firstFailure !== null) {
    return firstFailure;
  }
  return { ok: true, value: null };
}

async function statFingerprint(targetPath: string): Promise<string> {
  try {
    const info = await stat(targetPath);
    return `${String(info.size)}:${String(info.mtimeMs)}`;
  } catch {
    return 'missing';
  }
}

async function collectTreeFingerprints(
  dirPath: string,
  relPrefix: string,
  records: string[],
): Promise<void> {
  let entries;
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch {
    records.push(`${relPrefix}|missing`);
    return;
  }
  await Promise.all(
    entries.map(async (entry) => {
      const name = String(entry.name);
      if (name.startsWith('.') || name === 'node_modules') {
        return;
      }
      const relPath = `${relPrefix}/${name}`;
      const fullPath = join(dirPath, name);
      if (entry.isDirectory()) {
        await collectTreeFingerprints(fullPath, relPath, records);
        return;
      }
      if (entry.isFile() || entry.isSymbolicLink()) {
        try {
          const info = await stat(fullPath);
          if (info.isFile()) {
            records.push(`${relPath}|${String(info.size)}|${String(info.mtimeMs)}`);
          }
        } catch {
          records.push(`${relPath}|missing`);
        }
      }
    }),
  );
}

export async function computeFamilyRootsFingerprint(roots: readonly string[]): Promise<string> {
  const parts = await Promise.all(
    roots.map(async (root) => {
      const records: string[] = [];
      const [familyStat] = await Promise.all([
        statFingerprint(join(root, 'family.json')),
        collectTreeFingerprints(join(root, 'blocks'), 'blocks', records),
        collectTreeFingerprints(join(root, 'compositions'), 'compositions', records),
      ]);
      records.push(`family.json|${familyStat}`);
      records.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      const hash = createHash('sha256');
      for (const record of records) {
        hash.update(record);
        hash.update('\0');
      }
      return `${root}|${hash.digest('hex')}`;
    }),
  );
  return parts.join('\n');
}

export async function withProjectBlocks(
  root: string | null,
  officialFamilyRoots: readonly string[],
  catalog: StudioCatalogValue,
  precomputedOfficialBlockIds?: ReadonlySet<string>,
): Promise<StudioCatalogValue> {
  if (root === null) {
    return catalog;
  }
  const officialBlockIds =
    precomputedOfficialBlockIds ?? (await collectOfficialBlockIds(officialFamilyRoots));
  const projectCatalog = await loadProjectBlocksCatalog(createProjectBlocksReader(root), {
    officialBlockIds,
  });
  const blocksBoundary = join(root, 'blocks');
  const resolvedBoundaryRoot = await realpath(blocksBoundary).catch(() => undefined);
  const enrichedProjectBlocks = await Promise.all(
    projectCatalog.blocks.map(async (block): Promise<StudioCatalogProjectBlock> => {
      const versionDir = join(blocksBoundary, block.blockId, block.version);
      const thumbSizes = await collectBlockThumbSizes(
        blocksBoundary,
        versionDir,
        block.manifest,
        resolvedBoundaryRoot,
      );
      return thumbSizes === undefined ? block : { ...block, thumbSizes };
    }),
  );
  return {
    ...catalog,
    ...(enrichedProjectBlocks.length > 0 ? { projectBlocks: enrichedProjectBlocks } : {}),
    ...(projectCatalog.diagnostics.length > 0
      ? { projectBlockDiagnostics: projectCatalog.diagnostics }
      : {}),
  };
}

export function blocksCatalog(value: StudioCatalogValue): {
  readonly families: readonly unknown[];
  readonly projectBlocks?: readonly unknown[];
  readonly projectBlockDiagnostics?: readonly Diagnostic[];
} {
  return {
    families: value.families.map(({ id, version, digest, blocks }) => ({
      id,
      version,
      digest,
      blocks: blocks.map(
        ({ blockId, version: blockVersion, digest: blockDigest, manifest, thumbSizes }) => ({
          blockId,
          version: blockVersion,
          digest: blockDigest,
          manifest,
          ...(thumbSizes === undefined ? {} : { thumbSizes }),
        }),
      ),
    })),
    ...(value.projectBlocks !== undefined && value.projectBlocks.length > 0
      ? {
          projectBlocks: value.projectBlocks.map(
            ({ blockId, version, digest, manifest, thumbSizes }) => ({
              origin: 'project' as const,
              blockId,
              version,
              digest,
              manifest,
              ...(thumbSizes === undefined ? {} : { thumbSizes }),
            }),
          ),
        }
      : {}),
    ...(value.projectBlockDiagnostics !== undefined && value.projectBlockDiagnostics.length > 0
      ? { projectBlockDiagnostics: value.projectBlockDiagnostics }
      : {}),
  };
}

export function compositionsCatalog(value: StudioCatalogValue): {
  readonly families: readonly unknown[];
} {
  return {
    families: value.families.map(({ id, version, digest, compositions }) => ({
      id,
      version,
      digest,
      compositions,
    })),
  };
}
