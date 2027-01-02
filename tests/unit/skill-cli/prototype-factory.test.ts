/**
 * Track 2B 同源原型沙盒与四步转正工厂单元测试（ADR-0113）：
 * 1. `psb proto init` / `initPrototype`：生成 `.studio/ai-prototypes/<protoId>/*` 并幂等写入 `.gitignore` `.studio/`；
 * 2. `psb proto check` / `checkPrototype`：HTML / CSS / script.mjs / 可选视觉 红黄绿灯与 1-based 行列号定位，及 `autoFixPrototype` 确定性清理；
 * 3. `psb proto promote` / `promotePrototype`：官方 597 板块名碰撞拦截、`--dry-run` 零写盘零取锁、`tiered`/`staging` 入提案箱、`applyProposal` 原子落盘 `blocks/` 并转正、`auto` 持锁直写；
 * 4. `psb proto clone-block` / `cloneBlockToPrototype`：从 `swiss-editorial`、`soft-minimal` 与站点私有 `blocks/` 克隆到原型沙盒；
 * 5. MCP 工具（`psb_prototype_init` / `psb_prototype_check` / `psb_prototype_promote` / `psb_prototype_clone_block`）、`ui://light-studio/prototype-lab` 资源与 `serverMode` root 覆盖守卫。
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createProjectBlocksReader,
  readPageDocument,
  readProposal,
  readPrototype,
  writeAiPolicy,
} from '../../../packages/project-io/src/index.js';
import {
  collectOfficialBlockIds,
  createMcpServer,
  loadProjectBlock,
  main,
  type JsonRpcResponse,
  type VisualCaptureProvider,
} from '../../../packages/skill-cli/src/index.js';
import { applyProposal } from '../../../packages/skill-cli/src/proposal-engine.js';
import {
  autoFixPrototype,
  checkPrototype,
  cloneBlockToPrototype,
  initPrototype,
  promotePrototype,
} from '../../../packages/skill-cli/src/prototype/factory.js';
import {
  BlockPreviewAssetStore,
  renderProposalPreview,
} from '../../../apps/studio/src/server/block-preview.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { REPO_ROOT, copyMinimalFixture, makeDeps, removeDir } from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];
const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

function initGitRepo(root: string): void {
  const identity = ['-c', 'user.name=psb-test', '-c', 'user.email=test@example.invalid'];
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'add', '-A'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'commit', '-q', '-m', 'test init'], {
    cwd: root,
    stdio: 'ignore',
  });
}

async function createV2GitSite(name: string): Promise<string> {
  const root = await copyMinimalFixture(name);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  await writeFile(
    join(root, '.gitignore'),
    '.studio/\n.lock\n.preview/\n.drafts/\n.trash/\nchecks/\ndist/\n',
    'utf8',
  );
  initGitRepo(root);
  return root;
}

function makeFakeCaptureProvider(options?: {
  readonly overflowPx?: number;
  readonly consoleErrorCount?: number;
}): VisualCaptureProvider {
  const webpBase64 = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  return {
    backend: 'injected',
    capture(req) {
      return Promise.resolve({
        available: true,
        backend: 'injected',
        viewports: req.viewports.map((vp) => ({
          viewport: vp,
          ok: true,
          mimeType: 'image/webp' as const,
          base64: webpBase64,
          bytes: 38,
          domMetrics: {
            viewportWidth: vp.width,
            viewportHeight: vp.height,
            scrollWidth: vp.width + (options?.overflowPx ?? 0),
            scrollHeight: vp.height,
            horizontalOverflowPx: options?.overflowPx ?? 0,
            brokenImageCount: 0,
            totalImageCount: 1,
            emptySectionCount: 0,
            textLength: 48,
            invisibleTextCount: 0,
            consoleErrorCount: options?.consoleErrorCount ?? 0,
            pageErrorCount: 0,
            consoleErrors: [],
          },
          pixelMetrics: {
            width: vp.width,
            height: vp.height,
            lumaAvg: 32,
            lumaMin: 12,
            lumaMax: 220,
            isBlankFrame: false,
          },
        })),
      });
    },
  };
}

function parseMcpJson(response: JsonRpcResponse | null): {
  readonly isError: boolean;
  readonly data: Record<string, unknown>;
} {
  if (response === null || !('result' in response)) {
    return { isError: true, data: {} };
  }
  const result = response.result as {
    readonly isError?: boolean;
    readonly content: readonly { readonly text: string }[];
  };
  return {
    isError: result.isError === true,
    data: JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>,
  };
}

describe('prototype-factory：init / check / autoFix', () => {
  it('initPrototype 与 psb proto init 生成完整骨架并幂等确保 .gitignore 包含 .studio/', async () => {
    const root = await copyMinimalFixture('proto-init');
    createdDirs.push(root);
    await upgradeDirToV2(root);
    await writeFile(join(root, '.gitignore'), 'node_modules/\n', 'utf8');

    const { deps } = makeDeps(root, { productionStyleFamilyRoots: STYLE_FAMILY_ROOTS });
    const res = await initPrototype(
      root,
      { id: 'hero-spotlight', title: '聚光灯头图', targetPageKinds: ['home'] },
      deps,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const protoDir = join(root, '.studio', 'ai-prototypes', 'hero-spotlight');
    for (const file of [
      'prototype.json',
      'fragment.html',
      'style.css',
      'script.mjs',
      'data.json',
    ]) {
      expect(existsSync(join(protoDir, file))).toBe(true);
    }
    expect(res.value.manifest.status).toBe('draft');
    expect(res.value.manifest.targetPageKinds).toEqual(['home']);

    const gitignore = await readFile(join(root, '.gitignore'), 'utf8');
    expect(gitignore.split(/\r?\n/u).map((l) => l.trim())).toContain('.studio/');

    // CLI 路径再建一份并验证幂等不重复写 .studio/
    const cliOut: string[] = [];
    const cliDeps = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      stdout: (chunk) => cliOut.push(chunk),
    }).deps;
    const code = await main(
      [
        'proto',
        'init',
        '--root',
        root,
        '--id',
        'cli-card',
        '--title',
        '命令行卡片',
        '--page-kind',
        'gallery',
        '--quiet',
      ],
      cliDeps,
    );
    expect(code).toBe(0);
    const envelope = JSON.parse(cliOut.join('')) as {
      ok: boolean;
      command: string;
      value: { protoId: string; files: string[] };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('proto init');
    expect(envelope.value.protoId).toBe('cli-card');
    expect(envelope.value.files).toEqual(
      expect.arrayContaining(['fragment.html', 'style.css', 'script.mjs', 'data.json']),
    );

    const gitignoreAfter = await readFile(join(root, '.gitignore'), 'utf8');
    const studioLines = gitignoreAfter
      .split(/\r?\n/u)
      .filter((line) => line.trim() === '.studio/' || line.trim() === '.studio');
    expect(studioLines).toHaveLength(1);

    // 非法 ID 被拒绝
    const badRes = await initPrototype(root, { id: '../escape', title: '非法' }, deps);
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.failure.errorKind).toBe('usage');
    }
  });

  it('checkPrototype 精准给出红黄绿灯与 1-based 行列号（script.mjs / style.css / HTML / >32KB）', async () => {
    const root = await createV2GitSite('proto-check');
    const unavailableProvider: VisualCaptureProvider = {
      backend: 'unavailable',
      capture: () =>
        Promise.resolve({
          available: false,
          backend: 'unavailable',
          viewports: [],
          reason: 'no-capture-backend',
        }),
    };
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      visualCaptureProvider: unavailableProvider,
    });

    // 1. 默认脚手架绿灯（显式传入 unavailable stub 时标记 skipped）
    const cleanInit = await initPrototype(root, { id: 'clean-proto', title: '干净草案' }, deps);
    expect(cleanInit.ok).toBe(true);
    const cleanReport = await checkPrototype(root, 'clean-proto', deps);
    expect(cleanReport.ok).toBe(true);
    if (!cleanReport.ok) return;
    expect(cleanReport.value.verdict).toBe('green');
    expect(cleanReport.value.passed).toBe(true);
    expect(cleanReport.value.issues).toEqual([]);
    expect(cleanReport.value.visualAudit).toEqual({
      skipped: true,
      backend: 'unavailable',
      reason: 'no-capture-backend',
    });

    // 2. 黄灯：硬编码颜色 + 缺插槽 + 缺 --psb-* token
    await initPrototype(
      root,
      {
        id: 'yellow-proto',
        title: '黄灯草案',
        html: '<section class="card"><p>静态内容</p></section>',
        css: '.card { color: #ff5500; padding: 12px; }\n',
        script: 'export function init() {}\n',
      },
      deps,
    );
    const yellowReport = await checkPrototype(root, 'yellow-proto', deps);
    expect(yellowReport.ok).toBe(true);
    if (!yellowReport.ok) return;
    expect(yellowReport.value.verdict).toBe('yellow');
    expect(yellowReport.value.passed).toBe(true);
    expect(yellowReport.value.warningCount).toBeGreaterThanOrEqual(2);
    expect(yellowReport.value.issues.some((i) => i.code === 'html.no_slots')).toBe(true);
    expect(yellowReport.value.issues.some((i) => i.code === 'css.hardcoded_color')).toBe(true);
    expect(yellowReport.value.issues.some((i) => i.code === 'css.missing_tokens')).toBe(true);

    // 3. 红灯：HTML (<script>, onclick=, 外链 URL) + CSS (@import, @font-face, position: fixed) + JS (fetch, innerHTML)
    await initPrototype(
      root,
      {
        id: 'red-proto',
        title: '红灯草案',
        html: [
          '<section data-slot="root">',
          '  <script>alert(1)</script>',
          '  <button onclick="doBad()">点我</button>',
          '  <img src="https://evil.example/pic.jpg" alt="x" />',
          '</section>',
        ].join('\n'),
        css: [
          '@import url("https://evil.example/a.css");',
          '@font-face { font-family: Bad; src: url("/a.woff2"); }',
          '.box { position: fixed; top: 0; color: var(--psb-ink); }',
        ].join('\n'),
        script: [
          'export function init({ root }) {',
          '  fetch("https://evil.example/api");',
          '  root.innerHTML = "<b>x</b>";',
          '}',
        ].join('\n'),
      },
      deps,
    );
    const redReport = await checkPrototype(root, 'red-proto', deps);
    expect(redReport.ok).toBe(true);
    if (!redReport.ok) return;
    expect(redReport.value.verdict).toBe('red');
    expect(redReport.value.passed).toBe(false);

    const issues = redReport.value.issues;
    const htmlScript = issues.find((i) => i.code === 'html.forbidden_tag');
    expect(htmlScript?.line).toBe(2);
    const htmlOnAttr = issues.find((i) => i.code === 'html.forbidden_attr');
    expect(htmlOnAttr?.line).toBe(3);
    const htmlRemoteUrl = issues.find((i) => i.code === 'html.unsafe_url');
    expect(htmlRemoteUrl?.line).toBe(4);

    const cssImport = issues.find((i) => i.code === 'css.at-rule-import');
    expect(cssImport?.line).toBe(1);
    expect(cssImport?.column).toBeGreaterThanOrEqual(1);
    const cssFontFace = issues.find((i) => i.code === 'css.at-rule-font-face');
    expect(cssFontFace?.line).toBe(2);
    expect(cssFontFace?.column).toBeGreaterThanOrEqual(1);
    const cssFixed = issues.find((i) => i.code === 'css.position-fixed');
    expect(cssFixed?.line).toBe(3);
    expect(cssFixed?.column).toBeGreaterThanOrEqual(1);

    const jsFetch = issues.find(
      (i) => i.source === 'script' && i.code === 'script.script-forbidden-network',
    );
    expect(jsFetch?.line).toBe(2);
    expect(jsFetch?.column).toBeGreaterThanOrEqual(1);
    const jsInnerHtml = issues.find(
      (i) => i.source === 'script' && i.code === 'script.script-forbidden-dom',
    );
    expect(jsInnerHtml?.line).toBe(3);
    expect(jsInnerHtml?.column).toBeGreaterThanOrEqual(1);

    // 4. script.mjs > 32 KB 拦截
    const oversizedScript = `export function init() {\n  const pad = "${'a'.repeat(33 * 1024)}";\n  return pad.length;\n}\n`;
    await initPrototype(
      root,
      {
        id: 'oversized-js',
        title: '超限脚本',
        script: oversizedScript,
      },
      deps,
    );
    const sizeReport = await checkPrototype(root, 'oversized-js', deps);
    expect(sizeReport.ok).toBe(true);
    if (!sizeReport.ok) return;
    expect(sizeReport.value.verdict).toBe('red');
    expect(sizeReport.value.issues.some((i) => i.code === 'script.script-too-large')).toBe(true);

    // 5. 注入 VisualCaptureProvider 时执行桌面/手机视觉检查
    const visualReport = await checkPrototype(root, 'clean-proto', deps, {
      visualCaptureProvider: makeFakeCaptureProvider({ overflowPx: 12 }),
    });
    expect(visualReport.ok).toBe(true);
    if (!visualReport.ok) return;
    expect(visualReport.value.visualAudit.skipped).toBe(false);
    expect(visualReport.value.visualAudit.backend).toBe('injected');
    expect(visualReport.value.issues.some((i) => i.code === 'visual.horizontal_overflow')).toBe(
      true,
    );
  });

  it('autoFixPrototype 执行确定性清理并保留安全报错不被静默掩盖', async () => {
    const root = await createV2GitSite('proto-autofix');
    const { deps } = makeDeps(root, { productionStyleFamilyRoots: STYLE_FAMILY_ROOTS });

    await initPrototype(
      root,
      {
        id: 'fixable-proto',
        title: '待修复草案',
        html: '\uFEFF<section data-slot="root">  \r\n  <h2>{{text.heading}}</h2>  \r\n</section>  \r\n',
        css: '\uFEFF/*   */\r\n.card { padding: 12px; }   \r\n',
        script: 'export function init() {   \r\n  fetch("https://evil.example");\r\n}\r\n',
      },
      deps,
    );

    const fixed = await autoFixPrototype(root, 'fixable-proto', deps);
    expect(fixed.ok).toBe(true);
    if (!fixed.ok) return;

    expect(fixed.value.fixesApplied).toEqual(
      expect.arrayContaining([
        'html.whitespace',
        'css.empty_comments',
        'css.token_fallback',
        'css.normalized',
        'script.whitespace',
      ]),
    );
    const afterFiles = fixed.value.workspace.files;
    expect(afterFiles['fragment.html']?.startsWith('\uFEFF')).toBe(false);
    expect(afterFiles['fragment.html']).not.toContain('\r');
    expect(afterFiles['style.css']).toContain('--psb-ink');
    expect(afterFiles['style.css']).not.toContain('/*   */');
    // 绝不猜测改写安全违例 fetch()
    expect(afterFiles['script.mjs']).toContain('fetch(');
    expect(fixed.value.report.verdict).toBe('red');
    expect(
      fixed.value.report.issues.some((i) => i.code === 'script.script-forbidden-network'),
    ).toBe(true);
  });

  it('检测 BOM 脚本、parse5 特殊写法 <img/onerror>、<template> 内脚本与转义行内 style', async () => {
    const root = await createV2GitSite('proto-security-regressions');
    const { deps } = makeDeps(root, { productionStyleFamilyRoots: STYLE_FAMILY_ROOTS });

    await initPrototype(
      root,
      {
        id: 'bom-ok-proto',
        title: 'BOM 脚本',
        script: '\uFEFFexport function init() {}\n',
      },
      deps,
    );
    const bomReport = await checkPrototype(root, 'bom-ok-proto', deps);
    expect(bomReport.ok).toBe(true);
    if (bomReport.ok) {
      expect(bomReport.value.issues.filter((i) => i.source === 'script')).toHaveLength(0);
    }

    await initPrototype(
      root,
      {
        id: 'html-bypass-proto',
        title: '绕过检测',
        html: '<section data-slot="root"><img/onerror="alert(1)" src="#x"><template><script>alert(1)</script></template><p style="p\\6f sition: f\\69 xed; background: \\75 rl(https://evil.example/a.png)">{{text.heading}}</p></section>',
      },
      deps,
    );
    const bypassReport = await checkPrototype(root, 'html-bypass-proto', deps);
    expect(bypassReport.ok).toBe(true);
    if (!bypassReport.ok) return;
    const codes = bypassReport.value.issues.map((i) => i.code);
    expect(bypassReport.value.verdict).toBe('red');
    expect(codes).toContain('html.forbidden_attr');
    expect(codes).toContain('html.forbidden_tag');
    expect(codes).toContain('html.remote_style_url');
    expect(codes).toContain('html.style_position-fixed');
  });
});

