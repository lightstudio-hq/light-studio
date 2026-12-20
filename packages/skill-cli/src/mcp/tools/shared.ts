/**
 * `psb mcp` 工具公共契约与共享辅助函数（Wave 1-0 拆分自 `mcp/tools.ts`）。
 *
 * 所有按域工具文件（`tools/*.ts`）只依赖本文件，不反向导入 `../tools.js`，避免循环依赖。
 */

import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  Asset,
  Collection,
  Diagnostic,
  Page,
  PageV2,
  Project,
  ProjectV2,
  Work,
} from '@psb/core-schema';
import { isSupportedLocale, t as i18nT, type Locale } from '@psb/i18n';
import { isProjectRoot } from '@psb/project-io';

import type { GlobalArgs } from '../../args.js';
import { isBlockProject } from '../../block-source.js';
import { cliSourceWriteGate, pendingHistoryGate } from '../../commands/content-shared.js';
import { type CliFailure, preconditionError } from '../../errors.js';
import { withWriteLock } from '../../lock.js';
import { loadBlockContentTolerant, loadLayersTolerant, readBlockProject } from '../../project.js';
import type { CommandContext, CommandOutcome, KernelDeps } from '../../types.js';
import { resolveProductionStyleFamilyRoots } from '../catalog.js';

export interface McpToolAnnotations {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema?: Record<string, unknown>;
  readonly annotations?: McpToolAnnotations;
}

export interface McpTextContent {
  readonly type: 'text';
  readonly text: string;
}

export interface McpImageContent {
  readonly type: 'image';
  readonly data: string;
  readonly mimeType: string;
}

export interface McpResourceLinkContent {
  readonly type: 'resource_link';
  readonly uri: string;
  readonly name?: string;
  readonly description?: string;
  readonly mimeType?: string;
}

export type McpRichContentItem = McpTextContent | McpImageContent | McpResourceLinkContent;

export interface McpToolCallResult {
  readonly content: readonly McpTextContent[];
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
}

export interface McpRuntimeContext {
  readonly root: string;
  readonly quiet: boolean;
  readonly deps: KernelDeps;
  readonly supportsElicitation?: boolean;
  readonly serverMode?: boolean;
  sessionId?: string;
  sessionRoot?: string;
}

export type McpToolHandler = (
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
) => Promise<McpToolCallResult>;

export interface McpToolEntry {
  readonly definition: McpToolDefinition;
  readonly handler: McpToolHandler;
}

export function okResult(data: unknown): McpToolCallResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    isError: false,
  };
}

export function richOkResult(
  content: readonly McpRichContentItem[],
  structuredContent?: unknown,
): McpToolCallResult {
  return {
    content: content as unknown as readonly McpTextContent[],
    isError: false,
    ...(structuredContent === undefined ? {} : { structuredContent }),
  };
}

export function errorResult(message: string, details?: unknown): McpToolCallResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          details === undefined ? { error: message } : { error: message, details },
          null,
          2,
        ),
      },
    ],
    isError: true,
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function resolveRuntimeVendorRoots(deps: KernelDeps): readonly string[] {
  if (deps.runtimeVendorRoots !== undefined && deps.runtimeVendorRoots.length > 0) {
    return deps.runtimeVendorRoots;
  }
  const envDir = deps.env['PSB_RUNTIME_VENDORS'];
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    ...(typeof envDir === 'string' && envDir.trim().length > 0 ? [envDir.trim()] : []),
    // 源码结构：packages/skill-cli/src/mcp/tools -> ../../../../../apps/site-runtime/runtime-vendors
    resolve(moduleDir, '..', '..', '..', '..', '..', 'apps', 'site-runtime', 'runtime-vendors'),
    // 打包结构：resources/kernel/server.mjs -> ../runtime-vendors
    resolve(moduleDir, '..', 'runtime-vendors'),
    // CLI 启动器结构（3 跳）及 4 跳回退
    resolve(moduleDir, '..', '..', '..', 'apps', 'site-runtime', 'runtime-vendors'),
    resolve(moduleDir, '..', '..', '..', '..', 'apps', 'site-runtime', 'runtime-vendors'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) {
      return [dir];
    }
  }
  return [];
}

export function effectiveDeps(deps: KernelDeps): KernelDeps {
  const families = resolveProductionStyleFamilyRoots(deps);
  const vendors = resolveRuntimeVendorRoots(deps);
  return {
    ...deps,
    productionStyleFamilyRoots: families,
    runtimeVendorRoots: vendors,
  };
}

export function isServerMode(ctx: McpRuntimeContext): boolean {
  return ctx.serverMode === true;
}

