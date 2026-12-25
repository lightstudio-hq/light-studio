/**
 * Track 1A 专属 `/api/collab/*` 客户端封装（ADR-0109）。
 *
 * 与 `client.ts` 保持同一鉴权与信封解包口径：
 * - 每次请求优先使用显式 `options.token`，缺省从 `sessionStorage.getItem('psb.studio.token')` 读取并附带 `x-psb-token`；
 * - 始终携带 `credentials: 'same-origin'`；
 * - 统一解包 `StudioEnvelope`（`{ ok: true, value }` / `{ ok: false, errorKind, ... }`）。
 */

import type { ApiFailure, ApiResult, LockSnapshotView } from './types.js';

const TOKEN_STORAGE_KEY = 'psb.studio.token';

export type CollabLockKind = 'none' | 'process' | 'session-mine' | 'session-other' | 'unparsable';

export interface CollabLockInfoView extends LockSnapshotView {
  readonly task?: string;
  readonly clientName?: string;
  readonly transport?: 'local' | 'remote-http';
}

export interface CollabLockDescribeResult {
  readonly kind: CollabLockKind;
  readonly pidAlive: boolean;
  readonly safeToUnlock: boolean;
  readonly safeToForceUnlock: boolean;
  readonly lock: CollabLockInfoView | null;
  readonly readable: boolean;
}

export type CollabFocusTargetKind = 'page' | 'block' | 'work' | 'asset' | 'collection';

export interface CollabAiFocusSelection {
  readonly version: 1;
  readonly targetKind: CollabFocusTargetKind;
  readonly pageId?: string;
  readonly blockInstanceId?: string;
  readonly workId?: string;
  readonly assetId?: string;
  readonly collectionId?: string;
  readonly label?: string;
  readonly updatedAt: string;
  readonly staleAfterMs?: number;
}

export interface CollabStatusPayload {
  readonly lock: CollabLockInfoView | null;
  readonly description: CollabLockDescribeResult;
  readonly focus: CollabAiFocusSelection | null;
  readonly focusStale: boolean;
}

export interface CollabSetFocusInput {
  readonly targetKind: CollabFocusTargetKind;
  readonly pageId?: string;
  readonly blockInstanceId?: string;
  readonly workId?: string;
  readonly assetId?: string;
  readonly collectionId?: string;
  readonly label?: string;
  readonly staleAfterMs?: number;
}

export interface CollabFocusPayload {
  readonly focus: CollabAiFocusSelection;
}

export interface CollabUnlockPayload {
  readonly unlocked: boolean;
  readonly sessionId: string | null;
}

export interface CollabSessionNotifyInput {
  readonly event: 'locked' | 'released';
  readonly sessionId?: string;
  readonly clientName?: string;
  readonly startedAt?: string;
  readonly releasedAt?: string;
  readonly task?: string;
  readonly proposalId?: string;
}

export interface CollabClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly token?: string;
}

export interface CollabClient {
  status(): Promise<ApiResult<CollabStatusPayload>>;
  setFocus(input: CollabSetFocusInput): Promise<ApiResult<CollabFocusPayload>>;
  unlock(): Promise<ApiResult<CollabUnlockPayload>>;
  notifySession(
    input: CollabSessionNotifyInput,
  ): Promise<ApiResult<{ readonly broadcasted: boolean; readonly type: string }>>;
}

function readStoredToken(): string | undefined {
  if (typeof sessionStorage === 'undefined') {
    return undefined;
  }
  try {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function isEnvelope<T>(body: unknown): body is ApiResult<T> {
  return typeof body === 'object' && body !== null && 'ok' in body && typeof body.ok === 'boolean';
}

function statusToErrorKind(status: number): ApiFailure['errorKind'] {
  if (status === 401 || status === 403 || status === 429) {
    return 'precondition';
  }
  if (status === 423) {
    return 'locked';
  }
  if (status === 404) {
    return 'usage';
  }
  return 'internal';
}

function failure(errorKind: ApiFailure['errorKind']): ApiFailure {
  return { ok: false, errorKind };
}

export function createCollabClient(options: CollabClientOptions = {}): CollabClient {
  const doFetch = options.fetchImpl ?? fetch;

  async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
    const headers = new Headers(init?.headers);
    const token = options.token ?? readStoredToken();
    if (token !== undefined) {
      headers.set('x-psb-token', token);
    }
    let response: Response;
    try {
      response = await doFetch(path, { credentials: 'same-origin', ...init, headers });
    } catch {
      return failure('env');
    }
    const body: unknown = await readJson(response);
    if (
      response.status === 401 &&
      typeof window !== 'undefined' &&
      typeof body === 'object' &&
      body !== null
    ) {
      const rec = body as {
        readonly reason?: unknown;
        readonly precondition?: { readonly reason?: unknown };
      };
      if (rec.precondition?.reason === 'session' || rec.reason === 'session') {
        window.dispatchEvent(new Event('psb:session-expired'));
      }
    }
    if (isEnvelope<T>(body)) {
      return body;
    }
    return failure(statusToErrorKind(response.status));
  }

  function post<T>(path: string, payload: unknown): Promise<ApiResult<T>> {
    return request<T>(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  return {
    status: () => request<CollabStatusPayload>('/api/collab/status'),
    setFocus: (input) => post<CollabFocusPayload>('/api/collab/focus', input),
    unlock: () => post<CollabUnlockPayload>('/api/collab/unlock', { confirm: true }),
    notifySession: (input) =>
      post<{ readonly broadcasted: boolean; readonly type: string }>('/api/collab/session', input),
  };
}

export function fetchCollabStatus(
  options?: CollabClientOptions,
): Promise<ApiResult<CollabStatusPayload>> {
  return createCollabClient(options).status();
}

export function setCollabFocus(
  input: CollabSetFocusInput,
  options?: CollabClientOptions,
): Promise<ApiResult<CollabFocusPayload>> {
  return createCollabClient(options).setFocus(input);
}

export function forceUnlockCollab(
  options?: CollabClientOptions,
): Promise<ApiResult<CollabUnlockPayload>> {
  return createCollabClient(options).unlock();
}
