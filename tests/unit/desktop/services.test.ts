/**
 * 桌面子进程编排的单测。
 *
 * 「初始化守护进程」（ADR-0089 D-260）的用例会真的 spawn PowerShell、真的建作业对象、
 * 真的起一棵会留下改名游离后代的进程树——这是唯一能证明「圈得住」的办法。机器上建不起
 * 圈护时（非 Windows，或系统策略不允许编译内嵌代码）这些用例跳过而不是误报失败。
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { InitInvocation } from '../../../apps/desktop/src/create-project.js';
import {
  SUPERVISOR_SCRIPT,
  launchSupervisedInit,
  packagedLayout,
  parseSupervisorReport,
  previewTokenFilterUrls,
  resolvePowershellPath,
  shouldAttachPreviewToken,
  supervisorInvocation,
} from '../../../apps/desktop/src/services.js';

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'psb-supervisor-'));
  roots.push(root);
  return root;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForFile(path: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!existsSync(path)) {
    if (Date.now() > deadline) throw new Error(`等待文件超时：${path}`);
    await sleep(20);
  }
}

/**
 * 本机能否真正建立圈护：PowerShell 在场，且允许编译内嵌代码。只探测一次。
 */
const containmentAvailable =
  process.platform === 'win32' &&
  spawnSync(
    resolvePowershellPath(),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'try { Add-Type -TypeDefinition "public static class PsbProbe { public static int Zero() { return 0; } }" -IgnoreWarnings; exit 0 } catch { exit 1 }',
    ],
    { windowsHide: true, timeout: 60_000, stdio: 'ignore' },
  ).status === 0;

interface ProbeTree {
  readonly invocation: InitInvocation;
  readonly site: string;
  readonly workerReady: string;
  readonly kernelPidFile: string;
  readonly finish: string;
  readonly lateWrite: string;
}

/**
 * 一棵「内核 → 中间层（随即退出）→ 改了映像名、只靠工作目录访问站点的游离写进程」的树。
 * 写进程等到 `finish` 文件出现才写 `late-write.txt`：用来核对「函数返回之后它还有没有
 * 机会写盘」。
 */
function writeTree(root: string, kernelBehavior: 'exit' | 'hang'): ProbeTree {
  const site = join(root, 'site');
  const worker = join(root, 'worker.cjs');
  const middle = join(root, 'middle.cjs');
  const kernel = join(root, 'kernel.mjs');
  mkdirSync(site, { recursive: true });
  copyFileSync(process.execPath, join(root, 'site-helper.exe'));
  const workerReady = join(root, 'worker-ready');
  const kernelPidFile = join(root, 'kernel.pid');
  const finish = join(root, 'finish');
  const lateWrite = join(site, 'late-write.txt');
  writeFileSync(
    worker,
    [
      "const fs = require('node:fs');",
      `fs.writeFileSync(${JSON.stringify(workerReady)}, String(process.pid));`,
      `const hold = setInterval(() => { if (fs.existsSync(${JSON.stringify(finish)})) { fs.writeFileSync(${JSON.stringify(lateWrite)}, 'late'); clearInterval(hold); } }, 30);`,
      'setTimeout(() => process.exit(0), 20000).unref();',
      '',
    ].join('\n'),
  );
  writeFileSync(
    middle,
    [
      "const { spawn } = require('node:child_process');",
      "const path = require('node:path');",
      `spawn(path.join(__dirname, 'site-helper.exe'), [${JSON.stringify(worker)}], { cwd: process.argv[2], detached: true, stdio: 'ignore', windowsHide: true }).unref();`,
      '',
    ].join('\n'),
  );
  writeFileSync(
    kernel,
    [
      "import { spawn } from 'node:child_process';",
      "import { existsSync, writeFileSync } from 'node:fs';",
      `writeFileSync(${JSON.stringify(kernelPidFile)}, String(process.pid));`,
      `const middle = spawn(process.execPath, [${JSON.stringify(middle)}, ${JSON.stringify(site)}], { stdio: 'ignore', windowsHide: true });`,
      'middle.once("exit", () => {',
      `  const wait = setInterval(() => { if (existsSync(${JSON.stringify(workerReady)})) { clearInterval(wait); ${
        kernelBehavior === 'exit' ? 'process.exit(4);' : 'setInterval(() => {}, 500);'
      } } }, 30);`,
      '});',
      'setInterval(() => {}, 500);',
      'setTimeout(() => process.exit(0), 30000).unref();',
      '',
    ].join('\n'),
  );
  return {
    invocation: { command: process.execPath, args: [kernel], cwd: root, env: { ...process.env } },
    site,
    workerReady,
    kernelPidFile,
    finish,
    lateWrite,
  };
}

