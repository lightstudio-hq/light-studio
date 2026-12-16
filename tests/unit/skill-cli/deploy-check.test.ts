/**
 * `psb deploy-check` 命令行参数解析、上线前本地产物检查与上线后真实 HTTP 巡检测试。
 */

import { mkdir, open, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES,
  parseInvocation,
  runBuild,
  runDeployCheck,
  type DeployCheckValue,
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
const activeServers: http.Server[] = [];

afterEach(async () => {
  for (const server of activeServers.splice(0)) {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

async function createBuiltV2Site(name: string): Promise<string> {
  const root = await copyMinimalFixture(name);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  const { deps } = makeDeps(root, {
    productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
    runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
  });
  const built = await runBuild(
    { cwd: root, deps, json: true },
    {
      global: { root, waitSeconds: 0, noCommit: true, quiet: true },
      build: { locales: [], preview: false, allowPartial: false },
    },
  );
  if (built.failure !== undefined) {
    throw new Error(`Build failed in test fixture: ${JSON.stringify(built.failure)}`);
  }
  return root;
}

async function startTestServer(
  handler: http.RequestListener,
): Promise<{ readonly server: http.Server; readonly baseUrl: string }> {
  const server = http.createServer(handler);
  activeServers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (addr === null || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral HTTP server');
  }
  return { server, baseUrl: `http://127.0.0.1:${String(addr.port)}` };
}

describe('psb deploy-check 参数解析与上线前检查', () => {
  it('正确解析 deploy-check 全部参数，并继续拒绝旧命令 deploy', () => {
    const parsed = parseInvocation(
      [
        'deploy-check',
        '--platform',
        'cloudflare-pages',
        '--url',
        'https://demo.pages.dev/',
        '--base-path',
        '/portfolio-demo',
        '--timeout',
        '5000',
      ],
      'C:/work/proj',
    );
    expect('errorKind' in parsed).toBe(false);
    if ('errorKind' in parsed) return;
    expect(parsed.invocation?.command).toBe('deploy-check');
    expect(parsed.invocation?.deployCheck).toEqual({
      platform: 'cloudflare-pages',
      url: 'https://demo.pages.dev/',
      basePath: '/portfolio-demo',
      timeoutMs: 5000,
    });

    const rejectedDeploy = parseInvocation(['deploy'], 'C:/work/proj');
    expect('errorKind' in rejectedDeploy).toBe(true);
  });

  it('真实构建站点默认检查通过，支持 alibaba-oss 提示与 basePath 不一致拦截', async () => {
    const root = await createBuiltV2Site('deploy-check-pre');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const ctx = { cwd: root, deps, json: true } as const;

    const ossOutcome = await runDeployCheck(ctx, {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      deployCheck: { platform: 'alibaba-oss', timeoutMs: 5000 },
    });
    expect(ossOutcome.failure).toBeUndefined();
    const ossVal = ossOutcome.value as DeployCheckValue;
    expect(ossVal.status).toBe('passed');
    expect(ossVal.preDeploy?.totalFiles).toBeGreaterThan(0);
    expect(ossVal.items.some((item) => item.code === 'oss.static_hosting_checklist')).toBe(true);

    const ghMismatchOutcome = await runDeployCheck(ctx, {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      deployCheck: {
        platform: 'github-pages',
        basePath: '/wrong-subpath',
        timeoutMs: 5000,
      },
    });
    const ghVal = ghMismatchOutcome.value as DeployCheckValue;
    expect(ghVal.status).toBe('failed');
    expect(ghVal.items.some((item) => item.code === 'deploy.base_path_mismatch')).toBe(true);
  });

  it('超过 1,000 文件给出 Cloudflare 拖拽上限告警，单文件超 25 MiB 给出错误拦截', async () => {
    const root = await createBuiltV2Site('deploy-check-limits');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const ctx = { cwd: root, deps, json: true } as const;

    const extraDir = join(root, 'dist', 'zh-CN', 'extra-many');
    await mkdir(extraDir, { recursive: true });
    const writes: Promise<void>[] = [];
    for (let i = 0; i < CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES + 5; i += 1) {
      writes.push(writeFile(join(extraDir, `f-${String(i)}.txt`), 'x'));
    }
    await Promise.all(writes);

    const manyOutcome = await runDeployCheck(ctx, {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      deployCheck: { platform: 'cloudflare-pages', timeoutMs: 5000 },
    });
    const manyVal = manyOutcome.value as DeployCheckValue;
    expect(manyVal.status).toBe('warnings');
    expect(manyVal.items.some((i) => i.code === 'cloudflare.direct_upload_file_limit')).toBe(true);

    const bigFile = join(extraDir, 'oversize.bin');
    const fh = await open(bigFile, 'w');
    await fh.truncate(26 * 1024 * 1024);
    await fh.close();

    const bigOutcome = await runDeployCheck(ctx, {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      deployCheck: { platform: 'cloudflare-pages', timeoutMs: 5000 },
    });
    const bigVal = bigOutcome.value as DeployCheckValue;
    expect(bigVal.status).toBe('failed');
    expect(bigVal.items.some((i) => i.code === 'cloudflare.max_file_bytes')).toBe(true);
  });
});

describe('psb deploy-check 线上公网无缓存巡检', () => {
  it('真实本地 HTTP 服务：大门跳转 + 语言页 + AVIF 长缓存全部通过', async () => {
    const { baseUrl } = await startTestServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(
          '<!doctype html><html><head><meta http-equiv="refresh" content="0; url=./zh-CN/index.html"></head><body>Gateway</body></html>',
        );
        return;
      }
      if (req.url === '/zh-CN/index.html') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(
          '<!doctype html><html><body><img src="assets/hero-960.avif" alt="hero"></body></html>',
        );
        return;
      }
      if (req.url === '/zh-CN/assets/hero-960.avif') {
        res.writeHead(200, {
          'Content-Type': 'image/avif',
          'Cache-Control': 'public, max-age=31536000, immutable',
        });
        res.end(Buffer.from('avif-bytes'));
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });

    const outcome = await runDeployCheck(
      { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
      {
        global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
        deployCheck: { platform: 'cloudflare-pages', url: `${baseUrl}/`, timeoutMs: 5000 },
      },
    );
    const val = outcome.value as DeployCheckValue;
    expect(val.status).toBe('passed');
    expect(val.liveDeploy?.root.status).toBe(200);
    expect(val.liveDeploy?.localeEntry?.status).toBe(200);
    expect(val.liveDeploy?.sampleAsset?.status).toBe(200);
  });

  it('识别默认存储桶 Content-Disposition: attachment 强制下载与图片短缓存告警', async () => {
    const { baseUrl } = await startTestServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': 'attachment; filename="index.html"',
          'Cache-Control': 'public, max-age=0, must-revalidate',
        });
        res.end('<!doctype html><html><body><img src="assets/shot.webp" alt="x"></body></html>');
        return;
      }
      if (req.url === '/assets/shot.webp') {
        res.writeHead(200, {
          'Content-Type': 'image/webp',
          'Cache-Control': 'public, max-age=0, must-revalidate',
        });
        res.end(Buffer.from('webp-bytes'));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const outcome = await runDeployCheck(
      { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
      {
        global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
        deployCheck: { platform: 'cloudflare-pages', url: `${baseUrl}/`, timeoutMs: 5000 },
      },
    );
    const val = outcome.value as DeployCheckValue;
    expect(val.status).toBe('failed');
    expect(val.items.some((i) => i.code === 'live.attachment_download')).toBe(true);
    expect(val.items.some((i) => i.code === 'live.asset_short_cache')).toBe(true);
  });

  it('不可达网址优雅返回 live.unreachable 错误而不崩溃', async () => {
    const srv = await startTestServer((_, res) => {
      res.end('ok');
    });
    const closedUrl = `${srv.baseUrl}/`;
    await new Promise<void>((resolve) => {
      srv.server.close(() => resolve());
    });

    const outcome = await runDeployCheck(
      { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
      {
        global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
        deployCheck: { platform: 'generic', url: closedUrl, timeoutMs: 2000 },
      },
    );
    const val = outcome.value as DeployCheckValue;
    expect(val.status).toBe('failed');
    expect(val.items.some((i) => i.code === 'live.unreachable')).toBe(true);
  });
});
