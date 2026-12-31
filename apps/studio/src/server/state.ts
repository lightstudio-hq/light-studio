/**
 * 项目状态服务：open / state / save / check / build 的进程内编排。
 *
 * 边界（ARCHITECTURE.md §11.1）：这一层**不实现业务规则**——读路径走 `project-io`，
 * 检查走 `skill-cli` 的 `runCheck`（内部是 `checks` 的规则 + `validation` 的结论装配），
 * 构建复用 `skill-cli` 的 `runBuild`（同一个进程内函数，不经 HTTP）。本文件只决定
 * 「调谁、按什么顺序、结果怎么变成 studio-http.md 的载荷」，任何一条规则都不在这里写。
 *
 * 保存走 `.lock`（一次命令一把锁，ADR-0019 / D-091）：`withWriteLock` 就是 CLI 同款的
 * §4.2 判定顺序，锁被他人持有 / 版本过新原样变成信封里的 `locked` / `version`。
 */

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

import {
  AssetSchema,
  CollectionSchema,
  PageSchema,
  PageV2Schema,
  ParamItemSchema,
  ProjectV2Schema,
  RESERVED_ADDRESSES,
  WorkSchema,
  checkAddressFormat,
  effectiveAssetDimensions,
  graphemeCount,
  normalizeFocalPoint,
  resolveLocaleSwitcherMode,
  type Asset,
  type AssetAmbientColors,
  type AssetFocalPoint,
  type AssetPickFlag,
  type AssetRating,
  type AssetRotation,
  type Diagnostic,
  type DiagnosticCategory,
  type ExifSummary,
  type Localized,
  type Page,
  type PageV2,
  type ParamItem,
} from '@psb/core-schema';
import type { Project, ProjectV2 } from '@psb/core-schema';
import {
  GitIsolatedCommitError,
  formatCommitMessage,
  gitCommitPathsIsolated,
  gitLog,
} from '@psb/git-service';
import { extractAmbientColors } from '@psb/media';
import {
  ID_PATTERN,
  PROJECT_FILE_NAME,
  assetsIndexFilePath,
  canonicalJson,
  collectionsFilePath,
  isProjectRoot,
  pagesDirPath,
  readFrontMatter,
  readFrontMatterBody,
  readLockInfo,
  readPageDocumentsTolerant,
  readProject,
  readProjectDocument,
  resolveSafeOriginalPath,
  worksDirPath,
  writeFrontMatter,
  writeProjectV2,
  writeTextAtomic,
} from '@psb/project-io';
import {
  PSB_VERSION,
  collectOfficialBlockIds,
  loadLayersTolerant,
  loadContentTolerant,
  renderSingleAssetPublicVariants,
  runBuild,
  runCheck,
  runPublish,
  systemDeps,
  toLockSnapshot,
  withWriteLock,
  writePendingHistory,
  validateBlockPageDraft,
  type CommandContext,
  type EnvelopeConclusionSummary,
  type Failure,
  type KernelDeps,
  type VisualCaptureProvider,
} from '@psb/skill-cli';
import { fromZodIssues, type ZodIssueLike } from '@psb/validation';

import type { TaskKind, TaskRunner } from './tasks.js';
import type { StudioFailure } from './types.js';
import {
  computeFamilyRootsFingerprint,
  readProductionCatalog,
  withProjectBlocks,
  type StudioCatalogValue,
} from './catalog.js';

/** `state` / `open` 的实体计数（studio-http.md §3）。 */
export interface ProjectCounts {
  readonly pages: number;
  readonly works: number;
  readonly collections: number;
  readonly assets: number;
}

/**
 * 读盘容错（ADR-0023 / D-120～D-122）：坏内容文件被跳过时，这里带出文件与期望，
 * 界面据此提示「哪个文件要修」，而不是让整个总览失败。
 */
export interface StateProblem {
  /** 相对项目根的文件路径（如 `content/works/<id>.md`）。 */
  readonly path: string;
  /** 哪一条不符合：字段路径 + 期望（中文短句，不拼成整句诊断）。 */
  readonly expected: string;
}

export type SaveKind = 'page' | 'work' | 'collection' | 'project' | 'asset';

export interface SaveInput {
  readonly kind: SaveKind;
  readonly id: string;
  readonly patch: Record<string, unknown>;
}

export interface SaveValue {
  readonly savedAt: string;
  readonly revision: number;
}

/** `/api/check` 的成功载荷（studio-http.md §3：`{ report, conclusions }`，形状同 CLI 信封的 `value`）。 */
export interface CheckValue {
  readonly report: {
    readonly level: readonly string[];
    readonly only: readonly string[];
    readonly diagnostics: readonly Diagnostic[];
    readonly counts: Readonly<Record<'error' | 'warning' | 'info', number>>;
    readonly readOnly: boolean;
    readonly readonly: boolean;
    readonly writable: boolean;
    readonly artifactPresent: boolean;
  };
  readonly conclusions: readonly EnvelopeConclusionSummary[];
  /**
   * 发布级升级判定（ADR-0053 §2.2 / D-192，CLI 值的透传；形状同 `CheckCommandValue`）：
   * `--level publish` 且命中「曾公开一图组照」时出现且非空，其余情况整键省略。
   * 界面呈现不在接线轮范围（ADR-0053 §4-1），先到值层。
   */
  readonly wouldBlock?: readonly {
    readonly code: string;
    readonly target: Diagnostic['target'];
    readonly reason: 'previously-published';
  }[];
}

/** `runBuild` 成功值里服务层要用的字段（commands/build.ts 的返回形状）。 */
interface BuildValueLike {
  readonly buildId: string;
  readonly locales: readonly string[];
  readonly artifacts: readonly { readonly dir: string }[];
}

export type ServiceResult<T> = { readonly ok: true; readonly value: T } | StudioFailure;

/**
 * `/api/timeline` 的固定条数上限（只读时间线）：写死 30，调用方给任何参数都
 * 改变不了行为——上限是产品决定，不是接口参数。
 */
export const TIMELINE_LIMIT = 30;

/** `/api/timeline` 的一条提交（git-service `CommitEntry` 的只读投影，字段原样）。 */
export interface TimelineEntry {
  readonly id: string;
  readonly summary: string;
  readonly author: string;
  readonly date: string;
}

/** 失败半边的统一出口：CLI 的 `Failure` 加上信封的 `ok: false`。 */
export function failureOf(failure: Failure): StudioFailure {
  return { ...failure, ok: false };
}

/** `diagnostics` 失败可以携带已算好的 `value`（check 的报告）；其余分支没有这个字段。 */
function failureValue(failure: Failure | undefined): unknown {
  if (failure === undefined || failure.errorKind !== 'diagnostics') {
    return undefined;
  }
  return failure.value;
}

export function preconditionFailure(
  reason: 'not-a-project' | 'invalid-state',
  path?: string,
): StudioFailure {
  return failureOf({
    errorKind: 'precondition',
    precondition: path === undefined ? { reason } : { reason, path },
  });
}

export function usageFailureOf(arg: string, expected: string, received: string): StudioFailure {
  return failureOf({ errorKind: 'usage', usage: { arg, expected, received } });
}

/**
 * zod 失败 → 信封的 `schema` 载荷。
 *
 * 走 `validation` 的 `fromZodIssues` 拼 path/expected/received，再补信封要求的
 * `sourceFile`；zod 没给的字段用 `skill-cli` 同款占位（不是句子，是「不符合契约」的
 * 机器描述），文案翻译在界面。
 */
export function schemaFailure(sourceFile: string, zodError: ZodErrorLike): StudioFailure {
  const issues = fromZodIssues(zodIssuesOf(zodError)).map((issue) => ({
    path: issue.path,
    expected: issue.expected ?? '符合 docs/specs/data-model.md 的字段形状',
    received: issue.received ?? '不符合',
    sourceFile,
  }));
  return failureOf({ errorKind: 'schema', issues });
}

/** zod v4 的 error 形状按结构收窄：只认 `issues` 数组。 */
export interface ZodErrorLike {
  readonly issues: ReadonlyArray<{ readonly code: string; readonly path: PropertyKey[] }>;
}

function zodIssuesOf(error: ZodErrorLike): ZodIssueLike[] {
  return error.issues.map((issue) => {
    const path = issue.path.filter(
      (part): part is string | number => typeof part === 'string' || typeof part === 'number',
    );
    const expected = readIssueText(issue, 'expected');
    const received = readIssueText(issue, 'received');
    return {
      code: issue.code,
      path,
      ...(expected === undefined ? {} : { expected }),
      ...(received === undefined ? {} : { received }),
    };
  });
}

