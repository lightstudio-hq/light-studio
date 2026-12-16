/**
 * `psb mcp` 暴露的 10 项摄影建站工具定义与执行器（ADR-0103 / D-304）。
 *
 * - 5 项只读工具：绝不写盘、绝不取 `.lock`、EXIF 严格剔除 `location` 经纬度字段；
 * - 5 项受控写盘工具：全部复用 `withWriteLock`、`cliSourceWriteGate`、`pendingHistoryGate`、
 *   `@psb/core-schema`、`validateBlockPageDraft` 与 `commitChanges`，绝不绕开既有校验。
 */

import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CollectionSchema,
  PageKindSchema,
  PageV2Schema,
  ProjectV2Schema,
  SITE_BUTTON_KIT_IDS,
  SITE_FONT_PAIR_IDS,
  SITE_PALETTE_IDS,
  SITE_RADIUS_TIER_IDS,
  SITE_SCALE_PRESET_IDS,
  SiteThemeSchema,
  WorkSchema,
  type Asset,
  type BlockInstance,
  type Collection,
  type Diagnostic,
  type Page,
  type PageKind,
  type PageV2,
  type Project,
  type ProjectV2,
  type Work,
} from '@psb/core-schema';
import { isSupportedLocale, t as i18nT, type Locale } from '@psb/i18n';
import {
  ID_PATTERN,
  canonicalJson,
  collectionsFilePath,
  isProjectRoot,
  readLockInfo,
  readPageDocument,
  readProjectDocument,
  writeFrontMatter,
  writeProjectV2,
  writeTextAtomic,
} from '@psb/project-io';

import type { DeployCheckPlatform, GlobalArgs } from '../args.js';
import { DEPLOY_CHECK_PLATFORMS } from '../args.js';
import { isBlockProject } from '../block-source.js';
import { runBuild } from '../commands/build.js';
import { runCheck } from '../commands/check.js';
import {
  cliSourceWriteGate,
  commitChanges,
  ioFailureOf,
  pendingHistoryGate,
} from '../commands/content-shared.js';
import { DEFAULT_LIVE_PROBE_TIMEOUT_MS, runDeployCheck } from '../commands/deploy-check.js';
import { runExport } from '../commands/export.js';
import { runPublish } from '../commands/publish.js';
import {
  DEPLOY_PLATFORMS,
  DEPLOY_VERIFY_STATUSES,
  isDeployPlatform,
  isDeployVerifyStatus,
  readDeployLedger,
  recordDeployLedgerEntry,
  type RecordDeployEntryInput,
} from '../deploy-ledger.js';
import { type CliFailure, preconditionError } from '../errors.js';
import { toLockSnapshot, withWriteLock } from '../lock.js';
import { validateBlockPageDraft } from '../page-draft.js';
import {
  loadBlockContent,
  loadBlockContentTolerant,
  loadLayersTolerant,
  readBlockProject,
} from '../project.js';
import type { CommandContext, CommandOutcome, KernelDeps } from '../types.js';
import {
  type CatalogBlockSummary,
  loadAllCatalogSummaries,
  resolveProductionStyleFamilyRoots,
  searchBlocksCatalog,
} from './catalog.js';

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface McpToolCallResult {
  readonly content: readonly { readonly type: 'text'; readonly text: string }[];
  readonly isError?: boolean;
}

