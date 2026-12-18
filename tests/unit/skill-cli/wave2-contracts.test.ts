/**
 * Wave 2-0 跨线共享契约验收测试：
 * 1. `VisualCaptureProvider` 类型常量与 `KernelDeps.visualCaptureProvider` / `StudioService` 透传；
 * 2. `createMcpServer({ serverMode: true })` 冻结 `ctx.root`、禁用 `followActive` 与路径脱敏/覆写拦截；
 * 3. `buildThemeTokensSnapshot` 从 `@psb/skill-cli` 转口可用；
 * 4. `apps/desktop/src/services.ts` `previewTokenFilterUrls` / `shouldAttachPreviewToken` 同源原型预览沙盒令牌边界。
 */

import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  previewTokenFilterUrls,
  shouldAttachPreviewToken,
} from '../../../apps/desktop/src/services.js';
import { StudioService } from '../../../apps/studio/src/server/state.js';
import { EventHub, TaskRunner } from '../../../apps/studio/src/server/tasks.js';
import type { StudioServerOptions } from '../../../apps/studio/src/server/types.js';
import {
  USER_POINTER_DIR_ENV,
  writeActiveSitePointer,
} from '../../../packages/project-io/src/index.js';
import {
  DESKTOP_CAPTURE_POINTER_FILE,
  PSB_DESKTOP_CAPTURE_TOKEN_ENV,
  PSB_DESKTOP_CAPTURE_URL_ENV,
  PSB_HEADLESS_BROWSER_ENV,
  STANDARD_AUDIT_VIEWPORTS,
  buildThemeTokensSnapshot,
  createMcpServer,
  type JsonRpcResponse,
  type KernelDeps,
  type PrototypeFactoryDeps,
  type PrototypePromoteResult,
  type StagedBlockFilesPayload,
  type VisualCaptureProvider,
  type VisualCaptureRequest,
  type VisualCaptureResult,
} from '../../../packages/skill-cli/src/index.js';
import {
  assertNoServerRootOverride,
  isServerMode,
  redactHostPath,
  targetRootOf,
  type McpRuntimeContext,
} from '../../../packages/skill-cli/src/mcp/tools/shared.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import {
  FIXED_NOW,
  REPO_ROOT,
  copyMinimalFixture,
  freshDir,
  makeDeps,
  removeDir,
} from './helpers.js';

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

async function createV2Site(label: string): Promise<string> {
  const root = await copyMinimalFixture(label);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  return root;
}

function parseToolJson(result: unknown): Record<string, unknown> {
  const record = result as {
    readonly isError?: boolean;
    readonly content: readonly { readonly type: string; readonly text: string }[];
  };
  return JSON.parse(record.content[0]?.text ?? '{}') as Record<string, unknown>;
}

