import { spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { copyFileSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: class {},
  app: { isReady: () => false },
  session: {},
}));

import { resolveDesktopGit, runCreateSite } from '../../../apps/desktop/src/create-project.js';
import {
  resolveCaptureCsp,
  startOffscreenCaptureServer,
  validateCapturePayload,
} from '../../../apps/desktop/src/offscreen-capture.js';
import {
  addRecent,
  readRecentFileDetailed,
  removeRecent,
  updateRecentFile,
} from '../../../apps/desktop/src/session.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('DCI-05：recent.json 区分 ENOENT / 不可读 / 损坏并避免静默清空', () => {
  it('ENOENT 返回合法空表，损坏默认拒写，显式隔离时生成 .corrupt 备份再写新记录', async () => {
    const missingDir = await makeTempDir('psb-recent-missing-');
    expect(await readRecentFileDetailed(missingDir)).toEqual({
      ok: true,
      entries: [],
      missing: true,
    });

    const corruptDir = await makeTempDir('psb-recent-corrupt-');
    const recentPath = join(corruptDir, 'recent.json');
    const brokenRaw = '[{"root":"/valid","openedAt":"2026-01-01"}, broken';
    await writeFile(recentPath, brokenRaw, 'utf8');

    const readCorrupt = await readRecentFileDetailed(corruptDir);
    expect(readCorrupt.ok).toBe(false);
    if (!readCorrupt.ok) {
      expect(readCorrupt.reason).toBe('corrupted');
    }

    const refuseRemove = await updateRecentFile(corruptDir, (entries) =>
      removeRecent(entries, '/x'),
    );
    expect(refuseRemove).toEqual({ ok: false, reason: 'corrupted' });
    expect(await readFile(recentPath, 'utf8')).toBe(brokenRaw);

    const quarantined = await updateRecentFile(
      corruptDir,
      (entries) => addRecent(entries, '/site-new', () => new Date('2026-12-30T00:00:00.000Z')),
      { quarantineCorrupt: true },
    );
    expect(quarantined.ok).toBe(true);
    expect(quarantined.quarantinedPath).toContain('recent.json.corrupt-');
    expect(await readFile(quarantined.quarantinedPath!, 'utf8')).toBe(brokenRaw);
    expect(JSON.parse(await readFile(recentPath, 'utf8'))).toEqual([
      { root: '/site-new', openedAt: '2026-12-30T00:00:00.000Z' },
    ]);
  });

  it('结构非法视作 corrupted，非 ENOENT 读失败视作 unreadable 且不触碰原条目', async () => {
    const badShapeDir = await makeTempDir('psb-recent-shape-');
    const badShapePath = join(badShapeDir, 'recent.json');
    const badShapeRaw = JSON.stringify([{ root: '/ok' }]);
    await writeFile(badShapePath, badShapeRaw, 'utf8');
    const resShape = await readRecentFileDetailed(badShapeDir);
    expect(resShape).toMatchObject({ ok: false, reason: 'corrupted' });

    const unreadableDir = await makeTempDir('psb-recent-unreadable-');
    await mkdir(join(unreadableDir, 'recent.json'));
    const resUnreadable = await readRecentFileDetailed(unreadableDir);
    expect(resUnreadable).toMatchObject({ ok: false, reason: 'unreadable' });
    const updateRes = await updateRecentFile(
      unreadableDir,
      (entries) => addRecent(entries, '/site'),
      { quarantineCorrupt: true },
    );
    expect(updateRes).toEqual({ ok: false, reason: 'unreadable' });
    expect(await readdir(unreadableDir)).toEqual(['recent.json']);
  });
});