function readIssueText(
  issue: { readonly code: string; readonly path: PropertyKey[] },
  key: string,
): string | undefined {
  const value = (issue as unknown as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function ioFailure(error: unknown): StudioFailure {
  return failureOf({
    errorKind: 'env',
    params: { reason: 'io-error', stderrTail: describe(error) },
  });
}

export interface StudioServiceOptions {
  readonly appVersion: string;
  readonly builtinTemplatesDir?: string;
  readonly productionStyleFamilyRoots?: readonly string[];
  readonly runtimeVendorRoots?: readonly string[];
  readonly now: () => Date;
  readonly newId: () => string;
  /** 保存刚写过的文件（相对项目根、POSIX）：监听器用来抑制自己的 `file.changed`。 */
  readonly onFilesWritten: (paths: readonly string[]) => void;
  readonly runner: TaskRunner;
  /**
   * 导入成功后是否在路由层起后台派生补全（性能批，站长 2026-10-26 拍板）：生产与
   * e2e 默认开；单测传 false 保持确定性（补全由用例显式调 completePublicVariants 验证）。
   */
  readonly backgroundDerivation?: boolean;
  /** 自托管模式发布成功后的原子挂载钩子（将 `dist/` 同步至 `PSB_WEB_ROOT`）。 */
  readonly onPublished?: (info: {
    readonly root: string;
    readonly publishId: string;
    readonly locales: readonly string[];
  }) => Promise<{ readonly ok: true } | { readonly ok: false; readonly errorKind: string }>;
  /** 可注入视觉拍图提供者（透传给 `systemDeps`，Wave 2-0）。 */
  readonly visualCaptureProvider?: VisualCaptureProvider;
}

import { saveUserComposition, withUserCompositions } from './compositions.js';

export class StudioService {
  private activeRoot: string | null = null;
  private revision = 0;
  private rollbackInFlight = false;
  private saveQueue: Promise<void> = Promise.resolve();
  private inProcessSaveDepth = 0;
  private activeBuildPromise: Promise<void> | null = null;
  private officialCatalogCache: {
    readonly key: string;
    readonly value: StudioCatalogValue;
    readonly officialBlockIds: ReadonlySet<string>;
  } | null = null;
  private officialCatalogInflight: {
    readonly key: string;
    readonly promise: Promise<
      ServiceResult<{
        readonly catalog: StudioCatalogValue;
        readonly officialBlockIds: ReadonlySet<string>;
      }>
    >;
  } | null = null;
  private readonly deps: KernelDeps;

  constructor(private readonly options: StudioServiceOptions) {
    this.deps = systemDeps({
      previewBasePath: '/api/preview',
      appVersion: options.appVersion,
      now: options.now,
      newId: options.newId,
      // stdout/stderr 是 CLI 的机器接口；服务层一律吞掉，进度只走 SSE。
      stdout: () => {},
      stderr: () => {},
      ...(options.builtinTemplatesDir === undefined
        ? {}
        : { builtinTemplatesDir: options.builtinTemplatesDir }),
      ...(options.productionStyleFamilyRoots === undefined
        ? {}
        : { productionStyleFamilyRoots: options.productionStyleFamilyRoots }),
      ...(options.runtimeVendorRoots === undefined
        ? {}
        : { runtimeVendorRoots: options.runtimeVendorRoots }),
      ...(options.visualCaptureProvider === undefined
        ? {}
        : { visualCaptureProvider: options.visualCaptureProvider }),
    });
  }

  /** 对同层受控生命周期管理暴露内核依赖（与 init / templates / check 完全同源）。 */
  get kernelDeps(): KernelDeps {
    return this.deps;
  }

  /** 自托管初始化或备份恢复替换项目盘面后递增内部修订号。 */
  bumpRevision(): void {
    this.revision += 1;
  }

  async notifyPublished(info: {
    readonly root: string;
    readonly publishId: string;
    readonly locales: readonly string[];
  }): Promise<{ readonly ok: true } | { readonly ok: false; readonly errorKind: string }> {
    if (this.options.onPublished === undefined) {
      return { ok: true };
    }
    return this.options.onPublished(info);
  }

  /** 已打开的项目根；还没 `open` 过就是 `null`（preview 等路由据此 404）。 */
  get root(): string | null {
    return this.activeRoot;
  }

  /** 锁记录与 `/api/health` 用的 `appVersion`。 */
  get appVersion(): string {
    return this.options.appVersion;
  }

  /** 内置模板根（模板清单/换版路由用；与 loadPreset 的注入同源，Wave 5 S4）。 */
  get builtinTemplatesDir(): string | undefined {
    return this.options.builtinTemplatesDir;
  }

  /**
   * 受控生产风格族根（导出路由透传给 `runExport` 的 v2 新鲜度复核用，ADR-0085 /
   * D-240；与 compositions.ts / startBuild 的注入同源，保证界面导出与 CLI 同输入）。
   */
  get productionStyleFamilyRoots(): readonly string[] {
    return this.deps.productionStyleFamilyRoots ?? [];
  }

  /** 离线运行时厂商脚本根（与 `systemDeps` / `loadRuntimeVendors` 同源，ADR-0099）。 */
  get runtimeVendorRoots(): readonly string[] {
    return this.deps.runtimeVendorRoots ?? [];
  }

  private async loadCachedOfficialCatalog(familyRoots: readonly string[]): Promise<
    ServiceResult<{
      readonly catalog: StudioCatalogValue;
      readonly officialBlockIds: ReadonlySet<string>;
    }>
  > {
    const key = await computeFamilyRootsFingerprint(familyRoots);
    if (this.officialCatalogCache !== null && this.officialCatalogCache.key === key) {
      return {
        ok: true,
        value: {
          catalog: this.officialCatalogCache.value,
          officialBlockIds: this.officialCatalogCache.officialBlockIds,
        },
      };
    }
    if (this.officialCatalogInflight !== null && this.officialCatalogInflight.key === key) {
      return this.officialCatalogInflight.promise;
    }
    const promise = (async (): Promise<
      ServiceResult<{
        readonly catalog: StudioCatalogValue;
        readonly officialBlockIds: ReadonlySet<string>;
      }>
    > => {
      const [catalog, officialBlockIds] = await Promise.all([
        readProductionCatalog(familyRoots),
        collectOfficialBlockIds(familyRoots),
      ]);
      if (!catalog.ok) {
        return catalog;
      }
      this.officialCatalogCache = {
        key,
        value: catalog.value,
        officialBlockIds,
      };
      return {
        ok: true,
        value: {
          catalog: catalog.value,
          officialBlockIds,
        },
      };
    })();
    const entry = { key, promise };
    this.officialCatalogInflight = entry;
    void promise.finally(() => {
      if (this.officialCatalogInflight === entry) {
        this.officialCatalogInflight = null;
      }
    });
    return promise;
  }

  async productionCatalog(): Promise<ServiceResult<StudioCatalogValue>> {
    const familyRoots = this.deps.productionStyleFamilyRoots ?? [];
    const official = await this.loadCachedOfficialCatalog(familyRoots);
    if (!official.ok) return official;
    const withCompositions = await withUserCompositions(this.activeRoot, official.value.catalog);
    if (!withCompositions.ok) return withCompositions;
    return {
      ok: true,
      value: await withProjectBlocks(
        this.activeRoot,
        familyRoots,
        withCompositions.value,
        official.value.officialBlockIds,
      ),
    };
  }

  /** `/api/blocks` 专用目录读取：隔离损坏的用户组合 JSON，不让单份坏配方拖垮整个板块库。 */
  async productionBlocksCatalog(): Promise<ServiceResult<StudioCatalogValue>> {
    const familyRoots = this.deps.productionStyleFamilyRoots ?? [];
    const official = await this.loadCachedOfficialCatalog(familyRoots);
    if (!official.ok) return official;
    return {
      ok: true,
      value: await withProjectBlocks(
        this.activeRoot,
        familyRoots,
        official.value.catalog,
        official.value.officialBlockIds,
      ),
    };
  }

  saveComposition(input: {
    pageId: string;
    name: string;
    layout: unknown;
  }): Promise<ServiceResult<{ id: string }>> {
    return this.serializeWrite(() =>
      saveUserComposition(this.activeRoot, input, this.deps, {
        onFilesWritten: (paths) => this.options.onFilesWritten(paths),
        bumpRevision: () => this.bumpRevision(),
      }),
    );
  }

  /**
   * 序列化 Studio 进程内的全部写盘操作（POST /api/save、/api/content/*、/api/trash/*、
   * /api/site/style-swap*、/api/compositions），与 `saveQueue`、`activeBuildPromise` 和
   * `inProcessSaveDepth` 共享同一串行通道，并保证锁顺序恒为 `activeBuildPromise -> saveQueue`
   * （先等构建结束再占队列槽位；排队期间若构建抢先置位则立即释放槽位并重试，杜绝 AB-BA 死锁）。
   */
  async serializeWrite<T>(fn: () => Promise<T>): Promise<T> {
    while (true) {
      while (this.activeBuildPromise !== null) {
        await this.activeBuildPromise;
      }
      const previous = this.saveQueue;
      let releaseQueue: (() => void) | undefined;
      this.saveQueue = new Promise<void>((resolveQueue) => {
        releaseQueue = resolveQueue;
      });
      await previous;
      if (this.activeBuildPromise !== null) {
        releaseQueue?.();
        continue;
      }
      try {
        this.inProcessSaveDepth += 1;
        try {
          return await fn();
        } finally {
          this.inProcessSaveDepth -= 1;
        }
      } finally {
        releaseQueue?.();
      }
    }
  }

  /**
   * 素材导入（import.ts）复用的注入点：进锁记录的版本、时钟、id 生成与
   * 「刚写过哪些文件」。与构造参数同源，不做任何加工；类型按结构匹配，
   * 这里不 import import.ts（避免互相引用）。
   */
  get importDeps() {
    const options = this.options;
    return {
      appVersion: options.appVersion,
      now: options.now,
      newId: options.newId,
      onFilesWritten: options.onFilesWritten,
      serializeWrite: <T>(fn: () => Promise<T>): Promise<T> => this.serializeWrite(fn),
      bumpRevision: () => this.bumpRevision(),
      ...(options.productionStyleFamilyRoots === undefined
        ? {}
        : { productionStyleFamilyRoots: options.productionStyleFamilyRoots }),
    };
  }

  /** 三层渐进式换肤/换风格/换整站模板（style-swap.ts）复用的注入点。 */
  get styleSwapDeps() {
    return {
      appVersion: this.options.appVersion,
      now: this.options.now,
      newId: this.options.newId,
      onFilesWritten: this.options.onFilesWritten,
      bumpRevision: () => this.bumpRevision(),
      productionStyleFamilyRoots: this.productionStyleFamilyRoots,
      runtimeVendorRoots: this.runtimeVendorRoots,
    };
  }

  /** 路由层据此决定导入成功后是否 fire-and-forget 后台补全（默认开）。 */
  get backgroundDerivation(): boolean {
    return this.options.backgroundDerivation !== false;
  }

  /** 当前任务队列正在跑的任务类型（`build` / `publish` / `deploy-sync` / `null`）。 */
  get runningTaskKind(): TaskKind | null {
    return this.options.runner.runningKind;
  }

  /** 只读任务队列句柄，供 `/api/deploy/*` 共享同槽互斥与 SSE 通道。 */
  get taskRunner(): TaskRunner {
    return this.options.runner;
  }

  /** —— POST /api/open —— */
  async open(
    rawRoot: string,
    options?: { readonly preserveRevision?: boolean },
  ): Promise<ServiceResult<{ root: string; project: unknown; counts: ProjectCounts }>> {
    const root = resolve(rawRoot);
    if (!(await isProjectRoot(root))) {
      return preconditionFailure('not-a-project', root);
    }
    // 容错读（S3）：坏内容文件跳过并进 problems，项目本身仍能打开去修。
    const loaded = await loadStudioLayers(root);
    if (!loaded.ok) {
      return loaded;
    }
    this.activeRoot = root;
    if (options?.preserveRevision !== true) {
      this.revision = 0;
    }
    return { ok: true, value: layersPayload(loaded.value.layers, root) };
  }

  /** —— GET /api/state：每次都重新读盘，外部编辑器的改动当场可见 —— */
  async state(): Promise<
    ServiceResult<
      {
        root: string;
        project: unknown;
        lock: unknown;
        lockUnreadable: boolean;
        counts: ProjectCounts;
        problems: readonly StateProblem[];
      } & StateSummaries
    >
  > {
    const root = this.activeRoot;
    if (root === null) {
      return preconditionFailure('not-a-project');
    }
    const loaded = await loadStudioLayers(root);
    if (!loaded.ok) {
      return loaded;
    }
    const lockStatus = await this.lockState(root);
    return {
      ok: true,
      value: {
        ...layersPayload(loaded.value.layers, root),
        ...summariesPayload(loaded.value.layers),
        problems: loaded.value.issues,
        lock: lockStatus.lock,
        lockUnreadable: lockStatus.lockUnreadable,
      },
    };
  }

  /**
   * —— GET /api/timeline：只读 git 日志 ——
   *
   * 只调 `git-service` 的 `gitLog`（commands.ts 的只读命令，`git log --max-count`），
   * **不写 Git、不做回滚**；条数上限恒为 `TIMELINE_LIMIT`。git 没装 / 不是仓库会抛
   * `GitServiceError`（无对应诊断 code），按 env 原样上报——读路径失败也要能落到
   * 信封里，界面显示「读取失败」而不是白屏。
   */
  async timeline(): Promise<ServiceResult<{ readonly commits: readonly TimelineEntry[] }>> {
    const root = this.activeRoot;
    if (root === null) {
      return preconditionFailure('not-a-project');
    }
    try {
      const log = await gitLog(root, { limit: TIMELINE_LIMIT });
      if (!log.ok) {
        // 类型上存在、实现里从不出现的分支（gitLog 只抛错或返回 ok:true）；
        // 真到了就把诊断 code 带进 env 的 stderrTail，不静默吞掉。
        return ioFailure(
          new Error(log.diagnostics.map((entry) => entry.code).join('; ') || 'git-log-failed'),
        );
      }
      return { ok: true, value: { commits: log.value } };
    } catch (error) {
      return ioFailure(error);
    }
  }

  /**
   * —— POST /api/save：一次命令一把锁 ——
   *
   * 锁内做三件事：读现状 → 浅合并补丁 → 按 core-schema 校验后原子写回。补丁是
   * **顶层字段的替换**（数组整个换、嵌套对象整个换）——深度合并会把「用户删掉了
   * 某个键」静默吞掉，宁可让界面发整个对象。
   */
  async save(input: SaveInput): Promise<ServiceResult<SaveValue>> {
    return this.serializeWrite(async () => {
      const root = this.activeRoot;
      if (root === null) {
        return preconditionFailure('not-a-project');
      }
      const document = await readProjectDocument(root);
      const outcome = await withWriteLock<ServiceResult<SaveValue>>(
        root,
        { appVersion: this.options.appVersion },
        {
          waitSeconds: 0,
          ...(document.ok && document.value.kind === 'v2'
            ? { purpose: 'block-project' as const }
            : {}),
        },
        async () => this.applyPatch(root, input),
      );
      if (!outcome.ok) {
        return failureOf(outcome.failure);
      }
      // 锁的返回值里还包着一层业务结果：锁内失败（schema/env）也是信封的一部分。
      const inner = outcome.value;
      if (!inner.ok) {
        return inner;
      }
      return { ok: true, value: inner.value };
    });
  }

  /** —— POST /api/check：同一份判定（`runCheck`），值形状同 CLI 信封的 `value` —— */
  async check(level: 'save' | 'publish'): Promise<ServiceResult<CheckValue>> {
    const root = this.activeRoot;
    if (root === null) {
      return preconditionFailure('not-a-project');
    }
    const levels: readonly DiagnosticCategory[] =
      level === 'publish'
        ? ['save', 'relation', 'source', 'publish']
        : ['save', 'relation', 'source'];
    const outcome = await runCheck(this.commandContext(), {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      check: { levels, only: [], assertWritable: false },
    });

    // 有阻塞结论（errorKind: 'diagnostics'）时 CLI 把算好的 `value` 挂在 failure 上一起回：
    // 那是检查的**结果**（report + conclusions），界面要照常渲染，不是 HTTP 层的失败。
    const value = outcome.value !== undefined ? outcome.value : failureValue(outcome.failure);
    if (isCheckValue(value)) {
      const checkValue = value;
      return {
        ok: true,
        value: {
          report: {
            level: [...checkValue.level],
            only: [...checkValue.only],
            diagnostics: checkValue.diagnostics,
            counts: checkValue.counts,
            readOnly: checkValue.readOnly,
            readonly: checkValue.readonly,
            writable: checkValue.writable,
            artifactPresent: checkValue.artifactPresent,
          },
          conclusions: checkValue.conclusions,
          // ADR-0053：CLI 值里的 wouldBlock 原样透传（可选键，未命中时整键省略）。
          ...(checkValue.wouldBlock === undefined ? {} : { wouldBlock: checkValue.wouldBlock }),
        },
      };
    }
    if (outcome.failure !== undefined) {
      return failureOf(outcome.failure);
    }
    return failureOf({ errorKind: 'internal', params: { stage: 'check' } });
  }

  /**
   * 任务进度分母：本次请求实际盘面的声明语言数（G12 修复）。
   *
   * 旧实现直接用 v1-only `readProject`——它对 `schemaVersion=2` 在形状校验之前就
   * 返回 `ok:false`（版本号高于 `SUPPORTED_SCHEMA_VERSION`），合法 v2 因此恒得
   * `total=0`。这里仍先走同一个 `readProject`：v1 合法项目原样取值，v1 坏盘
   * （读不出 / 坏 JSON / 非法 v1 形状）的原有抛错层原样保持——不经任何 catch。
   *
   * `ok:false` 意味着版本高于 v1（v2 或未来版本），才进入 fallback：用版本感知的
   * `readProjectDocument` 补读声明语言数。该分支里的 `.catch(() => null)` **不按
   * 异常类型或原因筛选**——它接住第二次读取的**全部拒绝**（典型来源是「形状非法
   * 的 v2」在 v2 形状校验处抛错：旧 `readProject` 对这类盘面同样 `ok:false → 0`，
   * 保持同一失败层，不搬成锁外 HTTP 异常）。因为整个表达式只在第一次读取
   * `ok:false` 之后执行，第一次读取的坏盘抛错不在 catch 内。两次读取之间的外部
   * 变化未实测、不声称覆盖。未来版本（高于 2）由 `readProjectDocument` 返回
   * `ok:false` → 0，与旧值一致。不缓存：每次请求新鲜读盘，外部合法改语言后
   * 下一次请求即反映新数量。
   */
  private async readDeclaredLocaleTotal(root: string): Promise<number> {
    const legacy = await readProject(root);
    if (legacy.ok) {
      return legacy.value.site.locales.length;
    }
    const document = await readProjectDocument(root).catch(() => null);
    if (!document?.ok) {
      return 0;
    }
    return document.value.value.site.locales.length;
  }

  /**
   * —— POST /api/build：202 + taskId，进度走 SSE ——
   *
   * Studio 的构建恒为预览构建（`preview: true`，只写 `dist/.preview/`）：预览路由
   * 只读这一个目录；正式产物的「发布」是阶段 2 的 publish 流程，不在本服务里。
   * 预览构建不改写 Git 历史（`noCommit: true`）；`POST /api/save` 仅在素材元数据
   * (`kind: 'asset'`) 保存时执行隔离提交，作品/合集/页面/项目保存均不自动提交 Git。
   */
  async startBuild(allowPartial: boolean): Promise<ServiceResult<{ taskId: string }>> {
    const root = this.activeRoot;
    if (root === null) {
      return preconditionFailure('not-a-project');
    }
    if (this.rollbackInFlight) {
      return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
    }
    // 等待在途保存完成再读盘计算进度分母，避免与并发 save 竞态（P2-17）。
    await this.saveQueue;
    if (this.rollbackInFlight) {
      return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
    }
    // 进度 `total` 用声明语言数（v1/v2 兼容读取，见 readDeclaredLocaleTotal）；
    // 项目此刻读不出来就给 0——任务内的失败会原样上报。
    const total = await this.readDeclaredLocaleTotal(root);
    const taskId = this.options.newId();
    if (this.rollbackInFlight) {
      return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
    }
    let resolveBuild: (() => void) | undefined;
    const buildDone = new Promise<void>((resolve) => {
      resolveBuild = resolve;
    });
    const pendingSaves = this.saveQueue;
    const previousBuildPromise = this.activeBuildPromise;
    this.activeBuildPromise = buildDone;
    const accepted = this.options.runner.submit(taskId, total, 'build', async () => {
      try {
        await pendingSaves;
        const outcome = await runBuild(this.commandContext(), {
          global: { root, waitSeconds: 0, noCommit: true, quiet: true },
          build: { locales: [], preview: true, allowPartial },
        });
        const value = outcome.value;
        if (isBuildValue(value)) {
          return {
            ok: true,
            buildId: value.buildId,
            locales: value.locales,
            artifacts: value.artifacts.map((artifact) => artifact.dir),
          };
        }
        return buildTaskFailure(outcome.failure, false);
      } finally {
        if (this.activeBuildPromise === buildDone) {
          this.activeBuildPromise = null;
        }
        resolveBuild?.();
      }
    });
    // 队列忙：不排队、不抢占（G2-12 的口径），让调用方稍后重试。
    if (!accepted) {
      if (this.activeBuildPromise === buildDone) {
        this.activeBuildPromise = previousBuildPromise;
      }
      resolveBuild?.();
      return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
    }
    return { ok: true, value: { taskId } };
  }

  /**
   * —— POST /api/publish：202 + taskId，进度走 SSE（studio-http.md §3）——
   *
   * 服务端内部调 `runPublish`（与 CLI 同一实现，不经 HTTP、不复制发布逻辑）：强制重建、
   * 清单核对、发布级检查、`publish-record.json` 全在内核。Studio 侧 `noCommit: true`——
   * 发布的 git 记录语义（§7「发布记录与输入状态成对」）归 CLI 场景；Studio 界面
   * 仅对素材元数据（`kind: 'asset'`）与回收站增删改等受控操作写隔离提交，此处不再追加。
   */
  async startPublish(): Promise<ServiceResult<{ taskId: string }>> {
    const root = this.activeRoot;
    if (root === null) {
      return preconditionFailure('not-a-project');
    }
    if (this.rollbackInFlight) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'publish-in-progress' },
      });
    }
    await this.saveQueue;
    if (this.rollbackInFlight) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'publish-in-progress' },
      });
    }
    const total = await this.readDeclaredLocaleTotal(root);
    const taskId = this.options.newId();
    // 先提交再分流：忙/闲的判定与提交之间没有 await，第二个请求拿到的分支由
    // **提交时**执行槽里的任务种类决定（studio-http.md §3 /api/publish 行）。
    if (this.rollbackInFlight) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'publish-in-progress' },
      });
    }
    let resolvePublish: (() => void) | undefined;
    const publishDone = new Promise<void>((resolve) => {
      resolvePublish = resolve;
    });
    const pendingSaves = this.saveQueue;
    const previousBuildPromise = this.activeBuildPromise;
    this.activeBuildPromise = publishDone;
    const accepted = this.options.runner.submit(taskId, total, 'publish', async () => {
      try {
        await pendingSaves;
        const outcome = await runPublish(this.commandContext(), {
          global: { root, waitSeconds: 0, noCommit: true, quiet: true },
          publish: { locales: [], excludes: [] },
        });
        const value = outcome.value;
        if (isPublishValue(value)) {
          if (this.options.onPublished !== undefined) {
            const synced = await this.options.onPublished({
              root,
              publishId: value.publishId,
              locales: value.locales,
            });
            if (!synced.ok) {
              return { ok: false, errorKind: synced.errorKind, publish: true };
            }
          }
          return {
            ok: true,
            publish: true,
            buildId: value.buildId,
            locales: value.locales,
            artifacts: value.artifacts.map((artifact) => artifact.dir),
          };
        }
        return buildTaskFailure(outcome.failure, true);
      } finally {
        if (this.activeBuildPromise === publishDone) {
          this.activeBuildPromise = null;
        }
        resolvePublish?.();
      }
    });
    if (!accepted) {
      if (this.activeBuildPromise === publishDone) {
        this.activeBuildPromise = previousBuildPromise;
      }
      resolvePublish?.();
      // 发布已在跑：同一时刻最多一个发布任务（「当前状态不接受第二次发布」→ precondition）。
      // 占着执行槽的是构建时回 locked（另一个任务占槽，与 build 同款）。
      if (this.options.runner.runningKind === 'publish') {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'publish-in-progress' },
        });
      }
      return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
    }
    return { ok: true, value: { taskId } };
  }

  /** 与 startPublish/startBuild 互斥执行线上发布版本回退。 */
  async runWithPublishRollbackGuard<T>(
    fn: () => Promise<ServiceResult<T>>,
  ): Promise<ServiceResult<T>> {
    if (this.rollbackInFlight || this.options.runner.runningKind === 'publish') {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'publish-in-progress' },
      });
    }
    if (this.options.runner.runningKind !== null) {
      return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
    }
    this.rollbackInFlight = true;
    try {
      return await fn();
    } finally {
      this.rollbackInFlight = false;
    }
  }

  private commandContext(): CommandContext {
    return { cwd: process.cwd(), deps: this.deps, json: true };
  }

  isOwnTransientSaveLock(lock: { readonly pid: number; readonly mode?: string } | null): boolean {
    return (
      lock !== null &&
      this.inProcessSaveDepth > 0 &&
      lock.pid === process.pid &&
      (lock.mode ?? 'process') === 'process'
    );
  }

  /** 锁快照只读：读不出来时显式标记 `lockUnreadable: true` 而不伪造 pid/host（ADR-0019 / V-29）。 */
  private async lockState(
    root: string,
  ): Promise<{ readonly lock: unknown; readonly lockUnreadable: boolean }> {
    const read = await readLockInfo(root);
    if (!read.ok) {
      return { lock: null, lockUnreadable: true };
    }
    if (read.value === null) {
      return { lock: null, lockUnreadable: false };
    }
    if (this.isOwnTransientSaveLock(read.value)) {
      return { lock: null, lockUnreadable: false };
    }
    return { lock: toLockSnapshot(read.value), lockUnreadable: false };
  }

  private async applyPatch(root: string, input: SaveInput): Promise<ServiceResult<SaveValue>> {
    switch (input.kind) {
      case 'project':
        return this.applyProjectPatch(root, input.patch);
      case 'page':
      case 'work':
        return this.applyEntityPatch(root, input.kind, input.id, input.patch);
      case 'collection':
        return this.applyCollectionPatch(root, input.id, input.patch);
      case 'asset':
        return this.applyAssetPatch(root, input.id, input.patch);
    }
  }

  private async applyProjectPatch(
    root: string,
    patch: Record<string, unknown>,
  ): Promise<ServiceResult<SaveValue>> {
    const current = await readProjectDocument(root);
    if (!current.ok) {
      return schemaFailure(PROJECT_FILE_NAME, {
        issues: [{ code: 'schema.invalid', path: [PROJECT_FILE_NAME] }],
      });
    }
    // 项目文档的版本门（W16 S7 P3 G01，ADR-0078 / D-227，data-model.md §11.3-5）：
    // v1 项目维持只读——site / navigation / settings / addresses / 其他顶层字段与空补丁
    // 一律拒写。判定用的是锁内这次读盘（不用 open 缓存，也不用 save() 锁外那次只为选
    // 锁用途的读），并且必须先于导航槽位校验、schema 校验、任何落盘、镜像回写与
    // recordSaved；失败形状与页面版本门、组合保存同款：precondition / invalid-state。
    if (current.value.kind !== 'v2') {
      return preconditionFailure('invalid-state', PROJECT_FILE_NAME);
    }
    // 导航写路径（ADR-0057 §2.2-4）：`Project.navigation` 是唯一真相，写入前校验
    // 槽位 order 不重复（`nav-slot-occupied`，ADR-0037 §2.4 的既有 token），写入后
    // 同锁回写受影响页面 frontmatter 的 `inNavigation`（两处字面一致）。pageId 的
    // 存在性仍归检查链（I-10 / CHK-*），这里不做写时拦截。形状不对（非数组 / 成员
    // 不是映射）不在这里拦——交给下面的 ProjectV2Schema 按既有 schema 失败口径报。
    if ('navigation' in patch) {
      const requested = patch['navigation'];
      if (
        Array.isArray(requested) &&
        requested.every(
          (entry) => typeof entry === 'object' && entry !== null && !Array.isArray(entry),
        )
      ) {
        const orders = requested.map((entry) => (entry as Record<string, unknown>)['order']);
        if (new Set(orders).size !== orders.length) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'nav-slot-occupied', path: PROJECT_FILE_NAME },
          });
        }
      }
    }
    const nextPatch: Record<string, unknown> = { ...patch };
    if ('addresses' in patch) {
      const addressValidationError = validateAddressBookShape(patch['addresses']);
      if (addressValidationError !== null) {
        return addressValidationError;
      }
      const semanticError = await validateProjectAddressMutations(
        root,
        current.value.value.addresses,
        patch['addresses'] as Record<string, Record<string, string>>,
      );
      if (semanticError !== null) {
        return semanticError;
      }
    }
    if ('site' in patch) {
      const incomingSite = patch['site'];
      if (
        typeof incomingSite === 'object' &&
        incomingSite !== null &&
        !Array.isArray(incomingSite)
      ) {
        const sitePatch = incomingSite as Record<string, unknown>;
        const readonlyKeys = ['styleFamily', 'favicon'] as const;
        for (const key of readonlyKeys) {
          if (
            key in sitePatch &&
            canonicalJson(sitePatch[key]) !== canonicalJson(current.value.value.site[key])
          ) {
            return preconditionFailure('invalid-state', PROJECT_FILE_NAME);
          }
        }
        const updatingLocales = 'locales' in sitePatch || 'sourceLocale' in sitePatch;
        let nextLocalesList: string[] | undefined;
        if (updatingLocales) {
          const rawLocales =
            'locales' in sitePatch ? sitePatch['locales'] : current.value.value.site.locales;
          const rawSourceLocale =
            'sourceLocale' in sitePatch
              ? sitePatch['sourceLocale']
              : current.value.value.site.sourceLocale;
          if (
            !Array.isArray(rawLocales) ||
            rawLocales.length === 0 ||
            !rawLocales.every((loc): loc is string => typeof loc === 'string')
          ) {
            return schemaFailure(PROJECT_FILE_NAME, {
              issues: [{ code: 'invalid_type', path: ['site', 'locales'] }],
            });
          }
          if (new Set(rawLocales).size !== rawLocales.length) {
            return preconditionFailure('invalid-state', PROJECT_FILE_NAME);
          }
          if (typeof rawSourceLocale !== 'string' || !rawLocales.includes(rawSourceLocale)) {
            return preconditionFailure('invalid-state', PROJECT_FILE_NAME);
          }
          nextLocalesList = [...rawLocales];
        }
        if (typeof sitePatch['name'] === 'string' && sitePatch['name'].trim() === '') {
          return schemaFailure(PROJECT_FILE_NAME, {
            issues: [{ code: 'too_small', path: ['site', 'name'] }],
          });
        }
        let nextSite: Record<string, unknown> = {
          ...current.value.value.site,
          ...sitePatch,
        };
        if ('footer' in sitePatch && isPlainRecord(sitePatch['footer'])) {
          const cleanedFooter: Record<string, string> = {};
          const rawFooter = sitePatch['footer'];
          let allStrings = true;
          for (const [loc, val] of Object.entries(rawFooter)) {
            if (typeof val !== 'string') {
              allStrings = false;
              break;
            }
            if (val.trim() !== '') {
              cleanedFooter[loc] = val;
            }
          }
          if (allStrings) {
            nextSite = { ...nextSite, footer: cleanedFooter };
          }
        }
        if ('footerLinks' in sitePatch) {
          const rawFooterLinks = sitePatch['footerLinks'];
          if (rawFooterLinks === undefined || rawFooterLinks === null) {
            const { footerLinks: _removed, ...restSite } = nextSite;
            nextSite = restSite;
          } else if (Array.isArray(rawFooterLinks)) {
            if (rawFooterLinks.length === 0) {
              const { footerLinks: _removed, ...restSite } = nextSite;
              nextSite = restSite;
            } else {
              const normalizedLinks = (rawFooterLinks as readonly unknown[]).map(
                (entry: unknown): unknown => {
                  if (!isPlainRecord(entry) || !isPlainRecord(entry['label'])) {
                    return entry;
                  }
                  const cleanedLabel: Record<string, string> = {};
                  let allStrings = true;
                  for (const [loc, val] of Object.entries(entry['label'])) {
                    if (typeof val !== 'string') {
                      allStrings = false;
                      break;
                    }
                    if (val.trim() !== '') {
                      cleanedLabel[loc] = val.trim();
                    }
                  }
                  if (!allStrings) {
                    return entry;
                  }
                  const normalizedEntry: Record<string, unknown> = {
                    ...entry,
                    label: cleanedLabel,
                  };
                  if (typeof normalizedEntry['url'] === 'string') {
                    normalizedEntry['url'] = normalizedEntry['url'].trim();
                  }
                  if (normalizedEntry['icon'] === undefined || normalizedEntry['icon'] === 'none') {
                    delete normalizedEntry['icon'];
                  }
                  return normalizedEntry;
                },
              );
              nextSite = { ...nextSite, footerLinks: normalizedLinks };
            }
          }
        }
        if ('theme' in sitePatch) {
          const rawTheme = sitePatch['theme'];
          if (typeof rawTheme === 'object' && rawTheme !== null && !Array.isArray(rawTheme)) {
            const incomingTheme = Object.fromEntries(
              Object.entries(rawTheme as Record<string, unknown>).filter(
                ([, value]) => value !== undefined,
              ),
            );
            nextSite = {
              ...nextSite,
              theme: {
                ...(current.value.value.site.theme ?? {}),
                ...incomingTheme,
              },
            };
          }
        }
        nextPatch['site'] = nextSite;
        if (nextLocalesList !== undefined) {
          const baseAddresses = isPlainRecord(nextPatch['addresses'])
            ? cloneAddressBook(nextPatch['addresses'])
            : cloneAddressBook(current.value.value.addresses);
          const homePageId = await findHomePageId(root);
          let addressesChanged = false;
          for (const locale of nextLocalesList) {
            const existing = baseAddresses[locale];
            if (existing === undefined) {
              baseAddresses[locale] = homePageId !== null ? { [homePageId]: 'index' } : {};
              addressesChanged = true;
            } else if (
              homePageId !== null &&
              existing[homePageId] === undefined &&
              !Object.values(existing).includes('index')
            ) {
              baseAddresses[locale] = { ...existing, [homePageId]: 'index' };
              addressesChanged = true;
            }
          }
          if (addressesChanged) {
            nextPatch['addresses'] = baseAddresses;
          }
        }
      }
    }
    const hasTopLevelDefaultLightbox = 'defaultLightbox' in nextPatch;
    const topLevelDefaultLightbox = nextPatch['defaultLightbox'];
    if (hasTopLevelDefaultLightbox) {
      delete nextPatch['defaultLightbox'];
    }
    const hasTopLevelLocaleSwitcher = 'localeSwitcher' in nextPatch;
    const topLevelLocaleSwitcher = nextPatch['localeSwitcher'];
    if (hasTopLevelLocaleSwitcher) {
      delete nextPatch['localeSwitcher'];
    }
    if ('settings' in patch || hasTopLevelDefaultLightbox || hasTopLevelLocaleSwitcher) {
      const incomingSettings = 'settings' in patch ? patch['settings'] : {};
      if (
        typeof incomingSettings === 'object' &&
        incomingSettings !== null &&
        !Array.isArray(incomingSettings)
      ) {
        const settingsPatch = incomingSettings as Record<string, unknown>;
        const currentSettings = current.value.value.settings;
        if ('params' in settingsPatch && settingsPatch['params'] !== undefined) {
          if (!isPlainRecord(settingsPatch['params'])) {
            return schemaFailure(PROJECT_FILE_NAME, {
              issues: [{ code: 'invalid_type', path: ['settings', 'params'] }],
            });
          }
        }
        const nextSettings: Record<string, unknown> = {
          ...currentSettings,
          ...settingsPatch,
          params: isPlainRecord(settingsPatch['params'])
            ? {
                ...currentSettings.params,
                ...settingsPatch['params'],
              }
            : currentSettings.params,
        };
        if ('mediaProtection' in settingsPatch) {
          const incomingMp = settingsPatch['mediaProtection'];
          if (incomingMp === null || incomingMp === undefined) {
            delete nextSettings['mediaProtection'];
          } else if (typeof incomingMp === 'object' && !Array.isArray(incomingMp)) {
            const mpRecord = incomingMp as Record<string, unknown>;
            const prevMp = currentSettings.mediaProtection;
            nextSettings['mediaProtection'] = {
              ...(prevMp ?? {}),
              ...mpRecord,
            };
          }
        }
        if (hasTopLevelDefaultLightbox && !('defaultLightbox' in settingsPatch)) {
          if (topLevelDefaultLightbox === null || topLevelDefaultLightbox === undefined) {
            delete nextSettings['defaultLightbox'];
          } else {
            nextSettings['defaultLightbox'] = topLevelDefaultLightbox;
          }
        } else if (
          'defaultLightbox' in settingsPatch &&
          (settingsPatch['defaultLightbox'] === null ||
            settingsPatch['defaultLightbox'] === undefined)
        ) {
          delete nextSettings['defaultLightbox'];
        }
        if (hasTopLevelLocaleSwitcher && !('localeSwitcher' in settingsPatch)) {
          if (topLevelLocaleSwitcher === null || topLevelLocaleSwitcher === undefined) {
            delete nextSettings['localeSwitcher'];
          } else {
            nextSettings['localeSwitcher'] = topLevelLocaleSwitcher;
          }
        } else if (
          'localeSwitcher' in settingsPatch &&
          (settingsPatch['localeSwitcher'] === null ||
            settingsPatch['localeSwitcher'] === undefined)
        ) {
          delete nextSettings['localeSwitcher'];
        }
        nextPatch['settings'] = nextSettings;
      }
    }
    const merged = { ...current.value.value, ...nextPatch };
    const parsed = ProjectV2Schema.safeParse(merged);
    if (!parsed.success) {
      return schemaFailure(PROJECT_FILE_NAME, parsed.error);
    }
    await writeProjectV2(root, parsed.data);
    // project.json 已写成功（权威源在前）：镜像回写失败不回滚权威导航，但已写入的
    // 文件必须先 recordSaved（递增 revision 并抑制监听），再按 env 报——见 syncNavigationMirror。
    const written: string[] = [PROJECT_FILE_NAME];
    if ('navigation' in patch) {
      try {
        await syncNavigationMirror(root, parsed.data.navigation, written);
      } catch (error) {
        this.recordSaved(written);
        return ioFailure(error);
      }
    }
    return this.recordSaved(written);
  }

  /**
   * 作品/合集写面的版本门（W16 S7 P3 G01，ADR-0078 / D-227，data-model.md §11.3-5）：
   * v1 项目维持只读。判定用**锁内这次读盘**（调用链 save() → withWriteLock → applyPatch
   * → 调用方；不用 open 缓存，也不用 save() 锁外那次只为选锁用途的读）。返回 null =
   * 可以继续；否则把失败原样交回调用方——读盘抛错走既有 env 信封，读不出文档（未来
   * 版本）或不是 v2 一律 precondition / invalid-state，path 是实际受保护实体路径。
   * 拒绝必须发生在读实体、schema 校验、任何落盘与 recordSaved 之前；page 分支
   * （page-save-readonly-guard 切片）在页面 schema 成功后调同一门（ULID/读实体/
   * body 类型/schema 的既有优先级保持），project 分支有自己的内联门
   * （project-write-guard 切片），互不回改。
   */
  private async readLockedV2Project(
    root: string,
    rejectPath: string,
  ): Promise<
    | { readonly ok: true; readonly project: ProjectV2 }
    | { readonly ok: false; readonly failure: StudioFailure }
  > {
    let document: Awaited<ReturnType<typeof readProjectDocument>>;
    try {
      document = await readProjectDocument(root);
    } catch (error) {
      return { ok: false, failure: ioFailure(error) };
    }
    if (!document.ok || document.value.kind !== 'v2') {
      return { ok: false, failure: preconditionFailure('invalid-state', rejectPath) };
    }
    return { ok: true, project: document.value.value };
  }

  /**
   * 页面/作品：`content/<pages|works>/<id>.md` 的 frontmatter 合并。正文默认
   * 原样保留；补丁带 `body` 键时整体替换（work 与 page 同款特权，studio-http.md
   * §3 注，ADR-0026 拍板）。
   */
  private async applyEntityPatch(
    root: string,
    kind: 'page' | 'work',
    id: string,
    patch: Record<string, unknown>,
  ): Promise<ServiceResult<SaveValue>> {
    // id 直接拼进文件路径：不是 ULID 一律拒收（路径遍历在这里就死掉）。
    if (!ID_PATTERN.test(id)) {
      return usageFailureOf('id', 'ULID', id);
    }
    const dir = kind === 'page' ? pagesDirPath(root) : worksDirPath(root);
    const file = join(dir, `${id}.md`);
    const relativePath = toPosix(relative(root, file));

    // 作品写面版本门（W16 S7 P3 G01，ADR-0078 / D-227）：v1 项目的标题/元信息/正文
    // 补丁与空补丁一律拒写。锁内仅读一次 project.json 并复用 sourceLocale（W-51）。
    let lockedProject: ProjectV2 | null = null;
    let pageProjectGateResult:
      | { readonly ok: true; readonly project: ProjectV2 }
      | { readonly ok: false; readonly failure: StudioFailure }
      | null = null;
    if (kind === 'work') {
      const checked = await this.readLockedV2Project(root, relativePath);
      if (!checked.ok) {
        return checked.failure;
      }
      lockedProject = checked.project;
    }

    // W-05：禁止通过补丁篡改不可变字段（id / kind / createdAt），防止文件名脱节、重复 ID 或单图/组照原地变形。
    const immutableErr = rejectImmutableKeys(patch);
    if (immutableErr !== null) {
      return immutableErr;
    }

    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return preconditionFailure('invalid-state', relativePath);
      }
      return ioFailure(error);
    }

    const front = readFrontMatter(text);
    if (typeof front !== 'object' || front === null || Array.isArray(front)) {
      return schemaFailure(relativePath, {
        issues: [{ code: 'schema.invalid', path: ['frontmatter'] }],
      });
    }
    // studio-http.md §3 注（ADR-0026 §3-4 拍板，2026-10-19）：work 与 page 补丁都
    // 允许 `body` 键写正文。正文不是 frontmatter 字段，先摘出来、不进 Page/WorkSchema；
    // 不给 body 就是「正文原样保留」，给了就整体替换。文件读取在 withWriteLock 内，
    // 锁内读到的就是最新盘面。
    let patchFields = patch;
    let bodyOverride: string | undefined;
    if ('body' in patch) {
      const requested = patch['body'];
      if (typeof requested !== 'string') {
        return usageFailureOf('body', 'string', typeof requested);
      }
      const { body: _dropped, ...rest } = patch;
      patchFields = rest;
      bodyOverride = requested;
    }
    const body = bodyOverride ?? readFrontMatterBody(text);
    if (kind === 'page') {
      pageProjectGateResult = await this.readLockedV2Project(root, relativePath);
      if (pageProjectGateResult.ok) {
        lockedProject = pageProjectGateResult.project;
      }
    }
    const sourceLocale = lockedProject?.site.sourceLocale ?? 'zh-CN';
    const existingRecord = front as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...existingRecord, ...patchFields };
    syncPrimaryWithLocalized({
      sourceLocale,
      primaryKey: 'title',
      localizedKey: 'titleLocalized',
      existing: existingRecord,
      patch: patchFields,
      merged,
    });
    if (kind === 'work' && merged['kind'] === 'series') {
      // W-19：组照 members 去重并保序，防止重复成员破坏计数与 I-08 校验。
      if (
        Array.isArray(merged['members']) &&
        merged['members'].every((item): item is string => typeof item === 'string')
      ) {
        merged['members'] = [...new Set(merged['members'])];
      }
      const membersList = Array.isArray(merged['members'])
        ? merged['members'].filter((item): item is string => typeof item === 'string')
        : [];
      // W-19 / I-06：显式传入不在 members 中的 coverAssetId 拒绝；若因改 members 移除了旧封面且未显式指定新封面，自动复位为 null。
      if ('coverAssetId' in patchFields) {
        const requestedCover = patchFields['coverAssetId'];
        if (
          typeof requestedCover === 'string' &&
          ID_PATTERN.test(requestedCover) &&
          !membersList.includes(requestedCover)
        ) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'cover-not-in-members', path: relativePath },
          });
        }
      } else if (
        typeof merged['coverAssetId'] === 'string' &&
        !membersList.includes(merged['coverAssetId'])
      ) {
        merged['coverAssetId'] = null;
      }
      // W-19 / W-50：仅组照执行 sceneNotes 多语言同步，且每次保存组照都裁剪孤儿 sceneNotes 键（不只在改 members 时）。
      syncSceneNotesWithLocalized({
        sourceLocale,
        existing: existingRecord,
        patch: patchFields,
        merged,
      });
      pruneOrphanSeriesSceneNotes(merged);
    }
    const parsed =
      kind === 'work'
        ? WorkSchema.safeParse(merged)
        : 'layout' in merged
          ? PageV2Schema.safeParse(merged)
          : PageSchema.safeParse(merged);
    if (!parsed.success) {
      return schemaFailure(relativePath, parsed.error);
    }
    if (kind === 'page') {
      // 页面写面版本门（W16 S7 P3 G01，ADR-0078 / D-227）：门在页面 schema 校验之后、
      // 写盘与 recordSaved 之前，复用锁内本次读取结果（W-51）。
      if (pageProjectGateResult !== null && !pageProjectGateResult.ok) {
        return pageProjectGateResult.failure;
      }
      // SRV-03：禁止撤下首页。
      if (existingRecord['kind'] === 'home' && parsed.data.withdrawn === true) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'home-protected', path: relativePath },
        });
      }
      // SRV-03：校验 order 非负整数与 parentId 结构完整性（防自环、祖先成环、非法父页及破坏 I-07）。
      const pageData = parsed.data as Page | PageV2;
      if ('order' in patchFields) {
        if (!Number.isInteger(pageData.order) || pageData.order < 0) {
          return usageFailureOf('order', '非负整数', String(patchFields['order']));
        }
      }
      if ('parentId' in patchFields) {
        const nextParentId = pageData.parentId;
        const prevParentId =
          typeof existingRecord['parentId'] === 'string' ? existingRecord['parentId'] : null;
        if (nextParentId === id) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'parent-cycle', path: relativePath },
          });
        }
        if (nextParentId !== prevParentId) {
          if (
            nextParentId !== null &&
            (pageData.kind === 'home' || pageData.kind === 'detail-preset')
          ) {
            return failureOf({
              errorKind: 'precondition',
              precondition: { reason: 'invalid-parent', path: relativePath },
            });
          }
          const tolerantPages = await readPageDocumentsTolerant(root);
          const allPages = tolerantPages.pages.map((doc) => doc.value);
          if (nextParentId !== null) {
            const parentPage = allPages.find((entry) => entry.id === nextParentId);
            if (
              parentPage === undefined ||
              parentPage.withdrawn ||
              parentPage.kind === 'home' ||
              parentPage.kind === 'detail-preset'
            ) {
              return failureOf({
                errorKind: 'precondition',
                precondition: { reason: 'invalid-parent', path: relativePath },
              });
            }
            const visited = new Set<string>();
            let cursor: string | null = nextParentId;
            while (cursor !== null && !visited.has(cursor)) {
              if (cursor === id) {
                return failureOf({
                  errorKind: 'precondition',
                  precondition: { reason: 'parent-cycle', path: relativePath },
                });
              }
              visited.add(cursor);
              cursor = allPages.find((entry) => entry.id === cursor)?.parentId ?? null;
            }
          }
          if (lockedProject !== null) {
            const broken = findBrokenSubtreeAddresses(
              allPages,
              lockedProject.addresses,
              id,
              nextParentId,
            );
            if (broken.length > 0) {
              return {
                ok: false,
                errorKind: 'precondition',
                precondition: { reason: 'invalid-state', path: relativePath },
                children: broken,
              } as StudioFailure;
            }
          }
        }
      }
      // W-20：校验用户传入的页面标题与多语言译名不超过 I-03（20 字素）。
      if ('title' in patchFields || 'titleLocalized' in patchFields) {
        const titleErr = validateOptionalTitleLength(
          parsed.data.title,
          parsed.data.titleLocalized,
          'title',
          'titleLocalized',
          false,
        );
        if (titleErr !== null) {
          return titleErr;
        }
      }
      if ('layout' in parsed.data) {
        // 真实 v2 的 block 草稿校验（G02 起既有）：空 blocks 不触资源，校验语义不变。
        const validation = await validateBlockPageDraft(root, parsed.data, {
          toolVersion: this.options.appVersion,
          ...(this.deps.productionStyleFamilyRoots === undefined
            ? {}
            : { productionStyleFamilyRoots: this.deps.productionStyleFamilyRoots }),
        });
        if (!validation.ok) return failureOf(validation.failure);
      }
    }
    if (kind === 'work') {
      // W-20：校验用户传入的作品标题与多语言译名不超过 I-03（20 字素）。
      if ('title' in patchFields || 'titleLocalized' in patchFields) {
        const titleErr = validateOptionalTitleLength(
          parsed.data.title,
          parsed.data.titleLocalized,
          'title',
          'titleLocalized',
          false,
        );
        if (titleErr !== null) {
          return titleErr;
        }
      }
      // W-19：若补丁改动了 assetId 或 members，校验被引用的素材存在于 content/assets.json。
      if (
        ('assetId' in patchFields && 'kind' in parsed.data && parsed.data.kind === 'single') ||
        ('members' in patchFields && 'kind' in parsed.data && parsed.data.kind === 'series')
      ) {
        const knownAssets = await readKnownAssetIds(root);
        if (!knownAssets.ok) {
          return knownAssets.failure;
        }
        const referenced =
          parsed.data.kind === 'single' ? [parsed.data.assetId] : parsed.data.members;
        if (referenced.some((assetId) => !knownAssets.ids.has(assetId))) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'not-found', path: 'content/assets.json' },
          });
        }
      }
      // W-51：仅在单图作品的 assetId 发生变更时扫描 content/works/ 检查 CHK-05 冲突，并使用大小写不敏感后缀匹配。
      if ('kind' in parsed.data && parsed.data.kind === 'single') {
        const prevAssetId =
          typeof existingRecord['assetId'] === 'string' ? existingRecord['assetId'] : null;
        const nextAssetId = parsed.data.assetId;
        if ('assetId' in patchFields && nextAssetId !== prevAssetId) {
          const ownFileLower = `${id.toLowerCase()}.md`;
          const workFiles = await readdir(dir).catch(() => []);
          for (const name of workFiles) {
            const lower = name.toLowerCase();
            if (!lower.endsWith('.md') || lower === ownFileLower) {
              continue;
            }
            const otherText = await readFile(join(dir, name), 'utf8').catch(() => null);
            if (otherText === null) continue;
            const otherFront = readFrontMatter(otherText);
            if (
              typeof otherFront === 'object' &&
              otherFront !== null &&
              !Array.isArray(otherFront) &&
              (otherFront as Record<string, unknown>)['kind'] === 'single' &&
              (otherFront as Record<string, unknown>)['assetId'] === nextAssetId
            ) {
              return preconditionFailure('invalid-state', relativePath);
            }
          }
        }
      }
    }
    await writeTextAtomic(file, writeFrontMatter(parsed.data, body));
    return this.recordSaved([relativePath]);
  }

  /** 合集：`content/collections.json` 数组里按 id 定位一条，改完整数组原子写回。 */
  private async applyCollectionPatch(
    root: string,
    id: string,
    patch: Record<string, unknown>,
  ): Promise<ServiceResult<SaveValue>> {
    // W-18：校验 id 形状（与 entity/asset 一致）。
    if (!ID_PATTERN.test(id)) {
      return usageFailureOf('id', 'ULID', id);
    }
    const file = collectionsFilePath(root);
    const relativePath = toPosix(relative(root, file));

    // 合集写面版本门（W16 S7 P3 G01，ADR-0078 / D-227）：锁内单次读取 project.json 并复用 sourceLocale（W-51）。
    const checked = await this.readLockedV2Project(root, relativePath);
    if (!checked.ok) {
      return checked.failure;
    }

    // W-05：禁止通过补丁篡改不可变字段（id / kind / createdAt）。
    const immutableErr = rejectImmutableKeys(patch);
    if (immutableErr !== null) {
      return immutableErr;
    }

    let list: unknown[];
    try {
      const parsedJson: unknown = JSON.parse(
        (await readFile(file, 'utf8')).replace(/^\uFEFF/u, ''),
      );
      if (!Array.isArray(parsedJson)) {
        return schemaFailure(relativePath, {
          issues: [{ code: 'schema.invalid', path: [] }],
        });
      }
      list = parsedJson;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return preconditionFailure('invalid-state', relativePath);
      }
      if (error instanceof SyntaxError) {
        return schemaFailure(relativePath, { issues: [{ code: 'schema.invalid', path: [] }] });
      }
      return ioFailure(error);
    }

    const index = list.findIndex((entry) => readEntryId(entry) === id);
    if (index < 0) {
      return preconditionFailure('invalid-state', relativePath);
    }
    const entry = list[index];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return schemaFailure(relativePath, {
        issues: [{ code: 'schema.invalid', path: [index] }],
      });
    }
    // 换父的跨条目校验（studio-http.md §3，ADR-0026 §3-3；W-18 增补禁止挂在已撤下父合集下）：
    if ('parentId' in patch) {
      const requested = patch['parentId'];
      if (typeof requested === 'string' && ID_PATTERN.test(requested)) {
        const parentEntry = list.find((other) => readEntryId(other) === requested);
        const parentWithdrawn = isPlainRecord(parentEntry) && parentEntry['withdrawn'] === true;
        if (parentEntry === undefined || parentWithdrawn) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'invalid-parent', path: relativePath },
          });
        }
        if (requested === id || isDescendant(list, id, requested)) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'parent-cycle', path: relativePath },
          });
        }
      }
    }
    const sourceLocale = checked.project.site.sourceLocale;
    const existingRecord = entry as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...existingRecord, ...patch };
    // W-18：workIds 去重并禁止新增不存在或已撤下的作品；保留盘上已有的旧成员，允许排序、调整活动作品或移除坏项修复合集。
    if (
      'workIds' in patch &&
      Array.isArray(patch['workIds']) &&
      patch['workIds'].every(
        (item): item is string => typeof item === 'string' && ID_PATTERN.test(item),
      )
    ) {
      const dedupedWorkIds = [...new Set(patch['workIds'])];
      const activeWorks = await readActiveWorkIds(root);
      if (!activeWorks.ok) {
        return activeWorks.failure;
      }
      const existingWorkIds = Array.isArray(existingRecord['workIds'])
        ? existingRecord['workIds'].filter((item): item is string => typeof item === 'string')
        : [];
      const existingSet = new Set(existingWorkIds);
      const addedInvalid = dedupedWorkIds.some(
        (wid) => !activeWorks.ids.has(wid) && !existingSet.has(wid),
      );
      if (addedInvalid) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'not-found', path: 'content/works' },
        });
      }
      merged['workIds'] = dedupedWorkIds;
    }
    syncPrimaryWithLocalized({
      sourceLocale,
      primaryKey: 'name',
      localizedKey: 'nameLocalized',
      existing: existingRecord,
      patch,
      merged,
    });
    const parsed = CollectionSchema.safeParse(merged);
    if (!parsed.success) {
      return schemaFailure(relativePath, parsed.error);
    }
    // W-20：合集名称 trim 后必须为 1–20 个字素，多语言名称不得超过 20 个字素。
    if ('name' in patch || 'nameLocalized' in patch) {
      const nameErr = validateOptionalTitleLength(
        parsed.data.name,
        parsed.data.nameLocalized,
        'name',
        'nameLocalized',
        true,
      );
      if (nameErr !== null) {
        return nameErr;
      }
    }
    list[index] = parsed.data;
    await writeTextAtomic(file, canonicalJson(list));
    return this.recordSaved([relativePath]);
  }

  /** 素材：`content/assets.json` 仅开放受控的 title / text / locationName / manual params 补丁。 */
  private async applyAssetPatch(
    root: string,
    id: string,
    patch: Record<string, unknown>,
  ): Promise<ServiceResult<SaveValue>> {
    if (!ID_PATTERN.test(id)) {
      return usageFailureOf('id', 'ULID', id);
    }
    const file = assetsIndexFilePath(root);
    const relativePath = toPosix(relative(root, file));

    const checked = await this.readLockedV2Project(root, relativePath);
    if (!checked.ok) {
      return checked.failure;
    }

    const allowedKeys = new Set([
      'title',
      'titleLocalized',
      'text',
      'locationName',
      'params',
      'rating',
      'pickFlag',
      'rotation',
      'focalPoint',
    ]);
    for (const key of Object.keys(patch)) {
      if (!allowedKeys.has(key)) {
        return usageFailureOf(
          'patch',
          'title | titleLocalized | text | locationName | params | rating | pickFlag | rotation | focalPoint',
          key,
        );
      }
    }

    let list: unknown[];
    try {
      const parsedJson: unknown = JSON.parse(
        (await readFile(file, 'utf8')).replace(/^\uFEFF/u, ''),
      );
      if (!Array.isArray(parsedJson)) {
        return schemaFailure(relativePath, {
          issues: [{ code: 'schema.invalid', path: [] }],
        });
      }
      list = parsedJson;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return preconditionFailure('invalid-state', relativePath);
      }
      if (error instanceof SyntaxError) {
        return schemaFailure(relativePath, { issues: [{ code: 'schema.invalid', path: [] }] });
      }
      return ioFailure(error);
    }

    const index = list.findIndex((entry) => readEntryId(entry) === id);
    if (index < 0) {
      return preconditionFailure('invalid-state', relativePath);
    }
    const entry = list[index];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return schemaFailure(relativePath, {
        issues: [{ code: 'schema.invalid', path: [index] }],
      });
    }

    const entryRecord = entry as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...entryRecord };
    if ('title' in patch) {
      merged['title'] = patch['title'];
    }
    if ('titleLocalized' in patch) {
      merged['titleLocalized'] = patch['titleLocalized'];
    }
    const assetSourceLocale = checked.project.site.sourceLocale;
    syncPrimaryWithLocalized({
      sourceLocale: assetSourceLocale,
      primaryKey: 'title',
      localizedKey: 'titleLocalized',
      existing: entryRecord,
      patch,
      merged,
    });
    if ('text' in patch) {
      merged['text'] = patch['text'];
    }
    if ('locationName' in patch) {
      const nextLoc = patch['locationName'];
      if (nextLoc === null || nextLoc === undefined) {
        delete merged['locationName'];
      } else if (
        typeof nextLoc === 'object' &&
        !Array.isArray(nextLoc) &&
        Object.values(nextLoc as Record<string, unknown>).every((val) => typeof val === 'string')
      ) {
        const cleaned: Record<string, string> = {};
        for (const [loc, val] of Object.entries(nextLoc as Record<string, string>)) {
          const trimmed = val.trim();
          if (trimmed !== '') {
            cleaned[loc] = trimmed;
          }
        }
        if (Object.keys(cleaned).length === 0) {
          delete merged['locationName'];
        } else {
          merged['locationName'] = cleaned;
        }
      } else {
        merged['locationName'] = nextLoc;
      }
    }
    if ('params' in patch) {
      const incomingParams = patch['params'];
      if (!Array.isArray(incomingParams)) {
        return usageFailureOf('params', 'ParamItem[] (source: "manual")', typeof incomingParams);
      }
      const manualParams: ParamItem[] = [];
      for (const item of incomingParams) {
        const itemParsed = ParamItemSchema.safeParse(item);
        if (!itemParsed.success) {
          return schemaFailure(relativePath, itemParsed.error);
        }
        if (itemParsed.data.source !== 'manual') {
          return usageFailureOf('params', 'source === "manual"', itemParsed.data.source);
        }
        manualParams.push(itemParsed.data);
      }
      const existingExifParams = Array.isArray(entryRecord['params'])
        ? entryRecord['params'].filter(
            (item): item is Record<string, unknown> =>
              typeof item === 'object' &&
              item !== null &&
              !Array.isArray(item) &&
              (item as { source?: unknown }).source === 'exif',
          )
        : [];
      merged['params'] = [...existingExifParams, ...manualParams];
    }
    if ('rating' in patch) {
      const nextRating = patch['rating'];
      if (nextRating === null || nextRating === undefined) {
        delete merged['rating'];
      } else {
        merged['rating'] = nextRating;
      }
    }
    if ('pickFlag' in patch) {
      const nextPickFlag = patch['pickFlag'];
      if (nextPickFlag === null || nextPickFlag === undefined) {
        delete merged['pickFlag'];
      } else {
        merged['pickFlag'] = nextPickFlag;
      }
    }
    const prevRotation: AssetRotation =
      entryRecord['rotation'] === 90 ||
      entryRecord['rotation'] === 180 ||
      entryRecord['rotation'] === 270
        ? entryRecord['rotation']
        : 0;
    if ('rotation' in patch) {
      const nextRotationPatch = patch['rotation'];
      if (nextRotationPatch === null || nextRotationPatch === undefined) {
        delete merged['rotation'];
      } else {
        merged['rotation'] = nextRotationPatch;
      }
    }
    if ('focalPoint' in patch) {
      const nextFocalPoint = patch['focalPoint'];
      if (nextFocalPoint === null || nextFocalPoint === undefined) {
        delete merged['focalPoint'];
      } else {
        merged['focalPoint'] = nextFocalPoint;
      }
    }

    const parsed = AssetSchema.safeParse(merged);
    if (!parsed.success) {
      return schemaFailure(relativePath, parsed.error);
    }

    let nextAsset: Asset =
      parsed.data.focalPoint === undefined
        ? parsed.data
        : { ...parsed.data, focalPoint: normalizeFocalPoint(parsed.data.focalPoint) };
    const nextRotation: AssetRotation = nextAsset.rotation ?? 0;
    const rotationChanged = 'rotation' in patch && nextRotation !== prevRotation;

    if (rotationChanged) {
      const resolvedOriginal = await resolveSafeOriginalPath(root, nextAsset.originalPath);
      if (resolvedOriginal.ok) {
        const refreshedAmbient = await extractAmbientColors(resolvedOriginal.realPath, {
          rotation: nextRotation,
        }).catch(() => undefined);
        if (refreshedAmbient !== undefined) {
          nextAsset = { ...nextAsset, ambientColors: refreshedAmbient };
        }
        const content = await loadContentTolerant(root, {
          skipPages: true,
          includeAssetBytes: false,
        }).catch(() => null);
        const allAssets =
          content !== null
            ? content.value.assets.map((item) => (item.id === nextAsset.id ? nextAsset : item))
            : [nextAsset];
        const allWorks = content !== null ? content.value.works : [];
        this.options.onFilesWritten([`assets/public/${nextAsset.sha256}`]);
        await renderSingleAssetPublicVariants(
          root,
          checked.project,
          nextAsset,
          allAssets,
          allWorks,
        ).catch(() => undefined);
      }
    }

    const previousAssetsText = await readFile(file, 'utf8').catch(() => null);
    list[index] = nextAsset;
    this.options.onFilesWritten([relativePath]);
    try {
      await writeTextAtomic(file, canonicalJson(list));
    } catch (error) {
      return ioFailure(error);
    }
    if (existsSync(join(root, '.git'))) {
      const tempDir = join(root, '.txn', `studio-asset-save-${randomUUID()}`);
      try {
        await gitCommitPathsIsolated(root, {
          message: formatCommitMessage({
            command: 'save-asset',
            summary: `保存素材元数据（${nextAsset.id}）`,
            details: { assetId: nextAsset.id },
          }),
          paths: [relativePath],
          indexFile: join(tempDir, 'git-index'),
        });
      } catch (error) {
        if (
          error instanceof GitIsolatedCommitError &&
          (error.reason === 'unborn-head' || error.reason === 'no-repository')
        ) {
          // 空仓库（尚无首个提交）或无效 .git 占位跳过历史提交，不阻断首次保存
        } else {
          const headUpdated = error instanceof GitIsolatedCommitError ? error.headUpdated : false;
          if (
            error instanceof GitIsolatedCommitError &&
            error.headUpdated &&
            error.indexRefreshFailed &&
            error.commitId !== null
          ) {
            const indexBefore = error.indexBefore?.[relativePath];
            await writePendingHistory(root, {
              commitId: error.commitId,
              path: relativePath,
              ...(indexBefore === undefined ? {} : { indexBefore }),
            }).catch(() => undefined);
          }
          if (!headUpdated && previousAssetsText !== null) {
            // gitCommitPathsIsolated 耗时可能超过 1.5s 自写窗口，回滚落盘前续期抑制避免误播 file.changed。
            this.options.onFilesWritten([relativePath]);
            await writeTextAtomic(file, previousAssetsText).catch(() => undefined);
          }
          return ioFailure(error);
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(
          () => undefined,
        );
      }
    }
    return this.recordSaved([relativePath]);
  }

  private recordSaved(paths: readonly string[]): ServiceResult<SaveValue> {
    this.revision += 1;
    this.options.onFilesWritten(paths);
    return {
      ok: true,
      value: { savedAt: this.options.now().toISOString(), revision: this.revision },
    };
  }
}

