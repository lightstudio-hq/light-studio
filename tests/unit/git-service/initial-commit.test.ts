/**
 * 首次提交「候选 → 核对 → 转正 → 对齐」的真实 Git 验证（ADR-0089 D-261、D-262；r93 阻断二）。
 *
 * 局部注入范围（诚实清单）：全部用例都在系统临时目录下的一次性 Git 仓上实跑 `git`，每条
 * 命令都把全局/系统 Git 配置指向空文件，不读也不改开发者的真实配置。钩子是真实的
 * `pre-commit`，通过仓库本地配置（`core.hooksPath`）挂上——候选目录复制了真实配置，
 * 所以它们在候选阶段照常运行。没有任何命令层替身。
 */

import type * as ChildProcessModule from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type RefTxnMode =
  | { readonly kind: 'committed-stall'; readonly syncDir: string }
  | {
      readonly kind: 'committed-stall-with-index-lock';
      readonly syncDir: string;
      readonly gitDir: string;
    }
  | { readonly kind: 'committed-delete-ref'; readonly syncDir: string; readonly refPath: string }
  | { readonly kind: 'prepared-delay'; readonly delayMs: number }
  | { readonly kind: 'prepared-stall'; readonly syncDir: string }
  | { readonly kind: 'prepared-reject'; readonly message: string };

const refTxnControl = vi.hoisted(() => ({
  mode: null as RefTxnMode | null,
  observedHooksDisabled: [] as boolean[],
  cleanups: [] as Array<() => Promise<void>>,
}));

function watchForRelease(syncDir: string, onRelease: () => void): () => void {
  const releaseFile = join(syncDir, 'release');
  if (existsSync(releaseFile)) {
    onRelease();
    return () => undefined;
  }
  const timer = setInterval(() => {
    if (existsSync(releaseFile)) {
      clearInterval(timer);
      onRelease();
    }
  }, 20);
  timer.unref?.();
  return () => clearInterval(timer);
}

vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof ChildProcessModule>();
  const wrapPromoteRefTxn = (
    realChild: ChildProcessModule.ChildProcess,
    mode: RefTxnMode,
  ): ChildProcessModule.ChildProcess => {
    const emitter = new EventEmitter();
    const proxyStdin = new PassThrough();
    const proxyStdout = new PassThrough();
    const proxyStderr = new PassThrough();
    let released = false;
    let stopWatching: (() => void) | null = null;
    let pendingRealExit: { code: number | null; signal: NodeJS.Signals | null } | null = null;
    let exitEmitted = false;
    let realStdoutBuf = '';
    let stdinBuf = '';
    let commitSent = false;
    let prepareTriggered = false;
    let afterCommitTriggered = false;

    const emitExitOnce = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (exitEmitted) return;
      exitEmitted = true;
      stopWatching?.();
      stopWatching = null;
      proxyStdout.end();
      proxyStderr.end();
      emitter.emit('exit', code, signal);
    };

    const waitReleaseThenExit = (onReleaseAction?: () => void): void => {
      if (released) return;
      stopWatching = watchForRelease((mode as { readonly syncDir: string }).syncDir, () => {
        if (released) return;
        released = true;
        onReleaseAction?.();
        if (pendingRealExit !== null) {
          emitExitOnce(pendingRealExit.code, pendingRealExit.signal);
        } else {
          try {
            realChild.stdin?.write('abort\n');
            realChild.stdin?.end();
          } catch {
            // ignore closed stdin
          }
          const killTimer = setTimeout(() => {
            if (realChild.exitCode === null) realChild.kill();
          }, 1_000);
          killTimer.unref?.();
          realChild.once('exit', (code, signal) => {
            clearTimeout(killTimer);
            emitExitOnce(code, signal);
          });
        }
      });
    };

    refTxnControl.cleanups.push(async () => {
      stopWatching?.();
      stopWatching = null;
      if (realChild.exitCode === null) {
        try {
          realChild.stdin?.write('abort\n');
          realChild.stdin?.end();
        } catch {
          // ignore
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            realChild.kill();
            resolve();
          }, 1_000);
          realChild.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      if (!exitEmitted) {
        emitExitOnce(realChild.exitCode, realChild.signalCode);
      }
    });

    realChild.stderr?.on('data', (chunk: Buffer | string) => {
      proxyStderr.write(chunk);
    });
    realChild.stdin?.on('error', () => undefined);

    realChild.stdout?.on('data', (chunk: Buffer | string) => {
      const text = String(chunk);
      realStdoutBuf += text;
      if (mode.kind === 'prepared-delay' && realStdoutBuf.includes('prepare: ok')) {
        if (!prepareTriggered) {
          prepareTriggered = true;
          const delayed = realStdoutBuf;
          realStdoutBuf = '';
          const timer = setTimeout(() => {
            proxyStdout.write(delayed);
          }, mode.delayMs);
          timer.unref?.();
        }
        return;
      }
      if (mode.kind === 'prepared-stall' && realStdoutBuf.includes('prepare: ok')) {
        if (!prepareTriggered) {
          prepareTriggered = true;
          writeFileSync(join(mode.syncDir, 'ready'), 'ready', 'utf8');
          waitReleaseThenExit();
        }
        return;
      }
      if (mode.kind === 'prepared-reject' && realStdoutBuf.includes('prepare: ok')) {
        if (!prepareTriggered) {
          prepareTriggered = true;
          try {
            realChild.stdin?.write('abort\n');
            realChild.stdin?.end();
          } catch {
            // ignore
          }
          proxyStderr.write(`${mode.message}\n`);
          realChild.once('exit', () => emitExitOnce(1, null));
        }
        return;
      }
      proxyStdout.write(chunk);
    });

    realChild.once('error', (error) => {
      stopWatching?.();
      emitter.emit('error', error);
    });

    realChild.once('exit', (code, signal) => {
      pendingRealExit = { code, signal };
      if (mode.kind === 'prepared-reject' && prepareTriggered) {
        emitExitOnce(1, null);
        return;
      }
      if (
        commitSent &&
        !afterCommitTriggered &&
        (mode.kind === 'committed-stall' ||
          mode.kind === 'committed-stall-with-index-lock' ||
          mode.kind === 'committed-delete-ref')
      ) {
        afterCommitTriggered = true;
        if (mode.kind === 'committed-stall-with-index-lock') {
          writeFileSync(
            join(mode.gitDir, 'index.lock'),
            'held by audit until ref deletion',
            'utf8',
          );
        } else if (mode.kind === 'committed-delete-ref') {
          rmSync(mode.refPath, { force: true });
        }
        writeFileSync(join(mode.syncDir, 'ready'), 'ready', 'utf8');
        waitReleaseThenExit(() => {
          if (mode.kind === 'committed-stall-with-index-lock') {
            rmSync(join(mode.gitDir, 'index.lock'), { force: true });
          }
        });
        return;
      }
      if (
        (mode.kind === 'prepared-stall' ||
          mode.kind === 'committed-stall' ||
          mode.kind === 'committed-stall-with-index-lock' ||
          mode.kind === 'committed-delete-ref') &&
        (prepareTriggered || afterCommitTriggered) &&
        !released
      ) {
        return;
      }
      emitExitOnce(code, signal);
    });

    proxyStdin.on('data', (chunk: Buffer | string) => {
      const text = String(chunk);
      stdinBuf += text;
      if (/\bcommit\r?\n/u.test(stdinBuf)) {
        commitSent = true;
      }
      if (mode.kind === 'prepared-reject' && /\babort\r?\n/u.test(stdinBuf)) {
        return;
      }
      try {
        realChild.stdin?.write(chunk);
      } catch {
        // ignore closed stdin
      }
    });
    proxyStdin.on('end', () => {
      try {
        realChild.stdin?.end();
      } catch {
        // ignore
      }
    });

    const proxy = Object.assign(emitter, {
      stdin: proxyStdin,
      stdout: proxyStdout,
      stderr: proxyStderr,
      kill: (signal?: NodeJS.Signals | number) => {
        if (
          (mode.kind === 'prepared-stall' ||
            mode.kind === 'committed-stall' ||
            mode.kind === 'committed-stall-with-index-lock' ||
            mode.kind === 'committed-delete-ref') &&
          !released
        ) {
          return true;
        }
        return realChild.kill(signal);
      },
    });
    return proxy as unknown as ChildProcessModule.ChildProcess;
  };

  return {
    ...actual,
    spawn: ((...args: Parameters<typeof actual.spawn>) => {
      const cmdArgs = Array.isArray(args[1]) ? args[1].map(String) : [];
      const isRefTxn = cmdArgs.includes('update-ref') && cmdArgs.includes('--stdin');
      if (isRefTxn) {
        let hasHooksDisabled = false;
        for (let i = 0; i < cmdArgs.length - 1; i += 1) {
          if (cmdArgs[i] === '-c' && cmdArgs[i + 1] === 'core.hooksPath=') {
            hasHooksDisabled = true;
            break;
          }
        }
        refTxnControl.observedHooksDisabled.push(hasHooksDisabled);
      }
      const realChild = actual.spawn(...args);
      if (isRefTxn && cmdArgs.includes('-m') && refTxnControl.mode !== null) {
        const mode = refTxnControl.mode;
        refTxnControl.mode = null;
        return wrapPromoteRefTxn(realChild, mode);
      }
      return realChild;
    }) as typeof actual.spawn,
  };
});

