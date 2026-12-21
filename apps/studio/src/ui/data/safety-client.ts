/**
 * R2-A 专属 HTTP 客户端辅助模块（原片回收站、Git 安全正向还原、应用内改密与递归扫描）。
 *
 * 与 `collab-client.ts` 保持完全一致的鉴权与信封解包规范：
 * - 优先使用显式 `options.token`，缺省读取 `sessionStorage.getItem('psb.studio.token')`；
 * - 始终附带 `credentials: 'same-origin'`；
 * - 不修改 `client.ts` / `types.ts`，保持 R2-A / R2-B 并行隔离。
 */

import type { ApiFailure, ApiResult, ErrorKind, ImportScanPayload } from './types.js';

const TOKEN_STORAGE_KEY = 'psb.studio.token';

export type AssetReferenceKindView =
  | 'single-work'
  | 'series-member'
  | 'series-cover'
  | 'page-catalog'
  | 'page-block-binding'
  | 'watermark-logo';

export interface AssetReferenceView {
  readonly kind: AssetReferenceKindView;
  readonly id: string;
}

export interface AssetReferencesPayload {
  readonly id: string;
  readonly references: readonly AssetReferenceView[];
}

export interface DeleteAssetPayload {
  readonly id: string;
  readonly trashPath: string;
  readonly fileMissing?: boolean;
}

export type DeleteAssetResult =
  | { readonly ok: true; readonly value: DeleteAssetPayload }
  | (ApiFailure & { readonly references?: readonly AssetReferenceView[] });

export type TrashItemKindView = 'asset' | 'work' | 'collection' | 'page';
export type ContentTrashKindView = 'work' | 'collection' | 'page';

export interface TrashedItemReferencesView {
  readonly collectionIds: readonly string[];
  readonly pageIds: readonly string[];
  readonly workIds: readonly string[];
  readonly childCollectionIds: readonly string[];
  readonly childPageIds: readonly string[];
  readonly navigationSlots: readonly number[];
}

export interface TrashedItemView {
  readonly kind: TrashItemKindView;
  readonly id: string;
  readonly title: string;
  readonly originalPath: string;
  readonly trashPath: string;
  readonly deletedAt: string;
  readonly detached: readonly string[];
  readonly references: TrashedItemReferencesView;
  readonly fileMissing: boolean;
}

export interface TrashCategoryCountsView {
  readonly all: number;
  readonly asset: number;
  readonly work: number;
  readonly collection: number;
  readonly page: number;
}

export interface TrashListPayload {
  readonly items: readonly TrashedItemView[];
  readonly counts: TrashCategoryCountsView;
}

export interface RestoreTrashedContentPayload {
  readonly kind: ContentTrashKindView;
  readonly id: string;
  readonly title: string;
  readonly changedPaths: readonly string[];
  readonly commit: string | null;
  readonly reattachedCollectionIds?: readonly string[];
  readonly skippedCollectionIds?: readonly string[];
  readonly reattachedWorkIds?: readonly string[];
  readonly skippedWorkIds?: readonly string[];
  readonly parentPromotedToRoot?: boolean;
  readonly hadNavigationSlots?: boolean;
  readonly adjustedAddresses?: Readonly<Record<string, string>>;
  readonly checkRecommended?: boolean;
}

export type RestoreTrashedContentResult =
  | { readonly ok: true; readonly value: RestoreTrashedContentPayload }
  | (ApiFailure & { readonly missingAssetIds?: readonly string[] });

export interface PurgeTrashedContentPayload {
  readonly kind: ContentTrashKindView;
  readonly id: string;
  readonly removedFile: boolean;
}

export interface TrashedAssetEntryView {
  readonly id: string;
  readonly title: string;
  readonly originalPath: string;
  readonly trashPath: string;
  readonly deletedAt: string;
  readonly fileMissing?: boolean;
}

export interface TrashAssetsListPayload {
  readonly items: readonly TrashedAssetEntryView[];
}

export interface RestoreTrashedAssetPayload {
  readonly asset: {
    readonly id: string;
    readonly title: string;
    readonly originalPath: string;
  };
  readonly changedPaths: readonly string[];
}

export interface PurgeTrashedAssetPayload {
  readonly id: string;
  readonly removedFile: boolean;
}

export interface TimelineCommitDiffPayload {
  readonly commit: string;
  readonly files: readonly string[];
  readonly diff: string;
  readonly truncated: boolean;
}

export interface TimelineRestorePayload {
  readonly restoredCommitId: string;
  readonly targetCommitId: string;
  readonly previousCommitId: string;
  readonly snapshotCommitId: string | null;
  readonly checkRecommended: boolean;
}

export interface ChangePasswordPayload {
  readonly changed: boolean;
  readonly authenticated: boolean;
}

export interface SafetyClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly token?: string;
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

