/**
 * Git 历史差异预览与双保险正向还原路由（studio-http.md §8.2，ADR-0118 / D-319）：
 * - `GET  /api/timeline/:commit/diff`：只读预览变更文件与 patch（非法哈希返回 `400 usage`）；
 * - `POST /api/timeline/restore`：写锁 + v2 门控 + `GitService.restoreCommitForward` 串行队列执行，
 *   脏工作区先自动提交安全快照，再基于目标提交 tree 创建新的正向还原提交，绝不执行 `git reset --hard`。
 */

import { createGitQueue, createGitService, gitShowCommitDiff } from '@psb/git-service';
import { readProjectDocument } from '@psb/project-io';
import { withWriteLock } from '@psb/skill-cli';

import { isRecord, notFound, sendEnvelope, sendTransportFailure, usageFailure } from './http.js';
import type { AiRouteContext } from './routes-ai/types.js';
import { failureOf, ioFailure, preconditionFailure } from './state.js';
import type { StudioEnvelope, StudioFailure } from './types.js';

const COMMIT_HASH_PATTERN = /^[0-9a-f]{7,64}$/iu;
const sharedRestoreQueue = createGitQueue();

function customPrecondition(reason: string, path?: string): StudioFailure {
  return {
    ok: false,
    errorKind: 'precondition',
    precondition: path === undefined ? { reason } : { reason, path },
  } as unknown as StudioFailure;
}

type LockRestoreResult =
  | {
      readonly ok: true;
      readonly value: {
        readonly restoredCommitId: string;
        readonly targetCommitId: string;
        readonly previousCommitId: string;
        readonly snapshotCommitId: string | null;
        readonly checkRecommended: true;
      };
    }
  | { readonly ok: false; readonly failure: StudioEnvelope };

async function v2WriteGateFailure(root: string): Promise<StudioFailure | null> {
  let document: Awaited<ReturnType<typeof readProjectDocument>>;
  try {
    document = await readProjectDocument(root);
  } catch (error) {
    return ioFailure(error);
  }
  if (!document.ok || document.value.kind !== 'v2') {
    return preconditionFailure('invalid-state', 'project.json');
  }
  return null;
}

export async function handleTimelineRestoreRoutes(ctx: AiRouteContext): Promise<boolean> {
  // 1. GET /api/timeline/:commit/diff
  const diffMatch = /^\/api\/timeline\/([^/]+)\/diff$/u.exec(ctx.pathname);
  if (diffMatch !== null) {
    if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
      sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
      return true;
    }
    await ctx.respondRead(async () => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      let commit: string;
      try {
        commit = decodeURIComponent(diffMatch[1] ?? '');
      } catch {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (!COMMIT_HASH_PATTERN.test(commit)) {
        sendEnvelope(ctx.res, usageFailure('commit', '7-64 hex commit hash', commit), 400);
        return;
      }
      try {
        const result = await gitShowCommitDiff(root, commit);
        sendEnvelope(ctx.res, { ok: true, value: result });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (
          /unknown revision|bad object|needed a single revision|ambiguous argument/iu.test(message)
        ) {
          sendEnvelope(ctx.res, customPrecondition('not-found', commit));
          return;
        }
        sendEnvelope(ctx.res, ioFailure(error));
      }
    });
    return true;
  }

  // 2. POST /api/timeline/restore
  if (ctx.pathname === '/api/timeline/restore') {
    await ctx.respondWrite(async (body) => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      if (!isRecord(body)) {
        sendEnvelope(
          ctx.res,
          usageFailure('body', '{ commit: string, confirm: true }', ctx.describeType(body)),
        );
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'commit' && key !== 'confirm');
      if (extraKeys.length > 0) {
        sendEnvelope(ctx.res, usageFailure(extraKeys[0]!, 'commit | confirm', 'unexpected-field'));
        return;
      }
      if (body['confirm'] !== true) {
        sendEnvelope(ctx.res, usageFailure('confirm', 'true', ctx.describeType(body['confirm'])));
        return;
      }
      const commit = body['commit'];
      if (typeof commit !== 'string' || !COMMIT_HASH_PATTERN.test(commit)) {
        sendEnvelope(
          ctx.res,
          usageFailure(
            'commit',
            '7-64 hex commit hash',
            typeof commit === 'string' ? commit : ctx.describeType(commit),
          ),
          400,
        );
        return;
      }

      let isV2: boolean;
      try {
        const doc = await readProjectDocument(root);
        isV2 = doc.ok && doc.value.kind === 'v2';
      } catch (error) {
        sendEnvelope(ctx.res, ioFailure(error));
        return;
      }

      const outcome = await ctx.deps.service.serializeWrite(() =>
        withWriteLock<LockRestoreResult>(
          root,
          { appVersion: ctx.deps.service.appVersion },
          { waitSeconds: 0, ...(isV2 ? { purpose: 'block-project' as const } : {}) },
          async () => {
            const gate = await v2WriteGateFailure(root);
            if (gate !== null) {
              return { ok: false, failure: gate };
            }
            const gitService = createGitService(root, { queue: sharedRestoreQueue });
            const restored = await gitService.restoreCommitForward(commit);
            if (!restored.ok) {
              switch (restored.reason) {
                case 'invalid-commit':
                  return {
                    ok: false,
                    failure: usageFailure('commit', '7-64 hex commit hash', commit),
                  };
                case 'commit-not-found':
                  return { ok: false, failure: customPrecondition('not-found', commit) };
                case 'index-lock':
                  return {
                    ok: false,
                    failure: failureOf({ errorKind: 'locked', lock: null, lockReadable: false }),
                  };
                case 'head-moved':
                  return {
                    ok: false,
                    failure: preconditionFailure('invalid-state', restored.detail),
                  };
                case 'not-a-repository':
                case 'unborn-head':
                case 'git-failed':
                  return {
                    ok: false,
                    failure: ioFailure(
                      new Error(
                        restored.snapshotCommitId
                          ? `${restored.detail} (snapshot: ${restored.snapshotCommitId})`
                          : restored.detail,
                      ),
                    ),
                  };
              }
            }
            return {
              ok: true,
              value: {
                restoredCommitId: restored.restoredCommitId,
                targetCommitId: restored.targetCommitId,
                previousCommitId: restored.previousCommitId,
                snapshotCommitId: restored.snapshotCommitId,
                checkRecommended: true,
              },
            };
          },
        ),
      );

      if (!outcome.ok) {
        sendEnvelope(ctx.res, failureOf(outcome.failure));
        return;
      }
      const inner = outcome.value;
      if (!inner.ok) {
        sendEnvelope(ctx.res, inner.failure);
        return;
      }

      ctx.deps.service.bumpRevision();
      const restoredDiff = await gitShowCommitDiff(root, inner.value.restoredCommitId).catch(
        () => null,
      );
      const affectedPaths =
        restoredDiff !== null && restoredDiff.files.length > 0
          ? restoredDiff.files
          : ['project.json', 'content/assets.json'];
      ctx.deps.service.importDeps.onFilesWritten(affectedPaths);
      ctx.deps.hub.broadcast({
        type: 'state.changed',
        reason: 'timeline.restored',
        commit: inner.value.restoredCommitId,
      });
      ctx.deps.hub.broadcast({ type: 'file.changed', path: 'project.json' });
      sendEnvelope(ctx.res, inner);
    });
    return true;
  }

  return false;
}
