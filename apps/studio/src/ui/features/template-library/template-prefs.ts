/**
 * SSR-safe localStorage persistence for Template Library favorites and recently used items.
 */

export const TEMPLATE_PREFS_STORAGE_KEY = 'psb.studio.templatePrefs';
export const MAX_RECENT_TEMPLATE_IDS = 24;

export interface TemplateLibraryPrefs {
  readonly favoriteIds: readonly string[];
  readonly recentIds: readonly string[];
}

const EMPTY_PREFS: TemplateLibraryPrefs = {
  favoriteIds: [],
  recentIds: [],
};

function dedupeStrings(values: unknown): readonly string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (typeof item === 'string' && item !== '' && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

export function loadTemplatePrefs(): TemplateLibraryPrefs {
  if (typeof window === 'undefined' || window.localStorage === undefined) {
    return EMPTY_PREFS;
  }
  try {
    const raw = window.localStorage.getItem(TEMPLATE_PREFS_STORAGE_KEY);
    if (raw === null || raw === '') return EMPTY_PREFS;
    const parsed = JSON.parse(raw) as Partial<TemplateLibraryPrefs>;
    return {
      favoriteIds: dedupeStrings(parsed.favoriteIds),
      recentIds: dedupeStrings(parsed.recentIds).slice(0, MAX_RECENT_TEMPLATE_IDS),
    };
  } catch {
    return EMPTY_PREFS;
  }
}

export function saveTemplatePrefs(prefs: TemplateLibraryPrefs): void {
  if (typeof window === 'undefined' || window.localStorage === undefined) {
    return;
  }
  try {
    window.localStorage.setItem(
      TEMPLATE_PREFS_STORAGE_KEY,
      JSON.stringify({
        favoriteIds: prefs.favoriteIds,
        recentIds: prefs.recentIds.slice(0, MAX_RECENT_TEMPLATE_IDS),
      }),
    );
  } catch {
    // Ignore storage quota or private browsing errors cleanly
  }
}

export function toggleFavoriteId(prefs: TemplateLibraryPrefs, id: string): TemplateLibraryPrefs {
  if (id === '') return prefs;
  const exists = prefs.favoriteIds.includes(id);
  const nextFavorites = exists
    ? prefs.favoriteIds.filter((item) => item !== id)
    : [id, ...prefs.favoriteIds];
  return {
    ...prefs,
    favoriteIds: nextFavorites,
  };
}

export function recordRecentId(prefs: TemplateLibraryPrefs, id: string): TemplateLibraryPrefs {
  if (id === '') return prefs;
  const nextRecent = [id, ...prefs.recentIds.filter((item) => item !== id)].slice(
    0,
    MAX_RECENT_TEMPLATE_IDS,
  );
  return {
    ...prefs,
    recentIds: nextRecent,
  };
}