/** 放行游离写进程（它此后才会尝试迟到写入），给足时间让它写盘。 */
async function release(tree: ProbeTree): Promise<void> {
  writeFileSync(tree.finish, 'release');
  await sleep(700);
}

afterAll(async () => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) {
      await rm(root, { recursive: true, force: true });
    }
  }
});

describe('packagedLayout', () => {
  it('provides the packaged production style-family root', () => {
    expect(packagedLayout('resources').styleFamiliesDir).toBe(join('resources', 'style-families'));
  });

  it('解析 Windows 随包 Git、离线运行时厂商脚本与正式命令入口目录，macOS 不绑定 git.exe', () => {
    const winLayout = packagedLayout('resources', 'win32');
    expect(winLayout.runtimeVendorsDir).toBe(join('resources', 'runtime-vendors'));
    expect(winLayout.gitExecutable).toBe(join('resources', 'git', 'cmd', 'git.exe'));
    expect(winLayout.binDir).toBe(join('resources', 'bin'));

    const macLayout = packagedLayout('resources', 'darwin');
    expect(macLayout.runtimeVendorsDir).toBe(join('resources', 'runtime-vendors'));
    expect(macLayout.gitExecutable).toBe('');
    expect(macLayout.binDir).toBe(join('resources', 'bin'));
  });
});

describe('previewTokenFilterUrls 与 shouldAttachPreviewToken（预览令牌覆盖）', () => {
  it('覆盖整站预览、单板块实时预览与子资源、互动路由及缩略图（含查询串）', () => {
    const port = 4318;
    expect(previewTokenFilterUrls(port)).toEqual([
      'http://127.0.0.1:4318/api/preview/*',
      'http://127.0.0.1:4318/api/blocks/preview*',
      'http://127.0.0.1:4318/api/blocks/thumb*',
      'http://127.0.0.1:4318/api/ai/prototypes/*/preview*',
      'http://127.0.0.1:4318/api/ai/prototypes/*/assets/*',
    ]);

    const allowedUrls = [
      'http://127.0.0.1:4318/api/preview/zh-CN/',
      'http://127.0.0.1:4318/api/preview/zh-CN/works/1/?v=2',
      'http://127.0.0.1:4318/api/blocks/preview/swiss-editorial/hero-scroll-aperture/1.0.0?variant=compact&tone=dark&locale=zh-CN&buttonKit=liquid-glass&origin=official',
      'http://127.0.0.1:4318/api/blocks/preview?tone=light',
      'http://127.0.0.1:4318/api/blocks/preview/play/demo?tone=dark',
      'http://127.0.0.1:4318/api/blocks/preview-play/demo',
      'http://127.0.0.1:4318/api/blocks/preview-asset/abcdef0123.css',
      'http://127.0.0.1:4318/api/blocks/preview-asset/abcdef0123.mjs',
      'http://127.0.0.1:4318/api/blocks/preview-asset/abcdef0123.js',
      'http://127.0.0.1:4318/api/blocks/preview-asset/abcdef0123.webp',
      'http://127.0.0.1:4318/api/blocks/preview-asset/abcdef0123.woff2',
      'http://127.0.0.1:4318/api/blocks/thumb/swiss-editorial/hero-scroll-aperture/1.0.0?tone=dark&origin=official',
      'http://127.0.0.1:4318/api/blocks/thumb/project/my-card/1.0.0?origin=project&tone=light',
    ];
    for (const url of allowedUrls) {
      expect(shouldAttachPreviewToken(url, port), url).toBe(true);
    }

    const rejectedUrls = [
      'http://127.0.0.1:4318/api/blocks',
      'http://127.0.0.1:4318/api/open',
      'http://127.0.0.1:4318/api/save',
      'http://127.0.0.1:4318/api/state?next=/api/blocks/preview/',
      'http://127.0.0.1:4318/api/blocks/preview/../../save',
      'http://127.0.0.1:4318/api/blocks/preview/%2e%2e/save',
      'http://127.0.0.1:4318/api/blocks/thumbnail-admin',
      'http://127.0.0.1:9999/api/blocks/preview/swiss-editorial/hero/1.0.0',
      'http://localhost:4318/api/blocks/preview/swiss-editorial/hero/1.0.0',
      'https://example.com/api/blocks/preview/swiss-editorial/hero/1.0.0',
      'not-a-valid-url',
    ];
    for (const url of rejectedUrls) {
      expect(shouldAttachPreviewToken(url, port), url).toBe(false);
    }
  });

  it('main.ts 的 installPreviewToken 复用 previewTokenFilterUrls 与 shouldAttachPreviewToken', () => {
    const mainSource = readFileSync(
      join(process.cwd(), 'apps', 'desktop', 'src', 'main.ts'),
      'utf8',
    );
    expect(mainSource).toContain('previewTokenFilterUrls(apiPort)');
    expect(mainSource).toContain('shouldAttachPreviewToken(details.url, apiPort)');
  });
});

