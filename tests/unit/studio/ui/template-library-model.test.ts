import { afterEach, describe, expect, it } from 'vitest';

import {
  computeCardVisualHeight,
  computeCompositionStackMetrics,
  computeDeviceModalScale,
  distributeShortestColumn,
  resolveMasonryColumns,
} from '../../../../apps/studio/src/ui/features/template-library/masonry-layout.js';
import {
  buildBlockLookupMap,
  buildCompositionPreviewUrl,
  buildStarterPreviewUrl,
  filterTemplateBlocks,
  filterTemplateCompositions,
  flattenBlocksPayload,
  getBlockThumbDimensions,
  isOfficialComposition,
  matchesPhotoTrait,
  resolveBlockItemKey,
} from '../../../../apps/studio/src/ui/features/template-library/template-filters.js';
import { TEMPLATE_LIBRARY_TABLES } from '../../../../apps/studio/src/ui/features/template-library/template-library-messages.js';
import {
  loadTemplatePrefs,
  MAX_RECENT_TEMPLATE_IDS,
  recordRecentId,
  saveTemplatePrefs,
  TEMPLATE_PREFS_STORAGE_KEY,
  toggleFavoriteId,
} from '../../../../apps/studio/src/ui/features/template-library/template-prefs.js';
import type { BlocksPayload } from '../../../../apps/studio/src/ui/data/client.js';
import type {
  BlockManifestView,
  CompositionView,
} from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';

function makeBlock(
  id: string,
  opts?: {
    familyId?: string;
    category?: string;
    origin?: 'official' | 'project';
    thumbH?: number;
    min?: number;
    max?: number;
    aspect?: 'any' | 'landscape' | 'portrait' | 'square' | 'wide';
    inputs?: BlockManifestView['manifest']['inputs'];
  },
): BlockManifestView {
  const familyId = opts?.familyId ?? 'swiss-editorial';
  return {
    origin: opts?.origin ?? 'official',
    family: { id: familyId, version: '1.0.0', digest: `digest-${familyId}` },
    blockId: id,
    version: '1.0.0',
    digest: `bd-${id}`,
    thumbSizes: {
      default: {
        dark: { width: 640, height: opts?.thumbH ?? 400 },
        light: { width: 640, height: opts?.thumbH ?? 400 },
      },
    },
    manifest: {
      id,
      version: '1.0.0',
      styleFamilyId: familyId,
      pageKinds: ['home', 'gallery', 'about', 'custom'],
      name: { 'zh-CN': `板块-${id}`, en: `Block-${id}` },
      category: opts?.category ?? 'gallery',
      inputs: opts?.inputs ?? [
        {
          name: 'photos',
          type: 'assets',
          required: false,
          role: 'content',
          localizable: false,
        },
      ],
      variants: [
        {
          id: 'default',
          name: { 'zh-CN': '默认', en: 'Default' },
          ...(opts?.min !== undefined || opts?.max !== undefined || opts?.aspect !== undefined
            ? {
                contentRequirements: {
                  photos: {
                    ...(opts?.min !== undefined ? { minItems: opts.min } : {}),
                    ...(opts?.max !== undefined ? { maxItems: opts.max } : {}),
                    ...(opts?.aspect !== undefined ? { preferredAspect: opts.aspect } : {}),
                  },
                },
              }
            : {}),
        },
      ],
    },
  };
}

