/**
 * MCP 官方板块目录与站点自定义板块检索器（ADR-0103 / D-304）。
 *
 * 复用 `@psb/templates` 与 `@psb/project-io` 的同一读取与准入校验实现，
 * 绝不硬编码任何仓库绝对路径（确保满足 desktop kernel 单文件打包路径检查）。
 */

import { existsSync, readdirSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PageKind } from '@psb/core-schema';
import { normalizePreviewWebp } from '@psb/media';
import { createProjectBlocksReader } from '@psb/project-io';
import type { BlockManifest, BlockVariant, CatalogIndexBlock, ParamsNode } from '@psb/templates';
import {
  getOfficialCatalogIndex,
  isWithinRoot,
  loadProductionFamilyCatalog,
  loadProjectBlock,
  loadProjectBlocksCatalog,
  validateRelativePath,
} from '@psb/templates';

import { collectOfficialBlockIds, createNodeResourceSource } from '../block-source.js';
import type { KernelDeps } from '../types.js';

export interface CatalogBlockSummary {
  readonly origin: 'design' | 'project';
  readonly family: {
    readonly id: string;
    readonly version: string;
    readonly digest: string;
  } | null;
  readonly blockId: string;
  readonly version: string;
  readonly name: Readonly<Record<string, string>>;
  readonly description?: Readonly<Record<string, string>>;
  readonly category: string;
  readonly pageKinds: readonly PageKind[];
  readonly inputs: readonly {
    readonly name: string;
    readonly type: string;
    readonly required: boolean;
    readonly role: string;
    readonly expand?: string;
  }[];
  readonly variants: readonly {
    readonly id: string;
    readonly name: Readonly<Record<string, string>>;
    readonly description?: Readonly<Record<string, string>>;
    readonly defaultParams: Record<string, unknown>;
    readonly hasHeadingSlot: boolean;
    readonly suppressesPageHeading: boolean;
  }[];
}

export interface SearchBlocksOptions {
  readonly root: string;
  readonly deps: KernelDeps;
  readonly query?: string;
  readonly pageKind?: PageKind;
  readonly category?: string;
  readonly familyId?: string;
  readonly origin?: 'all' | 'design' | 'project';
  readonly limit?: number;
}

export interface SearchBlocksResult {
  readonly totalOfficialFamilies: number;
  readonly totalOfficialBlocks: number;
  readonly totalProjectBlocks: number;
  readonly matchedCount: number;
  readonly items: readonly CatalogBlockSummary[];
  readonly availableCategories: readonly string[];
  readonly availableFamilies: readonly {
    readonly id: string;
    readonly version: string;
    readonly digest: string;
    readonly blockCount: number;
  }[];
}

/**
 * 解析可用的官方风格族根目录（优先使用 `deps.productionStyleFamilyRoots`；
 * 当从非仓库根调用且环境变量未指定时，按相对模块路径探测，不含硬编码绝对路径）。
 */
export function resolveProductionStyleFamilyRoots(deps: KernelDeps): readonly string[] {
  if (deps.productionStyleFamilyRoots !== undefined && deps.productionStyleFamilyRoots.length > 0) {
    return deps.productionStyleFamilyRoots;
  }
  const envDir = deps.env['PSB_PRODUCTION_STYLE_FAMILIES'];
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    ...(typeof envDir === 'string' && envDir.trim().length > 0 ? [envDir.trim()] : []),
    // 源码结构：packages/skill-cli/src/mcp -> ../../../../apps/site-runtime/style-families
    resolve(moduleDir, '..', '..', '..', '..', 'apps', 'site-runtime', 'style-families'),
    // 打包结构：resources/kernel/server.mjs -> ../style-families
    resolve(moduleDir, '..', 'style-families'),
    // CLI 启动器结构：packages/skill-cli/dist/cli.mjs -> ../../../apps/site-runtime/style-families
    resolve(moduleDir, '..', '..', '..', 'apps', 'site-runtime', 'style-families'),
  ];

  for (const dir of candidates) {
    if (!existsSync(dir)) {
      continue;
    }
    try {
      const roots = readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, 'family.json')))
        .map((entry) => join(dir, entry.name))
        .sort();
      if (roots.length > 0) {
        return roots;
      }
    } catch {
      // 忽略不可读候选目录，继续尝试下一路径。
    }
  }
  return [];
}

