#!/usr/bin/env node
/**
 * 从官方已准入风格族（apps/site-runtime/style-families/*）提取静态发现索引，
 * 输出至 packages/templates/src/catalog-index.generated.json（ADR-0112）。
 *
 * 运行方式：node scripts/gen-block-catalog-index.mjs
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const familiesDir = join(repoRoot, 'apps', 'site-runtime', 'style-families');
const outputPath = join(repoRoot, 'packages', 'templates', 'src', 'catalog-index.generated.json');

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function compactLocalized(loc) {
  if (!loc || typeof loc !== 'object') {
    return {};
  }
  const out = {};
  if (typeof loc['zh-CN'] === 'string') {
    out['zh-CN'] = loc['zh-CN'];
  }
  if (typeof loc['en'] === 'string') {
    out['en'] = loc['en'];
  }
  return out;
}

function extractPhotoRequirements(blockJson) {
  const mediaInputs = new Set(
    (blockJson.inputs ?? [])
      .filter((inp) => inp.type === 'works' || inp.type === 'assets' || inp.type === 'collection')
      .map((inp) => inp.name),
  );
  const firstVariant = blockJson.variants?.[0];
  const reqs = firstVariant?.contentRequirements ?? {};

  let minCount = null;
  let maxCount = null;
  let preferredAspect = 'any';

  for (const [key, req] of Object.entries(reqs)) {
    if (mediaInputs.size > 0 && !mediaInputs.has(key)) {
      continue;
    }
    if (Array.isArray(req.recommendedRange) && req.recommendedRange.length === 2) {
      const [lo, hi] = req.recommendedRange;
      minCount = minCount === null ? lo : Math.min(minCount, lo);
      maxCount = maxCount === null ? hi : Math.max(maxCount, hi);
    } else if (typeof req.minItems === 'number' || typeof req.maxItems === 'number') {
      const lo = typeof req.minItems === 'number' ? req.minItems : 1;
      const hi = typeof req.maxItems === 'number' ? req.maxItems : Math.max(lo, 12);
      minCount = minCount === null ? lo : Math.min(minCount, lo);
      maxCount = maxCount === null ? hi : Math.max(maxCount, hi);
    }
    if (typeof req.preferredAspect === 'string' && req.preferredAspect !== 'any') {
      preferredAspect = req.preferredAspect;
    }
  }

  if (minCount === null && maxCount === null) {
    if (blockJson.category === 'single-photo') {
      return { photoCountRange: [1, 1], orientationAffinity: preferredAspect };
    }
    if (blockJson.category === 'compare') {
      return { photoCountRange: [2, 2], orientationAffinity: preferredAspect };
    }
    return { photoCountRange: null, orientationAffinity: preferredAspect };
  }

  return {
    photoCountRange: [minCount ?? 0, maxCount ?? Math.max(minCount ?? 0, 1)],
    orientationAffinity: preferredAspect,
  };
}

function deriveDensity(blockJson, photoCountRange) {
  const category = blockJson.category;
  if (
    category === 'single-photo' ||
    category === 'pure-photo' ||
    category === 'opening' ||
    category === 'full-bleed'
  ) {
    return 'airy';
  }
  if (
    category === 'waterfall' ||
    category === 'timeline' ||
    category === 'accordion' ||
    (photoCountRange !== null && photoCountRange[1] >= 8)
  ) {
    return 'dense';
  }
  return 'balanced';
}

function deriveMoodTags(familyId, blockJson) {
  const tags = new Set();
  if (familyId === 'swiss-editorial') {
    tags.add('editorial');
    tags.add('architectural');
  } else if (familyId === 'soft-minimal') {
    tags.add('minimal');
    tags.add('gallery');
  }
  const cat = blockJson.category;
  if (cat === 'hero' || cat === 'opening' || cat === 'full-bleed') {
    tags.add('opening');
  }
  if (cat === 'curatorial' || cat === 'gallery' || cat === 'waterfall') {
    tags.add('exhibition');
  }
  if (cat === 'book' || cat === 'scroll-story' || cat === 'timeline') {
    tags.add('narrative');
  }
  if (cat === 'three-craft' || cat === 'spatial-lab' || cat === 'interactive') {
    tags.add('interactive');
  }
  if (cat === 'detail') {
    tags.add('detail');
  }
  if (cat === 'about' || cat === 'titles') {
    tags.add('typography');
  }
  return [...tags].sort();
}

const familyDirs = readdirSync(familiesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(familiesDir, d.name, 'family.json')))
  .map((d) => d.name)
  .sort();

const families = [];
const categoryMap = new Map();
const blocks = [];

for (const dirName of familyDirs) {
  const familyRoot = join(familiesDir, dirName);
  const familyJson = readJson(join(familyRoot, 'family.json'));
  if (familyJson.provenance?.status !== 'approved') {
    continue;
  }

  families.push({
    id: familyJson.id,
    version: familyJson.version,
    digest: familyJson.digest,
    name: compactLocalized(familyJson.name),
    blockCount: familyJson.blocks.length,
  });

  const sortedBlocks = [...familyJson.blocks].sort((a, b) =>
    a.id !== b.id ? (a.id < b.id ? -1 : 1) : a.version.localeCompare(b.version),
  );

  for (const ref of sortedBlocks) {
    const blockPath = join(familyRoot, 'blocks', ref.id, ref.version, 'block.json');
    if (!existsSync(blockPath)) {
      continue;
    }
    const blockJson = readJson(blockPath);
    if (blockJson.provenance?.status !== 'approved') {
      continue;
    }

    const category = blockJson.category;
    const pageKinds = [...blockJson.pageKinds];
    const catStats = categoryMap.get(category) ?? {
      category,
      count: 0,
      families: new Set(),
      pageKinds: new Set(),
    };
    catStats.count += 1;
    catStats.families.add(familyJson.id);
    for (const pk of pageKinds) {
      catStats.pageKinds.add(pk);
    }
    categoryMap.set(category, catStats);

    const { photoCountRange, orientationAffinity } = extractPhotoRequirements(blockJson);
    const density = deriveDensity(blockJson, photoCountRange);
    const moodTags = deriveMoodTags(familyJson.id, blockJson);
    const variants = (blockJson.variants ?? []).map((v) => v.id);
    const hasScript = (blockJson.variants ?? []).some((v) => Boolean(v.files?.script));

    blocks.push({
      familyId: familyJson.id,
      blockId: blockJson.id,
      version: blockJson.version,
      category,
      pageKinds,
      name: compactLocalized(blockJson.name),
      ...(blockJson.description === undefined
        ? {}
        : { description: compactLocalized(blockJson.description) }),
      variantCount: variants.length,
      variantIds: variants,
      hasScript,
      photoCountRange,
      orientationAffinity,
      density,
      moodTags,
    });
  }
}

const categories = [...categoryMap.values()]
  .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0))
  .map((entry) => ({
    category: entry.category,
    count: entry.count,
    families: [...entry.families].sort(),
    pageKinds: [...entry.pageKinds].sort(),
  }));

const indexPayload = {
  version: 1,
  totalFamilies: families.length,
  totalBlocks: blocks.length,
  families,
  categories,
  blocks,
};

const rawJson = `${JSON.stringify(indexPayload, null, 2)}\n`;
let formattedJson = rawJson;
try {
  const prettierMod = await import('prettier');
  const prettier = prettierMod.default ?? prettierMod;
  const config = await prettier.resolveConfig(outputPath);
  formattedJson = await prettier.format(rawJson, {
    ...(config ?? {}),
    filepath: outputPath,
  });
} catch {
  // 无 prettier 依赖时回退为标准 2 空格缩进 JSON。
}

writeFileSync(outputPath, formattedJson, 'utf8');
console.log(
  `Generated ${outputPath}: ${families.length} families, ${categories.length} categories, ${blocks.length} blocks.`,
);
