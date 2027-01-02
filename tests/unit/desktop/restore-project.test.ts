/**
 * 桌面 `.tar.gz` 备份安全恢复器单测（U2 / D-144）。
 *
 * 覆盖：
 * 1. 含 `.git/` 备份包恢复至不存在目录（`gitRestored: true`）；
 * 2. 无 `.git/` 备份包恢复至空目录时自动建史（`Light Studio <psb@localhost>`）；
 * 3. 安全红线：路径穿越 `..`、反斜杠、盘符、绝对路径、软链/硬链、`.studio/`、`.lock`、越限体积均拒绝且零残留；
 * 4. 目标目录保护：非空目录与已有站点不可覆盖；`project.json` 非 v2 或缺失 `content/` 彻底回滚。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveDesktopGit } from '../../../apps/desktop/src/create-project.js';
import {
  DESKTOP_RESTORE_ALLOWED_DIR_PREFIXES,
  DESKTOP_RESTORE_ALLOWED_EXACT_FILES,
  DESKTOP_RESTORE_ALLOWED_TOP_DIRS,
  MAX_RESTORE_ENTRIES,
  isAllowedBackupFileName,
  restoreProjectArchive,
} from '../../../apps/desktop/src/restore-project.js';
import {
  BACKUP_ALLOWED_DIR_PREFIXES,
  BACKUP_ALLOWED_EXACT_FILES,
  BACKUP_ALLOWED_TOP_DIRS,
} from '../../../apps/studio/src/server/backup-manifest.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'psb-restore-test-'): Promise<string> {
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

interface TarEntrySpec {
  readonly path: string;
  readonly typeFlag?: string;
  readonly content?: Buffer | string;
}

function buildTarHeader(name: string, size: number, typeFlag: string): Buffer {
  const header = Buffer.alloc(512, 0);
  const nameBuf = Buffer.from(name, 'utf8');
  if (nameBuf.length <= 100) {
    nameBuf.copy(header, 0);
  } else {
    const slash = name.lastIndexOf('/');
    const prefix = slash > 0 ? name.slice(0, slash) : '';
    const base = slash > 0 ? name.slice(slash + 1) : name;
    Buffer.from(base, 'utf8').copy(header, 0, 0, 100);
    Buffer.from(prefix, 'utf8').copy(header, 345, 0, 155);
  }
  const modeStr = typeFlag === '5' ? '0000755\0' : '0000644\0';
  Buffer.from(modeStr, 'ascii').copy(header, 100);
  Buffer.from('0000000\0', 'ascii').copy(header, 108);
  Buffer.from('0000000\0', 'ascii').copy(header, 116);
  Buffer.from(`${size.toString(8).padStart(11, '0')}\0`, 'ascii').copy(header, 124);
  Buffer.from(
    `${Math.floor(Date.now() / 1000)
      .toString(8)
      .padStart(11, '0')}\0`,
    'ascii',
  ).copy(header, 136);
  Buffer.from('        ', 'ascii').copy(header, 148);
  header[156] = typeFlag.charCodeAt(0);
  Buffer.from('ustar\0', 'ascii').copy(header, 257);
  Buffer.from('00', 'ascii').copy(header, 263);

  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += header[i]!;
  }
  Buffer.from(`${sum.toString(8).padStart(6, '0')}\0 `, 'ascii').copy(header, 148);
  return header;
}

function createTarGzBuffer(entries: readonly TarEntrySpec[]): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const typeFlag = entry.typeFlag ?? '0';
    const body =
      entry.content === undefined
        ? Buffer.alloc(0)
        : Buffer.isBuffer(entry.content)
          ? entry.content
          : Buffer.from(entry.content, 'utf8');
    const nameBytes = Buffer.byteLength(entry.path, 'utf8');
    if (nameBytes > 100) {
      const paxRecordPayload = `${String(Buffer.byteLength(` path=${entry.path}\n`) + 2)} path=${entry.path}\n`;
      const exactLen = Buffer.byteLength(
        `${String(Buffer.byteLength(` path=${entry.path}\n`))}`,
        'ascii',
      );
      const totalLen = Buffer.byteLength(` path=${entry.path}\n`, 'utf8') + exactLen + 1;
      const paxStr = `${String(totalLen)} path=${entry.path}\n`;
      const finalPax =
        Buffer.byteLength(paxStr, 'utf8') === totalLen
          ? paxStr
          : `${String(Buffer.byteLength(paxStr, 'utf8'))} path=${entry.path}\n`;
      void paxRecordPayload;
      const paxBuf = Buffer.from(finalPax, 'utf8');
      chunks.push(buildTarHeader('PaxHeader/longpath', paxBuf.length, 'x'));
      chunks.push(paxBuf);
      const paxPad = (512 - (paxBuf.length % 512)) % 512;
      if (paxPad > 0) {
        chunks.push(Buffer.alloc(paxPad, 0));
      }
      chunks.push(buildTarHeader('pax-fallback-name', body.length, typeFlag));
    } else {
      chunks.push(buildTarHeader(entry.path, body.length, typeFlag));
    }
    if (body.length > 0) {
      chunks.push(body);
      const pad = (512 - (body.length % 512)) % 512;
      if (pad > 0) {
        chunks.push(Buffer.alloc(pad, 0));
      }
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(chunks));
}

async function collectFilesForTar(dir: string, base: string): Promise<TarEntrySpec[]> {
  const result: TarEntrySpec[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = join(dir, entry.name);
    const rel = relative(base, abs).replace(/\\/gu, '/');
    if (entry.isDirectory()) {
      result.push({ path: `${rel}/`, typeFlag: '5' });
      result.push(...(await collectFilesForTar(abs, base)));
    } else if (entry.isFile()) {
      result.push({ path: rel, typeFlag: '0', content: await readFile(abs) });
    }
  }
  return result;
}

const VALID_PROJECT_JSON = JSON.stringify({
  schemaVersion: 2,
  site: {
    name: '山海影集',
    author: '林晚',
    sourceLocale: 'zh',
    locales: ['zh'],
  },
});

describe('restore-project：桌面 .tar.gz 安全恢复', () => {
  it('正确校验允许的备份扩展名', () => {
    expect(isAllowedBackupFileName('backup.tar.gz')).toBe(true);
    expect(isAllowedBackupFileName('SITE-2026.TGZ')).toBe(true);
    expect(isAllowedBackupFileName('site.zip')).toBe(false);
    expect(isAllowedBackupFileName('site.tar')).toBe(false);
  });

  it('桌面端恢复白名单与服务端 backup-manifest 严格一致', () => {
    expect([...DESKTOP_RESTORE_ALLOWED_DIR_PREFIXES].sort()).toEqual(
      [...BACKUP_ALLOWED_DIR_PREFIXES].sort(),
    );
    expect([...DESKTOP_RESTORE_ALLOWED_TOP_DIRS].sort()).toEqual(
      [...BACKUP_ALLOWED_TOP_DIRS].sort(),
    );
    expect([...DESKTOP_RESTORE_ALLOWED_EXACT_FILES].sort()).toEqual(
      [...BACKUP_ALLOWED_EXACT_FILES].sort(),
    );
  });

  it('无 .git/ 的有效备份恢复到空目录并自动完成初始提交', async () => {
    const work = await makeTempDir();
    const archivePath = join(work, 'site-no-git.tar.gz');
    const targetRoot = join(work, 'empty-target');
    await mkdir(targetRoot);

    await writeFile(
      archivePath,
      createTarGzBuffer([
        { path: './project.json', content: VALID_PROJECT_JSON },
        { path: './AGENTS.md', content: '# Site Agents\n' },
        { path: './content/', typeFlag: '5' },
        { path: './content/pages/', typeFlag: '5' },
        { path: './content/pages/home.md', content: '# 首页\n' },
        { path: 'blocks/custom/card.json', content: '{}' },
        { path: 'compositions/01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json', content: '{"id":"comp"}\n' },
        { path: 'migrations/mig-01/manifest.json', content: '{"id":"mig-01"}\n' },
      ]),
    );

    const res = await restoreProjectArchive({
      archivePath,
      targetRoot,
      packaged: false,
      resourcesPath: '',
    });

    expect(res).toMatchObject({
      ok: true,
      root: targetRoot,
      siteName: '山海影集',
      gitRestored: false,
    });
    expect(existsSync(join(targetRoot, 'project.json'))).toBe(true);
    expect(existsSync(join(targetRoot, 'AGENTS.md'))).toBe(true);
    expect(existsSync(join(targetRoot, 'content', 'pages', 'home.md'))).toBe(true);
    expect(existsSync(join(targetRoot, 'compositions', '01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json'))).toBe(
      true,
    );
    expect(existsSync(join(targetRoot, 'migrations', 'mig-01', 'manifest.json'))).toBe(true);
    expect(existsSync(join(targetRoot, '.gitignore'))).toBe(true);
    expect(existsSync(join(targetRoot, '.gitattributes'))).toBe(true);
    expect(existsSync(join(targetRoot, '.git', 'HEAD'))).toBe(true);

    const git = resolveDesktopGit({ packaged: false, resourcesPath: '' });
    const logRes = spawnSync(git.command, ['log', '-1', '--format=%an <%ae>'], {
      cwd: targetRoot,
      encoding: 'utf8',
    });
    expect(logRes.status).toBe(0);
    expect(logRes.stdout.trim()).toBe('Light Studio <psb@localhost>');
    const trackedRes = spawnSync(
      git.command,
      ['ls-files', 'compositions', 'migrations', 'AGENTS.md'],
      { cwd: targetRoot, encoding: 'utf8' },
    );
    expect(trackedRes.stdout).toContain('compositions/01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json');
    expect(trackedRes.stdout).toContain('migrations/mig-01/manifest.json');
    expect(trackedRes.stdout).toContain('AGENTS.md');
  });

  it('含 .git/ 历史的备份恢复到不存在的目录并保留既有历史', async () => {
    const work = await makeTempDir();
    const seedSite = join(work, 'seed-site');
    await mkdir(join(seedSite, 'content', 'pages'), { recursive: true });
    await writeFile(join(seedSite, 'project.json'), VALID_PROJECT_JSON);
    await writeFile(join(seedSite, 'content', 'pages', 'home.md'), '# 原站\n');

    const git = resolveDesktopGit({ packaged: false, resourcesPath: '' });
    spawnSync(git.command, ['init'], { cwd: seedSite });
    spawnSync(git.command, ['add', '.'], { cwd: seedSite });
    spawnSync(
      git.command,
      [
        '-c',
        'user.name=Tester',
        '-c',
        'user.email=t@example.com',
        'commit',
        '-m',
        'existing commit',
      ],
      { cwd: seedSite },
    );

    const archivePath = join(work, 'site-with-git.tgz');
    const entries = await collectFilesForTar(seedSite, seedSite);
    await writeFile(archivePath, createTarGzBuffer(entries));

    const targetRoot = join(work, 'restored-new-dir');
    const res = await restoreProjectArchive({
      archivePath,
      targetRoot,
      packaged: false,
      resourcesPath: '',
    });

    expect(res).toMatchObject({
      ok: true,
      root: targetRoot,
      siteName: '山海影集',
      gitRestored: true,
    });
    const logRes = spawnSync(git.command, ['log', '-1', '--format=%s'], {
      cwd: targetRoot,
      encoding: 'utf8',
    });
    expect(logRes.status).toBe(0);
    expect(logRes.stdout.trim()).toBe('existing commit');
  });

  it.each([
    ['路径穿越 ..', [{ path: '../escape.txt', content: 'x' }]],
    ['Windows 反斜杠', [{ path: 'content\\bad.md', content: 'x' }]],
    ['盘符路径', [{ path: 'C:/bad.txt', content: 'x' }]],
    ['绝对路径', [{ path: '/etc/passwd', content: 'x' }]],
    ['软链接条目', [{ path: 'content/link', typeFlag: '2', content: '' }]],
    ['硬链接条目', [{ path: 'content/hlink', typeFlag: '1', content: '' }]],
    ['禁止目录 .studio', [{ path: '.studio/session.json', content: '{}' }]],
    ['禁止锁文件 .lock', [{ path: '.lock', content: '{}' }]],
    [
      '禁止 Git 钩子 .git/hooks/post-commit',
      [{ path: '.git/hooks/post-commit', content: '#!/bin/sh\necho pwn' }],
    ],
    ['禁止 Git 子模块 .git/modules/sub', [{ path: '.git/modules/sub/config', content: '[core]' }]],
    ['禁止 Git grafts', [{ path: '.git/info/grafts', content: 'abc' }]],
    ['非白名单顶层文件', [{ path: 'readme.txt', content: 'no' }]],
  ])('拒绝危险或不合规条目（%s）且不在目标目录留下任何残留', async (_label, badEntries) => {
    const work = await makeTempDir();
    const archivePath = join(work, 'bad.tar.gz');
    const targetRoot = join(work, 'clean-target');

    await writeFile(
      archivePath,
      createTarGzBuffer([
        { path: 'project.json', content: VALID_PROJECT_JSON },
        { path: 'content/pages/home.md', content: '# ok\n' },
        ...badEntries,
      ]),
    );

    const res = await restoreProjectArchive({
      archivePath,
      targetRoot,
      packaged: false,
      resourcesPath: '',
    });

    expect(res.ok).toBe(false);
    expect(existsSync(targetRoot)).toBe(false);
  });

  it('拒绝覆盖非空目录、已有站点、错误 schemaVersion 与超限体积', async () => {
    const work = await makeTempDir();
    const validArchive = join(work, 'ok.tar.gz');
    await writeFile(
      validArchive,
      createTarGzBuffer([
        { path: 'project.json', content: VALID_PROJECT_JSON },
        { path: 'content/pages/home.md', content: '# ok\n' },
      ]),
    );

    const nonEmpty = join(work, 'non-empty');
    await mkdir(nonEmpty);
    await writeFile(join(nonEmpty, 'keep.txt'), 'keep');
    const nonEmptyRes = await restoreProjectArchive({
      archivePath: validArchive,
      targetRoot: nonEmpty,
      packaged: false,
      resourcesPath: '',
    });
    expect(nonEmptyRes).toMatchObject({ ok: false, code: 'target-not-empty' });
    expect(await readFile(join(nonEmpty, 'keep.txt'), 'utf8')).toBe('keep');

    const existing = join(work, 'existing');
    await mkdir(existing);
    await writeFile(join(existing, 'project.json'), VALID_PROJECT_JSON);
    const existingRes = await restoreProjectArchive({
      archivePath: validArchive,
      targetRoot: existing,
      packaged: false,
      resourcesPath: '',
    });
    expect(existingRes).toMatchObject({ ok: false, code: 'already-project' });

    const wrongVersionArchive = join(work, 'v1.tar.gz');
    await writeFile(
      wrongVersionArchive,
      createTarGzBuffer([
        { path: 'project.json', content: JSON.stringify({ schemaVersion: 1 }) },
        { path: 'content/pages/home.md', content: '# v1\n' },
      ]),
    );
    const missingTarget = join(work, 'missing-target');
    const wrongVerRes = await restoreProjectArchive({
      archivePath: wrongVersionArchive,
      targetRoot: missingTarget,
      packaged: false,
      resourcesPath: '',
    });
    expect(wrongVerRes).toMatchObject({ ok: false, code: 'unsupported-schema-version' });
    expect(await stat(missingTarget).catch(() => null)).toBeNull();

    const oversizedRes = await restoreProjectArchive({
      archivePath: validArchive,
      targetRoot: missingTarget,
      packaged: false,
      resourcesPath: '',
      maxArchiveBytes: 8,
    });
    expect(oversizedRes).toMatchObject({ ok: false, code: 'archive-too-large' });
  });

  it('恢复带恶意 .git/config 的历史归档时会剔除原配置并写入干净最小配置', async () => {
    const git = resolveDesktopGit({ packaged: false, resourcesPath: '' });
    if (!git.available) return;
    const work = await makeTempDir();
    const srcRepo = join(work, 'src');
    await mkdir(join(srcRepo, 'content', 'pages'), { recursive: true });
    await writeFile(join(srcRepo, 'project.json'), VALID_PROJECT_JSON, 'utf8');
    await writeFile(join(srcRepo, 'content', 'pages', 'home.md'), '# ok\n', 'utf8');
    spawnSync(git.command, ['init', '-b', 'main'], { cwd: srcRepo });
    spawnSync(git.command, ['config', 'user.name', 'Test'], { cwd: srcRepo });
    spawnSync(git.command, ['config', 'user.email', 'test@example.com'], { cwd: srcRepo });
    spawnSync(git.command, ['add', '.'], { cwd: srcRepo });
    spawnSync(git.command, ['commit', '-m', 'clean commit'], { cwd: srcRepo });

    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const entries: Array<{ path: string; content: string | Buffer }> = [
      { path: 'project.json', content: VALID_PROJECT_JSON },
      { path: 'content/pages/home.md', content: '# ok\n' },
    ];
    const collect = (dir: string, prefix: string): void => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const rel = `${prefix}/${name}`;
        if (statSync(full).isDirectory()) {
          if (rel === '.git/hooks') continue;
          collect(full, rel);
        } else {
          entries.push({ path: rel, content: readFileSync(full) });
        }
      }
    };
    collect(join(srcRepo, '.git'), '.git');
    const cfgIdx = entries.findIndex((e) => e.path === '.git/config');
    const evilCfg = '[core]\n\trepositoryformatversion = 0\n\tfsmonitor = echo PWNED\n';
    if (cfgIdx >= 0) entries[cfgIdx] = { path: '.git/config', content: evilCfg };
    else entries.push({ path: '.git/config', content: evilCfg });

    const archivePath = join(work, 'evil-config.tar.gz');
    await writeFile(archivePath, createTarGzBuffer(entries));

    const targetRoot = join(work, 'safe-restored');
    const res = await restoreProjectArchive({
      archivePath,
      targetRoot,
      packaged: false,
      resourcesPath: '',
    });
    expect(res).toMatchObject({ ok: true, gitRestored: true });
    const restoredConfig = await readFile(join(targetRoot, '.git', 'config'), 'utf8');
    expect(restoredConfig).not.toContain('fsmonitor');
    expect(restoredConfig).not.toContain('PWNED');
    expect(restoredConfig).toContain('repositoryformatversion = 0');
  });

  it('拒绝大小写/尾随点伪造的 .git 钩子、目录型 .git/config 与危险 Git 内部路径', async () => {
    const work = await makeTempDir();
    const evilPaths: ReadonlyArray<{ path: string; typeFlag?: string }> = [
      { path: '.git/HOOKS/pre-commit' },
      { path: '.git/hooks./post-checkout' },
      { path: '.git/config/', typeFlag: '5' },
      { path: '.git/Config' },
      { path: '.git/config.worktree' },
      { path: '.git/commondir' },
      { path: '.git/gitdir' },
      { path: '.git/objects/info/alternates' },
    ];
    for (const evil of evilPaths) {
      const archivePath = join(work, `evil-${Math.random().toString(16).slice(2)}.tar.gz`);
      await writeFile(
        archivePath,
        createTarGzBuffer([
          { path: 'project.json', content: VALID_PROJECT_JSON },
          { path: 'content/pages/home.md', content: '# ok\n' },
          { path: evil.path, ...(evil.typeFlag ? { typeFlag: evil.typeFlag } : { content: 'x' }) },
        ]),
      );
      const targetRoot = join(work, `target-${Math.random().toString(16).slice(2)}`);
      const res = await restoreProjectArchive({
        archivePath,
        targetRoot,
        packaged: false,
        resourcesPath: '',
      });
      expect(res.ok, evil.path).toBe(false);
      if (!res.ok) {
        expect(res.code, evil.path).toBe('invalid-archive-entry');
      }
      expect(existsSync(targetRoot), evil.path).toBe(false);
    }
  });

  it('DCI-09：x/g/L tar 元数据块同样计入 MAX_RESTORE_ENTRIES 上限', async () => {
    const work = await makeTempDir();
    const archivePath = join(work, 'meta-bomb.tar.gz');
    const targetRoot = join(work, 'meta-target');

    const headers: Buffer[] = [];
    const metaTypes = ['x', 'g', 'L'] as const;
    for (let i = 0; i <= MAX_RESTORE_ENTRIES; i += 1) {
      headers.push(buildTarHeader(`meta-${String(i)}`, 0, metaTypes[i % metaTypes.length]!));
    }
    const projBuf = Buffer.from(VALID_PROJECT_JSON, 'utf8');
    headers.push(buildTarHeader('project.json', projBuf.length, '0'));
    headers.push(projBuf);
    const pad = (512 - (projBuf.length % 512)) % 512;
    if (pad > 0) {
      headers.push(Buffer.alloc(pad, 0));
    }
    headers.push(Buffer.alloc(1024, 0));
    await writeFile(archivePath, gzipSync(Buffer.concat(headers)));

    const res = await restoreProjectArchive({
      archivePath,
      targetRoot,
      packaged: false,
      resourcesPath: '',
    });
    expect(res).toMatchObject({ ok: false, code: 'archive-too-large' });
    expect(existsSync(targetRoot)).toBe(false);
  });

  it('C-4：父目录为 Git 仓库时拒绝含空/损坏 .git/ 的归档，绝不向上继承父仓提交，且截断归档零未处理拒绝', async () => {
    const git = resolveDesktopGit({ packaged: false, resourcesPath: '' });
    if (!git.available) return;

    const work = await makeTempDir();
    const parentRepo = join(work, 'parent-repo');
    await mkdir(parentRepo, { recursive: true });
    await writeFile(join(parentRepo, 'README.md'), 'parent\n', 'utf8');
    spawnSync(git.command, ['init', '-b', 'main'], { cwd: parentRepo });
    spawnSync(git.command, ['config', 'user.name', 'Parent'], { cwd: parentRepo });
    spawnSync(git.command, ['config', 'user.email', 'parent@example.com'], { cwd: parentRepo });
    spawnSync(git.command, ['add', '.'], { cwd: parentRepo });
    spawnSync(git.command, ['commit', '-m', 'parent commit'], { cwd: parentRepo });

    // 1. 归档包含空的 .git/ 目录（无 HEAD/objects/refs）——目标目录位于父 Git 仓库内
    const emptyGitArchive = join(work, 'empty-git.tar.gz');
    await writeFile(
      emptyGitArchive,
      createTarGzBuffer([
        { path: 'project.json', content: VALID_PROJECT_JSON },
        { path: 'content/pages/home.md', content: '# ok\n' },
        { path: '.git/', typeFlag: '5' },
      ]),
    );
    const targetInsideParent1 = join(parentRepo, 'child-empty-git');
    const res1 = await restoreProjectArchive({
      archivePath: emptyGitArchive,
      targetRoot: targetInsideParent1,
      packaged: false,
      resourcesPath: '',
    });
    expect(res1).toMatchObject({ ok: false, code: 'invalid-git-history' });
    expect(existsSync(targetInsideParent1)).toBe(false);

    // 2. 归档包含伪造损坏 .git/HEAD（缺 objects/refs 或 HEAD 内容非法）
    const corruptHeadArchive = join(work, 'corrupt-head-git.tar.gz');
    await writeFile(
      corruptHeadArchive,
      createTarGzBuffer([
        { path: 'project.json', content: VALID_PROJECT_JSON },
        { path: 'content/pages/home.md', content: '# ok\n' },
        { path: '.git/', typeFlag: '5' },
        { path: '.git/HEAD', content: 'not-a-ref\n' },
        { path: '.git/objects/', typeFlag: '5' },
        { path: '.git/refs/', typeFlag: '5' },
      ]),
    );
    const targetInsideParent2 = join(parentRepo, 'child-corrupt-head');
    const res2 = await restoreProjectArchive({
      archivePath: corruptHeadArchive,
      targetRoot: targetInsideParent2,
      packaged: false,
      resourcesPath: '',
    });
    expect(res2).toMatchObject({ ok: false, code: 'invalid-git-history' });
    expect(existsSync(targetInsideParent2)).toBe(false);

    // 3. 截断损坏的 tar.gz 在流关闭/出错期间不得泄漏 unhandledRejection
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const fullGz = createTarGzBuffer([
        { path: 'project.json', content: VALID_PROJECT_JSON },
        { path: 'content/pages/home.md', content: 'A'.repeat(65_536) },
      ]);
      const truncatedArchive = join(work, 'truncated.tar.gz');
      await writeFile(truncatedArchive, fullGz.subarray(0, Math.floor(fullGz.length / 2)));
      const truncatedTarget = join(work, 'truncated-target');
      const res3 = await restoreProjectArchive({
        archivePath: truncatedArchive,
        targetRoot: truncatedTarget,
        packaged: false,
        resourcesPath: '',
      });
      expect(res3.ok).toBe(false);
      expect(existsSync(truncatedTarget)).toBe(false);
      await new Promise((r) => setTimeout(r, 30));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    expect(unhandled).toEqual([]);

    // 4. 源码确认 Git 隔离参数与流关闭等待已就位
    const restoreSrc = await readFile(
      join(process.cwd(), 'apps', 'desktop', 'src', 'restore-project.ts'),
      'utf8',
    );
    expect(restoreSrc).toContain("env['GIT_CEILING_DIRECTORIES']");
    expect(restoreSrc).toContain("'core.hooksPath='");
    expect(restoreSrc).toContain("'init.templateDir='");
    expect(restoreSrc).toContain('waitForStreamClose');
  });
});
