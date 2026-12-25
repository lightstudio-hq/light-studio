/**
 * 原片回收站 HTTP 路由（studio-http.md §8.1，ADR-0118 / D-319）：
 * - `GET  /api/content/asset/:id/references`：只读查询全项目对原片的引用；
 * - `POST /api/content/asset/:id/delete`：锁内 + v2 门控移入 `.trash/assets/<id>/`；
 * - `GET  /api/trash/assets`：只读列出回收区中尚未恢复/清理的原片；
 * - `POST /api/trash/assets/:id/restore`：锁内 + v2 门控恢复原片与索引；
 * - `POST /api/trash/assets/:id/purge`：严格 `{ confirm: true, permanent: true }` 二次确认单条彻底清理。
 *
 * 所有 POST 写路由自动受 `session-routes.ts` 的 HTTP 423 AI 会话锁守卫保护。
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import {
  formatCommitMessage,
  gitCommitPathsIsolated,
  GitIsolatedCommitError,
} from '@psb/git-service';
import {
  GITIGNORE_FILE_NAME,
  ID_PATTERN,
  assetsIndexFilePath,
  findAssetReferences,
  listTrashedAssets,
  moveAssetToTrash,
  purgeTrashedAsset,
  readProjectDocument,
  renameWithRetry,
  resolveSafeOriginalPath,
  restoreAssetFromTrash,
  trashManifestPath,
  writeTextAtomic,
} from '@psb/project-io';
import { withWriteLock } from '@psb/skill-cli';

import { handleContentTrashRoutes } from './content-trash-routes.js';
import { isRecord, notFound, sendEnvelope, sendTransportFailure, usageFailure } from './http.js';
import type { AiRouteContext } from './routes-ai/types.js';
import { failureOf, ioFailure, preconditionFailure } from './state.js';
import type { StudioEnvelope, StudioFailure } from './types.js';

async function v2WriteGateFailure(root: string, rejectPath: string): Promise<StudioFailure | null> {
  let document: Awaited<ReturnType<typeof readProjectDocument>>;
  try {
    document = await readProjectDocument(root);
  } catch (error) {
    return ioFailure(error);
  }
  if (!document.ok || document.value.kind !== 'v2') {
    return preconditionFailure('invalid-state', rejectPath);
  }
  return null;
}

async function lockPurposeForProject(
  root: string,
): Promise<
  | { readonly ok: true; readonly isV2: boolean }
  | { readonly ok: false; readonly failure: StudioFailure }
> {
  try {
    const document = await readProjectDocument(root);
    return { ok: true, isV2: document.ok && document.value.kind === 'v2' };
  } catch (error) {
    return { ok: false, failure: ioFailure(error) };
  }
}

function customPrecondition(reason: string, path?: string): StudioFailure {
  return {
    ok: false,
    errorKind: 'precondition',
    precondition: path === undefined ? { reason } : { reason, path },
  } as unknown as StudioFailure;
}

type LockTrashResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: StudioEnvelope };

function broadcastStateChanged(
  ctx: AiRouteContext,
  reason: string,
  id: string,
  path: string,
): void {
  ctx.deps.hub.broadcast({
    type: 'state.changed',
    reason,
    id,
    path,
  });
  ctx.deps.hub.broadcast({ type: 'file.changed', path });
}

interface FileSnapshot {
  readonly absPath: string;
  readonly existed: boolean;
  readonly content: string | null;
}

async function readFileSnapshot(absPath: string): Promise<FileSnapshot> {
  try {
    return { absPath, existed: true, content: await readFile(absPath, 'utf8') };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { absPath, existed: false, content: null };
    }
    throw error;
  }
}

async function restoreFileSnapshots(snapshots: readonly FileSnapshot[]): Promise<string[]> {
  const errors: string[] = [];
  for (const snap of snapshots) {
    try {
      if (snap.existed && snap.content !== null) {
        await mkdir(dirname(snap.absPath), { recursive: true });
        await writeTextAtomic(snap.absPath, snap.content);
      } else if (!snap.existed) {
        await unlink(snap.absPath).catch((error) => {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw error;
          }
        });
      }
    } catch (error) {
      errors.push(`${snap.absPath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return errors;
}

async function rollbackAssetMoveToTrash(
  root: string,
  originalRelPath: string,
  trashRelPath: string,
  snapshots: readonly FileSnapshot[],
): Promise<string[]> {
  const errors: string[] = [];
  if (trashRelPath.trim() !== '') {
    const trashAbs = join(root, ...trashRelPath.split('/'));
    const origAbs = join(root, ...originalRelPath.split('/'));
    try {
      const origExists = existsSync(origAbs);
      if (origExists) {
        // 共享原片当时走的是复制分支：活原片仍在，只需删掉回收区副本。
        await unlink(trashAbs).catch((error) => {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw error;
          }
        });
      } else if (existsSync(trashAbs)) {
        await mkdir(dirname(origAbs), { recursive: true });
        await renameWithRetry(trashAbs, origAbs);
      }
    } catch (error) {
      errors.push(`asset-file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  errors.push(...(await restoreFileSnapshots(snapshots)));
  return errors;
}

async function rollbackAssetRestore(
  root: string,
  originalRelPath: string,
  trashRelPath: string,
  existedAtOriginal: boolean,
  snapshots: readonly FileSnapshot[],
): Promise<string[]> {
  const errors: string[] = [];
  if (!existedAtOriginal && trashRelPath.trim() !== '') {
    const trashAbs = join(root, ...trashRelPath.split('/'));
    const origAbs = join(root, ...originalRelPath.split('/'));
    try {
      if (existsSync(origAbs) && !existsSync(trashAbs)) {
        await mkdir(dirname(trashAbs), { recursive: true });
        await renameWithRetry(origAbs, trashAbs);
      }
    } catch (error) {
      errors.push(`asset-file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  errors.push(...(await restoreFileSnapshots(snapshots)));
  return errors;
}

function formatCommitAndRollbackError(error: unknown, rollbackErrors: readonly string[]): Error {
  const baseMessage = error instanceof Error ? error.message : String(error);
  if (rollbackErrors.length === 0) {
    return error instanceof Error ? error : new Error(baseMessage);
  }
  return new Error(`${baseMessage} (rollback errors: ${rollbackErrors.join('; ')})`);
}

async function commitAssetTrashHistory(
  root: string,
  changedPaths: readonly string[],
  command: string,
  summary: string,
): Promise<void> {
  if (changedPaths.length === 0 || !existsSync(join(root, '.git'))) {
    return;
  }
  const tempDir = join(root, '.txn', 'studio-asset-trash');
  const uniquePaths = Array.from(new Set(changedPaths));
  try {
    await gitCommitPathsIsolated(root, {
      message: formatCommitMessage({
        command,
        summary,
        details: { paths: uniquePaths.join(', ') },
      }),
      paths: uniquePaths,
      indexFile: join(tempDir, 'git-index'),
    });
  } catch (error) {
    if (error instanceof GitIsolatedCommitError) {
      throw error;
    }
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function decodeIdOrNull(raw: string | undefined): string | null {
  try {
    return decodeURIComponent(raw ?? '');
  } catch {
    return null;
  }
}

export async function handleAssetTrashRoutes(ctx: AiRouteContext): Promise<boolean> {
  // 1. GET /api/content/asset/:id/references
  const refsMatch = /^\/api\/content\/asset\/([^/]+)\/references$/u.exec(ctx.pathname);
  if (refsMatch !== null) {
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
      const id = decodeIdOrNull(refsMatch[1]);
      if (id === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (!ID_PATTERN.test(id)) {
        sendEnvelope(ctx.res, usageFailure('id', 'ULID', id));
        return;
      }
      const references = await findAssetReferences(root, id);
      sendEnvelope(ctx.res, { ok: true, value: { id, references } });
    });
    return true;
  }

  // 2. POST /api/content/asset/:id/delete
  const deleteMatch = /^\/api\/content\/asset\/([^/]+)\/delete$/u.exec(ctx.pathname);
  if (deleteMatch !== null) {
    if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
      sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
      return true;
    }
    await ctx.respondWrite(async (body) => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      if (!isRecord(body) || body['confirm'] !== true) {
        sendEnvelope(
          ctx.res,
          usageFailure(
            'confirm',
            'true',
            isRecord(body) ? ctx.describeType(body['confirm']) : ctx.describeType(body),
          ),
        );
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'confirm');
      if (extraKeys.length > 0) {
        sendEnvelope(ctx.res, usageFailure(extraKeys[0]!, 'confirm', 'unexpected-field'));
        return;
      }
      const id = decodeIdOrNull(deleteMatch[1]);
      if (id === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (!ID_PATTERN.test(id)) {
        sendEnvelope(ctx.res, usageFailure('id', 'ULID', id));
        return;
      }
      const purposeDoc = await lockPurposeForProject(root);
      if (!purposeDoc.ok) {
        sendEnvelope(ctx.res, purposeDoc.failure);
        return;
      }
      const outcome = await withWriteLock<
        LockTrashResult<{
          readonly id: string;
          readonly trashPath: string;
          readonly changedPaths: readonly string[];
          readonly fileMissing?: boolean;
        }>
      >(
        root,
        { appVersion: ctx.deps.service.appVersion },
        { waitSeconds: 0, ...(purposeDoc.isV2 ? { purpose: 'block-project' as const } : {}) },
        async () => {
          const gate = await v2WriteGateFailure(root, 'content/assets.json');
          if (gate !== null) {
            return { ok: false, failure: gate };
          }
          const snapshots = await Promise.all([
            readFileSnapshot(join(root, GITIGNORE_FILE_NAME)),
            readFileSnapshot(assetsIndexFilePath(root)),
            readFileSnapshot(trashManifestPath(root)),
          ]);
          const moved = await moveAssetToTrash(root, id, {
            deletedAt: ctx.deps.service.importDeps.now().toISOString(),
          });
          if (!moved.ok) {
            switch (moved.reason) {
              case 'invalid-id':
                return { ok: false, failure: usageFailure('id', 'ULID', id) };
              case 'not-found':
                return {
                  ok: false,
                  failure: customPrecondition('not-found', `content/assets.json#${id}`),
                };
              case 'referenced':
                return {
                  ok: false,
                  failure: {
                    ok: false,
                    errorKind: 'precondition',
                    precondition: { reason: 'referenced' },
                    references: moved.references ?? [],
                  } as unknown as StudioFailure,
                };
              case 'path-escape':
                return {
                  ok: false,
                  failure: preconditionFailure('invalid-state', moved.detail ?? 'path-escape'),
                };
              case 'unreadable':
                return {
                  ok: false,
                  failure: ioFailure(new Error(moved.detail ?? 'asset trash failed')),
                };
            }
          }
          try {
            await commitAssetTrashHistory(
              root,
              moved.record.changedPaths,
              'asset trash',
              `移出原片 ${id} 至回收站`,
            );
          } catch (error) {
            if (!(error instanceof GitIsolatedCommitError && error.headUpdated)) {
              const rollbackErrors = await rollbackAssetMoveToTrash(
                root,
                moved.record.originalPath,
                moved.record.trashPath,
                snapshots,
              );
              return {
                ok: false,
                failure: ioFailure(formatCommitAndRollbackError(error, rollbackErrors)),
              };
            }
            return { ok: false, failure: ioFailure(error) };
          }
          return { ok: true, value: moved.record };
        },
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
      ctx.deps.service.importDeps.onFilesWritten(inner.value.changedPaths);
      broadcastStateChanged(ctx, 'asset.deleted', inner.value.id, 'content/assets.json');
      sendEnvelope(ctx.res, {
        ok: true,
        value: {
          id: inner.value.id,
          trashPath: inner.value.trashPath,
          ...(inner.value.fileMissing === true ? { fileMissing: true } : {}),
        },
      });
    });
    return true;
  }

  // 3. GET /api/trash/assets
  if (ctx.pathname === '/api/trash/assets') {
    await ctx.respondRead(async () => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      const items = await listTrashedAssets(root);
      sendEnvelope(ctx.res, { ok: true, value: { items } });
    });
    return true;
  }

  // 4. POST /api/trash/assets/:id/restore
  const restoreMatch = /^\/api\/trash\/assets\/([^/]+)\/restore$/u.exec(ctx.pathname);
  if (restoreMatch !== null) {
    if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
      sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
      return true;
    }
    await ctx.respondWrite(async (body) => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      if (!isRecord(body) || body['confirm'] !== true) {
        sendEnvelope(
          ctx.res,
          usageFailure(
            'confirm',
            'true',
            isRecord(body) ? ctx.describeType(body['confirm']) : ctx.describeType(body),
          ),
        );
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'confirm');
      if (extraKeys.length > 0) {
        sendEnvelope(ctx.res, usageFailure(extraKeys[0]!, 'confirm', 'unexpected-field'));
        return;
      }
      const id = decodeIdOrNull(restoreMatch[1]);
      if (id === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (!ID_PATTERN.test(id)) {
        sendEnvelope(ctx.res, usageFailure('id', 'ULID', id));
        return;
      }
      const purposeDoc = await lockPurposeForProject(root);
      if (!purposeDoc.ok) {
        sendEnvelope(ctx.res, purposeDoc.failure);
        return;
      }
      const outcome = await withWriteLock<
        LockTrashResult<{
          readonly asset: {
            readonly id: string;
            readonly title: string;
            readonly originalPath: string;
          };
          readonly changedPaths: readonly string[];
        }>
      >(
        root,
        { appVersion: ctx.deps.service.appVersion },
        { waitSeconds: 0, ...(purposeDoc.isV2 ? { purpose: 'block-project' as const } : {}) },
        async () => {
          const gate = await v2WriteGateFailure(root, 'content/assets.json');
          if (gate !== null) {
            return { ok: false, failure: gate };
          }
          const trashedBefore = (await listTrashedAssets(root)).find((entry) => entry.id === id);
          const existedAtOriginal =
            trashedBefore !== undefined
              ? (await resolveSafeOriginalPath(root, trashedBefore.originalPath)).ok
              : false;
          const snapshots = await Promise.all([
            readFileSnapshot(assetsIndexFilePath(root)),
            readFileSnapshot(trashManifestPath(root)),
          ]);
          const restored = await restoreAssetFromTrash(root, id, {
            restoredAt: ctx.deps.service.importDeps.now().toISOString(),
          });
          if (!restored.ok) {
            switch (restored.reason) {
              case 'invalid-id':
                return { ok: false, failure: usageFailure('id', 'ULID', id) };
              case 'not-found':
                return {
                  ok: false,
                  failure: customPrecondition('not-found', `.trash/assets/${id}`),
                };
              case 'already-exists':
                return {
                  ok: false,
                  failure: customPrecondition('already-exists', `content/assets.json#${id}`),
                };
              case 'target-exists':
                return {
                  ok: false,
                  failure: customPrecondition('target-exists', restored.detail),
                };
              case 'file-missing':
                return {
                  ok: false,
                  failure: customPrecondition('file-missing', `.trash/assets/${id}`),
                };
              case 'path-escape':
                return {
                  ok: false,
                  failure: preconditionFailure('invalid-state', restored.detail ?? 'path-escape'),
                };
              case 'unreadable':
                return {
                  ok: false,
                  failure: ioFailure(new Error(restored.detail ?? 'asset restore failed')),
                };
            }
          }
          try {
            await commitAssetTrashHistory(
              root,
              restored.changedPaths,
              'asset restore',
              `从回收站恢复原片 ${id}`,
            );
          } catch (error) {
            if (!(error instanceof GitIsolatedCommitError && error.headUpdated)) {
              const rollbackErrors =
                trashedBefore !== undefined
                  ? await rollbackAssetRestore(
                      root,
                      trashedBefore.originalPath,
                      trashedBefore.trashPath,
                      existedAtOriginal,
                      snapshots,
                    )
                  : await restoreFileSnapshots(snapshots);
              return {
                ok: false,
                failure: ioFailure(formatCommitAndRollbackError(error, rollbackErrors)),
              };
            }
            return { ok: false, failure: ioFailure(error) };
          }
          return {
            ok: true,
            value: { asset: restored.asset, changedPaths: restored.changedPaths },
          };
        },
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
      ctx.deps.service.importDeps.onFilesWritten(inner.value.changedPaths);
      broadcastStateChanged(ctx, 'asset.restored', inner.value.asset.id, 'content/assets.json');
      sendEnvelope(ctx.res, inner);
    });
    return true;
  }

  // 5. POST /api/trash/assets/:id/purge
  const purgeMatch = /^\/api\/trash\/assets\/([^/]+)\/purge$/u.exec(ctx.pathname);
  if (purgeMatch !== null) {
    if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
      sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
      return true;
    }
    await ctx.respondWrite(async (body) => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      if (!isRecord(body)) {
        sendEnvelope(
          ctx.res,
          usageFailure('body', '{ confirm: true, permanent: true }', ctx.describeType(body)),
        );
        return;
      }
      if (body['confirm'] !== true) {
        sendEnvelope(ctx.res, usageFailure('confirm', 'true', ctx.describeType(body['confirm'])));
        return;
      }
      if (body['permanent'] !== true) {
        sendEnvelope(
          ctx.res,
          usageFailure('permanent', 'true', ctx.describeType(body['permanent'])),
        );
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'confirm' && key !== 'permanent');
      if (extraKeys.length > 0) {
        sendEnvelope(
          ctx.res,
          usageFailure(extraKeys[0]!, 'confirm | permanent', 'unexpected-field'),
        );
        return;
      }
      const id = decodeIdOrNull(purgeMatch[1]);
      if (id === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (!ID_PATTERN.test(id)) {
        sendEnvelope(ctx.res, usageFailure('id', 'ULID', id));
        return;
      }
      const purposeDoc = await lockPurposeForProject(root);
      if (!purposeDoc.ok) {
        sendEnvelope(ctx.res, purposeDoc.failure);
        return;
      }
      const outcome = await withWriteLock<
        LockTrashResult<{ readonly id: string; readonly removedFile: boolean }>
      >(
        root,
        { appVersion: ctx.deps.service.appVersion },
        { waitSeconds: 0, ...(purposeDoc.isV2 ? { purpose: 'block-project' as const } : {}) },
        async () => {
          const gate = await v2WriteGateFailure(root, `.trash/assets/${id}`);
          if (gate !== null) {
            return { ok: false, failure: gate };
          }
          const purged = await purgeTrashedAsset(root, id);
          if (!purged.ok) {
            switch (purged.reason) {
              case 'invalid-id':
                return { ok: false, failure: usageFailure('id', 'ULID', id) };
              case 'not-found':
                return {
                  ok: false,
                  failure: customPrecondition('not-found', `.trash/assets/${id}`),
                };
              case 'path-escape':
                return {
                  ok: false,
                  failure: preconditionFailure('invalid-state', purged.detail ?? 'path-escape'),
                };
              case 'unreadable':
                return {
                  ok: false,
                  failure: ioFailure(new Error(purged.detail ?? 'asset purge failed')),
                };
            }
          }
          return {
            ok: true,
            value: { id: purged.id, removedFile: purged.removedFile },
          };
        },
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
      broadcastStateChanged(ctx, 'asset.purged', inner.value.id, `.trash/assets/${id}`);
      sendEnvelope(ctx.res, inner);
    });
    return true;
  }

  return handleContentTrashRoutes(ctx);
}
