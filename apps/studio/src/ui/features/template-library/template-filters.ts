/**
 * Pure filtering, family normalization, photo-trait inference, and preview URL helpers for Template Library.
 */
import type { BlocksPayload, CompositionsPayload } from '../../data/client.js';
import type { BlockPreviewTone } from '../../data/types.js';
import {
  blockMatchesSearchQuery,
  classifyBlockMajorCategory,
  normalizeBlockFineCategory,
  normalizeBlockPreviewLocale,
  resolveBlockFamilyId,
  type MajorBlockBucket,
  type MajorBlockCategory,
} from '../page-editor/block-catalog-filter.js';
import type { BlockManifestView, CompositionView } from '../page-editor/block-editor-model.js';
import type { PhotoTrait } from './template-library-messages.js';

export const OFFICIAL_FAMILY_ORDER: readonly string[] = ['swiss-editorial', 'soft-minimal'];

export const PHOTO_TRAITS: readonly PhotoTrait[] = [
  'any',
  'landscape',
  'portrait',
  'single',
  'multi',
  'story',
];

export interface BlockContentTraitsSummary {
  readonly min?: number;
  readonly max?: number;
  readonly prefersSingle: boolean;
  readonly prefersMulti: boolean;
  readonly aspect?: string;
  readonly hasStoryInput: boolean;
}

export function flattenBlocksPayload(
  payload: BlocksPayload,
  activeFamilyId?: string | null,
): readonly BlockManifestView[] {
  const official = payload.families.flatMap((family) =>
    family.blocks.map((block) => ({
      ...block,
      origin: 'official' as const,
      family: block.family ?? { id: family.id, version: family.version, digest: family.digest },
      defaultForSite:
        activeFamilyId !== undefined && activeFamilyId !== null
          ? family.id === activeFamilyId
          : false,
    })),
  );
  const project = (payload.projectBlocks ?? []).map((block) => ({
    ...block,
    origin: 'project' as const,
  }));
  return [...official, ...project];
}

export function flattenCompositionsPayload(
  payload: CompositionsPayload,
): readonly CompositionView[] {
  return payload.families.flatMap((family) =>
    family.compositions.map((comp) => ({
      ...comp,
      family: comp.family ?? { id: family.id, version: family.version, digest: family.digest },
    })),
  );
}

/**
 * Distinguishes built-in official page compositions from user-saved compositions in `<project>/compositions/`.
 * Official seeded compositions carry human `bindingSlots[].label` metadata and seeded ULID prefixes.
 */
export function isOfficialComposition(comp: CompositionView): boolean {
  if (/^01JH8(?:SE|SM)0{16}/u.test(comp.compositionId)) {
    return true;
  }
  return comp.recipe.entries.some((entry) =>
    Object.values(entry.bindingSlots ?? {}).some(
      (slot) => typeof (slot as { readonly label?: unknown }).label === 'string',
    ),
  );
}

/** Resolves ordered list of style family IDs available in the catalog. */
export function collectAvailableFamilyIds(payload: BlocksPayload): readonly string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const preferred of OFFICIAL_FAMILY_ORDER) {
    if (payload.families.some((fam) => fam.id === preferred)) {
      seen.add(preferred);
      ordered.push(preferred);
    }
  }
  for (const fam of payload.families) {
    if (!seen.has(fam.id)) {
      seen.add(fam.id);
      ordered.push(fam.id);
    }
  }
  return ordered;
}

export function blockHasInteractiveScript(block: BlockManifestView): boolean {
  const fine = normalizeBlockFineCategory(block);
  if (
    fine === 'interactive' ||
    fine === 'compare' ||
    fine === 'fan' ||
    fine === 'book' ||
    fine === 'accordion' ||
    fine === 'scroll-story' ||
    fine === 'spatial-lab' ||
    fine === 'three-craft' ||
    fine === 'timeline'
  ) {
    return true;
  }
  const major = classifyBlockMajorCategory(block);
  return major === 'narrative';
}