export interface McpRuntimeContext {
  readonly root: string;
  readonly quiet: boolean;
  readonly deps: KernelDeps;
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'psb_site_overview',
    description:
      '只读获取当前摄影站点的完整概览：站点名称、作者、语言列表、风格族与主题 5 项、页面清单、合集结构、作品/素材数量、锁状态与最新只读检查摘要。',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: '可选：覆盖当前站点根目录绝对路径。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_list_assets_and_works',
    description:
      '只读列出站内已导入照片素材（含宽高原尺寸、画幅方向、相机参数与不含任何 GPS 坐标的 EXIF 摘要）以及单图/组照作品目录和归属关系。',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
        kind: {
          type: 'string',
          enum: ['all', 'single', 'series', 'unassigned'],
          description: '按作品形态过滤，unassigned 表示尚未做成作品的照片素材。',
        },
        orientation: {
          type: 'string',
          enum: ['all', 'landscape', 'portrait', 'square'],
          description: '按照片画幅方向过滤。',
        },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_list_pages_and_collections',
    description:
      '只读列出站内全部页面（含 v2 页面已挂载的板块列表与各语言地址）、顶部导航顺序以及完整合集层级树。',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_search_blocks_catalog',
    description:
      '搜索官方风格族（swiss-editorial / soft-minimal 共 597 块）与站点私有自定义板块（blocks/），返回适用页面类型、变体清单、默认参数与内容输入槽说明。',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
        query: { type: 'string', description: '按名称、说明或 id 关键词搜索。' },
        pageKind: {
          type: 'string',
          enum: ['home', 'gallery', 'about', 'detail-preset', 'custom'],
          description: '按适用的页面类型过滤。',
        },
        category: { type: 'string', description: '按板块品类过滤（如 hero、gallery、about）。' },
        familyId: {
          type: 'string',
          description: '按风格族过滤（swiss-editorial / soft-minimal）。',
        },
        origin: { type: 'string', enum: ['all', 'design', 'project'] },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_run_check',
    description:
      '执行只读全站检查（save 日常保存级或 publish 发布前严格级），不写盘不取锁，返回人类可读的问题摘要、诊断 code 与可写状态。',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
        level: { type: 'string', enum: ['save', 'publish'], default: 'save' },
        locale: { type: 'string', description: '返回诊断解释的语言（zh-CN / zh-TW / en / ja）。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_create_work',
    description:
      '从已导入的照片素材创建单图作品（1 张）或组照作品（多张），支持填写标题、多语文案、正文并可选归入指定合集，严格复用项目锁与 Git 提交。',
    inputSchema: {
      type: 'object',
      required: ['assetIds'],
      properties: {
        root: { type: 'string' },
        assetIds: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: '已导入的素材 ULID 列表；1 张建单图，2 张及以上建组照。',
        },
        title: { type: 'string', description: '作品标题（建议 20 字以内）。' },
        collectionId: { type: 'string', description: '可选：创建后自动加入该合集 ULID。' },
        coverAssetId: { type: 'string', nullable: true, description: '可选：组照封面素材 ULID。' },
        text: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: '可选：按语言键（如 zh-CN / en）填写的作品说明文案。',
        },
        body: { type: 'string', description: '可选：Markdown 正文。' },
        noCommit: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_manage_collection',
    description:
      '创建合集、重命名合集，或调整合集内的作品成员归属与顺序，严格校验树形无环与 schema 后原子落盘提交。',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        root: { type: 'string' },
        action: {
          type: 'string',
          enum: ['create', 'rename', 'set_works', 'add_works', 'remove_works'],
        },
        collectionId: { type: 'string', description: '除 create 外必填的合集 ULID。' },
        name: { type: 'string', description: 'create / rename 时的合集名称。' },
        parentId: {
          type: 'string',
          nullable: true,
          description: 'create 时的父合集 ULID（根为 null）。',
        },
        workIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'set_works / add_works / remove_works 或 create 初始成员的作品 ULID 列表。',
        },
        noCommit: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_update_page_blocks',
    description:
      '向指定 v2 页面追加、整页替换、局部替换、重排或移除板块；支持传入简写 official blockId 自动补齐版本/变体/默认参数，落盘前必过 PageV2Schema 与板块草稿校验。',
    inputSchema: {
      type: 'object',
      required: ['pageId', 'operation'],
      properties: {
        root: { type: 'string' },
        pageId: { type: 'string', description: '目标页面的 26 位 ULID。' },
        operation: {
          type: 'string',
          enum: ['append', 'replace_all', 'replace_at', 'reorder', 'remove'],
        },
        blocks: {
          type: 'array',
          items: { type: 'object' },
          description: 'append / replace_all / replace_at 时提供的板块配置数组。',
        },
        index: {
          type: 'integer',
          minimum: 0,
          description: 'replace_at 或按序号 remove 时的 0 起下标。',
        },
        instanceId: { type: 'string', description: 'remove 时指定移除的板块 instanceId。' },
        orderedInstanceIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'reorder 时提供的完整 instanceId 新顺序。',
        },
        pageHeading: { type: 'string', enum: ['auto', 'show', 'hide'] },
        noCommit: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_update_site_theme',
    description:
      '更新 v2 站点的全站 5 项视觉主题配置：palette（色盘）、fontPair（字体搭配）、radiusTier（圆角档位）、buttonKit（按钮套件）、scalePreset（字号比例）。',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
        palette: { type: 'string', enum: [...SITE_PALETTE_IDS] },
        fontPair: { type: 'string', enum: [...SITE_FONT_PAIR_IDS] },
        radiusTier: { type: 'string', enum: [...SITE_RADIUS_TIER_IDS] },
        buttonKit: { type: 'string', enum: [...SITE_BUTTON_KIT_IDS] },
        scalePreset: { type: 'string', enum: [...SITE_SCALE_PRESET_IDS] },
        noCommit: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_build_or_publish',
    description:
      '执行本地预览构建（preview）、正式静态构建（build）、安全发布（publish）或导出静态网站压缩包（export），全面复用原有锁、检查与指纹新鲜度校验链。',
    inputSchema: {
      type: 'object',
      required: ['mode'],
      properties: {
        root: { type: 'string' },
        mode: { type: 'string', enum: ['preview', 'build', 'publish', 'export'] },
        locales: { type: 'array', items: { type: 'string' } },
        allowPartial: { type: 'boolean', default: false },
        outZipPath: {
          type: 'string',
          description: 'mode=export 时必填的输出 .zip 路径（不可覆盖已存在文件）。',
        },
        noCommit: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_deploy_check',
    description:
      '只读执行上线前本地产物检查（1,000 文件 Cloudflare 网页拖拽门限、25 MiB 单文件限制、_headers 规则与 basePath 对齐）或上线后公网网址无缓存巡检，不写盘不取锁。',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
        platform: {
          type: 'string',
          enum: [...DEPLOY_CHECK_PLATFORMS],
          default: 'generic',
          description:
            '目标托管平台（generic / cloudflare-pages / github-pages / alibaba-oss / tencent-cos）。',
        },
        url: {
          type: 'string',
          description:
            '可选：已上线公网网址（http/https，不含账号密码）；填写后会拉取首页、语言入口与样图响应头。',
        },
        basePath: {
          type: 'string',
          description: '可选：预期子路径（如 /portfolio-demo），用来核对产物配置是否一致。',
        },
        timeoutMs: {
          type: 'integer',
          minimum: 1000,
          maximum: 60000,
          default: 10000,
          description: '可选：单次公网请求超时毫秒数（1000–60000）。',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_get_deployments',
    description:
      '只读读取站点本地无密钥「上线档案单」（.studio/deployments.json），返回最近一次发布记录（latest）与最多 10 条历史记录。',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'psb_record_deployment',
    description:
      '向站点本地 .studio/deployments.json 写入一条无密钥发版记录（平台、公网网址、自定义域名、basePath、公开项目名/桶名、版本标签与体检结果）；严格拒绝任何疑似令牌或密码文本。',
    inputSchema: {
      type: 'object',
      required: ['platform', 'url', 'projectOrBucket'],
      properties: {
        root: { type: 'string' },
        platform: { type: 'string', enum: [...DEPLOY_PLATFORMS] },
        url: { type: 'string', description: '公开访问网址（http/https，不含用户名密码）。' },
        customDomain: {
          type: 'string',
          description: '可选：绑定的自定义域名（仅域名，如 photos.example.com）。',
        },
        basePath: {
          type: 'string',
          description: '可选：发布子路径（根站传 ""，子路径传 "/repo"）。',
        },
        projectOrBucket: { type: 'string', description: '公开项目名、owner/repo 或存储桶名称。' },
        editionTag: { type: 'string', description: '可选：版本标记（例如 v1.0 / v1.1）。' },
        verifyStatus: {
          type: 'string',
          enum: [...DEPLOY_VERIFY_STATUSES],
          default: 'unverified',
        },
        filesCount: { type: 'integer', minimum: 0 },
        note: { type: 'string', description: '可选：简要人话备注（如是否已完成增删同步）。' },
      },
      additionalProperties: false,
    },
  },
];

function okResult(data: unknown): McpToolCallResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    isError: false,
  };
}

function errorResult(message: string, details?: unknown): McpToolCallResult {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveRuntimeVendorRoots(deps: KernelDeps): readonly string[] {
  if (deps.runtimeVendorRoots !== undefined && deps.runtimeVendorRoots.length > 0) {
    return deps.runtimeVendorRoots;
  }
  const envDir = deps.env['PSB_RUNTIME_VENDORS'];
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    ...(typeof envDir === 'string' && envDir.trim().length > 0 ? [envDir.trim()] : []),
    resolve(moduleDir, '..', '..', '..', '..', 'apps', 'site-runtime', 'runtime-vendors'),
    resolve(moduleDir, '..', 'runtime-vendors'),
    resolve(moduleDir, '..', '..', '..', 'apps', 'site-runtime', 'runtime-vendors'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) {
      return [dir];
    }
  }
  return [];
}

function effectiveDeps(deps: KernelDeps): KernelDeps {
  const families = resolveProductionStyleFamilyRoots(deps);
  const vendors = resolveRuntimeVendorRoots(deps);
  return {
    ...deps,
    productionStyleFamilyRoots: families,
    runtimeVendorRoots: vendors,
  };
}

function targetRootOf(ctx: McpRuntimeContext, args: Record<string, unknown>): string {
  const raw = args['root'];
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return resolve(ctx.deps.cwd, raw.trim());
  }
  return ctx.root;
}

