/**
 * AI 协作会话状态、焦点上下文与写入锁守卫路由（Track 1A / ADR-0109）。
 *
 * - `GET /api/collab/status`：返回 `.lock` 描述、焦点与是否过期（2h）。
 * - `POST /api/collab/focus`：原子写入 `.studio/ai-focus.json`。
 * - `POST /api/collab/unlock`：仅当 `confirm === true && description.safeToForceUnlock === true`
 *   时清理并删除陈旧会话 `.lock`，广播 `session.released`。
 * - `POST /api/collab/session`：可选协作会话 SSE 广播辅助接口。
 * - HTTP `423` 守卫：在项目已打开且存在 `mode === 'session'` 锁时拦截人工写路由；
 *   `mode === 'process'` 或不可解析 `.lock` 保持放行，交由 `routes.ts` 走旧版 HTTP `200` `errorKind: 'locked'`。
 */

import { existsSync } from 'node:fs';
import { hostname } from 'node:os';

import {
  createGitService,
  formatCommitMessage,
  gitIndexLockPath,
  gitStatus,
  runGit,
} from '@psb/git-service';
import {
  describeLockState,
  gitDirPath,
  isAiFocusStale,
  readAiFocus,
  readLockInfo,
  releaseLockIfMatches,
  writeAiFocus,
  type AiFocusSelection,
  type AiFocusTargetKind,
  type LockDescribeResult,
} from '@psb/project-io';
import { toLockSnapshot } from '@psb/skill-cli';

import { isRecord, notFound, sendEnvelope, sendTransportFailure, usageFailure } from '../http.js';
import { getRemoteMcpSessionStore } from '../mcp-sessions.js';
import type { AiRouteContext } from './types.js';

const EXCLUDED_PREFIXES = [
  '/api/collab',
  '/api/auth',
  '/api/mcp',
  '/api/ai',
  '/api/proposals',
  '/api/taste',
  '/api/proto',
] as const;

const EXCLUDED_EXACT_PATHS = new Set<string>([
  '/api/open',
  '/api/check',
  '/api/check-export',
  '/api/import/scan',
  '/api/backup/archive',
  '/api/deploy/preflight',
  '/api/deploy/plan',
  '/api/server/init-site',
]);

const FALLBACK_DIGESTS_PATTERN = /^\/api\/content\/page\/[^/]+\/fallback-digests$/u;

