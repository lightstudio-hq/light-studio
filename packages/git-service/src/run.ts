/**
 * git 子进程的唯一入口。
 *
 * 硬约束（本次任务的原文要求 + skill-commands.md §7）：
 * - **一律数组参数**，`shell: false`，绝不把用户内容拼进 shell 字符串；
 * - 显式 `cwd`（项目根），不靠进程级 `cd`；
 * - `reject: false`：退出码与 stderr 由上层判断，才能把失败映射成诊断或 `GitServiceError`；
 * - 只加 `core.quotepath=false` 这一条项目级配置（project-layout.md §9 唯一允许的例外），
 *   不读写全局 git 配置。
 *
 * 应用私有运行时（ADR-0088 随包 Git 条目接替决议）：
 * - 可执行文件按 `PSB_GIT_EXECUTABLE` 解析；设置了但文件不存在 → 明确 `git-not-found`，
 *   不静默回退到系统 Git（用户后来装了 Git 也不切换）；
 * - 继承的进程环境先剔除 `GIT_DIR` / `GIT_WORK_TREE` / `GIT_INDEX_FILE` 等外部定位变量，
 *   避免站点命令被拽到别的仓库；调用方显式传入的 `env` 仍然优先（隔离提交靠它注入
 *   自己的 `GIT_INDEX_FILE`）。
 */

import { realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { execa } from 'execa';

import { GitServiceError } from './errors.js';
import type { GitInfo, Result } from './types.js';

export interface GitRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface RunGitOptions {
  /** 额外的 `-c key=value`（测试与临时用途）；不要用来改全局配置。 */
  define?: readonly (readonly [string, string])[];
  /** 追加/覆盖的环境变量（优先于净化后的 `process.env`）。 */
  env?: NodeJS.ProcessEnv;
  /** 写进子进程 stdin 的内容（`commit -F -` 用它传多行提交信息）。 */
  input?: string;
  /** 仅限隔离候选提交（ADR-0089 / D-261）允许运行仓库本地钩子；默认关闭。 */
  allowHooks?: boolean;
  /** 跳过默认 `-c` 安全参数与仓库 `GIT_CEILING_DIRECTORIES`（仅供 `probeGit` 等无仓库命令使用）。 */
  skipDefaultConfig?: boolean;
  /** 是否剥离输出末尾换行符（默认 `false`）。 */
  stripFinalNewline?: boolean;
}

/** 应用私有 Git 的解析结果。`bundled` 只用于文案/诊断，不改变调用方式。 */
export interface ResolvedGit {
  readonly command: string;
  readonly bundled: boolean;
}

/**
 * 会改变「git 认为目标仓库在哪 / 用谁的身份」的环境变量。它们从外部 shell 继承时
 * 必须剔除；调用方显式传入的 `env` 不受此函数影响（见 `runGit`）。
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
  'GIT_EXTERNAL_DIFF',
  'GIT_GLOB_PATHSPECS',
  'GIT_NOGLOB_PATHSPECS',
  'GIT_ICASE_PATHSPECS',
] as const;

/**
 * Git 中显式拒绝 `GIT_LITERAL_PATHSPECS=1`（返回 exit 128 `pathspec magic not supported`）的子命令。
 * `check-ignore` 本身按字面路径匹配 `.gitignore`，不展开路径通配符。
 */
const LITERAL_PATHSPEC_INCOMPATIBLE_SUBCOMMANDS = new Set(['check-ignore']);

/** Git 全局选项里后面紧跟一个参数值的标志，用于在 `args` 中定位真正的子命令名。 */
const GIT_GLOBAL_VALUE_FLAGS = new Set([
  '-C',
  '-c',
  '--config-env',
  '--exec-path',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--super-prefix',
  '--list-cmds',
]);

function extractGitSubcommand(args: readonly string[]): string | null {
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token === '--') {
      return null;
    }
    if (!token.startsWith('-')) {
      return token;
    }
    if (GIT_GLOBAL_VALUE_FLAGS.has(token)) {
      i += 1;
    }
  }
  return null;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * 解析要执行的 Git：安装版入口设置 `PSB_GIT_EXECUTABLE` 指向随包 MinGit；开发态不设，
 * 用 PATH 上的 `git`。设置了但文件不存在/不是文件 → `git-not-found`，消息明确写「随包 Git」，
 * 上层据此给出「重新安装应用」而不是「请安装 Git」。
 */
export function resolveGitExecutable(env: NodeJS.ProcessEnv = process.env): ResolvedGit {
  const configured = env['PSB_GIT_EXECUTABLE'];
  if (configured !== undefined && configured.length > 0) {
    if (!isFile(configured)) {
      throw new GitServiceError('git-not-found', `随包 Git 不可用：${configured}`, {
        command: [],
      });
    }
    return { command: configured, bundled: true };
  }
  return { command: 'git', bundled: false };
}

/** 净化继承环境：剔除外部 Git 定位/身份变量，并统一关掉交互提示与本地化输出。 */
export function sanitizeGitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = { ...env };
  for (const key of EXTERNAL_GIT_ENV_KEYS) {
    delete sanitized[key];
  }
  sanitized['GIT_TERMINAL_PROMPT'] = '0';
  sanitized['GIT_LITERAL_PATHSPECS'] = '1';
  sanitized['LC_ALL'] = 'C';
  sanitized['LANG'] = 'C';
  delete sanitized['LANGUAGE'];
  return sanitized;
}

function realpathOrResolve(target: string): string {
  try {
    return realpathSync.native(target);
  } catch {
    return resolve(target);
  }
}