describe('prototype-factory：promote（collision / dry-run / tiered / auto）与 clone-block', () => {
  it('拦截与 597 个官方板块同名的 blockId 碰撞', async () => {
    const root = await createV2GitSite('proto-collision');
    const { deps } = makeDeps(root, { productionStyleFamilyRoots: STYLE_FAMILY_ROOTS });
    const officialIds = await collectOfficialBlockIds(STYLE_FAMILY_ROOTS);
    expect(officialIds.size).toBeGreaterThanOrEqual(500);
    expect(officialIds.has('about-artist-monograph')).toBe(true);

    await initPrototype(root, { id: 'about-artist-monograph', title: '撞名草案' }, deps);
    const res = await promotePrototype(root, { protoId: 'about-artist-monograph' }, deps);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.failure.errorKind).toBe('diagnostics');
      expect(JSON.stringify(res.failure)).toContain('official-name-conflict');
    }
  });

  it('--dry-run 零写盘且零取锁', async () => {
    const root = await createV2GitSite('proto-dry-run');
    const { deps } = makeDeps(root, { productionStyleFamilyRoots: STYLE_FAMILY_ROOTS });
    await initPrototype(root, { id: 'dry-card', title: '预演卡片' }, deps);

    // 即使写入外来会话锁，dryRun 也不应受锁阻断且零改盘
    await writeFile(
      join(root, '.lock'),
      JSON.stringify({
        pid: process.pid,
        host: 'other-host',
        startedAt: new Date().toISOString(),
        appVersion: '0.0.0',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9D0E3H',
      }),
      'utf8',
    );

    const dryRes = await promotePrototype(
      root,
      { protoId: 'dry-card', blockId: 'custom-dry-card', dryRun: true },
      deps,
    );
    expect(dryRes.ok).toBe(true);
    if (!dryRes.ok) return;

    expect(dryRes.value.dryRun).toBe(true);
    expect(dryRes.value.mode).toBe('dry-run');
    expect(dryRes.value.targetDir).toBe('blocks/custom-dry-card/1.0.0');
    expect(dryRes.value.files['index.html']).toContain('data-slot="root"');
    expect(dryRes.value.digests['block.json']).toMatch(/^[a-f0-9]{64}$/u);
    expect(dryRes.value.manifestDigest).toMatch(/^[a-f0-9]{64}$/u);

    expect(existsSync(join(root, 'blocks', 'custom-dry-card'))).toBe(false);
    expect(existsSync(join(root, '.studio', 'ai-proposals'))).toBe(false);
    const protoAfter = await readPrototype(root, 'dry-card');
    expect(protoAfter?.manifest.status).toBe('draft');
  });

  it('tiered（默认）与 staging 档位仅写入提案箱保持 status=staged，applyProposal 后原子写 blocks/ 并转正为 promoted', async () => {
    const root = await createV2GitSite('proto-tiered');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const fakeCapture = makeFakeCaptureProvider();

    await initPrototype(
      root,
      {
        id: 'tiered-gallery',
        title: '分档画廊组件',
        targetPageKinds: ['home'],
      },
      deps,
    );

    // 默认 tiered 档位 + 挂载首页，应生成 ProposalRecord 而不落盘 blocks/
    const stagedRes = await promotePrototype(
      root,
      {
        protoId: 'tiered-gallery',
        blockId: 'custom-tiered-gallery',
        version: '1.0.0',
        addToPageId: HOME_PAGE_ID,
      },
      deps,
      { visualCaptureProvider: fakeCapture },
    );
    expect(stagedRes.ok).toBe(true);
    if (!stagedRes.ok) return;

    expect(stagedRes.value.mode).toBe('staged');
    expect(stagedRes.value.proposalId).toBeTruthy();
    expect(stagedRes.value.files['thumb-dark.webp']).toBeTruthy();
    expect(stagedRes.value.files['thumb-light.webp']).toBeTruthy();
    expect(existsSync(join(root, 'blocks', 'custom-tiered-gallery'))).toBe(false);

    const protoStaged = await readPrototype(root, 'tiered-gallery');
    expect(protoStaged?.manifest.status).toBe('staged');
    expect(protoStaged?.manifest.promotedProposalId).toBe(stagedRes.value.proposalId);

    const proposalId = stagedRes.value.proposalId!;
    const proposalRead = await readProposal(root, proposalId);
    expect(proposalRead.ok).toBe(true);
    if (!proposalRead.ok || proposalRead.value === null) return;
    const item = proposalRead.value.items[0]!;
    expect(item.operation).toBe('promote-block');
    expect(item.targetKind).toBe('block');
    expect(item.targetId).toBe('custom-tiered-gallery');
    const blockFiles = item.patch?.['blockFiles'] as Record<string, string>;
    expect(typeof blockFiles['index.html']).toBe('string');
    expect(typeof blockFiles['block.json']).toBe('string');

    // renderProposalPreview 能在落盘前于内存渲染暂存的 promote-block
    const previewRes = await renderProposalPreview({
      proposal: proposalRead.value,
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      projectRoot: root,
      assetStore: new BlockPreviewAssetStore(),
      appVersion: deps.appVersion,
    });
    expect(previewRes.ok).toBe(true);
    if (previewRes.ok) {
      expect(previewRes.afterHtml).toContain('psb-proto-card');
    }

    // staging 档位也走相同暂存流程
    await writeAiPolicy(root, 'staging', deps.now);
    await initPrototype(root, { id: 'staging-only', title: '全审草案' }, deps);
    const stagingRes = await promotePrototype(root, { protoId: 'staging-only' }, deps);
    expect(stagingRes.ok).toBe(true);
    if (stagingRes.ok) {
      expect(stagingRes.value.mode).toBe('staged');
      expect(existsSync(join(root, 'blocks', 'staging-only'))).toBe(false);
    }

    // 采纳 tiered 提案：校验覆盖层 -> 原子落盘 blocks/ -> 更新首页 -> 原型转为 promoted
    const applied = await applyProposal(root, proposalId, [item.id], deps);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.value.proposal.status).toBe('applied');
    expect(applied.value.touchedPaths).toEqual(
      expect.arrayContaining([
        'blocks/custom-tiered-gallery/1.0.0/block.json',
        'blocks/custom-tiered-gallery/1.0.0/index.html',
        'blocks/custom-tiered-gallery/1.0.0/style.css',
        'blocks/custom-tiered-gallery/1.0.0/script.mjs',
        'blocks/custom-tiered-gallery/1.0.0/thumb-dark.webp',
        'blocks/custom-tiered-gallery/1.0.0/thumb-light.webp',
        `content/pages/${HOME_PAGE_ID}.md`,
      ]),
    );

    const officialIds = await collectOfficialBlockIds(STYLE_FAMILY_ROOTS);
    const loadedBlock = await loadProjectBlock(
      createProjectBlocksReader(root),
      { blockId: 'custom-tiered-gallery', version: '1.0.0' },
      { officialBlockIds: officialIds },
    );
    expect(loadedBlock.ok).toBe(true);

    const updatedHome = await readPageDocument(root, HOME_PAGE_ID);
    expect(updatedHome.kind).toBe('v2');
    if (updatedHome.kind === 'v2') {
      expect(
        updatedHome.value.layout.blocks.some(
          (b) => b.source === 'project' && b.blockId === 'custom-tiered-gallery',
        ),
      ).toBe(true);
    }

    const protoAfter = await readPrototype(root, 'tiered-gallery');
    expect(protoAfter?.manifest.status).toBe('promoted');
    expect(protoAfter?.manifest.promotedBlockId).toBe('custom-tiered-gallery');
    expect(protoAfter?.manifest.promotedVersion).toBe('1.0.0');
  }, 90_000);

  it('auto 档位持锁直写 blocks/<blockId>/<version>/、校验 loadProjectBlock 与摘要、并转为 promoted', async () => {
    const root = await createV2GitSite('proto-auto');
    const { deps } = makeDeps(root, { productionStyleFamilyRoots: STYLE_FAMILY_ROOTS });
    await writeAiPolicy(root, 'auto', deps.now);

    await initPrototype(root, { id: 'auto-grid', title: '直写网格' }, deps);

    // 锁冲突时 auto 直写必须被 .lock 拦截，不写 blocks/
    await writeFile(
      join(root, '.lock'),
      JSON.stringify({
        pid: process.pid,
        host: 'other-host',
        startedAt: new Date().toISOString(),
        appVersion: '0.0.0',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9D0E3H',
      }),
      'utf8',
    );
    const blocked = await promotePrototype(root, { protoId: 'auto-grid' }, deps);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.failure.errorKind).toBe('locked');
    }
    expect(existsSync(join(root, 'blocks', 'auto-grid'))).toBe(false);

    // 移除锁后正常直写提交
    await removeDir(join(root, '.lock'));
    const promoted = await promotePrototype(
      root,
      { protoId: 'auto-grid', blockId: 'custom-auto-grid', version: '1.2.0', noCommit: true },
      deps,
    );
    expect(promoted.ok).toBe(true);
    if (!promoted.ok) return;

    expect(promoted.value.mode).toBe('promoted');
    expect(promoted.value.targetDir).toBe('blocks/custom-auto-grid/1.2.0');

    const blockJson = JSON.parse(
      await readFile(join(root, 'blocks', 'custom-auto-grid', '1.2.0', 'block.json'), 'utf8'),
    ) as {
      id: string;
      version: string;
      digest: string;
      variants: Array<{
        files: { html: { bytes: number; sha256: string }; css: { bytes: number; sha256: string } };
      }>;
    };
    expect(blockJson.id).toBe('custom-auto-grid');
    expect(blockJson.version).toBe('1.2.0');
    expect(blockJson.digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(blockJson.variants[0]?.files.html.bytes).toBeGreaterThan(0);
    expect(blockJson.variants[0]?.files.html.sha256).toMatch(/^[a-f0-9]{64}$/u);

    const officialIds = await collectOfficialBlockIds(STYLE_FAMILY_ROOTS);
    const loaded = await loadProjectBlock(
      createProjectBlocksReader(root),
      { blockId: 'custom-auto-grid', version: '1.2.0' },
      { officialBlockIds: officialIds },
    );
    expect(loaded.ok).toBe(true);

    const protoAfter = await readPrototype(root, 'auto-grid');
    expect(protoAfter?.manifest.status).toBe('promoted');
    expect(protoAfter?.manifest.promotedBlockId).toBe('custom-auto-grid');
    expect(protoAfter?.manifest.promotedVersion).toBe('1.2.0');
  }, 90_000);

  it('cloneBlockToPrototype 支持克隆 swiss-editorial、soft-minimal 与项目 blocks/ 到原型沙盒', async () => {
    const root = await createV2GitSite('proto-clone');
    const { deps } = makeDeps(root, { productionStyleFamilyRoots: STYLE_FAMILY_ROOTS });

    const swissClone = await cloneBlockToPrototype(
      root,
      {
        fromBlockId: 'about-artist-monograph',
        familyId: 'swiss-editorial',
        newProtoId: 'cloned-swiss',
      },
      deps,
    );
    expect(swissClone.ok).toBe(true);
    if (!swissClone.ok) return;
    expect(swissClone.value.familyId).toBe('swiss-editorial');
    expect(swissClone.value.files).toEqual(expect.arrayContaining(['fragment.html', 'style.css']));

    const smClone = await cloneBlockToPrototype(
      root,
      {
        fromBlockId: 'sm-about-profile',
        familyId: 'soft-minimal',
        newProtoId: 'cloned-soft-minimal',
      },
      deps,
    );
    expect(smClone.ok).toBe(true);
    if (!smClone.ok) return;
    expect(smClone.value.familyId).toBe('soft-minimal');
    expect(
      existsSync(join(root, '.studio', 'ai-prototypes', 'cloned-soft-minimal', 'fragment.html')),
    ).toBe(true);

    // 先以 auto 档产出一个项目私有板块，再通过 cloneBlockToPrototype 克隆
    await writeAiPolicy(root, 'auto', deps.now);
    await initPrototype(root, { id: 'proj-src', title: '项目源板块' }, deps);
    const promoted = await promotePrototype(
      root,
      { protoId: 'proj-src', blockId: 'my-proj-block', noCommit: true },
      deps,
    );
    expect(promoted.ok).toBe(true);

    const projClone = await cloneBlockToPrototype(
      root,
      { fromBlockId: 'my-proj-block', newProtoId: 'cloned-project-block' },
      deps,
    );
    expect(projClone.ok).toBe(true);
    if (!projClone.ok) return;
    expect(projClone.value.familyId).toBeUndefined();
    expect(projClone.value.version).toBe('1.0.0');
  }, 90_000);
});

