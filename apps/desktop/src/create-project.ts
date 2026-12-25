/**
 * 桌面「新建站点」执行器（W16 F1-B 首片 / ADR-0088 D-246、D-247）。
 *
 * 壳不做第二套初始化：开发态经 `scripts/psb.mjs`，安装包经内核
 * `resources/kernel/server.mjs --init-mode`，两条路最终都调 `@psb/skill-cli`
 * 的同一个 `main`（`runInit`）。本文件只负责：
 *
 * 1. 目标目录分类（缺失/空/非空/已有站点/不是目录）——非空目录一个字节都不写；
 * 2. 拼命令与隔离环境（Electron 自带 Node，不需要系统 Node 或 pnpm）；
 * 3. 读 stdout 的 JSON 信封、映射中文错误；
 * 4. 成功不再信任退出码：`project.json` v2 + 恰好 1 个 Git 提交才认成功
 *    （ADR-0088 D-247「不做无历史降级」）；
 * 5. 初始化子进程跑在 Windows 作业对象里（`services.ts` 的初始化守护进程，D-260）。只有守护进程
 *    报告「作业内已无活动进程」才算确认本轮写进程全部停止；确认之后才释放可证明属于
 *    本轮的 `.lock`，且只有目标恢复为空时才移除目录。确认不了、或出现任何无法证明归属
 *    的内容 → 零删除、整体保留并报告（宁可留现场，不猜删）。圈护建不起来时仍能新建，
 *    但失败与超时路径一律按「无法确认」处理。
 *
 * 为什么桌面主进程不 import `packages/*`：包边界（D-144）要求壳零业务依赖；
 * 初始化的真源留在 `packages/skill-cli`，这里只 spawn 既有入口。
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, rmdir, stat } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

import {
  DEFAULT_DESKTOP_LOCALE,
  DESKTOP_LOCALES,
  getDesktopMessages,
  type DesktopLocale,
} from './i18n.js';
import {
  InitIsolationError,
  killTree,
  launchSupervisedInit,
  type SupervisorDeps,
} from './services.js';

export const SUPPORTED_SITE_LOCALES = DESKTOP_LOCALES;

/** 新建站点的超时（首次提交要跑 git；留足磁盘慢的余量）。 */
export const CREATE_TIMEOUT_MS = 180_000;

/** 超时后等待写进程退出的上限；等不到就按「退出无法确认」处理。 */
export const TERMINATE_WAIT_MS = 10_000;

/** `.lock.startedAt` 与 spawn 时刻的允许偏差（同一台机器，只为容忍时钟细节）。 */
const LOCK_START_TOLERANCE_MS = 5_000;

/** stdout/stderr 各留的尾部字节数（错误详情够定位，又不至于把整屏日志塞进 IPC）。 */
const TAIL_LIMIT = 8 * 1024;

/** 目标目录形态（§3.2 的前置判定）。 */
export type NewSiteTargetState =
  'missing' | 'empty' | 'existing-project' | 'non-empty' | 'not-directory';

/** 结果：成功、取消、失败（`code` 是稳定枚举，`message` 是给人看的中文）。 */
export type CreateSiteResult =
  | { readonly ok: true; readonly projectRoot: string }
  | { readonly ok: false; readonly canceled: true }
  | {
      readonly ok: false;
      readonly canceled: false;
      readonly code: string;
      readonly message: string;
      readonly detail?: string;
    };

/** 一条初始化命令（纯数据，单测直接断言）。 */
export interface InitInvocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string | undefined>;
}

export interface InitInvocationInput {
  readonly root: string;
  readonly siteTemplate?: string;
  readonly name?: string;
  readonly author?: string;
  readonly sourceLocale?: string;
  readonly locales?: readonly string[];
  readonly assetsDir?: string;
  readonly packaged: boolean;
  readonly resourcesPath: string;
  readonly repoRoot: string;
}

/**
 * 一次初始化的进程句柄。
 *
 * `child` 是桌面直接看着的那个进程：有圈护时是守护进程（内核的标准输出/错误由它原样
 * 继承），否则就是内核本身。`kernelPid` 是写 `.lock` 的内核进程 pid——锁的归属证明用它。
 *
 * `finish` 是收尾的唯一入口：`timedOut` 表示内核还没退、要先结束整棵树。**返回 true
 * 仅当有可靠依据认为本轮全部写进程已经停止**；没有圈护时它永远返回 false。
 */
export interface InitProcess {
  readonly child: ChildProcess;
  readonly kernelPid: number | undefined;
  finish(timedOut: boolean, waitMs: number): Promise<boolean>;
}

/** 启动注入点拿到的上下文。 */
export interface InitLaunchContext {
  readonly root: string;
  readonly spawnStartedAt: number;
}

