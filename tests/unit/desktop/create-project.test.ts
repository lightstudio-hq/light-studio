/**
 * 桌面新建站点执行器的单测（W16 F1-03 / ADR-0088 D-246、D-247）。
 *
 * 这里覆盖目标分类、命令拼装、信封解析、错误映射与成功复核的失败分支，以及
 * `runCreateSite` 的收尾分支。真实新建/失败矩阵在 `tests/e2e/desktop-new-site.spec.ts`。
 */
import type { ChildProcess } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildInitInvocation,
  cleanupAfterTimeout,
  inspectNewSiteDirectoryInfo,
  inspectNewSiteTarget,
  mapInitFailure,
  parseInitEnvelope,
  releaseOwnLock,
  resolveDesktopGit,
  runCreateSite,
  verifyCreatedProject,
} from '../../../apps/desktop/src/create-project.js';
import {
  InitIsolationError,
  killTree,
  resolvePowershellPath,
} from '../../../apps/desktop/src/services.js';

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'psb-create-site-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) {
      await rm(root, { recursive: true, force: true });
    }
  }
});

describe('inspectNewSiteTarget', () => {
  it('缺失目录 / 空目录 / 非空目录 / 已有站点 / 文件', async () => {
    const base = await tempRoot();
    const missing = join(base, 'missing');
    const empty = join(base, 'empty');
    const nonEmpty = join(base, 'non-empty');
    const existing = join(base, 'existing');
    const file = join(base, 'file.txt');
    await mkdir(empty);
    await mkdir(nonEmpty);
    await writeFile(join(nonEmpty, 'photo.jpg'), 'x');
    await mkdir(existing);
    await writeFile(join(existing, 'project.json'), '{}');
    await writeFile(file, 'x');

    expect(await inspectNewSiteTarget(missing)).toBe('missing');
    expect(await inspectNewSiteTarget(empty)).toBe('empty');
    expect(await inspectNewSiteTarget(nonEmpty)).toBe('non-empty');
    expect(await inspectNewSiteTarget(existing)).toBe('existing-project');
    expect(await inspectNewSiteTarget(file)).toBe('not-directory');
  });

  it('inspectNewSiteDirectoryInfo 返回条目计数与已有站点名', async () => {
    const base = await tempRoot();
    const nonEmpty = join(base, 'non-empty');
    const existing = join(base, 'existing');
    await mkdir(nonEmpty);
    await writeFile(join(nonEmpty, 'a.jpg'), 'a');
    await writeFile(join(nonEmpty, 'b.jpg'), 'b');
    await mkdir(existing);
    await writeFile(
      join(existing, 'project.json'),
      JSON.stringify({ schemaVersion: 2, site: { name: '光影纪事' } }),
    );

    expect(await inspectNewSiteDirectoryInfo(nonEmpty)).toEqual({
      state: 'non-empty',
      entryCount: 2,
    });
    expect(await inspectNewSiteDirectoryInfo(existing)).toEqual({
      state: 'existing-project',
      entryCount: 1,
      siteName: '光影纪事',
    });
  });
});

