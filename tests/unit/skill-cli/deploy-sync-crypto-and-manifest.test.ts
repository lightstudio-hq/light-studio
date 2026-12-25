import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEPLOY_DEBUG_ENV,
  MAX_DEPLOY_SNAPSHOTS,
  blake3Hex,
  cacheControlForPath,
  clearDeploySnapshots,
  cloudflareAssetHash,
  computeGitBlobSha1,
  computeManagedDiff,
  contentTypeForPath,
  formatOssV4SignatureDebug,
  isDeployDebugEnabled,
  isOssSignatureMismatchError,
  listDeploySnapshots,
  normalizeOssRegion,
  parseOssXmlError,
  readDeploySnapshot,
  readDeployTargets,
  sanitizeSecretText,
  saveDeploySnapshot,
  saveDeployTarget,
  signOssV4Request,
  type DeployBundleFile,
} from '../../../packages/skill-cli/src/index.js';
import { copyMinimalFixture, removeDir } from './helpers.js';

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

describe('deploy-sync 加密摘要与阿里云 OSS V4 签名', () => {
  it('BLAKE3 命中官方标准向量且正确计算 Cloudflare 32 位资产哈希', () => {
    expect(blake3Hex(new Uint8Array(0))).toBe(
      'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262',
    );
    expect(blake3Hex(new Uint8Array([0]))).toBe(
      '2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213',
    );
    expect(blake3Hex('abc')).toBe(
      '6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85',
    );

    // 多分块树形折叠（> 1024 字节）输出合法且对任意字节敏感
    const bufA = new Uint8Array(2500).fill(7);
    const bufB = new Uint8Array(2500).fill(7);
    bufB[2049] = 8;
    const hA = blake3Hex(bufA);
    const hB = blake3Hex(bufB);
    expect(hA).toMatch(/^[a-f0-9]{64}$/u);
    expect(hA).not.toBe(hB);

    const htmlBytes = Buffer.from('<h1>Hi</h1>', 'utf8');
    const assetHash = cloudflareAssetHash(htmlBytes, 'zh-CN/index.html');
    expect(assetHash).toHaveLength(32);
    expect(assetHash).toBe(blake3Hex(`${htmlBytes.toString('base64')}html`).slice(0, 32));
  });

  it('OSS V4 签名规范化地域、路径编码、Scope 与附加头信息', () => {
    expect(normalizeOssRegion('oss-cn-hongkong')).toBe('cn-hongkong');
    expect(normalizeOssRegion('CN-HANGZHOU')).toBe('cn-hangzhou');
    expect(() => normalizeOssRegion('bad region!')).toThrow();

    const fixedNow = new Date('2026-12-16T08:30:00.000Z');
    const signed = signOssV4Request({
      method: 'PUT',
      bucket: 'light-gallery',
      region: 'oss-cn-hongkong',
      objectKey: 'my site/zh-CN/photo 1.avif',
      headers: {
        'content-type': 'image/avif',
        'cache-control': 'public, max-age=31536000, immutable',
      },
      payloadSha256: 'ab'.repeat(32),
      accessKeyId: 'LTAI_TEST_ID_1234',
      accessKeySecret: 'TEST_SECRET_VALUE',
      now: fixedNow,
    });

    expect(signed.url).toBe(
      'https://light-gallery.oss-cn-hongkong.aliyuncs.com/my%20site/zh-CN/photo%201.avif',
    );
    expect(signed.scope).toBe('20261216/cn-hongkong/oss/aliyun_v4_request');
    expect(signed.headers['x-oss-date']).toBe('20261216T083000Z');
    expect(signed.headers['authorization']).toMatch(
      /^OSS4-HMAC-SHA256 Credential=LTAI_TEST_ID_1234\/20261216\/cn-hongkong\/oss\/aliyun_v4_request,AdditionalHeaders=cache-control;host,Signature=[a-f0-9]{64}$/u,
    );
    expect(signed.canonicalRequest).toContain('/light-gallery/my%20site/zh-CN/photo%201.avif');
  });

  it('OSS V4 签名对空路径段做统一归一化，保证 canonicalUri 与请求路径严格一致', () => {
    const fixedNow = new Date('2026-12-16T08:30:00.000Z');
    const bucket = 'light-gallery';
    const cases: readonly {
      readonly objectKey?: string;
      readonly query?: Readonly<Record<string, string | undefined>>;
      readonly expectedPath: string;
      readonly expectedSuffix: string;
    }[] = [
      { objectKey: 'a//b', expectedPath: '/a/b', expectedSuffix: '/a/b' },
      { objectKey: 'a/b/', expectedPath: '/a/b', expectedSuffix: '/a/b' },
      { objectKey: '///', expectedPath: '/', expectedSuffix: '/' },
      {
        objectKey: '/my site//zh-CN/photo 1.avif/',
        expectedPath: '/my%20site/zh-CN/photo%201.avif',
        expectedSuffix: '/my%20site/zh-CN/photo%201.avif',
      },
      {
        query: { website: '' },
        expectedPath: '/',
        expectedSuffix: '/?website',
      },
    ];

    for (const testCase of cases) {
      const signed = signOssV4Request({
        method: 'GET',
        bucket,
        region: 'oss-cn-hongkong',
        ...(testCase.objectKey === undefined ? {} : { objectKey: testCase.objectKey }),
        ...(testCase.query === undefined ? {} : { query: testCase.query }),
        accessKeyId: 'LTAI_TEST_ID_1234',
        accessKeySecret: 'TEST_SECRET_VALUE',
        now: fixedNow,
      });

      const canonicalUri = signed.canonicalRequest.split('\n')[1];
      const expectedCanonicalUri = `/${bucket}${testCase.expectedPath}`;
      expect(canonicalUri).toBe(expectedCanonicalUri);
      expect(canonicalUri).toBe(`/${bucket}${new URL(signed.url).pathname}`);
      expect(signed.url).toBe(
        `https://${bucket}.oss-cn-hongkong.aliyuncs.com${testCase.expectedSuffix}`,
      );
    }
  });
});

