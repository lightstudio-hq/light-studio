/**
 * R2-A 服务端安全路由单测（studio-http.md §8.1–§8.3 + 应用内改密）：
 * - 原片引用查询、移入回收站、恢复、彻底清理（含 HTTP 423 会话锁保护）
 * - Git 历史差异预览（非法哈希 400）与双保险正向还原（脏工作区自动快照 + checkRecommended）
 * - 桌面模式备份导出对称（/api/backup/archive 可用，/api/backup/restore/init 仍 404）
 * - 自托管模式应用内改密（桌面 404、未登录 401、旧密错误 401、成功后旧会话失效与新会话可用）
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as GitServiceModule from '../../../../packages/git-service/src/index.js';

import { handleAssetTrashRoutes } from '../../../../apps/studio/src/server/asset-trash-routes.js';
import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import { handleTimelineRestoreRoutes } from '../../../../apps/studio/src/server/timeline-restore-routes.js';
import { failureOf, StudioService } from '../../../../apps/studio/src/server/state.js';
import { EventHub, TaskRunner } from '../../../../apps/studio/src/server/tasks.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  api,
  FIXED_NOW,
  freshDir,
  gitCommitCount,
  gitHead,
  makePng,
  startServerOnV2Site,
  stopServer,
  TYPICAL_FIXTURE,
} from './helpers.js';

const gitMockControl = vi.hoisted(() => ({
  throwHeadUpdatedOnCommit: false,
}));

vi.mock('@psb/git-service', async (importOriginal) => {
  const actual = await importOriginal<typeof GitServiceModule>();
  return {
    ...actual,
    gitCommitPathsIsolated: async (...args: Parameters<typeof actual.gitCommitPathsIsolated>) => {
      if (gitMockControl.throwHeadUpdatedOnCommit) {
        gitMockControl.throwHeadUpdatedOnCommit = false;
        throw new actual.GitIsolatedCommitError(
          'git-failed',
          'simulated index refresh failure',
          '',
          {
            headUpdated: true,
            indexRefreshFailed: true,
            commitId: 'b'.repeat(40),
          },
        );
      }
      return actual.gitCommitPathsIsolated(...args);
    },
  };
});

vi.mock('../../../../packages/git-service/src/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof GitServiceModule>();
  return {
    ...actual,
    gitCommitPathsIsolated: async (...args: Parameters<typeof actual.gitCommitPathsIsolated>) => {
      if (gitMockControl.throwHeadUpdatedOnCommit) {
        gitMockControl.throwHeadUpdatedOnCommit = false;
        throw new actual.GitIsolatedCommitError(
          'git-failed',
          'simulated index refresh failure',
          '',
          {
            headUpdated: true,
            indexRefreshFailed: true,
            commitId: 'b'.repeat(40),
          },
        );
      }
      return actual.gitCommitPathsIsolated(...args);
    },
  };
});

const UNREF_ID = '01JD8Q2W3X4Y5Z6A7B8C9DA001';
const REF_ID = '01JD8Q2W3X4Y5Z6A7B8C9DA002';

function sha256Bytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function extractSessionCookie(headers: Headers): string {
  const raw = headers.get('set-cookie');
  if (raw === null) {
    throw new Error('响应缺少 Set-Cookie');
  }
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

async function seedV2Assets(root: string): Promise<{ unrefRel: string; refRel: string }> {
  const originalsDir = join(root, 'assets', 'originals');
  await mkdir(originalsDir, { recursive: true });
  const unrefBytes = makePng(8, 8, 120);
  const refBytes = makePng(10, 10, 40);
  const unrefSha = sha256Bytes(unrefBytes);
  const refSha = sha256Bytes(refBytes);
  const unrefRel = `assets/originals/${unrefSha}.png`;
  const refRel = `assets/originals/${refSha}.png`;
  await writeFile(join(root, unrefRel), unrefBytes);
  await writeFile(join(root, refRel), refBytes);

  const assets = [
    {
      id: UNREF_ID,
      sha256: unrefSha,
      originalPath: unrefRel,
      mime: 'image/png',
      width: 8,
      height: 8,
      bytes: unrefBytes.length,
      importedAt: '2026-12-01T00:00:00.000Z',
      title: 'Unreferenced Photo',
      text: { zh: '未引用照片' },
      exif: null,
      params: [],
    },
    {
      id: REF_ID,
      sha256: refSha,
      originalPath: refRel,
      mime: 'image/png',
      width: 10,
      height: 10,
      bytes: refBytes.length,
      importedAt: '2026-12-01T00:00:00.000Z',
      title: 'Referenced Photo',
      text: { zh: '已引用照片' },
      exif: null,
      params: [],
    },
  ];
  await mkdir(join(root, 'content'), { recursive: true });
  await writeFile(
    join(root, 'content', 'assets.json'),
    `${JSON.stringify(assets, null, 2)}\n`,
    'utf8',
  );

  const workId = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
  const workMarkdown = [
    '---',
    `id: ${workId}`,
    'kind: single',
    `assetId: ${REF_ID}`,
    'title: Referenced Work',
    'draft: false',
    'tags: []',
    'createdAt: 2026-12-01T00:00:00.000Z',
    '---',
    '',
  ].join('\n');
  await mkdir(join(root, 'content', 'works'), { recursive: true });
  await writeFile(join(root, 'content', 'works', `${workId}.md`), workMarkdown, 'utf8');
  return { unrefRel, refRel };
}

function writeSessionLock(root: string): Promise<void> {
  return writeFile(
    join(root, '.lock'),
    JSON.stringify({
      pid: process.pid,
      host: 'LOCAL-AI',
      startedAt: '2026-12-19T00:00:00.000Z',
      appVersion: '0.0.0-ai',
      mode: 'session',
      sessionId: 'sess-ai-1',
    }),
    'utf8',
  );
}

describe('R2-A 安全与对称路由', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) {
      await fn();
    }
  });

  it('原片回收站：引用拦截、移入回收站、恢复、严格二次确认清理与 HTTP 423 锁保护', async () => {
    const started = await startServerOnV2Site('r2a-trash', { git: false });
    cleanups.push(() => stopServer(started.server, started.root));
    const { server, root } = started;
    const opened = await api(server, 'POST', '/api/open', { body: { root } });
    expect(opened.json()).toMatchObject({ ok: true });
    const { unrefRel } = await seedV2Assets(root);

    // 被作品引用的原片：查询引用可见，且拒绝删除
    const refsRes = await api(server, 'GET', `/api/content/asset/${REF_ID}/references`);
    expect(refsRes.status).toBe(200);
    expect(refsRes.json()).toMatchObject({
      ok: true,
      value: {
        id: REF_ID,
        references: [{ kind: 'single-work', id: '01JD8Q2W3X4Y5Z6A7B8C9DW001' }],
      },
    });
    const blockedDelete = await api(server, 'POST', `/api/content/asset/${REF_ID}/delete`, {
      body: { confirm: true },
    });
    expect(blockedDelete.status).toBe(200);
    expect(blockedDelete.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'referenced' },
    });

    // 未引用原片：移入回收站 → 列表可见 → 恢复 → 再次移入 → 缺 permanent 被拒 → 彻底清理
    const deleteRes = await api(server, 'POST', `/api/content/asset/${UNREF_ID}/delete`, {
      body: { confirm: true },
    });
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.json()).toMatchObject({ ok: true, value: { id: UNREF_ID } });
    expect(existsSync(join(root, unrefRel))).toBe(false);

    const list1 = await api(server, 'GET', '/api/trash/assets');
    expect(list1.json()).toMatchObject({
      ok: true,
      value: { items: [{ id: UNREF_ID }] },
    });

    const restoreRes = await api(server, 'POST', `/api/trash/assets/${UNREF_ID}/restore`, {
      body: { confirm: true },
    });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.json()).toMatchObject({
      ok: true,
      value: { asset: { id: UNREF_ID } },
    });
    expect(existsSync(join(root, unrefRel))).toBe(true);

    const deleteAgain = await api(server, 'POST', `/api/content/asset/${UNREF_ID}/delete`, {
      body: { confirm: true },
    });
    expect(deleteAgain.json()).toMatchObject({ ok: true });

    const missingPermanent = await api(server, 'POST', `/api/trash/assets/${UNREF_ID}/purge`, {
      body: { confirm: true },
    });
    expect(missingPermanent.json()).toMatchObject({
      ok: false,
      errorKind: 'usage',
      usage: { arg: 'permanent' },
    });

    // AI session 锁持有期间写路由返回 HTTP 423
    await writeSessionLock(root);
    const locked423 = await api(server, 'POST', `/api/trash/assets/${UNREF_ID}/purge`, {
      body: { confirm: true, permanent: true },
    });
    expect(locked423.status).toBe(423);
    await rm(join(root, '.lock'), { force: true });

    const beforePurgeState = (await api(server, 'GET', '/api/state')).json() as {
      value?: { revision?: number };
    };
    const purgeOk = await api(server, 'POST', `/api/trash/assets/${UNREF_ID}/purge`, {
      body: { confirm: true, permanent: true },
    });
    expect(purgeOk.status).toBe(200);
    expect(purgeOk.json()).toMatchObject({
      ok: true,
      value: { id: UNREF_ID, removedFile: true },
    });
    const afterPurgeState = (await api(server, 'GET', '/api/state')).json() as {
      value?: { revision?: number };
    };
    if (
      typeof beforePurgeState.value?.revision === 'number' &&
      typeof afterPurgeState.value?.revision === 'number'
    ) {
      expect(afterPurgeState.value.revision).toBeGreaterThan(beforePurgeState.value.revision);
    }

    const listAfter = await api(server, 'GET', '/api/trash/assets');
    expect(listAfter.json()).toMatchObject({ ok: true, value: { items: [] } });
  });

  it('Git 历史差异与双保险正向还原：非法哈希 400、脏工作区自动快照、不改写历史且返回 checkRecommended', async () => {
    const started = await startServerOnV2Site('r2a-timeline', { git: true });
    cleanups.push(() => stopServer(started.server, started.root));
    const { server, root } = started;
    const opened = await api(server, 'POST', '/api/open', { body: { root } });
    expect(opened.json()).toMatchObject({ ok: true });

    const firstCommit = gitHead(root);
    const firstProjectJson = await readFile(join(root, 'project.json'), 'utf8');

    // 修改并提交第二个版本
    const parsedV2 = JSON.parse(firstProjectJson) as Record<string, unknown>;
    const siteObj = (parsedV2['site'] as Record<string, unknown> | undefined) ?? {};
    parsedV2['site'] = { ...siteObj, name: 'Second Version Title' };
    await writeFile(join(root, 'project.json'), `${JSON.stringify(parsedV2, null, 2)}\n`, 'utf8');
    execFileSync('git', ['add', 'project.json'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'second'], { cwd: root });
    const countBeforeRestore = gitCommitCount(root);

    // 非法提交哈希 → HTTP 400 usage
    const badHash = await api(server, 'GET', '/api/timeline/not-a-hash!/diff');
    expect(badHash.status).toBe(400);
    expect(badHash.json()).toMatchObject({ ok: false, errorKind: 'usage' });

    // 合法提交差异预览
    const diffRes = await api(server, 'GET', `/api/timeline/${gitHead(root)}/diff`);
    expect(diffRes.status).toBe(200);
    const diffJson = diffRes.json() as {
      ok: boolean;
      value: { files: string[] };
    };
    expect(diffJson.ok).toBe(true);
    expect(diffJson.value.files).toContain('project.json');

    // 制造未提交脏文件，验证双保险自动快照
    await writeFile(join(root, 'dirty-note.txt'), 'unsaved draft', 'utf8');

    // AI session 锁持有期间返回 423
    await writeSessionLock(root);
    const locked423 = await api(server, 'POST', '/api/timeline/restore', {
      body: { commit: firstCommit, confirm: true },
    });
    expect(locked423.status).toBe(423);
    await rm(join(root, '.lock'), { force: true });

    const restoreRes = await api(server, 'POST', '/api/timeline/restore', {
      body: { commit: firstCommit, confirm: true },
    });
    expect(restoreRes.status).toBe(200);
    const restoreJson = restoreRes.json() as {
      ok: boolean;
      value: {
        restoredCommitId: string;
        targetCommitId: string;
        previousCommitId: string;
        snapshotCommitId: string | null;
        checkRecommended: boolean;
      };
    };
    expect(restoreJson.ok).toBe(true);
    expect(restoreJson.value.targetCommitId).toBe(firstCommit);
    expect(restoreJson.value.snapshotCommitId).toMatch(/^[0-9a-f]{40}$/u);
    expect(restoreJson.value.checkRecommended).toBe(true);

    // 历史仅正向增长（快照提交 + 正向还原提交），绝不 rewrite
    expect(gitCommitCount(root)).toBe(countBeforeRestore + 2);
    expect(JSON.parse(await readFile(join(root, 'project.json'), 'utf8'))).toEqual(
      JSON.parse(firstProjectJson),
    );
  });

  it('desktop 模式开放 POST /api/backup/archive 导出，保持 /api/backup/restore/init 仅 server 可用', async () => {
    const started = await startServerOnV2Site('r2a-desktop-backup', { git: false });
    cleanups.push(() => stopServer(started.server, started.root));
    const { server, root } = started;
    const opened = await api(server, 'POST', '/api/open', { body: { root } });
    expect(opened.json()).toMatchObject({ ok: true });

    const archiveRes = await fetch(`${server.url}/api/backup/archive`, {
      method: 'POST',
      headers: {
        'x-psb-token': server.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ includeGit: false }),
    });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.headers.get('content-type')).toContain('gzip');
    const bytes = new Uint8Array(await archiveRes.arrayBuffer());
    expect(bytes[0]).toBe(0x1f);
    expect(bytes[1]).toBe(0x8b);

    const restoreInitRes = await api(server, 'POST', '/api/backup/restore/init', {
      body: { fileName: 'backup.tar.gz', totalBytes: 10 },
    });
    expect(restoreInitRes.status).toBe(404);

    const changePwdDesktop = await api(server, 'POST', '/api/auth/change-password', {
      body: { currentPassword: 'a', newPassword: 'b' },
    });
    expect(changePwdDesktop.status).toBe(404);
  });

  it('server 模式应用内改密：鉴权、校验旧密、写 auth.json、吊销旧会话并签发新会话', async () => {
    const root = await freshDir('r2a-change-password');
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(root, entry), { recursive: true });
    }
    const server: StudioServer = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      runtimeMode: 'server',
      authMode: 'server-session',
      authFailDelaysMs: [],
    });
    cleanups.push(async () => {
      await server.close();
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
    });

    const setup = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'old-password' }),
    });
    expect(setup.status).toBe(200);
    const sessionA = extractSessionCookie(setup.headers);

    const loginB = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'old-password' }),
    });
    expect(loginB.status).toBe(200);
    const sessionB = extractSessionCookie(loginB.headers);

    // 未登录 → 401
    const unauth = await fetch(`${server.url}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'old-password', newPassword: 'new-password' }),
    });
    expect(unauth.status).toBe(401);

    // 当前口令错误 → 401 invalid-credentials
    const wrongCurrent = await fetch(`${server.url}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionA },
      body: JSON.stringify({ currentPassword: 'wrong-password', newPassword: 'new-password' }),
    });
    expect(wrongCurrent.status).toBe(401);
    expect(await wrongCurrent.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'invalid-credentials' },
    });

    // 正常改密 → 下发新 Cookie，旧会话 A/B 全部失效，新 Cookie 立即可用
    const changed = await fetch(`${server.url}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionA },
      body: JSON.stringify({ currentPassword: 'old-password', newPassword: 'new-password' }),
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual({
      ok: true,
      value: { changed: true, authenticated: true },
    });
    const newSessionCookie = extractSessionCookie(changed.headers);

    const oldSessionA = await fetch(`${server.url}/api/state`, { headers: { cookie: sessionA } });
    expect(oldSessionA.status).toBe(401);
    const oldSessionB = await fetch(`${server.url}/api/state`, { headers: { cookie: sessionB } });
    expect(oldSessionB.status).toBe(401);
    const newSessionOk = await fetch(`${server.url}/api/state`, {
      headers: { cookie: newSessionCookie },
    });
    expect(newSessionOk.status).toBe(200);

    // 新口令可登录、旧口令失败
    const failOld = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'old-password' }),
    });
    expect(failOld.status).toBe(401);
    const okNew = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'new-password' }),
    });
    expect(okNew.status).toBe(200);
  });

  it('commits asset-trash changes cleanly so subsequent POST /api/import/apply does not hit path-dirty', async () => {
    const started = await startServerOnV2Site('r2a-trash-then-import', { git: true });
    cleanups.push(() => stopServer(started.server, started.root));
    const { server, root } = started;
    const opened = await api(server, 'POST', '/api/open', { body: { root } });
    expect(opened.json()).toMatchObject({ ok: true });
    await seedV2Assets(root);
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-m', 'seed assets'], { cwd: root });

    const del = await api(server, 'POST', `/api/content/asset/${UNREF_ID}/delete`, {
      body: { confirm: true },
    });
    expect(del.json()).toMatchObject({ ok: true });

    // Next photo import must succeed without content/assets.json being dirty
    const dropDir = await freshDir('r2a-import-drop');
    cleanups.push(() => rm(dropDir, { recursive: true, force: true }));
    const newImg = join(dropDir, 'fresh.png');
    await writeFile(newImg, makePng(12, 12, 200));
    const scanned = await api(server, 'POST', '/api/import/scan', { body: { directory: dropDir } });
    const scanBody = scanned.json() as {
      ok: boolean;
      value?: { candidates: Array<{ path: string }> };
    };
    expect(scanBody.ok).toBe(true);
    const candidatePath = scanBody.value?.candidates[0]?.path;
    expect(candidatePath).toBeTruthy();
    const applied = await api(server, 'POST', '/api/import/apply', {
      body: {
        directory: dropDir,
        files: [candidatePath],
        createWorks: false,
      },
    });
    expect(applied.json()).toMatchObject({ ok: true });
  });

  it('commits asset patch saves cleanly so subsequent POST /api/import/apply does not hit path-dirty', async () => {
    const started = await startServerOnV2Site('r2a-asset-save-then-import', { git: true });
    cleanups.push(() => stopServer(started.server, started.root));
    const { server, root } = started;
    expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
      ok: true,
    });
    await seedV2Assets(root);
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-m', 'seed assets'], { cwd: root });

    const saved = await api(server, 'POST', '/api/save', {
      body: { kind: 'asset', id: UNREF_ID, patch: { title: '重命名测试图' } },
    });
    expect(saved.json()).toMatchObject({ ok: true });

    const dropDir = await freshDir('r2a-asset-save-import-drop');
    cleanups.push(() => rm(dropDir, { recursive: true, force: true }));
    const newImg = join(dropDir, 'after-save.png');
    await writeFile(newImg, makePng(12, 12, 180));
    const scanned = await api(server, 'POST', '/api/import/scan', { body: { directory: dropDir } });
    const scanBody = scanned.json() as {
      ok: boolean;
      value?: { candidates: Array<{ path: string }> };
    };
    expect(scanBody.ok).toBe(true);
    const applied = await api(server, 'POST', '/api/import/apply', {
      body: {
        directory: dropDir,
        files: [scanBody.value?.candidates[0]?.path],
        createWorks: false,
      },
    });
    expect(applied.json()).toMatchObject({ ok: true });
  });

  it('serializes rapid concurrent asset saves without self-locking while keeping ai-session 423 active', async () => {
    const started = await startServerOnV2Site('r2a-concurrent-asset-save', { git: true });
    cleanups.push(() => stopServer(started.server, started.root));
    const { server, root } = started;
    expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
      ok: true,
    });
    await seedV2Assets(root);
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-m', 'seed assets'], { cwd: root });

    const [saveTitle, saveRating] = await Promise.all([
      api(server, 'POST', '/api/save', {
        body: { kind: 'asset', id: UNREF_ID, patch: { title: '并发标题' } },
      }),
      api(server, 'POST', '/api/save', {
        body: { kind: 'asset', id: UNREF_ID, patch: { rating: 4 } },
      }),
    ]);
    expect(saveTitle.status).toBe(200);
    expect(saveTitle.json()).toMatchObject({ ok: true });
    expect(saveRating.status).toBe(200);
    expect(saveRating.json()).toMatchObject({ ok: true });

    const assetsAfter = JSON.parse(
      await readFile(join(root, 'content', 'assets.json'), 'utf8'),
    ) as Array<{ id: string; title?: string; rating?: number }>;
    const updated = assetsAfter.find((item) => item.id === UNREF_ID);
    expect(updated?.title).toBe('并发标题');
    expect(updated?.rating).toBe(4);

    // An active ai-session lock must still reject saves immediately with 423 / locked
    await writeSessionLock(root);
    const lockedRes = await api(server, 'POST', '/api/save', {
      body: { kind: 'asset', id: UNREF_ID, patch: { rating: 5 } },
    });
    expect(lockedRes.status).toBe(423);
    expect(lockedRes.json()).toMatchObject({ ok: false, errorKind: 'locked' });
    await rm(join(root, '.lock'), { force: true });
  });

  it('C-5：unborn-HEAD 空仓库下原片移入回收站与恢复均成功，不因 unborn-head 阻断', async () => {
    const started = await startServerOnV2Site('r2a-unborn-head', { git: false });
    cleanups.push(() => stopServer(started.server, started.root));
    const { server, root } = started;
    execFileSync('git', ['init', '-q'], { cwd: root });
    expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
      ok: true,
    });
    const { unrefRel } = await seedV2Assets(root);

    const delRes = await api(server, 'POST', `/api/content/asset/${UNREF_ID}/delete`, {
      body: { confirm: true },
    });
    expect(delRes.status).toBe(200);
    expect(delRes.json()).toMatchObject({ ok: true, value: { id: UNREF_ID } });
    expect(existsSync(join(root, unrefRel))).toBe(false);

    const restoreRes = await api(server, 'POST', `/api/trash/assets/${UNREF_ID}/restore`, {
      body: { confirm: true },
    });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.json()).toMatchObject({ ok: true, value: { asset: { id: UNREF_ID } } });
    expect(existsSync(join(root, unrefRel))).toBe(true);
  });

  it('C-5：原片回收站与时间线还原均经 serializeWrite 串行化，且 headUpdated=true 部分提交不遗漏派生图清理、修订递增、抑制原片路径与广播', async () => {
    const started = await startServerOnV2Site('r2a-c5-partial-and-serialize', { git: true });
    cleanups.push(() => stopServer(started.server, started.root));
    const { root } = started;
    const { unrefRel } = await seedV2Assets(root);
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'seed assets'], { cwd: root });
    const firstCommit = gitHead(root);

    const unrefSha = sha256Bytes(await readFile(join(root, unrefRel)));
    const derivedDir = join(root, 'assets', 'public', unrefSha);
    await mkdir(derivedDir, { recursive: true });
    await writeFile(join(derivedDir, '480.webp'), 'fake-variant', 'utf8');

    const writtenBatches: string[][] = [];
    const hub = new EventHub();
    const runner = new TaskRunner(hub);
    const service = new StudioService({
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      newId: () => '01JD8Q2W3X4Y5Z6A7B8C9DC501',
      onFilesWritten: (paths) => {
        writtenBatches.push([...paths]);
      },
      runner,
      backgroundDerivation: false,
    });
    expect((await service.open(root)).ok).toBe(true);

    const serializeSpy = vi.spyOn(service, 'serializeWrite');
    const bumpSpy = vi.spyOn(service, 'bumpRevision');
    const broadcastSpy = vi.spyOn(hub, 'broadcast');

    const makeRes = () => {
      const state = {
        statusCode: 0,
        body: '',
        writableEnded: false,
        writeHead(status: number) {
          this.statusCode = status;
          return this;
        },
        end(chunk?: string | Buffer) {
          if (chunk !== undefined) {
            this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
          }
          this.writableEnded = true;
          return this;
        },
      };
      return state;
    };

    const callRoute = async (
      handler: typeof handleAssetTrashRoutes | typeof handleTimelineRestoreRoutes,
      pathname: string,
      body: unknown,
    ) => {
      const resState = makeRes();
      await handler({
        req: {} as IncomingMessage,
        res: resState as unknown as ServerResponse,
        url: new URL(`http://127.0.0.1${pathname}`),
        rawPathname: pathname,
        pathname,
        method: 'POST',
        runtimeMode: 'desktop',
        authMode: 'desktop-token',
        blockPreviewAssets: {} as never,
        deps: {
          token: 't',
          service,
          hub,
        } as never,
        hasEncodedTraversal: () => false,
        respondRead: async (fn) => {
          await fn();
        },
        respondWrite: async (fn) => {
          await fn(body);
        },
        sendHtml: () => {},
        sendJson: () => {},
        notOpen: () =>
          failureOf({ errorKind: 'precondition', precondition: { reason: 'not-a-project' } }),
        describeType: (v) => typeof v,
      });
      return JSON.parse(resState.body) as Record<string, unknown>;
    };

    // 1. delete 遇 headUpdated=true：清理未共享派生图目录、提前抑制 originalPath、递增 revision 并广播 asset.deleted
    gitMockControl.throwHeadUpdatedOnCommit = true;
    const delEnvelope = await callRoute(
      handleAssetTrashRoutes,
      `/api/content/asset/${UNREF_ID}/delete`,
      { confirm: true },
    );
    expect(delEnvelope).toMatchObject({ ok: false, errorKind: 'env' });
    expect(serializeSpy).toHaveBeenCalledTimes(1);
    expect(existsSync(derivedDir)).toBe(false);
    expect(writtenBatches.at(-1)).toContain(unrefRel);
    expect(writtenBatches.at(-1)).toContain('content/assets.json');
    expect(bumpSpy).toHaveBeenCalledTimes(1);
    expect(broadcastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'state.changed', reason: 'asset.deleted', id: UNREF_ID }),
    );

    // 2. restore 遇 headUpdated=true：提前抑制 originalPath、递增 revision 并广播 asset.restored
    gitMockControl.throwHeadUpdatedOnCommit = true;
    const restoreEnvelope = await callRoute(
      handleAssetTrashRoutes,
      `/api/trash/assets/${UNREF_ID}/restore`,
      { confirm: true },
    );
    expect(restoreEnvelope).toMatchObject({ ok: false, errorKind: 'env' });
    expect(serializeSpy).toHaveBeenCalledTimes(2);
    expect(writtenBatches.at(-1)).toContain(unrefRel);
    expect(bumpSpy).toHaveBeenCalledTimes(2);
    expect(broadcastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'state.changed', reason: 'asset.restored', id: UNREF_ID }),
    );

    // 3. purge 同样经 serializeWrite 串行化
    await callRoute(handleAssetTrashRoutes, `/api/content/asset/${UNREF_ID}/delete`, {
      confirm: true,
    });
    const purgeEnvelope = await callRoute(
      handleAssetTrashRoutes,
      `/api/trash/assets/${UNREF_ID}/purge`,
      { confirm: true, permanent: true },
    );
    expect(purgeEnvelope).toMatchObject({ ok: true, value: { id: UNREF_ID, removedFile: true } });
    expect(serializeSpy).toHaveBeenCalledTimes(4);

    // 4. POST /api/timeline/restore 同样经 serializeWrite 串行化
    const timelineEnvelope = await callRoute(handleTimelineRestoreRoutes, '/api/timeline/restore', {
      commit: firstCommit,
      confirm: true,
    });
    expect(timelineEnvelope).toMatchObject({
      ok: true,
      value: { targetCommitId: firstCommit },
    });
    expect(serializeSpy).toHaveBeenCalledTimes(5);
  });
});
