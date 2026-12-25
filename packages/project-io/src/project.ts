/**
 * `project.json` 的数据形状与形状校验。
 *
 * 字段唯一真源是 docs/specs/data-model.md §6.4（`zProject`）。本文件不重述字段语义，
 * 只把它落成 TypeScript 类型 + 一个手写校验器：core-schema 落地后这里换成
 * `zProject.safeParse` 的包装，形状不变。
 */

import { ProjectFileError } from './errors.js';

/** 本程序支持的最高 `schemaVersion`（`project.schema_too_new` 的 `supported` 参数）。 */
export const SUPPORTED_SCHEMA_VERSION = 1;

/** ULID：26 字符、Crockford base32（不含 I / L / O / U）。 */
export const ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** 语言标签，BCP-47 子集（`data-model.md` §3 `zLocale`）。 */
export const LOCALE_PATTERN = /^[a-z]{2}(-[A-Z]{2})?$/;

/** 按语言存的一份内容（`data-model.md` §3 `Localized<T>`）。 */
export type Localized<T> = Partial<Record<string, T>>;

/** `project.json` 的 `site` 块。 */
export interface ProjectSite {
  name: string;
  author: string;
  /** 作者原文语言；缺语言的内容回退到它。 */
  sourceLocale: string;
  locales: string[];
  /** 模板预设名，引用 `templates/` 下的目录名。 */
  preset: string;
  favicon: string | null;
  footer: Localized<string>;
  /** 部署子路径：空串或 `/sub`（`zBasePath`，ADR-0016 / D-068）；`project.json` 缺省按空串读。 */
  basePath: string;
}

/** `project.json` 的 `settings` 块。 */
export interface ProjectSettings {
  params: { enabled: boolean };
}

/** `project.json` 的一条导航项。 */
export interface ProjectNavigationItem {
  pageId: string;
  label: Localized<string>;
  order: number;
}

/**
 * `project.json` 的完整形状（`data-model.md` §6.4）。
 *
 * `addresses` 是 `{ [locale]: { [entityId]: slug } }`：一层语言、一层实体 id。
 * **不是**平铺的 slug 池，也不是 `{ [slug]: entityId }`——后者在「同名不同语言」
 * 时无法表达（D-021 允许同名）。
 */
