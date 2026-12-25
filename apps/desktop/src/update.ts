/**
 * 检查更新·手动提示（ADR-0060）：只读清单 + 语义化版本比较，不下载不执行
 * （`ADR-0030` §3.1 红线：未签名产物禁自动更新执行通道；本模块只做「读清单、
 * 比版本、给结论」，下载与安装不存在）。
 *
 * 纯逻辑与传输分离：`checkUpdateFrom` 把 `fetch` 作参数注入，主进程传全局
 * `fetch`，单测喂桩——清单地址校验、形状校验、超时与版本比较全部可离线断言。
 * 失败一律收敛成固定形态枚举（bad-input / unreachable / bad-shape / timeout），
 * 界面按形态查表给固定句子，不把技术报错拼进提示（ADR-0060 §2.2-5）。
 */

/** 更新清单（ADR-0060 §2.1）：`latest` 必填三段版本；notes / url 可选。 */
export interface UpdateManifest {
  readonly latest: string;
  readonly notes: string | null;
  readonly url: string | null;
}

/** 检查失败的固定形态（界面文案查表键；不携带技术细节）。 */
export type UpdateCheckFailure = 'bad-input' | 'unreachable' | 'bad-shape' | 'timeout';

/** 桥 `checkUpdate` 的统一结果信封。 */
export type UpdateCheckResult =
  | Readonly<{ ok: true; manifest: UpdateManifest; current: string; updateAvailable: boolean }>
  | Readonly<{ ok: false; reason: UpdateCheckFailure }>;

/** 默认只读更新清单地址（ADR-0060 / ADR-0116）：用户未保存自定义地址时使用。 */
export const DEFAULT_UPDATE_MANIFEST_URL =
  'https://github.com/lightstudio-hq/light-studio/releases/latest/download/update-manifest.json';

/** 清单取回超时（ADR-0060 §2.2-3：10 秒）。 */
const FETCH_TIMEOUT_MS = 10_000;

/** 更新清单体积上限（64 KiB），防异常大响应占满内存。 */
const MAX_MANIFEST_BYTES = 65_536;

/** 校验 http/https 绝对地址，拒绝控制字符、空白字符与空主机名。 */
function isSafeHttpUrl(value: string): boolean {
  if (value.length === 0 || value.length > 2048) {
    return false;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s]/.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== '';
  } catch {
    return false;
  }
}

/**
 * 语义化三段比较（x.y.z）：左大回 1、右大回 -1、相等回 0。
 * 任一侧不是「三段全是数字」回 null（调用方按 bad-shape 处理）——0 前导与
 * 位数不限（1.02.3 合法，逐段按数值比），负数 / 空段 / 前缀（1.2、1.2.3-rc）
 * 都不算三段数字。
 */
export function compareSemanticVersions(left: string, right: string): number | null {
  const parse = (value: string): readonly number[] | null => {
    const parts = value.split('.');
    if (parts.length !== 3) {
      return null;
    }
    const numbers: number[] = [];
    for (const part of parts) {
      if (!/^\d+$/.test(part)) {
        return null;
      }
      numbers.push(Number(part));
    }
    return numbers;
  };
  const a = parse(left);
  const b = parse(right);
  if (a === null || b === null) {
    return null;
  }
  for (let index = 0; index < 3; index += 1) {
    const first = a[index] ?? 0;
    const second = b[index] ?? 0;
    if (first !== second) {
      return first > second ? 1 : -1;
    }
  }
  return 0;
}

/**
 * 清单形状校验：`latest` 必须是三段数字版本；notes / url 只收非空字符串，其余
 * 类型（含缺失）回 null。url 只认 http/https（开下载页前主进程还会再校验一次，
 * 两道闸都过才到 `shell.openExternal`）。
 */
export function parseUpdateManifest(payload: unknown): UpdateManifest | null {
  if (typeof payload !== 'object' || payload === null) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  const latest = record['latest'];
  if (typeof latest !== 'string' || compareSemanticVersions(latest, '0.0.0') === null) {
    return null;
  }
  const asText = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value : null;
  const url = asText(record['url']);
  if (url !== null && !isSafeHttpUrl(url)) {
    return null;
  }
  return { latest, notes: asText(record['notes']), url };
}

/** 清单地址合法性：只收 http/https 绝对地址（ADR-0060 §2.1；其余协议拒绝）。 */
export function isManifestUrl(value: unknown): value is string {
  return typeof value === 'string' && isSafeHttpUrl(value);
}

/**
 * 取清单并给出结论。任何失败都收敛为固定形态，不向外抛：
 * - 地址不合法（bad-input）在发请求前短路；
 * - 网络/HTTP 层问题（unreachable）与 JSON 解析、形状校验（bad-shape）分开，
 *   超时单独归 timeout（`AbortSignal.timeout` 触发的失败）。
 */
async function readResponseTextBounded(
  response: Response,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'too-large' }
> {
  if (response.body === null) {
    return { ok: true, text: '' };
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'too-large' };
      }
      chunks.push(Buffer.from(value));
    }
    return { ok: true, text: Buffer.concat(chunks).toString('utf8') };
  } finally {
    reader.releaseLock();
  }
}

export async function checkUpdateFrom(
  rawUrl: unknown,
  currentVersion: string,
  fetchImpl: typeof fetch,
): Promise<UpdateCheckResult> {
  const targetUrl =
    rawUrl === undefined || rawUrl === null || (typeof rawUrl === 'string' && rawUrl.trim() === '')
      ? DEFAULT_UPDATE_MANIFEST_URL
      : rawUrl;
  if (!isManifestUrl(targetUrl)) {
    return { ok: false, reason: 'bad-input' };
  }
  let rawText: string;
  try {
    const response = await fetchImpl(targetUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) {
      return { ok: false, reason: 'unreachable' };
    }
    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader !== null) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_MANIFEST_BYTES) {
        await response.body?.cancel().catch(() => undefined);
        return { ok: false, reason: 'bad-shape' };
      }
    }
    const read = await readResponseTextBounded(response, MAX_MANIFEST_BYTES);
    if (!read.ok) {
      return { ok: false, reason: 'bad-shape' };
    }
    rawText = read.text;
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return { ok: false, reason: 'timeout' };
    }
    return { ok: false, reason: 'unreachable' };
  }
  if (Buffer.byteLength(rawText, 'utf8') > MAX_MANIFEST_BYTES) {
    return { ok: false, reason: 'bad-shape' };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return { ok: false, reason: 'bad-shape' };
  }
  const manifest = parseUpdateManifest(payload);
  if (manifest === null) {
    return { ok: false, reason: 'bad-shape' };
  }
  const comparison = compareSemanticVersions(manifest.latest, currentVersion);
  if (comparison === null) {
    return { ok: false, reason: 'bad-shape' };
  }
  return { ok: true, manifest, current: currentVersion, updateAvailable: comparison > 0 };
}
