/**
 * 用户级活跃站点指针与已知站点列表（ADR-0108 / D-309）。
 *
 * 严格边界：
 * - 持久化在用户配置目录（绝不写入站点目录或站点 Git 历史内）：
 *   1. `PSB_USER_POINTER_DIR`
 *   2. `PSB_DESKTOP_USER_DATA`
 *   3. 跨平台用户配置目录（Windows `%APPDATA%\light-studio`、macOS `~/Library/Application Support/light-studio`、
 *      Linux `$XDG_CONFIG_HOME/light-studio` 或 `~/.config/light-studio`）
 * - 使用临时文件 + rename 原子写入，容错读取损坏或缺失文件。
 */

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

import type { ActiveSitePointer, KnownSiteEntry, KnownSitesStore } from './types.js';

export const USER_POINTER_DIR_NAME = 'light-studio';
export const ACTIVE_PROJECT_FILE_NAME = 'active-project.json';
export const KNOWN_SITES_FILE_NAME = 'known-sites.json';
export const USER_POINTER_DIR_ENV = 'PSB_USER_POINTER_DIR';
export const DESKTOP_USER_DATA_ENV = 'PSB_DESKTOP_USER_DATA';

const MAX_KNOWN_SITES = 50;
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_RETRY_MS = 40;
const RENAME_RETRY_LIMIT = 5;

export interface UserPointerOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
  readonly pointerDir?: string;
  readonly now?: () => Date;
}

function nonEmptyEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined {
  const raw = env[key];
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** 解析跨平台用户级指针目录（优先环境变量，绝不落入站点目录）。 */
export function resolveUserPointerDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  homeDir: string = homedir(),
): string {
  const explicitPointer = nonEmptyEnv(env, USER_POINTER_DIR_ENV);
  if (explicitPointer !== undefined) {
    return resolve(explicitPointer);
  }
  const desktopUserData = nonEmptyEnv(env, DESKTOP_USER_DATA_ENV);
  if (desktopUserData !== undefined) {
    return resolve(desktopUserData);
  }
  if (platform === 'win32') {
    const appData = nonEmptyEnv(env, 'APPDATA') ?? join(homeDir, 'AppData', 'Roaming');
    return join(appData, USER_POINTER_DIR_NAME);
  }
  if (platform === 'darwin') {
    return join(homeDir, 'Library', 'Application Support', USER_POINTER_DIR_NAME);
  }
  const xdgConfig = nonEmptyEnv(env, 'XDG_CONFIG_HOME') ?? join(homeDir, '.config');
  return join(xdgConfig, USER_POINTER_DIR_NAME);
}

function pointerDirOf(opts?: UserPointerOptions): string {
  if (opts?.pointerDir !== undefined && opts.pointerDir.trim().length > 0) {
    return resolve(opts.pointerDir);
  }
  return resolveUserPointerDir(opts?.env, opts?.platform, opts?.homeDir);
}

export function activeSitePointerPath(opts?: UserPointerOptions): string {
  return join(pointerDirOf(opts), ACTIVE_PROJECT_FILE_NAME);
}

export function knownSitesFilePath(opts?: UserPointerOptions): string {
  return join(pointerDirOf(opts), KNOWN_SITES_FILE_NAME);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeRootKey(root: string, platform: NodeJS.Platform): string {
  const resolved = resolve(root).replace(/[\\/]+$/u, '');
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (!RETRYABLE_RENAME_CODES.has(code) || attempt >= RENAME_RETRY_LIMIT) {
        throw error;
      }
      await sleep(RENAME_RETRY_MS);
    }
  }
}