describe.runIf(process.platform === 'win32')(
  'DCI-06：psb.cmd 在 cmd /v:on 下不展开用户参数中的 !VAR!',
  () => {
    const psbCmdSource = join(process.cwd(), 'apps', 'desktop', 'resources', 'bin', 'psb.cmd');

    async function setupFakePackagedApp(exeName: string, extraExes: readonly string[] = []) {
      const appRoot = await makeTempDir('psb-cmd-bang-');
      const binDir = join(appRoot, 'resources', 'bin');
      const kernelDir = join(appRoot, 'resources', 'kernel');
      await mkdir(binDir, { recursive: true });
      await mkdir(kernelDir, { recursive: true });
      const cmdPath = join(binDir, 'psb.cmd');
      copyFileSync(psbCmdSource, cmdPath);
      copyFileSync(process.execPath, join(appRoot, exeName));
      for (const extra of extraExes) {
        await writeFile(join(appRoot, extra), 'not-an-app');
      }
      await writeFile(
        join(kernelDir, 'server.mjs'),
        'console.log(JSON.stringify(process.argv.slice(2)));\n',
        'utf8',
      );
      return cmdPath;
    }

    it('LightStudio.exe 路径下保留字面量 !PSB_TEST_BANG! 与 !PATH!', async () => {
      const cmdPath = await setupFakePackagedApp('LightStudio.exe');
      const res = spawnSync(
        process.env.ComSpec ?? 'cmd.exe',
        ['/d', '/c', `""${cmdPath}" check --root "D:\\!PSB_TEST_BANG!\\my-site" --label "!PATH!""`],
        {
          encoding: 'utf8',
          windowsVerbatimArguments: true,
          env: { ...process.env, PSB_TEST_BANG: 'EXPANDED' },
          timeout: 15_000,
        },
      );
      expect(res.status, res.stderr).toBe(0);
      const args = JSON.parse(res.stdout.trim()) as string[];
      expect(args).toEqual([
        '--cli-mode',
        'check',
        '--root',
        'D:\\!PSB_TEST_BANG!\\my-site',
        '--label',
        '!PATH!',
      ]);
    });

    it('通配回退分支在 cmd /v:on 调用方下跳过 Uninstall*.exe 并保留可执行文件名与参数中的感叹号', async () => {
      const cmdPath = await setupFakePackagedApp('My!Studio.exe', ['Uninstall My!Studio.exe']);
      const callerDir = await makeTempDir('psb-cmd-caller-');
      const callerCmd = join(callerDir, 'caller.cmd');
      await writeFile(
        callerCmd,
        [
          '@echo off',
          'setlocal EnableDelayedExpansion',
          'set "BANG_ROOT=C:\\^!PSB_TEST_BANG^!\\site"',
          'set "BANG_LABEL=^!PATH^!"',
          `call "${cmdPath}" check --root "!BANG_ROOT!" --label "!BANG_LABEL!"`,
          'exit /b %ERRORLEVEL%',
        ].join('\r\n'),
        'ascii',
      );
      const res = spawnSync(
        process.env.ComSpec ?? 'cmd.exe',
        ['/d', '/v:on', '/c', `""${callerCmd}""`],
        {
          encoding: 'utf8',
          windowsVerbatimArguments: true,
          env: { ...process.env, PSB_TEST_BANG: 'SHOULD_NOT_EXPAND' },
          timeout: 15_000,
        },
      );
      expect(res.status, res.stderr).toBe(0);
      const args = JSON.parse(res.stdout.trim()) as string[];
      expect(args).toEqual([
        '--cli-mode',
        'check',
        '--root',
        'C:\\!PSB_TEST_BANG!\\site',
        '--label',
        '!PATH!',
      ]);
    });
  },
);

