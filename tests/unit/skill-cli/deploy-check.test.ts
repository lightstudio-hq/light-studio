/**
 * `psb deploy-check` 命令行参数解析、上线前本地产物检查与上线后真实 HTTP 巡检测试。
 */

import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES,
  createMcpServer,
  isBlockedPrivateAddress,
  parseInvocation,
  runBuild,
  runDeployCheck,
  runExport,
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

  it('多语言站点预检计入根 robots.txt，与导出包文件数一致并在 1,000/1,001 边界触发告警', async () => {
    const root = await copyMinimalFixture('deploy-check-multilocale-robots');
    createdDirs.push(root);
    await upgradeDirToV2(root);
    const projectPath = join(root, 'project.json');
    const project = JSON.parse(await readFile(projectPath, 'utf8')) as {
      site: { locales: string[]; sourceLocale: string };
      addresses: Record<string, Record<string, string>>;
    };
    project.site.locales = ['zh-CN', 'en'];
    project.site.sourceLocale = 'zh-CN';
    project.addresses['en'] = { ...(project.addresses['zh-CN'] ?? {}) };
    await writeFile(projectPath, `${JSON.stringify(project, null, 2)}\n`, 'utf8');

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

    const preOutcome = await runDeployCheck(ctx, {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      deployCheck: { platform: 'cloudflare-pages', timeoutMs: 5000 },
    });
    expect(preOutcome.failure).toBeUndefined();
    const preVal = preOutcome.value as DeployCheckValue;
    const baseTotal = preVal.preDeploy?.totalFiles ?? 0;
    expect(baseTotal).toBeGreaterThan(0);

    const outZip = join(root, '..', 'deploy-check-multilocale-robots.zip');
    try {
      const exportOutcome = await runExport(ctx, {
        global: { root, waitSeconds: 0, noCommit: true, quiet: true },
        exportArgs: { out: outZip },
      });
      expect(exportOutcome.failure).toBeUndefined();
      const exportedFiles = (exportOutcome.value as { files: number }).files;
      expect(baseTotal).toBe(exportedFiles);
    } finally {
      await rm(outZip, { force: true });
    }

    // 补齐到恰好 1,001 个打包文件（不含 robots.txt 时只有 1,000 个）。
    const extraNeeded = CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES + 1 - baseTotal;
    expect(extraNeeded).toBeGreaterThan(0);
    const extraDir = join(root, 'dist', 'zh-CN', 'extra-boundary');
    await mkdir(extraDir, { recursive: true });
    await Promise.all(
      Array.from({ length: extraNeeded }, (_, i) =>
        writeFile(join(extraDir, `f-${String(i)}.txt`), 'x'),
      ),
    );

    const boundaryOutcome = await runDeployCheck(ctx, {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      deployCheck: { platform: 'cloudflare-pages', timeoutMs: 5000 },
    });
    expect(boundaryOutcome.failure).toBeUndefined();
    const boundaryVal = boundaryOutcome.value as DeployCheckValue;
    expect(boundaryVal.preDeploy?.totalFiles).toBe(CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES + 1);
    expect(boundaryVal.status).toBe('warnings');
    expect(boundaryVal.items.some((i) => i.code === 'cloudflare.direct_upload_file_limit')).toBe(
      true,
    );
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
      { blockPrivateNetwork: false },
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
      { blockPrivateNetwork: false },
    );
    const val = outcome.value as DeployCheckValue;
    expect(val.status).toBe('failed');
    expect(val.items.some((i) => i.code === 'live.attachment_download')).toBe(true);
    expect(val.items.some((i) => i.code === 'live.asset_short_cache')).toBe(true);
  });

  it('tencent-cos 检出短缓存告警；meta refresh 属性反序与单引号、语言入口异常与缺失图片 MIME 均能识别（AUD-153 / AUD-158）', async () => {
    const { baseUrl } = await startTestServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(
          `<!doctype html><html><head><meta content="0; url='./zh-CN/index.html'" http-equiv="refresh"></head><body></body></html>`,
        );
        return;
      }
      if (req.url === '/zh-CN/index.html') {
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Cache-Control': 'public, max-age=31536000, immutable',
        });
        res.end('<!doctype html><html><body><img src="assets/shot.webp" alt="x"></body></html>');
        return;
      }
      if (req.url === '/zh-CN/assets/shot.webp') {
        res.writeHead(200, {
          'Cache-Control': 'public, max-age=60',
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
        deployCheck: { platform: 'tencent-cos', url: `${baseUrl}/`, timeoutMs: 5000 },
      },
      { blockPrivateNetwork: false },
    );
    const val = outcome.value as DeployCheckValue;
    expect(val.items.some((i) => i.code === 'live.locale_content_type')).toBe(true);
    expect(val.items.some((i) => i.code === 'live.html_long_cache')).toBe(true);
    expect(val.items.some((i) => i.code === 'live.asset_mime')).toBe(true);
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
      { blockPrivateNetwork: false },
    );
    const val = outcome.value as DeployCheckValue;
    expect(val.status).toBe('failed');
    expect(val.items.some((i) => i.code === 'live.unreachable')).toBe(true);
  });
});

