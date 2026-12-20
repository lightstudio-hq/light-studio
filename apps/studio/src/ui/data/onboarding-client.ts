/**
 * Track 1B 独占接入向导 HTTP 客户端（不修改并行线共享的 `client.ts` / `types.ts`）。
 *
 * 与 `client.ts` 保持同一鉴权与信封解包口径：
 * - 从 `sessionStorage.getItem('psb.studio.token')` 读取令牌并附带 `x-psb-token`；
 * - 所有请求显式携带 `credentials: 'same-origin'`；
 * - 统一解包 `StudioEnvelope`（`{ ok: true, value }` / `{ ok: false, errorKind }`）。
 */

import type { ApiFailure, ApiResult } from './types.js';

export type SafetyTierView = 'auto' | 'tiered' | 'staging';

export interface AiPolicyConfigView {
  readonly version: 1;
  readonly safetyTier: SafetyTierView;
  readonly updatedAt: string;
}

export interface McpProbeResultView {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly serverInfo: { readonly name: string; readonly version: string } | null;
  readonly toolCount: number;
  readonly error?: string;
}

export type McpTokenScopeView = 'read-only' | 'read-write';

export interface AiOnboardingPromptView {
  readonly safetyTier: SafetyTierView;
  readonly prompt: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cliCommand: string;
  readonly remoteEndpointUrl?: string;
  readonly remoteOriginConfigured?: boolean;
  readonly remoteTransport?: 'http-json-rpc';
  readonly bearerHeaderName?: 'Authorization';
}

export interface McpTokenSummaryView {
  readonly tokenId: string;
  readonly label: string;
  readonly prefix: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
  readonly revokedAt?: string;
  readonly scope?: McpTokenScopeView;
  readonly expiresAt?: string;
  readonly expired?: boolean;
  readonly active: boolean;
}

export interface McpTokensListPayload {
  readonly tokens: readonly McpTokenSummaryView[];
}

export interface IssueMcpTokenPayload {
  readonly token: McpTokenSummaryView;
  readonly plaintextToken: string;
}

export interface RevokeMcpTokenPayload {
  readonly revoked: boolean;
  readonly tokenId: string;
}

export type McpAuditFilterView = 'all' | 'blocked';

export interface McpAuditEntryView {
  readonly ts: string;
  readonly tokenId: string | null;
  readonly label: string | null;
  readonly source: string;
  readonly method: string;
  readonly tool?: string;
  readonly outcome: string;
  readonly status: number;
  readonly durationMs: number;
}

export interface McpAuditListPayload {
  readonly events: readonly McpAuditEntryView[];
  readonly total: number;
}

export interface McpBundleDownloadView {
  readonly fileName: string;
  readonly bytes: number;
  readonly blob: Blob;
}

export interface OnboardingClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly token?: string;
}

export interface OnboardingClient {
  testMcpConnection(): Promise<ApiResult<McpProbeResultView>>;
  downloadMcpBundle(): Promise<ApiResult<McpBundleDownloadView>>;
  getAiPrompt(
    safetyTier?: SafetyTierView,
    locale?: string,
  ): Promise<ApiResult<AiOnboardingPromptView>>;
  getAiPolicy(): Promise<ApiResult<AiPolicyConfigView>>;
  setAiPolicy(safetyTier: SafetyTierView): Promise<ApiResult<AiPolicyConfigView>>;
  listMcpTokens(): Promise<ApiResult<McpTokensListPayload>>;
  issueMcpToken(
    label: string,
    options?: { readonly scope?: McpTokenScopeView; readonly expiresAt?: string },
  ): Promise<ApiResult<IssueMcpTokenPayload>>;
  revokeMcpToken(tokenId: string): Promise<ApiResult<RevokeMcpTokenPayload>>;
  listMcpAudit(options?: {
    readonly limit?: number;
    readonly filter?: McpAuditFilterView;
    readonly tokenId?: string;
  }): Promise<ApiResult<McpAuditListPayload>>;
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

function parseContentDispositionFilename(header: string | null): string | undefined {
  if (header === null || header.length === 0) {
    return undefined;
  }
  const quoted = /filename="([^"]+)"/iu.exec(header);
  if (quoted?.[1] !== undefined && quoted[1].trim().length > 0) {
    return quoted[1].trim();
  }
  const bare = /filename=([^;]+)/iu.exec(header);
  if (bare?.[1] !== undefined && bare[1].trim().length > 0) {
    return bare[1].trim();
  }
  return undefined;
}

