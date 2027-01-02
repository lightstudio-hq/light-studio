import type {
  Binding,
  BlockClickAction,
  BlockInstance,
  BlockSurface,
  CollectionSortBy,
  DesignBlockInstance,
  LinkTarget,
  PageComposition,
  PageHeadingMode,
  PageLayout,
  Params,
  ProjectBlockInstance,
  StyleFamilyReference,
} from '@psb/core-schema';
import {
  BlockClickActionSchema,
  BlockSurfaceSchema,
  FallbackSchema,
  LinkTargetSchema,
  ParamsSchema,
} from '@psb/core-schema';
import type { ProductionBlockListing } from '@psb/skill-cli';
import type {
  AssetSummaryView,
  BlockFallbackView,
  CollectionSummaryView,
  WorkSummaryView,
} from '../../data/types.js';

export type ParamsNodeView = NonNullable<
  ProductionBlockListing['manifest']['variants'][number]['paramsSchema']
>;
export type ParamsWidgetView = NonNullable<ParamsNodeView['widget']>;
export type BlockInputView = ProductionBlockListing['manifest']['inputs'][number];
export type BlockVariantView = Pick<
  ProductionBlockListing['manifest']['variants'][number],
  | 'id'
  | 'name'
  | 'description'
  | 'preview'
  | 'paramsSchema'
  | 'header'
  | 'defaultClickAction'
  | 'contentRequirements'
>;
export type VariantHeaderView = NonNullable<BlockVariantView['header']>;
export type BlockContentRequirementView = NonNullable<
  BlockVariantView['contentRequirements']
>[string];

export interface BlockThumbDimensionsView {
  readonly width: number;
  readonly height: number;
}

export interface BlockVariantThumbSizesView {
  readonly dark?: BlockThumbDimensionsView;
  readonly light?: BlockThumbDimensionsView;
}

export type BlockThumbSizesMapView = Readonly<Record<string, BlockVariantThumbSizesView>>;

export interface BlockManifestView {
  readonly origin?: 'official' | 'project';
  readonly family?: StyleFamilyReference;
  readonly defaultForSite?: boolean;
  readonly blockId: string;
  readonly version: string;
  readonly digest: string;
  readonly thumbSizes?: BlockThumbSizesMapView;
  readonly manifest: Pick<
    ProductionBlockListing['manifest'],
    'id' | 'version' | 'styleFamilyId' | 'pageKinds' | 'name' | 'inputs'
  > & { readonly category?: string } & { readonly variants: readonly BlockVariantView[] };
}

export interface CompositionView {
  readonly family?: StyleFamilyReference;
  readonly compositionId: string;
  readonly version: string;
  readonly digest: string;
  readonly recipe: PageComposition;
}

export function newBlockId(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let timestamp = Date.now();
  let prefix = '';
  for (let index = 0; index < 10; index += 1) {
    prefix = alphabet[timestamp % 32] + prefix;
    timestamp = Math.floor(timestamp / 32);
  }
  const random = crypto.getRandomValues(new Uint8Array(16));
  return prefix + Array.from(random, (value) => alphabet[value % 32]).join('');
}

export function filterBlockCatalog(
  families: readonly {
    readonly id: string;
    readonly version: string;
    readonly digest: string;
    readonly blocks: readonly BlockManifestView[];
  }[],
  family: { readonly id: string; readonly version: string; readonly digest: string } | undefined,
  pageKind: string,
  includeOtherFamilies = false,
  projectBlocks: readonly BlockManifestView[] = [],
): readonly BlockManifestView[] {
  const officialBlocks = includeOtherFamilies
    ? families.flatMap(({ id, version, digest, blocks }) =>
        blocks
          .filter((block) => block.manifest.pageKinds.some((kind) => kind === pageKind))
          .map((block) => ({
            ...block,
            origin: 'official' as const,
            family: { id, version, digest },
            defaultForSite: digest === family?.digest,
          })),
      )
    : family === undefined
      ? []
      : (families
          .find(
            (entry) =>
              entry.id === family.id &&
              entry.version === family.version &&
              entry.digest === family.digest,
          )
          ?.blocks.filter(
            (entry) =>
              entry.manifest.styleFamilyId === family.id &&
              entry.manifest.pageKinds.some((kind) => kind === pageKind),
          )
          .map((block) => ({ ...block, origin: 'official' as const })) ?? []);
  const matchingProjectBlocks = projectBlocks
    .filter((block) => block.manifest.pageKinds.some((kind) => kind === pageKind))
    .map((block) => ({ ...block, origin: 'project' as const }));
  return [...officialBlocks, ...matchingProjectBlocks];
}