export interface RunCreateSiteInput extends InitInvocationInput {
  readonly locale?: DesktopLocale;
  readonly timeoutMs?: number;
  /**
   * 测试注入：直接 spawn 内核，并由它裁决「写进程是否已全部停止」。生产调用不传
   * （生产走守护进程圈护，见 `services.ts` 的「初始化守护进程」）；注入只用于在单测里
   * 稳定覆盖
   * 「确认 / 无法确认」两个分支。
   */
  readonly terminate?: (
    child: ChildProcess,
    waitMs: number,
    spawnedAt?: number,
  ) => Promise<boolean>;
  /** 测试注入：整体替换启动方式（例如给一个 `finish` 结果已定的句柄）。 */
  readonly launch?: (
    invocation: InitInvocation,
    context: InitLaunchContext,
  ) => Promise<InitProcess>;
  /** 测试注入：守护进程依赖（换 PowerShell 路径、缩短等待、模拟受限环境）。 */
  readonly supervisor?: SupervisorDeps;
}

/** 信封里本模块关心的字段（其余字段不解释，避免和契约 §3.2 分叉）。 */
export interface InitEnvelopeSummary {
  readonly ok: boolean;
  readonly noop: boolean;
  readonly errorKind: string | null;
  readonly reason: string | null;
  readonly stderrTail: string | null;
}

/**
 * 目标目录形态。`existing-project` 与 `non-empty` 分开：前者引导用户改走
 * 「打开站点」，后者提示换一个空文件夹。
 */
export interface NewSiteDirectoryInspection {
  readonly state: NewSiteTargetState;
  readonly entryCount: number;
  readonly siteName?: string;
}

export async function inspectNewSiteDirectoryInfo(
  root: string,
): Promise<NewSiteDirectoryInspection> {
  let info;
  try {
    info = await stat(root);
  } catch {
    return { state: 'missing', entryCount: 0 };
  }
  if (!info.isDirectory()) {
    return { state: 'not-directory', entryCount: 0 };
  }
  const entries = await readdir(root);
  if (entries.length === 0) {
    return { state: 'empty', entryCount: 0 };
  }
  const projectJsonPath = join(root, 'project.json');
  if (existsSync(projectJsonPath)) {
    let siteName: string | undefined;
    try {
      const parsed = JSON.parse(await readFile(projectJsonPath, 'utf8')) as Record<string, unknown>;
      const site = parsed['site'];
      if (typeof site === 'object' && site !== null) {
        const rawName = (site as Record<string, unknown>)['name'];
        if (typeof rawName === 'string' && rawName.trim().length > 0) {
          siteName = rawName.trim();
        }
      }
    } catch {
      // ignore malformed project.json when only probing directory title
    }
    return {
      state: 'existing-project',
      entryCount: entries.length,
      ...(siteName !== undefined ? { siteName } : {}),
    };
  }
  return { state: 'non-empty', entryCount: entries.length };
}

export async function inspectNewSiteTarget(root: string): Promise<NewSiteTargetState> {
  return (await inspectNewSiteDirectoryInfo(root)).state;
}

/**
 * 外部 Git 定位变量：它们会把 `git` 从「目标目录」拽到另一个仓库/索引。初始化子进程
 * 与成功复核的只读 `git` 都在 spawn 前剔除，避免用户 shell 里的 `GIT_DIR` 等泄漏到
 * 站点目标（仓内权威实现在 `packages/git-service`；壳按 D-144 不能 import 业务包，
 * 这里保留一份最小同构副本）。
 */
const EXTERNAL_GIT_ENV_KEYS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
  'GIT_CEILING_DIRECTORIES',
  'GIT_DISCOVERY_ACROSS_FILESYSTEM',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_AUTHOR_DATE',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
  'GIT_COMMITTER_DATE',
] as const;

/** 复制 `process.env` 并剔除外部 Git 定位/身份变量；其余变量原样保留。 */
export function sanitizedSpawnEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const key of EXTERNAL_GIT_ENV_KEYS) {
    delete env[key];
  }
  return env;
}

/** 桌面侧解析 Git：`PSB_GIT_EXECUTABLE` 优先，打包态回退随包入口，开发态用 PATH。 */
export interface ResolvedDesktopGit {
  readonly command: string;
  readonly available: boolean;
}

/** macOS Git 探测可注入探针（单测离线模拟干净系统 `/usr/bin/git` 占位陷阱）。 */
export interface DesktopGitProbe {
  readonly exists?: (path: string) => boolean;
  readonly hasXcodeClt?: () => boolean;
}

/** 只读探测 Xcode Command Line Tools 是否已安装；不触发系统弹窗。 */
function defaultHasXcodeClt(): boolean {
  const result = spawnSync('/usr/bin/xcode-select', ['-p'], {
    stdio: 'ignore',
    timeout: 5_000,
  });
  return result.status === 0;
}