function statusToErrorKind(status: number): ErrorKind {
  if (status === 401 || status === 403 || status === 429) {
    return 'precondition';
  }
  if (status === 423) {
    return 'locked';
  }
  if (status === 400 || status === 404 || status === 415) {
    return 'usage';
  }
  return 'internal';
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

export interface SafetyClient {
  scanImport(input: {
    readonly directory: string;
    readonly recursive?: boolean;
    readonly append?: boolean;
  }): Promise<ApiResult<ImportScanPayload>>;
  getAssetReferences(assetId: string): Promise<ApiResult<AssetReferencesPayload>>;
  deleteAssetToTrash(assetId: string): Promise<DeleteAssetResult>;
  listTrash(kind?: TrashItemKindView): Promise<ApiResult<TrashListPayload>>;
  listTrashedAssets(): Promise<ApiResult<TrashAssetsListPayload>>;
  restoreTrashedAsset(assetId: string): Promise<ApiResult<RestoreTrashedAssetPayload>>;
  purgeTrashedAsset(assetId: string): Promise<ApiResult<PurgeTrashedAssetPayload>>;
  restoreTrashedContent(
    kind: ContentTrashKindView,
    id: string,
  ): Promise<RestoreTrashedContentResult>;
  purgeTrashedContent(
    kind: ContentTrashKindView,
    id: string,
  ): Promise<ApiResult<PurgeTrashedContentPayload>>;
  getTimelineCommitDiff(commit: string): Promise<ApiResult<TimelineCommitDiffPayload>>;
  restoreTimelineCommit(commit: string): Promise<ApiResult<TimelineRestorePayload>>;
  changeServerPassword(input: {
    readonly currentPassword: string;
    readonly newPassword: string;
  }): Promise<ApiResult<ChangePasswordPayload>>;
}

export function createSafetyClient(options: SafetyClientOptions = {}): SafetyClient {
  const fetchFn = options.fetchImpl ?? fetch;

  async function requestJson<T>(
    path: string,
    init?: { readonly method?: 'GET' | 'POST'; readonly body?: unknown },
  ): Promise<ApiResult<T>> {
    const method = init?.method ?? 'GET';
    const headers = new Headers();
    const token = options.token ?? readStoredToken();
    if (token !== undefined && token.length > 0) {
      headers.set('x-psb-token', token);
    }
    if (method === 'POST') {
      headers.set('content-type', 'application/json');
    }
    let response: Response;
    try {
      response = await fetchFn(path, {
        method,
        headers,
        credentials: 'same-origin',
        ...(method === 'POST' ? { body: JSON.stringify(init?.body ?? {}) } : {}),
      });
    } catch {
      return { ok: false, errorKind: 'env' };
    }
    const parsed = await readJson(response);
    if (
      response.status === 401 &&
      typeof window !== 'undefined' &&
      typeof parsed === 'object' &&
      parsed !== null &&
      'precondition' in parsed &&
      typeof (parsed as { precondition?: unknown }).precondition === 'object' &&
      (parsed as { precondition?: { reason?: unknown } }).precondition?.reason === 'session'
    ) {
      window.dispatchEvent(new CustomEvent('psb:session-expired'));
    }
    if (isEnvelope<T>(parsed)) {
      return parsed;
    }
    return { ok: false, errorKind: statusToErrorKind(response.status) };
  }

  return {
    scanImport: (input) =>
      requestJson<ImportScanPayload>('/api/import/scan', { method: 'POST', body: input }),
    getAssetReferences: (assetId) =>
      requestJson<AssetReferencesPayload>(
        `/api/content/asset/${encodeURIComponent(assetId)}/references`,
      ),
    deleteAssetToTrash: async (assetId) =>
      requestJson<DeleteAssetPayload>(`/api/content/asset/${encodeURIComponent(assetId)}/delete`, {
        method: 'POST',
        body: { confirm: true },
      }),
    listTrash: (kind) =>
      requestJson<TrashListPayload>(
        kind === undefined ? '/api/trash' : `/api/trash?kind=${encodeURIComponent(kind)}`,
      ),
    listTrashedAssets: () => requestJson<TrashAssetsListPayload>('/api/trash/assets'),
    restoreTrashedAsset: (assetId) =>
      requestJson<RestoreTrashedAssetPayload>(
        `/api/trash/assets/${encodeURIComponent(assetId)}/restore`,
        { method: 'POST', body: { confirm: true } },
      ),
    purgeTrashedAsset: (assetId) =>
      requestJson<PurgeTrashedAssetPayload>(
        `/api/trash/assets/${encodeURIComponent(assetId)}/purge`,
        { method: 'POST', body: { confirm: true, permanent: true } },
      ),
    restoreTrashedContent: async (kind, id) => {
      const plural = kind === 'work' ? 'works' : kind === 'collection' ? 'collections' : 'pages';
      return requestJson<RestoreTrashedContentPayload>(
        `/api/trash/${plural}/${encodeURIComponent(id)}/restore`,
        { method: 'POST', body: { confirm: true } },
      );
    },
    purgeTrashedContent: (kind, id) => {
      const plural = kind === 'work' ? 'works' : kind === 'collection' ? 'collections' : 'pages';
      return requestJson<PurgeTrashedContentPayload>(
        `/api/trash/${plural}/${encodeURIComponent(id)}/purge`,
        { method: 'POST', body: { confirm: true, permanent: true } },
      );
    },
    getTimelineCommitDiff: (commit) =>
      requestJson<TimelineCommitDiffPayload>(`/api/timeline/${encodeURIComponent(commit)}/diff`),
    restoreTimelineCommit: (commit) =>
      requestJson<TimelineRestorePayload>('/api/timeline/restore', {
        method: 'POST',
        body: { commit, confirm: true },
      }),
    changeServerPassword: (input) =>
      requestJson<ChangePasswordPayload>('/api/auth/change-password', {
        method: 'POST',
        body: input,
      }),
  };
}