/** `open` / `state` 共用的载荷部分（studio-http.md §3）。 */
interface StudioLayersView {
  readonly project: Project | ProjectV2;
  readonly pages: readonly unknown[];
  readonly works: readonly unknown[];
  readonly collections: readonly unknown[];
  readonly assets: readonly unknown[];
}

interface StudioLoadedLayers {
  readonly layers: StudioLayersView;
  readonly issues: readonly StateProblem[];
}

async function loadStudioLayers(root: string): Promise<ServiceResult<StudioLoadedLayers>> {
  const document = await readProjectDocument(root);
  if (!document.ok) {
    return failureOf({ errorKind: 'diagnostics', diagnostics: document.diagnostics });
  }
  if (document.value.kind === 'v1') {
    const loaded = await loadLayersTolerant(root);
    if (!loaded.ok) return failureOf(loaded.failure);
    return {
      ok: true,
      value: {
        layers: loaded.layers,
        issues: loaded.issues.map((issue) => ({
          path: issue.sourceFile,
          expected: `${issue.path}：${issue.expected}`,
        })),
      },
    };
  }

  const content = await loadContentTolerant(root, {
    skipPages: true,
    includeAssetBytes: false,
  });
  const pages: unknown[] = [];
  const issues: StateProblem[] = content.issues.map((issue) => ({
    path: issue.sourceFile,
    expected: `${issue.path}：${issue.expected}`,
  }));
  const directory = pagesDirPath(root);
  let names: string[];
  try {
    names = (await readdir(directory)).filter((name) => name.toLowerCase().endsWith('.md')).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      names = [];
    } else {
      return ioFailure(error);
    }
  }
  for (const name of names) {
    const path = join(directory, name);
    let frontmatter: unknown;
    try {
      frontmatter = readFrontMatter(await readFile(path, 'utf8'));
    } catch (error) {
      issues.push({ path: toPosix(relative(root, path)), expected: errorMessageOf(error) });
      continue;
    }
    const parsed =
      typeof frontmatter === 'object' && frontmatter !== null && 'layout' in frontmatter
        ? PageV2Schema.safeParse(frontmatter)
        : PageSchema.safeParse(frontmatter);
    if (!parsed.success) {
      issues.push({
        path: toPosix(relative(root, path)),
        expected: parsed.error.issues.map((issue) => issue.path.join('.')).join(', '),
      });
      continue;
    }
    pages.push(parsed.data);
  }
  return {
    ok: true,
    value: {
      layers: {
        project: document.value.value,
        pages,
        works: content.value.works,
        collections: content.value.collections,
        assets: content.value.assets,
      },
      issues,
    },
  };
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function projectViewOf(project: unknown): unknown {
  if (typeof project !== 'object' || project === null || Array.isArray(project)) {
    return project;
  }
  const rec = project as Record<string, unknown>;
  const settings = rec['settings'];
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    return project;
  }
  const settingsRec = settings as Record<string, unknown>;
  const rawSwitcher = settingsRec['localeSwitcher'];
  const localeSwitcher =
    rawSwitcher === 'header-dropdown' ||
    rawSwitcher === 'header-inline' ||
    rawSwitcher === 'footer' ||
    rawSwitcher === 'hidden'
      ? resolveLocaleSwitcherMode({ localeSwitcher: rawSwitcher })
      : resolveLocaleSwitcherMode(undefined);
  return {
    ...rec,
    settings: {
      ...settingsRec,
      defaultLightbox:
        typeof settingsRec['defaultLightbox'] === 'boolean'
          ? settingsRec['defaultLightbox']
          : false,
      localeSwitcher,
    },
  };
}