export function blockCatalogKey(block: BlockManifestView): string {
  const scope = block.origin === 'project' ? 'project' : block.family?.digest;
  return [scope, block.blockId, block.version].join('/');
}

export function catalogBlockForInstance(
  catalog: readonly BlockManifestView[],
  block: BlockInstance,
): BlockManifestView | undefined {
  if (block.source === 'system') return undefined;
  if (block.source === 'project') {
    return catalog.find(
      (entry) =>
        entry.origin === 'project' &&
        entry.blockId === block.blockId &&
        entry.version === block.blockVersion,
    );
  }
  return catalog.find(
    (entry) =>
      entry.origin !== 'project' &&
      entry.blockId === block.blockId &&
      entry.version === block.blockVersion &&
      (block.family === undefined
        ? entry.family === undefined || entry.defaultForSite === true
        : entry.family?.digest === block.family.digest),
  );
}

function fallbackValue(node: ParamsNodeView): unknown {
  if (node.default !== undefined) return structuredClone(node.default);
  switch (node.type) {
    case 'boolean':
      return false;
    case 'integer':
    case 'number':
      return node.minimum ?? 0;
    case 'string':
      return '';
    case 'enum':
      return structuredClone(node.values[0] ?? null);
    case 'array':
      return [];
    case 'object': {
      const required = new Set(node.required ?? []);
      return Object.fromEntries(
        Object.entries(node.properties)
          .filter(([key]) => required.has(key))
          .map(([key, child]) => [key, fallbackValue(child)]),
      );
    }
  }
}

function defaultParams(schema: ParamsNodeView | undefined): Params {
  if (schema === undefined || schema.type !== 'object') return {};
  const value = fallbackValue(schema);
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Params)
    : {};
}

function acceptsValue(node: ParamsNodeView, value: unknown): boolean {
  switch (node.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        (node.minimum === undefined || value >= node.minimum) &&
        (node.maximum === undefined || value <= node.maximum)
      );
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (node.minimum === undefined || value >= node.minimum) &&
        (node.maximum === undefined || value <= node.maximum)
      );
    case 'string':
      return (
        typeof value === 'string' &&
        (node.minLength === undefined || value.length >= node.minLength) &&
        (node.maxLength === undefined || value.length <= node.maxLength)
      );
    case 'enum':
      return node.values.some((candidate) => Object.is(candidate, value));
    case 'array':
      return (
        Array.isArray(value) &&
        value.every((entry) => acceptsValue(node.items, entry)) &&
        (node.minItems === undefined || value.length >= node.minItems) &&
        (node.maxItems === undefined || value.length <= node.maxItems)
      );
    case 'object':
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
      return Object.entries(value).every(([key, entry]) => {
        const child = node.properties[key];
        return child !== undefined && acceptsValue(child, entry);
      });
  }
}

function compatibleParams(previous: Params, schema: ParamsNodeView | undefined): Params {
  const next = defaultParams(schema);
  if (schema?.type !== 'object') return next;
  for (const [key, value] of Object.entries(previous)) {
    const child = schema.properties[key];
    if (child !== undefined && acceptsValue(child, value)) {
      next[key] = structuredClone<Params[string]>(value);
    }
  }
  return next;
}

function bindingTypeMatches(input: BlockInputView, binding: Binding): boolean {
  if (input.type === 'context') return binding.type === 'current-work';
  if (input.type === 'text') return binding.type === 'text' || binding.type === 'entity-field';
  if (input.type === 'collection' || input.type === 'works')
    return binding.type === 'collection' || binding.type === 'works';
  return binding.type === input.type;
}

function compatibleBindings(
  bindings: Readonly<Record<string, Binding>>,
  inputs: readonly BlockInputView[],
): Record<string, Binding> {
  const inputByName = new Map(inputs.map((input) => [input.name, input] as const));
  return Object.fromEntries(
    Object.entries(bindings).filter(([name, binding]) => {
      const input = inputByName.get(name);
      return input !== undefined && bindingTypeMatches(input, binding);
    }),
  );
}