export function resolveDesktopGit(
  input: {
    readonly packaged: boolean;
    readonly resourcesPath: string;
  },
  platform: NodeJS.Platform = process.platform,
  probe: DesktopGitProbe = {},
): ResolvedDesktopGit {
  const exists = probe.exists ?? existsSync;
  const fromEnv = process.env['PSB_GIT_EXECUTABLE'];
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return { command: fromEnv, available: exists(fromEnv) };
  }
  if (input.packaged && platform === 'win32') {
    const bundled = join(input.resourcesPath, 'git', 'cmd', 'git.exe');
    return { command: bundled, available: exists(bundled) };
  }
  if (input.packaged && platform === 'darwin') {
    for (const candidate of ['/opt/homebrew/bin/git', '/usr/local/bin/git']) {
      if (exists(candidate)) {
        return { command: candidate, available: true };
      }
    }
    if (exists('/usr/bin/git')) {
      const hasXcodeClt = probe.hasXcodeClt ?? defaultHasXcodeClt;
      return { command: '/usr/bin/git', available: hasXcodeClt() };
    }
    return { command: 'git', available: false };
  }
  if (input.packaged && platform !== 'win32') {
    for (const candidate of ['/opt/homebrew/bin/git', '/usr/local/bin/git', '/usr/bin/git']) {
      if (exists(candidate)) {
        return { command: candidate, available: true };
      }
    }
  }
  return { command: 'git', available: true };
}

/**
 * 拼初始化命令与环境。
 *
 * - 开发态：`<repo>/scripts/psb.mjs init --root <abs>`，cwd=仓库根（`deps.ts` 的
 *   内置模板默认值按 cwd 解析）；继承 `process.env`（剔除外部 Git 定位变量），
 *   受控风格注入可经 `PSB_PRODUCTION_STYLE_FAMILIES` 进入。
 * - 安装包：`<resources>/kernel/server.mjs --init-mode init --root <abs>`，
 *   cwd=目标父目录（目标可能还不存在，spawn 的 cwd 必须存在），模板/风格族/Git
 *   都指向 `resources/`。
 *
 * 两条路都用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1`：安装版用户不需要
 * 系统 Node，也不需要 pnpm。
 */
export function buildInitInvocation(
  input: InitInvocationInput,
  platform: NodeJS.Platform = process.platform,
  gitProbe: DesktopGitProbe = {},
): InitInvocation {
  const trimmedName = input.name?.trim();
  const name =
    trimmedName !== undefined && trimmedName.length > 0 ? trimmedName : basename(input.root);
  const trimmedAuthor = input.author?.trim();
  const trimmedSourceLocale = input.sourceLocale?.trim();
  const rawLocales = input.locales?.map((l) => l.trim()).filter((l) => l.length > 0);
  const normalizedLocales =
    rawLocales !== undefined && rawLocales.length > 0
      ? Array.from(
          new Set(
            trimmedSourceLocale !== undefined &&
              trimmedSourceLocale.length > 0 &&
              !rawLocales.includes(trimmedSourceLocale)
              ? [trimmedSourceLocale, ...rawLocales]
              : rawLocales,
          ),
        )
      : undefined;
  const trimmedAssetsDir = input.assetsDir?.trim();
  const initArgs = [
    'init',
    '--root',
    input.root,
    ...(name === '' ? [] : ['--name', name]),
    ...(trimmedAuthor !== undefined && trimmedAuthor.length > 0 ? ['--author', trimmedAuthor] : []),
    ...(trimmedSourceLocale !== undefined && trimmedSourceLocale.length > 0
      ? ['--source-locale', trimmedSourceLocale]
      : []),
    ...(normalizedLocales !== undefined && normalizedLocales.length > 0
      ? ['--locales', normalizedLocales.join(',')]
      : []),
    ...(trimmedAssetsDir !== undefined && trimmedAssetsDir.length > 0
      ? ['--assets', trimmedAssetsDir]
      : []),
    ...(input.siteTemplate === undefined ? [] : ['--site-template', input.siteTemplate]),
  ];

  if (input.packaged) {
    const resolvedGit = resolveDesktopGit(input, platform, gitProbe);
    return {
      command: process.execPath,
      args: [join(input.resourcesPath, 'kernel', 'server.mjs'), '--init-mode', ...initArgs],
      cwd: dirname(input.root),
      env: {
        ...sanitizedSpawnEnv(),
        ELECTRON_RUN_AS_NODE: '1',
        INIT_CWD: input.root,
        PSB_PRODUCTION_STYLE_FAMILIES: join(input.resourcesPath, 'style-families'),
        PSB_RUNTIME_VENDORS: join(input.resourcesPath, 'runtime-vendors'),
        ...(platform === 'win32'
          ? { PSB_GIT_EXECUTABLE: join(input.resourcesPath, 'git', 'cmd', 'git.exe') }
          : resolvedGit.available && resolvedGit.command !== 'git'
            ? { PSB_GIT_EXECUTABLE: resolvedGit.command }
            : {}),
      },
    };
  }

  return {
    command: process.execPath,
    args: [join(input.repoRoot, 'scripts', 'psb.mjs'), ...initArgs],
    cwd: input.repoRoot,
    env: { ...sanitizedSpawnEnv(), ELECTRON_RUN_AS_NODE: '1' },
  };
}