export function summarizeBlockTraits(
  block: BlockManifestView,
  variantId?: string,
): BlockContentTraitsSummary {
  const variant =
    block.manifest.variants.find((v) => v.id === variantId) ?? block.manifest.variants[0];
  const reqs = variant?.contentRequirements;
  let min: number | undefined;
  let max: number | undefined;
  let aspect: string | undefined;

  if (reqs !== undefined) {
    for (const req of Object.values(reqs)) {
      if (req.minItems !== undefined && (min === undefined || req.minItems > min)) {
        min = req.minItems;
      }
      if (req.maxItems !== undefined && (max === undefined || req.maxItems > max)) {
        max = req.maxItems;
      }
      if (
        aspect === undefined &&
        req.preferredAspect !== undefined &&
        req.preferredAspect !== 'any'
      ) {
        aspect = req.preferredAspect;
      }
    }
  }

  const probe = `${block.blockId} ${block.manifest.category ?? ''}`.toLowerCase();
  const hasMediaInput = block.manifest.inputs.some(
    (input) =>
      input.type === 'assets' ||
      input.type === 'works' ||
      input.type === 'collection' ||
      input.type === 'context',
  );
  const hasMultiInput = block.manifest.inputs.some(
    (input) => input.type === 'assets' || input.type === 'works' || input.type === 'collection',
  );
  const hasTextInput = block.manifest.inputs.some((input) => input.type === 'text');

  const prefersSingle =
    (max !== undefined && max <= 1) ||
    probe.includes('single-photo') ||
    probe.includes('hero') ||
    (!hasMultiInput && hasMediaInput);

  const prefersMulti =
    (min !== undefined && min >= 2) ||
    (max !== undefined && max >= 3) ||
    hasMultiInput ||
    probe.includes('gallery') ||
    probe.includes('waterfall') ||
    probe.includes('masonry') ||
    probe.includes('grid');

  const hasStoryInput =
    hasTextInput ||
    probe.includes('story') ||
    probe.includes('editorial') ||
    probe.includes('about') ||
    probe.includes('timeline') ||
    probe.includes('book');

  return {
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    prefersSingle,
    prefersMulti,
    ...(aspect === undefined ? {} : { aspect }),
    hasStoryInput,
  };
}

export function matchesPhotoTrait(block: BlockManifestView, trait: PhotoTrait): boolean {
  if (trait === 'any') return true;
  const summary = summarizeBlockTraits(block);
  const probe = `${block.blockId} ${block.manifest.category ?? ''}`.toLowerCase();

  switch (trait) {
    case 'landscape':
      if (summary.aspect === 'landscape' || summary.aspect === 'wide') return true;
      if (summary.aspect === 'portrait') return false;
      return (
        probe.includes('hero') ||
        probe.includes('wide') ||
        probe.includes('cinema') ||
        probe.includes('panoramic') ||
        probe.includes('full-bleed') ||
        probe.includes('landscape') ||
        probe.includes('compare')
      );
    case 'portrait':
      if (summary.aspect === 'portrait') return true;
      if (summary.aspect === 'landscape' || summary.aspect === 'wide') return false;
      return (
        probe.includes('portrait') ||
        probe.includes('vertical') ||
        probe.includes('split') ||
        probe.includes('waterfall') ||
        probe.includes('about') ||
        probe.includes('monograph')
      );
    case 'single':
      return summary.prefersSingle;
    case 'multi':
      return summary.prefersMulti;
    case 'story':
      return summary.hasStoryInput;
  }
}

export function getBlockThumbDimensions(
  block: BlockManifestView,
  variantId: string | undefined,
  tone: BlockPreviewTone,
): { readonly width: number; readonly height: number } {
  const targetVariant = variantId ?? block.manifest.variants[0]?.id ?? 'default';
  const entry = block.thumbSizes?.[targetVariant] ?? Object.values(block.thumbSizes ?? {})[0];
  const sized = entry?.[tone] ?? entry?.dark ?? entry?.light;
  if (sized !== undefined && sized.width > 0 && sized.height > 0) {
    return sized;
  }
  return { width: 640, height: 420 };
}

export function resolveBlockItemKey(block: BlockManifestView): string {
  const fam = block.origin === 'project' ? 'project' : resolveBlockFamilyId(block);
  return `block:${fam}:${block.blockId}`;
}

export function resolveCompositionItemKey(comp: CompositionView): string {
  return `comp:${comp.family?.id ?? 'default'}:${comp.compositionId}`;
}

export interface BlockFilterCriteria {
  readonly familyFilter: string; // 'all' | 'custom' | familyId
  readonly majorCategory: MajorBlockCategory;
  readonly fineCategory: string; // 'all' | fineSlug
  readonly photoTrait: PhotoTrait;
  readonly query: string;
  readonly onlyFavorites: boolean;
  readonly onlyRecent: boolean;
  readonly favoriteIds: ReadonlySet<string>;
  readonly recentIds: ReadonlySet<string>;
  readonly fineLabels: Readonly<Record<string, string>>;
  readonly majorLabels: Readonly<Record<MajorBlockBucket, string>>;
}

export function filterBlocksByFamily(
  blocks: readonly BlockManifestView[],
  familyFilter: string,
): readonly BlockManifestView[] {
  if (familyFilter === 'all') return blocks;
  if (familyFilter === 'custom') return blocks.filter((b) => b.origin === 'project');
  return blocks.filter((b) => b.origin !== 'project' && resolveBlockFamilyId(b) === familyFilter);
}

