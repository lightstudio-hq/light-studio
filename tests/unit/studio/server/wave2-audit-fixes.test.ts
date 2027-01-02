/**
 * Wave 2 审计缺陷回归测试（覆盖 Studio 服务端 16 项修复）：
 * PDR-02、PDR-04、ABG-02、ABG-03、ABG-04、ABG-07、ABG-08、ABG-09、
 * ABG-10、ABG-11、ABG-14、ABG-15、AMP-02、AMP-05、AMP-06、AMP-07。
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { streamProjectBackupArchive } from '../../../../apps/studio/src/server/backup-archive.js';
import {
  BackupRestoreManager,
  DEFAULT_MAX_RESTORE_EXTRACTED_BYTES,
  MAX_RESTORE_ENTRIES,
  RESTORE_CHUNK_SIZE,
} from '../../../../apps/studio/src/server/backup-restore.js';
import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import {
  MAX_REMOTE_MCP_SESSIONS_PER_TOKEN,
  RemoteMcpSessionStore,
} from '../../../../apps/studio/src/server/mcp-sessions.js';
import { handleTimelineRestoreRoutes } from '../../../../apps/studio/src/server/timeline-restore-routes.js';
import {
  buildCredentialRecord,
  ServerAuthManager,
  type AuthCredentialRecord,
} from '../../../../apps/studio/src/server/server-auth.js';
import { ServerLifecycleMutex } from '../../../../apps/studio/src/server/server-init.js';
import { ProjectWatcher } from '../../../../apps/studio/src/server/watch.js';
import {
  createPosixReleaseLinkAdapter,
  syncReleaseToWebRoot,
  verifyReleaseDir,
} from '../../../../apps/studio/src/server/web-release.js';
import { createV2Site } from '../../skill-cli/helpers.js';
import type { McpServerInstance } from '../../../../packages/skill-cli/src/index.js';
import { FIXED_NOW, freshDir, gitCommitCount, initGitRepo, TYPICAL_FIXTURE } from './helpers.js';

const ADMIN_ORIGIN = 'https://photos.example.com';

function sha256Hex(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

function makeTarHeader(name: string, size: number, typeFlag: string): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, Math.min(100, Buffer.byteLength(name)), 'utf8');
  header.write(typeFlag === '5' ? '0000755\0' : '0000644\0', 100, 'ascii');
  header.write('0000000\0', 108, 'ascii');
  header.write('0000000\0', 116, 'ascii');
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  header.write('00000000000\0', 136, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = typeFlag.charCodeAt(0);
  header.write('ustar\0', 257, 'ascii');
  header.write('00', 263, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += header[i] ?? 0;
  }
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return header;
}

function buildTarGz(
  entries: ReadonlyArray<{
    readonly name: string;
    readonly type: 'file' | 'dir' | 'g';
    readonly data?: string | Buffer;
  }>,
): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const body =
      entry.type === 'dir'
        ? Buffer.alloc(0)
        : Buffer.isBuffer(entry.data)
          ? entry.data
          : Buffer.from(entry.data ?? '', 'utf8');
    const typeFlag = entry.type === 'dir' ? '5' : entry.type === 'g' ? 'g' : '0';
    blocks.push(makeTarHeader(entry.name, body.length, typeFlag));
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

async function writeFakeLocaleDist(
  projectRoot: string,
  locale: string,
  html: string,
): Promise<void> {
  const localeDir = join(projectRoot, 'dist', locale);
  await mkdir(localeDir, { recursive: true });
  const indexBytes = Buffer.from(html, 'utf8');
  await writeFile(join(localeDir, 'index.html'), indexBytes);
  await writeFile(
    join(localeDir, 'site-manifest.json'),
    JSON.stringify({
      pages: [{ path: 'index.html', sha256: sha256Hex(indexBytes) }],
      assets: [],
    }),
    'utf8',
  );
}

function makeFakeReq(
  remoteAddress = '127.0.0.1',
  headers: Readonly<Record<string, string>> = {},
): IncomingMessage {
  return {
    socket: { remoteAddress, encrypted: false },
    headers: { host: '127.0.0.1:4318', ...headers },
  } as unknown as IncomingMessage;
}

function extractCookie(headers: Headers): string {
  const raw = headers.get('set-cookie');
  if (raw === null) throw new Error('missing set-cookie');
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

function makeMockMcpServer(): {
  readonly server: McpServerInstance;
  boundId: string | null;
  clearedCount: number;
} {
  const state = {
    boundId: null as string | null,
    clearedCount: 0,
  };
  const server = {
    getBoundSessionId: () => state.boundId,
    clearBoundSessionId: (expected?: string) => {
      if (expected === undefined || state.boundId === expected) {
        state.boundId = null;
        state.clearedCount += 1;
      }
    },
    getProtocolVersion: () => '2025-06-18',
    syncHeaderProtocolVersion: () => {},
    handleRequest: () => Promise.resolve(null),
  } as unknown as McpServerInstance;
  return {
    server,
    get boundId() {
      return state.boundId;
    },
    set boundId(v: string | null) {
      state.boundId = v;
    },
    get clearedCount() {
      return state.clearedCount;
    },
  };
}

describe('Wave 2 Studio Server Audit Fixes', () => {
  const servers: StudioServer[] = [];
  const dirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const s of servers.splice(0)) {
      await s.close();
    }
    for (const d of dirs.splice(0)) {
      await rm(d, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('PDR-02: 单语言保持平铺布局，多语言嵌套到 <locale>/ 并生成网关 index.html，且回滚兼容旧平铺快照', async () => {
    const base = await freshDir('w2-pdr02');
    dirs.push(base);
    const projectRoot = join(base, 'project');
    const webRootSingle = join(base, 'web-single');
    const webRootMulti = join(base, 'web-multi');
    await mkdir(projectRoot, { recursive: true });
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(projectRoot, entry), { recursive: true });
    }
    await writeFakeLocaleDist(projectRoot, 'zh-CN', '<html><body>zh-home</body></html>');
    await writeFakeLocaleDist(projectRoot, 'en', '<html><body>en-home</body></html>');

    const adapter = createPosixReleaseLinkAdapter();

    // 1. 单语言保持平铺布局
    const singleRes = await syncReleaseToWebRoot({
      projectRoot,
      webRoot: webRootSingle,
      publishId: 'pub-single-1',
      locales: ['zh-CN'],
      keepReleases: 3,
      now: () => FIXED_NOW,
      linkAdapter: adapter,
    });
    expect(singleRes).toEqual({ ok: true });
    expect(existsSync(join(webRootSingle, 'current', 'site-manifest.json'))).toBe(true);
    expect(existsSync(join(webRootSingle, 'current', 'zh-CN', 'index.html'))).toBe(false);

    // 2. 多语言嵌套布局 + 网关 index.html
    const multiRes = await syncReleaseToWebRoot({
      projectRoot,
      webRoot: webRootMulti,
      publishId: 'pub-multi-1',
      locales: ['zh-CN', 'en'],
      keepReleases: 3,
      now: () => FIXED_NOW,
      linkAdapter: adapter,
    });
    expect(multiRes).toEqual({ ok: true });
    const gatewayHtml = await readFile(join(webRootMulti, 'current', 'index.html'), 'utf8');
    expect(gatewayHtml).toContain('./zh-CN/index.html');
    expect(gatewayHtml).toContain('./en/index.html');
    expect(existsSync(join(webRootMulti, 'current', 'zh-CN', 'index.html'))).toBe(true);
    expect(existsSync(join(webRootMulti, 'current', 'en', 'index.html'))).toBe(true);
    expect(existsSync(join(webRootMulti, 'current', 'site-manifest.json'))).toBe(false);

    // 3. 非法语言标签拒绝
    const badLocaleRes = await syncReleaseToWebRoot({
      projectRoot,
      webRoot: webRootMulti,
      publishId: 'pub-bad-locale',
      locales: ['zh_CN', 'en'],
      keepReleases: 3,
      now: () => FIXED_NOW,
      linkAdapter: adapter,
    });
    expect(badLocaleRes).toEqual({ ok: false, errorKind: 'precondition' });

    // 4. verifyReleaseDir 兼容回滚旧平铺主语言目录（无 primaryLocale/site-manifest.json）
    const legacyDir = join(base, 'legacy-release');
    await mkdir(join(legacyDir, 'en'), { recursive: true });
    const zhBytes = Buffer.from('<html>legacy-zh</html>', 'utf8');
    const enBytes = Buffer.from('<html>legacy-en</html>', 'utf8');
    await writeFile(join(legacyDir, 'index.html'), zhBytes);
    await writeFile(
      join(legacyDir, 'site-manifest.json'),
      JSON.stringify({ pages: [{ path: 'index.html', sha256: sha256Hex(zhBytes) }], assets: [] }),
    );
    await writeFile(join(legacyDir, 'en', 'index.html'), enBytes);
    await writeFile(
      join(legacyDir, 'en', 'site-manifest.json'),
      JSON.stringify({ pages: [{ path: 'index.html', sha256: sha256Hex(enBytes) }], assets: [] }),
    );
    expect(await verifyReleaseDir(legacyDir, ['en'], 'zh-CN', true)).toBe(true);
    expect(await verifyReleaseDir(legacyDir, ['en'], 'zh-CN', false)).toBe(false);
  });

  it('PDR-04: releases.json 损坏不抹历史、readCurrent 非 ENOENT 不误删 current、同 publishId 失败自动恢复', async () => {
    const base = await freshDir('w2-pdr04');
    dirs.push(base);
    const projectRoot = join(base, 'project');
    const webRoot = join(base, 'web');
    await mkdir(projectRoot, { recursive: true });
    await mkdir(webRoot, { recursive: true });
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(projectRoot, entry), { recursive: true });
    }
    await writeFakeLocaleDist(projectRoot, 'zh-CN', '<html>v1</html>');

    const adapter = createPosixReleaseLinkAdapter();
    const ok1 = await syncReleaseToWebRoot({
      projectRoot,
      webRoot,
      publishId: 'pub-same',
      locales: ['zh-CN'],
      keepReleases: 3,
      now: () => FIXED_NOW,
      linkAdapter: adapter,
    });
    expect(ok1).toEqual({ ok: true });

    // 1. 损坏 releases.json 时发布必须失败且不覆盖旧文件或删 current
    await writeFile(join(webRoot, 'releases.json'), '{not-json', 'utf8');
    const corruptFail = await syncReleaseToWebRoot({
      projectRoot,
      webRoot,
      publishId: 'pub-2',
      locales: ['zh-CN'],
      keepReleases: 3,
      now: () => FIXED_NOW,
      linkAdapter: adapter,
    });
    expect(corruptFail).toEqual({ ok: false, errorKind: 'env' });
    expect(await readFile(join(webRoot, 'releases.json'), 'utf8')).toBe('{not-json');
    expect(existsSync(join(webRoot, 'current', 'index.html'))).toBe(true);

    // 恢复合法 releases.json，测试同 publishId 覆盖失败时恢复旧 finalDir 且 readCurrent 报错时不删 current
    await writeFile(
      join(webRoot, 'releases.json'),
      JSON.stringify({
        version: 1,
        currentPublishId: 'pub-same',
        releases: [
          {
            publishId: 'pub-same',
            publishedAt: FIXED_NOW.toISOString(),
            locales: ['zh-CN'],
            primaryLocale: 'zh-CN',
          },
        ],
      }),
      'utf8',
    );
    await writeFakeLocaleDist(projectRoot, 'zh-CN', '<html>v2-new</html>');
    const failingAdapter = {
      readCurrent: () => Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' })),
      swapCurrent: () => Promise.reject(new Error('swap-failed')),
    };
    const swapFail = await syncReleaseToWebRoot({
      projectRoot,
      webRoot,
      publishId: 'pub-same',
      locales: ['zh-CN'],
      keepReleases: 3,
      now: () => FIXED_NOW,
      linkAdapter: failingAdapter,
    });
    expect(swapFail).toEqual({ ok: false, errorKind: 'env' });
    // 旧 finalDir 被恢复且 current 未被 unlink
    expect(await readFile(join(webRoot, 'releases', 'pub-same', 'index.html'), 'utf8')).toBe(
      '<html>v1</html>',
    );
    expect(existsSync(join(webRoot, 'current', 'index.html'))).toBe(true);
  });

  it('ABG-02 & ABG-08 & ABG-09: 并发改密拒绝旧 login 会话、隔离改密失败桶、不清空全局锁定、ino/ctime/mtimeNs 缓存失效', async () => {
    const root = await freshDir('w2-auth-fixes');
    dirs.push(root);
    const nowMs = FIXED_NOW.getTime();
    const auth = new ServerAuthManager({
      root,
      now: () => new Date(nowMs),
      authFailDelaysMs: [],
    });
    await auth.initialize();

    const setupRes = await auth.setup(makeFakeReq('127.0.0.1'), { password: 'old-password' });
    expect(setupRes.status).toBe(200);
    const cookie = String(setupRes.headers?.['set-cookie'] ?? '').split(';')[0]!;

    // ABG-02: 模拟 login 校验旧密码期间 sessionSecretHex 被并发改密轮换 -> 必须返回 401 且不写失效会话
    const authFilePath = join(root, '.studio', 'auth.json');
    const sessionsFilePath = join(root, '.studio', 'sessions.json');
    const sessionsBefore = await readFile(sessionsFilePath, 'utf8');
    const origRunSetupSerialized = (
      auth as unknown as { runSetupSerialized: <T>(fn: () => Promise<T>) => Promise<T> }
    ).runSetupSerialized.bind(auth);
    let injected = false;
    vi.spyOn(
      auth as unknown as { runSetupSerialized: <T>(fn: () => Promise<T>) => Promise<T> },
      'runSetupSerialized',
    ).mockImplementation(async <T>(fn: () => Promise<T>): Promise<T> => {
      if (!injected) {
        injected = true;
        const rotated: AuthCredentialRecord = buildCredentialRecord(
          'new-password',
          new Date(nowMs + 1000).toISOString(),
        );
        await writeFile(authFilePath, `${JSON.stringify(rotated, null, 2)}\n`, 'utf8');
      }
      return origRunSetupSerialized(fn);
    });
    const staleLogin = await auth.login(makeFakeReq('127.0.0.1'), { password: 'old-password' });
    expect(staleLogin.status).toBe(401);
    expect(await readFile(sessionsFilePath, 'utf8')).toBe(sessionsBefore);
    vi.restoreAllMocks();

    // ABG-09: 同字节长度覆盖 auth.json（新 sessionSecretHex）必须被缓存失效逻辑立刻感知
    const beforeRec = JSON.parse(await readFile(authFilePath, 'utf8')) as AuthCredentialRecord;
    const sameLenSecret = beforeRec.sessionSecretHex
      .split('')
      .map((ch) => (ch === '0' ? '1' : '0'))
      .join('');
    const replacedRec: AuthCredentialRecord = { ...beforeRec, sessionSecretHex: sameLenSecret };
    const replacedJson = `${JSON.stringify(replacedRec, null, 2)}\n`;
    expect(replacedJson.length).toBe((await readFile(authFilePath, 'utf8')).length);
    await writeFile(authFilePath, replacedJson, 'utf8');
    const loginAfterReplace = await auth.login(makeFakeReq('127.0.0.1'), {
      password: 'new-password',
    });
    expect(loginAfterReplace.status).toBe(200);
    const freshCookie = String(loginAfterReplace.headers?.['set-cookie'] ?? '').split(';')[0]!;

    // ABG-08 (a): changePassword 错密不递增 login globalBucket
    for (let i = 0; i < 4; i += 1) {
      const badPwd = await auth.changePassword(
        makeFakeReq('127.0.0.1', {
          cookie: freshCookie,
          'x-real-ip': '10.1.0.1',
          'x-forwarded-proto': 'https',
        }),
        { currentPassword: 'wrong', newPassword: 'next-password' },
      );
      expect(badPwd.status).toBe(401);
    }
    const globalState = (
      auth as unknown as { globalBucket: { failures: number; lockedUntil: number } }
    ).globalBucket;
    expect(globalState.failures).toBe(0);

    // ABG-08 (b): 登录成功只重置本 IP 桶，不清全局失败计数
    for (let i = 1; i <= 5; i += 1) {
      const r = await auth.login(
        makeFakeReq('127.0.0.1', {
          'x-real-ip': `10.2.0.${String(i)}`,
          'x-forwarded-proto': 'https',
        }),
        { password: 'wrong' },
      );
      expect(r.status).toBe(401);
    }
    expect(globalState.failures).toBe(5);
    const okLogin = await auth.login(
      makeFakeReq('127.0.0.1', {
        'x-real-ip': '10.3.0.1',
        'x-forwarded-proto': 'https',
      }),
      { password: 'new-password' },
    );
    expect(okLogin.status).toBe(200);
    expect(globalState.failures).toBe(5);

    // 确认旧 cookie 已被失效，且 sweepIpBuckets 优先保留活跃锁定项且不丢弃新 IP
    expect(await auth.authenticateRequest(makeFakeReq('127.0.0.1', { cookie }))).toBeNull();
    const ipBuckets = (
      auth as unknown as {
        ipBuckets: Map<string, { failures: number; lockedUntil: number; lastFailureAt?: number }>;
      }
    ).ipBuckets;
    ipBuckets.set('locked-ip', {
      failures: 5,
      lockedUntil: nowMs + 60_000,
      lastFailureAt: nowMs - 10_000,
    });
    for (let i = 0; i < 4096; i += 1) {
      ipBuckets.set(`unlocked-${String(i)}`, {
        failures: 1,
        lockedUntil: 0,
        lastFailureAt: nowMs - 5_000 + i,
      });
    }
    const trig = await auth.login(
      makeFakeReq('127.0.0.1', {
        'x-real-ip': '10.9.9.9',
        'x-forwarded-proto': 'https',
      }),
      { password: 'wrong' },
    );
    expect(trig.status).toBe(401);
    expect(ipBuckets.has('locked-ip')).toBe(true);
    expect(ipBuckets.has('10.9.9.9')).toBe(true);
  });

  it('ABG-03 & ABG-07 & ABG-11 & ABG-14: 恢复磁盘预算、DELETE 清理路由、元数据头计入上限、deploy-sync 提前拦截与损坏 .git 隔离重建', async () => {
    const root = await createV2Site('w2-restore-fixes');
    dirs.push(root);

    // ABG-03 (a): initRestore 磁盘空间检查纳入 maxRestoreExtractedBytes
    const tightMgr = new BackupRestoreManager({
      now: () => FIXED_NOW,
      getAvailableDiskBytes: () => Promise.resolve(512 * 1024 * 1024),
    });
    const archiveBytes = 10 * 1024 * 1024;
    const tightInit = await tightMgr.initRestore({
      root,
      hasProject: false,
      runningTaskKind: null,
      body: {
        fileName: 'backup.tar.gz',
        bytes: archiveBytes,
        totalChunks: Math.ceil(archiveBytes / RESTORE_CHUNK_SIZE),
        chunkSize: RESTORE_CHUNK_SIZE,
      },
    });
    expect(tightInit).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'insufficient-disk-space' },
    });
    expect(DEFAULT_MAX_RESTORE_EXTRACTED_BYTES).toBeGreaterThan(512 * 1024 * 1024);

    // ABG-11: runningTaskKind = 'deploy-sync' 在 initRestore 阶段即被拒绝
    const deployLockedInit = await tightMgr.initRestore({
      root,
      hasProject: false,
      runningTaskKind: 'deploy-sync',
      body: {
        fileName: 'backup.tar.gz',
        bytes: 100,
        totalChunks: 1,
        chunkSize: 100,
      },
    });
    expect(deployLockedInit).toMatchObject({ ok: false, errorKind: 'locked' });

    // 启动真实自托管服务验证 DELETE /api/backup/restore/:restoreId、ABG-07 与 ABG-14
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      backgroundDerivation: false,
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      authFailDelaysMs: [],
      getAvailableDiskBytes: () => Promise.resolve(16 * 1024 * 1024 * 1024),
    });
    servers.push(server);
    const setupRes = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: 'restore-password' }),
    });
    const cookie = extractCookie(setupRes.headers);
    const authHeaders = {
      cookie,
      origin: ADMIN_ORIGIN,
      'sec-fetch-site': 'same-origin',
    };

    // ABG-03 (b): DELETE /api/backup/restore/:restoreId 立即释放会话目录
    const initRes = (await (
      await fetch(`${server.url}/api/backup/restore/init`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'cancel-me.tar.gz',
          bytes: 128,
          totalChunks: 1,
          chunkSize: 128,
          confirmReplace: true,
        }),
      })
    ).json()) as { ok: true; value: { restoreId: string } };
    expect(initRes.ok).toBe(true);
    const cancelId = initRes.value.restoreId;
    expect(existsSync(join(root, '.studio', 'restore-uploads', cancelId))).toBe(true);
    const delRes = (await (
      await fetch(`${server.url}/api/backup/restore/${cancelId}`, {
        method: 'DELETE',
        headers: authHeaders,
      })
    ).json()) as { ok: boolean; value: { restoreId: string; cancelled: boolean } };
    expect(delRes).toEqual({ ok: true, value: { restoreId: cancelId, cancelled: true } });
    expect(existsSync(join(root, '.studio', 'restore-uploads', cancelId))).toBe(false);

    // ABG-07: 大量 `g` 元数据头不得绕过 MAX_RESTORE_ENTRIES
    const metaSpamEntries = Array.from({ length: MAX_RESTORE_ENTRIES + 5 }, (_, idx) => ({
      name: `pax-global-${String(idx)}`,
      type: 'g' as const,
      data: '',
    }));
    const metaSpamArchive = buildTarGz(metaSpamEntries);
    const spamInit = (await (
      await fetch(`${server.url}/api/backup/restore/init`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'spam.tar.gz',
          bytes: metaSpamArchive.length,
          totalChunks: 1,
          chunkSize: metaSpamArchive.length,
          confirmReplace: true,
        }),
      })
    ).json()) as { ok: true; value: { restoreId: string } };
    await fetch(`${server.url}/api/backup/restore/${spamInit.value.restoreId}/chunk/0`, {
      method: 'PUT',
      headers: { ...authHeaders, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(metaSpamArchive),
    });
    const spamCommit = (await (
      await fetch(`${server.url}/api/backup/restore/${spamInit.value.restoreId}/commit`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ confirmReplace: true }),
      })
    ).json()) as { ok: boolean; precondition?: { reason: string } };
    expect(spamCommit.ok).toBe(false);
    expect(spamCommit.precondition?.reason).toBe('archive-too-large');

    // ABG-14: 含空/损坏 `.git/` 的归档必须隔离重建有效 Git 仓
    const validProjectJson = await readFile(join(root, 'project.json'), 'utf8');
    const corruptGitArchive = buildTarGz([
      { name: 'project.json', type: 'file', data: validProjectJson },
      { name: 'content/', type: 'dir' },
      { name: '.git/', type: 'dir' },
      { name: '.git/HEAD', type: 'file', data: 'corrupted-head' },
    ]);
    const gitInitRes = (await (
      await fetch(`${server.url}/api/backup/restore/init`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'corrupt-git.tar.gz',
          bytes: corruptGitArchive.length,
          totalChunks: 1,
          chunkSize: corruptGitArchive.length,
          confirmReplace: true,
        }),
      })
    ).json()) as { ok: true; value: { restoreId: string } };
    await fetch(`${server.url}/api/backup/restore/${gitInitRes.value.restoreId}/chunk/0`, {
      method: 'PUT',
      headers: { ...authHeaders, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(corruptGitArchive),
    });
    const gitCommitRes = (await (
      await fetch(`${server.url}/api/backup/restore/${gitInitRes.value.restoreId}/commit`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ confirmReplace: true }),
      })
    ).json()) as {
      ok: boolean;
      value?: { gitRestored: boolean; initializedGit: boolean };
    };
    expect(gitCommitRes.ok).toBe(true);
    expect(gitCommitRes.value).toMatchObject({ gitRestored: false, initializedGit: true });
    expect(gitCommitCount(root)).toBeGreaterThanOrEqual(1);
  }, 45_000);

  it('ABG-04: streamProjectBackupArchive 在响应背压卡住时按 idleTimeoutMs 中止并释放 .lock', async () => {
    const root = await freshDir('w2-abg04-lock');
    dirs.push(root);
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(root, entry), { recursive: true });
    }
    await mkdir(join(root, 'assets', 'originals'), { recursive: true });
    await writeFile(join(root, 'assets', 'originals', 'big.bin'), Buffer.alloc(1024 * 1024, 0x41));

    const stalled = new PassThrough({ highWaterMark: 16 });
    let destroyed = false;
    const fakeRes = Object.assign(stalled, {
      headersSent: false,
      writeHead: () => fakeRes,
      destroy: (err?: Error) => {
        destroyed = true;
        PassThrough.prototype.destroy.call(stalled, err);
        return fakeRes;
      },
    }) as unknown as ServerResponse;

    await streamProjectBackupArchive(fakeRes, root, undefined, {
      now: () => FIXED_NOW,
      appVersion: '0.0.0-test',
      idleTimeoutMs: 40,
      totalTimeoutMs: 1_000,
    });

    expect(destroyed).toBe(true);
    expect(existsSync(join(root, '.lock'))).toBe(false);
  });

  it('ABG-10: 恢复模式（service.root === null）恢复失败后 onAfterSwap 仍重启 watcher', async () => {
    const root = await freshDir('w2-abg10');
    dirs.push(root);
    await writeFile(join(root, 'project.json'), JSON.stringify({ schemaVersion: 999 }), 'utf8');

    const startSpy = vi.spyOn(ProjectWatcher.prototype, 'start');
    const stopSpy = vi.spyOn(ProjectWatcher.prototype, 'stop');

    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      now: () => FIXED_NOW,
      authFailDelaysMs: [],
      getAvailableDiskBytes: () => Promise.resolve(16 * 1024 * 1024 * 1024),
    });
    servers.push(server);
    const setupRes = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: 'recovery-password' }),
    });
    const cookie = extractCookie(setupRes.headers);
    const authHeaders = {
      cookie,
      origin: ADMIN_ORIGIN,
      'sec-fetch-site': 'same-origin',
    };
    const statusJson = (await (
      await fetch(`${server.url}/api/auth/status`, { headers: authHeaders })
    ).json()) as { value: { projectCorrupt?: boolean } };
    expect(statusJson.value.projectCorrupt).toBe(true);

    const startCallsBeforeRestore = startSpy.mock.calls.length;
    const stopCallsBeforeRestore = stopSpy.mock.calls.length;
    const validSite = await createV2Site('w2-abg10-src');
    dirs.push(validSite);
    const validProj = await readFile(join(validSite, 'project.json'), 'utf8');
    const archive = buildTarGz([
      { name: 'project.json', type: 'file', data: validProj },
      { name: 'content/', type: 'dir' },
      { name: 'content/works/', type: 'dir' },
    ]);
    await mkdir(join(root, '.studio'), { recursive: true });
    const initRes = (await (
      await fetch(`${server.url}/api/backup/restore/init`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'recovery.tar.gz',
          bytes: archive.length,
          totalChunks: 1,
          chunkSize: archive.length,
          confirmReplace: true,
        }),
      })
    ).json()) as { ok: true; value: { restoreId: string } };
    expect(initRes.ok).toBe(true);
    await fetch(`${server.url}/api/backup/restore/${initRes.value.restoreId}/chunk/0`, {
      method: 'PUT',
      headers: { ...authHeaders, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(archive),
    });
    // 置入一个 .lock 强制 withProjectLock 返回 locked，从而稳定走入 onBeforeSwap -> locked -> onAfterSwap（service.root 仍为 null！）
    await writeFile(
      join(root, '.lock'),
      JSON.stringify({
        pid: 888_888,
        host: 'OTHER-HOST',
        startedAt: FIXED_NOW.toISOString(),
        appVersion: '0.0.0',
        mode: 'process',
      }),
      'utf8',
    );
    const commitRes = (await (
      await fetch(`${server.url}/api/backup/restore/${initRes.value.restoreId}/commit`, {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ confirmReplace: true }),
      })
    ).json()) as { ok: boolean; errorKind?: string };
    await rm(join(root, '.lock'), { force: true });

    expect(commitRes.ok).toBe(false);
    expect(commitRes.errorKind).toBe('locked');
    expect(stopSpy.mock.calls.length).toBeGreaterThan(stopCallsBeforeRestore);
    expect(startSpy.mock.calls.length).toBeGreaterThan(startCallsBeforeRestore);
    expect(startSpy.mock.calls.at(-1)?.[0]).toBe(root);
  });

  it('ABG-15: timeline/restore 传入真实还原文件列表且不调用多余 service.state()', async () => {
    const root = await createV2Site('w2-abg15');
    dirs.push(root);
    await writeFile(join(root, 'content', 'note.txt'), 'v1\n', 'utf8');
    initGitRepo(root);
    const { execFileSync } = await import('node:child_process');
    const firstCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
    await writeFile(join(root, 'content', 'note.txt'), 'v2\n', 'utf8');
    execFileSync('git', ['add', 'content/note.txt'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'update note'], { cwd: root });

    const writtenPaths: string[][] = [];
    const stateSpy = vi.fn(() => Promise.resolve({ ok: true, value: {} }));
    let responseBody: unknown = null;
    const mockResState = {
      writableEnded: false,
      destroyed: false,
      headersSent: false,
      writeHead: () => mockResState,
      end: (chunk?: string | Buffer) => {
        if (chunk !== undefined) {
          responseBody = JSON.parse(String(chunk));
        }
        mockResState.writableEnded = true;
      },
    };
    const mockRes = mockResState as unknown as ServerResponse;

    await handleTimelineRestoreRoutes({
      req: {} as IncomingMessage,
      res: mockRes,
      method: 'POST',
      pathname: '/api/timeline/restore',
      rawPathname: '/api/timeline/restore',
      url: new URL('http://127.0.0.1/api/timeline/restore'),
      runtimeMode: 'desktop',
      authMode: 'desktop-token',
      blockPreviewAssets: {} as never,
      deps: {
        token: 't',
        service: {
          root,
          appVersion: '0.0.0-test',
          bumpRevision: () => {},
          serializeWrite: <T>(fn: () => Promise<T>) => fn(),
          state: stateSpy,
          importDeps: {
            onFilesWritten: (paths: readonly string[]) => {
              writtenPaths.push([...paths]);
            },
          },
        },
        hub: { broadcast: () => {} },
      } as never,
      respondRead: async (fn) => fn(),
      respondWrite: async (fn) => fn({ commit: firstCommit, confirm: true }),
      sendHtml: () => {},
      sendJson: () => {},
      notOpen: () => ({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'not-open' },
      }),
      hasEncodedTraversal: () => false,
      describeType: (v) => typeof v,
    });

    expect((responseBody as { ok: boolean }).ok).toBe(true);
    expect(stateSpy).not.toHaveBeenCalled();
    expect(writtenPaths[0]).toContain('content/note.txt');
  });

  it('AMP-02: RemoteMcpSessionStore 限制单令牌会话上限为 8，仅淘汰同令牌旧会话并清理 ownership', () => {
    const store = new RemoteMcpSessionStore(16, 60_000, MAX_REMOTE_MCP_SESSIONS_PER_TOKEN);
    const createdA: ReturnType<typeof makeMockMcpServer>[] = [];
    const entryB = store.createSession(
      'tok-B',
      () => makeMockMcpServer().server,
      FIXED_NOW.getTime(),
    );
    for (let i = 0; i < MAX_REMOTE_MCP_SESSIONS_PER_TOKEN + 3; i += 1) {
      const mock = makeMockMcpServer();
      mock.boundId = `collab-${String(i)}`;
      store.bindCollabSession(`collab-${String(i)}`, 'tok-A');
      createdA.push(mock);
      store.createSession('tok-A', () => mock.server, FIXED_NOW.getTime() + i * 10);
    }

    // tok-B 会话未被挤掉
    expect(
      store.resolveSession('tok-B', entryB.mcpSessionId, () => makeMockMcpServer().server, 1).ok,
    ).toBe(true);
    // tok-A 最早的 3 个会话被淘汰并清理 boundSessionId 与 sessionOwnership
    expect(createdA[0]!.clearedCount).toBe(1);
    expect(store.ownsCollabSession('collab-0', 'tok-A')).toBe(false);
    expect(store.ownsCollabSession(`collab-${String(createdA.length - 1)}`, 'tok-A')).toBe(true);

    // revokeToken 同步清理 boundSessionId 与 sessionOwnership
    store.revokeToken('tok-A');
    expect(createdA[createdA.length - 1]!.clearedCount).toBe(1);
    expect(store.ownsCollabSession(`collab-${String(createdA.length - 1)}`, 'tok-A')).toBe(false);
    // 未受影响
    expect(
      store.resolveSession('tok-B', entryB.mcpSessionId, () => makeMockMcpServer().server, 1).ok,
    ).toBe(true);
  });

  it('AMP-05 & AMP-06 & AMP-07: 远程 MCP 成功鉴权清除失败计数；原型预览含 sandbox allow-scripts 且拦截超长 photo 编号', async () => {
    const root = await createV2Site('w2-amp-fixes');
    dirs.push(root);
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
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
      body: JSON.stringify({ password: 'amp-password' }),
    });
    const cookie = extractCookie(setupRes.headers);

    // AMP-05: 4 次失败 -> 1 次成功 -> 再 1 次失败仍返回 401 而非 429
    const issued = (await (
      await fetch(`${server.url}/api/mcp/tokens`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: ADMIN_ORIGIN,
        },
        body: JSON.stringify({ label: 'amp05-token' }),
      })
    ).json()) as { ok: true; value: { plaintextToken: string } };
    for (let i = 0; i < 4; i += 1) {
      const bad = await fetch(`${server.url}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer psb_mcp_${'0'.repeat(32)}`,
          origin: ADMIN_ORIGIN,
          'x-real-ip': '198.51.100.7',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'ping' }),
      });
      expect(bad.status).toBe(401);
    }
    const good = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${issued.value.plaintextToken}`,
        origin: ADMIN_ORIGIN,
        'x-real-ip': '198.51.100.7',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping' }),
    });
    expect(good.status).toBe(200);
    const badAfterSuccess = await fetch(`${server.url}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer psb_mcp_${'0'.repeat(32)}`,
        origin: ADMIN_ORIGIN,
        'x-real-ip': '198.51.100.7',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 100, method: 'ping' }),
    });
    expect(badAfterSuccess.status).toBe(401);

    // AMP-06 & AMP-07: 创建原型，检查预览 CSP 包含 sandbox allow-scripts; 以及超长/零索引 photo 编号返回 404
    const initProto = (await (
      await fetch(`${server.url}/api/ai/prototypes/init`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: ADMIN_ORIGIN,
        },
        body: JSON.stringify({
          id: 'amp-sandbox-demo',
          title: 'Sandbox Demo',
          html: '<section class="psb-block-scope"><img src="photo-1.webp" alt="x"></section>',
          css: '.psb-block-scope { color: var(--psb-ink); }',
          script: 'export function init() {}',
        }),
      })
    ).json()) as { ok: boolean };
    expect(initProto.ok).toBe(true);

    const previewRes = await fetch(`${server.url}/api/ai/prototypes/amp-sandbox-demo/preview`, {
      headers: { cookie, origin: ADMIN_ORIGIN },
    });
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get('content-security-policy')).toContain('sandbox allow-scripts;');

    for (const badAsset of [
      'photo-0.webp',
      'photo-1234567.webp',
      `photo-${'9'.repeat(400)}.webp`,
    ]) {
      const res = await fetch(
        `${server.url}/api/ai/prototypes/amp-sandbox-demo/assets/${badAsset}`,
        { headers: { cookie, origin: ADMIN_ORIGIN } },
      );
      expect(res.status, badAsset).toBe(404);
    }
  });

  it('ABG-03 (c): 并发 commitRestore 解压阶段通过生命周期互斥锁串行化', async () => {
    const root = await createV2Site('w2-abg03-mutex');
    dirs.push(root);
    const mutex = new ServerLifecycleMutex();
    let concurrent = 0;
    let maxConcurrent = 0;
    const origRun = mutex.run.bind(mutex);
    vi.spyOn(mutex, 'run').mockImplementation(async (fn) => {
      return origRun(async () => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await new Promise((resolve) => setTimeout(resolve, 25));
        try {
          return await fn();
        } finally {
          concurrent -= 1;
        }
      });
    });

    const manager = new BackupRestoreManager({
      now: () => FIXED_NOW,
      getAvailableDiskBytes: () => Promise.resolve(16 * 1024 * 1024 * 1024),
    });
    const archive = buildTarGz([
      { name: 'project.json', type: 'file', data: '{"schemaVersion":1}' },
      { name: 'content/', type: 'dir' },
    ]);
    const r1 = await manager.initRestore({
      root,
      hasProject: false,
      runningTaskKind: null,
      body: {
        fileName: 'a.tar.gz',
        bytes: archive.length,
        totalChunks: 1,
        chunkSize: archive.length,
      },
    });
    const r2 = await manager.initRestore({
      root,
      hasProject: false,
      runningTaskKind: null,
      body: {
        fileName: 'b.tar.gz',
        bytes: archive.length,
        totalChunks: 1,
        chunkSize: archive.length,
      },
    });
    expect(r1.ok && r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;

    await writeFile(
      join(root, '.studio', 'restore-uploads', r1.value.restoreId, '0.part'),
      archive,
    );
    await writeFile(
      join(root, '.studio', 'restore-uploads', r2.value.restoreId, '0.part'),
      archive,
    );

    const fakeService = {
      root: null,
      runningTaskKind: null,
      appVersion: '0.0.0-test',
    } as never;
    const fakeHub = { broadcast: () => {} } as never;

    await Promise.all([
      manager.commitRestore({
        root,
        restoreId: r1.value.restoreId,
        body: {},
        service: fakeService,
        hub: fakeHub,
        mutex,
      }),
      manager.commitRestore({
        root,
        restoreId: r2.value.restoreId,
        body: {},
        service: fakeService,
        hub: fakeHub,
        mutex,
      }),
    ]);

    expect(maxConcurrent).toBe(1);
  });
});