describe('VisualCaptureProvider 契约与 KernelDeps / StudioService 透传', () => {
  it('暴露标准双视口与桥接常量，并将 visualCaptureProvider 原样透传至 KernelDeps 与 StudioService', async () => {
    expect(DESKTOP_CAPTURE_POINTER_FILE).toBe('desktop-capture.json');
    expect(PSB_DESKTOP_CAPTURE_URL_ENV).toBe('PSB_DESKTOP_CAPTURE_URL');
    expect(PSB_DESKTOP_CAPTURE_TOKEN_ENV).toBe('PSB_DESKTOP_CAPTURE_TOKEN');
    expect(PSB_HEADLESS_BROWSER_ENV).toBe('PSB_HEADLESS_BROWSER');
    expect(STANDARD_AUDIT_VIEWPORTS).toEqual([
      { name: 'desktop', width: 1200, height: 800, deviceScaleFactor: 1, fullPage: false },
      { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2, fullPage: false },
    ]);

    const capturedRequests: VisualCaptureRequest[] = [];
    const mockProvider: VisualCaptureProvider = {
      backend: 'injected',
      capture(request): Promise<VisualCaptureResult> {
        capturedRequests.push(request);
        return Promise.resolve({
          available: true,
          backend: 'injected',
          viewports: request.viewports.map((viewport) => ({
            viewport,
            ok: true,
            mimeType: 'image/webp',
            base64: 'UklGRg==',
            bytes: 4,
          })),
        });
      },
    };

    const { deps } = makeDeps(REPO_ROOT, { visualCaptureProvider: mockProvider });
    const typedDeps: KernelDeps = deps;
    expect(typedDeps.visualCaptureProvider).toBe(mockProvider);

    const factoryDeps: PrototypeFactoryDeps = {
      kernelDeps: typedDeps,
      visualCaptureProvider: mockProvider,
    };
    expect(factoryDeps.visualCaptureProvider?.backend).toBe('injected');

    const serverOptions: StudioServerOptions = {
      root: REPO_ROOT,
      visualCaptureProvider: mockProvider,
    };
    expect(serverOptions.visualCaptureProvider).toBe(mockProvider);

    const service = new StudioService({
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      newId: () => '01JD8Q2W3X4Y5Z6A7B8C9D0001',
      onFilesWritten: () => {},
      runner: new TaskRunner(new EventHub()),
      visualCaptureProvider: mockProvider,
    });
    expect(service.kernelDeps.visualCaptureProvider).toBe(mockProvider);

    const res = await service.kernelDeps.visualCaptureProvider!.capture({
      target: { kind: 'html', html: '<section>test</section>' },
      viewports: STANDARD_AUDIT_VIEWPORTS,
    });
    expect(res.available).toBe(true);
    expect(res.viewports).toHaveLength(2);
    expect(capturedRequests).toHaveLength(1);

    // 校验 PrototypePromoteResult / StagedBlockFilesPayload 契约形状可编译使用
    const stagedFiles: StagedBlockFilesPayload = {
      'block.json': '{}',
      'index.html': '<section></section>',
      'style.css': '',
    };
    const promoteSample: Pick<PrototypePromoteResult, 'mode' | 'files'> = {
      mode: 'dry-run',
      files: stagedFiles,
    };
    expect(promoteSample.mode).toBe('dry-run');
  });
});

describe('createMcpServer({ serverMode: true }) 与 shared.ts 服务端模式守卫', () => {
  it('serverMode 为 true 时冻结 ctx.root、禁用 followActive 并忽略 switch_site 变更', async () => {
    const pointerDir = await freshDir('w2-server-mode-ptr');
    createdDirs.push(pointerDir);
    const siteA = await createV2Site('w2-server-a');
    const siteB = await createV2Site('w2-server-b');
    const env = { [USER_POINTER_DIR_ENV]: pointerDir };

    // 指针提前指向 siteB，但在 serverMode 下 followActive 必须被禁用
    await writeActiveSitePointer(
      { root: siteB, siteName: '不应切换到的站点B', updatedBy: 'studio' },
      { env, now: () => FIXED_NOW },
    );

    const { deps } = makeDeps(siteA, {
      env,
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({
      root: siteA,
      quiet: true,
      followActive: true,
      serverMode: true,
      deps,
    });

    await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });

    const overviewBefore = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'psb_site_overview', arguments: {} },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    expect(parseToolJson(overviewBefore.result)['root']).toBe('.');

    // 即使尝试调用 psb_switch_site，ctx.root setter 在 serverMode 下也保持冻结
    const switchRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'psb_switch_site', arguments: { root: siteB } },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    expect(switchRes.result).toMatchObject({ isError: true });

    const overviewAfter = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'psb_site_overview', arguments: {} },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    expect(parseToolJson(overviewAfter.result)['root']).toBe('.');
  });

  it('targetRootOf、assertNoServerRootOverride 与 redactHostPath 在服务端模式下严防路径泄露与覆写', () => {
    const serverRoot = join('D:', 'srv', 'sites', 'demo-site');
    const externalRoot = join('D:', 'srv', 'sites', 'other-site');
    const { deps } = makeDeps(serverRoot);

    const serverCtx: McpRuntimeContext = {
      root: serverRoot,
      quiet: true,
      serverMode: true,
      deps,
    };
    const localCtx: McpRuntimeContext = {
      root: serverRoot,
      quiet: true,
      serverMode: false,
      deps,
    };

    expect(isServerMode(serverCtx)).toBe(true);
    expect(isServerMode(localCtx)).toBe(false);

    // targetRootOf：本地模式允许覆盖，服务端模式恒返回 ctx.root
    expect(targetRootOf(localCtx, { root: externalRoot })).toBe(resolve(deps.cwd, externalRoot));
    expect(targetRootOf(serverCtx, { root: externalRoot })).toBe(serverRoot);
    expect(targetRootOf(serverCtx, { root: '../escape' })).toBe(serverRoot);

    // assertNoServerRootOverride：本地放行，服务端仅放行未传 / 空串 / '.'
    expect(assertNoServerRootOverride(localCtx, { root: externalRoot })).toBeNull();
    expect(assertNoServerRootOverride(serverCtx, {})).toBeNull();
    expect(assertNoServerRootOverride(serverCtx, { root: undefined })).toBeNull();
    expect(assertNoServerRootOverride(serverCtx, { root: '' })).toBeNull();
    expect(assertNoServerRootOverride(serverCtx, { root: '.' })).toBeNull();
    expect(assertNoServerRootOverride(serverCtx, { root: ' . ' })).toBeNull();

    for (const badArgs of [{ root: externalRoot }, { root: '..' }, { root: 123 }]) {
      const denied = assertNoServerRootOverride(serverCtx, badArgs);
      expect(denied?.isError).toBe(true);
    }

    // redactHostPath：本地保持原样，服务端把 serverRoot 替换为 '.' 并剥离其余宿主机绝对路径
    const sampleMessage = [
      `root=${serverRoot}\\content\\project.json`,
      `slash=${serverRoot.replaceAll('\\', '/')}/blocks/card`,
      'win=C:\\Users\\admin\\secret.txt',
      'unc=\\\\fileserver\\share\\private.db',
      'posix=/Users/alice/sites/site-a/project.json',
    ].join(' | ');

    expect(redactHostPath(sampleMessage, localCtx)).toBe(sampleMessage);

    const redacted = redactHostPath(sampleMessage, serverCtx);
    expect(redacted).not.toContain(serverRoot);
    expect(redacted).not.toContain('C:\\Users\\admin');
    expect(redacted).not.toContain('\\\\fileserver\\share');
    expect(redacted).not.toContain('/Users/alice');
    expect(redacted).toContain('./blocks/card');
    expect(redacted).toContain('[redacted]');
  });
});