const VALID_FOCUS_KINDS = new Set<AiFocusTargetKind>([
  'page',
  'block',
  'work',
  'asset',
  'collection',
]);

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isExcludedFrom423Guard(pathname: string): boolean {
  if (!pathname.startsWith('/api/')) {
    return true;
  }
  if (EXCLUDED_EXACT_PATHS.has(pathname) || FALLBACK_DIGESTS_PATTERN.test(pathname)) {
    return true;
  }
  return EXCLUDED_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

function isRemoteHttpSessionLock(description: LockDescribeResult): boolean {
  return (
    description.readable &&
    description.lock !== null &&
    description.lock.mode === 'session' &&
    description.lock.transport === 'remote-http'
  );
}

function unparsableDescribeResult(): LockDescribeResult {
  return {
    kind: 'unparsable',
    pidAlive: false,
    safeToUnlock: false,
    safeToForceUnlock: false,
    lock: null,
    readable: false,
  };
}

function isExcludedInternalGitPath(rawPath: string): boolean {
  const posix = rawPath.split('\\').join('/').replace(/^\.\//u, '');
  return (
    posix === '.lock' ||
    posix === '.studio' ||
    posix.startsWith('.studio/') ||
    posix === '.drafts' ||
    posix.startsWith('.drafts/') ||
    posix === '.txn' ||
    posix.startsWith('.txn/') ||
    posix === '.trash' ||
    posix.startsWith('.trash/') ||
    posix === '.preview' ||
    posix.startsWith('.preview/') ||
    posix === '.git' ||
    posix.startsWith('.git/') ||
    posix === 'dist' ||
    posix.startsWith('dist/') ||
    posix === 'exports' ||
    posix.startsWith('exports/') ||
    posix === 'checks' ||
    posix.startsWith('checks/') ||
    posix === 'assets/originals' ||
    posix.startsWith('assets/originals/') ||
    posix === 'assets/public' ||
    posix.startsWith('assets/public/')
  );
}

function inferFocusKind(body: Record<string, unknown>): AiFocusTargetKind | null {
  const rawKind = body['targetKind'];
  if (typeof rawKind === 'string' && VALID_FOCUS_KINDS.has(rawKind as AiFocusTargetKind)) {
    return rawKind as AiFocusTargetKind;
  }
  if (rawKind !== undefined) {
    return null;
  }
  if (typeof body['blockInstanceId'] === 'string') return 'block';
  if (typeof body['pageId'] === 'string') return 'page';
  if (typeof body['workId'] === 'string') return 'work';
  if (typeof body['assetId'] === 'string') return 'asset';
  if (typeof body['collectionId'] === 'string') return 'collection';
  return null;
}

async function handleCollabStatus(ctx: AiRouteContext): Promise<boolean> {
  await ctx.respondRead(async () => {
    const root = ctx.deps.service.root;
    if (root === null) {
      sendEnvelope(ctx.res, ctx.notOpen());
      return;
    }
    const descResult = await describeLockState(root);
    const rawDescription = descResult.ok ? descResult.value : unparsableDescribeResult();
    const effectiveRawDescription = ctx.deps.service.isOwnTransientSaveLock(rawDescription.lock)
      ? {
          kind: 'none' as const,
          pidAlive: false,
          safeToUnlock: false,
          safeToForceUnlock: false,
          lock: null,
          readable: true,
        }
      : rawDescription;
    const description = isRemoteHttpSessionLock(effectiveRawDescription)
      ? {
          ...effectiveRawDescription,
          safeToForceUnlock: !getRemoteMcpSessionStore(ctx.deps.service).hasInFlightWrites(),
        }
      : effectiveRawDescription;
    const focus = await readAiFocus(root);
    const focusStale = isAiFocusStale(focus, ctx.deps.service.importDeps.now().getTime());
    sendEnvelope(ctx.res, {
      ok: true,
      value: {
        lock: description.lock,
        description,
        focus,
        focusStale,
      },
    });
  });
  return true;
}

async function handleCollabFocus(ctx: AiRouteContext): Promise<boolean> {
  await ctx.respondWrite(async (body) => {
    const root = ctx.deps.service.root;
    if (root === null) {
      sendEnvelope(ctx.res, ctx.notOpen());
      return;
    }
    if (!isRecord(body)) {
      sendEnvelope(ctx.res, usageFailure('body', 'object', ctx.describeType(body)));
      return;
    }

    const targetKind = inferFocusKind(body);
    if (targetKind === null) {
      sendEnvelope(
        ctx.res,
        usageFailure(
          'targetKind',
          'page | block | work | asset | collection',
          ctx.describeType(body['targetKind']),
        ),
      );
      return;
    }

    const optionalFields = [
      'pageId',
      'blockInstanceId',
      'workId',
      'assetId',
      'collectionId',
      'label',
    ] as const;
    for (const key of optionalFields) {
      if (body[key] !== undefined && typeof body[key] !== 'string') {
        sendEnvelope(ctx.res, usageFailure(key, 'string', ctx.describeType(body[key])));
        return;
      }
    }
    const staleAfterMs = body['staleAfterMs'];
    if (
      staleAfterMs !== undefined &&
      (typeof staleAfterMs !== 'number' || !Number.isFinite(staleAfterMs) || staleAfterMs <= 0)
    ) {
      sendEnvelope(
        ctx.res,
        usageFailure('staleAfterMs', 'positive number', ctx.describeType(staleAfterMs)),
      );
      return;
    }

    const pageId = body['pageId'] as string | undefined;
    const blockInstanceId = body['blockInstanceId'] as string | undefined;
    const workId = body['workId'] as string | undefined;
    const assetId = body['assetId'] as string | undefined;
    const collectionId = body['collectionId'] as string | undefined;
    const label = body['label'] as string | undefined;

    const selection: AiFocusSelection = {
      version: 1,
      targetKind,
      ...(pageId === undefined ? {} : { pageId }),
      ...(blockInstanceId === undefined ? {} : { blockInstanceId }),
      ...(workId === undefined ? {} : { workId }),
      ...(assetId === undefined ? {} : { assetId }),
      ...(collectionId === undefined ? {} : { collectionId }),
      ...(label === undefined ? {} : { label }),
      updatedAt: ctx.deps.service.importDeps.now().toISOString(),
      ...(typeof staleAfterMs === 'number' ? { staleAfterMs } : {}),
    };

    const saved = await writeAiFocus(root, selection);
    await ctx.deps.collabSync?.refreshBaseline(['focus']);
    sendEnvelope(ctx.res, { ok: true, value: { focus: saved } });
  });
  return true;
}

async function handleCollabUnlock(ctx: AiRouteContext): Promise<boolean> {
  await ctx.respondWrite(async (body) => {
    const root = ctx.deps.service.root;
    if (root === null) {
      sendEnvelope(ctx.res, ctx.notOpen());
      return;
    }
    if (!isRecord(body)) {
      sendEnvelope(ctx.res, usageFailure('body', 'object', ctx.describeType(body)));
      return;
    }
    if (body['confirm'] !== true) {
      sendEnvelope(ctx.res, usageFailure('confirm', 'true', ctx.describeType(body['confirm'])));
      return;
    }

    const descResult = await describeLockState(root);
    const description = descResult.ok ? descResult.value : unparsableDescribeResult();
    const isLocalOwnedRemoteSession =
      isRemoteHttpSessionLock(description) &&
      description.lock?.host === hostname() &&
      description.lock?.pid === process.pid;
    const remoteSession = isLocalOwnedRemoteSession;
    const sessionStore = isRemoteHttpSessionLock(description)
      ? getRemoteMcpSessionStore(ctx.deps.service)
      : null;

    if (sessionStore !== null && sessionStore.hasInFlightWrites()) {
      ctx.sendJson(
        {
          ok: false,
          errorKind: 'locked',
          precondition: { reason: 'remote-request-in-flight' },
          lock: description.lock === null ? null : toLockSnapshot(description.lock),
          lockReadable: description.readable,
          description: {
            ...description,
            safeToForceUnlock: false,
          },
        },
        423,
      );
      return;
    }

    if (!remoteSession && description.pidAlive) {
      ctx.sendJson(
        {
          ok: false,
          errorKind: 'locked',
          precondition: { reason: 'pid-alive' },
          lock: description.lock === null ? null : toLockSnapshot(description.lock),
          lockReadable: description.readable,
          description,
        },
        423,
      );
      return;
    }

    if (!remoteSession && !description.safeToForceUnlock) {
      sendEnvelope(ctx.res, {
        ok: false,
        errorKind: 'precondition',
        precondition: {
          reason: description.kind === 'none' ? 'not-locked' : 'unsafe-unlock',
        },
      });
      return;
    }

    const releaseUnlockGate =
      remoteSession && sessionStore !== null ? sessionStore.tryBeginUnlock() : null;
    if (remoteSession && releaseUnlockGate === null) {
      ctx.sendJson(
        {
          ok: false,
          errorKind: 'locked',
          precondition: { reason: 'remote-request-in-flight' },
          lock: description.lock === null ? null : toLockSnapshot(description.lock),
          lockReadable: description.readable,
          description: {
            ...description,
            safeToForceUnlock: false,
          },
        },
        423,
      );
      return;
    }

    try {
      if (remoteSession) {
        const recheck = await readLockInfo(root);
        if (recheck.ok && recheck.value === null) {
          sendEnvelope(ctx.res, {
            ok: false,
            errorKind: 'precondition',
            precondition: { reason: 'not-locked' },
          });
          return;
        }
      }

      if (existsSync(gitDirPath(root))) {
        if (existsSync(gitIndexLockPath(root))) {
          sendEnvelope(ctx.res, {
            ok: false,
            errorKind: 'env',
            params: { reason: 'git-index-locked' },
          });
          return;
        }
        try {
          const unmerged = await runGit(root, ['ls-files', '--unmerged', '-z']);
          if (unmerged.exitCode === 0 && unmerged.stdout.trim().length > 0) {
            sendEnvelope(ctx.res, {
              ok: false,
              errorKind: 'precondition',
              precondition: { reason: 'invalid-state', path: '.git' },
            });
            return;
          }
          const status = await gitStatus(root);
          if (status.ok) {
            const dirtyPaths = [
              ...new Set([
                ...status.value.staged,
                ...status.value.unstaged,
                ...status.value.untracked,
              ]),
            ]
              .map((item) => item.split('\\').join('/'))
              .filter((item) => !isExcludedInternalGitPath(item))
              .sort();
            const pathsToStage = [...new Set([...status.value.unstaged, ...status.value.untracked])]
              .map((item) => item.split('\\').join('/'))
              .filter((item) => !isExcludedInternalGitPath(item))
              .sort();
            if (dirtyPaths.length > 0) {
              const message = formatCommitMessage({
                command: 'session',
                summary: remoteSession
                  ? 'human: remote session takeover checkpoint'
                  : 'human: crash recovery checkpoint',
              });
              const git = createGitService(root);
              const committed = await git.commit({
                message,
                ...(pathsToStage.length > 0 ? { paths: pathsToStage } : {}),
              });
              if (!committed.ok) {
                sendEnvelope(ctx.res, {
                  ok: false,
                  errorKind: 'env',
                  params: { reason: 'git-index-locked' },
                });
                return;
              }
            }
          }
        } catch (error) {
          sendEnvelope(ctx.res, {
            ok: false,
            errorKind: 'env',
            params: {
              reason: 'git-nonzero',
              stderrTail: error instanceof Error ? error.message : String(error),
            },
          });
          return;
        }
      }

      if (description.lock === null) {
        sendEnvelope(ctx.res, {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'not-locked' },
        });
        return;
      }
      const released = await releaseLockIfMatches(root, description.lock);
      if (!released) {
        sendEnvelope(ctx.res, {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'invalid-state', path: '.lock' },
        });
        return;
      }
      const sessionId = description.lock?.sessionId ?? '';
      if (remoteSession && description.lock?.sessionId !== undefined && sessionStore !== null) {
        sessionStore.invalidateCollabSession(description.lock.sessionId);
      }
      await ctx.deps.collabSync?.refreshBaseline(['lock']);
      ctx.deps.hub.broadcast({
        type: 'session.released',
        sessionId,
        releasedAt: ctx.deps.service.importDeps.now().toISOString(),
      });
      sendEnvelope(ctx.res, {
        ok: true,
        value: {
          unlocked: true,
          sessionId: description.lock?.sessionId ?? null,
        },
      });
    } finally {
      releaseUnlockGate?.();
    }
  });
  return true;
}

