/**
 * `checkExportedSite` —— 检查「真正会进 ZIP 的那一份」正式产物（ADR-0090）。
 *
 * 与 `psb export` 共用 `export-artifact.ts` 的正式目录判定、新鲜度重算与清单逐项复核；
 * 在此之上增加成品 HTML 的站内链接与本地图片引用检查。只读：不写 dist、不写项目、
 * 不取锁、不打 zip。结果用独立 finding 载荷表达，不新增诊断 code。
 */
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';

import {
  LATEST_SCHEMA_VERSION,
  isProjectRoot,
  readProjectDocument,
  readSchemaVersion,
} from '@psb/project-io';

import type { GlobalArgs } from '../args.js';
import { isSafeRelativeDistPath, resolveSafeDistFile } from './check.js';
import {
  DIST_DIR,
  envFailure,
  firstManifestEntryMismatch,
  formalLocaleDirectories,
  verifyFormalFreshness,
} from '../export-artifact.js';
import { scanHtmlReferences, type ReferenceFinding } from '../export-references.js';
import { preconditionError, versionError } from '../errors.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

export type ExportSiteFindingKind = ReferenceFinding['kind'] | 'stale' | 'incomplete';

export interface ExportSiteFinding {
  readonly kind: ExportSiteFindingKind;
  /** 具体哪一页（相对语言目录的产物路径；产物级问题写 `dist/<locale>`）。 */
  readonly from: string;
  /** 具体哪个目标（属性原值或产物相对路径）。 */
  readonly target: string;
  readonly detail?: string;
}

export interface ExportSiteArtifact {
  readonly locale: string;
  readonly dir: string;
  readonly buildId: string | null;
  readonly pages: readonly string[];
}

export interface ExportSiteValue {
  readonly status: 'ok' | 'stale' | 'incomplete' | 'issues';
  readonly dist: string;
  readonly artifacts: readonly ExportSiteArtifact[];
  readonly findings: readonly ExportSiteFinding[];
  readonly counts: {
    readonly pages: number;
    readonly checkedReferences: number;
    readonly externalSkipped: number;
    readonly anchorSkipped: number;
    readonly specialSkipped: number;
    readonly problems: number;
  };
  readonly hint?: string;
}

async function collectFiles(dir: string, prefix: string, out: Set<string>): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const name = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) await collectFiles(join(dir, entry.name), name, out);
    else if (entry.isFile()) out.add(name);
  }
}

function manifestPages(manifest: Record<string, unknown>): readonly string[] {
  const pages = manifest['pages'];
  if (!Array.isArray(pages)) return [];
  return pages.flatMap((page) =>
    typeof page === 'object' &&
    page !== null &&
    typeof (page as { path?: unknown }).path === 'string'
      ? [(page as { path: string }).path]
      : [],
  );
}

function manifestBasePath(manifest: Record<string, unknown>): string {
  const site = manifest['site'];
  if (typeof site !== 'object' || site === null) return '';
  const basePath = (site as { basePath?: unknown }).basePath;
  return typeof basePath === 'string' ? basePath : '';
}

/**
 * 检查正式产物。没有正式产物 / 版本不符走失败信封；其余（过期、清单缺件、坏引用）
 * 都以成功信封 + findings 返回，让界面给出准确的「重新生成」指引而不是一句报错。
 */