function layersPayload(
  layers: { project: unknown } & Record<
    'pages' | 'works' | 'collections' | 'assets',
    readonly unknown[]
  >,
  root: string,
): { root: string; project: unknown; counts: ProjectCounts } {
  return {
    root,
    project: projectViewOf(layers.project),
    counts: {
      pages: layers.pages.length,
      works: layers.works.length,
      collections: layers.collections.length,
      assets: layers.assets.length,
    },
  };
}

/**
 * `state` 追加的列表视图（studio-http.md §3 的 `works?` / `pages?` / `assets?` /
 * `collections?`，字段照抄）。
 *
 * 只做投影：不读检查结论、不猜「脏/新」。`badge` 第一波恒为 `idle`，界面拿到
 * CHK 结果后自己标；服务端不维护第二份状态（红线 2：同一件事只有一处权威）。
 * `AssetSummary.path` 是 Asset 的 `originalPath`（相对项目根）；
 * `CollectionSummary.memberCount` 是 `workIds.length`。
 */
export interface AssetSummary {
  readonly id: string;
  readonly path: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly rawWidth: number;
  readonly rawHeight: number;
  readonly rotation: AssetRotation;
  readonly focalPoint?: AssetFocalPoint;
  readonly ambientColors?: AssetAmbientColors;
  readonly sha256: string;
  readonly title: string;
  readonly titleLocalized?: Localized<string>;
  readonly importedAt: string;
  readonly text: Localized<string>;
  readonly locationName?: Localized<string>;
  readonly exif: ExifSummary | null;
  readonly params: readonly ParamItem[];
  readonly rating?: AssetRating;
  readonly pickFlag?: AssetPickFlag;
}