export function sameRealPath(left: string, right: string): boolean {
  try {
    const a = realpathSync.native(left);
    const b = realpathSync.native(right);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}

/** 仓库索引锁的路径（`<root>/.git/index.lock`）。 */
export function gitIndexLockPath(root: string): string {
  return join(root, '.git', 'index.lock');
}

/** 通过 `git rev-parse --path-format=absolute --git-path index.lock` 解析真实索引锁路径（兼容链接工作树）。 */
export async function resolveGitIndexLockPath(
  root: string,
  env?: NodeJS.ProcessEnv,
): Promise<string> {
  const queryEnv: NodeJS.ProcessEnv = { GIT_OPTIONAL_LOCKS: '0', ...env };
  try {
    const resolved = await runGit(
      root,
      ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock'],
      { env: queryEnv },
    );
    if (resolved.exitCode === 0 && resolved.stdout.trim() !== '') {
      return resolve(resolved.stdout.trim());
    }
  } catch {
    // 回退到默认路径，避免锁预检掩盖后续主错误。
  }
  return gitIndexLockPath(root);
}

/**
 * 跑一条 git 子命令，返回原始 stdout / stderr / 退出码。
 *
 * 不抛「退出码非 0」的异常：那是调用方的判断（有些非 0 是正常分支，比如 `log` 在空仓）。
 * 只有「git 根本起不来」才抛 `GitServiceError`。
 */
export async function runGit(
  root: string,
  args: readonly string[],
  options: RunGitOptions = {},
): Promise<GitRunResult> {
  const argv: string[] = [];
  if (options.skipDefaultConfig !== true) {
    // 必须放在子命令之前：`-c` 是 git 的全局选项。
    argv.push(
      '-c',
      'core.quotepath=false',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.sshCommand=false',
      ...(options.allowHooks === true ? [] : ['-c', 'core.hooksPath=']),
      '-c',
      'diff.external=',
    );
  }
  for (const [key, value] of options.define ?? []) argv.push('-c', `${key}=${value}`);
  argv.push(...args);

  const git = resolveGitExecutable({ ...process.env, ...options.env });
  let ceilingEnv: NodeJS.ProcessEnv = {};
  if (options.skipDefaultConfig !== true) {
    const resolvedRoot = realpathOrResolve(root);
    const ceiling = dirname(resolvedRoot);
    ceilingEnv = ceiling !== resolvedRoot ? { GIT_CEILING_DIRECTORIES: ceiling } : {};
  }

  const baseEnv = sanitizeGitEnv(process.env);
  const subcommand = extractGitSubcommand(args);
  if (subcommand !== null && LITERAL_PATHSPEC_INCOMPATIBLE_SUBCOMMANDS.has(subcommand)) {
    delete baseEnv['GIT_LITERAL_PATHSPECS'];
  }

  try {
    const result = await execa(git.command, argv, {
      ...(options.skipDefaultConfig === true ? {} : { cwd: root }),
      // 数组参数 + 关掉 shell：路径里的空格、引号、`&` 都不会被解释。
      shell: false,
      reject: false,
      // extendEnv:false + 显式 env：继承面只包含净化后的 process.env；
      // 默认把 GIT_CEILING_DIRECTORIES 钉在项目父目录，options.env 仍可显式覆盖。
      extendEnv: false,
      env: { ...baseEnv, ...ceilingEnv, ...options.env },
      windowsHide: true,
      stripFinalNewline: options.stripFinalNewline ?? false,
      ...(options.input === undefined ? {} : { input: options.input }),
    });

    return { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode ?? 0 };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new GitServiceError(
        'git-not-found',
        git.bundled ? `随包 Git 不可用：${git.command}` : 'PATH 上找不到 git 可执行文件',
        { command: args, cause: error },
      );
    }
    throw new GitServiceError('git-failed', `git 子进程启动失败: ${String(error)}`, {
      command: args,
      cause: error,
    });
  }
}

/** 把「非 0 退出码」翻译成 `GitServiceError`，并按 stderr 区分「不是仓库」与其它失败。 */
export function throwForFailure(args: readonly string[], result: GitRunResult): GitServiceError {
  const reason = /not a git repository/i.test(result.stderr) ? 'not-a-repository' : 'git-failed';
  return new GitServiceError(reason, `git ${args.join(' ')} 失败（退出码 ${result.exitCode}）`, {
    exitCode: result.exitCode,
    stderr: result.stderr,
    command: args,
  });
}

/**
 * 探测 git 是否可用（packages.md §5.4 `probeGit`）。
 *
 * 返回类型是 `Result`，但当前实现**只会返回 `ok: true`**：diagnostics.md 的业务 code 表
 * 里没有「git 不可用」这一条，失败只能走 `GitServiceError`（见 errors.ts 顶部的说明）。
 *
 * `path` 取 `git --exec-path` 的值——那是 git 自己的执行目录，用于诊断「是哪一份 git 在跑」；
 * 不返回 exe 路径，是因为 `execa` 不暴露解析结果，用 `where` 会引入 shell 依赖。
 */
export async function probeGit(env?: NodeJS.ProcessEnv): Promise<Result<GitInfo>> {
  const probeOptions: RunGitOptions = {
    skipDefaultConfig: true,
    stripFinalNewline: true,
    ...(env === undefined ? {} : { env }),
  };

  const version = await runGit(process.cwd(), ['--version'], probeOptions);

  const matched = /^git version (\S+)/.exec(version.stdout.trim());
  if (version.exitCode !== 0 || matched === null) {
    throw throwForFailure(['--version'], version);
  }

  const execPath = await runGit(process.cwd(), ['--exec-path'], probeOptions);
  const execPathValue = execPath.exitCode === 0 ? execPath.stdout.trim() : '';

  return {
    ok: true,
    value: { version: matched[1] ?? '', path: execPathValue },
  };
}
