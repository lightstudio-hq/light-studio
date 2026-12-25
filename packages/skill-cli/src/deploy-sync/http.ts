const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_MS = 250;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

export interface DeployFetchRetryOptions {
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly retryBaseMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function retryDelayMs(res: Response | null, attempt: number, baseMs: number): number {
  const retryAfter = res?.headers?.get('retry-after');
  if (typeof retryAfter === 'string' && retryAfter.trim() !== '') {
    const seconds = Number(retryAfter.trim());
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(5000, Math.round(seconds * 1000));
    }
  }
  return Math.min(5000, baseMs * 2 ** attempt);
}

function isAbortOrTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

export async function fetchWithTimeoutAndRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  options: DeployFetchRetryOptions = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryBaseMs = options.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;

  const isExternalAborted = (): boolean => init.signal?.aborted === true;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (isExternalAborted()) {
      throw init.signal?.reason instanceof Error
        ? init.signal.reason
        : new DOMException('Aborted', 'AbortError');
    }
    const signal =
      init.signal !== undefined && init.signal !== null
        ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
    try {
      const res = await fetchImpl(url, {
        ...init,
        signal,
      });
      if (RETRYABLE_STATUSES.has(res.status) && attempt < maxRetries) {
        const delay = retryDelayMs(res, attempt, retryBaseMs);
        await res.text().catch(() => '');
        if (delay > 0) await sleep(delay);
        continue;
      }
      return res;
    } catch (error) {
      lastError = error;
      if (isExternalAborted() || attempt >= maxRetries || isAbortOrTimeoutError(error)) {
        throw error;
      }
      const delay = retryDelayMs(null, attempt, retryBaseMs);
      if (delay > 0) await sleep(delay);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