import { spawn, spawnSync } from 'node:child_process';

import {
  formatCommitMessage,
  gitCreateInitialCommit,
  runGit,
  type ExpectedBlob,
  type InitialCommitResult,
} from '../../../packages/git-service/src/index.js';
import { disposeHookScene, writeRelease } from '../../support/hook-scene.js';
import {
  readPidFile,
  TestScene,
  waitForPidsGone,
  type HookProcessProbe,
} from '../../support/scene.js';

const IDENTITY = { name: 'PSB 摄影建站工具', email: 'psb@localhost' } as const;
/** 合规的建站提交说明（§7 的固定格式；不合格式的说明会被 `assertCommitMessage` 挡下）。 */
const MESSAGE = formatCommitMessage({
  command: 'init',
  summary: '示例站（zh-CN）',
  details: { styleFamily: 'demo@1.0.0', locales: 'zh-CN', sourceLocale: 'zh-CN', assets: 0 },
});
const SUBJECT = `psb init: 示例站（zh-CN）`;
const created: string[] = [];
let scene = new TestScene();
/** r109：ready 缺失的原因要跟保留现场一起落进日志。 */
let hookReadyFailure = '';

beforeEach(() => {
  scene = new TestScene();
  hookReadyFailure = '';
  refTxnControl.mode = null;
  refTxnControl.observedHooksDisabled.length = 0;
});

afterEach(async () => {
  refTxnControl.mode = null;
  for (const cleanup of refTxnControl.cleanups.splice(0)) {
    await cleanup();
  }
  const pids = hookPids();
  const dirs = created.splice(0);
  // r110：Promise 收口不等于 Hook 退出。助手先等在飞 Promise，再收迟到 PID、
  // 给 Hook 自然退出预算、只结束三重确认的本例 Hook，全部确认后才删目录。
  const outcome = await disposeHookScene({
    scene,
    label: 'initial-commit',
    pidFiles: dirs.map((base) => join(base, 'hook-pids.txt')),
    dirs,
  });
  if (outcome.reason !== 'ok') {
    logHookScene(outcome.reason, outcome.retained, pids, outcome.probe, outcome.owned, {
      drained: outcome.drained,
      hooksGone: outcome.hooksGone,
      killed: outcome.killed,
    });
  }
});

interface Repo {
  readonly root: string;
  /** 仓外的一次性目录：空配置与钩子放这里，不落进站点目录。 */
  readonly base: string;
  readonly env: NodeJS.ProcessEnv;
}

/** 系统临时目录下的一次性仓：不在开发仓工作树里，git 不会向上发现开发仓。 */
function makeRepo(options: { objectFormat?: 'sha256' } = {}): Repo {
  const base = mkdtempSync(join(tmpdir(), 'psb-initial-commit-'));
  created.push(base);
  const root = join(base, 'repo');
  mkdirSync(root);
  const emptyConfig = join(base, 'empty-gitconfig');
  writeFileSync(emptyConfig, '');
  const env: NodeJS.ProcessEnv = {
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: emptyConfig,
  };
  const init = spawnSync(
    'git',
    [
      'init',
      '-q',
      '--initial-branch=master',
      ...(options.objectFormat ? [`--object-format=${options.objectFormat}`] : []),
      '.',
    ],
    { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' },
  );
  if (init.status !== 0) throw new Error(init.stderr);
  return { root, base, env };
}

/** 写文件并算出它作为 Git blob 的内容 ID（两种对象格式都记）。 */
function write(root: string, name: string, text: string): [path: string, blob: ExpectedBlob] {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text);
  const bytes = Buffer.from(text, 'utf8');
  const oid = (algorithm: 'sha1' | 'sha256'): string =>
    createHash(algorithm)
      .update(`blob ${String(bytes.length)}\0`)
      .update(bytes)
      .digest('hex');
  return [name, { sha1: oid('sha1'), sha256: oid('sha256') }];
}