async function handleCollabSessionBroadcast(ctx: AiRouteContext): Promise<boolean> {
  await ctx.respondWrite(async (body) => {
    const root = ctx.deps.service.root;
    if (root === null) {
      sendEnvelope(ctx.res, ctx.notOpen());
      return;
    }
    if (!isRecord(body)) {
      sendEnvelope(ctx.res, usageFailure('body', 'object', ctx.describeType(body)));
      return;
    }

    const rawEvent = body['event'] ?? body['action'] ?? body['type'];
    const nowIso = ctx.deps.service.importDeps.now().toISOString();

    if (rawEvent === 'locked' || rawEvent === 'session.locked') {
      const lockRead = await readLockInfo(root);
      const activeLock = lockRead.ok ? lockRead.value : null;
      const sessionId =
        typeof body['sessionId'] === 'string' ? body['sessionId'] : (activeLock?.sessionId ?? '');
      const clientName =
        typeof body['clientName'] === 'string' ? body['clientName'] : activeLock?.clientName;
      const startedAt =
        typeof body['startedAt'] === 'string'
          ? body['startedAt']
          : (activeLock?.startedAt ?? nowIso);
      const task = typeof body['task'] === 'string' ? body['task'] : activeLock?.task;

      ctx.deps.hub.broadcast({
        type: 'session.locked',
        sessionId,
        ...(clientName === undefined ? {} : { clientName }),
        startedAt,
        ...(task === undefined ? {} : { task }),
        ...(activeLock?.transport === undefined ? {} : { transport: activeLock.transport }),
      });
      await ctx.deps.collabSync?.refreshBaseline(['lock']);
      sendEnvelope(ctx.res, { ok: true, value: { broadcasted: true, type: 'session.locked' } });
      return;
    }

    if (rawEvent === 'released' || rawEvent === 'session.released') {
      const sessionId = typeof body['sessionId'] === 'string' ? body['sessionId'] : '';
      const releasedAt = typeof body['releasedAt'] === 'string' ? body['releasedAt'] : nowIso;
      const proposalId = typeof body['proposalId'] === 'string' ? body['proposalId'] : undefined;

      ctx.deps.hub.broadcast({
        type: 'session.released',
        sessionId,
        releasedAt,
        ...(proposalId === undefined ? {} : { proposalId }),
      });
      await ctx.deps.collabSync?.refreshBaseline(['lock']);
      sendEnvelope(ctx.res, { ok: true, value: { broadcasted: true, type: 'session.released' } });
      return;
    }

    sendEnvelope(ctx.res, usageFailure('event', 'locked | released', ctx.describeType(rawEvent)));
  });
  return true;
}