const WINDOWS_DRIVE_PATH_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’]|file:\/\/\/?)[A-Za-z]:(?:\\|\/(?!\/))[^\r\n"'`,;)}\]：，。、；（）【】「」『』《》“”‘’]*(?:\\|\/)[^\s"'`,;)}\]：，。、；（）【】「」『』《》“”‘’]*|(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’]|file:\/\/\/?)[A-Za-z]:(?:\\|\/(?!\/))[^\s"'`,;)}\]：，。、；（）【】「」『』《》“”‘’]*/gu;
const WINDOWS_UNC_PATH_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’])\\\\[^\s"'`,;)}\]：，。、；（）【】「」『』《》“”‘’]+/gu;
const POSIX_HOST_PATH_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’]|file:\/\/)\/(?:Users|home|var|tmp|etc|opt|srv|root|mnt|app|data|private|usr|Library|Volumes|proc|sys|dev|run|boot|lib|bin|sbin)(?:\/[^\s"'`,;)}\]：，。、；（）【】「」『』《》“”‘’]*)?/gu;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

export function redactHostPath(value: string, ctx: McpRuntimeContext): string {
  if (!isServerMode(ctx) || value === '') {
    return value;
  }

  let redacted = value;
  const rootVariants = new Set<string>();
  const resolvedRoot = resolve(ctx.root);
  for (const candidate of [ctx.root, resolvedRoot]) {
    const trimmed = candidate.replace(/[\\/]+$/u, '');
    if (trimmed.length > 0 && !/^[A-Za-z]:$/u.test(trimmed)) {
      rootVariants.add(trimmed);
      rootVariants.add(trimmed.replaceAll('\\', '/'));
      rootVariants.add(trimmed.replaceAll('/', '\\'));
    }
  }

  const sortedVariants = [...rootVariants].sort((a, b) => b.length - a.length);
  for (const variant of sortedVariants) {
    const flags = process.platform === 'win32' || /^[A-Za-z]:/u.test(variant) ? 'giu' : 'gu';
    const pattern = `(?<=^|[\\s"'\`(=:：，。、；（）【】「」『』《》“”‘’]|file:\\/\\/\\/?)${escapeRegExp(variant)}(?=$|[\\\\/\\s"'\`,;:)}\\]：，。、；（）【】「」『』《》“”‘’])`;
    redacted = redacted.replace(new RegExp(pattern, flags), '.');
  }

  const hostPrefixes = new Set<string>();
  for (const base of [homedir(), tmpdir(), process.cwd()]) {
    const trimmed = base.replace(/[\\/]+$/u, '');
    if (trimmed.length > 2 && !/^[A-Za-z]:$/u.test(trimmed)) {
      hostPrefixes.add(trimmed);
      hostPrefixes.add(trimmed.replaceAll('\\', '/'));
      hostPrefixes.add(trimmed.replaceAll('/', '\\'));
    }
  }
  for (const prefix of [...hostPrefixes].sort((a, b) => b.length - a.length)) {
    const flags = process.platform === 'win32' || /^[A-Za-z]:/u.test(prefix) ? 'giu' : 'gu';
    const pattern = `${escapeRegExp(prefix)}(?:[\\\\/][^\\s"'\`,;)}\\]：，。、；（）【】「」『』《》“”‘’]*)?`;
    redacted = redacted.replace(new RegExp(pattern, flags), '[redacted]');
  }

  redacted = redacted
    .replace(WINDOWS_UNC_PATH_RE, '[redacted]')
    .replace(WINDOWS_DRIVE_PATH_RE, '[redacted]')
    .replace(POSIX_HOST_PATH_RE, '[redacted]');

  return redacted;
}

export function assertNoServerRootOverride(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): McpToolCallResult | null {
  if (!isServerMode(ctx)) {
    return null;
  }
  const raw = args['root'];
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    return errorResult('服务端模式禁止传入 root 路径覆盖');
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '.') {
    return null;
  }
  return errorResult('服务端模式禁止传入 root 路径覆盖');
}

export function targetRootOf(ctx: McpRuntimeContext, args: Record<string, unknown>): string {
  if (isServerMode(ctx)) {
    return ctx.root;
  }
  const raw = args['root'];
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return resolve(ctx.deps.cwd, raw.trim());
  }
  return ctx.root;
}

export function makeGlobalArgs(
  root: string,
  quiet: boolean,
  noCommit = false,
  session?: string,
): GlobalArgs {
  return {
    root,
    waitSeconds: 0,
    noCommit,
    quiet,
    ...(session === undefined || session === '' ? {} : { session }),
  };
}

export function makeCommandContext(root: string, deps: KernelDeps): CommandContext {
  return {
    cwd: root,
    deps: effectiveDeps(deps),
    json: true,
  };
}

export function stripAssetGps(asset: Asset): {
  readonly orientation: 'landscape' | 'portrait' | 'square';
  readonly [key: string]: unknown;
} {
  const orientation =
    asset.width > asset.height ? 'landscape' : asset.height > asset.width ? 'portrait' : 'square';
  return {
    id: asset.id,
    title: asset.title,
    mime: asset.mime,
    width: asset.width,
    height: asset.height,
    orientation,
    originalPath: asset.originalPath,
    importedAt: asset.importedAt,
    text: asset.text,
    ...(asset.locationName === undefined ? {} : { locationName: asset.locationName }),
    exif:
      asset.exif === null
        ? null
        : {
            capturedAt: asset.exif.capturedAt,
            camera: asset.exif.camera,
            lens: asset.exif.lens,
            focalLength: asset.exif.focalLength,
            aperture: asset.exif.aperture,
            shutter: asset.exif.shutter,
            iso: asset.exif.iso,
            readOk: asset.exif.readOk,
          },
    params: asset.params,
  };
}