/**
 * 从 stdout 尾部找最后一个可解析的 JSON 信封。
 *
 * `psb` 的 stdout 恒为单行 JSON；但安装包内核或未来包装器可能多印一行，所以从
 * 后往前找、只认带布尔 `ok` 的对象，找不到返回 null（调用方按「信封丢失」处理，
 * 不臆造成功）。
 */
export function parseInitEnvelope(stdout: string): InitEnvelopeSummary | null {
  const lines = stdout.split(/\r?\n/u);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]?.trim() ?? '';
    if (!line.startsWith('{') || !line.endsWith('}')) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) {
      continue;
    }
    const record = parsed as Record<string, unknown>;
    if (typeof record.ok !== 'boolean') {
      continue;
    }
    const value = asRecord(record.value);
    const params = asRecord(record.params);
    return {
      ok: record.ok,
      noop: value['noop'] === true,
      errorKind: typeof record.errorKind === 'string' ? record.errorKind : null,
      reason: typeof params['reason'] === 'string' ? params['reason'] : null,
      stderrTail:
        typeof params['stderrTail'] === 'string'
          ? params['stderrTail']
          : typeof params['stderr'] === 'string'
            ? params['stderr']
            : null,
    };
  }
  return null;
}

/**
 * 首提交相关的四类失败，在信封里只能靠说明文字区分：`reason` 是冻结规格里的封闭集合
 * （skill-commands.md §3.4），内核把它们写进 `stderrTail` 时用固定开头，这里按开头匹配。
 * 四类都是零删除，区别在于留下了什么。
 */
type FirstCommitMessageKey =
  'firstCommitRejected' | 'externalHistory' | 'indexUnaligned' | 'refUnknown';

const FIRST_COMMIT_FAILURES: readonly (readonly [
  marker: string,
  code: string,
  messageKey: FirstCommitMessageKey,
])[] = [
  ['首提交被否决', 'init-first-commit-rejected', 'firstCommitRejected'],
  ['目标文件夹里出现了外部 Git 历史', 'init-external-history', 'externalHistory'],
  ['首笔历史已生成，但暂存区未能同步', 'init-index-unaligned', 'indexUnaligned'],
  ['首提交的引用事务结果无法确认', 'init-ref-unknown', 'refUnknown'],
];

/**
 * 失败信封 → 稳定 code + 本地化消息。
 *
 * 只按契约 §3.4 的 `errorKind` / `reason` / `stderrTail` 查表；文案留在桌面侧，
 * 不把英文 reason 直接抛给用户。
 */
export function mapInitFailure(
  envelope: InitEnvelopeSummary | null,
  exitCode: number | null,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): { readonly code: string; readonly message: string } {
  const m = getDesktopMessages(locale).createProject;
  if (envelope === null) {
    return {
      code: 'init-envelope-missing',
      message: m.initEnvelopeMissing(exitCode),
    };
  }

  if (envelope.ok) {
    return {
      code: 'already-project',
      message: m.alreadyProject,
    };
  }

  switch (envelope.errorKind) {
    case 'precondition':
      if (envelope.reason === 'target-not-empty') {
        return {
          code: 'target-not-empty',
          message: m.targetNotEmptyInit,
        };
      }
      if (envelope.reason === 'invalid-state') {
        return {
          code: 'target-invalid',
          message: m.targetInvalid,
        };
      }
      return {
        code: 'precondition',
        message: m.preconditionFailed,
      };
    case 'env': {
      const tail = envelope.stderrTail ?? '';
      // 先认首提交三类：它们的 reason 同为 git-nonzero，但与「Git 不可用」无关。
      const firstCommit = FIRST_COMMIT_FAILURES.find(([marker]) => tail.includes(marker));
      if (firstCommit !== undefined) {
        return { code: firstCommit[1], message: m[firstCommit[2]] };
      }
      if (envelope.reason === 'git-nonzero' || envelope.reason === 'git-index-locked') {
        if (tail.includes('随包 Git') || tail.includes('PSB_GIT_EXECUTABLE')) {
          return {
            code: 'git-unavailable',
            message: m.bundledGitUnavailable,
          };
        }
        return {
          code: 'git-unavailable',
          message: m.gitUnavailable,
        };
      }
      if (tail.includes('site-template-unavailable')) {
        return {
          code: 'site-template-unavailable',
          message: m.siteTemplateUnavailable,
        };
      }
      if (envelope.reason === 'io-error' && tail.includes('style-families')) {
        return {
          code: 'no-approved-style-family',
          message: m.noApprovedStyleFamily,
        };
      }
      if (envelope.reason === 'permission-denied') {
        return {
          code: 'permission-denied',
          message: m.permissionDenied,
        };
      }
      if (envelope.reason === 'disk-full') {
        return {
          code: 'disk-full',
          message: m.diskFull,
        };
      }
      return {
        code: 'env',
        message: m.envUnsatisfied,
      };
    }
    case 'locked':
      return {
        code: 'locked',
        message: m.locked,
      };
    case 'version':
      return {
        code: 'version',
        message: m.versionUnsupported,
      };
    case 'schema':
      return {
        code: 'schema',
        message: m.schemaFailed,
      };
    case 'usage':
      return {
        code: 'usage',
        message: m.usageInvalid,
      };
    case 'internal':
      return {
        code: 'internal',
        message: m.internalError,
      };
    default:
      return {
        code: envelope.errorKind ?? 'init-failed',
        message: m.initFailed(envelope.errorKind ?? 'unknown'),
      };
  }
}

