/**
 * 阶段 3-2 自托管模式测试 ③：`PSB_WEB_ROOT` 三段式原子目录切换、保留最近 K=3 版、
 * 瞬间一键回退（`POST /api/publish/rollback`）、纯 JS ustar/gzip 完整项目流式归档
 * （`POST /api/backup/archive`）与 `deploy/` 一键部署套包静态核查（ADR-0097 / D-292）。
 */

import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import {
  MAX_USTAR_OCTAL_SIZE,
  buildTarEntryHeaders,
  parseTarArchive,
} from '../../../../apps/studio/src/server/backup-archive.js';
import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import {
  createPosixReleaseLinkAdapter,
  type ReleaseLinkFsOps,
} from '../../../../apps/studio/src/server/web-release.js';
import { BUILTIN_TEMPLATES, FIXED_NOW, freshDir, initGitRepo, TYPICAL_FIXTURE } from './helpers.js';

const ADMIN_ORIGIN = 'https://photos.example.com';

async function openCookieSse(
  url: string,
  cookie: string,
): Promise<{
  next(
    accept: (event: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  events(): readonly Record<string, unknown>[];
  close(): Promise<void>;
}> {
  const response = await fetch(`${url}/api/events`, {
    headers: { cookie, origin: ADMIN_ORIGIN },
  });
  if (response.status !== 200 || response.body === null) {
    throw new Error(`SSE 连接失败：${String(response.status)}`);
  }
  const reader = response.body.getReader();
  const buffered: Record<string, unknown>[] = [];
  const waiters: Array<{
    accept: (ev: Record<string, unknown>) => boolean;
    resolve: (ev: Record<string, unknown>) => void;
    timer: NodeJS.Timeout;
  }> = [];

  void (async () => {
    const decoder = new TextDecoder();
    let trailing = '';
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        trailing += decoder.decode(chunk.value, { stream: true });
        for (;;) {
          const boundary = trailing.indexOf('\n\n');
          if (boundary < 0) break;
          const frame = trailing.slice(0, boundary);
          trailing = trailing.slice(boundary + 2);
          const dataLine = frame.split('\n').find((line) => line.startsWith('data: '));
          if (dataLine === undefined) continue;
          const parsed = JSON.parse(dataLine.slice('data: '.length)) as Record<string, unknown>;
          const idx = waiters.findIndex((w) => w.accept(parsed));
          if (idx >= 0) {
            const w = waiters.splice(idx, 1)[0];
            if (w !== undefined) {
              clearTimeout(w.timer);
              w.resolve(parsed);
            }
          } else {
            buffered.push(parsed);
          }
        }
      }
    } catch {
      // ignore stream abort on close
    }
  })();

  return {
    next(accept, timeoutMs = 60_000) {
      const idx = buffered.findIndex(accept);
      if (idx >= 0) {
        return Promise.resolve(buffered.splice(idx, 1)[0]!);
      }
      return new Promise((resolvePromise, rejectPromise) => {
        const timer = setTimeout(() => {
          rejectPromise(new Error('等待 SSE 事件超时'));
        }, timeoutMs);
        timer.unref();
        waiters.push({ accept, resolve: resolvePromise, timer });
      });
    },
    events: () => buffered,
    close: async () => {
      await reader.cancel().catch(() => undefined);
    },
  };
}