export async function readSiteSnapshot(root: string): Promise<
  | {
      readonly ok: true;
      readonly kind: 'v2' | 'v1';
      readonly project: ProjectV2 | Project;
      readonly works: readonly Work[];
      readonly pages: readonly (PageV2 | Page)[];
      readonly assets: readonly Asset[];
      readonly collections: readonly Collection[];
      readonly issues: readonly unknown[];
    }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  if (await isBlockProject(root)) {
    const loaded = await loadBlockContentTolerant(root);
    if (!loaded.ok) {
      return { ok: false, failure: loaded.failure };
    }
    return {
      ok: true,
      kind: 'v2',
      project: loaded.value.project,
      works: loaded.value.works,
      pages: loaded.value.pages,
      assets: loaded.value.assets,
      collections: loaded.value.collections,
      issues: loaded.issues,
    };
  }
  const loaded = await loadLayersTolerant(root);
  if (!loaded.ok) {
    return { ok: false, failure: loaded.failure };
  }
  return {
    ok: true,
    kind: 'v1',
    project: loaded.layers.project,
    works: loaded.layers.works,
    pages: loaded.layers.pages,
    assets: loaded.layers.assets,
    collections: loaded.layers.collections,
    issues: loaded.issues,
  };
}

export function formatDiagnosticList(
  diagnostics: readonly Diagnostic[],
  localeRaw: string | undefined,
): readonly Record<string, unknown>[] {
  const locale: Locale =
    localeRaw !== undefined && isSupportedLocale(localeRaw) ? localeRaw : 'zh-CN';
  return diagnostics.map((item) => ({
    code: item.code,
    severity: item.severity,
    target: item.target,
    params: item.params,
    message: i18nT(item.code, item.params, locale),
  }));
}

export function pageAddressesOf(
  addresses: Readonly<Record<string, Readonly<Record<string, string>>>>,
  pageId: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [locale, table] of Object.entries(addresses)) {
    const slug = table[pageId];
    if (slug !== undefined) {
      out[locale] = slug;
    }
  }
  return out;
}

export function extractCheckSummary(outcome: CommandOutcome): Record<string, unknown> {
  if (outcome.kind === 'none' && isRecord(outcome.value)) {
    return {
      passed: true,
      counts: outcome.value['counts'] ?? null,
      writable: outcome.value['writable'] ?? null,
    };
  }
  if (outcome.failure?.errorKind === 'diagnostics') {
    const value = isRecord(outcome.failure.value) ? outcome.failure.value : undefined;
    return {
      passed: false,
      counts: value?.['counts'] ?? null,
      writable: value?.['writable'] ?? null,
      diagnosticCount: (outcome.failure.diagnostics ?? []).length,
    };
  }
  return {
    passed: false,
    error: outcome.failure ?? null,
  };
}

export async function runWithV2WriteLock<T>(
  ctx: McpRuntimeContext,
  root: string,
  fn: (
    deps: KernelDeps,
  ) => Promise<
    { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: unknown }
  >,
  sessionIdOverride?: string,
): Promise<McpToolCallResult> {
  if (!(await isProjectRoot(root))) {
    return errorResult('目标目录不是有效的摄影站点项目（缺少 project.json）', { root });
  }
  const projectDoc = await readBlockProject(root);
  if (!projectDoc.ok) {
    return errorResult('仅支持 v2 板块站点写入操作', projectDoc.failure);
  }
  const deps = effectiveDeps(ctx.deps);
  const boundSessionId =
    ctx.sessionId !== undefined &&
    (ctx.sessionRoot === undefined || resolve(ctx.sessionRoot) === resolve(root))
      ? ctx.sessionId
      : undefined;
  const rawSessionId = sessionIdOverride ?? boundSessionId;
  const effectiveSessionId =
    typeof rawSessionId === 'string' && rawSessionId.trim() !== ''
      ? rawSessionId.trim()
      : undefined;
  const locked = await withWriteLock(
    root,
    {
      appVersion: deps.appVersion,
      ...(effectiveSessionId === undefined ? {} : { sessionId: effectiveSessionId }),
    },
    {
      waitSeconds: 0,
      purpose: 'block-project',
    },
    async () => {
      const sourceGate = await cliSourceWriteGate(root);
      if (sourceGate !== null) {
        return { ok: false as const, failure: sourceGate };
      }
      const pendingGate = await pendingHistoryGate(root);
      if (pendingGate !== null) {
        return { ok: false as const, failure: pendingGate };
      }
      return fn(deps);
    },
  );
  if (!locked.ok) {
    return errorResult(
      '站点当前已被锁定或不可写入，请先在工作台结束只读/编辑锁后再试',
      locked.failure,
    );
  }
  if (!locked.value.ok) {
    return errorResult('操作未通过校验，未写入任何文件', locked.value.failure);
  }
  return okResult(locked.value.value);
}