/** 成功后复核：`project.json` 是 v2，且站点 Git 历史恰好 1 个提交。 */
export async function verifyCreatedProject(
  root: string,
  git: ResolvedDesktopGit = { command: 'git', available: true },
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  const m = getDesktopMessages(locale).createProject;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown;
  } catch {
    return { ok: false, reason: m.missingProjectJson };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, reason: m.projectJsonNotObject };
  }
  const schemaVersion = (parsed as Record<string, unknown>).schemaVersion;
  if (schemaVersion !== 2) {
    return { ok: false, reason: m.wrongSchemaVersion(schemaVersion) };
  }

  const head = await readGitHead(root, locale);
  if (!head.ok) {
    return head;
  }

  if (!git.available) {
    return { ok: false, reason: m.bundledGitMissingPath(git.command) };
  }
  const count = await runGitCapture(['rev-list', '--count', 'HEAD'], root, git.command);
  if (count.code !== 0) {
    return { ok: false, reason: m.cannotReadGitHistory };
  }
  if (count.stdout.trim() !== '1') {
    return { ok: false, reason: m.gitHistoryCountInvalid(count.stdout.trim()) };
  }
  return { ok: true };
}

/**
 * 启动本轮初始化，拿到进程句柄。
 *
 * 生产路径经守护进程把整棵写进程树圈进作业对象（D-260）。守护进程没能启动内核就结束
 * 时（例如系统策略不允许编译内嵌代码），内核不在运行；只有目标文件夹仍是原样，才退回
 * 无圈护直跑——那条路上 `finish` 永远不确认，失败与超时一律保留现场。
 */