export async function handleSessionRoutes(ctx: AiRouteContext): Promise<boolean> {
  if (ctx.pathname === '/api/collab/status') {
    return handleCollabStatus(ctx);
  }
  if (ctx.pathname === '/api/collab/focus') {
    return handleCollabFocus(ctx);
  }
  if (ctx.pathname === '/api/collab/unlock') {
    return handleCollabUnlock(ctx);
  }
  if (ctx.pathname === '/api/collab/session') {
    return handleCollabSessionBroadcast(ctx);
  }
  if (matchesPrefix(ctx.pathname, '/api/collab')) {
    sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
    return true;
  }

  // HTTP 423 Guard：仅在项目已打开且存在 mode === 'session' 锁时拦截人工写路由；
  // mode === 'process' 或不可解析锁放行回落 routes.ts 原有 HTTP 200 errorKind: 'locked'。
  if (ctx.deps.service.root !== null) {
    if ((ctx.method === 'POST' || ctx.method === 'PUT') && !isExcludedFrom423Guard(ctx.pathname)) {
      const lockRead = await readLockInfo(ctx.deps.service.root);
      if (lockRead.ok && lockRead.value !== null && lockRead.value.mode === 'session') {
        ctx.sendJson(
          {
            ok: false,
            errorKind: 'locked',
            lock: toLockSnapshot(lockRead.value),
            lockReadable: true,
          },
          423,
        );
        return true;
      }
    }
  }

  return false;
}
