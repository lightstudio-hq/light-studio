import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEPLOY_DEBUG_ENV,
  MANAGED_MANIFEST_FILE,
  cloudflareAssetHash,
  collectDeployReadyBundle,
  computeGitBlobSha1,
  executeDeploySync,
  planDeploySync,
  preflightDeploySync,
  readDeployLedger,
  rollbackDeploySync,
  runBuild,
  serializeManagedManifest,
} from '../../../packages/skill-cli/src/index.js';
import { resolveAlibabaOssUrl } from '../../../packages/skill-cli/src/deploy-sync/providers/alibaba-oss.js';
import {
  rollbackGitHubPages,
  syncGitHubPages,
} from '../../../packages/skill-cli/src/deploy-sync/providers/github-pages.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { REPO_ROOT, copyMinimalFixture, makeDeps, removeDir } from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

function bodyTextOf(body: BodyInit | null | undefined): string {
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  return '{}';
}

async function createBuiltSite(name: string) {
  const root = await copyMinimalFixture(name);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  const { deps } = makeDeps(root, {
    productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
    runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
  });
  const ctx = { cwd: root, deps, json: true };
  const built = await runBuild(ctx, {
    global: { root, waitSeconds: 0, noCommit: true, quiet: true },
    build: { locales: [], preview: false, allowPartial: false },
  });
  if (built.failure !== undefined) {
    throw new Error(`Build failed: ${JSON.stringify(built.failure)}`);
  }
  return { root, ctx };
}

