import { useCallback, useState } from 'react';
import type { AssetPickFlagView, AssetRatingView } from '../../data/types.js';

const AUTO_ADVANCE_STORAGE_KEY = 'psb.culling.autoAdvance';

export type CullingPatch =
  { readonly rating: AssetRatingView } | { readonly pickFlag: AssetPickFlagView };

export function isTextInputTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== 'object') {
    return false;
  }
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.tagName !== 'string') {
    return false;
  }
  const tag = el.tagName.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function matchCullingShortcut(event: {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly target?: EventTarget | null;
}): CullingPatch | null {
  if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) {
    return null;
  }
  if (isTextInputTarget(event.target ?? null)) {
    return null;
  }
  switch (event.key) {
    case '0':
      return { rating: 0 };
    case '1':
      return { rating: 1 };
    case '2':
      return { rating: 2 };
    case '3':
      return { rating: 3 };
    case '4':
      return { rating: 4 };
    case '5':
      return { rating: 5 };
    case 'p':
    case 'P':
      return { pickFlag: 'picked' };
    case 'x':
    case 'X':
      return { pickFlag: 'rejected' };
    case 'u':
    case 'U':
      return { pickFlag: 'unflagged' };
    default:
      return null;
  }
}

export function readAutoAdvancePreference(): boolean {
  try {
    return (
      typeof window !== 'undefined' && window.localStorage.getItem(AUTO_ADVANCE_STORAGE_KEY) === '1'
    );
  } catch {
    return false;
  }
}

export function useAutoAdvancePreference(): readonly [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => readAutoAdvancePreference());
  const setAndPersist = useCallback((next: boolean) => {
    setEnabled(next);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(AUTO_ADVANCE_STORAGE_KEY, next ? '1' : '0');
      }
    } catch {
      // 隐私模式或测试环境忽略存储异常
    }
  }, []);
  return [enabled, setAndPersist] as const;
}