describe('DCI-07：process.finish 抛错与 reportDir 清理失败不覆盖建站结论', () => {
  function makeFakeChild(behavior: 'timeout' | 'fail' | 'succeed', rootDir: string): ChildProcess {
    const child = Object.assign(new EventEmitter(), {
      pid: 77777,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
    });
    if (behavior === 'fail') {
      setTimeout(() => {
        child.exitCode = 1;
        child.stdout.end();
        child.stderr.end();
        child.emit('exit', 1, null);
        child.emit('close', 1, null);
      }, 10);
    } else if (behavior === 'succeed') {
      setTimeout(() => {
        void (async () => {
          await mkdir(rootDir, { recursive: true });
          await writeFile(
            join(rootDir, 'project.json'),
            JSON.stringify({ schemaVersion: 2, site: { name: 'T' } }),
            'utf8',
          );
          const git = resolveDesktopGit({ packaged: false, resourcesPath: '' });
          spawnSync(git.command, ['init', '-b', 'main'], { cwd: rootDir });
          spawnSync(git.command, ['add', 'project.json'], { cwd: rootDir });
          spawnSync(
            git.command,
            ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'init'],
            { cwd: rootDir },
          );
          child.stdout.write(JSON.stringify({ ok: true, noop: false }));
          child.stdout.end();
          child.stderr.end();
          child.exitCode = 0;
          child.emit('exit', 0, null);
          child.emit('close', 0, null);
        })();
      }, 10);
    }
    return child as unknown as ChildProcess;
  }

  it('超时、成功与提前失败 3 条路径均吞掉 process.finish 异常并返回结构化结果', async () => {
    const base = await makeTempDir('psb-finish-reject-');
    const rejectingFinish = () =>
      Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }));

    const timeoutRoot = join(base, 'timeout-site');
    const timeoutRes = await runCreateSite({
      root: timeoutRoot,
      packaged: false,
      resourcesPath: '',
      repoRoot: process.cwd(),
      timeoutMs: 30,
      launch: () =>
        Promise.resolve({
          child: makeFakeChild('timeout', timeoutRoot),
          kernelPid: 77777,
          finish: rejectingFinish,
        }),
    });
    expect(timeoutRes).toMatchObject({ ok: false, code: 'timeout-unconfirmed' });

    const failRoot = join(base, 'fail-site');
    const failRes = await runCreateSite({
      root: failRoot,
      packaged: false,
      resourcesPath: '',
      repoRoot: process.cwd(),
      timeoutMs: 5000,
      launch: () =>
        Promise.resolve({
          child: makeFakeChild('fail', failRoot),
          kernelPid: 77777,
          finish: rejectingFinish,
        }),
    });
    expect(failRes).toMatchObject({ ok: false, code: 'init-unconfirmed' });

    const okRoot = join(base, 'ok-site');
    const okRes = await runCreateSite({
      root: okRoot,
      packaged: false,
      resourcesPath: '',
      repoRoot: process.cwd(),
      timeoutMs: 10_000,
      launch: () =>
        Promise.resolve({
          child: makeFakeChild('succeed', okRoot),
          kernelPid: 77777,
          finish: rejectingFinish,
        }),
    });
    expect(okRes).toEqual({ ok: true, projectRoot: okRoot });

    const servicesSrc = readFileSync(
      join(process.cwd(), 'apps', 'desktop', 'src', 'services.ts'),
      'utf8',
    );
    expect(servicesSrc).toContain('function safeRemoveTempDir(dirPath: string): void');
    expect(servicesSrc).toContain('maxRetries: 3, retryDelay: 50');
    expect(servicesSrc).not.toMatch(/finally\s*\{\s*rmSync\(reportDir/);
  });
});

