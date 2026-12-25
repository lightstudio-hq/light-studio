/**
 * 正式产物的只读判定（ADR-0085 / D-240 与 ADR-0090）。
 *
 * `psb export` 与「检查导出网站」必须认同一份「哪些 dist 目录会进 ZIP、它们是否
 * 新鲜、清单声明的文件是否齐」的事实。这里把原先散在 commands/export.ts 里的三段
 * 只读判定抽成共享内部函数；两者都调用本文件，避免判定口径复制成两份。
 *
 * 本文件不写盘、不取锁、不跑 Git。
 */
import { readdir, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { sha256Hex } from '@psb/media';
import { canonicalJson } from '@psb/project-io';

import { loadBlockSource } from './block-source.js';
import { loadBlockHistory, planBlockLocale } from './commands/block-build.js';
import { resolveSafeDistFile } from './commands/check.js';
import { diagnosticsError, preconditionError, type CliFailure } from './errors.js';
import type { CommandContext } from './types.js';

export const DIST_DIR = 'dist';
export const MANIFEST_FILE = 'site-manifest.json';

/** 五 scope 键集（与 compose 的 SOURCE_FINGERPRINT_SCOPES 同表；这里只校验键名）。 */
export const FINGERPRINT_SCOPES = [
  'content',
  'project',
  'templates',
  'renderer',
  'assets',
] as const;
export type ScopeKey = (typeof FINGERPRINT_SCOPES)[number];

export interface FormalLocale {
  readonly locale: string;
  /** dist 里已通过 production v2 校验的 manifest（新鲜度比对与 previousManifest 输入）。 */
  readonly manifest: {
    readonly sourceFingerprints: Record<ScopeKey, string>;
    readonly [key: string]: unknown;
  };
}

export type FormalLocaleResult =
  | { readonly ok: true; readonly locales: readonly FormalLocale[] }
  | { readonly ok: false; readonly failure: CliFailure };

export function envFailure(error: unknown): CliFailure {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOSPC') return { errorKind: 'env', params: { reason: 'disk-full' } };
  if (code === 'EACCES' || code === 'EPERM')
    return { errorKind: 'env', params: { reason: 'permission-denied' } };
  return {
    errorKind: 'env',
    params: {
      reason: 'io-error',
      ...(error instanceof Error ? { stderrTail: error.message } : {}),
    },
  };
}

/** production v2 manifest 的最小形状验证：五 scope 指纹齐且为字符串才算正式清单。 */
export function productionV2Manifest(value: unknown): FormalLocale['manifest'] | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record['schemaVersion'] !== 2 || record['purpose'] !== 'production') return null;
  const fingerprints = record['sourceFingerprints'];
  if (typeof fingerprints !== 'object' || fingerprints === null || Array.isArray(fingerprints))
    return null;
  for (const scope of FINGERPRINT_SCOPES) {
    if (typeof (fingerprints as Record<string, unknown>)[scope] !== 'string') return null;
  }
  return record as FormalLocale['manifest'];
}

/**
 * 枚举 dist 下的正式语言目录：非点开头一级目录，须含 production v2 清单。
 * 若传入 allowedLocales，则在读盘前按站点当前语言列表过滤，忽略删除语言后遗留的旧目录。
 * 坏 JSON 是 dist 状态异常（invalid-state），无 manifest 的杂目录跳过。
 */
export async function formalLocaleDirectories(
  distRoot: string,
  allowedLocales?: readonly string[],
): Promise<FormalLocaleResult> {
  let entries;
  try {
    entries = await readdir(distRoot, { withFileTypes: true });
  } catch (error) {
    return { ok: false, failure: envFailure(error) };
  }
  const allowSet = allowedLocales === undefined ? null : new Set(allowedLocales);
  const candidates = entries.filter(
    (entry) =>
      entry.isDirectory() &&
      !entry.name.startsWith('.') &&
      (allowSet === null || allowSet.has(entry.name)),
  );
  const accepted: FormalLocale[] = [];
  for (const candidate of candidates) {
    const manifestPath = join(distRoot, candidate.name, MANIFEST_FILE);
    let raw: string;
    try {
      raw = await readFile(manifestPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      return { ok: false, failure: envFailure(error) };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, failure: preconditionError('invalid-state', manifestPath) };
    }
    const manifest = productionV2Manifest(parsed);
    if (manifest === null) continue;
    accepted.push({ locale: candidate.name, manifest });
  }
  return { ok: true, locales: accepted };
}