export interface Project {
  schemaVersion: typeof SUPPORTED_SCHEMA_VERSION;
  site: ProjectSite;
  settings: ProjectSettings;
  navigation: ProjectNavigationItem[];
  addresses: Record<string, Record<string, string>>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(path: string, detail: string): never {
  throw new ProjectFileError(path, 'invalid-shape', detail);
}

function requireString(value: unknown, path: string, field: string): string {
  if (typeof value !== 'string') invalid(path, `${field} must be a string`);
  return value;
}

function requireLocalizedString(value: unknown, path: string, field: string): Localized<string> {
  if (!isPlainObject(value)) invalid(path, `${field} must be an object`);
  const out: Localized<string> = {};
  for (const [locale, text] of Object.entries(value)) {
    if (!LOCALE_PATTERN.test(locale)) invalid(path, `${field} has a non-locale key: ${locale}`);
    if (typeof text !== 'string') invalid(path, `${field}.${locale} must be a string`);
    out[locale] = text;
  }
  return out;
}

/**
 * `site.basePath`：缺省按空串（老项目文件不写这个字段）；一旦写了就必须符合 `zBasePath`
 * 的形状——空串，或以 `/` 开头、不以 `/` 结尾的路径段序列（ADR-0016 / D-068）。
 */
const BASE_PATH_PATTERN = /^(?:|(?:\/(?!(?:\.\.?)(?:\/|$))[A-Za-z0-9._~-]+)+)$/;

function parseBasePath(value: unknown, path: string): string {
  if (value === undefined) {
    return '';
  }
  if (typeof value !== 'string' || !BASE_PATH_PATTERN.test(value)) {
    invalid(path, 'site.basePath must be "" or start with "/" and not end with "/"');
  }
  return value;
}

/**
 * 校验 `unknown` 成 `Project`，失败抛 `ProjectFileError(reason: 'invalid-shape')`。
 *
 * 只做「形状」校验。跨字段不变量（I-01～I-12）不在这里判——那是校验器与检查规则的事
 * （`data-model.md` §7 明写「必须由校验器保证，不是 schema 保证」）。
 */
export function parseProjectDocument(value: unknown, path: string): Project {
  if (!isPlainObject(value)) invalid(path, 'project.json must be an object');

  const schemaVersion = value['schemaVersion'];
  if (schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    invalid(path, `schemaVersion must be ${SUPPORTED_SCHEMA_VERSION}`);
  }

  const site = value['site'];
  if (!isPlainObject(site)) invalid(path, 'site must be an object');
  const sourceLocale = requireString(site['sourceLocale'], path, 'site.sourceLocale');
  if (!LOCALE_PATTERN.test(sourceLocale)) invalid(path, 'site.sourceLocale must be a locale tag');

  const locales = site['locales'];
  if (!Array.isArray(locales) || locales.length === 0) {
    invalid(path, 'site.locales must be a non-empty array');
  }
  const parsedLocales: string[] = [];
  for (const [index, locale] of locales.entries()) {
    if (typeof locale !== 'string' || !LOCALE_PATTERN.test(locale)) {
      invalid(path, `site.locales[${String(index)}] must be a locale tag`);
    }
    parsedLocales.push(locale);
  }

  const settings = value['settings'];
  if (!isPlainObject(settings)) invalid(path, 'settings must be an object');
  const params = settings['params'];
  if (!isPlainObject(params)) invalid(path, 'settings.params must be an object');
  if (typeof params['enabled'] !== 'boolean') {
    invalid(path, 'settings.params.enabled must be a boolean');
  }

  const navigation = value['navigation'];
  if (!Array.isArray(navigation)) invalid(path, 'navigation must be an array');
  const parsedNavigation: ProjectNavigationItem[] = [];
  for (const [index, item] of navigation.entries()) {
    if (!isPlainObject(item)) invalid(path, `navigation[${String(index)}] must be an object`);
    const pageId = requireString(item['pageId'], path, `navigation[${String(index)}].pageId`);
    if (!ID_PATTERN.test(pageId)) {
      invalid(path, `navigation[${String(index)}].pageId must be a ULID`);
    }
    const order = item['order'];
    if (typeof order !== 'number' || !Number.isInteger(order)) {
      invalid(path, `navigation[${String(index)}].order must be an integer`);
    }
    parsedNavigation.push({
      pageId,
      label: requireLocalizedString(item['label'], path, `navigation[${String(index)}].label`),
      order,
    });
  }

  const addresses = value['addresses'];
  if (!isPlainObject(addresses)) invalid(path, 'addresses must be an object');
  const parsedAddresses: Record<string, Record<string, string>> = {};
  for (const [locale, pool] of Object.entries(addresses)) {
    if (!LOCALE_PATTERN.test(locale)) invalid(path, `addresses has a non-locale key: ${locale}`);
    if (!isPlainObject(pool)) invalid(path, `addresses.${locale} must be an object`);
    const parsedPool: Record<string, string> = {};
    for (const [entityId, slug] of Object.entries(pool)) {
      if (!ID_PATTERN.test(entityId)) {
        invalid(path, `addresses.${locale} has a non-id key: ${entityId}`);
      }
      if (typeof slug !== 'string')
        invalid(path, `addresses.${locale}.${entityId} must be a string`);
      parsedPool[entityId] = slug;
    }
    parsedAddresses[locale] = parsedPool;
  }

  return {
    schemaVersion: SUPPORTED_SCHEMA_VERSION,
    site: {
      name: requireString(site['name'], path, 'site.name'),
      author: requireString(site['author'], path, 'site.author'),
      sourceLocale,
      locales: parsedLocales,
      preset: requireString(site['preset'], path, 'site.preset'),
      favicon:
        site['favicon'] === null ? null : requireString(site['favicon'], path, 'site.favicon'),
      footer: requireLocalizedString(site['footer'], path, 'site.footer'),
      basePath: parseBasePath(site['basePath'], path),
    },
    settings: { params: { enabled: params['enabled'] } },
    navigation: parsedNavigation,
    addresses: parsedAddresses,
  };
}