describe('deploy-sync 三平台全链路离线仿真（计划 / 同步 / 防误删 / 退回旧版）', () => {
  it('Cloudflare Pages：BLAKE3 缺项增量上传、原子部署、公网校验、写入无密钥档案单并支持退回旧版', async () => {
    const { root, ctx } = await createBuiltSite('cf-sync');
    const collected = await collectDeployReadyBundle(root, ctx);
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;

    const firstFile = collected.files[0]!;
    const alreadyCachedHash = cloudflareAssetHash(firstFile.bytes, firstFile.path);
    const uploadedHashes: string[] = [];
    const deploymentManifests: Record<string, string>[] = [];
    const deploymentHeadersFiles: File[] = [];
    const rollbackCalledIds: string[] = [];

    const mockFetch: typeof fetch = (input, init) => {
      const url = urlOf(input);
      if (url.endsWith('/pages/projects/my-photo-site')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ success: true, result: { subdomain: 'my-photo-site.pages.dev' } }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/upload-token')) {
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: { jwt: 'cf-jwt-temp' } }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith('/pages/assets/check-missing')) {
        const body = JSON.parse(bodyTextOf(init?.body)) as { hashes: string[] };
        return Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              result: body.hashes.filter((h) => h !== alreadyCachedHash),
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/pages/assets/upload')) {
        const payload = JSON.parse(bodyTextOf(init?.body)) as { key: string }[];
        for (const item of payload) uploadedHashes.push(item.key);
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: true }), { status: 200 }),
        );
      }
      if (url.endsWith('/pages/assets/upsert-hashes')) {
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: true }), { status: 200 }),
        );
      }
      if (url.endsWith('/deployments') && init?.method === 'POST') {
        const form = init.body as FormData;
        const manifestRaw = form.get('manifest');
        deploymentManifests.push(
          JSON.parse(typeof manifestRaw === 'string' ? manifestRaw : '{}') as Record<
            string,
            string
          >,
        );
        const headersPart = form.get('_headers');
        if (headersPart instanceof File) {
          deploymentHeadersFiles.push(headersPart);
        }
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: { id: 'dep-v1' } }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith('/deployments/dep-v1') && init?.method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              result: { id: 'dep-v1', latest_stage: { name: 'deploy', status: 'success' } },
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/deployments/dep-v1/rollback')) {
        rollbackCalledIds.push('dep-v1');
        return Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              result: { id: 'dep-v1', latest_stage: { name: 'deploy', status: 'success' } },
            }),
            { status: 200 },
          ),
        );
      }
      if (url.startsWith('https://my-photo-site.pages.dev')) {
        return Promise.resolve(
          new Response('<html><head></head><body>OK</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
        );
      }
      return Promise.resolve(new Response('not mocked: ' + url, { status: 404 }));
    };

    const target = {
      platform: 'cloudflare-pages' as const,
      accountId: 'acc-1',
      projectName: 'my-photo-site',
      branch: 'main',
      environment: 'production' as const,
    };
    const creds = { apiToken: 'cf_secret_token_never_persist' };
    const opts = {
      fetchImpl: mockFetch,
      pollIntervalMs: 0,
      maxPollAttempts: 3,
      now: () => new Date('2026-12-16T12:00:00.000Z'),
    };

    const plan = await planDeploySync(root, ctx, target, creds, opts);
    expect(plan.diff.unchangedCount).toBe(1);
    expect(plan.diff.added.length).toBe(collected.files.length - 1);

    const synced = await executeDeploySync(
      root,
      ctx,
      { target, credentials: creds, editionTag: 'v1.0' },
      opts,
    );
    expect(synced.ok).toBe(true);
    expect(synced.remoteDeploymentId).toBe('dep-v1');
    expect(synced.skippedCount).toBe(1);
    expect(uploadedHashes).not.toContain(alreadyCachedHash);
    expect(deploymentManifests).toHaveLength(1);
    // B-4: _headers 必须作为独立 multipart 文件部件上传，绝不进入静态资产 manifest 或资产分片上传
    const headersFile = collected.files.find((f) => f.path === '_headers')!;
    expect(deploymentManifests[0]).not.toHaveProperty('/_headers');
    expect(uploadedHashes).not.toContain(cloudflareAssetHash(headersFile.bytes, headersFile.path));
    expect(deploymentHeadersFiles).toHaveLength(1);
    expect(deploymentHeadersFiles[0]!.name).toBe('_headers');
    expect(await deploymentHeadersFiles[0]!.text()).toBe(collected.headersText);

    const ledgerRes = await readDeployLedger(root);
    expect(ledgerRes.ok).toBe(true);
    if (ledgerRes.ok) {
      expect(ledgerRes.ledger.latest?.remoteDeploymentId).toBe('dep-v1');
      expect(JSON.stringify(ledgerRes.ledger)).not.toContain('cf_secret_token_never_persist');
    }

    const rolled = await rollbackDeploySync(
      root,
      ctx,
      { target, credentials: creds, remoteDeploymentId: 'dep-v1', editionTag: 'v1.0-back' },
      opts,
    );
    expect(rolled.ok).toBe(true);
    expect(rollbackCalledIds).toEqual(['dep-v1']);

    // preview 环境不支持回退，必须在发请求前被拒绝（AUD-155）
    const previewRollback = await rollbackDeploySync(
      root,
      ctx,
      {
        target: { ...target, branch: 'preview', environment: 'preview' as const },
        credentials: creds,
        remoteDeploymentId: 'dep-prev',
      },
      opts,
    );
    expect(previewRollback.ok).toBe(false);
    expect(rollbackCalledIds).toEqual(['dep-v1']);
  });

  it('GitHub Pages：校验 push 权限、仅清理受管旧文件且完整保留 README.md 与 CNAME，并支持正向提交退回', async () => {
    const { root, ctx } = await createBuiltSite('gh-sync');
    const collected = await collectDeployReadyBundle(root, ctx);
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;

    const staleManagedPath = 'assets/stale-fingerprint-999.avif';
    const prevManifestText = serializeManagedManifest(
      'github-pages',
      [...collected.files.map((f) => f.path), staleManagedPath],
      new Date('2026-12-16T11:00:00.000Z'),
    );
    const unchangedFile = collected.files[0]!;
    const unchangedSha = computeGitBlobSha1(unchangedFile.bytes);

    const postedTrees: {
      base_tree?: string;
      tree: { path: string; sha: string | null }[];
    }[] = [];
    const createdCommits: { message: string; parents?: string[] }[] = [];

    const oldManifestB64 = Buffer.from(
      serializeManagedManifest(
        'github-pages',
        [unchangedFile.path],
        new Date('2026-12-16T09:00:00.000Z'),
      ),
      'utf8',
    ).toString('base64');

    const currentManifestB64 = Buffer.from(prevManifestText, 'utf8').toString('base64');

    const mockFetch: typeof fetch = (input, init) => {
      const url = urlOf(input);
      if (url.endsWith('/repos/octo/site')) {
        return Promise.resolve(
          new Response(JSON.stringify({ permissions: { push: true } }), { status: 200 }),
        );
      }
      if (url.endsWith('/repos/octo/site/pages')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              html_url: 'https://octo.github.io/site/',
              source: { branch: 'gh-pages', path: '/' },
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/git/ref/heads/gh-pages') && init?.method === 'GET') {
        return Promise.resolve(
          new Response(JSON.stringify({ object: { sha: 'commit-head' } }), { status: 200 }),
        );
      }
      if (url.endsWith('/git/commits/commit-head') && init?.method === 'GET') {
        return Promise.resolve(
          new Response(JSON.stringify({ tree: { sha: 'tree-head' } }), { status: 200 }),
        );
      }
      if (url.endsWith('/git/commits/commit-v1') && init?.method === 'GET') {
        return Promise.resolve(
          new Response(JSON.stringify({ tree: { sha: 'tree-v1' } }), { status: 200 }),
        );
      }
      if (url.endsWith('/git/trees/tree-head?recursive=1')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              tree: [
                { path: unchangedFile.path, mode: '100644', type: 'blob', sha: unchangedSha },
                { path: staleManagedPath, mode: '100644', type: 'blob', sha: 'stale-sha' },
                {
                  path: MANAGED_MANIFEST_FILE,
                  mode: '100644',
                  type: 'blob',
                  sha: 'blob-manifest-cur',
                },
                { path: 'README.md', mode: '100644', type: 'blob', sha: 'readme-sha' },
                { path: 'CNAME', mode: '100644', type: 'blob', sha: 'cname-sha' },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/git/trees/tree-v1?recursive=1')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              tree: [
                { path: unchangedFile.path, mode: '100644', type: 'blob', sha: unchangedSha },
                {
                  path: MANAGED_MANIFEST_FILE,
                  mode: '100644',
                  type: 'blob',
                  sha: 'blob-manifest-v1',
                },
                { path: 'README.md', mode: '100644', type: 'blob', sha: 'readme-sha' },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/git/blobs/blob-manifest-cur')) {
        return Promise.resolve(
          new Response(JSON.stringify({ content: currentManifestB64, encoding: 'base64' }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith('/git/blobs/blob-manifest-v1')) {
        return Promise.resolve(
          new Response(JSON.stringify({ content: oldManifestB64, encoding: 'base64' }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith('/git/blobs') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(JSON.stringify({ sha: `blob-${String(Math.random()).slice(2, 8)}` }), {
            status: 201,
          }),
        );
      }
      if (url.endsWith('/git/trees') && init?.method === 'POST') {
        const parsedTree = JSON.parse(bodyTextOf(init.body)) as {
          base_tree?: string;
          tree: { path: string; sha: string | null }[];
        };
        postedTrees.push(parsedTree);
        return Promise.resolve(new Response(JSON.stringify({ sha: 'tree-new' }), { status: 201 }));
      }
      if (url.endsWith('/git/commits') && init?.method === 'POST') {
        const parsedCommit = JSON.parse(bodyTextOf(init.body)) as {
          message: string;
          parents?: string[];
        };
        createdCommits.push(parsedCommit);
        return Promise.resolve(
          new Response(JSON.stringify({ sha: `commit-new-${String(createdCommits.length)}` }), {
            status: 201,
          }),
        );
      }
      if (url.endsWith('/git/refs/heads/gh-pages') && init?.method === 'PATCH') {
        return Promise.resolve(
          new Response(JSON.stringify({ ref: 'refs/heads/gh-pages' }), { status: 200 }),
        );
      }
      if (url.startsWith('https://octo.github.io/site')) {
        return Promise.resolve(
          new Response('<html><head></head><body>GitHub OK</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
        );
      }
      return Promise.resolve(new Response('not mocked: ' + url, { status: 404 }));
    };

    const target = {
      platform: 'github-pages' as const,
      owner: 'octo',
      repo: 'site',
      branch: 'gh-pages',
      publishDir: '/' as const,
    };
    const creds = { token: 'ghp_SecretGitHubTokenValue123456' };
    const opts = { fetchImpl: mockFetch, skipLiveVerify: true };

    const plan = await planDeploySync(root, ctx, target, creds, opts);
    expect(plan.diff.deleted).toEqual([staleManagedPath]);
    expect(plan.diff.deleted).not.toContain('README.md');
    expect(plan.diff.deleted).not.toContain('CNAME');

    const synced = await executeDeploySync(root, ctx, { target, credentials: creds }, opts);
    expect(synced.ok).toBe(true);
    expect(synced.deletedCount).toBe(1);
    const deleteEntries = postedTrees[0]!.tree.filter((e) => e.sha === null);
    expect(deleteEntries.map((e) => e.path)).toEqual([staleManagedPath]);

    // 正向还原 commit-v1：删除 v1 清单之外的受管文件，绝不删 README.md 或 CNAME，且 parents=[commit-head]
    const rolled = await rollbackDeploySync(
      root,
      ctx,
      { target, credentials: creds, commitSha: 'commit-v1' },
      opts,
    );
    expect(rolled.ok).toBe(true);
    expect(createdCommits[1]!.parents).toEqual(['commit-head']);
    const rolledDeletes = postedTrees[1]!.tree.filter((e) => e.sha === null).map((e) => e.path);
    expect(rolledDeletes).toContain(staleManagedPath);
    expect(rolledDeletes).not.toContain('README.md');
    expect(rolledDeletes).not.toContain('CNAME');
  });

  it('GitHub Pages 缺少 push 权限时 preflight 返回明确错误且不泄露令牌', async () => {
    const { root, ctx } = await createBuiltSite('gh-nopush');
    const creds = { token: 'ghp_VerySecretNoPush999' };
    const pre = await preflightDeploySync(
      root,
      ctx,
      {
        platform: 'github-pages',
        owner: 'org',
        repo: 'site',
        branch: 'main',
        publishDir: '/',
      },
      creds,
      {
        fetchImpl: () =>
          Promise.resolve(
            new Response(JSON.stringify({ permissions: { push: false } }), {
              status: 200,
            }),
          ),
      },
    );
    expect(pre.ok).toBe(false);
    expect(JSON.stringify(pre)).toContain('缺少写入权限');
    expect(JSON.stringify(pre)).not.toContain('ghp_VerySecretNoPush999');
  });

  it('阿里云 OSS：检测 SupportSubDir、增量上传与缓存头、只删受管旧文件且支持本地快照退回', async () => {
    const { root, ctx } = await createBuiltSite('oss-sync');
    const collected = await collectDeployReadyBundle(root, ctx);
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;

    const remoteStore = new Map<string, { body: Uint8Array; cacheControl?: string }>();
    // 桶内预先存在用户的无关文件，同步与回退期间严禁触碰
    remoteStore.set('keep-me.txt', { body: Buffer.from('user unrelated file', 'utf8') });
    const putHeadersByKey = new Map<string, Record<string, string>>();
    const deleteHeaders: Record<string, string>[] = [];
    const deletedKeys: string[] = [];

    // 预写入上版 OSS 受管清单（含一个待清理旧文件 + 1 个已一致文件）
    const keptFile = collected.files[0]!;
    const staleKey = 'assets/legacy-deleted.avif';
    remoteStore.set(keptFile.path, { body: keptFile.bytes });
    remoteStore.set(staleKey, { body: Buffer.from('stale', 'utf8') });
    remoteStore.set(MANAGED_MANIFEST_FILE, {
      body: Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          platform: 'alibaba-oss',
          updatedAt: '2026-12-16T08:00:00.000Z',
          files: {
            [keptFile.path]: {
              sha256: keptFile.sha256,
              cacheControl: keptFile.cacheControl,
              contentType: keptFile.contentType,
            },
            [staleKey]: {
              sha256: 'cc'.repeat(32),
              cacheControl: 'public, max-age=31536000, immutable',
              contentType: 'image/avif',
            },
          },
        }),
        'utf8',
      ),
    });

    const mockFetch: typeof fetch = (input, init) => {
      const url = new URL(urlOf(input));
      if (url.searchParams.has('website') && init?.method === 'GET') {
        return Promise.resolve(
          new Response(
            '<WebsiteConfiguration><SupportSubDir>false</SupportSubDir></WebsiteConfiguration>',
            { status: 200 },
          ),
        );
      }
      if (url.searchParams.has('delete') && init?.method === 'POST') {
        deleteHeaders.push((init.headers ?? {}) as Record<string, string>);
        const xml = bodyTextOf(init.body);
        for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/gu)) {
          if (m[1]) {
            deletedKeys.push(m[1]);
            remoteStore.delete(m[1]);
          }
        }
        return Promise.resolve(new Response('', { status: 200 }));
      }
      const key = url.pathname.replace(/^\/+/u, '');
      if (init?.method === 'GET') {
        const item = remoteStore.get(key);
        if (!item) return Promise.resolve(new Response('NoSuchKey', { status: 404 }));
        return Promise.resolve(new Response(Buffer.from(item.body), { status: 200 }));
      }
      if (init?.method === 'PUT') {
        const hdrs = (init.headers ?? {}) as Record<string, string>;
        putHeadersByKey.set(key, hdrs);
        const buf = Buffer.isBuffer(init.body)
          ? new Uint8Array(init.body)
          : new TextEncoder().encode(bodyTextOf(init.body));
        const cacheVal = hdrs['cache-control'];
        remoteStore.set(key, {
          body: buf,
          ...(cacheVal === undefined ? {} : { cacheControl: cacheVal }),
        });
        return Promise.resolve(new Response('', { status: 200 }));
      }
      return Promise.resolve(new Response('unexpected', { status: 500 }));
    };

    const target = {
      platform: 'alibaba-oss' as const,
      region: 'cn-hongkong',
      bucket: 'photo-bucket',
      customDomain: 'img.example.com',
    };
    const creds = {
      accessKeyId: 'LTAI_MOCK_ID_999',
      accessKeySecret: 'MOCK_SECRET_999',
    };
    const opts = {
      fetchImpl: mockFetch,
      ossEndpointOriginOverride: 'http://127.0.0.1:9',
      skipLiveVerify: true,
    };

    const plan = await planDeploySync(root, ctx, target, creds, opts);
    expect(plan.notices.some((n) => n.code === 'oss.support_subdir_disabled')).toBe(true);
    expect(plan.diff.deleted).toEqual([staleKey]);
    expect(plan.diff.unchangedCount).toBe(1);

    const synced = await executeDeploySync(root, ctx, { target, credentials: creds }, opts);
    expect(synced.ok).toBe(true);
    expect(synced.snapshotId).toBeDefined();
    expect(deletedKeys).toEqual([staleKey]);
    // 无关文件 keep-me.txt 仍完好存在于远端存储中
    expect(remoteStore.has('keep-me.txt')).toBe(true);
    // 验证 HTML 与图片头信息以及 OSS V4 必需的 UNSIGNED-PAYLOAD 头正确设置
    const indexKey = collected.files.find((f) => f.path.endsWith('index.html'))!.path;
    expect(putHeadersByKey.get(indexKey)?.['cache-control']).toBe('no-cache');
    expect(putHeadersByKey.get(indexKey)?.['x-oss-content-sha256']).toBe('UNSIGNED-PAYLOAD');
    expect(putHeadersByKey.get(MANAGED_MANIFEST_FILE)?.['x-oss-content-sha256']).toBe(
      'UNSIGNED-PAYLOAD',
    );
    expect(deleteHeaders).toHaveLength(1);
    expect(deleteHeaders[0]?.['x-oss-content-sha256']).toBe('UNSIGNED-PAYLOAD');

    // 从快照退回也绝不删除 keep-me.txt
    const rolled = await rollbackDeploySync(
      root,
      ctx,
      { target, credentials: creds, snapshotId: synced.snapshotId! },
      opts,
    );
    expect(rolled.ok).toBe(true);
    expect(remoteStore.has('keep-me.txt')).toBe(true);
  });

  it('阿里云 OSS 5 处失败点均保留脱敏错误摘要，默认不输出签名调试日志，开启开关后仅在 SignatureDoesNotMatch 输出脱敏诊断', async () => {
    const { root, ctx } = await createBuiltSite('oss-sig-debug');
    const collected = await collectDeployReadyBundle(root, ctx);
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;

    const target = {
      platform: 'alibaba-oss' as const,
      region: 'cn-hongkong',
      bucket: 'photo-bucket',
      customDomain: 'img.example.com',
    };
    const creds = {
      accessKeyId: 'LTAI_SECRET_KEY_ID_7788',
      accessKeySecret: 'OSS_SUPER_SECRET_VALUE_9900',
    };
    const sigMismatchBody = (reqId: string): string =>
      `<?xml version="1.0" encoding="UTF-8"?><Error><Code>SignatureDoesNotMatch</Code><Message>Signature mismatch for ${creds.accessKeyId}</Message><RequestId>${reqId}</RequestId><OSSAccessKeyId>${creds.accessKeyId}</OSSAccessKeyId><SignatureProvided>abcdef1234567890abcdef1234567890</SignatureProvided></Error>`;
    const accessDeniedBody =
      '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Bucket access denied</Message><RequestId>REQ-DENIED-1</RequestId></Error>';

    const staleKey = 'assets/stale-to-delete.avif';
    const remoteManifestJson = JSON.stringify({
      schemaVersion: 1,
      platform: 'alibaba-oss',
      updatedAt: '2026-12-22T08:00:00.000Z',
      files: {
        [staleKey]: {
          sha256: 'dd'.repeat(32),
          cacheControl: 'public, max-age=31536000, immutable',
          contentType: 'image/avif',
        },
      },
    });

    type FailStage =
      'website-check' | 'read-manifest' | 'upload' | 'batch-delete' | 'write-manifest';

    const makeStageFailFetch =
      (failStage: FailStage, status: number, body: string): typeof fetch =>
      (input, init) => {
        const url = new URL(urlOf(input));
        const method = init?.method ?? 'GET';
        if (url.searchParams.has('website') && method === 'GET') {
          if (failStage === 'website-check') {
            return Promise.resolve(new Response(body, { status }));
          }
          return Promise.resolve(
            new Response(
              '<WebsiteConfiguration><SupportSubDir>true</SupportSubDir></WebsiteConfiguration>',
              { status: 200 },
            ),
          );
        }
        if (url.searchParams.has('delete') && method === 'POST') {
          if (failStage === 'batch-delete') {
            return Promise.resolve(new Response(body, { status }));
          }
          return Promise.resolve(new Response('', { status: 200 }));
        }
        const key = url.pathname.replace(/^\/+/u, '');
        if (key === MANAGED_MANIFEST_FILE && method === 'GET') {
          if (failStage === 'read-manifest') {
            return Promise.resolve(new Response(body, { status }));
          }
          return Promise.resolve(new Response(remoteManifestJson, { status: 200 }));
        }
        if (key === MANAGED_MANIFEST_FILE && method === 'PUT') {
          if (failStage === 'write-manifest') {
            return Promise.resolve(new Response(body, { status }));
          }
          return Promise.resolve(new Response('', { status: 200 }));
        }
        if (method === 'PUT') {
          if (failStage === 'upload') {
            return Promise.resolve(new Response(body, { status }));
          }
          return Promise.resolve(new Response('', { status: 200 }));
        }
        return Promise.resolve(new Response('unexpected', { status: 500 }));
      };

    const assertNoSecrets = (text: string): void => {
      expect(text).not.toContain(creds.accessKeyId);
      expect(text).not.toContain(creds.accessKeySecret);
      expect(text).not.toContain('abcdef1234567890abcdef1234567890');
    };

    // 1. 默认关闭（debug: false）时，5 处失败点均返回脱敏摘要且零调试日志
    const silentLogs: string[] = [];
    const preSilent = await preflightDeploySync(root, ctx, target, creds, {
      fetchImpl: makeStageFailFetch('website-check', 403, sigMismatchBody('REQ-WEB-1')),
      ossEndpointOriginOverride: 'http://127.0.0.1:9',
      debug: false,
      debugLog: (m) => silentLogs.push(m),
    });
    expect(preSilent.ok).toBe(false);
    expect(preSilent.notices[0]?.message).toContain('SignatureDoesNotMatch');
    expect(preSilent.notices[0]?.message).toContain('REQ-WEB-1');
    assertNoSecrets(preSilent.notices[0]?.message ?? '');
    expect(silentLogs).toHaveLength(0);

    await expect(
      planDeploySync(root, ctx, target, creds, {
        fetchImpl: makeStageFailFetch('read-manifest', 403, sigMismatchBody('REQ-RM-1')),
        ossEndpointOriginOverride: 'http://127.0.0.1:9',
        debug: false,
        debugLog: (m) => silentLogs.push(m),
      }),
    ).rejects.toThrow(/读取 OSS 受管清单失败（HTTP 403）：SignatureDoesNotMatch.*REQ-RM-1/u);
    expect(silentLogs).toHaveLength(0);

    for (const [stage, reqId, prefix] of [
      ['upload', 'REQ-UP-1', 'OSS 上传'],
      ['batch-delete', 'REQ-DEL-1', 'OSS 清理过期受管文件失败'],
      ['write-manifest', 'REQ-WM-1', '写入 OSS 受管清单失败'],
    ] as const) {
      const res = await executeDeploySync(
        root,
        ctx,
        { target, credentials: creds },
        {
          fetchImpl: makeStageFailFetch(stage, 403, sigMismatchBody(reqId)),
          ossEndpointOriginOverride: 'http://127.0.0.1:9',
          skipLiveVerify: true,
          debug: false,
          debugLog: (m) => silentLogs.push(m),
        },
      );
      expect(res.ok).toBe(false);
      expect(res.error).toContain(prefix);
      expect(res.error).toContain('SignatureDoesNotMatch');
      expect(res.error).toContain(reqId);
      assertNoSecrets(res.error ?? '');
    }
    expect(silentLogs).toHaveLength(0);

    // 2. 开启 debug: true 后，5 处 SignatureDoesNotMatch 均输出完整脱敏签名排查块
    for (const [stage, reqId] of [
      ['website-check', 'REQ-DBG-WEB'],
      ['read-manifest', 'REQ-DBG-RM'],
      ['upload', 'REQ-DBG-UP'],
      ['batch-delete', 'REQ-DBG-DEL'],
      ['write-manifest', 'REQ-DBG-WM'],
    ] as const) {
      const logs: string[] = [];
      const res = await executeDeploySync(
        root,
        ctx,
        { target, credentials: creds },
        {
          fetchImpl: makeStageFailFetch(stage, 403, sigMismatchBody(reqId)),
          ossEndpointOriginOverride: 'http://127.0.0.1:9',
          skipLiveVerify: true,
          now: () => new Date('2026-12-22T10:15:00.000Z'),
          debug: true,
          debugLog: (m) => logs.push(m),
        },
      );
      expect(res.ok).toBe(false);
      expect(logs).toHaveLength(1);
      const entry = logs[0]!;
      expect(entry).toContain(`operation=${stage}`);
      expect(entry).toContain(`requestId: ${reqId}`);
      expect(entry).toContain('x-oss-date: 20261222T101500Z');
      expect(entry).toContain('scope: 20261222/cn-hongkong/oss/aliyun_v4_request');
      expect(entry).toContain('--- canonicalRequest ---');
      expect(entry).toContain('--- stringToSign ---');
      expect(entry).toContain('authTemplate: OSS4-HMAC-SHA256 Credential=[REDACTED]');
      expect(entry).toContain('Signature=[REDACTED]');
      assertNoSecrets(entry);
    }

    // 3. 开启 debug: true 但命中非签名错误（403 AccessDenied / 500）时，不误打签名调试日志
    const nonSigLogs: string[] = [];
    const deniedRes = await preflightDeploySync(root, ctx, target, creds, {
      fetchImpl: makeStageFailFetch('website-check', 403, accessDeniedBody),
      ossEndpointOriginOverride: 'http://127.0.0.1:9',
      debug: true,
      debugLog: (m) => nonSigLogs.push(m),
    });
    expect(deniedRes.ok).toBe(false);
    expect(deniedRes.notices[0]?.message).toContain('AccessDenied');
    expect(nonSigLogs).toHaveLength(0);

    const serverErrRes = await preflightDeploySync(root, ctx, target, creds, {
      fetchImpl: makeStageFailFetch(
        'website-check',
        500,
        '<Error><Code>InternalError</Code></Error>',
      ),
      ossEndpointOriginOverride: 'http://127.0.0.1:9',
      debug: true,
      debugLog: (m) => nonSigLogs.push(m),
    });
    expect(serverErrRes.ok).toBe(false);
    expect(nonSigLogs).toHaveLength(0);

    // 4. 通过真实环境变量 PSB_DEPLOY_DEBUG=1 走默认 stderr 通道，且绝不污染 stdout
    const prevEnv = process.env[DEPLOY_DEBUG_ENV];
    const stderrChunks: string[] = [];
    const stdoutChunks: string[] = [];
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    });
    try {
      process.env[DEPLOY_DEBUG_ENV] = '1';
      const envRes = await preflightDeploySync(root, ctx, target, creds, {
        fetchImpl: makeStageFailFetch('website-check', 403, sigMismatchBody('REQ-ENV-1')),
        ossEndpointOriginOverride: 'http://127.0.0.1:9',
        now: () => new Date('2026-12-22T11:00:00.000Z'),
      });
      expect(envRes.ok).toBe(false);
    } finally {
      stderrSpy.mockRestore();
      stdoutSpy.mockRestore();
      if (prevEnv === undefined) {
        delete process.env[DEPLOY_DEBUG_ENV];
      } else {
        process.env[DEPLOY_DEBUG_ENV] = prevEnv;
      }
    }
    const stderrOutput = stderrChunks.join('');
    expect(stderrOutput).toContain('[psb:deploy-sync:oss-v4-debug]');
    expect(stderrOutput).toContain('operation=website-check');
    expect(stderrOutput).toContain('REQ-ENV-1');
    assertNoSecrets(stderrOutput);
    expect(stdoutChunks).toHaveLength(0);
  });

  it('回归：GitHub /pages 403 降为告警、截断目录树与空仓库 409 拦截、OSS 200 坏清单与 DeleteResult Error 拦截', async () => {
    const root = await copyMinimalFixture('deploy-sync-edge-regressions');
    createdDirs.push(root);
    await upgradeDirToV2(root);
    await deriveOriginals(root);
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const ctx = { cwd: root, deps, json: true } as const;
    const built = await runBuild(ctx, {
      global: { root, waitSeconds: 0, noCommit: true, quiet: true },
      build: { locales: [], preview: false, allowPartial: false },
    });
    expect(built.failure).toBeUndefined();

    const ghTarget = {
      platform: 'github-pages' as const,
      owner: 'demo',
      repo: 'photos',
      branch: 'gh-pages',
      publishDir: '/' as const,
    };
    const ghCreds = { token: 'ghp_test_token_1234567890' };

    // 1. /pages 403 -> warning, truncated: true -> throw
    const ghTruncatedFetch: typeof fetch = (input) => {
      const u = urlOf(input);
      if (u.endsWith('/repos/demo/photos')) {
        return Promise.resolve(
          new Response(JSON.stringify({ permissions: { push: true } }), { status: 200 }),
        );
      }
      if (u.endsWith('/repos/demo/photos/pages')) {
        return Promise.resolve(new Response('Forbidden', { status: 403 }));
      }
      if (u.includes('/git/ref/heads/')) {
        return Promise.resolve(
          new Response(JSON.stringify({ object: { sha: 'c1' } }), { status: 200 }),
        );
      }
      if (u.endsWith('/git/commits/c1')) {
        return Promise.resolve(
          new Response(JSON.stringify({ tree: { sha: 't1' } }), { status: 200 }),
        );
      }
      if (u.includes('/git/trees/t1')) {
        return Promise.resolve(
          new Response(JSON.stringify({ tree: [], truncated: true }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    };

    const ghPre = await preflightDeploySync(root, ctx, ghTarget, ghCreds, {
      fetchImpl: ghTruncatedFetch,
    });
    expect(ghPre.ok).toBe(true);
    expect(ghPre.notices.some((n) => n.code === 'github.pages_permission_limited')).toBe(true);
    await expect(
      planDeploySync(root, ctx, ghTarget, ghCreds, { fetchImpl: ghTruncatedFetch }),
    ).rejects.toThrow(/truncated/iu);

    // 2. GitHub empty repo 409
    const ghEmptyFetch: typeof fetch = (input) => {
      const u = urlOf(input);
      if (u.endsWith('/repos/demo/photos')) {
        return Promise.resolve(
          new Response(JSON.stringify({ permissions: { push: true } }), { status: 200 }),
        );
      }
      if (u.endsWith('/repos/demo/photos/pages')) {
        return Promise.resolve(new Response('Not Found', { status: 404 }));
      }
      if (u.includes('/git/ref/heads/')) {
        return Promise.resolve(
          new Response(JSON.stringify({ message: 'Git Repository is empty.' }), { status: 409 }),
        );
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    };
    await expect(
      planDeploySync(root, ctx, ghTarget, ghCreds, { fetchImpl: ghEmptyFetch }),
    ).rejects.toThrow(/完全为空/u);

    // 3. OSS HTTP 200 corrupt manifest -> throw
    const ossTarget = {
      platform: 'alibaba-oss' as const,
      region: 'cn-hangzhou',
      bucket: 'demo-photos',
    };
    const ossCreds = { accessKeyId: 'LTAI_TEST_ID_1234', accessKeySecret: 'oss_secret_5678' };
    const ossCorruptFetch: typeof fetch = (input) => {
      const u = urlOf(input);
      if (new URL(u).searchParams.has('website')) {
        return Promise.resolve(
          new Response(
            '<WebsiteConfiguration><SupportSubDir>true</SupportSubDir></WebsiteConfiguration>',
            {
              status: 200,
            },
          ),
        );
      }
      if (u.includes(MANAGED_MANIFEST_FILE)) {
        return Promise.resolve(new Response('{corrupt', { status: 200 }));
      }
      return Promise.resolve(new Response('', { status: 200 }));
    };
    await expect(
      planDeploySync(root, ctx, ossTarget, ossCreds, { fetchImpl: ossCorruptFetch }),
    ).rejects.toThrow(/损坏或包含非法路径/u);

    // 4. OSS batch delete HTTP 200 with <DeleteResult><Error> -> sync fails explicitly
    const oldManifest = JSON.stringify({
      schemaVersion: 1,
      platform: 'alibaba-oss',
      updatedAt: '2026-12-01T00:00:00.000Z',
      files: {
        'stale-old.html': {
          sha256: 'a'.repeat(64),
          cacheControl: 'no-cache',
          contentType: 'text/html; charset=utf-8',
        },
      },
    });
    const ossPartialDelFetch: typeof fetch = (input, init) => {
      const u = urlOf(input);
      const parsed = new URL(u);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (parsed.searchParams.has('website')) {
        return Promise.resolve(
          new Response(
            '<WebsiteConfiguration><SupportSubDir>true</SupportSubDir></WebsiteConfiguration>',
            {
              status: 200,
            },
          ),
        );
      }
      if (method === 'GET' && u.includes(MANAGED_MANIFEST_FILE)) {
        return Promise.resolve(new Response(oldManifest, { status: 200 }));
      }
      if (method === 'POST' && parsed.searchParams.has('delete')) {
        return Promise.resolve(
          new Response(
            '<DeleteResult><Error><Key>stale-old.html</Key><Code>AccessDenied</Code></Error></DeleteResult>',
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response('', { status: 200 }));
    };
    const syncRes = await executeDeploySync(
      root,
      ctx,
      { target: ossTarget, credentials: ossCreds },
      { fetchImpl: ossPartialDelFetch, skipLiveVerify: true },
    );
    expect(syncRes.ok).toBe(false);
    expect(syncRes.error).toContain('部分失败');
    expect(syncRes.error).toContain('stale-old.html');
  });

  it('PDR-06: collectDeployReadyBundle 在清空 fileMap 前计算 hasNoJekyll / hasHeaders / hasRootGateway', async () => {
    const { root, ctx } = await createBuiltSite('bundle-flags');
    const collected = await collectDeployReadyBundle(root, ctx);
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;
    expect(collected.summary.hasNoJekyll).toBe(true);
    expect(collected.summary.hasHeaders).toBe(true);
    expect(collected.summary.hasRootGateway).toBe(true);
  });

  it('PDR-03: GitHub Pages 同步与回退跳过远端已被手动删除的受管文件（不发出 sha: null）', async () => {
    const { root, ctx } = await createBuiltSite('gh-manual-delete');
    const collected = await collectDeployReadyBundle(root, ctx);
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;

    const manuallyDeleted = 'assets/manually-deleted.avif';
    const stillRemote = 'assets/still-remote.avif';
    const headManifest = serializeManagedManifest(
      'github-pages',
      [...collected.files.map((f) => f.path), manuallyDeleted, stillRemote],
      new Date('2026-12-16T10:00:00.000Z'),
    );
    const targetManifest = serializeManagedManifest(
      'github-pages',
      collected.files.map((f) => f.path),
      new Date('2026-12-16T09:00:00.000Z'),
    );

    const syncTrees: { tree: { path: string; sha: string | null }[] }[] = [];
    const rollbackTrees: { tree: { path: string; sha: string | null }[] }[] = [];
    let mode: 'sync' | 'rollback' = 'sync';

    const mockFetch: typeof fetch = (input, init) => {
      const u = urlOf(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (u.endsWith('/repos/alice/photos')) {
        return Promise.resolve(
          new Response(JSON.stringify({ permissions: { push: true } }), { status: 200 }),
        );
      }
      if (u.endsWith('/repos/alice/photos/pages')) {
        return Promise.resolve(
          new Response(JSON.stringify({ html_url: 'https://alice.github.io/photos' }), {
            status: 200,
          }),
        );
      }
      if (u.includes('/git/ref/heads/gh-pages')) {
        return Promise.resolve(
          new Response(JSON.stringify({ object: { sha: 'commit-head' } }), { status: 200 }),
        );
      }
      if (u.endsWith('/git/commits/commit-head')) {
        return Promise.resolve(
          new Response(JSON.stringify({ tree: { sha: 'tree-head' } }), { status: 200 }),
        );
      }
      if (u.endsWith('/git/commits/commit-old')) {
        return Promise.resolve(
          new Response(JSON.stringify({ tree: { sha: 'tree-old' } }), { status: 200 }),
        );
      }
      if (u.includes('/git/trees/tree-head')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              truncated: false,
              tree: [
                { path: MANAGED_MANIFEST_FILE, mode: '100644', type: 'blob', sha: 'blob-head-m' },
                { path: stillRemote, mode: '100644', type: 'blob', sha: 'blob-still-remote' },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (u.includes('/git/trees/tree-old')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              truncated: false,
              tree: [
                { path: MANAGED_MANIFEST_FILE, mode: '100644', type: 'blob', sha: 'blob-old-m' },
                ...collected.files.map((f, idx) => ({
                  path: f.path,
                  mode: '100644',
                  type: 'blob',
                  sha: `blob-old-${String(idx)}`,
                })),
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (u.endsWith('/git/blobs/blob-head-m')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ content: Buffer.from(headManifest, 'utf8').toString('base64') }),
            { status: 200 },
          ),
        );
      }
      if (u.endsWith('/git/blobs/blob-old-m')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ content: Buffer.from(targetManifest, 'utf8').toString('base64') }),
            { status: 200 },
          ),
        );
      }
      if (u.endsWith('/git/blobs') && method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({ sha: 'blob-new' }), { status: 201 }));
      }
      if (u.endsWith('/git/trees') && method === 'POST') {
        const parsed = JSON.parse(bodyTextOf(init?.body)) as {
          tree: { path: string; sha: string | null }[];
        };
        if (mode === 'sync') syncTrees.push(parsed);
        else rollbackTrees.push(parsed);
        return Promise.resolve(new Response(JSON.stringify({ sha: 'tree-next' }), { status: 201 }));
      }
      if (u.endsWith('/git/commits') && method === 'POST') {
        return Promise.resolve(
          new Response(JSON.stringify({ sha: 'commit-next' }), { status: 201 }),
        );
      }
      if (u.includes('/git/refs/heads/gh-pages') && method === 'PATCH') {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
      }
      return Promise.resolve(new Response('not mocked: ' + u, { status: 404 }));
    };

    const target = {
      platform: 'github-pages' as const,
      owner: 'alice',
      repo: 'photos',
      branch: 'gh-pages',
      publishDir: '/' as const,
    };
    const creds = { token: 'ghp_test_token' };

    const synced = await syncGitHubPages(root, ctx, target, creds, { fetchImpl: mockFetch });
    expect(synced.deletedCount).toBe(1);
    const syncDeletes = syncTrees[0]!.tree.filter((e) => e.sha === null).map((e) => e.path);
    expect(syncDeletes).toEqual([stillRemote]);

    mode = 'rollback';
    const rolled = await rollbackGitHubPages(target, creds, 'commit-old', { fetchImpl: mockFetch });
    expect(rolled.deletedCount).toBe(1);
    const rollbackDeletes = rollbackTrees[0]!.tree.filter((e) => e.sha === null).map((e) => e.path);
    expect(rollbackDeletes).toEqual([stillRemote]);
  });

  it('PDR-05 & PDR-07: OSS URL 对前缀逐段做 RFC-3986 编码并拒绝非法前缀；GitHub provider 直接拒绝畸形分支段', async () => {
    expect(
      resolveAlibabaOssUrl({
        platform: 'alibaba-oss',
        region: 'cn-hongkong',
        bucket: 'my-bucket',
        prefix: 'my site/album (1)/展品!*',
      }),
    ).toBe(
      'https://my-bucket.oss-cn-hongkong.aliyuncs.com/my%20site/album%20%281%29/%E5%B1%95%E5%93%81%21%2A',
    );
    expect(() =>
      resolveAlibabaOssUrl({
        platform: 'alibaba-oss',
        region: 'cn-hongkong',
        bucket: 'my-bucket',
        prefix: 'album?foo=bar',
      }),
    ).toThrow();
    expect(() =>
      resolveAlibabaOssUrl({
        platform: 'alibaba-oss',
        region: 'cn-hongkong',
        bucket: 'my-bucket',
        prefix: 'album#top',
      }),
    ).toThrow();
    expect(() =>
      resolveAlibabaOssUrl({
        platform: 'alibaba-oss',
        region: 'cn-hongkong',
        bucket: 'my-bucket',
        prefix: 'a/../b',
      }),
    ).toThrow();

    await expect(
      rollbackGitHubPages(
        {
          platform: 'github-pages',
          owner: 'alice',
          repo: 'photos',
          branch: 'release/../main',
          publishDir: '/',
        },
        { token: 'ghp_test_token' },
        'commit-old',
        { fetchImpl: () => Promise.reject(new Error('should not fetch')) },
      ),
    ).rejects.toThrow(/分支/);
  });

  it('B-4: Cloudflare Pages /pages/assets/upload 返回 unsuccessful_keys 时立即中止，不调用 upsert-hashes 或创建破损部署', async () => {
    const { root, ctx } = await createBuiltSite('cf-unsuccessful-keys');
    let upsertCalled = false;
    let deployCalled = false;

    const mockFetch: typeof fetch = (input, init) => {
      const url = urlOf(input);
      if (url.endsWith('/pages/projects/my-photo-site')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ success: true, result: { subdomain: 'my-photo-site.pages.dev' } }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/upload-token')) {
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: { jwt: 'cf-jwt-temp' } }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith('/pages/assets/check-missing')) {
        const body = JSON.parse(bodyTextOf(init?.body)) as { hashes: string[] };
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: body.hashes }), { status: 200 }),
        );
      }
      if (url.endsWith('/pages/assets/upload')) {
        const payload = JSON.parse(bodyTextOf(init?.body)) as { key: string }[];
        return Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              result: { unsuccessful_keys: [payload[0]!.key] },
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/pages/assets/upsert-hashes')) {
        upsertCalled = true;
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: true }), { status: 200 }),
        );
      }
      if (url.endsWith('/deployments') && init?.method === 'POST') {
        deployCalled = true;
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: { id: 'dep-bad' } }), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(new Response('not mocked: ' + url, { status: 404 }));
    };

    const res = await executeDeploySync(
      root,
      ctx,
      {
        target: {
          platform: 'cloudflare-pages',
          accountId: 'acc-1',
          projectName: 'my-photo-site',
          branch: 'main',
          environment: 'production',
        },
        credentials: { apiToken: 'cf_secret_token_fail_upload' },
      },
      { fetchImpl: mockFetch, pollIntervalMs: 0, maxPollAttempts: 1, skipLiveVerify: true },
    );

    expect(res.ok).toBe(false);
    expect(res.error).toContain('失败文件');
    expect(res.error).not.toContain('cf_secret_token_fail_upload');
    expect(upsertCalled).toBe(false);
    expect(deployCalled).toBe(false);
  });
});
