import {
  MAX_FOOTER_LINK_LABEL_LENGTH,
  MAX_SITE_FOOTER_LINKS,
  isSafeExternalUrl,
} from '@psb/core-schema';

import type { FooterLinkIconView, FooterLinkItemView } from '../data/types.js';

export interface FooterLinkRowValidation {
  readonly labelMissing: boolean;
  readonly labelTooLong: boolean;
  readonly urlInvalid: boolean;
}

export interface FooterLinksValidation {
  readonly hasError: boolean;
  readonly tooMany: boolean;
  readonly rowErrors: readonly FooterLinkRowValidation[];
}

function cleanLabelRecord(
  raw: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [loc, val] of Object.entries(raw)) {
    if (typeof val === 'string' && val.trim() !== '') {
      cleaned[loc] = val.trim();
    }
  }
  return cleaned;
}

function normalizeIcon(icon: FooterLinkIconView | undefined): FooterLinkIconView {
  return icon === 'police-badge' ? 'police-badge' : 'none';
}

export function cloneFooterLinks(
  items: readonly FooterLinkItemView[] | undefined,
): FooterLinkItemView[] {
  if (items === undefined || items.length === 0) {
    return [];
  }
  return items.map((item) => ({
    label: cleanLabelRecord(item.label),
    url: item.url,
    ...(item.icon === 'police-badge' ? { icon: 'police-badge' as const } : {}),
  }));
}

export function cleanFooterLinksForSave(
  items: readonly FooterLinkItemView[],
): FooterLinkItemView[] {
  return items.map((item) => ({
    label: cleanLabelRecord(item.label),
    url: item.url.trim(),
    ...(item.icon === 'police-badge' ? { icon: 'police-badge' as const } : {}),
  }));
}

export function sameFooterLinks(
  left: readonly FooterLinkItemView[],
  right: readonly FooterLinkItemView[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let idx = 0; idx < left.length; idx += 1) {
    const a = left[idx]!;
    const b = right[idx]!;
    if (a.url.trim() !== b.url.trim()) {
      return false;
    }
    if (normalizeIcon(a.icon) !== normalizeIcon(b.icon)) {
      return false;
    }
    const aLabel = cleanLabelRecord(a.label);
    const bLabel = cleanLabelRecord(b.label);
    const keys = new Set([...Object.keys(aLabel), ...Object.keys(bLabel)]);
    for (const key of keys) {
      if ((aLabel[key] ?? '') !== (bLabel[key] ?? '')) {
        return false;
      }
    }
  }
  return true;
}

export function validateFooterLinks(items: readonly FooterLinkItemView[]): FooterLinksValidation {
  const rowErrors: FooterLinkRowValidation[] = items.map((item) => {
    const values = Object.values(item.label).filter(
      (val): val is string => typeof val === 'string',
    );
    const labelMissing = !values.some((val) => val.trim().length > 0);
    const labelTooLong = values.some((val) => val.trim().length > MAX_FOOTER_LINK_LABEL_LENGTH);
    const urlInvalid = !isSafeExternalUrl(item.url.trim());
    return { labelMissing, labelTooLong, urlInvalid };
  });
  const tooMany = items.length > MAX_SITE_FOOTER_LINKS;
  const hasError =
    tooMany || rowErrors.some((err) => err.labelMissing || err.labelTooLong || err.urlInvalid);
  return { hasError, tooMany, rowErrors };
}
