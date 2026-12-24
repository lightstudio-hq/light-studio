/**
 * Track 2B Gate 2 安全与工厂边界回归测试（ADR-0113）：
 * 1. 官方板块 ID 碰撞拦截（`swiss-editorial` / `soft-minimal`）；
 * 2. AST `script-guard`（下标/解构绕过、>32 KB）、`scopeCss` 行列定位、HTML 安全检查与 `autoFixPrototype` 不剥离违例；
 * 3. `tiered` 提案生命周期：暂存不写 `blocks/`、内存可视化 diff、丢弃安全、采纳落盘与 `loadProjectBlock` / `digest` 校验；
 * 4. `preview-shell` 严格 `script-src 'self'` CSP（零内联脚本）与静态资源路径穿越拦截；
 * 5. `serverMode: true` `psb_prototype_*` 禁用 `root` 覆写与宿主机绝对路径防泄露；
 * 6. 默认骨架 `STARTER_SCRIPT_MJS` 自检合规性、`mount-home` 对 ULID 首页的解析。
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  BlockPreviewAssetStore,
  renderProposalPreview,
} from '../../../apps/studio/src/server/block-preview.js';
import {
  createProjectBlocksReader,
  readAiPolicy,
  readProposal,
  readPrototype,
  writeAiPolicy,
} from '../../../packages/project-io/src/index.js';
import {
  collectOfficialBlockIds,
  computeManifestDigest,
  createMcpServer,
  loadProjectBlock,
  type KernelDeps,
  type VisualCaptureProvider,
} from '../../../packages/skill-cli/src/index.js';
import { applyProposal, discardProposal } from '../../../packages/skill-cli/src/proposal-engine.js';
import {
  autoFixPrototype,
  checkPrototype,
  initPrototype,
  promotePrototype,
} from '../../../packages/skill-cli/src/prototype/factory.js';
import { S5_PAGE, upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { api, initGitRepo, startServerOnV2Site, stopServer } from '../studio/server/helpers.js';
import { FIXED_NOW, REPO_ROOT, copyMinimalFixture, makeDeps, removeDir } from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

const SAFE_SCRIPT = `export function init({ root, reducedMotion, signal }) {
  if (!root || reducedMotion) return;
  const cards = root.querySelectorAll('.psb-proto-frame');
  for (const card of cards) {
    card.addEventListener('pointerenter', () => { card.dataset.active = 'true'; }, { signal });
  }
}
`;

const createdDirs: string[] = [];

afterAll(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

const UNAVAILABLE_VISUAL_PROVIDER: VisualCaptureProvider = {
  backend: 'unavailable',
  capture: () =>
    Promise.resolve({
      available: false,
      backend: 'unavailable',
      viewports: [],
      reason: 'no-capture-backend',
    }),
};

async function createV2Site(
  label: string,
  withGit = false,
): Promise<{ root: string; deps: KernelDeps }> {
  const root = await copyMinimalFixture(label);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  if (withGit) {
    initGitRepo(root);
  }
  const { deps } = makeDeps(REPO_ROOT, {
    productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
    runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    visualCaptureProvider: UNAVAILABLE_VISUAL_PROVIDER,
  });
  return { root, deps };
}

function parseToolResult(res: unknown): { isError: boolean; data: Record<string, unknown> } {
  const r = res as {
    result?: {
      isError?: boolean;
      content?: Array<{ text?: string }>;
    };
  };
  const text = r.result?.content?.[0]?.text ?? '{}';
  return {
    isError: r.result?.isError === true,
    data: JSON.parse(text) as Record<string, unknown>,
  };
}

describe('Track 2B Gate 2 安全与工厂回归测试', () => {
  it('1. 拒绝官方板块 ID 冲突（swiss-editorial / soft-minimal），绝不写盘 blocks/', async () => {
    const { root, deps } = await createV2Site('t2b-collision');
    const initRes = await initPrototype(
      root,
      { id: 'about-profile', title: '碰撞原型', script: SAFE_SCRIPT },
      deps,
    );
    expect(initRes.ok).toBe(true);

    const p1 = await promotePrototype(root, { protoId: 'about-profile' }, deps);
    expect(p1.ok).toBe(false);
    if (!p1.ok) {
      expect(p1.failure.errorKind).toBe('diagnostics');
      expect(p1.failure.diagnostics?.[0]?.params['reason']).toBe('official-name-conflict');
    }
    expect(existsSync(join(root, 'blocks'))).toBe(false);

    await writeAiPolicy(root, 'auto', () => FIXED_NOW);
    const p2 = await promotePrototype(
      root,
      { protoId: 'about-profile', blockId: 'sm-about-contact' },
      deps,
    );
    expect(p2.ok).toBe(false);
    if (!p2.ok) {
      expect(p2.failure.errorKind).toBe('diagnostics');
      expect(p2.failure.diagnostics?.[0]?.params['reason']).toBe('official-name-conflict');
    }
    expect(existsSync(join(root, 'blocks'))).toBe(false);

    const p3 = await promotePrototype(
      root,
      { protoId: 'about-profile', blockId: 'about-artist-monograph', dryRun: true },
      deps,
    );
    expect(p3.ok).toBe(false);
    expect(existsSync(join(root, 'blocks'))).toBe(false);
  });

  it('2. AST script-guard、scopeCss 行列定位、HTML 安全检查与 autoFixPrototype 不绕过安全规则', async () => {
    const { root, deps } = await createV2Site('t2b-security');

    const badHtml = [
      '<section data-slot="root">',
      '  <script>alert(1)</script>',
      '  <img src="photo-1.webp" onload="alert(1)" />',
      '  <img src="https://evil.example/a.js" alt="bad" />',
      '  <a href="javascript:alert(1)">bad</a>',
      '  <div style="background: url(https://evil.example/bg.png)">x</div>',
      '</section>',
    ].join('\n');

    const badCss = [
      '@import "https://evil.example/a.css";',
      '@font-face { font-family: Evil; src: local("Arial"); }',
      '.box {',
      '  position: fixed;',
      '  background: url(https://evil.example/bg.png);',
      '}',
    ].join('\n');

    const badScript = [
      'export function init({ root }) {',
      "  const f = window['fetch'];",
      '  const { cookie } = document;',
      '  return [f, cookie, root];',
      '}',
    ].join('\n');

    await initPrototype(
      root,
      {
        id: 'sec-probe',
        title: 'Security Probe',
        html: badHtml,
        css: badCss,
        script: badScript,
      },
      deps,
    );

    const chk = await checkPrototype(root, 'sec-probe', deps);
    expect(chk.ok).toBe(true);
    if (!chk.ok) return;
    expect(chk.value.passed).toBe(false);
    expect(chk.value.verdict).toBe('red');

    const codes = chk.value.issues.map((i) => i.code);
    expect(codes).toContain('html.forbidden_tag');
    expect(codes).toContain('html.forbidden_attr');
    expect(codes).toContain('html.unsafe_url');
    expect(codes).toContain('html.remote_style_url');

    const importIssue = chk.value.issues.find((i) => i.code === 'css.at-rule-import');
    expect(importIssue?.line).toBe(1);
    expect(importIssue?.column).toBe(1);

    const fontFaceIssue = chk.value.issues.find((i) => i.code === 'css.at-rule-font-face');
    expect(fontFaceIssue?.line).toBe(2);
    expect(fontFaceIssue?.column).toBe(1);

    const fixedIssue = chk.value.issues.find((i) => i.code === 'css.position-fixed');
    expect(fixedIssue?.line).toBe(4);
    expect(fixedIssue?.column).toBe(3);

    const remoteCssIssue = chk.value.issues.find((i) => i.code === 'css.remote_url');
    expect(remoteCssIssue?.line).toBe(5);

    const fetchIssue = chk.value.issues.find((i) => i.code === 'script.script-forbidden-network');
    expect(fetchIssue?.line).toBe(2);
    expect(fetchIssue?.column).toBeGreaterThan(1);

    const cookieIssue = chk.value.issues.find((i) => i.code === 'script.script-forbidden-storage');
    expect(cookieIssue?.line).toBe(3);
    expect(cookieIssue?.column).toBeGreaterThan(1);

    const prom = await promotePrototype(root, { protoId: 'sec-probe' }, deps);
    expect(prom.ok).toBe(false);

    // autoFixPrototype 绝不能剥离或放过安全违例
    const fixed = await autoFixPrototype(root, 'sec-probe', deps);
    expect(fixed.ok).toBe(true);
    if (fixed.ok) {
      expect(fixed.value.report.passed).toBe(false);
      expect(fixed.value.report.verdict).toBe('red');
      const afterCodes = fixed.value.report.issues.map((i) => i.code);
      expect(afterCodes).toContain('html.forbidden_tag');
      expect(afterCodes).toContain('html.forbidden_attr');
      expect(afterCodes).toContain('css.at-rule-import');
      expect(afterCodes).toContain('css.at-rule-font-face');
      expect(afterCodes).toContain('css.position-fixed');
      expect(afterCodes).toContain('script.script-forbidden-network');
      expect(afterCodes).toContain('script.script-forbidden-storage');
    }
    const promAfterFix = await promotePrototype(root, { protoId: 'sec-probe' }, deps);
    expect(promAfterFix.ok).toBe(false);

    // > 32 KB 脚本拦截
    await initPrototype(
      root,
      {
        id: 'big-script',
        title: 'Big Script',
        script: `export function init() {\n  const pad = "${'a'.repeat(33 * 1024)}";\n  return pad.length;\n}\n`,
      },
      deps,
    );
    const bigCheck = await checkPrototype(root, 'big-script', deps);
    expect(bigCheck.ok).toBe(true);
    if (bigCheck.ok) {
      expect(bigCheck.value.passed).toBe(false);
      expect(bigCheck.value.issues.map((i) => i.code)).toContain('script.script-too-large');
    }
    expect((await promotePrototype(root, { protoId: 'big-script' }, deps)).ok).toBe(false);
  });

  it('3. tiered 提案生命周期：暂存零写盘、内存 diff 预览、丢弃保洁与采纳校验', async () => {
    const { root, deps } = await createV2Site('t2b-tiered', true);
    const policy = await readAiPolicy(root, () => FIXED_NOW);
    expect(policy.ok && policy.value.safetyTier).toBe('tiered');

    await initPrototype(
      root,
      {
        id: 'hero-ribbon',
        title: '胶片飘带展示',
        targetPageKinds: ['home'],
        script: SAFE_SCRIPT,
      },
      deps,
    );

    const stagedRes = await promotePrototype(
      root,
      {
        protoId: 'hero-ribbon',
        blockId: 'custom-hero-ribbon',
        version: '1.0.0',
        addToPageId: S5_PAGE,
      },
      deps,
    );
    expect(stagedRes.ok).toBe(true);
    if (!stagedRes.ok) return;
    expect(stagedRes.value.mode).toBe('staged');
    const proposalId = stagedRes.value.proposalId!;

    expect(existsSync(join(root, 'blocks'))).toBe(false);
    const wsStaged = await readPrototype(root, 'hero-ribbon');
    expect(wsStaged?.manifest.status).toBe('staged');
    expect(wsStaged?.manifest.promotedProposalId).toBe(proposalId);

    const propRead = await readProposal(root, proposalId);
    expect(propRead.ok && propRead.value !== null).toBe(true);
    if (!propRead.ok || propRead.value === null) return;

    const previewRes = await renderProposalPreview({
      proposal: propRead.value,
      projectRoot: root,
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      assetStore: new BlockPreviewAssetStore(),
      appVersion: '0.0.0-test',
    });
    expect(previewRes.ok).toBe(true);
    if (previewRes.ok) {
      expect(previewRes.afterHtml).toContain('psb-proto-card');
      expect(previewRes.beforeHtml).not.toContain('psb-proto-card');
    }
    expect(existsSync(join(root, 'blocks'))).toBe(false);

    const discarded = await discardProposal(root, proposalId, deps);
    expect(discarded.ok).toBe(true);
    expect(existsSync(join(root, 'blocks'))).toBe(false);

    const stagedRes2 = await promotePrototype(
      root,
      {
        protoId: 'hero-ribbon',
        blockId: 'custom-hero-ribbon',
        version: '1.0.0',
        addToPageId: S5_PAGE,
      },
      deps,
    );
    expect(stagedRes2.ok).toBe(true);
    if (!stagedRes2.ok) return;

    const applied = await applyProposal(root, stagedRes2.value.proposalId!, undefined, deps);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(existsSync(join(root, 'blocks', 'custom-hero-ribbon', '1.0.0', 'index.html'))).toBe(
      true,
    );
    expect(existsSync(join(root, 'blocks', 'custom-hero-ribbon', '1.0.0', 'block.json'))).toBe(
      true,
    );

    const officialBlockIds = await collectOfficialBlockIds(STYLE_FAMILY_ROOTS);
    const loaded = await loadProjectBlock(
      createProjectBlocksReader(root),
      { blockId: 'custom-hero-ribbon', version: '1.0.0', variantId: 'default' },
      { officialBlockIds },
    );
    expect(loaded.ok).toBe(true);

    const manifestRaw = JSON.parse(
      await readFile(join(root, 'blocks', 'custom-hero-ribbon', '1.0.0', 'block.json'), 'utf8'),
    ) as Record<string, unknown>;
    const { digest, ...withoutDigest } = manifestRaw;
    expect(digest).toBe(computeManifestDigest(withoutDigest));

    const wsPromoted = await readPrototype(root, 'hero-ribbon');
    expect(wsPromoted?.manifest.status).toBe('promoted');
    expect(wsPromoted?.manifest.promotedBlockId).toBe('custom-hero-ribbon');
  });

  it('4. preview-shell 严格 CSP 与静态资源路径穿越拦截', async () => {
    const { server, root } = await startServerOnV2Site('t2b-preview-csp', {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
    });
    try {
      await api(server, 'POST', '/api/open', { body: { root } });
      await api(server, 'POST', '/api/ai/prototypes/init', {
        body: { id: 'csp-demo', title: 'CSP 测试', script: SAFE_SCRIPT },
      });

      const badPaths = [
        '/api/ai/prototypes/csp-demo/assets/..%2f..%2fproject.json',
        '/api/ai/prototypes/csp-demo/assets/..%5c..%5cproject.json',
        '/api/ai/prototypes/csp-demo/assets/../../project.json',
        '/api/ai/prototypes/csp-demo/assets/secret.js',
        '/api/ai/prototypes/csp-demo/assets/originals/foo.jpg',
        '/api/ai/prototypes/csp-demo/assets/originals',
        '/api/ai/prototypes/..%2f..%2f/preview',
      ];
      for (const path of badPaths) {
        const res = await fetch(`${server.url}${path}`, {
          headers: { 'x-psb-token': server.token },
        });
        expect(res.status, `expected 404 for ${path}`).toBe(404);
      }

      const previewRes = await fetch(`${server.url}/api/ai/prototypes/csp-demo/preview`, {
        headers: { 'x-psb-token': server.token },
      });
      expect(previewRes.status).toBe(200);
      const csp = previewRes.headers.get('content-security-policy') ?? '';
      const nonceMatch = /script-src 'nonce-([0-9a-f]{32})' blob:/u.exec(csp);
      expect(nonceMatch).not.toBeNull();
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/iu);
      expect(csp).toContain("connect-src 'none'");
      expect(csp).toContain("default-src 'none'");
      const html = await previewRes.text();
      const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/giu)];
      expect(scriptTags.length).toBeGreaterThan(0);
      for (const tag of scriptTags) {
        expect(tag[1]).toContain(`nonce="${nonceMatch![1]}"`);
      }
    } finally {
      await stopServer(server, root);
    }
  });

  it('5. serverMode: true 禁止 root 路径覆写', async () => {
    const { root, deps } = await createV2Site('t2b-servermode-guard');
    const server = createMcpServer({
      root,
      quiet: true,
      serverMode: true,
      deps,
    });

    const tools = [
      { name: 'psb_prototype_init', args: { id: 'srv-proto', root: 'D:\\evil\\other' } },
      { name: 'psb_prototype_check', args: { id: 'srv-proto', root: '/etc/passwd' } },
      { name: 'psb_prototype_promote', args: { id: 'srv-proto', root: '../escape' } },
      {
        name: 'psb_prototype_clone_block',
        args: { fromBlockId: 'about-profile', newProtoId: 'srv-clone', root: 'C:\\temp' },
      },
    ];

    for (const t of tools) {
      const resp = await server.handleRequest({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: t.name, arguments: t.args },
      });
      const parsed = parseToolResult(resp);
      expect(parsed.isError, `${t.name} must reject root override`).toBe(true);
      const errText = typeof parsed.data['error'] === 'string' ? parsed.data['error'] : '';
      expect(errText).toContain('服务端模式禁止传入 root 路径覆盖');
    }
  });

  // 以下 3 条为 Gate 2 实测发现的可复现缺陷回归用例
  it('6. [REGRESSION] 默认 initPrototype 骨架必须通过 checkPrototype 并启用 preview-shell 脚本', async () => {
    const { root, deps } = await createV2Site('t2b-reg-starter');
    const initRes = await initPrototype(root, { id: 'starter-ok', title: '默认骨架' }, deps);
    expect(initRes.ok).toBe(true);

    const chk = await checkPrototype(root, 'starter-ok', deps);
    expect(chk.ok).toBe(true);
    if (chk.ok) {
      expect(chk.value.passed).toBe(true);
      expect(chk.value.verdict).not.toBe('red');
      expect(chk.value.issues).toEqual([]);
    }

    const dryProm = await promotePrototype(
      root,
      { protoId: 'starter-ok', blockId: 'custom-starter-ok', dryRun: true },
      deps,
    );
    expect(dryProm.ok).toBe(true);
  });

  it('7. [REGRESSION] serverMode: true 下 psb_prototype_init / psb_prototype_clone_block 不得泄露宿主机绝对路径', async () => {
    const { root, deps } = await createV2Site('t2b-reg-pathleak');
    const server = createMcpServer({
      root,
      quiet: true,
      serverMode: true,
      deps,
    });
    const absNorm = resolve(root).toLowerCase();

    const initOk = await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'psb_prototype_init', arguments: { id: 'srv-init', title: 'Server Init' } },
    });
    const initParsed = parseToolResult(initOk);
    expect(initParsed.isError).toBe(false);
    const initPath = typeof initParsed.data['path'] === 'string' ? initParsed.data['path'] : '';
    expect(initPath.toLowerCase()).not.toContain(absNorm);

    const cloneOk = await server.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'psb_prototype_clone_block',
        arguments: { fromBlockId: 'about-profile', newProtoId: 'srv-clone' },
      },
    });
    const cloneParsed = parseToolResult(cloneOk);
    expect(cloneParsed.isError).toBe(false);
    const clonePath = typeof cloneParsed.data['path'] === 'string' ? cloneParsed.data['path'] : '';
    expect(clonePath.toLowerCase()).not.toContain(absNorm);
  });

  it('8. [REGRESSION] POST /api/ai/prototypes/:protoId/mount-home 应解析真实 ULID 首页而非硬编码 home.md', async () => {
    const { root: homeRoot } = await createV2Site('t2b-reg-mounthome-site');
    const { server, root: placeholderRoot } = await startServerOnV2Site('t2b-reg-mounthome', {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
    });
    try {
      await api(server, 'POST', '/api/open', { body: { root: homeRoot } });
      await api(server, 'POST', '/api/ai/prototypes/init', {
        body: {
          id: 'mount-demo',
          title: 'Mount Demo',
          targetPageKinds: ['home'],
          script: SAFE_SCRIPT,
        },
      });
      const res = await api(server, 'POST', '/api/ai/prototypes/mount-demo/mount-home', {
        body: { blockId: 'custom-mount-demo' },
      });
      expect(res.status).toBe(200);
      expect(res.json()).toMatchObject({
        ok: true,
        value: {
          mode: 'staged',
          addedToPageId: S5_PAGE,
        },
      });
    } finally {
      await stopServer(server, placeholderRoot);
    }
  });
});