export interface CollectionSummary {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly nameLocalized?: Localized<string>;
  readonly order: number;
  readonly memberCount: number;
  /** 合集内的作品引用原样带出（S4 合集树点节点显示成员；只读投影，改它走 save）。 */
  readonly workIds: readonly string[];
  readonly withdrawn: boolean;
}

/**
 * `state` 追加的作品列表行（studio-http.md §3 state 行）。`badge` 第一波恒为 `idle`，
 * 界面拿到 CHK 结果后自己标；服务端不维护第二份状态（红线 2）。
 * `coverAssetId` 是**派生投影**（ADR-0057 / D-196）：单图 = 该作品 `assetId`、组照 =
 * 属于 `members` 的 `coverAssetId` 或回退 `members[0] ?? null`——「封面」口径一处收口。
 */
export interface WorkSummary {
  readonly id: string;
  readonly kind: 'single' | 'series';
  readonly title: string;
  readonly titleLocalized?: Localized<string>;
  readonly badge: 'idle';
  readonly coverAssetId: string | null;
  readonly withdrawn: boolean;
}

/**
 * `state` 追加的页面列表行（studio-http.md §3 state 行）。`parentId` / `title` /
 * `intro` 是 PageSchema 值的原样投影；`inNavigation` 是**派生投影**（ADR-0057 /
 * D-196）：按 `Project.navigation` 计算 `navigation.some(e => e.pageId === page.id)`，
 * frontmatter 的 `Page.inNavigation` 字段保留但不再是投影来源。
 */
