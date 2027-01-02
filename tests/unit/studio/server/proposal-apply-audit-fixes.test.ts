/**
 * C-3 审计缺陷回归测试：`POST /api/proposals/:id/apply` 串行写互斥、发布回退互斥保护
 * 以及 `notifyPublished` 失败时的状态同步与标准信封口径。
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import { handleProposalRoutes } from '../../../../apps/studio/src/server/routes-ai/proposal-routes.js';
import {
  failureOf,
  StudioService,
  type ServiceResult,
} from '../../../../apps/studio/src/server/state.js';
import { EventHub, TaskRunner } from '../../../../apps/studio/src/server/tasks.js';
import {
  computeContentRevision,
  readProposal,
  writeAiPolicy,
  writeProposal,
} from '../../../../packages/project-io/src/index.js';
import { createV2Site } from '../../skill-cli/helpers.js';
import { BUILTIN_TEMPLATES, FIXED_NOW, freshDir, initGitRepo } from './helpers.js';

const ADMIN_ORIGIN = 'https://photos.example.com';

function extractCookie(headers: Headers): string {
  const raw = headers.get('set-cookie');
  if (raw === null) {
    throw new Error('missing set-cookie');
  }
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

function makeMockResponse(): {
  readonly res: ServerResponse;
  statusCode: number;
  bodyText: string;
} {
  const state = {
    statusCode: 0,
    bodyText: '',
    writableEnded: false,
    writeHead(status: number) {
      this.statusCode = status;
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        this.bodyText += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
      }
      this.writableEnded = true;
      return this;
    },
  };
  return {
    res: state as unknown as ServerResponse,
    get statusCode() {
      return state.statusCode;
    },
    get bodyText() {
      return state.bodyText;
    },
  };
}

async function seedPublishProposal(root: string, proposalId: string): Promise<void> {
  await writeAiPolicy(root, 'tiered', () => FIXED_NOW);
  const rev = await computeContentRevision(root, () => FIXED_NOW);
  if (!rev.ok) {
    throw new Error('failed to compute revision');
  }
  await writeProposal(root, {
    version: 1,
    id: proposalId,
    title: '站点发布提案',
    status: 'pending',
    safetyTier: 'tiered',
    baseRevision: rev.value.revision,
    createdAt: FIXED_NOW.toISOString(),
    updatedAt: FIXED_NOW.toISOString(),
    items: [
      {
        id: 'item-pub',
        title: '发布站点',
        operation: 'publish-site',
        targetKind: 'project',
        targetId: 'project.json',
        risk: 'high',
        patch: { mode: 'publish', locales: [], noCommit: true },
      },
    ],
  });
}

describe('C-3：POST /api/proposals/:id/apply 写串行化、发布互斥与 onPublished 失败状态同步', () => {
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

  it('onPublished 返回 env 失败时仍执行 serializeWrite、runWithPublishRollbackGuard、状态刷新并回传 env 信封', async () => {
    const root = await createV2Site('c3-proposal-env-fail');
    dirs.push(root);
    initGitRepo(root);
    await seedPublishProposal(root, 'prop-pub-env-1');

    const writtenPaths: string[][] = [];
    const hub = new EventHub();
    const runner = new TaskRunner(hub);
    const service = new StudioService({
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      now: () => FIXED_NOW,
      newId: () => '01JD8Q2W3X4Y5Z6A7B8C9DC301',
      onFilesWritten: (paths) => {
        writtenPaths.push([...paths]);
      },
      runner,
      backgroundDerivation: false,
      onPublished: () => Promise.resolve({ ok: false, errorKind: 'env' }),
    });
    const opened = await service.open(root);
    expect(opened.ok).toBe(true);

    const serializeSpy = vi.spyOn(service, 'serializeWrite');
    const guardSpy = vi.spyOn(service, 'runWithPublishRollbackGuard');
    const bumpSpy = vi.spyOn(service, 'bumpRevision');
    const broadcastSpy = vi.spyOn(hub, 'broadcast');
    const refreshBaselineSpy = vi.fn(() => Promise.resolve());

    const mockRes = makeMockResponse();
    const handled = await handleProposalRoutes({
      req: {} as IncomingMessage,
      res: mockRes.res,
      url: new URL('http://127.0.0.1/api/proposals/prop-pub-env-1/apply'),
      rawPathname: '/api/proposals/prop-pub-env-1/apply',
      pathname: '/api/proposals/prop-pub-env-1/apply',
      method: 'POST',
      runtimeMode: 'server',
      authMode: 'server-session',
      blockPreviewAssets: {} as never,
      deps: {
        token: 't',
        service,
        hub,
        collabSync: { refreshBaseline: refreshBaselineSpy },
      } as never,
      hasEncodedTraversal: () => false,
      respondRead: async (fn) => {
        await fn();
      },
      respondWrite: async (fn) => {
        await fn({ itemIds: ['item-pub'], noCommit: true });
      },
      sendHtml: () => {},
      sendJson: () => {},
      notOpen: () =>
        failureOf({ errorKind: 'precondition', precondition: { reason: 'not-a-project' } }),
      describeType: (v) => typeof v,
    });

    expect(handled).toBe(true);
    expect(serializeSpy).toHaveBeenCalledTimes(1);
    expect(guardSpy).toHaveBeenCalledTimes(1);
    expect(bumpSpy).toHaveBeenCalledTimes(1);
    expect(refreshBaselineSpy).toHaveBeenCalledWith(['proposals']);
    expect(broadcastSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'proposal.resolved',
        proposalId: 'prop-pub-env-1',
        status: 'applied',
      }),
    );

    const parsed = JSON.parse(mockRes.bodyText) as {
      ok: boolean;
      errorKind?: string;
      params?: { reason?: string };
    };
    expect(parsed).toMatchObject({
      ok: false,
      errorKind: 'env',
      params: { reason: 'io-error' },
    });

    const onDisk = await readProposal(root, 'prop-pub-env-1');
    expect(onDisk.ok && onDisk.value?.status).toBe('applied');
  });

  it('并发回退/发布占用 runWithPublishRollbackGuard 时阻止并发 notifyPublished 且不漏状态广播', async () => {
    const root = await createV2Site('c3-proposal-concurrent-rollback');
    dirs.push(root);
    initGitRepo(root);
    await seedPublishProposal(root, 'prop-pub-race-1');

    const hub = new EventHub();
    const runner = new TaskRunner(hub);
    const onPublishedSpy = vi.fn(() => Promise.resolve({ ok: true as const }));
    const service = new StudioService({
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      now: () => FIXED_NOW,
      newId: () => '01JD8Q2W3X4Y5Z6A7B8C9DC302',
      onFilesWritten: () => {},
      runner,
      backgroundDerivation: false,
      onPublished: onPublishedSpy,
    });
    expect((await service.open(root)).ok).toBe(true);

    // 模拟线上回退正在进行中（持有 runWithPublishRollbackGuard）
    let releaseRollback!: () => void;
    const rollbackHolding = new Promise<void>((resolveHold) => {
      releaseRollback = resolveHold;
    });
    const rollbackTask = service.runWithPublishRollbackGuard<void>(
      async (): Promise<ServiceResult<void>> => {
        await rollbackHolding;
        return { ok: true, value: undefined };
      },
    );

    const bumpSpy = vi.spyOn(service, 'bumpRevision');
    const broadcastSpy = vi.spyOn(hub, 'broadcast');
    const refreshBaselineSpy = vi.fn(() => Promise.resolve());
    const mockRes = makeMockResponse();

    try {
      await handleProposalRoutes({
        req: {} as IncomingMessage,
        res: mockRes.res,
        url: new URL('http://127.0.0.1/api/proposals/prop-pub-race-1/apply'),
        rawPathname: '/api/proposals/prop-pub-race-1/apply',
        pathname: '/api/proposals/prop-pub-race-1/apply',
        method: 'POST',
        runtimeMode: 'server',
        authMode: 'server-session',
        blockPreviewAssets: {} as never,
        deps: {
          token: 't',
          service,
          hub,
          collabSync: { refreshBaseline: refreshBaselineSpy },
        } as never,
        hasEncodedTraversal: () => false,
        respondRead: async (fn) => {
          await fn();
        },
        respondWrite: async (fn) => {
          await fn({ itemIds: ['item-pub'], noCommit: true });
        },
        sendHtml: () => {},
        sendJson: () => {},
        notOpen: () =>
          failureOf({ errorKind: 'precondition', precondition: { reason: 'not-a-project' } }),
        describeType: (v) => typeof v,
      });
    } finally {
      releaseRollback();
      await rollbackTask;
    }

    expect(onPublishedSpy).not.toHaveBeenCalled();
    expect(bumpSpy).toHaveBeenCalledTimes(1);
    expect(refreshBaselineSpy).toHaveBeenCalledWith(['proposals']);
    expect(broadcastSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'proposal.resolved',
        proposalId: 'prop-pub-race-1',
        status: 'applied',
      }),
    );

    const parsed = JSON.parse(mockRes.bodyText) as {
      ok: boolean;
      errorKind?: string;
      precondition?: { reason?: string };
    };
    expect(parsed).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'publish-in-progress' },
    });
  });

  it('真实自托管 HTTP：webRoot/releases.json 损坏时 POST /api/proposals/:id/apply 返回 env 失败而不破坏提案落盘', async () => {
    const base = await freshDir('c3-http-webroot');
    dirs.push(base);
    const root = await createV2Site('c3-http-site');
    dirs.push(root);
    initGitRepo(root);
    const webRoot = join(base, 'web');
    await mkdir(webRoot, { recursive: true });
    await writeFile(join(webRoot, 'releases.json'), '{broken', 'utf8');
    await seedPublishProposal(root, 'prop-pub-http-1');

    let seq = 0;
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      webRoot,
      keepReleases: 3,
      now: () => FIXED_NOW,
      newId: () => {
        seq += 1;
        return `01JD8Q2W3X4Y5Z6A7B8C9DP${String(seq).padStart(3, '0')}`.slice(0, 26);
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
      body: JSON.stringify({ password: 'c3-password' }),
    });
    expect(setupRes.status).toBe(200);
    const cookie = extractCookie(setupRes.headers);

    const applyRes = await fetch(`${server.url}/api/proposals/prop-pub-http-1/apply`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie,
        origin: ADMIN_ORIGIN,
      },
      body: JSON.stringify({ itemIds: ['item-pub'], noCommit: true }),
    });
    expect(applyRes.status).toBe(200);
    const body = (await applyRes.json()) as {
      ok: boolean;
      errorKind?: string;
      params?: { reason?: string };
    };
    expect(body).toMatchObject({
      ok: false,
      errorKind: 'env',
      params: { reason: 'io-error' },
    });
    expect(await readFile(join(webRoot, 'releases.json'), 'utf8')).toBe('{broken');
    const savedProposal = await readProposal(root, 'prop-pub-http-1');
    expect(savedProposal.ok && savedProposal.value?.status).toBe('applied');
  });
});