function makeGlobalArgs(root: string, quiet: boolean, noCommit = false): GlobalArgs {
  return {
    root,
    waitSeconds: 0,
    noCommit,
    quiet,
  };
}

function makeCommandContext(root: string, deps: KernelDeps): CommandContext {
  return {
    cwd: root,
    deps: effectiveDeps(deps),
    json: true,
  };
}

function stripAssetGps(asset: Asset): {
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

async function readSiteSnapshot(root: string): Promise<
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

function formatDiagnosticList(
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

function pageAddressesOf(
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

async function handleSiteOverview(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取站点项目', snap.failure);
  }
  const lockInfo = await readLockInfo(root);
  const cmdCtx = makeCommandContext(root, ctx.deps);
  const checkOutcome = await runCheck(cmdCtx, {
    global: makeGlobalArgs(root, true),
    check: { levels: ['save', 'relation', 'source'], only: [], assertWritable: false },
  });

  const checkSummary = extractCheckSummary(checkOutcome);
  const project = snap.project;

  return okResult({
    root,
    schemaVersion: project.schemaVersion,
    kind: snap.kind,
    site: project.site,
    settings: project.settings,
    counts: {
      assets: snap.assets.length,
      works: snap.works.length,
      collections: snap.collections.length,
      pages: snap.pages.length,
    },
    pages: snap.pages.map((page) => ({
      id: page.id,
      kind: page.kind,
      title: page.title,
      inNavigation: project.navigation.some((item) => item.pageId === page.id),
      withdrawn: page.withdrawn,
      blockCount: 'layout' in page ? page.layout.blocks.length : page.modules.length,
      addresses: pageAddressesOf(project.addresses, page.id),
    })),
    collections: snap.collections.map((col) => ({
      id: col.id,
      name: col.name,
      parentId: col.parentId,
      workCount: col.workIds.length,
      withdrawn: col.withdrawn,
    })),
    lock: lockInfo.ok && lockInfo.value !== null ? toLockSnapshot(lockInfo.value) : null,
    readIssues: snap.issues,
    checkSummary,
  });
}

function extractCheckSummary(outcome: CommandOutcome): Record<string, unknown> {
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

async function handleListAssetsAndWorks(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取站点素材与作品', snap.failure);
  }

  const kindFilter = typeof args['kind'] === 'string' ? args['kind'] : 'all';
  const orientationFilter = typeof args['orientation'] === 'string' ? args['orientation'] : 'all';
  const limit =
    typeof args['limit'] === 'number' && Number.isInteger(args['limit'])
      ? Math.min(Math.max(1, args['limit']), 500)
      : 200;

  const usageMap = new Map<string, { singleWorkId: string | null; seriesWorkIds: string[] }>();
  for (const work of snap.works) {
    if (work.kind === 'single') {
      const current = usageMap.get(work.assetId) ?? { singleWorkId: null, seriesWorkIds: [] };
      if (current.singleWorkId === null) {
        current.singleWorkId = work.id;
      }
      usageMap.set(work.assetId, current);
    } else {
      for (const memberId of work.members) {
        const current = usageMap.get(memberId) ?? { singleWorkId: null, seriesWorkIds: [] };
        current.seriesWorkIds.push(work.id);
        usageMap.set(memberId, current);
      }
    }
  }

  const assetItems = snap.assets
    .map((asset) => {
      const clean = stripAssetGps(asset);
      const usage = usageMap.get(asset.id) ?? { singleWorkId: null, seriesWorkIds: [] };
      return {
        ...clean,
        usage,
      };
    })
    .filter((asset) => {
      if (orientationFilter !== 'all' && asset['orientation'] !== orientationFilter) {
        return false;
      }
      if (kindFilter === 'unassigned') {
        const u = asset.usage;
        return u.singleWorkId === null && u.seriesWorkIds.length === 0;
      }
      return true;
    })
    .slice(0, limit);

  const workCollections = new Map<string, string[]>();
  for (const col of snap.collections) {
    for (const workId of col.workIds) {
      const list = workCollections.get(workId) ?? [];
      list.push(col.id);
      workCollections.set(workId, list);
    }
  }

  const workItems = snap.works
    .filter((work) => {
      if (kindFilter === 'single' || kindFilter === 'series') {
        return work.kind === kindFilter;
      }
      return kindFilter !== 'unassigned';
    })
    .map((work) => ({
      id: work.id,
      kind: work.kind,
      title: work.title,
      text: work.text,
      withdrawn: work.withdrawn,
      createdAt: work.createdAt,
      collectionIds: workCollections.get(work.id) ?? [],
      ...(work.kind === 'single'
        ? { assetId: work.assetId }
        : {
            members: work.members,
            memberCount: work.members.length,
            coverAssetId: work.coverAssetId,
          }),
    }))
    .slice(0, limit);

  return okResult({
    root,
    totalAssets: snap.assets.length,
    totalWorks: snap.works.length,
    assets: assetItems,
    works: workItems,
  });
}

async function handleListPagesAndCollections(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取页面与合集结构', snap.failure);
  }
  const project = snap.project;

  const pages = snap.pages.map((page) => ({
    id: page.id,
    kind: page.kind,
    title: page.title,
    intro: page.intro,
    parentId: page.parentId,
    order: page.order,
    inNavigation: project.navigation.some((item) => item.pageId === page.id),
    withdrawn: page.withdrawn,
    addresses: pageAddressesOf(project.addresses, page.id),
    ...('layout' in page
      ? {
          layoutMode: page.layout.mode,
          pageHeading: page.layout.pageHeading ?? 'auto',
          blocks: page.layout.blocks.map((block, index) => ({
            index,
            instanceId: block.instanceId,
            source: block.source,
            blockId: block.blockId,
            blockVersion: block.blockVersion,
            variantId: block.variantId,
            ...('family' in block && block.family !== undefined ? { family: block.family } : {}),
            bindingKeys: Object.keys(block.bindings),
          })),
        }
      : { modules: page.modules }),
  }));

  return okResult({
    root,
    navigation: project.navigation,
    addresses: project.addresses,
    pages,
    collections: snap.collections,
  });
}

async function handleSearchBlocksCatalog(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  let pageKind: PageKind | undefined;
  if (args['pageKind'] !== undefined) {
    const parsed = PageKindSchema.safeParse(args['pageKind']);
    if (!parsed.success) {
      return errorResult(`无效的 pageKind：${JSON.stringify(args['pageKind'])}`);
    }
    pageKind = parsed.data;
  }

  const originRaw = args['origin'];
  const origin =
    originRaw === 'design' || originRaw === 'project' || originRaw === 'all' ? originRaw : 'all';

  const result = await searchBlocksCatalog({
    root,
    deps: effectiveDeps(ctx.deps),
    ...(typeof args['query'] === 'string' ? { query: args['query'] } : {}),
    ...(pageKind === undefined ? {} : { pageKind }),
    ...(typeof args['category'] === 'string' ? { category: args['category'] } : {}),
    ...(typeof args['familyId'] === 'string' ? { familyId: args['familyId'] } : {}),
    origin,
    ...(typeof args['limit'] === 'number' ? { limit: args['limit'] } : {}),
  });

  return okResult(result);
}

async function handleRunCheck(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const level = args['level'] === 'publish' ? 'publish' : 'save';
  const locale = typeof args['locale'] === 'string' ? args['locale'] : 'zh-CN';
  const cmdCtx = makeCommandContext(root, ctx.deps);
  const outcome = await runCheck(cmdCtx, {
    global: makeGlobalArgs(root, true),
    check: {
      levels: level === 'publish' ? ['publish'] : ['save', 'relation', 'source'],
      only: [],
      assertWritable: false,
    },
  });

  if (outcome.kind === 'none' && isRecord(outcome.value)) {
    const diagnostics = (outcome.value['diagnostics'] as readonly Diagnostic[] | undefined) ?? [];
    return okResult({
      passed: true,
      level: outcome.value['level'],
      counts: outcome.value['counts'],
      writable: outcome.value['writable'],
      artifactPresent: outcome.value['artifactPresent'],
      diagnostics: formatDiagnosticList(diagnostics, locale),
    });
  }

  if (outcome.failure?.errorKind === 'diagnostics') {
    const value = isRecord(outcome.failure.value) ? outcome.failure.value : undefined;
    return okResult({
      passed: false,
      level: value?.['level'] ?? [level],
      counts: value?.['counts'] ?? null,
      writable: value?.['writable'] ?? null,
      artifactPresent: value?.['artifactPresent'] ?? null,
      diagnostics: formatDiagnosticList(outcome.failure.diagnostics ?? [], locale),
    });
  }

  return errorResult('运行检查失败', outcome.failure);
}

async function runWithV2WriteLock<T>(
  ctx: McpRuntimeContext,
  root: string,
  fn: (
    deps: KernelDeps,
  ) => Promise<
    { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: unknown }
  >,
): Promise<McpToolCallResult> {
  if (!(await isProjectRoot(root))) {
    return errorResult('目标目录不是有效的摄影站点项目（缺少 project.json）', { root });
  }
  const projectDoc = await readBlockProject(root);
  if (!projectDoc.ok) {
    return errorResult('仅支持 v2 板块站点写入操作', projectDoc.failure);
  }
  const deps = effectiveDeps(ctx.deps);
  const locked = await withWriteLock(
    root,
    { appVersion: deps.appVersion },
    { waitSeconds: 0, purpose: 'block-project' },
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

async function handleCreateWork(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const rawAssets = args['assetIds'];
  if (
    !Array.isArray(rawAssets) ||
    rawAssets.length === 0 ||
    !rawAssets.every((id) => typeof id === 'string')
  ) {
    return errorResult('assetIds 必须是非空的素材 ULID 数组');
  }
  const assetIds = rawAssets;
  const title =
    typeof args['title'] === 'string' && args['title'].trim().length > 0
      ? args['title'].trim()
      : '未命名作品';
  const collectionId = typeof args['collectionId'] === 'string' ? args['collectionId'] : undefined;
  const coverAssetId =
    args['coverAssetId'] === null || typeof args['coverAssetId'] === 'string'
      ? args['coverAssetId']
      : null;
  const body = typeof args['body'] === 'string' ? args['body'] : '';
  const noCommit = args['noCommit'] === true;

  let textMap: Record<string, string> = {};
  if (args['text'] !== undefined) {
    if (
      !isRecord(args['text']) ||
      !Object.values(args['text']).every((v) => typeof v === 'string')
    ) {
      return errorResult('text 必须是 { 语言代码: 文案 } 字符串映射');
    }
    textMap = args['text'] as Record<string, string>;
  }

  return runWithV2WriteLock(ctx, root, async (deps) => {
    const loaded = await loadBlockContent(root, { includePages: false });
    if (!loaded.ok) {
      return { ok: false, failure: loaded.failure };
    }
    const knownAssets = new Set(loaded.value.assets.map((asset) => asset.id));
    const missingAssets = assetIds.filter((id) => !knownAssets.has(id));
    if (missingAssets.length > 0) {
      return { ok: false, failure: { reason: 'assets-not-found', missingAssets } };
    }
    if (coverAssetId !== null && !assetIds.includes(coverAssetId)) {
      return { ok: false, failure: { reason: 'cover-not-in-members', coverAssetId } };
    }
    if (
      collectionId !== undefined &&
      !loaded.value.collections.some((c) => c.id === collectionId)
    ) {
      return { ok: false, failure: { reason: 'collection-not-found', collectionId } };
    }

    const id = deps.newId();
    const candidate: Work =
      assetIds.length === 1
        ? {
            id,
            kind: 'single',
            title,
            text: textMap,
            customFields: [],
            createdAt: deps.now().toISOString(),
            withdrawn: false,
            assetId: assetIds[0]!,
          }
        : {
            id,
            kind: 'series',
            title,
            text: textMap,
            customFields: [],
            createdAt: deps.now().toISOString(),
            withdrawn: false,
            members: [...assetIds],
            coverAssetId,
            sceneNotes: {},
          };

    const parsed = WorkSchema.safeParse(candidate);
    if (!parsed.success) {
      return { ok: false, failure: parsed.error.issues };
    }

    const workRelative = `content/works/${id}.md`;
    const workPath = join(root, ...workRelative.split('/'));
    try {
      await writeTextAtomic(workPath, writeFrontMatter(parsed.data, body));
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const touchedPaths = [workRelative];
    if (collectionId !== undefined) {
      const nextCollections = loaded.value.collections.map((entry) =>
        entry.id === collectionId
          ? {
              ...entry,
              workIds: entry.workIds.includes(id) ? entry.workIds : [...entry.workIds, id],
            }
          : entry,
      );
      try {
        await writeTextAtomic(collectionsFilePath(root), canonicalJson(nextCollections));
        touchedPaths.push('content/collections.json');
      } catch (error) {
        await rm(workPath, { force: true }).catch(() => undefined);
        return { ok: false, failure: ioFailureOf(error) };
      }
    }

    const committed = await commitChanges({
      root,
      command: 'content work create',
      summary: id,
      details: {
        kind: parsed.data.kind,
        assets: assetIds.join(','),
        ...(collectionId === undefined ? {} : { collection: collectionId }),
      },
      paths: touchedPaths,
      noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }

    return {
      ok: true,
      value: {
        id,
        kind: parsed.data.kind,
        title: parsed.data.title,
        path: workRelative,
        ...(collectionId === undefined ? {} : { collectionId }),
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

function wouldCreateCollectionCycle(
  collections: readonly Collection[],
  collectionId: string,
  nextParentId: string | null,
): boolean {
  let cursor = nextParentId;
  const visited = new Set<string>([collectionId]);
  while (cursor !== null) {
    if (visited.has(cursor)) {
      return true;
    }
    visited.add(cursor);
    cursor = collections.find((entry) => entry.id === cursor)?.parentId ?? null;
  }
  return false;
}

async function handleManageCollection(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const action = args['action'];
  if (
    action !== 'create' &&
    action !== 'rename' &&
    action !== 'set_works' &&
    action !== 'add_works' &&
    action !== 'remove_works'
  ) {
    return errorResult('action 必须是 create | rename | set_works | add_works | remove_works');
  }
  const collectionId = typeof args['collectionId'] === 'string' ? args['collectionId'] : undefined;
  const name = typeof args['name'] === 'string' ? args['name'].trim() : undefined;
  const parentId =
    args['parentId'] === null
      ? null
      : typeof args['parentId'] === 'string'
        ? args['parentId']
        : undefined;
  const workIds = Array.isArray(args['workIds'])
    ? args['workIds'].filter((item): item is string => typeof item === 'string')
    : undefined;
  const noCommit = args['noCommit'] === true;

  if (action !== 'create' && collectionId === undefined) {
    return errorResult(`${action} 操作必须提供 collectionId`);
  }

  return runWithV2WriteLock(ctx, root, async (deps) => {
    const loaded = await loadBlockContent(root, { includePages: false });
    if (!loaded.ok) {
      return { ok: false, failure: loaded.failure };
    }
    const knownWorks = new Set(loaded.value.works.map((work) => work.id));
    if (workIds !== undefined) {
      const missingWorks = workIds.filter((id) => !knownWorks.has(id));
      if (missingWorks.length > 0) {
        return { ok: false, failure: { reason: 'works-not-found', missingWorks } };
      }
    }

    const current = [...loaded.value.collections];
    let targetId = collectionId ?? '';
    let nextCollections: Collection[];

    if (action === 'create') {
      const resolvedParentId = parentId ?? null;
      if (resolvedParentId !== null && !current.some((entry) => entry.id === resolvedParentId)) {
        return { ok: false, failure: { reason: 'parent-not-found', parentId: resolvedParentId } };
      }
      const siblings = current.filter((entry) => entry.parentId === resolvedParentId);
      const maxOrder = siblings.reduce((max, entry) => Math.max(max, entry.order), -1);
      targetId = deps.newId();
      const created: Collection = {
        id: targetId,
        parentId: resolvedParentId,
        name: name && name.length > 0 ? name : '未命名合集',
        order: maxOrder + 1,
        workIds: workIds ? [...new Set(workIds)] : [],
        withdrawn: false,
      };
      nextCollections = [...current, created];
    } else {
      const targetIndex = current.findIndex((entry) => entry.id === collectionId);
      if (targetIndex < 0) {
        return { ok: false, failure: { reason: 'collection-not-found', collectionId } };
      }
      const target = current[targetIndex]!;
      let updated: Collection = target;

      if (action === 'rename') {
        if (name === undefined || name.length === 0) {
          return { ok: false, failure: { reason: 'empty-name' } };
        }
        updated = { ...updated, name };
      } else if (action === 'set_works') {
        updated = { ...updated, workIds: [...new Set(workIds ?? [])] };
      } else if (action === 'add_works') {
        const merged = [...updated.workIds];
        for (const workId of workIds ?? []) {
          if (!merged.includes(workId)) {
            merged.push(workId);
          }
        }
        updated = { ...updated, workIds: merged };
      } else if (action === 'remove_works') {
        const removeSet = new Set(workIds ?? []);
        updated = { ...updated, workIds: updated.workIds.filter((id) => !removeSet.has(id)) };
      }

      if (parentId !== undefined) {
        if (
          (parentId !== null && !current.some((entry) => entry.id === parentId)) ||
          wouldCreateCollectionCycle(current, target.id, parentId)
        ) {
          return { ok: false, failure: { reason: 'invalid-parent', parentId } };
        }
        updated = { ...updated, parentId };
      }

      nextCollections = current.map((entry, idx) => (idx === targetIndex ? updated : entry));
    }

    const parsed = CollectionSchema.array().safeParse(nextCollections);
    if (!parsed.success) {
      return { ok: false, failure: parsed.error.issues };
    }

    try {
      await writeTextAtomic(collectionsFilePath(root), canonicalJson(parsed.data));
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const committed = await commitChanges({
      root,
      command: action === 'create' ? 'content collection create' : 'link set',
      summary: targetId,
      details: { action, collection: targetId },
      paths: ['content/collections.json'],
      noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }

    return {
      ok: true,
      value: {
        action,
        collection: parsed.data.find((entry) => entry.id === targetId),
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

function resolveBlockInputItem(
  raw: unknown,
  catalog: readonly CatalogBlockSummary[],
  defaultFamily: { readonly id: string; readonly version: string; readonly digest: string } | null,
  deps: KernelDeps,
):
  | { readonly ok: true; readonly block: BlockInstance }
  | { readonly ok: false; readonly reason: string } {
  if (!isRecord(raw)) {
    return { ok: false, reason: '板块项必须是对象' };
  }

  // 若已接近完整 BlockInstance，补齐 instanceId 后交由 Zod 严格检查。
  if (raw['source'] === 'system') {
    return {
      ok: true,
      block: {
        ...raw,
        instanceId: typeof raw['instanceId'] === 'string' ? raw['instanceId'] : deps.newId(),
      } as BlockInstance,
    };
  }

  const blockId = typeof raw['blockId'] === 'string' ? raw['blockId'] : '';
  if (blockId === '') {
    return { ok: false, reason: '缺少 blockId' };
  }

  const requestedOrigin =
    raw['source'] === 'project' || raw['origin'] === 'project' ? 'project' : 'design';
  const requestedFamilyId =
    isRecord(raw['family']) && typeof raw['family']['id'] === 'string'
      ? raw['family']['id']
      : typeof raw['familyId'] === 'string'
        ? raw['familyId']
        : defaultFamily?.id;

  const matchedEntry =
    catalog.find(
      (entry) =>
        entry.origin === requestedOrigin &&
        entry.blockId === blockId &&
        (requestedFamilyId === undefined || entry.family?.id === requestedFamilyId),
    ) ?? catalog.find((entry) => entry.origin === requestedOrigin && entry.blockId === blockId);

  const variantId =
    typeof raw['variantId'] === 'string'
      ? raw['variantId']
      : (matchedEntry?.variants[0]?.id ?? 'default');
  const variant =
    matchedEntry?.variants.find((item) => item.id === variantId) ?? matchedEntry?.variants[0];

  const blockVersion =
    typeof raw['blockVersion'] === 'string'
      ? raw['blockVersion']
      : (matchedEntry?.version ?? '1.0.0');

  const resolvedFamily =
    requestedOrigin === 'design'
      ? isRecord(raw['family'])
        ? raw['family']
        : (matchedEntry?.family ?? defaultFamily ?? undefined)
      : undefined;

  const userParams = isRecord(raw['params']) ? raw['params'] : {};
  const mergedParams = {
    ...(variant?.defaultParams ?? {}),
    ...userParams,
  };
  const bindings = isRecord(raw['bindings']) ? raw['bindings'] : {};

  const candidate: Record<string, unknown> = {
    source: requestedOrigin,
    instanceId: typeof raw['instanceId'] === 'string' ? raw['instanceId'] : deps.newId(),
    blockId,
    blockVersion,
    variantId: variant?.id ?? variantId,
    ...(resolvedFamily === undefined ? {} : { family: resolvedFamily }),
    params: mergedParams,
    bindings,
    ...(raw['fallbacks'] !== undefined ? { fallbacks: raw['fallbacks'] } : {}),
    ...(raw['surface'] !== undefined ? { surface: raw['surface'] } : {}),
    ...(raw['clickAction'] !== undefined ? { clickAction: raw['clickAction'] } : {}),
    ...(raw['blockLink'] !== undefined ? { blockLink: raw['blockLink'] } : {}),
  };

  return { ok: true, block: candidate as BlockInstance };
}

async function handleUpdatePageBlocks(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const pageId = typeof args['pageId'] === 'string' ? args['pageId'] : '';
  if (!ID_PATTERN.test(pageId)) {
    return errorResult(`pageId 必须是 26 位 ULID，收到：${String(args['pageId'])}`);
  }
  const operation = args['operation'];
  if (
    operation !== 'append' &&
    operation !== 'replace_all' &&
    operation !== 'replace_at' &&
    operation !== 'reorder' &&
    operation !== 'remove'
  ) {
    return errorResult('operation 必须是 append | replace_all | replace_at | reorder | remove');
  }
  const noCommit = args['noCommit'] === true;

  return runWithV2WriteLock(ctx, root, async (deps) => {
    const projectDoc = await readProjectDocument(root);
    if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
      return { ok: false, failure: { reason: 'not-v2-project' } };
    }
    let pageDoc;
    try {
      pageDoc = await readPageDocument(root, pageId);
    } catch {
      return { ok: false, failure: { reason: 'page-not-found', pageId } };
    }
    if (pageDoc.kind !== 'v2') {
      return { ok: false, failure: { reason: 'page-not-v2', pageId } };
    }

    const catalog = await loadAllCatalogSummaries({ root, deps });
    const defaultFamily = projectDoc.value.value.site.styleFamily;
    const currentBlocks = [...pageDoc.value.layout.blocks];

    const resolveBatch = (rawList: unknown): BlockInstance[] | { readonly error: string } => {
      if (!Array.isArray(rawList)) {
        return { error: 'blocks 必须是数组' };
      }
      const out: BlockInstance[] = [];
      for (const item of rawList) {
        const resolved = resolveBlockInputItem(item, catalog.blocks, defaultFamily, deps);
        if (!resolved.ok) {
          return { error: resolved.reason };
        }
        out.push(resolved.block);
      }
      return out;
    };

    let nextBlocks: BlockInstance[];
    if (operation === 'append') {
      const resolved = resolveBatch(args['blocks']);
      if (!Array.isArray(resolved)) {
        return { ok: false, failure: { reason: resolved.error } };
      }
      nextBlocks = [...currentBlocks, ...resolved];
    } else if (operation === 'replace_all') {
      const resolved = resolveBatch(args['blocks']);
      if (!Array.isArray(resolved)) {
        return { ok: false, failure: { reason: resolved.error } };
      }
      nextBlocks = resolved;
    } else if (operation === 'replace_at') {
      const index = args['index'];
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= currentBlocks.length
      ) {
        return { ok: false, failure: { reason: 'invalid-index', index } };
      }
      const resolved = resolveBatch(args['blocks']);
      if (!Array.isArray(resolved) || resolved.length !== 1) {
        return { ok: false, failure: { reason: 'replace_at 需要 blocks 恰好包含 1 项' } };
      }
      nextBlocks = currentBlocks.map((item, idx) => (idx === index ? resolved[0]! : item));
    } else if (operation === 'reorder') {
      const ordered = args['orderedInstanceIds'];
      if (!Array.isArray(ordered) || !ordered.every((item) => typeof item === 'string')) {
        return { ok: false, failure: { reason: 'reorder 需要 orderedInstanceIds 数组' } };
      }
      const byId = new Map(currentBlocks.map((block) => [block.instanceId, block]));
      if (
        ordered.length !== currentBlocks.length ||
        new Set(ordered).size !== currentBlocks.length
      ) {
        return {
          ok: false,
          failure: { reason: 'orderedInstanceIds 必须与当前页面板块集合完全一致' },
        };
      }
      const reordered: BlockInstance[] = [];
      for (const id of ordered) {
        const found = byId.get(id);
        if (found === undefined) {
          return { ok: false, failure: { reason: 'unknown-instance-id', instanceId: id } };
        }
        reordered.push(found);
      }
      nextBlocks = reordered;
    } else {
      const targetInstanceId =
        typeof args['instanceId'] === 'string' ? args['instanceId'] : undefined;
      const targetIndex =
        typeof args['index'] === 'number' && Number.isInteger(args['index'])
          ? args['index']
          : undefined;
      if (targetInstanceId !== undefined) {
        nextBlocks = currentBlocks.filter((block) => block.instanceId !== targetInstanceId);
        if (nextBlocks.length === currentBlocks.length) {
          return {
            ok: false,
            failure: { reason: 'instance-not-found', instanceId: targetInstanceId },
          };
        }
      } else if (
        targetIndex !== undefined &&
        targetIndex >= 0 &&
        targetIndex < currentBlocks.length
      ) {
        nextBlocks = currentBlocks.filter((_, idx) => idx !== targetIndex);
      } else {
        return { ok: false, failure: { reason: 'remove 需要有效的 instanceId 或 index' } };
      }
    }

    const pageHeading =
      args['pageHeading'] === 'auto' ||
      args['pageHeading'] === 'show' ||
      args['pageHeading'] === 'hide'
        ? args['pageHeading']
        : pageDoc.value.layout.pageHeading;

    const nextPage: PageV2 = {
      ...pageDoc.value,
      layout: {
        ...pageDoc.value.layout,
        blocks: nextBlocks,
        ...(pageHeading === undefined ? {} : { pageHeading }),
      },
    };

    const schemaCheck = PageV2Schema.safeParse(nextPage);
    if (!schemaCheck.success) {
      return {
        ok: false,
        failure: { reason: 'page-schema-invalid', issues: schemaCheck.error.issues },
      };
    }

    const draftCheck = await validateBlockPageDraft(root, schemaCheck.data, {
      toolVersion: deps.appVersion,
      ...(deps.productionStyleFamilyRoots === undefined
        ? {}
        : { productionStyleFamilyRoots: deps.productionStyleFamilyRoots }),
      ...(deps.runtimeVendorRoots === undefined
        ? {}
        : { runtimeVendorRoots: deps.runtimeVendorRoots }),
    });
    if (!draftCheck.ok) {
      return { ok: false, failure: draftCheck.failure };
    }

    const relativePath = `content/pages/${pageId}.md`;
    try {
      await writeTextAtomic(pageDoc.path, writeFrontMatter(schemaCheck.data, pageDoc.body));
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const committed = await commitChanges({
      root,
      command: 'link set',
      summary: pageId,
      details: { page: pageId, operation, blocks: nextBlocks.length },
      paths: [relativePath],
      noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }

    return {
      ok: true,
      value: {
        pageId,
        path: relativePath,
        operation,
        blockCount: nextBlocks.length,
        blocks: nextBlocks.map((block, index) => ({
          index,
          instanceId: block.instanceId,
          blockId: block.blockId,
          variantId: block.variantId,
        })),
        warnings: draftCheck.diagnostics.filter((entry) => entry.severity !== 'error'),
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

async function handleUpdateSiteTheme(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const noCommit = args['noCommit'] === true;

  const themePatch: Record<string, unknown> = {};
  for (const key of ['palette', 'fontPair', 'radiusTier', 'buttonKit', 'scalePreset'] as const) {
    if (args[key] !== undefined) {
      themePatch[key] = args[key];
    }
  }
  if (Object.keys(themePatch).length === 0) {
    return errorResult(
      '请至少传入一项主题设置（palette / fontPair / radiusTier / buttonKit / scalePreset）',
    );
  }
  const patchCheck = SiteThemeSchema.safeParse(themePatch);
  if (!patchCheck.success) {
    return errorResult('主题参数不合法', patchCheck.error.issues);
  }

  return runWithV2WriteLock(ctx, root, async () => {
    const projectDoc = await readProjectDocument(root);
    if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
      return { ok: false, failure: { reason: 'not-v2-project' } };
    }
    const current = projectDoc.value.value;
    const nextProjectCandidate: ProjectV2 = {
      ...current,
      site: {
        ...current.site,
        theme: {
          ...(current.site.theme ?? {}),
          ...patchCheck.data,
        },
      },
    };
    const parsedProject = ProjectV2Schema.safeParse(nextProjectCandidate);
    if (!parsedProject.success) {
      return { ok: false, failure: parsedProject.error.issues };
    }

    try {
      await writeProjectV2(root, parsedProject.data);
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const committed = await commitChanges({
      root,
      command: 'link set',
      summary: 'site theme',
      details: Object.fromEntries(Object.entries(patchCheck.data).map(([k, v]) => [k, String(v)])),
      paths: ['project.json'],
      noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }

    return {
      ok: true,
      value: {
        theme: parsedProject.data.site.theme,
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

async function handleBuildOrPublish(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const mode = args['mode'];
  if (mode !== 'preview' && mode !== 'build' && mode !== 'publish' && mode !== 'export') {
    return errorResult('mode 必须是 preview | build | publish | export');
  }
  const locales = Array.isArray(args['locales'])
    ? args['locales'].filter((item): item is string => typeof item === 'string')
    : [];
  const allowPartial = args['allowPartial'] === true;
  const noCommit = args['noCommit'] === true;
  const cmdCtx = makeCommandContext(root, ctx.deps);
  const global = makeGlobalArgs(root, true, noCommit);

  let outcome: CommandOutcome;
  if (mode === 'preview' || mode === 'build') {
    outcome = await runBuild(cmdCtx, {
      global,
      build: {
        locales,
        preview: mode === 'preview',
        allowPartial,
      },
    });
  } else if (mode === 'publish') {
    outcome = await runPublish(cmdCtx, {
      global,
      publish: {
        locales,
        excludes: [],
      },
    });
  } else {
    const outZipPath = typeof args['outZipPath'] === 'string' ? args['outZipPath'].trim() : '';
    if (outZipPath === '') {
      return errorResult('mode=export 时必须提供 outZipPath（输出的 .zip 文件路径）');
    }
    outcome = await runExport(cmdCtx, {
      global: makeGlobalArgs(root, true, false),
      exportArgs: { out: outZipPath },
    });
  }

  if (outcome.failure !== undefined) {
    return errorResult(`${mode} 执行未通过`, outcome.failure);
  }
  return okResult({
    mode,
    result: outcome.value ?? {},
  });
}

async function handleDeployCheck(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const platformRaw = typeof args['platform'] === 'string' ? args['platform'] : 'generic';
  if (!(DEPLOY_CHECK_PLATFORMS as readonly string[]).includes(platformRaw)) {
    return errorResult(`platform 必须是 ${DEPLOY_CHECK_PLATFORMS.join(' | ')} 之一`);
  }
  const url = typeof args['url'] === 'string' ? args['url'].trim() : undefined;
  const basePath = typeof args['basePath'] === 'string' ? args['basePath'] : undefined;
  const timeoutRaw = args['timeoutMs'];
  let timeoutMs = DEFAULT_LIVE_PROBE_TIMEOUT_MS;
  if (timeoutRaw !== undefined) {
    if (
      typeof timeoutRaw !== 'number' ||
      !Number.isInteger(timeoutRaw) ||
      timeoutRaw < 1000 ||
      timeoutRaw > 60_000
    ) {
      return errorResult('timeoutMs 必须是 1000–60000 之间的整数');
    }
    timeoutMs = timeoutRaw;
  }

  const outcome = await runDeployCheck(makeCommandContext(root, ctx.deps), {
    global: makeGlobalArgs(root, true, false),
    deployCheck: {
      platform: platformRaw as DeployCheckPlatform,
      ...(url === undefined || url === '' ? {} : { url }),
      ...(basePath === undefined ? {} : { basePath }),
      timeoutMs,
    },
  });
  if (outcome.failure !== undefined) {
    return errorResult('上线体检未完成', outcome.failure);
  }
  return okResult(outcome.value ?? {});
}

async function handleGetDeployments(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  if (!(await isProjectRoot(root))) {
    return errorResult(
      '目标目录不是有效的 Light Studio 站点项目',
      preconditionError('not-a-project', root),
    );
  }
  const res = await readDeployLedger(root);
  if (!res.ok) {
    return errorResult(res.error);
  }
  return okResult({
    exists: res.exists,
    path: res.path,
    ledger: res.ledger,
  });
}

async function handleRecordDeployment(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  if (!(await isProjectRoot(root))) {
    return errorResult(
      '目标目录不是有效的 Light Studio 站点项目',
      preconditionError('not-a-project', root),
    );
  }
  const platform = args['platform'];
  const url = args['url'];
  const projectOrBucket = args['projectOrBucket'];
  if (!isDeployPlatform(platform)) {
    return errorResult(`platform 必须是 ${DEPLOY_PLATFORMS.join(' | ')} 之一`);
  }
  if (typeof url !== 'string' || typeof projectOrBucket !== 'string') {
    return errorResult('url 和 projectOrBucket 必须是字符串');
  }
  const verifyRaw = args['verifyStatus'];
  if (verifyRaw !== undefined && !isDeployVerifyStatus(verifyRaw)) {
    return errorResult(`verifyStatus 必须是 ${DEPLOY_VERIFY_STATUSES.join(' | ')} 之一`);
  }
  const filesCountRaw = args['filesCount'];
  if (
    filesCountRaw !== undefined &&
    (typeof filesCountRaw !== 'number' || !Number.isInteger(filesCountRaw) || filesCountRaw < 0)
  ) {
    return errorResult('filesCount 必须是非负整数');
  }

  const input: RecordDeployEntryInput = {
    platform,
    url,
    projectOrBucket,
    ...(typeof args['customDomain'] === 'string' ? { customDomain: args['customDomain'] } : {}),
    ...(typeof args['basePath'] === 'string' ? { basePath: args['basePath'] } : {}),
    ...(typeof args['editionTag'] === 'string' ? { editionTag: args['editionTag'] } : {}),
    ...(verifyRaw === undefined ? {} : { verifyStatus: verifyRaw }),
    ...(typeof filesCountRaw === 'number' ? { filesCount: filesCountRaw } : {}),
    ...(typeof args['note'] === 'string' ? { note: args['note'] } : {}),
  };

  const res = await recordDeployLedgerEntry(root, input, { now: ctx.deps.now });
  if (!res.ok) {
    return errorResult(res.error);
  }
  return okResult({
    ok: true,
    path: res.path,
    entry: res.entry,
    historyCount: res.ledger.history.length,
  });
}

export async function callMcpTool(
  ctx: McpRuntimeContext,
  name: string,
  rawArgs: unknown,
): Promise<McpToolCallResult> {
  if (rawArgs !== undefined && !isRecord(rawArgs)) {
    return errorResult('工具参数必须是 JSON 对象');
  }
  const args = rawArgs ?? {};

  switch (name) {
    case 'psb_site_overview':
      return handleSiteOverview(ctx, args);
    case 'psb_list_assets_and_works':
      return handleListAssetsAndWorks(ctx, args);
    case 'psb_list_pages_and_collections':
      return handleListPagesAndCollections(ctx, args);
    case 'psb_search_blocks_catalog':
      return handleSearchBlocksCatalog(ctx, args);
    case 'psb_run_check':
      return handleRunCheck(ctx, args);
    case 'psb_create_work':
      return handleCreateWork(ctx, args);
    case 'psb_manage_collection':
      return handleManageCollection(ctx, args);
    case 'psb_update_page_blocks':
      return handleUpdatePageBlocks(ctx, args);
    case 'psb_update_site_theme':
      return handleUpdateSiteTheme(ctx, args);
    case 'psb_build_or_publish':
      return handleBuildOrPublish(ctx, args);
    case 'psb_deploy_check':
      return handleDeployCheck(ctx, args);
    case 'psb_get_deployments':
      return handleGetDeployments(ctx, args);
    case 'psb_record_deployment':
      return handleRecordDeployment(ctx, args);
    default:
      return errorResult(`未知工具：${name}`);
  }
}