describe('masonry-layout calculations', () => {
  it('resolves 1/2/3 masonry columns cleanly by container width breakpoints', () => {
    expect(resolveMasonryColumns(480)).toBe(1);
    expect(resolveMasonryColumns(820)).toBe(1);
    expect(resolveMasonryColumns(821)).toBe(2);
    expect(resolveMasonryColumns(1140)).toBe(2);
    expect(resolveMasonryColumns(1279)).toBe(2);
    expect(resolveMasonryColumns(1280)).toBe(3);
    expect(resolveMasonryColumns(1920)).toBe(3);
  });

  it('computes natural visual height and clamps tall cards at 1:1.3 ratio', () => {
    const shortCard = computeCardVisualHeight(640, 360, 400, 1.3);
    expect(shortCard.naturalHeight).toBe(225);
    expect(shortCard.displayHeight).toBe(225);
    expect(shortCard.clamped).toBe(false);

    const tallCard = computeCardVisualHeight(640, 1280, 400, 1.3);
    expect(tallCard.naturalHeight).toBe(800);
    expect(tallCard.displayHeight).toBe(520);
    expect(tallCard.clamped).toBe(true);
  });

  it('computes composition stack metrics with zero-seam slice sum and clamp', () => {
    const metrics = computeCompositionStackMetrics(
      [
        { width: 640, height: 320 },
        { width: 640, height: 640 },
        { width: 640, height: 320 },
      ],
      400,
      1.3,
    );
    expect(metrics.sliceHeights).toEqual([200, 400, 200]);
    expect(metrics.totalNaturalHeight).toBe(800);
    expect(metrics.displayHeight).toBe(520);
    expect(metrics.clamped).toBe(true);
  });

  it('distributes items deterministically shortest-column-first', () => {
    const items = [
      { id: 'a', h: 500 },
      { id: 'b', h: 200 },
      { id: 'c', h: 200 },
      { id: 'd', h: 150 },
    ];
    const buckets = distributeShortestColumn(items, 2, (item) => item.h);
    expect(buckets).toHaveLength(2);
    expect(buckets[0]?.map((x) => x.id)).toEqual(['a']);
    expect(buckets[1]?.map((x) => x.id)).toEqual(['b', 'c', 'd']);
  });

  it('computes exact proportional 3-device modal frame sizes clamped to [0.2, 1]', () => {
    const desktopFull = computeDeviceModalScale('desktop', 1600, 1000);
    expect(desktopFull.innerW).toBe(1280);
    expect(desktopFull.innerH).toBe(800);
    expect(desktopFull.scale).toBe(1);

    const desktopFit = computeDeviceModalScale('desktop', 900, 600);
    expect(desktopFit.innerW).toBe(1280);
    expect(desktopFit.innerH).toBe(800);
    expect(desktopFit.scale).toBeLessThan(1);
    expect(desktopFit.scaledW).toBeLessThanOrEqual(900);
    expect(desktopFit.scaledH).toBeLessThanOrEqual(600);

    const tabletFit = computeDeviceModalScale('tablet', 1000, 600);
    expect(tabletFit.innerW).toBe(768);
    expect(tabletFit.innerH).toBe(1024);
    expect(tabletFit.scaledH).toBeLessThanOrEqual(600);

    const mobileTiny = computeDeviceModalScale('mobile', 40, 40);
    expect(mobileTiny.innerW).toBe(390);
    expect(mobileTiny.innerH).toBe(844);
    expect(mobileTiny.scale).toBe(0.2);
  });

  it('guards NaN, zero, negative, and empty edge cases across masonry helpers', () => {
    expect(resolveMasonryColumns(Number.NaN)).toBe(1);
    expect(resolveMasonryColumns(0)).toBe(1);
    expect(resolveMasonryColumns(-300)).toBe(1);
    expect(resolveMasonryColumns(Number.POSITIVE_INFINITY)).toBe(1);

    const badVisual = computeCardVisualHeight(Number.NaN, 0, -100, Number.NaN);
    expect(badVisual.displayHeight).toBeGreaterThan(0);
    expect(Number.isFinite(badVisual.naturalRatio)).toBe(true);

    const emptyStack = computeCompositionStackMetrics([], 0, 0);
    expect(emptyStack.sliceHeights).toEqual([]);
    expect(emptyStack.displayHeight).toBeGreaterThan(0);

    const zeroCols = distributeShortestColumn([{ id: 'x' }], 0, () => Number.NaN);
    expect(zeroCols).toEqual([[{ id: 'x' }]]);

    const nanCols = distributeShortestColumn([], Number.NaN, () => -5);
    expect(nanCols).toEqual([[]]);
  });
});