describe('prototype-factory：MCP 工具、ui:// 资源与 serverMode 守卫', () => {
  it('MCP 工具全链路 + ui://light-studio/prototype-lab 资源 + serverMode root 覆盖拦截', async () => {
    const root = await createV2GitSite('proto-mcp');
    const { deps } = makeDeps(root, { productionStyleFamilyRoots: STYLE_FAMILY_ROOTS });

    const localServer = createMcpServer({ root, quiet: true, deps });
    const toolsRes = (await localServer.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const toolsList = (
      toolsRes.result as {
        tools: Array<{ name: string; _meta?: Record<string, unknown> }>;
      }
    ).tools;
    const initDef = toolsList.find((t) => t.name === 'psb_prototype_init');
    const checkDef = toolsList.find((t) => t.name === 'psb_prototype_check');
    expect(initDef?._meta?.['ui/resourceUri']).toBe('ui://light-studio/prototype-lab');
    expect(checkDef?._meta?.['ui/resourceUri']).toBe('ui://light-studio/prototype-lab');

    const initCall = parseMcpJson(
      await localServer.handleRequest({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'psb_prototype_init',
          arguments: {
            id: 'mcp-card',
            title: '远程卡片',
            css: '/* */\n.psb-proto-card { padding: 16px; }\n',
          },
        },
      }),
    );
    expect(initCall.isError).toBe(false);
    expect(initCall.data['protoId']).toBe('mcp-card');
    expect(initCall.data['uiResourceUri']).toBe('ui://light-studio/prototype-lab');

    const checkCall = parseMcpJson(
      await localServer.handleRequest({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'psb_prototype_check',
          arguments: { id: 'mcp-card', autoFix: true },
        },
      }),
    );
    expect(checkCall.isError).toBe(false);
    expect(checkCall.data['autoFixed']).toBe(true);
    expect((checkCall.data['report'] as { verdict: string }).verdict).toBe('green');

    const dryPromoteCall = parseMcpJson(
      await localServer.handleRequest({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'psb_prototype_promote',
          arguments: { id: 'mcp-card', blockId: 'custom-mcp-card', dryRun: true },
        },
      }),
    );
    expect(dryPromoteCall.isError).toBe(false);
    expect(dryPromoteCall.data['dryRun']).toBe(true);
    expect(dryPromoteCall.data['mode']).toBe('dry-run');

    const cloneCall = parseMcpJson(
      await localServer.handleRequest({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'psb_prototype_clone_block',
          arguments: {
            fromBlockId: 'about-artist-monograph',
            familyId: 'swiss-editorial',
            newProtoId: 'mcp-cloned',
          },
        },
      }),
    );
    expect(cloneCall.isError).toBe(false);
    expect(cloneCall.data['protoId']).toBe('mcp-cloned');

    const uiResource = (await localServer.handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'resources/read',
      params: { uri: 'ui://light-studio/prototype-lab' },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const contents = (
      uiResource.result as {
        contents: Array<{ uri: string; mimeType: string; text: string }>;
      }
    ).contents;
    expect(contents[0]?.mimeType).toBe('text/html; charset=utf-8');
    expect(contents[0]?.text).toContain('ui://light-studio/prototype-lab');
    expect(contents[0]?.text).toContain('--psb-');
    expect(contents[0]?.text).toContain('mcp-card');
    expect(contents[0]?.text).toContain('mcp-cloned');

    // serverMode === true 时，四个原型工具必须拦截 root 路径覆盖
    const serverModeMcp = createMcpServer({ root, quiet: true, serverMode: true, deps });
    const toolCases: Array<readonly [string, Record<string, unknown>]> = [
      ['psb_prototype_init', { id: 'evil-init', root: '/tmp/other' }],
      ['psb_prototype_check', { id: 'mcp-card', root: '/tmp/other' }],
      ['psb_prototype_promote', { id: 'mcp-card', root: '/tmp/other' }],
      [
        'psb_prototype_clone_block',
        { fromBlockId: 'about-artist-monograph', newProtoId: 'evil-clone', root: '/tmp/other' },
      ],
    ];
    for (const [idx, [toolName, args]] of toolCases.entries()) {
      const blocked = parseMcpJson(
        await serverModeMcp.handleRequest({
          jsonrpc: '2.0',
          id: 10 + idx,
          method: 'tools/call',
          params: { name: toolName, arguments: args },
        }),
      );
      expect(blocked.isError, `${toolName} should block root override`).toBe(true);
      expect(String(blocked.data['error'])).toContain('服务端模式禁止传入 root 路径覆盖');
    }

    // 省略 root 或传入 '.' 时在 serverMode 下正常放行
    const allowedCheck = parseMcpJson(
      await serverModeMcp.handleRequest({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: { name: 'psb_prototype_check', arguments: { id: 'mcp-card', root: '.' } },
      }),
    );
    expect(allowedCheck.isError).toBe(false);
  }, 90_000);

  it('B-3 & B-6: checkPrototype 拦截 <template>/SMIL/非锚点外链，promotePrototype 校验页面兼容性并在提交失败时完整回滚磁盘', async () => {
    const root = await createV2GitSite('proto-b3-b6');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });

    // B-3: <template>（无内嵌 script）、SVG SMIL、非 <a> 外链均在 checkPrototype 阶段直接报红
    await initPrototype(
      root,
      {
        id: 'b3-template-only',
        title: '模板标签原型',
        html: '<section data-slot="root"><template><p>hidden</p></template></section>',
      },
      deps,
    );
    const tplReport = await checkPrototype(root, 'b3-template-only', deps);
    expect(tplReport.ok).toBe(true);
    if (tplReport.ok) {
      expect(tplReport.value.passed).toBe(false);
      expect(tplReport.value.issues.map((i) => i.code)).toContain('html.forbidden_tag');
    }

    await initPrototype(
      root,
      {
        id: 'b3-smil-image',
        title: 'SMIL 与外链 SVG',
        html: '<section data-slot="root"><svg><a href="https://ok.example"><set attributeName="href" to="javascript:alert(1)"/></a><image href="https://evil.example/t.png"/></svg></section>',
      },
      deps,
    );
    const smilReport = await checkPrototype(root, 'b3-smil-image', deps);
    expect(smilReport.ok).toBe(true);
    if (smilReport.ok) {
      expect(smilReport.value.passed).toBe(false);
      const codes = smilReport.value.issues.map((i) => i.code);
      expect(codes).toContain('html.forbidden_tag');
      expect(codes).toContain('html.unsafe_url');
    }

    // B-6 (1): targetPageKinds 与目标页面 kind 不兼容时，dryRun / tiered / auto 一律拦截
    await initPrototype(
      root,
      {
        id: 'about-only-proto',
        title: '仅关于页组件',
        targetPageKinds: ['about'],
      },
      deps,
    );
    const dryIncompatible = await promotePrototype(
      root,
      {
        protoId: 'about-only-proto',
        blockId: 'custom-about-only',
        addToPageId: HOME_PAGE_ID,
        dryRun: true,
      },
      deps,
    );
    expect(dryIncompatible.ok).toBe(false);
    if (!dryIncompatible.ok) {
      expect(dryIncompatible.failure.errorKind).toBe('diagnostics');
      expect(JSON.stringify(dryIncompatible.failure)).toContain('page-kind');
    }

    await writeAiPolicy(root, 'auto', deps.now);
    const autoIncompatible = await promotePrototype(
      root,
      {
        protoId: 'about-only-proto',
        blockId: 'custom-about-only',
        addToPageId: HOME_PAGE_ID,
        noCommit: true,
      },
      deps,
    );
    expect(autoIncompatible.ok).toBe(false);
    if (!autoIncompatible.ok) {
      expect(autoIncompatible.failure.errorKind).toBe('diagnostics');
      expect(JSON.stringify(autoIncompatible.failure)).toContain('page-kind');
    }
    expect(existsSync(join(root, 'blocks', 'custom-about-only'))).toBe(false);

    // B-6 (2): auto 档位落盘后若 Git 提交失败（.git/index.lock），完整回滚 blocks/ 与目标页面并保持 draft 状态
    await initPrototype(
      root,
      {
        id: 'auto-rollback-proto',
        title: '回滚验证组件',
        targetPageKinds: ['home'],
      },
      deps,
    );
    const homePagePath = join(root, 'content', 'pages', `${HOME_PAGE_ID}.md`);
    const homeBefore = await readFile(homePagePath, 'utf8');
    const gitIndexLock = join(root, '.git', 'index.lock');
    await writeFile(gitIndexLock, 'locked', 'utf8');
    try {
      const failedPromote = await promotePrototype(
        root,
        {
          protoId: 'auto-rollback-proto',
          blockId: 'custom-auto-rollback',
          version: '1.0.0',
          addToPageId: HOME_PAGE_ID,
        },
        deps,
      );
      expect(failedPromote.ok).toBe(false);
      expect(existsSync(join(root, 'blocks', 'custom-auto-rollback'))).toBe(false);
      expect(existsSync(join(root, 'blocks'))).toBe(false);
      expect(await readFile(homePagePath, 'utf8')).toBe(homeBefore);
      const protoAfter = await readPrototype(root, 'auto-rollback-proto');
      expect(protoAfter?.manifest.status).toBe('draft');
    } finally {
      await removeDir(gitIndexLock);
    }
  }, 90_000);
});
