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

export interface McpSessionOwnershipRegistry {
  bind(collabSessionId: string, ownerTokenId: string): void;
  owns(collabSessionId: string, ownerTokenId: string): boolean;
  release(collabSessionId: string): void;
}

export interface McpRuntimeContext {
  readonly root: string;
  readonly quiet: boolean;
  readonly deps: KernelDeps;
  readonly supportsElicitation?: boolean;
  readonly serverMode?: boolean;
  readonly tokenScope?: 'read-only' | 'read-write';
  readonly ownerTokenId?: string;
  readonly sessionOwnership?: McpSessionOwnershipRegistry;
  sessionId?: string;
  sessionRoot?: string;
}

export function redactLockForScope<T extends { readonly sessionId?: string }>(
  lock: T | null,
  ctx: McpRuntimeContext,
): T | Omit<T, 'sessionId'> | null {
  if (lock === null) {
    return null;
  }
  if (isServerMode(ctx) && ctx.tokenScope === 'read-only' && 'sessionId' in lock) {
    const { sessionId: _omitted, ...rest } = lock;
    return rest;
  }
  return lock;
}

export function assertRemoteSessionOwnership(
  ctx: McpRuntimeContext,
  explicitSessionId: string | undefined,
): McpToolCallResult | null {
  if (
    !isServerMode(ctx) ||
    explicitSessionId === undefined ||
    ctx.sessionOwnership === undefined ||
    ctx.ownerTokenId === undefined
  ) {
    return null;
  }
  if (!ctx.sessionOwnership.owns(explicitSessionId, ctx.ownerTokenId)) {
    return errorResult('无权操作其他令牌或未知归属的协作会话', {
      errorKind: 'precondition',
      precondition: { reason: 'session-ownership' },
    });
  }
  return null;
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

export interface ZodIssueLike {
  readonly code: string;
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

export interface ReadableSchemaIssue {
  readonly path: string;
  readonly message: string;
  readonly code: string;
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  id: '编号(id)',
  assetId: '照片编号(assetId)',
  assetIds: '照片编号(assetIds)',
  members: '组照成员(members)',
  coverAssetId: '封面照片(coverAssetId)',
  palette: '色盘(palette)',
  fontPair: '字体搭配(fontPair)',
  radiusTier: '圆角档位(radiusTier)',
  buttonKit: '按钮样式(buttonKit)',
  scalePreset: '字号比例(scalePreset)',
  mediaProtection: '版权保护(mediaProtection)',
  localeSwitcher: '语言切换(localeSwitcher)',
  navigation: '导航(navigation)',
  pageId: '页面编号(pageId)',
  pageKind: '页面类型(pageKind)',
  kind: '类型(kind)',
  title: '标题(title)',
  name: '名称(name)',
  order: '排序(order)',
  url: '网址(url)',
  position: '位置(position)',
  text: '文案(text)',
};

const EXPECTED_TYPE_LABELS: Readonly<Record<string, string>> = {
  string: '文本',
  number: '数字',
  integer: '整数',
  boolean: '布尔值',
  array: '列表',
  object: '对象',
};

function fieldLabelOf(path: readonly PropertyKey[]): string {
  if (path.length === 0) {
    return '根参数';
  }
  const formattedPath = path.map((segment) => String(segment)).join('.');
  const lastKey = String(path[path.length - 1]);
  const mapped = FIELD_LABELS[lastKey];
  if (mapped === undefined) {
    return formattedPath;
  }
  return path.length === 1 ? mapped : `${formattedPath}（${mapped}）`;
}

function extractAllowedValues(issue: ZodIssueLike): string[] {
  const extra = issue as unknown as Record<string, unknown>;
  const raw = Array.isArray(extra['values'])
    ? extra['values']
    : Array.isArray(extra['options'])
      ? extra['options']
      : null;
  if (raw !== null) {
    return raw.map((item) => String(item));
  }
  const match = /expected one of (.+)$/iu.exec(issue.message);
  if (match?.[1] !== undefined) {
    const tokens = [...match[1].matchAll(/"([^"]+)"|'([^']+)'/gu)].map(
      (hit) => hit[1] ?? hit[2] ?? '',
    );
    if (tokens.length > 0) {
      return tokens;
    }
  }
  return [];
}

export function isZodIssueArray(value: unknown): value is readonly ZodIssueLike[] {
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }
  return value.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry['code'] === 'string' &&
      Array.isArray(entry['path']) &&
      typeof entry['message'] === 'string',
  );
}