async function launchInitProcess(
  invocation: InitInvocation,
  input: RunCreateSiteInput,
  context: InitLaunchContext,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<InitProcess> {
  if (input.launch !== undefined) {
    return input.launch(invocation, context);
  }
  if (input.terminate !== undefined) {
    return launchDirect(invocation, context, input.terminate);
  }

  const launched = await launchSupervisedInit(invocation, input.supervisor ?? {}, locale);
  if (launched.kind === 'supervised') {
    return launched.process;
  }
  const state = await inspectNewSiteTarget(input.root);
  if (state === 'non-empty' || state === 'existing-project') {
    throw new InitIsolationError(
      getDesktopMessages(locale).createProject.isolationFailedDuringLaunch(launched.detail),
    );
  }
  console.warn(
    `[psb-desktop] Init isolation unavailable; process cleanup cannot be confirmed on failure: ${launched.detail}`,
  );
  return launchDirect(invocation, context, undefined);
}

/** 不经圈护、直接 spawn 内核。`terminate` 缺省时没有任何办法证明写进程已停。 */
function launchDirect(
  invocation: InitInvocation,
  context: InitLaunchContext,
  terminate: RunCreateSiteInput['terminate'],
): InitProcess {
  const child = spawn(invocation.command, [...invocation.args], {
    cwd: invocation.cwd,
    env: invocation.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  return {
    child,
    kernelPid: child.pid,
    finish: async (timedOut: boolean, waitMs: number): Promise<boolean> => {
      if (terminate !== undefined) {
        return terminate(child, waitMs, context.spawnStartedAt);
      }
      // 只结束自己直接启动、此刻仍在运行的那个进程（pid 由我们持有的句柄保证未被复用）；
      // 它留下的其它进程一概无法证明，所以不确认。
      if (timedOut && child.exitCode === null && child.signalCode === null) {
        if (child.pid !== undefined) killTree(child.pid);
        await waitForCloseBounded(child, waitMs);
      }
      return false;
    },
  };
}

async function waitForCloseBounded(child: ChildProcess, waitMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolveClose) => {
    const timer = setTimeout(() => resolveClose(), waitMs);
    child.once('close', () => {
      clearTimeout(timer);
      resolveClose();
    });
  });
}

/**
 * 执行一次新建。成功条件不是「退出码 0」而是 §3.2 的复核：v2 + 1 个提交。
 * 退出码 0 但信封丢失时仍走复核，通过才认（记一条告警，不静默）。
 */
export async function runCreateSite(input: RunCreateSiteInput): Promise<CreateSiteResult> {
  const locale = input.locale ?? DEFAULT_DESKTOP_LOCALE;
  const m = getDesktopMessages(locale).createProject;
  const before = await inspectNewSiteTarget(input.root);
  if (before === 'existing-project') {
    return {
      ok: false,
      canceled: false,
      code: 'existing-project',
      message: m.alreadyProject,
    };
  }
  if (before === 'non-empty') {
    return {
      ok: false,
      canceled: false,
      code: 'target-not-empty',
      message: m.targetNotEmptyPrecheck,
    };
  }
  if (before === 'not-directory') {
    return {
      ok: false,
      canceled: false,
      code: 'target-not-directory',
      message: m.targetNotDirectoryPrecheck,
    };
  }

  const invocation = buildInitInvocation(input);
  const entry = invocation.args[0];
  if (input.packaged && (entry === undefined || !existsSync(entry))) {
    return {
      ok: false,
      canceled: false,
      code: 'kernel-missing',
      message: m.kernelMissing,
    };
  }

  const git = resolveDesktopGit(input);
  if (!git.available) {
    const baseMessage = input.packaged ? m.bundledGitUnavailable : m.gitUnavailable;
    const detail =
      globalThis.process.platform === 'darwin'
        ? `${baseMessage} (xcode-select --install)`
        : baseMessage;
    return {
      ok: false,
      canceled: false,
      code: 'git-unavailable',
      message: detail,
    };
  }
  const timeoutMs = input.timeoutMs ?? CREATE_TIMEOUT_MS;
  const spawnStartedAt = Date.now();
  let process: InitProcess;
  try {
    process = await launchInitProcess(
      invocation,
      input,
      { root: input.root, spawnStartedAt },
      locale,
    );
  } catch (error) {
    if (error instanceof InitIsolationError) {
      return {
        ok: false,
        canceled: false,
        code: 'init-isolation-failed',
        message: m.isolationFailedSuffix(error.message),
      };
    }
    return {
      ok: false,
      canceled: false,
      code: 'spawn-failed',
      message: m.spawnFailed(describeError(error)),
    };
  }

  const child = process.child;
  const stdoutTail = createTail(child.stdout);
  const stderrTail = createTail(child.stderr);
  // 超时预算从 spawn 那一刻算起，启动守护进程花掉的时间计入其中。
  const outcome = await waitForChild(child, Math.max(0, timeoutMs - (Date.now() - spawnStartedAt)));

  if (outcome.kind === 'error') {
    await process.finish(true, TERMINATE_WAIT_MS).catch(() => false);
    return {
      ok: false,
      canceled: false,
      code: 'spawn-failed',
      message: m.spawnFailed(outcome.message),
    };
  }

  if (outcome.kind === 'timeout') {
    // 写进程是否全停只能由进程句柄回答；停不了就零删除（包括本轮自己的锁）。
    const confirmed = await process.finish(true, TERMINATE_WAIT_MS);
    if (!confirmed) {
      return {
        ok: false,
        canceled: false,
        code: 'timeout-unconfirmed',
        message: m.timeoutUnconfirmed,
        detail: stderrTail(),
      };
    }
    const cleanup = await cleanupAfterTimeout(
      input.root,
      before,
      process.kernelPid,
      spawnStartedAt,
      git,
      locale,
    );
    const seconds = Math.round(timeoutMs / 1000);
    return {
      ok: false,
      canceled: false,
      code: 'timeout',
      message: cleanup.outcome === 'kept' ? m.timeoutKept(seconds) : m.timeoutNotCreated(seconds),
      ...(cleanup.detail === '' ? {} : { detail: cleanup.detail }),
    };
  }

  const envelope = parseInitEnvelope(stdoutTail());
  if (configuredSuccess(outcome.code, envelope)) {
    const verified = await verifyCreatedProject(input.root, git, locale);
    if (verified.ok) {
      if (envelope === null) {
        console.warn(
          '[psb-desktop] Init exited 0 without envelope; verified via v2 project and initial commit',
        );
      }
      // 成功路径不删任何东西。这里只收掉守护进程的报告；它没能确认的收尾记一条告警。
      if (!(await process.finish(false, TERMINATE_WAIT_MS))) {
        console.warn(
          '[psb-desktop] Site created, but could not confirm all write processes exited',
        );
      }
      return { ok: true, projectRoot: input.root };
    }
    await process.finish(false, TERMINATE_WAIT_MS).catch(() => false);
    return {
      ok: false,
      canceled: false,
      code: 'verify-failed',
      message: m.verifyFailed(verified.reason),
      detail: stderrTail(),
    };
  }

  const mapped = mapInitFailure(envelope, outcome.code, locale);
  // 提前失败也可能留下仍会写盘的后代（内核退出前已 detach 的最后一层）。先确认整棵
  // 写进程树真的结束；确认不了就保留锁与现场，绝不先删锁。
  const confirmed = await process.finish(false, TERMINATE_WAIT_MS);
  if (!confirmed) {
    return {
      ok: false,
      canceled: false,
      code: 'init-unconfirmed',
      message: m.earlyExitUnconfirmed,
      detail: [stderrTail(), m.initResultLine(mapped.message)]
        .filter((item) => item !== '')
        .join('\n'),
    };
  }
  const audit = await (KEEP_LOCK_FAILURES.has(mapped.code)
    ? auditAfterKeptFailure(input.root, locale)
    : auditAfterFailure(input.root, process.kernelPid, spawnStartedAt, locale));
  const detail = [stderrTail(), audit].filter((item) => item.length > 0).join('\n');
  return {
    ok: false,
    canceled: false,
    code: mapped.code,
    message: mapped.message,
    ...(detail === '' ? {} : { detail }),
  };
}

/** 退出码 0 + 成功信封；信封丢失时也走复核（见 `runCreateSite`）。 */
function configuredSuccess(exitCode: number | null, envelope: InitEnvelopeSummary | null): boolean {
  if (exitCode !== 0) {
    return false;
  }
  return envelope === null || (envelope.ok && !envelope.noop);
}

/** 超时清理的结论：`kept` 表示现场被保留（没删任何无法证明归属的对象）。 */
export interface TimeoutCleanupResult {
  readonly detail: string;
  readonly outcome: 'removed' | 'clean-empty' | 'kept';
}

/**
 * 超时清理（严格白名单 + 归属证明）。
 *
 * 前置：写进程已确认退出（初始化守护进程报告作业内活动进程归零）。即使如此也**不枚举删除**：
 * 1. 只释放可证明属于本轮子进程的 `.lock`（pid + host + spawn 时间窗）；
 * 2. 只有目标目录恢复为空时，才在「启动前缺失」的情况下 `rmdir` 根；
 * 3. 出现任何外来内容或读不清的状态 → 整体保留，并把准确原因交给调用方提示。
 */
export async function cleanupAfterTimeout(
  root: string,
  before: NewSiteTargetState,
  childPid: number | undefined,
  spawnStartedAt: number,
  git: ResolvedDesktopGit = { command: 'git', available: true },
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<TimeoutCleanupResult> {
  const m = getDesktopMessages(locale).createProject;
  const notes: string[] = [];
  const released = await releaseOwnLock(root, childPid, spawnStartedAt);
  if (released === 'foreign') {
    notes.push(m.cleanupForeignLock);
  } else if (released === 'error') {
    notes.push(m.cleanupLockError);
  }

  let entries: string[];
  try {
    entries = await readdir(root);
  } catch (error: unknown) {
    if (errnoCode(error) === 'ENOENT') {
      // 根从未被创建：没有可清理的对象。
      return {
        detail: notes.join('\n'),
        outcome: before === 'missing' ? 'removed' : 'clean-empty',
      };
    }
    notes.push(m.cleanupReadDirError(describeError(error)));
    return { detail: notes.join('\n'), outcome: 'kept' };
  }

  if (entries.length > 0) {
    notes.push(m.cleanupKeptUnexpected);
    const probe = await verifyCreatedProject(root, git, locale);
    if (probe.ok) {
      notes.push(m.cleanupVerifiedSuggestOpen);
    }
    return { detail: notes.join('\n'), outcome: 'kept' };
  }

  if (before === 'missing') {
    try {
      await rmdir(root);
      return { detail: notes.join('\n'), outcome: 'removed' };
    } catch (error: unknown) {
      notes.push(m.cleanupRemoveDirError(describeError(error)));
      return { detail: notes.join('\n'), outcome: 'kept' };
    }
  }
  return { detail: notes.join('\n'), outcome: 'clean-empty' };
}

/**
 * 这些失败已经写入（或可能已写入）首提交：锁与现场一起保留，不能由桌面在失败收尾里
 * 按 pid/时间窗释放。其他失败仍走 auditAfterFailure 的既有释放规则。
 */
const KEEP_LOCK_FAILURES = new Set([
  'init-external-history',
  'init-index-unaligned',
  'init-ref-unknown',
]);

async function auditAfterKeptFailure(
  root: string,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<string> {
  const m = getDesktopMessages(locale).createProject;
  const state = await inspectNewSiteTarget(root).catch(() => 'missing' as const);
  if (state === 'missing' || state === 'empty') {
    return m.auditKeptEmpty;
  }
  return m.auditKeptNonEmpty;
}

/**
 * 普通失败后的复核（不重复清理）：init 自己回滚；这里只处理「进程异常退出留下
 * 本轮锁」这一种，并把残留情况报告给调用方。
 */
async function auditAfterFailure(
  root: string,
  childPid: number | undefined,
  spawnStartedAt: number,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<string> {
  const m = getDesktopMessages(locale).createProject;
  const released = await releaseOwnLock(root, childPid, spawnStartedAt);
  if (released === 'foreign') {
    return m.auditForeignLock;
  }
  if (released === 'error') {
    return m.auditLockError;
  }
  const state = await inspectNewSiteTarget(root).catch(() => 'missing' as const);
  if (state === 'missing' || state === 'empty') {
    return '';
  }
  return m.auditRemainingContent;
}

/** `.lock` 处理结论：`foreign` 表示归属无法证明，调用方必须保留现场。 */
export type LockRelease = 'none' | 'released' | 'foreign' | 'error';

/**
 * 读 `.lock`，只在**能证明属于本轮子进程**时删除；返回处理结论。
 *
 * 归属证明与 `project-io` 判定锁持有者的字段一致：`pid` + `host` + `startedAt`
 * 落在本次 spawn 之后的时间窗内。被替换过的锁（他人 pid、旧时间戳、坏 JSON）
 * 一律 `foreign`，不删。`appVersion` 由 skill-cli 写入，壳不知道它的版本号，
 * 因此不参与比较。
 */
export async function releaseOwnLock(
  root: string,
  childPid: number | undefined,
  spawnStartedAt: number,
): Promise<LockRelease> {
  const lockPath = join(root, '.lock');
  let raw: string;
  try {
    raw = await readFile(lockPath, 'utf8');
  } catch (error: unknown) {
    return errnoCode(error) === 'ENOENT' ? 'none' : 'error';
  }
  if (!isOwnLockRecord(raw, childPid, spawnStartedAt)) {
    return 'foreign';
  }
  try {
    await rm(lockPath, { force: true });
    return 'released';
  } catch {
    return 'error';
  }
}

function isOwnLockRecord(
  raw: string,
  childPid: number | undefined,
  spawnStartedAt: number,
): boolean {
  if (childPid === undefined) {
    return false;
  }
  let record: unknown;
  try {
    record = JSON.parse(raw) as unknown;
  } catch {
    return false;
  }
  if (typeof record !== 'object' || record === null) {
    return false;
  }
  const value = record as Record<string, unknown>;
  if (value['pid'] !== childPid) {
    return false;
  }
  if (value['host'] !== hostname()) {
    return false;
  }
  const startedAt = value['startedAt'];
  if (typeof startedAt !== 'string') {
    return false;
  }
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) {
    return false;
  }
  const now = Date.now();
  return (
    started >= spawnStartedAt - LOCK_START_TOLERANCE_MS && started <= now + LOCK_START_TOLERANCE_MS
  );
}

function errnoCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `.git/HEAD` 必须存在且指向一个真实 ref 文件（打包仓的 packed-refs 不在 v0 范围）。 */
async function readGitHead(
  root: string,
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  const m = getDesktopMessages(locale).createProject;
  let head: string;
  try {
    head = (await readFile(join(root, '.git', 'HEAD'), 'utf8')).trim();
  } catch {
    return { ok: false, reason: m.missingGitHead };
  }
  const match = /^ref:\s*(?<ref>\S+)$/u.exec(head);
  const ref = match?.groups?.['ref'];
  if (ref === undefined) {
    return { ok: false, reason: m.gitHeadNotBranchRef };
  }
  if (!existsSync(join(root, '.git', ...ref.split('/')))) {
    return { ok: false, reason: m.gitRefMissing(ref) };
  }
  return { ok: true };
}

/** 跑一条只读 git 命令（成功复核用）：显式可执行文件 + 剔除外部 Git 定位变量。 */
function runGitCapture(
  args: readonly string[],
  cwd: string,
  gitCommand: string,
): Promise<{ readonly code: number | null; readonly stdout: string }> {
  const resolvedCwd = resolve(cwd);
  const ceiling = dirname(resolvedCwd);
  const env: NodeJS.ProcessEnv = {
    ...sanitizedSpawnEnv(),
    ...(ceiling !== resolvedCwd ? { GIT_CEILING_DIRECTORIES: ceiling } : {}),
  };
  const safeArgs = [
    '-c',
    'core.quotepath=false',
    '-c',
    'core.fsmonitor=false',
    '-c',
    'core.sshCommand=false',
    '-c',
    'core.hooksPath=',
    '-c',
    'diff.external=',
    ...args,
  ];
  return new Promise((resolveRun) => {
    const child = spawn(gitCommand, safeArgs, {
      cwd: resolvedCwd,
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    let stdout = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.once('error', () => {
      resolveRun({ code: null, stdout });
    });
    child.once('close', (code) => {
      resolveRun({ code, stdout });
    });
  });
}

type ChildOutcome =
  | { readonly kind: 'exit'; readonly code: number | null }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'error'; readonly message: string };

function waitForChild(child: ChildProcess, timeoutMs: number): Promise<ChildOutcome> {
  return new Promise((resolveWait) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolveWait({ kind: 'timeout' });
      }
    }, timeoutMs);
    child.once('error', (error: Error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolveWait({ kind: 'error', message: error.message });
      }
    });
    child.once('close', (code: number | null) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolveWait({ kind: 'exit', code });
      }
    });
  });
}

/** 收集流的尾部（最多 `TAIL_LIMIT` 字节）；流缺失时恒为空串。 */
function createTail(stream: ChildProcess['stdout']): () => string {
  let text = '';
  stream?.on('data', (chunk: Buffer) => {
    text += chunk.toString('utf8');
    if (text.length > TAIL_LIMIT) {
      text = text.slice(-TAIL_LIMIT);
    }
  });
  return () => text;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