export type EditableBlockInstance = DesignBlockInstance | ProjectBlockInstance;

export function createBlockInstance(
  block: BlockManifestView,
  variantId: string,
  instanceId: string,
): EditableBlockInstance {
  const variant = block.manifest.variants.find((candidate) => candidate.id === variantId);
  if (variant === undefined) throw new Error(`Unknown variant: ${variantId}`);
  if (block.origin === 'project') {
    return {
      source: 'project',
      instanceId,
      blockId: block.blockId,
      blockVersion: block.version,
      variantId,
      params: defaultParams(variant.paramsSchema),
      bindings: {},
    };
  }
  return {
    source: 'design',
    instanceId,
    blockId: block.blockId,
    ...(block.family === undefined ? {} : { family: block.family }),
    blockVersion: block.version,
    variantId,
    params: defaultParams(variant.paramsSchema),
    bindings: {},
  };
}

export function appendBlock(
  layout: PageLayout,
  block: BlockManifestView,
  variantId: string,
  newId: () => string,
): PageLayout {
  return {
    ...layout,
    blocks: [...layout.blocks, createBlockInstance(block, variantId, newId())],
  };
}

export function installComposition(
  layout: PageLayout,
  composition: CompositionView,
  blocks: readonly BlockManifestView[],
  newId: () => string,
): PageLayout {
  const additions = composition.recipe.entries.map((entry) => {
    const block = blocks.find(
      (candidate) =>
        candidate.blockId === entry.blockId &&
        candidate.version === entry.blockVersion &&
        (composition.family === undefined ||
          candidate.family?.digest === composition.family.digest),
    );
    if (block === undefined) throw new Error(`Unknown block: ${entry.blockId}`);
    const variant = block.manifest.variants.find((candidate) => candidate.id === entry.variantId);
    if (variant === undefined) throw new Error(`Unknown variant: ${entry.variantId}`);
    return {
      source: 'design' as const,
      instanceId: newId(),
      blockId: entry.blockId,
      ...(block.family === undefined ? {} : { family: block.family }),
      blockVersion: entry.blockVersion,
      variantId: entry.variantId,
      params: { ...defaultParams(variant.paramsSchema), ...structuredClone(entry.params) },
      bindings: Object.fromEntries(
        block.manifest.inputs
          .filter((input) => input.type === 'context')
          .map((input) => [
            input.name,
            { type: 'current-work' as const, fields: [...(input.fields ?? ['title'])] },
          ]),
      ),
    };
  });
  return {
    ...layout,
    blocks: [...layout.blocks, ...additions],
    chrome: structuredClone(composition.recipe.chrome),
  };
}

export function moveBlock(
  blocks: PageLayout['blocks'],
  from: number,
  to: number,
): PageLayout['blocks'] {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= blocks.length ||
    to >= blocks.length ||
    from === to
  ) {
    return blocks;
  }
  const reordered = [...blocks];
  const [selected] = reordered.splice(from, 1);
  if (selected === undefined) return blocks;
  reordered.splice(to, 0, selected);
  return reordered;
}

export function replaceBlock(
  previous: EditableBlockInstance,
  block: BlockManifestView,
  variantId: string,
): EditableBlockInstance {
  const replacement = createBlockInstance(block, variantId, previous.instanceId);
  const variant = block.manifest.variants.find((candidate) => candidate.id === variantId);
  const keepBlockLink =
    previous.blockLink !== undefined &&
    (previous.clickAction === undefined || previous.clickAction === 'link');
  return {
    ...replacement,
    params: compatibleParams(previous.params, variant?.paramsSchema),
    bindings: compatibleBindings(previous.bindings, block.manifest.inputs),
    ...(previous.surface === undefined ? {} : { surface: structuredClone(previous.surface) }),
    ...(previous.clickAction === undefined ? {} : { clickAction: previous.clickAction }),
    ...(keepBlockLink ? { blockLink: structuredClone(previous.blockLink) } : {}),
  };
}

export function updateBlockParams(
  block: EditableBlockInstance,
  patch: Readonly<Record<string, unknown>>,
): EditableBlockInstance {
  return { ...block, params: ParamsSchema.parse({ ...block.params, ...structuredClone(patch) }) };
}