export function formatZodIssuesForHumans(issues: readonly ZodIssueLike[]): {
  readonly summary: string;
  readonly readableIssues: readonly ReadableSchemaIssue[];
  readonly issues: readonly ZodIssueLike[];
} {
  const readableIssues: ReadableSchemaIssue[] = issues.map((issue) => {
    const path = issue.path.length === 0 ? '' : issue.path.map((seg) => String(seg)).join('.');
    const label = fieldLabelOf(issue.path);
    const extra = issue as unknown as Record<string, unknown>;
    let message: string;

    if (issue.code === 'invalid_value' || issue.code === 'invalid_enum_value') {
      const vals = extractAllowedValues(issue);
      message =
        vals.length > 0
          ? `字段「${label}」取值不受支持，可选值：${vals.join(' / ')}`
          : `字段「${label}」取值不受支持`;
    } else if (issue.code === 'invalid_format' || issue.code === 'invalid_string') {
      const pattern = typeof extra['pattern'] === 'string' ? extra['pattern'] : '';
      const format = typeof extra['format'] === 'string' ? extra['format'] : '';
      if (
        pattern.includes('0-9A-HJKMNP-TV-Z') ||
        pattern.includes('{26}') ||
        issue.message.includes('0-9A-HJKMNP-TV-Z') ||
        issue.message.includes('{26}')
      ) {
        message = `字段「${label}」必须是 26 位有效编号（请直接使用工具返回的真实 ID，勿自行编造）`;
      } else if (format === 'url') {
        message = `字段「${label}」必须是合法网址`;
      } else if (format === 'datetime') {
        message = `字段「${label}」必须是合法日期时间`;
      } else {
        message = `字段「${label}」格式不符合要求`;
      }
    } else if (issue.code === 'invalid_type') {
      const expectedRaw = typeof extra['expected'] === 'string' ? extra['expected'] : '';
      const expectedCn = EXPECTED_TYPE_LABELS[expectedRaw] ?? expectedRaw;
      message =
        expectedCn !== ''
          ? `字段「${label}」类型不正确，需要${expectedCn}`
          : `字段「${label}」类型不正确`;
    } else if (issue.code === 'too_small') {
      const minVal = extra['minimum'];
      const minText =
        typeof minVal === 'number' || typeof minVal === 'bigint' || typeof minVal === 'string'
          ? String(minVal)
          : '';
      message = `字段「${label}」内容过短或数值过小（至少 ${minText}）`;
    } else if (issue.code === 'too_big') {
      const maxVal = extra['maximum'];
      const maxText =
        typeof maxVal === 'number' || typeof maxVal === 'bigint' || typeof maxVal === 'string'
          ? String(maxVal)
          : '';
      message = `字段「${label}」内容过长或数值过大（最多 ${maxText}）`;
    } else if (issue.code === 'unrecognized_keys') {
      const keys = Array.isArray(extra['keys']) ? extra['keys'].map((k) => String(k)) : [];
      message = `包含不支持的多余字段：${keys.join('、')}`;
    } else {
      message = `字段「${label}」未通过校验（${issue.message}）`;
    }

    return { path, message, code: issue.code };
  });

  const shown = readableIssues.slice(0, 3).map((item) => item.message);
  const summary =
    readableIssues.length > 3
      ? `${shown.join('；')} 等共 ${String(readableIssues.length)} 处`
      : shown.join('；');

  return { summary, readableIssues, issues };
}

export function schemaValidationErrorResult(
  title: string,
  issues: readonly ZodIssueLike[],
  extraDetails?: Record<string, unknown>,
): McpToolCallResult {
  const formatted = formatZodIssuesForHumans(issues);
  return errorResult(formatted.summary !== '' ? `${title}：${formatted.summary}` : title, {
    ...(extraDetails ?? {}),
    summary: formatted.summary,
    readableIssues: formatted.readableIssues,
    issues: formatted.issues,
  });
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

export function sameResolvedPath(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function boundSessionIdForRoot(ctx: McpRuntimeContext, root: string): string | undefined {
  if (typeof ctx.sessionId !== 'string') {
    return undefined;
  }
  const sid = ctx.sessionId.trim();
  if (sid === '') {
    return undefined;
  }
  if (ctx.sessionRoot !== undefined && !sameResolvedPath(ctx.sessionRoot, root)) {
    return undefined;
  }
  return sid;
}

export function isServerMode(ctx: McpRuntimeContext): boolean {
  return ctx.serverMode === true;
}

const WINDOWS_DRIVE_PATH_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;]|file:\/\/\/?)[A-Za-z]:(?:\\|\/(?!\/))[^\r\n"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]*(?:\\|\/)[^\s"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]*|(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;]|file:\/\/\/?)[A-Za-z]:(?:\\|\/(?!\/))[^\s"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]*/gu;
const WINDOWS_UNC_PATH_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;])\\\\[^\s"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]+/gu;
const POSIX_HOST_PATH_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;]|file:\/\/)\/(?:Users|home|var|tmp|etc|opt|srv|root|mnt|app|data|private|usr|Library|Volumes|proc|sys|dev|run|boot|lib|lib64|bin|sbin|workspace|workspaces|media|nix|snap|storage|System|Applications)(?:\/[^\s"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]*)?/gu;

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
    const pattern = `(?<=^|[\\s"'\`(=:：，。、；（）【】「」『』《》“”‘’\\[{<,;]|file:\\/\\/\\/?)${escapeRegExp(variant)}(?=$|[\\\\/\\s"'\`,;>:)}\\]：，。、；（）【】「」『』《》“”‘’])`;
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
    const pattern = `${escapeRegExp(prefix)}(?:[\\\\/][^\\s"'\`,;>)}\\]：，。、；（）【】「」『』《》“”‘’]*)?`;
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
  const boundSessionId = boundSessionIdForRoot(ctx, root);
  const rawSessionId = sessionIdOverride ?? boundSessionId;
  const effectiveSessionId =
    typeof rawSessionId === 'string' && rawSessionId.trim() !== ''
      ? rawSessionId.trim()
      : undefined;
  const ownershipError =
    sessionIdOverride !== undefined ? assertRemoteSessionOwnership(ctx, effectiveSessionId) : null;
  if (ownershipError !== null) {
    return ownershipError;
  }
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
    if (isZodIssueArray(locked.value.failure)) {
      return schemaValidationErrorResult(
        '操作未通过参数校验，未写入任何文件',
        locked.value.failure,
      );
    }
    if (isRecord(locked.value.failure) && isZodIssueArray(locked.value.failure['issues'])) {
      return schemaValidationErrorResult(
        '操作未通过参数校验，未写入任何文件',
        locked.value.failure['issues'],
        locked.value.failure,
      );
    }
    return errorResult('操作未通过校验，未写入任何文件', locked.value.failure);
  }
  return okResult(locked.value.value);
}