export interface PageSummary {
  readonly id: string;
  readonly kind: 'home' | 'about' | 'gallery' | 'detail-preset' | 'custom';
  readonly title: string;
  readonly titleLocalized?: Localized<string>;
  /** `Localized<string>` 原样投影（studio-http.md §3 state 行，ADR-0026 拍板）。 */
  readonly intro: Readonly<Record<string, string>>;
  readonly parentId: string | null;
  readonly order: number;
  readonly inNavigation: boolean;
  readonly withdrawn: boolean;
}

export interface StateSummaries {
  works: readonly WorkSummary[];
  pages: readonly PageSummary[];
  assets: readonly AssetSummary[];
  collections: readonly CollectionSummary[];
}

function summariesPayload(layers: {
  readonly project: { readonly navigation: ReadonlyArray<{ readonly pageId: string }> };
  readonly pages: readonly unknown[];
  readonly works: readonly unknown[];
  readonly assets: readonly unknown[];
  readonly collections: readonly unknown[];
}): StateSummaries {
  // inNavigation 的派生源（ADR-0057 / D-196）：Project.navigation 是唯一真相，
  // 这里只读导航条目的 pageId；条目形状由 ProjectSchema / ProjectV2Schema 在读取时把关
  //（容错口径与现有投影一致）。
  const inNavigationOf = (pageId: string): boolean =>
    layers.project.navigation.some((entry) => entry.pageId === pageId);
  return {
    works: layers.works.map((entry) => {
      const work = entry as {
        id: string;
        kind: 'single' | 'series';
        title: string;
        titleLocalized?: Localized<string>;
        assetId?: string;
        coverAssetId?: string | null;
        members?: readonly string[];
        withdrawn?: boolean;
      };
      const seriesCover =
        work.coverAssetId !== null &&
        work.coverAssetId !== undefined &&
        Array.isArray(work.members) &&
        work.members.includes(work.coverAssetId)
          ? work.coverAssetId
          : (work.members?.[0] ?? null);
      return {
        id: work.id,
        kind: work.kind,
        title: work.title,
        ...(work.titleLocalized === undefined
          ? {}
          : { titleLocalized: { ...work.titleLocalized } }),
        badge: 'idle' as const,
        // 封面口径（ADR-0057 / D-196 / W-21）：单图取 assetId；组照仅在显式封面仍属于 members 时采用，否则回退首张。
        coverAssetId: work.kind === 'single' ? (work.assetId ?? null) : seriesCover,
        withdrawn: work.withdrawn === true,
      };
    }),
    pages: layers.pages.map((entry) => {
      const page = entry as {
        id: string;
        kind: 'home' | 'about' | 'gallery' | 'detail-preset' | 'custom';
        title: string;
        titleLocalized?: Localized<string>;
        intro: Record<string, string>;
        parentId: string | null;
        order: number;
        withdrawn: boolean;
      };
      return {
        id: page.id,
        kind: page.kind,
        title: page.title,
        ...(page.titleLocalized === undefined
          ? {}
          : { titleLocalized: { ...page.titleLocalized } }),
        // intro 是 Localized<string>（PageSchema 值原样投影，studio-http.md §3
        // state 行）：浅拷贝防外部改到层缓存，界面列表取源语言那条显示。
        intro: { ...page.intro },
        parentId: page.parentId,
        order: page.order,
        inNavigation: inNavigationOf(page.id),
        withdrawn: page.withdrawn,
      };
    }),
    assets: layers.assets.map((entry) => {
      const asset = entry as {
        id: string;
        originalPath: string;
        mime: string;
        width: number;
        height: number;
        rotation?: AssetRotation;
        focalPoint?: AssetFocalPoint;
        ambientColors?: AssetAmbientColors;
        sha256: string;
        title: string;
        titleLocalized?: Localized<string>;
        importedAt: string;
        text: Localized<string>;
        locationName?: Localized<string>;
        exif: ExifSummary | null;
        params: readonly ParamItem[];
        rating?: AssetRating;
        pickFlag?: AssetPickFlag;
      };
      const rotation: AssetRotation = asset.rotation ?? 0;
      const effective = effectiveAssetDimensions({
        width: asset.width,
        height: asset.height,
        rotation,
      });
      return {
        id: asset.id,
        path: asset.originalPath,
        mime: asset.mime,
        width: effective.width,
        height: effective.height,
        rawWidth: asset.width,
        rawHeight: asset.height,
        rotation,
        ...(asset.focalPoint === undefined ? {} : { focalPoint: { ...asset.focalPoint } }),
        ...(asset.ambientColors === undefined ? {} : { ambientColors: { ...asset.ambientColors } }),
        sha256: asset.sha256,
        title: asset.title,
        ...(asset.titleLocalized === undefined
          ? {}
          : { titleLocalized: { ...asset.titleLocalized } }),
        importedAt: asset.importedAt,
        text: { ...asset.text },
        ...(asset.locationName === undefined ? {} : { locationName: { ...asset.locationName } }),
        exif: asset.exif === null ? null : { ...asset.exif, location: null },
        params: asset.params.map((item) => ({ ...item })),
        ...(asset.rating === undefined ? {} : { rating: asset.rating }),
        ...(asset.pickFlag === undefined ? {} : { pickFlag: asset.pickFlag }),
      };
    }),
    collections: layers.collections.map((entry) => {
      const collection = entry as {
        id: string;
        parentId: string | null;
        name: string;
        nameLocalized?: Localized<string>;
        order: number;
        workIds: readonly string[];
        withdrawn?: boolean;
      };
      return {
        id: collection.id,
        parentId: collection.parentId,
        name: collection.name,
        ...(collection.nameLocalized === undefined
          ? {}
          : { nameLocalized: { ...collection.nameLocalized } }),
        order: collection.order,
        memberCount: collection.workIds.length,
        workIds: [...collection.workIds],
        withdrawn: collection.withdrawn === true,
      };
    }),
  };
}

/**
 * 导航镜像回写（ADR-0057 §2.2-4，Wave 12 S2）：`project.json` 已是权威，把 pages
 * 目录里 `inNavigation` 与新导航表不一致的页面文件改成一致（正文与其它键原样，
 * 只改 `inNavigation` 一键）。返回发生改写的页面相对路径（recordSaved /
 * onFilesWritten 用）。
 *
 * 取舍（先权威后镜像）：project.json 在调用前已写成功，镜像写失败时这里抛出、
 * 调用方按 env 报错**不回滚权威导航**——两处字面一致是尽力达成的镜像目标，不是
 * 事务；下次保存（或用户手动重试）会把差一份的文件补齐。坏文件（frontmatter
 * 不是映射 / 没有 id 键）跳过交检查链，不在写路径里修数据。`inNavigation` 已经
 * 与导航表一致的文件不重写（字节不动，监听与 diff 不起噪声）。
 */