/**
 * 按清单自己声明的产物条目核对盘面：`pages[].path`、`assets[].files[].path`、
 * `resources[].path` 全部存在，声明了 sha256 的还要字节一致。
 * 返回第一个不一致条目的相对路径；全部一致返回 null。
 */
export async function firstManifestEntryMismatch(
  localeDir: string,
  manifest: FormalLocale['manifest'],
): Promise<{ readonly path: string } | null> {
  const declared: { path: unknown; sha256: unknown }[] = [];
  const collect = (group: unknown) => {
    if (Array.isArray(group)) declared.push(...(group as typeof declared));
  };
  collect(manifest['pages']);
  for (const asset of Array.isArray(manifest['assets']) ? (manifest['assets'] as unknown[]) : []) {
    if (typeof asset === 'object' && asset !== null) collect((asset as { files?: unknown }).files);
  }
  collect(manifest['resources']);
  const localeReal = await realpath(localeDir).catch(() => null);
  if (localeReal === null) {
    return { path: '(产物目录不可读)' };
  }
  for (const entry of declared) {
    if (typeof entry?.path !== 'string' || entry.path === '') return { path: '(清单条目缺 path)' };
    const safePath = await resolveSafeDistFile(localeReal, entry.path);
    if (safePath === null) {
      return { path: entry.path };
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(safePath);
    } catch {
      return { path: entry.path };
    }
    if (typeof entry.sha256 === 'string' && sha256Hex(new Uint8Array(bytes)) !== entry.sha256)
      return { path: entry.path };
  }
  return null;
}

/**
 * 逐 locale 重算五 scope 指纹并与 manifest 比对（与正式构建、导出同一账本口径）。
 * 返回 null = 全部新鲜；否则返回可直接放进错误信封的 CliFailure。
 */
export async function verifyFormalFreshness(
  root: string,
  ctx: CommandContext,
  locales: readonly FormalLocale[],
): Promise<CliFailure | null> {
  const loaded = await loadBlockSource(root, {
    toolVersion: ctx.deps.version,
    ...(ctx.deps.productionStyleFamilyRoots === undefined
      ? {}
      : { productionStyleFamilyRoots: ctx.deps.productionStyleFamilyRoots }),
    ...(ctx.deps.runtimeVendorRoots === undefined
      ? {}
      : { runtimeVendorRoots: ctx.deps.runtimeVendorRoots }),
  });
  if (!loaded.ok) return loaded.failure;
  if (loaded.diagnostics.some((item) => item.severity === 'error'))
    return diagnosticsError(loaded.diagnostics);
  const history = await loadBlockHistory(root);
  for (const formalLocale of locales) {
    const planned = planBlockLocale(ctx, {
      snapshot: loaded.snapshot,
      bundles: loaded.bundles,
      runtimeVendors: loaded.runtimeVendors,
      locale: formalLocale.locale,
      buildId: '01JD8Q2W3X4Y5Z6A7B8C9DEXP0',
      purpose: 'production',
      verifySourceSnapshot: () => Promise.resolve(true),
      previousManifest: formalLocale.manifest as never,
      history,
    });
    if (!planned.ok) return planned.failure;
    if (
      canonicalJson(planned.value.manifest.sourceFingerprints) !==
      canonicalJson(formalLocale.manifest.sourceFingerprints)
    )
      return preconditionError('invalid-state', `${DIST_DIR}/${formalLocale.locale}`);
  }
  return null;
}