describe('@psb/skill-cli buildThemeTokensSnapshot 转口', () => {
  it('直接从 @psb/skill-cli 导入 buildThemeTokensSnapshot 并生成 --psb-* 令牌快照', () => {
    const snapshot = buildThemeTokensSnapshot({
      palette: 'darkroom',
      fontPair: 'serif-editorial',
      radiusTier: 'soft',
      buttonKit: 'minimal-rail',
      scalePreset: 'standard',
    });
    expect(snapshot.resolved.palette).toBe('darkroom');
    expect(snapshot.resolved.isLight).toBe(false);
    expect(Object.keys(snapshot.cssVariables).some((key) => key.startsWith('--psb-'))).toBe(true);
    expect(snapshot.surfaceTokens.breakpoints.length).toBeGreaterThan(0);
  });
});

describe('apps/desktop/src/services.ts 同源原型预览沙盒令牌过滤', () => {
  it('previewTokenFilterUrls 与 shouldAttachPreviewToken 仅放行 GET 原型预览与白名单资源，拦截穿越与写接口', () => {
    const port = 4318;
    const patterns = previewTokenFilterUrls(port);
    expect(patterns).toContain(`http://127.0.0.1:${String(port)}/api/ai/prototypes/*/preview*`);
    expect(patterns).toContain(`http://127.0.0.1:${String(port)}/api/ai/prototypes/*/assets/*`);

    const allowed = [
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/preview`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/preview?tone=dark`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/assets/style.css`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/assets/script.mjs?v=1`,
    ];
    for (const url of allowed) {
      expect(shouldAttachPreviewToken(url, port), url).toBe(true);
    }

    const rejected = [
      `http://127.0.0.1:${String(port)}/api/save`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/save`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/promote`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/check`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/assets/`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/assets/sub/file.css`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/%2e%2e/save`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/foo/assets/%2e%2e/secret`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/../preview`,
      `http://127.0.0.1:${String(port)}/api/ai/prototypes/./preview`,
      `http://127.0.0.1:9999/api/ai/prototypes/foo/preview`,
      `http://localhost:${String(port)}/api/ai/prototypes/foo/preview`,
    ];
    for (const url of rejected) {
      expect(shouldAttachPreviewToken(url, port), url).toBe(false);
    }
  });
});
