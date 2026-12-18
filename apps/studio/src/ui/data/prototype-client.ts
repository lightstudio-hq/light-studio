/**
 * 同源交互原型工坊 HTTP 客户端（ADR-0113 / Track 2B）：
 * - 对接 `/api/ai/prototypes*`，固定携带 `x-psb-token` 与 `credentials: 'same-origin'`；
 * - 提供清单、读写、检查、自动修复、转正、加入首页与预览 URL 构造。
 */

export type PrototypeStatusView = 'draft' | 'ready' | 'staged' | 'promoted';
export type PrototypeTargetPageKindView = 'home' | 'gallery' | 'about' | 'detail-preset' | 'custom';
export type PrototypeVerdictView = 'green' | 'yellow' | 'red';
export type PrototypePreviewToneView = 'dark' | 'light';
export type PrototypePreviewMotionView = 'normal' | 'reduced';

export interface PrototypeManifestView {
  readonly version: 1;
  readonly id: string;
  readonly title: string;
  readonly summary?: string;
  readonly status: PrototypeStatusView;
  readonly targetPageKinds: readonly PrototypeTargetPageKindView[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly suggestedBlockId?: string;
  readonly suggestedVersion?: string;
  readonly promotedProposalId?: string;
  readonly promotedBlockId?: string;
  readonly promotedVersion?: string;
}

export interface PrototypeAuditIssueView {
  readonly source: 'html' | 'css' | 'script' | 'visual' | 'manifest';
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: string;
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}

export interface PrototypeCheckReportView {
  readonly protoId: string;
  readonly passed: boolean;
  readonly verdict: PrototypeVerdictView;
  readonly checkedAt: string;
  readonly issues: readonly PrototypeAuditIssueView[];
  readonly errorCount: number;
  readonly warningCount: number;
}

export interface PrototypeWorkspaceView {
  readonly manifest: PrototypeManifestView;
  readonly files: Readonly<Record<string, string | undefined>>;
}

export interface PrototypePromotePayloadView {
  readonly dryRun: boolean;
  readonly mode: 'dry-run' | 'staged' | 'promoted';
  readonly protoId: string;
  readonly blockId: string;
  readonly version: string;
  readonly targetDir: string;
  readonly proposalId?: string;
  readonly commitId?: string | null;
  readonly addedToPageId?: string;
  readonly checkReport: PrototypeCheckReportView;
}

export interface PrototypeApiFailure {
  readonly ok: false;
  readonly errorKind: string;
  readonly message?: string;
  readonly precondition?: Readonly<{ reason: string; path?: string }>;
  readonly usage?: Readonly<{ arg: string; expected?: string; received?: string }>;
  readonly reason?: string;
}

export type PrototypeApiResult<T> = { readonly ok: true; readonly value: T } | PrototypeApiFailure;

export interface PrototypeClient {
  list(): Promise<PrototypeApiResult<{ readonly prototypes: readonly PrototypeManifestView[] }>>;
  read(
    protoId: string,
  ): Promise<PrototypeApiResult<{ readonly prototype: PrototypeWorkspaceView }>>;
  init(input: {
    readonly id: string;
    readonly title?: string;
    readonly targetPageKinds?: readonly PrototypeTargetPageKindView[];
    readonly html?: string;
    readonly css?: string;
    readonly script?: string;
    readonly dataJson?: string;
  }): Promise<
    PrototypeApiResult<{ readonly protoId: string; readonly manifest: PrototypeManifestView }>
  >;
  cloneBlock(input: {
    readonly fromBlockId: string;
    readonly newProtoId: string;
    readonly familyId?: string;
    readonly version?: string;
    readonly title?: string;
  }): Promise<PrototypeApiResult<{ readonly protoId: string; readonly version: string }>>;
  save(
    protoId: string,
    patch: {
      readonly title?: string;
      readonly targetPageKinds?: readonly PrototypeTargetPageKindView[];
      readonly html?: string;
      readonly css?: string;
      readonly script?: string;
      readonly dataJson?: string;
    },
  ): Promise<PrototypeApiResult<{ readonly prototype: PrototypeWorkspaceView }>>;
  check(
    protoId: string,
    options?: { readonly visual?: boolean },
  ): Promise<PrototypeApiResult<{ readonly report: PrototypeCheckReportView }>>;
  autoFix(protoId: string): Promise<
    PrototypeApiResult<{
      readonly autoFixed: boolean;
      readonly fixedReasons: readonly string[];
      readonly report: PrototypeCheckReportView;
    }>
  >;
  promote(
    protoId: string,
    options?: {
      readonly blockId?: string;
      readonly version?: string;
      readonly addToPageId?: string;
      readonly dryRun?: boolean;
    },
  ): Promise<PrototypeApiResult<PrototypePromotePayloadView>>;
  mountHome(
    protoId: string,
    options?: { readonly blockId?: string; readonly version?: string },
  ): Promise<PrototypeApiResult<PrototypePromotePayloadView>>;
  remove(
    protoId: string,
  ): Promise<PrototypeApiResult<{ readonly deleted: boolean; readonly protoId: string }>>;
  buildPreviewUrl(
    protoId: string,
    options: {
      readonly tone: PrototypePreviewToneView;
      readonly motion: PrototypePreviewMotionView;
      readonly photoSeed: number;
    },
  ): string;
}

export interface PrototypeClientOptions {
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

function isEnvelope<T>(body: unknown): body is PrototypeApiResult<T> {
  return typeof body === 'object' && body !== null && 'ok' in body && typeof body.ok === 'boolean';
}

function statusToErrorKind(status: number): string {
  if (status === 401 || status === 403 || status === 429) return 'precondition';
  if (status === 404) return 'usage';
  return 'internal';
}

export function createPrototypeClient(options: PrototypeClientOptions = {}): PrototypeClient {
  const doFetch = options.fetchImpl ?? fetch;

  function resolveToken(): string | undefined {
    return options.token ?? readStoredToken();
  }

  async function request<T>(path: string, init?: RequestInit): Promise<PrototypeApiResult<T>> {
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

  function post<T>(path: string, payload: unknown): Promise<PrototypeApiResult<T>> {
    return request<T>(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  return {
    list() {
      return request('/api/ai/prototypes', { method: 'GET' });
    },
    read(protoId) {
      return request(`/api/ai/prototypes/${encodeURIComponent(protoId)}`, { method: 'GET' });
    },
    init(input) {
      return post('/api/ai/prototypes/init', input);
    },
    cloneBlock(input) {
      return post('/api/ai/prototypes/clone-block', input);
    },
    save(protoId, patch) {
      return post(`/api/ai/prototypes/${encodeURIComponent(protoId)}/save`, patch);
    },
    check(protoId, opts) {
      return post(`/api/ai/prototypes/${encodeURIComponent(protoId)}/check`, opts ?? {});
    },
    autoFix(protoId) {
      return post(`/api/ai/prototypes/${encodeURIComponent(protoId)}/auto-fix`, {});
    },
    promote(protoId, opts) {
      return post(`/api/ai/prototypes/${encodeURIComponent(protoId)}/promote`, opts ?? {});
    },
    mountHome(protoId, opts) {
      return post(`/api/ai/prototypes/${encodeURIComponent(protoId)}/mount-home`, opts ?? {});
    },
    remove(protoId) {
      return post(`/api/ai/prototypes/${encodeURIComponent(protoId)}/delete`, {});
    },
    buildPreviewUrl(protoId, opts) {
      const params = new URLSearchParams({
        tone: opts.tone,
        motion: opts.motion,
        photoSeed: String(opts.photoSeed),
      });
      return `/api/ai/prototypes/${encodeURIComponent(protoId)}/preview?${params.toString()}`;
    },
  };
}
