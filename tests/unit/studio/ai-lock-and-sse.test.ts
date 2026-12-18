/**
 * Track 1A 单元测试：Studio 服务端 HTTP 423 守卫、`/api/collab/*` 端点与 SSE 协同/文件监听事件。
 */

import { existsSync } from 'node:fs';
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DEFAULT_AI_FOCUS_MAX_AGE_MS,
  lockFilePath,
  readAiFocus,
  writeAiFocus,
} from '../../../packages/project-io/src/index.js';
import {
  SseReader,
  api,
  gitCommitCount,
  gitHead,
  startServerOnV2Site,
  stopServer,
  type StudioServer,
} from './server/helpers.js';

const V2_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0000';

async function put(
  server: StudioServer,
  path: string,
  body: unknown,
): Promise<{ status: number; json: () => unknown }> {
  const res = await fetch(`${server.url}${path}`, {
    method: 'PUT',
    headers: {
      'x-psb-token': server.token,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    json: () => JSON.parse(text) as unknown,
  };
}

describe('Studio HTTP 423 写锁守卫与路由放行规则', () => {
  let server: StudioServer;
  let root: string;

  beforeAll(async () => {
    const started = await startServerOnV2Site('ai-lock-423-guard', { git: true });
    server = started.server;
    root = started.root;
    const opened = await api(server, 'POST', '/api/open', { body: { root } });
    expect(opened.status).toBe(200);
    expect((opened.json() as { ok: boolean }).ok).toBe(true);
  });

  afterAll(async () => {
    await stopServer(server, root);
  });

  it('mode === "session" 时拦截人工 POST/PUT 写路由返回 HTTP 423，且放行只读 POST 与协同前缀', async () => {
    const sessionLock = {
      pid: process.pid,
      host: 'LOCAL-AI',
      startedAt: '2026-12-18T08:00:00.000Z',
      appVersion: '0.0.0-test',
      mode: 'session',
      sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS101',
      clientName: 'codex',
      task: 'edit-gallery',
    };
    await writeFile(lockFilePath(root), `${JSON.stringify(sessionLock, null, 2)}\n`, 'utf8');

    const projectBefore = await readFile(join(root, 'project.json'), 'utf8');
    try {
      // 1. 人工写路由（POST /api/save、POST /api/content/collection、PUT /api/...）必须 HTTP 423
      const saveBlocked = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: { site: { name: '不该写入的名称' } },
        },
      });
      expect(saveBlocked.status).toBe(423);
      expect(saveBlocked.json()).toMatchObject({
        ok: false,
        errorKind: 'locked',
        lockReadable: true,
        lock: {
          pid: process.pid,
          mode: 'session',
          sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS101',
        },
      });
      expect(await readFile(join(root, 'project.json'), 'utf8')).toBe(projectBefore);

      const createColBlocked = await api(server, 'POST', '/api/content/collection', {
        body: { name: '不应创建' },
      });
      expect(createColBlocked.status).toBe(423);

      const putBlocked = await put(server, '/api/save', {
        kind: 'project',
        id: 'project.json',
        patch: {},
      });
      expect(putBlocked.status).toBe(423);

      // 2. 排除列表里的只读 POST 与协作接口必须放行（绝不返回 423）
      const checkRes = await api(server, 'POST', '/api/check', { body: { level: 'save' } });
      expect(checkRes.status).toBe(200);

      const digestsRes = await api(
        server,
        'POST',
        `/api/content/page/${V2_PAGE_ID}/fallback-digests`,
        { body: { locale: 'zh' } },
      );
      expect(digestsRes.status).toBe(200);

      const collabFocusRes = await api(server, 'POST', '/api/collab/focus', {
        body: { targetKind: 'page', pageId: V2_PAGE_ID, label: '导出测试页' },
      });
      expect(collabFocusRes.status).toBe(200);

      const preflightRes = await api(server, 'POST', '/api/deploy/preflight', { body: {} });
      expect(preflightRes.status).not.toBe(423);

      const planRes = await api(server, 'POST', '/api/deploy/plan', { body: {} });
      expect(planRes.status).not.toBe(423);
    } finally {
      await rm(lockFilePath(root), { force: true });
    }
  });

  it('旧版 mode === "process" 与不可解析 .lock 放行给 routes.ts 走原有 HTTP 200 errorKind: locked', async () => {
    await writeFile(
      lockFilePath(root),
      JSON.stringify({
        pid: 999_999,
        host: 'LEGACY-HOST',
        startedAt: '2026-12-18T08:00:00.000Z',
        appVersion: '0.0.0-test',
        mode: 'process',
      }),
      'utf8',
    );
    try {
      const processLockRes = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: { settings: { params: { enabled: false } } },
        },
      });
      expect(processLockRes.status).toBe(200);
      expect(processLockRes.json()).toMatchObject({
        ok: false,
        errorKind: 'locked',
        lock: { pid: 999_999, mode: 'process' },
      });
    } finally {
      await rm(lockFilePath(root), { force: true });
    }

    await writeFile(lockFilePath(root), '{ corrupted-lock', 'utf8');
    try {
      const corruptLockRes = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: { settings: { params: { enabled: false } } },
        },
      });
      expect(corruptLockRes.status).toBe(200);
      expect(corruptLockRes.json()).toMatchObject({
        ok: false,
        errorKind: 'locked',
      });
    } finally {
      await rm(lockFilePath(root), { force: true });
    }
  });
});

