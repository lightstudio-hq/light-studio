import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..');

function parseVars(cssBlock: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const match of cssBlock.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/giu)) {
    const key = match[1];
    const value = match[2];
    if (key !== undefined && value !== undefined) {
      vars[key] = value.trim();
    }
  }
  return vars;
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace(/^#/u, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relLuminance(fgHex);
  const l2 = relLuminance(bgHex);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

describe('WCAG 2.1 AA contrast tokens (AUD-137)', () => {
  it('public site tokens.css --subtle meets >= 4.5:1 on key dark surfaces', () => {
    const css = readFileSync(resolve(REPO_ROOT, 'packages/ui-tokens/src/tokens.css'), 'utf8');
    const vars = parseVars(css);
    const subtle = vars['--subtle']!;
    expect(subtle).toMatch(/^#[0-9a-f]{6}$/iu);
    for (const bgKey of ['--canvas', '--hover', '--help-surface', '--gold-dim']) {
      expect(contrastRatio(subtle, vars[bgKey]!), `${subtle} on ${bgKey}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it('workbench-theme.css dark and light core pairs meet >= 4.5:1', () => {
    const css = readFileSync(resolve(REPO_ROOT, 'packages/ui-kit/src/workbench-theme.css'), 'utf8');
    const splitIdx = css.indexOf(":root[data-theme='light']");
    expect(splitIdx).toBeGreaterThan(0);
    const dark = parseVars(css.slice(0, splitIdx));
    const light = parseVars(css.slice(splitIdx));

    // Dark theme pairs
    expect(
      contrastRatio(dark['--psb-text-subtle']!, dark['--psb-surface']!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(dark['--psb-text-subtle']!, dark['--psb-surface-raised']!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', dark['--psb-accent-solid']!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', dark['--psb-accent-solid-hover']!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--psb-success']!, dark['--psb-surface']!)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      contrastRatio(dark['--psb-danger']!, dark['--psb-surface-raised']!),
    ).toBeGreaterThanOrEqual(4.5);

    // Light theme pairs
    expect(contrastRatio(light['--psb-text-subtle']!, light['--psb-bg']!)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      contrastRatio(light['--psb-text-subtle']!, light['--psb-surface-raised']!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(light['--psb-accent']!, light['--psb-surface-raised']!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', light['--psb-accent-solid']!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', light['--psb-accent-solid-hover']!)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(light['--psb-success']!, light['--psb-surface']!)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(light['--psb-warning']!, light['--psb-surface']!)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(light['--psb-danger']!, light['--psb-surface']!)).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it('prototype-theme.css light --text-dim and semantic accents stay synced at >= 4.5:1', () => {
    const css = readFileSync(
      resolve(REPO_ROOT, 'apps/studio/src/ui/styles/prototype-theme.css'),
      'utf8',
    );
    const splitIdx = css.indexOf(":root[data-theme='light']");
    expect(splitIdx).toBeGreaterThan(0);
    const light = parseVars(css.slice(splitIdx));
    expect(light['--text-dim']).toBe('#566173');
    expect(light['--accent']).toBe('#1d4ed8');
    expect(light['--ok']).toBe('#166534');
    expect(light['--warn']).toBe('#92400e');
    expect(light['--danger']).toBe('#991b1b');
    expect(contrastRatio(light['--text-dim']!, '#dde3ec')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', light['--accent-solid']!)).toBeGreaterThanOrEqual(4.5);
  });
});