/** 一个最小的「本轮建站文件」集合，连同写盘后记下的内容 ID。 */
function site(root: string): { paths: string[]; expected: Map<string, ExpectedBlob> } {
  const files = [
    write(root, 'project.json', '{\n  "schemaVersion": 2\n}\n'),
    write(root, 'content/pages/01JDK.md', '---\nkind: home\n---\n'),
    write(root, '.agents/_shared/version.json', '{}\n'),
  ];
  return { paths: files.map(([path]) => path), expected: new Map(files) };
}

/** 本用例的首次提交：登记到场景，超时后 afterEach 先等它退出再删现场。 */
function createInitial(
  root: string,
  input: Parameters<typeof gitCreateInitialCommit>[1],
): ReturnType<typeof gitCreateInitialCommit> {
  return scene.track(gitCreateInitialCommit(root, input));
}

async function git(repo: Repo, args: readonly string[]): Promise<string> {
  const result = await runGit(repo.root, args, { env: repo.env });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

async function headOf(repo: Repo): Promise<string | null> {
  const result = await runGit(repo.root, ['rev-parse', '--verify', '--quiet', 'HEAD'], {
    env: repo.env,
  });
  return result.exitCode === 0 ? result.stdout.trim() : null;
}

/**
 * 仓库本地配置指定钩子目录并写入指定钩子。候选目录复制了这份配置，
 * 所以钩子在候选阶段照常运行。
 */
async function useHook(repo: Repo, name: string, hook: string): Promise<void> {
  const hooksDir = join(repo.base, 'hooks');
  const pidFile = join(repo.base, 'hook-pids.txt').replaceAll('\\', '/');
  mkdirSync(hooksDir, { recursive: true });
  // r110：Git for Windows 的 `$$` 是 MSYS PID，不是 Windows PID；process.kill / CIM /
  // taskkill 都按 Windows PID 工作。`/proc/$$/winpid` 才是可用于跨进程确认的 PID，
  // 非 Windows 环境没有该文件时回退到 `$$`。
  const hookPath = join(hooksDir, name);
  writeFileSync(
    hookPath,
    `#!/bin/sh\nhook_pid=$(cat /proc/$$/winpid 2>/dev/null || echo $$)\necho "$hook_pid" >> "${pidFile}"\n${hook}`,
    { encoding: 'utf8', mode: 0o755 },
  );
  chmodSync(hookPath, 0o755);
  await git(repo, ['config', '--local', 'core.hooksPath', hooksDir.replaceAll('\\', '/')]);
}

async function usePreCommit(repo: Repo, hook: string): Promise<void> {
  await useHook(repo, 'pre-commit', hook);
}

/** 外部真实 Git 事务：prepare 成功后持锁，直到 abort。只用真实 git，不注入命令。 */
function startExternalRefTransaction(
  repo: Repo,
  branch: string,
  oldOid: string,
  newOid: string,
): {
  readonly child: ReturnType<typeof spawn>;
  readonly output: () => string;
  readonly abort: () => Promise<void>;
} {
  const child = spawn('git', ['-C', repo.root, 'update-ref', '--no-deref', '--stdin'], {
    env: { ...process.env, ...repo.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (chunk: Buffer | string) => {
    output = `${output}${String(chunk)}`;
  });
  child.stdin?.write(`start\nupdate ${branch} ${newOid} ${oldOid}\nprepare\n`);
  const abort = async (): Promise<void> => {
    if (child.exitCode !== null) return;
    try {
      child.stdin?.write('abort\n');
      child.stdin?.end();
    } catch {
      // 已退出。
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 2_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };
  return { child, output: () => output, abort };
}

async function waitUntil(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('等待条件超时');
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
  }
}

/**
 * r108：Hook `ready` 等待不再“超时抛错后丢弃在飞工作”。
 *
 * 5s 预算与成功路径不变；超时只记日志并返回 false，由调用方继续等本次首提交收口。
 * r109：返回 false 必须被 `assertHookReady` 接住并明确失败，不再静默放行。
 */
async function waitForHookReady(syncDir: string, timeoutMs = 10_000): Promise<boolean> {
  try {
    await waitUntil(() => existsSync(join(syncDir, 'ready')), timeoutMs);
    return true;
  } catch {
    console.error(
      '[r108] initial-commit: Hook ready 等待超时；不丢弃在飞工作，继续等本次首提交收口',
    );
    return false;
  }
}

/** r109：失败路径等 pending / PID 退出的独立预算，不是测试超时。 */
const HOOK_CLEANUP_BUDGET_MS = 5_000;

/** 有界等待 pending 收口；返回是否已 settle，不改变调用方对 pending 的 await。 */
async function waitForPendingBounded(
  pending: ReturnType<typeof createInitial>,
  timeoutMs = HOOK_CLEANUP_BUDGET_MS,
): Promise<boolean> {
  let settled = false;
  void pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  const deadline = Date.now() + timeoutMs;
  while (!settled && Date.now() < deadline) {
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
  }
  return settled;
}

/** 本例 Hook 写出的 PID；PID 文件只是线索，归属仍由 probe 双重确认。 */
function hookPids(): number[] {
  return created.flatMap((base) => readPidFile(join(base, 'hook-pids.txt')));
}

/**
 * r109：ready 超时不再被吞掉。先放行 Hook，在独立预算内确认 pending 与本例 PID 退出，
 * 然后明确失败；无法确认时保留现场，原因由 `hookReadyFailure` 交给 `afterEach`。
 */
async function failOnMissingReady(
  syncDir: string,
  pending: ReturnType<typeof createInitial>,
  timeoutMs: number,
): Promise<void> {
  const reason = `Hook ready 未在 ${String(timeoutMs)}ms 内出现`;
  hookReadyFailure = reason;
  const released = writeRelease(syncDir);
  const pids = hookPids();
  const pendingSettled = await waitForPendingBounded(pending);
  const pidsGone = pids.length === 0 || (await waitForPidsGone(pids, HOOK_CLEANUP_BUDGET_MS));
  const detail =
    `${reason}；已放行 Hook=${String(released)}，` +
    `首提交收口=${String(pendingSettled)}，Hook PID 退出=${String(pidsGone)}`;
  if (!pendingSettled || !pidsGone) logHookScene(detail, created, pids);
  throw new Error(`[r109] initial-commit: ${detail}`);
}

/** ready 缺失时统一走受控收尾并失败；成功路径立即返回。 */
async function assertHookReady(
  syncDir: string,
  pending: ReturnType<typeof createInitial>,
  ready: boolean,
  timeoutMs: number,
): Promise<void> {
  if (ready) return;
  try {
    await failOnMissingReady(syncDir, pending, timeoutMs);
  } finally {
    writeRelease(syncDir);
  }
  // failOnMissingReady 一定抛错；留这行防止未来改动又把失败吞掉。
  throw new Error('[r109] initial-commit: ready 缺失分支未失败');
}

/** 成功路径的顺序、断言与 500ms 时序不变；ready 缺失时先收尾再明确失败。 */
async function settleHookSync(
  syncDir: string,
  pending: ReturnType<typeof createInitial>,
  timeoutMs = 10_000,
): Promise<{
  readonly ready: boolean;
  readonly result: Awaited<ReturnType<typeof createInitial>>;
}> {
  const ready = await waitForHookReady(syncDir, timeoutMs);
  await assertHookReady(syncDir, pending, ready, timeoutMs);
  let result: Awaited<ReturnType<typeof createInitial>>;
  try {
    result = await pending;
  } catch (error) {
    // 保留 pending 的原始失败；放行只是收尾，不能盖住它。
    writeRelease(syncDir);
    throw error;
  }
  // r110：放行写入失败不再拖到 30s 测试超时。首提交已返回时先确认 Hook PID
  // 是否退出，再以明确原因失败；未退出时由 afterEach 结束确认归属的 PID 并保留现场。
  const released = writeRelease(syncDir);
  if (!released) {
    hookReadyFailure = 'release 写入失败';
    const pids = hookPids();
    const pidsGone = pids.length === 0 || (await waitForPidsGone(pids, HOOK_CLEANUP_BUDGET_MS));
    const detail =
      '[r110] initial-commit: release 写入失败；' +
      `首提交已返回，Hook PID 退出=${String(pidsGone)}`;
    if (!pidsGone) logHookScene(detail, created, pids);
    throw new Error(detail);
  }
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  return { ready, result };
}

/** 保留现场时把 active Promise、ready 失败原因、PID、进程名、命令行与目录一次性写进日志。 */
function logHookScene(
  reason: string,
  dirs: readonly string[],
  pids: readonly number[],
  probe: HookProcessProbe = { available: false, processes: [] },
  owned: readonly number[] = [],
  extra: Readonly<Record<string, unknown>> = {},
): void {
  const ownedSet = new Set(owned);
  console.error(
    `[r108][r110] initial-commit: 保留现场（${reason}）；` +
      JSON.stringify({
        active: scene.activeCount,
        readyFailure: hookReadyFailure || null,
        pids,
        probeAvailable: probe.available,
        processes: probe.processes.map((entry) => ({
          pid: entry.pid,
          name: entry.name,
          commandLine: entry.commandLine,
          owned: ownedSet.has(entry.pid),
        })),
        dirs,
        ...extra,
      }),
  );
}

const leftovers = (repo: Repo): string[] =>
  readdirSync(join(repo.root, '.git')).filter((name) => name.startsWith('psb-init-'));

function detailOf(result: InitialCommitResult): string {
  if (result.ok || !('detail' in result)) return '';
  return result.detail;
}

describe('gitCreateInitialCommit', () => {
  it('正常：核对过的候选成为恰一笔根提交，真实索引对齐，操作记录与普通首提交同形', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary).toBe(SUBJECT);
    expect(result.index).toEqual({ kind: 'aligned', preserved: [] });
    expect(await git(repo, ['rev-list', '--count', 'HEAD'])).toBe('1\n');
    expect(await git(repo, ['log', '-1', '--format=%an|%ae|%cn|%ce'])).toBe(
      'PSB 摄影建站工具|psb@localhost|PSB 摄影建站工具|psb@localhost\n',
    );
    expect(await git(repo, ['cat-file', '-p', 'HEAD'])).not.toContain('\nparent ');
    // 真实索引 = HEAD：工作区干净。
    expect(await git(repo, ['status', '--porcelain=v1'])).toBe('');
    // 操作记录：分支与 HEAD 两处都有，文案与普通首提交相同，署名是应用身份。
    const headLog = readFileSync(join(repo.root, '.git', 'logs', 'HEAD'), 'utf8');
    expect(headLog).toContain(`commit (initial): ${SUBJECT}`);
    expect(headLog).toContain('PSB 摄影建站工具 <psb@localhost>');
    expect(existsSync(join(repo.root, '.git', 'logs', 'refs', 'heads', 'master'))).toBe(true);
    // 候选目录已清理，没有留下索引锁。
    expect(leftovers(repo)).toEqual([]);
    expect(existsSync(join(repo.root, '.git', 'index.lock'))).toBe(false);
  });

  it('外部对不同路径的暂存原样保留（D-258 的能力）：HEAD 只含本轮路径，索引里仍是他的 A', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    write(repo.root, 'user-note.txt', 'version A\n');
    await git(repo, ['add', '--', 'user-note.txt']);
    // 外部把工作区改成 B：mtime 刻意拨后，避免与索引里 A 的 stat 信息撞在同一时刻。
    const notePath = join(repo.root, 'user-note.txt');
    writeFileSync(notePath, 'version B\n');
    const later = new Date(Date.now() + 5_000);
    utimesSync(notePath, later, later);

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result).toMatchObject({ ok: true, index: { kind: 'aligned', preserved: [] } });
    expect(await git(repo, ['ls-tree', '-r', '--name-only', 'HEAD'])).not.toContain(
      'user-note.txt',
    );
    expect(await git(repo, ['show', ':user-note.txt'])).toBe('version A\n');
    expect(await git(repo, ['status', '--porcelain=v1'])).toBe('AM user-note.txt\n');
  });

  it('钩子把外部文件加进候选索引（主对话 r92 红证）：否决，真实 HEAD、引用、索引一个字节没动', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    // 外部暂存 A，工作区改成 B；钩子把工作区的 B 加进候选索引。
    write(repo.root, 'user-note.txt', 'version A\n');
    await git(repo, ['add', '--', 'user-note.txt']);
    write(repo.root, 'user-note.txt', 'version B\n');
    await usePreCommit(repo, 'git add -- user-note.txt || exit 3\nexit 0\n');
    const indexBefore = readFileSync(join(repo.root, '.git', 'index'));

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result).toMatchObject({ ok: false, phase: 'not-committed', reason: 'rejected' });
    expect(detailOf(result)).toContain('首提交里出现了本次建站之外的文件');
    expect(detailOf(result)).toContain('user-note.txt');
    // 真实 HEAD 未出生、没有任何分支；外部文件从 HEAD 读不回来。
    expect(await headOf(repo)).toBeNull();
    expect(await git(repo, ['for-each-ref', 'refs/heads'])).toBe('');
    expect(existsSync(join(repo.root, '.git', 'logs'))).toBe(false);
    // 真实索引一个字节没动，里面仍是 A。
    expect(readFileSync(join(repo.root, '.git', 'index')).equals(indexBefore)).toBe(true);
    expect(await git(repo, ['show', ':user-note.txt'])).toBe('version A\n');
    expect(leftovers(repo)).toEqual([]);
  });

  it('钩子拒绝：没有候选，真实 HEAD 仍未出生，结果里带着钩子输出', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    await usePreCommit(repo, 'echo "rejected by hook" >&2\nexit 1\n');

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result).toMatchObject({ ok: false, phase: 'not-committed', reason: 'git-failed' });
    if (!result.ok && result.phase === 'not-committed') {
      expect(result.stderr).toContain('rejected by hook');
    }
    expect(await headOf(repo)).toBeNull();
    expect(leftovers(repo)).toEqual([]);
  });

  it('钩子改写本轮文件并重新暂存：候选内容与本轮记录不一致，否决', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    await usePreCommit(
      repo,
      'printf "{\\"schemaVersion\\":2}\\n" > project.json\ngit add -- project.json\nexit 0\n',
    );

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result).toMatchObject({ ok: false, phase: 'not-committed', reason: 'rejected' });
    expect(detailOf(result)).toContain('与本轮写入不一致');
    expect(await headOf(repo)).toBeNull();
  });

  it('转正之前的工作区核对不通过：否决候选，HEAD 不会动', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      inspectWorktree: () =>
        Promise.reject(new Error('project.json（转正之前工作区内容已被改写）')),
    });

    expect(result).toMatchObject({ ok: false, phase: 'not-committed', reason: 'rejected' });
    expect(detailOf(result)).toContain('project.json');
    expect(await headOf(repo)).toBeNull();
  });

  it('候选提交期间外部在目标分支上产生提交：不转正，外部历史原样', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    await usePreCommit(
      repo,
      // 「只做一次」：这笔外部提交自己也会触发同一个钩子，靠标记文件挡住递归。
      // 作者用环境变量指定：外层命令用 -c 带进来的应用身份会被 Git 传给钩子里的命令。
      [
        'test -e .git/external-done && exit 0',
        ': > .git/external-done',
        'unset GIT_DIR GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_INDEX_FILE GIT_PREFIX GIT_COMMON_DIR',
        'GIT_AUTHOR_NAME=outsider GIT_AUTHOR_EMAIL=o@x.invalid GIT_COMMITTER_NAME=outsider GIT_COMMITTER_EMAIL=o@x.invalid git commit --allow-empty -m "external commit" >/dev/null 2>&1',
        'exit 0',
        '',
      ].join('\n'),
    );

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result).toMatchObject({ ok: false, phase: 'head-moved', headUpdated: false });
    expect(await git(repo, ['log', '-1', '--format=%an|%s'])).toBe('outsider|external commit\n');
    expect(await git(repo, ['ls-tree', '-r', '--name-only', 'HEAD'])).toBe('');
    expect(leftovers(repo)).toEqual([]);
  });

  it('首提交已生成但真实索引被别人占着：index-unaligned，HEAD 是本轮提交，他的锁不动', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    await usePreCommit(repo, ': > .git/index.lock\nexit 0\n');

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      indexLockWaitMs: 300,
    });

    expect(result).toMatchObject({ ok: false, phase: 'index-unaligned' });
    if (result.ok || result.phase !== 'index-unaligned') return;
    expect(await headOf(repo)).toBe(result.commitId);
    expect(readFileSync(join(repo.root, '.git', 'index.lock'))).toEqual(Buffer.alloc(0));
    expect(existsSync(join(repo.root, '.git', 'index'))).toBe(false);
  });

  it('开始前真实索引已被占用：直接以锁冲突结束，什么都不写', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    writeFileSync(join(repo.root, '.git', 'index.lock'), 'someone else');

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result).toMatchObject({ ok: false, phase: 'not-committed', reason: 'index-locked' });
    expect(await headOf(repo)).toBeNull();
    expect(readFileSync(join(repo.root, '.git', 'index.lock'), 'utf8')).toBe('someone else');
    expect(leftovers(repo)).toEqual([]);
  });

  it('sha256 对象格式的仓库：内容 ID 与「比对后才更新」的零值都按 64 位算', async () => {
    const repo = makeRepo({ objectFormat: 'sha256' });
    const { paths, expected } = site(repo.root);

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result.ok).toBe(true);
    expect(await git(repo, ['rev-list', '--count', 'HEAD'])).toBe('1\n');
    expect((await headOf(repo)) ?? '').toHaveLength(64);
    expect(await git(repo, ['status', '--porcelain=v1'])).toBe('');
  });

  it('直接放进 .git/hooks 的本地钩子不在首提交阶段运行（D-261 的边界，如实记录）', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const localHookPath = join(repo.root, '.git', 'hooks', 'pre-commit');
    writeFileSync(localHookPath, '#!/bin/sh\necho ran > hook-ran.txt\nexit 0\n', {
      encoding: 'utf8',
      mode: 0o755,
    });
    chmodSync(localHookPath, 0o755);

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result.ok).toBe(true);
    expect(existsSync(join(repo.root, 'hook-ran.txt'))).toBe(false);
  });

  it('转正之前 HEAD 被切到另一条未出生分支：两条分支都没有提交，冲突如实报告', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      // 候选核对之后、转正之前：外部把 HEAD 切到另一条未出生分支（主对话 r93 红证）。
      inspectWorktree: async () => {
        const switched = await runGit(
          repo.root,
          ['symbolic-ref', 'HEAD', 'refs/heads/audit-user-branch'],
          { env: repo.env },
        );
        expect(switched.exitCode).toBe(0);
      },
    });

    expect(result).toMatchObject({
      ok: false,
      phase: 'head-moved',
      headUpdated: false,
    });
    expect(detailOf(result)).toContain('HEAD');
    // 外部切换保留：HEAD 仍在审计分支；原目标与审计分支都没有任何提交。
    expect((await git(repo, ['symbolic-ref', 'HEAD'])).trim()).toBe('refs/heads/audit-user-branch');
    expect(await git(repo, ['for-each-ref', 'refs/heads'])).toBe('');
    expect(await git(repo, ['rev-list', '--all'])).toBe('');
    // 真实索引没有被写；候选目录已清；工作区文件原样。
    expect(existsSync(join(repo.root, '.git', 'index'))).toBe(false);
    expect(existsSync(join(repo.root, 'project.json'))).toBe(true);
    expect(leftovers(repo)).toEqual([]);
  });

  it('转正之前原目标收到外部提交：外部历史原样保留，不再生成首提交', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      inspectWorktree: async () => {
        const committed = await runGit(
          repo.root,
          [
            '-c',
            'user.name=outsider',
            '-c',
            'user.email=o@x.invalid',
            'commit',
            '--allow-empty',
            '-m',
            'external commit',
          ],
          { env: repo.env },
        );
        expect(committed.exitCode).toBe(0);
      },
    });

    expect(result).toMatchObject({
      ok: false,
      phase: 'head-moved',
      headUpdated: false,
    });
    expect(await git(repo, ['log', '-1', '--format=%an|%s'])).toBe('outsider|external commit\n');
    expect(await git(repo, ['rev-list', '--count', 'HEAD'])).toBe('1\n');
    expect(await git(repo, ['symbolic-ref', 'HEAD'])).toBe('refs/heads/master\n');
    expect(leftovers(repo)).toEqual([]);
  });

  it('候选目录清理失败但首提交与索引已完成：结果仍是成功，另报 leftover', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      removeCandidateDir: () => {
        throw Object.assign(new Error('EBUSY: candidate config is held'), { code: 'EBUSY' });
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.leftover).toContain('psb-init-');
    expect(await git(repo, ['rev-list', '--count', 'HEAD'])).toBe('1\n');
    expect(await git(repo, ['status', '--porcelain=v1'])).toBe('');
    expect(await git(repo, ['ls-tree', '-r', '--name-only', 'HEAD'])).toBe(
      [...paths].sort().join('\n') + '\n',
    );
    expect(leftovers(repo)).toHaveLength(1);
    expect(existsSync(join(repo.root, '.git', 'index.lock'))).toBe(false);
  });

  it('未转正且候选目录清理失败：仍是未提交分档，HEAD 不动，leftover 如实登记', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    await usePreCommit(repo, 'echo "rejected by hook" >&2\nexit 1\n');

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      removeCandidateDir: () => {
        throw new Error('EPERM: held');
      },
    });

    expect(result).toMatchObject({ ok: false, phase: 'not-committed', reason: 'git-failed' });
    expect(result.leftover).toContain('psb-init-');
    expect(await headOf(repo)).toBeNull();
    expect(leftovers(repo)).toHaveLength(1);
  });

  it('首提交已转正但索引未对齐且清理失败：仍报 index-unaligned，HEAD 与他的锁都不动', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    await usePreCommit(repo, ': > .git/index.lock\nexit 0\n');

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      indexLockWaitMs: 300,
      removeCandidateDir: () => {
        throw new Error('EBUSY: held');
      },
    });

    expect(result).toMatchObject({ ok: false, phase: 'index-unaligned' });
    expect(result.leftover).toContain('psb-init-');
    if (result.ok || result.phase !== 'index-unaligned') return;
    expect(await headOf(repo)).toBe(result.commitId);
    expect(readFileSync(join(repo.root, '.git', 'index.lock'))).toEqual(Buffer.alloc(0));
    expect(existsSync(join(repo.root, '.git', 'index'))).toBe(false);
  });

  it('committed 钩子超过等待预算：引用已写入但写进程未确认停止，按 unconfirmed 整体保留', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const sync = join(repo.base, 'ref-sync');
    mkdirSync(sync);
    refTxnControl.mode = { kind: 'committed-stall', syncDir: sync };

    const pending = createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      refCommitWaitMs: 400,
    });
    const { result } = await settleHookSync(sync, pending);

    expect(result).toMatchObject({ ok: false, phase: 'unconfirmed' });
    if (result.ok || result.phase !== 'unconfirmed') return;
    expect(result.detail).toContain('真实索引已对齐');
    expect(result.headUpdated).toBe(true);
    expect(await headOf(repo)).not.toBeNull();
    expect(await git(repo, ['ls-tree', '-r', '--name-only', 'HEAD'])).toBe(
      [...paths].sort().join('\n') + '\n',
    );
    expect(await git(repo, ['ls-files'])).toBe([...paths].sort().join('\n') + '\n');
    expect(await git(repo, ['status', '--porcelain=v1'])).toBe('');
    expect(existsSync(join(repo.root, 'project.json'))).toBe(true);
    expect(leftovers(repo)).toEqual([]);
  });

  it('committed 超时且已有用户暂存：索引对齐后保留用户暂存并在提示中说明', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const userPath = join(repo.root, 'user-audit.txt');
    writeFileSync(userPath, 'A: staged by the site owner\n');
    await git(repo, ['add', '--', 'user-audit.txt']);
    writeFileSync(userPath, 'B: owner worktree only\n');

    const sync = join(repo.base, 'ref-sync-owner');
    mkdirSync(sync);
    refTxnControl.mode = { kind: 'committed-stall', syncDir: sync };

    const pending = createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      refCommitWaitMs: 400,
    });
    const { result } = await settleHookSync(sync, pending);

    expect(result).toMatchObject({ ok: false, phase: 'unconfirmed' });
    if (result.ok || result.phase !== 'unconfirmed') return;
    expect(result.detail).toContain('真实索引已对齐');
    expect(result.detail).toContain('保留用户暂存 1 条（user-audit.txt）');
    expect(result.headUpdated).toBe(true);
    expect(await headOf(repo)).not.toBeNull();
    expect(await git(repo, ['ls-tree', '-r', '--name-only', 'HEAD'])).toBe(
      [...paths].sort().join('\n') + '\n',
    );
    expect(await git(repo, ['ls-files'])).toBe(
      [...paths, 'user-audit.txt'].sort().join('\n') + '\n',
    );
    expect(await git(repo, ['show', ':user-audit.txt'])).toBe('A: staged by the site owner\n');
    expect(readFileSync(userPath, 'utf8')).toBe('B: owner worktree only\n');
    expect(leftovers(repo)).toEqual([]);
  });

  it('committed 钩子等待索引锁期间删除引用：安装前复核拒绝，索引不写', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const userPath = join(repo.root, 'user-audit.txt');
    writeFileSync(userPath, 'A: staged by the site owner\n');
    await git(repo, ['add', '--', 'user-audit.txt']);
    writeFileSync(userPath, 'B: owner worktree only\n');
    const indexBefore = readFileSync(join(repo.root, '.git', 'index'));
    const noHooks = join(repo.base, 'no-hooks');
    mkdirSync(noHooks);

    const sync = join(repo.base, 'ref-sync-index-lock');
    mkdirSync(sync);
    refTxnControl.mode = {
      kind: 'committed-stall-with-index-lock',
      syncDir: sync,
      gitDir: join(repo.root, '.git'),
    };

    const pending = createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      refCommitWaitMs: 400,
      indexLockWaitMs: 5_000,
    });
    const ready = await waitForHookReady(sync, 15_000);
    await assertHookReady(sync, pending, ready, 15_000);
    const head = await headOf(repo);
    const branch = (await git(repo, ['symbolic-ref', 'HEAD'])).trim();
    expect(head).not.toBeNull();
    // 须显著大于 refCommitWaitMs（400ms），避免 Linux 上 git 启动极快导致钩子在超时前退出并落入 head-moved。
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 800));
    expect(existsSync(join(repo.root, '.git', 'index.lock'))).toBe(true);
    const removed = spawnSync(
      'git',
      ['-C', repo.root, '-c', `core.hooksPath=${noHooks}`, 'update-ref', '-d', branch, head ?? ''],
      { env: { ...process.env, ...repo.env }, encoding: 'utf8' },
    );
    expect(removed.status).toBe(0);
    expect(await headOf(repo)).toBeNull();
    const lockPath = join(repo.root, '.git', 'index.lock');
    expect(readFileSync(lockPath, 'utf8')).toBe('held by audit until ref deletion');
    writeFileSync(join(sync, 'release'), 'release');
    const result = await pending;

    expect(result).toMatchObject({ ok: false, phase: 'unconfirmed' });
    if (result.ok || result.phase !== 'unconfirmed') return;
    expect(result.detail).toMatch(/真实索引未改动|安装前复核失败/u);
    expect(readFileSync(join(repo.root, '.git', 'index'))).toEqual(indexBefore);
    expect(await git(repo, ['ls-files'])).toBe('user-audit.txt\n');
    expect(await git(repo, ['show', ':user-audit.txt'])).toBe('A: staged by the site owner\n');
    expect(readFileSync(userPath, 'utf8')).toBe('B: owner worktree only\n');
    expect(leftovers(repo)).toEqual([]);
  }, 60_000);

  it('正常首提交遇到外部引用事务持锁：不生成首提交、不写索引', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const env = { ...process.env, ...repo.env };
    const tree = spawnSync('git', ['-C', repo.root, 'mktree'], {
      env,
      input: '',
      encoding: 'utf8',
    });
    expect(tree.status).toBe(0);
    const externalOid = spawnSync(
      'git',
      [
        '-C',
        repo.root,
        '-c',
        'user.name=external',
        '-c',
        'user.email=external@x.invalid',
        'commit-tree',
        tree.stdout.trim(),
        '-m',
        'external lock holder',
      ],
      { env, encoding: 'utf8' },
    ).stdout.trim();
    expect(externalOid).toMatch(/^[0-9a-f]{40}$/u);

    const external = startExternalRefTransaction(
      repo,
      'refs/heads/master',
      '0'.repeat(40),
      externalOid,
    );
    try {
      await waitUntil(() => external.output().includes('prepare: ok'), 10_000);
      expect(existsSync(join(repo.root, '.git', 'HEAD.lock'))).toBe(true);
      expect(existsSync(join(repo.root, '.git', 'refs', 'heads', 'master.lock'))).toBe(true);

      const result = await createInitial(repo.root, {
        message: MESSAGE,
        paths,
        expectedBlobs: expected,
        identity: IDENTITY,
        env: repo.env,
        refCommitWaitMs: 400,
      });

      expect(result.ok).toBe(false);
      expect(await headOf(repo)).toBeNull();
      expect(existsSync(join(repo.root, '.git', 'index'))).toBe(false);
      expect(await git(repo, ['ls-files'])).toBe('');
    } finally {
      await external.abort();
    }
  }, 60_000);

  it('prepared 钩子延迟但在预算内放行：收到本次 prepare: ok 后正常提交一笔', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    refTxnControl.mode = { kind: 'prepared-delay', delayMs: 600 };

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      refCommitWaitMs: 2_000,
    });

    expect(result.ok).toBe(true);
    expect(await git(repo, ['rev-list', '--count', 'HEAD'])).toBe('1\n');
    expect(await git(repo, ['status', '--porcelain=v1'])).toBe('');
    expect(await git(repo, ['ls-files'])).toBe([...paths].sort().join('\n') + '\n');
    expect(leftovers(repo)).toEqual([]);
  });

  it('prepared 钩子超过等待预算且引用仍不存在：超时不得推定未写入，按无法确认整体保留', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const sync = join(repo.base, 'ref-sync-prepared');
    mkdirSync(sync);
    refTxnControl.mode = { kind: 'prepared-stall', syncDir: sync };

    const pending = createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      refCommitWaitMs: 400,
    });
    const { result } = await settleHookSync(sync, pending);

    expect(result).toMatchObject({ ok: false, phase: 'unconfirmed' });
    if (result.ok || result.phase !== 'unconfirmed') return;
    expect(result.detail).toContain('真实索引未改动');
    expect(existsSync(join(repo.root, '.git', 'index'))).toBe(false);
    expect(await git(repo, ['ls-files'])).toBe('');
    expect(leftovers(repo)).toEqual([]);
  });

  it('prepared 超时且已有用户暂存：真实索引逐字节不变，用户暂存与工作区都保留', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const userPath = join(repo.root, 'user-audit.txt');
    writeFileSync(userPath, 'A: staged by the site owner\n');
    await git(repo, ['add', '--', 'user-audit.txt']);
    writeFileSync(userPath, 'B: owner worktree only\n');
    const indexBefore = readFileSync(join(repo.root, '.git', 'index'));

    const sync = join(repo.base, 'ref-sync-prepared-owner');
    mkdirSync(sync);
    refTxnControl.mode = { kind: 'prepared-stall', syncDir: sync };

    const pending = createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      refCommitWaitMs: 400,
    });
    const { result } = await settleHookSync(sync, pending);

    expect(result).toMatchObject({ ok: false, phase: 'unconfirmed' });
    if (result.ok || result.phase !== 'unconfirmed') return;
    expect(result.detail).toContain('真实索引未改动');
    expect(readFileSync(join(repo.root, '.git', 'index'))).toEqual(indexBefore);
    expect(await git(repo, ['ls-files'])).toBe('user-audit.txt\n');
    expect(await git(repo, ['show', ':user-audit.txt'])).toBe('A: staged by the site owner\n');
    expect(readFileSync(userPath, 'utf8')).toBe('B: owner worktree only\n');
    expect(leftovers(repo)).toEqual([]);
  });

  it('committed 钩子删除引用：HEAD 无提交、真实索引逐字节不变', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const userPath = join(repo.root, 'user-audit.txt');
    writeFileSync(userPath, 'A: staged by the site owner\n');
    await git(repo, ['add', '--', 'user-audit.txt']);
    writeFileSync(userPath, 'B: owner worktree only\n');
    const indexBefore = readFileSync(join(repo.root, '.git', 'index'));

    const sync = join(repo.base, 'ref-sync-deleted');
    mkdirSync(sync);
    refTxnControl.mode = {
      kind: 'committed-delete-ref',
      syncDir: sync,
      refPath: join(repo.root, '.git', 'refs', 'heads', 'master'),
    };

    const pending = createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      // 预算必须覆盖 Hook 删除引用的耗时：全仓负载下 git 子进程可达数秒，
      // 晚于预算时产品会先读到仍指向候选的引用，走对齐分支而不是「未改动」。
      refCommitWaitMs: 5_000,
    });
    const { result } = await settleHookSync(sync, pending);

    expect(result).toMatchObject({ ok: false, phase: 'unconfirmed' });
    if (result.ok || result.phase !== 'unconfirmed') return;
    expect(result.detail).toContain('真实索引未改动');
    expect(await headOf(repo)).toBeNull();
    expect(readFileSync(join(repo.root, '.git', 'index'))).toEqual(indexBefore);
    expect(await git(repo, ['ls-files'])).toBe('user-audit.txt\n');
    expect(await git(repo, ['show', ':user-audit.txt'])).toBe('A: staged by the site owner\n');
    expect(readFileSync(userPath, 'utf8')).toBe('B: owner worktree only\n');
    expect(existsSync(join(repo.root, 'project.json'))).toBe(true);
    expect(leftovers(repo)).toEqual([]);
  });

  it('prepare 阶段钩子拒绝提交：Git 正常失败且引用未写入，按未提交收尾', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    refTxnControl.mode = {
      kind: 'prepared-reject',
      message: 'audit rejects prepared transaction',
    };

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
      refCommitWaitMs: 2_000,
    });

    expect(result).toMatchObject({ ok: false, phase: 'not-committed' });
    expect(await headOf(repo)).toBeNull();
    expect(await git(repo, ['for-each-ref', 'refs/heads'])).toBe('');
    expect(existsSync(join(repo.root, 'project.json'))).toBe(true);
  });

  it('ABG-05：转正与索引引用锁禁用 core.hooksPath，仓库 reference-transaction 钩子绝不在真实 .git 目录执行', async () => {
    const repo = makeRepo();
    const { paths, expected } = site(repo.root);
    const logFile = join(repo.base, 'ref-txn-gitdirs.txt').replaceAll('\\', '/');
    await useHook(
      repo,
      'reference-transaction',
      [
        'dir=$(git rev-parse --absolute-git-dir 2>/dev/null || echo unknown)',
        `printf "%s\\n" "$dir" >> "${logFile}"`,
        'case "$dir" in *psb-init-*) exit 0;; esac',
        'printf "should never run on real .git\\n" >&2',
        'exit 1',
        '',
      ].join('\n'),
    );

    const result = await createInitial(repo.root, {
      message: MESSAGE,
      paths,
      expectedBlobs: expected,
      identity: IDENTITY,
      env: repo.env,
    });

    expect(result.ok).toBe(true);
    expect(refTxnControl.observedHooksDisabled.length).toBeGreaterThan(0);
    expect(refTxnControl.observedHooksDisabled.every(Boolean)).toBe(true);
    if (existsSync(logFile)) {
      const recorded = readFileSync(logFile, 'utf8')
        .split(/\r?\n/u)
        .filter((line) => line !== '');
      expect(recorded.every((line) => line.includes('psb-init-'))).toBe(true);
    }
  });

  it('空路径清单或缺内容 ID 是编程错误', async () => {
    const repo = makeRepo();
    const input = {
      message: MESSAGE,
      identity: IDENTITY,
      env: repo.env,
    } as const;
    await expect(
      createInitial(repo.root, { ...input, paths: [], expectedBlobs: new Map() }),
    ).rejects.toThrow();
    write(repo.root, 'a.txt', 'a\n');
    await expect(
      createInitial(repo.root, { ...input, paths: ['a.txt'], expectedBlobs: new Map() }),
    ).rejects.toThrow('a.txt');
  });

  it('A-4：gitCreateInitialCommit 完成后不遗留未取消的 ref Timeout 句柄阻塞进程退出', async () => {
    const countRefTimeouts = (): number =>
      process.getActiveResourcesInfo().filter((item) => item === 'Timeout').length;

    const before = countRefTimeouts();
    for (let i = 0; i < 3; i += 1) {
      const repo = makeRepo();
      const { paths, expected } = site(repo.root);
      const result = await createInitial(repo.root, {
        message: MESSAGE,
        paths,
        expectedBlobs: expected,
        identity: IDENTITY,
        env: repo.env,
        refCommitWaitMs: 60_000,
      });
      expect(result.ok).toBe(true);
    }

    // 放一个微任务/短 tick 周期，确保中止后的定时器句柄彻底从事件循环注销。
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    const after = countRefTimeouts();
    expect(after).toBeLessThanOrEqual(before);
  });
});
