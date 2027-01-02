/**
 * 自托管第一批测试：空目录冷启动、网页引导建站、`.tar.gz` 3 步分片备份恢复与安全边界。
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import { readStyleFamilyRoots } from '../../../../apps/studio/src/server/style-family-roots.js';
import { BUILTIN_TEMPLATES, FIXED_NOW, freshDir, REPO_ROOT } from './helpers.js';

const ADMIN_ORIGIN = 'https://photos.example.com';
const SCRIPT_PATH = join(REPO_ROOT, 'apps', 'studio', 'scripts', 'server-password.mjs');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');

interface TarSpecEntry {
  readonly name: string;
  readonly type: 'file' | 'dir' | 'symlink';
  readonly data?: string | Buffer;
  readonly linkname?: string;
}

function buildTarGz(entries: readonly TarSpecEntry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const header = Buffer.alloc(512, 0);
    header.write(entry.name, 0, Math.min(100, Buffer.byteLength(entry.name)), 'utf8');
    header.write(entry.type === 'dir' ? '0000755\0' : '0000644\0', 100, 'ascii');
    header.write('0000000\0', 108, 'ascii');
    header.write('0000000\0', 116, 'ascii');
    const body =
      entry.type === 'file'
        ? Buffer.isBuffer(entry.data)
          ? entry.data
          : Buffer.from(entry.data ?? '', 'utf8')
        : Buffer.alloc(0);
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    header.write('00000000000\0', 136, 'ascii');
    header.fill(0x20, 148, 156);
    header[156] = entry.type === 'dir' ? 0x35 : entry.type === 'symlink' ? 0x32 : 0x30;
    if (entry.linkname !== undefined) {
      header.write(entry.linkname, 157, Math.min(100, Buffer.byteLength(entry.linkname)), 'utf8');
    }
    header.write('ustar\0', 257, 'ascii');
    header.write('00', 263, 'ascii');

    let sum = 0;
    for (let i = 0; i < 512; i += 1) {
      sum += header[i] ?? 0;
    }
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    blocks.push(header);
    if (body.length > 0) {
      blocks.push(body);
      const rem = body.length % 512;
      if (rem !== 0) {
        blocks.push(Buffer.alloc(512 - rem, 0));
      }
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(blocks));
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function extractSessionCookie(headers: Headers): string {
  const raw = headers.get('set-cookie');
  if (raw === null) {
    throw new Error('响应缺少 Set-Cookie');
  }
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

async function uploadArchiveChunks(options: {
  readonly url: string;
  readonly cookie: string;
  readonly archive: Buffer;
  readonly chunkSize: number;
  readonly confirmReplace?: boolean;
}): Promise<{
  readonly initStatus: number;
  readonly initJson: Record<string, unknown>;
  readonly commitJson?: Record<string, unknown>;
}> {
  const totalChunks = Math.max(1, Math.ceil(options.archive.length / options.chunkSize));
  const initRes = await fetch(`${options.url}/api/backup/restore/init`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: options.cookie,
      origin: ADMIN_ORIGIN,
      'sec-fetch-site': 'same-origin',
    },
    body: JSON.stringify({
      fileName: 'site-backup.tar.gz',
      bytes: options.archive.length,
      totalChunks,
      chunkSize: options.chunkSize,
      sha256: sha256Hex(options.archive),
      ...(options.confirmReplace === undefined ? {} : { confirmReplace: options.confirmReplace }),
    }),
  });
  const initJson = (await initRes.json()) as Record<string, unknown>;
  if (!initJson['ok']) {
    return { initStatus: initRes.status, initJson };
  }
  const restoreId = (initJson['value'] as { restoreId: string }).restoreId;

  for (let i = 0; i < totalChunks; i += 1) {
    const start = i * options.chunkSize;
    const end = Math.min(options.archive.length, start + options.chunkSize);
    const chunk = options.archive.subarray(start, end);
    const putRes = await fetch(
      `${options.url}/api/backup/restore/${encodeURIComponent(restoreId)}/chunk/${String(i)}`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/octet-stream',
          cookie: options.cookie,
          origin: ADMIN_ORIGIN,
          'sec-fetch-site': 'same-origin',
        },
        body: new Uint8Array(chunk),
      },
    );
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as { ok: boolean };
    expect(putJson.ok).toBe(true);
  }

  const commitRes = await fetch(
    `${options.url}/api/backup/restore/${encodeURIComponent(restoreId)}/commit`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: options.cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify(
        options.confirmReplace === undefined ? {} : { confirmReplace: options.confirmReplace },
      ),
    },
  );
  const commitJson = (await commitRes.json()) as Record<string, unknown>;
  return { initStatus: initRes.status, initJson, commitJson };
}

describe('自托管第一批：空目录冷启动、网页向导建站与分片备份恢复', () => {
  const servers: StudioServer[] = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await s.close();
    }
    for (const d of dirs.splice(0)) {
      await rm(d, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('空目录、不存在子目录与仅 .studio 目录允许冷启动；非空杂乱目录与文件启动拒绝', async () => {
    const base = await freshDir('boot-probe');
    dirs.push(base);

    const missingRoot = join(base, 'nested', 'not-created-yet');
    const s1 = await createStudioServer({
      root: missingRoot,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      authFailDelaysMs: [],
    });
    servers.push(s1);
    const st1 = (await (await fetch(`${s1.url}/api/auth/status`)).json()) as {
      ok: boolean;
      value: Record<string, unknown>;
    };
    expect(st1).toEqual({
      ok: true,
      value: {
        runtimeMode: 'server',
        authMode: 'server-session',
        initialized: false,
        projectInitialized: false,
        authenticated: false,
        setupCodeRequired: false,
      },
    });
    await s1.close();
    servers.pop();

    const studioOnlyRoot = join(base, 'studio-only');
    await mkdir(join(studioOnlyRoot, '.studio'), { recursive: true });
    await writeFile(join(studioOnlyRoot, '.studio', 'note.txt'), 'kept', 'utf8');
    const s2 = await createStudioServer({
      root: studioOnlyRoot,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      authFailDelaysMs: [],
    });
    servers.push(s2);
    const st2 = (await (await fetch(`${s2.url}/api/auth/status`)).json()) as {
      value: { projectInitialized: boolean };
    };
    expect(st2.value.projectInitialized).toBe(false);

    const dirtyRoot = join(base, 'dirty-folder');
    await mkdir(dirtyRoot, { recursive: true });
    await writeFile(join(dirtyRoot, 'stray.txt'), 'not empty', 'utf8');
    await expect(
      createStudioServer({
        root: dirtyRoot,
        appVersion: '0.0.0-test',
        now: () => FIXED_NOW,
        runtimeMode: 'server',
        authMode: 'server-session',
      }),
    ).rejects.toThrow();

    const fileAsRoot = join(base, 'plain-file');
    await writeFile(fileAsRoot, 'file', 'utf8');
    await expect(
      createStudioServer({
        root: fileAsRoot,
        appVersion: '0.0.0-test',
        now: () => FIXED_NOW,
        runtimeMode: 'server',
        authMode: 'server-session',
      }),
    ).rejects.toThrow();
  });

  it('POST /api/auth/setup 带 siteInit 原子建站（含失败不写口令凭证）与 POST /api/server/init-site', async () => {
    const root1 = await freshDir('setup-site-init');
    dirs.push(root1);
    const familyRoots = await readStyleFamilyRoots(STYLE_FAMILIES_DIR);

    const server1 = await createStudioServer({
      root: root1,
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      productionStyleFamilyRoots: familyRoots,
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      setupCode: 'BOOT-01',
      authFailDelaysMs: [],
    });
    servers.push(server1);

    // 非法 siteInit 参数时，不应提前写盘 .studio/auth.json
    const badSetup = await fetch(`${server1.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({
        password: 'pass-batch1',
        setupCode: 'BOOT-01',
        siteInit: { name: '   ', siteTemplate: 'swiss-exhibition-chronicle' },
      }),
    });
    const badJson = (await badSetup.json()) as { ok: boolean; errorKind: string };
    expect(badJson.ok).toBe(false);
    expect(badJson.errorKind).toBe('usage');
    expect(existsSync(join(root1, '.studio', 'auth.json'))).toBe(false);

    // 预置目录占住 auth.json 使写凭据必然失败：此时不得留下未设密码的 project.json（AUD-167）
    const authBlocker = join(root1, '.studio', 'auth.json');
    await mkdir(authBlocker, { recursive: true });
    const failWriteSetup = await fetch(`${server1.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({
        password: 'pass-batch1',
        setupCode: 'BOOT-01',
        siteInit: { name: 'Should Not Land', siteTemplate: 'swiss-exhibition-chronicle' },
      }),
    });
    expect(((await failWriteSetup.json()) as { ok: boolean }).ok).toBe(false);
    expect(existsSync(join(root1, 'project.json'))).toBe(false);
    await rm(authBlocker, { recursive: true, force: true });

    // 重试合法 siteInit：一次完成设密 + 建站 + 首提交 + 签发会话
    const okSetup = await fetch(`${server1.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({
        password: 'pass-batch1',
        setupCode: 'BOOT-01',
        siteInit: {
          name: '网页新站',
          author: '陈默',
          siteTemplate: 'swiss-exhibition-chronicle',
        },
      }),
    });
    expect(okSetup.status).toBe(200);
    expect(await okSetup.json()).toEqual({ ok: true, value: { authenticated: true } });
    const cookie1 = extractSessionCookie(okSetup.headers);
    expect(existsSync(join(root1, '.studio', 'auth.json'))).toBe(true);

    const statusAfter = (await (
      await fetch(`${server1.url}/api/auth/status`, {
        headers: { cookie: cookie1, origin: ADMIN_ORIGIN },
      })
    ).json()) as {
      value: { initialized: boolean; projectInitialized: boolean; authenticated: boolean };
    };
    expect(statusAfter.value).toMatchObject({
      initialized: true,
      projectInitialized: true,
      authenticated: true,
    });

    const stateJson = (await (
      await fetch(`${server1.url}/api/state`, {
        headers: { cookie: cookie1, origin: ADMIN_ORIGIN },
      })
    ).json()) as {
      ok: boolean;
      value: {
        project: {
          site: { name: string; author: string; styleFamily?: { id: string } };
        };
      };
    };
    expect(stateJson.ok).toBe(true);
    expect(stateJson.value.project.site.name).toBe('网页新站');
    expect(stateJson.value.project.site.author).toBe('陈默');
    expect(stateJson.value.project.site.styleFamily?.id).toBe('swiss-editorial');

    const timelineJson = (await (
      await fetch(`${server1.url}/api/timeline`, {
        headers: { cookie: cookie1, origin: ADMIN_ORIGIN },
      })
    ).json()) as { ok: boolean; value: { commits: readonly unknown[] } };
    expect(timelineJson.ok).toBe(true);
    expect(timelineJson.value.commits.length).toBeGreaterThanOrEqual(1);

    // 场景 2：预设 initPasswordHash 空目录启动 -> 登录 -> POST /api/server/init-site
    const root2 = await freshDir('init-site-logged-in');
    dirs.push(root2);
    const encodedHash = execFileSync(
      process.execPath,
      [SCRIPT_PATH, 'hash-password', '--password', 'preset-pass'],
      { encoding: 'utf8' },
    ).trim();

    const server2 = await createStudioServer({
      root: root2,
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      productionStyleFamilyRoots: familyRoots,
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      initPasswordHash: encodedHash,
      authFailDelaysMs: [],
    });
    servers.push(server2);

    const loginRes = await fetch(`${server2.url}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: 'preset-pass' }),
    });
    const cookie2 = extractSessionCookie(loginRes.headers);

    const initSiteRes = await fetch(`${server2.url}/api/server/init-site`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: cookie2,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({
        name: '柔弧藏书测试站',
        siteTemplate: 'soft-minimal-monograph',
      }),
    });
    const initSiteJson = (await initSiteRes.json()) as {
      ok: boolean;
      value: { siteName: string; siteTemplate: string; createdCount: number };
    };
    expect(initSiteJson.ok).toBe(true);
    expect(initSiteJson.value.siteName).toBe('柔弧藏书测试站');
    expect(initSiteJson.value.siteTemplate).toBe('soft-minimal-monograph');
    expect(initSiteJson.value.createdCount).toBeGreaterThan(0);

    // 重复建站被明确拒绝
    const duplicateInit = (await (
      await fetch(`${server2.url}/api/server/init-site`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookie2,
          origin: ADMIN_ORIGIN,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({ name: '重复站点' }),
      })
    ).json()) as { ok: boolean; errorKind: string; precondition?: { reason: string } };
    expect(duplicateInit.ok).toBe(false);
    expect(duplicateInit.precondition?.reason).toBe('project-already-initialized');
  }, 45_000);

  it('完整 .tar.gz 打包与 3 步分片恢复往返：空目录恢复、覆盖确认门、会话保活与无 Git 重建历史', async () => {
    const familyRoots = await readStyleFamilyRoots(STYLE_FAMILIES_DIR);

    // 1. 源站初始化 + 改名
    const srcRoot = await freshDir('backup-src');
    dirs.push(srcRoot);
    const srcServer = await createStudioServer({
      root: srcRoot,
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      productionStyleFamilyRoots: familyRoots,
      backgroundDerivation: false,
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      authFailDelaysMs: [],
    });
    servers.push(srcServer);

    const srcSetup = await fetch(`${srcServer.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({
        password: 'src-password',
        siteInit: {
          name: '源站点光影录',
          author: '苏青',
          siteTemplate: 'swiss-editorial-portfolio',
        },
      }),
    });
    const srcCookie = extractSessionCookie(srcSetup.headers);

    // 写入用户组合配方与迁移记录，验证打包与恢复往返不丢 compositions/ 等正式目录
    const sampleCompositionPayload = '{"schemaVersion":1,"id":"comp-roundtrip"}\n';
    const sampleMigrationPayload = '{"id":"mig-roundtrip","status":"done"}\n';
    await mkdir(join(srcRoot, 'compositions'), { recursive: true });
    await writeFile(
      join(srcRoot, 'compositions', '01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json'),
      sampleCompositionPayload,
      'utf8',
    );
    await mkdir(join(srcRoot, 'migrations', 'mig-roundtrip'), { recursive: true });
    await writeFile(
      join(srcRoot, 'migrations', 'mig-roundtrip', 'manifest.json'),
      sampleMigrationPayload,
      'utf8',
    );

    const archiveWithGit = Buffer.from(
      await (
        await fetch(`${srcServer.url}/api/backup/archive`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: srcCookie,
            origin: ADMIN_ORIGIN,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({ includeGit: true }),
        })
      ).arrayBuffer(),
    );
    const archiveNoGit = Buffer.from(
      await (
        await fetch(`${srcServer.url}/api/backup/archive`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: srcCookie,
            origin: ADMIN_ORIGIN,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({ includeGit: false }),
        })
      ).arrayBuffer(),
    );
    expect(archiveWithGit.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    expect(archiveNoGit.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));

    // 2. 空目标服务器：仅设密，再 3 步分片上传带 .git 备份恢复（使用小分片保证走多片路径）
    const targetRoot = await freshDir('backup-target');
    dirs.push(targetRoot);
    const targetServer = await createStudioServer({
      root: targetRoot,
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      productionStyleFamilyRoots: familyRoots,
      backgroundDerivation: false,
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      authFailDelaysMs: [],
    });
    servers.push(targetServer);

    const targetSetup = await fetch(`${targetServer.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: 'target-only-password' }),
    });
    const targetCookie = extractSessionCookie(targetSetup.headers);
    const authJsonBefore = await readFile(join(targetRoot, '.studio', 'auth.json'), 'utf8');

    const multiChunkSize = Math.max(512, Math.floor(archiveWithGit.length / 3));
    const emptyRestore = await uploadArchiveChunks({
      url: targetServer.url,
      cookie: targetCookie,
      archive: archiveWithGit,
      chunkSize: multiChunkSize,
      confirmReplace: false,
    });
    expect(emptyRestore.initStatus).toBe(200);
    expect(emptyRestore.commitJson?.['ok']).toBe(true);
    expect(emptyRestore.commitJson?.['value']).toMatchObject({
      siteName: '源站点光影录',
      gitRestored: true,
      initializedGit: false,
    });
    expect(await readFile(join(targetRoot, '.studio', 'auth.json'), 'utf8')).toBe(authJsonBefore);

    // 原有会话仍有效且工作台读出恢复后的站点名
    const state1 = (await (
      await fetch(`${targetServer.url}/api/state`, {
        headers: { cookie: targetCookie, origin: ADMIN_ORIGIN },
      })
    ).json()) as { ok: boolean; value: { project: { site: { name: string } } } };
    expect(state1.ok).toBe(true);
    expect(state1.value.project.site.name).toBe('源站点光影录');
    expect(
      await readFile(join(targetRoot, 'compositions', '01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json'), 'utf8'),
    ).toBe(sampleCompositionPayload);
    expect(
      await readFile(join(targetRoot, 'migrations', 'mig-roundtrip', 'manifest.json'), 'utf8'),
    ).toBe(sampleMigrationPayload);
    expect(existsSync(join(targetRoot, '.agents', '_shared', 'version.json'))).toBe(true);
    expect(existsSync(join(targetRoot, 'AGENTS.md'))).toBe(true);

    // 3. 已有站点覆盖时，未传 confirmReplace=true 必须拒；传 true 后替换且保留口令并重初始化无 .git 归档
    const blockedReplace = await uploadArchiveChunks({
      url: targetServer.url,
      cookie: targetCookie,
      archive: archiveNoGit,
      chunkSize: multiChunkSize,
      confirmReplace: false,
    });
    expect(blockedReplace.initJson['ok']).toBe(false);
    expect(
      (blockedReplace.initJson['precondition'] as { reason?: string } | undefined)?.reason,
    ).toBe('confirm-replace-required');

    const okReplace = await uploadArchiveChunks({
      url: targetServer.url,
      cookie: targetCookie,
      archive: archiveNoGit,
      chunkSize: multiChunkSize,
      confirmReplace: true,
    });
    expect(okReplace.initStatus).toBe(200);
    expect(okReplace.initJson).toMatchObject({ ok: true });
    expect(okReplace.commitJson, JSON.stringify(okReplace.commitJson)).toMatchObject({ ok: true });
    expect(okReplace.commitJson?.['value']).toMatchObject({
      siteName: '源站点光影录',
      gitRestored: false,
      initializedGit: true,
    });
    expect(await readFile(join(targetRoot, '.studio', 'auth.json'), 'utf8')).toBe(authJsonBefore);

    const timeline = (await (
      await fetch(`${targetServer.url}/api/timeline`, {
        headers: { cookie: targetCookie, origin: ADMIN_ORIGIN },
      })
    ).json()) as { ok: boolean; value: { commits: readonly { summary: string }[] } };
    expect(timeline.ok).toBe(true);
    expect(timeline.value.commits.length).toBeGreaterThanOrEqual(1);
    expect(
      await readFile(join(targetRoot, 'compositions', '01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json'), 'utf8'),
    ).toBe(sampleCompositionPayload);
    expect(
      await readFile(join(targetRoot, 'migrations', 'mig-roundtrip', 'manifest.json'), 'utf8'),
    ).toBe(sampleMigrationPayload);
    const trackedAfterNoGit = execFileSync(
      'git',
      ['ls-files', 'compositions', 'migrations', 'AGENTS.md'],
      { cwd: targetRoot, encoding: 'utf8' },
    );
    expect(trackedAfterNoGit).toContain('compositions/01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json');
    expect(trackedAfterNoGit).toContain('migrations/mig-roundtrip/manifest.json');
    expect(trackedAfterNoGit).toContain('AGENTS.md');
    expect(await readdir(join(targetRoot, '.studio', 'restore-uploads')).catch(() => [])).toEqual(
      [],
    );
  }, 45_000);

  it('安全负向测试：拒绝符号链接、路径穿越、覆盖 .studio、非白名单、非 v2、解压炸弹与跨站分片', async () => {
    const familyRoots = await readStyleFamilyRoots(STYLE_FAMILIES_DIR);
    const root = await freshDir('restore-security');
    dirs.push(root);

    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      productionStyleFamilyRoots: familyRoots,
      backgroundDerivation: false,
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      maxRestoreExtractedBytes: 16_384,
      authFailDelaysMs: [],
    });
    servers.push(server);

    const setupRes = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({
        password: 'sec-password',
        siteInit: { name: '安全基线站', siteTemplate: 'blank' },
      }),
    });
    const cookie = extractSessionCookie(setupRes.headers);
    const authSnapshot = await readFile(join(root, '.studio', 'auth.json'), 'utf8');

    const validV2Json = await readFile(join(root, 'project.json'), 'utf8');

    const evilArchives: Array<{ label: string; tar: Buffer; expectedReason: string }> = [
      {
        label: 'symlink',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: 'content/link.md', type: 'symlink', linkname: '/etc/passwd' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'traversal',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: '../escape.txt', type: 'file', data: 'boom' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'overwrite-studio',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: '.studio/auth.json', type: 'file', data: '{"hijacked":true}' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'non-whitelist',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'evil.sh', type: 'file', data: 'rm -rf /' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'git-hook',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: '.git/hooks/post-commit', type: 'file', data: '#!/bin/sh\necho pwn' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'git-modules',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: '.git/modules/sub/config', type: 'file', data: '[core]' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'git-hooks-uppercase',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: '.git/HOOKS/pre-commit', type: 'file', data: '#!/bin/sh\necho pwn' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'git-hooks-trailing-dot',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: '.git/hooks./post-checkout', type: 'file', data: '#!/bin/sh\necho pwn' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'git-config-dir',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: '.git/config/', type: 'dir' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'git-commondir',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: '.git/commondir', type: 'file', data: '../../evil' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'git-config-worktree',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: '.git/config.worktree', type: 'file', data: '[core]' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'git-alternates',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: '.git/objects/info/alternates', type: 'file', data: '/tmp/evil' },
        ]),
        expectedReason: 'invalid-archive-entry',
      },
      {
        label: 'non-v2-project',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: JSON.stringify({ schemaVersion: 1 }) },
          { name: 'content/', type: 'dir' },
        ]),
        expectedReason: 'invalid-archive',
      },
      {
        label: 'zip-bomb',
        tar: buildTarGz([
          { name: 'project.json', type: 'file', data: validV2Json },
          { name: 'content/', type: 'dir' },
          { name: 'content/huge.md', type: 'file', data: 'x'.repeat(24_576) },
        ]),
        expectedReason: 'archive-too-large',
      },
    ];

    for (const item of evilArchives) {
      const outcome = await uploadArchiveChunks({
        url: server.url,
        cookie,
        archive: item.tar,
        chunkSize: Math.max(512, item.tar.length),
        confirmReplace: true,
      });
      expect(outcome.commitJson?.['ok'], item.label).toBe(false);
      expect(
        (outcome.commitJson?.['precondition'] as { reason?: string } | undefined)?.reason,
        item.label,
      ).toBe(item.expectedReason);
    }

    // 跨站 PUT 分片拦截（CSRF）
    const initCsrf = (await (
      await fetch(`${server.url}/api/backup/restore/init`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: ADMIN_ORIGIN,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({
          fileName: 'csrf.tar.gz',
          bytes: 16,
          totalChunks: 1,
          chunkSize: 16,
          confirmReplace: true,
        }),
      })
    ).json()) as { value: { restoreId: string } };
    const csrfPut = await fetch(
      `${server.url}/api/backup/restore/${encodeURIComponent(initCsrf.value.restoreId)}/chunk/0`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/octet-stream',
          cookie,
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        },
        body: new Uint8Array(16),
      },
    );
    expect(csrfPut.status).toBe(403);

    // 既有站点的安全凭证与站点名毫发无损
    expect(await readFile(join(root, '.studio', 'auth.json'), 'utf8')).toBe(authSnapshot);
    const stateCheck = (await (
      await fetch(`${server.url}/api/state`, {
        headers: { cookie, origin: ADMIN_ORIGIN },
      })
    ).json()) as { ok: boolean; value: { project: { site: { name: string } } } };
    expect(stateCheck.ok).toBe(true);
    expect(stateCheck.value.project.site.name).toBe('安全基线站');
  }, 45_000);

  it('C-2：cancelRestore 同步占坑，防止与并发 commitRestore / writeChunk 竞争导致中途 ENOENT 或孤儿目录复活', async () => {
    const { PassThrough } = await import('node:stream');
    const { BackupRestoreManager, RESTORE_CHUNK_SIZE } =
      await import('../../../../apps/studio/src/server/backup-restore.js');
    const { ServerLifecycleMutex } =
      await import('../../../../apps/studio/src/server/server-init.js');
    const root = await freshDir('cancel-restore-toctou');
    dirs.push(root);
    const manager = new BackupRestoreManager({
      now: () => FIXED_NOW,
      getAvailableDiskBytes: () => Promise.resolve(64 * 1024 * 1024 * 1024),
    });

    const archive = buildTarGz([
      {
        name: 'project.json',
        type: 'file',
        data: JSON.stringify({
          schemaVersion: 2,
          site: { name: 'R', author: 'A', sourceLocale: 'zh-CN', locales: ['zh-CN'] },
        }),
      },
      { name: 'content/', type: 'dir' },
    ]);
    const initRes = await manager.initRestore({
      root,
      hasProject: false,
      runningTaskKind: null,
      body: {
        fileName: 'race.tar.gz',
        bytes: archive.length,
        totalChunks: 1,
        chunkSize: Math.min(RESTORE_CHUNK_SIZE, archive.length),
      },
    });
    expect(initRes.ok).toBe(true);
    if (!initRes.ok) return;
    const restoreId = initRes.value.restoreId;

    // 同一同步 tick 内并发触发 cancelRestore、commitRestore 与 writeChunk
    const racingStream = new PassThrough();
    (racingStream as unknown as { headers: Record<string, string> }).headers = {
      'content-length': String(archive.length),
    };
    const cancelPromise = manager.cancelRestore(root, restoreId);
    const commitPromise = manager.commitRestore({
      root,
      restoreId,
      body: { confirmReplace: true },
      service: {} as never,
      hub: { broadcast: () => {} } as never,
      mutex: new ServerLifecycleMutex(),
    });
    const chunkPromise = manager.writeChunk(root, restoreId, '0', racingStream as never);
    racingStream.end(archive);

    const [cancelRes, commitRes, chunkRes] = await Promise.all([
      cancelPromise,
      commitPromise,
      chunkPromise,
    ]);
    expect(cancelRes).toEqual({ ok: true, value: { restoreId, cancelled: true } });
    expect(commitRes).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'restore-commit-in-progress' },
    });
    expect(chunkRes).toMatchObject({
      kind: 'transport',
      failure: { status: 404 },
    });
    expect(existsSync(join(root, '.studio', 'restore-uploads', restoreId))).toBe(false);
  });
});
