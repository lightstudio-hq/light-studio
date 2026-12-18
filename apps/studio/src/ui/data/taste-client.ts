/**
 * `#/ai`「摄影品味档案」HTTP 客户端（`.studio/TASTE.md`）。
 *
 * 与 `client.ts` / `onboarding-client.ts` 保持同一鉴权与信封解包口径：
 * - 从 `sessionStorage.getItem('psb.studio.token')` 读取令牌并附带 `x-psb-token`；
 * - 所有请求显式携带 `credentials: 'same-origin'`；
 * - 统一解包 `StudioEnvelope`（`{ ok: true, value }` / `{ ok: false, errorKind }`）。
 */

import type { ApiFailure, ApiResult } from './types.js';

export type TasteSpacingPreferenceView = 'airy' | 'dense' | 'spacious';
export type TasteTonePreferenceView = 'carbon' | 'warm-slate' | 'paper';
export type TasteVoicePreferenceView = 'restraint' | 'narrative' | 'minimal';
export type TasteWatermarkPreferenceView = 'none' | 'corner' | 'footer';

export interface TasteProfileView {
  readonly version: 1;
  readonly spacing: TasteSpacingPreferenceView;
  readonly tone: TasteTonePreferenceView;
  readonly voice: TasteVoicePreferenceView;
  readonly watermark: TasteWatermarkPreferenceView;
  readonly rules: readonly string[];
  readonly notes?: string;
  readonly preferredFamilies?: readonly string[];
  readonly updatedAt: string;
  readonly source?: 'heuristic' | 'manual';
}

export interface SaveTasteProfileInput {
  readonly spacing: TasteSpacingPreferenceView;
  readonly tone: TasteTonePreferenceView;
  readonly voice: TasteVoicePreferenceView;
  readonly watermark: TasteWatermarkPreferenceView;
  readonly rules: readonly string[];
  readonly notes?: string;
  readonly preferredFamilies?: readonly string[];
  readonly source?: 'heuristic' | 'manual';
}

export interface TasteClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly token?: string;
}

export interface TasteClient {
  getTasteProfile(): Promise<ApiResult<TasteProfileView>>;
  saveTasteProfile(input: SaveTasteProfileInput): Promise<ApiResult<TasteProfileView>>;
}

const TOKEN_STORAGE_KEY = 'psb.studio.token';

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

async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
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
  if (status === 404) {
    return 'usage';
  }
  return 'internal';
}

function failure(errorKind: ApiFailure['errorKind']): ApiFailure {
  return { ok: false, errorKind };
}

export function createTasteClient(options: TasteClientOptions = {}): TasteClient {
  const doFetch = options.fetchImpl ?? fetch;

  function buildHeaders(extra?: Record<string, string>): Headers {
    const headers = new Headers(extra);
    const activeToken = options.token ?? readStoredToken();
    if (activeToken !== undefined) {
      headers.set('x-psb-token', activeToken);
    }
    return headers;
  }

  async function requestJson<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
    const headers = buildHeaders(
      init?.headers instanceof Headers
        ? undefined
        : (init?.headers as Record<string, string> | undefined),
    );
    let response: Response;
    try {
      response = await doFetch(path, {
        credentials: 'same-origin',
        ...init,
        headers,
      });
    } catch {
      return failure('env');
    }
    const body = await readJsonSafe(response);
    if (isEnvelope<T>(body)) {
      return body;
    }
    return failure(statusToErrorKind(response.status));
  }

  return {
    getTasteProfile: () => requestJson<TasteProfileView>('/api/ai/taste'),

    saveTasteProfile: (input) =>
      requestJson<TasteProfileView>('/api/ai/taste', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      }),
  };
}
