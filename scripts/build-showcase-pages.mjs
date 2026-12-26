#!/usr/bin/env node
/**
 * 0 元在线样板展示站与板块图鉴构建脚本（v0.1.0 公开首发冲刺 · 阶段 R3）。
 *
 * 复用仓库内置的 8 张样片与 `scripts/prepare-demo-site.mjs` + `psb build` 生成
 * 两套正式风格族（`swiss-editorial-portfolio` 与 `soft-minimal-gallery`）的可静态托管演示站，
 * 并输出一个带 `.nojekyll`、零外网依赖、零内联脚本的顶层展厅导航页（适合 GitHub Pages / Cloudflare Pages）。
 *
 * 用法：
 *   node scripts/build-showcase-pages.mjs [--out <dir>] [--work-dir <dir>]
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(REPO_ROOT, 'tests', '.tmp', 'showcase-pages');
const DEFAULT_WORK = path.join(REPO_ROOT, 'tests', '.tmp', 'showcase-work');
const PREPARE_DEMO = path.join(REPO_ROOT, 'scripts', 'prepare-demo-site.mjs');
const PSB_LAUNCHER = path.join(REPO_ROOT, 'scripts', 'psb.mjs');
const STYLE_FAMILIES_DIR = path.join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');

const DEMOS = [
  {
    slug: 'swiss-editorial',
    template: 'swiss-editorial-portfolio',
    title: 'Swiss Editorial',
    subtitle: '瑞士编辑风',
    summary: '纸白细线秩序、杂志刊物目录与器材参数注脚，开箱零外链离线导出。',
  },
  {
    slug: 'soft-minimal',
    template: 'soft-minimal-gallery',
    title: 'Soft Minimal',
    subtitle: '柔弧极简风',
    summary: '暖白留白、柔弧卡片与原比例无裁切展陈，内置全屏暗房高清灯箱。',
  },
];

function parseArgs(argv) {
  let outDir = DEFAULT_OUT;
  let workDir = DEFAULT_WORK;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--out' || token.startsWith('--out=')) {
      const value = token.startsWith('--out=') ? token.slice('--out='.length) : argv[++i];
      if (!value || !value.trim()) throw new Error('--out 需要指定输出目录');
      outDir = path.resolve(value.trim());
    } else if (token === '--work-dir' || token.startsWith('--work-dir=')) {
      const value = token.startsWith('--work-dir=') ? token.slice('--work-dir='.length) : argv[++i];
      if (!value || !value.trim()) throw new Error('--work-dir 需要指定临时构建目录');
      workDir = path.resolve(value.trim());
    } else if (token === '--help' || token === '-h') {
      console.log('用法：node scripts/build-showcase-pages.mjs [--out <dir>] [--work-dir <dir>]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${token}`);
    }
  }
  return { outDir, workDir };
}

function assertSafeDir(target) {
  const normTarget = path.resolve(target);
  const normRepo = path.resolve(REPO_ROOT);
  const rel = path.relative(normTarget, normRepo);
  if (normTarget === normRepo || rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error(`拒绝清理仓库根或其父目录：${normTarget}`);
  }
}

function runNode(scriptPath, args) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      PSB_PRODUCTION_STYLE_FAMILIES: STYLE_FAMILIES_DIR,
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`命令执行失败（exit ${String(result.status)}）：${path.basename(scriptPath)}`);
  }
}

function readFamilyStats(familyId) {
  const manifestPath = path.join(STYLE_FAMILIES_DIR, familyId, 'family.json');
  if (!existsSync(manifestPath)) return { blocks: 0, compositions: 0 };
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return {
    blocks: Array.isArray(raw.blocks) ? raw.blocks.length : 0,
    compositions: Array.isArray(raw.compositions) ? raw.compositions.length : 0,
  };
}

function renderIndexHtml(statsByFamily) {
  const cards = DEMOS.map((demo) => {
    const stats = statsByFamily[demo.slug] ?? { blocks: 0, compositions: 0 };
    return `        <article class="card">
          <p class="eyebrow">${demo.subtitle}</p>
          <h2>${demo.title}</h2>
          <p class="desc">${demo.summary}</p>
          <p class="meta">${String(stats.blocks)} 正式板块 · ${String(stats.compositions)} 官方组合</p>
          <a class="cta" href="./${demo.slug}/">打开实时样板站 →</a>
        </article>`;
  }).join('\n');

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" />
    <title>Light Studio 光影工坊 · 在线样板展示站</title>
    <style>
      :root {
        --bg: #0d1015;
        --surface: #151a22;
        --surface-2: #1c2330;
        --border: #2c3545;
        --text: #eef2f7;
        --muted: #a6b2c5;
        --accent: #e0b872;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        padding: 48px 20px 64px;
        background: var(--bg);
        color: var(--text);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
        line-height: 1.65;
      }
      main { max-width: 960px; margin: 0 auto; }
      header { margin-bottom: 32px; }
      h1 { margin: 0 0 10px; font-size: clamp(26px, 4vw, 38px); line-height: 1.25; }
      .lead { margin: 0; color: var(--muted); max-width: 68ch; font-size: 16px; }
      .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 18px; }
      .card {
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 16px;
        padding: 24px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .eyebrow { margin: 0; font-size: 13px; font-weight: 700; color: var(--accent); }
      h2 { margin: 0; font-size: 22px; }
      .desc { margin: 0; color: var(--muted); flex: 1; }
      .meta { margin: 4px 0 8px; font-size: 14px; font-weight: 600; color: var(--text); }
      .cta {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 10px 16px;
        border-radius: 10px;
        border: 1px solid var(--accent);
        background: rgba(224, 184, 114, 0.14);
        color: var(--accent);
        text-decoration: none;
        font-weight: 700;
        transition: background-color 0.16s ease;
      }
      .cta:hover { background: rgba(224, 184, 114, 0.24); }
      footer {
        margin-top: 32px;
        padding-top: 18px;
        border-top: 1px solid var(--border);
        color: var(--muted);
        font-size: 14px;
      }
      footer a { color: var(--text); }
    </style>
  </head>
  <body>
    <main>
      <header>
        <h1>Light Studio 光影工坊 · 在线样板展示站</h1>
        <p class="lead">本地优先、零外网依赖、支持多语言的摄影作品集静态网站生成器。点击下方任意风格，体验真实导出的纯静态样板站。</p>
      </header>
      <section class="grid" aria-label="官方风格样板">
${cards}
      </section>
      <footer>
        开源仓库：<a href="https://github.com/lightstudio-hq/light-studio">lightstudio-hq/light-studio</a>（GNU AGPL-3.0）
      </footer>
    </main>
  </body>
</html>
`;
}

function runNodeCapture(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    shell: false,
    env: {
      ...process.env,
      PSB_PRODUCTION_STYLE_FAMILIES: STYLE_FAMILIES_DIR,
    },
  });
  if (result.error) throw result.error;
  return result;
}

function discoverFormalLocales(siteRoot) {
  const distRoot = path.join(siteRoot, 'dist');
  if (!existsSync(distRoot)) return [];
  const preferredOrder = [];
  const projectJsonPath = path.join(siteRoot, 'project.json');
  if (existsSync(projectJsonPath)) {
    try {
      const project = JSON.parse(readFileSync(projectJsonPath, 'utf8'));
      const locales = project?.site?.locales;
      if (Array.isArray(locales)) {
        for (const loc of locales) {
          if (typeof loc === 'string' && loc.trim() !== '') preferredOrder.push(loc.trim());
        }
      }
    } catch {
      // ignore invalid project.json here; verify/deploy-check will reject it
    }
  }
  const found = [];
  for (const entry of readdirSync(distRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const manifestPath = path.join(distRoot, entry.name, 'site-manifest.json');
    if (!existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (manifest?.schemaVersion === 2 && manifest?.purpose === 'production') {
        found.push(entry.name);
      }
    } catch {
      // skip invalid manifest dirs
    }
  }
  return found.sort((a, b) => {
    const ia = preferredOrder.indexOf(a);
    const ib = preferredOrder.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b, 'en');
  });
}

function escapeHtmlAttr(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderLocaleRedirectHtml(title, locales) {
  const first = escapeHtmlAttr(locales[0]);
  const links = locales
    .map((loc) => `<li><a href="./${escapeHtmlAttr(loc)}/">${escapeHtmlAttr(loc)}</a></li>`)
    .join('\n      ');
  return `<!doctype html>
<html lang="${first}">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="0; url=./${first}/" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtmlAttr(title)}</title>
  </head>
  <body>
    <p><a href="./${first}/">${escapeHtmlAttr(title)} (${first})</a></p>
    <ul>
      ${links}
    </ul>
  </body>
</html>
`;
}

const { outDir, workDir } = parseArgs(process.argv.slice(2));
assertSafeDir(outDir);
assertSafeDir(workDir);

if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
mkdirSync(workDir, { recursive: true });

const statsByFamily = {};
const cacheHeaderRules = [];
for (const demo of DEMOS) {
  const siteRoot = path.join(workDir, demo.slug);
  console.log(`\n[showcase] Preparing & building ${demo.slug} (${demo.template})...`);
  runNode(PREPARE_DEMO, [
    '--root',
    siteRoot,
    '--reset',
    '--template',
    demo.template,
    '--name',
    `Light Studio · ${demo.title}`,
  ]);
  runNode(PSB_LAUNCHER, ['build', '--root', siteRoot]);
  runNode(PSB_LAUNCHER, ['verify', '--root', siteRoot]);
  const deployCheck = runNodeCapture(PSB_LAUNCHER, [
    'deploy-check',
    '--root',
    siteRoot,
    '--platform',
    'github-pages',
  ]);
  if (deployCheck.status !== 0) {
    throw new Error(
      `deploy-check 失败（${demo.slug}，退出码 ${String(deployCheck.status)}）：${deployCheck.stderr || deployCheck.stdout}`,
    );
  }
  const deployEnvelope = JSON.parse(deployCheck.stdout);
  if (
    deployEnvelope?.ok !== true ||
    deployEnvelope?.value?.status === 'failed' ||
    (deployEnvelope?.value?.counts?.errors ?? 0) > 0
  ) {
    throw new Error(
      `deploy-check 未通过（${demo.slug}）：${JSON.stringify(deployEnvelope?.value ?? deployEnvelope)}`,
    );
  }

  const locales = discoverFormalLocales(siteRoot);
  if (locales.length === 0) {
    throw new Error(`未找到正式构建输出目录：${path.join(siteRoot, 'dist')}`);
  }
  const destDir = path.join(outDir, demo.slug);
  if (locales.length === 1) {
    cpSync(path.join(siteRoot, 'dist', locales[0]), destDir, { recursive: true });
    cacheHeaderRules.push(
      `/${demo.slug}/assets/*\n  Cache-Control: public, max-age=31536000, immutable`,
    );
  } else {
    mkdirSync(destDir, { recursive: true });
    for (const loc of locales) {
      cpSync(path.join(siteRoot, 'dist', loc), path.join(destDir, loc), { recursive: true });
    }
    writeFileSync(
      path.join(destDir, 'index.html'),
      renderLocaleRedirectHtml(`Light Studio · ${demo.title}`, locales),
      'utf8',
    );
    cacheHeaderRules.push(
      `/${demo.slug}/:locale/assets/*\n  Cache-Control: public, max-age=31536000, immutable`,
    );
  }
  statsByFamily[demo.slug] = readFamilyStats(demo.slug);
}

writeFileSync(path.join(outDir, 'index.html'), renderIndexHtml(statsByFamily), 'utf8');
writeFileSync(path.join(outDir, '.nojekyll'), '', 'utf8');
writeFileSync(
  path.join(outDir, '_headers'),
  [
    '/*',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    "  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'",
    ...cacheHeaderRules,
    '',
  ].join('\n'),
  'utf8',
);

console.log(`\n[showcase] Ready: ${outDir}`);