async function syncNavigationMirror(
  root: string,
  navigation: ReadonlyArray<{ readonly pageId: string }>,
  writtenOut: string[] = [],
): Promise<readonly string[]> {
  const navigated = new Set(navigation.map((entry) => entry.pageId));
  const dir = pagesDirPath(root);
  let names: readonly string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []; // 没有页面目录就没有镜像要回写（project.json 仍已更新）。
    }
    throw error;
  }
  const written: string[] = [];
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.md')) {
      continue;
    }
    const file = join(dir, name);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        continue; // 列目录后被外部移走：不是本路径要处理的对象。
      }
      throw error;
    }
    const front = readFrontMatter(text);
    if (typeof front !== 'object' || front === null || Array.isArray(front)) {
      continue; // 坏文件交检查链（ADR-0023 容错口径），写路径不修数据。
    }
    const record = front as Record<string, unknown>;
    const id = record['id'];
    if (typeof id !== 'string') {
      continue;
    }
    const desired = navigated.has(id);
    if (record['inNavigation'] === desired) {
      continue;
    }
    await writeTextAtomic(
      file,
      writeFrontMatter({ ...record, inNavigation: desired }, readFrontMatterBody(text)),
    );
    const rel = toPosix(relative(root, file));
    written.push(rel);
    writtenOut.push(rel);
  }
  return written;
}

function readEntryId(entry: unknown): unknown {
  if (typeof entry !== 'object' || entry === null) {
    return null;
  }
  return (entry as Record<string, unknown>)['id'];
}

/**
 * `target` 是否在 `id` 的子树里（合集树换父的环校验）。只认结构化的
 * `parentId` 映射；坏条目当成无父处理（容错读同款口径，不让一条坏数据打挂校验）。
 */
function isDescendant(list: readonly unknown[], id: string, target: unknown): boolean {
  const parentOf = new Map<string, string | null>();
  for (const entry of list) {
    const entryId = readEntryId(entry);
    if (typeof entryId !== 'string') {
      continue;
    }
    const parent = (entry as Record<string, unknown>)['parentId'];
    parentOf.set(entryId, typeof parent === 'string' ? parent : null);
  }
  let cursor: unknown = target;
  const seen = new Set<string>();
  while (typeof cursor === 'string' && !seen.has(cursor)) {
    seen.add(cursor);
    if (cursor === id) {
      return true;
    }
    cursor = parentOf.get(cursor);
  }
  return false;
}

function isCheckValue(value: unknown): value is CheckCommandValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    'conclusions' in value &&
    'artifactPresent' in value
  );
}

/** `runCheck` 的完整值形状（commands/check.ts 的 `CheckCommandValue`，字段照抄）。 */
interface CheckCommandValue {
  readonly level: readonly string[];
  readonly only: readonly string[];
  readonly conclusions: readonly EnvelopeConclusionSummary[];
  readonly diagnostics: readonly Diagnostic[];
  readonly counts: Readonly<Record<'error' | 'warning' | 'info', number>>;
  readonly readOnly: boolean;
  readonly readonly: boolean;
  readonly writable: boolean;
  readonly artifactPresent: boolean;
  readonly wouldBlock?: readonly {
    readonly code: string;
    readonly target: Diagnostic['target'];
    readonly reason: 'previously-published';
  }[];
}

function isBuildValue(value: unknown): value is BuildValueLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'buildId' in value &&
    'artifacts' in value &&
    Array.isArray((value as { artifacts: unknown }).artifacts)
  );
}

/** `runPublish` 成功值里服务层要用的字段（commands/publish.ts 的返回形状）。 */
interface PublishValueLike {
  readonly publishId: string;
  readonly buildId: string;
  readonly locales: readonly string[];
  readonly artifacts: readonly { readonly dir: string }[];
}

function isPublishValue(value: unknown): value is PublishValueLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'buildId' in value &&
    'publishId' in value &&
    'artifacts' in value &&
    Array.isArray((value as { artifacts: unknown }).artifacts)
  );
}

/** `PSB_BUILTIN_TEMPLATES` 显式环境变量；v1 模板已退役（ADR-0101 / D-302），未设置时为 undefined。 */
export function defaultBuiltinTemplatesDir(): string | undefined {
  const fromEnv = process.env['PSB_BUILTIN_TEMPLATES'];
  if (typeof fromEnv === 'string' && fromEnv.length > 0) {
    return fromEnv;
  }
  return undefined;
}

/** 服务层的默认 appVersion：与 `psb` 同版本（锁记录要能对上工单）。 */
export const SERVICE_APP_VERSION = PSB_VERSION;

const RESERVED_ADDRESSES_LOWER: ReadonlySet<string> = new Set(
  RESERVED_ADDRESSES.map((word) => word.toLowerCase()),
);

function validateAddressBookShape(raw: unknown): StudioFailure | null {
  if (!isPlainRecord(raw)) {
    return schemaFailure(PROJECT_FILE_NAME, {
      issues: [{ code: 'invalid_type', path: ['addresses'] }],
    });
  }
  for (const [locale, table] of Object.entries(raw)) {
    if (!isPlainRecord(table)) {
      return schemaFailure(PROJECT_FILE_NAME, {
        issues: [{ code: 'invalid_type', path: ['addresses', locale] }],
      });
    }
    for (const [entityId, slug] of Object.entries(table)) {
      if (typeof slug !== 'string') {
        return schemaFailure(PROJECT_FILE_NAME, {
          issues: [{ code: 'invalid_type', path: ['addresses', locale, entityId] }],
        });
      }
    }
  }
  return null;
}

async function validateProjectAddressMutations(
  root: string,
  currentAddresses: Readonly<Record<string, Readonly<Record<string, string>>>>,
  incomingAddresses: Readonly<Record<string, Readonly<Record<string, string>>>>,
): Promise<StudioFailure | null> {
  // 1. 入口地址保护（ADR-0087 / D-244）：不得移除或改走任一语言当前持有的 'index'。
  for (const [locale, prevTable] of Object.entries(currentAddresses)) {
    for (const [entityId, prevSlug] of Object.entries(prevTable)) {
      if (prevSlug === 'index' && incomingAddresses[locale]?.[entityId] !== 'index') {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'entry-address-protected', path: PROJECT_FILE_NAME },
        });
      }
    }
  }

  const tolerantPages = await readPageDocumentsTolerant(root);
  const pageById = new Map(tolerantPages.pages.map((doc) => [doc.value.id, doc.value] as const));

  // 2. 逐语言校验重复（I-01）、格式（I-02）、首段保留字、根页禁 / 与父子前缀（I-07）。
  for (const [locale, table] of Object.entries(incomingAddresses)) {
    const seen = new Set<string>();
    const prevTable = currentAddresses[locale] ?? {};
    for (const [entityId, slug] of Object.entries(table)) {
      const lowerSlug = slug.toLowerCase();
      if (seen.has(lowerSlug)) {
        return failureOf({
          errorKind: 'precondition',
          precondition: { reason: 'duplicate-address', path: PROJECT_FILE_NAME },
        });
      }
      seen.add(lowerSlug);

      const unchanged = prevTable[entityId] === slug;
      if (!checkAddressFormat(slug)) {
        return usageFailureOf(
          'addresses',
          'I-02 的地址格式（小写字母数字连字符分段、≤60 字素）',
          slug,
        );
      }
      const page = pageById.get(entityId);
      const firstSegment = (slug.split('/')[0] ?? '').toLowerCase();
      const isHomeIndex = slug === 'index' && page?.kind === 'home';
      if (RESERVED_ADDRESSES_LOWER.has(firstSegment) && !isHomeIndex) {
        if (!unchanged) {
          return usageFailureOf('addresses', '非保留字（RESERVED_ADDRESSES，ADR-0010）', slug);
        }
      }
      if ((page === undefined || page.parentId === null) && slug.includes('/')) {
        // 保留已删除子页未变动的历史地址条目，拦截新增/修改出的根页或作品带 / 地址。
        if (!(page === undefined && unchanged)) {
          return usageFailureOf('addresses', '根页或作品地址不含 /（I-02）', slug);
        }
      }
      if (page !== undefined && page.parentId !== null) {
        const parentAddr = table[page.parentId];
        if (parentAddr !== undefined && !slug.startsWith(`${parentAddr}/`)) {
          return failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'invalid-state', path: PROJECT_FILE_NAME },
          });
        }
      }
    }
  }
  return null;
}

function findBrokenSubtreeAddresses(
  pages: readonly { readonly id: string; readonly parentId: string | null }[],
  addresses: Readonly<Record<string, Readonly<Record<string, string>>>>,
  rootId: string,
  newParentId: string | null,
): readonly string[] {
  const parentOf = new Map<string, string | null>();
  for (const page of pages) {
    parentOf.set(page.id, page.id === rootId ? newParentId : page.parentId);
  }
  const childrenOf = new Map<string, string[]>();
  for (const page of pages) {
    const parent = parentOf.get(page.id) ?? null;
    if (parent === null) {
      continue;
    }
    const list = childrenOf.get(parent) ?? [];
    list.push(page.id);
    childrenOf.set(parent, list);
  }
  const broken: string[] = [];
  const visit = (id: string): void => {
    const parent = parentOf.get(id) ?? null;
    if (parent === null) {
      for (const table of Object.values(addresses)) {
        const own = table[id];
        if (own !== undefined && own.includes('/')) {
          broken.push(id);
          break;
        }
      }
    } else {
      for (const table of Object.values(addresses)) {
        const parentAddress = table[parent];
        const own = table[id];
        if (
          parentAddress !== undefined &&
          own !== undefined &&
          !own.startsWith(`${parentAddress}/`)
        ) {
          broken.push(id);
          break;
        }
      }
    }
    for (const child of childrenOf.get(id) ?? []) {
      visit(child);
    }
  };
  visit(rootId);
  return broken;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneAddressBook(raw: unknown): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  if (!isPlainRecord(raw)) {
    return out;
  }
  for (const [locale, map] of Object.entries(raw)) {
    if (!isPlainRecord(map)) {
      continue;
    }
    const copy: Record<string, string> = {};
    for (const [entityId, slug] of Object.entries(map)) {
      if (typeof slug === 'string') {
        copy[entityId] = slug;
      }
    }
    out[locale] = copy;
  }
  return out;
}

/** 容错查找当前站点首页 ID，用于新增语言时自动初始化 `index` 入口地址。 */
async function findHomePageId(root: string): Promise<string | null> {
  const dir = pagesDirPath(root);
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.toLowerCase().endsWith('.md')).sort();
  } catch {
    return null;
  }
  for (const name of names) {
    try {
      const front = readFrontMatter(await readFile(join(dir, name), 'utf8'));
      if (isPlainRecord(front) && front['kind'] === 'home' && typeof front['id'] === 'string') {
        return front['id'];
      }
    } catch {
      continue;
    }
  }
  return null;
}

const IMMUTABLE_ENTITY_KEYS: ReadonlySet<string> = new Set(['id', 'kind', 'createdAt']);
const TITLE_MAX_GRAPHEMES = 20;

function rejectImmutableKeys(patch: Record<string, unknown>): StudioFailure | null {
  for (const key of Object.keys(patch)) {
    if (IMMUTABLE_ENTITY_KEYS.has(key)) {
      return usageFailureOf(key, 'immutable field cannot be patched', key);
    }
  }
  return null;
}

function validateOptionalTitleLength(
  primaryValue: string,
  localizedValue: Readonly<Record<string, string | undefined>> | undefined,
  primaryArg: 'title' | 'name',
  localizedArg: 'titleLocalized' | 'nameLocalized',
  requireNonEmptyPrimary: boolean,
): StudioFailure | null {
  const trimmedPrimary = primaryValue.trim();
  const primaryLen = graphemeCount(trimmedPrimary);
  if ((requireNonEmptyPrimary && primaryLen === 0) || primaryLen > TITLE_MAX_GRAPHEMES) {
    return usageFailureOf(
      primaryArg,
      requireNonEmptyPrimary ? 'trim 后 1–20 个字素（I-03）' : '≤ 20 个字素（I-03）',
      `${primaryLen} 个字素`,
    );
  }
  if (graphemeCount(primaryValue) > TITLE_MAX_GRAPHEMES) {
    return usageFailureOf(
      primaryArg,
      '≤ 20 个字素（I-03）',
      `${graphemeCount(primaryValue)} 个字素`,
    );
  }
  if (localizedValue !== undefined) {
    for (const val of Object.values(localizedValue)) {
      if (typeof val !== 'string') continue;
      const len = graphemeCount(val);
      if (len > TITLE_MAX_GRAPHEMES) {
        return usageFailureOf(localizedArg, '≤ 20 个字素（I-03）', `${len} 个字素`);
      }
    }
  }
  return null;
}

async function readKnownAssetIds(
  root: string,
): Promise<
  | { readonly ok: true; readonly ids: ReadonlySet<string> }
  | { readonly ok: false; readonly failure: StudioFailure }
> {
  const file = assetsIndexFilePath(root);
  const relativePath = toPosix(relative(root, file));
  try {
    const parsedJson: unknown = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
    if (!Array.isArray(parsedJson)) {
      return {
        ok: false,
        failure: schemaFailure(relativePath, { issues: [{ code: 'schema.invalid', path: [] }] }),
      };
    }
    const ids = new Set<string>();
    for (const item of parsedJson) {
      const entryId = readEntryId(item);
      if (typeof entryId === 'string') {
        ids.add(entryId);
      }
    }
    return { ok: true, ids };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: true, ids: new Set() };
    }
    if (error instanceof SyntaxError) {
      return {
        ok: false,
        failure: schemaFailure(relativePath, { issues: [{ code: 'schema.invalid', path: [] }] }),
      };
    }
    return { ok: false, failure: ioFailure(error) };
  }
}

async function readActiveWorkIds(
  root: string,
): Promise<
  | { readonly ok: true; readonly ids: ReadonlySet<string> }
  | { readonly ok: false; readonly failure: StudioFailure }
> {
  try {
    const content = await loadContentTolerant(root, {
      skipPages: true,
      includeAssetBytes: false,
    });
    return {
      ok: true,
      ids: new Set(content.value.works.filter((work) => !work.withdrawn).map((work) => work.id)),
    };
  } catch (error) {
    return { ok: false, failure: ioFailure(error) };
  }
}

/**
 * 清理并同步单值主字段（`title` / `name`）与可选多语言映射（`titleLocalized` / `nameLocalized`）：
 * - 空串/纯空白条目自动剔除，全空时删除可选字段以保持老站点摘要字节不变；
 * - 若传入非法形状（非字符串值或非映射），原样交给后续 Zod `safeParse` 报 `schema` 失败；
 * - 源语言值保持主字段与映射确定性双向同步（含显式清空与双字段同发调和，W-50）。
 */