describe('自托管模式 ③：POSIX 原子目录切换、K=3 回退、流式归档与 deploy 套包', () => {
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

  it('createPosixReleaseLinkAdapter 严格先 symlink 后 rename 原子替换，绝不预先删 current', async () => {
    const calls: Array<{ op: string; args: string[] }> = [];
    const links = new Map<string, string>();
    const mockOps: ReleaseLinkFsOps = {
      symlink(target, linkPath, type) {
        calls.push({ op: 'symlink', args: [target, linkPath, type ?? ''] });
        links.set(linkPath, target);
        return Promise.resolve();
      },
      rename(oldPath, newPath) {
        calls.push({ op: 'rename', args: [oldPath, newPath] });
        const target = links.get(oldPath);
        if (target === undefined) {
          return Promise.reject(new Error('ENOENT'));
        }
        links.delete(oldPath);
        links.set(newPath, target);
        return Promise.resolve();
      },
      unlink(path) {
        calls.push({ op: 'unlink', args: [path] });
        links.delete(path);
        return Promise.resolve();
      },
      readlink(path) {
        const val = links.get(path);
        if (val === undefined) {
          const err = new Error('ENOENT') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          return Promise.reject(err);
        }
        return Promise.resolve(val);
      },
    };

    const adapter = createPosixReleaseLinkAdapter(mockOps);
    const fakeWebRoot = join('srv', 'psb', 'web');
    await adapter.swapCurrent(fakeWebRoot, 'releases/pub-1');
    await adapter.swapCurrent(fakeWebRoot, 'releases/pub-2');

    expect(calls.map((c) => c.op)).toEqual(['symlink', 'rename', 'symlink', 'rename']);
    expect(calls[0]?.args[0]).toBe('releases/pub-1');
    expect(calls[1]?.args[1]).toBe(join(fakeWebRoot, 'current'));
    expect(await adapter.readCurrent(fakeWebRoot)).toBe('releases/pub-2');

    // rename 失败时自动清理临时软链接，不破坏已有 current
    const failingOps: ReleaseLinkFsOps = {
      ...mockOps,
      rename(oldPath, newPath) {
        calls.push({ op: 'rename-fail', args: [oldPath, newPath] });
        return Promise.reject(new Error('EXDEV'));
      },
    };
    const failingAdapter = createPosixReleaseLinkAdapter(failingOps);
    await expect(failingAdapter.swapCurrent(fakeWebRoot, 'releases/pub-3')).rejects.toThrow(
      'EXDEV',
    );
    expect(calls.at(-1)?.op).toBe('unlink');
    expect(links.get(join(fakeWebRoot, 'current'))).toBe('releases/pub-2');
  });

  it('PSB_WEB_ROOT 三段式原子发布、保留最近 K=3 版与 POST /api/publish/rollback 瞬间回退', async () => {
    const base = await freshDir('web-root-publish');
    dirs.push(base);
    const root = join(base, 'project');
    const webRoot = join(base, 'web');
    await mkdir(root, { recursive: true });
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(root, entry), { recursive: true });
    }

    let idSeq = 0;
    let clockMs = FIXED_NOW.getTime();
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      webRoot,
      keepReleases: 3,
      now: () => new Date(clockMs),
      newId: () => {
        idSeq += 1;
        return `01JD8Q2W3X4Y5Z6A7B8C9DR${String(idSeq).padStart(3, '0')}`.slice(0, 26);
      },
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
      body: JSON.stringify({ password: 'publish-password' }),
    });
    const rawCookie = setupRes.headers.get('set-cookie') ?? '';
    const cookie = rawCookie.slice(0, rawCookie.indexOf(';'));

    const sse = await openCookieSse(server.url, cookie);
    const publishIds: string[] = [];
    try {
      for (let round = 1; round <= 4; round += 1) {
        clockMs += 10_000;
        const pubRes = await fetch(`${server.url}/api/publish`, {
          method: 'POST',
          headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
        expect(pubRes.status).toBe(202);
        const taskId = ((await pubRes.json()) as { value: { taskId: string } }).value.taskId;
        const done = await sse.next((ev) => ev['type'] === 'task.done' && ev['taskId'] === taskId);
        expect(done['ok']).toBe(true);
        const recRes = await fetch(`${server.url}/api/publish-record`, {
          headers: { cookie, origin: ADMIN_ORIGIN },
        });
        const recJson = (await recRes.json()) as { value: { publishId: string } };
        publishIds.push(recJson.value.publishId);
      }
      expect(sse.events().some((ev) => ev['type'] === 'preview.ready')).toBe(false);
    } finally {
      await sse.close();
    }

    expect(publishIds).toHaveLength(4);
    const [p1, p2, p3, p4] = publishIds as [string, string, string, string];

    // 仅保留最近 K=3 版，最老版本 p1 已被清理；多语言站点采用 `<locale>/` 嵌套 + 根网关 `index.html`
    const releaseDirs = (await readdir(join(webRoot, 'releases'))).sort();
    expect(releaseDirs).toEqual([p2, p3, p4].sort());
    expect(existsSync(join(webRoot, 'current', 'index.html'))).toBe(true);
    expect(existsSync(join(webRoot, 'current', 'zh-CN', 'index.html'))).toBe(true);
    expect(existsSync(join(webRoot, 'current', 'en', 'index.html'))).toBe(true);
    expect(existsSync(join(webRoot, 'current', 'site-manifest.json'))).toBe(false);
    const gatewayHtml = await readFile(join(webRoot, 'current', 'index.html'), 'utf8');
    expect(gatewayHtml).toContain('./zh-CN/index.html');
    expect(gatewayHtml).toContain('./en/index.html');

    const indexBefore = JSON.parse(await readFile(join(webRoot, 'releases.json'), 'utf8')) as {
      currentPublishId: string;
      releases: Array<{ publishId: string }>;
    };
    expect(indexBefore.currentPublishId).toBe(p4);
    expect(indexBefore.releases.map((r) => r.publishId)).toEqual([p2, p3, p4]);

    // GET /api/publish/releases 在首次回退前即返回 K=3 历史版本清单
    const releasesBefore = await fetch(`${server.url}/api/publish/releases`, {
      headers: { cookie, origin: ADMIN_ORIGIN },
    });
    expect(releasesBefore.status).toBe(200);
    const releasesBeforeJson = (await releasesBefore.json()) as {
      ok: boolean;
      value: {
        configured: boolean;
        currentPublishId: string | null;
        releases: Array<{ publishId: string }>;
      };
    };
    expect(releasesBeforeJson.ok).toBe(true);
    expect(releasesBeforeJson.value.configured).toBe(true);
    expect(releasesBeforeJson.value.currentPublishId).toBe(p4);
    expect(releasesBeforeJson.value.releases.map((r) => r.publishId)).toEqual([p2, p3, p4]);

    // 省略 targetPublishId 回退上一保留版本（p4 -> p3）
    const rb1 = (await (
      await fetch(`${server.url}/api/publish/rollback`, {
        method: 'POST',
        headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as {
      ok: boolean;
      value: {
        publishId: string;
        previousPublishId: string | null;
        retainedReleases: string[];
      };
    };
    expect(rb1.ok).toBe(true);
    expect(rb1.value.publishId).toBe(p3);
    expect(rb1.value.previousPublishId).toBe(p4);
    expect(rb1.value.retainedReleases).toEqual([p2, p3, p4]);

    // 显式指定 targetPublishId 回退到 p2
    const rb2 = (await (
      await fetch(`${server.url}/api/publish/rollback`, {
        method: 'POST',
        headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ targetPublishId: p2 }),
      })
    ).json()) as { ok: boolean; value: { publishId: string; previousPublishId: string | null } };
    expect(rb2.ok).toBe(true);
    expect(rb2.value.publishId).toBe(p2);
    expect(rb2.value.previousPublishId).toBe(p3);

    const releasesAfter = (await (
      await fetch(`${server.url}/api/publish/releases`, {
        headers: { cookie, origin: ADMIN_ORIGIN },
      })
    ).json()) as {
      ok: boolean;
      value: { currentPublishId: string | null; releases: Array<{ publishId: string }> };
    };
    expect(releasesAfter.ok).toBe(true);
    expect(releasesAfter.value.currentPublishId).toBe(p2);
    expect(releasesAfter.value.releases.map((r) => r.publishId)).toEqual([p2, p3, p4]);

    // 桌面模式下 GET /api/publish/releases 返回 404
    const desktopRoot = await freshDir('desktop-releases-404');
    dirs.push(desktopRoot);
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(desktopRoot, entry), { recursive: true });
    }
    const desktopServer = await createStudioServer({
      root: desktopRoot,
      appVersion: '0.0.0-test',
      runtimeMode: 'desktop',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
    });
    servers.push(desktopServer);
    const desktopReleasesRes = await fetch(`${desktopServer.url}/api/publish/releases`, {
      headers: { 'x-psb-token': desktopServer.token },
    });
    expect(desktopReleasesRes.status).toBe(404);

    // 已被清理的 p1 回退被拒绝
    const rbPruned = (await (
      await fetch(`${server.url}/api/publish/rollback`, {
        method: 'POST',
        headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ targetPublishId: p1 }),
      })
    ).json()) as { ok: boolean; precondition?: { reason: string } };
    expect(rbPruned.ok).toBe(false);
    expect(rbPruned.precondition?.reason).toBe('release-not-found');

    // 损坏版本 p4 拒绝切换（不影响当前 p2）
    await rm(join(webRoot, 'releases', p4, 'index.html'));
    const rbCorrupt = (await (
      await fetch(`${server.url}/api/publish/rollback`, {
        method: 'POST',
        headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ targetPublishId: p4 }),
      })
    ).json()) as { ok: boolean; precondition?: { reason: string } };
    expect(rbCorrupt.ok).toBe(false);
    expect(rbCorrupt.precondition?.reason).toBe('release-corrupt');

    // C-7：releases.json 损坏时 GET /api/publish/releases 返回结构化 env 信封，不逃逸为 internal
    await writeFile(join(webRoot, 'releases.json'), '{corrupt-releases-json', 'utf8');
    const corruptReleasesRes = await fetch(`${server.url}/api/publish/releases`, {
      headers: { cookie, origin: ADMIN_ORIGIN },
    });
    expect(corruptReleasesRes.status).toBe(200);
    const corruptReleasesJson = (await corruptReleasesRes.json()) as {
      ok: boolean;
      errorKind?: string;
      params?: { reason?: string };
    };
    expect(corruptReleasesJson).toMatchObject({
      ok: false,
      errorKind: 'env',
      params: { reason: 'io-error' },
    });
  });

  it('POST /api/backup/archive 流式 .tar.gz 打包（白名单精准包含，排除运行态与锁冲突）', async () => {
    const root = await freshDir('backup-archive');
    dirs.push(root);
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(root, entry), { recursive: true });
    }
    // 补充 blocks/（含超长路径与中文文件名以校验 PAX 扩展头）、compositions/、migrations/、
    // .agents/、.gitignore/.gitattributes/AGENTS.md 与运行态排除目录（dist/、exports/）
    await mkdir(join(root, 'blocks', 'custom-hero', '1.0.0'), { recursive: true });
    await writeFile(
      join(root, 'blocks', 'custom-hero', '1.0.0', 'block.json'),
      '{"id":"custom-hero","version":"1.0.0"}\n',
      'utf8',
    );
    await mkdir(join(root, 'compositions'), { recursive: true });
    await writeFile(
      join(root, 'compositions', '01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json'),
      '{"schemaVersion":1,"id":"comp-custom"}\n',
      'utf8',
    );
    await mkdir(join(root, 'migrations', 'mig-01'), { recursive: true });
    await writeFile(
      join(root, 'migrations', 'mig-01', 'manifest.json'),
      '{"id":"mig-01","status":"done"}\n',
      'utf8',
    );
    await mkdir(join(root, '.agents', '_shared'), { recursive: true });
    await writeFile(join(root, '.agents', '_shared', 'version.json'), '{"version":1}\n', 'utf8');
    await writeFile(join(root, '.gitignore'), '.studio/\ndist/\n', 'utf8');
    await writeFile(join(root, '.gitattributes'), '* text=auto eol=lf\n', 'utf8');
    await writeFile(join(root, 'AGENTS.md'), '# Site Agents\n', 'utf8');
    const longBlockDir = join(
      root,
      'blocks',
      'very-long-custom-block-namespace-segment-for-pax-ustar-verification',
      '1.0.0-alpha.1',
    );
    await mkdir(longBlockDir, { recursive: true });
    await writeFile(join(longBlockDir, '样式说明-extra-long-filename.css'), 'body{}\n', 'utf8');
    await mkdir(join(root, 'dist', 'zh-CN'), { recursive: true });
    await writeFile(join(root, 'dist', 'zh-CN', 'index.html'), '<html>dist</html>', 'utf8');
    await mkdir(join(root, 'exports'), { recursive: true });
    await writeFile(join(root, 'exports', 'old.zip'), 'zip-bytes', 'utf8');
    initGitRepo(root);

    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      now: () => FIXED_NOW,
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
      body: JSON.stringify({ password: 'backup-password' }),
    });
    const rawCookie = setupRes.headers.get('set-cookie') ?? '';
    const cookie = rawCookie.slice(0, rawCookie.indexOf(';'));

    // 1. 完整流式归档（含 .git）
    const archiveRes = await fetch(`${server.url}/api/backup/archive`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.headers.get('content-type')).toBe('application/gzip');
    const disposition = archiveRes.headers.get('content-disposition') ?? '';
    expect(disposition).toMatch(/attachment; filename="psb-project-backup-\d{8}-\d{6}\.tar\.gz"/);

    const gzBuf = Buffer.from(await archiveRes.arrayBuffer());
    const tarBuf = gunzipSync(gzBuf);
    const entries = parseTarArchive(tarBuf);
    const paths = entries.map((e) => e.path);

    // 必须包含 project.json、.gitignore/.gitattributes/AGENTS.md、content/、assets/originals/、
    // .git/、blocks/、compositions/、migrations/、.agents/
    expect(paths).toContain('project.json');
    expect(paths).toContain('.gitignore');
    expect(paths).toContain('.gitattributes');
    expect(paths).toContain('AGENTS.md');
    expect(paths.some((p) => p.startsWith('content/'))).toBe(true);
    expect(paths.some((p) => p.startsWith('assets/originals/'))).toBe(true);
    expect(paths.some((p) => p.startsWith('.git/'))).toBe(true);
    expect(paths).toContain('blocks/custom-hero/1.0.0/block.json');
    expect(paths).toContain('compositions/01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json');
    expect(paths).toContain('migrations/mig-01/manifest.json');
    expect(paths).toContain('.agents/_shared/version.json');
    expect(paths).toContain(
      'blocks/very-long-custom-block-namespace-segment-for-pax-ustar-verification/1.0.0-alpha.1/样式说明-extra-long-filename.css',
    );

    // 校验文件内容逐字节一致
    const archivedProjectJson = entries.find((e) => e.path === 'project.json')?.data;
    expect(archivedProjectJson).toEqual(await readFile(join(root, 'project.json')));
    const archivedCompJson = entries.find(
      (e) => e.path === 'compositions/01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json',
    )?.data;
    expect(archivedCompJson).toEqual(
      await readFile(join(root, 'compositions', '01JD8Q2W3X4Y5Z6A7B8C9DCOMP.json')),
    );

    // 严格排除 .studio/、.lock、dist/、exports/、assets/public/
    expect(paths.some((p) => p.startsWith('.studio'))).toBe(false);
    expect(paths.some((p) => p.startsWith('dist'))).toBe(false);
    expect(paths.some((p) => p.startsWith('exports'))).toBe(false);
    expect(paths.some((p) => p.startsWith('assets/public'))).toBe(false);
    expect(paths).not.toContain('.lock');

    // 不在服务器项目目录写多余备份文件
    expect((await readdir(join(root, 'exports'))).length).toBe(1);

    // 2. includeGit: false 排除 .git/
    const noGitRes = await fetch(`${server.url}/api/backup/archive`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ includeGit: false }),
    });
    const noGitEntries = parseTarArchive(gunzipSync(Buffer.from(await noGitRes.arrayBuffer())));
    expect(noGitEntries.some((e) => e.path.startsWith('.git/'))).toBe(false);
    expect(noGitEntries.some((e) => e.path === 'project.json')).toBe(true);

    // 3. `.lock` 被占用时拒绝打包并返回 locked
    const lockFile = join(root, '.lock');
    await writeFile(
      lockFile,
      JSON.stringify({
        pid: 777_777,
        host: 'OTHER-HOST',
        startedAt: FIXED_NOW.toISOString(),
        appVersion: '0.0.0',
        mode: 'process',
      }),
      'utf8',
    );
    const lockedRes = await fetch(`${server.url}/api/backup/archive`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(lockedRes.status).toBe(200);
    expect(await lockedRes.json()).toMatchObject({ ok: false, errorKind: 'locked' });
    await rm(lockFile, { force: true });

    // ≥ 8 GiB 文件自动输出 PAX size 扩展头且 ustar size 归零不抛溢出（AUD-166）
    const hugeHeaders = buildTarEntryHeaders(
      {
        archivePath: 'assets/originals/huge-video.mov',
        type: 'file',
        size: MAX_USTAR_OCTAL_SIZE + 1,
        mtimeSec: 1_700_000_000,
      },
      1,
    );
    expect(hugeHeaders.byteLength).toBe(1536);
    expect(String.fromCharCode(hugeHeaders[156] ?? 0)).toBe('x');
    expect(hugeHeaders.subarray(512, 1024).toString('utf8')).toContain(
      `size=${String(MAX_USTAR_OCTAL_SIZE + 1)}\n`,
    );
    expect(hugeHeaders.subarray(1024 + 124, 1024 + 135).toString('ascii')).toBe('00000000000');
  });

  it('deploy/ 一键部署套包文件齐全且与 111 规格一致', async () => {
    const deployDir = join(process.cwd(), 'deploy');
    const dockerfile = await readFile(join(deployDir, 'Dockerfile'), 'utf8');
    const compose = await readFile(join(deployDir, 'docker-compose.yml'), 'utf8');
    const nginx = await readFile(join(deployDir, 'nginx.conf'), 'utf8');
    const caddy = await readFile(join(deployDir, 'Caddyfile.example'), 'utf8');
    const envExample = await readFile(join(deployDir, '.env.example'), 'utf8');
    const readme = await readFile(join(deployDir, 'README.md'), 'utf8');

    expect(dockerfile).toContain('FROM node:24-slim');
    expect(dockerfile).toContain('PSB_UI_BASE=/admin/');
    expect(dockerfile).toContain('PSB_KEEP_RELEASES=3');
    expect(dockerfile).toContain('PSB_MAX_UPLOAD_FILE_BYTES=104857600');

    expect(compose).toContain('light-studio:');
    expect(compose).toContain('psb_web:/srv/psb/web:ro');
    expect(compose).toContain('127.0.0.1:4318:4318');
    expect(compose).toContain('nginx:1.27-alpine');

    expect(nginx).toContain('root /srv/psb/web/current;');
    expect(nginx).toContain('location ^~ /admin/');
    expect(nginx).toContain('proxy_pass http://light-studio:4318;');
    expect(nginx).toContain('proxy_request_buffering off;');
    expect(nginx).toContain('location = /api/events');
    expect(nginx).toContain('proxy_buffering off;');

    expect(caddy).toContain('reverse_proxy light-studio:4318');
    expect(caddy).toContain('flush_interval -1');

    expect(envExample).toContain('PSB_UI_BASE=/admin/');
    expect(envExample).toContain('PSB_KEEP_RELEASES=3');
    expect(envExample).toContain('PSB_MAX_UPLOAD_FILE_BYTES=104857600');

    expect(readme).toContain('server-password.mjs');
    expect(readme).toContain('/api/publish/rollback');
    expect(readme).toContain('/api/backup/archive');
  });
});