describe('template-filters and URL builders', () => {
  it('classifies photo traits accurately and filters blocks across dimensions', () => {
    const hero = makeBlock('hero-wide', {
      category: 'hero',
      aspect: 'landscape',
      max: 1,
      inputs: [
        { name: 'cover', type: 'assets', required: true, role: 'content', localizable: false },
      ],
    });
    const grid = makeBlock('wf-justified', {
      familyId: 'soft-minimal',
      category: 'waterfall',
      min: 4,
    });
    const story = makeBlock('editorial-story', {
      category: 'editorial-layout',
      inputs: [
        { name: 'headline', type: 'text', required: false, role: 'content', localizable: true },
        { name: 'photos', type: 'assets', required: false, role: 'content', localizable: false },
      ],
    });

    expect(matchesPhotoTrait(hero, 'landscape')).toBe(true);
    expect(matchesPhotoTrait(hero, 'single')).toBe(true);
    expect(matchesPhotoTrait(grid, 'multi')).toBe(true);
    expect(matchesPhotoTrait(story, 'story')).toBe(true);

    const payload: BlocksPayload = {
      families: [
        { id: 'swiss-editorial', version: '1.0.0', digest: 'd1', blocks: [hero, story] },
        { id: 'soft-minimal', version: '1.0.0', digest: 'd2', blocks: [grid] },
      ],
    };
    const flattened = flattenBlocksPayload(payload, 'swiss-editorial');
    const copy = TEMPLATE_LIBRARY_TABLES['zh-CN'];
    const favSet = new Set([resolveBlockItemKey(hero)]);

    const favFiltered = filterTemplateBlocks(flattened, {
      familyFilter: 'all',
      majorCategory: 'all',
      fineCategory: 'all',
      photoTrait: 'any',
      query: '',
      onlyFavorites: true,
      onlyRecent: false,
      favoriteIds: favSet,
      recentIds: new Set(),
      fineLabels: copy.fines,
      majorLabels: copy.majorLabels,
    });
    expect(favFiltered.map((b) => b.blockId)).toEqual(['hero-wide']);

    const softResults = filterTemplateBlocks(flattened, {
      familyFilter: 'soft-minimal',
      majorCategory: 'gallery',
      fineCategory: 'waterfall',
      photoTrait: 'multi',
      query: 'wf-justified',
      onlyFavorites: false,
      onlyRecent: false,
      favoriteIds: new Set(),
      recentIds: new Set(),
      fineLabels: copy.fines,
      majorLabels: copy.majorLabels,
    });
    expect(softResults.map((b) => b.blockId)).toEqual(['wf-justified']);
  });

  it('distinguishes official compositions from user-saved compositions and filters cleanly', () => {
    const official: CompositionView = {
      family: { id: 'swiss-editorial', version: '1.0.0', digest: 'd1' },
      compositionId: '01JH8SE0000000000000000A03',
      version: '1.0.0',
      digest: 'c1',
      recipe: {
        schemaVersion: 1,
        id: '01JH8SE0000000000000000A03',
        version: '1.0.0',
        styleFamilyId: 'swiss-editorial',
        preview: '',
        pageKinds: ['home'],
        name: { 'zh-CN': '极简策展首页', en: 'Curatorial Home' },
        chrome: { navigation: 'auto', footer: 'auto' },
        entries: [
          {
            key: '0',
            blockId: 'hero-wide',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindingSlots: {},
          },
        ],
      },
    };
    const userSaved: CompositionView = {
      family: { id: 'swiss-editorial', version: '1.0.0', digest: 'd1' },
      compositionId: '01JUSER0000000000000000001',
      version: '1.0.0',
      digest: 'c2',
      recipe: {
        schemaVersion: 1,
        id: '01JUSER0000000000000000001',
        version: '1.0.0',
        styleFamilyId: 'swiss-editorial',
        preview: '',
        pageKinds: ['custom'],
        name: { 'zh-CN': '我的自存排版' },
        chrome: { navigation: 'neutral', footer: 'neutral' },
        entries: [
          {
            key: '0',
            blockId: 'hero-wide',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindingSlots: {},
          },
        ],
      },
    };

    expect(isOfficialComposition(official)).toBe(true);
    expect(isOfficialComposition(userSaved)).toBe(false);
    expect(
      filterTemplateCompositions([official, userSaved], 'swiss-editorial', '策展'),
    ).toHaveLength(1);
  });

  it('reads thumbSizes with fallback and builds composition/starter preview URLs', () => {
    const hero = makeBlock('hero-wide', { thumbH: 480 });
    expect(getBlockThumbDimensions(hero, 'default', 'dark')).toEqual({ width: 640, height: 480 });
    expect(buildBlockLookupMap([hero]).get('swiss-editorial:hero-wide')).toBeDefined();

    const compUrl = buildCompositionPreviewUrl('swiss-editorial', 'comp-1', {
      tone: 'light',
      locale: 'en-US',
      source: 'site',
      buttonKit: 'orb-arrow',
    });
    expect(compUrl).toBe(
      '/api/blocks/preview-composition/swiss-editorial/comp-1?tone=light&locale=en&source=site&buttonKit=orb-arrow',
    );

    const starterUrl = buildStarterPreviewUrl('editorial-minimal', {
      tone: 'dark',
      locale: 'zh-CN',
      source: 'sample',
    });
    expect(starterUrl).toBe(
      '/api/blocks/preview-starter/editorial-minimal?tone=dark&locale=zh-CN&source=sample',
    );
  });
});

describe('template-prefs SSR and persistence', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it('handles Node SSR cleanly and persists favorite/recent toggles up to cap', () => {
    expect(loadTemplatePrefs()).toEqual({ favoriteIds: [], recentIds: [] });

    const store = new Map<string, string>();
    (globalThis as unknown as { window: { localStorage: Storage } }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
        clear: () => void store.clear(),
        key: () => null,
        length: 0,
      },
    };

    let prefs = loadTemplatePrefs();
    prefs = toggleFavoriteId(prefs, 'block:swiss-editorial:hero-wide');
    expect(prefs.favoriteIds).toEqual(['block:swiss-editorial:hero-wide']);
    prefs = toggleFavoriteId(prefs, 'block:swiss-editorial:hero-wide');
    expect(prefs.favoriteIds).toEqual([]);

    for (let idx = 0; idx < MAX_RECENT_TEMPLATE_IDS + 6; idx += 1) {
      prefs = recordRecentId(prefs, `block:swiss-editorial:b-${idx}`);
    }
    expect(prefs.recentIds).toHaveLength(MAX_RECENT_TEMPLATE_IDS);
    expect(prefs.recentIds[0]).toBe(`block:swiss-editorial:b-${MAX_RECENT_TEMPLATE_IDS + 5}`);

    saveTemplatePrefs(prefs);
    const saved = JSON.parse(store.get(TEMPLATE_PREFS_STORAGE_KEY) ?? '{}') as {
      recentIds?: string[];
    };
    expect(saved.recentIds).toHaveLength(MAX_RECENT_TEMPLATE_IDS);
    expect(loadTemplatePrefs().recentIds).toHaveLength(MAX_RECENT_TEMPLATE_IDS);
  });
});