export async function checkExportedSite(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs },
): Promise<CommandOutcome> {
  const root = input.global.root;
  if (!(await isProjectRoot(root))) return failed(preconditionError('not-a-project', root));
  const found = await readSchemaVersion(root);
  if (found === null) return failed(preconditionError('invalid-state', 'project.json'));
  if (found !== LATEST_SCHEMA_VERSION)
    return failed(versionError({ found, supported: LATEST_SCHEMA_VERSION }));

  const distRoot = join(root, DIST_DIR);
  try {
    const statResult = await stat(distRoot);
    if (!statResult.isDirectory()) return failed(preconditionError('invalid-state', DIST_DIR));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return failed(preconditionError('dist-missing', DIST_DIR));
    return failed(envFailure(error));
  }
  const projectDoc = await readProjectDocument(root);
  const allowedLocales =
    projectDoc.ok && projectDoc.value.kind === 'v2'
      ? projectDoc.value.value.site.locales
      : undefined;
  const formal = await formalLocaleDirectories(distRoot, allowedLocales);
  if (!formal.ok) return failed(formal.failure);
  if (formal.locales.length === 0) return failed(preconditionError('dist-missing', DIST_DIR));

  const files = new Set<string>();
  try {
    await collectFiles(distRoot, '', files);
  } catch (error) {
    return failed(envFailure(error));
  }

  const projectMultiLocale = allowedLocales !== undefined ? allowedLocales.length > 1 : false;
  const isMultiLocale = formal.locales.length > 1 || projectMultiLocale;

  const artifacts: ExportSiteArtifact[] = [];
  const findings: ExportSiteFinding[] = [];
  let checkedReferences = 0;
  let externalSkipped = 0;
  let anchorSkipped = 0;
  let specialSkipped = 0;
  let pages = 0;

  for (const locale of formal.locales) {
    if (!isSafeRelativeDistPath(locale.locale) || locale.locale.includes('/')) {
      findings.push({
        kind: 'incomplete',
        from: DIST_DIR,
        target: locale.locale,
        detail: '语言目录名不合法，已跳过读取',
      });
      continue;
    }
    const localeDir = join(distRoot, locale.locale);
    const localeReal = await realpath(localeDir).catch(() => null);
    const manifest = locale.manifest;
    const manifestPagesList = manifestPages(manifest);
    const buildId = typeof manifest['buildId'] === 'string' ? manifest['buildId'] : null;
    artifacts.push({
      locale: locale.locale,
      dir: `${DIST_DIR}/${locale.locale}`,
      buildId,
      pages: manifestPagesList,
    });
    for (const pagePath of manifestPagesList) {
      const safePath = localeReal === null ? null : await resolveSafeDistFile(localeReal, pagePath);
      if (safePath === null) {
        findings.push({
          kind: 'incomplete',
          from: `${DIST_DIR}/${locale.locale}`,
          target: pagePath,
          detail: '清单声明的页面路径不合法、不存在或越出产物目录',
        });
        continue;
      }
      let html: string;
      try {
        html = await readFile(safePath, 'utf8');
      } catch {
        findings.push({
          kind: 'incomplete',
          from: `${DIST_DIR}/${locale.locale}`,
          target: pagePath,
          detail: '清单声明的页面文件不存在或不可读',
        });
        continue;
      }
      pages += 1;
      const scanned = scanHtmlReferences(html, {
        locale: locale.locale,
        pagePath,
        basePath: manifestBasePath(manifest),
        multiLocale: isMultiLocale,
        files,
      });
      checkedReferences += scanned.checked;
      externalSkipped += scanned.skipped.external;
      anchorSkipped += scanned.skipped.anchor;
      specialSkipped += scanned.skipped.special;
      findings.push(...scanned.findings);
    }
  }

  const freshness = await verifyFormalFreshness(root, ctx, formal.locales);
  if (freshness !== null) {
    if (freshness.errorKind !== 'precondition') {
      return failed(freshness);
    }
    findings.unshift({
      kind: 'stale',
      from: DIST_DIR,
      target: formal.locales.map((entry) => `${DIST_DIR}/${entry.locale}`).join(', '),
      detail:
        '正式发布目录已旧于当前项目（注：「构建预览」只刷新预览，不会更新正式产物），请点第 2 步「发布」后再检查或导出',
    });
  }
  for (const locale of formal.locales) {
    const mismatch = await firstManifestEntryMismatch(
      join(distRoot, locale.locale),
      locale.manifest,
    );
    if (mismatch !== null)
      findings.unshift({
        kind: 'incomplete',
        from: `${DIST_DIR}/${locale.locale}`,
        target: mismatch.path,
        detail: '清单声明的文件缺失或字节不一致，请点第 2 步「发布」重新生成正式产物',
      });
  }

  const hasStale = findings.some((finding) => finding.kind === 'stale');
  const hasIncomplete = findings.some((finding) => finding.kind === 'incomplete');
  const status: ExportSiteValue['status'] =
    findings.length === 0 ? 'ok' : hasIncomplete ? 'incomplete' : hasStale ? 'stale' : 'issues';
  const hint =
    status === 'ok'
      ? undefined
      : hasStale || hasIncomplete
        ? '请点第 2 步「发布」生成最新正式产物，再重新检查（「构建预览」不会更新导出目录）。'
        : '按上表的页面与目标修正后重新构建并复查。';
  return succeeded({
    status,
    dist: DIST_DIR,
    artifacts,
    findings,
    counts: {
      pages,
      checkedReferences,
      externalSkipped,
      anchorSkipped,
      specialSkipped,
      problems: findings.length,
    },
    ...(hint === undefined ? {} : { hint }),
  } satisfies ExportSiteValue);
}