function emitIfSessionExpired(status: number, body: unknown): void {
  if (
    status !== 401 ||
    typeof window === 'undefined' ||
    typeof body !== 'object' ||
    body === null
  ) {
    return;
  }
  const candidate = body as {
    readonly ok?: unknown;
    readonly errorKind?: unknown;
    readonly reason?: unknown;
    readonly precondition?: { readonly reason?: unknown };
  };
  if (
    candidate.ok === false &&
    candidate.errorKind === 'precondition' &&
    (candidate.reason === 'session' || candidate.precondition?.reason === 'session')
  ) {
    window.dispatchEvent(new CustomEvent('psb:session-expired'));
  }
}

export function createOnboardingClient(options: OnboardingClientOptions = {}): OnboardingClient {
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
    emitIfSessionExpired(response.status, body);
    if (isEnvelope<T>(body)) {
      return body;
    }
    return failure(statusToErrorKind(response.status));
  }

  return {
    testMcpConnection: () =>
      requestJson<McpProbeResultView>('/api/mcp/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),

    downloadMcpBundle: async () => {
      let response: Response;
      try {
        response = await doFetch('/api/mcp/bundle', {
          method: 'GET',
          credentials: 'same-origin',
          headers: buildHeaders(),
        });
      } catch {
        return failure('env');
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.toLowerCase().includes('application/json')) {
        const body = await readJsonSafe(response);
        emitIfSessionExpired(response.status, body);
        if (isEnvelope<McpBundleDownloadView>(body)) {
          return body;
        }
        return failure(statusToErrorKind(response.status));
      }
      if (!response.ok) {
        return failure(statusToErrorKind(response.status));
      }
      const blob = await response.blob();
      const fileName =
        parseContentDispositionFilename(response.headers.get('content-disposition')) ??
        'light-studio.mcpb';
      return {
        ok: true,
        value: {
          fileName,
          bytes: blob.size,
          blob,
        },
      };
    },

    getAiPrompt: (safetyTier, locale) => {
      const params = new URLSearchParams();
      if (safetyTier !== undefined) {
        params.set('safetyTier', safetyTier);
      }
      if (locale !== undefined && locale.trim().length > 0) {
        params.set('locale', locale.trim());
      }
      const query = params.toString();
      const qs = query.length === 0 ? '' : `?${query}`;
      return requestJson<AiOnboardingPromptView>(`/api/ai/prompt${qs}`);
    },

    getAiPolicy: () => requestJson<AiPolicyConfigView>('/api/ai/policy'),

    setAiPolicy: (safetyTier) =>
      requestJson<AiPolicyConfigView>('/api/ai/policy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ safetyTier }),
      }),

    listMcpTokens: () => requestJson<McpTokensListPayload>('/api/mcp/tokens'),

    issueMcpToken: (label, tokenOptions) =>
      requestJson<IssueMcpTokenPayload>('/api/mcp/tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          label,
          ...(tokenOptions?.scope === undefined ? {} : { scope: tokenOptions.scope }),
          ...(tokenOptions?.expiresAt === undefined ? {} : { expiresAt: tokenOptions.expiresAt }),
        }),
      }),

    revokeMcpToken: (tokenId) =>
      requestJson<RevokeMcpTokenPayload>(`/api/mcp/tokens/${encodeURIComponent(tokenId)}/revoke`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),

    listMcpAudit: (auditOptions) => {
      const params = new URLSearchParams();
      if (auditOptions?.limit !== undefined) {
        params.set('limit', String(auditOptions.limit));
      }
      if (auditOptions?.filter !== undefined) {
        params.set('filter', auditOptions.filter);
      }
      if (auditOptions?.tokenId !== undefined && auditOptions.tokenId.trim() !== '') {
        params.set('tokenId', auditOptions.tokenId.trim());
      }
      const query = params.toString();
      return requestJson<McpAuditListPayload>(
        query.length === 0 ? '/api/mcp/audit' : `/api/mcp/audit?${query}`,
      );
    },
  };
}
