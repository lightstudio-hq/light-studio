/**
 * 检查更新·手动提示的壳侧单测（ADR-0060 §4）：语义化比较五组、清单形状校验
 * 退化、地址校验与超时形态。fetch 作参数注入（checkUpdateFrom），全程离线。
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_UPDATE_MANIFEST_URL,
  checkUpdateFrom,
  compareSemanticVersions,
  isManifestUrl,
  parseUpdateManifest,
} from '../../../apps/desktop/src/update.js';

const okFetch =
  (body: unknown): typeof fetch =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

describe('compareSemanticVersions（语义化三段）', () => {
  it('五组基线：相等 / 主版本 / 次版本 / 修订号多位 / 坏版本号', () => {
    expect(compareSemanticVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareSemanticVersions('2.0.0', '1.9.9')).toBe(1);
    expect(compareSemanticVersions('1.2.4', '1.2.10')).toBe(-1);
    expect(compareSemanticVersions('1.10.0', '1.9.0')).toBe(1);
    expect(compareSemanticVersions('1.2', '1.2.3')).toBeNull();
    expect(compareSemanticVersions('abc', '1.2.3')).toBeNull();
    expect(compareSemanticVersions('1.2.3-rc1', '1.2.3')).toBeNull();
  });
});

describe('parseUpdateManifest（清单形状）', () => {
  it('完整清单取 latest/notes/url；缺省项回 null', () => {
    expect(
      parseUpdateManifest({ latest: '1.0.0', notes: '说明', url: 'https://x.example' }),
    ).toEqual({
      latest: '1.0.0',
      notes: '说明',
      url: 'https://x.example',
    });
    expect(parseUpdateManifest({ latest: '1.0.0' })).toEqual({
      latest: '1.0.0',
      notes: null,
      url: null,
    });
  });

  it('损坏退化：非对象 / 缺 latest / 坏版本 / 非 http(s) 的 url 都回 null', () => {
    expect(parseUpdateManifest(null)).toBeNull();
    expect(parseUpdateManifest('1.0.0')).toBeNull();
    expect(parseUpdateManifest({})).toBeNull();
    expect(parseUpdateManifest({ latest: 'not-semver' })).toBeNull();
    expect(parseUpdateManifest({ latest: '1.0.0', url: 'javascript:alert(1)' })).toBeNull();
    expect(parseUpdateManifest({ latest: '1.0.0', url: 'https://example.com/\nfoo' })).toBeNull();
    expect(parseUpdateManifest({ latest: '1.0.0', url: 'https://' })).toBeNull();
  });
});

describe('isManifestUrl（清单地址）', () => {
  it('只收 http/https 绝对地址', () => {
    expect(isManifestUrl('https://example.com/latest.json')).toBe(true);
    expect(isManifestUrl('http://127.0.0.1:9/latest.json')).toBe(true);
    expect(isManifestUrl('ftp://example.com/latest.json')).toBe(false);
    expect(isManifestUrl('file:///C:/latest.json')).toBe(false);
    expect(isManifestUrl('https://example.com/a\u0000b.json')).toBe(false);
    expect(isManifestUrl('https://')).toBe(false);
    expect(isManifestUrl('')).toBe(false);
    expect(isManifestUrl(123)).toBe(false);
  });
});

describe('checkUpdateFrom（注入 fetch 的离线链路）', () => {
  const CURRENT = '0.0.0';

  it('未配置地址时回退默认只读清单地址；非法非空输入仍短路 bad-input', async () => {
    const requestedUrls: string[] = [];
    const probe = ((input: string | URL | Request) => {
      const target =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(target);
      return Promise.resolve(new Response(JSON.stringify({ latest: '0.1.0' }), { status: 200 }));
    }) as typeof fetch;

    expect(DEFAULT_UPDATE_MANIFEST_URL).toBe(
      'https://github.com/lightstudio-hq/light-studio/releases/latest/download/update-manifest.json',
    );
    expect(await checkUpdateFrom(undefined, CURRENT, probe)).toMatchObject({
      ok: true,
      updateAvailable: true,
    });
    expect(await checkUpdateFrom('', CURRENT, probe)).toMatchObject({
      ok: true,
      updateAvailable: true,
    });
    expect(await checkUpdateFrom('   ', CURRENT, probe)).toMatchObject({
      ok: true,
      updateAvailable: true,
    });
    expect(requestedUrls).toEqual([
      DEFAULT_UPDATE_MANIFEST_URL,
      DEFAULT_UPDATE_MANIFEST_URL,
      DEFAULT_UPDATE_MANIFEST_URL,
    ]);

    const invalidCallsBefore = requestedUrls.length;
    expect(await checkUpdateFrom('not a url', CURRENT, probe)).toEqual({
      ok: false,
      reason: 'bad-input',
    });
    expect(await checkUpdateFrom('ftp://example.com/latest.json', CURRENT, probe)).toEqual({
      ok: false,
      reason: 'bad-input',
    });
    expect(await checkUpdateFrom(123, CURRENT, probe)).toEqual({
      ok: false,
      reason: 'bad-input',
    });
    expect(requestedUrls.length).toBe(invalidCallsBefore);
  });

  it('有新版：清单 latest 高于当前 → updateAvailable=true 且带清单', async () => {
    const result = await checkUpdateFrom(
      'https://example.com/latest.json',
      CURRENT,
      okFetch({ latest: '9.9.9', notes: '重大更新', url: 'https://example.com/download' }),
    );
    expect(result).toEqual({
      ok: true,
      manifest: { latest: '9.9.9', notes: '重大更新', url: 'https://example.com/download' },
      current: CURRENT,
      updateAvailable: true,
    });
  });

  it('已是最新：清单不高于当前 → updateAvailable=false', async () => {
    const result = await checkUpdateFrom(
      'https://example.com/latest.json',
      '1.2.3',
      okFetch({ latest: '1.2.3' }),
    );
    expect(result).toMatchObject({ ok: true, updateAvailable: false });
  });

  it('清单损坏退化：JSON 对 / 形状不对 → bad-shape；HTTP 非 2xx → unreachable', async () => {
    expect(
      await checkUpdateFrom('https://example.com/latest.json', CURRENT, okFetch({ version: 1 })),
    ).toEqual({ ok: false, reason: 'bad-shape' });
    const notFound = (() =>
      Promise.resolve(new Response('gone', { status: 404 }))) as unknown as typeof fetch;
    expect(await checkUpdateFrom('https://example.com/latest.json', CURRENT, notFound)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
    const html200 = (() =>
      Promise.resolve(
        new Response('<html>error</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      )) as unknown as typeof fetch;
    expect(await checkUpdateFrom('https://example.com/latest.json', CURRENT, html200)).toEqual({
      ok: false,
      reason: 'bad-shape',
    });
    const oversized = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ latest: '1.0.0', notes: 'x'.repeat(70_000) }), {
          status: 200,
        }),
      )) as unknown as typeof fetch;
    expect(await checkUpdateFrom('https://example.com/latest.json', CURRENT, oversized)).toEqual({
      ok: false,
      reason: 'bad-shape',
    });
    let cancelled = false;
    const spoofedSmallLength = (() =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.enqueue(new Uint8Array(40_000).fill(0x61));
            },
            cancel() {
              cancelled = true;
            },
          }),
          {
            status: 200,
            headers: { 'content-length': '128' },
          },
        ),
      )) as unknown as typeof fetch;
    expect(
      await checkUpdateFrom('https://example.com/latest.json', CURRENT, spoofedSmallLength),
    ).toEqual({
      ok: false,
      reason: 'bad-shape',
    });
    expect(cancelled).toBe(true);
  });

  it('网络失败收敛 unreachable', async () => {
    const broken = (() => Promise.reject(new Error('ECONNREFUSED'))) as unknown as typeof fetch;
    expect(await checkUpdateFrom('https://example.com/latest.json', CURRENT, broken)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });

  it('超时单独归 timeout（AbortSignal 的 TimeoutError）', async () => {
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    const slow = (() => Promise.reject(timeout)) as unknown as typeof fetch;
    expect(await checkUpdateFrom('https://example.com/latest.json', CURRENT, slow)).toEqual({
      ok: false,
      reason: 'timeout',
    });
  });
});