export function replaceBlockParams(
  block: EditableBlockInstance,
  nextParams: Readonly<Record<string, unknown>>,
): EditableBlockInstance {
  return { ...block, params: ParamsSchema.parse(structuredClone(nextParams)) };
}

export function updateBlockBinding(
  block: EditableBlockInstance,
  inputName: string,
  binding: Binding | null,
): EditableBlockInstance {
  const bindings = { ...block.bindings };
  if (binding === null) delete bindings[inputName];
  else bindings[inputName] = structuredClone(binding);
  return { ...block, bindings };
}

function parseTimestamp(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || raw === '') return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

export function resolveCollectionWorkIds(
  collections: readonly CollectionSummaryView[],
  collectionId: string,
  includeDescendants: boolean,
  options?: {
    readonly works?: readonly WorkSummaryView[];
    readonly assets?: readonly AssetSummaryView[];
    readonly sortBy?: CollectionSortBy;
    readonly limit?: number;
    readonly locale?: string;
  },
): string[] {
  const byId = new Map(collections.map((item) => [item.id, item] as const));
  const collected: string[] = [];
  const seen = new Set<string>();
  const visited = new Set<string>();

  const walk = (id: string): void => {
    if (visited.has(id)) return;
    visited.add(id);
    const collection = byId.get(id);
    if (collection === undefined) return;
    for (const workId of collection.workIds) {
      if (!seen.has(workId)) {
        seen.add(workId);
        collected.push(workId);
      }
    }
    if (!includeDescendants) return;
    const children = collections
      .filter((candidate) => candidate.parentId === id)
      .sort(
        (left, right) =>
          left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
      );
    for (const child of children) {
      walk(child.id);
    }
  };

  walk(collectionId);

  let result = collected;
  const sortBy = options?.sortBy ?? 'collection';
  const works = options?.works;
  if (works !== undefined && sortBy !== 'collection') {
    const workById = new Map(works.map((work) => [work.id, work] as const));
    if (sortBy === 'title-asc') {
      const locale = options?.locale ?? 'zh-CN';
      result = [...result].sort((leftId, rightId) => {
        const leftTitle = workById.get(leftId)?.title ?? leftId;
        const rightTitle = workById.get(rightId)?.title ?? rightId;
        return (
          leftTitle.localeCompare(rightTitle, locale) ||
          (leftId < rightId ? -1 : leftId > rightId ? 1 : 0)
        );
      });
    } else if (sortBy === 'captured-desc' || sortBy === 'captured-asc') {
      const assetById = new Map((options?.assets ?? []).map((asset) => [asset.id, asset] as const));
      const tsOf = (workId: string): number | null => {
        const work = workById.get(workId);
        if (!work?.coverAssetId) return null;
        return parseTimestamp(assetById.get(work.coverAssetId)?.exif?.capturedAt);
      };
      result = [...result].sort((leftId, rightId) => {
        const leftTs = tsOf(leftId);
        const rightTs = tsOf(rightId);
        if (leftTs === null && rightTs === null) {
          return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
        }
        if (leftTs === null) return 1;
        if (rightTs === null) return -1;
        const diff = sortBy === 'captured-desc' ? rightTs - leftTs : leftTs - rightTs;
        if (diff !== 0) return diff;
        return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
      });
    }
  }

  if (options?.limit !== undefined && Number.isInteger(options.limit) && options.limit > 0) {
    result = result.slice(0, options.limit);
  }

  return result;
}

export function switchBindingToWorksFromCollection(
  binding: Extract<Binding, { type: 'collection' }>,
  collections: readonly CollectionSummaryView[],
  options?: {
    readonly works?: readonly WorkSummaryView[];
    readonly assets?: readonly AssetSummaryView[];
    readonly locale?: string;
  },
): Extract<Binding, { type: 'works' }> {
  const workIds = resolveCollectionWorkIds(
    collections,
    binding.collectionId,
    binding.includeDescendants,
    {
      ...(options?.works === undefined ? {} : { works: options.works }),
      ...(options?.assets === undefined ? {} : { assets: options.assets }),
      ...(binding.sortBy === undefined ? {} : { sortBy: binding.sortBy }),
      ...(binding.limit === undefined ? {} : { limit: binding.limit }),
      ...(options?.locale === undefined ? {} : { locale: options.locale }),
    },
  );
  return {
    type: 'works',
    workIds,
    ...(binding.expand === undefined ? {} : { expand: binding.expand }),
    ...(binding.itemOverrides === undefined
      ? {}
      : { itemOverrides: structuredClone(binding.itemOverrides) }),
  };
}