describe('/api/collab/* 状态、焦点、安全解锁与 SSE 协同事件', () => {
  let server: StudioServer;
  let root: string;

  beforeAll(async () => {
    const started = await startServerOnV2Site('ai-collab-endpoints', { git: true });
    server = started.server;
    root = started.root;
    const opened = await api(server, 'POST', '/api/open', { body: { root } });
    expect((opened.json() as { ok: boolean }).ok).toBe(true);
  });

  afterAll(async () => {
    await stopServer(server, root);
  });

  it('/api/collab/focus 写入 .studio/ai-focus.json，/api/collab/status 准确反映 lock 与 focusStale', async () => {
    const focusRes = await api(server, 'POST', '/api/collab/focus', {
      body: {
        targetKind: 'block',
        pageId: V2_PAGE_ID,
        blockInstanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB001',
        label: '首屏画廊',
      },
    });
    expect(focusRes.status).toBe(200);
    expect((focusRes.json() as { ok: boolean }).ok).toBe(true);
    expect(await readAiFocus(root)).toMatchObject({
      targetKind: 'block',
      pageId: V2_PAGE_ID,
      blockInstanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB001',
    });

    const freshStatus = await api(server, 'GET', '/api/collab/status');
    expect(freshStatus.status).toBe(200);
    expect(freshStatus.json()).toMatchObject({
      ok: true,
      value: {
        lock: null,
        description: { kind: 'none', safeToForceUnlock: false, readable: true },
        focus: { blockInstanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB001' },
        focusStale: false,
      },
    });

    // 写入超过 2 小时的陈旧焦点
    const staleAt = new Date(
      new Date('2026-10-18T00:00:00.000Z').getTime() - DEFAULT_AI_FOCUS_MAX_AGE_MS - 1_000,
    ).toISOString();
    await writeAiFocus(root, {
      version: 1,
      targetKind: 'page',
      pageId: V2_PAGE_ID,
      updatedAt: staleAt,
    });
    const staleStatus = await api(server, 'GET', '/api/collab/status');
    expect(staleStatus.json()).toMatchObject({
      ok: true,
      value: { focusStale: true },
    });
  });

  it('/api/collab/unlock 严格门禁：存活 PID 拒(423)、缺少 confirm 拒、仅在 !pidAlive && confirm===true 时提交脏改动并删锁广播', async () => {
    // 1. 存活 PID session 锁：即使 confirm: true 也必须返回 423 pid-alive
    await writeFile(
      lockFilePath(root),
      JSON.stringify({
        pid: process.pid,
        host: 'LIVE-HOST',
        startedAt: '2026-12-18T08:00:00.000Z',
        appVersion: '0.0.0-test',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS201',
        clientName: 'codex',
      }),
      'utf8',
    );
    const liveUnlock = await api(server, 'POST', '/api/collab/unlock', {
      body: { confirm: true },
    });
    expect(liveUnlock.status).toBe(423);
    expect(liveUnlock.json()).toMatchObject({
      ok: false,
      errorKind: 'locked',
      precondition: { reason: 'pid-alive' },
    });
    expect(existsSync(lockFilePath(root))).toBe(true);

    // 2. 死 PID session 锁：confirm !== true 时被拒；confirm === true 时提交未收尾改动、删锁并广播 session.released
    await writeFile(
      lockFilePath(root),
      JSON.stringify({
        pid: 2_147_483_647,
        host: 'CRASHED-HOST',
        startedAt: '2026-12-18T08:00:00.000Z',
        appVersion: '0.0.0-test',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS202',
        clientName: 'claude-code',
      }),
      'utf8',
    );

    const missingConfirm = await api(server, 'POST', '/api/collab/unlock', { body: {} });
    expect(missingConfirm.status).toBe(200);
    expect(missingConfirm.json()).toMatchObject({ ok: false, errorKind: 'usage' });
    expect(existsSync(lockFilePath(root))).toBe(true);

    // 留下未提交改动模拟 AI 崩溃现场
    const pagePath = join(root, 'content', 'pages', `${V2_PAGE_ID}.md`);
    await appendFile(pagePath, '\n崩溃前未收尾草稿内容。\n', 'utf8');
    const commitsBefore = gitCommitCount(root);
    const headBefore = gitHead(root);

    const sse = await SseReader.open(server.url, server.token);
    try {
      const unlockOk = await api(server, 'POST', '/api/collab/unlock', {
        body: { confirm: true },
      });
      expect(unlockOk.status).toBe(200);
      expect(unlockOk.json()).toMatchObject({
        ok: true,
        value: { unlocked: true, sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS202' },
      });
      expect(existsSync(lockFilePath(root))).toBe(false);
      expect(gitCommitCount(root)).toBe(commitsBefore + 1);
      expect(gitHead(root)).not.toBe(headBefore);

      const releasedEvent = await sse.next(
        (ev) => ev.type === 'session.released' && ev['sessionId'] === '01JD8Q2W3X4Y5Z6A7B8C9DS202',
        5_000,
      );
      expect(releasedEvent['sessionId']).toBe('01JD8Q2W3X4Y5Z6A7B8C9DS202');
    } finally {
      await sse.close();
    }
  });

  it('SSE 在 <= 1s 内推送 session.locked / session.released 与外部 file.changed 事件', async () => {
    const sse = await SseReader.open(server.url, server.token);
    try {
      // session.locked & session.released via /api/collab/session
      const t0 = Date.now();
      const lockNotify = await api(server, 'POST', '/api/collab/session', {
        body: {
          event: 'locked',
          sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS301',
          clientName: 'trae',
        },
      });
      expect(lockNotify.status).toBe(200);
      const lockedEv = await sse.next(
        (ev) => ev.type === 'session.locked' && ev['sessionId'] === '01JD8Q2W3X4Y5Z6A7B8C9DS301',
        1_000,
      );
      expect(lockedEv['clientName']).toBe('trae');
      expect(Date.now() - t0).toBeLessThanOrEqual(1_000);

      const releaseNotify = await api(server, 'POST', '/api/collab/session', {
        body: { event: 'released', sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS301' },
      });
      expect(releaseNotify.status).toBe(200);
      const releasedEv = await sse.next(
        (ev) => ev.type === 'session.released' && ev['sessionId'] === '01JD8Q2W3X4Y5Z6A7B8C9DS301',
        1_000,
      );
      expect(releasedEv.type).toBe('session.released');

      // 外部改动 content/pages/<id>.md → 300ms 防抖后 <= 1s 内到达 file.changed
      const tFile = Date.now();
      await appendFile(
        join(root, 'content', 'pages', `${V2_PAGE_ID}.md`),
        '\n外部热同步\n',
        'utf8',
      );
      const fileEv = await sse.next(
        (ev) => ev.type === 'file.changed' && ev['path'] === `content/pages/${V2_PAGE_ID}.md`,
        1_000,
      );
      expect(fileEv['path']).toBe(`content/pages/${V2_PAGE_ID}.md`);
      expect(Date.now() - tFile).toBeLessThanOrEqual(1_000);
    } finally {
      await sse.close();
    }
  });
});
