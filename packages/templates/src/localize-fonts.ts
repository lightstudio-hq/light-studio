import postcss from 'postcss';

import type { Result } from './types.js';
import { adaptationFailure, type AdaptationContext } from './adaptation-utils.js';

export type LocalizeFontsOptions = AdaptationContext;

export interface FontUsage {
  readonly family: string;
  readonly weights: readonly string[];
  readonly sources: readonly string[];
  readonly unicodeRanges: readonly string[];
}

export interface LocalizedFonts {
  readonly css: string;
  readonly fonts: readonly FontUsage[];
  readonly assets: readonly string[];
  readonly fontStatus: 'unknown' | 'localized';
  readonly missingEvidence: readonly string[];
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function firstFamily(value: string): string | undefined {
  const first = value.split(',')[0]?.trim();
  return first === undefined || first === '' ? undefined : unquote(first);
}

function declaredSources(value: string): string[] {
  const found: string[] = [];
  const sourcePattern = /url\(\s*(["']?)([^"')]+)\1\s*\)/giu;
  for (const match of value.matchAll(sourcePattern)) {
    const source = match[2];
    if (source !== undefined && source.startsWith('./')) found.push(source);
  }
  return found;
}

function fontWeightValues(value: string): string[] {
  const normalized = value.trim();
  return normalized === '' || normalized === 'normal' || normalized === 'bold' ? [] : [normalized];
}

export function localizeFonts(css: string, options: LocalizeFontsOptions): Result<LocalizedFonts> {
  let root;
  try {
    root = postcss.parse(css, { from: undefined });
  } catch {
    return adaptationFailure(options, 'css-parse');
  }

  const usages = new Map<string, FontUsage>();
  const missingEvidence = new Set<string>();

  root.walkAtRules('font-face', (fontFace) => {
    let family: string | undefined;
    let weights: string[] = [];
    let sources: string[] = [];
    let unicodeRanges: string[] = [];
    fontFace.walkDecls((declaration) => {
      const property = declaration.prop.toLowerCase();
      if (property === 'font-family') family = firstFamily(declaration.value);
      if (property === 'font-weight') weights = fontWeightValues(declaration.value);
      if (property === 'src') sources = declaredSources(declaration.value);
      if (property === 'unicode-range') unicodeRanges = [declaration.value.trim()];
    });
    if (family === undefined) return;
    const existing = usages.get(family);
    usages.set(family, {
      family,
      weights: [...new Set([...(existing?.weights ?? []), ...weights])],
      sources: [...new Set([...(existing?.sources ?? []), ...sources])],
      unicodeRanges: [...new Set([...(existing?.unicodeRanges ?? []), ...unicodeRanges])],
    });
  });

  root.walkDecls((declaration) => {
    const property = declaration.prop.toLowerCase();
    if (property === 'font-family') {
      const family = firstFamily(declaration.value);
      if (family !== undefined && !usages.has(family)) {
        usages.set(family, { family, weights: [], sources: [], unicodeRanges: [] });
      }
    }
    if (property === 'font-weight') {
      const parent = declaration.parent;
      if (parent?.type !== 'rule') return;
      const familyDeclaration = parent.nodes.find(
        (node) => node.type === 'decl' && node.prop.toLowerCase() === 'font-family',
      );
      if (familyDeclaration?.type !== 'decl') return;
      const family = firstFamily(familyDeclaration.value);
      if (family === undefined) return;
      const usage = usages.get(family) ?? { family, weights: [], sources: [], unicodeRanges: [] };
      usages.set(family, {
        ...usage,
        weights: [...new Set([...usage.weights, ...fontWeightValues(declaration.value)])],
      });
    }
    if (property === 'font-variation-settings') {
      const weights = [...declaration.value.matchAll(/"wght"\s+([\d.]+)/giu)]
        .map((match) => match[1])
        .filter((weight): weight is string => weight !== undefined);
      const parent = declaration.parent;
      if (parent?.type !== 'rule') return;
      const familyDeclaration = parent.nodes.find(
        (node) => node.type === 'decl' && node.prop.toLowerCase() === 'font-family',
      );
      if (familyDeclaration?.type !== 'decl') return;
      const family = firstFamily(familyDeclaration.value);
      if (family === undefined) return;
      const usage = usages.get(family) ?? { family, weights: [], sources: [], unicodeRanges: [] };
      usages.set(family, { ...usage, weights: [...new Set([...usage.weights, ...weights])] });
    }
  });

  if (usages.size > 0) {
    missingEvidence.add('source');
    missingEvidence.add('license');
    missingEvidence.add('font-file');
    missingEvidence.add('glyph-coverage');
  }

  return {
    ok: true,
    value: {
      css,
      fonts: [...usages.values()],
      // 声明的字体 src URL 保留在 fonts[].sources；assets 在完成本地化与核验前保持空数组（ADR-0080）。
      assets: [],
      fontStatus: usages.size === 0 ? 'localized' : 'unknown',
      missingEvidence: [...missingEvidence],
    },
  };
}
