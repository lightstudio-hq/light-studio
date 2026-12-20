/**
 * Track 1D 专属 `/api/proposals*` 与 `/api/ai/policy` HTTP 客户端（ADR-0111）。
 *
 * - 从 `sessionStorage.getItem('psb.studio.token')` 读取 `x-psb-token`；
 * - 固定携带 `credentials: 'same-origin'` 并按 Studio 信封约定解包。
 */

export type SafetyTierView = 'auto' | 'tiered' | 'staging';

export interface AiPolicyConfigView {
  readonly version: 1;
  readonly safetyTier: SafetyTierView;
  readonly updatedAt: string;
}

export type ProposalStatusView = 'pending' | 'applied' | 'partially-applied' | 'discarded';
export type ProposalRiskLevelView = 'low' | 'medium' | 'high';

export interface ProposalItemView {
  readonly id: string;
  readonly title: string;
  readonly meta?: string;
  readonly operation: string;
  readonly targetKind: string;
  readonly targetId: string;
  readonly targetPath?: string;
  readonly risk: ProposalRiskLevelView;
  readonly selectedByDefault?: boolean;
  readonly status?: 'pending' | 'applied' | 'skipped' | 'discarded';
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
  readonly patch?: Readonly<Record<string, unknown>>;
}

export interface ProposalRecordView {
  readonly version: 1;
  readonly id: string;
  readonly title: string;
  readonly summary?: string;
  readonly createdBy?: string;
  readonly status: ProposalStatusView;
  readonly safetyTier: SafetyTierView;
  readonly baseRevision: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly items: readonly ProposalItemView[];
  readonly overlay?: {
    readonly passed: boolean;
    readonly errorCount: number;
    readonly warningCount: number;
    readonly previewPageIds?: readonly string[];
  };
  readonly appliedItemIds?: readonly string[];
  readonly commitId?: string;
}

export interface ProposalsListPayload {
  readonly proposals: readonly ProposalRecordView[];
  readonly policy?: AiPolicyConfigView;
  readonly currentRevision?: string;
}

export interface ProposalPreviewPayload {
  readonly proposalId: string;
  readonly pageId: string;
  readonly pageTitle: string;
  readonly beforeHtml: string;
  readonly afterHtml: string;
}

export interface ProposalApplyPayload {
  readonly proposal: ProposalRecordView;
  readonly commitId: string | null;
  readonly revision: string | null;
  readonly touchedPaths: readonly string[];
}

export interface ProposalDiscardPayload {
  readonly proposal: ProposalRecordView;
}

export interface ProposalsApiFailure {
  readonly ok: false;
  readonly errorKind: string;
  readonly precondition?: Readonly<{ reason: string; path?: string }>;
  readonly usage?: Readonly<{ arg: string; expected?: string; received?: string }>;
  readonly reason?: string;
}

export type ProposalsApiResult<T> = { readonly ok: true; readonly value: T } | ProposalsApiFailure;

export interface ProposalsClient {
  getPolicy(): Promise<ProposalsApiResult<AiPolicyConfigView>>;
  setPolicy(safetyTier: SafetyTierView): Promise<ProposalsApiResult<AiPolicyConfigView>>;
  listProposals(): Promise<ProposalsApiResult<ProposalsListPayload>>;
  previewProposal(
    id: string,
    options?: { readonly itemIds?: readonly string[]; readonly locale?: string },
  ): Promise<ProposalsApiResult<ProposalPreviewPayload>>;
  applyProposal(
    id: string,
    itemIds: readonly string[],
    expectedRevision?: string,
  ): Promise<ProposalsApiResult<ProposalApplyPayload>>;
  discardProposal(id: string): Promise<ProposalsApiResult<ProposalDiscardPayload>>;
}

export interface ProposalsClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly token?: string;
}

const TOKEN_STORAGE_KEY = 'psb.studio.token';

function readStoredToken(): string | undefined {
  if (typeof sessionStorage === 'undefined') {
    return undefined;
  }
  return sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? undefined;
}

function isEnvelope<T>(body: unknown): body is ProposalsApiResult<T> {
  return typeof body === 'object' && body !== null && 'ok' in body && typeof body.ok === 'boolean';
}

function statusToErrorKind(status: number): string {
  if (status === 401 || status === 403 || status === 429) {
    return 'precondition';
  }
  if (status === 404) {
    return 'usage';
  }
  return 'internal';
}

export function createProposalsClient(options: ProposalsClientOptions = {}): ProposalsClient {
  const doFetch = options.fetchImpl ?? fetch;

  function resolveToken(): string | undefined {
    return options.token ?? readStoredToken();
  }

  async function request<T>(path: string, init?: RequestInit): Promise<ProposalsApiResult<T>> {
    const headers = new Headers(init?.headers);
    const token = resolveToken();
    if (token !== undefined) {
      headers.set('x-psb-token', token);
    }
    let response: Response;
    try {
      response = await doFetch(path, { credentials: 'same-origin', ...init, headers });
    } catch {
      return { ok: false, errorKind: 'env' };
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (isEnvelope<T>(body)) {
      return body;
    }
    return { ok: false, errorKind: statusToErrorKind(response.status) };
  }

  function post<T>(path: string, payload: unknown): Promise<ProposalsApiResult<T>> {
    return request<T>(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  return {
    getPolicy: () => request<AiPolicyConfigView>('/api/ai/policy'),
    setPolicy: (safetyTier) => post<AiPolicyConfigView>('/api/ai/policy', { safetyTier }),
    listProposals: () => request<ProposalsListPayload>('/api/proposals'),
    previewProposal: (id, opts) => {
      const params = new URLSearchParams();
      if (opts?.itemIds !== undefined) {
        params.set('itemIds', opts.itemIds.join(','));
      }
      if (opts?.locale !== undefined && opts.locale !== '') {
        params.set('locale', opts.locale);
      }
      const qs = params.toString();
      const base = `/api/proposals/${encodeURIComponent(id)}/preview`;
      return request<ProposalPreviewPayload>(qs === '' ? base : `${base}?${qs}`);
    },
    applyProposal: (id, itemIds, expectedRevision) =>
      post<ProposalApplyPayload>(`/api/proposals/${encodeURIComponent(id)}/apply`, {
        itemIds: [...itemIds],
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
      }),
    discardProposal: (id) =>
      post<ProposalDiscardPayload>(`/api/proposals/${encodeURIComponent(id)}/discard`, {}),
  };
}