describe('AMP-01：offscreen-capture 接收并校验 target.csp，且只收紧不放宽安全基线', () => {
  const basePayload = {
    target: { kind: 'html', html: '<h1>Hello</h1>' },
    viewports: [{ name: 'desktop', width: 1280, height: 720 }],
  };

  it('validateCapturePayload 校验可选 target.csp（放行合规串、拒绝 CRLF/控制字符/超长/非字符串）', () => {
    const valid = validateCapturePayload({
      ...basePayload,
      target: {
        ...basePayload.target,
        csp: "  default-src 'none'; script-src 'none'; connect-src 'none'  ",
      },
    });
    expect(valid.ok).toBe(true);
    if (valid.ok && valid.value.target.kind === 'html') {
      expect(valid.value.target.csp).toBe(
        "default-src 'none'; script-src 'none'; connect-src 'none'",
      );
    }

    const blank = validateCapturePayload({
      ...basePayload,
      target: { ...basePayload.target, csp: '   ' },
    });
    expect(blank.ok).toBe(true);
    if (blank.ok && blank.value.target.kind === 'html') {
      expect(blank.value.target.csp).toBeUndefined();
    }

    for (const bad of [
      "script-src 'none'\r\nX-Injected: 1",
      "script-src 'none'\n",
      "script-src 'none'\u0000",
      "script-src 'none'\t",
      'a'.repeat(2049),
      123,
    ]) {
      expect(
        validateCapturePayload({
          ...basePayload,
          target: { ...basePayload.target, csp: bad },
        }).ok,
      ).toBe(false);
    }
  });

  it('resolveCaptureCsp 遵循调用方收紧指令，并拒绝放宽锁定指令、外网源与危险关键字', () => {
    const origins = new Set(['http://127.0.0.1:4319', 'http://127.0.0.1:4320']);
    const blocksCsp =
      "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; script-src 'none'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
    const tightened = resolveCaptureCsp(origins, blocksCsp);
    expect(tightened).toContain("default-src 'none'");
    expect(tightened).toContain("script-src 'none'");
    expect(tightened).toContain("connect-src 'none'");
    expect(tightened).toContain("base-uri 'none'");
    expect(tightened).toContain("style-src 'unsafe-inline'");
    expect(tightened).toContain('img-src data: blob:');
    expect(tightened).toContain('font-src data:');
    expect(tightened).toContain("object-src 'none'");
    expect(tightened).toContain("frame-src 'none'");
    expect(tightened).toContain("frame-ancestors 'none'");
    expect(tightened).toContain("form-action 'none'");

    const hostile = resolveCaptureCsp(
      origins,
      "default-src *; object-src 'self'; frame-src http://127.0.0.1:4319; frame-ancestors *; form-action https://evil.com; script-src https://evil.com 'unsafe-eval' http://127.0.0.1:4319; connect-src https://evil.com; img-src 'self' https://evil.com; report-uri https://evil.com",
    );
    expect(hostile).toContain("default-src 'none'");
    expect(hostile).toContain("object-src 'none'");
    expect(hostile).toContain("frame-src 'none'");
    expect(hostile).toContain("frame-ancestors 'none'");
    expect(hostile).toContain("form-action 'none'");
    expect(hostile).toContain('script-src http://127.0.0.1:4319');
    expect(hostile).toContain("connect-src 'none'");
    expect(hostile).toContain("img-src 'none'");
    expect(hostile).not.toContain('evil.com');
    expect(hostile).not.toContain('unsafe-eval');
    expect(hostile).not.toContain('report-uri');
  });

  it('C-6：离屏截图 HTTP 服务在超大请求体与客户端中途断连时不抛 uncaughtException/unhandledRejection 且干净返回 413', async () => {
    const captureServer = await startOffscreenCaptureServer();
    const uncaught: unknown[] = [];
    const unhandled: unknown[] = [];
    const onUncaught = (err: unknown): void => {
      uncaught.push(err);
    };
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('uncaughtException', onUncaught);
    process.on('unhandledRejection', onUnhandled);
    try {
      // 1. 超过 4 MiB 上限的请求体：在写完 413 响应前不得提前 req.destroy() 截断连接
      const oversizedPayload = Buffer.alloc(4 * 1024 * 1024 + 1024, 0x61);
      const oversizeRes = await new Promise<{
        status: number;
        connection: string | undefined;
        body: string;
      }>((resolveRes, rejectRes) => {
        const req = httpRequest(
          `${captureServer.url}/capture`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-psb-capture-token': captureServer.token,
              'content-length': String(oversizedPayload.byteLength),
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
              resolveRes({
                status: res.statusCode ?? 0,
                connection: res.headers.connection,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          },
        );
        req.on('error', rejectRes);
        req.end(oversizedPayload);
      });
      expect(oversizeRes.status).toBe(413);
      expect(oversizeRes.connection?.toLowerCase()).toBe('close');
      expect(JSON.parse(oversizeRes.body)).toMatchObject({ ok: false });

      // 1b. 无 Content-Length 的分块超大请求体同样在写完 413 前不破坏连接
      const chunkedRes = await new Promise<{
        status: number;
        connection: string | undefined;
        body: string;
      }>((resolveRes, rejectRes) => {
        const req = httpRequest(
          `${captureServer.url}/capture`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-psb-capture-token': captureServer.token,
              'transfer-encoding': 'chunked',
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
              resolveRes({
                status: res.statusCode ?? 0,
                connection: res.headers.connection,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          },
        );
        req.on('error', rejectRes);
        req.write(Buffer.alloc(2 * 1024 * 1024, 0x61));
        req.end(Buffer.alloc(2 * 1024 * 1024 + 512, 0x62));
      });
      expect(chunkedRes.status).toBe(413);
      expect(chunkedRes.connection?.toLowerCase()).toBe('close');
      expect(JSON.parse(chunkedRes.body)).toMatchObject({ ok: false });

      // 2. 客户端在发送半截 body 后粗暴销毁套接字：服务端稳健吸收 socket error 且继续正常服务
      await new Promise<void>((resolveAbort) => {
        const req = httpRequest(`${captureServer.url}/capture`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-psb-capture-token': captureServer.token,
            'content-length': '1024',
          },
        });
        req.on('error', () => undefined);
        req.write('{"partial":');
        setTimeout(() => {
          req.destroy(new Error('client-abrupt-abort'));
          setTimeout(resolveAbort, 40);
        }, 15);
      });

      // 服务仍存活并可正常响应后续请求
      const probeRes = await fetch(`${captureServer.url}/capture`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(probeRes.status).toBe(401);
      await new Promise((r) => setTimeout(r, 30));
    } finally {
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUnhandled);
      await captureServer.close();
    }
    expect(uncaught).toEqual([]);
    expect(unhandled).toEqual([]);
  });
});
