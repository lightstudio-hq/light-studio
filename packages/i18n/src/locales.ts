/**
 * 语言列表、原生显示名与 BCP-47 协商。
 *
 * `Locale` 的形状最终归 core-schema（docs/architecture/packages.md §5.13：
 * `export type { Locale } from '@psb/core-schema'`）；本包因「零运行时依赖」先自持该类型。
 */

/** 缺键回退目标，且必须是 `LOCALES` 的首项（packages.md §5.13）。 */
export const SOURCE_LOCALE = 'zh-CN';

/** 首批支持的界面与诊断语言；首项固定为 `SOURCE_LOCALE`。 */
export const LOCALES = [SOURCE_LOCALE, 'zh-TW', 'en', 'ja'] as const;

export type Locale = (typeof LOCALES)[number];

/** 各语言的原生自称（Autonym），用于语言切换器与无障碍标签。 */
export const LOCALE_NATIVE_NAMES: Readonly<Record<Locale, string>> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
};

/** 判定是否为当前内建目录直接支持的精确语言标识。 */
export function isSupportedLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}

function negotiateSingleLocale(raw: string): Locale | null {
  const normalized = raw.trim().replace(/_/g, '-').toLowerCase();
  if (normalized === '') {
    return null;
  }
  if (
    normalized === 'zh-tw' ||
    normalized === 'zh-hk' ||
    normalized === 'zh-mo' ||
    normalized === 'zh-hant' ||
    normalized.startsWith('zh-hant-')
  ) {
    return 'zh-TW';
  }
  if (
    normalized === 'zh' ||
    normalized === 'zh-cn' ||
    normalized === 'zh-sg' ||
    normalized === 'zh-hans' ||
    normalized.startsWith('zh-hans-') ||
    normalized.startsWith('zh-')
  ) {
    return 'zh-CN';
  }
  if (normalized === 'en' || normalized.startsWith('en-')) {
    return 'en';
  }
  if (normalized === 'ja' || normalized.startsWith('ja-')) {
    return 'ja';
  }
  return null;
}

function isTraditionalZhTag(norm: string): boolean {
  return (
    norm === 'zh-tw' ||
    norm === 'zh-hk' ||
    norm === 'zh-mo' ||
    norm === 'zh-hant' ||
    norm.startsWith('zh-hant-')
  );
}

interface LocalizedEntry {
  readonly normKey: string;
  readonly value: string;
}

function findBcp47CognateMatch(
  entries: readonly LocalizedEntry[],
  rawTag: string,
): string | undefined {
  const normTag = rawTag.trim().replace(/_/g, '-').toLowerCase();
  if (normTag === '') {
    return undefined;
  }

  const exact = entries.find((entry) => entry.normKey === normTag);
  if (exact !== undefined) {
    return exact.value;
  }

  const findByKey = (targetKey: string): LocalizedEntry | undefined =>
    entries.find((entry) => entry.normKey === targetKey);
  const findSorted = (predicate: (normKey: string) => boolean): LocalizedEntry | undefined => {
    const candidates = entries
      .filter((entry) => predicate(entry.normKey))
      .sort((a, b) => a.normKey.localeCompare(b.normKey));
    return candidates[0];
  };

  const canonical = negotiateSingleLocale(normTag);
  if (canonical === 'en') {
    return (
      findByKey('en')?.value ??
      findByKey('en-us')?.value ??
      findSorted((key) => key.startsWith('en-'))?.value
    );
  }
  if (canonical === 'ja') {
    return (
      findByKey('ja')?.value ??
      findByKey('ja-jp')?.value ??
      findSorted((key) => key.startsWith('ja-'))?.value
    );
  }
  if (canonical === 'zh-TW') {
    return (
      findByKey('zh-tw')?.value ??
      findByKey('zh-hant')?.value ??
      findByKey('zh-hant-tw')?.value ??
      findSorted((key) => key.startsWith('zh-hant-'))?.value ??
      findByKey('zh-hk')?.value ??
      findByKey('zh-mo')?.value
    );
  }
  if (canonical === 'zh-CN') {
    return (
      findByKey('zh-cn')?.value ??
      findByKey('zh-hans')?.value ??
      findByKey('zh-hans-cn')?.value ??
      findSorted((key) => key.startsWith('zh-hans-'))?.value ??
      findByKey('zh')?.value ??
      findByKey('zh-sg')?.value ??
      findSorted((key) => key.startsWith('zh-') && !isTraditionalZhTag(key))?.value
    );
  }

  const base = normTag.split('-')[0] ?? normTag;
  if (base !== '' && base !== normTag) {
    const baseHit = findByKey(base);
    if (baseHit !== undefined) {
      return baseHit.value;
    }
  }
  if (base !== '') {
    return findSorted((key) => key.startsWith(`${base}-`))?.value;
  }
  return undefined;
}