describe('psb deploy-check SSRF 防护与重定向逐跳复验', () => {
  it('拦截全部私有/保留 IPv4、IPv6 与点分/十六进制 IPv4 映射地址，放行公网地址', () => {
    const blocked = [
      '0.0.0.0',
      '0.10.20.30',
      '10.0.0.1',
      '10.255.255.254',
      '100.64.0.1',
      '100.127.255.255',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.0.1',
      '192.168.255.254',
      '::',
      '::1',
      '[::1]',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'fe80::1%eth0',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:0001',
      '::ffff:a9fe:a9fe',
      '0:0:0:0:0:ffff:0a00:0001',
    ];
    for (const ip of blocked) {
      expect(isBlockedPrivateAddress(ip), `应拦截 ${ip}`).toBe(true);
    }

    const allowed = [
      '93.184.216.34',
      '1.1.1.1',
      '100.63.255.255',
      '100.128.0.1',
      '172.15.255.255',
      '172.32.0.1',
      '2606:2800:220:1:248:1893:25c8:1946',
      '::ffff:93.184.216.34',
    ];
    for (const ip of allowed) {
      expect(isBlockedPrivateAddress(ip), `应放行 ${ip}`).toBe(false);
    }
  });

  it('默认拦截 localhost/*.localhost/*.local/*.internal、解析到内网的域名与 302 内网跳转', async () => {
    const fetchCalls: string[] = [];
    const mockFetch: typeof fetch = (input) => {
      const target =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push(target);
      if (target === 'https://public.example/') {
        return Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
          }),
        );
      }
      if (target === 'https://ok.example/') {
        return Promise.resolve(
          new Response('<!doctype html><html><body>OK</body></html>', {
            status: 200,
            headers: {
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'no-cache',
            },
          }),
        );
      }
      return Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: 'https://loop.example/' },
        }),
      );
    };

    const mockDns = (host: string): Promise<readonly string[]> => {
      if (host === 'rebind.example') return Promise.resolve(['127.0.0.1']);
      if (host === 'mapped-rebind.example') return Promise.resolve(['::ffff:10.0.0.5']);
      return Promise.resolve(['93.184.216.34']);
    };

    for (const badUrl of [
      'http://127.0.0.1:8080/',
      'http://[::1]:8080/',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.8/',
      'http://172.16.5.4/',
      'http://192.168.1.2/',
      'http://[::ffff:127.0.0.1]/',
      'http://localhost:3000/',
      'http://api.localhost/',
      'http://printer.local/',
      'http://service.internal/',
      'https://rebind.example/',
      'https://mapped-rebind.example/',
    ]) {
      const res = await runDeployCheck(
        { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
        {
          global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
          deployCheck: { platform: 'generic', url: badUrl, timeoutMs: 2000 },
        },
        { fetchImpl: mockFetch, lookupAddresses: mockDns },
      );
      const val = res.value as DeployCheckValue;
      expect(val.status, badUrl).toBe('failed');
      expect(
        val.items.some((i) => i.code === 'live.ssrf_blocked'),
        `应返回 live.ssrf_blocked: ${badUrl}`,
      ).toBe(true);
    }
    expect(fetchCalls).toEqual([]);

    // 302 跳转至云元数据内网地址必须在第二次 fetch 前拦截
    const redirectRes = await runDeployCheck(
      { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
      {
        global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
        deployCheck: { platform: 'generic', url: 'https://public.example/', timeoutMs: 2000 },
      },
      { fetchImpl: mockFetch, lookupAddresses: mockDns },
    );
    const redirectVal = redirectRes.value as DeployCheckValue;
    expect(redirectVal.status).toBe('failed');
    expect(redirectVal.items.some((i) => i.code === 'live.ssrf_blocked')).toBe(true);
    expect(fetchCalls).toEqual(['https://public.example/']);

    // 超过 5 跳重定向被拒
    const loopRes = await runDeployCheck(
      { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
      {
        global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
        deployCheck: { platform: 'generic', url: 'https://loop.example/', timeoutMs: 2000 },
      },
      { fetchImpl: mockFetch, lookupAddresses: mockDns },
    );
    const loopVal = loopRes.value as DeployCheckValue;
    expect(loopVal.status).toBe('failed');
    expect(loopVal.liveDeploy?.root.error).toContain('5');

    // 正常公网 URL 仍可通过
    const okRes = await runDeployCheck(
      { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
      {
        global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
        deployCheck: { platform: 'generic', url: 'https://ok.example/', timeoutMs: 2000 },
      },
      { fetchImpl: mockFetch, lookupAddresses: mockDns },
    );
    const okVal = okRes.value as DeployCheckValue;
    expect(okVal.status).toBe('passed');
    expect(okVal.liveDeploy?.root.status).toBe(200);
  });

  it('MCP psb_deploy_check 在 serverMode 下强制拦截私有地址', async () => {
    const server = createMcpServer({
      root: process.cwd(),
      quiet: true,
      serverMode: true,
      deps: makeDeps(process.cwd()).deps,
    });
    const res = await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'psb_deploy_check', arguments: { url: 'http://127.0.0.1:4317/' } },
    });
    const text =
      (res as { result: { content: Array<{ text: string }> } }).result.content[0]?.text ?? '{}';
    const parsed = JSON.parse(text) as DeployCheckValue;
    expect(parsed.status).toBe('failed');
    expect(parsed.items.some((i) => i.code === 'live.ssrf_blocked')).toBe(true);
  });

  it('拦截 IPv4 兼容/NAT64/保留 IPv6 与组播/保留 IPv4，并限制超大响应体', async () => {
    for (const ip of [
      '::127.0.0.1',
      '::ffff:0:127.0.0.1',
      '64:ff9b::127.0.0.1',
      '2002:7f00:1::1',
      '2001:db8::1',
      'fec0::1',
      'ff02::1',
      '224.0.0.1',
      '240.0.0.1',
      '198.18.0.1',
      '192.0.0.1',
    ]) {
      expect(isBlockedPrivateAddress(ip), `should block ${ip}`).toBe(true);
    }
    expect(isBlockedPrivateAddress('93.184.216.34')).toBe(false);
    expect(isBlockedPrivateAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);

    const hugeFetch: typeof fetch = () =>
      Promise.resolve(
        new Response('a'.repeat(2 * 1024 * 1024 + 64), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      );
    const mockDns = () => Promise.resolve(['93.184.216.34']);
    const hugeRes = await runDeployCheck(
      { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
      {
        global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
        deployCheck: { platform: 'generic', url: 'https://huge.example/', timeoutMs: 2000 },
      },
      { fetchImpl: hugeFetch, lookupAddresses: mockDns },
    );
    const hugeVal = hugeRes.value as DeployCheckValue;
    expect(hugeVal.status).toBe('failed');
    expect(hugeVal.liveDeploy?.root.error).toContain('安全上限');
  });

  it('命中 198.18.0.0/15（含 IPv4 映射 IPv6）时保持严格拦截，并给出 TUN Fake-IP 代理关闭提示', async () => {
    const fetchCalls: string[] = [];
    const mockFetch: typeof fetch = (input) => {
      const target =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push(target);
      return Promise.resolve(new Response('unexpected', { status: 200 }));
    };

    const dnsCases: ReadonlyArray<readonly [string, string]> = [
      ['fakeip-v4.example', '198.18.0.18'],
      ['fakeip-v6mapped.example', '::ffff:198.19.12.34'],
    ];
    for (const [host, fakeAddr] of dnsCases) {
      const res = await runDeployCheck(
        { cwd: process.cwd(), deps: makeDeps(process.cwd()).deps, json: true },
        {
          global: { root: process.cwd(), waitSeconds: 0, noCommit: false, quiet: true },
          deployCheck: { platform: 'generic', url: `https://${host}/`, timeoutMs: 2000 },
        },
        {
          fetchImpl: mockFetch,
          lookupAddresses: () => Promise.resolve([fakeAddr]),
        },
      );
      const val = res.value as DeployCheckValue;
      expect(val.status, host).toBe('failed');
      const blockedItem = val.items.find((i) => i.code === 'live.ssrf_blocked');
      expect(blockedItem, host).toBeDefined();
      expect(blockedItem?.message).toContain('198.18.0.0/15');
      expect(blockedItem?.message).toContain('Fake-IP');
      expect(blockedItem?.action).toContain('全局代理');
      expect(blockedItem?.action).toContain('直连');
    }
    expect(fetchCalls).toEqual([]);
  });

  it('拦截 RFC 5737 测试网段、扫描各语言子目录 _headers，且 --url 探测将本地 dist_stale 降为告警', async () => {
    for (const ip of ['192.0.2.1', '198.51.100.1', '203.0.113.1']) {
      expect(isBlockedPrivateAddress(ip), `should block ${ip}`).toBe(true);
    }

    const root = await createBuiltV2Site('deploy-check-locale-headers');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const ctx = { cwd: root, deps, json: true } as const;
    await writeFile(
      join(root, 'dist', 'zh-CN', '_headers'),
      '/*/assets/*\n  Cache-Control: public\n',
      'utf8',
    );
    const preOutcome = await runDeployCheck(ctx, {
      global: { root, waitSeconds: 0, noCommit: false, quiet: true },
      deployCheck: { platform: 'cloudflare-pages', timeoutMs: 5000 },
    });
    const preVal = preOutcome.value as DeployCheckValue;
    expect(preVal.items.some((i) => i.code === 'headers.double_wildcard')).toBe(true);

    // 改动 project.json 使本地产物过期，但 --url 公网巡检仍继续且本地 dist_stale 降为 warning
    const projectPath = join(root, 'project.json');
    const project = JSON.parse(await readFile(projectPath, 'utf8')) as {
      site: { name: string };
    };
    project.site.name = 'Modified After Build';
    await writeFile(projectPath, JSON.stringify(project), 'utf8');

    const liveOutcome = await runDeployCheck(
      ctx,
      {
        global: { root, waitSeconds: 0, noCommit: false, quiet: true },
        deployCheck: { platform: 'generic', url: 'https://live.example/', timeoutMs: 3000 },
      },
      {
        lookupAddresses: () => Promise.resolve(['93.184.216.34']),
        fetchImpl: () =>
          Promise.resolve(
            new Response('<!doctype html><html><body>ok</body></html>', {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' },
            }),
          ),
      },
    );
    const liveVal = liveOutcome.value as DeployCheckValue;
    const staleItem = liveVal.items.find((i) => i.code === 'deploy.dist_stale');
    expect(staleItem?.severity).toBe('warning');
  });
});