export function updateBlockSurface(
  block: EditableBlockInstance,
  surfacePatch: BlockSurface,
): EditableBlockInstance {
  const merged = { ...(block.surface ?? {}), ...surfacePatch };
  const cleanedEntries = Object.entries(merged).filter(([, value]) => value !== undefined);
  if (cleanedEntries.length === 0) {
    const rest = { ...block };
    delete rest.surface;
    return rest;
  }
  const parsed = BlockSurfaceSchema.parse(Object.fromEntries(cleanedEntries));
  return { ...block, surface: parsed };
}

export function updateBlockClickAction(
  block: EditableBlockInstance,
  clickAction: BlockClickAction | undefined,
  blockLink?: LinkTarget,
): EditableBlockInstance {
  const next = { ...block };
  if (clickAction === undefined) {
    delete next.clickAction;
    delete next.blockLink;
    return next;
  }
  next.clickAction = BlockClickActionSchema.parse(clickAction);
  if (next.clickAction !== 'link') {
    delete next.blockLink;
  } else if (blockLink !== undefined) {
    next.blockLink =
      blockLink.type === 'external'
        ? { type: 'external', url: blockLink.url }
        : LinkTargetSchema.parse(blockLink);
  }
  return next;
}

export function updateBlockFallback(
  block: EditableBlockInstance,
  inputName: string,
  fallback: BlockFallbackView | null,
): EditableBlockInstance {
  const nextFallbacks = { ...(block.fallbacks ?? {}) };
  if (fallback === null) {
    delete nextFallbacks[inputName];
  } else {
    nextFallbacks[inputName] = FallbackSchema.parse(fallback);
  }
  if (Object.keys(nextFallbacks).length === 0) {
    const rest = { ...block };
    delete rest.fallbacks;
    return rest;
  }
  return { ...block, fallbacks: nextFallbacks };
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256HexSync(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = hash[0]!;
    let b = hash[1]!;
    let c = hash[2]!;
    let d = hash[3]!;
    let e = hash[4]!;
    let f = hash[5]!;
    let g = hash[6]!;
    let h = hash[7]!;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0]! + a) >>> 0;
    hash[1] = (hash[1]! + b) >>> 0;
    hash[2] = (hash[2]! + c) >>> 0;
    hash[3] = (hash[3]! + d) >>> 0;
    hash[4] = (hash[4]! + e) >>> 0;
    hash[5] = (hash[5]! + f) >>> 0;
    hash[6] = (hash[6]! + g) >>> 0;
    hash[7] = (hash[7]! + h) >>> 0;
  }

  return Array.from(hash, (word) => word.toString(16).padStart(8, '0')).join('');
}

export function computeFallbackAckDigest(input: {
  readonly block: EditableBlockInstance;
  readonly manifest: BlockManifestView | undefined;
  readonly inputName: string;
  readonly binding: Binding | undefined;
  readonly locale: string;
}): string {
  const payload = JSON.stringify({
    blockId: input.block.blockId,
    blockVersion: input.block.blockVersion,
    variantId: input.block.variantId,
    params: input.block.params,
    manifestDigest: input.manifest?.digest ?? '',
    inputName: input.inputName,
    binding: input.binding ?? null,
    locale: input.locale,
  });
  return sha256HexSync(payload);
}

export interface HeadingAdvisory {
  readonly kind: 'suppresses-conflict' | 'consecutive-headings';
  readonly instanceId?: string;
}

export function inspectBlockHeadingAdvisories(
  blocks: PageLayout['blocks'],
  pageHeading: PageHeadingMode | undefined,
  manifests: readonly BlockManifestView[],
): readonly HeadingAdvisory[] {
  const advisories: HeadingAdvisory[] = [];
  const first = blocks[0];
  if (first !== undefined && pageHeading === 'show') {
    const manifest = catalogBlockForInstance(manifests, first);
    const variant = manifest?.manifest.variants.find((item) => item.id === first.variantId);
    if (variant?.header?.suppressesPageHeading === true) {
      advisories.push({ kind: 'suppresses-conflict', instanceId: first.instanceId });
    }
  }
  const hasVisibleHeading = (block: PageLayout['blocks'][number]): boolean => {
    if (block.source === 'system') return false;
    const title = block.params['headerTitle'];
    return typeof title === 'string' && title.trim() !== '';
  };
  for (let index = 1; index < blocks.length; index += 1) {
    const prev = blocks[index - 1]!;
    const curr = blocks[index]!;
    if (hasVisibleHeading(prev) && hasVisibleHeading(curr)) {
      advisories.push({ kind: 'consecutive-headings', instanceId: curr.instanceId });
    }
  }
  return advisories;
}