export interface PickLocalizedTextOptions {
  /** 内容源语言；目标语言未命中时优先回退到此语言（同样支持 BCP-47 同源回退）。 */
  readonly sourceLocale?: string | undefined;
  /** 允许返回空字符串或纯空白条目（用于“显式留空隐藏”语义），默认 `false`。 */
  readonly allowEmpty?: boolean | undefined;
  /** 返回前是否对非空结果做 `.trim()`，默认 `false`。 */
  readonly trim?: boolean | undefined;
  /** 目标语言与 `sourceLocale` 都未命中时是否回退到第一条可用值，默认 `true`。 */
  readonly fallbackToFirst?: boolean | undefined;
}

/**
 * 从 `Localized<string>` 按 BCP-47 精确键 → 同源语言标签（如 `en` ↔ `en-US`、`ja` ↔ `ja-JP`、
 * `zh-TW` ↔ `zh-Hant*`/`zh-HK`/`zh-MO`、`zh-CN` ↔ `zh-Hans*`/`zh`）→ `sourceLocale` → 首条可用值读取文本。
 */
export function pickLocalizedText(
  value: unknown,
  locale?: string,
  options?: PickLocalizedTextOptions,
): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return '';
  }

  const allowEmpty = options?.allowEmpty === true;
  const trim = options?.trim === true;
  const fallbackToFirst = options?.fallbackToFirst !== false;
  const record = value as Record<string, unknown>;

  const entries: LocalizedEntry[] = [];
  for (const [rawKey, rawVal] of Object.entries(record)) {
    if (typeof rawVal !== 'string') {
      continue;
    }
    if (!allowEmpty && rawVal.trim().length === 0) {
      continue;
    }
    entries.push({
      normKey: rawKey.trim().replace(/_/g, '-').toLowerCase(),
      value: trim ? rawVal.trim() : rawVal,
    });
  }

  if (entries.length === 0) {
    return '';
  }

  if (typeof locale === 'string' && locale.trim() !== '') {
    const exactRaw = locale.trim();
    const rawVal = Object.prototype.hasOwnProperty.call(record, exactRaw)
      ? record[exactRaw]
      : undefined;
    if (typeof rawVal === 'string' && (allowEmpty || rawVal.trim().length > 0)) {
      return trim ? rawVal.trim() : rawVal;
    }
    const cognate = findBcp47CognateMatch(entries, exactRaw);
    if (cognate !== undefined) {
      return cognate;
    }
  }

  if (typeof options?.sourceLocale === 'string' && options.sourceLocale.trim() !== '') {
    const sourceRaw = options.sourceLocale.trim();
    const rawVal = Object.prototype.hasOwnProperty.call(record, sourceRaw)
      ? record[sourceRaw]
      : undefined;
    if (typeof rawVal === 'string' && (allowEmpty || rawVal.trim().length > 0)) {
      return trim ? rawVal.trim() : rawVal;
    }
    const sourceCognate = findBcp47CognateMatch(entries, sourceRaw);
    if (sourceCognate !== undefined) {
      return sourceCognate;
    }
  }

  if (fallbackToFirst) {
    return entries[0]?.value ?? '';
  }
  return '';
}

/**
 * 解析实体多语言标题 / 名称 / 场景补充说明（ADR-0117 / D-318）。
 *
 * 复用 `pickLocalizedText` 的 BCP-47 精确键 → 同源语言标签 → `sourceLocale` 回退链，
 * 禁用首条可用值回退并跳过空串/纯空白条目，未命中时返回必填主值 `primary`。
 */
export function resolveEntityTitle(
  primary: string,
  localized: Readonly<Record<string, string | undefined>> | undefined,
  locale: string,
  sourceLocale?: string,
): string {
  if (localized === undefined) {
    return primary;
  }
  const picked = pickLocalizedText(localized, locale, {
    sourceLocale,
    allowEmpty: false,
    trim: false,
    fallbackToFirst: false,
  });
  return picked.trim().length > 0 ? picked : primary;
}

/**
 * 标准 BCP-47 语言协商（大小写不敏感、`zh-Hant`/`zh-HK`/`zh-MO` → `zh-TW`、`zh`/`zh-Hans`/`zh-CN` → `zh-CN`、`en-*` → `en`、`ja-*` → `ja`）。
 * 支持传入单个语言标签或浏览器优先级列表；未命中时返回 `fallback`（默认 `SOURCE_LOCALE`）。
 */
export function resolveLocale(
  input?: string | readonly string[] | null,
  fallback: Locale = SOURCE_LOCALE,
): Locale {
  if (input === undefined || input === null) {
    return fallback;
  }
  const candidates = typeof input === 'string' ? [input] : input;
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') {
      continue;
    }
    const matched = negotiateSingleLocale(candidate);
    if (matched !== null) {
      return matched;
    }
  }
  return fallback;
}