describe('buildInitInvocation', () => {
  const root = join('E:', 'sites', 'my-site');

  it('开发态走 scripts/psb.mjs，cwd 为仓库根，带站点名', () => {
    const invocation = buildInitInvocation({
      root,
      packaged: false,
      resourcesPath: 'unused',
      repoRoot: join('E:', 'repo'),
    });
    expect(invocation.command).toBe(process.execPath);
    expect(invocation.args[0]).toBe(join('E:', 'repo', 'scripts', 'psb.mjs'));
    expect(invocation.args).toEqual([
      join('E:', 'repo', 'scripts', 'psb.mjs'),
      'init',
      '--root',
      root,
      '--name',
      'my-site',
    ]);
    expect(invocation.cwd).toBe(join('E:', 'repo'));
    expect(invocation.env['ELECTRON_RUN_AS_NODE']).toBe('1');
  });

  it('显式传入 name / author / sourceLocale / locales / assetsDir 时不以目录名替代且完整透传参数', () => {
    const assetsDir = join('E:', 'photos', 'seed');
    const invocation = buildInitInvocation({
      root,
      name: '  山风集 · 林深摄影  ',
      author: '  林晚  ',
      sourceLocale: 'zh',
      locales: ['zh', 'en'],
      assetsDir,
      siteTemplate: 'swiss-editorial-portfolio',
      packaged: false,
      resourcesPath: 'unused',
      repoRoot: join('E:', 'repo'),
    });
    expect(invocation.args).toEqual([
      join('E:', 'repo', 'scripts', 'psb.mjs'),
      'init',
      '--root',
      root,
      '--name',
      '山风集 · 林深摄影',
      '--author',
      '林晚',
      '--source-locale',
      'zh',
      '--locales',
      'zh,en',
      '--assets',
      assetsDir,
      '--site-template',
      'swiss-editorial-portfolio',
    ]);
  });

  it('Windows 打包态走内核 --init-mode，风格族与 MinGit 指向 resources，不含仓库路径', () => {
    const resources = join('E:', 'app', 'resources');
    const invocation = buildInitInvocation(
      {
        root,
        packaged: true,
        resourcesPath: resources,
        repoRoot: join('E:', 'repo'),
      },
      'win32',
    );
    expect(invocation.args).toEqual([
      join(resources, 'kernel', 'server.mjs'),
      '--init-mode',
      'init',
      '--root',
      root,
      '--name',
      'my-site',
    ]);
    expect(invocation.cwd).toBe(dirname(root));
    expect(invocation.env['PSB_BUILTIN_TEMPLATES']).toBeUndefined();
    expect(invocation.env['PSB_PRODUCTION_STYLE_FAMILIES']).toBe(join(resources, 'style-families'));
    expect(invocation.env['PSB_RUNTIME_VENDORS']).toBe(join(resources, 'runtime-vendors'));
    expect(invocation.env['PSB_GIT_EXECUTABLE']).toBe(join(resources, 'git', 'cmd', 'git.exe'));
    expect(invocation.env['INIT_CWD']).toBe(root);
    expect(invocation.args.join(' ')).not.toContain(join('E:', 'repo'));
  });

  it('macOS 打包态走内核 --init-mode，不注入 Windows MinGit 路径', () => {
    const resources = '/Applications/LightStudio.app/Contents/Resources';
    const cleanInvocation = buildInitInvocation(
      {
        root: '/tmp/my-site',
        packaged: true,
        resourcesPath: resources,
        repoRoot: '/tmp/repo',
      },
      'darwin',
      { exists: () => false, hasXcodeClt: () => false },
    );
    expect(cleanInvocation.env['PSB_PRODUCTION_STYLE_FAMILIES']).toBe(
      join(resources, 'style-families'),
    );
    expect(cleanInvocation.env['PSB_RUNTIME_VENDORS']).toBe(join(resources, 'runtime-vendors'));
    expect(cleanInvocation.env['PSB_GIT_EXECUTABLE']).toBeUndefined();

    const homebrewInvocation = buildInitInvocation(
      {
        root: '/tmp/my-site',
        packaged: true,
        resourcesPath: resources,
        repoRoot: '/tmp/repo',
      },
      'darwin',
      { exists: (p) => p === '/opt/homebrew/bin/git', hasXcodeClt: () => false },
    );
    expect(homebrewInvocation.env['PSB_GIT_EXECUTABLE']).toBe('/opt/homebrew/bin/git');
  });

  it('两条路都剔除外部 Git 定位变量，避免泄漏到站点目标', () => {
    vi.stubEnv('GIT_DIR', join('E:', 'other', '.git'));
    vi.stubEnv('GIT_WORK_TREE', join('E:', 'other'));
    vi.stubEnv('GIT_INDEX_FILE', join('E:', 'other', 'index'));
    try {
      const dev = buildInitInvocation({
        root,
        packaged: false,
        resourcesPath: 'unused',
        repoRoot: join('E:', 'repo'),
      });
      const packaged = buildInitInvocation({
        root,
        packaged: true,
        resourcesPath: join('E:', 'app', 'resources'),
        repoRoot: join('E:', 'repo'),
      });
      for (const invocation of [dev, packaged]) {
        expect(invocation.env['GIT_DIR']).toBeUndefined();
        expect(invocation.env['GIT_WORK_TREE']).toBeUndefined();
        expect(invocation.env['GIT_INDEX_FILE']).toBeUndefined();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('parseInitEnvelope', () => {
  it('取最后一行带布尔 ok 的 JSON 对象', () => {
    const stdout = [
      'psb: init 风格族 controlled@1.0.0',
      '{"schemaVersion":1,"ok":true,"value":{"noop":false,"created":["project.json"]},"exitCode":0}',
      '',
    ].join('\n');
    expect(parseInitEnvelope(stdout)).toEqual({
      ok: true,
      noop: false,
      errorKind: null,
      reason: null,
      stderrTail: null,
    });
  });

  it('失败信封读出 errorKind / reason / stderrTail', () => {
    const stdout =
      '{"ok":false,"errorKind":"env","exitCode":4,"diagnostics":[],"params":{"reason":"io-error","stderrTail":"style-families: approved=0"}}\n';
    expect(parseInitEnvelope(stdout)).toEqual({
      ok: false,
      noop: false,
      errorKind: 'env',
      reason: 'io-error',
      stderrTail: 'style-families: approved=0',
    });
  });

  it('截断 JSON、非对象、没有 ok 字段都返回 null', () => {
    expect(parseInitEnvelope('')).toBeNull();
    expect(parseInitEnvelope('{"ok":true,"value":{')).toBeNull();
    expect(parseInitEnvelope('"just a string"')).toBeNull();
    expect(parseInitEnvelope('{"value":{}}')).toBeNull();
  });
});

describe('mapInitFailure', () => {
  const failure = (
    errorKind: string,
    reason: string | null = null,
    stderrTail: string | null = null,
  ): Parameters<typeof mapInitFailure>[0] => ({
    ok: false,
    noop: false,
    errorKind,
    reason,
    stderrTail,
  });

  it('非空目录与已有站点各自有独立提示', () => {
    expect(mapInitFailure(failure('precondition', 'target-not-empty'), 2).code).toBe(
      'target-not-empty',
    );
    expect(mapInitFailure(failure('precondition', 'invalid-state'), 2).code).toBe('target-invalid');
  });

  it('无获准风格族 → no-approved-style-family', () => {
    const mapped = mapInitFailure(
      failure('env', 'io-error', 'psb: init 没有可用的风格族（style-families: approved=0）'),
      4,
    );
    expect(mapped.code).toBe('no-approved-style-family');
  });

  it('Git 失败 → git-unavailable', () => {
    expect(mapInitFailure(failure('env', 'git-nonzero'), 4).code).toBe('git-unavailable');
  });

  it('随包 Git 缺失给出重新安装提示，不再建议装系统 Git', () => {
    const mapped = mapInitFailure(
      failure('env', 'git-nonzero', 'GitServiceError: 随包 Git 不可用：resources/git/cmd/git.exe'),
      4,
    );
    expect(mapped.code).toBe('git-unavailable');
    expect(mapped.message).toContain('重新安装');
    expect(mapped.message).not.toContain('安装 Git 后重试');
  });

  it('锁、版本、内部错误、信封丢失都有稳定 code', () => {
    expect(mapInitFailure(failure('locked'), 3).code).toBe('locked');
    expect(mapInitFailure(failure('version'), 6).code).toBe('version');
    expect(mapInitFailure(failure('internal'), 5).code).toBe('internal');
    expect(mapInitFailure(null, 1).code).toBe('init-envelope-missing');
  });

  it('成功信封但 noop（目标已是站点）→ already-project', () => {
    expect(
      mapInitFailure({ ok: true, noop: true, errorKind: null, reason: null, stderrTail: null }, 0)
        .code,
    ).toBe('already-project');
  });
});

describe('runCreateSite 前置拒绝（不 spawn）', () => {
  const base = { packaged: false, resourcesPath: 'unused', repoRoot: join('E:', 'repo') };

  it('已有站点直接拒绝，提示改用打开站点', async () => {
    const root = await tempRoot();
    await writeFile(join(root, 'project.json'), '{"schemaVersion":2}');
    const result = await runCreateSite({ ...base, root });
    expect(result).toMatchObject({ ok: false, canceled: false, code: 'existing-project' });
  });

  it('非空目录拒绝且一个字节都不写', async () => {
    const root = await tempRoot();
    await writeFile(join(root, 'keep.txt'), 'user-bytes');
    const result = await runCreateSite({ ...base, root });
    expect(result).toMatchObject({ ok: false, canceled: false, code: 'target-not-empty' });
    expect(await inspectNewSiteTarget(root)).toBe('non-empty');
  });

  it('路径是文件时拒绝', async () => {
    const baseRoot = await tempRoot();
    const file = join(baseRoot, 'file.txt');
    await writeFile(file, 'x');
    const result = await runCreateSite({ ...base, root: file });
    expect(result).toMatchObject({ ok: false, canceled: false, code: 'target-not-directory' });
  });
});

describe('verifyCreatedProject', () => {
  it('缺 project.json / schemaVersion 不是 2 / 没有 .git 都失败', async () => {
    const missing = await tempRoot();
    expect((await verifyCreatedProject(missing)).ok).toBe(false);

    const wrongVersion = await tempRoot();
    await writeFile(join(wrongVersion, 'project.json'), '{"schemaVersion":1}');
    expect((await verifyCreatedProject(wrongVersion)).ok).toBe(false);

    const noGit = await tempRoot();
    await writeFile(join(noGit, 'project.json'), '{"schemaVersion":2}');
    expect((await verifyCreatedProject(noGit)).ok).toBe(false);

    const headNoRef = await tempRoot();
    await writeFile(join(headNoRef, 'project.json'), '{"schemaVersion":2}');
    await mkdir(join(headNoRef, '.git'), { recursive: true });
    await writeFile(join(headNoRef, '.git', 'HEAD'), 'deadbeef\n');
    expect((await verifyCreatedProject(headNoRef)).ok).toBe(false);
  });

  it('HEAD 指向不存在的 ref 也失败', async () => {
    const root = await tempRoot();
    await writeFile(join(root, 'project.json'), '{"schemaVersion":2}');
    await mkdir(join(root, '.git'), { recursive: true });
    await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    expect((await verifyCreatedProject(root)).ok).toBe(false);
    // 引用文件存在但对象不是真提交：rev-list 失败，同样不认成功。
    await mkdir(join(root, '.git', 'refs', 'heads'), { recursive: true });
    await writeFile(join(root, '.git', 'refs', 'heads', 'main'), '0'.repeat(40) + '\n');
    expect((await verifyCreatedProject(root)).ok).toBe(false);
  });
});

describe('buildInitInvocation 的根路径处理', () => {
  it('盘符根不传 --name（交给 init 的默认名）', () => {
    const fsRoot = process.platform === 'win32' ? resolve('E:\\') : '/';
    const repoRoot = join(fsRoot, 'repo');
    const invocation = buildInitInvocation({
      root: fsRoot,
      packaged: false,
      resourcesPath: 'unused',
      repoRoot,
    });
    expect(invocation.args).toEqual([
      join(repoRoot, 'scripts', 'psb.mjs'),
      'init',
      '--root',
      fsRoot,
    ]);
  });
});

function lockRecord(pid: number, startedAtMs: number, host = hostname()): string {
  return JSON.stringify({
    pid,
    host,
    startedAt: new Date(startedAtMs).toISOString(),
    appVersion: '0.0.0',
    mode: 'process',
  });
}

describe('cleanupAfterTimeout（确认退出后的保守清理）', () => {
  const git = { command: 'git', available: true } as const;

  it('初始目录缺失且子进程没有创建根 → rmdir 根，outcome=removed', async () => {
    const base = await tempRoot();
    const root = join(base, 'site');
    await mkdir(root);
    const result = await cleanupAfterTimeout(root, 'missing', 12345, Date.now(), git);
    expect(result).toMatchObject({ outcome: 'removed' });
    expect(await inspectNewSiteTarget(root)).toBe('missing');
  });

  it('初始目录为空且仍为空 → clean-empty，不删用户原有目录', async () => {
    const base = await tempRoot();
    const root = join(base, 'site');
    await mkdir(root);
    const result = await cleanupAfterTimeout(root, 'empty', 12345, Date.now(), git);
    expect(result).toMatchObject({ outcome: 'clean-empty' });
    expect(await inspectNewSiteTarget(root)).toBe('empty');
  });

  it('并发写入的用户文件 → 整体保留；自己的锁可释放', async () => {
    const base = await tempRoot();
    const root = join(base, 'site');
    await mkdir(root);
    const spawnStartedAt = Date.now();
    await writeFile(join(root, 'user-note.txt'), 'user-bytes');
    await writeFile(join(root, '.lock'), lockRecord(12345, spawnStartedAt + 10));

    const result = await cleanupAfterTimeout(root, 'empty', 12345, spawnStartedAt, git);
    expect(result).toMatchObject({ outcome: 'kept' });
    expect(result.detail).toContain('已全部保留');
    expect(await readFile(join(root, 'user-note.txt'), 'utf8')).toBe('user-bytes');
    expect(await inspectNewSiteTarget(root)).toBe('non-empty');
    await expect(readFile(join(root, '.lock'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('他人的锁（pid 不匹配）与用户文件字节原样保留', async () => {
    const base = await tempRoot();
    const root = join(base, 'site');
    await mkdir(root);
    const spawnStartedAt = Date.now();
    const foreignLock = lockRecord(999_999, spawnStartedAt + 10);
    await writeFile(join(root, 'user-note.txt'), 'user-bytes');
    await writeFile(join(root, '.lock'), foreignLock);

    const result = await cleanupAfterTimeout(root, 'empty', 12345, spawnStartedAt, git);
    expect(result).toMatchObject({ outcome: 'kept' });
    expect(await readFile(join(root, 'user-note.txt'), 'utf8')).toBe('user-bytes');
    expect(await readFile(join(root, '.lock'), 'utf8')).toBe(foreignLock);
  });

  it('初始目录缺失但根里出现外来文件 → 只释放自己的锁，根与文件保留', async () => {
    const base = await tempRoot();
    const root = join(base, 'site');
    await mkdir(root);
    const spawnStartedAt = Date.now();
    await writeFile(join(root, 'created-during-init.txt'), 'concurrent');
    await writeFile(join(root, '.lock'), lockRecord(12345, spawnStartedAt + 10));

    const result = await cleanupAfterTimeout(root, 'missing', 12345, spawnStartedAt, git);
    expect(result).toMatchObject({ outcome: 'kept' });
    expect(await readFile(join(root, 'created-during-init.txt'), 'utf8')).toBe('concurrent');
    await expect(readFile(join(root, '.lock'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('releaseOwnLock（归属证明）', () => {
  it('pid + host + spawn 时间窗都匹配才删除', async () => {
    const base = await tempRoot();
    const spawnStartedAt = Date.now();
    const own = join(base, 'own');
    await mkdir(own);
    await writeFile(join(own, '.lock'), lockRecord(12345, spawnStartedAt + 10));
    expect(await releaseOwnLock(own, 12345, spawnStartedAt)).toBe('released');
    await expect(readFile(join(own, '.lock'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('startedAt 早于本次 spawn 或 host 不符 → foreign，保留字节', async () => {
    const base = await tempRoot();
    const spawnStartedAt = Date.now();
    const stale = join(base, 'stale');
    await mkdir(stale);
    const staleLock = lockRecord(12345, spawnStartedAt - 60_000);
    await writeFile(join(stale, '.lock'), staleLock);
    expect(await releaseOwnLock(stale, 12345, spawnStartedAt)).toBe('foreign');
    expect(await readFile(join(stale, '.lock'), 'utf8')).toBe(staleLock);

    const otherHost = join(base, 'other-host');
    await mkdir(otherHost);
    const otherHostLock = lockRecord(12345, spawnStartedAt + 10, 'another-host');
    await writeFile(join(otherHost, '.lock'), otherHostLock);
    expect(await releaseOwnLock(otherHost, 12345, spawnStartedAt)).toBe('foreign');
    expect(await readFile(join(otherHost, '.lock'), 'utf8')).toBe(otherHostLock);
  });

  it('坏 JSON / 没有子进程 pid → foreign，不删', async () => {
    const base = await tempRoot();
    const broken = join(base, 'broken');
    await mkdir(broken);
    await writeFile(join(broken, '.lock'), 'not-json');
    expect(await releaseOwnLock(broken, 12345, Date.now())).toBe('foreign');
    expect(await releaseOwnLock(broken, undefined, Date.now())).toBe('foreign');
    expect(await readFile(join(broken, '.lock'), 'utf8')).toBe('not-json');
  });
});

describe('resolveDesktopGit', () => {
  it('PSB_GIT_EXECUTABLE 优先；打包态回退随包入口；开发态用 PATH', async () => {
    const base = await tempRoot();
    const fake = join(base, 'git.exe');
    await writeFile(fake, 'x');

    vi.stubEnv('PSB_GIT_EXECUTABLE', fake);
    expect(resolveDesktopGit({ packaged: true, resourcesPath: 'unused' })).toEqual({
      command: fake,
      available: true,
    });

    const missing = join(base, 'missing.exe');
    vi.stubEnv('PSB_GIT_EXECUTABLE', missing);
    expect(resolveDesktopGit({ packaged: true, resourcesPath: 'unused' })).toEqual({
      command: missing,
      available: false,
    });
    vi.unstubAllEnvs();

    expect(resolveDesktopGit({ packaged: false, resourcesPath: 'unused' })).toEqual({
      command: 'git',
      available: true,
    });

    const resources = join(base, 'resources');
    await mkdir(join(resources, 'git', 'cmd'), { recursive: true });
    const bundled = join(resources, 'git', 'cmd', 'git.exe');
    await writeFile(bundled, 'x');
    expect(resolveDesktopGit({ packaged: true, resourcesPath: resources }, 'win32')).toEqual({
      command: bundled,
      available: true,
    });
    expect(
      resolveDesktopGit({ packaged: true, resourcesPath: join(base, 'empty') }, 'win32').available,
    ).toBe(false);
    expect(
      resolveDesktopGit({ packaged: true, resourcesPath: resources }, 'darwin', {
        exists: (path) => path === '/opt/homebrew/bin/git',
      }),
    ).toEqual({
      command: '/opt/homebrew/bin/git',
      available: true,
    });
  });

  it('macOS 打包态优先 Homebrew Git 并识别 /usr/bin/git xcrun 占位存根', () => {
    let cltProbed = 0;
    const probeClt = (available: boolean) => (): boolean => {
      cltProbed += 1;
      return available;
    };

    expect(
      resolveDesktopGit({ packaged: true, resourcesPath: 'unused' }, 'darwin', {
        exists: (path) => path === '/opt/homebrew/bin/git' || path === '/usr/bin/git',
        hasXcodeClt: probeClt(false),
      }),
    ).toEqual({ command: '/opt/homebrew/bin/git', available: true });
    expect(cltProbed).toBe(0);

    expect(
      resolveDesktopGit({ packaged: true, resourcesPath: 'unused' }, 'darwin', {
        exists: (path) => path === '/usr/local/bin/git' || path === '/usr/bin/git',
        hasXcodeClt: probeClt(false),
      }),
    ).toEqual({ command: '/usr/local/bin/git', available: true });
    expect(cltProbed).toBe(0);

    expect(
      resolveDesktopGit({ packaged: true, resourcesPath: 'unused' }, 'darwin', {
        exists: (path) => path === '/usr/bin/git',
        hasXcodeClt: probeClt(false),
      }),
    ).toEqual({ command: '/usr/bin/git', available: false });
    expect(cltProbed).toBe(1);

    expect(
      resolveDesktopGit({ packaged: true, resourcesPath: 'unused' }, 'darwin', {
        exists: (path) => path === '/usr/bin/git',
        hasXcodeClt: probeClt(true),
      }),
    ).toEqual({ command: '/usr/bin/git', available: true });
    expect(cltProbed).toBe(2);

    expect(
      resolveDesktopGit({ packaged: true, resourcesPath: 'unused' }, 'darwin', {
        exists: () => false,
        hasXcodeClt: probeClt(true),
      }),
    ).toEqual({ command: 'git', available: false });
    expect(cltProbed).toBe(2);
  });
});

describe('verifyCreatedProject 的随包 Git 解析', () => {
  it('随包 Git 不可用时给出明确失败，不谎报成功', async () => {
    const root = await tempRoot();
    await writeFile(join(root, 'project.json'), '{"schemaVersion":2}');
    await mkdir(join(root, '.git', 'refs', 'heads'), { recursive: true });
    await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await writeFile(join(root, '.git', 'refs', 'heads', 'main'), '0'.repeat(40) + '\n');
    const missingGit = join('E:', 'missing', 'git.exe');
    const result = await verifyCreatedProject(root, {
      command: missingGit,
      available: false,
    });
    expect(result).toEqual({ ok: false, reason: `随包 Git 不可用：${missingGit}` });
  });
});

describe('runCreateSite 提前失败且退出无法确认', () => {
  /** 假初始化入口：写下锁与文件后按给定退出码退出（不返回信封）。 */
  async function fakeKernel(repoRoot: string, lockPid: 'self' | number): Promise<void> {
    await mkdir(join(repoRoot, 'scripts'), { recursive: true });
    await writeFile(
      join(repoRoot, 'scripts', 'psb.mjs'),
      [
        "import { mkdir, writeFile } from 'node:fs/promises';",
        "import { hostname } from 'node:os';",
        "import { join } from 'node:path';",
        "const index = process.argv.indexOf('--root');",
        'const root = process.argv[index + 1];',
        'await mkdir(root, { recursive: true });',
        "await writeFile(join(root, 'user-note.txt'), 'written by fake init', 'utf8');",
        'await writeFile(',
        "  join(root, '.lock'),",
        `  JSON.stringify({ pid: ${lockPid === 'self' ? 'process.pid' : String(lockPid)}, host: hostname(), startedAt: new Date().toISOString(), appVersion: '0.0.0', mode: 'process' }),`,
        "  'utf8',",
        ');',
        'process.exit(4);',
        '',
      ].join('\n'),
    );
  }

  it('提前退出且无法确认写进程结束：保留目标与锁，返回 init-unconfirmed（r91）', async () => {
    const base = await tempRoot();
    const repoRoot = join(base, 'repo');
    await fakeKernel(repoRoot, 'self');
    const root = join(base, 'site');
    await mkdir(root);

    const result = await runCreateSite({
      root,
      packaged: false,
      resourcesPath: 'unused',
      repoRoot,
      timeoutMs: 8000,
      terminate: () => Promise.resolve(false),
    });

    expect(result).toMatchObject({ ok: false, canceled: false, code: 'init-unconfirmed' });
    expect('message' in result ? result.message : '').toContain('无法确认');
    expect('message' in result ? result.message : '').toContain('保留');
    expect(await readFile(join(root, '.lock'), 'utf8')).toContain('"pid"');
    expect(await readFile(join(root, 'user-note.txt'), 'utf8')).toBe('written by fake init');
    expect(await inspectNewSiteTarget(root)).toBe('non-empty');
  });

  it('提前退出但确认整棵树已结束：释放本轮锁，仍按原错误上报（r91 对照）', async () => {
    const base = await tempRoot();
    const repoRoot = join(base, 'repo');
    await fakeKernel(repoRoot, 'self');
    const root = join(base, 'site');
    await mkdir(root);

    const result = await runCreateSite({
      root,
      packaged: false,
      resourcesPath: 'unused',
      repoRoot,
      timeoutMs: 8000,
      terminate: () => Promise.resolve(true),
    });

    expect(result).toMatchObject({ ok: false, canceled: false, code: 'init-envelope-missing' });
    await expect(readFile(join(root, '.lock'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(root, 'user-note.txt'), 'utf8')).toBe('written by fake init');
  });

  it('首提交结果无法确认：桌面失败收尾保留同一把锁（r96）', async () => {
    const base = await tempRoot();
    const repoRoot = join(base, 'repo');
    await mkdir(join(repoRoot, 'scripts'), { recursive: true });
    await writeFile(
      join(repoRoot, 'scripts', 'psb.mjs'),
      [
        "import { mkdir, writeFile } from 'node:fs/promises';",
        "import { hostname } from 'node:os';",
        "import { join } from 'node:path';",
        "const index = process.argv.indexOf('--root');",
        'const root = process.argv[index + 1];',
        'await mkdir(root, { recursive: true });',
        "await writeFile(join(root, 'project.json'), '{}\\n', 'utf8');",
        'await writeFile(',
        "  join(root, '.lock'),",
        "  JSON.stringify({ pid: process.pid, host: hostname(), startedAt: new Date().toISOString(), appVersion: '0.0.0', mode: 'process' }),",
        "  'utf8',",
        ');',
        "process.stdout.write(JSON.stringify({ schemaVersion: 1, cli: { name: 'psb', version: '0.0.0' }, command: 'init', exitCode: 4, ok: false, errorKind: 'env', diagnostics: [], params: { reason: 'git-nonzero', stderrTail: '首提交的引用事务结果无法确认（测试注入），已整体保留' } }) + '\\n');",
        'process.exit(4);',
        '',
      ].join('\n'),
    );
    const root = join(base, 'site');
    await mkdir(root);

    const result = await runCreateSite({
      root,
      packaged: false,
      resourcesPath: 'unused',
      repoRoot,
      timeoutMs: 8000,
      terminate: () => Promise.resolve(true),
    });

    expect(result).toMatchObject({ ok: false, canceled: false, code: 'init-ref-unknown' });
    expect(await readFile(join(root, '.lock'), 'utf8')).toContain('"pid"');
  });

  it('提前退出但锁属于别人：不删锁、不覆盖，报告保留（r91 对照）', async () => {
    const base = await tempRoot();
    const repoRoot = join(base, 'repo');
    await fakeKernel(repoRoot, 999_999);
    const root = join(base, 'site');
    await mkdir(root);

    const result = await runCreateSite({
      root,
      packaged: false,
      resourcesPath: 'unused',
      repoRoot,
      timeoutMs: 8000,
      terminate: () => Promise.resolve(true),
    });

    expect(result).toMatchObject({ ok: false, canceled: false, code: 'init-envelope-missing' });
    expect(await readFile(join(root, '.lock'), 'utf8')).toContain('999999');
    expect('detail' in result ? String(result.detail) : '').toContain('保留');
  });
});

describe('runCreateSite 超时且退出无法确认', () => {
  it('零删除：目标、写进程文件与锁字节原样保留，返回 timeout-unconfirmed', async () => {
    const base = await tempRoot();
    const repoRoot = join(base, 'repo');
    await mkdir(join(repoRoot, 'scripts'), { recursive: true });
    // 假初始化入口：写下自己的锁与一个文件后挂起，模拟「超时但无法确认退出」。
    await writeFile(
      join(repoRoot, 'scripts', 'psb.mjs'),
      [
        "import { mkdir, writeFile } from 'node:fs/promises';",
        "import { hostname } from 'node:os';",
        "import { join } from 'node:path';",
        "const index = process.argv.indexOf('--root');",
        'const root = process.argv[index + 1];',
        'await mkdir(root, { recursive: true });',
        "await writeFile(join(root, 'user-note.txt'), 'written by fake init', 'utf8');",
        'await writeFile(',
        "  join(root, '.lock'),",
        "  JSON.stringify({ pid: process.pid, host: hostname(), startedAt: new Date().toISOString(), appVersion: '0.0.0', mode: 'process' }),",
        "  'utf8',",
        ');',
        'setInterval(() => {}, 1000);',
        '',
      ].join('\n'),
    );
    const root = join(base, 'site');
    await mkdir(root);

    let captured: ChildProcess | undefined;
    try {
      const result = await runCreateSite({
        root,
        packaged: false,
        resourcesPath: 'unused',
        repoRoot,
        // 超时必须晚于假内核写完锁与文件：全仓并发时 Node 启动可能接近 1s，
        // 400ms 会在子进程尚未落盘时就判超时（r91 门禁首跑实测）。
        timeoutMs: 6000,
        terminate: (child) => {
          captured = child;
          return Promise.resolve(false);
        },
      });
      expect(result).toMatchObject({ ok: false, canceled: false, code: 'timeout-unconfirmed' });
      expect('message' in result ? result.message : '').toContain('无法确认');
      expect(await inspectNewSiteTarget(root)).toBe('non-empty');
      expect(await readFile(join(root, 'user-note.txt'), 'utf8')).toBe('written by fake init');
      expect(await readFile(join(root, '.lock'), 'utf8')).toContain('"pid"');
    } finally {
      if (captured?.pid !== undefined) {
        // 假初始化进程仍在挂起：先真正结束它，并等 exit 事件，再让 afterEach 删临时树，
        // 否则 Windows 上子进程尚持有 cwd 会让 rmdir 报 EBUSY（并发跑时尤其明显）。
        const exited = new Promise<void>((resolveExit) => {
          captured?.once('exit', () => {
            resolveExit();
          });
        });
        killTree(captured.pid);
        await Promise.race([
          exited,
          new Promise((resolveDelay) => setTimeout(resolveDelay, 5_000)),
        ]);
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
      }
    }
  });
});

describe('mapInitFailure：首提交三类失败（r93）', () => {
  const envFailure = (stderrTail: string): Parameters<typeof mapInitFailure>[0] => ({
    ok: false,
    noop: false,
    errorKind: 'env',
    reason: 'git-nonzero',
    stderrTail,
  });

  it('候选被否决：说明站点未创建、内容已保留，不再说「Git 不可用」', () => {
    const mapped = mapInitFailure(
      envFailure(
        'git-commit 失败：首提交被否决：首提交里出现了本次建站之外的文件（a.txt），已保留现场',
      ),
      4,
    );
    expect(mapped.code).toBe('init-first-commit-rejected');
    expect(mapped.message).toContain('站点未创建');
    expect(mapped.message).not.toContain('不可用');
  });

  it('外部 Git 历史：整体保留、零删除', () => {
    const mapped = mapInitFailure(
      envFailure(
        'git-commit 失败：目标文件夹里出现了外部 Git 历史（refs/heads/master 已存在），已整体保留',
      ),
      4,
    );
    expect(mapped.code).toBe('init-external-history');
    expect(mapped.message).toContain('未删除任何内容');
  });

  it('首笔历史已生成但暂存区未同步：明确提示不要在该文件夹继续保存', () => {
    const mapped = mapInitFailure(
      envFailure(
        'git-commit 失败：首笔历史已生成，但暂存区未能同步到 HEAD（index.lock 被占用），已整体保留',
      ),
      4,
    );
    expect(mapped.code).toBe('init-index-unaligned');
    expect(mapped.message).toContain('已保留文件夹现场');
    expect(mapped.message).toContain('请另选空文件夹重试');
  });

  it('引用事务结果无法确认：整体保留，不误报 Git 不可用', () => {
    const mapped = mapInitFailure(
      envFailure(
        'git-commit 失败：首提交的引用事务结果无法确认（等待引用事务结果超时且无法确认是否写入），站点文件、真实索引、用户暂存与锁已整体保留',
      ),
      4,
    );
    expect(mapped.code).toBe('init-ref-unknown');
    expect(mapped.message).toContain('已保留文件夹现场');
    expect(mapped.message).toContain('请另选空文件夹重试');
    expect(mapped.message).not.toContain('找不到或无法执行 Git');
  });

  it('其它 git-nonzero 仍走原来的 Git 不可用映射', () => {
    expect(mapInitFailure(envFailure('git commit 失败（退出码 1）'), 4).code).toBe(
      'git-unavailable',
    );
  });
});

describe('runCreateSite 的启动注入口（r93）', () => {
  const base = { packaged: false, resourcesPath: 'unused', repoRoot: join('E:', 'repo') };

  it('圈护建不起来、又无法证明目标没被碰过：init-isolation-failed，零删除', async () => {
    const root = await tempRoot();
    let result: Awaited<ReturnType<typeof runCreateSite>>;
    try {
      result = await runCreateSite({
        ...base,
        root,
        launch: async () => {
          // 启动期间目标里出现了内容，随后圈护失败：这些内容一个字节都不能删。
          await writeFile(join(root, 'appeared-during-launch.txt'), 'keep-me');
          throw new InitIsolationError('初始化隔离环境没能启动');
        },
      });
    } finally {
      expect(await readFile(join(root, 'appeared-during-launch.txt'), 'utf8')).toBe('keep-me');
    }
    expect(result).toMatchObject({
      ok: false,
      canceled: false,
      code: 'init-isolation-failed',
    });
  });

  it('圈护不可用时退回无圈护直跑：失败路径不确认，锁与现场保留', async () => {
    const base_ = await tempRoot();
    const repoRoot = join(base_, 'repo');
    await mkdir(join(repoRoot, 'scripts'), { recursive: true });
    await writeFile(
      join(repoRoot, 'scripts', 'psb.mjs'),
      [
        "import { mkdir, writeFile } from 'node:fs/promises';",
        "import { hostname } from 'node:os';",
        "import { join } from 'node:path';",
        'const index = process.argv.indexOf("--root");',
        'const root = process.argv[index + 1];',
        'await mkdir(root, { recursive: true });',
        'await writeFile(join(root, "user-note.txt"), "written by fake init", "utf8");',
        'await writeFile(',
        "  join(root, '.lock'),",
        '  JSON.stringify({ pid: process.pid, host: hostname(), startedAt: new Date().toISOString(), appVersion: "0.0.0", mode: "process" }),',
        '  "utf8",',
        ');',
        'process.exit(4);',
        '',
      ].join('\n'),
    );
    const root = join(base_, 'site');
    await mkdir(root);

    const result = await runCreateSite({
      root,
      ...base,
      repoRoot,
      timeoutMs: 8000,
      supervisor: { powershell: join(base_, 'no-such-powershell.exe') },
    });
    expect(result).toMatchObject({ ok: false, canceled: false, code: 'init-unconfirmed' });
    expect(await readFile(join(root, '.lock'), 'utf8')).toContain('"pid"');
    expect(await readFile(join(root, 'user-note.txt'), 'utf8')).toBe('written by fake init');
  });

  /**
   * 主对话 r92 红证场景（ADR-0089 D-260）：最后一层写进程改了映像名、只靠工作目录访问
   * 站点、中间层先退出。有圈护时它随作业结束，桌面确认之后才释放本轮的锁。
   * 机器上建不起圈护时跳过（那条路的收尾见上一条用例）。
   */
  describe.runIf(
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
      ).status === 0,
  )('有圈护的机器', () => {
    for (const mode of ['early-exit', 'timeout'] as const) {
      it(`${mode}：改名的游离写进程被结束，锁释放，放行后没有迟到写入`, async () => {
        const base_ = await tempRoot();
        const repoRoot = join(base_, 'repo');
        const site = join(base_, 'site');
        await mkdir(site);
        copyFileSync(process.execPath, join(base_, 'site-helper.exe'));
        const workerReady = join(base_, 'worker-ready');
        const finish = join(base_, 'finish');
        const lateWrite = join(site, 'late-write.txt');
        await writeFile(
          join(base_, 'worker.cjs'),
          [
            "const fs = require('node:fs');",
            `fs.writeFileSync(${JSON.stringify(workerReady)}, String(process.pid));`,
            `const hold = setInterval(() => { if (fs.existsSync(${JSON.stringify(finish)})) { fs.writeFileSync(${JSON.stringify(lateWrite)}, 'late'); clearInterval(hold); } }, 30);`,
            'setTimeout(() => process.exit(0), 20000).unref();',
            '',
          ].join('\n'),
        );
        await writeFile(
          join(base_, 'middle.cjs'),
          [
            "const { spawn } = require('node:child_process');",
            "const path = require('node:path');",
            `spawn(path.join(__dirname, 'site-helper.exe'), [${JSON.stringify(join(base_, 'worker.cjs'))}], { cwd: process.argv[2], detached: true, stdio: 'ignore', windowsHide: true }).unref();`,
            '',
          ].join('\n'),
        );
        await mkdir(join(repoRoot, 'scripts'), { recursive: true });
        await writeFile(
          join(repoRoot, 'scripts', 'psb.mjs'),
          [
            "import { spawn } from 'node:child_process';",
            "import { existsSync, writeFileSync } from 'node:fs';",
            "import { hostname } from 'node:os';",
            "import { join } from 'node:path';",
            'const root = process.argv[process.argv.indexOf("--root") + 1];',
            'writeFileSync(',
            "  join(root, '.lock'),",
            "  JSON.stringify({ pid: process.pid, host: hostname(), startedAt: new Date().toISOString(), appVersion: '0.0.0', mode: 'process' }),",
            ');',
            `const middle = spawn(process.execPath, [${JSON.stringify(join(base_, 'middle.cjs'))}, root], { stdio: 'ignore', windowsHide: true });`,
            'middle.once("exit", () => {',
            `  const wait = setInterval(() => { if (existsSync(${JSON.stringify(workerReady)})) { clearInterval(wait); ${
              mode === 'early-exit' ? 'process.exit(4);' : 'setInterval(() => {}, 500);'
            } } }, 30);`,
            '});',
            'setInterval(() => {}, 500);',
            'setTimeout(() => process.exit(0), 30000).unref();',
            '',
          ].join('\n'),
        );

        let workerPid = 0;
        try {
          const result = await runCreateSite({
            root: site,
            ...base,
            repoRoot,
            // 超时用例必须晚于假内核写完锁、起完游离写进程之后。
            timeoutMs: mode === 'early-exit' ? 20_000 : 12_000,
          });
          // 超时用例里写进程就绪的时刻在超时之前；这里读到的一定是它已写下的 pid。
          workerPid = Number(await readFile(workerReady, 'utf8'));
          expect(result).toMatchObject({
            ok: false,
            canceled: false,
            code: mode === 'early-exit' ? 'init-envelope-missing' : 'timeout',
          });
          let writerAlive = true;
          try {
            process.kill(workerPid, 0);
          } catch {
            writerAlive = false;
          }
          expect(writerAlive).toBe(false);
          await expect(readFile(join(site, '.lock'), 'utf8')).rejects.toMatchObject({
            code: 'ENOENT',
          });
          await writeFile(finish, 'release');
          await new Promise<void>((resolveDelay) => setTimeout(resolveDelay, 700));
          expect(await readFile(lateWrite, 'utf8').catch(() => null)).toBeNull();
        } finally {
          if (workerPid !== 0) {
            spawnSync('taskkill', ['/pid', String(workerPid), '/T', '/F'], {
              stdio: 'ignore',
              windowsHide: true,
            });
          }
        }
      });
    }
  });
});