/** 从 `ParamsNode` 提取默认参数对象（用于 AI 快捷添加板块时自动补齐必选参数）。 */
export function extractDefaultParams(node: ParamsNode | undefined): Record<string, unknown> {
  if (node === undefined) {
    return {};
  }
  if (node.type === 'object') {
    if (node.default !== undefined) {
      return structuredClone(node.default);
    }
    const defaults: Record<string, unknown> = {};
    for (const [key, prop] of Object.entries(node.properties)) {
      const value = extractDefaultNodeValue(prop);
      if (value !== undefined) {
        defaults[key] = value;
      }
    }
    return defaults;
  }
  return {};
}

function extractDefaultNodeValue(node: ParamsNode): unknown {
  if (node.default !== undefined) {
    return structuredClone(node.default);
  }
  switch (node.type) {
    case 'boolean':
      return false;
    case 'integer':
      return node.minimum ?? 0;
    case 'number':
      return node.minimum ?? 0;
    case 'string':
      return '';
    case 'enum':
      return node.values[0];
    case 'array':
      return [];
    case 'object':
      return extractDefaultParams(node);
  }
}

function summarizeVariant(variant: BlockVariant): CatalogBlockSummary['variants'][number] {
  return {
    id: variant.id,
    name: variant.name,
    ...(variant.description === undefined ? {} : { description: variant.description }),
    defaultParams: extractDefaultParams(variant.paramsSchema),
    hasHeadingSlot: variant.header?.hasHeadingSlot === true,
    suppressesPageHeading: variant.header?.suppressesPageHeading === true,
  };
}

function summarizeManifest(
  manifest: BlockManifest,
  origin: 'design' | 'project',
  family: CatalogBlockSummary['family'],
): CatalogBlockSummary {
  return {
    origin,
    family,
    blockId: manifest.id,
    version: manifest.version,
    name: manifest.name,
    ...(manifest.description === undefined ? {} : { description: manifest.description }),
    category: manifest.category,
    pageKinds: manifest.pageKinds,
    inputs: manifest.inputs.map((input) => ({
      name: input.name,
      type: input.type,
      required: input.required,
      role: input.role,
      ...(input.expand === undefined ? {} : { expand: input.expand }),
    })),
    variants: manifest.variants.map(summarizeVariant),
  };
}

export async function loadAllCatalogSummaries(options: {
  readonly root?: string;
  readonly deps: KernelDeps;
}): Promise<{
  readonly blocks: readonly CatalogBlockSummary[];
  readonly families: readonly {
    readonly id: string;
    readonly version: string;
    readonly digest: string;
    readonly blockCount: number;
  }[];
  readonly officialCount: number;
  readonly projectCount: number;
}> {
  const familyRoots = resolveProductionStyleFamilyRoots(options.deps);
  const blocks: CatalogBlockSummary[] = [];
  const families: Array<{
    readonly id: string;
    readonly version: string;
    readonly digest: string;
    readonly blockCount: number;
  }> = [];

  for (const familyRoot of familyRoots) {
    const result = await loadProductionFamilyCatalog(createNodeResourceSource(familyRoot));
    if (!result.ok || result.value === null) {
      continue;
    }
    const familyRef = {
      id: result.value.id,
      version: result.value.version,
      digest: result.value.digest,
    };
    families.push({
      ...familyRef,
      blockCount: result.value.blocks.length,
    });
    for (const block of result.value.blocks) {
      blocks.push(summarizeManifest(block.manifest, 'design', familyRef));
    }
  }

  const officialCount = blocks.length;
  let projectCount = 0;

  if (options.root !== undefined && existsSync(join(options.root, 'blocks'))) {
    const officialBlockIds = await collectOfficialBlockIds(familyRoots);
    const projectCatalog = await loadProjectBlocksCatalog(createProjectBlocksReader(options.root), {
      officialBlockIds,
    });
    for (const entry of projectCatalog.blocks) {
      blocks.push(summarizeManifest(entry.manifest, 'project', null));
      projectCount += 1;
    }
  }

  return { blocks, families, officialCount, projectCount };
}