export function filterTemplateBlocks(
  blocks: readonly BlockManifestView[],
  criteria: BlockFilterCriteria,
): readonly BlockManifestView[] {
  const normalizedQuery = criteria.query.trim().toLowerCase();
  const byFamily = filterBlocksByFamily(blocks, criteria.familyFilter);

  return byFamily.filter((block) => {
    if (
      criteria.majorCategory !== 'all' &&
      classifyBlockMajorCategory(block) !== criteria.majorCategory
    ) {
      return false;
    }
    if (
      criteria.fineCategory !== 'all' &&
      normalizeBlockFineCategory(block) !== criteria.fineCategory
    ) {
      return false;
    }
    if (!matchesPhotoTrait(block, criteria.photoTrait)) {
      return false;
    }
    const itemKey = resolveBlockItemKey(block);
    if (criteria.onlyFavorites && !criteria.favoriteIds.has(itemKey)) {
      return false;
    }
    if (criteria.onlyRecent && !criteria.recentIds.has(itemKey)) {
      return false;
    }
    if (
      normalizedQuery !== '' &&
      !blockMatchesSearchQuery(block, normalizedQuery, criteria.fineLabels, criteria.majorLabels)
    ) {
      // Also check variant names/descriptions and localized family names
      const inVariants = block.manifest.variants.some((variant) => {
        for (const text of Object.values(variant.name)) {
          if (typeof text === 'string' && text.toLowerCase().includes(normalizedQuery)) return true;
        }
        if (variant.description) {
          for (const text of Object.values(variant.description)) {
            if (typeof text === 'string' && text.toLowerCase().includes(normalizedQuery))
              return true;
          }
        }
        return false;
      });
      if (!inVariants) return false;
    }
    return true;
  });
}

export function filterTemplateCompositions(
  compositions: readonly CompositionView[],
  familyFilter: string,
  query: string,
): readonly CompositionView[] {
  const normalizedQuery = query.trim().toLowerCase();
  return compositions.filter((comp) => {
    if (familyFilter !== 'all' && (comp.family?.id ?? '') !== familyFilter) {
      return false;
    }
    if (normalizedQuery === '') return true;
    if (comp.compositionId.toLowerCase().includes(normalizedQuery)) return true;
    for (const val of Object.values(comp.recipe.name)) {
      if (typeof val === 'string' && val.toLowerCase().includes(normalizedQuery)) return true;
    }
    return comp.recipe.entries.some((e) => e.blockId.toLowerCase().includes(normalizedQuery));
  });
}

export function getCompositionStackSizes(
  comp: CompositionView,
  blockLookup: ReadonlyMap<string, BlockManifestView>,
  tone: BlockPreviewTone,
): readonly { readonly width: number; readonly height: number }[] {
  const famId = comp.family?.id ?? 'swiss-editorial';
  return comp.recipe.entries.map((entry) => {
    const block = blockLookup.get(`${famId}:${entry.blockId}`) ?? blockLookup.get(entry.blockId);
    if (block === undefined) {
      return { width: 640, height: 380 };
    }
    return getBlockThumbDimensions(block, entry.variantId, tone);
  });
}

export function buildBlockLookupMap(
  blocks: readonly BlockManifestView[],
): ReadonlyMap<string, BlockManifestView> {
  const map = new Map<string, BlockManifestView>();
  for (const block of blocks) {
    const fam = block.origin === 'project' ? 'project' : resolveBlockFamilyId(block);
    map.set(`${fam}:${block.blockId}`, block);
    if (!map.has(block.blockId)) {
      map.set(block.blockId, block);
    }
  }
  return map;
}

export function buildCompositionPreviewUrl(
  familyId: string,
  compositionId: string,
  options: {
    readonly tone: BlockPreviewTone;
    readonly locale: string;
    readonly source?: 'sample' | 'site';
    readonly buttonKit?: string;
  },
): string {
  const query = new URLSearchParams();
  query.set('tone', options.tone);
  query.set('locale', normalizeBlockPreviewLocale(options.locale));
  if (options.source !== undefined) {
    query.set('source', options.source);
  }
  if (options.buttonKit !== undefined && options.buttonKit !== '') {
    query.set('buttonKit', options.buttonKit);
  }
  return `/api/blocks/preview-composition/${encodeURIComponent(familyId)}/${encodeURIComponent(compositionId)}?${query.toString()}`;
}

export function buildStarterPreviewUrl(
  templateId: string,
  options: {
    readonly tone: BlockPreviewTone;
    readonly locale: string;
    readonly source?: 'sample' | 'site';
  },
): string {
  const query = new URLSearchParams();
  query.set('tone', options.tone);
  query.set('locale', normalizeBlockPreviewLocale(options.locale));
  if (options.source !== undefined) {
    query.set('source', options.source);
  }
  return `/api/blocks/preview-starter/${encodeURIComponent(templateId)}?${query.toString()}`;
}
