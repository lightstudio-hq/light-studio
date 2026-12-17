import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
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
});