describe('deploy-sync 受管差量防误删、快照留存与目标配置脱敏', () => {
  it('computeManagedDiff 仅删除曾经登记在受管清单里的失效文件，绝不删 CNAME 或无关文件', () => {
    const fileHtml: DeployBundleFile = {
      path: 'index.html',
      bytes: new TextEncoder().encode('<html>new</html>'),
      sha256: '1'.repeat(64),
      contentType: contentTypeForPath('index.html'),
      cacheControl: cacheControlForPath('index.html'),
    };
    const fileNewImg: DeployBundleFile = {
      path: 'zh-CN/assets/new.avif',
      bytes: new TextEncoder().encode('avif-bytes'),
      sha256: '2'.repeat(64),
      contentType: contentTypeForPath('zh-CN/assets/new.avif'),
      cacheControl: cacheControlForPath('zh-CN/assets/new.avif'),
    };

    const previousManaged = new Set(['index.html', 'zh-CN/assets/old.avif', 'CNAME']);
    const remoteHashes = new Map([
      ['index.html', 'old-sha'],
      ['zh-CN/assets/old.avif', 'old-img-sha'],
      ['README.md', 'readme-sha'],
      ['CNAME', 'cname-sha'],
    ]);

    const diff = computeManagedDiff([fileHtml, fileNewImg], previousManaged, remoteHashes, (f) =>
      computeGitBlobSha1(f.bytes),
    );

    expect(diff.added).toEqual(['zh-CN/assets/new.avif']);
    expect(diff.updated).toEqual(['index.html']);
    // old.avif 会被清理；README.md 未受管、CNAME 受保护，均不进入删除名单
    expect(diff.deleted).toEqual(['zh-CN/assets/old.avif']);
    expect(diff.deleted).not.toContain('README.md');
    expect(diff.deleted).not.toContain('CNAME');
  });

  it('saveDeployTarget 拒绝混入疑似令牌文本并原子保存干净目标配置', async () => {
    const root = await copyMinimalFixture('sync-targets');
    createdDirs.push(root);

    const rejected = await saveDeployTarget(root, {
      platform: 'github-pages',
      owner: 'lightstudio-hq',
      repo: 'ghp_1234567890abcdef',
      branch: 'gh-pages',
      publishDir: '/',
    });
    expect(rejected.ok).toBe(false);

    const saved = await saveDeployTarget(root, {
      platform: 'cloudflare-pages',
      accountId: 'acc_123',
      projectName: 'light-demo',
      branch: 'main',
      environment: 'production',
      customDomain: 'gallery.example.com',
    });
    expect(saved.ok).toBe(true);

    const loaded = await readDeployTargets(root);
    const cfTarget = loaded.targets['cloudflare-pages'];
    expect(cfTarget?.platform === 'cloudflare-pages' ? cfTarget.projectName : undefined).toBe(
      'light-demo',
    );
  });

  it('saveDeploySnapshot 最多保留 K=3 份去重快照并支持读取与一键清空', async () => {
    const root = await copyMinimalFixture('sync-snapshots');
    createdDirs.push(root);

    const sampleFile = (content: string): DeployBundleFile => ({
      path: 'index.html',
      bytes: new TextEncoder().encode(content),
      sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
      contentType: 'text/html; charset=utf-8',
      cacheControl: 'no-cache',
    });

    for (let i = 1; i <= 4; i += 1) {
      await saveDeploySnapshot(root, {
        snapshotId: `snap-000${String(i)}`,
        platform: 'alibaba-oss',
        targetKey: 'cn-hongkong:bucket-a',
        editionTag: `v1.${String(i)}`,
        files: [sampleFile(`<html>v${String(i)}</html>`)],
        now: () => new Date(Date.UTC(2026, 11, 16, 10, i, 0)),
      });
    }

    const listed = await listDeploySnapshots(root);
    expect(listed.snapshots).toHaveLength(MAX_DEPLOY_SNAPSHOTS);
    expect(listed.snapshots.map((s) => s.snapshotId)).toEqual([
      'snap-0004',
      'snap-0003',
      'snap-0002',
    ]);
    expect(await readDeploySnapshot(root, 'snap-0001')).toBeNull();
    const snap2 = await readDeploySnapshot(root, 'snap-0002');
    expect(snap2?.files[0]?.path).toBe('index.html');

    const cleared = await clearDeploySnapshots(root);
    expect(cleared.clearedCount).toBe(3);
    expect((await listDeploySnapshots(root)).snapshots).toHaveLength(0);
  });

  it('sanitizeSecretText 彻底抹除错误文案中的密钥、Bearer、OSS 签名与 XML 敏感标签', () => {
    const raw =
      'Failed Bearer my-secret-token-xyz and LTAI5tSecretKeyHere and OSS4-HMAC-SHA256 Credential=abc/def/oss/aliyun_v4_request,AdditionalHeaders=host,Signature=0123456789abcdef0123456789abcdef <OSSAccessKeyId>AK1</OSSAccessKeyId><SignatureProvided>deadbeefcafebabe</SignatureProvided>';
    const clean = sanitizeSecretText(raw, ['my-secret-token-xyz']);
    expect(clean).not.toContain('my-secret-token-xyz');
    expect(clean).not.toContain('LTAI5tSecretKeyHere');
    expect(clean).not.toContain('Credential=abc');
    expect(clean).not.toContain('0123456789abcdef0123456789abcdef');
    expect(clean).toContain('Signature=[REDACTED]');
    expect(clean).toContain('<OSSAccessKeyId>[REDACTED]</OSSAccessKeyId>');
    expect(clean).toContain('<SignatureProvided>[REDACTED]</SignatureProvided>');
  });

  it('isDeployDebugEnabled 仅在显式设为 1 或 true 时开启，默认关闭', () => {
    expect(DEPLOY_DEBUG_ENV).toBe('PSB_DEPLOY_DEBUG');
    expect(isDeployDebugEnabled({})).toBe(false);
    expect(isDeployDebugEnabled({ PSB_DEPLOY_DEBUG: '' })).toBe(false);
    expect(isDeployDebugEnabled({ PSB_DEPLOY_DEBUG: '0' })).toBe(false);
    expect(isDeployDebugEnabled({ PSB_DEPLOY_DEBUG: 'false' })).toBe(false);
    expect(isDeployDebugEnabled({ PSB_DEPLOY_DEBUG: 'yes' })).toBe(false);
    expect(isDeployDebugEnabled({ PSB_DEPLOY_DEBUG: '1' })).toBe(true);
    expect(isDeployDebugEnabled({ PSB_DEPLOY_DEBUG: ' 1 ' })).toBe(true);
    expect(isDeployDebugEnabled({ PSB_DEPLOY_DEBUG: 'true' })).toBe(true);
    expect(isDeployDebugEnabled({ PSB_DEPLOY_DEBUG: 'TRUE' })).toBe(true);
  });

  it('parseOssXmlError / isOssSignatureMismatchError / formatOssV4SignatureDebug 精准识别且绝不泄露密钥与真实签名', () => {
    const mismatchXml =
      '<?xml version="1.0" encoding="UTF-8"?><Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match.</Message><RequestId>REQ-OSS-403-1</RequestId><OSSAccessKeyId>AK1</OSSAccessKeyId></Error>';
    expect(parseOssXmlError(mismatchXml)).toEqual({
      code: 'SignatureDoesNotMatch',
      message: 'The request signature we calculated does not match.',
      requestId: 'REQ-OSS-403-1',
    });
    expect(isOssSignatureMismatchError(403, mismatchXml)).toBe(true);
    expect(isOssSignatureMismatchError(500, mismatchXml)).toBe(false);
    expect(
      isOssSignatureMismatchError(
        403,
        '<Error><Code>AccessDenied</Code><Message>Not SignatureDoesNotMatch</Message></Error>',
      ),
    ).toBe(false);
    expect(isOssSignatureMismatchError(403, 'SignatureDoesNotMatch plain text')).toBe(true);

    const signed = signOssV4Request({
      method: 'PUT',
      bucket: 'light-gallery',
      region: 'oss-cn-hongkong',
      objectKey: 'zh-CN/index.html',
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
      },
      accessKeyId: 'AK1',
      accessKeySecret: 'SUPER_SECRET_OSS_KEY',
      now: new Date('2026-12-22T09:00:00.000Z'),
    });
    const rawSig = /Signature=([a-f0-9]+)/u.exec(signed.headers['authorization'] ?? '')?.[1] ?? '';
    expect(rawSig).toHaveLength(64);

    const debugText = formatOssV4SignatureDebug({
      operation: 'upload',
      status: 403,
      signed,
      responseBody: mismatchXml,
      secrets: ['AK1', 'SUPER_SECRET_OSS_KEY'],
    });
    expect(debugText).toContain('[psb:deploy-sync:oss-v4-debug]');
    expect(debugText).toContain('operation=upload');
    expect(debugText).toContain('code: SignatureDoesNotMatch');
    expect(debugText).toContain('requestId: REQ-OSS-403-1');
    expect(debugText).toContain('x-oss-date: 20261222T090000Z');
    expect(debugText).toContain('scope: 20261222/cn-hongkong/oss/aliyun_v4_request');
    expect(debugText).toContain('additionalHeaders: cache-control;host');
    expect(debugText).toContain(
      'authTemplate: OSS4-HMAC-SHA256 Credential=[REDACTED],AdditionalHeaders=cache-control;host,Signature=[REDACTED]',
    );
    expect(debugText).toContain(signed.canonicalRequest);
    expect(debugText).toContain(signed.stringToSign);
    expect(debugText).not.toContain('AK1');
    expect(debugText).not.toContain('SUPER_SECRET_OSS_KEY');
    expect(debugText).not.toContain(rawSig);
    expect(debugText).toContain('[REDACTED]');
    // 1~3 字符短密钥只按非字母数字边界脱敏，不误伤普通英文单词或 [REDACTED]
    const red = sanitizeSecretText('key=ab about [REDACTED] AK1', ['ab', 'R', 'AK1']);
    expect(red).toBe('key=[REDACTED] about [REDACTED] [REDACTED]');
  });

  it('快照按 (platform, targetKey) 分组保留上限，且存在损坏发布记录时 GC fail-closed 不删任何 blob', async () => {
    const fsp = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const root = await copyMinimalFixture('deploy-snapshots-group-gc');
    createdDirs.push(root);

    const makeFile = (content: string): DeployBundleFile => {
      const bytes = new TextEncoder().encode(content);
      return {
        path: 'index.html',
        bytes,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        contentType: 'text/html; charset=utf-8',
        cacheControl: 'no-cache',
      };
    };

    const fileA = makeFile('site-a');
    await saveDeploySnapshot(root, {
      snapshotId: 'snap-a-1',
      platform: 'alibaba-oss',
      targetKey: 'bucket-a',
      files: [fileA],
      now: () => new Date('2026-12-20T00:00:00.000Z'),
    });

    for (let i = 1; i <= MAX_DEPLOY_SNAPSHOTS + 1; i += 1) {
      await saveDeploySnapshot(root, {
        snapshotId: `snap-b-${String(i)}`,
        platform: 'alibaba-oss',
        targetKey: 'bucket-b',
        files: [makeFile(`site-b-${String(i)}`)],
        now: () => new Date(`2026-12-20T0${String(i)}:00:00.000Z`),
      });
    }

    const listed = await listDeploySnapshots(root);
    expect(listed.snapshots.some((s) => s.snapshotId === 'snap-a-1')).toBe(true);
    expect(listed.snapshots.filter((s) => s.targetKey === 'bucket-b')).toHaveLength(
      MAX_DEPLOY_SNAPSHOTS,
    );

    // 写入损坏 release json 后再保存新快照，旧 blob 不得被 GC 误删
    const releasesDir = pathMod.join(root, '.studio', 'deploy-snapshots', 'releases');
    await fsp.mkdir(releasesDir, { recursive: true });
    await fsp.writeFile(pathMod.join(releasesDir, 'corrupt.json'), '{bad', 'utf8');
    const fileC = makeFile('site-c');
    await saveDeploySnapshot(root, {
      snapshotId: 'snap-c-1',
      platform: 'alibaba-oss',
      targetKey: 'bucket-c',
      files: [fileC],
      now: () => new Date('2026-12-21T00:00:00.000Z'),
    });
    const preservedBlob = await fsp.readFile(
      pathMod.join(root, '.studio', 'deploy-snapshots', 'blobs', fileA.sha256),
      'utf8',
    );
    expect(preservedBlob).toBe('site-a');
  });
});
