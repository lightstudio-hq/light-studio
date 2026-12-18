import type {
  SiteButtonKitId,
  SiteFontPairId,
  SitePaletteId,
  SiteRadiusTierId,
  SiteScalePresetId,
  SiteTheme,
} from '@psb/core-schema';
import { BREAKPOINTS, TOKEN_NAMES } from '@psb/ui-tokens';

import type { FamilyManifest } from './family.js';
import {
  SITE_BUTTON_KITS,
  SITE_FONT_PAIRS,
  SITE_PALETTES,
  SITE_RADIUS_TIERS,
  SITE_SCALE_PRESETS,
} from './theme-catalog.js';

export interface ThemeTokensSnapshot {
  readonly resolved: {
    readonly palette: SitePaletteId;
    readonly fontPair: SiteFontPairId;
    readonly radiusTier: SiteRadiusTierId;
    readonly buttonKit: SiteButtonKitId;
    readonly scalePreset: SiteScalePresetId;
    readonly isLight: boolean;
  };
  readonly cssVariables: Readonly<Record<string, string>>;
  readonly familyTokens: Readonly<Record<string, string>>;
  readonly surfaceTokens: {
    readonly templateTokenNames: readonly string[];
    readonly breakpoints: readonly number[];
  };
}

const SAFE_TOKEN_KEY_RE = /^(?:--)?[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u;

function formatSnapshotTokenValue(raw: unknown): string | null {
  if (typeof raw === 'boolean') {
    return raw ? 'true' : 'false';
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? String(raw) : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length > 0 && trimmed.length <= 256 ? trimmed : null;
  }
  return null;
}

export interface FamilyTokensSnapshotInput {
  readonly definitions?: Readonly<Record<string, unknown>>;
  readonly defaults?: Readonly<Record<string, unknown>>;
}

/**
 * 构建纯只读 `--psb-*` 站点主题令牌快照，供 `psb://site/theme-tokens` 资源与 AI 自适应引用。
 * 严格遵循 L3 包边界，只读取 `@psb/core-schema`、`@psb/ui-tokens` 与本包目录常量。
 */
export function buildThemeTokensSnapshot(
  theme?: SiteTheme,
  familyManifestTokens?: FamilyManifest['tokens'] | FamilyTokensSnapshotInput,
): ThemeTokensSnapshot {
  const pal = SITE_PALETTES.find((item) => item.id === theme?.palette) ?? SITE_PALETTES[0]!;
  const fp = SITE_FONT_PAIRS.find((item) => item.id === theme?.fontPair) ?? SITE_FONT_PAIRS[0]!;
  const rad =
    SITE_RADIUS_TIERS.find((item) => item.id === theme?.radiusTier) ?? SITE_RADIUS_TIERS[1]!;
  const bk = SITE_BUTTON_KITS.find((item) => item.id === theme?.buttonKit) ?? SITE_BUTTON_KITS[0]!;
  const sc =
    SITE_SCALE_PRESETS.find((item) => item.id === theme?.scalePreset) ?? SITE_SCALE_PRESETS[1]!;

  const familyTokens: Record<string, string> = {};
  const defaults = familyManifestTokens?.defaults;
  if (defaults !== undefined) {
    for (const key of Object.keys(defaults).sort()) {
      if (!SAFE_TOKEN_KEY_RE.test(key)) {
        continue;
      }
      const val = formatSnapshotTokenValue(defaults[key]);
      if (val === null) {
        continue;
      }
      const prop = key.startsWith('--') ? key : `--psb-family-${key}`;
      familyTokens[prop] = val;
    }
  }

  const cssVariables: Record<string, string> = {
    '--psb-bg': pal.bg,
    '--psb-bg-alt': pal.bgAlt,
    '--psb-ink': pal.ink,
    '--psb-muted': pal.muted,
    '--psb-accent': pal.accent,
    '--psb-accent-ink': pal.accentInk,
    '--psb-line': pal.line,
    '--psb-font-display': fp.display,
    '--psb-font-body': fp.body,
    '--psb-font-mono': fp.mono,
    '--psb-radius-card': rad.card,
    '--psb-radius-btn': rad.btn,
    '--psb-radius-inner': rad.inner,
    '--psb-radius-sm': rad.btn,
    '--psb-scale-mul': String(sc.mul),
    '--psb-ease-editorial': 'cubic-bezier(0.22,1,0.36,1)',
    ...familyTokens,
  };

  return {
    resolved: {
      palette: pal.id,
      fontPair: fp.id,
      radiusTier: rad.id,
      buttonKit: bk.id,
      scalePreset: sc.id,
      isLight: pal.isLight,
    },
    cssVariables,
    familyTokens,
    surfaceTokens: {
      templateTokenNames: [...TOKEN_NAMES],
      breakpoints: [...BREAKPOINTS],
    },
  };
}