function syncPrimaryWithLocalized(options: {
  readonly sourceLocale: string;
  readonly primaryKey: 'title' | 'name';
  readonly localizedKey: 'titleLocalized' | 'nameLocalized';
  readonly existing: Record<string, unknown>;
  readonly patch: Record<string, unknown>;
  readonly merged: Record<string, unknown>;
}): void {
  const { sourceLocale, primaryKey, localizedKey, existing, patch, merged } = options;
  const hasPrimary = primaryKey in patch;
  const hasLocalized = localizedKey in patch;

  if (hasLocalized) {
    const rawLocalized = patch[localizedKey];
    if (rawLocalized === null || rawLocalized === undefined) {
      delete merged[localizedKey];
      return;
    }
    if (!isPlainRecord(rawLocalized)) {
      return;
    }
    const entries = Object.entries(rawLocalized);
    if (!entries.every(([, val]) => typeof val === 'string')) {
      return;
    }
    const cleaned: Record<string, string> = {};
    for (const [loc, val] of entries) {
      const trimmed = (val as string).trim();
      if (trimmed !== '') {
        cleaned[loc] = trimmed;
      }
    }
    const sourceExplicitlyProvided = Object.prototype.hasOwnProperty.call(
      rawLocalized,
      sourceLocale,
    );
    const localizedSourceVal = cleaned[sourceLocale] ?? '';

    if (hasPrimary && typeof patch[primaryKey] === 'string') {
      const primaryTrimmed = patch[primaryKey].trim();
      const existingPrimaryTrimmed =
        typeof existing[primaryKey] === 'string' ? existing[primaryKey].trim() : '';
      const existingLocalizedRecord = isPlainRecord(existing[localizedKey])
        ? existing[localizedKey]
        : null;
      const existingLocalizedSource =
        existingLocalizedRecord !== null &&
        typeof existingLocalizedRecord[sourceLocale] === 'string'
          ? existingLocalizedRecord[sourceLocale].trim()
          : '';

      if (sourceExplicitlyProvided) {
        if (primaryTrimmed === localizedSourceVal) {
          merged[primaryKey] = localizedSourceVal;
        } else if (
          primaryTrimmed !== existingPrimaryTrimmed &&
          localizedSourceVal === existingLocalizedSource
        ) {
          // 主字段发生实质修改而多语言源语言值维持旧值 → 主字段胜出并同步进映射
          if (primaryTrimmed === '') {
            delete cleaned[sourceLocale];
          } else {
            cleaned[sourceLocale] = primaryTrimmed;
          }
          merged[primaryKey] = primaryTrimmed;
        } else {
          // 其余冲突（仅改多语言或两侧均改）→ 确定性以多语言源语言值为准并同步主字段
          merged[primaryKey] = localizedSourceVal;
        }
      } else if (primaryTrimmed !== '') {
        cleaned[sourceLocale] = primaryTrimmed;
      }
    } else if (!hasPrimary && sourceExplicitlyProvided) {
      // 仅传多语言映射且显式包含源语言键（含清空为 '' / 空白）→ 同步主字段
      merged[primaryKey] = localizedSourceVal;
    }

    if (Object.keys(cleaned).length === 0) {
      delete merged[localizedKey];
    } else {
      merged[localizedKey] = cleaned;
    }
    return;
  }

  if (hasPrimary && typeof patch[primaryKey] === 'string') {
    const existingLocalized = existing[localizedKey];
    if (!isPlainRecord(existingLocalized)) {
      return;
    }
    const nextLocalized: Record<string, string> = {};
    for (const [loc, val] of Object.entries(existingLocalized)) {
      if (typeof val === 'string' && val.trim() !== '') {
        nextLocalized[loc] = val.trim();
      }
    }
    const trimmedPrimary = patch[primaryKey].trim();
    if (trimmedPrimary === '') {
      delete nextLocalized[sourceLocale];
    } else {
      nextLocalized[sourceLocale] = trimmedPrimary;
    }
    if (Object.keys(nextLocalized).length === 0) {
      delete merged[localizedKey];
    } else {
      merged[localizedKey] = nextLocalized;
    }
  }
}

function buildTaskFailure(
  failure: Failure | undefined,
  publish: boolean,
): {
  readonly ok: false;
  readonly errorKind: string;
  readonly publish?: boolean;
  readonly diagnostics?: readonly unknown[];
  readonly reason?: string;
  readonly stderrTail?: string;
  readonly lock?: unknown;
} {
  const errorKind = failure?.errorKind ?? 'internal';
  const rec = failure as unknown as Record<string, unknown> | undefined;
  const diagnostics = Array.isArray(rec?.['diagnostics'])
    ? (rec['diagnostics'] as readonly unknown[])
    : undefined;
  const precondition = isPlainRecord(rec?.['precondition']) ? rec['precondition'] : undefined;
  const params = isPlainRecord(rec?.['params']) ? rec['params'] : undefined;
  const reason =
    typeof precondition?.['reason'] === 'string'
      ? precondition['reason']
      : typeof params?.['reason'] === 'string'
        ? params['reason']
        : undefined;
  const stderrTail = typeof params?.['stderrTail'] === 'string' ? params['stderrTail'] : undefined;
  const lock = rec !== undefined && 'lock' in rec ? rec['lock'] : undefined;
  return {
    ok: false,
    errorKind,
    ...(publish ? { publish: true } : {}),
    ...(diagnostics === undefined ? {} : { diagnostics }),
    ...(reason === undefined ? {} : { reason }),
    ...(stderrTail === undefined ? {} : { stderrTail }),
    ...(lock === undefined ? {} : { lock }),
  };
}

/** 清理组照中已不在 `members` 列表里的残留 `sceneNotes` 与 `sceneNotesLocalized` 键（V-20）。 */
function pruneOrphanSeriesSceneNotes(merged: Record<string, unknown>): void {
  const members = merged['members'];
  if (!Array.isArray(members)) {
    return;
  }
  const memberSet = new Set(members.filter((item): item is string => typeof item === 'string'));
  if (isPlainRecord(merged['sceneNotes'])) {
    const nextNotes: Record<string, unknown> = {};
    for (const [assetId, note] of Object.entries(merged['sceneNotes'])) {
      if (memberSet.has(assetId)) {
        nextNotes[assetId] = note;
      }
    }
    merged['sceneNotes'] = nextNotes;
  }
  if (isPlainRecord(merged['sceneNotesLocalized'])) {
    const nextLocalized: Record<string, unknown> = {};
    for (const [assetId, locMap] of Object.entries(merged['sceneNotesLocalized'])) {
      if (memberSet.has(assetId)) {
        nextLocalized[assetId] = locMap;
      }
    }
    if (Object.keys(nextLocalized).length === 0) {
      delete merged['sceneNotesLocalized'];
    } else {
      merged['sceneNotesLocalized'] = nextLocalized;
    }
  }
}

/** 清理并同步组照 `sceneNotes` 与可选 `sceneNotesLocalized`（含新增键镜像与双字段同发调和，W-50）。 */
function syncSceneNotesWithLocalized(options: {
  readonly sourceLocale: string;
  readonly existing: Record<string, unknown>;
  readonly patch: Record<string, unknown>;
  readonly merged: Record<string, unknown>;
}): void {
  const { sourceLocale, existing, patch, merged } = options;
  const hasNotes = 'sceneNotes' in patch;
  const hasLocalized = 'sceneNotesLocalized' in patch;
  const existingLocalized = isPlainRecord(existing['sceneNotesLocalized'])
    ? existing['sceneNotesLocalized']
    : null;
  const existingNotes = isPlainRecord(existing['sceneNotes']) ? existing['sceneNotes'] : null;

  if (hasLocalized) {
    const raw = patch['sceneNotesLocalized'];
    if (raw === null || raw === undefined) {
      delete merged['sceneNotesLocalized'];
      if (!hasNotes && existingLocalized !== null) {
        const nextNotes: Record<string, string> = {};
        if (existingNotes !== null) {
          for (const [assetId, val] of Object.entries(existingNotes)) {
            if (typeof val === 'string') {
              nextNotes[assetId] = val;
            }
          }
        }
        for (const [assetId, prevLocMap] of Object.entries(existingLocalized)) {
          if (
            isPlainRecord(prevLocMap) &&
            typeof prevLocMap[sourceLocale] === 'string' &&
            prevLocMap[sourceLocale].trim() !== ''
          ) {
            delete nextNotes[assetId];
          }
        }
        merged['sceneNotes'] = nextNotes;
      }
      return;
    }
    if (!isPlainRecord(raw)) {
      return;
    }
    const cleanedAll: Record<string, Record<string, string>> = {};
    for (const [assetId, locMap] of Object.entries(raw)) {
      if (!isPlainRecord(locMap)) {
        return;
      }
      const entries = Object.entries(locMap);
      if (!entries.every(([, val]) => typeof val === 'string')) {
        return;
      }
      const cleanedOne: Record<string, string> = {};
      for (const [loc, val] of entries) {
        const trimmed = (val as string).trim();
        if (trimmed !== '') {
          cleanedOne[loc] = trimmed;
        }
      }
      if (Object.keys(cleanedOne).length > 0) {
        cleanedAll[assetId] = cleanedOne;
      }
    }

    if (hasNotes && isPlainRecord(patch['sceneNotes'])) {
      const patchNotes = patch['sceneNotes'];
      if (!Object.values(patchNotes).every((val) => typeof val === 'string')) {
        return;
      }
      const nextNotes: Record<string, string> = {};
      const allAssetIds = new Set<string>([
        ...Object.keys(patchNotes),
        ...Object.keys(raw),
        ...Object.keys(cleanedAll),
      ]);
      for (const assetId of allAssetIds) {
        const rawPrimary = patchNotes[assetId];
        const primaryTrimmed = typeof rawPrimary === 'string' ? rawPrimary.trim() : '';
        const rawLocMap = isPlainRecord(raw[assetId]) ? raw[assetId] : null;
        const sourceExplicit =
          rawLocMap !== null && Object.prototype.hasOwnProperty.call(rawLocMap, sourceLocale);
        const localizedSourceVal = cleanedAll[assetId]?.[sourceLocale] ?? '';

        const prevPrimaryTrimmed =
          existingNotes !== null && typeof existingNotes[assetId] === 'string'
            ? existingNotes[assetId].trim()
            : '';
        const prevLocMap =
          existingLocalized !== null && isPlainRecord(existingLocalized[assetId])
            ? existingLocalized[assetId]
            : null;
        const prevLocalizedSource =
          prevLocMap !== null && typeof prevLocMap[sourceLocale] === 'string'
            ? prevLocMap[sourceLocale].trim()
            : '';

        if (sourceExplicit) {
          if (primaryTrimmed === localizedSourceVal) {
            if (localizedSourceVal !== '') {
              nextNotes[assetId] = localizedSourceVal;
            }
          } else if (
            primaryTrimmed !== prevPrimaryTrimmed &&
            localizedSourceVal === prevLocalizedSource
          ) {
            // 主 sceneNotes 改动而多语言源语言保持旧值 → 主值胜出并同步进多语言映射
            if (primaryTrimmed !== '') {
              nextNotes[assetId] = primaryTrimmed;
              cleanedAll[assetId] = {
                ...(cleanedAll[assetId] ?? {}),
                [sourceLocale]: primaryTrimmed,
              };
            } else if (cleanedAll[assetId] !== undefined) {
              delete cleanedAll[assetId][sourceLocale];
              if (Object.keys(cleanedAll[assetId]).length === 0) {
                delete cleanedAll[assetId];
              }
            }
          } else {
            // 确定性以多语言源语言为准并同步回 sceneNotes
            if (localizedSourceVal !== '') {
              nextNotes[assetId] = localizedSourceVal;
            }
          }
        } else if (primaryTrimmed !== '') {
          nextNotes[assetId] = primaryTrimmed;
          cleanedAll[assetId] = { ...(cleanedAll[assetId] ?? {}), [sourceLocale]: primaryTrimmed };
        }
      }
      merged['sceneNotes'] = nextNotes;
    } else if (!hasNotes) {
      const nextNotes: Record<string, string> = {};
      if (existingNotes !== null) {
        for (const [assetId, val] of Object.entries(existingNotes)) {
          if (typeof val === 'string') {
            nextNotes[assetId] = val;
          }
        }
      }
      for (const [assetId, locMap] of Object.entries(raw)) {
        if (!isPlainRecord(locMap) || !(sourceLocale in locMap)) {
          continue;
        }
        const sourceVal = cleanedAll[assetId]?.[sourceLocale];
        if (sourceVal !== undefined && sourceVal !== '') {
          nextNotes[assetId] = sourceVal;
        } else {
          delete nextNotes[assetId];
        }
      }
      if (existingLocalized !== null) {
        for (const [assetId, prevLocMap] of Object.entries(existingLocalized)) {
          if (
            isPlainRecord(prevLocMap) &&
            typeof prevLocMap[sourceLocale] === 'string' &&
            prevLocMap[sourceLocale].trim() !== '' &&
            cleanedAll[assetId]?.[sourceLocale] === undefined
          ) {
            delete nextNotes[assetId];
          }
        }
      }
      merged['sceneNotes'] = nextNotes;
    }

    if (Object.keys(cleanedAll).length === 0) {
      delete merged['sceneNotesLocalized'];
    } else {
      merged['sceneNotesLocalized'] = cleanedAll;
    }
    return;
  }

  if (hasNotes && isPlainRecord(patch['sceneNotes'])) {
    if (existingLocalized === null) {
      return;
    }
    const patchNotes = patch['sceneNotes'];
    if (!Object.values(patchNotes).every((val) => typeof val === 'string')) {
      return;
    }
    const allAssetIds = new Set<string>([
      ...Object.keys(existingLocalized),
      ...Object.keys(patchNotes),
    ]);
    const nextAll: Record<string, Record<string, string>> = {};
    for (const assetId of allAssetIds) {
      const copy: Record<string, string> = {};
      const prevLocMap = existingLocalized[assetId];
      if (isPlainRecord(prevLocMap)) {
        for (const [loc, val] of Object.entries(prevLocMap)) {
          if (typeof val === 'string' && val.trim() !== '') {
            copy[loc] = val.trim();
          }
        }
      }
      const primaryNote = patchNotes[assetId];
      if (typeof primaryNote === 'string' && primaryNote.trim() !== '') {
        copy[sourceLocale] = primaryNote.trim();
      } else {
        delete copy[sourceLocale];
      }
      if (Object.keys(copy).length > 0) {
        nextAll[assetId] = copy;
      }
    }
    if (Object.keys(nextAll).length === 0) {
      delete merged['sceneNotesLocalized'];
    } else {
      merged['sceneNotesLocalized'] = nextAll;
    }
  }
}