export interface EnumControlState {
  readonly baseOptions: readonly Readonly<{ value: string; label: string }>[];
  readonly selectOptions: readonly Readonly<{
    value: string;
    label: string;
    disabled?: boolean;
  }>[];
  readonly selectValue: string | null;
  readonly segmentedValue: string;
}

/**
 * 解析枚举控件（Select / SegmentedControl）的选项与当前值：
 * 当用户配置中存在未知、自定义或空枚举值时，绝不静默伪装成第 0 项或覆写配置；
 * Select 保留只读自定义项以原样展示，SegmentedControl 保持未选中态直至用户显式切换。
 */
export function resolveEnumControlState(
  values: readonly unknown[],
  value: unknown,
  formatLabel: (raw: string) => string,
): EnumControlState {
  const baseOptions = values.map((entry, index) => ({
    value: String(index),
    label: typeof entry === 'string' ? formatLabel(entry) : JSON.stringify(entry),
  }));
  const matchedIndex = values.findIndex((entry) => JSON.stringify(entry) === JSON.stringify(value));
  if (matchedIndex >= 0) {
    const key = String(matchedIndex);
    return {
      baseOptions,
      selectOptions: baseOptions,
      selectValue: key,
      segmentedValue: key,
    };
  }
  const hasCustomValue = value !== undefined && value !== null && value !== '';
  if (hasCustomValue) {
    const customLabel = typeof value === 'string' ? value : JSON.stringify(value);
    return {
      baseOptions,
      selectOptions: [{ value: '__custom__', label: customLabel, disabled: true }, ...baseOptions],
      selectValue: '__custom__',
      segmentedValue: '',
    };
  }
  return {
    baseOptions,
    selectOptions: baseOptions,
    selectValue: null,
    segmentedValue: '',
  };
}

export interface StageSectionElementLike {
  readonly getAttribute: (name: string) => string | null;
  readonly setAttribute: (name: string, value: string) => void;
  readonly removeAttribute: (name: string) => void;
}

export interface StageDocumentLike {
  readonly querySelectorAll: (selector: string) => Iterable<StageSectionElementLike>;
}

/**
 * 同步预览文档内所有 `[data-block-instance]` 元素的转场、选中态与隐藏态属性，
 * 并调用对应板块已注册的 CSSOM 样式同步回调，确保高频选中/显隐切换即时反映在画布上。
 */
export function syncStageSectionsInDocument(
  doc: StageDocumentLike,
  input: Readonly<{
    blocks: readonly PageLayout['blocks'][number][];
    selectedInstanceId?: string | null;
    hiddenInstanceIds?: ReadonlySet<string>;
    styleSyncers?: ReadonlyMap<string, () => void>;
  }>,
): void {
  const blockById = new Map(input.blocks.map((block) => [block.instanceId, block] as const));
  for (const section of doc.querySelectorAll('[data-block-instance]')) {
    const instanceId = section.getAttribute('data-block-instance');
    if (!instanceId) continue;
    const block = blockById.get(instanceId);
    if (block !== undefined) {
      const trans = block.source !== 'system' ? block.surface?.scrollTransition : undefined;
      if (trans && trans !== 'none') {
        section.setAttribute('data-scroll-transition', trans);
      } else {
        section.removeAttribute('data-scroll-transition');
      }
    }
    if (input.selectedInstanceId === instanceId) {
      section.setAttribute('data-psb-stage-selected', 'true');
    } else {
      section.removeAttribute('data-psb-stage-selected');
    }
    if (input.hiddenInstanceIds?.has(instanceId)) {
      section.setAttribute('data-psb-stage-hidden', 'true');
    } else {
      section.removeAttribute('data-psb-stage-hidden');
    }
    input.styleSyncers?.get(instanceId)?.();
  }
}