describe('守护进程脚本与报告（纯函数）', () => {
  it('脚本是纯 ASCII 常量，作为 -Command 原文传入后远低于命令行长度上限', () => {
    // 纯 ASCII：每个字符的码点都小于 128。
    expect([...SUPERVISOR_SCRIPT].every((char) => char.charCodeAt(0) < 128)).toBe(true);
    const invocation = supervisorInvocation(
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    );
    expect(invocation.args[0]).toBe('-NoProfile');
    expect(invocation.args[2]).toBe('-Command');
    // Windows 命令行上限 32767；原文约 1.15 万字符，留足余量。
    expect(invocation.args.join(' ').length).toBeLessThan(20_000);
  });

  it('一行一条事件；解析不了或不完整的那一行不算数', () => {
    const events = parseSupervisorReport(
      [
        '{"v":1,"state":"starting"}',
        '{"v":1,"state":"started","pid":4321}',
        '{"v":1,"state":"final","pid":4321,"exitCode":4,"jobEmpty":true}',
        '{"v":1,"state":"truncated',
        'not json at all',
        '{"v":1,"state":"final","pid":"x","exitCode":1,"jobEmpty":true}',
        '{"v":1,"state":"started"}',
        '',
      ].join('\n'),
    );
    expect(events).toEqual([
      { state: 'starting' },
      { state: 'started', pid: 4321 },
      { state: 'final', pid: 4321, exitCode: 4, jobEmpty: true },
    ]);
  });

  it('unavailable / failed 也被如实读出', () => {
    expect(parseSupervisorReport('{"v":1,"state":"unavailable","detail":"blocked"}\n')).toEqual([
      { state: 'unavailable' },
    ]);
    expect(parseSupervisorReport('{"v":1,"state":"failed","pid":0,"detail":"x"}')).toEqual([
      { state: 'failed', pid: 0 },
    ]);
  });
});