async function writeJsonAtomicUnique(target: string, payload: unknown): Promise<void> {
  const dir = dirname(target);
  const nonce = `${String(process.pid)}.${String(Date.now())}.${Math.random().toString(36).slice(2, 8)}`;
  const temp = join(dir, `${basename(target)}.${nonce}.tmp`);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await renameWithRetry(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readJsonSafe(file: string): Promise<unknown> {
  try {
    const raw = await readFile(file, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    return null;
  }
}

export async function readActiveSitePointer(
  opts?: UserPointerOptions,
): Promise<ActiveSitePointer | null> {
  const raw = await readJsonSafe(activeSitePointerPath(opts));
  if (!isPlainObject(raw) || raw['version'] !== 1) {
    return null;
  }
  const root = raw['root'];
  const updatedAt = raw['updatedAt'];
  if (typeof root !== 'string' || root.trim().length === 0 || typeof updatedAt !== 'string') {
    return null;
  }
  const siteName = typeof raw['siteName'] === 'string' ? raw['siteName'] : undefined;
  const updatedByRaw = raw['updatedBy'];
  const updatedBy =
    updatedByRaw === 'studio' || updatedByRaw === 'cli' || updatedByRaw === 'mcp'
      ? updatedByRaw
      : undefined;
  const pidRaw = raw['pid'];
  const pid =
    typeof pidRaw === 'number' && Number.isInteger(pidRaw) && pidRaw > 0 ? pidRaw : undefined;

  return {
    version: 1,
    root: resolve(root),
    ...(siteName === undefined ? {} : { siteName }),
    updatedAt,
    ...(updatedBy === undefined ? {} : { updatedBy }),
    ...(pid === undefined ? {} : { pid }),
  };
}

export async function writeActiveSitePointer(
  pointer: Omit<ActiveSitePointer, 'version' | 'updatedAt'> & { readonly updatedAt?: string },
  opts?: UserPointerOptions,
): Promise<ActiveSitePointer> {
  const now = opts?.now ?? (() => new Date());
  const normalized: ActiveSitePointer = {
    version: 1,
    root: resolve(pointer.root),
    ...(pointer.siteName === undefined ? {} : { siteName: pointer.siteName }),
    updatedAt: pointer.updatedAt ?? now().toISOString(),
    ...(pointer.updatedBy === undefined ? {} : { updatedBy: pointer.updatedBy }),
    ...(pointer.pid === undefined ? {} : { pid: pointer.pid }),
  };
  await writeJsonAtomicUnique(activeSitePointerPath(opts), normalized);
  return normalized;
}

export async function readKnownSites(opts?: UserPointerOptions): Promise<KnownSitesStore> {
  const now = opts?.now ?? (() => new Date());
  const raw = await readJsonSafe(knownSitesFilePath(opts));
  if (!isPlainObject(raw) || raw['version'] !== 1 || !Array.isArray(raw['sites'])) {
    return {
      version: 1,
      sites: [],
      updatedAt: now().toISOString(),
    };
  }
  const sites: KnownSiteEntry[] = [];
  for (const item of raw['sites']) {
    if (!isPlainObject(item)) {
      continue;
    }
    const root = item['root'];
    const siteName = item['siteName'];
    const lastOpenedAt = item['lastOpenedAt'];
    if (
      typeof root !== 'string' ||
      root.trim().length === 0 ||
      typeof siteName !== 'string' ||
      typeof lastOpenedAt !== 'string'
    ) {
      continue;
    }
    const schemaVersion =
      typeof item['schemaVersion'] === 'number' && Number.isInteger(item['schemaVersion'])
        ? item['schemaVersion']
        : undefined;
    sites.push({
      root: resolve(root),
      siteName,
      lastOpenedAt,
      ...(schemaVersion === undefined ? {} : { schemaVersion }),
    });
  }
  const updatedAt = typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : now().toISOString();
  return {
    version: 1,
    sites,
    updatedAt,
  };
}

export async function upsertKnownSite(
  entry: Omit<KnownSiteEntry, 'lastOpenedAt'> & { readonly lastOpenedAt?: string },
  opts?: UserPointerOptions,
): Promise<KnownSitesStore> {
  const now = opts?.now ?? (() => new Date());
  const platform = opts?.platform ?? process.platform;
  const timestamp = entry.lastOpenedAt ?? now().toISOString();
  const normalizedRoot = resolve(entry.root);
  const targetKey = normalizeRootKey(normalizedRoot, platform);

  const existing = await readKnownSites(opts);
  const nextEntry: KnownSiteEntry = {
    root: normalizedRoot,
    siteName: entry.siteName,
    lastOpenedAt: timestamp,
    ...(entry.schemaVersion === undefined ? {} : { schemaVersion: entry.schemaVersion }),
  };

  const filtered = existing.sites.filter(
    (item) => normalizeRootKey(item.root, platform) !== targetKey,
  );
  const sorted = [nextEntry, ...filtered]
    .sort((left, right) => right.lastOpenedAt.localeCompare(left.lastOpenedAt))
    .slice(0, MAX_KNOWN_SITES);

  const store: KnownSitesStore = {
    version: 1,
    sites: sorted,
    updatedAt: timestamp,
  };
  await writeJsonAtomicUnique(knownSitesFilePath(opts), store);
  return store;
}