function matchesQuery(entry: CatalogBlockSummary, normalizedQuery: string): boolean {
  if (normalizedQuery === '') {
    return true;
  }
  const haystack = [
    entry.blockId,
    entry.category,
    entry.family?.id ?? 'project',
    ...Object.values(entry.name),
    ...(entry.description === undefined ? [] : Object.values(entry.description)),
    ...entry.variants.flatMap((variant) => [
      variant.id,
      ...Object.values(variant.name),
      ...(variant.description === undefined ? [] : Object.values(variant.description)),
    ]),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(normalizedQuery);
}

export async function searchBlocksCatalog(
  options: SearchBlocksOptions,
): Promise<SearchBlocksResult> {
  const loaded = await loadAllCatalogSummaries({
    root: options.root,
    deps: options.deps,
  });

  const normalizedQuery = (options.query ?? '').trim().toLowerCase();
  const originFilter = options.origin ?? 'all';
  const limit = Math.min(Math.max(1, options.limit ?? 20), 50);

  const filtered = loaded.blocks.filter((entry) => {
    if (originFilter !== 'all' && entry.origin !== originFilter) {
      return false;
    }
    if (options.familyId !== undefined && options.familyId !== '') {
      if (entry.family?.id !== options.familyId) {
        return false;
      }
    }
    if (options.category !== undefined && options.category !== '') {
      if (entry.category !== options.category) {
        return false;
      }
    }
    if (options.pageKind !== undefined) {
      if (!entry.pageKinds.includes(options.pageKind)) {
        return false;
      }
    }
    return matchesQuery(entry, normalizedQuery);
  });

  const categories = [...new Set(loaded.blocks.map((entry) => entry.category))].sort();

  return {
    totalOfficialFamilies: loaded.families.length,
    totalOfficialBlocks: loaded.officialCount,
    totalProjectBlocks: loaded.projectCount,
    matchedCount: filtered.length,
    items: filtered.slice(0, limit),
    availableCategories: categories,
    availableFamilies: loaded.families,
  };
}

export interface CatalogTaxonomySummary {
  readonly version: number;
  readonly totalFamilies: number;
  readonly totalBlocks: number;
  readonly families: readonly { readonly id: string; readonly blocks: number }[];
  readonly categories: Readonly<Record<string, number>>;
}

/** L0 紧凑分类树（< 300 tokens），用于初次上下文定位。 */
export function getCatalogTaxonomy(): CatalogTaxonomySummary {
  const index = getOfficialCatalogIndex();
  const categories: Record<string, number> = {};
  for (const item of index.categories) {
    categories[item.category] = item.count;
  }
  return {
    version: index.version,
    totalFamilies: index.totalFamilies,
    totalBlocks: index.totalBlocks,
    families: index.families.map((fam) => ({ id: fam.id, blocks: fam.blockCount })),
    categories,
  };
}

export interface DiscoverBlocksOptions {
  readonly root?: string;
  readonly deps: KernelDeps;
  readonly query?: string;
  readonly pageKind?: PageKind;
  readonly category?: string;
  readonly familyId?: string;
  readonly photoCount?: number;
  readonly orientation?: 'any' | 'landscape' | 'portrait' | 'square' | 'wide';
  readonly density?: 'airy' | 'balanced' | 'dense';
  readonly mood?: string;
  readonly origin?: 'all' | 'design' | 'project';
  readonly limit?: number;
}

export interface DiscoveredBlockCard {
  readonly origin: 'design' | 'project';
  readonly familyId: string | null;
  readonly blockId: string;
  readonly version: string;
  readonly category: string;
  readonly pageKinds: readonly PageKind[];
  readonly name: Readonly<Record<string, string>>;
  readonly description?: Readonly<Record<string, string>>;
  readonly variantIds: readonly string[];
  readonly photoCountRange: readonly [number, number] | null;
  readonly orientationAffinity: 'any' | 'landscape' | 'portrait' | 'square' | 'wide';
  readonly density: 'airy' | 'balanced' | 'dense';
  readonly moodTags: readonly string[];
  readonly hasScript: boolean;
  readonly score: number;
}

export interface DiscoverBlocksResult {
  readonly totalOfficialBlocks: number;
  readonly matchedCount: number;
  readonly items: readonly DiscoveredBlockCard[];
}

function scoreIndexBlock(
  entry: CatalogIndexBlock,
  opts: {
    readonly normalizedQuery: string;
    readonly photoCount?: number;
    readonly orientation?: string;
    readonly density?: string;
    readonly mood?: string;
  },
): number {
  let score = 1;
  if (opts.normalizedQuery !== '') {
    const tokens = opts.normalizedQuery.split(/\s+/u).filter(Boolean);
    const idLower = entry.blockId.toLowerCase();
    const catLower = entry.category.toLowerCase();
    const textHaystack = [
      idLower,
      catLower,
      entry.familyId.toLowerCase(),
      ...Object.values(entry.name).map((v) => v.toLowerCase()),
      ...(entry.description === undefined
        ? []
        : Object.values(entry.description).map((v) => v.toLowerCase())),
      ...entry.moodTags,
    ].join(' ');
    let hits = 0;
    for (const token of tokens) {
      if (idLower.includes(token)) {
        hits += 4;
      } else if (catLower.includes(token)) {
        hits += 3;
      } else if (textHaystack.includes(token)) {
        hits += 1.5;
      }
    }
    if (hits === 0) {
      return -1;
    }
    score += hits;
  }
  if (opts.photoCount !== undefined && entry.photoCountRange !== null) {
    const [min, max] = entry.photoCountRange;
    if (opts.photoCount >= min && opts.photoCount <= max) {
      score += 3;
    } else {
      score -= Math.min(
        2,
        Math.abs(opts.photoCount < min ? min - opts.photoCount : opts.photoCount - max) * 0.5,
      );
    }
  }
  if (opts.orientation !== undefined && opts.orientation !== 'any') {
    if (entry.orientationAffinity === opts.orientation) {
      score += 2.5;
    } else if (entry.orientationAffinity === 'any') {
      score += 0.5;
    }
  }
  if (opts.density !== undefined && entry.density === opts.density) {
    score += 2;
  }
  if (opts.mood !== undefined && opts.mood !== '') {
    const moodLower = opts.mood.toLowerCase();
    if (entry.moodTags.some((tag) => tag.toLowerCase() === moodLower)) {
      score += 2;
    }
  }
  return score;
}

/** L1 轻量意图检索：从静态索引返回前 5–8 张卡片，按匹配度排序。 */
export async function discoverBlocks(
  options: DiscoverBlocksOptions,
): Promise<DiscoverBlocksResult> {
  const index = getOfficialCatalogIndex();
  const normalizedQuery = (options.query ?? '').trim().toLowerCase();
  const originFilter = options.origin ?? 'all';
  const limit = Math.min(8, Math.max(1, Math.trunc(options.limit ?? 6)));

  const scored: DiscoveredBlockCard[] = [];

  if (originFilter !== 'project') {
    for (const entry of index.blocks) {
      if (
        options.familyId !== undefined &&
        options.familyId !== '' &&
        entry.familyId !== options.familyId
      ) {
        continue;
      }
      if (
        options.category !== undefined &&
        options.category !== '' &&
        entry.category !== options.category
      ) {
        continue;
      }
      if (options.pageKind !== undefined && !entry.pageKinds.includes(options.pageKind)) {
        continue;
      }
      const score = scoreIndexBlock(entry, {
        normalizedQuery,
        ...(options.photoCount === undefined ? {} : { photoCount: options.photoCount }),
        ...(options.orientation === undefined ? {} : { orientation: options.orientation }),
        ...(options.density === undefined ? {} : { density: options.density }),
        ...(options.mood === undefined ? {} : { mood: options.mood }),
      });
      if (score < 0) {
        continue;
      }
      scored.push({
        origin: 'design',
        familyId: entry.familyId,
        blockId: entry.blockId,
        version: entry.version,
        category: entry.category,
        pageKinds: entry.pageKinds as readonly PageKind[],
        name: entry.name,
        ...(entry.description === undefined ? {} : { description: entry.description }),
        variantIds: entry.variantIds,
        photoCountRange: entry.photoCountRange,
        orientationAffinity: entry.orientationAffinity,
        density: entry.density,
        moodTags: entry.moodTags,
        hasScript: entry.hasScript,
        score: Math.round(score * 100) / 100,
      });
    }
  }

  if (
    originFilter !== 'design' &&
    options.root !== undefined &&
    existsSync(join(options.root, 'blocks'))
  ) {
    const familyRoots = resolveProductionStyleFamilyRoots(options.deps);
    const officialBlockIds = await collectOfficialBlockIds(familyRoots);
    const projectCatalog = await loadProjectBlocksCatalog(createProjectBlocksReader(options.root), {
      officialBlockIds,
    });
    for (const entry of projectCatalog.blocks) {
      if (
        options.category !== undefined &&
        options.category !== '' &&
        entry.manifest.category !== options.category
      ) {
        continue;
      }
      if (options.pageKind !== undefined && !entry.manifest.pageKinds.includes(options.pageKind)) {
        continue;
      }
      const summary = summarizeManifest(entry.manifest, 'project', null);
      if (normalizedQuery !== '' && !matchesQuery(summary, normalizedQuery)) {
        continue;
      }
      scored.push({
        origin: 'project',
        familyId: null,
        blockId: entry.blockId,
        version: entry.version,
        category: entry.manifest.category,
        pageKinds: entry.manifest.pageKinds,
        name: entry.manifest.name,
        ...(entry.manifest.description === undefined
          ? {}
          : { description: entry.manifest.description }),
        variantIds: entry.manifest.variants.map((v) => v.id),
        photoCountRange: null,
        orientationAffinity: 'any',
        density: 'balanced',
        moodTags: ['custom'],
        hasScript: entry.hasScript,
        score: 2,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.blockId < b.blockId ? -1 : a.blockId > b.blockId ? 1 : 0;
  });

  return {
    totalOfficialBlocks: index.totalBlocks,
    matchedCount: scored.length,
    items: scored.slice(0, limit),
  };
}

export interface InspectBlockOptions {
  readonly root?: string;
  readonly deps: KernelDeps;
  readonly blockId: string;
  readonly familyId?: string;
  readonly version?: string;
  readonly variantId?: string;
  readonly origin?: 'design' | 'project';
}

export interface InspectBlockResult {
  readonly origin: 'design' | 'project';
  readonly family: {
    readonly id: string;
    readonly version: string;
    readonly digest: string;
  } | null;
  readonly manifest: BlockManifest;
  readonly variants: readonly {
    readonly id: string;
    readonly name: Readonly<Record<string, string>>;
    readonly description?: Readonly<Record<string, string>>;
    readonly defaultParams: Record<string, unknown>;
    readonly paramsSchema?: ParamsNode;
    readonly contentRequirements?: BlockVariant['contentRequirements'];
    readonly header?: BlockVariant['header'];
    readonly defaultClickAction?: BlockVariant['defaultClickAction'];
    readonly hasScript: boolean;
  }[];
  readonly previews: {
    readonly darkWebpBase64?: string;
    readonly lightWebpBase64?: string;
  };
}

async function readSafeBlockThumbWebp(
  boundaryRoot: string,
  versionDir: string,
  candidates: readonly string[],
): Promise<string | undefined> {
  let resolvedBoundary: string;
  let resolvedVersionDir: string;
  try {
    resolvedBoundary = await realpath(boundaryRoot);
    resolvedVersionDir = await realpath(versionDir);
  } catch {
    return undefined;
  }
  if (!isWithinRoot(resolvedBoundary, resolvedVersionDir)) {
    return undefined;
  }
  for (const rel of candidates) {
    if (validateRelativePath(rel) !== null || extname(rel).toLowerCase() !== '.webp') {
      continue;
    }
    let resolvedFile: string;
    try {
      resolvedFile = await realpath(join(resolvedVersionDir, rel));
    } catch {
      continue;
    }
    if (
      !isWithinRoot(resolvedVersionDir, resolvedFile) ||
      !isWithinRoot(resolvedBoundary, resolvedFile)
    ) {
      continue;
    }
    try {
      const raw = await readFile(resolvedFile);
      const normalized = await normalizePreviewWebp(raw, 640);
      return normalized.toString('base64');
    } catch {
      continue;
    }
  }
  return undefined;
}

function buildThumbCandidates(
  variant: BlockVariant | undefined,
  manifest: BlockManifest,
  tone: 'dark' | 'light',
): readonly string[] {
  const ordered: string[] = [];
  const push = (value: string | undefined): void => {
    if (value !== undefined && value.trim() !== '' && !ordered.includes(value)) {
      ordered.push(value);
    }
  };
  const variantDefaultPath =
    variant !== undefined && variant.id !== 'default'
      ? `variants/${variant.id}/thumb-${tone}.webp`
      : undefined;
  if (tone === 'light') {
    push(variant?.preview?.thumbnailLight);
    push(variant?.preview?.thumbnail);
    push(variantDefaultPath);
    push(manifest.preview?.thumbnailLight);
    push(manifest.preview?.thumbnail);
    push('thumb-light.webp');
  } else {
    push(variant?.preview?.thumbnailDark);
    push(variant?.preview?.thumbnail);
    push(variantDefaultPath);
    push(manifest.preview?.thumbnailDark);
    push(manifest.preview?.thumbnail);
    push('thumb-dark.webp');
  }
  return ordered;
}

function formatVariantDetails(variants: readonly BlockVariant[]): InspectBlockResult['variants'] {
  return variants.map((variant) => ({
    id: variant.id,
    name: variant.name,
    ...(variant.description === undefined ? {} : { description: variant.description }),
    defaultParams: extractDefaultParams(variant.paramsSchema),
    ...(variant.paramsSchema === undefined ? {} : { paramsSchema: variant.paramsSchema }),
    ...(variant.contentRequirements === undefined
      ? {}
      : { contentRequirements: variant.contentRequirements }),
    ...(variant.header === undefined ? {} : { header: variant.header }),
    ...(variant.defaultClickAction === undefined
      ? {}
      : { defaultClickAction: variant.defaultClickAction }),
    hasScript: variant.files.script !== undefined,
  }));
}

/** L2 精确检查：加载完整板块变体契约（含 `paramsSchema` / `contentRequirements`）与 640px 双底色 WebP 预览图。 */
export async function inspectBlockDetail(
  options: InspectBlockOptions,
): Promise<InspectBlockResult | null> {
  const familyRoots = resolveProductionStyleFamilyRoots(options.deps);
  if (options.origin !== 'project') {
    for (const familyRoot of familyRoots) {
      const source = createNodeResourceSource(familyRoot);
      const familyCatalog = await loadProductionFamilyCatalog(source);
      if (!familyCatalog.ok || familyCatalog.value === null) {
        continue;
      }
      if (options.familyId !== undefined && familyCatalog.value.id !== options.familyId) {
        continue;
      }
      const foundBlock = familyCatalog.value.blocks.find(
        (entry) =>
          entry.blockId === options.blockId &&
          (options.version === undefined || entry.version === options.version),
      );
      if (foundBlock === undefined) {
        continue;
      }
      const manifest = foundBlock.manifest;
      const targetVariant =
        options.variantId === undefined
          ? manifest.variants[0]
          : (manifest.variants.find((v) => v.id === options.variantId) ?? manifest.variants[0]);
      const versionDir = join(familyRoot, 'blocks', foundBlock.blockId, foundBlock.version);
      const [darkWebpBase64, lightWebpBase64] = await Promise.all([
        readSafeBlockThumbWebp(
          familyRoot,
          versionDir,
          buildThumbCandidates(targetVariant, manifest, 'dark'),
        ),
        readSafeBlockThumbWebp(
          familyRoot,
          versionDir,
          buildThumbCandidates(targetVariant, manifest, 'light'),
        ),
      ]);
      return {
        origin: 'design',
        family: {
          id: familyCatalog.value.id,
          version: familyCatalog.value.version,
          digest: familyCatalog.value.digest,
        },
        manifest,
        variants: formatVariantDetails(manifest.variants),
        previews: {
          ...(darkWebpBase64 === undefined ? {} : { darkWebpBase64 }),
          ...(lightWebpBase64 === undefined ? {} : { lightWebpBase64 }),
        },
      };
    }
  }

  if (
    options.origin !== 'design' &&
    options.root !== undefined &&
    existsSync(join(options.root, 'blocks'))
  ) {
    const officialBlockIds = await collectOfficialBlockIds(familyRoots);
    const reader = createProjectBlocksReader(options.root);
    const catalog = await loadProjectBlocksCatalog(reader, { officialBlockIds });
    const entry = catalog.blocks.find(
      (item) =>
        item.blockId === options.blockId &&
        (options.version === undefined || item.version === options.version),
    );
    if (entry !== undefined) {
      const targetVariant =
        options.variantId === undefined
          ? entry.manifest.variants[0]
          : (entry.manifest.variants.find((v) => v.id === options.variantId) ??
            entry.manifest.variants[0]);
      const loaded = await loadProjectBlock(
        reader,
        {
          blockId: entry.blockId,
          version: entry.version,
          ...(targetVariant === undefined ? {} : { variantId: targetVariant.id }),
        },
        { officialBlockIds },
      );
      if (loaded.ok) {
        const blocksRoot = join(options.root, 'blocks');
        const versionDir = join(blocksRoot, entry.blockId, entry.version);
        const [darkWebpBase64, lightWebpBase64] = await Promise.all([
          readSafeBlockThumbWebp(
            blocksRoot,
            versionDir,
            buildThumbCandidates(targetVariant, loaded.value.bundle.manifest, 'dark'),
          ),
          readSafeBlockThumbWebp(
            blocksRoot,
            versionDir,
            buildThumbCandidates(targetVariant, loaded.value.bundle.manifest, 'light'),
          ),
        ]);
        return {
          origin: 'project',
          family: null,
          manifest: loaded.value.bundle.manifest,
          variants: formatVariantDetails(loaded.value.bundle.manifest.variants),
          previews: {
            ...(darkWebpBase64 === undefined ? {} : { darkWebpBase64 }),
            ...(lightWebpBase64 === undefined ? {} : { lightWebpBase64 }),
          },
        };
      }
    }
  }

  return null;
}