describe.runIf(containmentAvailable)('launchSupervisedInit（真实作业对象）', () => {
  it('内核自己退出：改了名、只靠工作目录、中间层先退出的写进程随作业结束，finish 才确认', async () => {
    const root = await tempRoot();
    const tree = writeTree(root, 'exit');
    const launched = await launchSupervisedInit(tree.invocation);
    expect(launched.kind).toBe('supervised');
    if (launched.kind !== 'supervised') return;
    await waitForFile(tree.workerReady, 20_000);
    const workerPid = Number(readFileSync(tree.workerReady, 'utf8'));
    const kernelPid = Number(readFileSync(tree.kernelPidFile, 'utf8'));
    // 内核 pid 就是 .lock 里写下的那个：锁的归属证明靠它。
    expect(launched.process.kernelPid).toBe(kernelPid);

    expect(await launched.process.finish(false, 20_000)).toBe(true);
    // 守护进程用内核的退出码退出，桌面按原来的方式读退出码。
    expect(launched.process.child.exitCode).toBe(4);
    expect(alive(kernelPid)).toBe(false);
    expect(alive(workerPid)).toBe(false);
    await release(tree);
    // 函数返回后写进程没有机会再写盘。
    expect(existsSync(tree.lateWrite)).toBe(false);
  });

  it('超时：发出终止后作业清空才算确认，内核与游离写进程都不再存活', async () => {
    const root = await tempRoot();
    const tree = writeTree(root, 'hang');
    const launched = await launchSupervisedInit(tree.invocation);
    expect(launched.kind).toBe('supervised');
    if (launched.kind !== 'supervised') return;
    await waitForFile(tree.workerReady, 20_000);
    const workerPid = Number(readFileSync(tree.workerReady, 'utf8'));
    const kernelPid = Number(readFileSync(tree.kernelPidFile, 'utf8'));
    expect(alive(kernelPid)).toBe(true);

    expect(await launched.process.finish(true, 20_000)).toBe(true);
    expect(alive(kernelPid)).toBe(false);
    expect(alive(workerPid)).toBe(false);
    await release(tree);
    expect(existsSync(tree.lateWrite)).toBe(false);
  });

  it('finish 只结算一次：重复调用返回同一结论', async () => {
    const root = await tempRoot();
    const tree = writeTree(root, 'exit');
    const launched = await launchSupervisedInit(tree.invocation);
    if (launched.kind !== 'supervised') throw new Error('圈护没有建立');
    const first = launched.process.finish(false, 20_000);
    expect(launched.process.finish(true, 20_000)).toBe(first);
    expect(await first).toBe(true);
  });

  it('守护进程起不来：报告 not-running，内核从未被创建', async () => {
    const root = await tempRoot();
    const tree = writeTree(root, 'hang');
    const launched = await launchSupervisedInit(tree.invocation, {
      powershell: join(root, 'no-such-powershell.exe'),
      startTimeoutMs: 10_000,
    });
    expect(launched.kind).toBe('not-running');
    expect(existsSync(tree.kernelPidFile)).toBe(false);
    expect(existsSync(tree.workerReady)).toBe(false);
  });

  it('守护进程没能创建内核：同样 not-running', async () => {
    const root = await tempRoot();
    const launched = await launchSupervisedInit(
      { command: join(root, 'no-such-kernel.exe'), args: [], cwd: root, env: { ...process.env } },
      { startTimeoutMs: 10_000 },
    );
    expect(launched.kind).toBe('not-running');
  });

  it('报告目录由 finish 清理，不留残留', async () => {
    // 报告目录建在本用例自己的目录下：别去数系统临时目录的全局数量，别的测试文件在并行跑。
    const reports = await tempRoot();
    const root = await tempRoot();
    const tree = writeTree(root, 'exit');
    const launched = await launchSupervisedInit(tree.invocation, { reportRoot: reports });
    if (launched.kind !== 'supervised') throw new Error('圈护没有建立');
    const during = (await readdir(reports)).filter((name) => name.startsWith('psb-init-'));
    expect(during).toHaveLength(1);
    expect(await launched.process.finish(false, 20_000)).toBe(true);
    expect((await readdir(reports)).filter((name) => name.startsWith('psb-init-'))).toEqual([]);
  });
});

describe.runIf(process.platform === 'win32' && !containmentAvailable)(
  'launchSupervisedInit（本机建不起圈护）',
  () => {
    it('如实报告 not-running，由调用方退回无圈护直跑', async () => {
      const root = await tempRoot();
      const launched = await launchSupervisedInit(
        { command: process.execPath, args: ['-e', ''], cwd: root, env: { ...process.env } },
        { startTimeoutMs: 15_000 },
      );
      expect(launched.kind).toBe('not-running');
    });
  },
);

describe.runIf(process.platform !== 'win32')('launchSupervisedInit（POSIX 进程组圈护）', () => {
  it('短命写进程退出后 finish 确认进程组已清空', async () => {
    const root = await tempRoot();
    const launched = await launchSupervisedInit({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: root,
      env: { ...process.env },
    });
    expect(launched.kind).toBe('supervised');
    if (launched.kind !== 'supervised') return;
    expect(await launched.process.finish(false, 10_000)).toBe(true);
  });

  it('超时挂起进程在 finish(true) 后被按进程组清理并返回 true', async () => {
    const root = await tempRoot();
    const launched = await launchSupervisedInit({
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      cwd: root,
      env: { ...process.env },
    });
    expect(launched.kind).toBe('supervised');
    if (launched.kind !== 'supervised') return;
    expect(await launched.process.finish(true, 10_000)).toBe(true);
    if (launched.process.kernelPid !== undefined) {
      expect(alive(launched.process.kernelPid)).toBe(false);
    }
  });
});
